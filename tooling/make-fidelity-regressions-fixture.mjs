/**
 * 生成 fixtures/sample-fidelity-regressions.pptx —— 渲染保真度集中回归固件。
 *
 * 三页 1280×720 宽屏，全部内容确定性构造（零随机数 / 零时间戳），覆盖：
 *   Slide 1：OOXML Strict `%` 数值（alpha / shade / srcRect）、alphaMod / alphaOff、custDash、
 *            grpFill 组合继承填充、custGeom 嵌套同向子路径绕向规范化、
 *            verticalScroll / flowChartPunchedTape / wave 预设几何、
 *            LE/BE 基线 RGB TIFF 按魔数软解码、图片 scene3d 透视、
 *            smGrid / ltUpDiag 图案填充、宽屏径向渐变 userSpaceOnUse。
 *   Slide 2：SmartArt <dsp:txXfrm rot="-5400000"/> 旋转 90° 六边形直立文字、
 *            超链接主题 hlink 色 + 默认单下划线 / ahyp:hlinkClr="tx" 保留原色 / 显式 u="none"、
 *            空段落抑制项目符号且不推进 buAutoNum、母版跨部件 <a:buBlip>、
 *            SYMBOL_BULLETS 字体守卫（Arial 'n' vs Wingdings 'n'）。
 *   Slide 3：SVG 路径 middle 溢出垂直对齐、上下标行级基线追踪、西文弯引号不触发 CJK 挤压、
 *            SVG 两端对齐（justify）、跨 run 西文词簇不拆词、HTML <16px 段落 font-size 消 strut、
 *            buSzPct="125000" 放大项目符号不撑高行距。
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePng, makeZip, NS, nvGrp, px, slideXml, solid, sp, XML } from './lib/ooxml.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 1280;
const H = 720;

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const DSP = 'http://schemas.microsoft.com/office/drawing/2008/diagram';
const AHYP = 'http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor';

/**
 * 构造最小合法基线 TIFF 6.0（4×4，8-bit RGB，未压缩，单 strip）。
 * 严格按 TIFF 规范升序写入 9 个 IFD 标签，支持小端（II）与大端（MM）。
 */
function makeRgbTiff(w, h, littleEndian, pixelFn) {
  const pixelBytes = w * h * 3;
  const ifdOffset = 8;
  const entryCount = 9;
  const bpsOffset = ifdOffset + 2 + entryCount * 12 + 4; // 122
  const dataOffset = bpsOffset + 6; // 128
  const out = new Uint8Array(dataOffset + pixelBytes);
  const dv = new DataView(out.buffer);

  out[0] = littleEndian ? 0x49 : 0x4d;
  out[1] = littleEndian ? 0x49 : 0x4d;
  dv.setUint16(2, 42, littleEndian);
  dv.setUint32(4, ifdOffset, littleEndian);
  dv.setUint16(ifdOffset, entryCount, littleEndian);

  let cursor = ifdOffset + 2;
  const putTag = (tag, type, count, value) => {
    dv.setUint16(cursor, tag, littleEndian);
    dv.setUint16(cursor + 2, type, littleEndian);
    dv.setUint32(cursor + 4, count, littleEndian);
    if (type === 3 && count === 1) {
      dv.setUint16(cursor + 8, value, littleEndian);
      dv.setUint16(cursor + 10, 0, littleEndian);
    } else {
      dv.setUint32(cursor + 8, value, littleEndian);
    }
    cursor += 12;
  };

  putTag(256, 4, 1, w); // ImageWidth
  putTag(257, 4, 1, h); // ImageLength
  putTag(258, 3, 3, bpsOffset); // BitsPerSample = [8, 8, 8]
  putTag(259, 3, 1, 1); // Compression = None
  putTag(262, 3, 1, 2); // PhotometricInterpretation = RGB
  putTag(273, 4, 1, dataOffset); // StripOffsets
  putTag(277, 3, 1, 3); // SamplesPerPixel = 3
  putTag(278, 4, 1, h); // RowsPerStrip
  putTag(279, 4, 1, pixelBytes); // StripByteCounts
  dv.setUint32(cursor, 0, littleEndian); // next IFD = 0

  dv.setUint16(bpsOffset, 8, littleEndian);
  dv.setUint16(bpsOffset + 2, 8, littleEndian);
  dv.setUint16(bpsOffset + 4, 8, littleEndian);

  let p = dataOffset;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixelFn(x, y);
      out[p++] = r;
      out[p++] = g;
      out[p++] = b;
    }
  }
  return out;
}

const samplePng = makePng(16, 16, (x, y) => (x < 8 ? [46, 117, 182] : [237, 125, 49]), 96);
const bulletPng = makePng(12, 12, (x, y) => (Math.hypot(x - 5.5, y - 5.5) <= 4.5 ? [217, 83, 79] : [255, 255, 255]), 96);
const tiffLe = makeRgbTiff(4, 4, true, (x, y) => [220, 40 + x * 40, 60 + y * 40]);
const tiffBe = makeRgbTiff(4, 4, false, (x, y) => [30 + x * 50, 180, 90 + y * 30]);

const picXml = ({ id, name, x, y, w, h, rid, srcRect = '', spPrExtra = '' }) =>
  `<p:pic>
<p:nvPicPr><p:cNvPr id="${id}" name="${name}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
<p:blipFill><a:blip r:embed="${rid}"/>${srcRect}<a:stretch><a:fillRect/></a:stretch></p:blipFill>
<p:spPr><a:xfrm><a:off x="${px(x)}" y="${px(y)}"/><a:ext cx="${px(w)}" cy="${px(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${spPrExtra}</p:spPr>
</p:pic>`;

// ---------------- Slide 1：图形、颜色、几何、TIFF、3D ----------------

const strictAlphaShade = sp({
  x: 40,
  y: 40,
  w: 160,
  h: 90,
  name: 'strict-alpha-shade',
  fill: '<a:solidFill><a:srgbClr val="2060A0"><a:shade val="50%"/><a:alpha val="85%"/></a:srgbClr></a:solidFill>',
  ln: '<a:ln><a:noFill/></a:ln>',
});

const strictSrcRectPic = picXml({
  id: 201,
  name: 'strict-srcrect-pic',
  x: 230,
  y: 40,
  w: 140,
  h: 90,
  rid: 'rId2',
  srcRect: '<a:srcRect b="25%"/>',
});

const alphaModOffDash = sp({
  x: 400,
  y: 40,
  w: 180,
  h: 90,
  name: 'alpha-mod-off-dash',
  fill: '<a:solidFill><a:srgbClr val="336699"><a:alpha val="80000"/><a:alphaMod val="50000"/><a:alphaOff val="10000"/></a:srgbClr></a:solidFill>',
  ln: '<a:ln w="25400"><a:solidFill><a:srgbClr val="112233"/></a:solidFill><a:custDash><a:ds d="300000" sp="150000"/><a:ds d="100000" sp="150000"/></a:custDash></a:ln>',
});

const grpFillGroup = `<p:grpSp>
<p:nvGrpSpPr><p:cNvPr id="210" name="grpfill-group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="${px(610)}" y="${px(40)}"/><a:ext cx="${px(260)}" cy="${px(90)}"/><a:chOff x="0" y="0"/><a:chExt cx="${px(260)}" cy="${px(90)}"/></a:xfrm><a:solidFill><a:srgbClr val="D9534F"/></a:solidFill></p:grpSpPr>
<p:sp><p:nvSpPr><p:cNvPr id="211" name="grpfill-child"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${px(120)}" cy="${px(90)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:grpFill/></p:spPr></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="212" name="grpfill-override"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="${px(140)}" y="0"/><a:ext cx="${px(120)}" cy="${px(90)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="5CB85C"/></a:solidFill></p:spPr></p:sp>
</p:grpSp>`;

// 外框与内孔均为顺时针（同向）；绕向规范化后内孔应反转为逆时针，在 nonzero 填充规则下镂空。
const custGeomNestedCw = `<p:sp>
<p:nvSpPr><p:cNvPr id="220" name="custgeom-nested-cw"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="${px(910)}" y="${px(40)}"/><a:ext cx="${px(120)}" cy="${px(120)}"/></a:xfrm>
<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>
<a:path w="100" h="100">
<a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="100" y="0"/></a:lnTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:close/>
<a:moveTo><a:pt x="25" y="25"/></a:moveTo><a:lnTo><a:pt x="75" y="25"/></a:lnTo><a:lnTo><a:pt x="75" y="75"/></a:lnTo><a:lnTo><a:pt x="25" y="75"/></a:lnTo><a:close/>
</a:path></a:pathLst></a:custGeom>
<a:solidFill><a:srgbClr val="2E75B6"/></a:solidFill></p:spPr>
</p:sp>`;

const presetVerticalScroll = sp({
  x: 40,
  y: 190,
  w: 180,
  h: 130,
  prst: 'verticalScroll',
  name: 'preset-vertical-scroll',
  fill: solid('4472C4'),
  ln: '<a:ln w="12700"><a:solidFill><a:srgbClr val="1F3864"/></a:solidFill></a:ln>',
});

const presetPunchedTape = sp({
  x: 250,
  y: 190,
  w: 200,
  h: 120,
  prst: 'flowChartPunchedTape',
  name: 'preset-punched-tape',
  fill: solid('70AD47'),
  ln: '<a:ln w="12700"><a:solidFill><a:srgbClr val="385723"/></a:solidFill></a:ln>',
});

const presetWave = sp({
  x: 480,
  y: 190,
  w: 220,
  h: 110,
  prst: 'wave',
  avLst: '<a:gd name="adj1" fmla="val 12500"/><a:gd name="adj2" fmla="val 5000"/>',
  name: 'preset-wave',
  fill: solid('ED7D31'),
  ln: '<a:ln w="12700"><a:solidFill><a:srgbClr val="833C0C"/></a:solidFill></a:ln>',
});

const pattSmGrid = sp({
  x: 730,
  y: 190,
  w: 140,
  h: 110,
  name: 'patt-smgrid',
  fill: '<a:pattFill prst="smGrid"><a:fgClr><a:srgbClr val="1F3864"/></a:fgClr><a:bgClr><a:srgbClr val="FFFFFF"/></a:bgClr></a:pattFill>',
});

const pattLtUpDiag = sp({
  x: 890,
  y: 190,
  w: 140,
  h: 110,
  name: 'patt-ltupdiag',
  fill: '<a:pattFill prst="ltUpDiag"><a:fgClr><a:srgbClr val="7030A0"/></a:fgClr><a:bgClr><a:srgbClr val="F2F2F2"/></a:bgClr></a:pattFill>',
});

const radialWide = sp({
  x: 40,
  y: 360,
  w: 320,
  h: 120,
  name: 'radial-wide',
  fill:
    '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FFC000"/></a:gs><a:gs pos="100000"><a:srgbClr val="2E75B6"/></a:gs></a:gsLst>'
    + '<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>',
});

const tiffLePic = picXml({
  id: 230,
  name: 'tiff-le-pic',
  x: 400,
  y: 360,
  w: 120,
  h: 120,
  rid: 'rId3',
});

const tiffBePic = picXml({
  id: 231,
  name: 'tiff-be-pic',
  x: 550,
  y: 360,
  w: 120,
  h: 120,
  rid: 'rId4',
});

const picScene3d = picXml({
  id: 232,
  name: 'pic-scene3d',
  x: 730,
  y: 360,
  w: 220,
  h: 150,
  rid: 'rId2',
  spPrExtra:
    '<a:scene3d><a:camera prst="perspectiveFront" fov="2700000" zoom="100000"><a:rot lat="1800000" lon="19500000" rev="0"/></a:camera>'
    + '<a:lightRig rig="threePt" dir="tl"/></a:scene3d>'
    + `<a:sp3d extrusionH="${px(10)}"><a:bevelT w="${px(6)}" h="${px(4)}"/></a:sp3d>`,
});

const slide1 = slideXml(
  [
    strictAlphaShade,
    strictSrcRectPic,
    alphaModOffDash,
    grpFillGroup,
    custGeomNestedCw,
    presetVerticalScroll,
    presetPunchedTape,
    presetWave,
    pattSmGrid,
    pattLtUpDiag,
    radialWide,
    tiffLePic,
    tiffBePic,
    picScene3d,
  ].join('\n'),
);

// ---------------- Slide 2：SmartArt dsp:txXfrm、超链接三态、空段抑制、母版跨部件 buBlip、符号字体守卫 ----------------

const smartArtFrame = `<p:graphicFrame>
<p:nvGraphicFramePr><p:cNvPr id="300" name="smartart-txxfrm"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
<p:xfrm><a:off x="${px(40)}" y="${px(40)}"/><a:ext cx="${px(300)}" cy="${px(220)}"/></p:xfrm>
<a:graphic><a:graphicData uri="${DGM}">
<dgm:relIds xmlns:dgm="${DGM}" xmlns:r="${NS.r}" r:dm="rId2" r:lo="rId3" r:qs="rId4" r:cs="rId5" r:dgm="rId6"/>
</a:graphicData></a:graphic>
</p:graphicFrame>`;

const hlinkVariants = sp({
  x: 380,
  y: 40,
  w: 520,
  h: 140,
  name: 'hlink-variants',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t"/>',
  text:
    '<a:p>'
    + '<a:r><a:rPr sz="1600"><a:solidFill><a:srgbClr val="111111"/></a:solidFill><a:hlinkClick r:id="rId7"/></a:rPr><a:t>DefaultLink </a:t></a:r>'
    + `<a:r><a:rPr sz="1600"><a:solidFill><a:srgbClr val="1B7A3D"/></a:solidFill><a:hlinkClick r:id="rId7"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="${AHYP}" val="tx"/></a:ext></a:extLst></a:hlinkClick></a:rPr><a:t>KeepColorLink </a:t></a:r>`
    + '<a:r><a:rPr sz="1600" u="none"><a:solidFill><a:srgbClr val="111111"/></a:solidFill><a:hlinkClick r:id="rId7"/></a:rPr><a:t>NoUnderlineLink</a:t></a:r>'
    + '</a:p>',
});

const emptyParaAutoNum = sp({
  x: 380,
  y: 200,
  w: 420,
  h: 160,
  name: 'empty-para-autonum',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t"/>',
  text:
    `<a:p><a:pPr marL="${px(24)}" indent="${px(-24)}"><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:rPr sz="1600"/><a:t>First item</a:t></a:r></a:p>`
    + `<a:p><a:pPr marL="${px(24)}" indent="${px(-24)}"><a:buAutoNum type="arabicPeriod"/></a:pPr><a:endParaRPr sz="1600"/></a:p>`
    + `<a:p><a:pPr marL="${px(24)}" indent="${px(-24)}"><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:rPr sz="1600"/><a:t>Second item</a:t></a:r></a:p>`,
});

// 继承母版 bodyStyle lvl1 的 <a:buBlip r:embed="rId2"/>（滑块自身 rId2 是 diagramData 而非图片）。
const masterBuBlipBody = `<p:sp>
<p:nvSpPr><p:cNvPr id="310" name="master-bublip-body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="${px(40)}" y="${px(300)}"/><a:ext cx="${px(320)}" cy="${px(160)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr anchor="t"/><a:lstStyle/>
<a:p><a:pPr lvl="0"/><a:r><a:rPr sz="1800"/><a:t>Master bullet item</a:t></a:r></a:p>
<a:p><a:pPr lvl="0"/><a:endParaRPr sz="1800"/></a:p>
</p:txBody>
</p:sp>`;

const symbolBulletGuard = sp({
  x: 380,
  y: 380,
  w: 420,
  h: 120,
  name: 'symbol-bullet-guard',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t"/>',
  text:
    `<a:p><a:pPr marL="${px(24)}" indent="${px(-24)}"><a:buFont typeface="Arial"/><a:buChar char="n"/></a:pPr><a:r><a:rPr sz="1600"/><a:t>Latin n kept</a:t></a:r></a:p>`
    + `<a:p><a:pPr marL="${px(24)}" indent="${px(-24)}"><a:buFont typeface="Wingdings"/><a:buChar char="n"/></a:pPr><a:r><a:rPr sz="1600"/><a:t>Wingdings square</a:t></a:r></a:p>`,
});

const hlinkBulletColor = sp({
  x: 840,
  y: 200,
  w: 380,
  h: 90,
  name: 'hlink-bullet-color',
  fill: solid('1F3864'),
  bodyPr: '<a:bodyPr anchor="t"/>',
  text:
    `<a:p><a:pPr marL="${px(24)}" indent="${px(-24)}"><a:buChar char="•"/></a:pPr>`
    + '<a:r><a:rPr sz="1600"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:hlinkClick r:id="rId7"/></a:rPr><a:t>WhiteBulletLink</a:t></a:r></a:p>',
});

const slide2 = slideXml([smartArtFrame, hlinkVariants, emptyParaAutoNum, masterBuBlipBody, symbolBulletGuard, hlinkBulletColor].join('\n'));

// ---------------- Slide 3：双路径文本排版（7 项精细回归） ----------------

const svgMiddleOverflow = sp({
  x: 40,
  y: 80,
  w: 220,
  h: 40,
  name: 'svg-middle-overflow',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="ctr" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  text:
    '<a:p><a:r><a:rPr sz="2400"/><a:t>Line One</a:t></a:r></a:p>'
    + '<a:p><a:r><a:rPr sz="2400"/><a:t>Line Two</a:t></a:r></a:p>'
    + '<a:p><a:r><a:rPr sz="2400"/><a:t>Line Three</a:t></a:r></a:p>',
});

const svgSuperSub = sp({
  x: 300,
  y: 60,
  w: 380,
  h: 70,
  name: 'svg-super-sub',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t"/>',
  text:
    '<a:p>'
    + '<a:r><a:rPr sz="1800"/><a:t>H</a:t></a:r>'
    + '<a:r><a:rPr sz="1800" baseline="-25000"/><a:t>2</a:t></a:r>'
    + '<a:r><a:rPr sz="1800"/><a:t>O + x</a:t></a:r>'
    + '<a:r><a:rPr sz="1800" baseline="30000"/><a:t>2</a:t></a:r>'
    + '<a:r><a:rPr sz="1800"/><a:t>=1</a:t></a:r>'
    + '</a:p>',
});

const westernCurlyQuotes = sp({
  x: 300,
  y: 150,
  w: 420,
  h: 60,
  name: 'western-curly-quotes',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t"/>',
  text: '<a:p><a:r><a:rPr sz="1800"/><a:t>\u201CHello\u201D and \u201CWorld\u201D</a:t></a:r></a:p>',
});

const svgJustify = sp({
  x: 40,
  y: 220,
  w: 240,
  h: 160,
  name: 'svg-justify',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t" lIns="45720" rIns="45720" tIns="45720" bIns="45720"/>',
  text:
    '<a:p><a:pPr algn="just"/><a:r><a:rPr sz="1400"/>'
    + '<a:t>Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi.</a:t>'
    + '</a:r></a:p>',
});

// 精确宽度使前缀 + "<personGrp>" 超出首行，跨 run 词簇必须整体换行而不拆成 "<person" / "Grp>"。
const crossRunWordCluster = sp({
  x: 320,
  y: 230,
  w: 150,
  h: 120,
  name: 'cross-run-word-cluster',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  text:
    '<a:p>'
    + '<a:r><a:rPr sz="1500"/><a:t>prefix </a:t></a:r>'
    + '<a:r><a:rPr sz="1500" b="1"/><a:t>&lt;person</a:t></a:r>'
    + '<a:r><a:rPr sz="1500"><a:solidFill><a:srgbClr val="2E75B6"/></a:solidFill></a:rPr><a:t>Grp&gt;</a:t></a:r>'
    + '</a:p>',
});

const smallFontHtmlStrut = sp({
  x: 520,
  y: 230,
  w: 260,
  h: 60,
  name: 'small-font-html-strut',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t"/>',
  text: '<a:p><a:r><a:rPr sz="900"/><a:t>Tiny 9pt caption</a:t></a:r></a:p>',
});

const largeBulletLineHeight = sp({
  x: 40,
  y: 410,
  w: 420,
  h: 160,
  name: 'large-bullet-line-height',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  text:
    `<a:p><a:pPr marL="${px(30)}" indent="${px(-30)}"><a:buSzPct val="125000"/><a:buChar char="▪"/></a:pPr><a:r><a:rPr sz="1800"/><a:t>Item A</a:t></a:r></a:p>`
    + `<a:p><a:pPr marL="${px(30)}" indent="${px(-30)}"><a:buSzPct val="125000"/><a:buChar char="▪"/></a:pPr><a:r><a:rPr sz="1800"/><a:t>Item B</a:t></a:r></a:p>`,
});

const slide3 = slideXml(
  [svgMiddleOverflow, svgSuperSub, westernCurlyQuotes, svgJustify, crossRunWordCluster, smallFontHtmlStrut, largeBulletLineHeight].join(
    '\n',
  ),
);

// ---------------- SmartArt 缓存 drawing（含 <dsp:txXfrm rot="-5400000"/>） ----------------

const diagramData = `${XML}<dgm:dataModel xmlns:dgm="${DGM}" xmlns:a="${NS.a}">
<dgm:ptLst>
<dgm:pt modelId="0" type="doc"><dgm:prSet/><dgm:spPr/></dgm:pt>
<dgm:pt modelId="n1"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1400"/><a:t>HexLabel</a:t></a:r></a:p></dgm:t></dgm:pt>
</dgm:ptLst>
<dgm:cxnLst><dgm:cxn modelId="c1" srcId="0" destId="n1" srcOrd="0" destOrd="0"/></dgm:cxnLst>
<dgm:bg/><dgm:whole/></dgm:dataModel>`;

const diagramLayout = `${XML}<dgm:layoutDef xmlns:dgm="${DGM}" xmlns:a="${NS.a}" uniqueId="urn:test/hex-txxfrm">
<dgm:title val=""/><dgm:desc val=""/>
<dgm:layoutNode name="root"><dgm:alg type="lin"/><dgm:shape xmlns:r="${NS.r}" type="none"/><dgm:presOf/><dgm:constrLst/><dgm:ruleLst/></dgm:layoutNode>
</dgm:layoutDef>`;

const diagramQuickStyle = `${XML}<dgm:styleDef xmlns:dgm="${DGM}" xmlns:a="${NS.a}" uniqueId="urn:test/style">
<dgm:title val=""/><dgm:desc val=""/><dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d>
<dgm:styleLbl name="node0"><dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d><dgm:sp3d/><dgm:txPr/><dgm:style/></dgm:styleLbl>
</dgm:styleDef>`;

const diagramColors = `${XML}<dgm:colorsDef xmlns:dgm="${DGM}" xmlns:a="${NS.a}" uniqueId="urn:test/colors">
<dgm:title val=""/><dgm:desc val=""/>
<dgm:styleLbl name="node0"><dgm:fillClrLst meth="repeat"><a:schemeClr val="accent1"/></dgm:fillClrLst>
<dgm:linClrLst meth="repeat"><a:schemeClr val="lt1"/></dgm:linClrLst>
<dgm:txLinClrLst/><dgm:txFillClrLst/><dgm:txEffectClrLst/><dgm:effectClrLst/></dgm:styleLbl>
</dgm:colorsDef>`;

const diagramDrawing = `${XML}<dsp:drawing xmlns:dsp="${DSP}" xmlns:a="${NS.a}">
<dsp:spTree>
<dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr>
<dsp:grpSpPr/>
<dsp:sp>
<dsp:nvSpPr><dsp:cNvPr id="1" name="hex-rot90"/><dsp:cNvSpPr/></dsp:nvSpPr>
<dsp:spPr><a:xfrm rot="5400000"><a:off x="${px(30)}" y="${px(20)}"/><a:ext cx="${px(140)}" cy="${px(160)}"/></a:xfrm>
<a:prstGeom prst="hexagon"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="2E75B6"/></a:solidFill></dsp:spPr>
<dsp:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1600" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>UprightHex</a:t></a:r></a:p></dsp:txBody>
<dsp:txXfrm rot="-5400000"><a:off x="${px(40)}" y="${px(45)}"/><a:ext cx="${px(120)}" cy="${px(110)}"/></dsp:txXfrm>
</dsp:sp>
</dsp:spTree>
</dsp:drawing>`;

// ---------------- 整包装配（含母版跨部件 buBlip rels） ----------------

const relXml = (items) => `${XML}<Relationships xmlns="${NS.rel}">${items}</Relationships>`;

const theme = `${XML}<a:theme xmlns:a="${NS.a}" name="FidelityRegressions">
<a:themeElements>
<a:clrScheme name="FidelityRegressions">
<a:dk1><a:sysClr val="windowText" lastClr="1A1A1A"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="1F3864"/></a:dk2><a:lt2><a:srgbClr val="F2F2F2"/></a:lt2>
<a:accent1><a:srgbClr val="2E75B6"/></a:accent1><a:accent2><a:srgbClr val="A6A6A6"/></a:accent2>
<a:accent3><a:srgbClr val="70AD47"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4>
<a:accent5><a:srgbClr val="ED7D31"/></a:accent5><a:accent6><a:srgbClr val="7030A0"/></a:accent6>
<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
</a:clrScheme>
<a:fontScheme name="FidelityRegressions">
<a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
</a:fontScheme>
<a:fmtScheme name="FidelityRegressions">
<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
</a:fmtScheme>
</a:themeElements>
</a:theme>`;

const slideMaster = `${XML}<p:sldMaster xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}">
<p:cSld>
<p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
<p:spTree>${nvGrp}</p:spTree>
</p:cSld>
<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
<p:txStyles>
<p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle>
<p:bodyStyle><a:lvl1pPr marL="${px(28)}" indent="${px(-28)}"><a:buBlip><a:blip r:embed="rId2"/></a:buBlip><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle>
<p:otherStyle><a:defPPr><a:defRPr sz="1600"/></a:defPPr></p:otherStyle>
</p:txStyles>
</p:sldMaster>`;

const slideLayout = `${XML}<p:sldLayout xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}" type="blank">
<p:cSld><p:spTree>${nvGrp}</p:spTree></p:cSld>
<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

const contentTypes = `${XML}<Types xmlns="${NS.ct}">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Default Extension="tiff" ContentType="image/tiff"/>
<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
<Override PartName="/ppt/slides/slide3.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
<Override PartName="/ppt/diagrams/data1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml"/>
<Override PartName="/ppt/diagrams/layout1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.diagramLayout+xml"/>
<Override PartName="/ppt/diagrams/quickStyle1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml"/>
<Override PartName="/ppt/diagrams/colors1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.diagramColors+xml"/>
<Override PartName="/ppt/diagrams/drawing1.xml" ContentType="application/vnd.ms-office.drawingml.diagramDrawing+xml"/>
</Types>`;

const presentation = `${XML}<p:presentation xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}">
<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
<p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst>
<p:sldSz cx="${px(W)}" cy="${px(H)}"/>
<p:notesSz cx="6858000" cy="9144000"/>
<p:defaultTextStyle><a:defPPr><a:defRPr sz="1800"/></a:defPPr></p:defaultTextStyle>
</p:presentation>`;

const entries = [
  ['[Content_Types].xml', contentTypes],
  ['_rels/.rels', relXml(`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/>`)],
  ['ppt/presentation.xml', presentation],
  [
    'ppt/_rels/presentation.xml.rels',
    relXml(
      `<Relationship Id="rId1" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`
        + `<Relationship Id="rId2" Type="${REL}/slide" Target="slides/slide1.xml"/>`
        + `<Relationship Id="rId3" Type="${REL}/slide" Target="slides/slide2.xml"/>`
        + `<Relationship Id="rId4" Type="${REL}/slide" Target="slides/slide3.xml"/>`
        + `<Relationship Id="rId5" Type="${REL}/theme" Target="theme/theme1.xml"/>`,
    ),
  ],
  ['ppt/theme/theme1.xml', theme],
  ['ppt/slideMasters/slideMaster1.xml', slideMaster],
  [
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    relXml(
      `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`
        + `<Relationship Id="rId2" Type="${REL}/image" Target="../media/bullet-icon.png"/>`
        + `<Relationship Id="rId3" Type="${REL}/theme" Target="../theme/theme1.xml"/>`,
    ),
  ],
  ['ppt/slideLayouts/slideLayout1.xml', slideLayout],
  [
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    relXml(`<Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/>`),
  ],
  ['ppt/slides/slide1.xml', slide1],
  [
    'ppt/slides/_rels/slide1.xml.rels',
    relXml(
      `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`
        + `<Relationship Id="rId2" Type="${REL}/image" Target="../media/sample-dot.png"/>`
        + `<Relationship Id="rId3" Type="${REL}/image" Target="../media/le-rgb.tiff"/>`
        + `<Relationship Id="rId4" Type="${REL}/image" Target="../media/be-rgb.tiff"/>`,
    ),
  ],
  ['ppt/slides/slide2.xml', slide2],
  [
    'ppt/slides/_rels/slide2.xml.rels',
    relXml(
      `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`
        + `<Relationship Id="rId2" Type="${REL}/diagramData" Target="../diagrams/data1.xml"/>`
        + `<Relationship Id="rId3" Type="${REL}/diagramLayout" Target="../diagrams/layout1.xml"/>`
        + `<Relationship Id="rId4" Type="${REL}/diagramQuickStyle" Target="../diagrams/quickStyle1.xml"/>`
        + `<Relationship Id="rId5" Type="${REL}/diagramColors" Target="../diagrams/colors1.xml"/>`
        + `<Relationship Id="rId6" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing1.xml"/>`
        + `<Relationship Id="rId7" Type="${REL}/hyperlink" Target="https://example.org/fidelity" TargetMode="External"/>`,
    ),
  ],
  ['ppt/slides/slide3.xml', slide3],
  [
    'ppt/slides/_rels/slide3.xml.rels',
    relXml(`<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`),
  ],
  ['ppt/diagrams/data1.xml', diagramData],
  ['ppt/diagrams/layout1.xml', diagramLayout],
  ['ppt/diagrams/quickStyle1.xml', diagramQuickStyle],
  ['ppt/diagrams/colors1.xml', diagramColors],
  ['ppt/diagrams/drawing1.xml', diagramDrawing],
  ['ppt/media/sample-dot.png', samplePng],
  ['ppt/media/bullet-icon.png', bulletPng],
  ['ppt/media/le-rgb.tiff', tiffLe],
  ['ppt/media/be-rgb.tiff', tiffBe],
];

const out = makeZip(entries);
writeFileSync(join(root, 'fixtures/sample-fidelity-regressions.pptx'), out);
console.log(`fixtures/sample-fidelity-regressions.pptx 已生成（3 页，${(out.length / 1024).toFixed(1)} KB）`);
