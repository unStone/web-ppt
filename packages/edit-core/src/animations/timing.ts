import { effectiveElement, sourcePartBytes, type EditDoc } from '@web-ppt/edit-core';
import {
  parseXmlTree,
  serializeXmlTreeBytes,
  removeXmlChild,
  insertXmlInOrder,
  cloneXmlNode,
  xmlElementChildren,
  setXmlAttribute,
  type XmlElement,
} from '../xml';
import { serializeXmlNode } from '../xml/tree';
import { animationPresets, parameters, nativeBody, A, P, children } from './catalog';
import { spid, state, type GalleryStep } from './model';
import { allocatedProjectionSpids, generatedProjectionTree } from '../generate/projection-tree';

const condition = (delay: string | number) => `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>`;
const start = { click: 'clickEffect', withPrev: 'withEffect', afterPrev: 'afterEffect' };
function motion(doc: EditDoc, s: Extract<GalleryStep, { preset: 'motion' }>, target: string) {
  const xy = (x: number, y: number) => [x / doc.meta.width, y / doc.meta.height].map((value) => Number(value.toFixed(12))).join(' ');
  const path = s.path
    .map((seg) =>
      seg.kind === 'line' ? 'L ' + xy(seg.x, seg.y) : 'C ' + xy(seg.x1, seg.y1) + ' ' + xy(seg.x2, seg.y2) + ' ' + xy(seg.x, seg.y),
    )
    .join(' ');
  return `<p:childTnLst><p:animMotion origin="layout" path="M 0 0 ${path} E" pathEditMode="${s.locked ? 'fixed' : 'relative'}"><p:cBhvr><p:cTn dur="${s.durationMs}" fill="hold"/>${target}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion></p:childTnLst>`;
}
function behavior(doc: EditDoc, s: GalleryStep, target: string) {
  if (s.preset === 'motion') return { head: 'presetClass="path" presetID="0" fill="hold"', body: motion(doc, s, target) };
  const preset = animationPresets.find((p) => p.name === s.preset)!;
  const { presetClass, presetId, subtype } = parameters(s.preset, s.option);
  const { root } = nativeBody(s.preset, s.option, target, s.durationMs);
  const list = children(root, 'childTnLst')[0];
  const body = serializeXmlNode(list);
  return { head: `presetClass="${presetClass}" presetID="${presetId}" presetSubtype="${subtype}" ${preset.attrs}`, body };
}
function after(s: GalleryStep, target: string) {
  if (!s.after) return '';
  const hide = s.after === 'hide';
  return `<p:subTnLst><p:set><p:cBhvr><p:cTn dur="1" fill="hold" afterEffect="1" masterRel="sameClick">${condition(s.durationMs - 1)}</p:cTn>${target}<p:attrNameLst><p:attrName>${hide ? 'style.visibility' : 'style.opacity'}</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="${hide ? 'hidden' : '0.4'}"/></p:to></p:set></p:subTnLst>`;
}
function ranges(doc: EditDoc, s: GalleryStep) {
  if (s.paragraphLevel === undefined) return [''];
  const element = effectiveElement(doc, s.target);
  if (element.kind !== 'shape' || !element.text?.paragraphs.length) throw new Error('按段落播放必须选择含文字的形状');
  const groups: { st: number; end: number }[] = [];
  for (const [i, p] of element.text.paragraphs.entries()) {
    if (i === 0 || p.lvl <= s.paragraphLevel) groups.push({ st: i, end: i });
    else groups[groups.length - 1].end = i;
  }
  return groups.map((r) => `<p:txEl><p:pRg st="${r.st}" end="${r.end}"/></p:txEl>`);
}
export function timing(doc: EditDoc, slide: string, steps: readonly GalleryStep[], generated = false) {
  const tree = generated ? generatedProjectionTree(doc, slide) : undefined;
  const ids = tree && allocatedProjectionSpids(tree.sourceRecords, tree.roots);
  const id = (key: string) => ids?.get(key) ?? spid(doc, slide, key);
  const builds: string[] = [];
  const sections = new Map<string, GalleryStep[]>([['', []]]);
  for (const s of steps) {
    const key = s.triggerTarget ?? '';
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key)!.push(s);
  }
  const seqs: string[] = [];
  let count = 0;
  for (const [trigger, section] of sections) {
    if (!section.length) continue;
    const groups: { wait: boolean; effects: string[] }[] = [];
    for (const s of section) {
      const targetId = id(s.target),
        group = count++;
      const build = s.preset === 'motion' ? 'shape' : animationPresets.find((p) => p.name === s.preset)!.build;
      if (build !== 'none')
        builds.push(
          `<p:bldP spid="${targetId}" grpId="${group}" ${s.paragraphLevel !== undefined ? 'build="p" bldLvl="' + (s.paragraphLevel + 1) + '"' : build === 'shape' ? 'animBg="1"' : ''}/>`,
        );
      for (const range of ranges(doc, s)) {
        if (s.trigger === 'click' || !groups.length) groups.push({ wait: s.trigger === 'click', effects: [] });
        const target = `<p:tgtEl><p:spTgt spid="${targetId}">${range}</p:spTgt></p:tgtEl>`;
        const { head, body } = behavior(doc, s, target);
        const iterate = s.iterate ? `<p:iterate type="${s.iterate === 'word' ? 'wd' : 'lt'}"><p:tmPct val="10000"/></p:iterate>` : '';
        const attrs = [
          build === 'none' ? '' : 'grpId="' + group + '"',
          s.repeat ? 'repeatCount="' + s.repeat * 1000 + '"' : '',
          range ? 'bldLvl="' + s.paragraphLevel + '"' : '',
        ].join(' ');
        groups[groups.length - 1].effects.push(
          `<p:par><p:cTn ${head} ${attrs} dur="${s.durationMs}" nodeType="${start[s.trigger]}">${condition(s.delayMs)}${iterate}${body}${after(s, target)}</p:cTn></p:par>`,
        );
      }
    }
    const list = groups
      .map(
        ({ wait, effects }) =>
          `<p:par><p:cTn fill="hold" nodeType="clickPar">${condition(!trigger && wait ? 'indefinite' : 0)}<p:childTnLst><p:par><p:cTn fill="hold" nodeType="withGroup">${condition(0)}<p:childTnLst>${effects.join('')}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`,
      )
      .join('');
    const onClick = trigger ? `<p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="${id(trigger)}"/></p:tgtEl></p:cond>` : '';
    const head = trigger
      ? `restart="${section[0].restart ?? 'always'}" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq"><p:stCondLst>${onClick}</p:stCondLst><p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync>`
      : 'dur="indefinite" nodeType="mainSeq">';
    const nav = trigger
      ? `<p:nextCondLst>${onClick}</p:nextCondLst>`
      : ['prev', 'next']
          .map(
            (direction) =>
              `<p:${direction}CondLst><p:cond evt="${direction === 'prev' ? 'onPrev' : 'onNext'}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${direction}CondLst>`,
          )
          .join('');
    seqs.push(`<p:seq concurrent="1" nextAc="seek"><p:cTn ${head}<p:childTnLst>${list}</p:childTnLst></p:cTn>${nav}</p:seq>`);
  }
  const root = parseXmlTree(
    `<p:timing xmlns:p="${P}" xmlns:a="${A}"><p:tnLst><p:par><p:cTn dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>${seqs.join('')}</p:childTnLst></p:cTn></p:par></p:tnLst>${builds.length ? '<p:bldLst>' + builds.join('') + '</p:bldLst>' : ''}</p:timing>`,
  );
  let serial = 0,
    budget = 4096;
  function visit(node: XmlElement) {
    if (--budget < 0) throw new RangeError('动画时间树超过 4096 个节点');
    if (node.localName === 'cTn') setXmlAttribute(node, 'id', String(++serial));
    xmlElementChildren(node).forEach(visit);
  }
  visit(root.root);
  return root;
}
export function writeAnimations(
  doc: EditDoc,
  baselines: Record<string, Uint8Array>,
  changes: Record<string, Uint8Array | null>,
  generated = false,
) {
  for (const [index, slide] of doc.slideOrder.entries()) {
    const stored = state(doc, slide);
    if (stored === undefined) continue;
    const part = generated ? 'ppt/slides/slide' + (index + 1) + '.xml' : doc.slides[slide].origin!.part;
    const original = sourcePartBytes(doc, part);
    if (!generated && original && !doc.slides[slide].creation) baselines[part] ??= original;
    const tree = parseXmlTree(changes[part] ?? original!);
    for (const node of children(tree.root, 'timing')) removeXmlChild(tree.root, node);
    const steps = (JSON.parse(stored) as GalleryStep[]).filter(
      (s) => doc.elements[s.target] && (!s.triggerTarget || doc.elements[s.triggerTarget]),
    );
    if (steps.length) insertXmlInOrder(tree.root, cloneXmlNode(timing(doc, slide, steps, generated).root));
    changes[part] = serializeXmlTreeBytes(tree);
  }
}
