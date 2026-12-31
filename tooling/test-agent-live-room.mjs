/**
 * 实时协同房间服务端、RFC 6455 编解码、Agent Peer、锚点批注闭环与多格式导出集成测试。
 * 启动真实 127.0.0.1 环回服务器，并用真实的 @web-ppt/collab 绑定模拟 2 个浏览器端与 1 个 Agent 端互通。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { bundleNode } from './lib/bundle-node.mjs';
import { measureText, rasterize } from './lib/agent-mcp-runtime.mjs';

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'out/agent-live-room-test');
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

// 通过源码打包被测模块与真实 @web-ppt/collab，避免依赖预先 build 的 dist。
const entryFile = join(outDir, 'entry.mjs');
await writeFile(
  entryFile,
  `export * as core from ${JSON.stringify(join(root, 'packages/core/src/index.ts'))};
export * as edit from ${JSON.stringify(join(root, 'packages/edit-core/src/index.ts'))};
export * as comments from ${JSON.stringify(join(root, 'packages/edit-core/src/comments/index.ts'))};
export * as collab from ${JSON.stringify(join(root, 'packages/collab/src/index.ts'))};
export * as live from ${JSON.stringify(join(root, 'packages/agent-mcp/src/live/index.ts'))};
`,
);

const { core, edit, comments, collab, live } = await bundleNode({
  root,
  entry: entryFile,
  output: join(outDir, 'bundle.mjs'),
});

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function waitFor(predicate, { timeoutMs = 4000, intervalMs = 15, label = '条件' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, intervalMs));
  }
  throw new Error(`等待超时（${timeoutMs}ms）：${label}`);
}

async function loadFixture(name) {
  const filePath = join(root, 'fixtures', name);
  assert(existsSync(filePath), `缺少固件：${name}`);
  return new Uint8Array(await readFile(filePath));
}

/**
 * 模拟浏览器端：使用与 site-live-ui 相同的 Wire Protocol v1 + 真实 @web-ppt/collab bindCollaboration。
 */
async function connectSimulatedBrowserPeer({ wsUrl, roomId, peerId, name, token }) {
  comments.registerCommentEditing();
  const url = new URL(wsUrl);
  url.searchParams.set('room', roomId);
  url.searchParams.set('peer', peerId);
  url.searchParams.set('name', name);
  url.searchParams.set('role', 'human');
  if (token) url.searchParams.set('token', token);

  let resolveWelcome;
  let rejectWelcome;
  const welcomePromise = new Promise((res, rej) => {
    resolveWelcome = res;
    rejectWelcome = rej;
  });

  const aiActivities = [];
  const snapshotEvents = [];
  const errors = [];
  let latestPeers = [];
  let revision = 0;
  let providerListener = null;
  let welcome = null;

  const ws = await live.connectWebSocket(url.toString(), {
    onMessage: (event) => {
      if (event.type !== 'text') return;
      const msg = live.parseServerMessage(event.data);
      if (!welcome && msg.type === 'welcome') {
        welcome = msg;
        latestPeers = [...msg.peers];
        revision = msg.revision;
        resolveWelcome(msg);
        return;
      }
      if (msg.type === 'presence') {
        latestPeers = [...msg.peers];
      } else if (msg.type === 'collab') {
        revision = Math.max(revision, msg.revision);
        providerListener?.(msg.message);
      } else if (msg.type === 'ai-activity') {
        revision = Math.max(revision, msg.revision);
        aiActivities.push(msg);
      } else if (msg.type === 'snapshot-replaced') {
        revision = Math.max(revision, msg.revision);
        snapshotEvents.push(msg);
      } else if (msg.type === 'error') {
        errors.push(msg);
      }
    },
    onError: (err) => {
      if (!welcome) rejectWelcome(err);
      else errors.push(err);
    },
  });

  await welcomePromise;
  const docIdPrefix = welcome.docIdPrefix ?? live.defaultDocIdPrefix(roomId);
  const replicaSlot = welcome.replicaSlot ?? live.defaultReplicaSlot(peerId, 'human');
  let editor = null;
  let binding = null;

  if (welcome.snapshotBase64) {
    const bytes = Buffer.from(welcome.snapshotBase64, 'base64');
    const pres = await core.parse(bytes, { edit: true, keepPackage: true, lazy: false });
    const doc = edit.createDoc(pres, { idPrefix: docIdPrefix });
    editor = new edit.Editor(doc, { origin: `browser:${peerId}` });
    binding = collab.bindCollaboration(editor, {
      documentId: roomId,
      replicaId: peerId,
      replicaSlot,
      provider: {
        send: (message) => {
          ws.sendText(JSON.stringify({ type: 'collab', version: 1, message }));
        },
        subscribe: (listener) => {
          providerListener = listener;
          for (const historic of welcome.history) listener(historic);
          return () => {
            providerListener = null;
          };
        },
      },
      onError: (err) => errors.push(err),
    });
  }

  return {
    peerId,
    welcome,
    docIdPrefix,
    replicaSlot,
    get editor() {
      return editor;
    },
    get doc() {
      return editor?.doc ?? null;
    },
    get peers() {
      return latestPeers;
    },
    get revision() {
      return revision;
    },
    aiActivities,
    snapshotEvents,
    errors,
    sendPresence(update) {
      ws.sendText(JSON.stringify({ type: 'presence-update', version: 1, ...update }));
    },
    close() {
      binding?.dispose();
      if (editor) {
        const doc = editor.doc;
        editor.dispose();
        edit.disposeDoc(doc);
        editor = null;
      }
      ws.close(1000, 'browser-bye');
    },
  };
}

console.log('\n▸ 1. Wire Protocol v1 与锚点批注编解码');

await test('锚点批注编码、解码、CRLF 兼容、step=0 与原生批注回退', async () => {
  const encoded = live.encodePinComment({
    elementId: 'live-demo-e12',
    animationStep: 0,
    status: 'open',
    body: '第 1 行：字号偏小\n第 2 行：建议加粗',
  });
  assert.equal(encoded, '[web-ppt-pin v=1 el=live-demo-e12 step=0 status=open]\n第 1 行：字号偏小\n第 2 行：建议加粗');
  const decoded = live.decodePinComment(encoded);
  assert.deepEqual(decoded, {
    isPin: true,
    version: 1,
    elementId: 'live-demo-e12',
    animationStep: 0,
    status: 'open',
    body: '第 1 行：字号偏小\n第 2 行：建议加粗',
    rawText: encoded,
  });

  // CRLF 与空正文兼容
  const crlf = '[web-ppt-pin v=1 el=none step=none status=resolved]\r\n完成';
  const decodedCrlf = live.decodePinComment(crlf);
  assert.equal(decodedCrlf.isPin, true);
  assert.equal(decodedCrlf.elementId, null);
  assert.equal(decodedCrlf.animationStep, null);
  assert.equal(decodedCrlf.status, 'resolved');
  assert.equal(decodedCrlf.body, '完成');

  const headerOnly = '[web-ppt-pin v=1 el=e1 step=2 status=open]';
  const decodedEmpty = live.decodePinComment(headerOnly);
  assert.equal(decodedEmpty.isPin, true);
  assert.equal(decodedEmpty.elementId, 'e1');
  assert.equal(decodedEmpty.animationStep, 2);
  assert.equal(decodedEmpty.body, '');

  // 原生 PPTX 批注无头部时兼容回退
  const nativeText = '这是 PowerPoint 原生批注';
  const decodedNative = live.decodePinComment(nativeText);
  assert.deepEqual(decodedNative, {
    isPin: false,
    version: 1,
    elementId: null,
    animationStep: null,
    status: 'open',
    body: nativeText,
    rawText: nativeText,
  });

  // 状态切换保留锚点与正文
  const resolved = live.updatePinCommentStatus(encoded, 'resolved');
  assert(resolved.startsWith('[web-ppt-pin v=1 el=live-demo-e12 step=0 status=resolved]\n'));
  assert.equal(live.decodePinComment(resolved).body, decoded.body);

  // 非法参数拦截
  assert.throws(() => live.encodePinComment({ elementId: 'none', body: 'x' }), /invalid-pin|无效/);
  assert.throws(() => live.encodePinComment({ elementId: 'bad id', body: 'x' }), /无效/);
  assert.throws(() => live.encodePinComment({ animationStep: -1, body: 'x' }), /非负整数/);
});

await test('Wire Protocol 客户端/服务端校验与 URL 参数解析', async () => {
  const params = live.parseWsConnectQuery('/ws?room=lesson-01&peer=u1&name=%E7%8E%8B%E8%80%81%E5%B8%88&role=human&token=t1');
  assert.deepEqual(params, {
    roomId: 'lesson-01',
    peerId: 'u1',
    name: '王老师',
    role: 'human',
    token: 't1',
  });
  assert.throws(
    () => live.parseWsConnectQuery('/other?room=a'),
    (err) => err.code === 'not-found',
  );
  assert.throws(
    () => live.parseWsConnectQuery('/ws?room=../evil'),
    (err) => err.code === 'invalid-room',
  );
  assert.throws(
    () => live.parseWsConnectQuery('/ws?room=ok&role=admin'),
    (err) => err.code === 'invalid-role',
  );

  assert.throws(
    () => live.parseClientMessage('{not-json'),
    (err) => err.code === 'invalid-json',
  );
  assert.throws(
    () => live.parseClientMessage(JSON.stringify({ type: 'presence-update', version: 2 })),
    (err) => err.code === 'unsupported-version',
  );
  assert.throws(
    () => live.parseClientMessage(JSON.stringify({ type: 'unknown', version: 1 })),
    (err) => err.code === 'unknown-message-type',
  );
  assert.equal(live.defaultDocIdPrefix('demo'), 'live-demo-');
  assert.equal(live.defaultReplicaSlot('agent-1', 'agent'), 0);
  const slotA = live.defaultReplicaSlot('teacher-a', 'human');
  assert(slotA >= 1 && slotA < live.MAX_REPLICA_SLOTS);
  assert.equal(slotA, live.defaultReplicaSlot('teacher-a', 'human'));
});

console.log('\n▸ 2. RFC 6455 WebSocket 编解码、大帧分块与分片/Ping-Pong');

await test('大帧（>64KB 64 位长度）拆成微小 TCP 分片增量解码完全无损', async () => {
  const payloadText = '教学协同测试-'.repeat(18_000); // > 250 KB UTF-8
  const expectedBytes = Buffer.from(payloadText, 'utf8');
  assert(expectedBytes.length > 65_535, '测试载荷必须超过 64KB 以覆盖 64 位长度分支');

  const maskedFrame = live.encodeWsFrame(expectedBytes, {
    opcode: live.WS_OPCODE_TEXT,
    fin: true,
    masked: true,
  });
  assert.equal(maskedFrame[1] & 0x7f, 127, '超过 65535 字节必须使用 64 位扩展长度标记 127');

  const decoder = new live.WsFrameDecoder({ expectMasked: true });
  const frames = [];
  // 刻意从 1 字节起切碎头部、掩码与大载荷
  const chunkSizes = [1, 2, 3, 5, 7, 13, 1024, 4096, 16384];
  let offset = 0;
  let step = 0;
  while (offset < maskedFrame.length) {
    const size = chunkSizes[step % chunkSizes.length];
    step++;
    frames.push(...decoder.push(maskedFrame.subarray(offset, Math.min(maskedFrame.length, offset + size))));
    offset += size;
  }
  assert.equal(frames.length, 1);
  assert.equal(frames[0].fin, true);
  assert.equal(frames[0].opcode, live.WS_OPCODE_TEXT);
  assert.equal(frames[0].payload.toString('utf8'), payloadText);

  // 中文关闭原因过长时按 UTF-8 字符边界安全截断，不能产出非法 UTF-8
  const closePayload = live.encodeClosePayload(1000, '连接正常关闭原因'.repeat(30));
  assert(closePayload.length <= 125);
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(closePayload.subarray(2)));
});

await test('环回连接分片文本帧 + 中间插入 Ping/Pong 控制帧正确重组', async () => {
  const server = live.createLiveRoomServer({ host: '127.0.0.1', port: 0 });
  const addr = await server.start();
  try {
    const received = [];
    let pongPayload = null;
    const ws = await live.connectWebSocket(`${addr.wsUrl}?room=frag-room&peer=p1&name=Tester&role=human`, {
      onMessage: (event) => {
        if (event.type === 'text') received.push(live.parseServerMessage(event.data));
      },
      onPong: (payload) => {
        pongPayload = payload.toString('utf8');
      },
    });
    await waitFor(() => received.some((m) => m.type === 'welcome'), { label: 'welcome' });

    // 把一条 presence-update JSON 拆成 3 个分片，并在第 1 与第 2 分片之间插入 ping
    const json = JSON.stringify({ type: 'presence-update', version: 1, slideId: 'live-frag-room-s1', animationStep: 3 });
    const bytes = Buffer.from(json, 'utf8');
    const p1 = bytes.subarray(0, 15);
    const p2 = bytes.subarray(15, 40);
    const p3 = bytes.subarray(40);

    ws.sendRawFrame(live.encodeWsFrame(p1, { opcode: live.WS_OPCODE_TEXT, fin: false, masked: true }));
    ws.ping('hb-42');
    ws.sendRawFrame(live.encodeWsFrame(p2, { opcode: live.WS_OPCODE_CONTINUATION, fin: false, masked: true }));
    ws.sendRawFrame(live.encodeWsFrame(p3, { opcode: live.WS_OPCODE_CONTINUATION, fin: true, masked: true }));

    await waitFor(() => pongPayload === 'hb-42', { label: 'pong' });
    await waitFor(() => received.some((m) => m.type === 'presence' && m.peers.some((p) => p.id === 'p1' && p.animationStep === 3)), {
      label: '重组后的 presence 广播',
    });

    // 非法 JSON 客户端消息返回结构化 error 帧且不踢掉合法连接
    ws.sendText('{broken-json');
    await waitFor(() => received.some((m) => m.type === 'error' && m.code === 'invalid-json'), {
      label: 'error 帧返回',
    });
    ws.close(1000, 'done');

    // RFC 6455 违规检查：客户端发未掩码帧必须触发 1002 关闭
    let unmaskedCloseCode = null;
    const badWs = await live.connectWebSocket(`${addr.wsUrl}?room=frag-room&peer=bad-mask&role=human`, {
      onClose: (event) => {
        unmaskedCloseCode = event.code;
      },
    });
    badWs.sendRawFrame(live.encodeWsFrame('unmasked', { opcode: live.WS_OPCODE_TEXT, fin: true, masked: false }));
    await waitFor(() => unmaskedCloseCode !== null, { label: '未掩码帧触发关闭' });
    assert.equal(unmaskedCloseCode, 1002);

    // 超过 maxPayloadBytes 的帧由解码器报 1009
    const smallDecoder = new live.WsFrameDecoder({ expectMasked: true, maxPayloadBytes: 64 });
    const hugeFrame = live.encodeWsFrame(Buffer.alloc(128, 0x41), { opcode: live.WS_OPCODE_BINARY, fin: true, masked: true });
    assert.throws(
      () => smallDecoder.push(hugeFrame),
      (err) => err instanceof live.WsProtocolError && err.closeCode === 1009,
    );
  } finally {
    await server.close();
  }
});

console.log('\n▸ 3. Token 鉴权拒止、HTTP 端点与静态目录托管');

await test('Token 鉴权拦截未授权 WS/HTTP 请求 + 静态目录托管与路径穿越拦截', async () => {
  const staticDir = join(outDir, 'static-site');
  await mkdir(staticDir, { recursive: true });
  await writeFile(join(staticDir, 'index.html'), '<!doctype html><html><body>Web-PPT Live Preview</body></html>');
  await writeFile(join(staticDir, 'app.js'), 'console.log("ok");');
  await writeFile(join(outDir, 'outside-secret.txt'), 'TOP-SECRET');

  const sampleBytes = await loadFixture('sample-agent-mcp.pptx');
  const server = live.createLiveRoomServer({
    host: '127.0.0.1',
    port: 0,
    token: 'room-secret-2026',
    staticDir,
    initialRooms: { 'auth-room': sampleBytes },
  });
  const addr = await server.start();
  try {
    // /health 免鉴权
    const healthRes = await fetch(`${addr.httpUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.deepEqual(health, { ok: true, rooms: 1 });

    // 无 token / 错 token 请求 state 被 401 拒绝
    assert.equal((await fetch(`${addr.httpUrl}/api/rooms/auth-room/state`)).status, 401);
    assert.equal((await fetch(`${addr.httpUrl}/api/rooms/auth-room/state?token=wrong`)).status, 401);

    // Bearer 与 query token 均可通过
    const okStateRes = await fetch(`${addr.httpUrl}/api/rooms/auth-room/state`, {
      headers: { Authorization: 'Bearer room-secret-2026' },
    });
    assert.equal(okStateRes.status, 200);
    const state = await okStateRes.json();
    assert.equal(state.roomId, 'auth-room');
    assert.equal(state.hasSnapshot, true);
    assert.equal(state.snapshotBytes, sampleBytes.byteLength);

    // WebSocket 无 token 与错 token 均被 401 拒绝
    await assert.rejects(
      () => live.connectWebSocket(`${addr.wsUrl}?room=auth-room&peer=bad1&role=human`),
      (err) => err instanceof live.WsHandshakeError && err.statusCode === 401,
    );
    await assert.rejects(
      () => live.connectWebSocket(`${addr.wsUrl}?room=auth-room&peer=bad2&role=human&token=bad-token`),
      (err) => err instanceof live.WsHandshakeError && err.statusCode === 401,
    );

    // 正确 token 可正常连入
    const peer = await live.connectLiveAgentPeer({
      serverUrl: addr.httpUrl,
      roomId: 'auth-room',
      peerId: 'agent-auth',
      name: 'AuthAgent',
      token: 'room-secret-2026',
    });
    assert.equal(peer.roomId, 'auth-room');
    await peer.close();

    // 静态托管：首页、JS、SPA 回退与路径穿越拦截
    const homeRes = await fetch(`${addr.httpUrl}/`);
    assert.equal(homeRes.status, 200);
    assert((await homeRes.text()).includes('Web-PPT Live Preview'));
    const jsRes = await fetch(`${addr.httpUrl}/app.js`);
    assert.equal(jsRes.status, 200);
    assert(jsRes.headers.get('content-type')?.includes('javascript'));
    const spaRes = await fetch(`${addr.httpUrl}/editor/live`);
    assert.equal(spaRes.status, 200);
    assert((await spaRes.text()).includes('Web-PPT Live Preview'));
    const encodedSlashTraversal = await fetch(`${addr.httpUrl}/..%2foutside-secret.txt`);
    assert.equal(encodedSlashTraversal.status, 403);
    const dotTraversal = await fetch(`${addr.httpUrl}/%2e%2e/outside-secret.txt`);
    assert(dotTraversal.status === 403 || dotTraversal.status === 404);
    assert(!(await dotTraversal.text()).includes('TOP-SECRET'));
  } finally {
    await server.close();
  }
});

console.log('\n▸ 4. 大帧 PPTX 快照传输（>64KB）与空房间推稿');

await test('567KB PPTX 快照经 WebSocket welcome 与 replace-snapshot 完整往返', async () => {
  const bigBytes = await loadFixture('sample-metafile.pptx');
  assert(bigBytes.byteLength > 500_000, 'sample-metafile.pptx 应大于 500KB');
  const expectedPres = await core.parse(bigBytes, { lazy: false });
  const expectedSlideCount = expectedPres.slides.length;
  expectedPres.dispose?.();

  const server = live.createLiveRoomServer({
    host: '127.0.0.1',
    port: 0,
    initialRooms: { 'big-deck': bigBytes },
  });
  const addr = await server.start();
  try {
    // 场景 A：房间已有大快照，Agent 连入直接通过 welcome 拿到 >750KB base64 帧
    const agent = await live.connectLiveAgentPeer({
      serverUrl: addr.httpUrl,
      roomId: 'big-deck',
      peerId: 'agent-big',
      name: 'BigDeckAgent',
    });
    assert.equal(agent.requireDoc().slideOrder.length, expectedSlideCount);
    await agent.close();

    // 场景 B：空房间由 Agent pushSnapshot 推送 567KB 快照，浏览器端实时收到 snapshot-replaced
    const watcher = await connectSimulatedBrowserPeer({
      wsUrl: addr.wsUrl,
      roomId: 'empty-deck',
      peerId: 'watcher-1',
      name: '观察者',
    });
    assert.equal(watcher.welcome.snapshotBase64, '');

    const pusher = await live.connectLiveAgentPeer({
      serverUrl: addr.httpUrl,
      roomId: 'empty-deck',
      peerId: 'agent-pusher',
      name: '推稿 Agent',
    });
    await pusher.pushSnapshot(bigBytes, '推送 567KB 课件初稿');

    await waitFor(() => watcher.snapshotEvents.length === 1, { label: '大帧 snapshot-replaced' });
    const receivedBytes = Buffer.from(watcher.snapshotEvents[0].snapshotBase64, 'base64');
    assert.equal(receivedBytes.byteLength, bigBytes.byteLength);
    assert.equal(Buffer.compare(receivedBytes, Buffer.from(bigBytes)), 0);
    assert.equal(watcher.snapshotEvents[0].summary, '推送 567KB 课件初稿');

    await pusher.close();
    watcher.close();
  } finally {
    await server.close();
  }
});

console.log('\n▸ 5. 2 浏览器 Peer（真实 @web-ppt/collab）+ 1 Agent Peer 实时协同与锚点批注闭环');

await test('多人实时补丁同步、选区 presence、锚点批注增/查/回/解决、ai-activity 与落盘恢复', async () => {
  const persistDir = join(outDir, 'persisted-rooms');
  const deckBytes = await loadFixture('sample-editor-comments.pptx');
  const server = live.createLiveRoomServer({
    host: '127.0.0.1',
    port: 0,
    token: 'collab-token',
    persistDir,
    persistIntervalMs: 0,
    flushOnClose: true,
    initialRooms: { 'teach-room': deckBytes },
  });
  const addr = await server.start();

  const browserA = await connectSimulatedBrowserPeer({
    wsUrl: addr.wsUrl,
    roomId: 'teach-room',
    peerId: 'teacher-wang',
    name: '王老师',
    token: 'collab-token',
  });
  const browserB = await connectSimulatedBrowserPeer({
    wsUrl: addr.wsUrl,
    roomId: 'teach-room',
    peerId: 'ta-li',
    name: '李助教',
    token: 'collab-token',
  });
  const agent = await live.connectLiveAgentPeer({
    serverUrl: addr.httpUrl,
    roomId: 'teach-room',
    peerId: 'agent-copilot',
    name: '课件助手',
    token: 'collab-token',
  });

  try {
    // 三个副本拥有相同 docIdPrefix 且互不冲突的 replicaSlot
    assert.equal(browserA.docIdPrefix, 'live-teach-room-');
    assert.equal(browserB.docIdPrefix, 'live-teach-room-');
    assert.equal(agent.docIdPrefix, 'live-teach-room-');
    const slots = new Set([browserA.replicaSlot, browserB.replicaSlot, agent.replicaSlot]);
    assert.equal(slots.size, 3, '三个副本的 replicaSlot 必须互不冲突');
    assert.equal(agent.replicaSlot, 0, 'Agent 优先获得 slot 0');

    await waitFor(() => browserA.peers.length === 3 && browserB.peers.length === 3 && agent.peers.length === 3, {
      label: '3 个成员全部在线',
    });

    const slideId = browserA.doc.slideOrder[0];
    const targetElement = Object.values(browserA.doc.elements).find(
      (record) => record.parent === slideId && record.meta.editable === 'full',
    );
    assert(targetElement, '样本首页应存在可编辑元素');
    const targetElId = targetElement.id;

    // 1) 选区 presence 同步：王老师选中某元素与第 1 步动画
    browserA.sendPresence({ slideId, elementIds: [targetElId], animationStep: 1 });
    await waitFor(
      () => {
        const wangInAgent = agent.getPeer('teacher-wang');
        const wangInB = browserB.peers.find((p) => p.id === 'teacher-wang');
        return (
          wangInAgent?.slideId === slideId
          && wangInAgent.elementIds?.[0] === targetElId
          && wangInAgent.animationStep === 1
          && wangInB?.elementIds?.[0] === targetElId
        );
      },
      { label: 'presence 同步到 Agent 与李助教' },
    );

    // 2) 王老师改元素名并打锚点批注 -> 通过真实 @web-ppt/collab 同步到李助教与 Agent
    browserA.editor.exec({ type: 'SetName', id: targetElId, name: '核心流程图标题' });
    const browserAComments = comments.createCommentEditor(browserA.editor);
    const pinId = browserAComments.add(slideId, {
      id: 'pin-title-pos',
      author: '王老师',
      initials: 'WL',
      date: '2026-12-31T08:00:00.000Z',
      text: live.encodePinComment({
        elementId: targetElId,
        animationStep: 1,
        status: 'open',
        body: '这个标题太靠边，请移到 (135, 95)',
      }),
      x: 150,
      y: 90,
    });

    await waitFor(
      () => {
        const inB = browserB.doc.elements[targetElId]?.ovr.name === '核心流程图标题';
        const inAgent = agent.requireDoc().elements[targetElId]?.ovr.name === '核心流程图标题';
        const openPins = agent.listOpenReviewComments({ elementId: targetElId, animationStep: 1, pinsOnly: true });
        return inB && inAgent && openPins.some((item) => item.id === pinId);
      },
      { label: '浏览器 A 编辑与批注同步到 B 和 Agent' },
    );

    // 校验 Agent 批注查询：兼容原生批注 + 精确过滤锚点批注
    const allComments = agent.listReviewComments();
    assert(
      allComments.some((c) => !c.isPin),
      '样本自带的原生 PPTX 批注应兼容保留为非锚点批注',
    );
    const filtered = agent.listOpenReviewComments({ slideNumber: 1, elementId: targetElId, animationStep: 1, pinsOnly: true });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, pinId);
    assert.equal(filtered[0].body, '这个标题太靠边，请移到 (135, 95)');

    // 3) Agent 执行修改、推送 ai-activity，并在单事务中解决批注 + 附带回复
    const execResult = agent.exec([{ type: 'SetXfrm', id: targetElId, x: 135, y: 95 }], {
      summary: '已按王老师批注将标题移至 (135, 95)',
      animationStep: 1,
      label: '响应批注调整位置',
    });
    assert(execResult.affectedSlides.includes(slideId));
    assert(execResult.affectedElements.includes(targetElId));

    const resolved = agent.resolveReviewComment(
      {
        commentId: pinId,
        reply: {
          id: 'reply-agent-1',
          author: '课件助手',
          initials: 'AI',
          date: '2026-12-31T08:01:00.000Z',
          text: '已调整坐标到 (135, 95)，请查看画布确认。',
        },
      },
      { summary: '已解决王老师的标题位置批注' },
    );
    assert.equal(resolved.comment.status, 'resolved');
    assert.equal(resolved.comment.replies.length, 1);

    // 验证两个真实 @web-ppt/collab 浏览器端均零报错收齐位置改动、批注解决与回复、ai-activity 广播
    await waitFor(
      () => {
        const aEl = edit.effectiveElement(browserA.doc, targetElId);
        const bEl = edit.effectiveElement(browserB.doc, targetElId);
        const aPin = comments.queryComments(browserA.doc, slideId).find((c) => c.id === pinId);
        const bPin = comments.queryComments(browserB.doc, slideId).find((c) => c.id === pinId);
        const bReplies = comments.queryComments(browserB.doc, slideId).filter((c) => c.parentId === pinId);
        return (
          aEl.x === 135
          && aEl.y === 95
          && bEl.x === 135
          && bEl.y === 95
          && aPin
          && live.decodePinComment(aPin.text).status === 'resolved'
          && bPin
          && live.decodePinComment(bPin.text).status === 'resolved'
          && bReplies.length === 1
          && browserA.aiActivities.length >= 2
          && browserB.aiActivities.length >= 2
        );
      },
      { label: 'Agent 修改与批注解决同步回两个浏览器' },
    );

    assert.equal(browserA.errors.length, 0, `browserA 不应有协同错误：${JSON.stringify(browserA.errors)}`);
    assert.equal(browserB.errors.length, 0, `browserB 不应有协同错误：${JSON.stringify(browserB.errors)}`);
    assert.equal(browserA.aiActivities[0].affectedElements[0], targetElId);
    assert.equal(browserA.aiActivities[0].animationStep, 1);

    // 4) 李助教再追评一条回复 -> Agent 实时收到完整线程
    comments.createCommentEditor(browserB.editor).reply(slideId, pinId, {
      id: 'reply-ta-2',
      author: '李助教',
      initials: 'TA',
      date: '2026-12-31T08:02:00.000Z',
      text: '确认看起来对齐很舒服！',
      x: 150,
      y: 90,
    });
    await waitFor(
      () => {
        const item = agent.listReviewComments({ slideId }).find((c) => c.id === pinId);
        return item?.replies.length === 2;
      },
      { label: '李助教回复同步到 Agent' },
    );

    // 5) 后加入的 4 号 Peer 通过 welcome.history 重放收敛到完全一致状态
    const latePeer = await live.connectLiveAgentPeer({
      serverUrl: addr.httpUrl,
      roomId: 'teach-room',
      peerId: 'late-reviewer',
      name: '后加入审阅者',
      token: 'collab-token',
    });
    const lateEl = edit.effectiveElement(latePeer.requireDoc(), targetElId);
    assert.equal(lateEl.x, 135);
    assert.equal(lateEl.y, 95);
    assert.equal(lateEl.name, '核心流程图标题');
    const latePin = latePeer.listReviewComments({ slideId }).find((c) => c.id === pinId);
    assert.equal(latePin?.status, 'resolved');
    assert.equal(latePin?.replies.length, 2);
    await latePeer.close();

    // 6) HTTP 下载物化后的最新 PPTX 并重新解析校验
    const downloadRes = await fetch(`${addr.httpUrl}/api/rooms/teach-room/state?format=pptx&token=collab-token`);
    assert.equal(downloadRes.status, 200);
    const downloadedBytes = new Uint8Array(await downloadRes.arrayBuffer());
    const downloadedPres = await core.parse(downloadedBytes, { lazy: false });
    const savedSlide = downloadedPres.slides[0];
    const savedTitle = savedSlide.elements.find((el) => el.name === '核心流程图标题');
    assert(savedTitle, 'HTTP 物化导出的 PPTX 必须保留最新元素名');
    assert(Math.abs(savedTitle.x - 135) < 0.5 && Math.abs(savedTitle.y - 95) < 0.5, 'HTTP 物化导出的 PPTX 必须保留最新坐标');
    assert(
      savedSlide.comments?.some((c) => c.text.includes('status=resolved')),
      'HTTP 物化导出的 PPTX 必须写入已解决锚点批注',
    );
    assert(
      savedSlide.comments?.some((c) => c.text.includes('确认看起来对齐很舒服！')),
      'HTTP 物化导出的 PPTX 必须写入回复正文',
    );
    downloadedPres.dispose?.();
  } finally {
    await agent.close();
    browserA.close();
    browserB.close();
    await server.close();
  }

  // 7) 验证优雅关闭时自动落盘 persistDir/teach-room.pptx
  const persistedFile = join(persistDir, 'teach-room.pptx');
  assert(existsSync(persistedFile), '关闭服务时必须自动将脏房间快照落盘');
  const persistedPres = await core.parse(new Uint8Array(await readFile(persistedFile)), { lazy: false });
  assert(persistedPres.slides[0].elements.some((el) => el.name === '核心流程图标题'));
  persistedPres.dispose?.();
});

console.log('\n▸ 6. CLI 多格式导出（pptx / svg / png / standalone-html + 展开步骤 EditDoc 兼容）');

await test('导出 pptx、单页/全页 svg、单页/全页 png、standalone-html 并校验内容与缺依赖错误', async () => {
  const notesBytes = await loadFixture('sample-editor-notes.pptx');
  const exportDir = join(outDir, 'exports');

  // 1) pptx 导出
  const pptxPath = join(exportDir, 'deck.pptx');
  const pptxOut = await live.exportDeckFormats(notesBytes, { format: 'pptx', outPath: pptxPath });
  assert.equal(pptxOut.format, 'pptx');
  assert.equal(pptxOut.path, pptxPath);
  assert(pptxOut.bytes.byteLength > 0);
  const reParsed = await core.parse(await readFile(pptxPath), { lazy: false });
  assert.equal(reParsed.slides.length, pptxOut.slideCount);
  reParsed.dispose?.();

  // 2) 缺 measureText 必须显式报错（不静默回退估算）
  await assert.rejects(
    () => live.exportDeckFormats(notesBytes, { format: 'svg', slides: 1 }),
    (err) => err.reason === 'node-measure-required',
  );

  // 3) 单页 SVG 导出
  const singleSvgPath = join(exportDir, 'slide-1.svg');
  const singleSvg = await live.exportDeckFormats(notesBytes, {
    format: 'svg',
    slides: 1,
    measureText,
    outPath: singleSvgPath,
  });
  assert.equal(singleSvg.pages.length, 1);
  assert(singleSvg.pages[0].svg.includes('<svg'));
  assert(!singleSvg.pages[0].svg.includes('<foreignObject'), '独立 SVG 不得包含 foreignObject');
  assert(!singleSvg.pages[0].svg.includes('blob:'), '独立 SVG 不得残留 blob: URL');
  assert.equal((await readFile(singleSvgPath, 'utf8')).length, singleSvg.pages[0].svg.length);

  // 4) 全页 SVG 导出到目录
  const svgDir = join(exportDir, 'all-svg');
  const allSvg = await live.exportDeckFormats(notesBytes, {
    format: 'svg',
    slides: 'all',
    measureText,
    outDir: svgDir,
  });
  assert.equal(allSvg.pages.length, pptxOut.slideCount);
  for (const page of allSvg.pages) {
    assert(page.path && existsSync(page.path));
    assert(!page.svg.includes('<foreignObject'));
  }

  // 5) PNG 缺 rasterize 报错 + 正常单页/全页 PNG 导出
  await assert.rejects(
    () => live.exportDeckFormats(notesBytes, { format: 'png', slides: 1, measureText }),
    (err) => err.reason === 'node-rasterizer-required',
  );
  const pngDir = join(exportDir, 'all-png');
  const allPng = await live.exportDeckFormats(notesBytes, {
    format: 'png',
    slides: [1],
    measureText,
    rasterize,
    scale: 1,
    outDir: pngDir,
  });
  assert.equal(allPng.pages.length, 1);
  const pngBytes = allPng.pages[0].bytes;
  assert.deepEqual([...pngBytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], '必须产出合法 PNG 魔数');
  assert(existsSync(allPng.pages[0].path));

  // 6) standalone-html 导出：含独立原生文字 SVG + 演讲者备注 + 打印样式 + 零外链
  const htmlPath = join(exportDir, 'handout.html');
  const htmlOut = await live.exportDeckFormats(notesBytes, {
    format: 'standalone-html',
    measureText,
    includeNotes: true,
    title: '教学演示讲义 <离线版>',
    outPath: htmlPath,
  });
  assert.equal(htmlOut.format, 'standalone-html');
  assert.equal(htmlOut.pageCount, pptxOut.slideCount);
  assert(htmlOut.html.includes('<!doctype html>'));
  assert(htmlOut.html.includes('教学演示讲义 &lt;离线版&gt;'), '标题必须正确 HTML 转义');
  assert(htmlOut.html.includes('<svg'));
  assert(!htmlOut.html.includes('<foreignObject'), 'standalone-html 必须使用原生 <text> SVG');
  assert(!htmlOut.html.includes('blob:'), 'standalone-html 不得残留 blob: URL');
  assert(htmlOut.html.includes('@media print'), 'standalone-html 必须包含打印样式');
  assert(htmlOut.html.includes('data-slide-notes='), '含备注的课件必须输出备注区块');
  assert(existsSync(htmlPath));
});

await test('兼容接收外部“按步骤展开后的 EditDoc”以及内置 expandSteps 导出', async () => {
  const animBytes = await loadFixture('sample-editor-animations.pptx');
  // (a) 内置 expandSteps 展开有动画的课件
  const expandedHtml = await live.exportDeckFormats(animBytes, {
    format: 'standalone-html',
    expandSteps: true,
    measureText,
    title: '按动画步展开讲义',
  });
  assert(
    expandedHtml.pageCount > expandedHtml.slideCount,
    `动画样本按步展开页数（${expandedHtml.pageCount}）应多于原页数（${expandedHtml.slideCount}）`,
  );

  // (b) 外部先构建“展开步骤后的 EditDoc”（模拟 anim-engine 的 expandSlideAnimationSteps 产出）再喂给 exportDeckFormats
  const pres = await core.parse(animBytes, { edit: true, keepPackage: true, lazy: false });
  const expandedDoc = edit.createDoc(pres, { idPrefix: 'expanded-step-' });
  const editor = new edit.Editor(expandedDoc);
  try {
    const firstSlideId = expandedDoc.slideOrder[0];
    editor.exec({ type: 'SetNotes', id: firstSlideId, text: '[step:0] 初始画面讲解词' });
    editor.exec({ type: 'DuplicateSlide', id: firstSlideId });
    const secondSlideId = expandedDoc.slideOrder[1];
    editor.exec({ type: 'SetNotes', id: secondSlideId, text: '[step:1] 第一步出现讲解词' });

    const outHtml = await live.exportDeckFormats(expandedDoc, {
      format: 'standalone-html',
      measureText,
      includeNotes: true,
      title: '外部展开 EditDoc 讲义',
    });
    assert.equal(outHtml.slideCount, expandedDoc.slideOrder.length);
    assert(outHtml.html.includes('[step:0] 初始画面讲解词'));
    assert(outHtml.html.includes('[step:1] 第一步出现讲解词'));

    // 确认传入外部 EditDoc 时不会被 exportDeckFormats 误释放，调用方仍可继续导出 pptx 与 png
    const outPptx = await live.exportDeckFormats(expandedDoc, { format: 'pptx' });
    assert.equal(outPptx.slideCount, expandedDoc.slideOrder.length);
    const outPng = await live.exportDeckFormats(expandedDoc, {
      format: 'png',
      slides: [1, 2],
      measureText,
      rasterize,
      scale: 1,
    });
    assert.equal(outPng.pages.length, 2);
  } finally {
    editor.dispose();
    edit.disposeDoc(expandedDoc);
  }

  // (c) 含嵌入图片的课件导出 SVG / PNG / standalone-html 时自动把 blob: URL 内联为 data: URI
  const imgBgBytes = await loadFixture('sample-editor-slide-image-background.pptx');
  const imgSvg = await live.exportDeckFormats(imgBgBytes, { format: 'svg', slides: 1, measureText });
  assert(!imgSvg.pages[0].svg.includes('blob:'), '含嵌入图片的导出 SVG 不得残留 blob: URL');
  assert(imgSvg.pages[0].svg.includes('data:image/'), '含嵌入图片的导出 SVG 必须内联 data:image/ URI');
  const imgPng = await live.exportDeckFormats(imgBgBytes, { format: 'png', slides: 1, measureText, rasterize, scale: 1 });
  assert.deepEqual([...imgPng.pages[0].bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

console.log('\n▸ 7. 专项回归（动画扩展物化保真 / standalone-html 批注按页过滤 / close 并发落盘竞态）');

await test('独立进程未手动导入 animations 扩展时，协同动画扩展补丁经物化与多格式导出完整保留', async () => {
  const sampleBytes = await loadFixture('sample-agent-mcp.pptx');
  const server = live.createLiveRoomServer({
    host: '127.0.0.1',
    port: 0,
    initialRooms: { 'anim-sync-room': sampleBytes },
  });
  const addr = await server.start();
  const agent = await live.connectLiveAgentPeer({
    serverUrl: addr.httpUrl,
    roomId: 'anim-sync-room',
    peerId: 'agent-anim',
    name: '动画助手',
  });
  try {
    const doc = agent.requireDoc();
    const slideId = doc.slideOrder[0];
    const targetEl = Object.values(doc.elements).find((rec) => rec.parent === slideId && rec.meta.editable === 'full');
    assert(targetEl, '应存在可编辑目标元素');

    agent.exec(
      [
        {
          type: 'Extension',
          namespace: 'animations',
          scope: 'slide',
          id: slideId,
          payload: [{ target: targetEl.id, preset: 'fadeIn', trigger: 'click', durationMs: 400, delayMs: 0 }],
        },
      ],
      { summary: '为目标元素添加淡入动画' },
    );
    await waitFor(() => server.getRoomState('anim-sync-room', false)?.revision === 1, { label: '服务端收到动画扩展补丁' });

    // 1) 服务端 materializeRoomPptx 与 HTTP 下载必须保留动画（不得为 0）
    const materializedBytes = await server.materializeRoomPptx('anim-sync-room');
    const parsedMat = await core.parse(materializedBytes, { lazy: false });
    assert((parsedMat.slides[0].animations?.length ?? 0) >= 1, 'materializeRoomPptx 必须保留扩展动画');
    parsedMat.dispose?.();

    const httpPptxRes = await fetch(`${addr.httpUrl}/api/rooms/anim-sync-room/state?format=pptx`);
    assert.equal(httpPptxRes.status, 200);
    const parsedHttp = await core.parse(new Uint8Array(await httpPptxRes.arrayBuffer()), { lazy: false });
    assert((parsedHttp.slides[0].animations?.length ?? 0) >= 1, 'HTTP ?format=pptx 必须保留扩展动画');
    parsedHttp.dispose?.();

    // 2) exportDeckFormats 导出 pptx 与 expandSteps standalone-html 必须保留并展开动画
    const exportedPptx = await live.exportDeckFormats(doc, { format: 'pptx' });
    const parsedExp = await core.parse(exportedPptx.bytes, { lazy: false });
    assert((parsedExp.slides[0].animations?.length ?? 0) >= 1, 'exportDeckFormats(pptx) 必须保留扩展动画');
    parsedExp.dispose?.();

    const expandedHtml = await live.exportDeckFormats(doc, {
      format: 'standalone-html',
      expandSteps: true,
      measureText,
    });
    assert(expandedHtml.pageCount > expandedHtml.slideCount, 'exportDeckFormats(expandSteps) 必须按同步后的动画步展开');
  } finally {
    await agent.close();
    await server.close();
  }
});

await test('standalone-html 导出部分页或跳过隐藏页时，批注附录不泄漏未导出页批注', async () => {
  const commentBytes = await loadFixture('sample-editor-comments.pptx');
  const pres = await core.parse(commentBytes, { edit: true, keepPackage: true, lazy: false });
  const doc = edit.createDoc(pres, { idPrefix: 'filter-cmt-' });
  const editor = new edit.Editor(doc);
  try {
    const slide1 = doc.slideOrder[0];
    if (doc.slideOrder.length < 2) {
      editor.exec({ type: 'DuplicateSlide', id: slide1 });
    }
    const slide2 = doc.slideOrder[1];
    live.addPinComment(editor, {
      slideId: slide1,
      author: '审阅者A',
      text: '仅属于第一页的批注',
      id: 'only-slide-1-comment',
    });
    live.addPinComment(editor, {
      slideId: slide2,
      author: '审阅者B',
      text: '仅属于第二页的批注',
      id: 'only-slide-2-comment',
    });

    // 仅导出第 2 页：不得包含第 1 页的批注附录
    const partialHtml = await live.exportDeckFormats(doc, {
      format: 'standalone-html',
      slides: [2],
      showComments: true,
      measureText,
    });
    assert(partialHtml.html.includes('data-comments-slide="2"'), '必须包含已导出第 2 页的批注附录');
    assert(partialHtml.html.includes('仅属于第二页的批注'));
    assert(!partialHtml.html.includes('data-comments-slide="1"'), '不得泄漏未导出第 1 页的批注附录');
    assert(!partialHtml.html.includes('仅属于第一页的批注'));

    // 隐藏第 1 页并开启 skipHidden：同样不得泄漏第 1 页批注
    editor.exec({ type: 'SetHidden', id: slide1, v: true });
    const skipHiddenHtml = await live.exportDeckFormats(doc, {
      format: 'standalone-html',
      slides: 'all',
      skipHidden: true,
      showComments: true,
      measureText,
    });
    assert(skipHiddenHtml.html.includes('data-comments-slide="2"'));
    assert(!skipHiddenHtml.html.includes('data-comments-slide="1"'));
    assert(!skipHiddenHtml.html.includes('仅属于第一页的批注'));
  } finally {
    editor.dispose();
    edit.disposeDoc(doc);
  }
});

await test('close() 与在途 flushDirtyRooms() 并发时等待完成并补刷期间新产生的 dirty 改动', async () => {
  const persistDir = join(outDir, 'persisted-race');
  const sampleBytes = await loadFixture('sample-agent-mcp.pptx');
  const server = live.createLiveRoomServer({
    host: '127.0.0.1',
    port: 0,
    persistDir,
    persistIntervalMs: 0,
    flushOnClose: true,
    initialRooms: { 'race-room': sampleBytes },
  });
  const addr = await server.start();
  const agent = await live.connectLiveAgentPeer({
    serverUrl: addr.httpUrl,
    roomId: 'race-room',
    peerId: 'agent-race',
    name: 'RaceAgent',
  });

  const doc = agent.requireDoc();
  const slideId = doc.slideOrder[0];
  const targetEl = Object.values(doc.elements).find((rec) => rec.parent === slideId && rec.meta.editable === 'full');
  assert(targetEl);

  // 制造第 1 次编辑（revision=1）
  agent.exec([{ type: 'SetName', id: targetEl.id, name: '阶段一标题' }]);
  await waitFor(() => server.getRoomState('race-room', false)?.revision === 1, { label: 'revision=1' });

  // 用确定性闸门暂停第 1 次落盘中的 materializeRoomPptx
  const originalMaterialize = server.materializeRoomPptx.bind(server);
  let materializeCalls = 0;
  let notifyFirstEntered;
  let releaseFirstFlush;
  const firstEntered = new Promise((res) => {
    notifyFirstEntered = res;
  });
  const allowFirstFinish = new Promise((res) => {
    releaseFirstFlush = res;
  });
  server.materializeRoomPptx = async (roomId) => {
    const callIndex = ++materializeCalls;
    const bytes = await originalMaterialize(roomId);
    if (callIndex === 1) {
      notifyFirstEntered();
      await allowFirstFinish;
    }
    return bytes;
  };

  const inFlightFlush = server.flushDirtyRooms();
  await firstEntered;

  // 在第 1 次落盘尚未完成时写入第 2 次编辑（revision=2），随后立刻调用 close()
  agent.exec([{ type: 'SetName', id: targetEl.id, name: '阶段二最终标题' }]);
  await waitFor(() => server.getRoomState('race-room', false)?.revision === 2, { label: 'revision=2' });

  let closeResolved = false;
  const closePromise = server.close().then(() => {
    closeResolved = true;
  });
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(closeResolved, false, '在途落盘完成前 close() 不得提前返回');

  releaseFirstFlush();
  await inFlightFlush;
  await closePromise;
  await agent.close();

  assert(materializeCalls >= 2, 'close() 必须在首轮落盘结束后补刷第二轮 dirty 改动');
  const persistedPath = join(persistDir, 'race-room.pptx');
  assert(existsSync(persistedPath));
  const parsed = await core.parse(new Uint8Array(await readFile(persistedPath)), { lazy: false });
  assert(
    parsed.slides[0].elements.some((el) => el.name === '阶段二最终标题'),
    '最终落盘文件必须包含并发期间产生的新改动（阶段二最终标题）',
  );
  parsed.dispose?.();
});

console.log(`\n✓ live-room 全部 ${passed} 项集成测试通过`);
