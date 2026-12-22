import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { openFixture, changeValue } from './site-editor-browser-helpers.mjs';
export async function runSiteVideoBrowserContract(context) {
  const { evaluate, waitFor, click } = context;
  mkdirSync('out/video', { recursive: true });
  await openFixture(context, '/fixtures/sample-video-export.pptx', 'video-ui.pptx');
  await evaluate(
    `(() => {const original=HTMLAnchorElement.prototype.click;globalThis.__restoreVideoDownload=()=>HTMLAnchorElement.prototype.click=original;HTMLAnchorElement.prototype.click=function(){if(this.download)globalThis.__videoDownload=fetch(this.href).then(r=>r.arrayBuffer()).then(b=>({name:this.download,bytes:Array.from(new Uint8Array(b))}));else original.call(this);};})()`,
  );
  try {
    await click('#exportDocument');
    await waitFor(`document.querySelector('#documentExportDialog')?.open`, '视频导出窗口');
    await changeValue(context, '#documentExportDialog [name=format]', 'video');
    await changeValue(context, '#documentExportDialog [name=fps]', '12');
    await changeValue(context, '#documentExportDialog [name=duration]', '0.3');
    await changeValue(context, '#documentExportDialog [name=clickDelay]', '0.1');
    await evaluate('globalThis.__videoDownload=null');
    await click('#documentExportDialog [type=submit]');
    await waitFor(
      `!!globalThis.__videoDownload || document.querySelector('#documentExportDialog [role=status]')?.textContent.startsWith('导出失败')`,
      'WebM 编码',
    );
    const result = await evaluate('globalThis.__videoDownload', true);
    assert(result, await evaluate(`document.querySelector('#documentExportDialog [role=status]').textContent`));
    assert.equal(result.name, 'video-ui-edited.webm');
    const bytes = Buffer.from(result.bytes);
    writeFileSync('out/video/browser.webm', bytes);
    const playback = await evaluate(
      `(async()=>{const result=await globalThis.__videoDownload;const video=document.createElement('video');video.muted=true;video.src=URL.createObjectURL(new Blob([new Uint8Array(result.bytes)],{type:'video/webm'}));document.body.append(video);
   await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=()=>reject(new Error('导出视频不能播放'));});
   const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;const ctx=canvas.getContext('2d');
   const sample=async(time)=>{if(time!==video.currentTime){await new Promise(resolve=>{video.onseeked=resolve;video.currentTime=time;});}
    // 慢速 runner 上 seeked 可能先于该帧提交给合成器；等两帧再读画布，避免读到上一次 seek 的像素。
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    ctx.drawImage(video,0,0);return Array.from(ctx.getImageData(220,100,1,1).data);};
   const duration=video.duration,before=await sample(0.001),animated=[];
   for(const time of [0.6,0.8,1.0])animated.push(await sample(time));
   const after=await sample(duration-0.1),samples={before,animated,after};const metadata={duration,width:video.videoWidth,height:video.videoHeight,samples};URL.revokeObjectURL(video.src);video.remove();return metadata;})()`,
      true,
    );
    writeFileSync('out/video/playback.json', JSON.stringify(playback, null, 2));
    assert.equal(playback.width, 480);
    assert.equal(playback.height, 270);
    assert(playback.duration > 1 && playback.duration < 4);
    assert(playback.samples.before[0] > 240, '入场前白色页面');
    assert(
      playback.samples.animated.some((pixel) => pixel[2] > pixel[0] + 50),
      `动画后的蓝色形状：${JSON.stringify(playback.samples.animated)}`,
    );
    assert(playback.samples.after[1] > playback.samples.after[0] + 50, '切换后的绿色页面');
    await waitFor(`!document.querySelector('#documentExportDialog [type=submit]').disabled`, '视频释放编码器');
    for (const [kind, extension, magic] of [
      ['mp4', 'mp4', 'ftyp'],
      ['gif', 'gif', 'GIF89a'],
      ['jpeg', 'jpg', 'ffd8'],
      ['jpegZip', 'zip', 'PK'],
    ]) {
      await changeValue(context, '#documentExportDialog [name=format]', kind);
      if (kind === 'mp4') {
        assert.equal(await evaluate(`document.querySelector('#documentExportDialog [role=status]').textContent`), '');
        const shot = await context.request('Page.captureScreenshot', { format: 'png' });
        writeFileSync('out/video/export.png', Buffer.from(shot.result.data, 'base64'));
      }
      await evaluate('globalThis.__videoDownload=null');
      await click('#documentExportDialog [type=submit]');
      await waitFor(
        `!!globalThis.__videoDownload || document.querySelector('#documentExportDialog [role=status]').textContent.startsWith('导出失败')`,
        kind,
      );
      const file = await evaluate('globalThis.__videoDownload', true);
      const status = await evaluate(`document.querySelector('#documentExportDialog [role=status]').textContent`);
      if (!file && kind === 'mp4' && status.includes('h264-unavailable')) continue;
      assert(file, status);
      assert.equal(file.name, 'video-ui-edited.' + extension);
      const content = Buffer.from(file.bytes);
      assert.equal(
        kind === 'jpeg'
          ? content.subarray(0, 2).toString('hex')
          : content.toString('ascii', kind === 'mp4' ? 4 : 0, kind === 'mp4' ? 8 : magic.length),
        magic,
      );
      writeFileSync('out/video/browser.' + extension, content);
    }
    await changeValue(context, '#documentExportDialog [name=format]', 'video');
    await evaluate(
      `(() => {globalThis.__videoDownload=null;document.querySelector('#documentExportDialog [type=submit]').click();document.querySelector('#documentExportDialog [data-close]').click();})()`,
    );
    await waitFor(`document.querySelector('#documentExportDialog [role=status]')?.textContent==='导出已取消'`, '视频取消');
    assert.equal(await evaluate('globalThis.__videoDownload'), null);
    await click('#documentExportDialog [data-close]');
  } finally {
    await evaluate('globalThis.__restoreVideoDownload()');
  }
  console.log('  视频与图片导出文件、独立视频解码、动画像素、切换及取消通过');
}
