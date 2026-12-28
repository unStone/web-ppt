import { attr, kid, walk } from '../xml';
import type { ColorChangeRule } from '../image/color-change';
import type { ColorCtx } from './color';
import { bindLstStyleImageResolver, extractLstStyle } from './text';
import type { LevelStyles, ThemeFonts } from './text';
import type { ImageMetadata } from '../image-metadata';
import { findPlaceholderByIdentity } from '../placeholder-match';
import type { Fill, TextBody } from '../types';
import { parseThemeSource, themeColorsForInheritance } from './theme-catalog';

/** external：TargetMode="External"，target 保持原文；否则 target 已解析为包内绝对路径 */
export type Rels = Record<string, { type: string; target: string; external?: true }>;

export interface PptxPackageReader {
  readonly files?: Readonly<Record<string, Uint8Array>>;
  xml(path: string): Element | null;
  rels(partPath: string): Rels;
  blobUrl(path: string, mime: string): string | null;
  mediaUrl(path: string): string | null;
  mediaUrlWithColorChanges?(path: string, rules: readonly ColorChangeRule[]): string | null;
  imageMetadata(path: string): ImageMetadata | null;
}

export interface Theme {
  colors: Record<string, string>;
  fonts: ThemeFonts;
  fillStyles: Element[];
  lnStyles: Element[];
  effectStyles: Element[];
  bgFillStyles: Element[];
}

export interface PhInfo {
  type: string | null;
  idx: string | null;
  sp: Element;
}

export interface Env {
  pkg: PptxPackageReader;
  ctx: ColorCtx;
  theme: Theme;
  rels: Rels;
  partPath: string;
  docDefaults: LevelStyles;
  masterStyles: { title: LevelStyles; body: LevelStyles; other: LevelStyles };
  layoutPh: PhInfo[];
  masterPh: PhInfo[];
  slideNum: number;
  tableStyles: Element | null;
  hiddenPh: Set<string>;
  slideIdMap: Record<string, number>;
  edit: boolean;
  /** 仅版式目录解析开启；为九级占位符建立一次共享输入模板，不放大每页模型。 */
  layoutCatalog?: boolean;
  /** 同一页大量文本框通常共享九级样式；按值驻留可避免编辑快照重复深拷贝。 */
  textLevelTemplateCache?: Map<string, TextBody>;
  /** 来自祖先 p:grpSpPr 的填充，供子形状 <a:grpFill/> 继承。 */
  groupFill?: Fill | null;
}

export interface SlideInheritance {
  layoutPath: string | null;
  layoutRoot: Element | null;
  masterPath: string | null;
  masterRoot: Element | null;
  masterTree: Element | null;
  layoutTree: Element | null;
  envFor: (partPath: string | null, phAware: boolean) => Env;
}

export type SharedDocDefaults = Map<string, LevelStyles>;

export function relByType(rels: Rels, suffix: string): string | null {
  for (const relationship of Object.values(rels)) {
    if (relationship.type.endsWith(suffix)) return relationship.target;
  }
  return null;
}

function parseTheme(root: Element | null): Theme {
  const source = parseThemeSource(root);
  const format = walk(root, 'themeElements', 'fmtScheme');
  const elements = (name: string): Element[] => {
    const out: Element[] = [];
    for (let current = kid(format, name)?.firstElementChild ?? null; current; current = current.nextElementSibling) out.push(current);
    return out;
  };
  return {
    colors: themeColorsForInheritance(source),
    fonts: source.fonts,
    fillStyles: elements('fillStyleLst'),
    lnStyles: elements('lnStyleLst'),
    effectStyles: elements('effectStyleLst'),
    bgFillStyles: elements('bgFillStyleLst'),
  };
}

function partImageResolver(pkg: PptxPackageReader, partPath: string): (rid: string) => string | null {
  return (rid) => {
    const target = pkg.rels(partPath)[rid]?.target;
    return target ? pkg.mediaUrl(target) : null;
  };
}

function collectPh(tree: Element | null, resolveImage?: (rid: string) => string | null): PhInfo[] {
  const out: PhInfo[] = [];
  for (const shape of Array.from(tree?.children ?? []).filter((node) => node.localName === 'sp')) {
    const placeholder = walk(shape, 'nvSpPr', 'nvPr', 'ph');
    if (placeholder) {
      bindLstStyleImageResolver(walk(shape, 'txBody', 'lstStyle'), resolveImage);
      out.push({ type: attr(placeholder, 'type'), idx: attr(placeholder, 'idx'), sp: shape });
    }
  }
  return out;
}

export function findPh(list: PhInfo[], type: string | null, idx: string | null): Element | null {
  return findPlaceholderByIdentity(list, (placeholder) => placeholder, { type, idx })?.sp ?? null;
}

export function slideInheritance(
  pkg: PptxPackageReader,
  slideRoot: Element | null,
  layoutPath: string | null,
  presentationRoot: Element,
  tableStyles: Element | null,
  slideIdMap: Record<string, number>,
  slideNum: number,
  edit: boolean,
  sharedDocDefaults?: SharedDocDefaults,
): SlideInheritance {
  const layoutRoot = layoutPath ? pkg.xml(layoutPath) : null;
  const layoutRels = layoutPath ? pkg.rels(layoutPath) : {};
  const masterPath = layoutPath ? relByType(layoutRels, '/slideMaster') : null;
  const masterRoot = masterPath ? pkg.xml(masterPath) : null;
  return buildInheritance(
    pkg,
    slideRoot,
    layoutPath,
    layoutRoot,
    masterPath,
    masterRoot,
    presentationRoot,
    tableStyles,
    slideIdMap,
    slideNum,
    edit,
    sharedDocDefaults,
  );
}

/** 母版目录必须从母版本身求值；借用任一直属版式会把 clrMapOvr、hf 和背景倒灌进母版。 */
export function masterInheritance(
  pkg: PptxPackageReader,
  masterPath: string,
  presentationRoot: Element,
  tableStyles: Element | null,
  slideIdMap: Record<string, number>,
  slideNum: number,
  edit: boolean,
  sharedDocDefaults?: SharedDocDefaults,
): SlideInheritance {
  return buildInheritance(
    pkg,
    null,
    null,
    null,
    masterPath,
    pkg.xml(masterPath),
    presentationRoot,
    tableStyles,
    slideIdMap,
    slideNum,
    edit,
    sharedDocDefaults,
  );
}

function buildInheritance(
  pkg: PptxPackageReader,
  slideRoot: Element | null,
  layoutPath: string | null,
  layoutRoot: Element | null,
  masterPath: string | null,
  masterRoot: Element | null,
  presentationRoot: Element,
  tableStyles: Element | null,
  slideIdMap: Record<string, number>,
  slideNum: number,
  edit: boolean,
  sharedDocDefaults?: SharedDocDefaults,
): SlideInheritance {
  const masterRels = masterPath ? pkg.rels(masterPath) : {};
  const themePath = masterPath ? relByType(masterRels, '/theme') : null;
  const theme = parseTheme(themePath ? pkg.xml(themePath) : null);
  const clrMap: Record<string, string> = {};
  const clrMapElement = kid(masterRoot, 'clrMap');
  if (clrMapElement) {
    for (const attribute of Array.from(clrMapElement.attributes)) clrMap[attribute.localName] = attribute.value;
  }
  const override = walk(slideRoot, 'clrMapOvr', 'overrideClrMapping') ?? walk(layoutRoot, 'clrMapOvr', 'overrideClrMapping');
  if (override) for (const attribute of Array.from(override.attributes)) clrMap[attribute.localName] = attribute.value;
  const ctx: ColorCtx = { theme: theme.colors, clrMap };
  // defaultTextStyle 可以引用主题字体和方案色；共享已求值结果时必须包含完整颜色映射上下文。
  const defaultsKey = `${themePath ?? ''}\0${Object.entries(clrMap)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${value}`)
    .join(';')}`;
  const masterResolveImage = masterPath ? partImageResolver(pkg, masterPath) : undefined;
  const layoutResolveImage = layoutPath ? partImageResolver(pkg, layoutPath) : undefined;
  let docDefaults = sharedDocDefaults?.get(defaultsKey);
  if (!docDefaults) {
    docDefaults = { lvls: [] };
    const defaults = extractLstStyle(
      kid(presentationRoot, 'defaultTextStyle'),
      ctx,
      theme.fonts,
      partImageResolver(pkg, 'ppt/presentation.xml'),
    );
    docDefaults.def = defaults.def;
    docDefaults.lvls = defaults.lvls;
    sharedDocDefaults?.set(defaultsKey, docDefaults);
  }
  const textStyles = kid(masterRoot, 'txStyles');
  const masterStyles = {
    title: extractLstStyle(kid(textStyles, 'titleStyle'), ctx, theme.fonts, masterResolveImage),
    body: extractLstStyle(kid(textStyles, 'bodyStyle'), ctx, theme.fonts, masterResolveImage),
    other: extractLstStyle(kid(textStyles, 'otherStyle'), ctx, theme.fonts, masterResolveImage),
  };
  const masterTree = walk(masterRoot, 'cSld', 'spTree');
  const layoutTree = walk(layoutRoot, 'cSld', 'spTree');
  const layoutPh = collectPh(layoutTree, layoutResolveImage);
  const masterPh = collectPh(masterTree, masterResolveImage);
  const hiddenPh = new Set<string>();
  const textLevelTemplateCache = edit ? new Map<string, TextBody>() : undefined;
  const headerFooter = kid(layoutRoot, 'hf') ?? kid(masterRoot, 'hf');
  if (headerFooter) {
    for (const type of ['sldNum', 'ftr', 'dt', 'hdr']) {
      if (attr(headerFooter, type) === '0') hiddenPh.add(type);
    }
  }
  const envFor = (partPath: string | null, phAware: boolean): Env => ({
    pkg,
    ctx,
    theme,
    rels: partPath ? pkg.rels(partPath) : {},
    partPath: partPath ?? '',
    docDefaults,
    masterStyles,
    layoutPh: phAware ? layoutPh : [],
    masterPh: phAware ? masterPh : [],
    slideNum,
    tableStyles,
    hiddenPh,
    slideIdMap,
    edit,
    textLevelTemplateCache,
  });
  return { layoutPath, layoutRoot, masterPath, masterRoot, masterTree, layoutTree, envFor };
}
