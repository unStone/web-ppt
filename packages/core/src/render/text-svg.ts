import type { Paragraph, TextBody, TextGradientFill, TextRun } from '../types';
import { squeezePlan, type SqueezePlan } from './cjk-punct';
import { bulletImageSize, bulletImageTop, layoutText, safeBulletImageUrl } from './text-layout';
import { fontFamily, fontSize, mathOf, measureTextWidth } from './text-measure';
import type { TextMeasure } from './text-measure';
import { warpSupported } from './text-warp-presets';
import { withHyperlink } from './hyperlink';
import { bulletTextRun, decorateText } from './text-decoration';
import { escapeXml as esc, round as r } from './serialize';

/**
 * 纯 SVG <text> 输出。断行和坐标统一由 text-layout 提供；这里仅负责 SVG 序列化、
 * 字体样式、公式与艺术字路径，避免编辑命中与独立 SVG 形成两套布局结果。
 */

const ANCHOR: Record<Paragraph['align'], string> = {
  left: 'start',
  center: 'middle',
  right: 'end',
  justify: 'start',
};

/** RTL 段落：SVG 的 text-anchor 相对书写方向，翻转后才能保持与 HTML 一致的物理对齐 */
const flipAnchor = (anchor: string): string => (anchor === 'start' ? 'end' : anchor === 'end' ? 'start' : anchor);

const applyCaps = (text: string, run: TextRun): string => (run.caps === 'all' ? text.toUpperCase() : text);

interface Seg {
  text: string;
  run: TextRun;
  x?: number;
  width: number;
  layoutWidth?: number;
  bullet?: boolean;
  bulletImage?: string;
  paragraphIndex?: number;
  runIndex?: number;
  from?: number;
  to?: number;
}

export function renderTextSvg(
  t: TextBody,
  w: number,
  h: number,
  addDef: (markup: string) => string,
  marginsOverride?: [number, number, number, number],
  vAlignOverride?: 'top' | 'middle' | 'bottom',
  includeEditMarkers = false,
  measureText?: TextMeasure,
): string {
  // 竖排：按横排排完再整体旋转 90°（交换宽高）
  if (t.vert === 'vert' || t.vert === 'wordArtVert') {
    const inner = renderTextSvg({ ...t, vert: undefined }, h, w, addDef, marginsOverride, vAlignOverride, includeEditMarkers, measureText);
    return `<g transform="translate(${r(w)} 0) rotate(90)">${inner}</g>`;
  }
  if (t.vert === 'vert270') {
    const inner = renderTextSvg({ ...t, vert: undefined }, h, w, addDef, marginsOverride, vAlignOverride, includeEditMarkers, measureText);
    return `<g transform="translate(0 ${r(h)}) rotate(-90)">${inner}</g>`;
  }

  const [pt, pr, pb, pl] = marginsOverride ?? t.insets;
  const scale = t.fontScale;
  // 艺术字变形：整段排到路径上，成功则直接返回；不支持的预设退化为下面的普通排版
  const warped = renderWarp(t, w, h, addDef, [pt, pr, pb, pl], vAlignOverride ?? t.anchor, measureText);
  if (warped) return warped;

  const positioned = layoutText(t, w, h, {
    insets: marginsOverride,
    anchor: vAlignOverride,
    vert: 'horz',
    // 调用者已经解析过裸 normAutofit；显式传入防止重复缩放。
    scale,
    includeCarets: false,
    measureText,
  });
  const out: string[] = [];

  for (const line of positioned.lines) {
    const para = t.paragraphs[line.paragraphIndex];
    const first = para.runs[0];
    const bulletImg = safeBulletImageUrl(para.bulletImage);
    const segs: Seg[] = [];
    for (const segment of line.segments) {
      if (segment.bullet) {
        if (bulletImg) {
          const baseRun: TextRun = first ?? {
            text: '',
            b: false,
            i: false,
            u: false,
            strike: false,
            size: 18,
            color: '#000',
            fonts: [],
          };
          segs.push({
            text: '',
            run: bulletTextRun({ ...baseRun, text: '' }),
            x: segment.x,
            width: segment.naturalWidth,
            layoutWidth: segment.width,
            bullet: true,
            bulletImage: bulletImg,
            paragraphIndex: line.paragraphIndex,
            runIndex: -1,
            from: 0,
            to: 0,
          });
        } else if (first) {
          segs.push({
            text: segment.text,
            run: bulletTextRun({
              ...first,
              text: segment.text,
              size: first.size * (para.bulletSize ?? 1),
              color: para.bulletColor ?? first.color,
            }),
            x: segment.x,
            width: segment.naturalWidth,
            layoutWidth: segment.width,
            bullet: true,
            paragraphIndex: line.paragraphIndex,
            runIndex: -1,
            from: 0,
            to: 0,
          });
        }
        continue;
      }
      const run = para.runs[segment.runIndex];
      if (!run) continue;
      segs.push({
        text: segment.text,
        run,
        x: segment.x,
        width: segment.naturalWidth,
        layoutWidth: segment.width,
        paragraphIndex: line.paragraphIndex,
        runIndex: segment.runIndex,
        from: segment.from,
        to: segment.to,
      });
    }
    if (!segs.length) continue;
    // 行首行尾与连续标点都是跨 run 的整行性质，拼起来算挤压计划：
    // squeezed 行全量收，其余行只收无条件的三类（行首起始、行尾句读、连续对）
    const chars: string[] = [];
    const segRanges: Array<[number, number]> = [];
    for (const seg of segs) {
      const piece = [...seg.text];
      segRanges.push([chars.length, chars.length + piece.length]);
      chars.push(...piece);
    }
    const plan = squeezePlan(chars, line.squeezed);
    const segSqueeze = segs.map((seg, i): number => {
      const [from, to] = segRanges[i];
      let em = 0;
      for (let k = from; k < to; k++) em += plan.amount[k];
      return em * fontSize(seg.run, scale);
    });

    // 高亮底色需要绝对位置：按对齐方式反推行首 x。
    let cursor = line.x;
    for (const [i, seg] of segs.entries()) {
      if (seg.run.highlight) {
        const size = fontSize(seg.run, scale);
        out.push(
          `<rect x="${r(cursor)}" y="${r(line.baseline - size * 0.82)}" width="${r(seg.width)}" `
            + `height="${r(size * 1.12)}" fill="${esc(seg.run.highlight)}"/>`,
        );
      }
      cursor += seg.width - segSqueeze[i];
    }

    const renderBulletImage = (seg: Seg): string => {
      const imgSize = bulletImageSize(para, scale);
      const baseSize = (first?.size ?? 18) * scale;
      const segX = seg.x ?? line.x;
      const segW = seg.layoutWidth ?? seg.width;
      const imgX = line.rtl ? segX + segW - imgSize : segX;
      const imgY = bulletImageTop(line.baseline, baseSize, imgSize);
      return (
        `<image href="${esc(seg.bulletImage!)}" x="${r(imgX)}" y="${r(imgY)}" `
        + `width="${r(imgSize)}" height="${r(imgSize)}" preserveAspectRatio="xMidYMid meet"/>`
      );
    };

    const textAnchor = ANCHOR[line.align];
    if (segs.some((segment) => segment.run.math?.length)) {
      // 公式是 <g>，塞不进 <text>。含公式的行按绝对 x 逐段输出。
      let x = line.x;
      for (const [i, seg] of segs.entries()) {
        if (seg.bulletImage) {
          out.push(renderBulletImage(seg));
        } else {
          const math = seg.run.math?.length ? mathOf(seg.run, scale) : null;
          if (math) {
            out.push(withHyperlink(`<g transform="translate(${r(x)} ${r(line.baseline)})">${math.svg}</g>`, seg.run.link));
          } else {
            out.push(
              `<text x="${r(x)}" y="${r(line.baseline)}" text-anchor="start"`
                + (line.rtl ? ' direction="rtl" unicode-bidi="embed"' : '')
                + ` xml:space="preserve">${spanSvg(seg, scale, addDef, undefined, includeEditMarkers)}</text>`,
            );
          }
        }
        x += seg.width - segSqueeze[i];
      }
    } else if (segs[0].bullet && (segs[0].bulletImage || para.indent < 0)) {
      // 图片项目符号必须独立于 <text> 输出 <image>；悬挂缩进列表（indent < 0）拆分符号与正文，
      // 保证正文首行起点精确落在 marL 且不随客户端字体的符号实际宽漂移。
      const bulletSeg = segs[0];
      if (bulletSeg.bulletImage) {
        out.push(renderBulletImage(bulletSeg));
      } else {
        const bulletAnchorX = line.rtl ? (bulletSeg.x ?? line.x) + (bulletSeg.layoutWidth ?? bulletSeg.width) : (bulletSeg.x ?? line.x);
        out.push(
          `<text x="${r(bulletAnchorX)}" y="${r(line.baseline)}" text-anchor="start"`
            + (line.rtl ? ' direction="rtl" unicode-bidi="embed"' : '')
            + ` xml:space="preserve">${spanSvg(bulletSeg, scale, addDef, undefined, includeEditMarkers)}</text>`,
        );
      }
      const contentSegs = segs.slice(1);
      if (contentSegs.length) {
        const contentRanges = segRanges.slice(1);
        const firstContent = contentSegs[0];
        const contentAnchorX = line.rtl
          ? (firstContent.x ?? line.x) + (firstContent.layoutWidth ?? firstContent.width)
          : (firstContent.x ?? line.x);
        const tspans =
          plan.total > 0
            ? planSpans(contentSegs, contentRanges, plan, scale, addDef, includeEditMarkers)
            : contentSegs.map((segment) => spanSvg(segment, scale, addDef, undefined, includeEditMarkers)).join('');
        out.push(
          `<text x="${r(contentAnchorX)}" y="${r(line.baseline)}" text-anchor="start"`
            + (line.rtl ? ' direction="rtl" unicode-bidi="embed"' : '')
            + ` xml:space="preserve">${tspans}</text>`,
        );
      }
    } else {
      const tspans =
        plan.total > 0
          ? planSpans(segs, segRanges, plan, scale, addDef, includeEditMarkers)
          : segs.map((segment) => spanSvg(segment, scale, addDef, undefined, includeEditMarkers)).join('');
      out.push(
        `<text x="${r(line.anchorX)}" y="${r(line.baseline)}" `
          + `text-anchor="${line.rtl ? flipAnchor(textAnchor) : textAnchor}"`
          + (line.rtl ? ' direction="rtl" unicode-bidi="embed"' : '')
          + ` xml:space="preserve">${tspans}</text>`,
      );
    }
  }
  return out.join('');
}

/** "linear-gradient(90deg,#a 0%,#b 100%)" → SVG linearGradient，返回 url(#id) */
function gradientFill(css: string, addDef: (m: string) => string): string | null {
  const body = css.match(/linear-gradient\(([^]*)\)$/)?.[1];
  if (!body) return null;
  const parts = body.split(/,(?![^(]*\))/).map((p) => p.trim());
  const degMatch = parts[0].match(/^(-?[\d.]+)deg$/);
  const deg = degMatch ? Number(degMatch[1]) : 180;
  const stopParts = degMatch ? parts.slice(1) : parts;
  const stops = stopParts
    .map((p) => {
      const m = p.match(/^(.*?)\s+([\d.]+)%$/);
      return m ? { color: m[1].trim(), pos: Number(m[2]) } : { color: p, pos: null as number | null };
    })
    .map((sp, i, arr) => ({ color: sp.color, pos: sp.pos ?? (arr.length > 1 ? (i / (arr.length - 1)) * 100 : 0) }));
  if (!stops.length) return null;
  return linearGradientPaint(deg, stops, addDef);
}

/** 渐变描边：结构值直接成 linearGradient；OOXML 角度 0 = 从左到右，等于 CSS 的 90deg。 */
function outlineGradientPaint(gradient: TextGradientFill, addDef: (m: string) => string): string | null {
  if (!gradient.stops.length) return null;
  return linearGradientPaint(
    gradient.angle + 90,
    gradient.stops.map((stop) => ({ color: stop.color, pos: stop.pos * 100 })),
    addDef,
  );
}

/** 按 CSS 角度生成 objectBoundingBox 线性渐变，stop 位置是百分比。 */
function linearGradientPaint(deg: number, stops: Array<{ color: string; pos: number }>, addDef: (m: string) => string): string {
  // CSS 角度 0deg 向上、顺时针；换算成单位向量
  const rad = ((deg - 90) * Math.PI) / 180;
  const dx = Math.cos(rad) / 2;
  const dy = Math.sin(rad) / 2;
  const id = addDef(
    `<linearGradient id="__ID__" x1="${r(0.5 - dx)}" y1="${r(0.5 - dy)}" x2="${r(0.5 + dx)}" y2="${r(0.5 + dy)}">`
      + stops.map((sp) => `<stop offset="${r(sp.pos)}%" stop-color="${esc(sp.color)}"/>`).join('')
      + '</linearGradient>',
  );
  return `url(#${id})`;
}

/**
 * 有挤压量的行：用 `<tspan dx>` 把标点的空半格收掉。
 *
 * `dx` 是**逐字符**的位移列表，所以只要在该收的下标处放一个负值即可，
 * 后面的字符会跟着整体左移。这样做与字体无关——不依赖字体是否提供
 * `halt` 半角替换字形，量多少就是多少。
 *
 * 位移计划按整行字符算好，这里只做段切分：落到段与段交界上的位移
 * 天然属于下一段的首字符（整行下标本来就是连续的），无需跨界补丁。
 */
function planSpans(
  segs: Seg[],
  segRanges: Array<[number, number]>,
  plan: SqueezePlan,
  scale: number,
  addDef: (m: string) => string,
  includeEditMarkers = false,
): string {
  return segs
    .map((seg, i) => {
      const [from, to] = segRanges[i];
      // plan 的位移是 em，tspan dx 的无单位值是用户坐标（px），要按本段字号换算
      const em = fontSize(seg.run, scale);
      const dx = plan.dx.slice(from, to).map((v) => v * em);
      const moved = dx.some((v) => v !== 0);
      return spanSvg(seg, scale, addDef, moved ? dx : undefined, includeEditMarkers);
    })
    .join('');
}

/** `dx` 非空时按逐字符位移输出（标点挤压用，见 squeezedSpans） */
function spanSvg(seg: Seg, scale: number, addDef: (m: string) => string, dx?: number[], includeEditMarkers = false): string {
  const run = seg.run;
  const size = fontSize(run, scale);
  const grad = run.gradient ? gradientFill(run.gradient, addDef) : null;
  const attrs: string[] = [`font-size="${r(size)}"`, `font-family="${esc(fontFamily(run))}"`, `fill="${esc(grad ?? run.color)}"`];
  if (run.b) attrs.push('font-weight="700"');
  if (run.i) attrs.push('font-style="italic"');
  if (run.spacing) attrs.push(`letter-spacing="${r(run.spacing)}"`);
  if (run.caps === 'small') attrs.push('font-variant="small-caps"');
  if (run.baseline) attrs.push(`dy="${r(run.baseline > 0 ? -size * 0.45 : size * 0.25)}"`);
  if (run.outline) {
    const stroke = (run.outline.gradientFill && outlineGradientPaint(run.outline.gradientFill, addDef)) ?? run.outline.color;
    attrs.push(`stroke="${esc(stroke)}" stroke-width="${r(run.outline.width)}" paint-order="stroke"`);
  }
  if (dx?.some((v) => v !== 0)) attrs.push(`dx="${dx.map((v) => r(v)).join(' ')}"`);
  const marker =
    includeEditMarkers && seg.runIndex !== undefined && seg.runIndex >= 0
      ? ` data-r="${seg.paragraphIndex}.${seg.runIndex}" data-from="${seg.from}" data-to="${seg.to}"`
      : '';
  const span = `<tspan${marker} ${attrs.join(' ')}>${decorateText(esc(seg.text), run, 'tspan', grad ?? run.color)}</tspan>`;
  // 上下标用 dy 偏移后需要复位，避免影响后续 tspan
  const restored = run.baseline ? `${span}<tspan dy="${r(run.baseline > 0 ? size * 0.45 : -size * 0.25)}"></tspan>` : span;
  return withHyperlink(restored, run.link);
}

// ---------------- 艺术字变形（prstTxWarp） ----------------

interface WarpGeom {
  d: string;
  /** 路径长度估计，用于文字过长时整体缩小 */
  len: number;
  /** 环形族：短文字按字间距摊开铺满弧线（arch / circle 的标志性观感） */
  fill?: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** 椭圆弧（角度制，屏幕坐标 y 向下；a1 > a0 为顺时针） */
function arcGeom(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): WarpGeom {
  const at = (deg: number): [number, number] => {
    const t = (deg * Math.PI) / 180;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  };
  const [x0, y0] = at(a0);
  const [x1, y1] = at(a1);
  const span = Math.abs(a1 - a0);
  return {
    d: `M${r(x0)} ${r(y0)}A${r(rx)} ${r(ry)} 0 ${span > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${r(x1)} ${r(y1)}`,
    len: ((span * Math.PI) / 180) * ((rx + ry) / 2),
    fill: true,
  };
}

/** y = f(x) 采样后转平滑三次贝塞尔（Catmull-Rom），顺带累计折线长度 */
function curveGeom(f: (u: number) => number, w: number, n = 28): WarpGeom {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([(w * i) / n, f(i / n)]);
  let d = `M${r(pts[0][0])} ${r(pts[0][1])}`;
  let len = 0;
  for (let i = 0; i < n; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n, i + 2)];
    d +=
      `C${r(p1[0] + (p2[0] - p0[0]) / 6)} ${r(p1[1] + (p2[1] - p0[1]) / 6)} `
      + `${r(p2[0] - (p3[0] - p1[0]) / 6)} ${r(p2[1] - (p3[1] - p1[1]) / 6)} ${r(p2[0])} ${r(p2[1])}`;
    len += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  }
  return { d, len };
}

/** 弯曲基线的振幅系数（相对框高），正数为中间隆起 */
const CURVE_AMP: Record<string, number> = {
  textCurveUp: 0.3,
  textCurveDown: -0.3,
  textCanUp: 0.16,
  textCanDown: -0.16,
  textDeflate: 0.22,
  textInflate: -0.22,
  textTriangle: 0.2,
  textChevron: 0.34,
};

const SHARP = new Set(['textTriangle', 'textChevron']);

/**
 * 生成变形基线。
 * - 环形族（arch / circle）铺在整框的椭圆上，adj 为弧度扫角（1/60000 度）
 * - 曲线族用 y = f(x)，pad 为该段最大字号，用于给字形留出高度
 */
function warpGeom(
  preset: string,
  adj: Record<string, number>,
  w: number,
  h: number,
  pad: number,
  anchor: 'top' | 'middle' | 'bottom',
): WarpGeom | null {
  const cx = w / 2;
  const cy = h / 2;
  const sweep = clamp((adj.adj ?? adj.adj1 ?? 10800000) / 60000, 20, 350);

  if (preset === 'textCircle') {
    const rx = Math.max(1, cx - pad * 0.3);
    const ry = Math.max(1, cy - pad * 0.3);
    // 从底部起顺时针绕一圈，路径中点落在正上方，便于居中
    return {
      d: `M${r(cx)} ${r(cy + ry)}A${r(rx)} ${r(ry)} 0 1 1 ${r(cx)} ${r(cy - ry)}` + `A${r(rx)} ${r(ry)} 0 1 1 ${r(cx)} ${r(cy + ry)}`,
      len: Math.PI * (rx + ry),
      fill: true,
    };
  }

  if (preset.startsWith('textArch')) {
    const down = preset.startsWith('textArchDown');
    // pour 变体把文字灌进内环，半径更小、弯曲更明显
    const pour = preset.endsWith('Pour');
    const inset = pad * 0.4;
    const rx = Math.max(1, (cx - pad * 0.1) * (pour ? 0.72 : 1));
    const ry = Math.max(1, (cy - inset) * (pour ? 0.72 : 1));
    return down
      ? arcGeom(cx, cy - inset, rx, ry, 90 + sweep / 2, 90 - sweep / 2)
      : arcGeom(cx, cy + inset, rx, ry, -90 - sweep / 2, -90 + sweep / 2);
  }

  const wave = preset === 'textWave1' ? 1 : preset === 'textWave2' ? -1 : 0;
  const mid = anchor === 'top' ? pad * 0.85 : anchor === 'bottom' ? h - pad * 0.2 : cy + pad * 0.32;
  if (wave) {
    const amp = h * 0.16 * clamp((adj.adj1 ?? 6250) / 6250, 0.25, 3);
    return curveGeom((u) => mid - wave * amp * Math.sin(2 * Math.PI * u), w);
  }

  const a = CURVE_AMP[preset];
  if (a === undefined) return null;
  const amp = a * h;
  const shape = SHARP.has(preset) ? (u: number): number => 1 - Math.abs(2 * u - 1) : (u: number): number => Math.sin(Math.PI * u);
  return curveGeom((u) => mid + amp / 2 - amp * shape(u), w);
}

/** 把每个段落排到一条变形路径上；返回 null 表示该预设不支持，交回普通排版 */
function renderWarp(
  t: TextBody,
  w: number,
  h: number,
  addDef: (markup: string) => string,
  margins: [number, number, number, number],
  anchor: 'top' | 'middle' | 'bottom',
  measureText?: TextMeasure,
): string | null {
  const warp = t.warp;
  if (!warp || !warpSupported(warp.preset)) return null;

  const [pt, pr, pb, pl] = margins;
  const boxW = Math.max(1, w - pl - pr);
  const boxH = Math.max(1, h - pt - pb);
  const scale = t.fontScale;
  const paras = t.paragraphs.filter((p) => p.runs.some((run) => run.text.trim()));
  if (!paras.length) return null;

  const segH = boxH / paras.length;
  const out: string[] = [];
  paras.forEach((p, i) => {
    const runs = p.runs.filter((run) => run.text);
    if (!runs.length) return;
    const size = Math.max(...runs.map((run) => run.size), 1) * scale;
    const geom = warpGeom(warp.preset, warp.adj, boxW, segH, size, paras.length > 1 ? 'middle' : anchor);
    if (!geom) return;

    const segs: Seg[] = runs.map((run) => ({
      text: applyCaps(run.text, run).replace(/\n/g, ' '),
      run,
      width: measureTextWidth(run.text, run, scale, measureText),
    }));
    // 文字比路径长时整体缩字，避免绕出路径末端被截断
    const total = segs.reduce((sum, s) => sum + s.width, 0);
    const fit = total > geom.len ? Math.max(0.25, geom.len / total) : 1;
    // 变形语义是把文本铺满包络，短文字按字间距拉开（上限 2.2 倍，避免拉散）
    const drawn = total * fit;
    const chars = segs.reduce((n, s) => n + s.text.length, 0);
    const spread = geom.fill && chars > 1 && drawn > 0 ? (drawn * clamp(geom.len / drawn, 1, 2.2) - drawn) / chars : 0;

    const id = addDef(`<path id="__ID__" fill="none" d="${geom.d}"/>`);
    const base = ANCHOR[p.align];
    const rtl = p.rtl === true;
    const offset = base === 'end' ? '100%' : base === 'middle' ? '50%' : '0%';
    const spans = segs.map((s) => spanSvg(s, scale * fit, addDef)).join('');
    out.push(
      `<g transform="translate(${r(pl)} ${r(pt + segH * i)})">`
        + `<text text-anchor="${rtl ? flipAnchor(base) : base}"`
        + (spread > 0.05 ? ` letter-spacing="${r(spread)}"` : '')
        + (rtl ? ' direction="rtl" unicode-bidi="embed"' : '')
        + ' xml:space="preserve">'
        + `<textPath href="#${id}" xlink:href="#${id}" startOffset="${offset}">${spans}</textPath>`
        + '</text></g>',
    );
  });
  return out.length ? out.join('') : null;
}
