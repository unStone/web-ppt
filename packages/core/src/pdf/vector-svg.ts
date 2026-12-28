import { parseXmlLite, type LiteElement } from '../xml-lite';
import type { SlideComment } from '../types';
import { VectorDocument, pdfNumber as n } from './vector-document';
import { VectorFonts, type PdfShapedPart, type PdfTextStyle } from './vector-fonts';
import { VectorFontResource, pdfHex, unicodeHex } from './vector-font-resource';
import { vectorGeometry } from './vector-geometry';
import { VectorImages } from './vector-images';
import { VectorFallback } from './vector-fallback';
import { VectorPaint } from './vector-paint';
import { VectorGradient } from './vector-gradient';
import { textDecorations, drawDecorations, type Decoration } from './vector-decoration';
import type { VectorPdfIssue, VectorPdfOptions } from './vector-types';
import { locateVectorError } from './vector-error';
import { svgStyle, svgLength } from './vector-style';
import { multiply, svgMatrix, type Matrix } from './vector-matrix';
import { drawMarkers } from './vector-markers';
import { VectorPattern } from './vector-pattern';
import { VectorResources } from './vector-resources';

interface Style extends PdfTextStyle {
  size: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  spacing: number;
  decorations: readonly Decoration[];
}
interface Span {
  text: string;
  style: Style;
  dx: number[];
  dy: number;
  parts: PdfShapedPart[];
}
const initialStyle: Style = { fonts: [], size: 16, fill: '#000000', stroke: 'none', strokeWidth: 1, spacing: 0, decorations: [] };
const numbers = (s: string): number[] =>
  s.trim()
    ? s
        .trim()
        .split(/[\s,]+/)
        .map(Number)
    : [];
function families(value: string): string[] {
  return (value.match(/'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|[^,]+/g) ?? []).map((s) =>
    s
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, hex: string, char: string) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : char)),
  );
}
function inherit(el: LiteElement, parent: Style): Style {
  const style = { ...parent },
    css = svgStyle(el);
  const attribute = (name: string): string | null => css.get(name) ?? el.getAttribute(name);
  for (const [attr, key] of [
    ['fill', 'fill'],
    ['stroke', 'stroke'],
  ] as const) {
    const value = attribute(attr);
    if (value !== null) style[key] = value;
  }
  for (const [attr, key] of [
    ['font-size', 'size'],
    ['stroke-width', 'strokeWidth'],
    ['letter-spacing', 'spacing'],
  ] as const) {
    const value = attribute(attr);
    if (value !== null) style[key] = svgLength(value);
  }
  const font = attribute('font-family');
  if (font) style.fonts = families(font);
  const weight = attribute('font-weight');
  if (weight) style.b = weight === '700' || weight === 'bold';
  const italic = attribute('font-style');
  if (italic) style.i = italic === 'italic';
  style.decorations = textDecorations(el, parent.decorations, style.fill);
  return style;
}
function transform(value: string): string {
  const commands: string[] = [];
  let consumed = '';
  for (const match of value.matchAll(/([a-zA-Z]+)\(([^)]*)\)/g)) {
    const a = numbers(match[2]);
    consumed += match[0];
    let matrix: number[];
    if (match[1] === 'translate' && (a.length === 1 || a.length === 2)) matrix = [1, 0, 0, 1, a[0], a[1] ?? 0];
    else if (match[1] === 'scale' && (a.length === 1 || a.length === 2)) matrix = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (match[1] === 'matrix' && a.length === 6) matrix = a;
    else if (match[1] === 'rotate' && (a.length === 1 || a.length === 3)) {
      const cos = Math.cos((a[0] * Math.PI) / 180),
        sin = Math.sin((a[0] * Math.PI) / 180),
        x = a[1] ?? 0,
        y = a[2] ?? 0;
      matrix = [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y];
    } else throw new Error(`PDF 暂不支持变换：${match[1]}`);
    commands.push(`${matrix.map(n).join(' ')} cm`);
  }
  if (consumed.replace(/\s/g, '') !== value.replace(/\s/g, '')) throw new Error('PDF 变换无效');
  return commands.join('\n');
}
/** 只消费本引擎的原生 SVG 方言，不承担通用 SVG 导入。 */
export class VectorSvg {
  private resources = new Map<string, VectorFontResource>();
  private references = new VectorResources();
  private definitions = new Map<string, LiteElement>();
  private images: VectorImages;
  private paint: VectorPaint;
  private gradient: VectorGradient;
  private pattern: VectorPattern;
  private fallback?: VectorFallback;
  private slideNumber = 0;
  private anonymous: ReadonlyMap<number, number[]> = new Map();
  constructor(
    private pdf: VectorDocument,
    private fonts: VectorFonts,
    private options: VectorPdfOptions,
    private issues: VectorPdfIssue[],
  ) {
    this.images = new VectorImages(pdf, this.references, options.signal, options.normalizeImage);
    this.paint = new VectorPaint(pdf, this.references);
    this.gradient = new VectorGradient(pdf, this.paint, this.references);
    this.pattern = new VectorPattern(pdf, this.references);
  }
  async page(
    svg: string,
    slideNumber: number,
    comments?: readonly SlideComment[],
    anonymous: ReadonlyMap<number, number[]> = new Map(),
  ): Promise<void> {
    const root = parseXmlLite(svg);
    this.slideNumber = slideNumber;
    this.anonymous = anonymous;
    this.definitions.clear();
    const index = (el: LiteElement): void => {
      const id = el.getAttribute('id');
      if (id) this.definitions.set(id, el);
      for (const child of el.children) index(child);
    };
    index(root);
    this.fallback = new VectorFallback(root, this.images, this.options, slideNumber, this.issues, anonymous, this.definitions);
    const { commands, resources } = await this.references.capture(() => this.element(root, initialStyle));
    this.pdf.page(commands, resources, comments);
  }
  finish(): void {
    for (const font of this.resources.values()) font.finish();
  }
  private async rasterFontStyle(el: LiteElement, parent: Style): Promise<string> {
    const parts: PdfShapedPart[] = [];
    const collect = async (el: LiteElement, parent: Style, inText = false): Promise<void> => {
      if (el.localName === 'defs' || el.localName === 'style') return;
      const style = inherit(el, parent),
        text = inText || el.localName === 'text';
      for (const child of el.childNodes) {
        if (typeof child === 'string') {
          if (text && child) parts.push(...(await this.fonts.shape(child, style)));
        } else await collect(child, style, text);
      }
    };
    await collect(el, parent);
    return this.fonts.styleTag(parts);
  }
  private clip(reference: string): string {
    const id = /^url\(#([^)]*)\)$/.exec(reference)?.[1],
      clip = id && this.definitions.get(id);
    if (!clip || clip.localName !== 'clipPath' || clip.getAttribute('clipPathUnits') === 'objectBoundingBox')
      throw new Error('PDF 裁剪定义无效');
    const paths = clip.children.map((child) => {
      if (child.getAttribute('transform')) throw new Error('PDF 暂不支持裁剪变换');
      const path = vectorGeometry(child);
      if (path !== undefined) return path;
      throw new Error(`PDF 暂不支持裁剪节点：${child.localName}`);
    });
    return paths.join('\n') + (clip.getAttribute('clip-rule') === 'evenodd' ? '\nW* n' : '\nW n');
  }
  private async resource(part: PdfShapedPart): Promise<VectorFontResource> {
    let font = this.resources.get(part.face.id);
    if (!font) {
      font = new VectorFontResource(this.pdf, `F${this.resources.size + 1}`, part.face, await this.fonts.embedding(part));
      this.resources.set(part.face.id, font);
    }
    this.references.use('Font', font);
    return font;
  }
  private async text(el: LiteElement, style: Style, ctm: Matrix | null): Promise<string> {
    const spans: Span[] = [];
    const collect = async (node: LiteElement, parent: Style): Promise<void> => {
      const style = inherit(node, parent);
      let dx = numbers(node.getAttribute('dx') ?? ''),
        dy = Number(node.getAttribute('dy') ?? 0);
      for (const child of node.childNodes) {
        if (typeof child === 'string') {
          spans.push({ text: child, style, dx, dy, parts: await this.fonts.shape(child, style) });
          dx = [];
          dy = 0;
        } else if (child.localName === 'tspan' || child.localName === 'a') await collect(child, style);
        else throw new Error(`PDF 暂不支持文字节点：${child.localName}`);
      }
      if (dy) spans.push({ text: '', style, dx: [], dy, parts: [] });
    };
    if (el.getAttribute('direction') === 'rtl') throw new Error('PDF 字体：unsupported-direction');
    await collect(el, style);
    let x = Number(el.getAttribute('x') ?? 0),
      y = Number(el.getAttribute('y') ?? 0);
    const width = spans.reduce(
      (sum, s) =>
        sum
        + s.parts.reduce((sum, p) => sum + (p.run.xAdvance / p.run.unitsPerEm) * s.style.size, 0)
        + s.style.spacing * s.text.length
        + s.dx.reduce((a, b) => a + b, 0),
      0,
    );
    const anchor = el.getAttribute('text-anchor');
    if (anchor === 'middle') x -= width / 2;
    else if (anchor === 'end') x -= width;
    const commands: string[] = [],
      underlines: string[] = [],
      strikes: string[] = [];
    // 文字渐变：引用必须全元素一致且无装饰（下划线/删除线仍需纯色）、单行（tspan dy 的多行墨迹框语义待定）
    // 文字渐变按 span（引用元素）独立成框：多重渐变即同段多种引用；跨行 dy 的
    // 墨迹框按各行基线聚合，装饰线继承渐变（描边色彩空间复用同一 Pattern）
    // 渐变描边（stroke=url）与渐变填充共用同一 span 墨迹框：objectBoundingBox 对两者都取字形几何框
    const gradientSpans = spans.filter((s) => s.style.fill.startsWith('url(') || s.style.stroke.startsWith('url('));
    if (gradientSpans.length && ctm === null) throw new Error('PDF 暂不支持图案单元内文字渐变');
    // 预推进每 span：多重渐变下每个引用框取该 span 的墨迹范围（advance 含轴承空隙，
    // 少字 run 下相位偏差可见；Chrome 对 tspan fill=url 按 tspan 墨迹分框，参考图已证）
    const spanRange = new Map<number, [number, number]>();
    let inkTop = 0,
      inkHeight = 1;
    if (gradientSpans.length) {
      const vertical = gradientSpans.some((span) =>
        [span.style.fill, span.style.stroke].some((paint) => {
          const gid = /^url\(#([^)]*)\)$/.exec(paint)?.[1],
            def = gid && this.definitions.get(gid);
          return def && Number(def.getAttribute('y1') ?? 0) !== Number(def.getAttribute('y2') ?? 0);
        }),
      );
      let minY = Infinity,
        maxY = -Infinity,
        glyphs = 0;
      let cursor = x,
        baseY = y;
      for (const [index, span] of spans.entries()) {
        baseY += span.dy;
        let minX = Infinity,
          maxX = -Infinity,
          localX = 0;
        for (const part of span.parts) {
          const scale = span.style.size / part.run.unitsPerEm;
          for (const glyph of part.run.glyphs) {
            if (gradientSpans.includes(span)) {
              const box = await this.fonts.glyphBox(part, glyph.id);
              glyphs++;
              minX = Math.min(minX, (localX + glyph.xOffset + box[0]) * scale);
              maxX = Math.max(maxX, (localX + glyph.xOffset + box[2]) * scale);
              if (vertical) {
                // 跨行 dy 的墨迹 y 按各行基线聚合（框 = 各行字形并集）
                minY = Math.min(minY, baseY - (box[3] + glyph.yOffset) * scale);
                maxY = Math.max(maxY, baseY - (box[1] + glyph.yOffset) * scale);
              }
            }
            localX += glyph.xAdvance;
          }
        }
        if (gradientSpans.includes(span) && glyphs && Number.isFinite(minX)) spanRange.set(index, [cursor + minX, cursor + maxX]);
        cursor +=
          (localX / (span.parts[0]?.run.unitsPerEm ?? 1000)) * span.style.size
          + span.style.spacing * span.text.length
          + span.dx.reduce((a, b) => a + b, 0);
      }
      if (vertical) {
        if (!glyphs || !Number.isFinite(minY) || !Number.isFinite(maxY) || maxY <= minY) throw new Error('PDF 文字渐变墨迹范围无效');
        // 聚合已在各 span 基线上换算成局部绝对 y（框顶小、框底大）
        inkTop = minY;
        inkHeight = maxY - minY;
      }
      for (const span of gradientSpans) {
        const index = spans.indexOf(span);
        if (!spanRange.has(index)) throw new Error('PDF 文字渐变墨迹范围无效');
      }
    }
    const patternOf = new Map<string, string>();
    for (const span of spans) {
      y += span.dy;
      let character = 0;
      const hasStroke = span.style.stroke !== 'none';
      let fillCommand = '',
        strokeCommand = '';
      if (span.style.fill.startsWith('url(')) {
        const reference = span.style.fill,
          [start, end] = spanRange.get(spans.indexOf(span))!;
        const cacheKey = `${reference}@${start}-${end}`,
          cached = patternOf.get(cacheKey);
        if (cached) fillCommand = cached;
        else {
          fillCommand = this.gradient.textPattern(reference, this.definitions, start, end - start, inkTop, inkHeight, ctm!);
          patternOf.set(cacheKey, fillCommand);
        }
        // 装饰线继承渐变：同一 Pattern 走描边色彩空间，线段参与同一渐变框
        if (span.style.decorations.length) {
          const strokeKey = `S@${cacheKey}`,
            cachedStroke = patternOf.get(strokeKey);
          strokeCommand =
            cachedStroke ?? this.gradient.textPattern(reference, this.definitions, start, end - start, inkTop, inkHeight, ctm!, true);
          if (!cachedStroke) patternOf.set(strokeKey, strokeCommand);
        }
      } else fillCommand = this.paint.solid(span.style.fill);
      // 文字描边（paint-order:stroke）：先走 stroke-only 轨再走 fill 轨，字形位置完全复用
      interface GlyphPos {
        font: string;
        size: number;
        x: number;
        y: number;
        cid: string;
      }
      const glyphPos: GlyphPos[] = [];
      const fillGlyphs: string[] = [];
      for (const part of span.parts) {
        const startX = x,
          startY = y;
        const font = await this.resource(part),
          scale = span.style.size / part.run.unitsPerEm;
        for (const cluster of part.run.clusters) {
          const points = [...cluster.text];
          x += span.dx.slice(character, character + points.length).reduce((a, b) => a + b, 0);
          character += points.length;
          fillGlyphs.push(`/Span << /ActualText <feff${unicodeHex(cluster.text)}> >> BDC`);
          for (let i = cluster.glyphStart; i < cluster.glyphEnd; i++) {
            const glyph = part.run.glyphs[i],
              cid = font.cid(glyph.id, i === cluster.glyphStart ? cluster.text : '');
            const px = x + glyph.xOffset * scale,
              py = y - glyph.yOffset * scale;
            glyphPos.push({ font: font.name, size: span.style.size, x: px, y: py, cid: pdfHex(cid) });
            fillGlyphs.push(`BT /${font.name} ${n(span.style.size)} Tf 1 0 0 -1 ${n(px)} ${n(py)} Tm <${pdfHex(cid)}> Tj ET`);
            x += glyph.xAdvance * scale;
            y -= glyph.yAdvance * scale;
          }
          fillGlyphs.push('EMC');
          x += span.style.spacing * cluster.text.length;
        }
        underlines.push(
          drawDecorations(
            span.style.decorations.filter((d) => d.line === 'underline'),
            font,
            this.paint,
            startX,
            startY,
            x,
            span.style.size,
            strokeCommand,
          ),
        );
        strikes.push(
          drawDecorations(
            span.style.decorations.filter((d) => d.line === 'line-through'),
            font,
            this.paint,
            startX,
            startY,
            x,
            span.style.size,
            strokeCommand,
          ),
        );
      }
      if (hasStroke) {
        // stroke 轨：每个字形独立 BT 块内设 1 Tr（stroke-only），paint-order:stroke 的描边在填色下方
        let strokePaint: string;
        if (span.style.stroke.startsWith('url(')) {
          // 渐变描边：与渐变填充同一墨迹框，Pattern 走描边色彩空间
          const [start, end] = spanRange.get(spans.indexOf(span))!;
          strokePaint = this.gradient.textPattern(span.style.stroke, this.definitions, start, end - start, inkTop, inkHeight, ctm!, true);
        } else {
          const strokeColor = this.paint.solid('none', span.style.stroke);
          const rgMatch = /([\d.]+ [\d.]+ [\d.]+) RG/.exec(strokeColor);
          strokePaint = `${rgMatch?.[1] ?? '0 0 0'} RG`;
        }
        commands.push(`q ${strokePaint} ${n(span.style.strokeWidth)} w`);
        for (const g of glyphPos) {
          commands.push(`BT /${g.font} ${n(g.size)} Tf 1 Tr 1 0 0 -1 ${n(g.x)} ${n(g.y)} Tm <${g.cid}> Tj ET`);
        }
        commands.push('Q');
      }
      commands.push(fillCommand);
      commands.push(...fillGlyphs);
    }
    // SVG 下划线先于字形、删除线后于字形；整个 text 统一顺序，避免相邻字形的悬出部被后续线段盖住。
    return [...underlines, ...commands, ...strikes].filter(Boolean).join('\n');
  }
  private async element(
    el: LiteElement,
    parent: Style,
    ancestors: readonly LiteElement[] = [],
    ctm: Matrix | null = null,
  ): Promise<string> {
    try {
      return await this.drawElement(el, parent, ancestors, ctm ?? [0.75, 0, 0, -0.75, 0, this.pdf.height]);
    } catch (error) {
      const id = el.getAttribute('data-el');
      if (id === null && ancestors.length) throw error;
      locateVectorError(error, this.slideNumber, id === null ? undefined : Number(id), this.anonymous);
    }
  }
  private async drawElement(el: LiteElement, parent: Style, ancestors: readonly LiteElement[], ctm: Matrix | null): Promise<string> {
    this.fonts.abort();
    if (
      ['defs', 'style', 'title', 'desc'].includes(el.localName)
      || el.getAttribute('visibility') === 'hidden'
      || /(?:^|;)\s*visibility\s*:\s*hidden(?:;|$)/.test(el.getAttribute('style') ?? '')
    )
      return '';
    if (el.getAttribute('data-render-error')) throw new Error('PDF 原生 SVG 渲染失败');
    const fallback = await this.fallback?.render(el, ancestors, () => this.rasterFontStyle(el, parent));
    if (fallback !== undefined) return fallback;
    for (const attr of ['filter', 'mask', 'opacity', 'fill-opacity', 'stroke-opacity']) {
      if (attr === 'opacity' && el.localName === 'image') continue;
      if (el.getAttribute(attr) !== null) throw new Error(`PDF 暂不支持效果：${attr}`);
    }
    const style = inherit(el, parent),
      commands = ['q', transform(el.getAttribute('transform') ?? '')];
    // PatternMatrix 按默认用户空间（页面绝对坐标）解释——MuPDF/poppler/CoreGraphics 三实现实测一致；
    // 文字渐变需要累计 CTM 把局部范围换算成页面坐标。null 表示图案单元内部：无页面坐标语义，文字渐变回退
    const tm = el.getAttribute('transform') ? svgMatrix(el.getAttribute('transform')!) : null;
    let local = ctm === null || !tm ? ctm : multiply(ctm, tm);
    const clip = el.getAttribute('clip-path');
    if (clip) commands.push(this.clip(clip));
    if (el.localName === 'text') commands.push(await this.text(el, style, local));
    else if (el.localName === 'image') {
      if (el.getAttribute('preserveAspectRatio') !== 'none') throw new Error('PDF 暂不支持图片宽高比模式');
      commands.push(this.paint.alpha(Math.max(0, Math.min(1, Number(el.getAttribute('opacity') ?? 1))), 1));
      commands.push(
        await this.images.draw(
          el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '',
          Number(el.getAttribute('x') ?? 0),
          Number(el.getAttribute('y') ?? 0),
          Number(el.getAttribute('width')),
          Number(el.getAttribute('height')),
        ),
      );
    } else if (['svg', 'g', 'a'].includes(el.localName)) {
      if (el.localName === 'svg' && ancestors.length) {
        const width = Number(el.getAttribute('width')),
          height = Number(el.getAttribute('height'));
        if (!width || !height) return '';
        // 平铺图片的 srcRect 可超出单元；视口裁剪必须随本格移动，否则会覆盖相邻翻转格。
        const x0 = Number(el.getAttribute('x') ?? 0),
          y0 = Number(el.getAttribute('y') ?? 0);
        commands.push(`1 0 0 1 ${n(x0)} ${n(y0)} cm`, `0 0 ${n(width)} ${n(height)} re W n`);
        if (local) local = multiply(local, [1, 0, 0, 1, x0, y0]);
      }
      for (const child of el.children) commands.push(await this.element(child, style, [...ancestors, el], local));
    } else if (['rect', 'path', 'line', 'circle', 'ellipse'].includes(el.localName)) {
      const fill = el.localName === 'line' ? 'none' : style.fill,
        reference = fill.startsWith('url(');
      const stroke = style.strokeWidth === 0 ? 'none' : style.stroke;
      const strokeRef = stroke !== 'none' && stroke.startsWith('url(');
      commands.push(this.paint.solid(reference ? 'none' : fill, strokeRef ? 'none' : stroke));
      if (stroke !== 'none') {
        commands.push(`${n(style.strokeWidth)} w`);
        const cap = el.getAttribute('stroke-linecap'),
          join = el.getAttribute('stroke-linejoin'),
          dash = el.getAttribute('stroke-dasharray');
        if (cap) commands.push(`${['butt', 'round', 'square'].indexOf(cap)} J`);
        if (join) commands.push(`${['miter', 'round', 'bevel'].indexOf(join)} j`);
        if (dash && dash !== 'none' && numbers(dash).some((value) => value !== 0)) commands.push(`[${numbers(dash).map(n).join(' ')}] 0 d`);
      }
      const path = vectorGeometry(el)!;
      // SVG 先合成填充再合成描边；PDF 的 B 将两者作为同一对象，透明交叠处不会得到相同颜色。
      const definition = reference ? this.definitions.get(/^url\(#([^)]*)\)$/.exec(fill)?.[1] ?? '') : undefined;
      if (definition?.localName === 'pattern')
        commands.push(
          await this.pattern.fill(path, definition, el.getAttribute('fill-rule') === 'evenodd', (child) =>
            this.element(child, initialStyle, [...ancestors, el], null),
          ),
        );
      else if (reference) commands.push(this.gradient.fill(path, fill, this.definitions, el.getAttribute('fill-rule') === 'evenodd'));
      else if (fill !== 'none') commands.push(path, el.getAttribute('fill-rule') === 'evenodd' ? 'f*' : 'f');
      if (stroke !== 'none') {
        if (strokeRef) {
          if (local === null) throw new Error('PDF 暂不支持图案单元内渐变描边');
          const strokePaint = this.gradient.strokePattern(stroke, this.definitions, path, local);
          if (strokePaint) commands.push('q', strokePaint, path, 'S', 'Q');
        } else commands.push(path, 'S');
      }
      commands.push(
        await drawMarkers(el, path, style.strokeWidth, this.definitions, (child) =>
          this.element(child, initialStyle, [...ancestors, el], null),
        ),
      );
    } else throw new Error(`PDF 暂不支持 SVG 节点：${el.localName}`);
    commands.push('Q');
    return commands.filter(Boolean).join('\n');
  }
}
