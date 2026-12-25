import { mkdirSync, writeFileSync } from 'node:fs';
import { deck, slideXml, solid, sp, label, makePng, NS } from './lib/ooxml.mjs';
const fill = solid('B34128');
const shape = (x, y, w, h, prst = 'rect', primary = false) =>
  sp({
    x,
    y,
    w,
    h,
    prst,
    fill: primary ? fill : solid('155BB1'),
    text: primary ? label('Primary') : label('Operand'),
    ln: '<a:ln w="12700">' + solid('000000') + '</a:ln>',
  });
const rect = () => shape(30, 30, 210, 100, 'rect', true);
const image =
  '<p:pic><p:nvPicPr><p:cNvPr id="400" name="Photo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rPhoto"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2857500" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
const bow = rect().replace(
  /<a:prstGeom[\s\S]*?<\/a:prstGeom>/,
  '<a:custGeom><a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:lnTo><a:pt x="100" y="0"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>',
);
const slides = [
  rect() + shape(130, 60, 180, 100),
  rect() + shape(240, 30, 150, 100),
  rect() + shape(80, 50, 120, 50, 'ellipse'),
  bow + shape(120, 10, 120, 120),
  rect() + shape(300, 90, 100, 60),
  image + shape(50, 30, 140, 100, 'ellipse'),
].map((body) => slideXml(body));
const png = makePng(40, 30, (x, y) => [x * 6, y * 8, 120]);
const slideRelationships = slides.map((_, i) =>
  i === 5 ? '<Relationship Id="rPhoto" Type="' + NS.r + '/image" Target="../media/photo.png"/>' : '',
);
mkdirSync('fixtures/merge', { recursive: true });
writeFileSync(
  'fixtures/merge/operands.pptx',
  deck({
    width: 480,
    height: 270,
    slides,
    slideRelationships,
    extraEntries: [['ppt/media/photo.png', png]],
    extraTypes: '<Override PartName="/ppt/media/photo.png" ContentType="image/png"/>',
  }),
);
