import { bindCommentsTools } from './comments-tools';
import { prepareAdvancedRendering } from '@web-ppt/core/advanced-rendering';
import { prepareModernCharts } from '@web-ppt/core/modern-charts';
import { collectFonts, parse, setFontDecoder } from '@web-ppt/core';
import type { Presentation } from '@web-ppt/core';
import { loadFontsFor, unloadFonts } from '@web-ppt/fonts';
import { eotToTtf } from 'mtx-decompressor';
import { Viewer } from '@web-ppt/viewer-core';
import { featuredOf, fetchSamples, type Sample } from './samples-index';
import { fetchBytes, whyFailed } from './fetch-bytes';
import { identifyOpenBytes, mapOpenError, type OpenKindMessage } from './open-kind';
import { clampOpenPage, parseOpenPage } from './open-page';
import { refreshSiteLinks, setAttributeMessage, setMessage, setText, setAttributeText, setSiteLink } from './i18n/runtime';
import type { Message } from './i18n/messages';
import { createViewerStatus, setOpenPhase } from './viewer-status';
import { abandonPresentation, createOpenGeneration, nextOpenPaint } from './open-session';
import { message, type SiteMessage } from './i18n/message';
import { drawArch, initializeHardCases } from './home-illustrations';
import { bindFullscreenLanguage, ownsViewerKey } from './i18n/controls';
import { presentRewindKey } from './present-back-key';
import { bindPresentMode, isPresentAdvanceTarget, presentVerticalStep } from './present-mode';
import { bindBlankScreen } from './blank-screen';
import { bindSlideNumber } from './slide-number';
import { bindSlideEnds } from './slide-ends';
import { bindSpeakerAids } from './speaker-aids';
import { bindSwipeNav } from './swipe-nav';
import { bindSlideGrid, type SlideGrid } from './slide-grid';
import { bindCopyButton } from './copy-button';
import { cancelOpenPassword, openWithPresentationPassword, type PasswordDialogCopy } from './password-dialog';

function passwordMessage(source: string, params?: Record<string, string>): SiteMessage {
  return { source: source as Message, parameters: params ?? {} };
}

const passwordCopy: PasswordDialogCopy = {
  text: (target, source, params) => setMessage(target, passwordMessage(source, params)),
  attr: (target, name, source, params) => setAttributeMessage(target, name, passwordMessage(source, params)),
};

/**
 * 接上嵌入字体解码器。
 *
 * PowerPoint 的 fntdata 是 MTX 压缩的 EOT，浏览器一个都不认；解开它需要
 * LZCOMP + CTF 重建，体积不小，所以 core 只留 hook，由用得上的一方注入。
 * 官网当然用得上——不接的话，凡是靠嵌入字体的文件全部回退成系统字体。
 */
setFontDecoder(eotToTtf);

/* ── 元素 ─────────────────────────────────────── */
const $ = <T extends Element>(sel: string): T => document.querySelector<T>(sel)!;

const demo = $<HTMLElement>('#demoRoot');
const stage = $<HTMLElement>('#stage');
const thumbs = $<HTMLElement>('#thumbs');
const pager = $<HTMLElement>('#pager');
const meta = $<HTMLElement>('#meta');
const prevBtn = $<HTMLButtonElement>('#prev');
const nextBtn = $<HTMLButtonElement>('#next');
const pick = $<HTMLInputElement>('#pick');
const stageWrap = $<HTMLElement>('#stageWrap');
const presentBtn = $<HTMLButtonElement>('#present');
const downloadLink = $<HTMLAnchorElement>('#download');
const linkToast = $<HTMLElement>('#linkToast');
const presentBar = $<HTMLElement>('#presentBar');
const pPager = $<HTMLElement>('#pPager');
const cjkBtn = $<HTMLButtonElement>('#cjkFonts');

let viewer: Viewer | null = null;
let activeName = 'presentation';
const commentsTools = bindCommentsTools($<HTMLButtonElement>('#commentsTools'), () => {
  const current = viewer;
  return current ? { owner: current, slide: current.slide, presentation: () => current.presentation, name: activeName } : null;
});
/** 当前这份文件的字节，供「下载」直接用——已经在内存里，不必再走一次网络 */
let currentUrl: string | null = null;
bindFullscreenLanguage(stageWrap);
const compactBrowse = window.matchMedia('(max-width: 620px)');
let grid: SlideGrid | undefined;
const present = bindPresentMode({
  host: stageWrap,
  bar: presentBar,
  viewer: () => viewer,
  copy: { text: setText, attr: setAttributeText },
  consumeEscape: () => grid?.consumeEscape() ?? false,
  afterChange: () => {
    if (!present.presenting()) {
      blank.clear();
      numbers.clear();
      grid?.close();
    }
    sync();
    speaker.sync();
    grid?.syncChrome();
  },
  onEnter: () => {
    linkToast.hidden = true;
    numbers.clear();
    blank.clear();
    blank.attach();
  },
});
const demoKeysActive = (): boolean => {
  if (grid?.showing()) return false;
  if (present.presenting()) return true;
  const r = demo.getBoundingClientRect();
  return r.bottom >= 80 && r.top <= innerHeight - 80;
};
const pBlank = $<HTMLButtonElement>('#pBlank');
// 必须排在黑屏之前：遮罩里的 Enter 会先被吃掉，合法页码就确认不到。
const numbers = bindSlideNumber({
  host: stageWrap,
  presenting: () => present.presenting(),
  keysActive: demoKeysActive,
  viewer: () => viewer,
  onJump: () => {
    blank.clear();
    sync();
    speaker.sync();
  },
});
// 必须排在黑屏之前：遮罩会把 Home / End 收成「只恢复」，首尾页就跳不过去。
bindSlideEnds({
  presenting: () => present.presenting(),
  keysActive: demoKeysActive,
  viewer: () => viewer,
  onJump: () => {
    blank.clear();
    sync();
    speaker.sync();
  },
});
const blank = bindBlankScreen({
  stage,
  presenting: () => present.presenting(),
  keysActive: demoKeysActive,
  button: pBlank,
});
const speaker = bindSpeakerAids({
  host: stageWrap,
  button: $<HTMLButtonElement>('#speakerAids'),
  presentButton: $<HTMLButtonElement>('#pNotes'),
  viewer: () => viewer,
  presenting: () => present.presenting(),
  keysActive: demoKeysActive,
});
grid = bindSlideGrid({
  viewer: () => viewer,
  thumbsVisible: () => !compactBrowse.matches,
  keysActive: () => {
    if (present.presenting()) return true;
    const r = demo.getBoundingClientRect();
    return r.bottom >= 80 && r.top <= innerHeight - 80;
  },
  browseButtons: [$<HTMLButtonElement>('#gridBtn')],
  presentButtons: [$<HTMLButtonElement>('#pGrid')],
  onJump: () => {
    blank.clear();
    sync();
    speaker.sync();
  },
});
bindSwipeNav({
  host: stageWrap,
  viewer: () => viewer,
  isAdvanceTarget: isPresentAdvanceTarget,
  afterChange: () => {
    sync();
    speaker.sync();
  },
});

/* ── 载入并渲染 ───────────────────────────────── */

const { status: setStatus, opening: setOpening, progress: setProgress, parsing: setParsing } = createViewerStatus(stage);
const opens = createOpenGeneration();
const bootParams = new URLSearchParams(location.search);
const requested = bootParams.get('sample');
const addressPage = parseOpenPage(bootParams.get('p'));
let applyAddressPage = true;

function detachOpen(): void {
  speaker.reset();
  present.exit();
  grid?.reset();
  numbers.clear();
  blank.clear();
  commentsTools.reset();
  cancelOpenPassword();
  viewer?.destroy();
  viewer = null;
  presentBtn.disabled = true;
  pager.textContent = '— / —';
  pPager.textContent = '— / —';
  prevBtn.disabled = true;
  nextBtn.disabled = true;
  thumbs.innerHTML = '';
  downloadLink.hidden = true;
  grid?.syncChrome();
}

/**
 * 把当前文件挂到「下载」按钮上。
 *
 * 字节已经在内存里，直接做成 blob URL 即可——再发一次请求既慢又可能拿不到
 * （本地打开的文件根本没有地址）。旧的 URL 必须回收，否则每换一份就漏几 MB。
 */
function armDownload(bytes: ArrayBuffer, name: string): void {
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(
    new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
  );
  downloadLink.href = currentUrl;
  downloadLink.download = /\.pptx?$/i.test(name) ? name : `${name}.pptx`;
}

/** netMs 为空表示本地文件，没有下载这一段 */
function rejectOpen(token: number, reason: OpenKindMessage | SiteMessage): void {
  if (!opens.isCurrent(token)) return;
  thumbs.innerHTML = '';
  setStatus(typeof reason === 'string' ? message(reason) : reason, 'err');
  setMessage(meta, '');
  presentBtn.disabled = true;
  grid?.reset();
}

async function show(bytes: ArrayBuffer, label: string, netMs: number | undefined, token: number): Promise<void> {
  if (!opens.isCurrent(token)) return;
  const identified = identifyOpenBytes(bytes);
  if (identified.kind === 'reject') {
    applyAddressPage = false;
    rejectOpen(token, identified.message);
    return;
  }
  setParsing(bytes.byteLength);
  setText(meta, '解析中…');
  await nextOpenPaint();
  if (!opens.isCurrent(token)) return;

  const t0 = performance.now();
  let pres: Presentation;
  try {
    await Promise.all([prepareModernCharts(bytes), prepareAdvancedRendering(bytes)]);
    if (!opens.isCurrent(token)) return;
    const opened = await openWithPresentationPassword(
      label,
      (password) => parse(bytes, password === undefined ? undefined : { password }),
      passwordCopy,
    );
    if (!opens.isCurrent(token)) {
      abandonPresentation(opened);
      return;
    }
    if (!opened) {
      applyAddressPage = false;
      setStatus(message('已取消打开“{name}”', { name: label }));
      setMessage(meta, '');
      presentBtn.disabled = true;
      grid?.reset();
      return;
    }
    pres = opened;
  } catch (e) {
    if (!opens.isCurrent(token)) return;
    applyAddressPage = false;
    const mapped = mapOpenError(e);
    rejectOpen(token, mapped ?? message('解析失败：{reason}', { reason: e instanceof Error ? e.message : String(e) }));
    return;
  }
  const parseMs = performance.now() - t0;
  if (!opens.isCurrent(token)) {
    abandonPresentation(pres);
    return;
  }

  let start = 0;
  try {
    start = applyAddressPage ? clampOpenPage(addressPage, pres.slides.length) - 1 : 0;
  } catch (e) {
    applyAddressPage = false;
    abandonPresentation(pres);
    rejectOpen(token, message('解析失败：{reason}', { reason: e instanceof Error ? e.message : String(e) }));
    return;
  }
  applyAddressPage = false;

  commentsTools.reset();
  activeName = label;
  stage.innerHTML = '';
  // 第十八轮后 slides[0] 会 inflate 第 1 页。先画 0 再 goTo，深链仍先付那一页。
  // player：音频要能随动画时间线与点击真实发声；badge 模式下页面里根本没有媒体元素。
  viewer = new Viewer(stage, pres, { skipHidden: true, index: start, media: 'player' });
  setOpenPhase(stage, 'ready');
  blank.attach();
  blank.clear();
  // 每翻一页补一次字体：已经下过的切片是免费的，没下过的才是这一页真需要的
  viewer.onChange = () => {
    sync();
    speaker.sync();
    void ensureFonts(pres);
  };
  // 演示时超链接照常打开；嵌在页面里时不行——第 5 页那种整页链接的封面
  // 会让任何一次点击都把人带走（orcid-ooxml-strict 就是这样）。
  viewer.onLinkClick = (href) => {
    if (present.presenting()) return false;
    showLinkToast(href);
    return true;
  };
  // 本地打开的文件不必再给一个「下载」——那是把人家自己的文件还回去
  downloadLink.hidden = netMs === undefined;
  if (netMs !== undefined) armDownload(bytes, label);

  void ensureFonts(pres);

  const renderT0 = performance.now();
  buildThumbs(pres);
  sync();
  speaker.sync();
  grid?.syncChrome();

  const kb = Math.round(bytes.byteLength / 1024);
  setText(meta, '{name} · {kb}KB · {pages} 页 · {network}解析 {parse}ms · 首屏 {paint}ms', {
    name: label,
    kb,
    pages: pres.slides.length,
    // 秒级用 s、毫秒级用 ms，避免同源小文件显示成「0.0s」。
    network:
      netMs === undefined
        ? ''
        : message('下载 {time} · ', {
            time: netMs >= 1000 ? `${(netMs / 1000).toFixed(1)}s` : `${netMs.toFixed(0)}ms`,
          }),
    parse: parseMs.toFixed(0),
    paint: (performance.now() - renderT0 + parseMs).toFixed(0),
  });
}

/**
 * 中文字体替换的开关，记在 localStorage 里。
 *
 * 拉丁替换（Calibri→Carlito 这类）一个字重才十几 KB 且度量兼容，没有关的理由；
 * 中文一页几百 KB，值不值得要看的人自己判断，所以只给中文做开关。
 */
const CJK_KEY = 'web-ppt:cjk-fonts';
let cjkFonts = localStorage.getItem(CJK_KEY) !== '0';

/**
 * 补齐当前页缺的字体。
 *
 * **只看当前页**。中文切片一片三十来 KB，多问一页就多几十上百 KB，而 64 页的
 * 文件里绝大多数页根本不会被翻到；翻到了再补，已下过的切片本来就是免费的。
 *
 * 字体到齐后必须**重渲当前页**：排版是同步的、加载是异步的，首帧一定是按
 * 回退字体断的行。`refresh()` 只重渲，不动页码与动画进度。
 */
async function ensureFonts(pres: Presentation): Promise<void> {
  const v = viewer;
  if (!v) return;
  const at = v.index;
  const usages = collectFonts([pres.slides[at]]);
  if (!usages.length) return;

  const done = await loadFontsFor(usages, { cjk: cjkFonts });
  // 期间换了文件或翻了页就作罢；一个都没换成替代字体也没必要重渲
  if (viewer !== v || v.index !== at || !done.some((d) => d.status === 'substituted')) return;
  v.refresh();
}

function syncCjkButton(): void {
  cjkBtn.setAttribute('aria-pressed', String(cjkFonts));
}
syncCjkButton();

cjkBtn.addEventListener('click', () => {
  cjkFonts = !cjkFonts;
  localStorage.setItem(CJK_KEY, cjkFonts ? '1' : '0');
  syncCjkButton();
  // 关掉时把已注入的中文 @font-face 撤回，页面立刻回到系统字体；
  // 已下载的字节留在 HTTP 缓存里，再打开是免费的
  if (!cjkFonts) {
    unloadFonts({ cjkOnly: true });
    viewer?.refresh();
  } else if (viewer) {
    void ensureFonts(viewer.presentation);
  }
});

function sync(): void {
  commentsTools.sync();
  presentBtn.disabled = !viewer;
  presentBtn.setAttribute('aria-pressed', String(present.presenting()));
  if (!viewer) return;
  pager.textContent = `${viewer.index + 1} / ${viewer.count}`;
  pPager.textContent = pager.textContent;
  prevBtn.disabled = viewer.index === 0;
  nextBtn.disabled = viewer.index === viewer.count - 1;
  thumbs.querySelectorAll('.thumb').forEach((t, i) => {
    t.classList.toggle('active', i === viewer!.index);
  });
  scrollThumbsTo(viewer.index);
}

/**
 * 只滚缩略图栏，不要用 scrollIntoView —— 它会滚动所有可滚动祖先，
 * 包括 document 本身：首屏 Demo 一加载完就把整页往下拽一段。
 */
function scrollThumbsTo(index: number): void {
  const active = thumbs.children[index] as HTMLElement | undefined;
  if (!active) return;
  const a = active.getBoundingClientRect();
  const box = thumbs.getBoundingClientRect();
  if (a.top < box.top) thumbs.scrollTop += a.top - box.top;
  else if (a.bottom > box.bottom) thumbs.scrollTop += a.bottom - box.bottom;
}

/**
 * 缩略图虚拟化：先插占位，进入视口才真渲染。
 * 210 页的文件初始只渲 7 个 —— 和 packages/viewer 里同一套做法。
 */
function buildThumbs(pres: Presentation): void {
  thumbs.innerHTML = '';
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        io.unobserve(el);
        const i = Number(el.dataset.i);
        // 不走 slideSvg 的缓存：缩略图与主视图同时在页面上，defs id 会撞
        el.innerHTML = viewer!.renderSlide(i);
      }
    },
    { root: thumbs, rootMargin: '300px 0px' },
  );

  for (let i = 0; i < pres.slides.length; i++) {
    const el = document.createElement('div');
    el.className = 'thumb';
    el.dataset.i = String(i);
    el.dataset.n = String(i + 1);
    el.addEventListener('click', () => viewer?.goTo(i, i < viewer.index ? 'backward' : 'forward'));
    thumbs.appendChild(el);
  }
  // IO 第一次 watch 就会按当前交叉回调。先滚到目标页再观察，避免深链先解栏顶。
  if (viewer) scrollThumbsTo(viewer.index);
  for (const el of thumbs.children) io.observe(el);
}

async function loadUrl(src: string, label: string): Promise<void> {
  const token = opens.begin();
  detachOpen();
  setProgress(0, 0);
  setText(meta, '下载中…');
  try {
    const { bytes, ms } = await fetchBytes(src, (got, total) => {
      if (opens.isCurrent(token)) setProgress(got, total);
    });
    if (!opens.isCurrent(token)) return;
    await show(bytes, label, ms, token);
  } catch (e) {
    if (!opens.isCurrent(token)) return;
    // 样本取不到是网络或样本库的事，跟引擎无关。指一条还走得通的路：
    // 本地文件的解析压根不需要网络。
    setStatus(message('示例载入失败（{reason}）\n把自己的 .pptx / .ppt 拖进来试试，解析不依赖网络。', { reason: whyFailed(e) }), 'err');
    setMessage(meta, '');
  }
}

/* ── 深链 ─────────────────────────────────────── */

/**
 * 首页只**读**地址里的 `?sample=`，不往回写。
 *
 * 首页是「试一下」的场子，地址就该是干净的项目主页——点来点去改写地址栏，
 * 与 <link rel="canonical"> 声明的裸主页也对不上。分享是样本页的事，
 * 那里每一份样本本来就有自己的地址。
 *
 * 参数里放的是**文件名**而不是地址：文件名只用来在两份白名单里查条目
 * （HTML 里写死的内置样本、以及已经校验过来源的远程清单），
 * 任何时候都不会去 fetch 查询串里的东西。
 */
const shareName = (src: string): string => src.slice(src.lastIndexOf('/') + 1);

/* ── 交互 ─────────────────────────────────────── */

function selectChip(chip: HTMLElement, fromAddress = false): void {
  if (!fromAddress) applyAddressPage = false;
  document.querySelectorAll('.samples .chip').forEach((c) => c.classList.remove('active'));
  chip.classList.add('active');
  void loadUrl(chip.dataset.src!, chip.textContent!.trim());
}

document.querySelectorAll<HTMLButtonElement>('.samples .chip').forEach((chip) => {
  chip.addEventListener('click', () => selectChip(chip));
});

prevBtn.addEventListener('click', () => viewer?.prev());
nextBtn.addEventListener('click', () => viewer?.next());

/* ── 幻灯片里的超链接 ─────────────────────────── */

let toastTimer: ReturnType<typeof setTimeout> | null = null;

/** 把误点到的链接摆出来，让人自己决定去不去，而不是直接跳走 */
function showLinkToast(href: string): void {
  linkToast.textContent = '';
  const label = document.createElement('span');
  setText(label, '这一处是超链接：');
  linkToast.append(label);
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = href; // 外部文本，只走 textContent
  linkToast.append(a);
  linkToast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    linkToast.hidden = true;
  }, 6000);
}

/* ── 演示 ─────────────────────────────────────── */

presentBtn.addEventListener('click', () => void present.enter());
$<HTMLButtonElement>('#pExit').addEventListener('click', () => present.exit());
$<HTMLButtonElement>('#pPrev').addEventListener('click', () => viewer?.prev());
$<HTMLButtonElement>('#pNext').addEventListener('click', () => viewer?.next());

async function openFile(file: File): Promise<void> {
  applyAddressPage = false;
  const token = opens.begin();
  document.querySelectorAll('.samples .chip').forEach((c) => c.classList.remove('active'));
  detachOpen();
  setOpening();
  setText(meta, '正在打开…');
  const bytes = await file.arrayBuffer();
  if (!opens.isCurrent(token)) return;
  await show(bytes, file.name, undefined, token);
}

pick.addEventListener('change', () => {
  const f = pick.files?.[0];
  if (f) void openFile(f);
});

// 引擎是滚到 demo 才加载的（见 boot.ts）。慢网上有人可能在它到位之前就把文件
// 选好了，那次 change 没人接——接上监听时框里已经有文件，就直接渲染。
if (pick.files?.length) void openFile(pick.files[0]);

// 整块 demo 都是拖放目标
let dragDepth = 0;
demo.addEventListener('dragenter', (e) => {
  e.preventDefault();
  if (++dragDepth === 1) demo.classList.add('dragging');
});
demo.addEventListener('dragover', (e) => e.preventDefault());
demo.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    demo.classList.remove('dragging');
  }
});
demo.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  demo.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f) void openFile(f);
});

// demo 在视口内时方向键翻页；放映时不看位置——覆盖层已经占满视口
addEventListener('keydown', (e) => {
  if (!viewer) return;
  if (ownsViewerKey(e)) return;
  if (!present.presenting()) {
    const r = demo.getBoundingClientRect();
    if (r.bottom < 80 || r.top > innerHeight - 80) return;
  }
  // 空格/回车只在放映里接管，避免抢走页面滚动和按钮激活。
  // Down / Up 同样只在放映里认：浏览时它们还要滚动长页。
  // 网页表写的是裸方向键。Ctrl / ⌘+方向键留给浏览器，不能退批次。
  // 退格和裸 P 只在放映里认：浏览时它们不是翻页键。
  // Mac 上标着 delete 的退格也是 Backspace。Ctrl / ⌘+P 是打印，不能在这里退批次。
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const vertical = present.presenting() ? presentVerticalStep(e) : null;
  const forward =
    e.key === 'ArrowRight' || e.key === 'PageDown' || (present.presenting() && (e.key === ' ' || e.key === 'Enter')) || vertical === 'next';
  if (forward) {
    viewer.next();
    e.preventDefault();
  }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp' || vertical === 'prev' || (present.presenting() && presentRewindKey(e))) {
    viewer.prev();
    e.preventDefault();
  }
});

document.querySelectorAll<HTMLButtonElement>('.copy').forEach((btn) => {
  bindCopyButton(btn, () => btn.dataset.copy!, '复制');
});

/* ── 架构图 ───────────────────────────────────── */

drawArch();
initializeHardCases();

/**
 * 地址里带的文件名与页码。
 *
 * 内置样本在 HTML 写死的 chip 里就能查到，不必等远程清单；查不到才留给
 * `openRequestedSample` 去清单里找。两条都是白名单查表，不会去 fetch 查询串。
 */
// 参数读完就把地址还原成干净的主页。首页不写地址，留着这串参数只会在换了
// 样本之后变成一个会撒谎的地址——指着 A 却显示着 B。
const cleanUrl = new URL(location.href);
cleanUrl.searchParams.delete('sample');
cleanUrl.searchParams.delete('p');
history.replaceState(history.state, '', cleanUrl);
refreshSiteLinks();

const builtinChip = requested
  ? [...document.querySelectorAll<HTMLElement>('.samples .chip[data-src]')].find((c) => shareName(c.dataset.src!) === requested)
  : undefined;

if (builtinChip) selectChip(builtinChip, true);
else if (requested)
  setStatus('', 'spin'); // 等远程清单到了再说，省一次下载和一次闪烁
else void loadUrl('demo/showcase.pptx', 'showcase.pptx');

/* ── 远程样本库 ───────────────────────────────── */

/**
 * 精选样本放在独立仓库（web-ppt-samples），官网启动后异步追加成 chip。
 *
 * 分工的理由：HTML 里静态写死的那几个是**基线** —— 与站点同源、首屏即可用、
 * 首轮抓取能看到、JS 或远程仓库出事都不影响。远程样本纯属增补，取不到就
 * 安静跳过：不弹错、不留占位，用户根本察觉不到样本库挂了。
 *
 * 示例栏只放 FEATURED 里点名的那几个。样本库会一直加，这条横栏不该跟着无限变长，
 * 大文件也不适合摆在首屏——让人为了看一眼先等几十秒是劝退的。
 * 其余的去 samples.html 挑：那儿有体积和看点，选完带着地址回来渲染。
 */
async function loadRemoteSamples(): Promise<void> {
  const bar = document.querySelector('.samples');
  if (!bar) return;

  const all = await fetchSamples();
  if (!all.length) return;

  const featured = featuredOf(all);
  for (const s of featured) {
    const chip = document.createElement('button');
    chip.className = 'chip remote';
    chip.dataset.src = s.url;
    chip.textContent = s.title; // 外部文本，只走 textContent
    if (s.highlight) chip.title = s.highlight;
    chip.addEventListener('click', () => selectChip(chip));
    bar.appendChild(chip);
  }

  const rest = all.length - featured.length;
  if (rest <= 0) return;
  const more = document.createElement('a');
  more.className = 'chip more';
  setSiteLink(more, 'samples.html');
  setText(more, '更多 {count} 个', { count: rest });
  setAttributeText(more, 'title', '样本库全部条目，逐个挑着看');
  bar.appendChild(more);

  openRequestedSample(all, bar);
}

void loadRemoteSamples();

/**
 * 从样本页点过来时带着 `?sample=<文件名>`。
 *
 * 传文件名而不是地址：地址来自查询串就是外部输入，得再校验一遍来源；
 * 文件名只用来在**已经校验过的**清单里查条目，拿不到就什么也不做。
 */
function openRequestedSample(all: Sample[], bar: Element): void {
  const hit = requested ? all.find((s) => s.file === requested) : undefined;
  if (!hit) return;

  // 精选里已经有这一个就别再摆一遍
  let chip = bar.querySelector<HTMLElement>(`.chip[data-src="${CSS.escape(hit.url)}"]`);
  if (!chip) {
    chip = document.createElement('button');
    chip.className = 'chip remote';
    chip.dataset.src = hit.url;
    chip.textContent = hit.title; // 外部文本，只走 textContent
    if (hit.highlight) chip.title = hit.highlight;
    chip.addEventListener('click', () => selectChip(chip as HTMLElement));
    bar.insertBefore(chip, bar.querySelector('.chip.more'));
  }
  selectChip(chip, true);
  demo.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
