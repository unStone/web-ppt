# @web-ppt/agent-mcp

Local-only Model Context Protocol stdio server and Agent Skill for deterministic PowerPoint reading, editing, rendering and saving. No model, HTTP server, remote transport or bundled font bytes are included.

The package reuses `@web-ppt/edit-core/agent` for all document operations. Files are read and written only at paths supplied by the caller, and saves use a same-directory temporary file followed by an atomic rename.

```bash
npm i @web-ppt/core@next @web-ppt/edit-core@next @web-ppt/agent-mcp@next
web-ppt-agent
```

## Rendering needs host modules

Started without arguments, the server reads, edits, runs the geometry lint checks and saves. `ppt_render` does not work in that mode: SVG needs real font widths, PNG also needs a rasterizer, and neither is bundled. The tool then answers `node-measure-required` (or `node-rasterizer-required` once measurement is in place), and lint stays limited to `element-overlap` and `off-canvas`; asking for a text check returns `measurement-required`.

Both are injected through a local JSON file. Nothing is downloaded:

```json
{
  "measureModule": "./measure.mjs",
  "rasterizerModule": "./rasterize.mjs"
}
```

```bash
web-ppt-agent --config ./web-ppt-agent.json
```

Module paths are resolved relative to the JSON file and must be local files. Each module exports one function named after its key:

```js
// measure.mjs — one regular-weight TTF next to this file measures every run.
// Bold, italic and per-script faces are the host's job: choose them from `run.b`, `run.i` and `run.fonts`.
import { readFile } from 'node:fs/promises';
import * as hb from 'harfbuzzjs';

const face = new hb.Face(new hb.Blob(new Uint8Array(await readFile(new URL('./NotoSerif-Regular.ttf', import.meta.url)))));
const font = new hb.Font(face);

export function measureText(text, run, scale) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  buffer.setDirection(hb.Direction.LTR);
  hb.shape(font, buffer);
  let em = 0;
  for (const { xAdvance } of buffer.getGlyphPositions()) em += xAdvance / face.upem;
  return em * run.size * scale * (run.baseline ? 0.65 : 1) + (run.spacing ?? 0) * text.length;
}
```

```js
// rasterize.mjs — PNG bytes at the pixel size the server asks for; the SVG itself only carries a viewBox.
import { Resvg } from '@resvg/resvg-js';

export function rasterize(svg, { width }) {
  return new Resvg(svg, { background: 'white', fitTo: { mode: 'width', value: width } }).render().asPng();
}
```

`measureText` is synchronous and must cover any text the server renders. The SVG from `ppt_render` only carries a `viewBox`; the server passes the target pixel size as the second argument of `rasterize` (`scale` defaults to 2), so forward it to the rasterizer. `harfbuzzjs` and `@resvg/resvg-js` in the examples are host dependencies; see [the API notes](https://github.com/unStone/web-ppt/blob/master/docs/api/agent-mcp.md) for the tool list, session rules and failure reasons.

The `skills/web-ppt` directory contains the Agent Skill with the read → edit → lint → render loop and save guidance. See [implementation plan](https://github.com/unStone/web-ppt/blob/master/docs/design/agent-mcp.md).

## License

MIT.
