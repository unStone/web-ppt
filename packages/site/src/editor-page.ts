import type { EditorApplication } from './editor-application';
import { editorButtons as buttons, editorElements } from './editor-elements';
import { languageReady, setMessage, setText } from './i18n/runtime';
import { message } from './i18n/message';
import { bindEditorChrome } from './editor-chrome';

const { app, fileInput, canvasState, statusText, documentKind } = editorElements;
const bootstrap = new AbortController();
const chrome = new AbortController();
bindEditorChrome(chrome.signal);
window.addEventListener('pagehide', () => chrome.abort(), { once: true });
let loading: Promise<EditorApplication> | undefined;
let activeApplication: EditorApplication | undefined;
let languageInitialized = false;

// 仅在显式 ?coi= 或用户已持久化开启偏好时按需动态加载 COI 模块，守住首屏零成本。
const hasCoiIntent =
  new URLSearchParams(location.search).has('coi')
  || (() => {
    try {
      return Boolean(localStorage.getItem('web-ppt:coi:policy'));
    } catch {
      return false;
    }
  })();
if (hasCoiIntent) {
  void import('./coi').then(({ initCoiFromLocation }) =>
    initCoiFromLocation({ isDirty: () => Boolean(activeApplication?.page?.current?.session.editor.isDirty()) }),
  );
}

function getApplication(): Promise<EditorApplication> {
  return (loading ??= import('./editor-application')
    .then(async ({ createSiteEditorApplication }) => {
      const application = await createSiteEditorApplication();
      activeApplication = application;
      bootstrap.abort();
      // 仅在显式 ?cli=1 / ?cli=true 时按需挂载控制台 CLI，守住首屏与常规激活零开销。
      const cliParam = new URLSearchParams(location.search).get('cli');
      if (cliParam === '1' || cliParam === 'true') {
        void import('./editor-browser-cli').then(({ attachBrowserCli }) => {
          if (!application.page) return;
          const handle = attachBrowserCli({
            files: application.files,
            recovery: application.recovery,
            snapshot: () => application.page?.host.tools?.snapshot(),
          });
          chrome.signal.addEventListener('abort', () => handle.dispose(), { once: true });
        });
      }
      return application;
    })
    .catch((error) => {
      loading = undefined;
      throw error;
    }));
}

function startupFailure(error: unknown): void {
  const failure = message('打开失败：{detail}', { detail: error instanceof Error ? error.message : String(error) });
  canvasState.hidden = false;
  canvasState.querySelector('.spinner')?.setAttribute('hidden', '');
  setText(canvasState.querySelector('strong')!, '演示文稿打开失败');
  setMessage(canvasState.querySelector('small')!, failure);
  setMessage(statusText, failure);
  statusText.dataset.tone = 'error';
  setText(documentKind, '未打开文稿');
  delete app.dataset.loading;
  buttons.newFile.disabled = fileInput.disabled = !languageInitialized;
}

// Cordis 尚未就绪时只保留重试入口，成功接管后不再留下页面级业务监听。
buttons.newFile.disabled = fileInput.disabled = true;
buttons.newFile.addEventListener(
  'click',
  (event) => {
    event.stopImmediatePropagation();
    void getApplication()
      .then((application) => application.opening?.create())
      .catch(startupFailure);
  },
  { signal: bootstrap.signal },
);
fileInput.addEventListener(
  'change',
  (event) => {
    event.stopImmediatePropagation();
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file)
      void getApplication()
        .then((application) => application.opening?.open(file, file.name))
        .catch(startupFailure);
  },
  { signal: bootstrap.signal },
);
void languageReady
  .then(async () => {
    languageInitialized = true;
    const application = await getApplication();
    // 仅在显式 ?room=... 时按需动态加载实时协作插件，默认 URL 保持零网络与零包体成本。
    if (new URLSearchParams(location.search).get('room')?.trim()) {
      const { startSiteLiveCollab } = await import('./editor-live-collab');
      if (startSiteLiveCollab(application, location.search, { signal: chrome.signal })) return;
    }
    return application.opening?.loadExample(new URL('./demo/showcase.pptx', document.baseURI), 'showcase.pptx');
  })
  .catch(startupFailure);
