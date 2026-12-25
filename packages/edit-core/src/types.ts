import type {
  CellBorders,
  CustomGeometry,
  Effects,
  ElementBase,
  Fill,
  GeomSpec,
  ImageElement,
  OpcPackage,
  Paragraph,
  PlaceholderDirectFlags,
  TableCell,
  Presentation,
  ShapeCreationDefaults,
  ShapeElement,
  Slide,
  Stroke,
  Transition,
  TableCreationDefaults,
  SlideElement,
  TableStyleDefinition,
  TableStyleSettings,
  TextBody,
  TextRun,
  TextCapsStyle,
  TextStrikeStyle,
  TextUnderlineStyle,
  ThemeColorScheme,
  ThemeColorSlot,
  ThemeFontScheme,
  TextFontSlots,
  TextRunEditInfo,
} from '@web-ppt/core';
import type { EmphasisAnimationEffect, EntranceExitAnimationEffect } from './animation-catalog';
import type { ElementId, FractionalIndex, SlideId } from './identities';
import type { ElementAltTextOverrides, SectionState } from './common-object-slide-types';
import type { LayoutRecord } from './layout-types';
import type { MasterRecord } from './master-types';

export type { ElementId, FractionalIndex, SectionId, SlideId } from './identities';
export type {
  ElementAltTextOverrides,
  ElementAltTextState,
  SectionRecord,
  SectionState,
  SlideSizeState,
} from './common-object-slide-types';
export type {
  DesignTarget,
  LayoutCatalogItem,
  LayoutDesignState,
  LayoutDesignTarget,
  LayoutOverrides,
  LayoutPropertyState,
  LayoutRecord,
  MasterDesignTarget,
} from './layout-types';
export type {
  MasterCatalogItem,
  MasterDesignState,
  MasterOverrides,
  MasterParagraphPropertyInput,
  MasterParagraphPropertyOverrides,
  MasterParagraphStyle,
  MasterRecord,
  MasterRunPropertyOverrides,
  MasterTextLevelOverrides,
  MasterTextLevelState,
  MasterTextStyleOverrides,
} from './master-types';
export type EditableKind = 'full' | 'frame' | 'none';

export interface TableCellAddress {
  readonly r: number;
  readonly c: number;
}

export type TableRowId = string;
export type TableColumnId = string;
export interface TableCellRef {
  readonly row: TableRowId;
  readonly column: TableColumnId;
}

/** 来源行沿用坐标；新增行把稳定 rowId 编进 key，避免并发追加改变文字归属。 */
export type TableCellKey = `${number}:${number}` | `@${number}:${string}:${number}` | `!${string}`;
export type TableCellRowRef = number | TableRowId;
export type TableCellColumnRef = number | TableColumnId;

export interface ElementInsertionSource {
  readonly markup: string;
  readonly namespaces: Readonly<Record<string, string>>;
  /** 来源 spid 字符串 → 目标 part 新 spid。 */
  readonly spids: Readonly<Record<string, number>>;
  /** 未进入编辑记录的原始宿主仍需重编号，但不能按“已删除后代”裁掉。 */
  readonly unmodeledSpids?: readonly number[];
  readonly relationships?: readonly ElementInsertionRelationship[];
  readonly resources?: readonly ElementInsertionResource[];
  /** false 表示宿主只是空容器，后代要按当前模型层级分别插入或从来源树移动。 */
  readonly containsDescendants?: false;
}

export interface ElementInsertionRelationship {
  readonly sourceId: string;
  readonly targetId: string;
  readonly type: string;
  readonly target: string;
  readonly targetMode?: 'External';
}

export interface ElementInsertionResource {
  readonly targetPart: string;
  readonly hash: string;
  readonly mime: string;
  readonly extension: string;
  readonly bytes: string;
  /** true 表示该 part 由本编辑会话生成，撤销后保存必须删除。 */
  readonly created: boolean;
}

/** 图片替换与新增元素共用关系/媒体闭包，但不伪装成一棵新插入 XML 树。 */
export interface ElementImageReplacement {
  readonly src: string;
  readonly relationships: readonly ElementInsertionRelationship[];
  /** 大字节只在文档资源表存一份；历史 Patch 仅携带哈希引用。 */
  readonly resourceHash: string;
  /** 新建/粘贴图片的来源关系已被新 blip 取代；保存时不能继续把它当活跃引用。 */
  readonly suppressedRelationshipId?: string;
}

/** 要写入 PPTX 的嵌入字体条目；每个 style 槽位对应保存时的一个 fntdata 部件。 */
export interface FontEmbedResource {
  readonly subset?: boolean;
  readonly family: string;
  /** 字体字节的内容哈希；协同与历史只引用它 */
  readonly hash: string;
  /** 还原后的 sfnt MIME（font/ttf | font/otf） */
  readonly mime: string;
  /** 本条目覆盖的样式槽（PowerPoint 每槽一个 fntdata） */
  readonly styles: readonly { bold: boolean; italic: boolean }[];
  /** base64 编码的 sfnt 字节 */
  readonly bytes: string;
  /** 字体真实的 OS/2 fsType；EOT 容器头原样回写保留许可边界 */
  readonly fsType: number;
}

/**
 * 本会话要求写入保存的新建图表部件，按部件路径寻址（ppt/charts/chartN.xml 约定命名）。
 * patch 载荷携带 base64 字节（历史在内存；协同补丁传输面会剥离字节，对端按保存产物重建）。
 * 经典图只有 chart + workbook；现代图多一份经典回退图部件。
 */
export interface ChartAuthoringResource {
  /** 图表部件路径（ppt/charts/chartN.xml 或 chartExN.xml 语义由 kind 决定） */
  readonly part: string;
  readonly mime: string;
  readonly kind: string;
  /** base64 编码的图表部件字节 */
  readonly bytes: string;
  readonly workbook: { readonly part: string; readonly mime: string; readonly bytes: string };
  readonly fallback?: { readonly part: string; readonly mime: string; readonly bytes: string };
}

/** 页面背景会克隆未知扩展；因此除主图片外还要持有扩展引用的完整关系/资源闭包。 */
export interface SlideImageBackground extends ElementImageReplacement {
  readonly imageRelationshipId: string;
  readonly resourceHashes: readonly string[];
  /** 存在时必须能回证为当前页的真实 OPC 背景来源；是否保留 DPI 由此推导。 */
  readonly sourcePart?: string;
}

export type SlideSource = Omit<Slide, 'elements' | 'editInfo'>;
export type SlideOverrides = Omit<Partial<SlideSource>, 'animations'> & {
  extensions?: Record<string, unknown>;
  /** 稳定元素身份只存在编辑模型；投影时才恢复易失的数值 spid。 */
  animations?: readonly EditAnimationStep[];
};

type BaseOverrideKey = 'x' | 'y' | 'w' | 'h' | 'rot' | 'flipH' | 'flipV' | 'effects' | 'name' | 'scene3d';

export type LinkTarget =
  | {
      readonly kind: 'external';
      readonly href: string;
    }
  | {
      readonly kind: 'slide';
      readonly slideId: SlideId;
    };

/** 相对放映动作没有稳定目标页；可展示和跟随，但不能冒充可编辑 LinkTarget。 */
export interface RelativeLinkSource {
  readonly kind: 'relative';
  readonly action: 'next' | 'previous' | 'first' | 'last';
}

export interface UnsupportedLinkSource {
  readonly kind: 'unsupported';
}

export type LinkSourceValue = LinkTarget | RelativeLinkSource | UnsupportedLinkSource;
export type LinkOverride = LinkTarget | { readonly kind: 'none' };

export interface ElementLinkState {
  readonly value: LinkSourceValue | null;
  readonly source: LinkSourceValue | null;
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
  /** true 表示来源只能原样保留；设置新覆盖仍是显式、安全的替换。 */
  readonly sourceReadonly: boolean;
  readonly followable: boolean;
}

/**
 * 只允许覆盖可写字段。`path` / `clipPath` 是由 geom 与当前尺寸算出的派生值，
 * `id` / `editInfo` 则属于源文件身份，二者都不能进入覆盖层。
 */
export type ElementOverrides = Partial<Pick<ElementBase, BaseOverrideKey>> & {
  /** 按需能力的稀疏语义覆盖；命名空间由对应子路径负责校验。 */
  extensions?: Record<string, unknown>;
  altText?: ElementAltTextOverrides;
  /** 预设切换与调节值保持规范语义；path 仍由投影按当前 frame 求值。 */
  presetGeometry?: GeomSpec;
  /** 自定义几何是 path 的语义来源；path 本身仍保持派生字段，不能写入覆盖层。 */
  geometry?: CustomGeometry;
  /** 缺少字段表示来源；none 表示明确移除，不能用 undefined 混淆二者。 */
  link?: LinkOverride;
  /** 显式无填充用 Fill.none；缺少该字段才表示恢复来源/主题。 */
  fill?: Exclude<Fill, { type: 'image' }>;
  stroke?: ShapeElement['stroke'] | ImageElement['stroke'];
  openGeom?: ShapeElement['openGeom'];
  src?: ImageElement['src'];
  crop?: ImageElement['crop'];
  alpha?: ImageElement['alpha'];
  filter?: ImageElement['filter'];
  text?: TextOverride;
  /** 来源格按坐标、新增格按稳定行身份稀疏覆盖，避免结构 rebase 迁移文字。 */
  tableCells?: Record<TableCellKey, TableCellOverrides>;
  /** 表格行使用稳定身份稀疏追加；不复制整张 rows，未来可沿同一身份扩展中间插入。 */
  tableRows?: Record<TableRowId, TableRowInsertion>;
  /** 新增列与来源列分离；来源列身份由 #c{index} 确定性派生。 */
  tableColumns?: Record<TableColumnId, TableColumnInsertion>;
  tableRemovedRows?: Record<TableRowId, true>;
  tableRemovedColumns?: Record<TableColumnId, true>;
  tableRowHeights?: Record<TableRowId, number>;
  tableColumnWidths?: Record<TableColumnId, number>;
  /** 一旦存在便是完整合并真值；空数组明确表示拆掉全部来源合并。 */
  tableMerges?: readonly TableMergeRegion[];
  /** 缺少字段表示来源；SetTableStyle(null) 删除整份覆盖。 */
  tableStyle?: TableStyleSettings;
};

export interface ElementFillState {
  readonly value: Fill | null;
  readonly mixed: boolean;
  /** 任一目标存在直接覆盖时为 true；UI 可据此启用“恢复默认”。 */
  readonly direct: boolean;
}

export interface SlideBackgroundState {
  readonly value: Fill | null;
  readonly source: Fill | null;
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
}

export interface SlideHiddenState {
  readonly value: boolean;
  readonly source: boolean;
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
}

export interface SlideLayoutState {
  readonly value: string | null;
  readonly source: string | null;
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
}

export interface SlideNotesState {
  readonly value: string;
  readonly source: string;
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
}

export interface SlideTransitionState {
  readonly value: Transition | null;
  readonly source: Transition | null;
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
}

interface EditAnimationBase {
  readonly target: ElementId;
  readonly trigger: 'click' | 'withPrev' | 'afterPrev';
  readonly delayMs: number;
  readonly durationMs: number;
}

export type EditAnimationStep = EditAnimationBase &
  (
    | {
        readonly kind: 'entrance' | 'exit';
        readonly effect: Exclude<EntranceExitAnimationEffect, 'fly' | 'wipe' | 'zoom'>;
        readonly dir?: never;
        readonly motionPath?: never;
      }
    | {
        readonly kind: 'entrance' | 'exit';
        readonly effect: 'fly' | 'wipe';
        readonly dir?: 'l' | 'r' | 'u' | 'd';
        readonly motionPath?: never;
      }
    | {
        readonly kind: 'entrance' | 'exit';
        readonly effect: 'zoom';
        readonly dir?: 'in' | 'out';
        readonly motionPath?: never;
      }
    | {
        readonly kind: 'emphasis';
        readonly effect: EmphasisAnimationEffect;
        readonly dir?: never;
        readonly motionPath?: never;
      }
    | {
        readonly kind: 'motion';
        readonly effect?: never;
        readonly dir?: never;
        readonly motionPath: readonly (readonly [number, number])[];
      }
  );

export interface SlideAnimationState {
  readonly value: readonly EditAnimationStep[];
  readonly source: readonly EditAnimationStep[];
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
  /** true 表示来源含不可稳定寻址或尚未开放的时间树节点；未触碰时仍会原样保留。 */
  readonly sourceReadonly: boolean;
}

export interface ElementStrokeState {
  readonly value: Stroke | null;
  readonly mixed: boolean;
  /** 任一目标存在直接覆盖时为 true；显式无描边同样属于直接覆盖。 */
  readonly direct: boolean;
}

export interface ElementEffectsState {
  readonly value: Effects;
  readonly mixed: boolean;
  /** 空对象也是直接效果：它用于屏蔽版式或主题继承。 */
  readonly direct: boolean;
}

export type ImageCrop = NonNullable<ImageElement['crop']>;

export interface ElementCropState {
  readonly value: ImageElement['crop'];
  readonly mixed: boolean;
  /** 全零裁剪仍是直接格式；只有 SetCrop(null) 才恢复来源。 */
  readonly direct: boolean;
}

export interface ElementPresetGeometryState {
  readonly value: GeomSpec | null;
  readonly source: GeomSpec | null;
  readonly mixed: boolean;
  readonly sourceMixed: boolean;
  readonly direct: boolean;
}

export interface TableCellOverrides {
  text?: TextOverride;
  fill?: Fill | null;
  borders?: CellBorders;
  margins?: [number, number, number, number];
  vAlign?: 'top' | 'middle' | 'bottom';
  vert?: NonNullable<TableCell['vert']>;
}

export interface TableRowInsertion {
  readonly order: FractionalIndex;
  /** 来源行只提供空白格的格式模板；身份和文字不会被复制。 */
  readonly template?: number;
}

export interface TableColumnInsertion {
  readonly order: FractionalIndex;
  readonly template?: number;
}

export interface TableMergeRegion {
  readonly from: TableCellRef;
  readonly to: TableCellRef;
}

export interface TextMark {
  readonly from: number;
  readonly to: number;
  readonly props: Omit<TextRun, 'text'>;
  /** 公式在编辑字符串里只占一个原子，线性文本另存用于投影与导出。 */
  readonly atomText?: string;
  /** 来源身份让保存层尽量复用原始 rPr / fld / 公式节点。 */
  readonly source?: { readonly paragraph: number; readonly run: number };
  /** 只有来源内容本身能克隆 fld/公式；新输入只借 source 继承 rPr。 */
  readonly preserveSource?: true;
  /** 用户对来源 rPr 的稀疏覆盖；null 表示删除直接格式、回到继承。 */
  readonly runOverrides?: RunPropertyOverrides;
  /** 先删除来源 rPr 的全部视觉直设，再叠加 runOverrides；链接与字段身份不属于格式。 */
  readonly clearDirectFormatting?: true;
  /** 删除直接格式后用于恢复继承所得的有效值；只含字符格式 P0 字段。 */
  readonly inheritedProps?: RunProperties;
  /** 完整继承字符元数据；改级后不能继续沿用旧层级的非面板字段。 */
  readonly inheritedRunProps?: TextRunEditInfo['inheritedRunProps'];
  /** 继承字体可能分别含 latin/ea/cs，不能为面板的单字体值而丢掉回退栈。 */
  readonly inheritedFonts?: readonly string[];
  /** 去重字体栈不足以还原脚本槽；清除 font 直设与换级重基必须保留槽位身份。 */
  readonly inheritedFontSlots?: TextFontSlots;
  /** 只说明来源链接不可安全编辑，不携带原始 action 或危险 URL。 */
  readonly sourceLinkReadonly?: true;
}

export interface RunProperties {
  readonly font: string | null;
  readonly size: number;
  readonly color: string;
  readonly b: boolean;
  readonly i: boolean;
  readonly u: boolean;
  readonly strike: boolean;
  readonly underline: TextUnderlineStyle;
  readonly strikeType: TextStrikeStyle;
  readonly highlight: string | null;
  /** 编辑 API 沿用统一 Schema 的 CSS px；保存时换算为 `a:rPr@spc` 的 1/100 pt。 */
  readonly spacing: number;
  readonly caps: TextCapsStyle;
  /** 百分比；30 表示上移 30%，-25 表示下移 25%。 */
  readonly baseline: number;
}

export interface RunPropertyOverrides {
  readonly font?: string | null;
  readonly size?: number | null;
  readonly color?: string | null;
  readonly b?: boolean | null;
  readonly i?: boolean | null;
  readonly u?: boolean | null;
  readonly strike?: boolean | null;
  /** 精确样式优先；不能与对应的旧布尔字段同时传入。 */
  readonly underline?: TextUnderlineStyle | null;
  readonly strikeType?: TextStrikeStyle | null;
  readonly highlight?: string | null;
  readonly spacing?: number | null;
  readonly caps?: TextCapsStyle | null;
  readonly baseline?: number | null;
  /** null 恢复来源；none 明确去掉选区链接。 */
  readonly link?: LinkOverride | null;
}

/** 外部富文本进入模型前的最小白名单；不允许携带 OOXML 来源或 DOM 身份。 */
export interface TextFragmentMark {
  readonly from: number;
  readonly to: number;
  readonly props: RunPropertyOverrides;
}

export interface TextFragmentParagraph {
  readonly text: string;
  readonly marks: readonly TextFragmentMark[];
  /** 只有复制了完整段落时存在；局部文字不会意外带走列表语义。 */
  readonly bullet?: ParagraphBullet;
}

export interface TextFragment {
  readonly paragraphs: readonly TextFragmentParagraph[];
}

export interface RunPropertyState<T> {
  readonly value: T | null;
  readonly mixed: boolean;
}

export interface RunPropertiesState {
  readonly font: RunPropertyState<string>;
  readonly size: RunPropertyState<number>;
  readonly color: RunPropertyState<string>;
  readonly b: RunPropertyState<boolean>;
  readonly i: RunPropertyState<boolean>;
  readonly u: RunPropertyState<boolean>;
  readonly strike: RunPropertyState<boolean>;
  readonly underline: RunPropertyState<TextUnderlineStyle>;
  readonly strikeType: RunPropertyState<TextStrikeStyle>;
  readonly highlight: RunPropertyState<string>;
  readonly spacing: RunPropertyState<number>;
  readonly caps: RunPropertyState<TextCapsStyle>;
  readonly baseline: RunPropertyState<number>;
}

export type RunLinkState = ElementLinkState;

export type ParagraphAutoNumberType =
  | 'alphaLcParenBoth'
  | 'alphaLcParenR'
  | 'alphaLcPeriod'
  | 'alphaUcParenBoth'
  | 'alphaUcParenR'
  | 'alphaUcPeriod'
  | 'arabic1Minus'
  | 'arabic2Minus'
  | 'arabicDbPeriod'
  | 'arabicDbPlain'
  | 'arabicParenBoth'
  | 'arabicParenR'
  | 'arabicPeriod'
  | 'arabicPlain'
  | 'circleNumDbPlain'
  | 'circleNumWdBlackPlain'
  | 'circleNumWdWhitePlain'
  | 'ea1ChsPeriod'
  | 'ea1ChsPlain'
  | 'ea1ChtPeriod'
  | 'ea1ChtPlain'
  | 'ea1JpnChsDbPeriod'
  | 'ea1JpnKorPeriod'
  | 'ea1JpnKorPlain'
  | 'hebrew2Minus'
  | 'hindiAlpha1Period'
  | 'hindiAlphaPeriod'
  | 'hindiNumParenR'
  | 'hindiNumPeriod'
  | 'romanLcParenBoth'
  | 'romanLcParenR'
  | 'romanLcPeriod'
  | 'romanUcParenBoth'
  | 'romanUcParenR'
  | 'romanUcPeriod'
  | 'thaiAlphaParenBoth'
  | 'thaiAlphaParenR'
  | 'thaiAlphaPeriod'
  | 'thaiNumParenBoth'
  | 'thaiNumParenR'
  | 'thaiNumPeriod';

export type ParagraphBulletSize = {
  readonly kind: 'percent' | 'points';
  readonly value: number;
};

export interface ParagraphBulletStyle {
  readonly color?: string | null;
  readonly font?: string | null;
  readonly size?: ParagraphBulletSize | null;
}

export type ParagraphBullet =
  | {
      readonly kind: 'none';
    }
  | ({
      readonly kind: 'char';
      readonly char: string;
    } & ParagraphBulletStyle)
  | ({
      readonly kind: 'autoNum';
      readonly type: ParagraphAutoNumberType;
      readonly startAt?: number;
    } & ParagraphBulletStyle)
  | ({
      readonly kind: 'blip';
      readonly image: { readonly src: string };
    } & ParagraphBulletStyle);

export type ParagraphBulletInput =
  | ParagraphBullet
  | ({
      readonly kind: 'blip';
      readonly image: {
        readonly bytes: Uint8Array;
        readonly mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
      };
    } & ParagraphBulletStyle);

export interface ParagraphPropertyOverrides {
  readonly level?: number | null;
  readonly align?: Paragraph['align'] | null;
  readonly lineHeight?: number | null;
  readonly spaceBefore?: number | null;
  readonly spaceAfter?: number | null;
  readonly marginLeft?: number | null;
  readonly indent?: number | null;
  /** null 删除本层项目符号直设；显式无项目符号会使用独立的 none 语义。 */
  readonly bullet?: ParagraphBullet | null;
}

export type ParagraphPropertyInput = Omit<ParagraphPropertyOverrides, 'bullet'> & {
  readonly bullet?: ParagraphBulletInput | null;
};

export interface ParagraphProperties {
  readonly level: number;
  readonly align: Paragraph['align'];
  readonly lineHeight: number | null;
  readonly spaceBefore: number;
  readonly spaceAfter: number;
  readonly marginLeft: number;
  readonly indent: number;
}

export interface ParagraphPropertiesState {
  readonly level: RunPropertyState<number>;
  readonly align: RunPropertyState<Paragraph['align']>;
  readonly lineHeight: RunPropertyState<number>;
  readonly spaceBefore: RunPropertyState<number>;
  readonly spaceAfter: RunPropertyState<number>;
  readonly marginLeft: RunPropertyState<number>;
  readonly indent: RunPropertyState<number>;
  readonly bullet: RunPropertyState<ParagraphBullet>;
}

export type TextBodyAutoFit = 'none' | 'normal' | 'shape';

export interface TextBodyProperties {
  readonly anchor: TextBody['anchor'];
  readonly insets: readonly [number, number, number, number];
  readonly wrap: boolean;
  readonly vert: NonNullable<TextBody['vert']>;
  readonly anchorCtr: boolean;
  readonly columns: number;
  readonly columnGap: number;
  readonly autoFit: TextBodyAutoFit;
}

export interface TextBodyPropertyOverrides {
  readonly anchor?: TextBodyProperties['anchor'] | null;
  readonly insets?: TextBodyProperties['insets'] | null;
  readonly wrap?: boolean | null;
  readonly vert?: TextBodyProperties['vert'] | null;
  readonly anchorCtr?: boolean | null;
  readonly columns?: number | null;
  readonly columnGap?: number | null;
  readonly autoFit?: TextBodyAutoFit | null;
}

export interface FlatTextParagraph {
  readonly text: string;
  readonly props: Omit<Paragraph, 'runs'>;
  readonly marks: readonly TextMark[];
  readonly sourceParagraph?: number;
  /** 用户对来源 pPr 的稀疏覆盖；null 表示删除直接格式、回到继承。 */
  readonly paragraphOverrides?: ParagraphPropertyOverrides;
  /** 删除直接段落格式后恢复的继承有效值。 */
  readonly inheritedParagraphProps?: ParagraphProperties;
  /** 来源 pPr 的直接字段集合，用于区分“删除直设”与严格 no-op。 */
  readonly directParagraphProps?: Readonly<Partial<Record<keyof ParagraphProperties, true>>>;
  /** 来源结构语义不混入 props，避免把自动编号派生字符串当字符项目符号。 */
  readonly sourceBullet?: ParagraphBullet;
  readonly inheritedBullet?: ParagraphBullet;
  /** 上传图片项目符号的 OPC 关系闭包；字节只由 imageResources 按哈希持有。 */
  readonly bulletImageOverride?: ElementImageReplacement;
}

export type TextBodyOverride = Omit<TextBody, 'paragraphs' | 'editInfo'>;

export type TextOverride =
  | {
      readonly kind: 'empty';
      /** 清空文字后仍保留 bodyPr 的有效值，属性面板不能因此失去编辑入口。 */
      readonly body?: TextBodyOverride;
      readonly bodyOverrides?: TextBodyPropertyOverrides;
    }
  | {
      readonly kind: 'flat';
      readonly body: TextBodyOverride;
      /** 只记录用户触碰过的 bodyPr 字段；null 表示清除本层直设。 */
      readonly bodyOverrides?: TextBodyPropertyOverrides;
      readonly paragraphs: readonly FlatTextParagraph[];
    };

export interface ElementMeta {
  geom?: GeomSpec;
  customGeometry?: CustomGeometry;
  ph?: { type: string; idx?: string };
  placeholderDirect?: PlaceholderDirectFlags;
  /** 旧版式解绑时需要固定的继承效果；普通未编辑投影仍沿用 core 既有语义。 */
  placeholderInheritedEffects?: Effects;
  origin?: { part: string; spid: number };
  locked?: boolean;
  /** 来源文件只禁止移动；与宿主设置的通用 locked 分开，避免误伤其他编辑。 */
  moveLocked?: boolean;
  /** 空文字形状的编辑格式入口；首次输入后由 flat override 接管。 */
  textTemplate?: TextBody;
  /** 会话中新建的元素没有保存基线宿主；撤销时不能把它误记成来源删除。 */
  created?: boolean;
  /** 新建普通形状的 p:style 使用主题引用；换母版时其有效默认值必须重新求值。 */
  themeDefaultShape?: true;
  /** 页眉页脚字段的内容属于页面，几何与空白格式仍来自当前版式。 */
  fieldPlaceholder?: true;
  /** 仅新建树根携带；保存从初始基线重建时据此重新插入宿主。 */
  insertion?: ElementInsertionSource;
  /** 只承载当前有效替换资源；历史中的旧闭包不会污染活跃 OPC 图。 */
  imageReplacement?: ElementImageReplacement;
  hiddenByUser?: boolean;
  editable: EditableKind;
  /** true 表示节点只来自母版/版式投影，不属于 slide XML 的可持久内容树。 */
  inherited?: true;
  /** 来源存在无法安全映射的链接；覆盖层缺失时查询为只读来源。 */
  sourceLinkReadonly?: true;
  /** 来源 XML 中的直属父级；结构编辑后保存层据此移动原宿主而不是克隆内容。 */
  sourceParent?: SlideId | ElementId;
}

export interface ElementRecord {
  id: ElementId;
  parent: SlideId | ElementId;
  /** 解析得到的来源绘制序；编辑命令不得修改 */
  z: FractionalIndex;
  /** 仅当用户改变层级时存在；删除后重新落回来源序可以释放这份稀疏状态 */
  order?: FractionalIndex;
  /** 解析得到的源值；编辑命令不得修改 */
  src: SlideElement;
  /** 仅保存用户明确改过的字段 */
  ovr: ElementOverrides;
  meta: ElementMeta;
  /** 只有 group 存在；顺序与 z 严格一致 */
  children?: ElementId[];
}

/** 已删除根只保留最小写回锚点；完整子树由历史 patch 持有，避免模型重复占用内存。 */
export interface RemovedElementRecord {
  id: ElementId;
  parent: SlideId | ElementId;
  meta: ElementMeta;
  /** 删除树在来源 slide part 中占用的全部 spid；保存期用它清理 timing/build 悬空引用。 */
  sourceSpids?: readonly number[];
}

export interface SlideRecord {
  id: SlideId;
  src: SlideSource;
  ovr: SlideOverrides;
  /** 来源查询使用稳定元素身份；原始数值动画仍留在 src 供未触碰投影与字节直通。 */
  sourceAnimations?: readonly EditAnimationStep[];
  sourceAnimationsReadonly?: true;
  /** 大字节留在 imageResources；页面历史只持有这个关系闭包与哈希。 */
  backgroundImage?: SlideImageBackground;
  children: ElementId[];
  /** 页序变化时只需失效这些动态字段及祖先，避免把页尾全部元素推给视图订阅者。 */
  dynamicSlideNumbers: ElementId[];
  /** 相对页序动作或稳定 part 跳转；插页后由投影层重新解析目标序号。 */
  dynamicSlideLinks: ElementId[];
  origin: { part: string } | null;
  notes?: SlideNotesBinding;
  layoutId?: string;
  /** 首次打开或创建时的版式来源；layoutId 改变不应覆写这份查询/撤销基线。 */
  sourceLayoutId?: string;
  /** 解析期已确认背景来自 slide XML，而非旧版式的有效值。 */
  sourceDirectBackground?: true;
  /** 解析期已确认转场来自 slide XML。 */
  sourceDirectTransition?: true;
  /** 来源页面自身屏蔽母版图形；只换关系不能改变这一页级语义。 */
  sourceHideMasterShapes?: true;
  /** 仅会话中新页存在；保存层据此物化 OPC part 与 presentation 引用。 */
  creation?: SlideCreation;
  /** 解析期已在当前页主题/颜色映射上求值，新增形状无需理解 OOXML 主题。 */
  defaultShape?: ShapeCreationDefaults;
  /** 解析期已在当前页主题/默认表样式上求值，新增表格无需理解 OOXML 样式层。 */
  defaultTable?: TableCreationDefaults;
  /** 当前页主题求值后的公开表样式目录。 */
  tableStyles?: TableStyleDefinition[];
}

export interface ThemeFontCollectionOverrides {
  latin?: string;
  ea?: string;
  cs?: string;
  scripts?: Record<string, string>;
}

export interface ThemeOverrides {
  colors?: Partial<Record<ThemeColorSlot, string>>;
  fonts?: {
    major?: ThemeFontCollectionOverrides;
    minor?: ThemeFontCollectionOverrides;
  };
}

/** src 永远是解析来源，用户更改只进入稀疏 ovr。 */
export interface ThemeRecord {
  id: string;
  name: string;
  src: { colors: ThemeColorScheme; fonts: ThemeFontScheme };
  ovr: ThemeOverrides;
}

export interface ThemeState {
  id: string;
  name: string;
  colors: ThemeColorScheme;
  fonts: ThemeFontScheme;
  source: { colors: ThemeColorScheme; fonts: ThemeFontScheme };
  mixed: false;
  direct: boolean;
}

export interface SlideNotesBinding {
  readonly sourcePart?: string;
  readonly targetPart: string;
  readonly relationshipId: string;
}

export interface SlideCreation {
  readonly layoutPart: string;
  readonly layoutRelationshipId: string;
  /** 页面副本从该不可变来源 part 起步；副本链在命令期展平，避免保存依赖页序。 */
  readonly duplicateSourcePart?: string;
  /** 副本链展平到最初 notes 基线，目标 notes 因而不依赖中间副本是否已物化。 */
  readonly duplicateNotesSourcePart?: string;
  readonly duplicateNotesPart?: string;
  /** 来源基线中已在复制时删除的宿主；新增宿主仍由 insertion 的存活树决定。 */
  readonly duplicateRemovedSpids?: readonly number[];
  /** 结构删除只需根 spid；动画引用还可能指向已随组删除的后代。 */
  readonly duplicateRemovedAnimationSpids?: readonly number[];
  readonly presentationSlideId: number;
  readonly presentationRelationshipId: string;
  /** 锚点页在 presentation.xml 中的数值 id；section 写回以它定位。 */
  readonly sectionAfterSlideId?: number;
}

export interface EditDocMeta {
  /** 原始字体部件清单使移除后的撤销可以从保存基线恢复字节。 */
  readonly sourceFontParts?: readonly string[];
  sourceShow?: { options: NonNullable<Presentation['show']>; order: string[] };
  width: number;
  height: number;
  source: Presentation['source'];
  /** true 表示缺少可靠写回上下文，只能安全查看 */
  readonly: boolean;
  /** 来源演示文稿的表样式 part；省略表示保存时按需创建标准 part。 */
  tableStylesPart?: string;
  sourceWidth: number;
  sourceHeight: number;
}

export interface EditIdentityRange {
  /** 划分区间前的全局首值；恢复时据此重算当前 slot 的精确边界。 */
  base: number;
  maximum: number;
  next: number;
  end: number;
  step: number;
}

/** 协同分配状态随恢复日志持久化；ranges 是各类 OOXML 数值身份的互斥游标。 */
export interface EditIdentityAllocation {
  replicaId: string;
  prefix: string;
  slot: number;
  count: number;
  /** 与补丁事务一起进入恢复帧，进程重开后不能复用旧消息序号或 Lamport 时间。 */
  clock: number;
  sequence: number;
  ranges: Record<string, EditIdentityRange>;
}

/** 会话内身份分配状态必须随文档持久化，否则恢复后会复用旧 id。 */
export interface EditIdentity {
  prefix: string;
  nextSlide: number;
  nextElement: number;
  /** part 内 cNvPr@id 分配状态；首次新增时才从保留 XML 求最大值。 */
  nextSpid: Record<string, number>;
  /** 四项均惰性初始化，未使用新增/复制页能力时不扫描任何保存期身份。 */
  nextSlidePart?: number;
  nextNotesPart?: number;
  nextPresentationSlideId?: number;
  nextPresentationRelationship?: number;
  allocation?: EditIdentityAllocation;
}

/** 只保存首次触碰的 XML part；必须随文档 structuredClone 才能在 Worker 中正确撤销后保存。 */
export interface EditSaveState {
  baselines: Record<string, Uint8Array>;
  createdParts: string[];
  /** 首次打开时的页 part 顺序；用 O(n) 纯数据比较识别页序编辑，不让普通保存解析 presentation.xml。 */
  sourceSlideParts: string[];
}

export interface EditDoc {
  /** 文档级共享语义的稀疏覆盖；独立于页面和元素的生命周期。 */
  extensions?: Record<string, unknown>;
  meta: EditDocMeta;
  identity: EditIdentity;
  slides: Record<SlideId, SlideRecord>;
  slideOrder: SlideId[];
  sections: SectionState;
  layouts: Record<string, LayoutRecord>;
  layoutOrder: string[];
  masters: Record<string, MasterRecord>;
  masterOrder: string[];
  themes: Record<string, ThemeRecord>;
  themeOrder: string[];
  elements: Record<ElementId, ElementRecord>;
  removedElements: Record<ElementId, RemovedElementRecord>;
  /** 被移出模型的原生框架身份；副本和延迟扩展仍需定位它，不参与 XML 删除计划。 */
  retainedElementOrigins?: Record<
    ElementId,
    {
      readonly part: string;
      readonly spid: number;
      readonly sourcePart?: string;
    }
  >;
  /** 会话图片按内容寻址；未被当前元素引用的条目仍可供历史逆向 Patch 恢复。 */
  imageResources: Record<string, ElementInsertionResource>;
  /**
   * 本会话要求写入保存的嵌入字体，按内容寻址；patch 载荷只携带哈希引用。
   * 字节已是还原后的 sfnt（写入时再封 EOT 容器）；许可检查在登记时完成，
   * 保存计划只输出这里仍然存在的条目。
   */
  fontResources?: Record<string, FontEmbedResource>;
  chartResources?: Record<string, ChartAuthoringResource>;
  readonly package: OpcPackage | null;
  saveState: EditSaveState;
}

export interface CreateDocOptions {
  /** 测试、协同或外部存储需要可预测身份时显式指定；省略时每份文档自动唯一 */
  idPrefix?: string;
}

export interface ProjectionInvalidation {
  dirtyElements: Set<ElementId>;
  dirtySlides: Set<SlideId>;
}
