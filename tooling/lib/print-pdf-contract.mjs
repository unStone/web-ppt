import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
export async function checkPrintablePdf(api, print, out, inspect, assert) {
  const hb = await import('harfbuzzjs');
  const provider = api.createFontProvider({ loadShaper: async () => api.createHarfBuzzShaper(hb) });
  try {
    for (const file of ['latin-formula', 'latin', 'latin-bold']) {
      const result = await provider.register(
        { id: file, origin: 'explicit', bytes: new Uint8Array(readFileSync('tooling/font-glyph-samples/' + file + '.ttf')) },
        { purpose: 'view-print' },
      );
      assert.ok(result.ok);
    }
    const fonts = ['WebPPT Glyph Formula', 'WebPPT Glyph Latin'];
    const blank = {
      width: 400,
      height: 250,
      source: 'pptx',
      slides: [{ elements: [], background: { type: 'solid', color: '#ffffff' }, notes: 'Review' }],
    };
    const notes = print.layoutPrintPages(blank, { mode: 'notes', fonts });
    const example = structuredClone(
      notes.slides[0].elements.find((e) => e.kind === 'shape' && e.text.paragraphs[0].runs[0].text === 'Review'),
    );
    const run = example.text.paragraphs[0].runs[0];
    run.text = 'ABC';
    const body = structuredClone(example);
    body.text.paragraphs[0].runs[0].text = 'Review';
    body.text.paragraphs[0].lvl = 2;
    const outline = print.layoutPrintPages(
      { ...blank, slides: [{ ...blank.slides[0], elements: [example, body] }] },
      { mode: 'outline', fonts },
    );
    assert.ok(outline.slides[0].elements.at(-1).x > outline.slides[0].elements.at(-2).x);
    for (const [mode, pages] of Object.entries({ notes, outline })) {
      const { blob, issues } = await api.presentationToVectorPdf(pages, { fonts: { provider, segmentText: api.segmentFontText } });
      assert.deepEqual(issues, []);
      writeFileSync(resolve(out, mode + '.pdf'), new Uint8Array(await blob.arrayBuffer()));
    }
    execFileSync('python3', [inspect, out], {
      stdio: 'inherit',
      env: { ...process.env, PYTHONPATH: process.env.PYTHONPATH ?? resolve('out/font-glyphs/python') },
    });
  } finally {
    provider.dispose();
  }
}
