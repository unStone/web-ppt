import { paragraphLayoutDirectFlags, PARAGRAPH_LAYOUT_DIRECT_BITS } from '../edit-metadata';
import type { ParagraphLayoutDirectFlags, TextRunDirectFlags } from '../edit-metadata';
import type { Paragraph, ParagraphBulletInfo, TextRun } from '../types';
import { formatDrawingAutoNumber } from '../text-auto-number';
import { directParagraphProps, effectiveParagraphProps } from './paragraph-props';
import type { Bullet, ParaProps, TextEnv } from './text';

const SYMBOL_FONT_RE = /wingdings|webdings|symbol|zapf\s*dingbats/i;
const WINGDINGS3_FONT_RE = /^wingdings\s*3$/i;

/**
 * 符号字体单字节码位（同时覆盖 0x00..0xFF 与 0xF000..0xF0FF 私用区）→ 通用 Unicode。
 * 非 PUA 的 ASCII/Latin-1 字符必须配合符号字体守卫使用，避免误替换正文拉丁字母项目符号。
 */
const SYMBOL_CODE_BULLETS: Record<number, string> = {
  0x46: '☞',
  0x6c: '●',
  0x6e: '▪',
  0x70: '❑',
  0x71: '❑',
  0x75: '◆',
  0x76: '❖',
  0x77: '♦',
  0xa7: '▪',
  0xa8: '□',
  0xb2: '◇',
  0xb7: '•',
  0xd8: '➢',
  0xfc: '✓',
  0xfe: '☑',
};

const WINGDINGS3_CODE_BULLETS: Record<number, string> = {
  0x70: '▲',
  0x71: '▼',
  0x74: '◄',
  0x75: '►',
  0x7d: '▸',
  0x80: '➔',
  0x82: '→',
};

function resolveCharBullet(char: string, font: string | null): string {
  if (!char) return char;
  const code = char.charCodeAt(0);
  const isPua = code >= 0xf000 && code <= 0xf0ff;
  const isSymbolFont = !!font && SYMBOL_FONT_RE.test(font);
  if (char.length === 1 && (isPua || (code <= 0xff && isSymbolFont))) {
    const low = isPua ? code - 0xf000 : code;
    if (font && WINGDINGS3_FONT_RE.test(font)) {
      const wd3 = WINGDINGS3_CODE_BULLETS[low];
      if (wd3) return wd3;
    }
    const mapped = SYMBOL_CODE_BULLETS[low];
    if (mapped) return mapped;
    return '•';
  }
  return char;
}

function resolveBulletImage(bullet: Extract<Bullet, { kind: 'image' }>, fallback: TextEnv['resolveImage']): string | null {
  if (bullet.src !== undefined) return bullet.src;
  if (bullet.resolve) return bullet.resolve();
  return fallback?.(bullet.rid) ?? null;
}

function bulletText(
  bullet: Bullet | undefined,
  effectiveFont: string | null,
  counters: number[],
  lvl: number,
  suppress: boolean,
): string | null {
  if (!bullet || bullet.kind !== 'auto') {
    counters.length = lvl + 1;
    delete counters[lvl];
  }
  if (suppress) return null;
  if (!bullet || bullet.kind === 'none' || bullet.kind === 'image') return null;
  if (bullet.kind === 'char') return resolveCharBullet(bullet.char, effectiveFont);
  counters.length = lvl + 1;
  counters[lvl] = (counters[lvl] ?? bullet.startAt - 1) + 1;
  return formatDrawingAutoNumber(bullet.scheme, counters[lvl]);
}

function bulletInfo(props: ParaProps, resolveImage: TextEnv['resolveImage']): ParagraphBulletInfo {
  const bullet = props.bullet;
  if (!bullet || bullet.kind === 'none') return { kind: 'none' };
  const style = {
    ...(props.buColor !== undefined ? { color: props.buColor } : {}),
    ...(props.buFont !== undefined ? { font: props.buFont } : {}),
    ...(props.buSizePts !== undefined
      ? { size: { kind: 'points' as const, value: props.buSizePts * 0.75 } }
      : props.buSizePct !== undefined
        ? { size: props.buSizePct === null ? null : { kind: 'percent' as const, value: props.buSizePct } }
        : {}),
  };
  if (bullet.kind === 'char') {
    return {
      kind: 'char',
      char: bullet.char,
      ...(bullet.font && style.font === undefined ? { font: bullet.font } : {}),
      ...style,
    };
  }
  if (bullet.kind === 'auto') {
    return { kind: 'autoNum', type: bullet.scheme, startAt: bullet.startAt, ...style };
  }
  return {
    kind: 'image',
    rid: bullet.rid,
    src: resolveBulletImage(bullet, resolveImage),
    ...style,
  };
}

function directParagraphLayoutBits(props: ParaProps): ParagraphLayoutDirectFlags {
  let bits = 0;
  if (props.bullet !== undefined) bits |= PARAGRAPH_LAYOUT_DIRECT_BITS.bullet;
  if (props.buColor !== undefined) bits |= PARAGRAPH_LAYOUT_DIRECT_BITS.bulletColor;
  if (props.buFont !== undefined) bits |= PARAGRAPH_LAYOUT_DIRECT_BITS.bulletFont;
  if (props.buSizePct !== undefined || props.buSizePts !== undefined) {
    bits |= PARAGRAPH_LAYOUT_DIRECT_BITS.bulletSize;
  }
  if (props.rtl !== undefined) bits |= PARAGRAPH_LAYOUT_DIRECT_BITS.rtl;
  return paragraphLayoutDirectFlags(bits);
}

export interface ParagraphMaterialization {
  lvl: number;
  resolved: ParaProps;
  inherited: ParaProps;
  direct: ParaProps;
  directRun: TextRunDirectFlags;
  runs: TextRun[];
  counters: number[];
  lnSpcReduction: number;
  env: TextEnv;
  /** 真实正文解析对空段落抑制项目符号并跳过自动编号递增；九级模板与空列表编辑契约不传。 */
  suppressEmptyBullet?: boolean;
  /** 首 run 应用超链接主题色覆写前的文字原色；无显式 buClr 时项目符号沿用该色而非链接色。 */
  firstRunPreHlinkColor?: string | null;
}

/** 正文解析与版式九级模板共用同一套有效段落求值，避免继承语义漂移。 */
export function materializeParagraph(input: ParagraphMaterialization): Paragraph {
  const { lvl, resolved, inherited, direct, directRun, runs, counters, lnSpcReduction, env, suppressEmptyBullet, firstRunPreHlinkColor } =
    input;
  const maxSize = Math.max(...runs.map((run) => run.size), 1);
  const effective = effectiveParagraphProps(resolved, maxSize, lnSpcReduction);
  const suppressBullet = suppressEmptyBullet === true && !runs.some((run) => run.text.length > 0 || !!run.math?.length);
  const effectiveBulletFont =
    resolved.buFont !== undefined ? resolved.buFont : resolved.bullet?.kind === 'char' ? resolved.bullet.font : null;
  const bullet = bulletText(resolved.bullet, effectiveBulletFont, counters, lvl, suppressBullet);
  const bulletImage = !suppressBullet && resolved.bullet?.kind === 'image' ? resolveBulletImage(resolved.bullet, env.resolveImage) : null;
  const bulletColor =
    resolved.buColor ?? (bullet && firstRunPreHlinkColor && firstRunPreHlinkColor !== runs[0]?.color ? firstRunPreHlinkColor : null);
  // 只在段落含 \t 或显式非空 tabLst 时物化制表位元数据，避免无制表符页面产生无关 JSON 膨胀。
  const hasTab = runs.some((run) => run.text.includes('\t'));
  const tabs = resolved.tabs?.length ? resolved.tabs.map((stop) => ({ ...stop })) : undefined;
  const defTabSz = (hasTab || tabs !== undefined) && resolved.defTabSz !== undefined ? resolved.defTabSz : undefined;
  return {
    align: effective.align,
    lvl,
    marL: effective.marginLeft,
    indent: effective.indent,
    bullet,
    lineHeight: effective.lineHeight,
    spaceBefore: effective.spaceBefore,
    spaceAfter: effective.spaceAfter,
    runs,
    bulletColor,
    bulletFont: resolved.buFont ?? null,
    bulletSize: resolved.buSizePts !== undefined ? resolved.buSizePts / maxSize : (resolved.buSizePct ?? null),
    bulletImage,
    rtl: resolved.rtl,
    ...(tabs ? { tabs } : {}),
    ...(defTabSz !== undefined ? { defTabSz } : {}),
    ...(env.edit
      ? {
          editInfo: {
            inheritedParagraphProps: {
              level: 0,
              ...effectiveParagraphProps(inherited, maxSize, lnSpcReduction),
            },
            directParagraphProps: directParagraphProps(direct),
            directRun,
            directLayout: directParagraphLayoutBits(direct),
            ...(resolved.bullet?.kind === 'auto'
              ? { autoNumbering: { scheme: resolved.bullet.scheme, startAt: resolved.bullet.startAt } }
              : {}),
            bullet: bulletInfo(resolved, env.resolveImage),
            inheritedBullet: bulletInfo(inherited, env.resolveImage),
          },
        }
      : {}),
  };
}
