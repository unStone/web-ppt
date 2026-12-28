import { THEME_COLOR_SLOTS, type OpcPackage, type ThemeColorSlot } from '@web-ppt/core';
import { ZipSafetyError, safeUnzipSync, type ZipLimitOptions } from '@web-ppt/core/zip';
import { listThemes, queryTheme, type Editor, type SetThemeCommand, type ThemeState } from '@web-ppt/edit-core';
import { disposeOpcPackage, patchOpcPackage } from '@web-ppt/edit-core/opc';
import {
  findXmlAttribute,
  findXmlChild,
  findXmlDescendant,
  parseXmlTree,
  serializeXmlTreeBytes,
  setXmlAttribute,
  xmlElementChildren,
  type XmlElement,
} from '@web-ppt/edit-core/xml';
import { zipSync } from 'fflate';
import { download } from './download';
import { moveLanguageControl } from './i18n/controls';

const CONTENT_TYPES_PART = '[Content_Types].xml';
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DRAWINGML_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const THEME_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme';
const THEME_MANAGER_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/themeManager';
const THEME_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.theme+xml';
const THEME_MANAGER_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.themeManager+xml';
const RELS_CONTENT_TYPE = 'application/vnd.openxmlformats-package.relationships+xml';

export const PPTX_MAIN_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml';
export const POTX_MAIN_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.template.main+xml';

const DETERMINISTIC_MTIME = new Date(Date.UTC(2020, 0, 1, 0, 0, 0));
const textEncoder = new TextEncoder();

export type ThemeStudioLang = 'zh' | 'en';
export type ThemeCategory = 'business' | 'editorial' | 'creative' | 'minimal';

export type ThemeExchangeReason =
  | 'zip-safety'
  | 'invalid-thmx'
  | 'missing-theme-xml'
  | 'invalid-theme-xml'
  | 'missing-color-scheme'
  | 'invalid-color-value'
  | 'invalid-potx-source'
  | 'missing-content-types'
  | 'missing-presentation-override'
  | 'unsupported-content-type'
  | 'readonly-document'
  | 'missing-theme-target';

export class ThemeExchangeError extends Error {
  constructor(
    readonly reason: ThemeExchangeReason,
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'ThemeExchangeError';
  }
}

export interface ThemeFontSpec {
  readonly latin: string;
  readonly ea: string;
  readonly cs: string;
  readonly scripts: Readonly<Record<string, string>>;
}

export interface ThemeFontPair {
  readonly major: ThemeFontSpec;
  readonly minor: ThemeFontSpec;
}

export interface ThemePreset {
  readonly id: string;
  readonly category: ThemeCategory;
  readonly name: Readonly<Record<ThemeStudioLang, string>>;
  readonly description: Readonly<Record<ThemeStudioLang, string>>;
  readonly clrScheme: Readonly<Record<ThemeColorSlot, string>>;
  readonly fontScheme: ThemeFontPair;
}

export interface ParsedThmxTheme {
  readonly name: string;
  readonly clrScheme: Readonly<Record<ThemeColorSlot, string>>;
  readonly fontScheme: ThemeFontPair;
  readonly sourcePart: string;
}

function fonts(majorLatin: string, majorEa: string, minorLatin: string, minorEa: string): ThemeFontPair {
  return {
    major: { latin: majorLatin, ea: majorEa, cs: majorLatin, scripts: { Hans: majorEa } },
    minor: { latin: minorLatin, ea: minorEa, cs: minorLatin, scripts: { Hans: minorEa } },
  };
}

/**
 * 10 套原创主题库（配色与字体均独立设计，支持中文无衬线/衬线回退，完全符合 SetTheme 契约）。
 * 按 OOXML 习惯保持 dk1/dk2 为深色阶、lt1/lt2 为浅色阶，以确保替换既有文稿主题时对比度安全。
 */
export const EXTENDED_THEMES: readonly ThemePreset[] = Object.freeze([
  {
    id: 'nordic-slate',
    category: 'business',
    name: { zh: '北欧青石', en: 'Nordic Slate' },
    description: { zh: '冷灰青石与克制湖蓝，适合汇报与架构评审', en: 'Cool slate and Nordic teal for structured briefings' },
    clrScheme: {
      dk1: '#16202A',
      lt1: '#F8FAFC',
      dk2: '#2C3E50',
      lt2: '#E6EEF5',
      accent1: '#2563EB',
      accent2: '#0D9488',
      accent3: '#475569',
      accent4: '#0284C7',
      accent5: '#6366F1',
      accent6: '#10B981',
      hlink: '#1D4ED8',
      folHlink: '#6D28D9',
    },
    fontScheme: fonts('Segoe UI', 'Noto Sans SC', 'Inter', 'Noto Sans SC'),
  },
  {
    id: 'vermilion-press',
    category: 'editorial',
    name: { zh: '朱砂印艺', en: 'Vermilion Press' },
    description: { zh: '暖宣纸底配朱砂红与古铜金，适合社论与品牌叙事', en: 'Warm paper tone with vermilion and bronze accents' },
    clrScheme: {
      dk1: '#1F1B18',
      lt1: '#FBF8F3',
      dk2: '#433831',
      lt2: '#EFE8DC',
      accent1: '#C83E2B',
      accent2: '#B47B2B',
      accent3: '#3E5C53',
      accent4: '#7C4D3A',
      accent5: '#2E5B7D',
      accent6: '#8C6A4A',
      hlink: '#B5301E',
      folHlink: '#6B4226',
    },
    fontScheme: fonts('Georgia', 'Noto Serif SC', 'Calibri', 'Noto Sans SC'),
  },
  {
    id: 'emerald-botanical',
    category: 'creative',
    name: { zh: '苍翠林间', en: 'Emerald Botanical' },
    description: { zh: '林荫深绿与柔和苔藓色，适合可持续与自然主题', en: 'Deep forest emerald paired with moss and amber highlights' },
    clrScheme: {
      dk1: '#14261C',
      lt1: '#F6FAF7',
      dk2: '#274736',
      lt2: '#E2EFE6',
      accent1: '#15803D',
      accent2: '#65A30D',
      accent3: '#0F766E',
      accent4: '#CA8A04',
      accent5: '#2F6F4E',
      accent6: '#D97706',
      hlink: '#166534',
      folHlink: '#4D7C0F',
    },
    fontScheme: fonts('Trebuchet MS', 'Noto Sans SC', 'Arial', 'Noto Sans SC'),
  },
  {
    id: 'cobalt-studio',
    category: 'business',
    name: { zh: '钴蓝工坊', en: 'Cobalt Studio' },
    description: { zh: '高辨识钴蓝与明快天青，适合技术发布与数据看板', en: 'Crisp cobalt and sky cyan tailored for technical decks' },
    clrScheme: {
      dk1: '#0F172A',
      lt1: '#FFFFFF',
      dk2: '#1E3A5F',
      lt2: '#E8F1FD',
      accent1: '#1D4ED8',
      accent2: '#06B6D4',
      accent3: '#4F46E5',
      accent4: '#0EA5E9',
      accent5: '#F59E0B',
      accent6: '#14B8A6',
      hlink: '#2563EB',
      folHlink: '#4338CA',
    },
    fontScheme: fonts('Arial', 'Noto Sans SC', 'Segoe UI', 'Noto Sans SC'),
  },
  {
    id: 'terracotta-warm',
    category: 'editorial',
    name: { zh: '陶土暖阳', en: 'Terracotta Warm' },
    description: { zh: '陶红、赭石与橄榄绿的温润组合，适合文化与教育分享', en: 'Sun-baked terracotta, ochre, and muted olive' },
    clrScheme: {
      dk1: '#2A1E17',
      lt1: '#FCF7F1',
      dk2: '#573B2B',
      lt2: '#F2E5D7',
      accent1: '#C25934',
      accent2: '#D99B26',
      accent3: '#6B7B3C',
      accent4: '#9A3412',
      accent5: '#3B6E8C',
      accent6: '#B86B52',
      hlink: '#B44B27',
      folHlink: '#7C2D12',
    },
    fontScheme: fonts('Georgia', 'Noto Serif SC', 'Verdana', 'Noto Sans SC'),
  },
  {
    id: 'obsidian-amber',
    category: 'creative',
    name: { zh: '曜石琥珀', en: 'Obsidian Amber' },
    description: { zh: '沉稳炭灰碰撞高对比琥珀金，适合产品路演与主题演讲', en: 'Charcoal contrast energized by luminous amber and coral' },
    clrScheme: {
      dk1: '#111318',
      lt1: '#FAF9F6',
      dk2: '#272B35',
      lt2: '#ECEAE4',
      accent1: '#D97706',
      accent2: '#EA580C',
      accent3: '#0284C7',
      accent4: '#E11D48',
      accent5: '#059669',
      accent6: '#7C3AED',
      hlink: '#B45309',
      folHlink: '#9A3412',
    },
    fontScheme: fonts('Helvetica Neue', 'Noto Sans SC', 'Arial', 'Noto Sans SC'),
  },
  {
    id: 'plum-atelier',
    category: 'creative',
    name: { zh: '绛紫画室', en: 'Plum Atelier' },
    description: {
      zh: '绛紫、玫瑰灰与青灰平衡配色，适合创意提案与设计复盘',
      en: 'Refined plum, dusty rose, and cool sage for design reviews',
    },
    clrScheme: {
      dk1: '#231629',
      lt1: '#FBF8FC',
      dk2: '#472B52',
      lt2: '#EFE6F3',
      accent1: '#7E22CE',
      accent2: '#DB2777',
      accent3: '#0D9488',
      accent4: '#9333EA',
      accent5: '#C026D3',
      accent6: '#4F46E5',
      hlink: '#6B21A8',
      folHlink: '#9D174D',
    },
    fontScheme: fonts('Georgia', 'Noto Sans SC', 'Inter', 'Noto Sans SC'),
  },
  {
    id: 'harbor-ocean',
    category: 'business',
    name: { zh: '蔚蓝港湾', en: 'Harbor Ocean' },
    description: { zh: '深海蓝、海沫青与暖沙金，适合战略规划与年度总结', en: 'Deep maritime navy balanced by seafoam and warm sand' },
    clrScheme: {
      dk1: '#0C2336',
      lt1: '#F5FAFD',
      dk2: '#1B4965',
      lt2: '#DFEEF7',
      accent1: '#0369A1',
      accent2: '#0E9F9F',
      accent3: '#E09F3E',
      accent4: '#2B6CB0',
      accent5: '#38A169',
      accent6: '#C05621',
      hlink: '#0284C7',
      folHlink: '#1E40AF',
    },
    fontScheme: fonts('Verdana', 'Noto Sans SC', 'Calibri', 'Noto Sans SC'),
  },
  {
    id: 'monochrome-ink',
    category: 'minimal',
    name: { zh: '水墨素笺', en: 'Monochrome Ink' },
    description: { zh: '极简墨色阶与一抹青瓷点缀，突出文字与图表内容本身', en: 'Minimal ink grayscale with subtle celadon accent' },
    clrScheme: {
      dk1: '#18181B',
      lt1: '#FAFAFA',
      dk2: '#3F3F46',
      lt2: '#E4E4E7',
      accent1: '#27272A',
      accent2: '#52525B',
      accent3: '#2F6F6D',
      accent4: '#71717A',
      accent5: '#A1A1AA',
      accent6: '#4B5563',
      hlink: '#1E40AF',
      folHlink: '#52525B',
    },
    fontScheme: fonts('Georgia', 'Noto Serif SC', 'Inter', 'Noto Sans SC'),
  },
  {
    id: 'solar-citrine',
    category: 'minimal',
    name: { zh: '日晷黄晶', en: 'Solar Citrine' },
    description: { zh: '暖石墨灰搭明黄晶与靛青，适合重点数据高亮与培训课件', en: 'Warm graphite paired with citrine gold and deep teal' },
    clrScheme: {
      dk1: '#1C1917',
      lt1: '#FFFDF7',
      dk2: '#44403C',
      lt2: '#F5EFE0',
      accent1: '#CA8A04',
      accent2: '#0F766E',
      accent3: '#DC2626',
      accent4: '#2563EB',
      accent5: '#65A30D',
      accent6: '#9333EA',
      hlink: '#A16207',
      folHlink: '#713F12',
    },
    fontScheme: fonts('Segoe UI', 'Noto Sans SC', 'Arial', 'Noto Sans SC'),
  },
]);

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function toHex6(color: string, label: string): string {
  const trimmed = color.trim();
  const hexMatch = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
  if (hexMatch) return hexMatch[1].toUpperCase();
  const rgbMatch = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(trimmed);
  if (rgbMatch) {
    const channels = rgbMatch.slice(1).map(Number);
    if (channels.every((c) => c >= 0 && c <= 255)) {
      return channels
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
    }
  }
  throw new ThemeExchangeError('invalid-color-value', `无效主题颜色 (${label})：${color}`);
}

function resolvePartPath(basePart: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/').replace(/^\/+/, '');
  if (target.startsWith('/')) return cleanTarget;
  const baseDir = basePart.includes('/') ? basePart.slice(0, basePart.lastIndexOf('/')) : '';
  const segments = (baseDir ? `${baseDir}/${cleanTarget}` : cleanTarget).split('/');
  const resolved: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') resolved.pop();
    else resolved.push(segment);
  }
  return resolved.join('/');
}

function relsPathFor(part: string): string {
  if (!part) return '_rels/.rels';
  const slash = part.lastIndexOf('/');
  if (slash < 0) return `_rels/${part}.rels`;
  return `${part.slice(0, slash)}/_rels/${part.slice(slash + 1)}.rels`;
}

function findRelationshipTarget(parts: Record<string, Uint8Array>, ownerPart: string, relType: string): string | null {
  const relsBytes = parts[relsPathFor(ownerPart)];
  if (!relsBytes) return null;
  let tree: ReturnType<typeof parseXmlTree>;
  try {
    tree = parseXmlTree(relsBytes);
  } catch {
    return null;
  }
  for (const rel of xmlElementChildren(tree.root, { localName: 'Relationship', namespaceUri: RELS_NS })) {
    const type = findXmlAttribute(rel, { localName: 'Type', namespaceUri: null })?.value;
    const target = findXmlAttribute(rel, { localName: 'Target', namespaceUri: null })?.value;
    if (type === relType && target) return resolvePartPath(ownerPart, target);
  }
  return null;
}

function locateThemeXmlPart(parts: Record<string, Uint8Array>): string | null {
  const directRel = findRelationshipTarget(parts, '', THEME_REL_TYPE);
  if (directRel && parts[directRel]) return directRel;
  const managerRel = findRelationshipTarget(parts, '', THEME_MANAGER_REL_TYPE);
  if (managerRel) {
    const nested = findRelationshipTarget(parts, managerRel, THEME_REL_TYPE);
    if (nested && parts[nested]) return nested;
  }
  const preferred = ['theme/theme/theme1.xml', 'ppt/theme/theme1.xml'];
  for (const candidate of preferred) {
    if (parts[candidate]) return candidate;
  }
  const fallback = Object.keys(parts)
    .sort()
    .find((name) => /(?:^|\/)theme\/theme\d*\.xml$/i.test(name));
  return fallback ?? null;
}

function extractColorFromSlot(slotEl: XmlElement, slot: ThemeColorSlot): string {
  const srgb = findXmlChild(slotEl, { localName: 'srgbClr' });
  const srgbVal = srgb ? findXmlAttribute(srgb, { localName: 'val', namespaceUri: null })?.value : undefined;
  if (srgbVal) return `#${toHex6(srgbVal, slot)}`;

  const sys = findXmlChild(slotEl, { localName: 'sysClr' });
  const lastClr = sys ? findXmlAttribute(sys, { localName: 'lastClr', namespaceUri: null })?.value : undefined;
  if (lastClr) return `#${toHex6(lastClr, slot)}`;

  throw new ThemeExchangeError('invalid-color-value', `主题色槽 ${slot} 缺少有效的 srgbClr 或 sysClr/@lastClr`);
}

function extractFontCollection(fontScheme: XmlElement | null | undefined, localName: 'majorFont' | 'minorFont'): ThemeFontSpec {
  const node = fontScheme ? findXmlChild(fontScheme, { localName }) : undefined;
  const readTypeface = (name: 'latin' | 'ea' | 'cs'): string => {
    const child = node ? findXmlChild(node, { localName: name }) : undefined;
    return (
      findXmlAttribute(child ?? ({ attributes: [] } as unknown as XmlElement), { localName: 'typeface', namespaceUri: null })?.value ?? ''
    );
  };
  const scripts: Record<string, string> = {};
  if (node) {
    for (const child of xmlElementChildren(node, { localName: 'font' })) {
      const script = findXmlAttribute(child, { localName: 'script', namespaceUri: null })?.value;
      const typeface = findXmlAttribute(child, { localName: 'typeface', namespaceUri: null })?.value;
      if (script && /^[A-Za-z]{4}$/.test(script) && typeface !== undefined) {
        scripts[script] = typeface;
      }
    }
  }
  return {
    latin: readTypeface('latin'),
    ea: readTypeface('ea'),
    cs: readTypeface('cs'),
    scripts,
  };
}

function safeUnzipWrapped(
  bytes: Uint8Array,
  limits?: ZipLimitOptions,
  filter?: (entry: { name: string }) => boolean,
): Record<string, Uint8Array> {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) {
    throw new ThemeExchangeError('zip-safety', '输入不是有效的 ZIP 归档');
  }
  try {
    return safeUnzipSync(bytes, { limits, filter });
  } catch (error) {
    if (error instanceof ZipSafetyError) {
      throw new ThemeExchangeError('zip-safety', `ZIP 安全校验失败（${error.reason}）：${error.message}`, error);
    }
    throw new ThemeExchangeError('zip-safety', `ZIP 解压失败：${error instanceof Error ? error.message : String(error)}`, error);
  }
}

/** 解析标准 .thmx 主题包（或含 theme1.xml 的 OOXML 归档），经 ZIP 安全校验后返回 12 色槽与字体方案。 */
export function parseThmxBytes(bytes: Uint8Array, options?: { readonly zipLimits?: ZipLimitOptions }): ParsedThmxTheme {
  const parts = safeUnzipWrapped(bytes, options?.zipLimits);
  const themePart = locateThemeXmlPart(parts);
  if (!themePart) {
    throw new ThemeExchangeError('missing-theme-xml', '主题包缺少 theme/theme/theme1.xml（或有效的 theme 关系）');
  }
  let tree: ReturnType<typeof parseXmlTree>;
  try {
    tree = parseXmlTree(parts[themePart]);
  } catch (error) {
    throw new ThemeExchangeError(
      'invalid-theme-xml',
      `无法解析主题 XML（${themePart}）：${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }
  if (tree.root.localName !== 'theme') {
    throw new ThemeExchangeError('invalid-theme-xml', `主题根节点必须为 theme，实际为 ${tree.root.localName}`);
  }
  const themeElements = findXmlDescendant(tree.root, { localName: 'themeElements' });
  const clrSchemeEl = themeElements ? findXmlChild(themeElements, { localName: 'clrScheme' }) : undefined;
  if (!clrSchemeEl) {
    throw new ThemeExchangeError('missing-color-scheme', '主题 XML 缺少 a:themeElements/a:clrScheme');
  }

  const colors = {} as Record<ThemeColorSlot, string>;
  for (const slot of THEME_COLOR_SLOTS) {
    const slotEl = findXmlChild(clrSchemeEl, { localName: slot });
    if (!slotEl) throw new ThemeExchangeError('missing-color-scheme', `主题配色方案缺少必需色槽：${slot}`);
    colors[slot] = extractColorFromSlot(slotEl, slot);
  }

  const fontSchemeEl = themeElements ? findXmlChild(themeElements, { localName: 'fontScheme' }) : undefined;
  const fontScheme: ThemeFontPair = {
    major: extractFontCollection(fontSchemeEl, 'majorFont'),
    minor: extractFontCollection(fontSchemeEl, 'minorFont'),
  };

  const themeName =
    findXmlAttribute(tree.root, { localName: 'name', namespaceUri: null })?.value?.trim()
    || findXmlAttribute(clrSchemeEl, { localName: 'name', namespaceUri: null })?.value?.trim()
    || 'Imported Theme';

  return {
    name: themeName,
    clrScheme: colors,
    fontScheme,
    sourcePart: themePart,
  };
}

function serializeFontNode(tag: 'majorFont' | 'minorFont', spec: ThemeFontSpec): string {
  const scriptsXml = Object.entries(spec.scripts)
    .filter(([script]) => /^[A-Za-z]{4}$/.test(script))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([script, typeface]) => `<a:font script="${escapeXml(script)}" typeface="${escapeXml(typeface)}"/>`)
    .join('');
  return (
    `<a:${tag}>`
    + `<a:latin typeface="${escapeXml(spec.latin)}"/>`
    + `<a:ea typeface="${escapeXml(spec.ea)}"/>`
    + `<a:cs typeface="${escapeXml(spec.cs)}"/>`
    + scriptsXml
    + `</a:${tag}>`
  );
}

function buildThemeXml(name: string, clrScheme: Readonly<Record<ThemeColorSlot, string>>, fontScheme: ThemeFontPair): string {
  const colorNodes = THEME_COLOR_SLOTS.map((slot) => `<a:${slot}><a:srgbClr val="${toHex6(clrScheme[slot], slot)}"/></a:${slot}>`).join('');
  const safeName = escapeXml(name || 'WebPPT Theme');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<a:theme xmlns:a="${DRAWINGML_NS}" name="${safeName}">`
    + `<a:themeElements>`
    + `<a:clrScheme name="${safeName}">${colorNodes}</a:clrScheme>`
    + `<a:fontScheme name="${safeName}">`
    + serializeFontNode('majorFont', fontScheme.major)
    + serializeFontNode('minorFont', fontScheme.minor)
    + `</a:fontScheme>`
    + `<a:fmtScheme name="${safeName}">`
    + `<a:fillStyleLst>`
    + `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`
    + `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="50000"/><a:satMod val="300000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="50000"/><a:satMod val="300000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>`
    + `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="80000"/><a:satMod val="200000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="30000"/><a:satMod val="200000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>`
    + `</a:fillStyleLst>`
    + `<a:lnStyleLst>`
    + `<a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`
    + `<a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`
    + `<a:ln w="28575" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`
    + `</a:lnStyleLst>`
    + `<a:effectStyleLst>`
    + `<a:effectStyle><a:effectLst/></a:effectStyle>`
    + `<a:effectStyle><a:effectLst/></a:effectStyle>`
    + `<a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="23000" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>`
    + `</a:effectStyleLst>`
    + `<a:bgFillStyleLst>`
    + `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`
    + `<a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/><a:satMod val="170000"/></a:schemeClr></a:solidFill>`
    + `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="93000"/><a:satMod val="150000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="20000"/><a:satMod val="150000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>`
    + `</a:bgFillStyleLst>`
    + `</a:fmtScheme>`
    + `</a:themeElements>`
    + `<a:objectDefaults/>`
    + `<a:extraClrSchemeLst/>`
    + `</a:theme>`
  );
}

export type ThemeExportSource = ThemeState | ThemePreset | ParsedThmxTheme;

function normalizeExportSource(source: ThemeExportSource): {
  name: string;
  clrScheme: Readonly<Record<ThemeColorSlot, string>>;
  fontScheme: ThemeFontPair;
} {
  if ('colors' in source && 'fonts' in source) {
    return {
      name: source.name || 'WebPPT Theme',
      clrScheme: source.colors,
      fontScheme: source.fonts,
    };
  }
  return {
    name: typeof source.name === 'string' ? source.name : source.name.en,
    clrScheme: source.clrScheme,
    fontScheme: source.fontScheme,
  };
}

/** 确定性导出标准 .thmx 主题包（含 [Content_Types].xml、_rels/.rels、themeManager 与 theme/theme/theme1.xml）。 */
export function exportThemeToThmxBytes(source: ThemeExportSource): Uint8Array {
  const { name, clrScheme, fontScheme } = normalizeExportSource(source);
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="${CONTENT_TYPES_NS}">`
    + `<Default Extension="rels" ContentType="${RELS_CONTENT_TYPE}"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/theme/themeManager.xml" ContentType="${THEME_MANAGER_CONTENT_TYPE}"/>`
    + `<Override PartName="/theme/theme/theme1.xml" ContentType="${THEME_CONTENT_TYPE}"/>`
    + `</Types>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="${RELS_NS}">`
    + `<Relationship Id="rId1" Type="${THEME_MANAGER_REL_TYPE}" Target="theme/themeManager.xml"/>`
    + `<Relationship Id="rId2" Type="${THEME_REL_TYPE}" Target="theme/theme/theme1.xml"/>`
    + `</Relationships>`;
  const themeManager = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + `<a:themeManager xmlns:a="${DRAWINGML_NS}"/>`;
  const themeManagerRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="${RELS_NS}">`
    + `<Relationship Id="rId1" Type="${THEME_REL_TYPE}" Target="theme/theme1.xml"/>`
    + `</Relationships>`;
  const themeXml = buildThemeXml(name, clrScheme, fontScheme);

  const entries: Record<string, [Uint8Array, { mtime: Date }]> = {
    [CONTENT_TYPES_PART]: [textEncoder.encode(contentTypes), { mtime: DETERMINISTIC_MTIME }],
    '_rels/.rels': [textEncoder.encode(rootRels), { mtime: DETERMINISTIC_MTIME }],
    'theme/themeManager.xml': [textEncoder.encode(themeManager), { mtime: DETERMINISTIC_MTIME }],
    'theme/_rels/themeManager.xml.rels': [textEncoder.encode(themeManagerRels), { mtime: DETERMINISTIC_MTIME }],
    'theme/theme/theme1.xml': [textEncoder.encode(themeXml), { mtime: DETERMINISTIC_MTIME }],
  };
  return zipSync(entries, { level: 6 });
}

function findPresentationOverride(contentTypesBytes: Uint8Array): {
  tree: ReturnType<typeof parseXmlTree>;
  override: XmlElement;
  contentType: string;
} {
  let tree: ReturnType<typeof parseXmlTree>;
  try {
    tree = parseXmlTree(contentTypesBytes);
  } catch (error) {
    throw new ThemeExchangeError(
      'invalid-potx-source',
      `无法解析 [Content_Types].xml：${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }
  const override = xmlElementChildren(tree.root, { localName: 'Override', namespaceUri: CONTENT_TYPES_NS }).find(
    (node) => findXmlAttribute(node, { localName: 'PartName', namespaceUri: null })?.value.toLowerCase() === '/ppt/presentation.xml',
  );
  if (!override) {
    throw new ThemeExchangeError('missing-presentation-override', '[Content_Types].xml 缺少 /ppt/presentation.xml 的 Override 声明');
  }
  const contentType = findXmlAttribute(override, { localName: 'ContentType', namespaceUri: null })?.value ?? '';
  return { tree, override, contentType };
}

/** 检测给定归档字节是否为标准 .potx 模板包（主部件类型为 template.main+xml）。 */
export function isPotxPackage(bytes: Uint8Array, options?: { readonly zipLimits?: ZipLimitOptions }): boolean {
  try {
    const selected = safeUnzipWrapped(bytes, options?.zipLimits, (entry) => entry.name === CONTENT_TYPES_PART);
    const source = selected[CONTENT_TYPES_PART];
    if (!source) return false;
    const { contentType } = findPresentationOverride(source);
    return contentType === POTX_MAIN_CONTENT_TYPE;
  } catch {
    return false;
  }
}

function rewriteMainContentType(
  bytes: Uint8Array,
  fromType: string,
  toType: string,
  options?: { readonly zipLimits?: ZipLimitOptions },
): Uint8Array {
  const selected = safeUnzipWrapped(bytes, options?.zipLimits, (entry) => entry.name === CONTENT_TYPES_PART);
  const source = selected[CONTENT_TYPES_PART];
  if (!source) {
    throw new ThemeExchangeError('missing-content-types', '归档缺少 [Content_Types].xml');
  }
  const { tree, override, contentType } = findPresentationOverride(source);
  if (contentType === toType) return bytes;
  if (contentType !== fromType) {
    throw new ThemeExchangeError('unsupported-content-type', `主部件 ContentType（${contentType || '缺失'}）不支持此转换`);
  }
  setXmlAttribute(override, 'ContentType', toType);
  const parts = safeUnzipWrapped(bytes, options?.zipLimits);
  const pkg: OpcPackage = { format: 'pptx', bytes, parts, disposed: false };
  const patched = patchOpcPackage(pkg, { [CONTENT_TYPES_PART]: serializeXmlTreeBytes(tree) });
  disposeOpcPackage(patched.package);
  return patched.bytes;
}

/** 将已保存的 .pptx 字节的 /ppt/presentation.xml ContentType 精确改写为标准 .potx template.main+xml。 */
export function convertPptxToPotxBytes(bytes: Uint8Array, options?: { readonly zipLimits?: ZipLimitOptions }): Uint8Array {
  return rewriteMainContentType(bytes, PPTX_MAIN_CONTENT_TYPE, POTX_MAIN_CONTENT_TYPE, options);
}

/** 将标准 .potx 模板包转换回可编辑的 .pptx presentation.main+xml 字节。 */
export function convertPotxToPptxBytes(bytes: Uint8Array, options?: { readonly zipLimits?: ZipLimitOptions }): Uint8Array {
  return rewriteMainContentType(bytes, POTX_MAIN_CONTENT_TYPE, PPTX_MAIN_CONTENT_TYPE, options);
}

/** 构造符合 @web-ppt/edit-core 冻结契约的 SetTheme 命令。 */
export function buildSetThemeCommand(
  themeId: string,
  source: Pick<ThemePreset | ParsedThmxTheme, 'clrScheme' | 'fontScheme'>,
): SetThemeCommand {
  const clrScheme: Partial<Record<ThemeColorSlot, string>> = {};
  for (const slot of THEME_COLOR_SLOTS) {
    clrScheme[slot] = `#${toHex6(source.clrScheme[slot], slot)}`;
  }
  const mapFont = (spec: ThemeFontSpec) => ({
    latin: spec.latin,
    ea: spec.ea,
    cs: spec.cs,
    ...(Object.keys(spec.scripts).length ? { scripts: { ...spec.scripts } } : {}),
  });
  return {
    type: 'SetTheme',
    id: themeId,
    clrScheme,
    fontScheme: {
      major: mapFont(source.fontScheme.major),
      minor: mapFont(source.fontScheme.minor),
    },
  };
}

/** 将预设主题或导入的 .thmx 主题通过 SetTheme 应用到编辑会话（原子进入撤销栈）。 */
export function applyThemeToEditor(
  editor: Editor,
  source: Pick<ThemePreset | ParsedThmxTheme, 'clrScheme' | 'fontScheme'>,
  themeId?: string,
): ThemeState {
  if (editor.doc.meta.readonly || editor.doc.meta.source !== 'pptx' || !editor.doc.package) {
    throw new ThemeExchangeError('readonly-document', '当前文稿为只读或非 PPTX 来源，无法修改主题');
  }
  const themes = listThemes(editor.doc);
  const targetId = themeId ?? themes[0]?.id;
  if (!targetId || !editor.doc.themes[targetId]) {
    throw new ThemeExchangeError('missing-theme-target', '当前文稿没有可编辑的主题部件');
  }
  editor.exec(buildSetThemeCommand(targetId, source));
  return queryTheme(editor.doc, targetId);
}

export interface ThemeStudioLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly close: string;
  readonly currentTheme: string;
  readonly presetsHeading: string;
  readonly exchangeHeading: string;
  readonly importThmx: string;
  readonly exportThmx: string;
  readonly saveAsPotx: string;
  readonly readonlyNotice: string;
  readonly noThemeNotice: string;
  readonly applySuccess: string;
  readonly importSuccess: string;
  readonly exportSuccess: string;
  readonly potxSuccess: string;
  readonly working: string;
  readonly categoryLabels: Readonly<Record<ThemeCategory, string>>;
}

const DEFAULT_LABELS: Readonly<Record<ThemeStudioLang, ThemeStudioLabels>> = {
  zh: {
    title: '主题库与模板交换',
    subtitle: '应用原创配色字体方案，或导入导出 .thmx 主题与 .potx 模板',
    close: '关闭主题库',
    currentTheme: '当前主题',
    presetsHeading: '内置原创主题（10 套）',
    exchangeHeading: '主题与模板交换',
    importThmx: '导入 .thmx 主题',
    exportThmx: '导出当前 .thmx',
    saveAsPotx: '另存为 .potx 模板',
    readonlyNotice: '当前文稿为只读或非 PPTX 格式，仅可导出当前主题或另存模板。',
    noThemeNotice: '当前文稿未包含可编辑的主题部件。',
    applySuccess: '已应用主题（支持撤销）',
    importSuccess: '已导入并应用 .thmx 主题',
    exportSuccess: '已导出 .thmx 主题包',
    potxSuccess: '已导出 .potx 模板文件',
    working: '处理中…',
    categoryLabels: {
      business: '商务',
      editorial: '刊页',
      creative: '创意',
      minimal: '极简',
    },
  },
  en: {
    title: 'Theme Studio & Template Exchange',
    subtitle: 'Apply original color/font themes, or exchange .thmx themes and .potx templates',
    close: 'Close theme studio',
    currentTheme: 'Current Theme',
    presetsHeading: 'Original Themes (10)',
    exchangeHeading: 'Theme & Template Exchange',
    importThmx: 'Import .thmx Theme',
    exportThmx: 'Export Current .thmx',
    saveAsPotx: 'Save as .potx Template',
    readonlyNotice: 'This deck is read-only or not PPTX; theme editing is disabled.',
    noThemeNotice: 'This document has no editable theme part.',
    applySuccess: 'Theme applied (undoable)',
    importSuccess: 'Imported and applied .thmx theme',
    exportSuccess: 'Exported .thmx theme package',
    potxSuccess: 'Saved .potx template file',
    working: 'Working…',
    categoryLabels: {
      business: 'Business',
      editorial: 'Editorial',
      creative: 'Creative',
      minimal: 'Minimal',
    },
  },
};

export interface ThemeStudioDialogOptions {
  readonly editor: Editor;
  readonly serializePptx?: () => Promise<Uint8Array>;
  readonly documentName?: string;
  readonly lang?: ThemeStudioLang;
  readonly labels?: Partial<ThemeStudioLabels>;
  readonly signal?: AbortSignal;
  readonly onNotice?: (message: string, isError?: boolean) => void;
  readonly onDownload?: (blob: Blob, fileName: string) => void;
}

const studioCss = `
.theme-studio-dialog{width:min(920px,calc(100vw - 32px));max-height:calc(100vh - 32px);padding:0;border:0;border-radius:16px;color:var(--ink,#111827);background:#fff;box-shadow:0 24px 80px #11182738;overflow:hidden}
.theme-studio-dialog::backdrop{background:#11182770;backdrop-filter:blur(2px)}
.theme-studio-dialog [hidden]{display:none!important}
.theme-studio-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 22px 14px;border-bottom:1px solid var(--soft-line,#e5e7eb)}
.theme-studio-head strong,.theme-studio-head small{display:block}.theme-studio-head strong{font-size:18px}.theme-studio-head small{margin-top:4px;color:var(--muted,#6b7280)}
.theme-studio-head-actions{display:flex;align-items:center;gap:10px;flex:0 0 auto}
.theme-studio-close{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--muted,#6b7280);font-size:22px;line-height:1;cursor:pointer}
.theme-studio-close:hover,.theme-studio-close:focus-visible{background:#f1f5f9;color:var(--ink,#111827)}
.theme-studio-body{padding:16px 22px 22px;overflow:auto;max-height:calc(100vh - 130px);display:flex;flex-direction:column;gap:16px}
.theme-studio-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border:1px solid var(--line,#e5e7eb);border-radius:12px;background:#f8fafc}
.theme-studio-current{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.theme-studio-swatches{display:inline-flex;gap:4px;align-items:center}
.theme-studio-swatch{width:16px;height:16px;border-radius:50%;border:1px solid #0000001f;display:inline-block}
.theme-studio-actions{display:flex;flex-wrap:wrap;gap:8px}
.theme-studio-btn{padding:7px 12px;border-radius:8px;border:1px solid var(--line,#d1d5db);background:#fff;color:var(--ink,#111827);font-size:13px;cursor:pointer}
.theme-studio-btn:hover:not(:disabled){border-color:#2563eb;color:#1d4ed8}
.theme-studio-btn:disabled{opacity:.5;cursor:not-allowed}
.theme-studio-status{font-size:13px;min-height:20px;color:#0f766e}
.theme-studio-status[data-error="true"]{color:#b91c1c}
.theme-studio-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
.theme-studio-card{text-align:left;padding:0;border:1px solid var(--line,#e5e7eb);border-radius:12px;overflow:hidden;background:#fff;color:var(--ink,#111827);cursor:pointer;transition:border-color .15s,box-shadow .15s,transform .15s}
.theme-studio-card:hover:not(:disabled),.theme-studio-card:focus-visible{border-color:#2563eb;box-shadow:0 8px 20px #11182716;transform:translateY(-1px);outline:none}
.theme-studio-card:disabled{opacity:.55;cursor:not-allowed}
.theme-studio-preview{padding:12px;display:flex;flex-direction:column;gap:8px}
.theme-studio-preview-title{font-weight:700;font-size:14px;line-height:1.2}
.theme-studio-preview-sub{font-size:11px;opacity:.75}
.theme-studio-card-meta{padding:10px 12px;border-top:1px solid #0000000f;background:#fff}
.theme-studio-card-meta strong{display:flex;align-items:center;justify-content:space-between;font-size:13px}
.theme-studio-card-meta small{display:block;margin-top:4px;font-size:11px;color:var(--muted,#6b7280);line-height:1.35}
.theme-studio-badge{font-size:10px;padding:1px 6px;border-radius:99px;background:#f1f5f9;color:#475569;font-weight:500}`;

function detectLang(explicit?: ThemeStudioLang): ThemeStudioLang {
  if (explicit) return explicit;
  if (typeof document !== 'undefined' && /^en(?:-|$)/i.test(document.documentElement.lang)) return 'en';
  return 'zh';
}

function baseFileName(documentName: string | undefined, fallback: string): string {
  const cleaned = (documentName ?? '')
    .trim()
    .replace(/\.(?:pptx|potx|ppt|thmx)$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '-');
  return cleaned || fallback;
}

function swatchSpan(color: string): HTMLSpanElement {
  const dot = document.createElement('span');
  dot.className = 'theme-studio-swatch';
  dot.style.background = color;
  dot.title = color;
  return dot;
}

async function defaultSerializePptx(editor: Editor): Promise<Uint8Array> {
  const { serializeEditDoc } = await import('@web-ppt/edit-core/save');
  const serialized = await serializeEditDoc(editor.doc);
  if (serialized.package && serialized.package !== editor.doc.package) {
    disposeOpcPackage(serialized.package);
  }
  return serialized.bytes;
}

/** 按需打开「主题库与 .thmx/.potx 交换」对话框；不依赖全局 i18n 字典，销毁时完整回收节点与监听器。 */
export function openThemeStudioDialog(options: ThemeStudioDialogOptions): Promise<void> {
  const lang = detectLang(options.lang);
  const labels: ThemeStudioLabels = {
    ...DEFAULT_LABELS[lang],
    ...options.labels,
    categoryLabels: {
      ...DEFAULT_LABELS[lang].categoryLabels,
      ...options.labels?.categoryLabels,
    },
  };
  const deliver = options.onDownload ?? download;

  if (!document.querySelector('style[data-theme-studio]')) {
    const style = document.createElement('style');
    style.dataset.themeStudio = '';
    style.textContent = studioCss;
    document.head.append(style);
  }

  document.querySelector('#themeStudioDialog')?.remove();

  const dialog = document.createElement('dialog');
  dialog.id = 'themeStudioDialog';
  dialog.className = 'theme-studio-dialog';
  dialog.setAttribute('aria-labelledby', 'themeStudioDialogTitle');

  const head = document.createElement('div');
  head.className = 'theme-studio-head';
  const heading = document.createElement('div');
  const titleEl = document.createElement('strong');
  titleEl.id = 'themeStudioDialogTitle';
  titleEl.textContent = labels.title;
  const subEl = document.createElement('small');
  subEl.textContent = labels.subtitle;
  heading.append(titleEl, subEl);

  const headActions = document.createElement('div');
  headActions.className = 'theme-studio-head-actions';
  const langSlot = document.createElement('span');
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'theme-studio-close';
  closeBtn.setAttribute('aria-label', labels.close);
  closeBtn.textContent = '×';
  headActions.append(langSlot, closeBtn);
  head.append(heading, headActions);

  const body = document.createElement('div');
  body.className = 'theme-studio-body';

  const bar = document.createElement('div');
  bar.className = 'theme-studio-bar';
  const currentWrap = document.createElement('div');
  currentWrap.className = 'theme-studio-current';
  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'theme-studio-actions';

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'theme-studio-btn';
  importBtn.dataset.themeAction = 'import-thmx';
  importBtn.textContent = labels.importThmx;

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'theme-studio-btn';
  exportBtn.dataset.themeAction = 'export-thmx';
  exportBtn.textContent = labels.exportThmx;

  const potxBtn = document.createElement('button');
  potxBtn.type = 'button';
  potxBtn.className = 'theme-studio-btn';
  potxBtn.dataset.themeAction = 'save-potx';
  potxBtn.textContent = labels.saveAsPotx;

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.thmx,application/vnd.ms-officetheme';
  fileInput.hidden = true;

  actionsWrap.append(importBtn, exportBtn, potxBtn, fileInput);
  bar.append(currentWrap, actionsWrap);

  const statusEl = document.createElement('div');
  statusEl.className = 'theme-studio-status';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');

  const gridHeading = document.createElement('strong');
  gridHeading.textContent = labels.presetsHeading;
  const grid = document.createElement('div');
  grid.className = 'theme-studio-grid';

  body.append(bar, statusEl, gridHeading, grid);
  dialog.append(head, body);
  document.body.append(dialog);

  const canEditTheme =
    !options.editor.doc.meta.readonly
    && options.editor.doc.meta.source === 'pptx'
    && !!options.editor.doc.package
    && listThemes(options.editor.doc).length > 0;

  let busy = false;

  const setStatus = (text: string, isError = false) => {
    statusEl.textContent = text;
    statusEl.dataset.error = String(isError);
    options.onNotice?.(text, isError);
  };

  const renderCurrent = () => {
    const active = listThemes(options.editor.doc)[0];
    currentWrap.replaceChildren();
    const labelEl = document.createElement('strong');
    labelEl.textContent = `${labels.currentTheme}: ${active ? active.name : '—'}`;
    currentWrap.append(labelEl);
    if (active) {
      const swatches = document.createElement('span');
      swatches.className = 'theme-studio-swatches';
      for (const slot of ['dk1', 'lt1', 'accent1', 'accent2', 'accent3', 'accent4'] as const) {
        swatches.append(swatchSpan(active.colors[slot]));
      }
      const fontsEl = document.createElement('small');
      fontsEl.textContent = `${active.fonts.major.latin || active.fonts.major.ea} / ${active.fonts.minor.latin || active.fonts.minor.ea}`;
      currentWrap.append(swatches, fontsEl);
    }
    importBtn.disabled = busy || !canEditTheme;
    exportBtn.disabled = busy || !active;
    potxBtn.disabled = busy;
  };

  const presetButtons: HTMLButtonElement[] = EXTENDED_THEMES.map((preset) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'theme-studio-card';
    card.dataset.themePreset = preset.id;
    card.disabled = !canEditTheme;

    const preview = document.createElement('div');
    preview.className = 'theme-studio-preview';
    preview.style.background = preset.clrScheme.lt1;
    preview.style.color = preset.clrScheme.dk1;

    const pTitle = document.createElement('div');
    pTitle.className = 'theme-studio-preview-title';
    pTitle.textContent = preset.name[lang];

    const pSub = document.createElement('div');
    pSub.className = 'theme-studio-preview-sub';
    pSub.textContent = `${preset.fontScheme.major.latin} · ${preset.fontScheme.major.ea}`;

    const dots = document.createElement('div');
    dots.className = 'theme-studio-swatches';
    for (const slot of ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const) {
      dots.append(swatchSpan(preset.clrScheme[slot]));
    }
    preview.append(pTitle, pSub, dots);

    const meta = document.createElement('div');
    meta.className = 'theme-studio-card-meta';
    const mHead = document.createElement('strong');
    const nameSpan = document.createElement('span');
    nameSpan.textContent = preset.name[lang];
    const catBadge = document.createElement('span');
    catBadge.className = 'theme-studio-badge';
    catBadge.textContent = labels.categoryLabels[preset.category];
    mHead.append(nameSpan, catBadge);
    const mDesc = document.createElement('small');
    mDesc.textContent = preset.description[lang];
    meta.append(mHead, mDesc);

    card.append(preview, meta);
    return card;
  });
  grid.replaceChildren(...presetButtons);

  const setBusy = (next: boolean) => {
    busy = next;
    for (const btn of presetButtons) btn.disabled = busy || !canEditTheme;
    renderCurrent();
  };

  renderCurrent();
  if (!canEditTheme) {
    setStatus(listThemes(options.editor.doc).length === 0 ? labels.noThemeNotice : labels.readonlyNotice, false);
  }

  return new Promise<void>((resolve) => {
    let closed = false;
    const restoreLanguage = moveLanguageControl(langSlot);
    const finish = () => {
      if (closed) return;
      closed = true;
      restoreLanguage();
      grid.removeEventListener('click', onPresetClick);
      importBtn.removeEventListener('click', onImportClick);
      exportBtn.removeEventListener('click', onExportClick);
      potxBtn.removeEventListener('click', onPotxClick);
      fileInput.removeEventListener('change', onFileChange);
      closeBtn.removeEventListener('click', onCloseClick);
      dialog.removeEventListener('close', finish);
      options.signal?.removeEventListener('abort', onAbort);
      dialog.remove();
      resolve();
    };

    const onCloseClick = () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      finish();
    };
    const onAbort = () => onCloseClick();

    const onPresetClick = (event: Event) => {
      if (busy || !canEditTheme) return;
      const btn = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-theme-preset]');
      if (!btn) return;
      const preset = EXTENDED_THEMES.find((item) => item.id === btn.dataset.themePreset);
      if (!preset) return;
      try {
        applyThemeToEditor(options.editor, preset);
        renderCurrent();
        setStatus(`${labels.applySuccess}: ${preset.name[lang]}`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error), true);
      }
    };

    const onImportClick = () => {
      if (busy || !canEditTheme) return;
      fileInput.value = '';
      fileInput.click();
    };

    const onFileChange = async () => {
      const file = fileInput.files?.[0];
      if (!file || busy) return;
      setBusy(true);
      setStatus(labels.working);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const parsed = parseThmxBytes(bytes);
        applyThemeToEditor(options.editor, parsed);
        renderCurrent();
        setStatus(`${labels.importSuccess}: ${parsed.name}`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error), true);
      } finally {
        setBusy(false);
      }
    };

    const onExportClick = () => {
      if (busy) return;
      const active = listThemes(options.editor.doc)[0];
      if (!active) {
        setStatus(labels.noThemeNotice, true);
        return;
      }
      try {
        const bytes = exportThemeToThmxBytes(active);
        const fileName = `${baseFileName(options.documentName ?? active.name, 'theme')}.thmx`;
        deliver(new Blob([bytes as BlobPart], { type: 'application/vnd.ms-officetheme' }), fileName);
        setStatus(`${labels.exportSuccess}: ${fileName}`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error), true);
      }
    };

    const onPotxClick = async () => {
      if (busy) return;
      setBusy(true);
      setStatus(labels.working);
      try {
        const pptxBytes = options.serializePptx ? await options.serializePptx() : await defaultSerializePptx(options.editor);
        const potxBytes = convertPptxToPotxBytes(pptxBytes);
        const fileName = `${baseFileName(options.documentName, 'template')}.potx`;
        deliver(new Blob([potxBytes as BlobPart], { type: POTX_MAIN_CONTENT_TYPE }), fileName);
        setStatus(`${labels.potxSuccess}: ${fileName}`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error), true);
      } finally {
        setBusy(false);
      }
    };

    grid.addEventListener('click', onPresetClick);
    importBtn.addEventListener('click', onImportClick);
    exportBtn.addEventListener('click', onExportClick);
    potxBtn.addEventListener('click', onPotxClick);
    fileInput.addEventListener('change', onFileChange);
    closeBtn.addEventListener('click', onCloseClick);
    dialog.addEventListener('close', finish);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  });
}
