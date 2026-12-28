import { readFileSync } from 'node:fs';

const cors = [{ name: 'Access-Control-Allow-Origin', value: '*' }];
const corsJson = [...cors, { name: 'Content-Type', value: 'application/json' }];

export async function runSiteSampleOpenPageContract({ evaluate, request, waitFor, click, onEvent }) {
  const showcase = readFileSync(new URL('../../fixtures/showcase.pptx', import.meta.url)).toString('base64');
  const hidden = readFileSync(new URL('../../fixtures/sample-hidden.pptx', import.meta.url)).toString('base64');
  const hyperlinks = readFileSync(new URL('../../fixtures/sample-editor-hyperlinks.pptx', import.meta.url)).toString('base64');
  const officeStubHtml = Buffer.from('<!doctype html><title>Office Stub</title>').toString('base64');
  const index = Buffer.from(
    JSON.stringify({
      base: 'https://unstone.github.io/web-ppt-samples/',
      samples: [
        { file: 'page-contract.pptx', title: '页码契约', author: '', highlight: '', license: 'CC0', source: '', demo: true },
        { file: 'hidden-contract.pptx', title: '隐藏契约', author: '', highlight: '', license: 'CC0', source: '', demo: true },
        { file: 'hyperlinks-contract.pptx', title: '超链接契约', author: '', highlight: '', license: 'CC0', source: '', demo: true },
      ],
    }),
  ).toString('base64');
  const page = (query) => evaluate(`new URL(${JSON.stringify(query ? `samples.html?${query}` : 'samples.html')}, location.href).href`);
  const press = async (name, value, code = name) => {
    const key = { key: name, code, windowsVirtualKeyCode: value, nativeVirtualKeyCode: value };
    await request('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
    await request('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  };
  const search = () => evaluate('location.search');
  const ready = (pager) =>
    `document.querySelector('.preview-stage')?.dataset.openPhase === 'ready' && document.querySelector('.preview-pager')?.textContent === ${JSON.stringify(pager)}`;

  let failFile = '';
  const transfers = [];
  const unsubscribe = onEvent((event) => {
    if (event.method !== 'Fetch.requestPaused') return;
    const { requestId, request: intercepted } = event.params;
    const url = intercepted.url;
    const headers = url.startsWith('https://view.officeapps.live.com/')
      ? [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }]
      : url.endsWith('/index.json')
        ? corsJson
        : cors;
    let responseCode = 200;
    let body;
    if (url.startsWith('https://view.officeapps.live.com/')) body = officeStubHtml;
    else if (url.endsWith('/index.json')) body = index;
    else if (failFile && url.endsWith(failFile)) {
      responseCode = 503;
      body = undefined;
    } else if (url.endsWith('page-contract.pptx')) body = showcase;
    else if (url.endsWith('hidden-contract.pptx')) body = hidden;
    else if (url.endsWith('hyperlinks-contract.pptx')) body = hyperlinks;
    else {
      transfers.push(request('Fetch.failRequest', { requestId, errorReason: 'Failed' }));
      return;
    }
    transfers.push(
      request('Fetch.fulfillRequest', {
        requestId,
        responseCode,
        ...(body ? { body } : {}),
        responseHeaders: headers,
      }),
    );
  });

  await request('Fetch.enable', {
    patterns: [{ urlPattern: 'https://unstone.github.io/web-ppt-samples/*' }, { urlPattern: 'https://view.officeapps.live.com/*' }],
  });
  try {
    await request('Page.navigate', { url: await page('') });
    await waitFor("document.querySelectorAll('.sample-card').length >= 2", '清单两张卡');

    await request('Page.navigate', { url: await page('p=5') });
    await waitFor(
      "document.querySelectorAll('.sample-card').length >= 2 && !new URL(location.href).searchParams.has('p') && document.querySelector('.preview')?.hidden === true",
      '没有 sample 的孤儿 p 被清掉',
    );

    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=3') });
    await waitFor(ready('3 / 7'), '地址 p=3 停在第 3 页');
    if (!String(await search()).includes('p=3')) throw new Error('落到第 3 页后地址丢掉了 p=3');
    if ((await evaluate("new URL(location.href).searchParams.get('sample')")) !== 'page-contract.pptx') {
      throw new Error('深链打开后丢掉了 sample');
    }

    await click('.preview-next');
    await waitFor(ready('4 / 7'), '从深链页翻到下一页');
    if (!String(await search()).includes('p=4')) throw new Error('翻页没有回写 p=4');

    await evaluate('history.back()');
    await waitFor(
      "document.querySelector('.preview')?.hidden === true && !location.search.includes('sample=') && !location.search.includes('p=')",
      '后退回到上一份完整导航',
    );

    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=foo') });
    await waitFor(`${ready('1 / 7')} && !location.search.includes('p=')`, '非法 p 落到第一页并删掉');

    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=0') });
    await waitFor(ready('1 / 7'), 'p=0 落到第一页');

    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=999') });
    await waitFor(`${ready('7 / 7')} && /[?&]p=7(?:&|$)/.test(location.search)`, '超出总页夹到最后一页并回写');

    await request('Page.navigate', { url: await page('sample=hidden-contract.pptx&p=2') });
    await waitFor(ready('2 / 5'), '深链可以停在隐藏页');

    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=3') });
    await waitFor(ready('3 / 7'), '放映前再次落到第 3 页');
    await evaluate(`(() => {
      const host = document.querySelector('.preview-wrap');
      globalThis.__nativePreviewFullscreen = host.requestFullscreen.bind(host);
      host.requestFullscreen = () => Promise.reject(new TypeError('Fullscreen denied'));
    })()`);
    try {
      await click('.preview-full');
      await waitFor(
        "document.querySelector('.preview-wrap')?.classList.contains('is-presenting') && document.querySelector('.preview-p-pager')?.textContent === '3 / 7'",
        '深链页进放映仍是第 3 页',
      );
      await press('Escape', 27);
      await waitFor("!document.querySelector('.preview-wrap')?.classList.contains('is-presenting')", 'Esc 离开放映');
      if ((await evaluate("document.querySelector('.preview-pager')?.textContent")) !== '3 / 7') {
        throw new Error('离开放映后离开了深链页');
      }
    } finally {
      await evaluate(`(() => {
        const host = document.querySelector('.preview-wrap');
        if (host && globalThis.__nativePreviewFullscreen) host.requestFullscreen = globalThis.__nativePreviewFullscreen;
        delete globalThis.__nativePreviewFullscreen;
      })()`);
    }

    await press('g', 71, 'KeyG');
    await waitFor("document.querySelector('.slide-grid:not([hidden])')", '深链后打开网格');
    await click('.slide-grid-item[data-index="4"]');
    await waitFor(`${ready('5 / 7')} && !document.querySelector('.slide-grid:not([hidden])')`, '网格跳页');
    if (!String(await search()).includes('p=5')) throw new Error('网格跳页没有回写 p=5');

    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=3') });
    await waitFor(ready('3 / 7'), '换样本前停在第 3 页');
    await evaluate('document.querySelector(\'.sample-card[data-file="hidden-contract.pptx"] button\').click()');
    await waitFor(ready('1 / 5'), '换样本从第一页打开');
    if (String(await search()).includes('p=')) throw new Error('换样本没有清掉 p');
    if ((await evaluate("new URL(location.href).searchParams.get('sample')")) !== 'hidden-contract.pptx') {
      throw new Error('换样本没有改写成新文件名');
    }

    failFile = 'page-contract.pptx';
    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=3') });
    await waitFor(
      "document.querySelector('.preview-stage .err') && document.querySelector('.preview-pager')?.textContent === '— / —'",
      '失败打开不落页',
    );
    if (!String(await search()).includes('p=3')) throw new Error('失败打开改掉了地址里的 p');
    await press('g', 71, 'KeyG');
    if (await evaluate("document.querySelector('.slide-grid:not([hidden])')")) {
      throw new Error('失败打开后 G 制造了网格');
    }

    failFile = '';
    await request('Page.navigate', { url: await page('sample=page-contract.pptx&p=3') });
    await waitFor(ready('3 / 7'), '关浮层前停在第 3 页');
    await click('.preview-close');
    await waitFor(
      "document.querySelector('.preview')?.hidden === true && !new URL(location.href).searchParams.has('sample') && !new URL(location.href).searchParams.has('p')",
      '关浮层清掉 sample 和 p',
    );

    // 超链接交互契约：预览浮层、对比 Office 分屏与页内放映均放行安全外链、拦截危险协议、支持内部跳页并同步 ?p=
    const inspectExternalClick = () =>
      evaluate(`(() => {
        const link = document.querySelector('.preview-stage a[href="https://example.com/shared"]');
        if (!link) return { found: false };
        const target = link.querySelector('span, tspan') ?? link;
        const cursor = getComputedStyle(target).cursor;
        let preventedByApp = null;
        const guard = (event) => {
          preventedByApp = event.defaultPrevented;
          // 仅在断言应用未拦截后再阻止测试浏览器真正访问外网
          event.preventDefault();
        };
        document.addEventListener('click', guard, { once: true });
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        document.removeEventListener('click', guard);
        return {
          found: true,
          target: link.getAttribute('target'),
          rel: link.getAttribute('rel'),
          cursor,
          preventedByApp,
        };
      })()`);

    await request('Page.navigate', { url: await page('sample=hyperlinks-contract.pptx') });
    await waitFor(ready('1 / 3'), '超链接样本预览第 1 页就绪');
    const previewExt = await inspectExternalClick();
    if (
      !previewExt.found
      || previewExt.target !== '_blank'
      || previewExt.rel !== 'noopener noreferrer'
      || previewExt.cursor !== 'pointer'
      || previewExt.preventedByApp !== false
    ) {
      throw new Error(`样本预览浮层外链交互异常：${JSON.stringify(previewExt)}`);
    }
    if ((await evaluate("document.querySelector('.preview-pager')?.textContent")) !== '1 / 3') {
      throw new Error('样本预览点击外链后误翻页');
    }
    const unsafeInfo = await evaluate(`(() => {
      const dangerousHrefs = document.querySelectorAll('.preview-stage a[href^="javascript:"], .preview-stage a[href^="data:"]').length;
      const unsafeSpan = [...document.querySelectorAll('.preview-stage span')].find((node) => node.textContent === '危险来源');
      return {
        dangerousHrefs,
        textFound: !!unsafeSpan,
        wrappedInHref: !!unsafeSpan?.closest('a[href]'),
      };
    })()`);
    if (unsafeInfo.dangerousHrefs !== 0 || !unsafeInfo.textFound || unsafeInfo.wrappedInHref) {
      throw new Error(`危险协议链接安全边界异常：${JSON.stringify(unsafeInfo)}`);
    }

    await evaluate(
      "document.querySelector('.preview-stage [data-slide=\"3\"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))",
    );
    await waitFor(`${ready('3 / 3')} && /[?&]p=3(?:&|$)/.test(location.search)`, '样本预览内部绝对跳页并同步 p=3');

    await request('Page.navigate', { url: await page('sample=hyperlinks-contract.pptx') });
    await waitFor(ready('1 / 3'), '重开超链接样本准备测试相对跳页与键盘激活');
    await evaluate(
      "document.querySelector('.preview-stage [data-slide=\"2\"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))",
    );
    await waitFor(`${ready('2 / 3')} && /[?&]p=2(?:&|$)/.test(location.search)`, '样本预览内部相对跳页并同步 p=2');

    await click('.preview-prev');
    await waitFor(ready('1 / 3'), '回到第 1 页测试键盘 Enter 内部跳页');
    await evaluate(`(() => {
      const jump = document.querySelector('.preview-stage [data-slide="3"]');
      jump.focus();
      jump.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    await waitFor(`${ready('3 / 3')} && /[?&]p=3(?:&|$)/.test(location.search)`, '样本预览键盘 Enter 内部跳页并同步 p=3');

    // 对比 Office 分屏（默认动画演示态）：外链放行且不误推进翻页，内链跳页同步 ?p= 且保留 compare=office
    await request('Page.navigate', { url: await page('sample=hyperlinks-contract.pptx&compare=office') });
    await waitFor(
      `${ready('1 / 3')} && document.querySelector('.preview-box')?.classList.contains('is-comparing') && document.querySelector('.preview-box')?.classList.contains('is-compare-animate')`,
      '对比 Office 分屏就绪',
    );
    const compareExt = await inspectExternalClick();
    if (!compareExt.found || compareExt.preventedByApp !== false || compareExt.cursor !== 'pointer') {
      throw new Error(`对比 Office 分屏外链被错误拦截：${JSON.stringify(compareExt)}`);
    }
    if ((await evaluate("document.querySelector('.preview-pager')?.textContent")) !== '1 / 3') {
      throw new Error('对比 Office 动画模式下点击外链误触发了前进翻页');
    }
    await evaluate(
      "document.querySelector('.preview-stage [data-slide=\"3\"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))",
    );
    await waitFor(
      `${ready('3 / 3')} && new URL(location.href).searchParams.get('compare') === 'office' && new URL(location.href).searchParams.get('p') === '3'`,
      '对比 Office 分屏内部跳页并保留 compare=office 与 p=3',
    );

    // 对比动画模式下点击非链接画布仍可推进翻页
    await request('Page.navigate', { url: await page('sample=hyperlinks-contract.pptx&compare=office') });
    await waitFor(
      `${ready('1 / 3')} && document.querySelector('.preview-box')?.classList.contains('is-compare-animate')`,
      '对比模式回到第 1 页',
    );
    await evaluate(
      "document.querySelector('.preview-stage svg > rect')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))",
    );
    await waitFor(`${ready('2 / 3')} && new URL(location.href).searchParams.get('p') === '2'`, '对比动画模式点空白画布仍正常前进');

    // 页内放映模式：外链照常放行不误翻页，内链照常跳页同步页码
    await request('Page.navigate', { url: await page('sample=hyperlinks-contract.pptx') });
    await waitFor(ready('1 / 3'), '放映前回到超链接第 1 页');
    await evaluate(`(() => {
      const host = document.querySelector('.preview-wrap');
      globalThis.__nativePreviewFullscreen = host.requestFullscreen.bind(host);
      host.requestFullscreen = () => Promise.reject(new TypeError('Fullscreen denied'));
    })()`);
    try {
      await click('.preview-full');
      await waitFor(
        "document.querySelector('.preview-wrap')?.classList.contains('is-presenting') && document.querySelector('.preview-p-pager')?.textContent === '1 / 3'",
        '超链接样本进入页内放映',
      );
      const presentExt = await inspectExternalClick();
      if (!presentExt.found || presentExt.preventedByApp !== false) {
        throw new Error(`放映模式外链交互异常：${JSON.stringify(presentExt)}`);
      }
      if ((await evaluate("document.querySelector('.preview-p-pager')?.textContent")) !== '1 / 3') {
        throw new Error('放映模式点击外链误翻页');
      }
      await evaluate(
        "document.querySelector('.preview-stage [data-slide=\"3\"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))",
      );
      await waitFor(
        "document.querySelector('.preview-p-pager')?.textContent === '3 / 3' && new URL(location.href).searchParams.get('p') === '3'",
        '放映模式内部跳页同步页码与 p=3',
      );
      await press('Escape', 27);
      await waitFor("!document.querySelector('.preview-wrap')?.classList.contains('is-presenting')", '超链接测试结束离开放映');
    } finally {
      await evaluate(`(() => {
        const host = document.querySelector('.preview-wrap');
        if (host && globalThis.__nativePreviewFullscreen) host.requestFullscreen = globalThis.__nativePreviewFullscreen;
        delete globalThis.__nativePreviewFullscreen;
      })()`);
    }

    console.log('  样本页 ?sample= + ?p= 深链与超链接交互通过');
  } finally {
    await Promise.all(transfers);
    await request('Fetch.disable');
    unsubscribe();
  }
}
