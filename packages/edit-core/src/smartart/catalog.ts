import { A, DGM, writeSmartArtNodes, type SmartArtNode } from './model';

export const SMART_ART_LAYOUTS = ['list', 'process', 'cycle', 'hierarchy', 'relationship', 'matrix', 'pyramid'] as const;
export type SmartArtLayout = (typeof SMART_ART_LAYOUTS)[number];

export function assertLayout(value: unknown): asserts value is SmartArtLayout {
  if (!SMART_ART_LAYOUTS.some((item) => item === value)) throw new Error('不支持的 SmartArt 布局：' + String(value));
}
const shape = (type: string) =>
  `<dgm:layoutNode name="card" styleLbl="node0"><dgm:alg type="tx"/><dgm:shape type="${type}"/><dgm:presOf axis="self" ptType="node"/><dgm:ruleLst><dgm:rule type="primFontSz" val="8"/></dgm:ruleLst></dgm:layoutNode>`;
const connector = (axis: string, transition: string) =>
  `<dgm:forEach axis="${axis}" ptType="${transition}" cnt="1" hideLastTrans="0"><dgm:layoutNode name="edge"><dgm:alg type="conn"/><dgm:shape type="conn" zOrderOff="-1"/><dgm:presOf axis="self"/></dgm:layoutNode></dgm:forEach>`;
const hierarchy = `<dgm:alg type="hierChild"/>
<dgm:constrLst><dgm:constr type="w" for="des" forName="card" refType="w" fact="0.3"/><dgm:constr type="h" for="des" forName="card" refType="h" fact="0.18"/><dgm:constr type="sp" for="des" val="20"/><dgm:constr type="sibSp" for="des" val="14"/></dgm:constrLst>
<dgm:forEach name="branches" axis="ch" ptType="node">
<dgm:layoutNode name="branch"><dgm:alg type="hierRoot"/>${shape('roundRect')}
<dgm:layoutNode name="children"><dgm:alg type="hierChild"/>
<dgm:forEach axis="ch" ptType="node">${connector('precedSib', 'parTrans')}</dgm:forEach>
<dgm:forEach ref="branches"/></dgm:layoutNode></dgm:layoutNode></dgm:forEach>`;
const definitions = {
  list: ['lin', '<dgm:param type="linDir" val="fromT"/>', 'roundRect'],
  process: ['lin', '<dgm:param type="linDir" val="fromL"/>', 'chevron'],
  cycle: ['cycle', '<dgm:param type="spanAng" val="360"/>', 'ellipse'],
  relationship: ['cycle', '<dgm:param type="ctrShpMap" val="fNode"/>', 'ellipse'],
  matrix: ['snake', '<dgm:param type="grDir" val="tL"/><dgm:param type="flowDir" val="row"/>', 'rect'],
  pyramid: ['pyra', '<dgm:param type="linDir" val="fromT"/>', 'trapezoid'],
};
function body(kind: SmartArtLayout) {
  if (kind === 'hierarchy') return hierarchy;
  const [alg, params, type] = definitions[kind];
  return `<dgm:alg type="${alg}">${params}</dgm:alg><dgm:constrLst><dgm:constr type="sibSp" val="12"/><dgm:constr type="primFontSz" for="des" val="22"/></dgm:constrLst>
<dgm:forEach axis="desOrSelf" ptType="node">${shape(type)}${kind === 'cycle' ? connector('followSib', 'sibTrans') : ''}</dgm:forEach>`;
}

export const layoutPrefix = 'urn:web-ppt:smartart:';
/** 每个目录项持有独立定义，切换时不改写共享的来源样式部件。 */
export function smartArtDefinition(kind: SmartArtLayout) {
  assertLayout(kind);
  const wrap = (name: string, inner: string) =>
    `<dgm:${name} xmlns:dgm="${DGM}" xmlns:a="${A}" uniqueId="${layoutPrefix}${kind}:${name}"><dgm:title val="${kind}"/><dgm:desc val="WebPPT · MIT"/>${inner}</dgm:${name}>`;
  const colors = Array.from({ length: 6 }, (_, i) => `<a:schemeClr val="accent${((SMART_ART_LAYOUTS.indexOf(kind) + i) % 6) + 1}"/>`).join(
    '',
  );
  return {
    lo: wrap('layoutDef', `<dgm:layoutNode name="root">${body(kind)}</dgm:layoutNode>`),
    cs: wrap(
      'colorsDef',
      `<dgm:styleLbl name="node0"><dgm:fillClrLst meth="repeat">${colors}</dgm:fillClrLst><dgm:linClrLst><a:schemeClr val="lt1"/></dgm:linClrLst><dgm:effectClrLst/><dgm:txLinClrLst/><dgm:txFillClrLst/><dgm:txEffectClrLst/></dgm:styleLbl>`,
    ),
    qs: wrap(
      'styleDef',
      '<dgm:styleLbl name="node0"><dgm:style><a:lnRef idx="1"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="2"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dgm:style></dgm:styleLbl>',
    ),
  };
}
export function modelXml(nodes: SmartArtNode[]) {
  return writeSmartArtNodes(
    `<dgm:dataModel xmlns:dgm="${DGM}" xmlns:a="${A}"><dgm:ptLst/><dgm:cxnLst/><dgm:bg/><dgm:whole/></dgm:dataModel>`,
    nodes,
  );
}
