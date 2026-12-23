// 真实浏览器里的 Worker 解析契约，由 worker-parity-suite.mjs 打包后在 headless Chrome 中调用：
// 同一份固件分别走主线程 parse() 与模块 Worker 的 parseInWorker()，归一化后逐项比较，并给出图表与图元的事实。
// 模块级状态在页面的整个生命周期内保留：Worker 与主线程按同一顺序解析同一批文稿，
// 因为 SVG 里的 id 来自各线程自己的累加计数器，两边的解析序列一旦不同，id 就会对不上。
import { parse, parseInWorker } from '@web-ppt/core';

type Json = unknown;

let sharedWorker: Worker | null = null;

function entryWorker(): Worker {
  sharedWorker ??= new Worker(new URL('@web-ppt/core/worker', import.meta.url), { type: 'module' });
  return sharedWorker;
}

export function stop(): void {
  sharedWorker?.terminate();
  sharedWorker = null;
}

export async function loadFixture(file: string): Promise<ArrayBuffer> {
  const response = await fetch(`/${file}`);
  if (!response.ok) throw new Error(`读取固件 ${file} 失败：HTTP ${response.status}`);
  return response.arrayBuffer();
}

/** 去掉无法结构化克隆的 dispose，把两边各自生成的 URL 换成「协议 + 首次出现序号」，其余内容原样保留。 */
function normalize(pres: any): Json {
  const { dispose, ...plain } = pres;
  const urls = new Map<string, string>();
  return JSON.parse(
    JSON.stringify(plain, (_key, value) => {
      if (typeof value !== 'string') return value;
      const scheme = value.startsWith('blob:') ? 'blob' : value.startsWith('asset:') ? 'asset' : null;
      if (!scheme) return value;
      if (!urls.has(value)) urls.set(value, `${scheme}:${urls.size}`);
      return urls.get(value);
    }),
  );
}

function shorten(value: Json): Json {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text === undefined ? null : text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

function firstDiff(a: Json, b: Json, path = '$'): { path: string; main: Json; worker: Json } | null {
  if (a === b) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return { path, main: shorten(a), worker: shorten(b) };
  }
  if (Array.isArray(a) !== Array.isArray(b)) return { path, main: shorten(a), worker: shorten(b) };
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const diff = firstDiff(a[key], b[key], `${path}.${key}`);
    if (diff) return diff;
  }
  return null;
}

function walk(elements: any[], visit: (element: any, depth: number) => void): void {
  const descend = (list: any[], depth: number) => {
    for (const element of list ?? []) {
      visit(element, depth);
      if (element.kind === 'group') descend(element.children, depth + 1);
    }
  };
  descend(elements, 0);
}

function kinds(pres: any): Record<string, number> {
  const counts: Record<string, number> = {};
  walk(
    pres.slides.flatMap((slide: any) => slide.elements),
    (element) => {
      counts[element.kind] = (counts[element.kind] ?? 0) + 1;
    },
  );
  return counts;
}

function slideFacts(pres: any, slides: number[]) {
  return slides.map((index) => {
    const texts: string[] = [];
    const groups = { total: 0 };
    walk(pres.slides[index].elements, (element) => {
      if (element.kind === 'group') groups.total++;
      if (element.kind === 'shape') {
        for (const paragraph of element.text?.paragraphs ?? []) {
          const line = paragraph.runs.map((run: any) => run.text).join('');
          if (line && !texts.includes(line)) texts.push(line);
        }
      }
    });
    return { slide: index, groups: groups.total, texts };
  });
}

function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value.toString(16).padStart(8, '0');
}

function imageFacts(pres: any) {
  const facts: { slide: number; element: number; svg: boolean; chars: number; paths: number; hash: string }[] = [];
  pres.slides.forEach((slide: any, slideIndex: number) => {
    slide.elements.forEach((element: any, elementIndex: number) => {
      if (element.kind !== 'image') return;
      const src = typeof element.src === 'string' ? element.src : '';
      const svg = src.startsWith('data:image/svg+xml');
      const text = svg ? decodeURIComponent(src.slice(src.indexOf(',') + 1)) : '';
      facts.push({
        slide: slideIndex,
        element: elementIndex,
        svg,
        chars: text.length,
        paths: svg ? text.split('<path').length - 1 : 0,
        hash: hash(text),
      });
    });
  });
  return facts;
}

interface Parsed {
  pres?: Json;
  error?: string;
  reason?: string;
}

async function parseOnMain(bytes: ArrayBuffer): Promise<Parsed> {
  try {
    const pres = await parse(bytes.slice(0), { lazy: false });
    const normalized = normalize(pres);
    pres.dispose?.();
    return { pres: normalized };
  } catch (error) {
    const failure = error as Error & { reason?: string };
    return { error: failure.message, reason: failure.reason };
  }
}

async function parseIn(worker: Worker, bytes: ArrayBuffer): Promise<Parsed> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('Worker 在 15 秒内没有应答：入口没有安装 onmessage')), 15_000),
  );
  try {
    const pres = (await Promise.race([parseInWorker(worker, bytes.slice(0)), timeout])) as any;
    const normalized = normalize(pres);
    pres.dispose?.();
    return { pres: normalized };
  } catch (error) {
    const failure = error as Error & { reason?: string };
    return { error: failure.message, reason: failure.reason };
  }
}

function compare(main: Parsed, worker: Parsed) {
  if (main.error || worker.error) {
    return {
      same: false,
      mainError: main.error ?? null,
      workerError: worker.error ?? null,
      mainReason: main.reason ?? null,
      workerReason: worker.reason ?? null,
    };
  }
  const diff = firstDiff(main.pres, worker.pres);
  return {
    same: !diff,
    slides: [(main.pres as any).slides.length, (worker.pres as any).slides.length],
    firstDiff: diff,
    mainKinds: kinds(main.pres),
    workerKinds: kinds(worker.pres),
  };
}

/** 逐份对照；inspect 里的文稿另带图表页的文字与图元图片的事实（两边各一份）。 */
export async function compareFixtures(files: string[], inspect: { file: string; slides: number[] }[] = []) {
  const worker = entryWorker();
  const rows: unknown[] = [];
  for (const file of files) {
    const bytes = await loadFixture(file);
    const main = await parseOnMain(bytes);
    const fromWorker = await parseIn(worker, bytes);
    const row: Record<string, unknown> = { file, ...compare(main, fromWorker) };
    const target = inspect.find((item) => item.file === file);
    if (target && row.same) {
      row.slidesFacts = slideFacts(fromWorker.pres, target.slides);
      row.mainImages = imageFacts(main.pres);
      row.workerImages = imageFacts(fromWorker.pres);
    }
    rows.push(row);
  }
  return rows;
}

/** 既有的拒绝边界：带 PK 魔数但不是 ZIP 的字节，两边都必须拒绝。 */
export async function corruptArchive() {
  const bytes = new TextEncoder().encode(`PK\u0003\u0004${'not a zip archive. '.repeat(80)}`).buffer as ArrayBuffer;
  return compare(await parseOnMain(bytes), await parseIn(entryWorker(), bytes));
}

/**
 * 失败对照：三个全新的对照 Worker 各自加载真实入口后，按指令清除默认解析能力。
 * 只比较元素种类——新 Worker 的 id 计数器从零开始，与已经解析过文稿的主线程不共享，不能比较 SVG 内容。
 */
export async function controlScenario(chartFile: string, metafileFile: string, name: 'decoder' | 'parser' | 'both') {
  const decks = { chart: await loadFixture(chartFile), metafile: await loadFixture(metafileFile) };
  const controls = {
    decoder: { decoder: true },
    parser: { parser: true },
    both: { parser: true, decoder: true },
  } as const;
  const control = controls[name];
  const worker = new Worker(new URL('./worker-parity-control-worker.js', import.meta.url), { type: 'module' });
  const cleared = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('对照 Worker 没有确认清除指令')), 15_000);
    worker.addEventListener('message', function listener(event: MessageEvent) {
      const message = event.data;
      if (message?.type === 'test:control-failed') {
        worker.removeEventListener('message', listener);
        clearTimeout(timer);
        reject(new Error(`对照 Worker 失败：${message.error}`));
        return;
      }
      if (message?.type !== 'test:defaults-cleared') return;
      worker.removeEventListener('message', listener);
      clearTimeout(timer);
      resolve(message);
    });
    worker.addEventListener('error', () => reject(new Error('对照 Worker 加载失败')));
  });
  worker.postMessage({ type: 'test:clear-defaults', ...control });
  await cleared;
  const outcomes: Record<string, unknown> = {};
  for (const [deck, bytes] of Object.entries(decks)) {
    outcomes[deck] = compare(await parseOnMain(bytes), await parseIn(worker, bytes));
  }
  worker.terminate();
  return outcomes;
}

/** 打包器产物的运行契约：esbuild 产物是自包含的单文件；Vite 产物由它自己的 main.js 创建 Worker。 */
export async function compareBundled(bundles: { esbuild: string; vite: string }, files: string[]) {
  const results: Record<string, unknown> = {};
  for (const file of files) {
    const bytes = await loadFixture(file);
    const main = await parseOnMain(bytes);
    const esbuildWorker = new Worker(bundles.esbuild, { type: 'module' });
    const viaEsbuild = await parseIn(esbuildWorker, bytes);
    esbuildWorker.terminate();
    const consumer = await import(/* @vite-ignore */ bundles.vite);
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Vite 产物创建的 Worker 在 15 秒内没有应答')), 15_000),
    );
    let viaVite: Parsed;
    try {
      const pres = (await Promise.race([consumer.run(bytes.slice(0)), timeout])) as any;
      const normalized = normalize(pres);
      pres.dispose?.();
      viaVite = { pres: normalized };
    } catch (error) {
      viaVite = { error: (error as Error).message };
    }
    // 新建的 Worker 各有自己的 id 计数器，图元 SVG 里的 id 与主线程不同，所以图元文稿另带图片事实供逐项核对
    const images = (parsed: Parsed) => imageFacts(parsed.pres ?? { slides: [] });
    results[file] = {
      esbuild: { ...compare(main, viaEsbuild), workerImages: images(viaEsbuild) },
      vite: { ...compare(main, viaVite), workerImages: images(viaVite) },
    };
  }
  return results;
}
