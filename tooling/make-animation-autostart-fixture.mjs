/**
 * 生成 fixtures/sample-animation-autostart.pptx —— 进页自动播放（主序列首批 onBegin）回归文件。
 *
 * 时间树按 PowerPoint 的规范结构写：mainSeq 下每个外层 par 是一个批次，
 * 首个效果设为「上一动画之后 / 同时」时外层 par 带 `evt="onBegin"`，进页即播。
 *
 *   1 混排：fade 切换；onBegin 批（A 入场 → B 入场）+ 点击入场 C + 点击退场 B
 *   2 隐藏页：onBegin 批入场 D——skipHidden 翻页不得在这里播放
 *   3 条件优先：onBegin（延时 250）批的首个效果写成 clickEffect，按条件进页播放；
 *     随后的点击批首个效果写成 afterEffect，仍要等点击
 *   4 对照：首批是普通点击批，不自动播放
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deck, label, px, slideXml } from './lib/ooxml.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function box(id, x, text, color) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${text}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="${px(x)}" y="${px(260)}"/><a:ext cx="${px(260)}" cy="${px(200)}"/></a:xfrm>
<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></p:spPr>
<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>${label(text, 3200, 'FFFFFF')}</p:txBody></p:sp>`;
}

/** 每页独立的时间节点 id 计数（1 = tmRoot，2 = mainSeq） */
function timeline() {
  let id = 2;
  const next = () => ++id;

  /** fade 入场 / 退场：可见性置位 + animEffect，结构与 PowerPoint 写出的一致 */
  const fade = ({ kind, nodeType, target, dur }) => {
    const effect = next();
    const visible = `<p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="${kind === 'entr' ? 0 : dur - 1}"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${target}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="${kind === 'entr' ? 'visible' : 'hidden'}"/></p:to></p:set>`;
    const anim = `<p:animEffect transition="${kind === 'entr' ? 'in' : 'out'}" filter="fade"><p:cBhvr><p:cTn id="${next()}" dur="${dur}"/><p:tgtEl><p:spTgt spid="${target}"/></p:tgtEl></p:cBhvr></p:animEffect>`;
    return `<p:par><p:cTn id="${effect}" presetID="10" presetClass="${kind}" presetSubtype="0" fill="hold" nodeType="${nodeType}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${kind === 'entr' ? visible + anim : anim + visible}</p:childTnLst></p:cTn></p:par>`;
  };
  /** 内层 par：PowerPoint 把「上一动画之后」的效果放进按累计时长延迟的内层 par */
  const step = (delay, effect) =>
    `<p:par><p:cTn id="${next()}" fill="hold"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst><p:childTnLst>${effect}</p:childTnLst></p:cTn></p:par>`;
  /** 外层 par 即一个批次；onBegin 指向 mainSeq（id 2） */
  const batch = (start, steps) => {
    const conds =
      start === 'click'
        ? '<p:cond delay="indefinite"/>'
        : `<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="${start.onBeginDelay}"><p:tn val="2"/></p:cond>`;
    return `<p:par><p:cTn id="${next()}" fill="hold"><p:stCondLst>${conds}</p:stCondLst><p:childTnLst>${steps.join('')}</p:childTnLst></p:cTn></p:par>`;
  };
  const timing = (batches) =>
    `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${batches.join('')}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst/></p:timing>`;
  return { fade, step, batch, timing };
}

const fadeTransition = '<p:transition spd="med"><p:fade/></p:transition>';

function page(shapes, timingXml, { hidden = false, transition = '' } = {}) {
  return slideXml(shapes, '', hidden ? 'show="0"' : '').replace('</p:sld>', `${transition}${timingXml}</p:sld>`);
}

const mixed = (() => {
  const t = timeline();
  return page(
    box(2, 80, 'A', '2E75B6') + box(3, 510, 'B', '70AD47') + box(4, 940, 'C', 'C55A11'),
    t.timing([
      t.batch({ onBeginDelay: 0 }, [
        t.step(0, t.fade({ kind: 'entr', nodeType: 'afterEffect', target: 2, dur: 400 })),
        t.step(400, t.fade({ kind: 'entr', nodeType: 'afterEffect', target: 3, dur: 300 })),
      ]),
      t.batch('click', [t.step(0, t.fade({ kind: 'entr', nodeType: 'clickEffect', target: 4, dur: 300 }))]),
      t.batch('click', [t.step(0, t.fade({ kind: 'exit', nodeType: 'clickEffect', target: 3, dur: 300 }))]),
    ]),
    { transition: fadeTransition },
  );
})();

const hidden = (() => {
  const t = timeline();
  return page(
    box(2, 510, 'D', '7030A0'),
    t.timing([t.batch({ onBeginDelay: 0 }, [t.step(0, t.fade({ kind: 'entr', nodeType: 'afterEffect', target: 2, dur: 400 }))])]),
    { hidden: true },
  );
})();

const conditionWins = (() => {
  const t = timeline();
  return page(
    box(2, 300, 'E', 'ED7D31') + box(3, 720, 'F', '4472C4'),
    t.timing([
      t.batch({ onBeginDelay: 250 }, [t.step(0, t.fade({ kind: 'entr', nodeType: 'clickEffect', target: 2, dur: 400 }))]),
      t.batch('click', [t.step(0, t.fade({ kind: 'entr', nodeType: 'afterEffect', target: 3, dur: 400 }))]),
    ]),
  );
})();

const clickFirst = (() => {
  const t = timeline();
  return page(
    box(2, 510, 'G', '5B9BD5'),
    t.timing([t.batch('click', [t.step(0, t.fade({ kind: 'entr', nodeType: 'clickEffect', target: 2, dur: 400 }))])]),
  );
})();

const bytes = deck({
  name: 'Animation Autostart',
  width: 1280,
  height: 720,
  slides: [mixed, hidden, conditionWins, clickFirst],
});
mkdirSync(join(root, 'fixtures'), { recursive: true });
writeFileSync(join(root, 'fixtures/sample-animation-autostart.pptx'), bytes);
console.log(`fixtures/sample-animation-autostart.pptx 已生成（4 页，${(bytes.length / 1024).toFixed(1)} KB）`);
