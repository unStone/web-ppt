/**
 * 官网实时协作、结构化图钉批注、多流程动画播控与按动画步骤展开导出单元测试。
 * 直接通过 esbuild 将前端源码打包到 Node/jsdom 执行，不依赖外部网络或后端进程。
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import ts from '@typescript/typescript6';
import { installDomEnv } from './lib/dom-env.mjs';

const { window, dom } = installDomEnv();
dom.reconfigure({ url: 'https://web-ppt.test/editor.html?lang=zh-CN' });
for (const name of [
  'location',
  'history',
  'localStorage',
  'navigator',
  'AbortController',
  'DOMException',
  'FormData',
  'MutationObserver',
  'Option',
]) {
  if (window[name] !== undefined) {
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
  }
}
document.documentElement.lang = 'zh-CN';
document.head.innerHTML = '<link rel="canonical" href="https://web-ppt.test/editor.html">';
document.body.innerHTML =
  '<nav id="siteLanguage" data-site-language><a href="?lang=en" data-site-locale="en">English</a><a href="?lang=zh-CN" data-site-locale="zh-CN">中文</a></nav>';
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
  this.dispatchEvent(new window.Event('close'));
};

const root = resolve('.');
const out = resolve(root, 'out/site-live-flow');
mkdirSync(out, { recursive: true });
const paths = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile).config.compilerOptions.paths;
const alias = Object.fromEntries(Object.entries(paths).map(([name, [path]]) => [name, resolve(root, path)]));
const bundlePath = resolve(out, 'bundle.mjs');

await build({
  stdin: {
    contents: `
      export * from './packages/site/src/live-collab-protocol';
      export * from './packages/site/src/present-flow-controls';
      export * from './packages/site/src/export-step-expand';
      export * from './packages/site/src/editor-review-pins';
      export { showDocumentExport } from './packages/site/src/editor-export-tools';
      export { languageReady } from './packages/site/src/i18n/runtime';
      export { createDoc, Editor } from '@web-ppt/edit-core';
      export { createCommentEditor } from '@web-ppt/edit-core/comments';
      export { createAnimationEditor } from '@web-ppt/edit-core/animations';
      export { bindCollaboration } from '@web-ppt/collab';
      export { PresentationState } from '@web-ppt/viewer-core';
    `,
    resolveDir: root,
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: bundlePath,
  alias,
  logLevel: 'error',
});

/** 可控 Mock WebSocket，用于完整覆盖连接、断线重连、缓冲与世代隔离。 */
class MockSocket {
  static instances = [];
  readyState = 0;
  sent = [];
  closed = false;
  closeArgs = null;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;

  constructor(url) {
    this.url = url;
    MockSocket.instances.push(this);
  }

  send(data) {
    this.sent.push(data);
  }

  close(code, reason) {
    this.closed = true;
    this.readyState = 3;
    this.closeArgs = { code, reason };
  }

  emitOpen() {
    this.readyState = 1;
    this.onopen?.({});
  }

  emitMessage(frame) {
    this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) });
  }

  emitClose(code = 1006, reason = 'dropped') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  emitError() {
    this.onerror?.({});
  }
}

function makeRect(id, x, y, w, h) {
  return {
    kind: 'shape',
    id,
    x,
    y,
    w,
    h,
    rot: 0,
    flipH: false,
    flipV: false,
    preset: 'rect',
    fill: null,
    stroke: null,
    text: null,
  };
}

function makeAnimatedPresentation() {
  return {
    width: 960,
    height: 540,
    slides: [
      {
        index: 0,
        elements: [makeRect(10, 40, 40, 200, 60), makeRect(11, 40, 120, 200, 60)],
        notes: '开场简介\n[step:0] 初始画布状态\n[step:1] 出现卡片 A\n强调第一条结论\n[step:2-3] 卡片 B 入场并收起 A',
        animations: [
          { target: 10, kind: 'entrance', effect: 'fade', trigger: 'click', clickGroup: 0, durationMs: 300, delayMs: 0 },
          { target: 11, kind: 'entrance', effect: 'fly', trigger: 'click', clickGroup: 1, durationMs: 300, delayMs: 0 },
          { target: 10, kind: 'exit', effect: 'fade', trigger: 'click', clickGroup: 2, durationMs: 300, delayMs: 0 },
        ],
      },
      {
        index: 1,
        elements: [makeRect(20, 40, 40, 200, 60), makeRect(21, 300, 40, 200, 60)],
        notes: '[step:1] 进页自动出现标题\n[step:2] 点击展开要点',
        animations: [
          { target: 20, kind: 'entrance', effect: 'appear', trigger: 'withPrev', clickGroup: 0, durationMs: 200, delayMs: 0 },
          { target: 21, kind: 'entrance', effect: 'fade', trigger: 'click', clickGroup: 1, durationMs: 300, delayMs: 0 },
        ],
      },
      {
        index: 2,
        hidden: true,
        elements: [makeRect(30, 40, 40, 120, 40)],
        notes: '隐藏页普通备注',
      },
      {
        index: 3,
        elements: [makeRect(40, 40, 40, 120, 40)],
        notes: '普通无步骤标记备注',
      },
    ],
  };
}

let passed = 0;
function check(label, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

try {
  const mod = await import(pathToFileURL(bundlePath).href);
  await mod.languageReady;

  console.log('1. Wire Protocol v1、URL 解析与批注锚点编解码');

  check('无 ?room= 时返回 null，保证默认零成本休眠', () => {
    assert.equal(mod.parseLiveRoomParams('', { pageOrigin: 'https://web-ppt.test' }), null);
    assert.equal(mod.parseLiveRoomParams('?lang=zh-CN&ws=ws://localhost:8787', { pageOrigin: 'https://web-ppt.test' }), null);
    assert.equal(mod.parseLiveRoomParams('?room=   ', { pageOrigin: 'https://web-ppt.test' }), null);
  });

  check('合法房间参数解析、协议校验与 WebSocket URL 构造', () => {
    assert.equal(mod.parseLiveRoomParams('?room=r1&ws=http://evil.example', {}), null);
    assert.equal(mod.parseLiveRoomParams('?room=r1&ws=javascript:alert(1)', {}), null);
    const params = mod.parseLiveRoomParams('?room=demo-room&ws=ws://127.0.0.1:8787/ws/&name=Teacher&token=tok123&peer=human-1');
    assert.ok(params);
    assert.equal(params.roomId, 'demo-room');
    assert.equal(params.wsBase, 'ws://127.0.0.1:8787');
    assert.equal(params.displayName, 'Teacher');
    assert.equal(params.token, 'tok123');
    assert.equal(params.peerId, 'human-1');
    const wsUrl = mod.buildLiveRoomWsUrl(params);
    assert.equal(wsUrl, 'ws://127.0.0.1:8787/ws?room=demo-room&peer=human-1&name=Teacher&role=human&token=tok123');

    const inferred = mod.parseLiveRoomParams('?room=r2', { pageOrigin: 'https://ppt.example.com', defaultPeerId: 'human-auto' });
    assert.equal(inferred?.wsBase, 'wss://ppt.example.com');
    assert.equal(inferred?.peerId, 'human-auto');
  });

  check('FNV-1a replicaSlot 与 docIdPrefix 约定与 live-room 完全对齐（含中文 UTF-8 字节哈希）', () => {
    assert.equal(mod.fnv1a32('王老师'), 4137453151, '中文 peerId 必须按 UTF-8 字节与 live-room 哈希完全一致');
    const slotA = mod.fallbackReplicaSlot('human-abc');
    const slotB = mod.fallbackReplicaSlot('human-abc');
    assert.equal(slotA, slotB);
    assert.ok(slotA >= 1 && slotA <= 4095, '缺省人类 slot 必须避开 0（保留给 agent）');
    assert.equal(mod.resolveReplicaSlot('human-abc', 0), 0);
    assert.equal(mod.resolveReplicaSlot('human-abc', 42), 42);
    assert.equal(mod.resolveReplicaSlot('human-abc', 4096), slotA);
    assert.equal(mod.resolveDocIdPrefix('room-7'), 'live-room-7-');
    assert.equal(mod.resolveDocIdPrefix('room-7', 'custom-prefix-'), 'custom-prefix-');
  });

  check('批注结构化锚点 [web-ppt-pin v=1 ...] 编解码与原生 PPTX 批注兼容', () => {
    const encoded = mod.encodePinComment({ elementId: 'live-r1-e4', animationStep: 2, status: 'open' }, '这里字号调大一点\n并左对齐');
    assert.equal(encoded, '[web-ppt-pin v=1 el=live-r1-e4 step=2 status=open]\n这里字号调大一点\n并左对齐');
    const parsed = mod.parsePinComment(encoded);
    assert.equal(parsed.pinned, true);
    assert.deepEqual(parsed.anchor, { elementId: 'live-r1-e4', animationStep: 2, status: 'open' });
    assert.equal(parsed.body, '这里字号调大一点\n并左对齐');

    // 兼容 CRLF、none 与空正文
    const crlf = mod.parsePinComment('[web-ppt-pin v=1 el=none step=none status=resolved]\r\n');
    assert.equal(crlf.pinned, true);
    assert.deepEqual(crlf.anchor, { elementId: null, animationStep: null, status: 'resolved' });
    assert.equal(crlf.body, '');

    const headerOnly = mod.parsePinComment('[web-ppt-pin v=1 el=el_9 step=0 status=open]');
    assert.equal(headerOnly.pinned, true);
    assert.deepEqual(headerOnly.anchor, { elementId: 'el_9', animationStep: 0, status: 'open' });
    assert.equal(headerOnly.body, '');

    // 普通原生 PPTX 批注保持完整兼容
    const native = mod.parsePinComment('普通原生 PowerPoint 批注正文');
    assert.equal(native.pinned, false);
    assert.equal(native.anchor, null);
    assert.equal(native.body, '普通原生 PowerPoint 批注正文');

    // 精准选区锚点字符串
    assert.equal(mod.formatSelectionAnchor(3), 'slide:3');
    assert.equal(mod.formatSelectionAnchor(3, 'el_12'), 'slide:3#el_12');
    assert.equal(mod.formatSelectionAnchor(3, 'el_12', 2), 'slide:3#el_12@step:2');
  });

  check('服务端 Wire Protocol v1 全消息解析与异常帧拦截', () => {
    assert.deepEqual(mod.parseServerMessage('{broken'), { ok: false, reason: 'invalid-json' });
    assert.deepEqual(mod.parseServerMessage(JSON.stringify({ type: 'welcome', version: 2 })), {
      ok: false,
      reason: 'unsupported-version',
    });
    assert.deepEqual(mod.parseServerMessage(JSON.stringify({ type: 'unknown', version: 1 })), {
      ok: false,
      reason: 'unknown-type',
    });

    const agentPeerInfo = { id: 'agent-1', name: 'AI Agent', role: 'agent', updatedAt: 100 };
    const ai = mod.parseServerMessage(
      JSON.stringify({
        type: 'ai-activity',
        version: 1,
        roomId: 'r1',
        from: agentPeerInfo,
        summary: '重排第 2 页流程图动画',
        affectedSlides: ['live-r1-s2'],
        affectedElements: ['live-r1-e5'],
        animationStep: 1,
        revision: 7,
      }),
    );
    assert.equal(ai.ok, true);
    assert.equal(ai.frame.type, 'ai-activity');
    assert.deepEqual(ai.frame.from, agentPeerInfo);
    assert.equal(ai.frame.animationStep, 1);

    // 非 PeerInfo 字符串 from 必须被严格拒绝
    assert.deepEqual(
      mod.parseServerMessage(
        JSON.stringify({
          type: 'ai-activity',
          version: 1,
          roomId: 'r1',
          from: 'agent-1',
          summary: 'bad',
          affectedSlides: [],
          affectedElements: [],
          revision: 1,
        }),
      ),
      { ok: false, reason: 'invalid-ai-activity' },
    );

    // Base64 大数据分块编解码 round-trip（70KB）
    const big = new Uint8Array(70_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
    const roundtrip = mod.decodeBase64Bytes(mod.encodeBase64Bytes(big));
    assert.equal(roundtrip.length, big.length);
    assert.equal(roundtrip[0], big[0]);
    assert.equal(roundtrip[69_999], big[69_999]);
  });

  console.log('2. WebSocketLiveRoomClient 状态机 + @web-ppt/collab 双向协同与批注互通');

  await (async () => {
    MockSocket.instances.length = 0;
    const states = [];
    const welcomes = [];
    const presences = [];
    const activities = [];
    const replaced = [];
    const serverErrors = [];

    const params = mod.parseLiveRoomParams('?room=room-live&ws=ws://127.0.0.1:8787&name=Alice&peer=human-alice&token=t1');
    const client = new mod.WebSocketLiveRoomClient({
      params,
      socketFactory: (url) => new MockSocket(url),
      reconnectBaseMs: 15,
      reconnectMaxMs: 30,
      maxReconnectAttempts: 3,
      callbacks: {
        onStateChange: (s) => states.push(s),
        onWelcome: (w) => welcomes.push(w),
        onPresence: (p) => presences.push(p),
        onAiActivity: (a) => activities.push(a),
        onSnapshotReplaced: (r) => replaced.push(r),
        onServerError: (e) => serverErrors.push(e),
      },
    });

    // 建两个同前缀 EditDoc（模拟浏览器端与 Agent 端）
    const basePres = makeAnimatedPresentation();
    const docIdPrefix = 'live-room-live-';
    const humanEditor = new mod.Editor(mod.createDoc(basePres, { idPrefix: docIdPrefix }));
    const agentEditor = new mod.Editor(mod.createDoc(basePres, { idPrefix: docIdPrefix }));

    // 离线队列：在连接建立前发出的 collab 消息先入队
    const agentOutgoing = [];
    const agentListeners = new Set();
    const agentBinding = mod.bindCollaboration(agentEditor, {
      documentId: 'room-live',
      replicaId: 'agent-bot',
      replicaSlot: 0,
      provider: {
        send: (msg) => agentOutgoing.push(msg),
        subscribe: (fn) => {
          agentListeners.add(fn);
          return () => agentListeners.delete(fn);
        },
      },
    });

    // Agent 端先写一条图钉批注生成真实 CollabMessage（用于模拟 welcome.history 和实时 collab）
    const agentComments = mod.createCommentEditor(agentEditor);
    const slide1Id = agentEditor.doc.slideOrder[0];
    const firstElId = agentEditor.doc.slides[slide1Id].children[0];
    const agentPinId = agentComments.add(slide1Id, {
      author: 'AI Agent',
      text: mod.encodePinComment({ elementId: firstElId, animationStep: 1, status: 'open' }, '请确认卡片 A 的动画顺序'),
      x: 120,
      y: 80,
      date: '2026-12-31T00:00:00.000Z',
    });
    assert.equal(agentOutgoing.length, 1);
    const historyMsg = agentOutgoing[0];

    client.connect();
    assert.equal(client.state, 'connecting');
    const ws1 = MockSocket.instances[0];
    ws1.emitOpen();
    assert.equal(client.state, 'connected');

    const agentPeer = { id: 'agent-bot', name: 'AI Agent', role: 'agent', slideId: slide1Id, updatedAt: 100 };
    const humanPeer = { id: 'human-alice', name: 'Alice', role: 'human', updatedAt: 101 };

    // 发送 welcome（包含 docIdPrefix、replicaSlot 与 history）
    ws1.emitMessage({
      type: 'welcome',
      version: 1,
      roomId: 'room-live',
      peerId: 'human-alice',
      peers: [agentPeer, humanPeer],
      snapshotBase64: mod.encodeBase64Bytes(new Uint8Array([0x50, 0x4b, 0x05, 0x06])),
      revision: 1,
      history: [historyMsg],
      docIdPrefix,
      replicaSlot: 7,
    });
    assert.equal(welcomes.length, 1);
    assert.equal(client.docIdPrefix, docIdPrefix);
    assert.equal(client.replicaSlot, 7);
    assert.equal(presences.length, 1);

    // 模拟在浏览器解析快照、尚未 subscribe 之前，Agent 又实时发来一条回复！
    agentComments.reply(slide1Id, agentPinId, {
      author: 'AI Agent',
      text: '已自动补齐动画时长',
      x: 120,
      y: 80,
      date: '2026-12-31T00:00:05.000Z',
    });
    const liveMsgDuringLoad = agentOutgoing[1];
    ws1.emitMessage({
      type: 'collab',
      version: 1,
      roomId: 'room-live',
      from: agentPeer,
      message: liveMsgDuringLoad,
      revision: 2,
    });

    // 人类端预置 history 后挂载 bindCollaboration，验证历史与加载期间到达的实时补丁均按序零丢失落模！
    client.primeHistory(welcomes[0].history);
    const humanBinding = mod.bindCollaboration(humanEditor, {
      documentId: 'room-live',
      replicaId: client.peerId,
      replicaSlot: client.replicaSlot,
      provider: client,
    });

    const humanComments = mod.createCommentEditor(humanEditor);
    const syncedComments = humanComments.query(slide1Id);
    assert.equal(syncedComments.length, 2, 'welcome.history 与加载期间到达的实时 collab 必须全部追平');
    const rootPin = mod.parsePinComment(syncedComments.find((c) => c.id === agentPinId).text);
    assert.equal(rootPin.anchor?.elementId, firstElId);
    assert.equal(rootPin.anchor?.animationStep, 1);

    // 人类端标记该图钉为 resolved，验证通过 WebSocket 发出标准 collab 帧并同步回 Agent 端！
    humanComments.update(slide1Id, agentPinId, {
      text: mod.encodePinComment({ elementId: firstElId, animationStep: 1, status: 'resolved' }, rootPin.body),
    });
    const sentCollabFrames = ws1.sent.map((raw) => JSON.parse(raw)).filter((f) => f.type === 'collab');
    assert.equal(sentCollabFrames.length, 1);
    assert.equal(sentCollabFrames[0].version, 1);
    for (const fn of agentListeners) fn(sentCollabFrames[0].message);
    const agentUpdated = mod.parsePinComment(agentComments.query(slide1Id).find((c) => c.id === agentPinId).text);
    assert.equal(agentUpdated.anchor?.status, 'resolved', '人类标记已解决必须实时同步到 Agent 端');

    // 验证 AI Agent 通过协同补丁推送动画扩展，浏览器端无初始动画的页面也能完整投影！
    const slide4Id = agentEditor.doc.slideOrder[3];
    const el4 = agentEditor.doc.slides[slide4Id].children[0];
    const agentAnims = mod.createAnimationEditor(agentEditor);
    agentAnims.set(slide4Id, [{ target: el4, preset: 'fadeIn', trigger: 'click', durationMs: 300, delayMs: 0 }]);
    const animMsg = agentOutgoing[agentOutgoing.length - 1];
    ws1.emitMessage({
      type: 'collab',
      version: 1,
      roomId: 'room-live',
      from: agentPeer,
      message: animMsg,
      revision: 3,
    });
    assert.equal(humanEditor.toSlide(slide4Id).animations?.length, 1, 'AI 协同写入的动画扩展补丁必须在浏览器端完整投影');

    // presence-update 自动去重且不含 peerId
    assert.equal(client.sendPresence({ slideId: slide1Id, elementIds: [firstElId] }), true);
    assert.equal(client.sendPresence({ slideId: slide1Id, elementIds: [firstElId] }), false);
    const presenceFrame = ws1.sent.map((raw) => JSON.parse(raw)).find((f) => f.type === 'presence-update');
    assert.deepEqual(presenceFrame, { type: 'presence-update', version: 1, slideId: slide1Id, elementIds: [firstElId] });

    // ai-activity（携带 PeerInfo from）
    ws1.emitMessage({
      type: 'ai-activity',
      version: 1,
      roomId: 'room-live',
      from: agentPeer,
      summary: '已调整标题排版',
      affectedSlides: [slide1Id],
      affectedElements: [firstElId],
      animationStep: 1,
      revision: 4,
    });
    assert.equal(activities.length, 1);
    assert.equal(activities[0].from.id, 'agent-bot');
    assert.equal(activities[0].summary, '已调整标题排版');

    // 断线重连 + 离线发送排队并在重连后 flush
    ws1.emitClose();
    assert.equal(client.state, 'reconnecting');
    client.send(sentCollabFrames[0].message);
    assert.equal(client.queuedOutgoingCount, 1);
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(MockSocket.instances.length, 2, '断线后应自动触发指数退避重连');
    const ws2 = MockSocket.instances[1];
    ws2.emitOpen();
    assert.equal(client.state, 'connected');
    assert.equal(client.queuedOutgoingCount, 0, '重连成功后必须冲刷待发队列');
    assert.equal(ws2.sent.length, 1);

    // snapshot-replaced（携带 PeerInfo from）清空队列并通知宿主重载
    ws2.emitMessage({
      type: 'snapshot-replaced',
      version: 1,
      roomId: 'room-live',
      from: agentPeer,
      snapshotBase64: mod.encodeBase64Bytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04])),
      revision: 5,
      summary: '重建教学大纲',
    });
    assert.equal(replaced.length, 1);
    assert.equal(replaced[0].from.id, 'agent-bot');
    assert.equal(replaced[0].revision, 5);
    assert.equal(replaced[0].summary, '重建教学大纲');

    // 致命错误（兼容 live-room 小写 kebab-case 错误码）应停止重连
    ws2.emitMessage({ type: 'error', version: 1, code: 'unauthorized', message: 'token expired' });
    assert.equal(serverErrors.length, 1);
    ws2.emitClose();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(MockSocket.instances.length, 2, 'unauthorized 等小写 kebab-case 致命错误不能无限重连');

    // dispose 后旧 socket 迟到事件被完全忽略
    humanBinding.dispose();
    agentBinding.dispose();
    client.dispose();
    assert.equal(client.state, 'closed');
    ws2.emitMessage({
      type: 'ai-activity',
      version: 1,
      roomId: 'room-live',
      from: agentPeer,
      summary: '迟到消息',
      affectedSlides: [],
      affectedElements: [],
      revision: 99,
    });
    assert.equal(activities.length, 1);
    passed++;
    console.log('  ✓ WebSocketLiveRoomClient 状态机 + 真实 @web-ppt/collab 双向同步与重连通过');
  })();

  console.log('3. 多流程动画播控（跳步稳定态结算、单步重播、[step:k] 讲稿匹配与 DOM 控件）');

  check('[step:k] 与范围 [step:a-b] 讲稿解析、精准高亮匹配与普通备注兼容', () => {
    const pres = makeAnimatedPresentation();
    const parsed = mod.parseStepNotes(pres.slides[0].notes);
    assert.equal(parsed.hasStepMarkers, true);
    assert.equal(parsed.segments.length, 4);
    assert.equal(parsed.segments[0].step, null);
    assert.equal(parsed.segments[0].text, '开场简介');
    assert.equal(mod.matchStepNoteIndex(parsed, 0), 1);
    assert.equal(mod.matchStepNoteIndex(parsed, 1), 2);
    assert.equal(mod.matchStepNoteIndex(parsed, 2), 3);
    assert.equal(mod.matchStepNoteIndex(parsed, 3), 3);
    assert.equal(mod.matchStepNoteIndex(parsed, 9), 3, '超出最大步骤时回退到最近不大于当前步的段落');

    const plain = mod.parseStepNotes(pres.slides[3].notes);
    assert.equal(plain.hasStepMarkers, false);
    assert.equal(mod.matchStepNoteIndex(plain, 0), -1);

    const host = document.createElement('div');
    let jumped = -1;
    const rendered = mod.renderStepNotesView(host, pres.slides[0].notes, 1, (step) => {
      jumped = step;
    });
    assert.equal(rendered, true);
    const active = host.querySelector('.flow-step-note.is-active');
    assert.ok(active);
    assert.equal(active.dataset.noteStep, '1');
    assert.equal(active.getAttribute('aria-current'), 'step');
    host.querySelector('[data-note-step="2"]').click();
    assert.equal(jumped, 2);

    assert.equal(mod.renderStepNotesView(host, pres.slides[3].notes, 0), false);
  });

  check('jumpAnimationStep 前进/回退稳定态结算、自动批次边界保护与 replayAnimationStep 单步重播', () => {
    const pres = makeAnimatedPresentation();
    const state = new mod.PresentationState(pres, { animate: true, skipHidden: true });
    const events = [];
    state.subscribe((change) => events.push(change));

    // 第 1 页有 3 步（0..3）：初始 A(10)、B(11) 均隐藏
    assert.equal(state.animationDone, 0);
    assert.equal(state.animationTotal, 3);
    assert.deepEqual(
      [...state.hiddenElementIds].sort((a, b) => a - b),
      [10, 11],
    );

    // 直接跳到第 2 步：A、B 均可见且末尾事件以 settle: true 稳定结算
    events.length = 0;
    assert.equal(mod.jumpAnimationStep(state, 2), 2);
    assert.equal(state.animationDone, 2);
    assert.equal(events[events.length - 1]?.settle, true);
    assert.deepEqual([...state.hiddenElementIds], []);

    // 直接跳到第 3 步（末步）：A 退场隐藏，B 仍可见
    assert.equal(mod.jumpAnimationStep(state, 3), 3);
    assert.deepEqual([...state.hiddenElementIds], [10]);

    // 回退到第 1 步：A 重新可见，B 重新隐藏，且仍在第 1 页
    assert.equal(mod.jumpAnimationStep(state, 1), 1);
    assert.equal(state.index, 0);
    assert.deepEqual([...state.hiddenElementIds], [11]);

    // 回退到第 0 步：A、B 均隐藏
    assert.equal(mod.jumpAnimationStep(state, 0), 0);
    assert.deepEqual(
      [...state.hiddenElementIds].sort((a, b) => a - b),
      [10, 11],
    );

    // 单步重播：先跳到第 2 步，再重播第 2 步（先 settle 退到 1，再播放 group 1）
    mod.jumpAnimationStep(state, 2);
    events.length = 0;
    assert.equal(mod.replayAnimationStep(state), 2);
    assert.equal(events.length, 2);
    assert.equal(events[0].settle, true);
    assert.equal(events[0].done, 1);
    assert.equal(events[1].done, 2);
    assert.ok(Array.isArray(events[1].group) && events[1].group[0].target === 11);

    // 切到含进页自动批次的第 2 页（index 1），minStep = 1：跳到 0 不能误翻回第 1 页！
    state.goTo(1);
    state.playAutoStart();
    assert.equal(state.index, 1);
    assert.equal(state.animationDone, 1);
    assert.equal(mod.jumpAnimationStep(state, 0), 1);
    assert.equal(state.index, 1, '带进页自动批次时跳步不能越界翻到上一页');

    // DOM 播控条挂载与点击直跳
    const bar = document.createElement('div');
    document.body.append(bar);
    const controls = mod.bindPresentFlowControls({
      bar,
      target: () => ({ state }),
      active: () => true,
    });
    state.goTo(0, 'backward');
    controls.sync();
    assert.equal(controls.element.hidden, false);
    assert.equal(controls.element.querySelector('.present-flow-label').textContent, '步骤 0 / 3');
    controls.element.querySelector('[data-flow-step="2"]').click();
    assert.equal(state.animationDone, 2);
    assert.equal(controls.element.querySelector('.present-flow-label').textContent, '步骤 2 / 3');

    // 静态无动画页自动隐藏播控条
    state.goTo(3);
    controls.sync();
    assert.equal(controls.element.hidden, true);
    controls.dispose();
    bar.remove();
  });

  console.log('4. 按动画步骤展开导出规划与导出弹窗默认关闭验证');

  check('planAnimationStepFrames 默认关闭与开启展开静帧规划 + 确定性验证', () => {
    const pres = makeAnimatedPresentation();

    // 默认关闭：保持每页一帧静态终态
    const collapsed = mod.planAnimationStepFrames(pres, { skipHidden: true, expandAnimationSteps: false });
    assert.equal(collapsed.length, 3);
    assert.deepEqual(
      collapsed.map((f) => f.fileStem),
      ['slide-001', 'slide-002', 'slide-004'],
    );
    assert.deepEqual(collapsed[0].hiddenElements, [10], '静态终态下已退场的 10 隐藏、11 可见');

    // 开启展开：第 1 页展开为 step 0..3（4 帧），第 2 页因首批自动播展开为 step 1..2（2 帧），隐藏第 3 页跳过，第 4 页 1 帧
    const expandedA = mod.planAnimationStepFrames(pres, { skipHidden: true, expandAnimationSteps: true });
    const expandedB = mod.planAnimationStepFrames(pres, { skipHidden: true, expandAnimationSteps: true });
    assert.deepEqual(expandedA, expandedB, '按动画步骤展开规划必须完全确定');
    assert.deepEqual(
      expandedA.map((f) => ({ stem: f.fileStem, hidden: [...f.hiddenElements].sort((a, b) => a - b) })),
      [
        { stem: 'slide-001-step-00', hidden: [10, 11] },
        { stem: 'slide-001-step-01', hidden: [11] },
        { stem: 'slide-001-step-02', hidden: [] },
        { stem: 'slide-001-step-03', hidden: [10] },
        { stem: 'slide-002-step-01', hidden: [21] },
        { stem: 'slide-002-step-02', hidden: [] },
        { stem: 'slide-004', hidden: [] },
      ],
    );

    // includeInitialStep: true 强制含进页自动批次前的第 0 步
    const withZero = mod.planAnimationStepFrames(pres, {
      skipHidden: true,
      expandAnimationSteps: true,
      includeInitialStep: true,
    });
    assert.equal(
      withZero.some((f) => f.fileStem === 'slide-002-step-00'),
      true,
    );
  });

  await (async () => {
    const pres = makeAnimatedPresentation();
    const closed = mod.showDocumentExport(pres, 'lesson.pptx', false, async () => new Uint8Array());
    const dialog = document.querySelector('#documentExportDialog');
    assert.ok(dialog);
    const stepsCheckbox = dialog.querySelector('[name=animationSteps]');
    const stepsLabel = stepsCheckbox.closest('label');
    const format = dialog.querySelector('[name=format]');

    // 默认关闭
    assert.equal(stepsCheckbox.checked, false, '按动画步骤展开默认必须关闭');
    assert.equal(stepsLabel.hidden, false);

    // 切换 PNG ZIP 与 JPEG ZIP 均展示展开选项，且默认仍关闭
    for (const fmt of ['imageZip', 'jpegZip', 'vector', 'pdf']) {
      format.value = fmt;
      format.dispatchEvent(new window.Event('change'));
      assert.equal(stepsLabel.hidden, false, `${fmt} 格式应显示按动画步骤展开勾选框`);
      assert.equal(stepsCheckbox.checked, false);
    }

    // 切换 video / ppt / 单页 jpeg 时隐藏
    for (const fmt of ['video', 'ppt', 'jpeg']) {
      format.value = fmt;
      format.dispatchEvent(new window.Event('change'));
      assert.equal(stepsLabel.hidden, true, `${fmt} 格式应隐藏按动画步骤展开勾选框`);
    }

    dialog.querySelector('[data-close]').click();
    await closed;
    passed++;
    console.log('  ✓ 导出弹窗默认关闭“按动画步骤展开”且各格式可见性切换通过');
  })();

  console.log('5. 画布指点批注图钉 DOM 闭环（命中元素、发批注、AI 回复与标记已解决）');

  check('mountReviewPins 命中元素、图钉渲染、线程回复、标记已解决与筛选', () => {
    const pres = makeAnimatedPresentation();
    const editor = new mod.Editor(mod.createDoc(pres, { idPrefix: 'pin-demo-' }));
    const slideId = editor.doc.slideOrder[0];
    const el1 = editor.doc.slides[slideId].children[0];
    const hit = mod.hitTestSlideElement(editor, slideId, 80, 60);
    assert.equal(hit, el1, '命中测试必须精确返回坐标下的元素 ID');
    assert.equal(mod.hitTestSlideElement(editor, slideId, 900, 500), null, '空白处返回 null');

    const rootEl = document.createElement('div');
    const stageEl = document.createElement('div');
    stageEl.dataset.pptStage = '';
    const staticLayer = document.createElement('div');
    staticLayer.dataset.pptLayer = 'static';
    stageEl.append(staticLayer);
    rootEl.append(stageEl);
    document.body.append(rootEl);

    const copied = [];
    const notices = [];
    const pins = mod.mountReviewPins({
      session: { editor },
      view: { element: rootEl, slideId },
      defaultAuthor: () => '王老师',
      writable: () => true,
      notice: (msg) => notices.push(msg),
      onCopyAnchor: (a) => copied.push(a),
    });

    const comments = mod.createCommentEditor(editor);
    const pinId = comments.add(slideId, {
      author: '王老师',
      text: mod.encodePinComment({ elementId: el1, animationStep: 1, status: 'open' }, '这里改为渐变高亮'),
      x: 100,
      y: 60,
      date: '2026-12-31T01:00:00.000Z',
    });
    comments.reply(slideId, pinId, {
      author: 'AI Agent',
      text: '已调整为淡入高亮并保持字号一致',
      x: 100,
      y: 60,
      date: '2026-12-31T01:00:10.000Z',
    });

    const marker = rootEl.querySelector(`[data-review-pin-id="${pinId}"]`);
    assert.ok(marker, '新增图钉批注后画布应自动渲染对应图钉');
    assert.equal(marker.dataset.reviewPinStatus, 'open');
    assert.equal(marker.querySelector('.review-pin-marker-count')?.textContent, '+1');

    // 打开线程卡片：展示 AI 回复高亮，且无关画布编辑不冲掉回复草稿
    pins.openPin(pinId);
    const popover = document.querySelector(`[data-review-pin-thread="${pinId}"]`);
    assert.ok(popover, '点击图钉应展开线程卡片');
    assert.ok(popover.querySelector('.review-pin-reply.is-agent'), 'AI Agent 回复必须带专属高亮标识');
    const draftBox = popover.querySelector('[data-review-reply-draft]');
    draftBox.value = '尚未提交的回复草稿';
    comments.add(slideId, {
      author: '李老师',
      text: mod.encodePinComment({ elementId: null, animationStep: null, status: 'open' }, '另一处无关图钉'),
      x: 500,
      y: 300,
      date: '2026-12-31T01:00:20.000Z',
    });
    assert.equal(
      document.querySelector('[data-review-reply-draft]')?.value,
      '尚未提交的回复草稿',
      '其他图钉或无关画布变动不得重置正在输入的批注回复草稿',
    );

    // 复制锚点
    const buttons = [...popover.querySelectorAll('.review-pin-actions button')];
    buttons.find((b) => b.textContent === '定位元素').click();
    assert.deepEqual(editor.selection, { kind: 'elements', ids: [el1], enteredGroup: null });
    buttons.find((b) => b.textContent === '复制锚点').click();
    assert.equal(copied[0], `slide:1#${el1}@step:1`);

    // 标记已解决 + 仅看未解决筛选
    buttons.find((b) => b.textContent === '标记已解决').click();
    const updatedMarker = rootEl.querySelector(`[data-review-pin-id="${pinId}"]`);
    assert.equal(updatedMarker.dataset.reviewPinStatus, 'resolved');
    pins.setOpenOnly(true);
    assert.equal(rootEl.querySelector(`[data-review-pin-id="${pinId}"]`), null, '开启仅看未解决后已解决图钉应隐藏');

    pins.dispose();
    rootEl.remove();
    assert.equal(document.querySelector('[data-review-pin-thread]'), null, 'dispose 后必须清理所有批注气泡 DOM');
  });

  console.log(`\n全部 ${passed} 项官网实时协作与多流程动画测试通过`);
} finally {
  dom.window.close();
}
