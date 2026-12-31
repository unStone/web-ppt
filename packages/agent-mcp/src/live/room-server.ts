import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, resolve, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { parse } from '@web-ppt/core';
import { createDoc, disposeDoc, Editor } from '@web-ppt/edit-core';
import { animationPresets } from '@web-ppt/edit-core/animations';
import { registerCommentEditing } from '@web-ppt/edit-core/comments';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import { atomicWrite, localPath } from '../files';
import { attachLiveCollabSync } from './agent-peer';
import {
  defaultDocIdPrefix,
  defaultReplicaSlot,
  isValidRoomId,
  LIVE_PROTOCOL_VERSION,
  MAX_REPLICA_SLOTS,
  parseClientMessage,
  parseWsConnectQuery,
  ProtocolValidationError,
} from './protocol';
import type { ClientMessage, CollabMessage, HealthResponse, PeerInfo, PeerRole, RoomStateResponse, ServerMessage } from './protocol';
import { rejectHttpUpgrade, upgradeHttpRequest } from './ws-codec';
import type { WsConnection } from './ws-codec';

const DEFAULT_MAX_HISTORY = 5000;
const DEFAULT_PERSIST_INTERVAL_MS = 30_000;
const MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024;

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

interface ConnectedPeer {
  info: PeerInfo;
  readonly ws: WsConnection;
  readonly replicaSlot: number;
}

interface RoomRecord {
  readonly roomId: string;
  readonly docIdPrefix: string;
  snapshotBytes: Uint8Array;
  snapshotBase64: string;
  revision: number;
  readonly history: CollabMessage[];
  readonly historyKeys: Set<string>;
  readonly peers: Map<string, ConnectedPeer>;
  readonly allocatedSlots: Map<string, number>;
  updatedAt: number;
  dirty: boolean;
}

export interface LiveRoomServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly token?: string;
  readonly staticDir?: string;
  readonly persistDir?: string;
  readonly persistIntervalMs?: number;
  readonly flushOnClose?: boolean;
  readonly maxPayloadBytes?: number;
  readonly maxHistoryLength?: number;
  readonly allowCreateRoom?: boolean;
  readonly initialRooms?: Readonly<Record<string, Uint8Array>>;
}

export interface LiveRoomServerAddress {
  readonly host: string;
  readonly port: number;
  readonly httpUrl: string;
  readonly wsUrl: string;
}

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** 用固定长度摘要做常量时间比对，避免通过响应时延或长度差异泄露 token。 */
function tokensEqual(expected: string, actual: string | undefined): boolean {
  if (!actual) return false;
  return timingSafeEqual(sha256Digest(expected), sha256Digest(actual));
}

function extractRequestToken(req: IncomingMessage, url: URL): string | undefined {
  const fromQuery = url.searchParams.get('token');
  if (fromQuery) return fromQuery;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  return undefined;
}

function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  });
  res.end(body);
}

export class LiveRoomServer {
  private readonly host: string;
  private readonly requestedPort: number;
  private readonly token?: string;
  private readonly staticRoot?: string;
  private readonly persistRoot?: string;
  private readonly persistIntervalMs: number;
  private readonly flushOnClose: boolean;
  private readonly maxPayloadBytes?: number;
  private readonly maxHistoryLength: number;
  private readonly allowCreateRoom: boolean;

  private readonly rooms = new Map<string, RoomRecord>();
  private readonly server: http.Server;
  private peerSerial = 0;
  private _address: LiveRoomServerAddress | null = null;
  private persistTimer: ReturnType<typeof setInterval> | null = null;
  private persistPromise: Promise<string[]> | null = null;
  private closing = false;

  constructor(options: LiveRoomServerOptions = {}) {
    this.host = options.host ?? '127.0.0.1';
    this.requestedPort = options.port ?? 0;
    this.token = options.token && options.token.length > 0 ? options.token : undefined;
    this.staticRoot = options.staticDir ? resolve(localPath(options.staticDir)) : undefined;
    this.persistRoot = options.persistDir ? resolve(localPath(options.persistDir)) : undefined;
    this.persistIntervalMs = options.persistIntervalMs ?? DEFAULT_PERSIST_INTERVAL_MS;
    this.flushOnClose = options.flushOnClose ?? true;
    this.maxPayloadBytes = options.maxPayloadBytes;
    this.maxHistoryLength = options.maxHistoryLength ?? DEFAULT_MAX_HISTORY;
    this.allowCreateRoom = options.allowCreateRoom ?? true;

    if (options.initialRooms) {
      for (const [roomId, bytes] of Object.entries(options.initialRooms)) {
        this.seedRoom(roomId, bytes);
      }
    }

    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res).catch((error) => {
        if (!res.headersSent) {
          writeJson(res, 500, {
            ok: false,
            code: 'internal-error',
            message: error instanceof Error ? error.message : String(error),
          });
        } else {
          res.end();
        }
      });
    });
    this.server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  get address(): LiveRoomServerAddress | null {
    return this._address;
  }

  async start(): Promise<LiveRoomServerAddress> {
    if (this._address) return this._address;
    await new Promise<void>((resolveListen, rejectListen) => {
      const onError = (error: Error): void => {
        this.server.off('listening', onListening);
        rejectListen(error);
      };
      const onListening = (): void => {
        this.server.off('error', onError);
        resolveListen();
      };
      this.server.once('error', onError);
      this.server.once('listening', onListening);
      this.server.listen(this.requestedPort, this.host);
    });
    const addr = this.server.address() as AddressInfo;
    const displayHost = addr.address.includes(':') ? `[${addr.address}]` : addr.address;
    this._address = {
      host: addr.address,
      port: addr.port,
      httpUrl: `http://${displayHost}:${addr.port}`,
      wsUrl: `ws://${displayHost}:${addr.port}/ws`,
    };
    if (this.persistRoot && this.persistIntervalMs > 0) {
      this.persistTimer = setInterval(() => {
        void this.flushDirtyRooms().catch(() => undefined);
      }, this.persistIntervalMs);
      this.persistTimer.unref();
    }
    return this._address;
  }

  seedRoom(roomId: string, snapshotBytes: Uint8Array): void {
    if (!isValidRoomId(roomId)) {
      throw new ProtocolValidationError('invalid-room', `房间 ID 无效：${roomId}`);
    }
    if (snapshotBytes.length > 0 && !isZipBytes(snapshotBytes)) {
      throw new ProtocolValidationError('invalid-snapshot', '初始快照必须是合法的 .pptx（ZIP）字节');
    }
    const copy = new Uint8Array(snapshotBytes);
    const base64 = copy.length ? Buffer.from(copy.buffer, copy.byteOffset, copy.byteLength).toString('base64') : '';
    const existing = this.rooms.get(roomId);
    if (existing) {
      existing.snapshotBytes = copy;
      existing.snapshotBase64 = base64;
      existing.history.length = 0;
      existing.historyKeys.clear();
      existing.revision++;
      existing.updatedAt = Date.now();
      existing.dirty = false;
      if (existing.peers.size > 0 && base64.length > 0) {
        this.broadcast(existing, {
          type: 'snapshot-replaced',
          version: LIVE_PROTOCOL_VERSION,
          roomId: existing.roomId,
          from: { id: '__server__', name: 'server', role: 'agent', updatedAt: existing.updatedAt },
          snapshotBase64: base64,
          revision: existing.revision,
          summary: 'server-reseeded',
        });
      }
      return;
    }
    this.rooms.set(roomId, {
      roomId,
      docIdPrefix: defaultDocIdPrefix(roomId),
      snapshotBytes: copy,
      snapshotBase64: base64,
      revision: 0,
      history: [],
      historyKeys: new Set(),
      peers: new Map(),
      allocatedSlots: new Map(),
      updatedAt: Date.now(),
      dirty: false,
    });
  }

  async loadRoomFromFile(roomId: string, filePath: string): Promise<void> {
    const bytes = await readFile(localPath(filePath));
    this.seedRoom(roomId, bytes);
  }

  listRooms(): string[] {
    return [...this.rooms.keys()].sort();
  }

  getRoomState(roomId: string, includeSnapshot = true): RoomStateResponse | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    return {
      roomId: room.roomId,
      docIdPrefix: room.docIdPrefix,
      peers: this.listPeers(room),
      revision: room.revision,
      historyCount: room.history.length,
      hasSnapshot: room.snapshotBytes.length > 0,
      snapshotBytes: room.snapshotBytes.byteLength,
      snapshotBase64: includeSnapshot ? room.snapshotBase64 : '',
      updatedAt: room.updatedAt,
    };
  }

  /** 把房间基准快照与全部增量 CollabMessage 历史合成为最新的完整 .pptx 字节。 */
  async materializeRoomPptx(roomId: string): Promise<Uint8Array> {
    const room = this.rooms.get(roomId);
    if (!room || !room.snapshotBytes.length) {
      throw new ProtocolValidationError('room-not-found', `房间 ${roomId} 不存在或尚无快照`);
    }
    if (!room.history.length) {
      return new Uint8Array(room.snapshotBytes);
    }
    registerCommentEditing();
    // 独立服务端进程须显式保留动画扩展注册，避免物化保存时静默丢失 extensions.animations 补丁。
    if (animationPresets.length < 0) throw new Error('动画扩展未就绪');
    const pres = await parse(room.snapshotBytes, { edit: true, keepPackage: true, lazy: false });
    const doc = createDoc(pres, { idPrefix: room.docIdPrefix });
    const editor = new Editor(doc, { origin: 'room-materializer' });
    const sync = attachLiveCollabSync(editor, {
      documentId: room.roomId,
      replicaId: '__room_materializer__',
      replicaSlot: MAX_REPLICA_SLOTS - 1,
    });
    try {
      for (const message of room.history) {
        sync.acceptRemote(message);
      }
      const serialized = await serializeEditDoc(doc);
      if (serialized.package !== doc.package) disposeOpcPackage(serialized.package);
      return serialized.bytes;
    } finally {
      sync.dispose();
      editor.dispose();
      disposeDoc(doc);
    }
  }

  async exportRoomSnapshot(
    roomId: string,
    destPath?: string,
  ): Promise<{ readonly bytes: Uint8Array; readonly path?: string; readonly revision: number }> {
    const room = this.rooms.get(roomId);
    if (!room) throw new ProtocolValidationError('room-not-found', `找不到房间：${roomId}`);
    const bytes = await this.materializeRoomPptx(roomId);
    if (destPath !== undefined) {
      const resolved = localPath(destPath);
      await mkdir(dirname(resolved), { recursive: true });
      await atomicWrite(resolved, bytes);
      return { bytes, path: resolved, revision: room.revision };
    }
    return { bytes, revision: room.revision };
  }

  async flushDirtyRooms(): Promise<string[]> {
    if (!this.persistRoot) return [];
    // 若已有在途落盘任务，循环等待其结束再检查剩余 dirty 房间，防止 close() 竞态漏刷。
    while (this.persistPromise) {
      await this.persistPromise.catch(() => undefined);
    }
    if (![...this.rooms.values()].some((room) => room.dirty && room.snapshotBytes.length > 0)) {
      return [];
    }
    const task = (async (): Promise<string[]> => {
      const written: string[] = [];
      await mkdir(this.persistRoot!, { recursive: true });
      for (const room of this.rooms.values()) {
        if (!room.dirty || !room.snapshotBytes.length) continue;
        const targetRevision = room.revision;
        const bytes = await this.materializeRoomPptx(room.roomId);
        const dest = join(this.persistRoot!, `${room.roomId}.pptx`);
        await atomicWrite(dest, bytes);
        if (room.revision === targetRevision) room.dirty = false;
        written.push(dest);
      }
      return written;
    })();
    this.persistPromise = task;
    try {
      return await task;
    } finally {
      if (this.persistPromise === task) this.persistPromise = null;
    }
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    if (this.persistTimer) {
      clearInterval(this.persistTimer);
      this.persistTimer = null;
    }
    // 先断开客户端防止落盘期间再产生新写入，再等待在途落盘并补刷所有剩余 dirty 房间。
    for (const room of this.rooms.values()) {
      for (const peer of room.peers.values()) {
        peer.ws.close(1001, 'server-shutdown');
      }
      room.peers.clear();
    }
    if (this.persistRoot && this.flushOnClose) {
      await this.flushDirtyRooms().catch(() => undefined);
    } else if (this.persistPromise) {
      await this.persistPromise.catch(() => undefined);
    }
    if (this._address) {
      await new Promise<void>((resolveClose) => {
        this.server.close(() => resolveClose());
        this.server.closeIdleConnections?.();
        this.server.closeAllConnections?.();
      });
      this._address = null;
    }
  }

  private getOrCreateRoom(roomId: string): RoomRecord | null {
    const existing = this.rooms.get(roomId);
    if (existing) return existing;
    if (!this.allowCreateRoom) return null;
    const created: RoomRecord = {
      roomId,
      docIdPrefix: defaultDocIdPrefix(roomId),
      snapshotBytes: new Uint8Array(0),
      snapshotBase64: '',
      revision: 0,
      history: [],
      historyKeys: new Set(),
      peers: new Map(),
      allocatedSlots: new Map(),
      updatedAt: Date.now(),
      dirty: false,
    };
    this.rooms.set(roomId, created);
    return created;
  }

  private allocateReplicaSlot(room: RoomRecord, peerId: string, role: PeerRole): number {
    const existing = room.allocatedSlots.get(peerId);
    if (existing !== undefined) return existing;
    const used = new Set(room.allocatedSlots.values());
    // 预留最大槽位给服务端内部物化器，其余 0..4094 按角色偏好线性探测，确保同房间零冲突。
    const limit = MAX_REPLICA_SLOTS - 1;
    const preferred = defaultReplicaSlot(peerId, role) % limit;
    for (let offset = 0; offset < limit; offset++) {
      const candidate = (preferred + offset) % limit;
      if (!used.has(candidate)) {
        room.allocatedSlots.set(peerId, candidate);
        return candidate;
      }
    }
    throw new ProtocolValidationError('room-full', `房间 ${room.roomId} 副本槽位已耗尽`);
  }

  private listPeers(room: RoomRecord): PeerInfo[] {
    return [...room.peers.values()].map((entry) => ({ ...entry.info }));
  }

  private send(ws: WsConnection, message: ServerMessage): void {
    if (ws.readyState !== 'open') return;
    ws.sendText(JSON.stringify(message));
  }

  private broadcast(room: RoomRecord, message: ServerMessage, excludePeerId?: string): void {
    const encoded = JSON.stringify(message);
    for (const [peerId, peer] of room.peers) {
      if (peerId === excludePeerId) continue;
      if (peer.ws.readyState === 'open') peer.ws.sendText(encoded);
    }
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.closing) {
      rejectHttpUpgrade(socket, 503, 'Service Unavailable', JSON.stringify({ ok: false, code: 'server-closing', message: '服务正在关闭' }));
      return;
    }
    const rawUrl = req.url ?? '/';
    let params: ReturnType<typeof parseWsConnectQuery>;
    try {
      params = parseWsConnectQuery(rawUrl);
    } catch (error) {
      const code = error instanceof ProtocolValidationError ? error.code : 'invalid-request';
      const status = code === 'not-found' ? 404 : 400;
      const statusText = status === 404 ? 'Not Found' : 'Bad Request';
      rejectHttpUpgrade(
        socket,
        status,
        statusText,
        JSON.stringify({ ok: false, code, message: error instanceof Error ? error.message : String(error) }),
      );
      return;
    }

    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const providedToken = params.token ?? extractRequestToken(req, parsedUrl);
    if (this.token && !tokensEqual(this.token, providedToken)) {
      rejectHttpUpgrade(
        socket,
        401,
        'Unauthorized',
        JSON.stringify({ ok: false, code: 'unauthorized', message: '房间访问令牌无效或缺失' }),
      );
      return;
    }

    const room = this.getOrCreateRoom(params.roomId);
    if (!room) {
      rejectHttpUpgrade(
        socket,
        404,
        'Not Found',
        JSON.stringify({ ok: false, code: 'room-not-found', message: `房间不存在：${params.roomId}` }),
      );
      return;
    }

    const peerId = params.peerId ?? `${params.role}-${++this.peerSerial}`;
    const displayName = params.name ?? peerId;

    let replicaSlot: number;
    try {
      replicaSlot = this.allocateReplicaSlot(room, peerId, params.role);
    } catch (error) {
      rejectHttpUpgrade(
        socket,
        409,
        'Conflict',
        JSON.stringify({ ok: false, code: 'room-full', message: error instanceof Error ? error.message : String(error) }),
      );
      return;
    }

    let ws: WsConnection;
    try {
      ws = upgradeHttpRequest(req, socket, head, {
        maxPayloadBytes: this.maxPayloadBytes,
      });
    } catch {
      return;
    }

    // 同一 peerId 重连时关闭旧连接，防止残留死连接继续占在线列表。
    const previous = room.peers.get(peerId);
    if (previous) {
      room.peers.delete(peerId);
      previous.ws.close(4000, 'replaced-by-new-connection');
    }

    const peerEntry: ConnectedPeer = {
      info: {
        id: peerId,
        name: displayName,
        role: params.role,
        updatedAt: Date.now(),
      },
      ws,
      replicaSlot,
    };
    room.peers.set(peerId, peerEntry);

    ws.onMessage((event) => {
      if (event.type !== 'text' || typeof event.data !== 'string') {
        this.send(ws, {
          type: 'error',
          version: LIVE_PROTOCOL_VERSION,
          code: 'binary-not-supported',
          message: 'Wire Protocol v1 仅接受 JSON 文本帧',
        });
        return;
      }
      this.handleClientText(room, peerEntry, event.data);
    });

    ws.onClose(() => {
      if (room.peers.get(peerId) === peerEntry) {
        room.peers.delete(peerId);
        this.broadcast(room, {
          type: 'presence',
          version: LIVE_PROTOCOL_VERSION,
          roomId: room.roomId,
          peers: this.listPeers(room),
        });
      }
    });

    ws.onError(() => {
      /* Socket 异常由 onClose 统一清理在线成员，避免未捕获错误中止服务进程。 */
    });

    this.send(ws, {
      type: 'welcome',
      version: LIVE_PROTOCOL_VERSION,
      roomId: room.roomId,
      peerId,
      peers: this.listPeers(room),
      snapshotBase64: room.snapshotBase64,
      revision: room.revision,
      history: room.history,
      docIdPrefix: room.docIdPrefix,
      replicaSlot,
    });

    this.broadcast(
      room,
      {
        type: 'presence',
        version: LIVE_PROTOCOL_VERSION,
        roomId: room.roomId,
        peers: this.listPeers(room),
      },
      peerId,
    );
  }

  private handleClientText(room: RoomRecord, peer: ConnectedPeer, rawText: string): void {
    if (this.closing) return;
    let parsed: ClientMessage;
    try {
      parsed = parseClientMessage(rawText);
    } catch (error) {
      const code = error instanceof ProtocolValidationError ? error.code : 'invalid-message';
      this.send(peer.ws, {
        type: 'error',
        version: LIVE_PROTOCOL_VERSION,
        code,
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    switch (parsed.type) {
      case 'collab': {
        const collabMsg = parsed.message;
        if (collabMsg.documentId !== room.roomId) {
          this.send(peer.ws, {
            type: 'error',
            version: LIVE_PROTOCOL_VERSION,
            code: 'document-mismatch',
            message: `协同消息 documentId (${collabMsg.documentId}) 与当前房间 (${room.roomId}) 不一致`,
          });
          return;
        }
        const dedupKey = `${collabMsg.replicaId}\0${collabMsg.sequence}`;
        if (room.historyKeys.has(dedupKey)) return;
        if (room.history.length >= this.maxHistoryLength) {
          const dropped = room.history.shift();
          if (dropped) room.historyKeys.delete(`${dropped.replicaId}\0${dropped.sequence}`);
        }
        room.history.push(collabMsg);
        room.historyKeys.add(dedupKey);
        room.revision++;
        room.updatedAt = Date.now();
        room.dirty = true;
        peer.info = { ...peer.info, updatedAt: room.updatedAt };
        this.broadcast(
          room,
          {
            type: 'collab',
            version: LIVE_PROTOCOL_VERSION,
            roomId: room.roomId,
            from: { ...peer.info },
            message: collabMsg,
            revision: room.revision,
          },
          peer.info.id,
        );
        return;
      }

      case 'presence-update': {
        const nextInfo: PeerInfo = {
          id: peer.info.id,
          name: peer.info.name,
          role: peer.info.role,
          ...(parsed.slideId !== undefined ? { slideId: parsed.slideId } : {}),
          ...(parsed.elementIds !== undefined ? { elementIds: [...parsed.elementIds] } : {}),
          ...(parsed.animationStep !== undefined ? { animationStep: parsed.animationStep } : {}),
          updatedAt: Date.now(),
        };
        peer.info = nextInfo;
        this.broadcast(room, {
          type: 'presence',
          version: LIVE_PROTOCOL_VERSION,
          roomId: room.roomId,
          peers: this.listPeers(room),
        });
        return;
      }

      case 'ai-activity': {
        peer.info = { ...peer.info, updatedAt: Date.now() };
        this.broadcast(
          room,
          {
            type: 'ai-activity',
            version: LIVE_PROTOCOL_VERSION,
            roomId: room.roomId,
            from: { ...peer.info },
            summary: parsed.summary,
            affectedSlides: [...parsed.affectedSlides],
            affectedElements: [...parsed.affectedElements],
            ...(parsed.animationStep !== undefined ? { animationStep: parsed.animationStep } : {}),
            revision: room.revision,
          },
          peer.info.id,
        );
        return;
      }

      case 'replace-snapshot': {
        const cleanedBase64 = parsed.snapshotBase64.replace(/\s+/g, '');
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64) || cleanedBase64.length % 4 !== 0) {
          this.send(peer.ws, {
            type: 'error',
            version: LIVE_PROTOCOL_VERSION,
            code: 'invalid-snapshot',
            message: '快照 base64 编码格式无效',
          });
          return;
        }
        const bytes = Buffer.from(cleanedBase64, 'base64');
        if (!bytes.length || bytes.length > MAX_SNAPSHOT_BYTES || !isZipBytes(bytes)) {
          this.send(peer.ws, {
            type: 'error',
            version: LIVE_PROTOCOL_VERSION,
            code: 'invalid-snapshot',
            message: '快照不是合法的 .pptx（ZIP）字节或超出大小限制',
          });
          return;
        }
        room.snapshotBytes = new Uint8Array(bytes);
        room.snapshotBase64 = cleanedBase64;
        room.history.length = 0;
        room.historyKeys.clear();
        room.revision++;
        room.updatedAt = Date.now();
        room.dirty = true;
        peer.info = { ...peer.info, updatedAt: room.updatedAt };
        this.broadcast(
          room,
          {
            type: 'snapshot-replaced',
            version: LIVE_PROTOCOL_VERSION,
            roomId: room.roomId,
            from: { ...peer.info },
            snapshotBase64: room.snapshotBase64,
            revision: room.revision,
            ...(parsed.summary !== undefined ? { summary: parsed.summary } : {}),
          },
          peer.info.id,
        );
        return;
      }
    }
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      });
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      const health: HealthResponse = { ok: true, rooms: this.rooms.size };
      writeJson(res, 200, health);
      return;
    }

    const stateMatch = /^\/api\/rooms\/([^/]+)\/state$/.exec(url.pathname);
    if (stateMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      if (this.token && !tokensEqual(this.token, extractRequestToken(req, url))) {
        writeJson(res, 401, { ok: false, code: 'unauthorized', message: '房间访问令牌无效或缺失' });
        return;
      }
      let roomId: string;
      try {
        roomId = decodeURIComponent(stateMatch[1]);
      } catch {
        writeJson(res, 400, { ok: false, code: 'invalid-room', message: '房间 ID 编码无效' });
        return;
      }
      const room = this.rooms.get(roomId);
      if (!room) {
        writeJson(res, 404, { ok: false, code: 'room-not-found', message: `找不到房间：${roomId}` });
        return;
      }
      const wantsBinary = url.searchParams.get('format') === 'pptx' || url.searchParams.get('download') === '1';
      if (wantsBinary) {
        if (!room.snapshotBytes.length) {
          writeJson(res, 404, { ok: false, code: 'snapshot-empty', message: `房间 ${roomId} 尚无文稿快照` });
          return;
        }
        const bytes = await this.materializeRoomPptx(roomId);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'Content-Length': bytes.byteLength,
          'Content-Disposition': `attachment; filename="${roomId}.pptx"`,
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(req.method === 'HEAD' ? undefined : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        return;
      }
      const includeSnapshot = url.searchParams.get('includeSnapshot') !== '0';
      const materialized = url.searchParams.get('materialized') === '1';
      if (includeSnapshot && materialized && room.snapshotBytes.length > 0 && room.history.length > 0) {
        const bytes = await this.materializeRoomPptx(roomId);
        const state = this.getRoomState(roomId, false)!;
        writeJson(res, 200, {
          ...state,
          snapshotBytes: bytes.byteLength,
          snapshotBase64: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
        });
        return;
      }
      const state = this.getRoomState(roomId, includeSnapshot)!;
      writeJson(res, 200, state);
      return;
    }

    if (this.staticRoot && (req.method === 'GET' || req.method === 'HEAD')) {
      await this.serveStatic(url.pathname, req.method === 'HEAD', res);
      return;
    }

    writeJson(res, 404, { ok: false, code: 'not-found', message: `未找到路径：${url.pathname}` });
  }

  private async serveStatic(pathname: string, headOnly: boolean, res: ServerResponse): Promise<void> {
    if (!this.staticRoot) {
      writeJson(res, 404, { ok: false, code: 'not-found', message: '未启用静态目录托管' });
      return;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      writeJson(res, 400, { ok: false, code: 'invalid-path', message: '请求路径编码无效' });
      return;
    }
    if (decoded.includes('\0')) {
      writeJson(res, 403, { ok: false, code: 'forbidden', message: '非法路径字符' });
      return;
    }
    const relativePath = decoded.replace(/^\/+/, '');
    let candidate = resolve(this.staticRoot, relativePath || 'index.html');
    if (candidate !== this.staticRoot && !candidate.startsWith(`${this.staticRoot}${sep}`)) {
      writeJson(res, 403, { ok: false, code: 'forbidden', message: '禁止越权访问静态目录之外的文件' });
      return;
    }

    const resolveFile = async (filePath: string): Promise<string | null> => {
      try {
        const info = await stat(filePath);
        if (info.isFile()) return filePath;
        if (info.isDirectory()) {
          const indexCandidate = join(filePath, 'index.html');
          const indexInfo = await stat(indexCandidate);
          if (indexInfo.isFile()) return indexCandidate;
        }
      } catch {
        return null;
      }
      return null;
    };

    let target = await resolveFile(candidate);
    if (!target && !extname(decoded) && !decoded.startsWith('/api/') && decoded !== '/ws') {
      candidate = join(this.staticRoot, 'index.html');
      target = await resolveFile(candidate);
    }
    if (!target) {
      writeJson(res, 404, { ok: false, code: 'not-found', message: `静态资源不存在：${pathname}` });
      return;
    }
    const data = await readFile(target);
    const contentType = MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(headOnly ? undefined : data);
  }
}

export function createLiveRoomServer(options?: LiveRoomServerOptions): LiveRoomServer {
  return new LiveRoomServer(options);
}
