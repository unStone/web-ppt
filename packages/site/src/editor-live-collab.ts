import type { Context } from 'cordis';
import type { CollabMessage, CollaborationBinding } from '@web-ppt/collab';
import type { EditorApplication } from './editor-application';
import type { EditorDocument } from './editor-document-plugins';
import { message, type SiteNotice } from './i18n/message';
import { setAttributeText, setMessage, setText } from './i18n/runtime';
import {
  formatSelectionAnchor,
  parseLiveRoomParams,
  WebSocketLiveRoomClient,
  type LiveConnectionState,
  type LiveRoomAiActivityPayload,
  type LiveRoomConnectionParams,
  type LiveSocketFactory,
  type PeerInfo,
} from './live-collab-protocol';
import { mountReviewPins, resolveElementBounds, type ReviewPinsController } from './editor-review-pins';

export interface LiveCollabHandle {
  readonly params: LiveRoomConnectionParams;
  readonly client: WebSocketLiveRoomClient;
  dispose(): void;
}

const LIVE_COLLAB_STYLE_ID = 'web-ppt-live-collab-style';

function ensureLiveCollabStyle(doc: Document): void {
  if (doc.getElementById(LIVE_COLLAB_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = LIVE_COLLAB_STYLE_ID;
  style.textContent = `
.live-collab-bar{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:100%}
.live-status-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.08);color:#f1f5f9;font-size:12px;white-space:nowrap}
.live-status-dot{width:8px;height:8px;border-radius:50%;background:#94a3b8;flex:0 0 auto}
.live-status-pill[data-state="connected"] .live-status-dot{background:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.25)}
.live-status-pill[data-state="connecting"] .live-status-dot,.live-status-pill[data-state="reconnecting"] .live-status-dot{background:#f59e0b}
.live-status-pill[data-state="error"] .live-status-dot{background:#ef4444}
.live-peers-list{display:inline-flex;align-items:center;gap:4px;max-width:220px;overflow:hidden}
.live-peer-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.12);color:#e2e8f0;font-size:11.5px;white-space:nowrap}
.live-peer-chip.is-agent{background:linear-gradient(135deg,#6d28d9,#4f46e5);color:#fff;font-weight:650}
.live-action-btn{display:inline-flex;align-items:center;gap:5px;min-height:28px;padding:0 9px;border:1px solid rgba(255,255,255,.18);border-radius:7px;background:rgba(255,255,255,.08);color:#f8fafc;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
.live-action-btn:hover:not(:disabled){background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.32)}
.live-action-btn[aria-pressed="true"]{background:#f05a28;border-color:#ff8a5c;color:#fff}
.live-action-btn:disabled{opacity:.42;cursor:not-allowed}
.live-ai-highlight-layer{position:absolute;inset:0;pointer-events:none;z-index:11}
.live-ai-highlight-box{position:absolute;border:2.5px solid #7c3aed;border-radius:6px;background:rgba(124,58,237,.14);box-shadow:0 0 0 4px rgba(124,58,237,.22);animation:webPptAiPulse 1.1s ease-in-out infinite}
@keyframes webPptAiPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.65;transform:scale(1.015)}}
.live-ai-toast{position:fixed;right:18px;bottom:44px;z-index:70;display:flex;align-items:center;gap:10px;max-width:min(420px,calc(100vw - 32px));padding:10px 14px;border:1px solid rgba(167,139,250,.45);border-radius:11px;background:#1e1b4b;color:#f5f3ff;font-size:12.5px;box-shadow:0 16px 40px rgba(15,23,42,.36)}
.live-ai-toast[hidden]{display:none}
.live-ai-toast-badge{padding:2px 7px;border-radius:999px;background:#7c3aed;color:#fff;font-size:11px;font-weight:700;flex:0 0 auto}
.live-ai-toast-text{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.live-ai-toast button{border:1px solid rgba(255,255,255,.28);border-radius:7px;background:rgba(255,255,255,.12);color:#fff;padding:4px 9px;font-size:12px;cursor:pointer;flex:0 0 auto}
.live-ai-toast button:hover{background:rgba(255,255,255,.24)}
.slide-item-shell[data-ai-affected="true"] .slide-mini{box-shadow:0 0 0 2.5px #7c3aed,0 5px 14px rgba(124,58,237,.35)}
`;
  doc.head.append(style);
}

/** 构造用于顶栏展示的协作控件 DOM，并在释放时彻底移除。 */
function mountLiveHeaderControls(doc: Document, roomId: string) {
  ensureLiveCollabStyle(doc);
  const bar = doc.createElement('div');
  bar.className = 'live-collab-bar';
  bar.dataset.liveCollabBar = roomId;

  const statusPill = doc.createElement('span');
  statusPill.className = 'live-status-pill';
  statusPill.dataset.state = 'connecting';
  const dot = doc.createElement('span');
  dot.className = 'live-status-dot';
  dot.setAttribute('aria-hidden', 'true');
  const statusLabel = doc.createElement('span');
  setText(statusLabel, '正在连接房间 {room}…', { room: roomId });
  statusPill.append(dot, statusLabel);

  const peersList = doc.createElement('div');
  peersList.className = 'live-peers-list';
  peersList.setAttribute('role', 'list');
  setAttributeText(peersList, 'aria-label', '在线协作者');

  const pinBtn = doc.createElement('button');
  pinBtn.type = 'button';
  pinBtn.className = 'live-action-btn';
  pinBtn.dataset.livePinToggle = '';
  pinBtn.setAttribute('aria-pressed', 'false');
  pinBtn.disabled = true;
  setText(pinBtn, '打点批注');
  setAttributeText(pinBtn, 'title', '在画布上点击任意元素或位置发起精准批注');

  const anchorBtn = doc.createElement('button');
  anchorBtn.type = 'button';
  anchorBtn.className = 'live-action-btn';
  anchorBtn.dataset.liveCopyAnchor = '';
  anchorBtn.disabled = true;
  setText(anchorBtn, '复制锚点');
  setAttributeText(anchorBtn, 'title', '复制当前选区精准锚点');

  bar.append(statusPill, peersList, pinBtn, anchorBtn);

  const identity = doc.querySelector<HTMLElement>('.app-header .document-identity');
  if (identity) {
    identity.append(bar);
  } else {
    doc.querySelector('.app-header')?.append(bar);
  }

  const toast = doc.createElement('aside');
  toast.className = 'live-ai-toast';
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  const toastBadge = doc.createElement('span');
  toastBadge.className = 'live-ai-toast-badge';
  setText(toastBadge, 'AI 助手');
  const toastText = doc.createElement('span');
  toastText.className = 'live-ai-toast-text';
  const toastJump = doc.createElement('button');
  toastJump.type = 'button';
  toastJump.hidden = true;
  setText(toastJump, '跳转查看');
  toast.append(toastBadge, toastText, toastJump);
  doc.body.append(toast);

  return {
    bar,
    statusPill,
    statusLabel,
    peersList,
    pinBtn,
    anchorBtn,
    toast,
    toastText,
    toastJump,
    dispose() {
      bar.remove();
      toast.remove();
    },
  };
}

/**
 * 在已有 EditorApplication 上启动实时协作房间连接与协同绑定。
 * 仅在 URL 显式携带 `?room=...` 时按需动态导入调用；无 `room` 参数时直接返回 null，零副作用。
 */
export function startSiteLiveCollab(
  application: EditorApplication,
  search: string,
  options: {
    readonly signal?: AbortSignal;
    readonly pageOrigin?: string;
    readonly socketFactory?: LiveSocketFactory;
  } = {},
): LiveCollabHandle | null {
  const params = parseLiveRoomParams(search, {
    pageOrigin: options.pageOrigin ?? (typeof location !== 'undefined' ? location.origin : undefined),
  });
  if (!params) return null;

  const page = application.page;
  const notice: SiteNotice = page?.notice ?? (() => {});
  const ui = mountLiveHeaderControls(document, params.roomId);

  let disposed = false;
  let snapshotGeneration = 0;
  let activeBinding: CollaborationBinding | null = null;
  let activePins: ReviewPinsController | null = null;
  let activeDocUnsubscribe: (() => void) | null = null;
  let presenceTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let highlightTimer: ReturnType<typeof setTimeout> | null = null;
  let highlightLayer: HTMLElement | null = null;
  let knownPeers: readonly PeerInfo[] = [];

  const clearDocumentSession = (): void => {
    if (presenceTimer !== null) {
      clearTimeout(presenceTimer);
      presenceTimer = null;
    }
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    highlightLayer?.remove();
    highlightLayer = null;
    activeDocUnsubscribe?.();
    activeDocUnsubscribe = null;
    activePins?.dispose();
    activePins = null;
    activeBinding?.dispose();
    activeBinding = null;
    ui.pinBtn.disabled = true;
    ui.pinBtn.setAttribute('aria-pressed', 'false');
    ui.anchorBtn.disabled = true;
  };

  const getCurrentDoc = (): EditorDocument | null => application.page?.current ?? null;

  const getSelectedElementIds = (doc: EditorDocument): string[] => {
    const sel = doc.session.editor.selection;
    if (sel.kind === 'elements') return [...sel.ids];
    if (sel.kind === 'text' || sel.kind === 'table') return [sel.id];
    return [];
  };

  const copyAnchor = (anchor: string): void => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(anchor)
        .then(() => notice(message('已复制锚点：{anchor}', { anchor }), 'success'))
        .catch(() => notice(message('无法复制锚点，请手动复制：{anchor}', { anchor }), 'error'));
    } else {
      notice(message('无法复制锚点，请手动复制：{anchor}', { anchor }));
    }
  };

  const updateConnectionBadge = (state: LiveConnectionState): void => {
    ui.statusPill.dataset.state = state;
    if (state === 'connected') {
      const count = Math.max(1, knownPeers.length);
      setText(ui.statusLabel, '实时同步中 · {count} 人在线', { count });
    } else if (state === 'connecting') {
      setText(ui.statusLabel, '正在连接房间 {room}…', { room: params.roomId });
    } else if (state === 'reconnecting') {
      setText(ui.statusLabel, '协作重连中…');
    } else if (state === 'closed') {
      setText(ui.statusLabel, '协作连接已断开');
    } else if (state === 'error') {
      setText(ui.statusLabel, '协作连接已断开');
    }
  };

  const renderPeers = (peers: readonly PeerInfo[]): void => {
    knownPeers = peers;
    ui.peersList.replaceChildren();
    for (const peer of peers.slice(0, 6)) {
      const chip = document.createElement('span');
      chip.className = `live-peer-chip${peer.role === 'agent' ? ' is-agent' : ''}`;
      chip.setAttribute('role', 'listitem');
      chip.textContent = peer.role === 'agent' ? `AI · ${peer.name}` : peer.name;
      if (peer.slideId) chip.title = `${peer.name} (${peer.slideId})`;
      ui.peersList.append(chip);
    }
    if (client.state === 'connected') updateConnectionBadge('connected');
  };

  const broadcastPresence = (): void => {
    const doc = getCurrentDoc();
    if (!doc || disposed) return;
    client.sendPresence({
      slideId: doc.view.slideId,
      elementIds: getSelectedElementIds(doc),
    });
  };

  const schedulePresence = (): void => {
    if (presenceTimer !== null) clearTimeout(presenceTimer);
    presenceTimer = setTimeout(() => {
      presenceTimer = null;
      broadcastPresence();
    }, 60);
  };

  const highlightElementsOnCanvas = (elementIds: readonly string[]): void => {
    const doc = getCurrentDoc();
    if (!doc || !elementIds.length) return;
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    highlightLayer?.remove();
    const stage = doc.view.element.querySelector<HTMLElement>('[data-ppt-stage]') ?? doc.view.element;
    const layer = document.createElement('div');
    layer.className = 'live-ai-highlight-layer';
    const slideW = Math.max(1, doc.session.editor.doc.meta.width);
    const slideH = Math.max(1, doc.session.editor.doc.meta.height);

    let count = 0;
    for (const elementId of elementIds) {
      const box = resolveElementBounds(doc.session.editor, elementId);
      if (!box) continue;
      const mark = document.createElement('div');
      mark.className = 'live-ai-highlight-box';
      mark.dataset.aiHighlightEl = elementId;
      mark.style.left = `${(box.x / slideW) * 100}%`;
      mark.style.top = `${(box.y / slideH) * 100}%`;
      mark.style.width = `${Math.max(1, (box.w / slideW) * 100)}%`;
      mark.style.height = `${Math.max(1, (box.h / slideH) * 100)}%`;
      layer.append(mark);
      count++;
    }
    if (!count) return;
    stage.append(layer);
    highlightLayer = layer;
    highlightTimer = setTimeout(() => {
      layer.remove();
      if (highlightLayer === layer) highlightLayer = null;
      highlightTimer = null;
    }, 3600);
  };

  const markAffectedSlides = (slideIds: readonly string[]): void => {
    const slideList = document.querySelector('#slideList');
    if (!slideList) return;
    const marked: HTMLElement[] = [];
    for (const slideId of slideIds) {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(slideId) : slideId.replace(/["\\]/g, '\\$&');
      const node = slideList.querySelector<HTMLElement>(`[data-slide-id="${escaped}"]`);
      if (node) {
        node.dataset.aiAffected = 'true';
        marked.push(node);
      }
    }
    if (marked.length) {
      setTimeout(() => {
        for (const node of marked) delete node.dataset.aiAffected;
      }, 3600);
    }
  };

  const showAiActivity = (payload: LiveRoomAiActivityPayload): void => {
    if (disposed) return;
    markAffectedSlides(payload.affectedSlides);
    const doc = getCurrentDoc();
    const targetSlideId = payload.affectedSlides[0];
    const onDifferentSlide = Boolean(
      doc && targetSlideId && doc.view.slideId !== targetSlideId && doc.session.editor.doc.slides[targetSlideId],
    );

    setMessage(ui.toastText, message('AI 改动：{summary}', { summary: payload.summary }));
    ui.toastJump.hidden = !onDifferentSlide;
    ui.toastJump.onclick = onDifferentSlide
      ? () => {
          application.page?.host.tools?.showSlide(targetSlideId!);
          highlightElementsOnCanvas(payload.affectedElements);
          ui.toast.hidden = true;
        }
      : null;
    ui.toast.hidden = false;

    if (!onDifferentSlide) {
      highlightElementsOnCanvas(payload.affectedElements);
    }

    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      ui.toast.hidden = true;
      toastTimer = null;
    }, 5200);
  };

  const attachCurrentDocument = async (roomId: string, history: readonly CollabMessage[], token: number): Promise<void> => {
    const doc = getCurrentDoc();
    if (!doc || disposed || token !== snapshotGeneration) return;

    const [{ bindCollaboration }, { registerCommentEditing }, { animationPresets }] = await Promise.all([
      import('@web-ppt/collab'),
      import('@web-ppt/edit-core/comments'),
      // 预注册动画扩展：解构引用 animationPresets，防止 edit-core 声明 sideEffects:false 时被 bundler 裁掉顶层注册。
      import('@web-ppt/edit-core/animations'),
    ]);
    registerCommentEditing();
    if (!Array.isArray(animationPresets)) return;
    if (disposed || token !== snapshotGeneration || getCurrentDoc() !== doc) return;

    if (history.length) {
      client.primeHistory(history);
    }

    activeBinding = bindCollaboration(doc.session.editor, {
      documentId: roomId,
      replicaId: client.peerId,
      replicaSlot: client.replicaSlot,
      provider: client,
      onError(error) {
        if (!disposed) {
          notice(message('协作连接失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
        }
      },
    });

    activePins = mountReviewPins({
      session: doc.session,
      view: doc.view,
      defaultAuthor: () => params.displayName,
      writable: () => !doc.session.editor.doc.meta.readonly,
      notice,
      isAgentAuthor: (author) =>
        knownPeers.some((peer) => peer.role === 'agent' && peer.name === author) || /\b(ai|agent|assistant|bot)\b|ai\s*助手/i.test(author),
      onCopyAnchor: copyAnchor,
      onPlacingChange: (placing) => {
        ui.pinBtn.setAttribute('aria-pressed', String(placing));
      },
      onSlideChange: () => {
        highlightLayer?.remove();
        highlightLayer = null;
        schedulePresence();
      },
    });

    activeDocUnsubscribe = doc.session.editor.subscribe(() => {
      schedulePresence();
    });
    doc.onDispose?.(() => {
      if (getCurrentDoc() === doc || activeBinding?.editor === doc.session.editor) {
        clearDocumentSession();
      }
    });

    ui.pinBtn.disabled = doc.session.editor.doc.meta.readonly;
    ui.anchorBtn.disabled = false;
    broadcastPresence();
  };

  const openRoomSnapshot = async (
    snapshotBytes: Uint8Array,
    docIdPrefix: string,
    history: readonly CollabMessage[],
    roomId: string,
  ): Promise<void> => {
    const token = ++snapshotGeneration;
    clearDocumentSession();
    if (!snapshotBytes.byteLength) {
      notice(message('房间尚无演示文稿，等待协作者或 AI 推送…'));
      return;
    }
    const opening = application.opening;
    if (!opening) return;
    await opening.open(snapshotBytes, `${roomId}.pptx`, { idPrefix: docIdPrefix, disableRecovery: true });
    if (disposed || token !== snapshotGeneration) return;
    await attachCurrentDocument(roomId, history, token);
  };

  const client = new WebSocketLiveRoomClient({
    params,
    socketFactory: options.socketFactory,
    callbacks: {
      onStateChange: updateConnectionBadge,
      onPresence: renderPeers,
      onWelcome(payload) {
        void openRoomSnapshot(payload.snapshotBytes, payload.docIdPrefix, payload.history, payload.roomId).catch((error) => {
          if (!disposed) {
            notice(message('协作连接失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
          }
        });
      },
      onSnapshotReplaced(payload) {
        notice(payload.summary ? message('房间快照已更新：{summary}', { summary: payload.summary }) : message('房间快照已更新'), 'success');
        void openRoomSnapshot(payload.snapshotBytes, payload.docIdPrefix, [], payload.roomId).catch((error) => {
          if (!disposed) {
            notice(message('协作连接失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
          }
        });
      },
      onAiActivity: showAiActivity,
      onServerError(error) {
        notice(message('协作连接失败：{detail}', { detail: `${error.code}: ${error.message}` }), 'error');
      },
    },
  });

  ui.pinBtn.addEventListener('click', () => {
    activePins?.togglePlacing();
  });

  ui.anchorBtn.addEventListener('click', () => {
    const doc = getCurrentDoc();
    if (!doc) return;
    const slideIndex = doc.session.editor.doc.slideOrder.indexOf(doc.view.slideId);
    const slideNumber = slideIndex >= 0 ? slideIndex + 1 : 1;
    const selected = getSelectedElementIds(doc);
    const anchor = formatSelectionAnchor(slideNumber, selected[0] ?? null, null);
    copyAnchor(anchor);
  });

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    snapshotGeneration++;
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    clearDocumentSession();
    client.dispose();
    ui.dispose();
  };

  options.signal?.addEventListener('abort', dispose, { once: true });
  client.connect();

  return {
    params,
    client,
    dispose,
  };
}

export interface LiveCollabPluginConfig {
  readonly application: EditorApplication;
  readonly search: string;
  readonly socketFactory?: LiveSocketFactory;
}

declare module 'cordis' {
  interface Context {
    editorLiveCollab?: LiveCollabHandle | null;
  }
}

/** Cordis 插件形态的实时协作接入，负责在插件作用域退出时完整清理连接、绑定与 DOM。 */
export const editorLiveCollabPlugin = {
  name: 'editor-live-collab',
  apply(ctx: Context, config: LiveCollabPluginConfig) {
    ctx.effect(function* () {
      const handle = startSiteLiveCollab(config.application, config.search, {
        socketFactory: config.socketFactory,
      });
      yield () => handle?.dispose();
      yield ctx.provide('editorLiveCollab', handle);
    });
  },
};
