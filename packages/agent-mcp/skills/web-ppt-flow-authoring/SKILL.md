---
name: web-ppt-flow-authoring
description: Author, animate, live-preview, review, replace assets/icons/text in place, and export multi-step teaching PPTX decks using web-ppt-agent CLI and MCP tools. Use when generating educational flowcharts or step-by-step lessons, orchestrating native PowerPoint flow animations, collaborating over a local live room with web review pins, swapping icons/images/copy without losing animations, or exporting step-expanded handouts.
license: MIT
compatibility: Requires Node.js >=22 and @web-ppt/agent-mcp (@web-ppt/core, @web-ppt/edit-core). Offline authoring uses local files only; serve/live connect only to explicitly requested local loopback or authorized room endpoints.
---

# Web-PPT Flow Authoring & Live Collaboration

Use this skill for end-to-end interactive teaching slide creation: generating multi-flow lessons from a conversational outline, compiling native OOXML animations, inspecting every click step, previewing and editing live with teachers in the browser, swapping assets/icons/text in place, and exporting handouts.

## 1. Storyboard to Animated Deck

Generate native teaching decks with semantic element names (`step-N-*`, `qa-*`, `concept-N-*`) and an automatic `AnimationPlan`:

- **CLI**: `web-ppt-agent storyboard --outline @lesson.json --out deck.pptx [--template editorial|aurora|midnight|<path>] [--no-animations]`
- **MCP**: `ppt_storyboard` with `{ outline, path, template?, applyAnimations?: true }`

Supported teaching slide types in `TeachingDeckOutline.slides`:

| `type` | Purpose | Auto `FlowRecipe` |
|---|---|---|
| `process-flow` | Horizontal, vertical, or snake step flow with numbered badges, arrows, and icons | `flow-build` |
| `step-solution` | Problem prompt paired with progressive derivation steps | `sequence-focus` |
| `compare-grid` | 2–3 column concept comparison cards with highlight slot | `sequence-focus` |
| `timeline` | Chronological milestones with connectors and phase callouts | `flow-build` |
| `interactive-qa` | Classroom prompt, option trigger buttons, and reveal cards | `trigger-reveal` |
| `concept-cards` | 2×2 or 3×2 icon knowledge grid | `sequence-focus` |

Standard `title`, `section`, and `content` slide specs are also supported.

## 2. Multi-Flow Animation Orchestration & Step Verification

Always inspect, compile, lint, and step-render animations instead of editing `<p:timing>` XML:

- **Read current animations**: `web-ppt-agent animate deck.pptx --read [--slide <m>]` / MCP `ppt_animations_read`
- **Apply a single-slide `FlowRecipe` or multi-slide `AnimationPlan`**:
  - CLI: `web-ppt-agent animate deck.pptx --slide 2 --recipe @recipe.json --out next.pptx` or `--plan @plan.json --out next.pptx`
  - MCP: `ppt_animate` with `{ sessionId, slideNumber?, recipe?, plan? }`
  - Supported recipes: `sequence-focus`, `flow-build`, `trigger-reveal`, `morph-evolve`, `timeline-patch`. Targets accept stable `ElementId` or `{ "elementName": "step-1-card" }`.
- **Static animation lint**: `web-ppt-agent animate deck.pptx --lint [--fail-on-issues]` / MCP `ppt_animation_lint`
  - Catches `orphan-exit`, `overlap-without-exit`, `connector-before-node`, `missing-target`, `hidden-target`, `missing-trigger`, `hidden-trigger`, `too-many-steps`, and `unsupported-animation-preset`.
- **Verify click step `k = 0..N` visually**:
  - CLI: `web-ppt-agent animate deck.pptx --render-step 2 --slide 2 --format svg --out step-2.svg --config runtime.json`
  - MCP: `ppt_render_step` with `{ sessionId, slideNumber, stepIndex, format, path? }`
  - Returns `visibleElementIds`, `hiddenElementIds`, `dimmedElementIds`, `activeStepElementIds`, and `settledTransforms`.

## 3. Live Room Preview & Web Review Pins

Run a local loopback collaboration room so teachers preview changes live in the browser (`editor.html?room=<id>&ws=<wsUrl>`) and drop element/step-anchored review pins (`[web-ppt-pin v=1 el=... step=... status=open]`):

- **Start room**: `web-ppt-agent serve deck.pptx --room lesson-1 --port 0 [--token <t>] [--static-dir <site-dist>] [--persist]`
  - Prints a JSON ready line containing `httpUrl`, `wsUrl`, and `previewUrl`; `SIGINT`/`SIGTERM` flushes pending edits cleanly.
- **Inspect and act from CLI (`live`)**:
  - `web-ppt-agent live status --ws <wsUrl> --room <id>`
  - `web-ppt-agent live describe --ws <wsUrl> --room <id>`
  - `web-ppt-agent live comments --ws <wsUrl> --room <id> --status open`
  - `web-ppt-agent live edit --ws <wsUrl> --room <id> --commands @ops.json --summary "..."`
  - `web-ppt-agent live animate --ws <wsUrl> --room <id> --slide 2 --recipe @recipe.json`
  - `web-ppt-agent live replace --ws <wsUrl> --room <id> --id <elId> --icon flask --color "#2563EB"`
  - `web-ppt-agent live resolve-comment --ws <wsUrl> --room <id> --slide 2 --id <cid> --author "AI 助教" --reply "已更新图标与文案"`
  - `web-ppt-agent live push --ws <wsUrl> --room <id> --file deck.pptx`
- **Bind an open MCP session**: `ppt_live_connect` → normal edits/replacements auto-sync → `ppt_live_status` / `ppt_live_sync` → `ppt_live_disconnect`.
- **Offline comment management**: `web-ppt-agent comments deck.pptx --list|--add|--reply|--resolve ...` / MCP `ppt_comments_list`, `ppt_comments_add`, `ppt_comments_resolve`.

## 4. In-Place Asset, Icon & Text Replacement

Never delete and recreate animated shapes when swapping visuals or copy—use in-place primitives to keep IDs, bounds, z-order, and animation bindings intact (cross-type image ↔ vector swaps automatically remap animation targets):

- **Search offline 36 teaching icons**: `web-ppt-agent icons [--query <q>] [--category flow|teaching|science|status|data|ui]` / MCP `ppt_icons`
- **Replace in place (CLI)**:
  - `web-ppt-agent replace deck.pptx --id <elId> --icon microscope --color "#0F766E" --out next.pptx`
  - `web-ppt-agent replace deck.pptx --id <elId> --image ./photo.png --fit cover --out next.pptx`
  - `web-ppt-agent replace deck.pptx --id <elId> --svg ./diagram.svg --out next.pptx`
  - `web-ppt-agent replace deck.pptx --id <elId> --text "更新后的步骤说明" --auto-fit --out next.pptx`
- **Replace in place (MCP)**: `ppt_replace_asset` and `ppt_replace_text`.

## 5. Step-Expanded Handouts & Multi-Format Export

- **Expand animated click steps to static slides**:
  - CLI: `web-ppt-agent animate deck.pptx --expand-steps --out handout-steps.pptx`
  - MCP: `ppt_expand_steps` with `{ sessionId, path, slideNumbers?, includeInitialStep?, applyDimStyle? }`
- **Unified multi-format export**:
  - CLI: `web-ppt-agent export deck.pptx --format <pptx|svg|png|standalone-html> --out <path|dir> [--slides 1,2] [--expand-steps] [--scale 2] [--show-notes] [--show-comments] [--config runtime.json]`
  - MCP: `ppt_export` with `{ sessionId, format, path, slides?, expandSteps?, scale?, includeNotes?, showComments? }`
  - `svg`, `png`, and `standalone-html` exports require a configured `measureText` (`--config runtime.json`); `png` also requires `rasterize`.
