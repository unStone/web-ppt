import type { TextBody } from '@web-ppt/core';
import {
  slideOfElement,
  queryParaProps as queryHeadlessParaProps,
  queryRunLink as queryHeadlessRunLink,
  queryRunProps,
  textBodyEditText,
  textPositionAtIndex,
  textPositionToIndex,
} from '@web-ppt/edit-core';
import type {
  EditorChange,
  ElementId,
  ParagraphPropertiesState,
  ParagraphPropertyInput,
  RunLinkState,
  RunPropertiesState,
  RunPropertyOverrides,
  Selection,
  TableCellAddress,
  TextEditOp,
  TextPosition,
} from '@web-ppt/edit-core';
import { findElementPartition } from './dom-identity';
import { compositionChangedRange, rangePositions, readEditableDom, rebaseRange } from './text-dom';
import { TextClipboardController } from './text-clipboard-controller';
import type { ActiveText, CompositionSnapshot, TextEditorControllerOptions } from './text-editor-types';
import { nextEditableTableCell, resolveActiveText, sameTextCell, textTargetFields } from './text-editor-target';
import { createTextEditorRoot, setTextDomSelection } from './text-editor-view';
import { planTextInput } from './text-input-plan';
import { TextAutofitThrottle } from './text-autofit';
import type { TextAutofitTarget } from './text-autofit';
import { resolveTextEditorContext } from './text-editor-context';
import { changeTextListLevel } from './text-list-level';
import { TextKeyboardController } from './text-keyboard';
import { stepSelectedFontSize } from './text-font-step';
import { commitTextInput } from './text-edit-commit';
import type { PendingTextFormat } from './text-edit-commit';

export class TextEditorController {
  private readonly options: TextEditorControllerOptions;
  private readonly clipboard: TextClipboardController;
  private readonly autofit: TextAutofitThrottle;
  private readonly keyboard: TextKeyboardController;
  private activeId: ElementId | null = null;
  private activeCell: TableCellAddress | null = null;
  private root: HTMLDivElement | null = null;
  private composing = false;
  private fontsPending = false;
  private composition: CompositionSnapshot | null = null;
  private pendingFormat: PendingTextFormat = { props: {}, clearSource: false };
  private staticStale = false;
  private readonly hidden = new Map<HTMLElement | SVGElement, string>();
  private readonly externalUi = new Set<HTMLElement>();
  private readonly onDocumentPointerDown = (event: Event): void => {
    const target = event.target;
    if (
      this.activeId
      && target instanceof Node
      && !this.options.boundary.contains(target)
      && ![...this.externalUi].some((element) => element.contains(target))
    )
      this.close();
  };

  constructor(options: TextEditorControllerOptions) {
    this.options = options;
    this.autofit = new TextAutofitThrottle(options.boundary.ownerDocument.defaultView!);
    this.clipboard = new TextClipboardController({
      enabled: () => !this.composing,
      context: () => this.textContext(),
      pendingProps: () => this.pendingFormat.props,
      commit: (ops, nextIndex, label) => this.commit(ops, nextIndex, label),
    });
    this.keyboard = new TextKeyboardController({
      editor: options.editor,
      composing: () => this.composing,
      activeCell: () => this.activeCell,
      context: () => this.textContext(),
      close: (select) => this.close(select),
      navigateTableCell: (reverse) => this.navigateTableCell(reverse),
      changeListLevel: (delta) => {
        const context = this.composing ? null : this.textContext();
        if (changeTextListLevel(options.editor, context, delta) && context) {
          this.root?.focus({ preventScroll: true });
          this.setSelection(context.positions.from, context.positions.to);
        }
      },
      formatSelection: (field) => this.formatSelection(field),
      stepFontSize: (direction) =>
        stepSelectedFontSize(
          options.editor,
          this.composing ? null : this.textContext(),
          direction,
          (props) => this.setRunProps(props),
          (from, to) => this.setSelection(from, to),
        ),
      setParaProps: (props) => this.setParaProps(props),
      restoreSelection: (from, to) => this.setSelection(from, to),
      selectAllElements: options.selectAllElements,
      documentKeyDown: options.documentKeyDown,
    });
  }

  get isActive(): boolean {
    return this.activeId !== null;
  }
  get activeElementId(): ElementId | null {
    return this.activeId;
  }
  get isComposing(): boolean {
    return this.composing;
  }

  registerExternalUi(element: HTMLElement): () => void {
    this.externalUi.add(element);
    return () => {
      this.externalUi.delete(element);
    };
  }

  queryRunProps(): RunPropertiesState | null {
    const context = this.textContext();
    if (!context) return null;
    const state = queryRunProps(this.options.editor.doc, context.id, context.positions, context.cell ?? undefined);
    if (textPositionToIndex(context.text, context.positions.from) !== textPositionToIndex(context.text, context.positions.to)) return state;
    return Object.fromEntries(
      Object.entries(state).map(([field, value]) => {
        const pending = this.pendingFormat.props[field as keyof RunPropertyOverrides];
        return [field, pending === undefined ? value : { value: pending, mixed: false }];
      }),
    ) as unknown as RunPropertiesState;
  }

  queryRunLink(): RunLinkState | null {
    const context = this.textContext();
    return context ? queryHeadlessRunLink(this.options.editor.doc, context.id, context.positions, context.cell ?? undefined) : null;
  }

  queryParaProps(): ParagraphPropertiesState | null {
    const context = this.textContext();
    return context ? queryHeadlessParaProps(this.options.editor.doc, context.id, context.positions, context.cell ?? undefined) : null;
  }

  setParaProps(props: ParagraphPropertyInput): boolean {
    const context = this.textContext();
    if (!context || this.composing) return false;
    this.options.editor.transaction((transaction) => {
      transaction.exec({
        type: 'SetParaProps',
        id: context.id,
        ...textTargetFields(context.cell),
        range: context.positions,
        props,
      });
      transaction.select({
        kind: 'text',
        id: context.id,
        ...textTargetFields(context.cell),
        anchor: context.positions.from,
        focus: context.positions.to,
      });
    }, '设置段落格式');
    this.root?.focus({ preventScroll: true });
    this.setSelection(context.positions.from, context.positions.to);
    return true;
  }

  setRunProps(props: RunPropertyOverrides): boolean {
    const context = this.textContext();
    if (!context || this.composing) return false;
    const from = textPositionToIndex(context.text, context.positions.from);
    const to = textPositionToIndex(context.text, context.positions.to);
    const command = {
      type: 'SetRunProps' as const,
      id: context.id,
      ...textTargetFields(context.cell),
      range: context.positions,
      props,
    };
    if (from === to) {
      // headless no-op 仍负责统一校验；视图只保存不能进入 OOXML 的待输入状态。
      this.options.editor.exec(command);
      this.pendingFormat = {
        ...this.pendingFormat,
        props: { ...this.pendingFormat.props, ...props },
      };
      this.options.editor.select({
        kind: 'text',
        id: context.id,
        ...textTargetFields(context.cell),
        anchor: context.positions.from,
        focus: context.positions.to,
      });
    } else {
      this.resetPendingFormat();
      this.options.editor.transaction((transaction) => {
        transaction.exec(command);
        transaction.select({
          kind: 'text',
          id: context.id,
          ...textTargetFields(context.cell),
          anchor: context.positions.from,
          focus: context.positions.to,
        });
      }, '设置字符格式');
    }
    this.root?.focus({ preventScroll: true });
    this.setSelection(context.positions.from, context.positions.to);
    return true;
  }

  clearFormat(): boolean {
    const context = this.textContext();
    if (!context || this.composing) return false;
    const from = textPositionToIndex(context.text, context.positions.from);
    const to = textPositionToIndex(context.text, context.positions.to);
    const command = {
      type: 'ClearFormat' as const,
      id: context.id,
      ...textTargetFields(context.cell),
      range: context.positions,
    };
    this.resetPendingFormat();
    if (from === to) {
      this.options.editor.exec(command);
      this.pendingFormat = { props: {}, clearSource: true };
      this.options.editor.select({
        kind: 'text',
        id: context.id,
        ...textTargetFields(context.cell),
        anchor: context.positions.from,
        focus: context.positions.to,
      });
    } else {
      this.options.editor.transaction((transaction) => {
        transaction.exec(command);
        transaction.select({
          kind: 'text',
          id: context.id,
          ...textTargetFields(context.cell),
          anchor: context.positions.from,
          focus: context.positions.to,
        });
      }, '清除字符格式');
    }
    this.root?.focus({ preventScroll: true });
    this.setSelection(context.positions.from, context.positions.to);
    return true;
  }

  owns(target: EventTarget | null): boolean {
    return !!this.root && target instanceof Node && this.root.contains(target);
  }

  enter(id: ElementId): boolean {
    return this.enterTarget(id, null);
  }

  enterCell(id: ElementId, cell: TableCellAddress): boolean {
    return this.enterTarget(id, cell);
  }

  private enterTarget(id: ElementId, cell: TableCellAddress | null): boolean {
    const active = resolveActiveText(this.options.editor, id, cell);
    if (!active || slideOfElement(this.options.editor.doc, id) !== this.options.slideId()) return false;
    this.options.claim();
    this.activeId = id;
    this.activeCell = cell ? { ...cell } : null;
    this.resetPendingFormat();
    this.staticStale = false;
    this.autofit.reset();
    this.render();
    this.options.boundary.ownerDocument.addEventListener('pointerdown', this.onDocumentPointerDown, true);
    const end = textPositionAtIndex(active.text, textBodyEditText(active.text).length);
    this.options.editor.select({
      kind: 'text',
      id,
      ...textTargetFields(this.activeCell),
      anchor: end,
      focus: end,
    });
    this.root?.focus({ preventScroll: true });
    this.setCaret(end);
    return true;
  }

  releaseTextEditing(): void {
    this.close(false);
  }

  close(selectElement = true): void {
    const id = this.activeId;
    const syncStatic = this.staticStale;
    this.activeId = null;
    this.activeCell = null;
    this.composing = false;
    this.composition = null;
    this.fontsPending = false;
    this.resetPendingFormat();
    this.staticStale = false;
    this.autofit.reset();
    this.clipboard.release();
    this.options.boundary.ownerDocument.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    this.root?.remove();
    this.root = null;
    if (syncStatic && id && this.options.editor.doc.elements[id]) this.options.syncStatic(id);
    this.restoreStaticText();
    this.options.release();
    if (selectElement && id && this.options.editor.doc.elements[id]) {
      this.options.editor.select({ kind: 'elements', ids: [id], enteredGroup: null });
    }
  }

  update(change: EditorChange): void {
    if (!this.activeId) return;
    if (change.selection.kind !== 'text' || change.selection.id !== this.activeId || !this.options.editor.doc.elements[this.activeId]) {
      this.close(false);
      return;
    }
    if (!sameTextCell(change.selection.cell, this.activeCell)) {
      if (this.composing) return this.close(false);
      this.restoreStaticText();
      if (this.staticStale || change.renderElements.has(this.activeId)) {
        this.options.syncStatic(this.activeId);
      }
      this.staticStale = false;
      this.activeCell = change.selection.cell ? { ...change.selection.cell } : null;
      this.resetPendingFormat();
      if (!this.activeText()) return this.close(false);
      this.autofit.reset();
      this.render(change.selection);
      return;
    }
    if (this.composing) {
      this.staticStale ||= change.renderElements.has(this.activeId);
      return;
    }
    if (change.renderElements.has(this.activeId)) {
      this.staticStale = true;
      const active = this.activeText();
      // bodyPr 或 spAutoFit 会改变静态排版/frame；旧分区不能藏到退出文字态才补。
      if (active && (change.bodyPropsElements.has(this.activeId) || active.text.autoFitShape)) {
        this.options.syncStatic(this.activeId);
        this.staticStale = false;
      }
      this.render(change.selection, true);
    } else this.hideStaticText();
  }

  refreshStatic(): void {
    if (this.activeId) this.hideStaticText();
  }

  refreshFonts(): void {
    // 字体异步到达时，IME 持有的 DOM 必须保留到 compositionend。
    if (this.composing) {
      this.fontsPending = true;
      return;
    }
    this.fontsPending = false;
    this.autofit.reset();
    if (this.activeId) this.render(this.options.editor.selection);
  }

  destroy(): void {
    this.close(false);
    this.externalUi.clear();
  }

  private textContext() {
    const active = this.activeText();
    return active && this.root ? resolveTextEditorContext(this.options.editor, active, this.root) : null;
  }

  private activeText(): ActiveText | null {
    if (!this.activeId) return null;
    return resolveActiveText(this.options.editor, this.activeId, this.activeCell);
  }

  private render(selection?: Selection, deferAutofit = false): void {
    const active = this.activeText();
    if (!active) return this.close(false);
    const { id, cell } = active;
    const root = createTextEditorRoot(
      this.options.textLayer.ownerDocument,
      active,
      this.options.textLayout,
      this.autofit.displayScale(active),
    );
    this.bind(root);
    const restoreFocus = this.root?.ownerDocument.activeElement === this.root;
    this.root?.replaceWith(root);
    if (!this.root) this.options.textLayer.append(root);
    this.root = root;
    if (restoreFocus) root.focus({ preventScroll: true });
    this.hideStaticText();
    if (selection?.kind === 'text' && selection.id === id && sameTextCell(selection.cell, cell)) {
      this.setSelection(selection.anchor, selection.focus);
    }
    if (deferAutofit) {
      this.autofit.schedule(active, (target) => this.settleAutofit(target));
    }
  }

  private settleAutofit(target: TextAutofitTarget): void {
    const active = this.activeText();
    if (!active || !this.autofit.settle(active, target)) return;
    this.render(this.options.editor.selection);
  }

  private bind(root: HTMLDivElement): void {
    this.clipboard.bind(root);
    this.keyboard.bind(root);
    root.addEventListener('beforeinput', (event) => this.beforeInput(event as InputEvent));
    root.addEventListener('compositionstart', () => {
      this.composing = true;
      const model = this.activeText()?.text ?? null;
      const dom = readEditableDom(root);
      const positions = model ? rangePositions(root, model) : null;
      this.composition =
        dom.valid && model && positions
          ? {
              domText: dom.text,
              modelText: textBodyEditText(model),
              from: textPositionToIndex(model, positions.from),
              to: textPositionToIndex(model, positions.to),
            }
          : null;
    });
    root.addEventListener('compositionend', () => {
      this.endComposition();
      if (this.fontsPending) this.refreshFonts();
    });
    root.addEventListener('pointerup', () => this.syncSelection());
    root.addEventListener('keyup', () => this.syncSelection());
  }

  private navigateTableCell(reverse: boolean): void {
    if (!this.activeId || !this.activeCell || this.composing) return;
    const element = this.options.editor.effectiveElement(this.activeId);
    if (element.kind !== 'table') return;
    const next = nextEditableTableCell(element, this.activeCell, reverse);
    if (!next && reverse) return;
    if (!next) {
      const id = this.activeId;
      const cell = { r: element.rows.length, c: 0 };
      const caret = { p: 0, r: 0, off: 0 };
      this.restoreStaticText();
      this.options.editor.transaction((transaction) => {
        transaction.exec({ type: 'InsertRow', id });
        transaction.select({ kind: 'text', id, cell, anchor: caret, focus: caret });
      }, '追加表格行');
      this.root?.focus({ preventScroll: true });
      this.setCaret(caret);
      return;
    }
    this.restoreStaticText();
    if (this.staticStale) this.options.syncStatic(this.activeId);
    this.staticStale = false;
    this.activeCell = { ...next };
    this.resetPendingFormat();
    const active = this.activeText();
    if (!active) return this.close(false);
    this.autofit.reset();
    this.render();
    const end = textPositionAtIndex(active.text, textBodyEditText(active.text).length);
    this.options.editor.select({
      kind: 'text',
      id: active.id,
      cell: { ...next },
      anchor: end,
      focus: end,
    });
    this.root?.focus({ preventScroll: true });
    this.setCaret(end);
  }

  private syncSelection(): void {
    if (this.composing) return;
    const context = this.textContext();
    if (context)
      this.options.editor.select({
        kind: 'text',
        id: context.id,
        ...textTargetFields(context.cell),
        anchor: context.positions.from,
        focus: context.positions.to,
      });
  }

  private staticRangePositions(root: HTMLDivElement, body: TextBody, target: StaticRange): { from: TextPosition; to: TextPosition } | null {
    const inside = (node: Node) => node === root || root.contains(node);
    if (!inside(target.startContainer) || !inside(target.endContainer)) return null;
    const indexOf = (node: Node, offset: number): number | null => {
      const range = root.ownerDocument.createRange();
      try {
        range.setStart(root, 0);
        range.setEnd(node, offset);
      } catch {
        return null;
      }
      const read = readEditableDom(range.cloneContents());
      return read.valid ? read.text.length : null;
    };
    const from = indexOf(target.startContainer, target.startOffset);
    const to = indexOf(target.endContainer, target.endOffset);
    return from === null || to === null ? null : { from: textPositionAtIndex(body, from), to: textPositionAtIndex(body, to) };
  }

  private beforeInput(event: InputEvent): void {
    if (this.composing || event.isComposing) return;
    if (this.clipboard.beforeInput(event)) return;
    const context = this.textContext();
    if (!context) return;
    let positions = context.positions;
    let data = event.data;
    if (event.inputType === 'insertReplacementText') {
      const targets = typeof event.getTargetRanges === 'function' ? event.getTargetRanges() : [];
      if (targets.length) {
        const mapped = this.root ? this.staticRangePositions(this.root, context.text, targets[0]) : null;
        if (!mapped) {
          event.preventDefault();
          return;
        }
        positions = mapped;
      }
      // Chromium / WebKit 拼写右键菜单常经 dataTransfer 传递替换词，data 此时为 null。
      if (data === null && event.dataTransfer) data = event.dataTransfer.getData('text/plain');
    }
    const plan = planTextInput(context.text, positions, event.inputType, data);
    if (!plan) return;
    event.preventDefault();
    if (plan.type === 'format') {
      this.formatSelection(plan.field, context.positions);
    } else if (plan.type === 'history') {
      if (plan.direction === 'undo') this.options.editor.undo();
      else this.options.editor.redo();
    } else {
      this.commit(plan.ops, plan.nextIndex, plan.label, plan.insertedFrom);
    }
  }

  private commit(ops: readonly TextEditOp[], nextIndex: number, label: string, insertedFrom: number | null = null): void {
    const active = this.activeText();
    if (!active) return;
    const caret = commitTextInput(this.options.editor, active, ops, nextIndex, label, insertedFrom, this.pendingFormat);
    if (caret) this.setCaret(caret);
  }

  private endComposition(): void {
    if (!this.activeId) return;
    const snapshot = this.composition;
    const after = this.root ? readEditableDom(this.root) : { valid: false, text: '' };
    this.composing = false;
    this.composition = null;
    if (!snapshot) {
      this.render(undefined, true);
      return;
    }
    const active = this.activeText();
    const text = active?.text ?? null;
    const local = after.valid ? compositionChangedRange(snapshot.domText, after.text, snapshot.from, snapshot.to) : null;
    const currentText = text ? textBodyEditText(text) : '';
    const rebased =
      local && snapshot.domText === snapshot.modelText ? rebaseRange(snapshot.modelText, currentText, local.from, local.to) : null;
    if (!active || !text || !local || !rebased || local.text.includes('\n')) {
      this.render(undefined, true);
      return;
    }
    if (local.from === local.to && !local.text) {
      if (currentText !== snapshot.modelText) this.render(undefined, true);
      return;
    }
    this.commit(
      [
        {
          type: 'replace',
          from: textPositionAtIndex(text, rebased.from),
          to: textPositionAtIndex(text, rebased.to),
          text: local.text,
        },
      ],
      rebased.from + local.text.length,
      'IME 输入',
      rebased.from,
    );
  }

  private formatSelection(field: 'b' | 'i' | 'u', knownPositions?: { from: TextPosition; to: TextPosition }): boolean {
    if (!this.activeId || !this.root || this.composing) return false;
    const context = this.textContext();
    const positions = knownPositions ?? context?.positions;
    if (!context || !positions) return false;
    const from = textPositionToIndex(context.text, positions.from);
    const to = textPositionToIndex(context.text, positions.to);
    const state = queryRunProps(this.options.editor.doc, this.activeId, positions, this.activeCell ?? undefined)[field];
    const pending = this.pendingFormat.props[field];
    const current = from === to && typeof pending === 'boolean' ? pending : !state.mixed && state.value === true;
    const value = !current;
    const selection: Selection = {
      kind: 'text',
      id: this.activeId,
      ...textTargetFields(this.activeCell),
      anchor: positions.from,
      focus: positions.to,
    };
    if (from === to) {
      return this.setRunProps({ [field]: value });
    }
    this.resetPendingFormat();
    const labels = { b: '粗体', i: '斜体', u: '下划线' } as const;
    this.options.editor.transaction((transaction) => {
      transaction.exec({
        type: 'SetRunProps',
        id: this.activeId!,
        ...textTargetFields(this.activeCell),
        range: positions,
        props: { [field]: value },
      });
      transaction.select(selection);
    }, `设置${labels[field]}`);
    return true;
  }

  private setSelection(anchor: TextPosition, focus: TextPosition): void {
    if (this.root) setTextDomSelection(this.root, anchor, focus);
  }

  private setCaret(position: TextPosition): void {
    this.setSelection(position, position);
  }

  private resetPendingFormat(): void {
    this.pendingFormat = { props: {}, clearSource: false };
  }

  private hideStaticText(): void {
    this.restoreStaticText();
    if (!this.activeId) return;
    const partition = findElementPartition(this.options.staticLayer, this.activeId);
    if (!partition) return;
    const owner = this.activeCell
      ? partition.querySelector<SVGElement>(`[data-table-cell="${this.activeCell.r}:${this.activeCell.c}"]`)
      : partition;
    if (!owner) return;
    for (const node of owner.querySelectorAll<HTMLElement | SVGElement>('foreignObject, text')) {
      this.hidden.set(node, node.style.visibility);
      node.style.visibility = 'hidden';
    }
  }

  private restoreStaticText(): void {
    for (const [node, visibility] of this.hidden) node.style.visibility = visibility;
    this.hidden.clear();
  }
}
