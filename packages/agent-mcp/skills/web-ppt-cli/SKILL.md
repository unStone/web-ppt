---
name: web-ppt-cli
description: Inspect, describe, lint, audit accessibility, diff, render, edit, generate from template, and validate PPTX or PPT decks from the terminal using the local web-ppt-agent CLI. Use when working in a shell or non-MCP agent environment without desktop Office.
license: MIT
compatibility: Requires Node.js >=22 and the locally installed web-ppt-agent CLI (@web-ppt/agent-mcp with @web-ppt/core and @web-ppt/edit-core). Local files only; no network calls or remote URLs.
---

# Web-PPT CLI

Use `web-ppt-agent <subcommand>` for deterministic, local-only PowerPoint automation from the shell. Do not unzip `.pptx` archives, hand-edit OOXML, invoke remote model APIs, or rely on desktop Office. Running `web-ppt-agent` with no subcommand, only `--config <json>`, or `web-ppt-agent mcp [--config <json>]` starts the stdio MCP server instead.

## Subcommands

| Command | Purpose |
|---|---|
| `info <file>` | Deck summary: slide count, dimensions, source format, hidden slides, masters/layouts, declared and embedded fonts, media/chart/SmartArt/comment counts |
| `describe <file> [--max-chars <n>] [--id-prefix <p>]` | Structured JSON tree with stable `ElementId`s, placeholders, bounds, paragraphs, notes, and truncation metadata |
| `element <file> --id <id> --query <q> [--cell r,c] [--range s,e]` | Inspect one element (`q`: `describe`, `fill`, `stroke`, `effects`, `crop`, `link`, `run`, `paragraph`, `body`) |
| `lint <file> [--checks <csv>] [--config <json>] [--fail-on-issues]` | Run layout checks (`text-overflow`, `element-overlap`, `off-canvas`, `low-contrast`, `missing-font`, `placeholder-prompt-left`, `image-distorted`) |
| `render <file> --slide <n\|all> --format <svg\|png> --out <path\|dir> [--scale <n>] [--config <json>]` | Render one slide to a file or `all` slides into a directory |
| `edit <file> --commands <json\|@file\|-> [--out <dest.pptx>] [--dry-run] [--lint <csv>] [--config <json>]` | Apply an atomic batch of `AgentCommand`s and inspect post-edit lint |
| `fill --template <aurora\|editorial\|midnight\|path> --outline <json\|@file\|-> --out <dest.pptx> [--no-repair] [--allow-issues] [--config <json>]` | Generate a native editable `.pptx` from a `TemplateFillOutline` v1 outline |
| `a11y <file> [--fail-on-issues]` | Structural accessibility audit (alt text, slide titles, reading order, table headers/merges) |
| `diff <baseFile> <targetFile>` | Deterministic structural diff of slides, elements, text, bounds, and speaker notes |
| `validate <file>` | Single-pass check: magic bytes (`PK` / `D0CF11E0`), ZIP safety preflight, parse, describe, and geometry lint |
| `animate <file>` | Read (`--read`), compile (`--recipe` / `--plan`), lint (`--lint`), step-render (`--render-step`), or expand (`--expand-steps`) native animations |
| `replace <file>` | In-place `--image`, `--icon`, `--svg`, or `--text` swap preserving element ID, bounds, z-order, and animation bindings |
| `icons [--query <q>] [--category <c>]` | List or search the 36 offline teaching vector icons by English/Chinese alias or category |
| `storyboard --outline <json\|@file\|-> --out <dest.pptx>` | Generate a multi-flow teaching deck (6 teaching slide types) with automatic native `AnimationPlan` |
| `comments <file>` | List, add, reply to, or resolve native and element/step-pinned review comments (`--list` / `--add` / `--reply` / `--resolve`) |
| `export <file>` | Export to `pptx`, `svg`, `png`, or `standalone-html` with optional `--slides`, `--expand-steps`, `--show-notes`, and `--show-comments` |
| `serve <file>` | Start a local loopback `LiveRoomServer` (`--room`, `--port`, `--token`, `--static-dir`, `--persist`) for live web preview and co-editing |
| `live <action> --ws <url> --room <id>` | Connect to a running room (`status`, `describe`, `comments`, `edit`, `animate`, `replace`, `resolve-comment`, `push`) with live `ai-activity` sync |
| `mcp [--config <json>]` | Start the local stdio MCP server (`help`, `--help`, and `--version` print CLI usage/version) |

For end-to-end teaching storyboard, flow animation, live collaboration, and step-expanded export workflows, see [web-ppt-flow-authoring](../web-ppt-flow-authoring/SKILL.md).

## Recommended shell loop

1. Run `web-ppt-agent validate <file>` or `info <file>` to confirm format, fonts, and deck structure.
2. Run `describe <file>` to obtain stable slide and element IDs (pass `--id-prefix` when comparing IDs across processes). Use `element` when style or run details matter.
3. Run `lint <file>` and `a11y <file>` to capture baseline issues before editing.
4. Prototype changes with `edit <file> --commands @ops.json --dry-run` (or pipe JSON via `--commands -`), then write with `--out <dest.pptx>`.
5. Verify the saved output with `lint`, `a11y`, `diff <orig> <dest>`, and `render` (when visual inspection is needed).

## Payloads, output, and exit codes

- `--commands` and `--outline` accept inline JSON, `@path/to/file.json`, or `-` (stdin). Prefer `@file` or `-` for multi-line or Base64 payloads to avoid shell escaping issues.
- `stdout` emits deterministic JSON (add `--pretty` for readable formatting); logs and errors are written to `stderr`.
- Binary image fields (`AddImage`, `ReplaceImage`, `SetBackgroundImage`, and `fill` image slides) require canonical Base64 bytes. Obtain bytes with the local `base64` utility; never guess image bytes.
- Exit codes: `0` success, `1` runtime/document/save failure or issues found under `--fail-on-issues`, `2` invalid arguments, unknown flags, or schema/input error.

## Runtime injection (`--config`)

Without `--config`, structural inspection, editing, geometry lint, `a11y`, `diff`, and saving work out of the box. Text/font lint and SVG rendering require real font measurement; PNG rendering and complex-background contrast sampling also require a rasterizer. Pass `--config <runtime.json>` pointing to local ESM modules (resolved relative to the config file):

```json
{
  "measureModule": "./runtime.mjs",
  "rasterizerModule": "./runtime.mjs"
}
```

`measureModule` must export `measureText` and `rasterizerModule` must export `rasterize`. When these are absent, the CLI fails explicitly with `node-measure-required` or `node-rasterizer-required` rather than fabricating estimated widths.

## Boundaries and saving

- Local paths only: any file path URL (`http://`, `https://`, `file://`, etc.) is rejected with `invalid-path`.
- On-demand live transport: all offline subcommands make zero network calls and never load `node:http`; only `serve` and `live` open explicitly requested loopback/room sockets.
- Atomic writes: output files are written to a same-directory temporary file, fsynced, and renamed so interrupted saves never leave corrupt `.pptx` artifacts.
- Patch saving preserves the original OOXML package whenever possible and falls back to generated saving when no patchable package remains.
