/**
 * 官网样本库「左右分屏对比 Office 在线渲染」纯逻辑与按需视图面板。
 *
 * 设计红线：
 * 1. 默认关闭、零额外外链请求：仅用户显式触发或 URL 携带 `compare=office` 时创建 iframe。
 * 2. 隐私边界：仅允许公网 `https:` 公开样本，拒绝本地文件、加密文稿与内网/非 HTTPS 地址。
 * 3. COI 兼容：当 `globalThis.crossOriginIsolated === true` 时绝不挂载会被 COEP 拦截的跨源 iframe，
 *    改为提示原因并提供新标签页打开链接降级。
 */

export const OFFICE_EMBED_ENDPOINT = 'https://view.officeapps.live.com/op/embed.aspx';
export const OFFICE_VIEW_ENDPOINT = 'https://view.officeapps.live.com/op/view.aspx';

export type OfficeCompareReason = 'ok' | 'local-file' | 'encrypted' | 'non-public-url' | 'coi-blocked';
export type OfficeCompareMode = 'iframe' | 'external-only' | 'blocked';

export type OfficeCompareMessageKey =
  | '对比 Office'
  | '与 Office 在线渲染分屏对比'
  | '退出对比'
  | 'Web-PPT（本地）'
  | 'Office 在线（独立翻页）'
  | 'Office 在线预览'
  | '正在载入 Office 预览…'
  | '新标签页打开 ↗'
  | 'Office 预览较慢或受限，请在新标签页打开。'
  | '跨源隔离（COI）已拦截跨源框架，请在新标签页对比。'
  | '本地文件不上传，不支持 Office 对比'
  | '加密文稿不外发，不支持 Office 对比'
  | '仅公开 HTTPS 样本支持 Office 对比';

export interface OfficeCompareEligibilityInput {
  readonly url?: string | null;
  readonly isLocal?: boolean;
  readonly encrypted?: boolean;
  /** 缺省自动读取 `globalThis.crossOriginIsolated`。 */
  readonly isolated?: boolean;
}

export interface OfficeCompareEligibility {
  readonly allowed: boolean;
  readonly mode: OfficeCompareMode;
  readonly reason: OfficeCompareReason;
  readonly embedUrl: string | null;
  readonly externalUrl: string | null;
  readonly messageKey: OfficeCompareMessageKey | null;
}

export interface OfficeCompareCopy {
  readonly text: (target: Element, key: OfficeCompareMessageKey) => void;
  readonly attr: (target: Element, attribute: 'aria-label' | 'title', key: OfficeCompareMessageKey) => void;
}

export interface OfficeComparePaneOptions {
  readonly copy?: OfficeCompareCopy;
  /** 加载超时后展示外链兜底提示的毫秒数，默认 12000。 */
  readonly slowTimeoutMs?: number;
}

export interface OfficeComparePane {
  open(eligibility: OfficeCompareEligibility): void;
  close(): void;
  isOpen(): boolean;
  mode(): OfficeCompareMode | null;
}

const DEFAULT_COPY: OfficeCompareCopy = {
  text: (target, key) => {
    target.textContent = key;
  },
  attr: (target, attribute, key) => {
    target.setAttribute(attribute, key);
  },
};

function isPrivateOrLocalHostname(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  // 单标签主机名（不含点且非 IPv6）通常是内网主机名，不能作为公网地址暴露给外部服务。
  if (!host.includes('.') && !host.includes(':')) return true;
  if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

/** 仅放行不含凭据的公网 HTTPS URL，阻止 file:/blob:/data:/http: 及本机/私网地址。 */
export function isPublicHttpsUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (isPrivateOrLocalHostname(parsed.hostname)) return false;
  return true;
}

export function buildOfficeEmbedUrl(sampleUrl: string): string {
  if (!isPublicHttpsUrl(sampleUrl)) {
    throw new RangeError('仅公开 HTTPS 样本支持生成 Office 在线嵌入地址');
  }
  return `${OFFICE_EMBED_ENDPOINT}?src=${encodeURIComponent(sampleUrl)}`;
}

export function buildOfficeViewUrl(sampleUrl: string): string {
  if (!isPublicHttpsUrl(sampleUrl)) {
    throw new RangeError('仅公开 HTTPS 样本支持生成 Office 在线查看地址');
  }
  return `${OFFICE_VIEW_ENDPOINT}?src=${encodeURIComponent(sampleUrl)}`;
}

export function parseCompareParam(search: string): boolean {
  return new URLSearchParams(search).get('compare') === 'office';
}

export function evaluateOfficeCompareEligibility(input: OfficeCompareEligibilityInput): OfficeCompareEligibility {
  if (input.isLocal) {
    return {
      allowed: false,
      mode: 'blocked',
      reason: 'local-file',
      embedUrl: null,
      externalUrl: null,
      messageKey: '本地文件不上传，不支持 Office 对比',
    };
  }
  if (input.encrypted) {
    return {
      allowed: false,
      mode: 'blocked',
      reason: 'encrypted',
      embedUrl: null,
      externalUrl: null,
      messageKey: '加密文稿不外发，不支持 Office 对比',
    };
  }
  if (!input.url || !isPublicHttpsUrl(input.url)) {
    return {
      allowed: false,
      mode: 'blocked',
      reason: 'non-public-url',
      embedUrl: null,
      externalUrl: null,
      messageKey: '仅公开 HTTPS 样本支持 Office 对比',
    };
  }
  const isolated = input.isolated ?? Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const externalUrl = buildOfficeViewUrl(input.url);
  if (isolated) {
    return {
      allowed: true,
      mode: 'external-only',
      reason: 'coi-blocked',
      embedUrl: null,
      externalUrl,
      messageKey: '跨源隔离（COI）已拦截跨源框架，请在新标签页对比。',
    };
  }
  return {
    allowed: true,
    mode: 'iframe',
    reason: 'ok',
    embedUrl: buildOfficeEmbedUrl(input.url),
    externalUrl,
    messageKey: null,
  };
}

/**
 * 按需管理右侧 Office 对比面板的生命周期；关闭、切样本或不可用时彻底销毁 iframe 与定时器。
 */
export function createOfficeComparePane(container: HTMLElement, options: OfficeComparePaneOptions = {}): OfficeComparePane {
  const copy = options.copy ?? DEFAULT_COPY;
  const slowTimeoutMs = options.slowTimeoutMs ?? 12_000;
  let generation = 0;
  let active = false;
  let currentMode: OfficeCompareMode | null = null;
  let slowTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = (): void => {
    if (slowTimer !== undefined) {
      clearTimeout(slowTimer);
      slowTimer = undefined;
    }
  };

  const close = (): void => {
    generation++;
    clearTimer();
    active = false;
    currentMode = null;
    container.replaceChildren();
    container.hidden = true;
  };

  const makeExternalLink = (href: string, className: string): HTMLAnchorElement => {
    const link = container.ownerDocument.createElement('a');
    link.className = className;
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    copy.text(link, '新标签页打开 ↗');
    return link;
  };

  const open = (eligibility: OfficeCompareEligibility): void => {
    const token = ++generation;
    clearTimer();
    container.replaceChildren();
    if (!eligibility.allowed || !eligibility.externalUrl) {
      active = false;
      currentMode = null;
      container.hidden = true;
      return;
    }

    const doc = container.ownerDocument;
    const head = doc.createElement('div');
    head.className = 'preview-pane-head';
    const label = doc.createElement('span');
    label.className = 'preview-pane-label';
    copy.text(label, 'Office 在线（独立翻页）');
    head.append(label, makeExternalLink(eligibility.externalUrl, 'office-pane-ext'));

    const body = doc.createElement('div');
    body.className = 'office-pane-body';

    if (eligibility.mode === 'external-only' || !eligibility.embedUrl) {
      // COI 开启时 COEP 会拦截跨源 Office iframe，直接呈现原因与外链降级，不创建 iframe。
      const fallback = doc.createElement('div');
      fallback.className = 'office-pane-fallback';
      fallback.dataset.compareReason = eligibility.reason;
      const note = doc.createElement('p');
      copy.text(note, eligibility.messageKey ?? '跨源隔离（COI）已拦截跨源框架，请在新标签页对比。');
      fallback.append(note, makeExternalLink(eligibility.externalUrl, 'chip act'));
      body.append(fallback);
    } else {
      const loading = doc.createElement('div');
      loading.className = 'office-pane-loading';
      loading.setAttribute('role', 'status');
      copy.text(loading, '正在载入 Office 预览…');

      const slow = doc.createElement('div');
      slow.className = 'office-pane-slow';
      slow.hidden = true;
      const slowNote = doc.createElement('span');
      copy.text(slowNote, 'Office 预览较慢或受限，请在新标签页打开。');
      slow.append(slowNote, makeExternalLink(eligibility.externalUrl, 'chip'));

      const iframe = doc.createElement('iframe');
      iframe.className = 'office-pane-frame';
      iframe.src = eligibility.embedUrl;
      iframe.referrerPolicy = 'no-referrer';
      iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
      copy.attr(iframe, 'title', 'Office 在线预览');
      iframe.addEventListener(
        'load',
        () => {
          if (token !== generation) return;
          clearTimer();
          loading.hidden = true;
          slow.hidden = true;
        },
        { once: true },
      );

      if (slowTimeoutMs > 0) {
        slowTimer = setTimeout(() => {
          if (token !== generation) return;
          slow.hidden = false;
        }, slowTimeoutMs);
      }

      body.append(loading, slow, iframe);
    }

    container.append(head, body);
    container.hidden = false;
    active = true;
    currentMode = eligibility.mode;
  };

  return {
    open,
    close,
    isOpen: () => active,
    mode: () => currentMode,
  };
}
