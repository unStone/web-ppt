import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';
import { withChartBrowser } from './lib/chart-browser-lab.mjs';
import { bundleBrowser } from './lib/bundle-browser.mjs';
import { countedAssert } from './lib/counted-assert.mjs';
const { assert, record } = countedAssert('mediaExports');
const root = resolve('.'),
  out = resolve('out/media-exports');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs'),
  dist = process.argv.includes('--dist');
const from = (pkg, source) => JSON.stringify(root + '/packages/' + pkg + '/' + (dist ? 'dist/' + source + '.js' : 'src/' + source + '.ts'));
writeFileSync(
  entry,
  'export * from '
    + from('viewer-core', 'mp4')
    + ';export * from '
    + from('viewer-core', 'gif')
    + ';export * from '
    + from('core', 'jpeg')
    + ';',
);
const output = resolve(out, 'contract.mjs');
if (dist)
  execFileSync('npx', [
    'esbuild',
    entry,
    '--bundle',
    '--platform=browser',
    '--format=esm',
    '--tsconfig=tsconfig.base.json',
    '--outfile=' + output,
  ]);
else await bundleBrowser({ root, entry, output });
await withChartBrowser(root, async (browser) => {
  const result = await browser.evaluate(`(async()=>{
 const api=await import('/out/media-exports/contract.mjs');
 const bytes=async blob=>Array.from(new Uint8Array(await blob.arrayBuffer()));
 const plane=color=>({elements:[],background:{type:'solid',color}});
 const pres={width:320,height:180,source:'pptx',slides:[plane('#111111'),plane('#ffffff')]};
 const data=await bytes(await api.slideToJpeg(pres,pres.slides[0],1,{quality:.8}));
 const jpeg=await bytes(await api.slideToJpeg(pres,pres.slides[0],1,{quality:.8}));
 const zip=await bytes(await api.presentationToJpegZip(pres,{scale:1,quality:.8}));
 const repeatedZip=await bytes(await api.presentationToJpegZip(pres,{scale:1,quality:.8}));
 const gifOptions={fps:10,slideDurationMs:300};
 const gif=await bytes(await api.presentationToGif(pres,gifOptions));
 const second=await bytes(await api.presentationToGif(pres,gifOptions));
 const failures=[];
 for(const call of [()=>api.presentationToGif(pres,{fps:120}),()=>api.slideToJpeg(pres,pres.slides[0],1,{quality:2}),()=>api.presentationToMp4({...pres,width:319})]){
 try{await call()}catch(e){failures.push(e.reason??e.name)}
 }
 const ctrl=new AbortController();ctrl.abort();
 try{await api.presentationToMp4(pres,{signal:ctrl.signal})}catch(e){failures.push(e.name)}
 const pulse=await fetch('/fixtures/sample-export-pulse.wav').then(r=>r.blob());
 const url=URL.createObjectURL(pulse);
 const shape={kind:'image',id:1,x:0,y:0,w:8,h:8,rot:0,flipH:false,flipV:false,src:'',crop:null,media:{kind:'audio',mime:'audio/wav',src:url,playback:{volume:1,loop:false,clickGroup:0}}};
 // 六段 95ms 各需两帧，起点应为第 12 帧，而不是累计的 570ms。
 pres.slides=[...Array.from({length:6},()=>({...plane('#111111'),transition:{type:'none',advanceAfterMs:95}})),pres.slides[1]];
 pres.slides[6].elements.push(shape);
 let mp4,metadata,reason;const series=[];
 try{
 const blob=await api.presentationToMp4(pres,{fps:12,slideDurationMs:1000,audio:true,mediaPosters:true});
 mp4=await bytes(blob);
 const player=document.createElement('video'),src=URL.createObjectURL(blob);
 try{
 await new Promise((ok,no)=>{player.onloadeddata=ok;player.onerror=()=>no(Error(player.error.message));player.src=src;});
 metadata=[player.videoWidth,player.videoHeight,player.duration];
 }finally{player.removeAttribute('src');player.load();URL.revokeObjectURL(src)}

 for(const fps of [12,24,30,60]) {
 const slides=Array.from({length:10},(_,i)=>({...plane(i%2?'#ffffff':'#111111'),elements:i%2?[{...shape,id:i}]:[]}));
 const blob=await api.presentationToMp4({...pres,slides},{fps,slideDurationMs:1000,audio:true,mediaPosters:true});
 series.push([fps,await bytes(blob)]);
 }
 }catch(e){if(!e.reason||mp4)throw e;reason=e.reason}
 finally{URL.revokeObjectURL(url)}
 return {data,jpeg,zip,repeatedZip,gif,second,mp4,metadata,reason,failures,series};
 })()`);
  assert.deepEqual(result.data, result.jpeg);
  assert.deepEqual(result.zip, result.repeatedZip);
  assert.deepEqual(result.data.slice(0, 2), [255, 216]);
  const files = unzipSync(Uint8Array.from(result.zip));
  assert.equal(Object.keys(files).length, 2);
  assert.deepEqual([...files['slide-001.jpg']], result.jpeg);
  assert.deepEqual(result.gif, result.second);
  assert.deepEqual(result.failures, ['gif-limit', 'jpeg-quality', 'h264-unavailable', 'AbortError']);
  const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const gif = resolve(out, 'animated.gif');
  writeFileSync(gif, Buffer.from(result.gif));
  assert.equal(Number(probe(gif).streams[0].nb_frames), 6);
  const frames = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_frames', '-of', 'json', gif])).frames;
  assert.ok(frames.every((f) => Math.abs(Number(f.duration_time ?? f.pkt_duration_time) - 0.1) < 0.001));
  if (result.reason) {
    assert.ok(['h264-unavailable', 'aac-unavailable'].includes(result.reason));
    console.log('MP4 未实测，0/4 帧率、0/20 脉冲：' + result.reason);
    writeFileSync(
      resolve(out, 'mp4-results.json'),
      JSON.stringify({ tested: false, reason: result.reason, framesPerSecond: [], pulses: 0 }),
    );
    return;
  }
  assert.deepEqual(result.metadata.slice(0, 2), [320, 180]);
  assert.ok(Math.abs(result.metadata[2] - 2) < 0.1);
  const mp4 = resolve(out, 'pulse.mp4'),
    content = Buffer.from(result.mp4);
  writeFileSync(mp4, content);
  assert.ok(content.indexOf('moov') > 0 && content.indexOf('moov') < content.indexOf('mdat'));
  const { streams } = probe(mp4);
  assert.deepEqual(
    streams.map((s) => s.codec_name),
    ['h264', 'aac'],
  );
  assert.equal(streams[0].avg_frame_rate, '12/1');
  assert.equal(Number(streams[0].nb_frames), 24);
  assert.ok(Math.abs(Number(streams[0].duration) - Number(streams[1].duration)) < 0.05);
  const ff = (opt, value, file = mp4) => {
    const r = spawnSync('ffmpeg', ['-v', 'info', '-i', file, opt, value, '-f', 'null', '-'], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    return r.stderr;
  };
  const averages = [...ff('-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG').matchAll(/YAVG=([\d.]+)/g)].map((m) =>
    Number(m[1]),
  );
  const videoStart = averages.findIndex((a) => Math.abs(a - averages[0]) > 25) / 12;
  const audioStart = Number(/silence_end:\s*([\d.]+)/.exec(ff('-af', 'silencedetect=noise=-35dB:d=0.08'))?.[1]);
  assert.ok(Math.abs(videoStart - 1) < 0.09);
  assert.ok(Math.abs(videoStart - audioStart) < 1 / 12 + 1024 / 48000 + 0.002);
  console.log('画面/声音起始秒数', videoStart, audioStart);
  assert.deepEqual(
    result.series.map(([fps]) => fps),
    [12, 24, 30, 60],
  );
  const measurements = [];
  for (const [fps, data] of result.series) {
    const file = resolve(out, 'sync-' + fps + '.mp4');
    writeFileSync(file, Buffer.from(data));
    const [video, audio] = probe(file).streams;
    assert.equal(Number(video.nb_frames), fps * 10);
    assert.equal(video.avg_frame_rate, fps + '/1');
    assert.ok([video, audio].every((s) => Math.abs(Number(s.duration) - 10) < 0.002));
    const y = [...ff('-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', file).matchAll(/YAVG=([\d.]+)/g)].map((m) =>
      Number(m[1]),
    );
    const visual = y.flatMap((v, i) => (i && y[i - 1] < 128 && v >= 128 ? [i / fps] : []));
    // silencedetect 在流结束时也会补记静音终点，只有时长内的音量越阈才是脉冲。
    const sound = [...ff('-af', 'silencedetect=noise=-35dB:d=0.08', file).matchAll(/silence_end:\s*([\d.]+)/g)]
      .map((m) => Number(m[1]))
      .filter((t) => t < Number(audio.duration));
    assert.deepEqual(visual, [1, 3, 5, 7, 9]);
    assert.equal(sound.length, 5);
    const errorMs = visual.map((v, i) => +(1000 * (sound[i] - v)).toFixed(3));
    console.log({ fps, visual, sound, errorMs });
    measurements.push({ fps, visual, sound, errorMs });
    assert.ok(errorMs.every((ms) => Math.abs(ms) <= 1000 / fps + 1024 / 48 + 2));
  }
  writeFileSync(resolve(out, 'mp4-results.json'), JSON.stringify({ tested: true, pulses: 20, measurements }, null, 2));
  console.log('MP4 实测 4/4 帧率、20/20 脉冲');
});
record();
