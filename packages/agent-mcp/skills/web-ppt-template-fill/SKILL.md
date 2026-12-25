---
name: web-ppt-template-fill
description: Generate native editable PPTX presentations from scratch using structured TemplateFillOutline v1 JSON with built-in themes or custom PPTX/POTX templates. Use when creating a new deck from an outline, data series, charts, or images via web-ppt-agent fill, MCP ppt_fill, WebMCP ppt_fill, or @web-ppt/edit-core/fill.
license: MIT
compatibility: Works with web-ppt-agent fill CLI, MCP ppt_fill, browser WebMCP ppt_fill, or @web-ppt/edit-core/fill. Text/font checks require real font measurement and font inventory; never fabricate metrics or fonts.
---

# Web-PPT Template Fill

Generate deterministic, native editable `.pptx` files from structured JSON outlines without hand-writing OOXML or calling desktop Office. Neither the template nor the input outline is mutated, and no remote model or network calls are made.

## Templates

- Built-in presets: `aurora`, `editorial`, `midnight`.
- External templates: pass a local `.pptx` or `.potx` path (CLI/MCP) or `Uint8Array` (SDK). `.potx` template content types are converted to presentation `.pptx` on output.
- Macro-enabled templates (`.pptm` / `.potm`) are rejected with `unsupported-template`.

## TemplateFillOutline v1 schema

Top-level object (strict schema, no extra properties):

```json
{
  "version": 1,
  "slides": [
    { "type": "title", "title": "Quarterly Review", "subtitle": "Q4 Highlights" },
    { "type": "content", "title": "Progress", "body": [{ "text": "Revenue grew 18%", "level": 0, "bullet": true }] }
  ]
}
```

Every slide requires `type` and `title`, and optionally accepts `notes` (speaker notes string) and `layoutId` (target layout ID matching the slide's roles). Paragraph items use `{ "text": string, "level"?: 0..8, "bullet"?: boolean }` with no extra keys. XML 1.0 illegal control characters and lone surrogates are rejected before document creation; `CR`/`CRLF` normalize to `LF`.

| Slide `type` | Required fields | Optional fields | Slot mapping |
|---|---|---|---|
| `title` | `title` | `subtitle`, `notes`, `layoutId` | Title + subtitle placeholders |
| `section` | `title` | `body` (`Paragraph[]`), `notes`, `layoutId` | Section header layout |
| `content` | `title`, non-empty `body` | `notes`, `layoutId` | Title + single content slot |
| `two-column` | `title`, `columns` (exact 2-item array of `Paragraph[]`) | `notes`, `layoutId` | Title + left/right content slots |
| `image` | `title`, `image` | `body` (`Paragraph[]`), `notes`, `layoutId` | Image slot (or equivalent content slot); aspect-preserving `contain` or `cover` |
| `chart` | `title`, `chart` | `notes`, `layoutId` | Chart slot (or equivalent content slot); writes native OOXML chart + embedded `.xlsx` |

## Images and native charts

- **Image object**: `{ "bytes": "<canonical Base64>", "mime": "image/png" | "image/jpeg" | "image/gif" | "image/webp", "fit"?: "contain" | "cover", "altText"?: string }`. Obtain Base64 bytes from a real local file via the `base64` utility; never invent bytes. Always set `altText` when the image conveys meaning.
- **Chart object**: `{ "type", "categories": string[], "series": [{ "name", "values", "x"?, "sizes"? }], "title"?: string }`.
- **8 native chart types**: `bar`, `line`, `pie`, `doughnut`, `area`, `scatter`, `radar`, `bubble`.
  - Category charts (`bar`, `line`, `pie`, `doughnut`, `area`, `radar`): `categories` and every series `values` array must have equal length.
  - XY charts (`scatter`, `bubble`): `categories` must be empty `[]`; each series requires `x` and `values` of equal length.
  - Bubble charts (`bubble`): each series also requires `sizes` with the same length as `x` and `values`.
  - Represent missing points with `null` — never substitute `0` for missing data.

## Invocation

- **CLI**: `web-ppt-agent fill --template editorial --outline @outline.json --out deck.pptx [--no-repair] [--allow-issues] [--config runtime.json]` (or `--outline -` from stdin).
- **MCP**: call `ppt_fill` with `{ template, outline, path, repair?, requireClean? }`.
- **Browser WebMCP**: call `ppt_fill` with `{ template, outline, repair?, requireClean? }`; the browser downloads the generated `.pptx` instead of returning Base64 bytes.

## Repair and quality gate decisions

By default (`repair: true`, `requireClean: true`), generation deterministically repairs template bleed, font fallback, text fit, and contrast on the generated copy, saves, re-parses the real `.pptx` bytes, and runs full layout lint. Repairs mutate the real model and output file; diagnostics are never silenced or thresholds lowered.

- Keep `repair: true` and `requireClean: true` for production output.
- Set `repair: false` (CLI `--no-repair`) only when you must preserve an external template's exact untouched layout and inspect its raw diagnostics.
- Set `requireClean: false` (CLI `--allow-issues`) only for draft inspection when you plan to fix remaining findings using the returned `lint`, `description`, `repairs`, and `bindings` (final slide numbers and stable element IDs). Never treat an `--allow-issues` artifact as clean delivery.

## Failure reasons and recovery

- `invalid-outline`: check required fields, disallowed extra properties, non-empty `slides`/`body`, `columns` tuple length (2), `level` range (0–8), and valid XML 1.0 characters.
- `invalid-image`: supply canonical Base64 bytes matching the declared `mime` type.
- `image-crop-unrepresentable`: switch `fit` from `cover` to `contain` or use an image whose aspect ratio fits within native crop precision.
- `invalid-chart-data`: verify `categories`, `values`, `x`, and `sizes` lengths and chart-type rules.
- `unsupported-template`: replace macro-enabled templates with `.pptx`, `.potx`, or a built-in preset.
- `layout-not-found` / `layout-role-mismatch`: remove `layoutId` or choose a layout whose placeholders satisfy the slide type's required roles.
- `measurement-required` / `node-measure-required`: configure real font measurement (`measureModule`) and font inventory; never substitute estimated widths.
- `layout-invalid`: inspect the error's attached `lint` report, shorten overflowing text, split dense slides, or adjust image/layout choice, then re-run `fill`.
- `aborted`: operation was cancelled cleanly; no partial file is emitted.
