/**
 * 015 演示文稿比较产品面板（按需加载模态对话框）。
 *
 * 允许用户选择另一份 `.pptx` / `.ppt` 与当前编辑文稿逐页、逐元素对比，
 * 并对文本、位置尺寸、演讲者备注和元素/页面删除提供一键「接受变更」（走 `EditDoc` 命令进撤销栈）。
 */
import { parse } from '@web-ppt/core';
import { createDoc, disposeDoc } from '@web-ppt/edit-core';
import type { Editor } from '@web-ppt/edit-core';
import { describePresentation } from '@web-ppt/edit-core/describe';
import type { PresentationDescription } from '@web-ppt/edit-core/describe';
import type { SlideEditor } from '@web-ppt/editor';
import { download } from './download';
import {
  applyComparePatch,
  comparePresentations,
  diffTextSegments,
  type ComparePatchAction,
  type PresentationDiffReport,
  type SlideDiffItem,
  type TextDiffSegment,
} from './editor-compare-engine';
import { moveLanguageControl } from './i18n/controls';
import { normalizeLanguage } from './i18n/locale';

export type CompareLang = 'zh' | 'en';

export interface ComparePanelOptions {
  readonly editor: Editor;
  readonly view?: SlideEditor | null;
  readonly writable?: boolean;
  readonly signal?: AbortSignal;
  readonly lang?: CompareLang;
  readonly baseName?: string;
  readonly showSlide?: (slideId: string) => void;
  readonly onNotice?: (text: string, tone?: 'normal' | 'success' | 'error') => void;
}

export interface ComparePanelHandle {
  close(): void;
}

interface ComparePanelStrings {
  readonly title: string;
  readonly subtitle: string;
  readonly chooseFile: string;
  readonly parsing: (name: string) => string;
  readonly parseError: (detail: string) => string;
  readonly noTarget: string;
  readonly noChanges: string;
  readonly filterAll: string;
  readonly filterModified: string;
  readonly filterAdded: string;
  readonly filterRemoved: string;
  readonly summary: (r: PresentationDiffReport, targetName: string) => string;
  readonly slideHeader: (s: SlideDiffItem) => string;
  readonly statusLabels: Readonly<Record<SlideDiffItem['status'], string>>;
  readonly elemStatusLabels: Readonly<Record<'added' | 'removed' | 'modified', string>>;
  readonly notesLabel: string;
  readonly textLabel: string;
  readonly geometryLabel: string;
  readonly locate: string;
  readonly acceptText: string;
  readonly acceptGeometry: string;
  readonly acceptNotes: string;
  readonly acceptRemoveElement: string;
  readonly acceptRemoveSlide: string;
  readonly ignore: string;
  readonly applied: string;
  readonly applyFailed: (detail: string) => string;
  readonly exportJson: string;
  readonly exported: string;
  readonly close: string;
  readonly readonlyHint: string;
}

const STRINGS: Readonly<Record<CompareLang, ComparePanelStrings>> = {
  zh: {
    title: '演示文稿比较',
    subtitle: '选择另一份修订版 .pptx/.ppt 与当前文稿逐页、逐元素对比并选择接受改动',
    chooseFile: '选择对照文件（.pptx / .ppt）',
    parsing: (name) => `正在解析对照文稿 ${name}…`,
    parseError: (detail) => `解析对照文件失败：${detail}`,
    noTarget: '请选择一份对照演示文稿以开始比较。',
    noChanges: '两份演示文稿在当前筛选条件下没有差异。',
    filterAll: '全部差异',
    filterModified: '仅修改',
    filterAdded: '仅新增',
    filterRemoved: '仅删除',
    summary: (r, name) =>
      `对照「${name}」：共 ${r.summary.totalChanges} 处变更（修改 ${r.summary.modifiedSlides} 页 · 新增 ${r.summary.addedSlides} 页 · 删除 ${r.summary.removedSlides} 页 · 未变 ${r.summary.unchangedSlides} 页）`,
    slideHeader: (s) => {
      if (s.status === 'added') return `新增页（对照第 ${s.targetSlideNumber} 页）`;
      if (s.status === 'removed') return `已删除页（当前第 ${s.baseSlideNumber} 页）`;
      return s.moved ? `当前第 ${s.baseSlideNumber} 页 ↔ 对照第 ${s.targetSlideNumber} 页（页序调整）` : `第 ${s.baseSlideNumber} 页`;
    },
    statusLabels: { unchanged: '无变更', modified: '已修改', added: '新增页', removed: '删除页' },
    elemStatusLabels: { modified: '修改', added: '新增', removed: '删除' },
    notesLabel: '演讲者备注',
    textLabel: '文字差异',
    geometryLabel: '位置与尺寸',
    locate: '定位',
    acceptText: '接受文字',
    acceptGeometry: '接受位置/尺寸',
    acceptNotes: '接受备注',
    acceptRemoveElement: '接受删除元素',
    acceptRemoveSlide: '接受删除此页',
    ignore: '忽略',
    applied: '已接受变更（可通过撤销恢复）',
    applyFailed: (detail) => `应用变更失败：${detail}`,
    exportJson: '导出差异 JSON',
    exported: '已导出文稿比较报告 JSON',
    close: '关闭',
    readonlyHint: '当前文稿为只读模式，仅可浏览差异，无法接受写入。',
  },
  en: {
    title: 'Compare Presentations',
    subtitle: 'Pick a revised .pptx/.ppt file to inspect slide/element diffs and selectively accept changes',
    chooseFile: 'Choose comparison file (.pptx / .ppt)',
    parsing: (name) => `Parsing ${name}…`,
    parseError: (detail) => `Failed to parse comparison file: ${detail}`,
    noTarget: 'Choose a comparison presentation file to start diffing.',
    noChanges: 'No differences match the current filter.',
    filterAll: 'All changes',
    filterModified: 'Modified only',
    filterAdded: 'Added only',
    filterRemoved: 'Removed only',
    summary: (r, name) =>
      `Compared with "${name}": ${r.summary.totalChanges} change(s) (${r.summary.modifiedSlides} modified · ${r.summary.addedSlides} added · ${r.summary.removedSlides} removed · ${r.summary.unchangedSlides} unchanged)`,
    slideHeader: (s) => {
      if (s.status === 'added') return `Added slide (target #${s.targetSlideNumber})`;
      if (s.status === 'removed') return `Removed slide (base #${s.baseSlideNumber})`;
      return s.moved ? `Base #${s.baseSlideNumber} ↔ Target #${s.targetSlideNumber} (reordered)` : `Slide #${s.baseSlideNumber}`;
    },
    statusLabels: { unchanged: 'Unchanged', modified: 'Modified', added: 'Added', removed: 'Removed' },
    elemStatusLabels: { modified: 'Modified', added: 'Added', removed: 'Removed' },
    notesLabel: 'Speaker notes',
    textLabel: 'Text diff',
    geometryLabel: 'Geometry',
    locate: 'Locate',
    acceptText: 'Accept text',
    acceptGeometry: 'Accept geometry',
    acceptNotes: 'Accept notes',
    acceptRemoveElement: 'Accept removal',
    acceptRemoveSlide: 'Accept slide removal',
    ignore: 'Ignore',
    applied: 'Change accepted (undoable)',
    applyFailed: (detail) => `Failed to apply change: ${detail}`,
    exportJson: 'Export diff JSON',
    exported: 'Comparison diff JSON exported',
    close: 'Close',
    readonlyHint: 'Read-only mode: you can review differences, but accepting changes is disabled.',
  },
};

const COMPARE_CSS = `
#comparePresentationsDialog{width:min(860px,95vw);max-height:92vh;border:0;border-radius:16px;padding:0;color:#152844;background:#fff;box-shadow:0 24px 80px #11182740;overflow:hidden}
#comparePresentationsDialog::backdrop{background:#111b2b70;backdrop-filter:blur(2px)}
#comparePresentationsDialog [hidden]{display:none!important}
#comparePresentationsDialog .cmp-shell{display:flex;flex-direction:column;max-height:92vh}
#comparePresentationsDialog header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 22px 14px;border-bottom:1px solid #e3eaf3}
#comparePresentationsDialog .cmp-head-actions{display:flex;align-items:center;gap:10px;flex:0 0 auto}
#comparePresentationsDialog header button[data-close]{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;color:#64748b;font-size:20px;line-height:1}
#comparePresentationsDialog header button[data-close]:hover,#comparePresentationsDialog header button[data-close]:focus-visible{background:#f1f5f9;color:#0f172a;border:0}
#comparePresentationsDialog header h2{margin:0;font-size:18px}
#comparePresentationsDialog header small{display:block;margin-top:4px;color:#52637a;font-size:12px}
#comparePresentationsDialog .cmp-controls{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 22px;background:#f7f9fc;border-bottom:1px solid #e3eaf3;font-size:13px}
#comparePresentationsDialog .cmp-file-label{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:7px;background:#152844;color:#fff;cursor:pointer;font-weight:500}
#comparePresentationsDialog .cmp-file-label input{display:none}
#comparePresentationsDialog select,#comparePresentationsDialog button{font:inherit;border:1px solid #cfd9e7;border-radius:7px;padding:5px 10px;background:#fff;color:#152844;cursor:pointer}
#comparePresentationsDialog button:hover:not(:disabled){background:#f0f5ff;border-color:#9db4d8}
#comparePresentationsDialog button:disabled{opacity:.5;cursor:not-allowed}
#comparePresentationsDialog .cmp-accept{background:#1d6f42;border-color:#1d6f42;color:#fff}
#comparePresentationsDialog .cmp-accept:hover:not(:disabled){background:#165834;border-color:#165834}
#comparePresentationsDialog .cmp-summary{padding:10px 22px;font-size:13px;font-weight:600;color:#203a5e;border-bottom:1px solid #edf2f8;background:#fcfdff}
#comparePresentationsDialog .cmp-body{flex:1;overflow:auto;padding:14px 22px;display:flex;flex-direction:column;gap:12px}
#comparePresentationsDialog .cmp-slide{border:1px solid #dbe4f0;border-radius:10px;overflow:hidden}
#comparePresentationsDialog .cmp-slide-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:#f4f7fb;border-bottom:1px solid #e3eaf3;font-size:13px;font-weight:600}
#comparePresentationsDialog .cmp-badge{padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600}
#comparePresentationsDialog .cmp-badge[data-status="modified"]{background:#dbeafe;color:#1e40af}
#comparePresentationsDialog .cmp-badge[data-status="added"]{background:#dcfce7;color:#166534}
#comparePresentationsDialog .cmp-badge[data-status="removed"]{background:#fee2e2;color:#991b1b}
#comparePresentationsDialog .cmp-badge[data-status="unchanged"]{background:#eef2f7;color:#475569}
#comparePresentationsDialog .cmp-items{padding:10px 14px;display:flex;flex-direction:column;gap:10px}
#comparePresentationsDialog .cmp-item{border:1px solid #e6edf6;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;font-size:13px}
#comparePresentationsDialog .cmp-item-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#comparePresentationsDialog .cmp-diff-box{padding:8px 10px;border-radius:6px;background:#f8fafc;border:1px solid #e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;white-space:pre-wrap;word-break:break-word}
#comparePresentationsDialog del{background:#fecaca;color:#7f1d1d;text-decoration:line-through;padding:0 2px;border-radius:3px}
#comparePresentationsDialog ins{background:#bbf7d0;color:#14532d;text-decoration:none;padding:0 2px;border-radius:3px}
#comparePresentationsDialog .cmp-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#comparePresentationsDialog .cmp-empty{margin:28px 0;text-align:center;color:#52637a;font-size:14px}
#comparePresentationsDialog .cmp-readonly{padding:8px 22px;background:#fffbeb;color:#92400e;font-size:12px;border-bottom:1px solid #fde68a}
#comparePresentationsDialog footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 22px;border-top:1px solid #e3eaf3;background:#fbfcfe}
#comparePresentationsDialog footer output{font-size:12px;color:#3d506b}
#comparePresentationsDialog .cmp-footer-actions{display:flex;align-items:center;gap:8px}
`;

function detectLang(explicit?: CompareLang): CompareLang {
  if (explicit) return explicit;
  return normalizeLanguage(document.documentElement.lang || 'zh-CN') === 'en' ? 'en' : 'zh';
}

function renderDiffSegments(segments: readonly TextDiffSegment[]): HTMLElement {
  const box = document.createElement('div');
  box.className = 'cmp-diff-box';
  for (const seg of segments) {
    if (seg.op === 'delete') {
      const del = document.createElement('del');
      del.textContent = seg.text;
      box.append(del);
    } else if (seg.op === 'insert') {
      const ins = document.createElement('ins');
      ins.textContent = seg.text;
      box.append(ins);
    } else {
      box.append(document.createTextNode(seg.text));
    }
  }
  return box;
}

function formatBounds(b: { x: number; y: number; width: number; height: number } | null): string {
  if (!b) return '—';
  return `(${Math.round(b.x)}, ${Math.round(b.y)}) ${Math.round(b.width)}×${Math.round(b.height)}`;
}

export function openComparePanel(options: ComparePanelOptions): ComparePanelHandle {
  const existing = document.querySelector<HTMLDialogElement>('#comparePresentationsDialog');
  if (existing) {
    existing.focus();
    return { close: () => existing.close() };
  }

  const lang = detectLang(options.lang);
  const text = STRINGS[lang];
  const writable = options.writable !== false && !options.editor.doc.meta.readonly;

  const dialog = document.createElement('dialog');
  dialog.id = 'comparePresentationsDialog';
  dialog.setAttribute('aria-labelledby', 'comparePanelTitle');

  const style = document.createElement('style');
  style.textContent = COMPARE_CSS;

  const shell = document.createElement('div');
  shell.className = 'cmp-shell';

  const header = document.createElement('header');
  const headText = document.createElement('div');
  const heading = document.createElement('h2');
  heading.id = 'comparePanelTitle';
  heading.textContent = text.title;
  const sub = document.createElement('small');
  sub.textContent = text.subtitle;
  headText.append(heading, sub);
  const headActions = document.createElement('div');
  headActions.className = 'cmp-head-actions';
  const langSlot = document.createElement('span');
  const closeTop = document.createElement('button');
  closeTop.type = 'button';
  closeTop.dataset.close = '';
  closeTop.setAttribute('aria-label', text.close);
  closeTop.textContent = '×';
  headActions.append(langSlot, closeTop);
  header.append(headText, headActions);

  const controls = document.createElement('div');
  controls.className = 'cmp-controls';
  const fileLabel = document.createElement('label');
  fileLabel.className = 'cmp-file-label';
  const fileSpan = document.createElement('span');
  fileSpan.textContent = text.chooseFile;
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.pptx,.ppt,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint';
  fileLabel.append(fileSpan, fileInput);

  const filterSelect = document.createElement('select');
  filterSelect.append(
    new Option(text.filterAll, 'all'),
    new Option(text.filterModified, 'modified'),
    new Option(text.filterAdded, 'added'),
    new Option(text.filterRemoved, 'removed'),
  );
  controls.append(fileLabel, filterSelect);

  const summaryEl = document.createElement('div');
  summaryEl.className = 'cmp-summary';
  summaryEl.hidden = true;

  const body = document.createElement('div');
  body.className = 'cmp-body';

  const footer = document.createElement('footer');
  const statusEl = document.createElement('output');
  statusEl.setAttribute('role', 'status');
  const footerActions = document.createElement('div');
  footerActions.className = 'cmp-footer-actions';
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.textContent = text.exportJson;
  exportBtn.disabled = true;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = text.close;
  footerActions.append(exportBtn, closeBtn);
  footer.append(statusEl, footerActions);

  shell.append(header, controls);
  if (!writable) {
    const readonlyBanner = document.createElement('div');
    readonlyBanner.className = 'cmp-readonly';
    readonlyBanner.textContent = text.readonlyHint;
    shell.append(readonlyBanner);
  }
  shell.append(summaryEl, body, footer);
  dialog.append(style, shell);

  let closed = false;
  let loadGeneration = 0;
  let targetDescription: PresentationDescription | null = null;
  let targetFileName = '';
  let report: PresentationDiffReport | null = null;
  const ignored = new Set<string>();

  const locate = (slideId: string | null, elementId?: string | null) => {
    if (slideId) {
      if (options.showSlide) options.showSlide(slideId);
      else options.view?.setSlide(slideId);
    }
    if (elementId && options.editor.doc.elements[elementId]) {
      options.editor.select({ kind: 'elements', ids: [elementId], enteredGroup: null });
    }
  };

  const recompute = () => {
    if (!targetDescription || closed) return;
    report = comparePresentations(options.editor.doc, targetDescription);
    render();
  };

  const applyAndRefresh = (patch: ComparePatchAction) => {
    if (!writable) return;
    try {
      const ok = applyComparePatch(options.editor, patch);
      if (ok) {
        statusEl.textContent = text.applied;
        options.onNotice?.(text.applied, 'success');
        recompute();
      }
    } catch (error) {
      const msg = text.applyFailed(error instanceof Error ? error.message : String(error));
      statusEl.textContent = msg;
      options.onNotice?.(msg, 'error');
    }
  };

  const render = () => {
    body.replaceChildren();
    if (!report) {
      summaryEl.hidden = true;
      exportBtn.disabled = true;
      const empty = document.createElement('p');
      empty.className = 'cmp-empty';
      empty.textContent = text.noTarget;
      body.append(empty);
      return;
    }

    summaryEl.hidden = false;
    summaryEl.textContent = text.summary(report, targetFileName);
    exportBtn.disabled = false;

    const filter = filterSelect.value;
    const visibleSlides = report.slides.filter((slide) => {
      if (slide.status === 'unchanged') return false;
      if (ignored.has(slide.id)) return false;
      if (filter === 'all') return true;
      return slide.status === filter;
    });

    if (!visibleSlides.length) {
      const empty = document.createElement('p');
      empty.className = 'cmp-empty';
      empty.textContent = text.noChanges;
      body.append(empty);
      return;
    }

    for (const slide of visibleSlides) {
      const card = document.createElement('section');
      card.className = 'cmp-slide';

      const head = document.createElement('div');
      head.className = 'cmp-slide-head';
      const badge = document.createElement('span');
      badge.className = 'cmp-badge';
      badge.dataset.status = slide.status;
      badge.textContent = text.statusLabels[slide.status];
      const title = document.createElement('span');
      title.textContent = text.slideHeader(slide);
      head.append(badge, title);

      if (slide.baseSlideId) {
        const locateSlideBtn = document.createElement('button');
        locateSlideBtn.type = 'button';
        locateSlideBtn.style.marginLeft = 'auto';
        locateSlideBtn.textContent = text.locate;
        locateSlideBtn.addEventListener('click', () => locate(slide.baseSlideId));
        head.append(locateSlideBtn);
      }

      if (slide.slidePatch && writable) {
        const removeSlideBtn = document.createElement('button');
        removeSlideBtn.type = 'button';
        removeSlideBtn.className = 'cmp-accept';
        removeSlideBtn.textContent = text.acceptRemoveSlide;
        removeSlideBtn.disabled = options.editor.doc.slideOrder.length <= 1;
        removeSlideBtn.addEventListener('click', () => applyAndRefresh(slide.slidePatch!));
        head.append(removeSlideBtn);
      }
      card.append(head);

      const items = document.createElement('div');
      items.className = 'cmp-items';

      if (slide.notesChanged && !ignored.has(`${slide.id}:notes`)) {
        const notesItem = document.createElement('div');
        notesItem.className = 'cmp-item';
        const rowHead = document.createElement('div');
        rowHead.className = 'cmp-item-head';
        const label = document.createElement('strong');
        label.textContent = text.notesLabel;
        rowHead.append(label);
        notesItem.append(rowHead, renderDiffSegments(diffTextSegments(slide.baseNotes, slide.targetNotes)));
        const actions = document.createElement('div');
        actions.className = 'cmp-actions';
        if (slide.notesPatch && writable) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cmp-accept';
          btn.textContent = text.acceptNotes;
          btn.addEventListener('click', () => applyAndRefresh(slide.notesPatch!));
          actions.append(btn);
        }
        const ign = document.createElement('button');
        ign.type = 'button';
        ign.textContent = text.ignore;
        ign.addEventListener('click', () => {
          ignored.add(`${slide.id}:notes`);
          render();
        });
        actions.append(ign);
        notesItem.append(actions);
        items.append(notesItem);
      }

      for (const el of slide.elements) {
        if (ignored.has(el.id)) continue;
        const item = document.createElement('div');
        item.className = 'cmp-item';

        const rowHead = document.createElement('div');
        rowHead.className = 'cmp-item-head';
        const elBadge = document.createElement('span');
        elBadge.className = 'cmp-badge';
        elBadge.dataset.status = el.status;
        elBadge.textContent = text.elemStatusLabels[el.status];
        const elName = document.createElement('strong');
        elName.textContent = `${el.name} (${el.kind})`;
        rowHead.append(elBadge, elName);
        if (slide.baseSlideId && el.baseElementId) {
          const loc = document.createElement('button');
          loc.type = 'button';
          loc.style.marginLeft = 'auto';
          loc.textContent = text.locate;
          loc.addEventListener('click', () => locate(slide.baseSlideId, el.baseElementId));
          rowHead.append(loc);
        }
        item.append(rowHead);

        if (el.textChanged && el.textDiff.length) {
          const subLabel = document.createElement('small');
          subLabel.textContent = text.textLabel;
          item.append(subLabel, renderDiffSegments(el.textDiff));
        }
        if (el.geometryChanged) {
          const geo = document.createElement('small');
          geo.textContent = `${text.geometryLabel}: ${formatBounds(el.baseBounds)} → ${formatBounds(el.targetBounds)}`;
          item.append(geo);
        }

        const actions = document.createElement('div');
        actions.className = 'cmp-actions';
        if (writable) {
          if (el.textPatch) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cmp-accept';
            btn.textContent = text.acceptText;
            btn.addEventListener('click', () => applyAndRefresh(el.textPatch!));
            actions.append(btn);
          }
          if (el.geometryPatch) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cmp-accept';
            btn.textContent = text.acceptGeometry;
            btn.addEventListener('click', () => applyAndRefresh(el.geometryPatch!));
            actions.append(btn);
          }
          if (el.status === 'removed' && el.patch) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cmp-accept';
            btn.textContent = text.acceptRemoveElement;
            btn.addEventListener('click', () => applyAndRefresh(el.patch!));
            actions.append(btn);
          }
        }
        const ign = document.createElement('button');
        ign.type = 'button';
        ign.textContent = text.ignore;
        ign.addEventListener('click', () => {
          ignored.add(el.id);
          render();
        });
        actions.append(ign);
        item.append(actions);
        items.append(item);
      }

      if (items.childElementCount > 0 || slide.status === 'added' || slide.status === 'removed') {
        if (items.childElementCount > 0) card.append(items);
        body.append(card);
      }
    }
  };

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file || closed) return;
    const token = ++loadGeneration;
    statusEl.textContent = text.parsing(file.name);
    try {
      const bytes = await file.arrayBuffer();
      if (closed || token !== loadGeneration) return;
      const parsed = await parse(bytes, { edit: true, keepPackage: true, lazy: false });
      try {
        if (closed || token !== loadGeneration) return;
        const targetDoc = createDoc(parsed, { idPrefix: 'cmp-' });
        try {
          targetDescription = describePresentation(targetDoc);
        } finally {
          disposeDoc(targetDoc);
        }
      } finally {
        parsed.dispose?.();
      }
      if (closed || token !== loadGeneration) return;
      targetFileName = file.name;
      ignored.clear();
      statusEl.textContent = '';
      recompute();
    } catch (error) {
      if (closed || token !== loadGeneration) return;
      const msg = text.parseError(error instanceof Error ? error.message : String(error));
      statusEl.textContent = msg;
      options.onNotice?.(msg, 'error');
    }
  });

  filterSelect.addEventListener('change', render);
  exportBtn.addEventListener('click', () => {
    if (!report) return;
    const stem = (options.baseName ?? 'presentation').replace(/\.(pptx?|potx?)$/i, '');
    const blob = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
    download(blob, `${stem}-compare-diff.json`);
    statusEl.textContent = text.exported;
    options.onNotice?.(text.exported, 'success');
  });

  let restoreLanguage = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    loadGeneration++;
    restoreLanguage();
    options.signal?.removeEventListener('abort', close);
    dialog.close();
    dialog.remove();
  };

  closeBtn.addEventListener('click', close);
  closeTop.addEventListener('click', close);
  dialog.addEventListener('close', close, { once: true });
  options.signal?.addEventListener('abort', close, { once: true });

  render();
  document.body.append(dialog);
  restoreLanguage = moveLanguageControl(langSlot);
  dialog.showModal();
  return { close };
}
