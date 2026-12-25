import { mkdirSync, writeFileSync } from 'node:fs';
import { deck, slideXml, sp } from './lib/ooxml.mjs';
const source = deck({
  name: 'Fonts',
  width: 1280,
  height: 720,
  slides: [
    slideXml(
      sp({
        x: 20,
        y: 10,
        w: 500,
        h: 120,
        name: 'Text',
        text: '<a:p><a:r><a:rPr><a:latin typeface="WebPPT Glyph Latin"/></a:rPr><a:t>ABC</a:t></a:r></a:p>',
      }),
    ),
  ],
});

mkdirSync('fixtures/fonts', { recursive: true });
writeFileSync('fixtures/fonts/embed.pptx', source);
