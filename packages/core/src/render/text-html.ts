/**
 * TextBody → XHTML 片段。
 *
 * 屏幕预览的 foreignObject 与编辑器的 contenteditable 覆盖层必须调用同一个实现；
 * 排版 CSS 只要分叉一点，进入或退出编辑时就会跳版。这里不访问 DOM，Worker 也能用。
 */

import type { TextBody, TextRun, TextVert } from '../types';
import { hasFullWidth, isOpening, squeezeEm } from './cjk-punct';
import {
  BULLET_IMAGE_GAP,
  DEFAULT_TAB_SIZE,
  bulletImageSize,
  bulletImageTop,
  layoutText,
  paraNeedsSqueeze,
  paragraphTabWidths,
  resolveTextScale,
  safeBulletImageUrl,
} from './text-layout';
import type { TextLayoutLine } from './text-layout-types';
import { fontFamily, mathOf } from './text-measure';
import type { TextMeasure } from './text-measure';
import { withHyperlink } from './hyperlink';
import { bulletTextRun, decorateText } from './text-decoration';
import { escapeXml as esc, escapeCssString as cssString, round as r } from './serialize';

const ANCHOR_CSS: Record<TextBody['anchor'], string> = {
  top: 'flex-start',
  middle: 'center',
  bottom: 'flex-end',
};

const VERT_CSS: Partial<Record<TextVert, string>> = {
  vert: 'writing-mode:vertical-rl;',
  vert270: 'writing-mode:vertical-rl;transform:rotate(180deg);',
  wordArtVert: 'writing-mode:vertical-rl;text-orientation:upright;',
};

const FONT_FALLBACK = [`'PingFang SC'`, `'Hiragino Sans GB'`, `'Microsoft YaHei'`, 'sans-serif'];

export interface RenderTextBodyHtmlOptions {
  /** 覆盖 TextBody.insets；表格单元格用自己的边距。 */
  insets?: readonly [number, number, number, number];
  /** 覆盖垂直对齐；表格单元格用自己的对齐。 */
  anchor?: TextBody['anchor'];
  /** 覆盖文字方向；表格单元格用自己的方向。 */
  vert?: TextVert;
  /**
   * 输出 data-p / data-r 与反解辅助标记，默认开启。
   * 预览内部关闭它以保持既有 SVG 逐字节不变；编辑覆盖层应保留默认值。
   */
  includeEditMarkers?: boolean;
  /** browser 交给 CSS 断行；engine 按 layoutText 行盒绝对定位，供原生 SVG/Safari 编辑面使用。 */
  layout?: 'browser' | 'engine';
  /** 已解决的有效字号比例；编辑输入突发期用它避免重复求解 normAutofit。 */
  scale?: number;
  measureText?: TextMeasure;
}

/** 字体栈去重，避免主题字体与中文回退重复。 */
function stack(fonts: readonly string[], fallback: readonly string[]): string {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const f of fonts) {
    const key = f.toLowerCase();
    if (f && !seen.has(key)) {
      seen.add(key);
      out.push(`'${cssString(f)}'`);
    }
  }
  for (const f of fallback) {
    const key = f.replace(/'/g, '').toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(f);
    }
  }
  return out.join(',');
}

function runStyle(run: TextRun, scale: number): string {
  const size = run.size * scale;
  let css = `font-size:${r(size)}px;`;
  css += run.gradient
    ? `background-image:${run.gradient};-webkit-background-clip:text;background-clip:text;color:transparent;`
    : `color:${run.color};`;
  if (run.b) css += 'font-weight:700;';
  if (run.i) css += 'font-style:italic;';
  if (run.fonts.length) css += `font-family:${fontFamily(run)};`;
  if (run.spacing) css += `letter-spacing:${r(run.spacing)}px;`;
  if (run.caps === 'all') css += 'text-transform:uppercase;';
  else if (run.caps === 'small') css += 'font-variant:small-caps;';
  if (run.highlight) css += `background-color:${run.highlight};`;
  // -webkit-text-stroke 只接受颜色；background-clip:text 的渐变会连同字形内部一起显露，
  // 无填充 + 渐变描边时无法只露出描边，所以渐变描边在 HTML 路径取首个色标（outline.color）。
  if (run.outline) css += `-webkit-text-stroke:${r(run.outline.width)}px ${run.outline.color};`;
  if (run.shadow) css += `text-shadow:${run.shadow};`;
  if (run.baseline) {
    css += `vertical-align:${run.baseline > 0 ? 'super' : 'sub'};font-size:${r(size * 0.65)}px;`;
  }
  return css;
}

/**
 * 字体无关的全角标点挤压，与原生 SVG 文本路径共用同一份判定表。
 *
 * forceAll 是「放不下才挤」的全量开关；false 时仍无条件收连续标点对的
 * 相邻侧——它是字符级性质，与浏览器怎么断行无关。行首行尾的收半格
 * 在这条路径上做不了：断行归浏览器，输出时不知道首尾落在哪。
 */
function squeezedHtml(text: string, forceAll: boolean, allowQuotes = true, runIndex = -1, tabWidths?: ReadonlyMap<string, number>): string {
  const chars = [...text];
  let out = '';
  let utf16Pos = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const pos = utf16Pos;
    utf16Pos += ch.length;
    if (ch === '\n') {
      out += '<br/>';
      continue;
    }
    if (ch === '\t' && tabWidths) {
      const adv = tabWidths.get(`${runIndex}:${pos}`);
      if (adv !== undefined) {
        // DOM 内必须保留真实 "\t" 字符以维持编辑器 text-dom.ts 字符偏移映射；
        // height:0 避免 CSS 2.1 §10.8.1 将 overflow:hidden inline-block 的底缘压到基线上而撑高行盒。
        out += `<span style="display:inline-block;width:${r(adv)}px;height:0;overflow:hidden;vertical-align:baseline;text-indent:0">\t</span>`;
        continue;
      }
    }
    const em = squeezeEm(ch, allowQuotes);
    if (!em || !(forceAll || (i > 0 && squeezeEm(chars[i - 1], allowQuotes) > 0))) {
      out += esc(ch);
      continue;
    }
    out += `<span style="margin-${isOpening(ch) ? 'left' : 'right'}:-${em}em">${esc(ch)}</span>`;
  }
  return out;
}

function renderRun(
  run: TextRun,
  scale: number,
  squeeze: boolean,
  marker: string,
  allowQuotes = true,
  runIndex = -1,
  tabWidths?: ReadonlyMap<string, number>,
): string {
  // 公式在编辑模型里是一个原子；data-r 放在 SVG 根上不会引入额外 inline 盒，
  // 因而带标记与不带标记的排版完全相同。
  if (run.math?.length) {
    const m = mathOf(run, scale);
    if (m && m.w > 0) {
      return (
        `<svg${marker} xmlns="http://www.w3.org/2000/svg" width="${r(m.w)}" height="${r(m.h + m.d)}"`
        + ` viewBox="0 ${r(-m.h)} ${r(m.w)} ${r(m.h + m.d)}"`
        + ` style="display:inline-block;vertical-align:${r(-m.d)}px;overflow:visible">${m.svg}</svg>`
      );
    }
  }
  const empty = !run.text;
  const content = run.text ? squeezedHtml(run.text, squeeze, allowQuotes, runIndex, tabWidths) : '&#160;';
  const emptyMarker = marker && empty ? ' data-empty="true"' : '';
  const span = `<span${marker}${emptyMarker} style="${esc(runStyle(run, scale))}">${decorateText(content, run, 'span')}</span>`;
  return withHyperlink(span, run.link);
}

function fittedText(
  t: TextBody,
  w: number,
  h: number,
  opts: Pick<RenderTextBodyHtmlOptions, 'insets' | 'vert' | 'scale' | 'measureText'>,
): TextBody {
  const fixedScale = opts.scale;
  const scale =
    Number.isFinite(fixedScale) && fixedScale! > 0
      ? fixedScale!
      : resolveTextScale(t, w, h, opts.measureText, { insets: opts.insets, vert: opts.vert });
  return scale === t.fontScale ? t : { ...t, fontScale: scale };
}

interface EngineLineState {
  line: TextLayoutLine;
  pieces: string[];
}

function engineRunMarker(paragraphIndex: number, runIndex: number, from: number, to: number): string {
  return ` data-r="${paragraphIndex}.${runIndex}" data-from="${from}" data-to="${to}"`;
}

function positionedEngineRun(
  run: TextRun,
  text: string,
  scale: number,
  squeeze: boolean,
  marker: string,
  left: number,
  lineHeight: number,
  semanticOnly = false,
  allowQuotes = true,
  fixedWidth?: number,
): string {
  const body = renderRun({ ...run, text }, scale, squeeze, marker, allowQuotes);
  const family = run.fonts.length ? `font-family:${fontFamily(run)};` : '';
  const boxCss = semanticOnly
    ? 'width:0;overflow:hidden;opacity:0;'
    : fixedWidth !== undefined
      ? `width:${r(fixedWidth)}px;overflow:hidden;`
      : 'overflow:visible;';
  const style =
    `position:absolute;left:${r(left)}px;top:0;height:${r(lineHeight)}px;`
    + `font-size:${r(run.size * scale)}px;${family}line-height:${r(lineHeight)}px;white-space:pre;`
    + boxCss;
  return `<span data-engine-${semanticOnly ? 'semantic' : 'segment'}="true" style="${esc(style)}">${body}</span>`;
}

function renderEngineParagraph(text: TextBody, paragraphIndex: number, lines: readonly TextLayoutLine[], scale: number): string {
  const paragraph = text.paragraphs[paragraphIndex];
  const allowQuotes = paragraph.runs.some((run) => hasFullWidth(run.text));
  const states: EngineLineState[] = lines.map((line) => ({ line, pieces: [] }));
  if (!states.length) return `<div data-p="${paragraphIndex}"></div>`;
  const cursors = paragraph.runs.map(() => 0);
  const emittedEmpty = paragraph.runs.map(() => false);
  let currentRun = 0;
  let lastState = states[0];

  const emitSemantic = (runIndex: number, from: number, to: number, state: EngineLineState, x: number): void => {
    const run = paragraph.runs[runIndex];
    const empty = !run.text.length;
    if (to <= from && (!empty || emittedEmpty[runIndex])) return;
    emittedEmpty[runIndex] ||= empty;
    state.pieces.push(
      positionedEngineRun(
        run,
        run.text.slice(from, to),
        scale,
        state.line.squeezed,
        engineRunMarker(paragraphIndex, runIndex, from, to),
        x - state.line.x,
        state.line.height,
        true,
        allowQuotes,
      ),
    );
  };

  const finishRun = (runIndex: number, state: EngineLineState, x: number): void => {
    const run = paragraph.runs[runIndex];
    emitSemantic(runIndex, cursors[runIndex], run.text.length, state, x);
    cursors[runIndex] = run.text.length;
  };

  for (const state of states) {
    lastState = state;
    for (const segment of state.line.segments) {
      if (segment.bullet) {
        const bulletImg = safeBulletImageUrl(paragraph.bulletImage);
        if (bulletImg) {
          const imgSize = bulletImageSize(paragraph, scale);
          const baseSize = (paragraph.runs[0]?.size ?? 18) * scale;
          const imgLeft = state.line.rtl ? segment.x - state.line.x + segment.width - imgSize : segment.x - state.line.x;
          const imgTop = bulletImageTop(state.line.baseline, baseSize, imgSize) - state.line.y;
          const style =
            `position:absolute;left:${r(imgLeft)}px;top:${r(imgTop)}px;`
            + `width:${r(imgSize)}px;height:${r(imgSize)}px;object-fit:contain;`;
          state.pieces.push(
            `<img data-engine-segment="true" data-bullet="true" contenteditable="false" src="${esc(bulletImg)}" style="${esc(style)}"/>`,
          );
          continue;
        }
        const first = paragraph.runs[0];
        if (first) {
          const bullet = bulletTextRun({
            ...first,
            text: segment.text,
            size: first.size * (paragraph.bulletSize ?? 1),
            color: paragraph.bulletColor ?? first.color,
          });
          state.pieces.push(
            positionedEngineRun(
              bullet,
              segment.text,
              scale,
              state.line.squeezed,
              ' data-bullet="true" contenteditable="false"',
              segment.x - state.line.x,
              state.line.height,
            ),
          );
        }
        continue;
      }
      while (currentRun < segment.runIndex) {
        finishRun(currentRun, state, segment.x);
        currentRun++;
      }
      const run = paragraph.runs[segment.runIndex];
      if (!run) continue;
      emitSemantic(segment.runIndex, cursors[segment.runIndex], segment.from, state, segment.x);
      const atomic = !!run.math?.length;
      const from = atomic ? 0 : segment.from;
      const to = atomic ? 1 : segment.to;
      state.pieces.push(
        positionedEngineRun(
          run,
          atomic ? run.text : run.text.slice(segment.from, segment.to),
          scale,
          state.line.squeezed,
          engineRunMarker(paragraphIndex, segment.runIndex, from, to),
          segment.x - state.line.x,
          state.line.height,
          false,
          allowQuotes,
          segment.text === '\t' ? segment.width : undefined,
        ),
      );
      cursors[segment.runIndex] = segment.to;
      currentRun = segment.runIndex;
    }
  }

  const trailingX = lastState.line.x + lastState.line.width;
  while (currentRun < paragraph.runs.length) {
    finishRun(currentRun, lastState, trailingX);
    currentRun++;
  }

  const lineMarkup = states
    .map(({ line, pieces }) => {
      const style =
        `position:absolute;left:${r(line.x)}px;top:${r(line.y)}px;`
        + `width:${r(Math.max(1, line.width))}px;height:${r(line.height)}px;`
        + `line-height:${r(line.height)}px;white-space:pre;overflow:visible;`
        + (line.rtl ? 'direction:rtl;unicode-bidi:plaintext;' : '');
      return (
        `<span data-engine-line="${paragraphIndex}.${line.lineIndex}" data-x="${r(line.x)}" `
        + `data-y="${r(line.y)}" style="${esc(style)}">${pieces.join('')}</span>`
      );
    })
    .join('');
  return `<div data-p="${paragraphIndex}" style="position:absolute;inset:0">${lineMarkup}</div>`;
}

function renderEngineTextBodyToHtml(source: TextBody, w: number, h: number, opts: RenderTextBodyHtmlOptions): string {
  const layout = layoutText(source, w, h, {
    insets: opts.insets,
    anchor: opts.anchor,
    vert: opts.vert,
    scale: opts.scale,
    measureText: opts.measureText,
  });
  const linesByParagraph = source.paragraphs.map((_, paragraphIndex) =>
    layout.lines.filter((line) => line.paragraphIndex === paragraphIndex),
  );
  const paragraphs = source.paragraphs
    .map((_, paragraphIndex) => renderEngineParagraph(source, paragraphIndex, linesByParagraph[paragraphIndex], layout.scale))
    .join('');
  const [a, b, c, d, e, f] = layout.transform;
  const style =
    `position:relative;width:${r(layout.layoutWidth)}px;height:${r(layout.layoutHeight)}px;`
    + 'box-sizing:border-box;white-space:pre;overflow:visible;transform-origin:0 0;'
    + `transform:matrix(${r(a)},${r(b)},${r(c)},${r(d)},${r(e)},${r(f)});`;
  return (
    `<div data-layout="engine" data-font-scale="${r(layout.scale)}" `
    + `data-autofit="${layout.autoFit}" xmlns="http://www.w3.org/1999/xhtml" `
    + `style="${esc(style)}">${paragraphs}</div>`
  );
}

/**
 * 生成可直接作为 HTML 覆盖层内容的 XHTML 根 `<div>`；不包含 foreignObject，
 * 也不设置 contenteditable。调用方拥有焦点、IME 与生命周期，core 只负责确定性排版。
 * 艺术字变形无法由 HTML 表达；编辑时返回未变形文字，提交后的静态预览仍走 SVG 路径。
 */
export function renderTextBodyToHtml(source: TextBody, w: number, h: number, opts: RenderTextBodyHtmlOptions = {}): string {
  if (opts.layout === 'engine') return renderEngineTextBodyToHtml(source, w, h, opts);
  const t = fittedText(source, w, h, opts);
  const [pt, pr, pb, pl] = opts.insets ?? t.insets;
  const scale = t.fontScale;
  const markers = opts.includeEditMarkers !== false;

  const last = t.paragraphs.length - 1;
  const keepEnds = t.spcFirstLastPara === true;
  const rawBoxW = w - pl - pr;
  const columns = Math.max(1, Math.min(Math.floor(t.columns ?? 1), 16));
  const colW = columns === 1 ? rawBoxW : (rawBoxW - (t.columnGap ?? 0) * (columns - 1)) / columns;
  const paras = t.paragraphs
    .map((p, pi) => {
      const first = p.runs[0];
      const baseSize = (first?.size ?? 18) * scale;
      // 在段落 <div> 同步声明最小正文字号与同源 font-family：
      // 既消除浏览器宿主 16px CSS strut 撑高小字行盒，又避免未设 font-family 时默认 serif strut 与正文异字体基线碰撞。
      let paraMinSize = Number.POSITIVE_INFINITY;
      let paraMinRun: TextRun | undefined;
      for (const run of p.runs) {
        const s = run.size * scale;
        if (Number.isFinite(s) && s > 0 && s < paraMinSize) {
          paraMinSize = s;
          paraMinRun = run;
        }
      }
      if (!Number.isFinite(paraMinSize)) {
        paraMinSize = baseSize;
        paraMinRun = first;
      }
      const paraFont = paraMinRun?.fonts.length ? `font-family:${fontFamily(paraMinRun)};` : '';
      const allowQuotes = p.runs.some((run) => hasFullWidth(run.text));
      const squeeze = t.wrap && paraNeedsSqueeze(p, w - pl - pr - Math.max(0, p.marL), scale, true, opts.measureText);
      const hasTab = p.runs.some((run) => run.text.includes('\t'));
      // PowerPoint 制表位均相对文本框内容左缘（marL 之前）计位，而 CSS tab-size 相对 padding-left 之后计位；
      // 含显式 tabs 或非零 marL/indent 时统一走 layoutText 精确推进宽，其余无显式 tabs 场景直接用 CSS tab-size。
      const useMeasuredTabs = hasTab && (!!p.tabs?.length || p.marL > 0 || p.indent !== 0);
      const tabWidths = useMeasuredTabs
        ? paragraphTabWidths(p, Math.max(1, colW - Math.max(0, p.marL)), scale, t.wrap, opts.measureText)
        : undefined;
      const runs = p.runs
        .map((run, ri) => renderRun(run, scale, squeeze, markers ? ` data-r="${pi}.${ri}"` : '', allowQuotes, ri, tabWidths))
        .join('');

      let bullet = '';
      // 项目符号由段落属性控制，不是正文字符；编辑层里禁止直接把光标落进去。
      const bulletMarker = markers ? ' data-bullet="true" contenteditable="false"' : '';
      // 悬挂缩进列表（indent < 0）在符号后制表对齐至 marL；inline-block 须清零继承的 text-indent。
      const hangingCss = p.indent < 0 ? `display:inline-block;min-width:${r(-p.indent)}px;text-indent:0;` : '';
      if (p.bulletImage) {
        const bulletImg = safeBulletImageUrl(p.bulletImage);
        if (bulletImg) {
          const imgSize = bulletImageSize(p, scale);
          const img =
            `<img${hangingCss ? '' : bulletMarker} src="${esc(bulletImg)}" `
            + `style="height:${r(imgSize)}px;vertical-align:middle;margin-right:${BULLET_IMAGE_GAP}px"/>`;
          bullet = hangingCss ? `<span${bulletMarker} style="${esc(`${hangingCss}font-size:${r(baseSize)}px;`)}">${img}</span>` : img;
        }
      } else if (p.bullet) {
        const size = baseSize * (p.bulletSize ?? 1);
        const color = p.bulletColor ?? first?.color ?? '#000';
        const font =
          p.bulletFont && !/wingdings|webdings|symbol/i.test(p.bulletFont) ? `font-family:${stack([p.bulletFont], FONT_FALLBACK)};` : '';
        // 项目符号放大比例（buSzPct > 100%）不撑高段落行盒，line-height:0 保持基线对齐且不增行高。
        bullet = `<span${bulletMarker} style="${esc(`${hangingCss}font-size:${r(size)}px;line-height:0;color:${color};${font}`)}">${esc(p.bullet)}&#160;</span>`;
      }

      const tabSizeCss = hasTab && !p.tabs?.length ? `tab-size:${r(p.defTabSz ?? DEFAULT_TAB_SIZE)}px;` : '';
      const style =
        `margin:${pi === 0 && !keepEnds ? 0 : r(p.spaceBefore)}px 0 ${pi === last && !keepEnds ? 0 : r(p.spaceAfter)}px 0;`
        + `text-align:${p.align};`
        + `padding-left:${r(Math.max(0, p.marL))}px;`
        + `text-indent:${r(p.indent)}px;`
        + `font-size:${r(paraMinSize)}px;${paraFont}`
        + `line-height:${p.lineHeight !== null ? r(p.lineHeight) : '1.2'};`
        + (p.rtl ? 'direction:rtl;' : '')
        + tabSizeCss
        + `white-space:${t.wrap ? 'pre-wrap' : 'pre'};word-break:break-word;`;
      const paraMarker = markers ? ` data-p="${pi}"` : '';
      return `<div${paraMarker} style="${esc(style)}">${bullet}${runs}</div>`;
    })
    .join('');

  const anchor = opts.anchor ?? t.anchor;
  const vert = opts.vert ?? t.vert;
  const boxStyle =
    `width:${r(w)}px;height:${r(h)}px;box-sizing:border-box;`
    + `display:flex;flex-direction:column;justify-content:${ANCHOR_CSS[anchor]};`
    + (t.anchorCtr ? 'align-items:center;' : '')
    + `padding:${r(pt)}px ${r(pr)}px ${r(pb)}px ${r(pl)}px;`
    + (t.columns ? `column-count:${t.columns};column-gap:${r(t.columnGap ?? 0)}px;display:block;` : '')
    + (vert ? (VERT_CSS[vert] ?? '') : '')
    + 'overflow:visible;';
  const mode = t.autoFitShape ? 'shape' : source.autoFitNormal || source.autoFitCompute ? 'normal' : 'none';
  const rootMarkers = markers ? ` data-font-scale="${r(scale)}" data-autofit="${mode}"` : '';
  return `<div${rootMarkers} xmlns="http://www.w3.org/1999/xhtml" style="${esc(boxStyle)}">${paras}</div>`;
}
