/**
 * 生成 fixtures/sample-v11-fidelity.pptx —— 1.1.0 渲染保真度集中回归固件。
 *
 * 三页 1280×720 宽屏，全部内容确定性构造（零随机数 / 零时间戳），覆盖 1.1 全部 8 项能力：
 *   Slide 1：P2-A 制表符 \t + tabLst (l/ctr/r/dec) + defTabSz + 空 <a:tabLst/> 清空继承表；
 *            v1.1-4 bodyPr@spcFirstLastPara="1" 首末段间距与 ="0" 对照。
 *   Slide 2：P2-B custGeom 多 <a:path> 独立 fill (none/norm/darken/lighten) 与 stroke="0"；
 *            v1.1-3 预设形状 textRect (wedgeRoundRectCallout / flowChartPunchedTape / ellipse)
 *                   与非满框 custGeom <a:rect> + flipH 镜像；
 *            P2-C 3D lightRig/rot + 球体圆弧 bevelT。
 *   Slide 3：v1.1-1 偏心径向渐变 fillToRect + tileRect（左上 / 右下 / 顶部）与 path="rect"；
 *            v1.1-2 PNG clrChange 色键透明（精确命中 / 零命中直通 / useA="0" 保留 alpha）；
 *            v1.1-5 形状渐变描边 a:ln/a:gradFill（0 高横线 / 0 宽竖线 / 半透明渐隐描边）。
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deck, makePng, px, slideXml, solid, sp } from './lib/ooxml.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 1280;
const H = 720;
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// 8×8 RGBA 测试图：左半(x<4)为 #EDF1F2（y<6 不透明 a=255，y>=6 半透明 a=128），右半(x>=4)为 #2E75B6 a=255。
const clrChangePng = makePng(
  8,
  8,
  (x, y) => {
    if (x < 4) return [0xed, 0xf1, 0xf2, y < 6 ? 255 : 128];
    return [0x2e, 0x75, 0xb6, 255];
  },
  96,
  true,
);

// ---------------- Slide 1：P2-A 制表符 + v1.1-4 spcFirstLastPara ----------------

const tabsDefault = sp({
  x: 40,
  y: 40,
  w: 600,
  h: 70,
  name: 'tabs-default',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  text: `<a:p><a:pPr defTabSz="${px(80)}"/><a:r><a:rPr sz="1600"/><a:t>\tIndented</a:t></a:r></a:p>`,
});

const tabsAligned = sp({
  x: 40,
  y: 130,
  w: 960,
  h: 80,
  name: 'tabs-aligned',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  text:
    '<a:p><a:pPr><a:tabLst>'
    + `<a:tab pos="${px(200)}" algn="l"/>`
    + `<a:tab pos="${px(400)}" algn="ctr"/>`
    + `<a:tab pos="${px(600)}" algn="r"/>`
    + `<a:tab pos="${px(800)}" algn="dec"/>`
    + '</a:tabLst></a:pPr>'
    + '<a:r><a:rPr sz="1600"/><a:t>A\tLeft\tMid\tRight\t12.34</a:t></a:r></a:p>',
});

const tabsEmptyOverride = sp({
  x: 40,
  y: 230,
  w: 640,
  h: 70,
  name: 'tabs-empty-override',
  fill: '<a:noFill/>',
  bodyPr: '<a:bodyPr anchor="t" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  lstStyle: `<a:lstStyle><a:lvl1pPr><a:tabLst><a:tab pos="${px(500)}" algn="r"/></a:tabLst></a:lvl1pPr></a:lstStyle>`,
  text: '<a:p><a:pPr lvl="0"><a:tabLst/></a:pPr><a:r><a:rPr sz="1600"/><a:t>\tReset</a:t></a:r></a:p>',
});

const spcFirstLastParas =
  '<a:p><a:pPr><a:spcBef><a:spcPts val="1500"/></a:spcBef><a:spcAft><a:spcPts val="1200"/></a:spcAft></a:pPr>'
  + '<a:r><a:rPr sz="1800"/><a:t>First Paragraph</a:t></a:r></a:p>'
  + '<a:p><a:pPr><a:spcBef><a:spcPts val="1500"/></a:spcBef><a:spcAft><a:spcPts val="1200"/></a:spcAft></a:pPr>'
  + '<a:r><a:rPr sz="1800"/><a:t>Last Paragraph</a:t></a:r></a:p>';

const spcFirstLastOn = sp({
  x: 40,
  y: 350,
  w: 420,
  h: 200,
  name: 'spc-first-last-on',
  fill: solid('F2F2F2'),
  bodyPr: '<a:bodyPr anchor="t" spcFirstLastPara="1" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  text: spcFirstLastParas,
});

const spcFirstLastOff = sp({
  x: 500,
  y: 350,
  w: 420,
  h: 200,
  name: 'spc-first-last-off',
  fill: solid('F2F2F2'),
  bodyPr: '<a:bodyPr anchor="t" spcFirstLastPara="0" lIns="0" rIns="0" tIns="0" bIns="0"/>',
  text: spcFirstLastParas,
});

const slide1 = slideXml([tabsDefault, tabsAligned, tabsEmptyOverride, spcFirstLastOn, spcFirstLastOff].join('\n'));

// ---------------- Slide 2：P2-B custGeom 多 path + v1.1-3 textRect + P2-C 3D lightRig/rot ----------------

const custGeomMultiPath = `<p:sp>
<p:nvSpPr><p:cNvPr id="401" name="custgeom-multi-path"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr>
<a:xfrm><a:off x="${px(40)}" y="${px(40)}"/><a:ext cx="${px(220)}" cy="${px(160)}"/></a:xfrm>
<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>
<a:path w="220" h="160" fill="none"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="220" y="0"/></a:lnTo><a:lnTo><a:pt x="220" y="160"/></a:lnTo><a:lnTo><a:pt x="0" y="160"/></a:lnTo><a:close/></a:path>
<a:path w="220" h="160" stroke="0"><a:moveTo><a:pt x="10" y="10"/></a:moveTo><a:lnTo><a:pt x="210" y="10"/></a:lnTo><a:lnTo><a:pt x="210" y="80"/></a:lnTo><a:lnTo><a:pt x="10" y="80"/></a:lnTo><a:close/></a:path>
<a:path w="220" h="160" fill="darken" stroke="0"><a:moveTo><a:pt x="10" y="90"/></a:moveTo><a:lnTo><a:pt x="105" y="90"/></a:lnTo><a:lnTo><a:pt x="105" y="150"/></a:lnTo><a:lnTo><a:pt x="10" y="150"/></a:lnTo><a:close/></a:path>
<a:path w="220" h="160" fill="lighten" stroke="0"><a:moveTo><a:pt x="115" y="90"/></a:moveTo><a:lnTo><a:pt x="210" y="90"/></a:lnTo><a:lnTo><a:pt x="210" y="150"/></a:lnTo><a:lnTo><a:pt x="115" y="150"/></a:lnTo><a:close/></a:path>
</a:pathLst></a:custGeom>
<a:solidFill><a:srgbClr val="4472C4"/></a:solidFill>
<a:ln w="25400"><a:solidFill><a:srgbClr val="1F3864"/></a:solidFill></a:ln>
</p:spPr>
</p:sp>`;

const textRectCallout = sp({
  x: 300,
  y: 40,
  w: 300,
  h: 140,
  prst: 'wedgeRoundRectCallout',
  avLst: '<a:gd name="adj1" fmla="val 32163"/><a:gd name="adj2" fmla="val 64750"/><a:gd name="adj3" fmla="val 16667"/>',
  name: 'textrect-callout',
  fill: solid('E8F1FA'),
  ln: '<a:ln w="12700"><a:solidFill><a:srgbClr val="2E75B6"/></a:solidFill></a:ln>',
  bodyPr: '<a:bodyPr anchor="ctr"/>',
  text: '<a:p><a:r><a:rPr sz="1600"/><a:t>Callout text inside rounded inset</a:t></a:r></a:p>',
});

const textRectTape = sp({
  x: 640,
  y: 40,
  w: 240,
  h: 120,
  prst: 'flowChartPunchedTape',
  name: 'textrect-tape',
  fill: solid('E2EFDA'),
  ln: '<a:ln w="12700"><a:solidFill><a:srgbClr val="548235"/></a:solidFill></a:ln>',
  bodyPr: '<a:bodyPr anchor="ctr"/>',
  text: '<a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1400"/><a:t>Tape safe band</a:t></a:r></a:p>',
});

const textRectEllipse = sp({
  x: 920,
  y: 40,
  w: 160,
  h: 160,
  prst: 'ellipse',
  name: 'textrect-ellipse',
  fill: solid('FFF2CC'),
  ln: '<a:ln w="12700"><a:solidFill><a:srgbClr val="BF9000"/></a:solidFill></a:ln>',
  bodyPr: '<a:bodyPr anchor="ctr"/>',
  text: '<a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1400"/><a:t>Ellipse</a:t></a:r></a:p>',
});

// 非满框 custGeom <a:rect> 位于左侧 [0..120]，搭配 flipH="1" 渲染期应镜像至右侧 [80..200]。
const textRectCustGeomFlipH = `<p:sp>
<p:nvSpPr><p:cNvPr id="410" name="textrect-custgeom-fliph"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr>
<a:xfrm flipH="1"><a:off x="${px(40)}" y="${px(250)}"/><a:ext cx="${px(200)}" cy="${px(100)}"/></a:xfrm>
<a:custGeom>
<a:avLst/>
<a:gdLst><a:gd name="trR" fmla="*/ w 60000 100000"/></a:gdLst>
<a:ahLst/><a:cxnLst/>
<a:rect l="0" t="0" r="trR" b="b"/>
<a:pathLst><a:path w="200" h="100"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="200" y="0"/></a:lnTo><a:lnTo><a:pt x="200" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:close/></a:path></a:pathLst>
</a:custGeom>
<a:solidFill><a:srgbClr val="D9E1F2"/></a:solidFill>
</p:spPr>
<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr sz="1400"/><a:t>Flipped Rect</a:t></a:r></a:p></p:txBody>
</p:sp>`;

const sphereLightRigRot = sp({
  x: 300,
  y: 250,
  w: 120,
  h: 120,
  prst: 'ellipse',
  name: 'sphere-lightrig-rot',
  fill: solid('E03131'),
  ln: '<a:ln><a:noFill/></a:ln>',
  effect:
    '<a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="0" rev="0"/></a:camera>'
    + '<a:lightRig rig="balanced" dir="t"><a:rot lat="0" lon="0" rev="8700000"/></a:lightRig></a:scene3d>'
    + '<a:sp3d><a:bevelT w="190500" h="38100"/></a:sp3d>',
  bodyPr: '<a:bodyPr anchor="ctr"/>',
  text: '<a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2000" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>3D</a:t></a:r></a:p>',
});

const slide2 = slideXml(
  [custGeomMultiPath, textRectCallout, textRectTape, textRectEllipse, textRectCustGeomFlipH, sphereLightRigRot].join('\n'),
);

// ---------------- Slide 3：v1.1-1 偏心径向渐变 + v1.1-2 PNG clrChange + v1.1-5 形状渐变描边 ----------------

const radialTopLeft = sp({
  x: 40,
  y: 40,
  w: 200,
  h: 100,
  name: 'radial-top-left',
  fill:
    '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FFE699"/></a:gs><a:gs pos="100000"><a:srgbClr val="2E75B6"/></a:gs></a:gsLst>'
    + '<a:path path="circle"><a:fillToRect r="100000" b="100000"/></a:path><a:tileRect l="-100000" t="-100000"/></a:gradFill>',
});

const radialBottomRight = sp({
  x: 270,
  y: 40,
  w: 200,
  h: 100,
  name: 'radial-bottom-right',
  fill:
    '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FFE699"/></a:gs><a:gs pos="100000"><a:srgbClr val="2E75B6"/></a:gs></a:gsLst>'
    + '<a:path path="circle"><a:fillToRect l="100000" t="100000"/></a:path><a:tileRect r="-100000" b="-100000"/></a:gradFill>',
});

const radialTopSpot = sp({
  x: 500,
  y: 40,
  w: 200,
  h: 100,
  name: 'radial-top-spot',
  fill:
    '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FFFFFF"/></a:gs><a:gs pos="100000"><a:srgbClr val="1F3864"/></a:gs></a:gsLst>'
    + '<a:path path="circle"><a:fillToRect l="50000" t="-80000" r="50000" b="180000"/></a:path></a:gradFill>',
});

const radialRectPath = sp({
  x: 730,
  y: 40,
  w: 200,
  h: 100,
  name: 'radial-rect-path',
  fill:
    '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FFC000"/></a:gs><a:gs pos="100000"><a:srgbClr val="7030A0"/></a:gs></a:gsLst>'
    + '<a:path path="rect"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>',
});

const picClr = ({ id, name, x, y, clrXml = '' }) =>
  `<p:pic>
<p:nvPicPr><p:cNvPr id="${id}" name="${name}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
<p:blipFill><a:blip r:embed="rId2">${clrXml}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill>
<p:spPr><a:xfrm><a:off x="${px(x)}" y="${px(y)}"/><a:ext cx="${px(100)}" cy="${px(100)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
</p:pic>`;

const picOrig = picClr({ id: 501, name: 'pic-clrchange-orig', x: 40, y: 190 });
const picHit = picClr({
  id: 502,
  name: 'pic-clrchange-hit',
  x: 170,
  y: 190,
  clrXml:
    '<a:clrChange><a:clrFrom><a:srgbClr val="EDF1F2"/></a:clrFrom><a:clrTo><a:srgbClr val="EDF1F2"><a:alpha val="0"/></a:srgbClr></a:clrTo></a:clrChange>',
});
const picMiss = picClr({
  id: 503,
  name: 'pic-clrchange-miss',
  x: 300,
  y: 190,
  clrXml:
    '<a:clrChange><a:clrFrom><a:srgbClr val="123456"/></a:clrFrom><a:clrTo><a:srgbClr val="123456"><a:alpha val="0"/></a:srgbClr></a:clrTo></a:clrChange>',
});
const picUseA0 = picClr({
  id: 504,
  name: 'pic-clrchange-usea0',
  x: 430,
  y: 190,
  clrXml:
    '<a:clrChange useA="0"><a:clrFrom><a:srgbClr val="EDF1F2"/></a:clrFrom><a:clrTo><a:srgbClr val="FF0000"/></a:clrTo></a:clrChange>',
});

// 0 高横线与 0 宽竖线渐变描边 + 半透明渐隐边框
const gradStrokeHLine = sp({
  x: 40,
  y: 360,
  w: 300,
  h: 0,
  prst: 'line',
  name: 'grad-stroke-hline',
  ln:
    '<a:ln w="38100"><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="1A365D"/></a:gs><a:gs pos="100000"><a:srgbClr val="3182CE"/></a:gs></a:gsLst>'
    + '<a:lin ang="0" scaled="1"/></a:gradFill></a:ln>',
});

const gradStrokeVLine = sp({
  x: 380,
  y: 340,
  w: 0,
  h: 200,
  prst: 'line',
  name: 'grad-stroke-vline',
  ln:
    '<a:ln w="38100"><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="E03131"/></a:gs><a:gs pos="100000"><a:srgbClr val="2F9E44"/></a:gs></a:gsLst>'
    + '<a:lin ang="5400000" scaled="1"/></a:gradFill></a:ln>',
});

const gradStrokeAlphaBox = sp({
  x: 440,
  y: 350,
  w: 240,
  h: 120,
  name: 'grad-stroke-alpha-box',
  fill: '<a:noFill/>',
  ln:
    '<a:ln w="38100"><a:gradFill><a:gsLst>'
    + '<a:gs pos="0"><a:srgbClr val="3182CE"><a:alpha val="0"/></a:srgbClr></a:gs>'
    + '<a:gs pos="50000"><a:srgbClr val="3182CE"/></a:gs>'
    + '<a:gs pos="100000"><a:srgbClr val="3182CE"><a:alpha val="0"/></a:srgbClr></a:gs>'
    + '</a:gsLst><a:lin ang="0" scaled="1"/></a:gradFill></a:ln>',
});

const slide3 = slideXml(
  [
    radialTopLeft,
    radialBottomRight,
    radialTopSpot,
    radialRectPath,
    picOrig,
    picHit,
    picMiss,
    picUseA0,
    gradStrokeHLine,
    gradStrokeVLine,
    gradStrokeAlphaBox,
  ].join('\n'),
);

const out = deck({
  name: 'V11Fidelity',
  width: W,
  height: H,
  slides: [slide1, slide2, slide3],
  extraTypes: '<Default Extension="png" ContentType="image/png"/>',
  extraEntries: [['ppt/media/clr-key.png', clrChangePng]],
  slideRelationships: [[], [], [`<Relationship Id="rId2" Type="${REL}/image" Target="../media/clr-key.png"/>`]],
});

writeFileSync(join(root, 'fixtures/sample-v11-fidelity.pptx'), out);
console.log(`fixtures/sample-v11-fidelity.pptx 已生成（3 页，${(out.length / 1024).toFixed(1)} KB）`);
