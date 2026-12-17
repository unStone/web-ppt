/**
 * 生成 fixtures/sample-ppt-text-color.ppt —— .ppt 文字颜色 ColorIndexStruct 的取值矩阵。
 *
 * 现有 .ppt 固件全部由 LibreOffice 转出，文字颜色清一色是 0xFE 开头的字面 RGB，
 * 配色索引色零覆盖，所以「索引在高字节」的解码错误长期没有被测到。
 * 这里手工构造一页：母版带非默认配色方案与标题默认色，三个文本框分别覆盖
 * 显式配色索引、显式 RGB、未定义色、越界索引与不带颜色标志的继承。
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeCfb } from './lib/ooxml.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- 记录构造 ----------

const rec = (verInst, type, body) => {
  const out = Buffer.alloc(8 + body.length);
  out.writeUInt16LE(verInst, 0);
  out.writeUInt16LE(type, 2);
  out.writeUInt32LE(body.length, 4);
  Buffer.from(body).copy(out, 8);
  return out;
};
const utf16 = (s) => Buffer.from(s, 'utf16le');
const u32 = (...v) => {
  const b = Buffer.alloc(v.length * 4);
  v.forEach((x, i) => b.writeUInt32LE(x >>> 0, i * 4));
  return b;
};
const u16 = (...v) => {
  const b = Buffer.alloc(v.length * 2);
  v.forEach((x, i) => b.writeUInt16LE(x, i * 2));
  return b;
};

const CONTAINER = 0x0f;
const CLIENT_TEXTBOX = 0xf00d;

/**
 * StyleTextPropAtom：单段文本的段落段 count 已含段末标记（正文 + 1），读完即进入字符段；
 * count 为 0 的收尾记录只出现在字符段末尾。段落段多写一条会让解析器把它当成字符段，
 * 字符属性全部丢失。ColorIndexStruct 的掩码位是 0x40000，数据只占 4 字节。
 */
function styleTextProp(textLen, charRuns) {
  const para = Buffer.concat([u32(textLen + 1), u16(0), u32(0)]);
  const covered = charRuns.reduce((n, [count]) => n + count, 0);
  if (covered !== textLen) throw new Error(`字符段共覆盖 ${covered} 字符，与正文 ${textLen} 字符不符`);
  const chars = charRuns.map(([count, color]) => (color === undefined ? u32(count, 0) : Buffer.concat([u32(count, 0x40000), u32(color)])));
  chars.push(u32(1, 0), u32(0, 0));
  return rec(0x00, 0x0fa1, Buffer.concat([para, ...chars]));
}

/** [count, color]；color 为 ColorIndexStruct 原始值，undefined 表示该段不带颜色标志 */
function textbox(id, textType, text, charRuns, top) {
  const sp = rec((1 << 4) | 0x2, 0xf00a, u32(id, 0)); // 矩形，无填充无描边
  const anchor = rec(0x0, 0xf010, u16(top, 600, 5160, top + 720));
  const body = Buffer.concat([
    rec(0x00, 0x0f9f, u32(textType)), // TextHeaderAtom：决定继承哪套母版样式
    rec(0x00, 0x0fa0, utf16(text)),
    styleTextProp(text.length, charRuns),
  ]);
  return rec(CONTAINER, 0xf004, Buffer.concat([sp, anchor, rec(0x00, CLIENT_TEXTBOX, body)]));
}

// ---------- 配色方案（ColorSchemeAtom 逐字节存 red、green、blue、reserved） ----------

const SCHEME = ['f0e0d0', '112233', '445566', '778899', 'aabbcc', 'd0e0f0', '13579b', '2468ac'].map((hex) =>
  Number.parseInt(hex.slice(4, 6) + hex.slice(2, 4) + hex.slice(0, 2), 16),
);

/** 母版：配色方案（recInstance 1）与标题（TextTypeEnum 0）0 级默认色取配色索引 3 */
const master = rec(
  CONTAINER,
  0x03f8,
  Buffer.concat([rec(0x11, 0x07f0, u32(...SCHEME)), rec(0x0, 0x0fa3, Buffer.concat([u16(1), u32(0), u32(0x40000), u32(0x03000000)]))]),
);

const TITLE = 0;
const BODY = 1;
const RGB_11_22_33 = 0xfe332211;

const shapes = [
  textbox(
    1,
    TITLE,
    'aabbccdefgh',
    [
      [2, 0x01000000], // 索引 1：文本色
      [2, 0x03000000], // 索引 3：标题文本色
      [2, 0x05000000], // 索引 5：强调色 1
      [1, RGB_11_22_33], // 0xFE：低三字节是字面 RGB
      [1, 0xff000000], // 0xFF：未定义，继承母版默认色
      [1, 0x07000000], // 索引 7：强调色 3
      [1, 0x00000000], // 索引 0：背景色
      [1, 0x09000000], // 越界索引：按未定义处理
    ],
    480,
  ),
  textbox(2, TITLE, 'plain', [[5, undefined]], 1320), // 不带颜色标志：继承母版标题色
  textbox(3, BODY, 'body', [[4, undefined]], 2160), // 母版没有 body 样式：退回内建黑色
];

const slide = rec(CONTAINER, 0x03ee, rec(CONTAINER, 0x040c, rec(CONTAINER, 0xf002, rec(CONTAINER, 0xf003, Buffer.concat(shapes)))));

const out = writeCfb([['PowerPoint Document', Buffer.concat([master, slide])]]);
writeFileSync(join(root, 'fixtures/sample-ppt-text-color.ppt'), out);
console.log(`fixtures/sample-ppt-text-color.ppt 已生成（${out.length} 字节）`);
