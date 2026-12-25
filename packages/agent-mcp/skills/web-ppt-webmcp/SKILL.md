---
name: web-ppt-webmcp
description: Operate the live browser Web-PPT editor via native WebMCP (document.modelContext or navigator.modelContext), Declarative WebMCP forms, Browser Console CLI (?cli=1), and Cross-Origin Isolation (COI). Use when an in-browser AI agent or automation script reads, audits, edits, fills, or exports an open deck in the Web-PPT web app.
license: MIT
compatibility: Requires the Web-PPT browser editor with native WebMCP (document.modelContext or navigator.modelContext), or Browser Console CLI enabled via ?cli=1. No server or remote model calls.
---

# Web-PPT Browser WebMCP & Console CLI

Control the active presentation inside the Web-PPT web editor through native WebMCP tools, Declarative WebMCP forms, or the opt-in Browser Console CLI. Every action shares the user's live `Editor`, undo/redo stack, IndexedDB recovery log, and collaboration patches. Never bypass the editor or mutate slide DOM directly.

## 1. Namespace discovery and lifecycle

- The editor detects `document.modelContext` first and falls back to Chrome 146+ `navigator.modelContext`. When neither API exists, the WebMCP plugin chunk is not loaded.
- Tools are bound to the currently open document — **omit `sessionId`** (unlike local stdio MCP).
- Switching or closing a document unregisters tools via `AbortSignal` and/or `unregisterTool(name)`, aborts active requests, and waits for resource cleanup before disposing the document.

## 2. Imperative WebMCP tools

| Tool | Input | Result |
|---|---|---|
| `ppt_info` | `{}` | Active deck summary (slides, dimensions, format, fonts, media/chart/SmartArt/comment counts) plus browser COI status (`isolated`, `sharedArrayBuffer`, `secureContext`) |
| `ppt_describe` | `{ maxChars? }` | Current slides, stable element IDs, bounds, paragraphs, and notes |
| `ppt_element` | `{ id, query, range?, cell? }` | Single element describe or current style/text properties |
| `ppt_lint` | `{ checks?, ...thresholds }` | Layout lint report using real browser Canvas measurement, real image decoding, and SVG contrast sampling |
| `ppt_a11y` | `{}` | Structural accessibility report (`missing-alt-text`, `missing-slide-title`, `duplicate-slide-title`, `reading-order-mismatch`, `table-missing-header-row`, `table-merged-cells`, `low-contrast`) |
| `ppt_render` | `{ slideNumber, format, scale? }` | Self-contained native-text SVG or Base64 PNG |
| `ppt_edit` | `{ commands, lint? }` | Atomic edit batch, affected IDs, post-edit lint, and shared history counts |
| `ppt_undo` / `ppt_redo` | `{}` | Step through the shared editor undo/redo stack |
| `ppt_fill` | `{ template, outline, repair?, requireClean? }` | Generate a native editable `.pptx` (`aurora`/`editorial`/`midnight`) and trigger browser download (does not return Base64 PPTX) |
| `ppt_export` | export parameters | Run serialized single-slide `svg`/`png` export or document download |
| `ppt_save` | `{}` | Download edited `.pptx` copy (`{ fileName, bytes }`); confirms save point only after download succeeds |

## 3. Declarative WebMCP forms

The editor's export and print dialogs annotate their `<form>` elements and controls with standard W3C Declarative WebMCP attributes (`toolname`, `tooldescription`, `toolparamdescription`). `toolautosubmit` is intentionally omitted so users retain explicit control over file downloads and print actions.

## 4. Browser Console CLI (`?cli=1`)

Append `?cli=1` to the editor URL (opt-in, zero default cost) to mount `window.webPptCli`, backed by the same serialized executor and document guards as WebMCP:

- Methods: `help`, `info`, `describe`, `element`, `lint`, `a11y`, `edit`, `undo`, `redo`, `render`, `fill`, `save`, `coiStatus`.
- Prefer `window.webPptCli.describe()` / `info()` before `edit(...)` so IDs come from the current live projection.

## 5. Concurrency, permissions, and failure reasons

Tool calls within a document run serially. Every write re-checks the active document, edit mode, read-only state, legacy `.ppt` conversion confirmation, and in-flight file tasks. Responses follow `{ ok: true, value }` or `{ ok: false, error: { reason, message, commandIndex, elementId, slideNumber } }`:

- `document-unavailable`: document closed, switched, or not ready; stop and re-discover tools.
- `document-not-writable`: editor is read-only, not in edit mode, or awaiting legacy `.ppt` conversion confirmation; ask the user to enable editing.
- `document-busy`: a file open/save/export task is in progress; wait and retry.
- `document-changed` / `document-stale`: user or collaborator modified the document during read or save. Re-run `ppt_describe` before retrying edits, or retry `ppt_save`. On `ppt_edit`, `lint.status: "failed"` with `document-changed` or `aborted` means the edit committed cleanly and only post-edit lint was invalidated.
- `font-inventory-required`: browser cannot enumerate installed system fonts accurately; report honestly instead of inventing font lists.
- `canvas-unavailable`: Canvas 2D context is unavailable for measurement or contrast sampling.
- `aborted`: cancelled by document switch, close, or host signal; uncommitted commands are rejected without mutating state.

## 6. Cross-Origin Isolation (COI) coordination

- Query browser isolation state via `ppt_info` or `window.webPptCli.coiStatus()`.
- COI is strictly opt-in: `VITE_COI=1|credentialless|require-corp` injects `COOP`/`COEP`/`CORP` headers for dev/preview/self-hosting, while static hosts (such as GitHub Pages) support `?coi=1` (`?coi=credentialless` / `?coi=require-corp`, disabled via `?coi=0`) via `coi-serviceworker.js`.
- Never force a COI reload while the active document has unsaved edits — the editor refuses with `dirty-document` until changes are saved. Handle `reload-loop-guarded`, `insecure-context`, `service-worker-unavailable`, `cross-origin-iframe`, and `header-not-applied` gracefully.
- Under `COOP: same-origin`, dual-window presenter mode (`window.open`) and print popups isolate cross-window handles and fall back safely (for example, hidden same-origin iframe printing); do not assume popup `window.document` access across isolation boundaries.
