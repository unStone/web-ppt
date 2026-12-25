export async function openFixture({ evaluate, waitFor, click }, url, name, { discardRecovery = false } = {}) {
  await evaluate(
    `(async () => {
    window.confirm = () => true;
    const bytes = await fetch(${JSON.stringify(url)}).then((response) => response.arrayBuffer());
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], ${JSON.stringify(name)}, {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    }));
    const input = document.querySelector('#fileInput');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`,
    true,
  );
  const ready = `document.querySelector('#fileName')?.textContent === ${JSON.stringify(name)}
    && !document.querySelector('#editorApp')?.dataset.loading`;
  if (discardRecovery) {
    await waitFor(`(${ready}) || document.querySelector('#recoveryPrompt')?.hidden === false`, '文稿或恢复选择就绪');
    if (await evaluate("document.querySelector('#recoveryPrompt')?.hidden === false")) await click('#discardRecovery');
  }
  await waitFor(ready, `${name} 就绪`);
}

export async function selectPaneObject({ evaluate, waitFor }, name) {
  await evaluate(`(() => {
    const row = [...document.querySelectorAll('[data-pane-element]')]
      .find((candidate) => candidate.querySelector('[data-pane-name]')?.textContent === ${JSON.stringify(name)});
    row?.click();
  })()`);
  await waitFor(
    `[...document.querySelectorAll('[data-pane-element]')].some((candidate) =>
    candidate.getAttribute('aria-selected') === 'true'
    && candidate.querySelector('[data-pane-name]')?.textContent === ${JSON.stringify(name)})`,
    `${name} 选中`,
  );
}

export async function changeValue({ evaluate }, selector, value, event = 'change') {
  await evaluate(`(() => {
    const control = document.querySelector(${JSON.stringify(selector)});
    const taskPanel = control.closest('[role="tabpanel"]');
    if (taskPanel?.hidden) document.getElementById(taskPanel.getAttribute('aria-labelledby')).click();
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
  })()`);
}

export async function captureSaveAndReopen(context, name, capture = false) {
  await context.evaluate(`(() => {
    const original = HTMLAnchorElement.prototype.click;
    globalThis.__restoreSaveDownload = () => { HTMLAnchorElement.prototype.click = original; };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) globalThis.__capturedDownload = { name: this.download, href: this.href };
      else original.call(this);
    };
  })()`);
  try {
    return await saveAndReopen(context, name, capture);
  } finally {
    await context.evaluate('globalThis.__restoreSaveDownload(); delete globalThis.__restoreSaveDownload');
  }
}

export async function saveAndReopen({ evaluate, waitFor, click }, name, capture = false) {
  await evaluate('globalThis.__capturedDownload = null');
  await click('#saveFile');
  await waitFor('!!globalThis.__capturedDownload', `${name} 下载`);
  const saved = await evaluate(
    `(async () => {
    const captured = globalThis.__capturedDownload;
    const bytes = await fetch(captured.href).then((response) => response.arrayBuffer());
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], ${JSON.stringify(name)}, {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    }));
    const input = document.querySelector('#fileInput');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (${capture}) return Array.from(new Uint8Array(bytes));
  })()`,
    true,
  );
  await waitFor(
    `document.querySelector('#fileName')?.textContent === ${JSON.stringify(name)}
    && !document.querySelector('#editorApp')?.dataset.loading`,
    `${name} 重开`,
  );
  if (capture) return Buffer.from(saved);
}
