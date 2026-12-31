/**
 * 内部统一 Schema：所有格式（.pptx / .ppt）解析后归一到这里，渲染层只依赖本文件。
 * 长度单位一律为 CSS px（EMU / 9525），角度为度。
 * 注意：新增能力一律用可选字段，保证已有生产者（如图表模块）无需同步改动。
 */

import type { GeomSpec } from './geometry/index';
import type { CustomGeometry } from './geometry/custom';
import type { ParagraphLayoutDirectFlags, PlaceholderDirectFlags, TextRunDirectFlags, TextRunEditInfo } from './edit-metadata';
import type { TextBodyEditInfo } from './text-body-edit';

export const MAX_SAFE_EXTERNAL_HREF_LENGTH = 2048;

/**
 * 解析、编辑和渲染共用同一条导航安全边界，避免某层放行而另一层拒绝。
 * 返回 URL 让调用方自行决定保留原字面值还是使用规范化 href。
 */
export function parseSafeExternalUrl(href: string): URL | null {
  if (href.length > MAX_SAFE_EXTERNAL_HREF_LENGTH || /[\u0000-\u001f\u007f]/.test(href)) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'mailto:') return null;
  if (url.username || url.password) return null;
  if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.hostname) return null;
  return url.href.length <= MAX_SAFE_EXTERNAL_HREF_LENGTH ? url : null;
}

export interface ShowSettings {
  mode: 'present' | 'browse' | 'kiosk';
  loop: boolean;
  useTimings: boolean;
  showAnimation: boolean;
  showNarration: boolean;
  penColor: string;
  laserColor: string;
  range: 'all' | { start: number; end: number } | { custom: number };
  customShows: { id: number; name: string; pages: number[] }[];
}
export interface Presentation {
  show?: ShowSettings;
  width: number;
  height: number;
  slides: Slide[];
  source: 'pptx' | 'ppt';
  /** 嵌入字体：字体名 → @font-face src（blob URL） */
  embeddedFonts?: EmbeddedFont[];
  /** 编辑模式保留的原始字体容器；按需字体服务须先检查外层权限再解码。 */
  embeddedFontSources?: EmbeddedFont[];
  /**
   * 释放本次解析创建的所有 blob URL。
   * 不再需要这份演示文稿时调用；大文件（数十 MB 图片）不释放会一直占着内存。
   * 调用后依赖这些 URL 的已渲染 SVG 将无法显示图片。
   */
  dispose?: () => void;
  /**
   * 原始 OOXML 包；仅 `parse(..., { keepPackage: true })` 时存在。
   * 编辑器保存需要原始 ZIP 字节与解压 part；调用 `Presentation.dispose()` 后句柄会变为空并标记已释放。
   */
  package?: OpcPackage;
  /** 节（p14:sectionLst），供缩略图分组 */
  sections?: Section[];
  /** 仅 `parse(..., { edit: true })` 时存在，不参与渲染。 */
  editInfo?: PresentationEditInfo;
}

export interface PresentationEditInfo {
  /** 演示文稿内可用于新增页的真实版式；id 使用 OPC part，跨解析保持稳定。 */
  layouts: SlideLayoutTemplate[];
  /** 按 presentation.xml 声明顺序保留的真实母版设计来源。 */
  masters: SlideMasterTemplate[];
  /** 多母版可共享同一主题；目录按 presentation.xml 的母版声明顺序去重。 */
  themes: PresentationTheme[];
  /** edit 模式保留会话资源及不透明兼容对象的原字节，供复制与转换同步取用。 */
  assets?: PresentationEditAsset[];
  /** 当前演示文稿的表样式 part；省略表示保存时需要按需创建。 */
  tableStylesPart?: string;
}

export interface PresentationEditAsset {
  readonly url: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

export interface SlideLayoutTemplate {
  id: string;
  name: string;
  origin: { part: string; masterPart: string };
  /** 当前版式经母版引用的主题 OPC part。 */
  themeId?: string;
  background: Fill | null;
  /** 版式自身声明了 p:cSld/p:bg；否则背景继续来自母版。 */
  directBackground?: true;
  /** p:sldLayout/showMasterSp；省略按 OOXML 默认值 true 处理。 */
  showMasterShapes?: boolean;
  /** 母版/版式静态图形在前，已清空普通提示文字的占位符模板在后。 */
  elements: SlideElement[];
  transition?: Transition;
  defaultShape: ShapeCreationDefaults;
  /** 当前主题与默认表样式求值后的新表格默认值；旧生产者可不提供。 */
  defaultTable?: TableCreationDefaults;
  /** 按当前版式主题求值后的表样式目录，仅编辑解析存在。 */
  tableStyles?: TableStyleDefinition[];
}

export type MasterTextCategory = 'title' | 'body' | 'other';

/** p:txStyles 以独立九级模板暴露，不能伪装成母版画布里的普通文本框。 */
export type MasterTextStyles = Readonly<Record<MasterTextCategory, TextBody>>;

export interface SlideMasterTemplate {
  /** OPC part 是跨解析稳定身份。 */
  id: string;
  name: string;
  themeId?: string;
  /** 只列直属版式，顺序来自 p:sldLayoutIdLst。 */
  layoutIds: string[];
  background: Fill | null;
  elements: SlideElement[];
  textStyles: MasterTextStyles;
  defaultShape: ShapeCreationDefaults;
  defaultTable?: TableCreationDefaults;
  tableStyles?: TableStyleDefinition[];
}

export const THEME_COLOR_SLOTS = [
  'dk1',
  'lt1',
  'dk2',
  'lt2',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hlink',
  'folHlink',
] as const;

export type ThemeColorSlot = (typeof THEME_COLOR_SLOTS)[number];
export type ThemeColorScheme = Readonly<Record<ThemeColorSlot, string>>;

export interface ThemeFontCollection {
  latin: string;
  ea: string;
  cs: string;
  /** ISO 15924 script → typeface；只保留源主题实际声明的映射。 */
  scripts: Readonly<Record<string, string>>;
}

export interface ThemeFontScheme {
  major: ThemeFontCollection;
  minor: ThemeFontCollection;
}

/** 编辑目录里的主题来源；PPTX 的 id 是 OPC part，旧格式转换使用稳定的格式内身份。 */
export interface PresentationTheme {
  id: string;
  name: string;
  colors: ThemeColorScheme;
  fonts: ThemeFontScheme;
}

/** 编辑写回使用的只读 OPC 包句柄。字节视为只读，修改它们属于未定义行为。 */
export interface OpcPackage {
  readonly format: 'pptx';
  /** 原始 ZIP 字节的零拷贝只读视图；`dispose()` 前调用方不得修改，释放后为空数组 */
  readonly bytes: Uint8Array;
  /** 解压后的包内 part，key 是不带前导 `/` 的 OPC 路径 */
  readonly parts: Readonly<Record<string, Uint8Array>>;
  /** 解析期会话 URL → 原始资源；编辑器用它同步生成跨实例资源 token。 */
  readonly assets?: Readonly<Record<string, OpcPackageAsset>>;
  readonly disposed: boolean;
}

export interface OpcPackageAsset {
  readonly mime: string;
  readonly bytes: Uint8Array;
  /** 资源来自哪个 OPC part；同包重解析时据此复用原会话 URL，避免重复 blob 与令牌冲突。 */
  readonly sourcePart?: string;
}

/** 演示文稿的「节」 */
export interface Section {
  /** p14:section@id；编辑层另行映射为会话内稳定身份。 */
  id?: string;
  name: string;
  /** p:sldId@id 列表（与 presentation.xml 的 sldIdLst 对应） */
  slideIds: number[];
  /** 对应的页序号（0 基），缺失的 id 会被跳过 */
  slideIndexes?: number[];
}

export interface EmbeddedFont {
  family: string;
  src: string;
  bold: boolean;
  italic: boolean;
  /**
   * 该脸只覆盖的码位范围（CSS `unicode-range` 语法）。替代字体一个家族对应
   * 多个切片脸时靠它区分；缺省表示覆盖全部码位。
   */
  unicodeRange?: string;
  /** CSS `size-adjust` 百分比；替代字体用它把前进宽度拉向原字体 */
  sizeAdjust?: number;
}

/**
 * 导出用的字体子集化引擎。由宿主注入（发布包不携带实现），core 只定义契约。
 *
 * 引擎必须确定性：同 bytes + chars 产出相同输出字节，导出快照才能稳定。
 * 引擎自行判断能否处理输入（如仅接受 sfnt），不能处理时返回失败而不是抛错。
 */
export interface FontSubsetter {
  subset(input: {
    bytes: Uint8Array;
    /** 按魔数判定的字体 MIME（`font/ttf` / `font/otf` / `font/woff` / `font/woff2`） */
    mime: string;
    /** 该字体在导出范围内要渲染的字符（collectFonts 的超集口径） */
    chars: string;
    family: string;
    bold: boolean;
    italic: boolean;
  }): Promise<{ ok: true; bytes: Uint8Array; mime: string } | { ok: false; reason: string }>;
  /** 释放引擎持有的资源（如 wasm 线性内存）；调用后 subset 抛错 */
  dispose(): void;
}

/**
 * 字体压缩引擎（如 sfnt → WOFF2）。由宿主按需注入（发布包不携带 WASM 实现）。
 *
 * 引擎必须确定性：同输入字节产出相同压缩字节。
 * 不能处理输入时返回 `{ ok: false, reason }` 而不是抛错；调用方按稳定 reason 回退未压缩 sfnt。
 */
export interface FontCompressor {
  compress(input: {
    bytes: Uint8Array;
    /** 按魔数判定的输入字体 MIME（通常为 `font/ttf` 或 `font/otf`） */
    mime: string;
    family?: string;
    bold?: boolean;
    italic?: boolean;
    signal?: AbortSignal;
  }): Promise<{ ok: true; bytes: Uint8Array; mime: string } | { ok: false; reason: string }>;
  /** 幂等释放引擎持有的资源（如 wasm 线性内存） */
  dispose(): void;
}

/**
 * 异步幻灯片光栅化器（如 resvg-wasm / Skia-wasm）。
 * 接收自包含原生 `<text>` SVG 字符串与目标像素尺寸，返回 PNG 字节（`Uint8Array`）或 `Blob`。
 */
export interface SlideRasterizer {
  (input: { svg: string; width: number; height: number; signal?: AbortSignal }): Promise<Uint8Array | Blob>;
}

/**
 * 异步图像解码器（用于高阶 TIFF / CMYK / HEIC 等可选 WASM 解码回退）。
 * 输出为已应用方向、转换到 sRGB 的非预乘 RGBA 像素。
 */
export interface AsyncImageDecoder {
  decode(input: {
    bytes: Uint8Array;
    mimeType: string;
    signal?: AbortSignal;
  }): Promise<{ ok: true; width: number; height: number; rgba: Uint8Array } | { ok: false; reason: string; detail?: string }>;
  /** 幂等释放引擎持有的资源 */
  dispose(): void;
}

/**
 * 异步图像瘦身/转码优化器（如 mozjpeg / oxipng / libwebp WASM）。
 * 输出必须是确定性的；失败时返回 `{ ok: false, reason }` 以便调用方显式回退原图。
 */
export interface ImageOptimizer {
  optimize(input: {
    bytes: Uint8Array;
    mimeType: string;
    /** 允许的最大宽高（保持纵横比缩放） */
    maxWidth?: number;
    maxHeight?: number;
    /** 编码质量（0–1，适用有损格式） */
    quality?: number;
    /** 目标 MIME（如 `image/webp` / `image/jpeg` / `image/png`） */
    targetMime?: string;
    signal?: AbortSignal;
  }): Promise<
    { ok: true; bytes: Uint8Array; mimeType: string; width?: number; height?: number } | { ok: false; reason: string; detail?: string }
  >;
  /** 幂等释放引擎持有的资源 */
  dispose(): void;
}

/** 导出时的字体处理选项；缺省即现状（整字体 base64 内联） */
export interface ExportFontOptions {
  /** 嵌入字体按导出范围字符集子集化后内联，无用量的家族整脸剔除 */
  subsetter?: FontSubsetter;
  /** 子集化产出 sfnt（`font/ttf` / `font/otf`）后的可选压缩器（如 WOFF2）；缺省时产物逐字节不变 */
  compressor?: FontCompressor;
  /** 追加进导出 SVG 的 `@font-face`（替代字体切片等），src 为 blob:/data: 均可 */
  extraFontFaces?: EmbeddedFont[];
  /**
   * 子集化或压缩被跳过/失败时的观察口；
   * reason 稳定（`subset-failed` / `unused-family` / `subsetter-error` / `woff2-compress-failed` / `compressor-error`）
   */
  onFontFallback?: (family: string, reason: string) => void;
}

export interface Slide {
  background: Fill | null;
  elements: SlideElement[];
  /** 演讲者备注纯文本 */
  notes?: string;
  /** 幻灯片是否被隐藏 */
  hidden?: boolean;
  /** 版式名，用于调试与缩略图分组 */
  layoutName?: string;
  /** 切换效果 */
  transition?: Transition;
  /** 元素动画（主序列），按点击分组后由查看器逐步播放 */
  animations?: AnimStep[];
  /** 交互序列（p:timing 的 nodeType="interactiveSeq"）：点击触发形状才播放，不占主序列的点击 */
  interactiveSequences?: InteractiveSequence[];
  /** 批注（ppt/comments/*.xml），默认不渲染，由 RenderOptions 开关控制 */
  comments?: SlideComment[];
  /** 仅 `parse(..., { edit: true })` 时存在，不参与渲染 */
  editInfo?: SlideEditInfo;
}

export interface SlideEditInfo {
  origin: { part: string };
  /** 当前页 notesSlide 的 OPC 身份；正文编辑仍留在 edit-core。 */
  notes?: { part: string; relationshipId: string };
  /** 当前页引用的版式 OPC part；仅 PPTX 编辑解析存在。 */
  layoutId?: string;
  /** 背景来自 slide XML 而非版式/母版；换版式时不能覆盖。 */
  directBackground?: true;
  /** 转场来自 slide XML；换版式时继续优先。 */
  directTransition?: true;
  /** 原始时间树超出可编辑子集；未触碰时仍须逐字节直通。 */
  animationSourceReadonly?: true;
  /** 页面自身 showMasterSp="0"；换版式后仍须屏蔽目标母版图形。 */
  hideMasterShapes?: true;
  /** 当前页主题与颜色映射求值后的新形状默认值；只在编辑解析中保留。 */
  defaultShape?: ShapeCreationDefaults;
  /** 当前页主题与默认表样式求值后的新表格默认值；只在编辑解析中保留。 */
  defaultTable?: TableCreationDefaults;
  /** 按当前页主题求值后的表样式目录，仅编辑解析存在。 */
  tableStyles?: TableStyleDefinition[];
}

export interface TableStyleSettings {
  readonly styleId: string;
  readonly firstRow: boolean;
  readonly lastRow: boolean;
  readonly bandRow: boolean;
  readonly firstCol: boolean;
  readonly lastCol: boolean;
  readonly bandCol: boolean;
}

export interface TableStylePart {
  readonly fill?: Fill;
  readonly borders?: CellBorders;
  readonly text?: { readonly b?: boolean; readonly color?: string };
}

export interface TableStyleDefinition {
  readonly styleId: string;
  readonly name: string;
  readonly source: 'document' | 'builtin';
  /** 缺失样式按需写回时使用；只在 edit 模式进入公开目录。 */
  readonly markup: string;
  readonly parts: Readonly<
    Partial<
      Record<
        | 'wholeTbl'
        | 'band1H'
        | 'band2H'
        | 'band1V'
        | 'band2V'
        | 'firstRow'
        | 'lastRow'
        | 'firstCol'
        | 'lastCol'
        | 'nwCell'
        | 'neCell'
        | 'swCell'
        | 'seCell',
        TableStylePart
      >
    >
  >;
}

export interface ShapeCreationDefaults {
  fill: Fill | null;
  stroke: Stroke | null;
  effects?: Effects;
  textTemplate: TextBody;
  /** 写回宿主与上面已求值语义的共同来源，避免即时投影和 OOXML 默认值漂移。 */
  styleMarkup: string;
  textBodyMarkup: string;
}

export interface TableCreationDefaults {
  /** `tableStyles.xml` 的默认 styleId；缺失时省略 tableStyleId 并使用中性回退。 */
  styleId?: string;
  /** 写回的空单元格文字体，与下面已求值的文字模板共用来源。 */
  textBodyMarkup: string;
  /** 首行、条纹 1、条纹 2 的 tcPr；显式边框让 Office 与即时投影使用同一网格。 */
  cellPropertiesMarkup: readonly [string, string, string];
  /** `firstRow=1` 的首行单元格样式与空文字模板。 */
  firstRow: TableCell;
  /** `bandRow=1` 且首行开启时，从第二行开始交替的两种单元格样式。 */
  bandRows: readonly [TableCell, TableCell];
}

/** 幻灯片批注 */
export interface SlideComment {
  /** 页内稳定身份；用于回复和编辑，不应当作可见序号。 */
  id?: string;
  parentId?: string;
  author: string;
  /** 作者缩写 */
  initials?: string;
  /** 原始时间字符串（ISO 8601） */
  date?: string;
  text: string;
  /** 锚点坐标（px，幻灯片坐标系） */
  x: number;
  y: number;
  /** 批注序号（p:cm@idx） */
  idx?: number;
}

export type TransitionType =
  // ECMA-376 原生
  | 'none'
  | 'fade'
  | 'cut'
  | 'push'
  | 'pull'
  | 'cover'
  | 'wipe'
  | 'split'
  | 'zoom'
  | 'dissolve'
  | 'checker'
  | 'blinds'
  | 'comb'
  | 'wheel'
  | 'circle'
  | 'diamond'
  | 'plus'
  | 'wedge'
  | 'newsflash'
  | 'randomBar'
  | 'strips'
  // PowerPoint 2010+ 扩展（p14 命名空间，共 19 种）
  | 'vortex'
  | 'switch'
  | 'flip'
  | 'ripple'
  | 'honeycomb'
  | 'glitter'
  | 'warp'
  | 'flythrough'
  | 'flash'
  | 'shred'
  | 'reveal'
  | 'wheelReverse'
  | 'ferris'
  | 'gallery'
  | 'conveyor'
  | 'pan'
  | 'doors'
  | 'window'
  | 'prism'
  // PowerPoint 2016+ 平滑变体（p159 命名空间）
  | 'morph';

export interface Transition {
  type: TransitionType;
  /** 方向：l/r/u/d/horz/vert/in/out，具体含义随 type 而定 */
  dir?: string;
  durationMs: number;
  /** 自动换片延迟（毫秒）；缺省表示需要手动触发 */
  advanceAfterMs?: number;
  /** morph 的粒度（p159:morph@option）；按字/词拆分我们不做，一律按对象处理 */
  morphBy?: 'byObject' | 'byWord' | 'byChar';
}

export type AnimEffect =
  | 'appear'
  | 'fade'
  | 'fly'
  | 'wipe'
  | 'zoom'
  | 'split'
  | 'wheel'
  | 'blinds'
  | 'grow'
  | 'spin'
  | 'float'
  | 'bounce'
  | 'dissolve'
  | 'stretch'
  | 'swivel'
  | 'random'
  | 'checkerboard'
  | 'randomBar'
  | 'strips'
  | 'circle'
  | 'diamond'
  | 'plus';

export interface AnimStep {
  /** 预设由类别、编号和子类型共同标识。 */
  presetId?: number;
  presetSubtype?: number;
  fallbackReason?: 'unsupported-animation-preset';
  repeat?: number;
  iterate?: 'word' | 'letter';
  after?: 'hide' | 'dim';
  paragraphLevel?: number;
  buildGroup?: number;
  motionLocked?: boolean;
  motionSegments?: (
    | { kind: 'line'; x: number; y: number }
    | { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  )[];
  /** 目标元素 id（对应 SlideElement.id） */
  target: number;
  effect: AnimEffect;
  dir?: string;
  delayMs: number;
  durationMs: number;
  /**
   * 与前一步的时序关系。整页第一步不是 'click' 时，首批随进页自动播放（见 `autoStartGroups`）。
   */
  trigger: 'click' | 'withPrev' | 'afterPrev';
  /** 动画类别 */
  kind: 'entrance' | 'exit' | 'emphasis' | 'motion';
  /** p:animScale 的实际起止比例；100000 对应 1。 */
  scale?: { fromX: number; fromY: number; toX: number; toY: number };
  /** p:animRot 的实际起止角度，单位为度。 */
  rotation?: { from: number; to: number };
  /** p:cmd 对媒体对象的调用；播放时间由 trigger、delayMs 和 durationMs 决定。 */
  mediaCommand?: {
    action: 'play' | 'pause' | 'resume' | 'stop' | 'togglePause';
    fromSeconds?: number;
  };
  /**
   * 运动路径采样点：相对元素起始位置的位移（px），首点恒为 (0,0)。
   * 在 core 里按弧长等距重采样，播放层直接当关键帧用——
   * 采样放在这边是因为它是纯数学，能在 Node 里测，也不必让播放层依赖 SVG 测长 API。
   */
  motionPath?: [number, number][];
  /**
   * 只作用于文字段落，含端点。对应 p:txEl/p:pRg。
   * 不写时动画仍作用在整个形状上。
   */
  paragraphRange?: { start: number; end: number };
  /** 属于第几个点击批次；交互序列内从 0 起独立编号 */
  clickGroup?: number;
}

/**
 * PowerPoint 的「触发器」动画：点击 `trigger` 形状才开始，与主序列互不占用点击。
 * 对应 p:timing 里 nodeType="interactiveSeq" 的时间序列。
 */
export interface InteractiveSequence {
  /** 触发形状的元素 id（对应 SlideElement.id） */
  trigger: number;
  /** 序列内的动画，按 clickGroup 分批；每点一次触发形状推进一批 */
  steps: AnimStep[];
  /**
   * 序列播放中再点触发形状：`always` 立即从头重播，`whenNotActive` 忽略这次点击，`never` 播完后不再响应。
   * 取自时间节点的 restart 属性，缺省为 `always`（与 schema 缺省值一致）。
   */
  restart: 'always' | 'whenNotActive' | 'never';
}

/** DrawingML 相对矩形（ST_RelativeRect）：四边内缩比例（0-1，可为负值或 >1）。 */
export interface GradientRect {
  l: number;
  t: number;
  r: number;
  b: number;
}

export type Fill =
  | { type: 'solid'; color: string }
  | {
      type: 'gradient';
      angle: number;
      stops: GradientStop[];
      radial?: boolean;
      /** DrawingML a:path@path；缺省按 'circle' 处理。 */
      radialPath?: 'circle' | 'rect' | 'shape';
      /** DrawingML a:path/a:fillToRect；定义径向渐变焦点矩形。 */
      fillToRect?: GradientRect;
      /** DrawingML a:gradFill/a:tileRect；定义渐变铺展区域相对框。 */
      tileRect?: GradientRect;
    }
  | { type: 'image'; src: string; tile?: ImageTile; alpha?: number; crop?: { l: number; t: number; r: number; b: number } }
  | { type: 'pattern'; fg: string; bg: string; preset: string }
  | { type: 'none' };

/** 渐变填充（线性或径向）；供 Fill 与 Stroke.gradientFill 共用。 */
export type GradientFill = Extract<Fill, { type: 'gradient' }>;

export interface ImageTile {
  sx: number;
  sy: number;
  flip: string;
  /** 首块相对对齐锚点的额外偏移，单位为 Schema 的 CSS px。 */
  tx?: number;
  ty?: number;
  /** OOXML ST_RectAlignment；缺省语义是左上角。 */
  algn?: ImageTileAlignment;
  /** srcRect 与 sx/sy 作用前，按 blipFill@dpi 求得的图片物理尺寸。 */
  sourceWidth?: number;
  sourceHeight?: number;
}

export type ImageTileAlignment = 'tl' | 't' | 'tr' | 'l' | 'ctr' | 'r' | 'bl' | 'b' | 'br';

/** 编辑命令只接受用户可控的放置语义；图片物理尺寸始终从字节推导。 */
export type ImageTilePlacement = Omit<ImageTile, 'sourceWidth' | 'sourceHeight'>;

export interface GradientStop {
  /** 0-1 */
  pos: number;
  color: string;
}

export type LineEndType = 'none' | 'triangle' | 'stealth' | 'diamond' | 'oval' | 'arrow';

export interface LineEnd {
  type: LineEndType;
  /** 相对线宽的倍数 */
  w: number;
  h: number;
}

export interface Stroke {
  color: string;
  width: number;
  dash: number[] | null;
  cap?: 'butt' | 'round' | 'square';
  join?: 'miter' | 'round' | 'bevel';
  head?: LineEnd;
  tail?: LineEnd;
  /** 复合线型（双线等）暂只用于标记 */
  compound?: string;
  /**
   * 渐变描边（`a:ln/a:gradFill`）。非空时 `color` 仍保留首个色标，
   * 供不支持渐变描边的旧消费方与端点箭头 marker 回退。
   */
  gradientFill?: GradientFill | null;
}

/** 格式无关的三维场景；按需 three-d 模块投影为 SVG，默认渲染保留轻量近似。 */
export interface Shape3D {
  /** 挤出深度 px */
  extrusion?: number;
  /** 挤出面颜色 */
  extrusionColor?: string;
  /** 顶部斜角高度 px */
  bevelTop?: number;
  /** 底部斜角高度 px */
  bevelBottom?: number;
  /** 轮廓线宽 px */
  contourWidth?: number;
  contourColor?: string;
  /** 材质预设名，用于选择高光强度 */
  material?: string;
  /** 场景绕 X / Y / Z 轴的旋转角度（度）。 */
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  /** DrawingML 相机预设；显式旋转优先于预设观察方向。 */
  camera?: string;
  /** 透视视野角（度）、相机缩放倍率。 */
  fieldOfView?: number;
  zoom?: number;
  /** 正面距基准平面的高度 px。 */
  z?: number;
  bevelTopWidth?: number;
  bevelBottomWidth?: number;
  lightRig?: string;
  lightDirection?: string;
  /** lightRig/rot 的三轴旋转角（度），来自 lat/lon/rev（1/60000 度）。 */
  lightRotX?: number;
  lightRotY?: number;
  lightRotZ?: number;
  /** 顶部/底部斜角剖面预设名（DrawingML ST_BevelPresetType，缺省 'circle'）。 */
  bevelTopPreset?: string;
  bevelBottomPreset?: string;
}

export interface Effects {
  shadow?: {
    dx: number;
    dy: number;
    blur: number;
    color: string;
    /** 内阴影 */
    inner?: boolean;
  };
  glow?: { radius: number; color: string };
  softEdge?: number;
  reflection?: { alpha: number; size: number; distance: number };
}

export interface ElementBase {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  flipH: boolean;
  flipV: boolean;
  effects?: Effects;
  /** 超链接目标（外部 URL 或 slide:<index>） */
  link?: string;
  /** 无障碍/调试用名称 */
  name?: string;
  /** 形状 id（来自 cNvPr@id），动画以此定位目标 */
  id?: number;
  /** 仅 `parse(..., { edit: true })` 时存在，不参与渲染 */
  editInfo?: ElementEditInfo;
  /** 立体效果 */
  scene3d?: Shape3D;
}

export interface ElementEditInfo {
  /** OOXML 回写锚点；畸形节点缺少 cNvPr@id 时可能不存在 */
  origin?: { part: string; spid: number };
  /** 占位符身份；type 是 ECMA-376 默认值展开后的语义值 */
  placeholder?: { type: string; idx?: string };
  /** slide 占位符自身声明的属性位；换版式只替换未直设的继承值。 */
  placeholderDirect?: PlaceholderDirectFlags;
  /** 仅编辑模式保留来源版式/母版的效果；不改变只读 Presentation 的既有求值语义。 */
  placeholderInheritedEffects?: Effects;
  /** 预设形状的可重算语义；继承自版式/母版时也保留，只在编辑解析中存在 */
  geom?: GeomSpec;
  /** custGeom 的可编辑路径；默认渲染仍只消费 ShapeElement.path。 */
  customGeometry?: CustomGeometry;
  /** 版式目录的九级继承基值；与只含一个空段的首次输入模板分开。 */
  textLevelTemplate?: TextBody;
  /** 内部内容不可安全写回时只允许框架级变换；省略表示由元素类型推断为 full */
  editable?: 'full' | 'frame' | 'none';
  /** 渲染投影不足以重建源对象；失去原包时不得静默生成普通图形。 */
  requiresOriginal?: true;
  /** OOXML `noMove` 约束；只禁止改变位置，不扩大成通用编辑锁。 */
  moveLocked?: boolean;
  /** 编辑解析保留空 txBody 的段落与默认 run 格式；不参与普通渲染。 */
  textTemplate?: TextBody;
  /** 仅编辑模式保留追加行的表样式投影；普通预览不承担结构编辑状态。 */
  tableRowAppend?: TableRowAppendEditInfo;
  /** 来源 `a:tblPr` 的样式选择；稀疏覆盖删除后据此恢复。 */
  tableStyle?: TableStyleSettings;
  /** 来源存在链接但其 action/关系不能安全映射到公开目标；保存必须原样保留。 */
  readonlyLink?: true;
  /** cNvPr 替代文字仅供编辑与无障碍查询，不参与视觉渲染。 */
  altText?: { title?: string; descr?: string };
}

export type SlideElement = ShapeElement | ImageElement | GroupElement | TableElement | UnsupportedElement;

/** DrawingML ST_PathFillMode；控制多 <a:path> 形状中单条子路径的填色明暗或关闭填充。 */
export type PathFillMode = 'norm' | 'none' | 'darken' | 'darkenLess' | 'lighten' | 'lightenLess';

/** 自定义几何中携带独立 fill/stroke 属性的单条 <a:path> 投影。 */
export interface ShapeSubPath {
  d: string;
  /** 缺省 'norm'。 */
  fill?: PathFillMode;
  /** 缺省 true；false 表示 a:path@stroke="0" 不描边。 */
  stroke?: boolean;
}

/** 形状几何固有的文本排布框（局部坐标 0..w, 0..h，来自预设或 custGeom 的 <a:rect>）。 */
export interface TextRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShapeElement extends ElementBase {
  kind: 'shape';
  /** SVG path d（局部坐标 0,0-w,h）；null 表示纯文本框，无可见几何 */
  path: string | null;
  fill: Fill | null;
  stroke: Stroke | null;
  text: TextBody | null;
  /** 开放路径：只描边不填充 */
  openGeom?: boolean;
  /** 多 <a:path> 存在异构 fill/stroke 时的分层路径；缺省表示整条 path 统一应用 fill/stroke。 */
  subPaths?: ShapeSubPath[];
  /** 几何非满框时的文本容器区域；缺省表示整个元素框 (0, 0, w, h)。 */
  textRect?: TextRect;
}

/** 媒体对象（音频 / 视频）：封面帧走 ImageElement.src，本字段记录可播放的源 */
export interface MediaInfo {
  kind: 'audio' | 'video';
  /** 媒体地址：包内资源为 blob URL，外链为原始 URL；解析不到时为 null */
  src: string | null;
  /** 来自 r:link 的外部链接 */
  external?: boolean;
  /** 媒体 MIME，便于将来交给 <video>/<audio> */
  mime?: string;
  /** PowerPoint shape id（cNvPr id）；timing 树的媒体节点按它关联目标 */
  spid?: number;
  /** timing 树媒体节点（p:audio/p:video 的 cMediaNode）的播放语义；无动画关联的媒体没有 */
  playback?: {
    /** [0,1]，来自 cMediaNode@vol 千分比；mute 为 0 */
    volume: number;
    /** cTn@repeatCount="indefinite" */
    loop: boolean;
    /** 与 Slide.animations 的 clickGroup 同一套编号，导出层按页时间轴换算起始时刻 */
    clickGroup: number;
  };
}

export interface ImageElement extends ElementBase {
  kind: 'image';
  /** 图片地址；媒体对象无封面帧时可能为空串 */
  src: string;
  /** 裁剪比例 0-1，来自 srcRect */
  crop: { l: number; t: number; r: number; b: number } | null;
  /** 图片被裁剪进的形状轮廓（局部坐标 path） */
  clipPath?: string | null;
  /** 0-1，来自 alphaModFix */
  alpha?: number;
  /** CSS filter，用于 duotone / 灰度 / 亮度对比度 */
  filter?: string;
  /** 双色调的暗部与亮部颜色，独立于 CSS 灰度/亮度滤镜。 */
  duotone?: [string, string];
  stroke?: Stroke | null;
  /** 音视频对象：渲染封面帧 + 播放标识 */
  media?: MediaInfo;
}

export interface GroupElement extends ElementBase {
  kind: 'group';
  /** 组合完成后对图像填充、渐变和特效整体调色；默认保留原色。 */
  colorMode?: 'gray' | 'bw';
  /** 子坐标系原点与缩放：child 坐标先减 (childX,childY) 再乘 scale */
  childX: number;
  childY: number;
  scaleX: number;
  scaleY: number;
  children: SlideElement[];
}

export interface TableElement extends ElementBase {
  kind: 'table';
  colWidths: number[];
  rows: TableRow[];
}

export interface TableRow {
  height: number;
  cells: TableCell[];
}

export interface TableRowAppendEditInfo {
  /** 单行表的原末行同时是 firstRow，追加后不能用普通条纹模板替代。 */
  previousLast?: TableRow;
  /** 非末行按条纹奇偶交替使用；第二项也精确对应原末行失去 lastRow 后的样式。 */
  regular: readonly [TableRow, TableRow];
  /** 未启用 lastRow 时末行仍参与行条纹，因此也必须保留奇偶两态。 */
  last: readonly [TableRow, TableRow];
}

export interface CellBorders {
  l?: Stroke | null;
  r?: Stroke | null;
  t?: Stroke | null;
  b?: Stroke | null;
}

export interface TableCell {
  colSpan: number;
  rowSpan: number;
  /** 被合并覆盖的占位格，不渲染 */
  merged: boolean;
  fill: Fill | null;
  text: TextBody | null;
  borders?: CellBorders;
  /** [上,右,下,左] px */
  margins?: [number, number, number, number];
  vAlign?: 'top' | 'middle' | 'bottom';
  /** 竖排文字方向 */
  vert?: TextVert;
  /** 仅编辑解析保留空单元格的段落与 endParaRPr 格式入口；不参与普通渲染。 */
  editInfo?: { textTemplate?: TextBody; styleBase?: TableCellStyleBase };
}

/** 切换表样式前的单元格直设基线；样式只能填补这些值没有覆盖的字段。 */
export interface TableCellStyleBase {
  readonly fill: Fill | null;
  readonly borders: CellBorders;
  readonly text: TextBody | null;
  readonly textTemplate?: TextBody;
}

export interface UnsupportedElement extends ElementBase {
  kind: 'unsupported';
  label: string;
  /** 无法编辑原语义时仍保留其静态预览；编辑模型始终只开放 frame 能力。 */
  preview?: string;
}

export type TextVert = 'horz' | 'vert' | 'vert270' | 'wordArtVert';

export interface TextBodyLayoutProperties {
  anchor: 'top' | 'middle' | 'bottom';
  /** [上, 右, 下, 左] */
  insets: [number, number, number, number];
  wrap: boolean;
  /** normAutofit 字号缩放，1 = 不缩放 */
  fontScale: number;
  /**
   * 有 normAutofit 但文件里没写 fontScale —— 缩放比例要由渲染器自己算。
   * PowerPoint 只在自己排过版后才写回该属性，实测真实文件里缺失的占多数。
   */
  autoFitCompute?: boolean;
  /** bodyPr 含 normAutofit；显式 fontScale 时不需要动态求解，但仍属于 normal 模式。 */
  autoFitNormal?: boolean;
  /** normAutofit 行距压缩，0-1 */
  lnSpcReduction?: number;
  /** 竖排 */
  vert?: TextVert;
  /** 水平居中（anchorCtr） */
  anchorCtr?: boolean;
  /** spAutoFit：形状随文字增高（渲染时允许溢出） */
  autoFitShape?: boolean;
  /** 分栏 */
  columns?: number;
  columnGap?: number;
  /** a:bodyPr@spcFirstLastPara；true 时保留首段 spaceBefore 与末段 spaceAfter（缺省 false）。 */
  spcFirstLastPara?: boolean;
}

export interface TextBody extends TextBodyLayoutProperties {
  paragraphs: Paragraph[];
  /** 艺术字变形（bodyPr/prstTxWarp）；adj 为 avLst 里的 gd 名 → 数值 */
  warp?: TextWarp;
  editInfo?: TextBodyEditInfo;
}

/** OOXML 的百分比行距以字体单倍行高而非字号为基准。 */
export const DEFAULT_TEXT_LINE_HEIGHT = 1.2;

export interface TextWarp {
  /** 预设名，如 textArchUp / textWave1 */
  preset: string;
  /** avLst：adj / adj1 / adj2 → 原始数值（角度为 1/60000 度，比例为 1/100000） */
  adj: Record<string, number>;
  generationIssues?: readonly string[];
}

/** 编辑查询所需的项目符号来源语义；渲染仍只消费 Paragraph.bullet/bulletImage。 */
export type ParagraphBulletInfo =
  | { readonly kind: 'none' }
  | ({ readonly kind: 'char'; readonly char: string } & ParagraphBulletStyleInfo)
  | ({ readonly kind: 'autoNum'; readonly type: string; readonly startAt: number } & ParagraphBulletStyleInfo)
  | ({ readonly kind: 'image'; readonly rid: string; readonly src: string | null } & ParagraphBulletStyleInfo);

export interface ParagraphBulletStyleInfo {
  readonly color?: string | null;
  readonly font?: string | null;
  readonly size?: { readonly kind: 'percent' | 'points'; readonly value: number } | null;
}

/** DrawingML 段落制表位（a:pPr/a:tabLst/a:tab）。 */
export interface ParagraphTabStop {
  /** 距文本框内容左缘的绝对位置（px，由 EMU 换算）。 */
  pos: number;
  /** l=左对齐（默认）, ctr=居中, r=右对齐, dec=小数点对齐。 */
  align: 'l' | 'ctr' | 'r' | 'dec';
}

export interface Paragraph {
  align: 'left' | 'center' | 'right' | 'justify';
  lvl: number;
  marL: number;
  indent: number;
  bullet: string | null;
  /** 行高倍数；null 用默认 */
  lineHeight: number | null;
  spaceBefore: number;
  spaceAfter: number;
  runs: TextRun[];
  /** 项目符号独立样式 */
  bulletColor?: string | null;
  bulletFont?: string | null;
  /** 相对首个 run 字号的比例 */
  bulletSize?: number | null;
  /** 图片项目符号 */
  bulletImage?: string | null;
  /** 从右到左 */
  rtl?: boolean;
  /** 显式制表位表（按 pos 升序）；省略表示仅按默认制表间隔推进。 */
  tabs?: ParagraphTabStop[];
  /** 默认制表间隔（px，来自 pPr@defTabSz）；省略表示 OOXML 缺省 914400 EMU（96px）。 */
  defTabSz?: number;
  /** 只在 edit 解析保留；删除直接 pPr 时恢复继承链，而不是把有效值摊平。 */
  editInfo?: {
    inheritedParagraphProps: {
      level: number;
      align: Paragraph['align'];
      lineHeight: number | null;
      spaceBefore: number;
      spaceAfter: number;
      marginLeft: number;
      indent: number;
    };
    /** 来源 pPr 直接声明过的字段；清除不存在的直设格式必须保持严格 no-op。 */
    directParagraphProps: Partial<Record<'level' | 'align' | 'lineHeight' | 'spaceBefore' | 'spaceAfter' | 'marginLeft' | 'indent', true>>;
    /** pPr/defRPr 声明的字符字段位，对本段所有 run 生效。 */
    directRun: TextRunDirectFlags;
    /** 项目符号、方向等非工具栏段落字段的直设位。 */
    directLayout: ParagraphLayoutDirectFlags;
    /** 自动编号语义只在编辑模式保留，投影改级后据此重算同级续号。 */
    autoNumbering?: { readonly scheme: string; readonly startAt: number };
    /** 有效值与继承值分开保留，null 清除直设时不能退回来源直设。 */
    bullet: ParagraphBulletInfo;
    inheritedBullet: ParagraphBulletInfo;
  };
}

/**
 * 数学公式树 —— 与文件格式无关，OMML 与将来的 MathML 都归一到这里。
 * 渲染层据此做排版（需要文本测量，所以排版在渲染层而非解析层）。
 */
export type MathNode =
  /** 普通文本；sty 决定字形，变量默认斜体是数学排版的惯例 */
  | { kind: 'run'; text: string; sty?: 'p' | 'i' | 'b' | 'bi' }
  /** 分式；bar=带横线，lin=写成 a/b，noBar=上下堆叠无线，skw=斜杠 */
  | { kind: 'frac'; num: MathNode[]; den: MathNode[]; type?: 'bar' | 'noBar' | 'skw' | 'lin' }
  /** 根式；deg 为空表示平方根 */
  | { kind: 'rad'; deg: MathNode[]; base: MathNode[] }
  /** 上标 / 下标 / 上下标 */
  | { kind: 'script'; base: MathNode[]; sup?: MathNode[]; sub?: MathNode[] }
  /** 大算符（∑ ∏ ∫ …）；limLoc 决定上下限在正上下还是右侧 */
  | { kind: 'nary'; chr: string; sub: MathNode[]; sup: MathNode[]; base: MathNode[]; underOver: boolean }
  /** 括号组；sep 为多参数之间的分隔符 */
  | { kind: 'delim'; beg: string; end: string; sep: string; items: MathNode[][] }
  /** 矩阵 */
  | { kind: 'matrix'; rows: MathNode[][][] }
  /** 重音符（帽 / 波浪 / 矢量 …）与上下划线 */
  | { kind: 'acc'; chr: string; base: MathNode[]; below?: boolean }
  /** 上下限（lim / max 之类），pos 表示极限在下还是在上 */
  | { kind: 'lim'; base: MathNode[]; limit: MathNode[]; below: boolean }
  /** 多行公式组 */
  | { kind: 'stack'; rows: MathNode[][] };

/** DrawingML `ST_TextUnderlineType`；`none` 是显式关闭，其余 17 项保留原生精确样式。 */
export const TEXT_UNDERLINE_STYLES = Object.freeze([
  'none',
  'words',
  'sng',
  'dbl',
  'heavy',
  'dotted',
  'dottedHeavy',
  'dash',
  'dashHeavy',
  'dashLong',
  'dashLongHeavy',
  'dotDash',
  'dotDashHeavy',
  'dotDotDash',
  'dotDotDashHeavy',
  'wavy',
  'wavyHeavy',
  'wavyDbl',
] as const);
export const TEXT_STRIKE_STYLES = Object.freeze(['noStrike', 'sngStrike', 'dblStrike'] as const);
export const TEXT_CAPS_STYLES = Object.freeze(['none', 'all', 'small'] as const);
export type TextUnderlineStyle = (typeof TEXT_UNDERLINE_STYLES)[number];
export type TextStrikeStyle = (typeof TEXT_STRIKE_STYLES)[number];
export type TextCapsStyle = (typeof TEXT_CAPS_STYLES)[number];

/** 文字线性渐变（`a:gradFill/a:lin`）；angle 为 OOXML 角度（度，0 = 从左到右，顺时针）。 */
export interface TextGradientFill {
  angle: number;
  stops: GradientStop[];
  scaled: boolean;
}

export interface TextOutline {
  color: string;
  /** px */
  width: number;
  /**
   * 渐变描边（`a:ln/a:gradFill`）。非空时 `color` 是首个色标，供无法绘制渐变描边的
   * HTML 文本路径（`-webkit-text-stroke` 只接受颜色）使用。
   */
  gradientFill?: TextGradientFill | null;
}

export interface TextRun {
  text: string;
  /** 动态字段类型（如 slidenum）；显示文字只是跨应用缓存，字段身份不能被抹平。 */
  field?: string;
  b: boolean;
  i: boolean;
  u: boolean;
  strike: boolean;
  /** 精确下划线/删除线样式；旧消费者可继续读取上面的布尔兼容字段。 */
  underline?: TextUnderlineStyle;
  strikeType?: TextStrikeStyle;
  /** px */
  size: number;
  color: string;
  fonts: string[];
  /** 上下标：正数上标、负数下标（百分比） */
  baseline?: number;
  /** 字间距 px */
  spacing?: number;
  /** 全大写 / 小型大写 */
  caps?: TextCapsStyle;
  /** 文字描边 */
  outline?: TextOutline | null;
  /** 渐变文字：CSS background-image 值 */
  gradient?: string | null;
  /** 生成保存使用结构值；CSS 渐变只是兼容已有渲染器的投影。 */
  gradientFill?: TextGradientFill | null;
  /** 超链接 */
  link?: string;
  /** 文字高亮底色 */
  highlight?: string | null;
  underlineColor?: string | null;
  /** 文字阴影（CSS text-shadow） */
  shadow?: string | null;
  shadowEffect?: Effects['shadow'] | null;
  /** 来源包含展示模型无法完整表达的语义；无原包生成必须明确拒绝。 */
  generationIssues?: readonly string[];
  /**
   * 数学公式。非空时本 run 是一个不可断行的公式块，`text` 退化为线性文本，
   * 仅用于搜索与导出纯文本，渲染一律走公式树。
   */
  math?: MathNode[];
  /** 仅编辑解析保留；删除直接字符格式时用它恢复继承链的有效值。 */
  editInfo?: TextRunEditInfo;
}
