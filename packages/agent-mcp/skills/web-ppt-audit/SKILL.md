---
name: web-ppt-audit
description: Run deterministic 7-check layout lint, structural accessibility (a11y) audit, font inventory audit, and visual SVG/PNG self-check on PPTX or PPT decks, then repair findings cleanly in a closed loop. Use when reviewing deck quality, diagnosing overflow, overlap, contrast, missing alt text, reading order, or missing fonts.
license: MIT
compatibility: Works with web-ppt-agent CLI (lint, a11y, info, render, edit), MCP tools (ppt_lint, ppt_info, ppt_render, ppt_edit), browser WebMCP (ppt_lint, ppt_a11y, ppt_info, ppt_render, ppt_edit), or @web-ppt/edit-core/lint. Text, font, contrast, and render checks require real host resources.
---

# Web-PPT Audit

Audit presentations across layout geometry, typography and contrast, accessibility, fonts, and rendered visuals, then fix verified defects in atomic transactions without mutating the deck during inspection or fabricating missing host capabilities.

## 1. Layout lint (7 checks)

| Check (`reason`) | What it inspects | Host requirements |
|---|---|---|
| `text-overflow` | Effective font size, line boxes, and column width via `layoutText` (`contentBottom`, `availableBottom`, `widthOverflow`, `fontScale`); active resize-to-fit shapes skip height overflow | Real `measureText` |
| `element-overlap` | Intersection area over smaller box above threshold (default `0.25`; `relatedElementId`, `ratio`); excludes textless decorative shapes, group containers, and full-slide background images | Geometry only |
| `off-canvas` | Post-rotation/flip/group bounds outside slide canvas beyond tolerance (default `0.01px`; `outsidePx`) | Geometry only |
| `low-contrast` | WCAG 2.2 AA sRGB contrast at effective scaled font size (`ratio`, `threshold`, `fontSize`, `sampleCount`) | Real `measureText`; complex fills/strokes/shadows also require `resolveContrast` / RGBA8 rasterizer |
| `missing-font` | Declared fonts from `collectFonts` vs. host `available` and `embedded` font inventory (`families`, `missingCount`; family superset, not per-glyph coverage) | Real font inventory |
| `placeholder-prompt-left` | Unedited layout/master prompt text left in a placeholder (ignores slide numbers, dates, headers, footers) | Geometry/model only |
| `image-distorted` | Unrotated frame aspect deviation after crop above threshold (default `0.05`; `deviation`, `sourceWidth`, `sourceHeight`) | Real image dimensions (embedded/Data URI or `resolveImageMetadata`) |

Lint issues are precise observations, not automatic proof of a bug — intentional decorative overlap or stylized crops may be desired. Always inspect `describe` and rendered output before changing design intent.

## 2. Structural accessibility (`a11y`) audit

Run `web-ppt-agent a11y <file>` (or WebMCP `ppt_a11y`) to catch structural barriers:

- `missing-alt-text`: images, charts, shapes, or media lacking descriptive `altText` (fixable with `SetAltText`).
- `missing-slide-title`: slides without a title placeholder or clear title heading.
- `duplicate-slide-title`: slides sharing identical titles, hindering screen-reader navigation.
- `reading-order-mismatch`: visual top-to-bottom, left-to-right flow diverges significantly from DOM/z-order reading sequence.
- `table-missing-header-row`: tables without a designated header row.
- `table-merged-cells`: tables containing merged cells that complicate assistive-tech navigation.
- `low-contrast`: merged from layout lint when color/contrast measurement is available.

## 3. Font and deck inventory (`info`)

Run `web-ppt-agent info <file>` (or `ppt_info`) before auditing typography to see declared vs. embedded fonts, hidden slides, charts, SmartArt, media, and comments.

## 4. Honest resource boundaries

Never mask missing host capabilities or guess metrics:

- `node-measure-required`: Node lacks `measureText`. Inject a real `measureModule` via `--config` (or `@web-ppt/fonts/glyphs` `prepareLintText`), or explicitly scope `--checks` to geometry-only checks (`off-canvas,element-overlap,placeholder-prompt-left,image-distorted`). Never substitute estimated widths.
- `font-inventory-required`: Host (such as a browser without Local Font Access) cannot enumerate installed system fonts accurately. Report the gap explicitly instead of fabricating an `available` list.
- `node-rasterizer-required` / `contrast-rasterizer-failed`: Complex-background contrast sampling and PNG rendering need a real RGBA8 rasterizer (`rasterizerModule` in Node or real browser Canvas). Never assume a white background when sampling fails.
- `resource-limit`: Issue count exceeded `maxIssues` (default 10,000). Narrow `checks` or fix template-level defects rather than truncating results.
- Post-edit observation: `lint.status: "failed"` after an edit means only the post-edit lint failed — the edit itself committed. Resolve the observation reason before issuing another edit.

## 5. Closed-loop repair workflow

1. **Baseline**: run `info`, `describe`, `lint`, and `a11y`. Keep stable slide and element IDs from `describe`.
2. **Plan targeted fixes**:
   - `text-overflow`: use `FitTextShape` for supported autofit shapes; otherwise widen/enlarge frames, shorten text (`EditText`), or adjust font/paragraph properties (`SetRunProps` / `SetParaProps`).
   - `off-canvas` / `element-overlap`: reposition or resize shapes using exact coordinates against slide `width` and `height`.
   - `low-contrast`: adjust text or background fill colors (`SetRunProps` / `SetFill`) to satisfy WCAG 2.2 AA at the actual scaled font size.
   - `missing-alt-text`: write concise, accurate descriptions via `SetAltText`.
   - `missing-slide-title` / `duplicate-slide-title`: add or differentiate titles (`EditText` / `AddTextBox`).
   - `placeholder-prompt-left`: replace prompt copy with real content or remove unused placeholders.
   - `image-distorted`: resize the frame to match cropped `sourceWidth / sourceHeight` or adjust crop.
   - `reading-order-mismatch`: reorder z-order so DOM sequence follows visual top-to-bottom, left-to-right flow.
3. **Apply atomically**: batch dependent fixes per slide in one `edit` call (test with `--dry-run` in CLI when unsure) so undo history stays clean.
4. **Re-audit and visually verify**: re-run `lint` and `a11y`, then render affected slides (`render` to SVG or PNG) to confirm repairs did not introduce new overlap, clipping, or visual regressions.
5. **Save and verify**: save atomically and run `validate` / `diff` on the final file.
