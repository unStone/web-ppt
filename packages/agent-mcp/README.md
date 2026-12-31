# @web-ppt/agent-mcp

Local-only CLI, Model Context Protocol (MCP) stdio server, and Agent Skills for deterministic PowerPoint reading, editing, auditing, template generation, rendering, and saving. No model, HTTP server, remote transport, or bundled font bytes are included.

The package reuses `@web-ppt/edit-core/agent` and `@web-ppt/edit-core/fill` for all document operations. Files are read and written only at local paths supplied by the caller (URLs are rejected), and saves use a same-directory temporary file followed by an atomic rename.

## Install

```bash
npm i @web-ppt/core @web-ppt/edit-core @web-ppt/agent-mcp
```

## MCP stdio server (default)

Invoking `web-ppt-agent` with no subcommand, only `--config <json>`, or `web-ppt-agent mcp [--config <json>]` starts the local stdio MCP server (12 core tools `ppt_open`, `ppt_info`, `ppt_describe`, `ppt_element`, `ppt_lint`, `ppt_render`, `ppt_edit`, `ppt_fill`, `ppt_undo`, `ppt_redo`, `ppt_save`, `ppt_close`, plus 17 on-demand flow authoring, asset replacement, comments, export, and live-room tools):

```bash
web-ppt-agent
web-ppt-agent --config ./runtime.json
```

## Terminal CLI

Run subcommands directly for shell or non-MCP agent workflows (`stdout` outputs deterministic JSON, `--pretty` formats output, logs/errors go to `stderr`; exit codes: `0` success, `1` runtime/check failure, `2` invalid arguments or input):

| Subcommand | Description |
|---|---|
| `info <file>` | Deck summary: slides, dimensions, format, fonts, media/chart/SmartArt/comment counts |
| `describe <file> [--max-chars <n>] [--id-prefix <p>]` | Structured JSON tree with stable slide and element IDs |
| `element <file> --id <id> --query <q> [--cell r,c] [--range s,e]` | Inspect one element's style, geometry, or text/table slice |
| `lint <file> [--checks <csv>] [--config <json>] [--fail-on-issues]` | Run 7 layout lint checks |
| `render <file> --slide <n\|all> --format <svg\|png> --out <path\|dir> [--scale <n>] [--config <json>]` | Render one slide or all slides to SVG/PNG |
| `edit <file> --commands <json\|@file\|-> [--out <dest.pptx>] [--dry-run] [--lint <csv>] [--config <json>]` | Apply an atomic batch of `AgentCommand`s |
| `fill --template <aurora\|editorial\|midnight\|path> --outline <json\|@file\|-> --out <dest.pptx> [--no-repair] [--allow-issues] [--config <json>]` | Generate a native editable `.pptx` from a `TemplateFillOutline` v1 outline |
| `a11y <file> [--fail-on-issues]` | Structural accessibility audit (alt text, slide titles, reading order, tables) |
| `diff <baseFile> <targetFile>` | Deterministic structural diff between two presentations |
| `validate <file>` | Magic-byte, ZIP safety, parse, describe, and geometry lint check |
| `animate <file>` | Read, compile (`--recipe`/`--plan`), lint (`--lint`), step-render (`--render-step`), or expand (`--expand-steps`) native animations |
| `replace <file>` | In-place `--image`, `--icon`, `--svg`, or `--text` replacement preserving IDs, bounds, z-order, and animations |
| `icons [--query <q>] [--category <c>]` | List or search the 36 built-in offline teaching vector icons |
| `storyboard --outline <json\|@file\|-> --out <dest.pptx>` | Generate a multi-flow teaching deck with automatic native animations |
| `comments <file>` | List, add, reply to, or resolve native and element/step-anchored review comments |
| `export <file>` | Export to `pptx`, `svg`, `png`, or `standalone-html` with optional step expansion |
| `serve <file>` | Start a local loopback `LiveRoomServer` for real-time browser preview and co-editing |
| `live <action> --ws <url> --room <id>` | Connect to a running room (`status`, `describe`, `comments`, `edit`, `animate`, `replace`, `resolve-comment`, `push`) |
| `mcp [--config <json>]` | Explicitly start the stdio MCP server (`help`, `--help`, `--version`) |

Text/font checks and SVG rendering require a local `--config` JSON with `measureModule`; PNG rendering and complex contrast sampling also require `rasterizerModule`.

## Built-in Agent Skills

All 6 bundled skills follow the Agent Skills specification and are validated with `skills-ref`:

| Skill | File | Scope |
|---|---|---|
| `web-ppt` | [skills/web-ppt/SKILL.md](skills/web-ppt/SKILL.md) | Core local stdio MCP open → describe → edit → lint → render → save loop |
| `web-ppt-cli` | [skills/web-ppt-cli/SKILL.md](skills/web-ppt-cli/SKILL.md) | Full terminal CLI workflow, stdin/`@file` payloads, exit codes, and `--config` injection |
| `web-ppt-flow-authoring` | [skills/web-ppt-flow-authoring/SKILL.md](skills/web-ppt-flow-authoring/SKILL.md) | Teaching Storyboard generation, multi-flow animation recipes/lint/step-render, live room co-editing, in-place asset/icon/text swap, and step-expanded exports |
| `web-ppt-template-fill` | [skills/web-ppt-template-fill/SKILL.md](skills/web-ppt-template-fill/SKILL.md) | From-scratch native PPTX generation (`TemplateFillOutline` v1, 6 slide types, 8 native charts, templates, repair) |
| `web-ppt-audit` | [skills/web-ppt-audit/SKILL.md](skills/web-ppt-audit/SKILL.md) | 7-check layout lint, accessibility audit, font audit, honest resource boundaries, and closed-loop repair |
| `web-ppt-webmcp` | [skills/web-ppt-webmcp/SKILL.md](skills/web-ppt-webmcp/SKILL.md) | Browser WebMCP (`document.modelContext` / `navigator.modelContext`), Declarative forms, `?cli=1`, and COI coordination |

See [API reference](https://github.com/unStone/web-ppt/blob/master/docs/api/agent-mcp.md) and [implementation plan](https://github.com/unStone/web-ppt/blob/master/docs/design/agent-mcp.md).

## License

MIT.
