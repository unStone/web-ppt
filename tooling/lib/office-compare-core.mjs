/**
 * 微软在线 PPT（PowerPoint for the Web / Office Online）渲染对照核心纯逻辑。
 *
 * 刻意保持零文件系统、零网络、零子进程副作用：
 * 1. 公网 HTTPS 安全校验与 `view.officeapps.live.com` 嵌入/外链构造（对齐官网 `office-compare.ts`）；
 * 2. CLI 参数解析、仓库相对路径到 `--public-base` 的公网映射与缺参中文引导；
 * 3. 像素级工具栏与留白自动裁切（`detectSlideViewportCrop`）、帧就绪/稳定判定与双线性缩放；
 * 4. 动画步骤可见性、`after: 'dim'` / 强调 / 路径终态结算（严守不写 `visibility:visible` 约束）；
 * 5. `metrics.json` 与单文件自包含 `compare.html` 构建器。
 */
import { grayFromRgba, grayMetrics } from './ssim-metrics.mjs';

export const OFFICE_EMBED_ENDPOINT = 'https://view.officeapps.live.com/op/embed.aspx';
export const OFFICE_VIEW_ENDPOINT = 'https://view.officeapps.live.com/op/view.aspx';
export const OFFICE_ENGINE_NAME = 'Microsoft Office Online';
export const OFFICE_ERROR_REASON = 'office-online-open-failed';
export const OFFICE_STEP_ADVANCED_REASON = 'office-online-step-advanced-slide';
export const OFFICE_STEP_UNSUPPORTED_REASON = 'office-online-step-unsupported';
export const OFFICE_SLIDE_MISMATCH_REASON = 'office-online-slide-mismatch';

const DEFAULT_WIDTH = 1280;
const MIN_WIDTH = 320;
const MAX_WIDTH = 3840;
const DEFAULT_WAIT_MS = 6000;
const MAX_WAIT_MS = 120_000;

/* ── 公网 HTTPS 安全校验 ───────────────────────────── */

function isPrivateIpv4Tuple(a, b, c, d) {
  if (![a, b, c, d].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

/** 展开 IPv6 为 8 组 16 位无符号整数；非法地址返回 null，按非公网拒绝。 */
function expandIpv6Groups(raw) {
  if (!raw || raw.includes('%')) return null;
  let value = raw.toLowerCase();
  // 兼容末尾嵌套点分十进制 IPv4（如 ::ffff:127.0.0.1）
  const lastColon = value.lastIndexOf(':');
  if (lastColon >= 0 && value.slice(lastColon + 1).includes('.')) {
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value.slice(lastColon + 1));
    if (!ipv4) return null;
    const nums = ipv4.slice(1).map(Number);
    if (nums.some((n) => n > 255)) return null;
    const hi = ((nums[0] << 8) | nums[1]).toString(16);
    const lo = ((nums[2] << 8) | nums[3]).toString(16);
    value = `${value.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part) => {
    if (!part) return [];
    const tokens = part.split(':');
    const out = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };
  const left = parsePart(halves[0]);
  const right = halves.length === 2 ? parsePart(halves[1]) : [];
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isPrivateIpv6(host) {
  const groups = expandIpv6Groups(host);
  if (!groups) return true;
  const allZeroPrefix6 = groups.slice(0, 6).every((g) => g === 0);
  const allZeroPrefix5 = groups.slice(0, 5).every((g) => g === 0);
  // ::（未指定）与 ::1（回环）
  if (allZeroPrefix6 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) return true;
  // IPv4 映射 ::ffff:0:0/96 与已弃用 IPv4 兼容 ::/96，拆出内嵌 IPv4 复核
  if ((allZeroPrefix5 && groups[5] === 0xffff) || allZeroPrefix6) {
    return isPrivateIpv4Tuple(groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff);
  }
  // RFC 2765 IPv4-translated ::ffff:0:0:0/96（非公网可达）
  if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0xffff && groups[5] === 0) {
    return true;
  }
  // NAT64 64:ff9b::/96 与 64:ff9b:1::/48
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] <= 1) {
    if (groups[2] === 1) return true;
    if (groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
      return isPrivateIpv4Tuple(groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff);
    }
  }
  // RFC 6666 Discard-Only 100::/64
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;
  // RFC 4380 Teredo 2001::/32、RFC 5180 基准段 2001:2::/48、ORCHID 2001:10::/28 & 2001:20::/28、文档段 2001:db8::/32
  if (groups[0] === 0x2001) {
    if (groups[1] === 0x0000 || groups[1] === 0x0db8) return true;
    if (groups[1] === 0x0002 && groups[2] === 0x0000) return true;
    if ((groups[1] & 0xfff0) === 0x0010 || (groups[1] & 0xfff0) === 0x0020) return true;
  }
  // RFC 3056 / RFC 7526 6to4 2002::/16（已弃用隧道且可嵌入任意私网 IPv4）
  if (groups[0] === 0x2002) return true;
  // ULA fc00::/7、链路本地 fe80::/10、已弃用站点本地 fec0::/10、多播 ff00::/8
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  if ((groups[0] & 0xff00) === 0xff00) return true;
  return false;
}

/** 判定主机名是否属于本机、内网、保留段或非法地址。 */
export function isPrivateOrLocalHostname(rawHost) {
  if (!rawHost || typeof rawHost !== 'string') return true;
  // 去掉尾部根点，防止 localhost. 或 host.local. 绕过后缀判定
  const host = rawHost
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (
    !host
    || host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (host.includes(':')) return isPrivateIpv6(host);
  // 单标签主机名通常是内网短域名，不能作为公网地址交给外部渲染服务
  if (!host.includes('.')) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    return isPrivateIpv4Tuple(Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4]));
  }
  return false;
}

/** 仅放行不含凭据的公网 HTTPS URL，拒绝 file:/blob:/data:/http:、私网 IP、本机及带 @ 凭据段。 */
export function isPublicHttpsUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  // URL 解析器会吞掉空凭据（如 https://@example.com/a.pptx），直接检查 authority 段兜底
  const authority = raw.slice(raw.indexOf('://') + 3).split(/[/?#]/, 1)[0];
  if (authority.includes('@')) return false;
  if (isPrivateOrLocalHostname(parsed.hostname)) return false;
  return true;
}

/** 构造微软在线 PPT 嵌入预览地址；传入 `slide`（1-based）时附加 `wdSlideIndex`。 */
export function buildOfficeEmbedUrl(sampleUrl, options = {}) {
  if (!isPublicHttpsUrl(sampleUrl)) {
    throw new RangeError('仅公开 HTTPS 样本支持生成 Office 在线嵌入地址');
  }
  const { slide } = options;
  if (slide !== undefined && (!Number.isInteger(slide) || slide < 1)) {
    throw new RangeError(`无效的幻灯片页码 slide：${slide}（必须为 >= 1 的整数）`);
  }
  const base = `${OFFICE_EMBED_ENDPOINT}?src=${encodeURIComponent(sampleUrl)}`;
  return slide !== undefined ? `${base}&wdSlideIndex=${slide}` : base;
}

/** 构造微软在线 PPT 外链查看地址（view.aspx）。 */
export function buildOfficeViewUrl(sampleUrl) {
  if (!isPublicHttpsUrl(sampleUrl)) {
    throw new RangeError('仅公开 HTTPS 样本支持生成 Office 在线查看地址');
  }
  return `${OFFICE_VIEW_ENDPOINT}?src=${encodeURIComponent(sampleUrl)}`;
}

/**
 * 将仓库相对路径拼接到 `--public-base` 公网前缀上。
 * 拒绝越出仓库根的路径（`..` 或绝对路径）与非公网前缀，避免误把本机路径外发。
 */
export function resolvePublicUrlFromBase(publicBase, repoRelativePath) {
  if (!isPublicHttpsUrl(publicBase)) {
    throw new RangeError(`--public-base 必须是公网 HTTPS 地址：${publicBase}`);
  }
  if (!repoRelativePath || typeof repoRelativePath !== 'string') {
    throw new RangeError('缺少用于拼接 --public-base 的仓库相对路径');
  }
  const normalized = repoRelativePath.replaceAll('\\', '/').replace(/^\.\//, '');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new RangeError(`文件路径位于仓库之外，无法用 --public-base 映射：${repoRelativePath}`);
  }
  const segments = normalized.split('/').filter((segment) => segment.length > 0 && segment !== '.');
  if (!segments.length || segments.some((segment) => segment === '..')) {
    throw new RangeError(`文件路径越出仓库根目录，无法用 --public-base 映射：${repoRelativePath}`);
  }
  const baseUrl = new URL(publicBase);
  if (baseUrl.search || baseUrl.hash) {
    throw new RangeError(`--public-base 不得包含查询串或锚点：${publicBase}`);
  }
  const prefix = baseUrl.pathname.replace(/\/+$/, '');
  baseUrl.pathname = `${prefix}/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
  const resolved = baseUrl.href;
  if (!isPublicHttpsUrl(resolved)) {
    throw new RangeError(`拼接得到的公网地址不合法：${resolved}`);
  }
  return resolved;
}

/* ── CLI 参数解析与来源分流 ─────────────────────────── */

/** 判断输入字符串是否带有 URI scheme（排除 Windows 盘符 `C:\`）。 */
export function looksLikeUrl(input) {
  return typeof input === 'string' && /^[a-z][a-z0-9+.-]*:/i.test(input) && !/^[a-z]:[\\/]/i.test(input);
}

function parseIntOption(name, raw, min, max) {
  if (!/^-?\d+$/.test(String(raw))) {
    throw new RangeError(`参数 ${name} 需要整数，收到：${raw}`);
  }
  const value = Number.parseInt(raw, 10);
  if (value < min || value > max) {
    throw new RangeError(`参数 ${name} 超出范围 [${min}, ${max}]：${value}`);
  }
  return value;
}

/** 解析 `compare-office.mjs` 的 CLI 参数，不做任何 I/O。 */
export function parseCompareOfficeArgs(argv) {
  const options = {
    help: false,
    input: null,
    publicUrl: null,
    publicBase: null,
    reference: null,
    slide: 1,
    step: null,
    width: DEFAULT_WIDTH,
    waitMs: DEFAULT_WAIT_MS,
    outDir: null,
  };
  const valueFlags = new Set(['--public-url', '--public-base', '--reference', '--slide', '--step', '--width', '--wait-ms', '--out']);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      options.help = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      const flag = eq >= 0 ? token.slice(0, eq) : token;
      if (!valueFlags.has(flag)) {
        throw new RangeError(`未知参数：${flag}`);
      }
      const value = eq >= 0 ? token.slice(eq + 1) : argv[++i];
      if (value === undefined || (eq < 0 && value.startsWith('--'))) {
        throw new RangeError(`参数 ${flag} 缺少取值`);
      }
      switch (flag) {
        case '--public-url':
          options.publicUrl = value;
          break;
        case '--public-base':
          options.publicBase = value;
          break;
        case '--reference':
          options.reference = value;
          break;
        case '--slide':
          options.slide = parseIntOption('--slide', value, 1, 9999);
          break;
        case '--step':
          options.step = parseIntOption('--step', value, 0, 9999);
          break;
        case '--width':
          options.width = parseIntOption('--width', value, MIN_WIDTH, MAX_WIDTH);
          break;
        case '--wait-ms':
          options.waitMs = parseIntOption('--wait-ms', value, 0, MAX_WAIT_MS);
          break;
        case '--out':
          options.outDir = value;
          break;
      }
      continue;
    }
    if (options.input !== null) {
      throw new RangeError(`仅支持一个输入文件或公网 URL，多余参数：${token}`);
    }
    options.input = token;
  }
  if (options.help) return options;
  if (!options.input) {
    throw new RangeError('缺少输入文件或公网 HTTPS PPTX/PPT 地址');
  }
  if (options.publicUrl && options.publicBase) {
    throw new RangeError('--public-url 与 --public-base 不能同时使用');
  }
  if (options.publicUrl && !isPublicHttpsUrl(options.publicUrl)) {
    throw new RangeError(`--public-url 必须是无凭据的公网 HTTPS 地址：${options.publicUrl}`);
  }
  if (options.publicBase && !isPublicHttpsUrl(options.publicBase)) {
    throw new RangeError(`--public-base 必须是无凭据的公网 HTTPS 地址：${options.publicBase}`);
  }
  return options;
}

/** 从文件名或 URL 派生安全的输出目录名。 */
export function sanitizeDeckName(input) {
  let raw = String(input ?? 'deck');
  if (looksLikeUrl(raw)) {
    try {
      const parsed = new URL(raw);
      const last = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() ?? 'deck');
      raw = last;
    } catch {
      raw = 'deck';
    }
  } else {
    raw = raw.replaceAll('\\', '/').split('/').filter(Boolean).pop() ?? 'deck';
  }
  const stem = raw.replace(/\.[^.]+$/, '');
  const safe = stem.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return safe || 'deck';
}

/**
 * 解析输入来源与公网地址映射：
 * - `office-online`：具备公网 HTTPS 地址且未传 `--reference`，由无头 Chrome 抓取 `embed.aspx`；
 * - `local-reference`：传入 `--reference <png>`，直接拿本地参考图（如 OneDrive PowerPoint Web 截图）离线对照；
 * - `missing-public-url`：仅传了本地文件且既无公网地址也无 `--reference`，需要提示用户补全。
 */
export function resolveCompareSource(args, { repoRelativePath = null } = {}) {
  const inputIsUrl = looksLikeUrl(args.input);
  let publicUrl = args.publicUrl ?? null;

  if (inputIsUrl) {
    if (!isPublicHttpsUrl(args.input)) {
      throw new RangeError(`输入地址必须是无凭据的公网 HTTPS URL：${args.input}`);
    }
    if (publicUrl && publicUrl !== args.input) {
      throw new RangeError('输入本身已是公网 URL，与不同的 --public-url 冲突');
    }
    if (args.publicBase) {
      throw new RangeError('输入本身已是公网 URL，不需要同时指定 --public-base');
    }
    publicUrl = args.input;
  } else if (!publicUrl && args.publicBase) {
    publicUrl = resolvePublicUrlFromBase(args.publicBase, repoRelativePath ?? args.input);
  }

  const embedUrl = publicUrl ? buildOfficeEmbedUrl(publicUrl, { slide: args.slide }) : null;
  const externalUrl = publicUrl ? buildOfficeViewUrl(publicUrl) : null;

  if (args.reference) {
    return {
      mode: 'local-reference',
      inputIsUrl,
      publicUrl,
      embedUrl,
      externalUrl,
      referencePath: args.reference,
      deckName: sanitizeDeckName(args.input),
    };
  }
  if (publicUrl) {
    return {
      mode: 'office-online',
      inputIsUrl,
      publicUrl,
      embedUrl,
      externalUrl,
      referencePath: null,
      deckName: sanitizeDeckName(args.input),
    };
  }
  return {
    mode: 'missing-public-url',
    inputIsUrl: false,
    publicUrl: null,
    embedUrl: null,
    externalUrl: null,
    referencePath: null,
    deckName: sanitizeDeckName(args.input),
  };
}

/** 构造缺公网地址时的中文使用引导。 */
export function formatMissingPublicUrlHelp(inputPath = '<文件.pptx>') {
  return [
    '当前默认渲染真值对照使用微软在线 PPT（Microsoft Office Online，view.officeapps.live.com）。',
    `本地文件「${inputPath}」不会自动上传到外部服务，请按以下任一方式提供真值来源：`,
    '',
    '  1. 传入该文件的公网 HTTPS 地址（或直接把公网 HTTPS URL 作为第一个参数）：',
    `     npm run compare -- ${inputPath} --public-url https://example.com/path/to/deck.pptx`,
    '',
    '  2. 按仓库公网静态前缀映射相对路径（例如 GitHub Pages / raw 公开地址）：',
    `     npm run compare -- ${inputPath} --public-base https://example.com/repo`,
    '',
    '  3. 无需公网托管：在已登录的 OneDrive / PowerPoint for the Web 打开后截图，直接离线量化对比：',
    `     npm run compare -- ${inputPath} --reference /path/to/office-web.png`,
    '',
    '  4. 纯离线本地备选（LibreOffice 近似渲染）：',
    `     npm run compare:libreoffice -- ${inputPath}`,
    '',
    '  注：Windows PowerPoint 真机验收保持独立不变（npm run test:edit:powerpoint）。',
  ].join('\n');
}

/* ── 像素级自动裁切与帧就绪探测 ─────────────────────── */

function rgbDist(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function rgbChroma(c) {
  return Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
}

function pixelAt(rgba, width, x, y) {
  const o = (y * width + x) * 4;
  return [rgba[o], rgba[o + 1], rgba[o + 2]];
}

function medianRgb(samples) {
  if (!samples.length) return [0, 0, 0];
  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const mid = samples.length >> 1;
  return [rs[mid], gs[mid], bs[mid]];
}

function dominantRgb(samples) {
  if (!samples.length) return { color: [0, 0, 0], ratio: 0 };
  const buckets = new Map();
  for (const s of samples) {
    const key = ((s[0] >> 2) << 12) | ((s[1] >> 2) << 6) | (s[2] >> 2);
    let entry = buckets.get(key);
    if (!entry) {
      entry = { count: 0, r: 0, g: 0, b: 0 };
      buckets.set(key, entry);
    }
    entry.count++;
    entry.r += s[0];
    entry.g += s[1];
    entry.b += s[2];
  }
  let best = null;
  for (const entry of buckets.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  const color = [Math.round(best.r / best.count), Math.round(best.g / best.count), Math.round(best.b / best.count)];
  let matched = 0;
  for (const s of samples) {
    if (rgbDist(s, color) <= 8) matched++;
  }
  return { color, ratio: matched / samples.length };
}

function fitCenteredAspectRect(x0, y0, w, h, aspectRatio) {
  if (w / h > aspectRatio) {
    const fitH = h;
    const fitW = Math.max(1, Math.min(w, Math.round(fitH * aspectRatio)));
    return { x: x0 + Math.floor((w - fitW) / 2), y: y0, width: fitW, height: fitH };
  }
  const fitW = w;
  const fitH = Math.max(1, Math.min(h, Math.round(fitW / aspectRatio)));
  return { x: x0, y: y0 + Math.floor((h - fitH) / 2), width: fitW, height: fitH };
}

/** 检查整行是否横跨全宽（含左右端点）近乎单色，用于识别紧贴视口外缘的 1~2px iframe 外框，不误伤页内局部细线。 */
function isFullWidthUniformRow(rgba, width, y, step) {
  const samples = [];
  for (let x = 0; x < width; x += step) samples.push(pixelAt(rgba, width, x, y));
  const dom = dominantRgb(samples);
  if (dom.ratio < 0.95) return false;
  const edgeSpan = Math.min(4, width);
  for (let dx = 0; dx < edgeSpan; dx++) {
    if (rgbDist(pixelAt(rgba, width, dx, y), dom.color) > 10) return false;
    if (rgbDist(pixelAt(rgba, width, width - 1 - dx, y), dom.color) > 10) return false;
  }
  return true;
}

/** 检查整列在指定垂直区间内是否近乎单色。 */
function analyzeVerticalColumn(rgba, width, x, yStart, yEnd, step) {
  const samples = [];
  for (let y = yStart; y <= yEnd; y += step) samples.push(pixelAt(rgba, width, x, y));
  return dominantRgb(samples);
}

/** 扫描矩形内部相对中性背景的幻灯片边界，并过五道守卫防误裁深色/纯白/已对齐页内大卡片。 */
function detectSlideBoxInStage(rgba, width, stageTop, stageBottom, aspectRatio, { allowFourSidedInset = true } = {}) {
  const stageH = stageBottom - stageTop;
  if (stageH < 16 || width < 16) return null;

  const yMidStart = stageTop + Math.floor(stageH * 0.2);
  const yMidEnd = stageTop + Math.ceil(stageH * 0.8);
  const xMidStart = Math.floor(width * 0.2);
  const xMidEnd = Math.ceil(width * 0.8);
  const yStep = Math.max(1, Math.floor((yMidEnd - yMidStart) / 120));
  const xStep = Math.max(1, Math.floor((xMidEnd - xMidStart) / 160));

  // 舞台尺寸足够大时避开最外 1px iframe 边框采样（例如 Office Online embed 视图的 1px 灰/橙框）
  const edgeInsetX = width >= 24 ? 1 : 0;
  const edgeInsetY = stageH >= 24 ? 1 : 0;
  const sampleSpan = 4;

  const sideSamples = [];
  for (let y = yMidStart; y < yMidEnd; y += yStep) {
    for (let dx = edgeInsetX; dx < Math.min(edgeInsetX + sampleSpan, width); dx++) {
      sideSamples.push(pixelAt(rgba, width, dx, y));
      sideSamples.push(pixelAt(rgba, width, width - 1 - dx, y));
    }
  }
  const topBotSamples = [];
  for (let x = xMidStart; x < xMidEnd; x += xStep) {
    for (let dy = edgeInsetY; dy < Math.min(edgeInsetY + sampleSpan, stageH); dy++) {
      topBotSamples.push(pixelAt(rgba, width, x, stageTop + dy));
      topBotSamples.push(pixelAt(rgba, width, x, stageBottom - 1 - dy));
    }
  }

  const sideDom = dominantRgb(sideSamples);
  const tbDom = dominantRgb(topBotSamples);
  // 守卫 1：查看器舞台留白必然是低饱和度中性色（黑/深灰/浅灰/白），有色幻灯片底色绝不裁切
  const sideOk = sideDom.ratio >= 0.85 && rgbChroma(sideDom.color) <= 22;
  const tbOk = tbDom.ratio >= 0.85 && rgbChroma(tbDom.color) <= 22;
  if (!sideOk && !tbOk) return null;

  // 舞台偏高时优先按上下 letterbox 背景色扫描，舞台偏宽时优先按左右 pillarbox 背景色扫描，
  // 避免白底满宽幻灯片把上下纯黑 letterbox 误判成内容区。
  const stageRatio = width / stageH;
  const bgCandidates = [];
  if (sideOk && tbOk) {
    if (rgbDist(sideDom.color, tbDom.color) <= 16) {
      bgCandidates.push(sideDom.color);
    } else if (stageRatio < aspectRatio - 0.01) {
      bgCandidates.push(tbDom.color, sideDom.color);
    } else {
      bgCandidates.push(sideDom.color, tbDom.color);
    }
  } else {
    bgCandidates.push(sideOk ? sideDom.color : tbDom.color);
  }

  const BG_TOL = 6;
  const rowThreshold = Math.max(3, Math.floor(width * 0.005));

  const scanForBg = (bg) => {
    const isRowNonBg = (y) => {
      let count = 0;
      for (let x = 0; x < width; x++) {
        if (rgbDist(pixelAt(rgba, width, x, y), bg) > BG_TOL) {
          count++;
          if (count >= rowThreshold) return true;
        }
      }
      return false;
    };

    // 若舞台紧贴顶/底缘存在 1~2px 整宽单色外框且紧邻 >=4 行纯背景留白，先跳过该外框行
    let scanTop = stageTop;
    let scanBottom = stageBottom - 1;
    const frameCheckStep = Math.max(1, Math.floor(width / 160));
    if (scanBottom - scanTop >= 24) {
      for (const thickness of [1, 2]) {
        let allBorder = true;
        for (let dy = 0; dy < thickness; dy++) {
          if (!isRowNonBg(stageTop + dy) || !isFullWidthUniformRow(rgba, width, stageTop + dy, frameCheckStep)) {
            allBorder = false;
            break;
          }
        }
        if (allBorder) {
          let bgRun = true;
          for (let dy = thickness; dy < thickness + 4; dy++) {
            if (isRowNonBg(stageTop + dy)) {
              bgRun = false;
              break;
            }
          }
          if (bgRun) {
            scanTop = stageTop + thickness;
            break;
          }
        }
      }
      for (const thickness of [1, 2]) {
        let allBorder = true;
        for (let dy = 0; dy < thickness; dy++) {
          const y = stageBottom - 1 - dy;
          if (!isRowNonBg(y) || !isFullWidthUniformRow(rgba, width, y, frameCheckStep)) {
            allBorder = false;
            break;
          }
        }
        if (allBorder) {
          let bgRun = true;
          for (let dy = thickness; dy < thickness + 4; dy++) {
            if (isRowNonBg(stageBottom - 1 - dy)) {
              bgRun = false;
              break;
            }
          }
          if (bgRun) {
            scanBottom = stageBottom - 1 - thickness;
            break;
          }
        }
      }
    }

    let minY = -1;
    let maxY = -1;
    for (let y = scanTop; y <= scanBottom; y++) {
      if (isRowNonBg(y)) {
        if (minY < 0) minY = y;
        maxY = y;
      }
    }
    if (minY < 0 || maxY - minY + 1 < 16) return null;

    const boxH = maxY - minY + 1;
    const colThreshold = Math.max(3, Math.floor(boxH * 0.005));
    const isColNonBg = (x) => {
      let count = 0;
      for (let y = minY; y <= maxY; y++) {
        if (rgbDist(pixelAt(rgba, width, x, y), bg) > BG_TOL) {
          count++;
          if (count >= colThreshold) return true;
        }
      }
      return false;
    };

    let scanLeft = 0;
    let scanRight = width - 1;
    const colSampleStep = Math.max(1, Math.floor(boxH / 120));
    if (width >= 24) {
      if (
        isColNonBg(0)
        && analyzeVerticalColumn(rgba, width, 0, minY, maxY, colSampleStep).ratio >= 0.9
        && !isColNonBg(1)
        && !isColNonBg(2)
        && !isColNonBg(3)
        && !isColNonBg(4)
      ) {
        scanLeft = 1;
      }
      if (
        isColNonBg(width - 1)
        && analyzeVerticalColumn(rgba, width, width - 1, minY, maxY, colSampleStep).ratio >= 0.9
        && !isColNonBg(width - 2)
        && !isColNonBg(width - 3)
        && !isColNonBg(width - 4)
        && !isColNonBg(width - 5)
      ) {
        scanRight = width - 2;
      }
    }

    let minX = -1;
    let maxX = -1;
    for (let x = scanLeft; x <= scanRight; x++) {
      if (isColNonBg(x)) {
        if (minX < 0) minX = x;
        maxX = x;
      }
    }
    if (minX < 0 || maxX - minX + 1 < 16) return null;

    // 剥离满宽 iframe 左右两侧对称的 1px 单色外框（例如 Office Online embed 的 1px 灰/橙边框）
    if (minX === 0 && maxX === width - 1 && width >= 24) {
      const leftBorder = analyzeVerticalColumn(rgba, width, 0, minY, maxY, colSampleStep);
      const rightBorder = analyzeVerticalColumn(rgba, width, width - 1, minY, maxY, colSampleStep);
      if (leftBorder.ratio >= 0.9 && rightBorder.ratio >= 0.9 && rgbDist(leftBorder.color, rightBorder.color) <= 10) {
        let diffSum = 0;
        let diffCount = 0;
        for (let y = minY; y <= maxY; y += colSampleStep) {
          diffSum += rgbDist(pixelAt(rgba, width, 0, y), pixelAt(rgba, width, 1, y));
          diffSum += rgbDist(pixelAt(rgba, width, width - 1, y), pixelAt(rgba, width, width - 2, y));
          diffCount += 2;
        }
        if (diffCount > 0 && diffSum / diffCount >= 16) {
          minX = 1;
          maxX = width - 2;
        }
      }
    }

    const boxW = maxX - minX + 1;
    // 守卫 2：紧轴填充率（查看器里的幻灯片至少在一轴上充满舞台 80% 以上，防止误裁居中卡片）
    const fillRatio = Math.max(boxW / width, boxH / stageH);
    if (fillRatio < 0.8) return null;

    // 守卫 2.5：舞台本身已对齐目标比例（或原图已对齐且未剥工具栏）时，禁止把四边同时内缩的页内大卡片误裁为舞台留白
    const mLeft = minX;
    const mRight = width - 1 - maxX;
    const mTop = minY - stageTop;
    const mBottom = stageBottom - 1 - maxY;
    const fourSidedInset = mLeft > 4 && mRight > 4 && mTop > 4 && mBottom > 4;
    if (!allowFourSidedInset && fourSidedInset) return null;

    // 守卫 3：宽高比贴合目标幻灯片比例（允许 6% 误差，覆盖抗锯齿与细阴影）
    const boxRatio = boxW / boxH;
    const ratioErr = Math.abs(boxRatio - aspectRatio) / aspectRatio;
    if (ratioErr > 0.06) return null;

    // 守卫 4：在舞台中大致居中，且每条被裁进 >2px 的边必须有连续直线轮廓（>=65% 像素异于背景）
    const cxErr = Math.abs(minX + boxW / 2 - width / 2) / width;
    const cyErr = Math.abs(minY + boxH / 2 - (stageTop + stageH / 2)) / stageH;
    if (cxErr > 0.12 || cyErr > 0.12) return null;

    const edgeCoverageVertical = (edgeX, inwardDir) => {
      const innerX = Math.max(0, Math.min(width - 1, edgeX + inwardDir));
      let hits = 0;
      const step = Math.max(1, Math.floor(boxH / 200));
      let total = 0;
      for (let y = minY; y <= maxY; y += step) {
        total++;
        const d = Math.max(rgbDist(pixelAt(rgba, width, edgeX, y), bg), rgbDist(pixelAt(rgba, width, innerX, y), bg));
        if (d > BG_TOL) hits++;
      }
      return total ? hits / total : 0;
    };
    const edgeCoverageHorizontal = (edgeY, inwardDir) => {
      const innerY = Math.max(stageTop, Math.min(stageBottom - 1, edgeY + inwardDir));
      let hits = 0;
      const step = Math.max(1, Math.floor(boxW / 200));
      let total = 0;
      for (let x = minX; x <= maxX; x += step) {
        total++;
        const d = Math.max(rgbDist(pixelAt(rgba, width, x, edgeY), bg), rgbDist(pixelAt(rgba, width, x, innerY), bg));
        if (d > BG_TOL) hits++;
      }
      return total ? hits / total : 0;
    };

    if (minX > 2 && edgeCoverageVertical(minX, 1) < 0.65) return null;
    if (maxX < width - 3 && edgeCoverageVertical(maxX, -1) < 0.65) return null;
    if (minY > stageTop + 2 && edgeCoverageHorizontal(minY, 1) < 0.65) return null;
    if (maxY < stageBottom - 3 && edgeCoverageHorizontal(maxY, -1) < 0.65) return null;

    // 轻微校正几像素的抗锯齿或 1~2px 阴影毛边，使其精确对齐目标宽高比
    let x = minX;
    let y = minY;
    let w = boxW;
    let h = boxH;
    if (ratioErr > 0.005) {
      if (w / h > aspectRatio) {
        const targetW = Math.max(1, Math.round(h * aspectRatio));
        x += Math.floor((w - targetW) / 2);
        w = targetW;
      } else {
        const targetH = Math.max(1, Math.round(w / aspectRatio));
        y += Math.floor((h - targetH) / 2);
        h = targetH;
      }
      x = Math.max(0, Math.min(width - 1, x));
      y = Math.max(stageTop, Math.min(stageBottom - 1, y));
      w = Math.max(1, Math.min(width - x, w));
      h = Math.max(1, Math.min(stageBottom - y, h));
    }

    return {
      x,
      y,
      width: w,
      height: h,
      sideMargins: Math.min(minX, width - 1 - maxX),
    };
  };

  for (const bg of bgCandidates) {
    const found = scanForBg(bg);
    if (found) return found;
  }
  return null;
}

/** 探测上下工具栏 / 顶栏条带（支持异色工具栏与同色留白缝隙工具栏两种形态）。 */
function detectChromeBars(rgba, width, height) {
  const xStep = Math.max(1, Math.floor(width / 240));
  const rowEdgeLeft = new Array(height);
  const rowEdgeRight = new Array(height);
  const seamDiff = new Float64Array(height);
  const edgeWidth = Math.min(6, width);

  for (let y = 0; y < height; y++) {
    const lefts = [];
    const rights = [];
    for (let dx = 0; dx < edgeWidth; dx++) {
      lefts.push(pixelAt(rgba, width, dx, y));
      rights.push(pixelAt(rgba, width, width - 1 - dx, y));
    }
    rowEdgeLeft[y] = medianRgb(lefts);
    rowEdgeRight[y] = medianRgb(rights);
    if (y > 0) {
      let diff = 0;
      let count = 0;
      for (let x = 0; x < width; x += xStep) {
        count++;
        if (rgbDist(pixelAt(rgba, width, x, y), pixelAt(rgba, width, x, y - 1)) >= 6) diff++;
      }
      seamDiff[y] = count ? diff / count : 0;
    }
  }

  const analyzeBand = (yStart, yEnd) => {
    const innerStart = Math.min(yEnd - 1, yStart + 2);
    const innerEnd = Math.max(innerStart + 1, yEnd - 2);
    const samples = [];
    const edgeSamples = [];
    const yStride = Math.max(1, Math.floor((innerEnd - innerStart) / 24));
    for (let y = innerStart; y < innerEnd; y += yStride) {
      for (let x = 0; x < width; x += xStep) {
        samples.push(pixelAt(rgba, width, x, y));
      }
      edgeSamples.push(rowEdgeLeft[y], rowEdgeRight[y]);
    }
    const dom = dominantRgb(samples);
    const edgeMatch = edgeSamples.filter((c) => rgbDist(c, dom.color) <= 10).length / Math.max(1, edgeSamples.length);
    return {
      color: dom.color,
      ratio: dom.ratio,
      chroma: rgbChroma(dom.color),
      edgeMatch,
    };
  };

  // 形态 1：异色 / 带全宽分隔线的底部工具栏与顶部栏
  const minBar = 14;
  const maxBottomBar = Math.floor(height * 0.16);
  const maxTopBar = Math.floor(height * 0.14);

  let bottomSeam = null;
  for (let y = Math.max(1, height - maxBottomBar); y <= height - minBar; y++) {
    const band = analyzeBand(y, height);
    if (band.chroma > 24 || band.ratio < 0.52 || band.edgeMatch < 0.72) continue;
    // 真正的浏览器/Office 工具栏横跨整幅视口，首行左右外缘必须已落入工具栏底色，
    // 且与紧邻上一行在左右外缘均发生跳变（防页内居中大卡片的上下边误触发全宽接缝）。
    if (rgbDist(rowEdgeLeft[y], band.color) > 10 || rgbDist(rowEdgeRight[y], band.color) > 10) continue;
    const edgeShift = rgbDist(rowEdgeLeft[y - 1], band.color) >= 6 && rgbDist(rowEdgeRight[y - 1], band.color) >= 6;
    const dividerAbove =
      y > 1
      && seamDiff[y - 1] >= 0.9
      && rgbDist(rowEdgeLeft[y - 1], rowEdgeLeft[y - 2]) >= 6
      && rgbDist(rowEdgeRight[y - 1], rowEdgeRight[y - 2]) >= 6;
    if (!edgeShift && !dividerAbove) continue;
    bottomSeam = { y: dividerAbove ? y - 1 : y, kind: 'seam' };
    break;
  }

  let topSeam = null;
  for (let y = Math.min(height - 1, maxTopBar); y >= minBar; y--) {
    const band = analyzeBand(0, y);
    if (band.chroma > 24 || band.ratio < 0.52 || band.edgeMatch < 0.72) continue;
    if (rgbDist(rowEdgeLeft[y - 1], band.color) > 10 || rgbDist(rowEdgeRight[y - 1], band.color) > 10) continue;
    const edgeShift = rgbDist(rowEdgeLeft[y], band.color) >= 6 && rgbDist(rowEdgeRight[y], band.color) >= 6;
    const dividerBelow =
      y + 1 < height
      && seamDiff[y + 1] >= 0.9
      && rgbDist(rowEdgeLeft[y], rowEdgeLeft[y + 1]) >= 6
      && rgbDist(rowEdgeRight[y], rowEdgeRight[y + 1]) >= 6;
    if (!edgeShift && !dividerBelow) continue;
    // 顶部近乎纯单色（无按钮/标题纹理）且与底部对称同色的窄条属于舞台 letterbox，不是顶部工具栏
    if (band.ratio >= 0.985) {
      const mirrorEnd = bottomSeam ? bottomSeam.y : height;
      const mirrorStart = Math.max(y + 1, mirrorEnd - Math.min(Math.max(y, 8), 24));
      if (mirrorEnd - mirrorStart >= 4) {
        const mirrorBand = analyzeBand(mirrorStart, mirrorEnd);
        if (mirrorBand.ratio >= 0.85 && rgbDist(mirrorBand.color, band.color) <= 10) {
          continue;
        }
      }
    }
    topSeam = { y: dividerBelow ? y + 1 : y, kind: 'seam' };
    break;
  }

  // 形态 2：工具栏与舞台同色（例如都是 #212121），中间被纯舞台背景缝隙（>=4px）隔开
  const midStart = Math.floor(height * 0.25);
  const midEnd = Math.ceil(height * 0.75);
  const midEdges = [];
  for (let y = midStart; y < midEnd; y += Math.max(1, Math.floor((midEnd - midStart) / 60))) {
    midEdges.push(rowEdgeLeft[y], rowEdgeRight[y]);
  }
  const stageDom = dominantRgb(midEdges);
  let bottomGap = null;
  let topGap = null;
  if (stageDom.ratio >= 0.85 && rgbChroma(stageDom.color) <= 22) {
    const bg = stageDom.color;
    const isBlankRow = (y) => {
      let nonBg = 0;
      for (let x = 0; x < width; x += xStep) {
        if (rgbDist(pixelAt(rgba, width, x, y), bg) > 6) {
          nonBg++;
          if (nonBg > 1) return false;
        }
      }
      return true;
    };
    const bandMatchesStageEdge = (yStart, yEnd) => {
      let matched = 0;
      let total = 0;
      for (let y = yStart; y < yEnd; y++) {
        total += 2;
        if (rgbDist(rowEdgeLeft[y], bg) <= 12) matched++;
        if (rgbDist(rowEdgeRight[y], bg) <= 12) matched++;
      }
      return total > 0 && matched / total >= 0.75;
    };
    // 找主内容与上下薄条带之间的连续纯背景缝隙
    const runs = [];
    let runStart = -1;
    for (let y = 0; y < height; y++) {
      if (!isBlankRow(y)) {
        if (runStart < 0) runStart = y;
      } else if (runStart >= 0) {
        runs.push({ start: runStart, end: y });
        runStart = -1;
      }
    }
    if (runStart >= 0) runs.push({ start: runStart, end: height });
    if (runs.length >= 2) {
      let mainIdx = 0;
      for (let i = 1; i < runs.length; i++) {
        if (runs[i].end - runs[i].start > runs[mainIdx].end - runs[mainIdx].start) mainIdx = i;
      }
      const mainRun = runs[mainIdx];
      const edgeBandTol = Math.max(24, Math.floor(height * 0.04));
      if (mainRun.end - mainRun.start >= height * 0.45) {
        if (mainIdx < runs.length - 1) {
          const tailStart = runs[mainIdx + 1].start;
          const tailEnd = runs[runs.length - 1].end;
          const gap = tailStart - mainRun.end;
          const tailHeight = height - tailStart;
          // 真正的同色底部工具栏紧贴视口底缘且左右外缘底色与舞台一致（防把异色底黑边+深灰底栏误判为白底工具栏）
          if (
            gap >= 4
            && tailHeight <= Math.floor(height * 0.14)
            && height - tailEnd <= edgeBandTol
            && bandMatchesStageEdge(tailStart, tailEnd)
          ) {
            bottomGap = { y: tailStart, kind: 'gap' };
          }
        }
        if (mainIdx > 0) {
          const headStart = runs[0].start;
          const headEnd = runs[mainIdx - 1].end;
          const gap = mainRun.start - headEnd;
          if (gap >= 4 && headEnd <= Math.floor(height * 0.14) && headStart <= edgeBandTol && bandMatchesStageEdge(headStart, headEnd)) {
            topGap = { y: headEnd, kind: 'gap' };
          }
        }
      }
    }
  }

  return {
    topCandidates: [topGap, topSeam].filter(Boolean),
    bottomCandidates: [bottomGap, bottomSeam].filter(Boolean),
  };
}

/**
 * 纯像素级微软在线查看器画布自动裁切算法。
 *
 * 从整页截图中剥离外围工具栏与深灰/黑色/纯白舞台留白，并按幻灯片实际宽高比对齐画布；
 * 对已对齐截图、深色主题页、纯色底页及页内自带页脚条的页面保持保守不误裁。
 */
export function detectSlideViewportCrop(rgba, width, height, aspectRatio = 16 / 9) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`无效图像尺寸：${width}×${height}`);
  }
  if (!rgba || rgba.length < width * height * 4) {
    throw new RangeError('RGBA 像素缓冲区长度不足');
  }
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) {
    throw new RangeError(`无效宽高比：${aspectRatio}`);
  }

  const fullRatioErr = Math.abs(width / height - aspectRatio) / aspectRatio;
  const { topCandidates, bottomCandidates } = detectChromeBars(rgba, width, height);

  // 评估剥离上下工具栏的候选组合，严防把幻灯片自带页眉/页脚或内部图例误判为浏览器工具栏
  const evaluateStage = (topBar, bottomBar) => {
    const stageTop = topBar ? topBar.y : 0;
    const stageBottom = bottomBar ? bottomBar.y : height;
    const stageH = stageBottom - stageTop;
    if (stageH < Math.max(32, Math.floor(height * 0.6))) return null;
    const stripped = stageTop > 0 || stageBottom < height;
    const stageRatioErr = Math.abs(width / stageH - aspectRatio) / aspectRatio;
    // 原图已对齐且未去栏时，不再向内裁切任何边距（避免误裁带留白边框的真实幻灯片）
    if (!stripped && fullRatioErr <= 0.02) {
      return { stageTop, stageBottom, box: null, justified: true, score: 0 };
    }
    const allowFourSidedInset = stageRatioErr > 0.02;
    const box = detectSlideBoxInStage(rgba, width, stageTop, stageBottom, aspectRatio, { allowFourSidedInset });
    if (!stripped) return { stageTop, stageBottom, box, justified: true, score: box ? 2 : 0 };

    const improvesAspect = fullRatioErr > 0.02 && (stageRatioErr <= 0.025 || stageRatioErr < fullRatioErr * 0.75);
    const revealsSideMargins = Boolean(box && box.sideMargins >= 6);
    // 无论是异色接缝还是同色缝隙工具栏，都必须带来明确的宽高比改善，或揭露出真实的居中留白舞台盒；
    // 绝不在原图已对齐且未检出舞台盒时反向恶化裁切。
    if (!improvesAspect && !revealsSideMargins) return null;

    let score = 1;
    if (box) score += 4;
    if (improvesAspect) score += 3 - Math.min(2, stageRatioErr * 20);
    if (revealsSideMargins) score += 2;
    return { stageTop, stageBottom, box, justified: true, score };
  };

  const trials = [];
  for (const t of [null, ...topCandidates]) {
    for (const b of [null, ...bottomCandidates]) {
      if (!t && !b) continue;
      const result = evaluateStage(t, b);
      if (result) trials.push(result);
    }
  }
  trials.sort((a, b) => b.score - a.score);
  const baseStage = evaluateStage(null, null);

  let chosen = trials[0] ?? baseStage;
  // 若未去栏时已检出清晰整幅幻灯片且去栏未带来更好对齐，优先更保守方案
  if (trials.length && baseStage?.box && !trials[0].box && fullRatioErr <= 0.02) {
    chosen = baseStage;
  }

  const stageTop = chosen.stageTop;
  const stageBottom = chosen.stageBottom;
  const stageH = stageBottom - stageTop;
  const strippedChrome = stageTop > 0 || stageBottom < height;

  if (chosen.box) {
    const { x, y, width: w, height: h } = chosen.box;
    const cropped = !(x === 0 && y === 0 && w === width && h === height);
    return {
      x,
      y,
      width: w,
      height: h,
      cropped,
      confidence: 'high',
      reason: strippedChrome ? 'toolbar-and-bounds-cropped' : 'detected-slide-bounds',
    };
  }

  if (strippedChrome) {
    const fitted = fitCenteredAspectRect(0, stageTop, width, stageH, aspectRatio);
    return {
      ...fitted,
      cropped: !(fitted.x === 0 && fitted.y === 0 && fitted.width === width && fitted.height === height),
      confidence: 'medium',
      reason: 'toolbar-stripped-aspect-fit',
    };
  }

  if (fullRatioErr > 0.02) {
    const fitted = fitCenteredAspectRect(0, 0, width, height, aspectRatio);
    return {
      ...fitted,
      cropped: !(fitted.x === 0 && fitted.y === 0 && fitted.width === width && fitted.height === height),
      confidence: 'medium',
      reason: 'aspect-ratio-center-fit',
    };
  }

  return {
    x: 0,
    y: 0,
    width,
    height,
    cropped: false,
    confidence: 'high',
    reason: 'already-aligned',
  };
}

/** 按指定矩形裁切 RGBA 缓冲区。 */
export function cropRgba(rgba, width, height, rect) {
  const x0 = Math.max(0, Math.min(width - 1, Math.round(rect.x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.round(rect.y)));
  const cw = Math.max(1, Math.min(width - x0, Math.round(rect.width)));
  const ch = Math.max(1, Math.min(height - y0, Math.round(rect.height)));
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcStart = ((y0 + y) * width + x0) * 4;
    const dstStart = y * cw * 4;
    out.set(rgba.subarray(srcStart, srcStart + cw * 4), dstStart);
  }
  return { data: out, width: cw, height: ch };
}

/** 纯 JS 双线性缩放 RGBA，将参考图与待测图对齐到同一像素网格后计算量化指标。 */
export function resizeRgbaBilinear(rgba, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return new Uint8Array(rgba);
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let dy = 0; dy < dstH; dy++) {
    const sy = Math.max(0, Math.min(srcH - 1, (dy + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const wy = sy - y0;
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.max(0, Math.min(srcW - 1, (dx + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const wx = sx - x0;
      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;
      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;
      const dst = (dy * dstW + dx) * 4;
      for (let c = 0; c < 4; c++) {
        out[dst + c] = Math.round(rgba[i00 + c] * w00 + rgba[i10 + c] * w10 + rgba[i01 + c] * w01 + rgba[i11 + c] * w11);
      }
    }
  }
  return out;
}

/** 探测无头浏览器截图的内容区是否已脱离单色空白加载屏。 */
export function analyzeFrameReadiness(rgba, width, height) {
  const x0 = Math.floor(width * 0.15);
  const x1 = Math.ceil(width * 0.85);
  const y0 = Math.floor(height * 0.15);
  const y1 = Math.ceil(height * 0.8);
  const xStep = Math.max(1, Math.floor((x1 - x0) / 96));
  const yStep = Math.max(1, Math.floor((y1 - y0) / 64));
  const samples = [];
  for (let y = y0; y < y1; y += yStep) {
    for (let x = x0; x < x1; x += xStep) {
      samples.push(pixelAt(rgba, width, x, y));
    }
  }
  const dom = dominantRgb(samples);
  let nonDom = 0;
  for (const s of samples) {
    if (rgbDist(s, dom.color) >= 12) nonDom++;
  }
  const nonDominantRatio = samples.length ? nonDom / samples.length : 0;
  return {
    ready: nonDominantRatio >= 0.005,
    dominantColor: dom.color,
    nonDominantRatio: +nonDominantRatio.toFixed(4),
  };
}

/* ── Office Online DOM 报错拦截、页码指示与真实画布裁切校验 ── */

const OFFICE_ERROR_PATTERNS = [
  /sorry,\s*we\s*can['’]t\s*open\b/i,
  /can['’]t\s+open\s+this\b/i,
  /we\s*can['’]t\s*open\s+this\s+presentation/i,
  /ran\s+into\s+a\s+problem/i,
  /we\s*couldn['’]t\s*find\s+(?:the\s+file|this\s+presentation)/i,
  /file\s+(?:was\s+)?not\s+found/i,
  /file\s+is\s+too\s+large/i,
  /an\s+error\s+(?:has\s+)?occurred/i,
  /cannot\s+be\s+displayed/i,
  /unable\s+to\s+display/i,
  /unsupported\s+file/i,
  /抱歉[，,]\s*无法打开/,
  /无法打开此演示文稿/,
  /打开此演示文稿时出现问题|遇到了?问题/,
  /找不到(?:该|此)?文件|文件未找到/,
  /文件过大/,
  /无法显示此演示文稿/,
];

const OFFICE_DIALOG_FALLBACK_PATTERNS = [
  /download\s+a\s+copy/i,
  /open\s+it\s+in\s+microsoft\s+powerpoint/i,
  /give\s+feedback\s+to\s+microsoft/i,
  /下载副本/,
  /在\s*microsoft\s*powerpoint\s*中打开/i,
];

const OFFICE_END_OF_SHOW_PATTERNS = [/end\s+of\s+slide\s+show/i, /click\s+to\s+exit/i, /幻灯片放映结束/, /单击退出/];

function normalizeDomSnippet(raw, maxLen = 240) {
  const collapsed = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen)}…` : collapsed;
}

/**
 * 识别微软在线 PPT（主文档及跨域 iframe）中的错误弹窗或打不开错误页。
 *
 * 命中时返回稳定 reason code `office-online-open-failed` 与原始文案，严禁拿错误弹窗伪造 SSIM。
 */
export function detectOfficeOnlineError(contexts) {
  const list = Array.isArray(contexts) ? contexts : contexts ? [contexts] : [];
  for (const ctx of list) {
    if (!ctx || typeof ctx !== 'object') continue;
    const dialogs = [...(Array.isArray(ctx.dialogTexts) ? ctx.dialogTexts : []), ...(Array.isArray(ctx.alertTexts) ? ctx.alertTexts : [])]
      .map((item) => normalizeDomSnippet(item, 320))
      .filter(Boolean);
    for (const text of dialogs) {
      if (OFFICE_ERROR_PATTERNS.some((re) => re.test(text))) {
        return { isError: true, reason: OFFICE_ERROR_REASON, message: normalizeDomSnippet(text) };
      }
      if (!ctx.hasSlideNode && OFFICE_DIALOG_FALLBACK_PATTERNS.some((re) => re.test(text))) {
        return { isError: true, reason: OFFICE_ERROR_REASON, message: normalizeDomSnippet(text) };
      }
    }
    const body = normalizeDomSnippet(ctx.bodyText, 500);
    if (body && !ctx.hasSlideNode && OFFICE_ERROR_PATTERNS.some((re) => re.test(body))) {
      return { isError: true, reason: OFFICE_ERROR_REASON, message: normalizeDomSnippet(body) };
    }
  }
  return { isError: false, reason: null, message: null };
}

/** 解析 Office Online 状态栏中的页码指示器（如 `SLIDE 1 OF 7`、`SLIDE - OF -`、`第 2 张，共 7 张`）。 */
export function parseOfficeSlideIndicator(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  if (/\bSLIDE\s*[-–—]\s*OF\s*[-–—](?=\s|$)/i.test(raw)) {
    return { current: null, total: null, loading: true };
  }
  const en = /\bSLIDE\s+(\d+)\s+OF\s+(\d+)\b/i.exec(raw);
  if (en) {
    return { current: Number.parseInt(en[1], 10), total: Number.parseInt(en[2], 10), loading: false };
  }
  const zh = /第\s*(\d+)\s*[张頁页]\s*[，,]?\s*共\s*(\d+)\s*[张頁页]/.exec(raw);
  if (zh) {
    return { current: Number.parseInt(zh[1], 10), total: Number.parseInt(zh[2], 10), loading: false };
  }
  const slash = /(?:幻灯片|SLIDE)\s*(\d+)\s*\/\s*(\d+)/i.exec(raw);
  if (slash) {
    return { current: Number.parseInt(slash[1], 10), total: Number.parseInt(slash[2], 10), loading: false };
  }
  return null;
}

/** 检测页面是否落入了“幻灯片放映结束 / End of slide show”黑屏。 */
export function detectOfficeEndOfSlideShow(contexts) {
  const list = Array.isArray(contexts) ? contexts : contexts ? [contexts] : [];
  for (const ctx of list) {
    if (!ctx || typeof ctx !== 'object') continue;
    const text = normalizeDomSnippet(ctx.bodyText, 400);
    if (text && OFFICE_END_OF_SHOW_PATTERNS.some((re) => re.test(text))) {
      return true;
    }
  }
  return false;
}

/** 校验并规范化来自 Office Online 跨域 iframe DOM 的幻灯片画布矩形，无效时返回 null 回退像素级裁切。 */
export function resolveDomSlideCropRect(domRect, imageWidth, imageHeight, aspectRatio = 16 / 9) {
  if (!domRect || typeof domRect !== 'object') return null;
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth < 1 || imageHeight < 1) return null;
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return null;

  const rawX = Number(domRect.x);
  const rawY = Number(domRect.y);
  const rawW = Number(domRect.width);
  const rawH = Number(domRect.height);
  if (![rawX, rawY, rawW, rawH].every(Number.isFinite)) return null;

  const x0 = Math.max(0, Math.min(imageWidth - 1, Math.round(rawX)));
  const y0 = Math.max(0, Math.min(imageHeight - 1, Math.round(rawY)));
  const x1 = Math.max(x0 + 1, Math.min(imageWidth, Math.round(rawX + rawW)));
  const y1 = Math.max(y0 + 1, Math.min(imageHeight, Math.round(rawY + rawH)));
  const w = x1 - x0;
  const h = y1 - y0;

  if (w < 160 || h < 90) return null;
  if (Math.max(w / imageWidth, h / imageHeight) < 0.5) return null;
  const ratioErr = Math.abs(w / h - aspectRatio) / aspectRatio;
  if (ratioErr > 0.04) return null;

  return {
    x: x0,
    y: y0,
    width: w,
    height: h,
    cropped: !(x0 === 0 && y0 === 0 && w === imageWidth && h === imageHeight),
    confidence: 'high',
    reason: 'office-dom-slide-bounds',
  };
}

/** 构造在线模式 `--step` 拒绝伪对比的清晰中文报错（带稳定 reason code 与 --reference 指引）。 */
export function formatOfficeStepUnsupportedMessage(reason, { expectedSlide, observedSlide = null, step, detail = '' } = {}) {
  const detailSuffix = detail ? `（${detail}）` : '';
  const slideDesc =
    observedSlide !== null && observedSlide !== undefined
      ? `点击推进第 ${step} 步时页面已从第 ${expectedSlide} 页翻至第 ${observedSlide} 页`
      : `微软公开匿名查看器未能在第 ${expectedSlide} 页进入分步动画放映态`;
  return (
    `[${reason}] ${OFFICE_ENGINE_NAME} 拒绝执行动画伪对比：${slideDesc}${detailSuffix}。`
    + `请改用已登录 OneDrive / PowerPoint for the Web 放映截图并配合 \`--reference <screenshot.png> --slide ${expectedSlide} --step ${step}\` 进行量化对比。`
  );
}

/** 计算两帧同尺寸截图的像素变化占比，用于判断 Office Online 渲染或动画是否已稳定。 */
export function frameDiffRatio(rgbaA, rgbaB, width, height) {
  if (!rgbaA || !rgbaB || rgbaA.length !== rgbaB.length) return 1;
  const xStep = Math.max(1, Math.floor(width / 240));
  const yStep = Math.max(1, Math.floor(height / 160));
  let changed = 0;
  let total = 0;
  for (let y = 0; y < height; y += yStep) {
    for (let x = 0; x < width; x += xStep) {
      total++;
      if (rgbDist(pixelAt(rgbaA, width, x, y), pixelAt(rgbaB, width, x, y)) > 6) changed++;
    }
  }
  return total ? changed / total : 0;
}

/** 复用 `ssim-metrics.mjs` 计算灰度 SSIM / MAE / Δmax / 差异像素占比。 */
export function computeCompareMetrics(refRgba, actualRgba, width, height) {
  const m = grayMetrics(grayFromRgba(refRgba, width, height), grayFromRgba(actualRgba, width, height), width, height);
  return {
    ssim: m.ssim,
    mae: m.mae,
    deltaMax: m.deltaMax,
    diffRatioPct: m.diffRatioPct,
    width,
    height,
  };
}

/* ── 动画步可见性与终态样式结算 ─────────────────────── */

function groupAnimSteps(steps) {
  if (!steps?.length) return [];
  const groups = [];
  for (const step of steps) {
    const g = step.clickGroup ?? 0;
    (groups[g] ??= []).push(step);
  }
  return groups.filter(Boolean);
}

function autoStartGroupCount(groups) {
  const head = groups[0]?.[0];
  return head && head.trigger !== 'click' ? 1 : 0;
}

function hiddenBeforeBatch(groups, upTo) {
  const hidden = new Set();
  const seen = new Set();
  for (const group of groups) {
    for (const step of group) {
      if (step.kind !== 'entrance' && step.kind !== 'exit') continue;
      if (seen.has(step.target)) continue;
      seen.add(step.target);
      if (step.kind === 'entrance') hidden.add(step.target);
    }
  }
  for (let index = 0; index < upTo && index < groups.length; index++) {
    for (const step of groups[index]) {
      if (step.after === 'hide') hidden.add(step.target);
      else if (step.kind === 'entrance') hidden.delete(step.target);
      else if (step.kind === 'exit') hidden.add(step.target);
    }
  }
  return hidden;
}

function collectSlideElementIds(elements, out = []) {
  for (const el of elements ?? []) {
    if (el.id !== undefined) out.push(el.id);
    if (el.kind === 'group') collectSlideElementIds(el.children, out);
  }
  return out;
}

/** 收集各元素在所属 `<g data-el="...">` 局部坐标系内的几何中心，供 SVG transform 属性绕中心旋转/缩放。 */
function collectSlideElementCenters(elements, parentGroup = null, out = {}) {
  for (const el of elements ?? []) {
    let placed = el;
    if (parentGroup && Number.isFinite(el.x) && Number.isFinite(el.y) && Number.isFinite(el.w) && Number.isFinite(el.h)) {
      const sx = parentGroup.scaleX || 1;
      const sy = parentGroup.scaleY || 1;
      const angle = (((el.rot ?? 0) % 360) + 360) % 360;
      const swap = (angle >= 45 && angle < 135) || (angle >= 225 && angle < 315);
      const kx = swap ? sy : sx;
      const ky = swap ? sx : sy;
      const w = el.w * kx;
      const h = el.h * ky;
      placed = {
        ...el,
        x: (el.x + el.w / 2 - (parentGroup.childX ?? 0)) * sx - w / 2,
        y: (el.y + el.h / 2 - (parentGroup.childY ?? 0)) * sy - h / 2,
        w,
        h,
        ...(el.kind === 'group' ? { scaleX: (el.scaleX || 1) * kx, scaleY: (el.scaleY || 1) * ky } : {}),
      };
    }
    if (
      placed.id !== undefined
      && Number.isFinite(placed.x)
      && Number.isFinite(placed.y)
      && Number.isFinite(placed.w)
      && Number.isFinite(placed.h)
    ) {
      out[placed.id] = {
        cx: +(placed.x + placed.w / 2).toFixed(2),
        cy: +(placed.y + placed.h / 2).toFixed(2),
      };
    }
    if (placed.kind === 'group') {
      collectSlideElementCenters(placed.children, placed, out);
    }
  }
  return out;
}

function formatScaleTransform(x, y) {
  return x === y ? `scale(${x})` : `scale(${x}, ${y})`;
}

/** 与 `@web-ppt/viewer-core` 的 `settledDeclaration` + `framesFor` 保持逐字段一致的纯函数结算器。 */
function defaultSettledDeclaration(step) {
  if (step.mediaCommand) return null;
  if (step.after === 'dim') return { opacity: '0.4' };
  if (step.kind === 'entrance') {
    if (step.effect === 'grow' && step.rotation) {
      const scaleTo = formatScaleTransform(step.scale?.toX ?? 1, step.scale?.toY ?? 1);
      const rotTo = typeof step.rotation === 'object' ? (step.rotation.to ?? 90) : step.rotation;
      return { transform: `${scaleTo} rotate(${rotTo}deg)` };
    }
    return null;
  }
  if (step.kind === 'exit') return null;
  if (step.kind === 'motion') {
    const path = step.motionPath;
    if (!path?.length) return null;
    const [x, y] = path[path.length - 1];
    return { transform: `translate(${x}px, ${y}px)` };
  }
  if (step.kind === 'emphasis') {
    if (step.fallbackReason) return { opacity: '1' };
    if (step.effect === 'spin') return { transform: 'rotate(360deg)' };
    if (step.effect === 'grow') {
      return { transform: formatScaleTransform(step.scale?.toX ?? 1.25, step.scale?.toY ?? 1.25) };
    }
    return { opacity: '0.5' };
  }
  return null;
}

/**
 * 计算幻灯片在静态终态（`step === null`）或第 `step` 次点击后（`step >= 0`）的隐藏集合与终态样式。
 *
 * 与 `@web-ppt/core`（`staticHidden` / `playbackHidden` / `autoStartGroups`）及 `@web-ppt/viewer-core`
 * （`settledDeclaration` / `Viewer.applySettled`）口径完全对齐，且绝不产出 `visibility: visible`。
 */
export function resolveSlideStepState(slide, step, options = {}) {
  const resolveSettled = options.settledDeclaration ?? defaultSettledDeclaration;
  const groups = groupAnimSteps(slide?.animations);
  const interactive = (slide?.interactiveSequences ?? []).map((seq) => groupAnimSteps(seq.steps));

  const elementCenters = collectSlideElementCenters(slide?.elements);

  if (step === null || step === undefined) {
    const allGroups = [...groups, ...interactive.flat()];
    let hidden = allGroups.length ? hiddenBeforeBatch(allGroups, allGroups.length) : new Set();
    if (hidden.size) {
      const ids = collectSlideElementIds(slide?.elements);
      if (ids.length && ids.every((id) => hidden.has(id))) hidden = new Set();
    }
    return {
      mode: 'static',
      step: null,
      autoStartGroups: autoStartGroupCount(groups),
      completedGroups: groups.length,
      totalGroups: groups.length,
      hiddenElementIds: [...hidden].sort((a, b) => a - b),
      settledStyles: {},
      elementCenters,
    };
  }

  if (!Number.isInteger(step) || step < 0) {
    throw new RangeError(`无效的动画步号 step：${step}（必须为 >= 0 的整数或 null）`);
  }

  const auto = autoStartGroupCount(groups);
  const completedGroups = Math.min(groups.length, auto + step);
  const hidden = groups.length ? hiddenBeforeBatch(groups, completedGroups) : new Set();
  for (const sequence of interactive) {
    for (const id of hiddenBeforeBatch(sequence, 0)) hidden.add(id);
  }

  const settledStyles = {};
  const completedSteps = groups.slice(0, completedGroups).flat();
  for (const animStep of completedSteps) {
    if (hidden.has(animStep.target)) continue;
    const decl = resolveSettled(animStep);
    if (!decl) continue;
    for (const [key, value] of Object.entries(decl)) {
      if (value === undefined || value === null) continue;
      const cssProp = key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
      // 严禁写 visibility：避免子元素显式 visibility:visible 顶掉祖先组合的 visibility:hidden
      if (cssProp === 'visibility') continue;
      (settledStyles[animStep.target] ??= {})[cssProp] = String(value);
    }
  }

  return {
    mode: 'step',
    step,
    autoStartGroups: auto,
    completedGroups,
    totalGroups: groups.length,
    hiddenElementIds: [...hidden].sort((a, b) => a - b),
    settledStyles,
    elementCenters,
  };
}

function escapeXmlAttr(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * 将 CSS transform（translate / rotate / scale / scale+rotate）转为原生 SVG transform 属性。
 * Resvg 不识别带 px/deg 的 CSS `style="transform:..."`，写成 SVG 属性后浏览器与 Resvg 渲染一致。
 */
function cssTransformToSvgAttr(val, center) {
  const translate = /^translate\(\s*(-?[\d.]+)(?:px)?\s*,\s*(-?[\d.]+)(?:px)?\s*\)$/i.exec(val);
  if (translate) {
    return `translate(${translate[1]} ${translate[2]})`;
  }
  const tokens = val.match(/(?:scale|rotate)\([^)]*\)/gi);
  if (!tokens || tokens.join(' ').replace(/\s+/g, '') !== val.replace(/\s+/g, '')) return null;
  const parts = [];
  for (const token of tokens) {
    const rot = /^rotate\(\s*(-?[\d.]+)(?:deg)?\s*\)$/i.exec(token);
    if (rot) {
      parts.push(`rotate(${rot[1]})`);
      continue;
    }
    const sc = /^scale\(\s*(-?[\d.]+)(?:\s*,\s*(-?[\d.]+))?\s*\)$/i.exec(token);
    if (sc) {
      const sx = sc[1];
      const sy = sc[2] ?? sc[1];
      parts.push(sx === sy ? `scale(${sx})` : `scale(${sx} ${sy})`);
      continue;
    }
    return null;
  }
  if (!parts.length) return null;
  if (center && Number.isFinite(center.cx) && Number.isFinite(center.cy)) {
    if (parts.length === 1 && parts[0].startsWith('rotate(')) {
      const deg = parts[0].slice(7, -1);
      return `rotate(${deg} ${center.cx} ${center.cy})`;
    }
    return `translate(${center.cx} ${center.cy}) ${parts.join(' ')} translate(${-center.cx} ${-center.cy})`;
  }
  return null;
}

/**
 * 将动画步结算样式（`after: 'dim'` 透明度、路径终点位移、强调旋转/缩放等）注入 SVG 的 `<g data-el="...">` 节点。
 *
 * - 已带 `visibility:hidden` 的隐藏元素直接跳过；
 * - 绝不向任何元素写入 `visibility:visible`；
 * - `translate` / `rotate` / `scale` 优先写成 SVG `transform="..."` 属性，同时兼容浏览器与 Resvg 光栅化。
 */
export function applySettledStylesToSvg(svg, settledStyles, elementCenters = null) {
  if (!settledStyles || typeof settledStyles !== 'object') return svg;
  const keys = Object.keys(settledStyles);
  if (!keys.length) return svg;

  return svg.replace(/<g\s+data-el="(\d+)"\s+style="([^"]*)"([^>]*)>/g, (full, id, style, rest) => {
    const decl = settledStyles[id];
    if (!decl) return full;
    if (/(?:^|;)\s*visibility\s*:\s*hidden\b/i.test(style)) return full;

    const extraCss = [];
    let svgTransformAttr = '';
    for (const [rawProp, rawVal] of Object.entries(decl)) {
      if (rawVal === undefined || rawVal === null) continue;
      const prop = rawProp.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
      if (prop === 'visibility') continue;
      const val = String(rawVal).trim();
      if (prop === 'transform') {
        const svgTransform = cssTransformToSvgAttr(val, elementCenters?.[id] ?? null);
        if (svgTransform) {
          svgTransformAttr = ` transform="${svgTransform}"`;
          continue;
        }
      }
      extraCss.push(`${prop}:${escapeXmlAttr(val)}`);
    }
    if (!extraCss.length && !svgTransformAttr) return full;

    const baseStyle = style.endsWith(';') || !style ? style : `${style};`;
    const mergedStyle = extraCss.length ? `${baseStyle}${extraCss.join(';')};` : style;
    return `<g data-el="${id}"${svgTransformAttr} style="${mergedStyle}"${rest}>`;
  });
}

/* ── metrics.json 与单文件 compare.html 构建 ────────── */

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/<\/script/gi, '<\\/script')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/** 构造规范化的 `metrics.json` 对象。 */
export function buildCompareMetricsJson({
  sourceMode,
  input,
  publicUrl = null,
  embedUrl = null,
  externalUrl = null,
  slide,
  slideCount,
  step = null,
  stepState,
  size,
  crop,
  metrics,
  renderer,
  files,
}) {
  return {
    engine: OFFICE_ENGINE_NAME,
    sourceMode,
    input,
    publicUrl,
    embedUrl,
    externalUrl,
    slide,
    slideCount,
    step,
    animation: {
      mode: stepState.mode,
      autoStartGroups: stepState.autoStartGroups,
      completedGroups: stepState.completedGroups,
      totalGroups: stepState.totalGroups,
      hiddenElementIds: stepState.hiddenElementIds,
      settledTargets: Object.keys(stepState.settledStyles)
        .map(Number)
        .sort((a, b) => a - b),
    },
    size: { width: size.width, height: size.height },
    crop: {
      x: crop.x,
      y: crop.y,
      width: crop.width,
      height: crop.height,
      cropped: Boolean(crop.cropped),
      confidence: crop.confidence,
      reason: crop.reason,
    },
    metrics: {
      ssim: metrics.ssim,
      mae: metrics.mae,
      deltaMax: metrics.deltaMax,
      diffRatioPct: metrics.diffRatioPct,
    },
    renderer,
    files,
  };
}

/**
 * 构建单文件自包含 `compare.html`（零外部网络/脚本依赖，支持 `file://` 直接打开）。
 *
 * 支持并排、叠加不透明度滑块、卷帘分屏滑块与差异热力图，并按 `--slide` / `--step`
 * 在浏览器端复用真实 `@web-ppt/core` 与 `@web-ppt/viewer-core` 渲染对应动画步帧。
 */
export function buildCompareHtml({
  name,
  slide,
  slideCount,
  step = null,
  sourceMode,
  externalUrl = null,
  width,
  height,
  engineScript,
  ssimScript,
  refBase64,
  srcBase64,
  initialMetrics = null,
}) {
  const safeEngine = String(engineScript).replace(/<\/script/gi, '<\\/script');
  const safeSsim = String(ssimScript).replace(/<\/script/gi, '<\\/script');
  const stepLabel = step === null ? '静态终态' : `动画第 ${step} 步`;
  const sourceLabel = sourceMode === 'local-reference' ? `${OFFICE_ENGINE_NAME}（本地参考图）` : OFFICE_ENGINE_NAME;
  const extButton = externalUrl
    ? `<a class="btn-ext" href="${escapeHtml(externalUrl)}" target="_blank" rel="noopener noreferrer">在 Office Online 打开 ↗</a>`
    : '<span class="pill muted">本地参考图（未配置公网地址）</span>';

  const initMetricsHtml = initialMetrics
    ? `<div>SSIM<b>${Number(initialMetrics.ssim).toFixed(4)}</b></div>`
      + `<div>平均绝对误差<b>${Number(initialMetrics.mae).toFixed(2)}</b></div>`
      + `<div>最大偏差<b>Δ${Math.round(Number(initialMetrics.deltaMax))}</b></div>`
      + `<div>差异像素（Δ&gt;8）<b>${Number(initialMetrics.diffRatioPct).toFixed(2)}%</b></div>`
    : '<div>计算中…</div>';

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>对比 · ${escapeHtml(name)} · ${OFFICE_ENGINE_NAME}</title>
<style>
  :root{color-scheme:dark}
  *{box-sizing:border-box}
  body{margin:0;background:#14171d;color:#dce1ea;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif}
  header{padding:10px 16px;border-bottom:1px solid #2b313c;display:flex;gap:12px 16px;align-items:center;flex-wrap:wrap}
  h1{font-size:14px;margin:0;font-weight:600}
  .meta{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px}
  .pill{padding:2px 8px;border-radius:999px;background:#222834;border:1px solid #333b49;color:#c9d2e2}
  .pill.engine{background:#1b2c44;border-color:#2f5488;color:#9cc7ff}
  .pill.muted{color:#8a92a0}
  .controls{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-left:auto;font-size:12px;color:#9aa3b2}
  .controls label{display:flex;gap:6px;align-items:center;cursor:pointer}
  .controls select{background:#1e232d;color:#dce1ea;border:1px solid #333b49;border-radius:4px;padding:3px 6px;font-size:12px}
  .btn-ext{font-size:12px;color:#9cc7ff;text-decoration:none;padding:4px 10px;border:1px solid #2f5488;border-radius:6px;background:#182436}
  .btn-ext:hover{background:#21334d}
  .metrics{display:flex;flex-wrap:wrap;border-bottom:1px solid #2b313c;font-size:12px}
  .metrics div{padding:8px 16px;border-right:1px solid #2b313c}
  .metrics b{display:block;font-size:17px;color:#eef2f8;font-weight:600;margin-top:2px}
  .row{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:12px}
  .row.single{grid-template-columns:1fr;max-width:1360px;margin:0 auto}
  .cell{background:#fff;border-radius:4px;overflow:hidden;position:relative;user-select:none}
  .cap{font-size:12px;color:#9aa3b2;padding:0 0 6px;display:flex;justify-content:space-between}
  canvas{width:100%;display:block}
  #mineC{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
  #divider{position:absolute;top:0;bottom:0;width:2px;background:#59a6ff;box-shadow:0 0 0 1px rgba(0,0,0,0.4);pointer-events:none}
  .hide{display:none!important}
  #err{padding:12px 16px;color:#ff8a80;white-space:pre-wrap;font:12px ui-monospace,monospace}
</style></head>
<body>
<header>
  <h1>渲染对比 · ${escapeHtml(name)}</h1>
  <div class="meta">
    <span class="pill engine">${escapeHtml(sourceLabel)}</span>
    <span class="pill">第 ${slide} / ${slideCount} 页</span>
    <span class="pill">${escapeHtml(stepLabel)}</span>
    <span class="pill">${width} × ${height}</span>
  </div>
  <div class="controls">
    <label>视图
      <select id="viewMode">
        <option value="side">并排对照</option>
        <option value="overlay">叠加对照</option>
        <option value="split">卷帘滑块</option>
      </select>
    </label>
    <label id="opWrap" class="hide">不透明度 <input type="range" id="op" min="0" max="100" value="50"></label>
    <label id="splitWrap" class="hide">分屏位置 <input type="range" id="splitPos" min="0" max="100" value="50"></label>
    <label><input type="checkbox" id="heat"> 差异热力图</label>
    ${extButton}
  </div>
</header>
<div class="metrics" id="metrics">${initMetricsHtml}</div>
<div class="row" id="row">
  <div>
    <div class="cap"><span id="leftCap">${escapeHtml(sourceLabel)} 参考（第 ${slide} 页 · ${escapeHtml(stepLabel)}）</span></div>
    <div class="cell" id="stageCell">
      <canvas id="refC"></canvas>
      <canvas id="mineC" class="hide"></canvas>
      <div id="divider" class="hide"></div>
    </div>
  </div>
  <div id="rightCol">
    <div class="cap"><span id="rightCap">Web-PPT 渲染（第 ${slide} 页 · ${escapeHtml(stepLabel)}）</span></div>
    <div class="cell"><canvas id="myC"></canvas></div>
  </div>
</div>
<pre id="err"></pre>
<script>${safeEngine}</script>
<script>${safeSsim}</script>
<script>
const b64 = (s) => { const raw = atob(s); const u = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i); return u; };
const REF = b64(${safeInlineJson(refBase64)});
const SRC = b64(${safeInlineJson(srcBase64)});
const META = ${safeInlineJson({ slide, step, width, height })};

function applySettledStylesToSvg(svg, settledStyles) {
  if (!settledStyles || !Object.keys(settledStyles).length) return svg;
  return svg.replace(/<g\\s+data-el="(\\d+)"\\s+style="([^"]*)"([^>]*)>/g, (full, id, style, rest) => {
    const decl = settledStyles[id];
    if (!decl) return full;
    if (/(?:^|;)\\s*visibility\\s*:\\s*hidden\\b/i.test(style)) return full;
    const extraCss = [];
    let svgTransformAttr = '';
    for (const [rawProp, rawVal] of Object.entries(decl)) {
      if (rawVal === undefined || rawVal === null) continue;
      const prop = rawProp.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
      if (prop === 'visibility') continue;
      const val = String(rawVal).trim();
      if (prop === 'transform') {
        const m = /^translate\\(\\s*(-?[\\d.]+)(?:px)?\\s*,\\s*(-?[\\d.]+)(?:px)?\\s*\\)$/i.exec(val);
        if (m) {
          svgTransformAttr = ' transform="translate(' + m[1] + ' ' + m[2] + ')"';
          continue;
        }
      }
      extraCss.push(prop + ':' + val.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    }
    if (!extraCss.length && !svgTransformAttr) return full;
    const baseStyle = style.endsWith(';') || !style ? style : style + ';';
    const mergedStyle = extraCss.length ? baseStyle + extraCss.join(';') + ';' : style;
    return '<g data-el="' + id + '"' + svgTransformAttr + ' style="' + mergedStyle + '"' + rest + '>';
  });
}

async function inlineBlobAssets(svg) {
  const urls = new Set();
  for (const m of svg.matchAll(/href="(blob:[^"]+)"/g)) urls.add(m[1]);
  for (const m of svg.matchAll(/src:url\\((?:'(blob:[^']+)'|"(blob:[^"]+)"|(blob:[^)\\s]+))\\)/g)) {
    urls.add(m[1] || m[2] || m[3]);
  }
  if (!urls.size) return svg;
  let out = svg;
  for (const url of urls) {
    try {
      const blob = await (await fetch(url)).blob();
      const dataUri = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error || new Error('读取内联资源失败'));
        reader.readAsDataURL(blob);
      });
      out = out.split(url).join(dataUri);
    } catch {
      /* 保留原地址 */
    }
  }
  return out;
}

async function rasterizeSvgToBitmap(svg, width, height) {
  const img = new Image();
  img.decoding = 'sync';
  await new Promise((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('SVG 光栅化失败'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, width, height);
  g.drawImage(img, 0, 0, width, height);
  // 主动探测画布是否被 foreignObject 污染；若触发 SecurityError 让外层回退原生 <text>
  g.getImageData(0, 0, 1, 1);
  return createImageBitmap(c);
}

function resolveBrowserStepState(slide, step) {
  if (step === null) {
    return { hidden: [...WebPPTCompare.staticHidden(slide)], settled: {} };
  }
  const groups = WebPPTCompare.groupSteps(slide.animations);
  const auto = WebPPTCompare.autoStartGroups(groups);
  const completedGroups = Math.min(groups.length, auto + step);
  const hiddenSet = WebPPTCompare.playbackHidden(slide, completedGroups);
  const settled = {};
  for (const s of groups.slice(0, completedGroups).flat()) {
    if (hiddenSet.has(s.target)) continue;
    const decl = WebPPTCompare.settledDeclaration(s);
    if (!decl) continue;
    for (const [k, v] of Object.entries(decl)) {
      if (v == null) continue;
      const prop = k.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
      if (prop === 'visibility') continue;
      (settled[s.target] ??= {})[prop] = String(v);
    }
  }
  return { hidden: [...hiddenSet], settled };
}

(async () => {
  try {
    const pres = await WebPPTCompare.parse(SRC.buffer.slice(SRC.byteOffset, SRC.byteOffset + SRC.byteLength), { lazy: false });
    const slide = pres.slides[META.slide - 1];
    if (!slide) throw new Error('页码越界：第 ' + META.slide + ' 页不存在（共 ' + pres.slides.length + ' 页）');
    const W = META.width;
    const H = META.height;
    const scale = W / pres.width;
    const { hidden, settled } = resolveBrowserStepState(slide, META.step);

    const refBmp = await createImageBitmap(new Blob([REF], { type: 'image/png' }));
    let myBmp;
    if (!Object.keys(settled).length) {
      const myBlob = await WebPPTCompare.slideToPng(pres, slide, scale, { hiddenElements: hidden });
      myBmp = await createImageBitmap(myBlob);
    } else {
      try {
        const htmlSvg = await inlineBlobAssets(
          applySettledStylesToSvg(WebPPTCompare.renderSlideToSvg(pres, slide, { textMode: 'html', hiddenElements: hidden }), settled),
        );
        myBmp = await rasterizeSvgToBitmap(htmlSvg, W, H);
      } catch {
        const fallbackSvg = applySettledStylesToSvg(await WebPPTCompare.slideToSvgFile(pres, slide, hidden), settled);
        myBmp = await rasterizeSvgToBitmap(fallbackSvg, W, H);
      }
    }

    const draw = (id, bmp) => {
      const c = document.getElementById(id);
      c.width = W;
      c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff';
      g.fillRect(0, 0, W, H);
      g.drawImage(bmp, 0, 0, W, H);
      return g.getImageData(0, 0, W, H).data;
    };
    const A = draw('refC', refBmp);
    const B = draw('myC', myBmp);
    draw('mineC', myBmp);

    const m = grayMetrics(grayFromRgba(A, W, H), grayFromRgba(B, W, H), W, H);
    document.getElementById('metrics').innerHTML =
      '<div>SSIM<b>' + m.ssim.toFixed(4) + '</b></div>'
      + '<div>平均绝对误差<b>' + m.mae.toFixed(2) + '</b></div>'
      + '<div>最大偏差<b>Δ' + m.deltaMax + '</b></div>'
      + '<div>差异像素（Δ&gt;8）<b>' + m.diffRatioPct.toFixed(2) + '%</b></div>';

    const heatData = new ImageData(W, H);
    for (let i = 0; i < A.length; i += 4) {
      const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
      const t = Math.min(1, d / 64);
      heatData.data[i] = 255 * t;
      heatData.data[i + 1] = 255 * (1 - t) * 0.35;
      heatData.data[i + 2] = 255 * (1 - t) * 0.6;
      heatData.data[i + 3] = d > 4 ? 255 : 24;
    }

    const myC = document.getElementById('myC');
    const mineC = document.getElementById('mineC');
    const divider = document.getElementById('divider');
    const row = document.getElementById('row');
    const rightCol = document.getElementById('rightCol');
    const viewMode = document.getElementById('viewMode');
    const op = document.getElementById('op');
    const opWrap = document.getElementById('opWrap');
    const splitPos = document.getElementById('splitPos');
    const splitWrap = document.getElementById('splitWrap');
    const heat = document.getElementById('heat');

    const updateView = () => {
      const mode = viewMode.value;
      const single = mode !== 'side';
      row.classList.toggle('single', single);
      rightCol.classList.toggle('hide', single);
      opWrap.classList.toggle('hide', mode !== 'overlay');
      splitWrap.classList.toggle('hide', mode !== 'split');
      mineC.classList.toggle('hide', !single);
      divider.classList.toggle('hide', mode !== 'split');

      const mg = mineC.getContext('2d');
      mg.fillStyle = '#fff';
      mg.fillRect(0, 0, W, H);
      if (heat.checked) mg.putImageData(heatData, 0, 0);
      else mg.drawImage(myBmp, 0, 0, W, H);

      const rg = myC.getContext('2d');
      rg.fillStyle = '#fff';
      rg.fillRect(0, 0, W, H);
      if (heat.checked) rg.putImageData(heatData, 0, 0);
      else rg.drawImage(myBmp, 0, 0, W, H);

      if (mode === 'overlay') {
        mineC.style.opacity = String(Number(op.value) / 100);
        mineC.style.clipPath = 'none';
      } else if (mode === 'split') {
        const pct = Number(splitPos.value);
        mineC.style.opacity = '1';
        mineC.style.clipPath = 'inset(0 0 0 ' + pct + '%)';
        divider.style.left = pct + '%';
      } else {
        mineC.style.opacity = '1';
        mineC.style.clipPath = 'none';
      }
    };

    viewMode.addEventListener('change', updateView);
    op.addEventListener('input', updateView);
    splitPos.addEventListener('input', updateView);
    heat.addEventListener('change', updateView);
    updateView();
  } catch (e) {
    document.getElementById('err').textContent = '出错：' + ((e && e.stack) || e);
  }
})();
</script>
</body></html>`;
}
