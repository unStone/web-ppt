import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;
const MAX_CONTROL_PAYLOAD_BYTES = 125;

export const WS_OPCODE_CONTINUATION = 0x0;
export const WS_OPCODE_TEXT = 0x1;
export const WS_OPCODE_BINARY = 0x2;
export const WS_OPCODE_CLOSE = 0x8;
export const WS_OPCODE_PING = 0x9;
export const WS_OPCODE_PONG = 0xa;

export interface WsFrame {
  readonly fin: boolean;
  readonly opcode: number;
  readonly payload: Buffer;
}

export interface WsMessageEvent {
  readonly type: 'text' | 'binary';
  readonly data: string | Buffer;
}

export interface WsCloseEvent {
  readonly code: number;
  readonly reason: string;
}

export interface WsConnectionOptions {
  /** 服务端连接期望收到客户端掩码帧（true），客户端连接期望收到服务端非掩码帧（false）。 */
  readonly isServer: boolean;
  readonly maxPayloadBytes?: number;
  readonly onMessage?: (event: WsMessageEvent) => void;
  readonly onClose?: (event: WsCloseEvent) => void;
  readonly onError?: (error: Error) => void;
  readonly onPong?: (payload: Buffer) => void;
}

export interface WsClientOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly maxPayloadBytes?: number;
  readonly timeoutMs?: number;
  readonly onMessage?: (event: WsMessageEvent) => void;
  readonly onClose?: (event: WsCloseEvent) => void;
  readonly onError?: (error: Error) => void;
  readonly onPong?: (payload: Buffer) => void;
}

export class WsHandshakeError extends Error {
  constructor(
    readonly statusCode: number,
    readonly responseBody: string,
    message: string,
  ) {
    super(message);
    this.name = 'WsHandshakeError';
  }
}

export class WsProtocolError extends Error {
  constructor(
    readonly closeCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'WsProtocolError';
  }
}

export function computeWebSocketAccept(key: string): string {
  return createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
}

function xorMask(source: Uint8Array, mask: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(source.length);
  for (let i = 0; i < source.length; i++) {
    out[i] = source[i] ^ mask[i & 3];
  }
  return out;
}

/**
 * 编码单条 RFC 6455 帧；自动处理 <126、16 位（<=65535）与 64 位（>65535）大帧长度。
 */
export function encodeWsFrame(
  payload: Uint8Array | string,
  options: {
    readonly opcode?: number;
    readonly fin?: boolean;
    readonly masked?: boolean;
    readonly maskKey?: Uint8Array;
  } = {},
): Buffer {
  const data =
    typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  const opcode = options.opcode ?? (typeof payload === 'string' ? WS_OPCODE_TEXT : WS_OPCODE_BINARY);
  const fin = options.fin ?? true;
  const masked = options.masked ?? false;
  const length = data.length;

  let headerLength = 2;
  if (length >= 126 && length <= 0xffff) headerLength += 2;
  else if (length > 0xffff) headerLength += 8;
  if (masked) headerLength += 4;

  const frame = Buffer.allocUnsafe(headerLength + length);
  frame[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);

  let offset = 2;
  const maskFlag = masked ? 0x80 : 0x00;
  if (length < 126) {
    frame[1] = maskFlag | length;
  } else if (length <= 0xffff) {
    frame[1] = maskFlag | 126;
    frame.writeUInt16BE(length, 2);
    offset = 4;
  } else {
    frame[1] = maskFlag | 127;
    frame.writeBigUInt64BE(BigInt(length), 2);
    offset = 10;
  }

  if (masked) {
    const mask = options.maskKey ?? randomBytes(4);
    if (mask.length !== 4) throw new Error('WebSocket 掩码必须是 4 字节');
    frame[offset] = mask[0];
    frame[offset + 1] = mask[1];
    frame[offset + 2] = mask[2];
    frame[offset + 3] = mask[3];
    offset += 4;
    for (let i = 0; i < length; i++) {
      frame[offset + i] = data[i] ^ mask[i & 3];
    }
  } else {
    data.copy(frame, offset);
  }

  return frame;
}

function truncateUtf8(text: string, maxBytes: number): Buffer {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= maxBytes) return bytes;
  let end = maxBytes;
  // 避免在多字节 UTF-8 字符中间截断，导致关闭帧因非法 UTF-8 被对端按 1007 拒绝。
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end);
}

export function encodeClosePayload(code = 1000, reason = ''): Buffer {
  // 控制帧载荷上限 125 字节，前 2 字节固定为关闭码。
  const truncated = truncateUtf8(reason, MAX_CONTROL_PAYLOAD_BYTES - 2);
  const buffer = Buffer.allocUnsafe(2 + truncated.length);
  buffer.writeUInt16BE(code, 0);
  truncated.copy(buffer, 2);
  return buffer;
}

/**
 * 线性复杂度分块字节队列：避免传输数 MB PPTX 快照时每次 TCP 分片都全量 Buffer.concat 导致 O(N²)。
 */
class ByteQueue {
  private readonly chunks: Buffer[] = [];
  private headOffset = 0;
  private total = 0;

  get length(): number {
    return this.total;
  }

  push(chunk: Buffer): void {
    if (!chunk.length) return;
    this.chunks.push(chunk);
    this.total += chunk.length;
  }

  peekByte(index: number): number {
    let remaining = index;
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      const start = i === 0 ? this.headOffset : 0;
      const available = chunk.length - start;
      if (remaining < available) return chunk[start + remaining];
      remaining -= available;
    }
    throw new RangeError('ByteQueue 越界读取');
  }

  peekBytes(length: number): Buffer {
    if (length === 0) return Buffer.alloc(0);
    if (this.chunks.length > 0) {
      const first = this.chunks[0];
      if (first.length - this.headOffset >= length) {
        return first.subarray(this.headOffset, this.headOffset + length);
      }
    }
    const out = Buffer.allocUnsafe(length);
    let written = 0;
    for (let i = 0; i < this.chunks.length && written < length; i++) {
      const chunk = this.chunks[i];
      const start = i === 0 ? this.headOffset : 0;
      const take = Math.min(chunk.length - start, length - written);
      chunk.copy(out, written, start, start + take);
      written += take;
    }
    return out;
  }

  consume(length: number): Buffer {
    if (length === 0) return Buffer.alloc(0);
    if (length > this.total) throw new RangeError('ByteQueue 消费超出缓冲长度');
    const first = this.chunks[0];
    if (first && first.length - this.headOffset >= length) {
      const slice = first.subarray(this.headOffset, this.headOffset + length);
      this.headOffset += length;
      this.total -= length;
      if (this.headOffset >= first.length) {
        this.chunks.shift();
        this.headOffset = 0;
      }
      return slice;
    }
    const out = Buffer.allocUnsafe(length);
    let written = 0;
    while (written < length) {
      const chunk = this.chunks[0];
      const available = chunk.length - this.headOffset;
      const take = Math.min(available, length - written);
      chunk.copy(out, written, this.headOffset, this.headOffset + take);
      written += take;
      this.headOffset += take;
      this.total -= take;
      if (this.headOffset >= chunk.length) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }
    return out;
  }

  skip(length: number): void {
    if (length === 0) return;
    if (length > this.total) throw new RangeError('ByteQueue 跳过超出缓冲长度');
    let remaining = length;
    while (remaining > 0) {
      const chunk = this.chunks[0];
      const available = chunk.length - this.headOffset;
      if (remaining < available) {
        this.headOffset += remaining;
        this.total -= remaining;
        return;
      }
      remaining -= available;
      this.total -= available;
      this.chunks.shift();
      this.headOffset = 0;
    }
  }
}

/**
 * 增量 RFC 6455 帧解码器：支持跨 TCP 分片、大帧（>64KB）、文本/二进制分片重组以及插入其中的控制帧。
 */
export class WsFrameDecoder {
  private readonly queue = new ByteQueue();
  private readonly maxPayloadBytes: number;
  private readonly expectMasked: boolean;

  constructor(options: { readonly expectMasked: boolean; readonly maxPayloadBytes?: number }) {
    this.expectMasked = options.expectMasked;
    this.maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
  }

  push(chunk: Buffer): WsFrame[] {
    this.queue.push(chunk);
    const frames: WsFrame[] = [];
    for (;;) {
      if (this.queue.length < 2) break;
      const byte0 = this.queue.peekByte(0);
      const byte1 = this.queue.peekByte(1);
      const rsv = byte0 & 0x70;
      if (rsv !== 0) {
        throw new WsProtocolError(1002, '未协商扩展时禁止设置非零 RSV 位');
      }
      const fin = (byte0 & 0x80) !== 0;
      const opcode = byte0 & 0x0f;
      const isControl = (opcode & 0x08) !== 0;
      const validOpcode =
        opcode === WS_OPCODE_CONTINUATION
        || opcode === WS_OPCODE_TEXT
        || opcode === WS_OPCODE_BINARY
        || opcode === WS_OPCODE_CLOSE
        || opcode === WS_OPCODE_PING
        || opcode === WS_OPCODE_PONG;
      if (!validOpcode) {
        throw new WsProtocolError(1002, `未知 WebSocket opcode：0x${opcode.toString(16)}`);
      }
      const masked = (byte1 & 0x80) !== 0;
      if (masked !== this.expectMasked) {
        throw new WsProtocolError(1002, this.expectMasked ? '客户端帧必须携带掩码' : '服务端帧不得携带掩码');
      }
      let payloadLength = byte1 & 0x7f;
      let headerLength = 2;
      if (payloadLength === 126) {
        headerLength = 4;
        if (this.queue.length < headerLength) break;
        const header = this.queue.peekBytes(headerLength);
        payloadLength = header.readUInt16BE(2);
      } else if (payloadLength === 127) {
        headerLength = 10;
        if (this.queue.length < headerLength) break;
        const header = this.queue.peekBytes(headerLength);
        const bigLength = header.readBigUInt64BE(2);
        if (bigLength > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new WsProtocolError(1009, '帧长度超出安全整数范围');
        }
        payloadLength = Number(bigLength);
      }

      if (isControl) {
        if (!fin) throw new WsProtocolError(1002, '控制帧不得分片');
        if (payloadLength > MAX_CONTROL_PAYLOAD_BYTES) {
          throw new WsProtocolError(1002, '控制帧载荷超过 125 字节');
        }
      } else if (payloadLength > this.maxPayloadBytes) {
        throw new WsProtocolError(1009, `帧载荷 ${payloadLength} 超过上限 ${this.maxPayloadBytes}`);
      }

      const maskLength = masked ? 4 : 0;
      const frameLength = headerLength + maskLength + payloadLength;
      if (this.queue.length < frameLength) break;

      this.queue.skip(headerLength);
      const mask = masked ? Buffer.from(this.queue.consume(4)) : null;
      const rawPayload = this.queue.consume(payloadLength);
      const payload = mask ? xorMask(rawPayload, mask) : Buffer.from(rawPayload);
      frames.push({ fin, opcode, payload });
    }
    return frames;
  }
}

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

function isValidWireCloseCode(code: number): boolean {
  if (code >= 3000 && code <= 4999) return true;
  return (
    code === 1000
    || code === 1001
    || code === 1002
    || code === 1003
    || code === 1007
    || code === 1008
    || code === 1009
    || code === 1010
    || code === 1011
  );
}

function decodeUtf8Strict(bytes: Buffer): string {
  try {
    return utf8FatalDecoder.decode(bytes);
  } catch {
    throw new WsProtocolError(1007, '文本帧包含无效 UTF-8 字节');
  }
}

export class WsConnection {
  private readonly socket: Duplex;
  private readonly isServer: boolean;
  private readonly maxPayloadBytes: number;
  private readonly decoder: WsFrameDecoder;
  private state: 'open' | 'closing' | 'closed' = 'open';
  private closeSent = false;
  private closeEmitted = false;

  private fragmentOpcode: number | null = null;
  private fragmentChunks: Buffer[] = [];
  private fragmentBytes = 0;

  private messageHandler?: (event: WsMessageEvent) => void;
  private closeHandler?: (event: WsCloseEvent) => void;
  private errorHandler?: (error: Error) => void;
  private pongHandler?: (payload: Buffer) => void;

  /**
   * 环回网络上 101 响应与首条 welcome 帧常落在同一个 TCP 包（head）里；
   * 若调用方在 connectWebSocket 返回后才绑定 onMessage，必须先暂存消息避免丢包。
   */
  private readonly pendingMessages: WsMessageEvent[] = [];

  constructor(socket: Duplex, options: WsConnectionOptions, initialHead?: Buffer) {
    this.socket = socket;
    this.isServer = options.isServer;
    this.maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
    this.decoder = new WsFrameDecoder({
      expectMasked: options.isServer,
      maxPayloadBytes: this.maxPayloadBytes,
    });
    this.messageHandler = options.onMessage;
    this.closeHandler = options.onClose;
    this.errorHandler = options.onError;
    this.pongHandler = options.onPong;

    if ('setNoDelay' in socket && typeof (socket as { setNoDelay?: (v: boolean) => void }).setNoDelay === 'function') {
      (socket as { setNoDelay: (v: boolean) => void }).setNoDelay(true);
    }

    socket.on('data', (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      this.handleData(buffer);
    });
    socket.on('error', (error: Error) => {
      this.emitError(error);
    });
    socket.on('close', () => {
      this.finishClose(1006, '');
    });
    socket.on('end', () => {
      if (this.state === 'open') {
        this.finishClose(1006, '');
      }
    });

    if (initialHead && initialHead.length > 0) {
      this.handleData(initialHead);
    }
  }

  get readyState(): 'open' | 'closing' | 'closed' {
    return this.state;
  }

  onMessage(handler: (event: WsMessageEvent) => void): void {
    this.messageHandler = handler;
    while (this.pendingMessages.length > 0 && this.messageHandler === handler) {
      const next = this.pendingMessages.shift()!;
      handler(next);
    }
  }

  onClose(handler: (event: WsCloseEvent) => void): void {
    this.closeHandler = handler;
  }

  onError(handler: (error: Error) => void): void {
    this.errorHandler = handler;
  }

  onPong(handler: (payload: Buffer) => void): void {
    this.pongHandler = handler;
  }

  sendText(text: string): void {
    if (this.state !== 'open') return;
    this.writeRaw(encodeWsFrame(text, { opcode: WS_OPCODE_TEXT, fin: true, masked: !this.isServer }));
  }

  sendBinary(bytes: Uint8Array): void {
    if (this.state !== 'open') return;
    this.writeRaw(encodeWsFrame(bytes, { opcode: WS_OPCODE_BINARY, fin: true, masked: !this.isServer }));
  }

  /** 允许测试直接发送分片帧验证重组逻辑。 */
  sendRawFrame(frame: Buffer): void {
    if (this.state !== 'open') return;
    this.writeRaw(frame);
  }

  ping(payload: Uint8Array | string = Buffer.alloc(0)): void {
    if (this.state !== 'open') return;
    const data = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
    if (data.length > MAX_CONTROL_PAYLOAD_BYTES) {
      throw new Error('ping 载荷不得超过 125 字节');
    }
    this.writeRaw(encodeWsFrame(data, { opcode: WS_OPCODE_PING, fin: true, masked: !this.isServer }));
  }

  close(code = 1000, reason = ''): void {
    if (this.state === 'closed') return;
    this.state = 'closing';
    if (!this.closeSent && !this.socket.destroyed) {
      this.closeSent = true;
      const frame = encodeWsFrame(encodeClosePayload(code, reason), {
        opcode: WS_OPCODE_CLOSE,
        fin: true,
        masked: !this.isServer,
      });
      this.writeRaw(frame);
    }
    if (!this.socket.destroyed) {
      this.socket.end();
    }
  }

  terminate(): void {
    this.state = 'closed';
    if (!this.socket.destroyed) this.socket.destroy();
    this.finishClose(1006, '');
  }

  private writeRaw(buffer: Buffer): void {
    if (this.socket.destroyed) return;
    try {
      this.socket.write(buffer);
    } catch (error) {
      this.emitError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private isClosed(): boolean {
    return this.state === 'closed';
  }

  private handleData(chunk: Buffer): void {
    if (this.isClosed()) return;
    let frames: WsFrame[];
    try {
      frames = this.decoder.push(chunk);
    } catch (error) {
      if (error instanceof WsProtocolError) {
        this.failProtocol(error.closeCode, error.message);
        return;
      }
      this.emitError(error instanceof Error ? error : new Error(String(error)));
      this.terminate();
      return;
    }

    for (const frame of frames) {
      if (this.isClosed()) return;
      try {
        this.processFrame(frame);
      } catch (error) {
        if (error instanceof WsProtocolError) {
          this.failProtocol(error.closeCode, error.message);
          return;
        }
        this.emitError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private processFrame(frame: WsFrame): void {
    switch (frame.opcode) {
      case WS_OPCODE_PING: {
        if (this.state === 'open') {
          this.writeRaw(encodeWsFrame(frame.payload, { opcode: WS_OPCODE_PONG, fin: true, masked: !this.isServer }));
        }
        return;
      }
      case WS_OPCODE_PONG: {
        this.pongHandler?.(frame.payload);
        return;
      }
      case WS_OPCODE_CLOSE: {
        let code = 1005;
        let reason = '';
        if (frame.payload.length === 1) {
          throw new WsProtocolError(1002, '关闭帧载荷长度不能为 1');
        }
        if (frame.payload.length >= 2) {
          code = frame.payload.readUInt16BE(0);
          if (!isValidWireCloseCode(code)) {
            throw new WsProtocolError(1002, `非法 WebSocket 关闭码：${code}`);
          }
          reason = decodeUtf8Strict(frame.payload.subarray(2));
        }
        if (!this.closeSent) {
          this.close(code === 1005 ? 1000 : code, reason);
        } else if (!this.socket.destroyed) {
          this.socket.end();
        }
        this.finishClose(code, reason);
        return;
      }
      case WS_OPCODE_TEXT:
      case WS_OPCODE_BINARY: {
        if (this.fragmentOpcode !== null) {
          throw new WsProtocolError(1002, '未完成前一条分片消息前收到新的数据帧');
        }
        if (frame.fin) {
          this.emitDataMessage(frame.opcode, frame.payload);
          return;
        }
        this.fragmentOpcode = frame.opcode;
        this.fragmentChunks = [frame.payload];
        this.fragmentBytes = frame.payload.length;
        return;
      }
      case WS_OPCODE_CONTINUATION: {
        if (this.fragmentOpcode === null) {
          throw new WsProtocolError(1002, '收到孤立的续传帧');
        }
        this.fragmentBytes += frame.payload.length;
        if (this.fragmentBytes > this.maxPayloadBytes) {
          throw new WsProtocolError(1009, `分片重组载荷 ${this.fragmentBytes} 超过上限 ${this.maxPayloadBytes}`);
        }
        this.fragmentChunks.push(frame.payload);
        if (frame.fin) {
          const opcode = this.fragmentOpcode;
          const payload = Buffer.concat(this.fragmentChunks, this.fragmentBytes);
          this.fragmentOpcode = null;
          this.fragmentChunks = [];
          this.fragmentBytes = 0;
          this.emitDataMessage(opcode, payload);
        }
        return;
      }
      default:
        throw new WsProtocolError(1002, `未知 opcode：0x${frame.opcode.toString(16)}`);
    }
  }

  private emitDataMessage(opcode: number, payload: Buffer): void {
    const event: WsMessageEvent =
      opcode === WS_OPCODE_TEXT ? { type: 'text', data: decodeUtf8Strict(payload) } : { type: 'binary', data: payload };
    if (this.messageHandler) {
      this.messageHandler(event);
    } else {
      this.pendingMessages.push(event);
    }
  }

  private failProtocol(code: number, message: string): void {
    this.emitError(new WsProtocolError(code, message));
    this.close(code, message);
    this.finishClose(code, message);
  }

  private emitError(error: Error): void {
    this.errorHandler?.(error);
  }

  private finishClose(code: number, reason: string): void {
    this.state = 'closed';
    this.fragmentOpcode = null;
    this.fragmentChunks = [];
    this.fragmentBytes = 0;
    if (this.closeEmitted) return;
    this.closeEmitted = true;
    this.closeHandler?.({ code, reason });
  }
}

export function rejectHttpUpgrade(socket: Duplex, statusCode: number, statusText: string, body?: string): void {
  if (socket.destroyed) return;
  const payload = body ? Buffer.from(body, 'utf8') : Buffer.alloc(0);
  const headers = [
    `HTTP/1.1 ${statusCode} ${statusText}`,
    'Connection: close',
    ...(payload.length ? ['Content-Type: application/json; charset=utf-8', `Content-Length: ${payload.length}`] : []),
    '',
    '',
  ].join('\r\n');
  socket.write(headers);
  if (payload.length) socket.write(payload);
  socket.end();
}

export function upgradeHttpRequest(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  options: Omit<WsConnectionOptions, 'isServer'> = {},
): WsConnection {
  const upgrade = req.headers.upgrade?.toLowerCase();
  const connection = req.headers.connection?.toLowerCase() ?? '';
  const key = req.headers['sec-websocket-key'];
  const version = req.headers['sec-websocket-version'];
  if (
    req.method !== 'GET'
    || upgrade !== 'websocket'
    || !connection.split(',').some((token) => token.trim() === 'upgrade')
    || typeof key !== 'string'
    || key.trim().length === 0
    || version !== '13'
  ) {
    rejectHttpUpgrade(
      socket,
      400,
      'Bad Request',
      JSON.stringify({ ok: false, code: 'invalid-handshake', message: '无效的 WebSocket 握手请求' }),
    );
    throw new WsHandshakeError(400, '', '无效的 WebSocket 握手请求');
  }
  const accept = computeWebSocketAccept(key.trim());
  const response = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    '',
  ].join('\r\n');
  socket.write(response);
  return new WsConnection(socket, { ...options, isServer: true }, head);
}

/** 轻量 RFC 6455 客户端握手（支持 ws:// 与 wss://，零外部依赖）。 */
export function connectWebSocket(urlString: string, options: WsClientOptions = {}): Promise<WsConnection> {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return Promise.reject(new WsHandshakeError(0, '', `无效的 WebSocket URL：${urlString}`));
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return Promise.reject(new WsHandshakeError(0, '', `仅支持 ws:// 或 wss://，收到：${url.protocol}`));
  }
  const isSecure = url.protocol === 'wss:';
  const key = randomBytes(16).toString('base64');
  const expectedAccept = computeWebSocketAccept(key);
  const requestLib = isSecure ? https : http;
  const port = url.port ? Number(url.port) : isSecure ? 443 : 80;

  return new Promise<WsConnection>((resolve, reject) => {
    let settled = false;
    const finishReject = (error: Error): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const req = requestLib.request({
      hostname: url.hostname,
      port,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        ...options.headers,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });

    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      req.setTimeout(options.timeoutMs, () => {
        req.destroy(new Error(`WebSocket 握手超时（${options.timeoutMs}ms）`));
      });
    }

    req.on('upgrade', (res, socket, head) => {
      if (settled) {
        socket.destroy();
        return;
      }
      const upgradeHeader = res.headers.upgrade?.toLowerCase();
      const acceptHeader = res.headers['sec-websocket-accept'];
      if (upgradeHeader !== 'websocket' || acceptHeader !== expectedAccept) {
        socket.destroy();
        finishReject(new WsHandshakeError(res.statusCode ?? 0, '', '服务端 Sec-WebSocket-Accept 校验失败'));
        return;
      }
      settled = true;
      // 握手超时只约束 HTTP 升级阶段；升级成功后清除底层 socket 超时，避免空闲长连接被误杀。
      socket.setTimeout(0);
      const connection = new WsConnection(
        socket,
        {
          isServer: false,
          maxPayloadBytes: options.maxPayloadBytes,
          onMessage: options.onMessage,
          onClose: options.onClose,
          onError: options.onError,
          onPong: options.onPong,
        },
        head,
      );
      resolve(connection);
    });

    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer | string) => {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      });
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode ?? 0;
        finishReject(new WsHandshakeError(status, body, `WebSocket 握手被拒绝：HTTP ${status}`));
      });
    });

    req.on('error', (error) => {
      finishReject(error);
    });

    req.end();
  });
}
