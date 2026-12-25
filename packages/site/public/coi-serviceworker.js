/*!
 * Web-PPT Cross-Origin Isolation Service Worker (MIT License)
 * 仅在静态托管且用户显式 opt-in 时注册；拦截同源文档、脚本、Worker 与 WASM 响应并补齐 COOP/COEP/CORP 头。
 */
'use strict';

function parsePolicy(value) {
  return value === 'require-corp' ? 'require-corp' : 'credentialless';
}

let coepPolicy = parsePolicy(new URLSearchParams(self.location?.search ?? '').get('coep'));

function needsIsolationHeaders(request, url) {
  if (request.mode === 'navigate') return true;
  const destination = request.destination;
  if (
    destination === 'document'
    || destination === 'iframe'
    || destination === 'worker'
    || destination === 'sharedworker'
    || destination === 'script'
  ) {
    return true;
  }
  return url.pathname.endsWith('/') || /\.(?:html?|m?js|wasm)$/i.test(url.pathname);
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  const port = event.ports?.[0];
  if (data.type === 'coi-set-policy') {
    coepPolicy = parsePolicy(data.policy);
    port?.postMessage({ ok: true, policy: coepPolicy });
    return;
  }
  if (data.type === 'coi-status') {
    port?.postMessage({ ok: true, active: true, policy: coepPolicy });
    return;
  }
  if (data.type === 'coi-unregister') {
    event.waitUntil(
      self.registration.unregister().then((unregistered) => {
        port?.postMessage({ ok: true, unregistered });
      }),
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Chromium DevTools 打开时会发出 only-if-cached + 非 same-origin 请求，直接交给 fetch 会抛 TypeError。
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  const isolate = needsIsolationHeaders(request, url);
  event.respondWith(
    fetch(request).then((response) => {
      // 不透明响应或手动导航重定向（status === 0）不能重建 Response，原样透传。
      if (response.status === 0 || response.type === 'opaque' || response.type === 'opaqueredirect') {
        return response;
      }
      const headers = new Headers(response.headers);
      if (isolate) {
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Embedder-Policy', coepPolicy);
      }
      if (!headers.has('Cross-Origin-Resource-Policy')) {
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      }
      const body = response.status === 204 || response.status === 205 || response.status === 304 ? null : response.body;
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }),
  );
});
