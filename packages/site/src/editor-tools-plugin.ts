import type { Context } from 'cordis';
import type { EditorSession, SlideEditor } from '@web-ppt/editor';
import type { PresetAdjustmentEditor } from '@web-ppt/editor/adjustments';
import type { ChartInspector } from './editor-chart-inspector';
import { bindCommentsTools } from './comments-tools';
import { bindContentTools } from './editor-content-tools';
import { createProductTools } from './editor-product-tools';
import type { EditorInspector } from './editor-inspector';
import { createSlideInspector } from './editor-slide-inspector';
import { createEditorSidePanel } from './editor-side-panel';
import { editorButtons, editorElements } from './editor-elements';
import { message, type SiteNotice } from './i18n/message';
import type { DocumentFontService } from './editor-document-fonts';
import type { EditorViewMode, EditorViewSwitcher } from './editor-view-switcher';
import type { A11yPanelHandle } from './editor-a11y-panel';
import type { ComparePanelHandle } from './editor-compare-panel';

export interface EditorToolsHost {
  snapshot(): {
    session: EditorSession | null;
    view: SlideEditor | null;
    fonts?: DocumentFontService;
    adjustments: PresetAdjustmentEditor | null;
    writable: boolean;
    name: string;
  };
  showSlide(id: string): void;
  openInspector(): void;
}

export interface EditorTools {
  readonly showComments: boolean;
  sync(): void;
  reset(): void;
  bindSession(): void;
  dispose(): void;
}

declare module 'cordis' {
  interface Context {
    editorTools: EditorTools;
  }
}

/** 工具跨文稿复用，入口属于应用；异步选择与弹窗则必须随当前文稿失效。 */
export const editorToolsPlugin = {
  name: 'editor-tools',
  apply(ctx: Context, { host, notice }: { host: EditorToolsHost; notice: SiteNotice }) {
    ctx.effect(function* () {
      const controller = new AbortController(),
        { signal } = controller;
      yield () => controller.abort();
      let generation = 0;
      let requests = new AbortController();
      yield () => requests.abort();
      let chart: ChartInspector | undefined, chartLoading: Promise<void> | undefined;
      let inspector: EditorInspector | undefined;
      let inspectorLoading: Promise<void> | undefined;
      let closeMedia: (() => void) | undefined, closeSize: (() => void) | undefined;
      let closeFonts: (() => void) | undefined,
        fontsLoading = false;
      let a11yPanel: A11yPanelHandle | undefined;
      let comparePanel: ComparePanelHandle | undefined;
      let viewSwitcher: EditorViewSwitcher | undefined;
      let viewMode: EditorViewMode = 'normal';
      const syncViewButtons = () => {
        for (const [modeName, button] of [
          ['normal', editorButtons.viewNormal],
          ['outline', editorButtons.viewOutline],
          ['notes', editorButtons.viewNotes],
          ['reading', editorButtons.viewReading],
        ] as const) {
          button?.setAttribute('aria-pressed', String(viewMode === modeName));
        }
      };
      const context = () => ({
        ...host.snapshot(),
        requestSignal: requests.signal,
        showSlide: host.showSlide,
        openInspector: host.openInspector,
      });
      const product = createProductTools(context, notice, signal);
      yield () => product.destroy();
      const content = bindContentTools(context, notice, signal);
      yield content;
      const comments = bindCommentsTools(
        document.querySelector<HTMLButtonElement>('#commentsTools')!,
        () => {
          const { session, view, writable, name } = host.snapshot();
          return session && view
            ? {
                owner: session,
                editing: { editor: session.editor, slideId: view.slideId, writable },
                slide: session.editor.toSlide(view.slideId),
                presentation: () => session.toPresentation(),
                name,
              }
            : null;
        },
        signal,
      );
      yield () => comments.destroy();
      yield () => inspector?.destroy();
      const slides = createSlideInspector(editorElements.inspectorElement, context, notice, signal);
      yield () => slides.destroy();
      const sidePanel = createEditorSidePanel(host.snapshot, signal);
      const reset = () => {
        generation++;
        requests.abort();
        if (!signal.aborted) requests = new AbortController();
        closeMedia?.();
        closeMedia = undefined;
        closeSize?.();
        closeSize = undefined;
        closeFonts?.();
        closeFonts = undefined;
        fontsLoading = false;
        a11yPanel?.close();
        a11yPanel = undefined;
        comparePanel?.close();
        comparePanel = undefined;
        viewSwitcher?.reset();
        viewMode = 'normal';
        syncViewButtons();
        comments.reset();
        inspector?.reset();
        inspectorLoading = undefined;
        sidePanel.reset();
        chart?.destroy();
        chart = undefined;
        chartLoading = undefined;
      };
      yield reset;
      const syncInspector = () => {
        if (inspector) {
          inspector.sync();
          return;
        }
        const { session } = host.snapshot();
        const selection = session?.editor.selection;
        if (!selection || selection.kind === 'none' || inspectorLoading) return;
        // 文稿首次挂载没有元素选区，格式检查器在首次选择时才需要读写控件。
        const attempt = generation;
        const pending = import('./editor-inspector')
          .then(({ createEditorInspector }) => {
            if (signal.aborted || attempt !== generation || host.snapshot().session !== session) return;
            inspector = createEditorInspector(editorElements.inspectorElement, context, notice, signal);
            inspector.sync();
          })
          .catch((error) => {
            if (!signal.aborted && attempt === generation) {
              notice(message('操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
            }
          })
          .finally(() => {
            if (inspectorLoading === pending) inspectorLoading = undefined;
          });
        inspectorLoading = pending;
      };
      const syncChart = () => {
        if (chart) {
          chart.sync();
          return;
        }
        const { session } = host.snapshot(),
          selection = session?.editor.selection;
        const id = selection?.kind === 'elements' && selection.ids.length === 1 ? selection.ids[0] : null;
        const record = id && session?.editor.doc.elements[id];
        // 同一检查器还承载以图片框架呈现的 OLE，不能用渲染形状判断内部编辑能力。
        if (!record || record.meta.editable !== 'frame' || chartLoading) return;
        const attempt = generation;
        const pending = import('./editor-chart-inspector')
          .then(({ createChartInspector }) => {
            if (signal.aborted || attempt !== generation || host.snapshot().session !== session) return;
            chart = createChartInspector(editorElements.inspectorElement.querySelector<HTMLElement>('#chartInspector')!, context, notice);
            chart.sync();
          })
          .catch((error) => {
            const current = host.snapshot().session?.editor.selection;
            if (
              !signal.aborted
              && attempt === generation
              && host.snapshot().session === session
              && current?.kind === 'elements'
              && current.ids.length === 1
              && current.ids[0] === id
            ) {
              notice(message('无法加载图表工具：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
            }
          })
          .finally(() => {
            if (chartLoading === pending) chartLoading = undefined;
          });
        chartLoading = pending;
      };
      const run = async (action: (valid: () => boolean) => Promise<void>) => {
        const attempt = generation,
          session = host.snapshot().session;
        const valid = () => !signal.aborted && attempt === generation && host.snapshot().session === session && host.snapshot().writable;
        if (!session || !valid()) return;
        try {
          await action(valid);
        } catch (error) {
          if (valid())
            notice(message('对象操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
        }
      };
      editorButtons.addEquation?.addEventListener('pointerdown', (event) => event.preventDefault(), { signal });
      editorButtons.addEquation?.addEventListener(
        'click',
        () =>
          void run(async (valid) => {
            const { view, session, requestSignal } = context();
            const id = view?.slideId;
            if (!view || !session || !id) return;
            const { equationPanel } = await import('./editor-equations');
            if (valid() && !requestSignal.aborted && view.slideId === id)
              equationPanel(session.editor, id, requestSignal, () => valid() && view.slideId === id);
          }),
        { signal },
      );
      editorButtons.showTools?.addEventListener(
        'click',
        () =>
          void run(async (valid) => {
            const { view, session, requestSignal } = context();
            const id = view?.slideId;
            if (!view || !session || !id) return;
            const { showSettings } = await import('./show-settings');
            if (valid() && !requestSignal.aborted && view.slideId === id)
              showSettings(session, id, requestSignal, () => valid() && view.slideId === id, notice);
          }),
        { signal },
      );
      editorButtons.gallery?.addEventListener(
        'click',
        () =>
          void run(async (valid) => {
            const { view, session, requestSignal } = context();
            const id = view?.slideId;
            if (!view || !session || !id) return;
            const { showGallery } = await import('./editor-animation-gallery');
            if (valid() && !requestSignal.aborted && view.slideId === id)
              showGallery(session.editor, id, requestSignal, () => valid() && view.slideId === id, notice);
          }),
        { signal },
      );
      editorButtons.addSmartArt?.addEventListener(
        'click',
        () =>
          void run(async (valid) => {
            const { view, session, requestSignal } = context();
            const slideId = view?.slideId;
            if (!view || !session || !slideId) return;
            const { chooseSmartArt } = await import('./editor-smartart-picker');
            if (!valid() || view.slideId !== slideId || requestSignal.aborted) return;
            chooseSmartArt(session.editor, slideId, requestSignal, () => valid() && view.slideId === slideId, host.openInspector);
          }),
        { signal },
      );
      editorButtons.addChart?.addEventListener(
        'click',
        () =>
          void run(async (valid) => {
            const { view, session, requestSignal } = context();
            const slideId = view?.slideId;
            if (!view || !session || !slideId) return;
            const { openChartPickerDialog } = await import('./editor-chart-picker');
            if (!valid() || view.slideId !== slideId || requestSignal.aborted) return;
            await openChartPickerDialog({
              editor: session.editor,
              slideId,
              signal: requestSignal,
              valid: () => valid() && view.slideId === slideId,
              openInspector: host.openInspector,
            });
          }),
        { signal },
      );
      const runLoaded = async (action: (valid: () => boolean) => Promise<void>) => {
        const attempt = generation,
          session = host.snapshot().session;
        const valid = () => !signal.aborted && attempt === generation && host.snapshot().session === session;
        if (!session || !valid()) return;
        try {
          await action(valid);
        } catch (error) {
          if (valid()) notice(message('操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
        }
      };
      const uiLang = (): 'zh' | 'en' => (document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'zh');
      editorButtons.themeStudio?.addEventListener(
        'click',
        () =>
          void runLoaded(async (valid) => {
            const { session, name, requestSignal } = context();
            if (!session) return;
            const { openThemeStudioDialog } = await import('./editor-theme-studio');
            if (!valid() || requestSignal.aborted) return;
            await openThemeStudioDialog({
              editor: session.editor,
              documentName: name,
              lang: uiLang(),
              signal: requestSignal,
              onNotice: (text, isError) => notice(text, isError ? 'error' : 'success'),
            });
          }),
        { signal },
      );
      editorButtons.a11yCheck?.addEventListener(
        'click',
        () =>
          void runLoaded(async (valid) => {
            const { session, view, writable, name, requestSignal, showSlide } = context();
            if (!session) return;
            const { openA11yPanel } = await import('./editor-a11y-panel');
            if (!valid() || requestSignal.aborted) return;
            a11yPanel?.close();
            a11yPanel = openA11yPanel({
              editor: session.editor,
              view,
              writable,
              fileName: name,
              lang: uiLang(),
              signal: requestSignal,
              showSlide,
              onNotice: (text, tone) => notice(text, tone ?? 'normal'),
            });
          }),
        { signal },
      );
      editorButtons.compare?.addEventListener(
        'click',
        () =>
          void runLoaded(async (valid) => {
            const { session, view, writable, name, requestSignal, showSlide } = context();
            if (!session) return;
            const { openComparePanel } = await import('./editor-compare-panel');
            if (!valid() || requestSignal.aborted) return;
            comparePanel?.close();
            comparePanel = openComparePanel({
              editor: session.editor,
              view,
              writable,
              baseName: name,
              lang: uiLang(),
              signal: requestSignal,
              showSlide,
              onNotice: (text, tone) => notice(text, tone ?? 'normal'),
            });
          }),
        { signal },
      );
      const switchView = (next: EditorViewMode) => {
        if (next === 'normal' && !viewSwitcher) {
          viewMode = 'normal';
          syncViewButtons();
          return;
        }
        void runLoaded(async (valid) => {
          if (!viewSwitcher) {
            const { createEditorViewSwitcher } = await import('./editor-view-switcher');
            if (!valid()) return;
            viewSwitcher = createEditorViewSwitcher({
              normalElement: editorElements.canvasViewport,
              snapshot: () => {
                const snap = host.snapshot();
                return { session: snap.session, view: snap.view, writable: snap.writable, slideId: snap.view?.slideId ?? null };
              },
              showSlide: host.showSlide,
              lang: uiLang(),
              onModeChange: (nextMode) => {
                viewMode = nextMode;
                syncViewButtons();
              },
              onError: (error) => {
                notice(message('大纲/备注操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
              },
              signal,
            });
          } else {
            viewSwitcher.setLang(uiLang());
          }
          viewSwitcher.setMode(next);
        });
      };
      for (const [modeName, button] of [
        ['normal', editorButtons.viewNormal],
        ['outline', editorButtons.viewOutline],
        ['notes', editorButtons.viewNotes],
        ['reading', editorButtons.viewReading],
      ] as const) {
        button?.addEventListener('click', () => switchView(modeName), { signal });
      }
      // 快捷键保存前同步提交大纲/备注草稿，避免未失焦的输入漏进保存产物。
      window.addEventListener(
        'keydown',
        (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') viewSwitcher?.flush();
        },
        { capture: true, signal },
      );
      editorButtons.coiStatus?.addEventListener(
        'click',
        () => {
          void (async () => {
            try {
              const { getCoiStatus, enableCoi, disableCoi } = await import('./coi');
              if (signal.aborted) return;
              const current = getCoiStatus();
              if (current.mode === 'native') {
                notice(message('当前跨源隔离已由服务端响应头启用'));
                return;
              }
              const isDirty = () => Boolean(host.snapshot().session?.editor.isDirty());
              const next = current.isolated ? await disableCoi({ isDirty }) : await enableCoi({ isDirty });
              if (signal.aborted) return;
              if (next.reason === 'dirty-document') {
                notice(message('请先保存当前改动后再切换跨源隔离'), 'error');
              } else if (next.reason !== 'ok' && next.reason !== 'disabled') {
                notice(message('跨源隔离操作未生效：{reason}', { reason: next.reason }), 'error');
              }
            } catch (error) {
              if (!signal.aborted) {
                notice(message('操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
              }
            }
          })();
        },
        { signal },
      );
      editorButtons.media.addEventListener(
        'click',
        () =>
          void run(async (valid) => {
            const { showMediaTools } = await import('./editor-media-tools');
            if (!valid()) return;
            const close = showMediaTools(context, notice, () => {
              if (closeMedia === close) closeMedia = undefined;
            });
            closeMedia = close ?? closeMedia;
          }),
        { signal },
      );
      editorButtons.fonts?.addEventListener(
        'click',
        () => {
          const attempt = generation,
            session = host.snapshot().session;
          if (!session || !host.snapshot().fonts || fontsLoading || closeFonts) return;
          fontsLoading = true;
          void import('./editor-font-tools')
            .then(({ showFontTools }) => {
              if (signal.aborted || attempt !== generation || host.snapshot().session !== session) return;
              closeFonts = showFontTools(context, () => {
                closeFonts = undefined;
              });
            })
            .catch((error) => {
              if (!signal.aborted && attempt === generation) notice(message('字体检查失败：{detail}', { detail: String(error) }), 'error');
            })
            .finally(() => {
              if (attempt === generation) fontsLoading = false;
            });
        },
        { signal },
      );
      document.querySelector<HTMLButtonElement>('#slideSizeTools')!.addEventListener(
        'click',
        () =>
          void run(async (valid) => {
            const { showSlideSizeTools } = await import('./editor-resize-tools');
            if (!valid()) return;
            closeSize?.();
            closeSize = showSlideSizeTools(host.snapshot().session!, () => host.snapshot().session);
          }),
        { signal },
      );
      const tools: EditorTools = {
        get showComments() {
          return comments.showComments;
        },
        reset,
        bindSession() {
          if (!signal.aborted) {
            reset();
            product.bindSession();
          }
        },
        sync() {
          if (signal.aborted) return;
          product.sync();
          comments.sync();
          syncInspector();
          slides.sync();
          sidePanel.sync();
          syncChart();
          viewSwitcher?.setLang(uiLang());
          viewSwitcher?.sync();
        },
        dispose() {
          if (signal.aborted) return;
          controller.abort();
          reset();
          viewSwitcher?.destroy();
          viewSwitcher = undefined;
          content();
          product.destroy();
          comments.destroy();
          inspector?.destroy();
          slides.destroy();
        },
      };
      yield ctx.provide('editorTools', tools);
    });
  },
};
