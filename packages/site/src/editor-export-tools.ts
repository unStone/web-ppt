import type { Presentation } from '@web-ppt/core';
import { download } from './download';
import { setText, setMessage } from './i18n/runtime';
import type { SiteMessage } from './i18n/message';
import type { DocumentFontService } from './editor-document-fonts';

/** 模态窗口持有固定投影；取消只终止导出，不修改编辑历史。 */
export function showDocumentExport(
  presentation: Presentation,
  name: string,
  comments: boolean,
  nativePpt: () => Promise<Uint8Array>,
  lifetime?: AbortSignal,
  fonts?: DocumentFontService,
): Promise<void> {
  if (lifetime?.aborted) return Promise.resolve();
  const dialog = document.createElement('dialog');
  dialog.id = 'documentExportDialog';
  dialog.setAttribute('aria-labelledby', 'documentExportTitle');
  dialog.innerHTML = `<style>#documentExportDialog{width:min(420px,calc(100vw - 48px));border:1px solid #ddd;border-radius:12px;padding:24px}#documentExportDialog::backdrop{background:#11182770}#documentExportDialog [hidden]{display:none}#documentExportDialog input[type=number]{width:90px}#documentExportDialog label{display:flex;justify-content:space-between;gap:16px;margin:10px 0;align-items:center;font-size:14px}#documentExportDialog header{display:flex;align-items:center;justify-content:space-between}#documentExportDialog h2{font-size:19px;margin:0}#documentExportDialog :is(select,input,button){border:1px solid #cfdae6;border-radius:5px;padding:4px 7px;font:inherit}#documentExportDialog [type=submit]{color:white;background:#b9461a}#documentExportDialog p{font-size:13px;line-height:1.5}#documentExportDialog footer{display:flex;justify-content:flex-end;gap:8px}#documentExportDialog [role=status]{min-height:2em}</style>
<header><h2 id="documentExportTitle"></h2></header><form toolname="ppt_export_dialog" tooldescription="Configure and export the current presentation to PDF, vector PDF, WebM, MP4, GIF, JPEG, JPEG ZIP, PNG ZIP, or legacy PPT."><label><span data-format></span><select name="format" toolparamdescription="Output format: pdf, vector, video (WebM), mp4, gif, jpeg, jpegZip, imageZip (PNG ZIP), or ppt."><option value="pdf"></option><option value="vector"></option><option value="video">WebM</option><option value="mp4">MP4</option><option value="gif">GIF</option><option value="jpeg">JPEG</option><option value="jpegZip">JPEG ZIP</option><option value="imageZip"></option><option value="ppt">PPT</option></select></label>
<label data-resolution><span data-scale></span><select name="scale" toolparamdescription="Render scale multiplier (1, 2, or 3)."><option value="1">1×</option><option value="2" selected>2×</option><option value="3">3×</option></select></label>
<label><span data-hidden></span><input name="skipHidden" type="checkbox" checked toolparamdescription="Skip hidden slides when exporting."></label>
<label data-pdf><span data-steps></span><input name="animationSteps" type="checkbox" toolparamdescription="Expand animation click groups into separate pages or static frames."></label>
<label><span data-comments></span><input name="showComments" type="checkbox" toolparamdescription="Include slide comments in exported output."></label>
<label data-jpeg hidden><span data-quality></span><input name="quality" type="number" min="1" max="100" value="90" toolparamdescription="JPEG compression quality percentage (1-100)."></label>
<label data-single hidden><span data-page></span><select name="page" toolparamdescription="1-based slide number to export for single-slide JPEG."></select></label>
<label data-mp4 hidden><span data-audio></span><input name="audio" type="checkbox" checked toolparamdescription="Include audio track for MP4 (AAC) or WebM (Opus) video export."></label>
<label data-mp4 hidden><span data-overlay></span><input name="overlay" type="checkbox" checked toolparamdescription="Composite embedded video frames during MP4 or WebM export."></label>
<label data-video hidden><span data-fps></span><select name="fps" toolparamdescription="Video or GIF frame rate per second."><option>12</option><option selected>24</option><option>30</option><option>60</option></select></label>
<label data-video hidden><span data-duration></span><input name="duration" type="number" min="0.1" max="3600" step="0.1" value="3" toolparamdescription="Hold duration per slide in seconds."></label>
<label data-video hidden><span data-click-delay></span><input name="clickDelay" type="number" min="0" max="60" step="0.1" value="0.7" toolparamdescription="Delay between animation click groups in seconds."></label>
<label data-video hidden><span data-animations></span><input name="animations" type="checkbox" checked toolparamdescription="Play slide animations and transitions in exported video or GIF."></label>
<label data-video hidden><span data-posters></span><input name="mediaPosters" type="checkbox" toolparamdescription="Allow static posters for embedded audio or video media."></label>
<p data-help></p><p role="status" aria-live="polite"></p><ul data-export-issues hidden></ul><footer><button type="button" data-close></button><button type="submit" data-export></button></footer></form>`;
  for (const [selector, label] of [
    ['h2', '导出文件'],
    ['[data-format]', '文件格式'],
    ['[data-scale]', '清晰度'],
    ['[data-hidden]', '跳过隐藏页'],
    ['option[value=pdf]', 'PDF（图片页面）'],
    ['option[value=vector]', 'PDF（可搜索文字）'],
    ['option[value=imageZip]', 'PNG ZIP'],
    ['[data-steps]', '按动画点击批次展开页面'],
    ['[data-comments]', '导出包含批注'],
    ['[data-help]', 'PDF 使用图片页面保留外观，文字不可选中；勾选批注后同时写入原生 PDF 批注。'],
    ['[data-fps]', '帧率'],
    ['[data-audio]', '包含音轨（MP4 AAC / WebM Opus）'],
    ['[data-overlay]', '合成内嵌视频画面'],
    ['[data-quality]', 'JPEG 质量（%）'],
    ['[data-page]', '导出页码'],
    ['[data-duration]', '每页停留（秒）'],
    ['[data-click-delay]', '点击批次间隔（秒）'],
    ['[data-animations]', '播放动画与切换'],
    ['[data-posters]', '允许内嵌音视频使用静态封面'],
    ['[data-close]', '关闭'],
    ['[data-export]', '导出'],
  ] as const)
    setText(dialog.querySelector(selector)!, label);
  const form = dialog.querySelector('form')!,
    status = dialog.querySelector('[role=status]')!;
  const issues = dialog.querySelector<HTMLUListElement>('[data-export-issues]')!;
  const close = dialog.querySelector<HTMLButtonElement>('[data-close]')!;
  dialog.querySelector<HTMLInputElement>('[name=showComments]')!.checked = comments;
  const format = dialog.querySelector<HTMLSelectElement>('[name=format]')!;
  const page = dialog.querySelector<HTMLSelectElement>('[name=page]')!;
  for (let index = 1; index <= presentation.slides.length; index++) page.add(new Option(String(index), String(index)));
  format.onchange = () => {
    setMessage(status, '');
    const video = ['video', 'mp4', 'gif'].includes(format.value),
      jpeg = format.value.startsWith('jpeg'),
      imageZip = format.value === 'imageZip',
      ppt = format.value === 'ppt',
      vector = format.value === 'vector';
    for (const node of dialog.querySelectorAll<HTMLElement>('label:not(:first-child)')) node.hidden = ppt;
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-video]')) node.hidden = !video;
    // WebM（Opus 音轨）与 MP4（AAC 音轨）均支持音频轨与内嵌视频画面合成。
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-mp4]')) node.hidden = format.value !== 'mp4' && format.value !== 'video';
    // PDF、矢量 PDF、JPEG ZIP 与 PNG ZIP 均支持按动画步骤展开静帧，默认不勾选。
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-pdf]')) node.hidden = video || ppt || format.value === 'jpeg';
    dialog.querySelector<HTMLElement>('[data-jpeg]')!.hidden = !jpeg;
    dialog.querySelector<HTMLElement>('[data-single]')!.hidden = format.value !== 'jpeg';
    dialog.querySelector<HTMLElement>('[data-hidden]')!.closest('label')!.hidden = ppt || format.value === 'jpeg';
    const rate = dialog.querySelector<HTMLSelectElement>('[name=fps]')!;
    for (const option of rate.options) option.disabled = format.value === 'gif' && Number(option.value) > 30;
    if (rate.selectedOptions[0].disabled) rate.value = '24';
    dialog.querySelector<HTMLElement>('[data-resolution]')!.hidden = vector || ppt;
    dialog.querySelector<HTMLSelectElement>('[name=scale]')!.value = video ? '1' : '2';
    issues.replaceChildren();
    issues.hidden = true;
    setText(
      dialog.querySelector('[data-help]')!,
      ppt
        ? 'PPT 保留可编辑文字、形状、组合和 PNG/JPEG 图片；不支持的内容会阻止导出。原文件保持不变。'
        : imageZip
          ? '批量导出 PNG 图片压缩包；勾选按动画步骤展开可将每步动画导成独立静帧。'
          : format.value === 'jpegZip'
            ? '单页导出 JPEG，批量导出保留原页码的 ZIP；勾选按动画步骤展开可将每步动画导成独立静帧。'
            : jpeg
              ? '单页导出 JPEG，批量导出保留原页码的 ZIP。'
              : format.value === 'mp4'
                ? 'MP4 使用 H.264 视频和可选 AAC 音轨。'
                : format.value === 'gif'
                  ? 'GIF 最长边 1920 像素，最多 30 帧每秒，不包含声音。'
                  : video
                    ? 'WebM 保留动画与切换，支持可选 Opus 音轨与内嵌视频画面合成。'
                    : vector
                      ? '普通文字可选择和搜索，普通图形保留矢量；特殊效果会转为局部图片并列出说明。需要可用的字体文件，可在“字体与缺字”中加载。'
                      : 'PDF 使用图片页面保留外观，文字不可选中；勾选批注后同时写入原生 PDF 批注。',
    );
  };
  let controller: AbortController | undefined;
  close.onclick = () => {
    if (controller) controller.abort();
    else dialog.close();
  };
  dialog.addEventListener('cancel', (event) => {
    if (controller) {
      event.preventDefault();
      controller.abort();
    }
  });
  form.onsubmit = (event) => {
    event.preventDefault();
    if (controller) return;
    controller = new AbortController();
    const signal = controller.signal,
      data = new FormData(form);
    for (const control of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input,select,[type=submit]'))
      control.disabled = true;
    setText(close, '取消');
    setText(status, '正在导出…');
    issues.replaceChildren();
    issues.hidden = true;
    void (async () => {
      let vectorFailure: ((error: unknown) => SiteMessage) | undefined;
      try {
        const kind = String(data.get('format'));
        const video = ['video', 'mp4', 'gif'].includes(kind),
          ppt = data.get('format') === 'ppt';
        const shared = {
          scale: Number(data.get('scale')),
          skipHidden: data.has('skipHidden'),
          showComments: data.has('showComments'),
          signal,
          onProgress: ({ completed, total }: { completed: number; total: number }) =>
            setText(status, video ? '正在编码视频帧 {completed} / {total}…' : '正在导出页面 {completed} / {total}…', { completed, total }),
        };
        let blob: Blob;
        if (ppt) {
          blob = new Blob([new Uint8Array(await nativePpt())], { type: 'application/vnd.ms-powerpoint' });
        } else if (kind === 'imageZip') {
          const { exportStepExpandedPngZip } = await import('./export-step-expand');
          blob = await exportStepExpandedPngZip(presentation, {
            ...shared,
            animationSteps: data.has('animationSteps'),
          });
        } else if (kind === 'jpeg' || kind === 'jpegZip') {
          const quality = Number(data.get('quality')) / 100;
          if (kind === 'jpegZip' && data.has('animationSteps')) {
            const { exportStepExpandedJpegZip } = await import('./export-step-expand');
            blob = await exportStepExpandedJpegZip(presentation, {
              ...shared,
              quality,
              animationSteps: true,
            });
          } else {
            const { slideToJpeg, presentationToJpegZip } = await import('@web-ppt/core/jpeg');
            const jpeg = { ...shared, quality };
            blob =
              kind === 'jpeg'
                ? await slideToJpeg(presentation, presentation.slides[Number(data.get('page')) - 1], shared.scale, jpeg)
                : await presentationToJpegZip(presentation, jpeg);
          }
        } else if (video) {
          const videoOptions = {
            ...shared,
            fps: Number(data.get('fps')),
            slideDurationMs: Number(data.get('duration')) * 1000,
            clickDelayMs: Number(data.get('clickDelay')) * 1000,
            animations: data.has('animations'),
            transitions: data.has('animations'),
            mediaPosters: data.has('mediaPosters'),
            onWarning: (reason: string, { slideNumber }: { slideNumber: number }) => {
              const item = document.createElement('li');
              setText(item, '第 {page} 页媒体提示：{reason}', { page: slideNumber, reason });
              issues.append(item);
              issues.hidden = false;
            },
          };
          if (kind === 'mp4') {
            const { presentationToMp4 } = await import('@web-ppt/viewer-core/mp4');
            blob = await presentationToMp4(presentation, { ...videoOptions, audio: data.has('audio'), videoOverlay: data.has('overlay') });
          } else if (kind === 'gif') {
            const { presentationToGif } = await import('@web-ppt/viewer-core/gif');
            blob = await presentationToGif(presentation, videoOptions);
          } else {
            const { presentationToVideo } = await import('@web-ppt/viewer-core/video');
            blob = await presentationToVideo(presentation, {
              ...videoOptions,
              audio: data.has('audio'),
              videoOverlay: data.has('overlay'),
            });
          }
        } else if (data.get('format') === 'vector') {
          const { exportVectorPdf, vectorPdfFailure, vectorPdfNotices } = await import('./editor-vector-pdf');
          vectorFailure = (error) => vectorPdfFailure(presentation, error);
          const result = await exportVectorPdf(presentation, fonts, { ...shared, animationSteps: data.has('animationSteps'), title: name });
          blob = result.blob;
          if (!signal.aborted) {
            for (const notice of vectorPdfNotices(presentation, result.issues)) {
              const item = document.createElement('li');
              setMessage(item, notice);
              issues.append(item);
            }
            issues.hidden = !issues.children.length;
          }
        } else {
          const { presentationToPdf } = await import('@web-ppt/core/pdf');
          blob = await presentationToPdf(presentation, { ...shared, animationSteps: data.has('animationSteps'), title: name });
        }
        if (signal.aborted) return;
        const extension =
          kind === 'jpegZip' || kind === 'imageZip'
            ? '.zip'
            : kind === 'jpeg'
              ? '.jpg'
              : kind === 'mp4'
                ? '.mp4'
                : kind === 'gif'
                  ? '.gif'
                  : ppt
                    ? '.ppt'
                    : video
                      ? '.webm'
                      : '.pdf';
        download(blob, name.replace(/\.(pptx|ppt)$/i, '') + extension);
        setText(
          status,
          kind.startsWith('jpeg') || kind === 'imageZip' || kind === 'gif'
            ? '图片导出完成'
            : ppt
              ? 'PPT 已导出'
              : video
                ? '视频已导出'
                : 'PDF 已导出',
        );
      } catch (error) {
        if (signal.aborted) setText(status, '导出已取消');
        else if (vectorFailure) setMessage(status, vectorFailure(error));
        else if (data.get('format') === 'vector') setText(status, '矢量 PDF 导出未完成，请重试或改用图片 PDF');
        else setText(status, '导出失败：{detail}', { detail: error instanceof Error ? error.message : String(error) });
      } finally {
        controller = undefined;
        setText(close, '关闭');
        for (const control of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input,select,[type=submit]'))
          control.disabled = false;
        if (lifetime?.aborted) dialog.close();
      }
    })();
  };
  document.body.append(dialog);
  dialog.showModal();
  const cancel = () => {
    if (!controller) dialog.close();
  };
  lifetime?.addEventListener('abort', cancel, { once: true });
  return new Promise((resolve) =>
    dialog.addEventListener(
      'close',
      () => {
        lifetime?.removeEventListener('abort', cancel);
        dialog.remove();
        resolve();
      },
      { once: true },
    ),
  );
}
