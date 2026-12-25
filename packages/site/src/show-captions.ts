import { setText } from './i18n/runtime';
interface LocalSpeech {
  processLocally: boolean;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  abort(): void;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: () => void;
  onend: () => void;
}
interface LocalSpeechClass {
  new (): LocalSpeech;
  available?: (options: { langs: string[]; processLocally: true }) => Promise<string>;
}
/** 同时要求本地模式与已安装的语言包，绝不调用云端识别或触发下载。 */
export function enableCaptions(host: HTMLElement, signal: AbortSignal, display: (text: string) => void, status: Element) {
  const platform = window as Window & { SpeechRecognition?: LocalSpeechClass; webkitSpeechRecognition?: LocalSpeechClass };
  const Speech = platform.SpeechRecognition ?? platform.webkitSpeechRecognition;
  if (!Speech?.available || !('processLocally' in Speech.prototype)) return;
  const lang = document.documentElement.lang === 'en' ? 'en-US' : 'zh-CN';
  void Speech.available({ langs: [lang], processLocally: true })
    .then((available) => {
      if (signal.aborted || available !== 'available') return;
      const button = document.createElement('button');
      button.dataset.showAction = 'captions';
      setText(button, '本机字幕');
      host.append(button);
      let current: LocalSpeech | undefined;
      const cancel = () => {
        const previous = current;
        current = undefined;
        previous?.abort();
        display('');
        button.setAttribute('aria-pressed', 'false');
      };
      signal.addEventListener('abort', cancel, { once: true });
      button.onclick = () => {
        if (current) return cancel();
        const speech = new Speech();
        speech.processLocally = true;
        if (!speech.processLocally) {
          button.remove();
          return;
        }
        speech.lang = lang;
        speech.continuous = true;
        speech.interimResults = true;
        speech.onresult = (e) => {
          if (current === speech) display(e.results[e.results.length - 1][0].transcript);
        };
        speech.onerror = () => {
          if (current === speech) {
            cancel();
            setText(status, '本机字幕不可用');
          }
        };
        speech.onend = () => {
          if (current === speech) {
            current = undefined;
            display('');
            button.setAttribute('aria-pressed', 'false');
          }
        };
        current = speech;
        try {
          speech.start();
          button.setAttribute('aria-pressed', 'true');
        } catch {
          cancel();
          setText(status, '本机字幕不可用');
        }
      };
    })
    .catch(() => {
      if (!signal.aborted) setText(status, '本机字幕不可用');
    });
}
