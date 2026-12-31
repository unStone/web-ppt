import type { CollabMessage, CollabMessageListener, CollabProvider } from '@web-ppt/collab';

/** 房间成员角色：人类协作者或 AI Agent。 */
export type PeerRole = 'human' | 'agent';

/** 与 live-room 严格对齐的在线成员状态。 */
export interface PeerInfo {
  readonly id: string;
  readonly name: string;
  readonly role: PeerRole;
  readonly slideId?: string;
  readonly elementIds?: readonly string[];
  readonly animationStep?: number;
  readonly updatedAt: number;
}

/** 服务端下发的 Wire Protocol v1 JSON 文本帧。 */
export type LiveServerMessage =
  | {
      readonly type: 'welcome';
      readonly version: 1;
      readonly roomId: string;
      readonly peerId: string;
      readonly peers: readonly PeerInfo[];
      readonly snapshotBase64: string;
      readonly revision: number;
      readonly history: readonly CollabMessage[];
      readonly docIdPrefix?: string;
      readonly replicaSlot?: number;
    }
  | {
      readonly type: 'collab';
      readonly version: 1;
      readonly roomId: string;
      readonly from: PeerInfo;
      readonly message: CollabMessage;
      readonly revision: number;
    }
  | {
      readonly type: 'presence';
      readonly version: 1;
      readonly roomId: string;
      readonly peers: readonly PeerInfo[];
    }
  | {
      readonly type: 'ai-activity';
      readonly version: 1;
      readonly roomId: string;
      readonly from: PeerInfo;
      readonly summary: string;
      readonly affectedSlides: readonly string[];
      readonly affectedElements: readonly string[];
      readonly animationStep?: number;
      readonly revision: number;
    }
  | {
      readonly type: 'snapshot-replaced';
      readonly version: 1;
      readonly roomId: string;
      readonly from: PeerInfo;
      readonly snapshotBase64: string;
      readonly revision: number;
      readonly summary?: string;
      readonly docIdPrefix?: string;
    }
  | {
      readonly type: 'error';
      readonly version: 1;
      readonly code: string;
      readonly message: string;
    };

/** 客户端发往服务端的 Wire Protocol v1 JSON 文本帧。 */
export type LiveClientMessage =
  | {
      readonly type: 'collab';
      readonly version: 1;
      readonly message: CollabMessage;
    }
  | {
      readonly type: 'presence-update';
      readonly version: 1;
      readonly slideId?: string;
      readonly elementIds?: readonly string[];
      readonly animationStep?: number;
    };

export type ParseServerMessageResult =
  { readonly ok: true; readonly frame: LiveServerMessage } | { readonly ok: false; readonly reason: string };

/** 从页面 URL 解析出的房间连接参数。 */
export interface LiveRoomConnectionParams {
  readonly roomId: string;
  readonly wsBase: string;
  readonly peerId: string;
  readonly displayName: string;
  readonly token: string;
}

/** 结构化批注图钉状态。 */
export type PinStatus = 'open' | 'resolved';

/** 兼容原生 PPTX 批注的首行结构化锚点元数据。 */
export interface PinAnchor {
  readonly elementId: string | null;
  readonly animationStep: number | null;
  readonly status: PinStatus;
}

export interface ParsedPinComment {
  readonly pinned: boolean;
  readonly anchor: PinAnchor | null;
  readonly body: string;
  readonly raw: string;
}

export type LiveConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed' | 'error';

/** 便于浏览器原生 WebSocket 与 Node 单元测试共用同一套状态机。 */
export interface LiveSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type LiveSocketFactory = (url: string) => LiveSocketLike;

export interface LiveRoomWelcomePayload {
  readonly roomId: string;
  readonly peerId: string;
  readonly peers: readonly PeerInfo[];
  readonly snapshotBytes: Uint8Array;
  readonly revision: number;
  readonly history: readonly CollabMessage[];
  readonly docIdPrefix: string;
  readonly replicaSlot: number;
}

export interface LiveRoomSnapshotReplacedPayload {
  readonly roomId: string;
  readonly from: PeerInfo;
  readonly snapshotBytes: Uint8Array;
  readonly revision: number;
  readonly summary?: string;
  readonly docIdPrefix: string;
}

export interface LiveRoomAiActivityPayload {
  readonly roomId: string;
  readonly from: PeerInfo;
  readonly summary: string;
  readonly affectedSlides: readonly string[];
  readonly affectedElements: readonly string[];
  readonly animationStep?: number;
  readonly revision: number;
}

export interface LiveRoomErrorPayload {
  readonly code: string;
  readonly message: string;
}

export interface LiveRoomClientCallbacks {
  onStateChange?(state: LiveConnectionState): void;
  onWelcome?(payload: LiveRoomWelcomePayload): void;
  onPresence?(peers: readonly PeerInfo[]): void;
  onAiActivity?(payload: LiveRoomAiActivityPayload): void;
  onSnapshotReplaced?(payload: LiveRoomSnapshotReplacedPayload): void;
  onServerError?(error: LiveRoomErrorPayload): void;
}

export interface WebSocketLiveRoomClientOptions {
  readonly params: LiveRoomConnectionParams;
  readonly callbacks?: LiveRoomClientCallbacks;
  readonly socketFactory?: LiveSocketFactory;
  readonly reconnectBaseMs?: number;
  readonly reconnectMaxMs?: number;
  readonly maxReconnectAttempts?: number;
  readonly maxQueuedMessages?: number;
}

const WS_OPEN_STATE = 1;
const FATAL_ERROR_CODES = new Set([
  'AUTH_FAILED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'ROOM_NOT_FOUND',
  'INVALID_ROOM',
  'INVALID_PEER',
  'UNSUPPORTED_VERSION',
]);
const PIN_HEADER_PATTERN = /^\[web-ppt-pin\s+v=1\s+el=([^\s\]]+)\s+step=(none|\d+)\s+status=(open|resolved)\](?:\r?\n([\s\S]*))?$/;
const utf8Encoder = new TextEncoder();

function isFatalErrorCode(code: string): boolean {
  return FATAL_ERROR_CODES.has(code.trim().toUpperCase().replace(/-/g, '_'));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isValidPeerInfo(value: unknown): value is PeerInfo {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || !value.id) return false;
  if (typeof value.name !== 'string') return false;
  if (value.role !== 'human' && value.role !== 'agent') return false;
  if (value.slideId !== undefined && typeof value.slideId !== 'string') return false;
  if (value.elementIds !== undefined && !isStringArray(value.elementIds)) return false;
  if (value.animationStep !== undefined && (typeof value.animationStep !== 'number' || !Number.isFinite(value.animationStep))) return false;
  if (typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt)) return false;
  return true;
}

function isValidCollabEnvelope(value: unknown): value is CollabMessage {
  if (!isRecord(value)) return false;
  return (
    value.version === 1
    && typeof value.documentId === 'string'
    && typeof value.replicaId === 'string'
    && typeof value.sequence === 'number'
    && isRecord(value.stamp)
    && Array.isArray(value.patches)
    && isRecord(value.identity)
    && typeof value.label === 'string'
    && typeof value.time === 'number'
  );
}

/** 32 位 FNV-1a 哈希（按 UTF-8 字节计算），与 live-room 保持同算法，保证中英文 peerId 副本槽位回退一致。 */
export function fnv1a32(input: string): number {
  const bytes = utf8Encoder.encode(input);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** 缺省 replicaSlot 计算：保留 0 给 agent，人类副本映射到 1..4095。 */
export function fallbackReplicaSlot(peerId: string): number {
  return 1 + (fnv1a32(peerId) % 4095);
}

/** 解析房间统一的 EditDoc idPrefix，所有协作端必须一致才能互通补丁与元素 ID。 */
export function resolveDocIdPrefix(roomId: string, welcomePrefix?: string): string {
  const trimmed = welcomePrefix?.trim();
  return trimmed ? trimmed : `live-${roomId}-`;
}

/** 解析房间副本槽位：优先使用服务端 welcome 分配值，避免多端哈希碰撞。 */
export function resolveReplicaSlot(peerId: string, welcomeSlot?: number): number {
  if (typeof welcomeSlot === 'number' && Number.isSafeInteger(welcomeSlot) && welcomeSlot >= 0 && welcomeSlot < 4096) {
    return welcomeSlot;
  }
  return fallbackReplicaSlot(peerId);
}

/** 规范化并校验 WebSocket 基址，拒绝非 ws/wss 协议。 */
export function normalizeWsBase(raw: string | null | undefined, pageOrigin?: string): string | null {
  const candidate = raw?.trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return null;
      const pathname = parsed.pathname.replace(/\/+$/, '').replace(/\/ws$/i, '');
      return `${parsed.protocol}//${parsed.host}${pathname}`;
    } catch {
      return null;
    }
  }
  if (!pageOrigin) return null;
  try {
    const parsed = new URL(pageOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/** 为人类协作者生成默认 peerId；若已有持久化 ID 可由调用方传入覆盖。 */
export function generateHumanPeerId(): string {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `human-${hex}`;
  }
  return `human-${Date.now().toString(36)}`;
}

/**
 * 从 URL 查询串解析实时协作房间参数。
 * 不带 `?room=...` 时返回 null，保证常规编辑器零网络、零模块加载成本。
 */
export function parseLiveRoomParams(
  search: string,
  options: { pageOrigin?: string; defaultName?: string; defaultPeerId?: string } = {},
): LiveRoomConnectionParams | null {
  const query = new URLSearchParams(search);
  const roomId = query.get('room')?.trim();
  if (!roomId) return null;
  const wsBase = normalizeWsBase(query.get('ws'), options.pageOrigin);
  if (!wsBase) return null;
  const peerId = query.get('peer')?.trim() || options.defaultPeerId || generateHumanPeerId();
  const displayName = query.get('name')?.trim() || options.defaultName || '协作者';
  const token = query.get('token') ?? '';
  return { roomId, wsBase, peerId, displayName, token };
}

/** 按 Wire Protocol v1 约定构造房间 WebSocket 连接地址。 */
export function buildLiveRoomWsUrl(params: LiveRoomConnectionParams): string {
  const base = params.wsBase.replace(/\/+$/, '').replace(/\/ws$/i, '');
  const query = new URLSearchParams({
    room: params.roomId,
    peer: params.peerId,
    name: params.displayName,
    role: 'human',
    token: params.token,
  });
  return `${base}/ws?${query.toString()}`;
}

/** 编码客户端发往服务端的 JSON 文本帧。 */
export function encodeClientMessage(frame: LiveClientMessage): string {
  return JSON.stringify(frame);
}

/** 解析并校验服务端发来的 Wire Protocol v1 JSON 文本帧。 */
export function parseServerMessage(raw: string): ParseServerMessageResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'invalid-json' };
  }
  if (!isRecord(parsed)) return { ok: false, reason: 'not-object' };
  if (parsed.version !== 1) return { ok: false, reason: 'unsupported-version' };
  switch (parsed.type) {
    case 'welcome': {
      if (
        typeof parsed.roomId !== 'string'
        || !parsed.roomId
        || typeof parsed.peerId !== 'string'
        || !parsed.peerId
        || !Array.isArray(parsed.peers)
        || !parsed.peers.every(isValidPeerInfo)
        || typeof parsed.snapshotBase64 !== 'string'
        || typeof parsed.revision !== 'number'
        || !Number.isFinite(parsed.revision)
        || !Array.isArray(parsed.history)
        || !parsed.history.every(isValidCollabEnvelope)
      ) {
        return { ok: false, reason: 'invalid-welcome' };
      }
      const docIdPrefix = typeof parsed.docIdPrefix === 'string' ? parsed.docIdPrefix : undefined;
      const replicaSlot =
        typeof parsed.replicaSlot === 'number' && Number.isSafeInteger(parsed.replicaSlot) ? parsed.replicaSlot : undefined;
      return {
        ok: true,
        frame: {
          type: 'welcome',
          version: 1,
          roomId: parsed.roomId,
          peerId: parsed.peerId,
          peers: parsed.peers,
          snapshotBase64: parsed.snapshotBase64,
          revision: parsed.revision,
          history: parsed.history,
          ...(docIdPrefix !== undefined ? { docIdPrefix } : {}),
          ...(replicaSlot !== undefined ? { replicaSlot } : {}),
        },
      };
    }
    case 'collab': {
      if (
        typeof parsed.roomId !== 'string'
        || !parsed.roomId
        || !isValidPeerInfo(parsed.from)
        || !isValidCollabEnvelope(parsed.message)
        || typeof parsed.revision !== 'number'
        || !Number.isFinite(parsed.revision)
      ) {
        return { ok: false, reason: 'invalid-collab' };
      }
      return {
        ok: true,
        frame: {
          type: 'collab',
          version: 1,
          roomId: parsed.roomId,
          from: parsed.from,
          message: parsed.message,
          revision: parsed.revision,
        },
      };
    }
    case 'presence': {
      if (typeof parsed.roomId !== 'string' || !parsed.roomId || !Array.isArray(parsed.peers) || !parsed.peers.every(isValidPeerInfo)) {
        return { ok: false, reason: 'invalid-presence' };
      }
      return {
        ok: true,
        frame: {
          type: 'presence',
          version: 1,
          roomId: parsed.roomId,
          peers: parsed.peers,
        },
      };
    }
    case 'ai-activity': {
      if (
        typeof parsed.roomId !== 'string'
        || !parsed.roomId
        || !isValidPeerInfo(parsed.from)
        || typeof parsed.summary !== 'string'
        || !isStringArray(parsed.affectedSlides)
        || !isStringArray(parsed.affectedElements)
        || typeof parsed.revision !== 'number'
        || !Number.isFinite(parsed.revision)
      ) {
        return { ok: false, reason: 'invalid-ai-activity' };
      }
      if (parsed.animationStep !== undefined && (typeof parsed.animationStep !== 'number' || !Number.isFinite(parsed.animationStep))) {
        return { ok: false, reason: 'invalid-ai-activity' };
      }
      return {
        ok: true,
        frame: {
          type: 'ai-activity',
          version: 1,
          roomId: parsed.roomId,
          from: parsed.from,
          summary: parsed.summary,
          affectedSlides: parsed.affectedSlides,
          affectedElements: parsed.affectedElements,
          ...(parsed.animationStep !== undefined ? { animationStep: parsed.animationStep } : {}),
          revision: parsed.revision,
        },
      };
    }
    case 'snapshot-replaced': {
      if (
        typeof parsed.roomId !== 'string'
        || !parsed.roomId
        || !isValidPeerInfo(parsed.from)
        || typeof parsed.snapshotBase64 !== 'string'
        || typeof parsed.revision !== 'number'
        || !Number.isFinite(parsed.revision)
      ) {
        return { ok: false, reason: 'invalid-snapshot-replaced' };
      }
      const summary = typeof parsed.summary === 'string' ? parsed.summary : undefined;
      const docIdPrefix = typeof parsed.docIdPrefix === 'string' ? parsed.docIdPrefix : undefined;
      return {
        ok: true,
        frame: {
          type: 'snapshot-replaced',
          version: 1,
          roomId: parsed.roomId,
          from: parsed.from,
          snapshotBase64: parsed.snapshotBase64,
          revision: parsed.revision,
          ...(summary !== undefined ? { summary } : {}),
          ...(docIdPrefix !== undefined ? { docIdPrefix } : {}),
        },
      };
    }
    case 'error': {
      if (typeof parsed.code !== 'string' || typeof parsed.message !== 'string') {
        return { ok: false, reason: 'invalid-error' };
      }
      return {
        ok: true,
        frame: {
          type: 'error',
          version: 1,
          code: parsed.code,
          message: parsed.message,
        },
      };
    }
    default:
      return { ok: false, reason: 'unknown-type' };
  }
}

/** 浏览器与 Node 通用的标准 Base64 解码。 */
export function decodeBase64Bytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const BufferCtor = (globalThis as { Buffer?: { from(input: string, encoding: string): Uint8Array } }).Buffer;
  if (BufferCtor) {
    const buf = BufferCtor.from(cleaned, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  throw new Error('当前环境不支持 Base64 解码');
}

/** 浏览器与 Node 通用的标准 Base64 编码。 */
export function encodeBase64Bytes(bytes: Uint8Array): string {
  if (!bytes.length) return '';
  if (typeof globalThis.btoa === 'function') {
    // 分块构造字符串，避免大 PPTX 展开参数触发调用栈溢出。
    const chunks: string[] = [];
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const slice = bytes.subarray(offset, offset + chunkSize);
      chunks.push(String.fromCharCode(...slice));
    }
    return globalThis.btoa(chunks.join(''));
  }
  const BufferCtor = (globalThis as { Buffer?: { from(input: Uint8Array): { toString(encoding: string): string } } }).Buffer;
  if (BufferCtor) {
    return BufferCtor.from(bytes).toString('base64');
  }
  throw new Error('当前环境不支持 Base64 编码');
}

/**
 * 编码带结构化锚点的批注文本（兼容原生 PPTX 批注）：
 * `[web-ppt-pin v=1 el=<elementId|none> step=<n|none> status=<open|resolved>]\n<正文>`
 */
export function encodePinComment(anchor: PinAnchor, body: string): string {
  const safeElement = anchor.elementId?.trim().replace(/[\s\]]+/g, '') || 'none';
  const safeStep =
    typeof anchor.animationStep === 'number' && Number.isInteger(anchor.animationStep) && anchor.animationStep >= 0
      ? String(anchor.animationStep)
      : 'none';
  const safeStatus: PinStatus = anchor.status === 'resolved' ? 'resolved' : 'open';
  const header = `[web-ppt-pin v=1 el=${safeElement} step=${safeStep} status=${safeStatus}]`;
  return `${header}\n${body}`;
}

/**
 * 解码批注文本：识别首行 `[web-ppt-pin v=1 ...]` 锚点头，同时完全兼容普通原生 PPTX 批注。
 */
export function parsePinComment(raw: string): ParsedPinComment {
  const match = PIN_HEADER_PATTERN.exec(raw);
  if (!match) {
    return {
      pinned: false,
      anchor: null,
      body: raw,
      raw,
    };
  }
  const [, elToken, stepToken, statusToken, body = ''] = match;
  return {
    pinned: true,
    anchor: {
      elementId: elToken === 'none' ? null : elToken,
      animationStep: stepToken === 'none' ? null : Number(stepToken),
      status: statusToken === 'resolved' ? 'resolved' : 'open',
    },
    body,
    raw,
  };
}

/** 生成可粘贴给 AI 对话的精准选区锚点字符串，如 `slide:3#el_12` 或 `slide:3#el_12@step:2`。 */
export function formatSelectionAnchor(slideNumber: number, elementId?: string | null, animationStep?: number | null): string {
  const page = Math.max(1, Math.trunc(slideNumber));
  let anchor = `slide:${page}`;
  const cleanId = elementId?.trim();
  if (cleanId) anchor += `#${cleanId}`;
  if (typeof animationStep === 'number' && Number.isInteger(animationStep) && animationStep >= 0) {
    anchor += `@step:${animationStep}`;
  }
  return anchor;
}

/**
 * 基于 WebSocket 的实时协作房间客户端与 CollabProvider 适配层。
 *
 * 保持纯逻辑无 DOM 依赖，既可由浏览器 Cordis 插件驱动，也可在 Node 单测里直接用 Mock Socket 覆盖全部状态机路径。
 */
export class WebSocketLiveRoomClient implements CollabProvider {
  readonly params: LiveRoomConnectionParams;
  private readonly callbacks: LiveRoomClientCallbacks;
  private readonly socketFactory: LiveSocketFactory;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly maxReconnectAttempts: number;
  private readonly maxQueuedMessages: number;

  private connectionState: LiveConnectionState = 'idle';
  private socket: LiveSocketLike | null = null;
  private generation = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private fatalError = false;
  private currentRevision = 0;
  private currentPeers: readonly PeerInfo[] = [];
  private activePeerId: string;
  private activeDocIdPrefix: string;
  private activeReplicaSlot: number;
  private lastPresenceJson = '';

  private readonly collabListeners = new Set<CollabMessageListener>();
  private readonly pendingOutgoing: CollabMessage[] = [];
  private readonly pendingIncoming: CollabMessage[] = [];

  constructor(options: WebSocketLiveRoomClientOptions) {
    this.params = options.params;
    this.callbacks = options.callbacks ?? {};
    this.socketFactory =
      options.socketFactory
      ?? ((url) => {
        const WsCtor = globalThis.WebSocket as unknown as (new (u: string) => LiveSocketLike) | undefined;
        if (!WsCtor) throw new Error('当前环境缺少 WebSocket');
        return new WsCtor(url);
      });
    this.reconnectBaseMs = options.reconnectBaseMs ?? 800;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 12_000;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 8;
    this.maxQueuedMessages = options.maxQueuedMessages ?? 512;
    this.activePeerId = options.params.peerId;
    this.activeDocIdPrefix = resolveDocIdPrefix(options.params.roomId);
    this.activeReplicaSlot = fallbackReplicaSlot(options.params.peerId);
  }

  get state(): LiveConnectionState {
    return this.connectionState;
  }

  get revision(): number {
    return this.currentRevision;
  }

  get peers(): readonly PeerInfo[] {
    return this.currentPeers;
  }

  get peerId(): string {
    return this.activePeerId;
  }

  get docIdPrefix(): string {
    return this.activeDocIdPrefix;
  }

  get replicaSlot(): number {
    return this.activeReplicaSlot;
  }

  get queuedOutgoingCount(): number {
    return this.pendingOutgoing.length;
  }

  private setState(next: LiveConnectionState): void {
    if (this.connectionState === next) return;
    this.connectionState = next;
    this.callbacks.onStateChange?.(next);
  }

  connect(): void {
    if (this.connectionState === 'connecting' || this.connectionState === 'connected') return;
    this.fatalError = false;
    this.clearReconnectTimer();
    this.openSocket(false);
  }

  private openSocket(reconnecting: boolean): void {
    const token = ++this.generation;
    this.setState(reconnecting ? 'reconnecting' : 'connecting');
    let ws: LiveSocketLike;
    try {
      ws = this.socketFactory(buildLiveRoomWsUrl(this.params));
    } catch {
      this.setState('error');
      this.scheduleReconnect(token);
      return;
    }
    this.socket = ws;

    ws.onopen = () => {
      if (token !== this.generation || this.socket !== ws) return;
      this.reconnectAttempt = 0;
      this.setState('connected');
      this.flushOutgoing();
    };

    ws.onmessage = (event) => {
      if (token !== this.generation || this.socket !== ws) return;
      if (typeof event.data !== 'string') return;
      this.handleRawMessage(event.data);
    };

    ws.onerror = () => {
      if (token !== this.generation || this.socket !== ws) return;
      this.setState('error');
    };

    ws.onclose = () => {
      if (token !== this.generation || this.socket !== ws) return;
      this.socket = null;
      this.lastPresenceJson = '';
      if (this.connectionState === 'closed' || this.fatalError) return;
      this.scheduleReconnect(token);
    };
  }

  private scheduleReconnect(token: number): void {
    if (this.connectionState === 'closed' || this.fatalError) return;
    if (this.reconnectAttempt >= this.maxReconnectAttempts) {
      this.setState('error');
      return;
    }
    this.setState('reconnecting');
    const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** this.reconnectAttempt);
    this.reconnectAttempt++;
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (token !== this.generation || this.connectionState === 'closed' || this.fatalError) return;
      this.openSocket(true);
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private handleRawMessage(raw: string): void {
    const parsed = parseServerMessage(raw);
    if (!parsed.ok) return;
    const { frame } = parsed;
    switch (frame.type) {
      case 'welcome': {
        this.currentRevision = frame.revision;
        this.currentPeers = frame.peers;
        this.activePeerId = frame.peerId;
        this.activeDocIdPrefix = resolveDocIdPrefix(frame.roomId, frame.docIdPrefix);
        this.activeReplicaSlot = resolveReplicaSlot(frame.peerId, frame.replicaSlot);
        // 每次 welcome 都带有完整快照 + 对应 history，清空上一轮残余入站缓冲。
        this.pendingIncoming.length = 0;
        const snapshotBytes = decodeBase64Bytes(frame.snapshotBase64);
        this.callbacks.onPresence?.(frame.peers);
        this.callbacks.onWelcome?.({
          roomId: frame.roomId,
          peerId: frame.peerId,
          peers: frame.peers,
          snapshotBytes,
          revision: frame.revision,
          history: frame.history,
          docIdPrefix: this.activeDocIdPrefix,
          replicaSlot: this.activeReplicaSlot,
        });
        break;
      }
      case 'collab': {
        this.currentRevision = Math.max(this.currentRevision, frame.revision);
        this.deliverIncoming(frame.message);
        break;
      }
      case 'presence': {
        this.currentPeers = frame.peers;
        this.callbacks.onPresence?.(frame.peers);
        break;
      }
      case 'ai-activity': {
        this.currentRevision = Math.max(this.currentRevision, frame.revision);
        this.callbacks.onAiActivity?.({
          roomId: frame.roomId,
          from: frame.from,
          summary: frame.summary,
          affectedSlides: frame.affectedSlides,
          affectedElements: frame.affectedElements,
          animationStep: frame.animationStep,
          revision: frame.revision,
        });
        break;
      }
      case 'snapshot-replaced': {
        this.currentRevision = frame.revision;
        this.activeDocIdPrefix = resolveDocIdPrefix(frame.roomId, frame.docIdPrefix ?? this.activeDocIdPrefix);
        // 基准快照已切换，旧快照上下文产生的待发与待收补丁全部作废。
        this.pendingOutgoing.length = 0;
        this.pendingIncoming.length = 0;
        const snapshotBytes = decodeBase64Bytes(frame.snapshotBase64);
        this.callbacks.onSnapshotReplaced?.({
          roomId: frame.roomId,
          from: frame.from,
          snapshotBytes,
          revision: frame.revision,
          summary: frame.summary,
          docIdPrefix: this.activeDocIdPrefix,
        });
        break;
      }
      case 'error': {
        if (isFatalErrorCode(frame.code)) {
          this.fatalError = true;
          this.clearReconnectTimer();
          this.setState('error');
        }
        this.callbacks.onServerError?.({ code: frame.code, message: frame.message });
        break;
      }
    }
  }

  private deliverIncoming(message: CollabMessage): void {
    if (!this.collabListeners.size) {
      // 文档快照正在异步解析挂载时，先按序缓存远端增量补丁，挂载订阅后立即冲刷。
      if (this.pendingIncoming.length < this.maxQueuedMessages) {
        this.pendingIncoming.push(message);
      }
      return;
    }
    for (const listener of this.collabListeners) {
      listener(message);
    }
  }

  private flushOutgoing(): void {
    if (!this.socket || this.socket.readyState !== WS_OPEN_STATE) return;
    while (this.pendingOutgoing.length) {
      const next = this.pendingOutgoing.shift()!;
      this.socket.send(encodeClientMessage({ type: 'collab', version: 1, message: next }));
    }
  }

  /** CollabProvider.send：已连接时立即发送，断线/重连中进入有界待发队列。 */
  send(message: CollabMessage): void {
    if (this.connectionState === 'closed') return;
    if (this.socket && this.socket.readyState === WS_OPEN_STATE) {
      this.socket.send(encodeClientMessage({ type: 'collab', version: 1, message }));
      return;
    }
    if (this.pendingOutgoing.length >= this.maxQueuedMessages) {
      this.pendingOutgoing.shift();
    }
    this.pendingOutgoing.push(message);
  }

  /** CollabProvider.subscribe：注册远端补丁监听者，并冲刷加载期间到达的增量补丁。 */
  subscribe(listener: CollabMessageListener): () => void {
    this.collabListeners.add(listener);
    if (this.pendingIncoming.length) {
      const queued = this.pendingIncoming.splice(0, this.pendingIncoming.length);
      for (const message of queued) {
        if (!this.collabListeners.has(listener)) break;
        listener(message);
      }
    }
    return () => {
      this.collabListeners.delete(listener);
    };
  }

  /** 在 bindCollaboration 订阅前预置 welcome.history，使历史补丁先于加载期到达的实时补丁按序投递。 */
  primeHistory(history: readonly CollabMessage[]): void {
    if (!history.length) return;
    if (this.collabListeners.size) {
      this.replayHistory(history);
      return;
    }
    this.pendingIncoming.unshift(...history);
  }

  /** 将 welcome 附带的 history 按序回放给已绑定的协同会话。 */
  replayHistory(history: readonly CollabMessage[]): void {
    for (const message of history) {
      this.deliverIncoming(message);
    }
  }

  /** 广播当前选中的页面、元素与动画步（自动去重，未连接时安静跳过）。 */
  sendPresence(update: { slideId?: string; elementIds?: readonly string[]; animationStep?: number }): boolean {
    if (!this.socket || this.socket.readyState !== WS_OPEN_STATE) return false;
    const frame: LiveClientMessage = {
      type: 'presence-update',
      version: 1,
      ...(update.slideId !== undefined ? { slideId: update.slideId } : {}),
      ...(update.elementIds !== undefined ? { elementIds: [...update.elementIds] } : {}),
      ...(update.animationStep !== undefined ? { animationStep: update.animationStep } : {}),
    };
    const encoded = encodeClientMessage(frame);
    if (encoded === this.lastPresenceJson) return false;
    this.lastPresenceJson = encoded;
    this.socket.send(encoded);
    return true;
  }

  /** 主动关闭连接并彻底释放定时器与缓冲，进入不可逆 closed 终态。 */
  dispose(): void {
    this.generation++;
    this.clearReconnectTimer();
    this.setState('closed');
    const ws = this.socket;
    this.socket = null;
    this.collabListeners.clear();
    this.pendingOutgoing.length = 0;
    this.pendingIncoming.length = 0;
    this.lastPresenceJson = '';
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close(1000, 'client-disposed');
      } catch {
        /* 已关闭或模拟 socket 抛错时忽略。 */
      }
    }
  }
}
