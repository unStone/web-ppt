/**
 * 014 无障碍检查器产品面板（按需加载模态对话框）。
 *
 * 复用 `auditPresentationAccessibility` 与既有 `SetAltText` 命令：
 * 支持分类筛选、点击定位元素、内联修复替代文字（进入统一撤销栈）以及导出 JSON 报告。
 */
import { queryElementAltText } from '@web-ppt/edit-core';
import type { Editor } from '@web-ppt/edit-core';
import type { LayoutLintReport } from '@web-ppt/edit-core/lint';
import type { SlideEditor } from '@web-ppt/editor';
import { download } from './download';
import {
  A11Y_ISSUE_CODES,
  auditPresentationAccessibility,
  type A11yAuditReport,
  type A11yIssue,
  type A11yIssueCode,
  type A11yLang,
} from './editor-a11y-audit';
import { moveLanguageControl } from './i18n/controls';
import { normalizeLanguage } from './i18n/locale';

export interface A11yPanelOptions {
  readonly editor: Editor;
  readonly view?: SlideEditor | null;
  readonly writable?: boolean;
  readonly signal?: AbortSignal;
  readonly lang?: A11yLang;
  readonly fileName?: string;
  readonly lintReport?: LayoutLintReport;
  readonly showSlide?: (slideId: string) => void;
  readonly onNotice?: (text: string, tone?: 'normal' | 'success' | 'error') => void;
}

export interface A11yPanelHandle {
  close(): void;
  refresh(): void;
}

interface A11yPanelStrings {
  readonly title: string;
  readonly subtitle: string;
  readonly close: string;
  readonly recheck: string;
  readonly exportJson: string;
  readonly filterAll: string;
  readonly filterErrors: string;
  readonly filterWarnings: string;
  readonly summary: (report: A11yAuditReport) => string;
  readonly empty: string;
  readonly emptyFiltered: string;
  readonly slideLabel: (n: number) => string;
  readonly locate: string;
  readonly altPlaceholder: string;
  readonly applyAlt: string;
  readonly altRequired: string;
  readonly altUpdated: string;
  readonly altFailed: (detail: string) => string;
  readonly exported: string;
  readonly readonlyHint: string;
  readonly severityError: string;
  readonly severityWarning: string;
  readonly codeLabels: Readonly<Record<A11yIssueCode, string>>;
}

const STRINGS: Readonly<Record<A11yLang, A11yPanelStrings>> = {
  zh: {
    title: '无障碍检查器',
    subtitle: '检查替代文字、页面标题、阅读顺序、表格语义与文字对比度',
    close: '关闭',
    recheck: '重新检查',
    exportJson: '导出 JSON 报告',
    filterAll: '全部问题',
    filterErrors: '仅错误',
    filterWarnings: '仅警告',
    summary: (r) => `共检查 ${r.slideCount} 页 · ${r.issueCount} 项问题（${r.errorCount} 项错误，${r.warningCount} 项警告）`,
    empty: '未发现无障碍问题，当前文稿符合已检查项要求。',
    emptyFiltered: '当前筛选条件下没有问题。',
    slideLabel: (n) => `第 ${n} 页`,
    locate: '定位对象',
    altPlaceholder: '输入面向屏幕阅读器的替代文字说明',
    applyAlt: '应用替代文字',
    altRequired: '请先输入非空的替代文字说明',
    altUpdated: '已更新替代文字（可通过撤销恢复）',
    altFailed: (detail) => `替代文字更新失败：${detail}`,
    exported: '已导出无障碍检查报告 JSON',
    readonlyHint: '当前文稿为只读模式，可查看和定位问题，无法直接修改。',
    severityError: '错误',
    severityWarning: '警告',
    codeLabels: {
      'missing-alt-text': '缺少替代文字',
      'missing-slide-title': '页面缺标题',
      'duplicate-slide-title': '重复标题',
      'reading-order-mismatch': '阅读顺序偏差',
      'table-missing-header-row': '表格缺标题行',
      'table-merged-cells': '表格合并格',
      'low-contrast': '对比度不足',
    },
  },
  en: {
    title: 'Accessibility Checker',
    subtitle: 'Inspect alt text, slide titles, reading order, table headers, and text contrast',
    close: 'Close',
    recheck: 'Re-check',
    exportJson: 'Export JSON',
    filterAll: 'All issues',
    filterErrors: 'Errors only',
    filterWarnings: 'Warnings only',
    summary: (r) => `Checked ${r.slideCount} slide(s) · ${r.issueCount} issue(s) (${r.errorCount} error(s), ${r.warningCount} warning(s))`,
    empty: 'No accessibility issues found across the checked rules.',
    emptyFiltered: 'No issues match the current filter.',
    slideLabel: (n) => `Slide ${n}`,
    locate: 'Locate',
    altPlaceholder: 'Enter descriptive alt text for screen readers',
    applyAlt: 'Apply Alt Text',
    altRequired: 'Please enter non-empty alternative text first',
    altUpdated: 'Alternative text updated (undoable)',
    altFailed: (detail) => `Failed to update alt text: ${detail}`,
    exported: 'Accessibility report JSON exported',
    readonlyHint: 'Read-only mode: you can inspect and locate issues, but inline fixes are disabled.',
    severityError: 'Error',
    severityWarning: 'Warning',
    codeLabels: {
      'missing-alt-text': 'Missing alt text',
      'missing-slide-title': 'Missing slide title',
      'duplicate-slide-title': 'Duplicate title',
      'reading-order-mismatch': 'Reading order',
      'table-missing-header-row': 'Missing table header',
      'table-merged-cells': 'Merged table cells',
      'low-contrast': 'Low contrast',
    },
  },
};

const PANEL_CSS = `
#a11yAuditDialog{width:min(780px,94vw);max-height:90vh;border:0;border-radius:16px;padding:0;color:#152844;background:#fff;box-shadow:0 24px 80px #11182740;overflow:hidden}
#a11yAuditDialog::backdrop{background:#111b2b70;backdrop-filter:blur(2px)}
#a11yAuditDialog [hidden]{display:none!important}
#a11yAuditDialog .a11y-shell{display:flex;flex-direction:column;max-height:90vh}
#a11yAuditDialog header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 22px 14px;border-bottom:1px solid #e3eaf3}
#a11yAuditDialog .a11y-head-actions{display:flex;align-items:center;gap:10px;flex:0 0 auto}
#a11yAuditDialog header button[data-close]{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;color:#64748b;font-size:20px;line-height:1}
#a11yAuditDialog header button[data-close]:hover,#a11yAuditDialog header button[data-close]:focus-visible{background:#f1f5f9;color:#0f172a;border:0}
#a11yAuditDialog header h2{margin:0;font-size:18px}
#a11yAuditDialog header small{display:block;margin-top:4px;color:#52637a;font-size:12px}
#a11yAuditDialog .a11y-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 22px;background:#f7f9fc;border-bottom:1px solid #e3eaf3;font-size:13px}
#a11yAuditDialog .a11y-filters{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#a11yAuditDialog select,#a11yAuditDialog input,#a11yAuditDialog button{font:inherit;border:1px solid #cfd9e7;border-radius:7px;padding:6px 10px;background:#fff;color:#152844}
#a11yAuditDialog button{cursor:pointer}
#a11yAuditDialog button:hover:not(:disabled){background:#f0f5ff;border-color:#9db4d8}
#a11yAuditDialog button:disabled{opacity:.5;cursor:not-allowed}
#a11yAuditDialog .a11y-primary{background:#ba451a;border-color:#ba451a;color:#fff}
#a11yAuditDialog .a11y-primary:hover:not(:disabled){background:#a23a14;border-color:#a23a14}
#a11yAuditDialog .a11y-list{flex:1;overflow:auto;padding:14px 22px;display:flex;flex-direction:column;gap:10px}
#a11yAuditDialog .a11y-card{border:1px solid #dde6f2;border-radius:10px;padding:12px 14px;background:#fff;display:flex;flex-direction:column;gap:8px}
#a11yAuditDialog .a11y-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px}
#a11yAuditDialog .a11y-badge{padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600}
#a11yAuditDialog .a11y-badge[data-sev="error"]{background:#fee2e2;color:#991b1b}
#a11yAuditDialog .a11y-badge[data-sev="warning"]{background:#fef3c7;color:#92400e}
#a11yAuditDialog .a11y-slide-tag{padding:2px 7px;border-radius:6px;background:#eef3fa;color:#27446d;font-size:11px;font-weight:600}
#a11yAuditDialog .a11y-msg{margin:0;font-size:13px;line-height:1.45}
#a11yAuditDialog .a11y-fix{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#a11yAuditDialog .a11y-fix input{flex:1;min-width:200px}
#a11yAuditDialog .a11y-empty{margin:24px 0;text-align:center;color:#52637a;font-size:14px}
#a11yAuditDialog .a11y-readonly{padding:8px 22px;background:#fffbeb;color:#92400e;font-size:12px;border-bottom:1px solid #fde68a}
#a11yAuditDialog footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 22px;border-top:1px solid #e3eaf3;background:#fbfcfe}
#a11yAuditDialog footer output{font-size:12px;color:#3d506b}
#a11yAuditDialog .a11y-footer-actions{display:flex;align-items:center;gap:8px}
`;

function detectLang(explicit?: A11yLang): A11yLang {
  if (explicit) return explicit;
  return normalizeLanguage(document.documentElement.lang || 'zh-CN') === 'en' ? 'en' : 'zh';
}

export function openA11yPanel(options: A11yPanelOptions): A11yPanelHandle {
  const existing = document.querySelector<HTMLDialogElement>('#a11yAuditDialog');
  if (existing) {
    existing.focus();
    return {
      close: () => existing.close(),
      refresh: () => {},
    };
  }

  const lang = detectLang(options.lang);
  const text = STRINGS[lang];
  const writable = options.writable !== false && !options.editor.doc.meta.readonly;

  const dialog = document.createElement('dialog');
  dialog.id = 'a11yAuditDialog';
  dialog.setAttribute('aria-labelledby', 'a11yAuditTitle');

  const style = document.createElement('style');
  style.textContent = PANEL_CSS;

  const shell = document.createElement('div');
  shell.className = 'a11y-shell';

  const header = document.createElement('header');
  const headText = document.createElement('div');
  const heading = document.createElement('h2');
  heading.id = 'a11yAuditTitle';
  heading.textContent = text.title;
  const sub = document.createElement('small');
  sub.textContent = text.subtitle;
  headText.append(heading, sub);
  const headActions = document.createElement('div');
  headActions.className = 'a11y-head-actions';
  const langSlot = document.createElement('span');
  const closeTop = document.createElement('button');
  closeTop.type = 'button';
  closeTop.dataset.close = '';
  closeTop.setAttribute('aria-label', text.close);
  closeTop.textContent = '×';
  headActions.append(langSlot, closeTop);
  header.append(headText, headActions);

  const bar = document.createElement('div');
  bar.className = 'a11y-bar';
  const summaryEl = document.createElement('strong');
  const filters = document.createElement('div');
  filters.className = 'a11y-filters';

  const severitySelect = document.createElement('select');
  severitySelect.setAttribute('aria-label', text.filterAll);
  severitySelect.append(
    new Option(text.filterAll, 'all'),
    new Option(text.filterErrors, 'error'),
    new Option(text.filterWarnings, 'warning'),
  );

  const codeSelect = document.createElement('select');
  codeSelect.setAttribute('aria-label', text.filterAll);
  codeSelect.append(new Option(text.filterAll, 'all'));
  for (const code of A11Y_ISSUE_CODES) {
    codeSelect.append(new Option(text.codeLabels[code], code));
  }
  filters.append(severitySelect, codeSelect);
  bar.append(summaryEl, filters);

  const list = document.createElement('div');
  list.className = 'a11y-list';

  const footer = document.createElement('footer');
  const statusEl = document.createElement('output');
  statusEl.setAttribute('role', 'status');
  const footerActions = document.createElement('div');
  footerActions.className = 'a11y-footer-actions';
  const recheckBtn = document.createElement('button');
  recheckBtn.type = 'button';
  recheckBtn.textContent = text.recheck;
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.textContent = text.exportJson;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = text.close;
  footerActions.append(recheckBtn, exportBtn, closeBtn);
  footer.append(statusEl, footerActions);

  shell.append(header, bar);
  if (!writable) {
    const readonlyBanner = document.createElement('div');
    readonlyBanner.className = 'a11y-readonly';
    readonlyBanner.textContent = text.readonlyHint;
    shell.append(readonlyBanner);
  }
  shell.append(list, footer);
  dialog.append(style, shell);

  let closed = false;
  let report: A11yAuditReport = auditPresentationAccessibility(options.editor.doc, {
    lang,
    lintReport: options.lintReport,
  });

  const locateIssue = (issue: A11yIssue) => {
    const slideId = issue.slideId ?? options.editor.doc.slideOrder[issue.slideNumber - 1];
    if (slideId) {
      if (options.showSlide) options.showSlide(slideId);
      else options.view?.setSlide(slideId);
    }
    if (issue.elementId && options.editor.doc.elements[issue.elementId]) {
      options.editor.select({ kind: 'elements', ids: [issue.elementId], enteredGroup: null });
    }
  };

  const renderList = () => {
    summaryEl.textContent = text.summary(report);
    const sevFilter = severitySelect.value;
    const codeFilter = codeSelect.value;
    const filtered = report.issues.filter(
      (item) => (sevFilter === 'all' || item.severity === sevFilter) && (codeFilter === 'all' || item.code === codeFilter),
    );
    list.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('p');
      empty.className = 'a11y-empty';
      empty.textContent = report.issues.length === 0 ? text.empty : text.emptyFiltered;
      list.append(empty);
      return;
    }

    for (const issue of filtered) {
      const card = document.createElement('article');
      card.className = 'a11y-card';
      card.dataset.a11yCode = issue.code;

      const cardHead = document.createElement('div');
      cardHead.className = 'a11y-card-head';
      const badge = document.createElement('span');
      badge.className = 'a11y-badge';
      badge.dataset.sev = issue.severity;
      badge.textContent = issue.severity === 'error' ? text.severityError : text.severityWarning;
      const slideTag = document.createElement('span');
      slideTag.className = 'a11y-slide-tag';
      slideTag.textContent = text.slideLabel(issue.slideNumber);
      const codeTag = document.createElement('strong');
      codeTag.textContent = text.codeLabels[issue.code];
      const locateBtn = document.createElement('button');
      locateBtn.type = 'button';
      locateBtn.style.marginLeft = 'auto';
      locateBtn.textContent = text.locate;
      locateBtn.addEventListener('click', () => locateIssue(issue));
      cardHead.append(badge, slideTag, codeTag, locateBtn);

      const msg = document.createElement('p');
      msg.className = 'a11y-msg';
      msg.textContent = issue.message;
      card.append(cardHead, msg);

      if (issue.code === 'missing-alt-text' && issue.fixable && issue.elementId) {
        const elementId = issue.elementId;
        const fixRow = document.createElement('div');
        fixRow.className = 'a11y-fix';
        const input = document.createElement('input');
        input.type = 'text';
        input.placeholder = text.altPlaceholder;
        input.disabled = !writable;
        try {
          input.value = queryElementAltText(options.editor.doc, elementId).descr;
        } catch {
          input.value = '';
        }
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'a11y-primary';
        applyBtn.textContent = text.applyAlt;
        applyBtn.disabled = !writable;
        applyBtn.addEventListener('click', () => {
          const descr = input.value.trim();
          if (!descr) {
            statusEl.textContent = text.altRequired;
            input.focus();
            return;
          }
          try {
            const current = queryElementAltText(options.editor.doc, elementId);
            options.editor.exec({
              type: 'SetAltText',
              id: elementId,
              title: current.title || null,
              descr,
            });
            statusEl.textContent = text.altUpdated;
            options.onNotice?.(text.altUpdated, 'success');
            refresh();
          } catch (error) {
            const msgText = text.altFailed(error instanceof Error ? error.message : String(error));
            statusEl.textContent = msgText;
            options.onNotice?.(msgText, 'error');
          }
        });
        fixRow.append(input, applyBtn);
        card.append(fixRow);
      }

      list.append(card);
    }
  };

  const refresh = () => {
    if (closed) return;
    report = auditPresentationAccessibility(options.editor.doc, {
      lang,
      lintReport: options.lintReport,
    });
    renderList();
  };

  let restoreLanguage = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    restoreLanguage();
    options.signal?.removeEventListener('abort', close);
    dialog.close();
    dialog.remove();
  };

  severitySelect.addEventListener('change', renderList);
  codeSelect.addEventListener('change', renderList);
  recheckBtn.addEventListener('click', refresh);
  exportBtn.addEventListener('click', () => {
    const stem = (options.fileName ?? 'presentation').replace(/\.(pptx?|potx?)$/i, '');
    const blob = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
    download(blob, `${stem}-accessibility.json`);
    statusEl.textContent = text.exported;
    options.onNotice?.(text.exported, 'success');
  });
  closeBtn.addEventListener('click', close);
  closeTop.addEventListener('click', close);
  dialog.addEventListener('close', close, { once: true });
  options.signal?.addEventListener('abort', close, { once: true });

  renderList();
  document.body.append(dialog);
  restoreLanguage = moveLanguageControl(langSlot);
  dialog.showModal();
  return { close, refresh };
}
