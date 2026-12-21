import { inheritPptxParsingContext, type Presentation, type SlideElement } from '@web-ppt/core';
import { registerSessionAssets, releaseSessionAssets, retainPackageSource } from './session-assets';
import { releaseLayoutProjectionCache } from './layout-projection';
import { releaseProjectionCache } from './projection';
import { initialFractionalIndex } from './fractional-index';
import { hasDynamicSlideLink, hasDynamicSlideNumber } from './dynamic-slide-fields';
import type { OwnedOpcPackage } from './opc-owner-protocol';
import type { CreateDocOptions, EditDoc, EditableKind, ElementId, ElementMeta, ElementRecord, SlideId, SlideSource } from './types';
import { sourceAnimationSteps } from './slide-animation';
import { logicalIdentityPrefix } from './identity-allocation';
import { assertSlideSize } from './slide-size';
import { releaseThemeProjectionPackage } from './theme-projection';
import { releaseDesignProjectionPackage } from './design-projection-package';
import { releaseDesignDependencies } from './design-dependencies';

let sessionSerial = 0;
const disposers = new WeakMap<EditDoc, () => void>();
const disposed = new WeakSet<EditDoc>();

function sessionPrefix(explicit: string | undefined): string {
  if (explicit !== undefined) return explicit;
  sessionSerial++;
  const words = new Uint32Array(2);
  globalThis.crypto?.getRandomValues?.(words);
  const entropy =
    words[0] || words[1] ? `${words[0].toString(36)}${words[1].toString(36)}` : `${Date.now().toString(36)}${sessionSerial.toString(36)}`;
  return `d${entropy}-`;
}

function intrinsicEditable(el: SlideElement): EditableKind {
  if (el.editInfo?.editable) return el.editInfo.editable;
  if (el.kind === 'unsupported') return 'frame';
  // 旧解析结果没有 editable 标记时仍安全降级；名称由解析器自己生成，不依赖文件语言。
  if (el.kind === 'group' && (el.name === '图表' || el.name === 'SmartArt' || el.name === '墨迹')) {
    return 'frame';
  }
  return 'full';
}

export function elementMetaOf(
  el: SlideElement,
  inherited: EditableKind,
  source: Presentation['source'],
  writablePart: string | null,
): ElementMeta {
  const own = intrinsicEditable(el);
  const info = el.editInfo;
  const lacksWriteAnchor = source === 'pptx' && !info?.origin;
  // 普通编辑视图只能改 slide part；母版/版式投影虽然可见，却共享源锚点，必须留给对应专用视图。
  const belongsToInheritedPart = source === 'pptx' && info?.origin?.part !== writablePart;
  const editable = inherited === 'full' && !lacksWriteAnchor && !belongsToInheritedPart ? own : 'none';
  return {
    ...(info?.geom ? { geom: info.geom } : {}),
    ...(info?.customGeometry ? { customGeometry: info.customGeometry } : {}),
    ...(info?.placeholder ? { ph: info.placeholder } : {}),
    ...(info?.placeholderDirect ? { placeholderDirect: info.placeholderDirect } : {}),
    ...(info?.placeholderInheritedEffects ? { placeholderInheritedEffects: info.placeholderInheritedEffects } : {}),
    ...(info?.origin ? { origin: info.origin } : {}),
    ...(info?.moveLocked ? { moveLocked: true } : {}),
    ...(info?.textTemplate ? { textTemplate: info.textTemplate } : {}),
    ...(info?.readonlyLink ? { sourceLinkReadonly: true } : {}),
    editable,
    ...(belongsToInheritedPart ? { inherited: true as const } : {}),
  };
}

function slideSource(slide: Presentation['slides'][number]): SlideSource {
  const { elements: _elements, editInfo: _editInfo, ...src } = slide;
  return src;
}

export function createDoc(pres: Presentation, opts: CreateDocOptions = {}): EditDoc {
  const prefix = sessionPrefix(opts.idPrefix);
  const slides: EditDoc['slides'] = {};
  const elements: EditDoc['elements'] = {};
  const slideOrder: SlideId[] = [];
  let slideSeq = 0;
  let elementSeq = 0;

  const addElements = (
    source: SlideElement[],
    parent: SlideId | ElementId,
    inherited: EditableKind,
    writablePart: string | null,
    dynamicSlideNumbers: ElementId[],
    dynamicSlideLinks: ElementId[],
  ): ElementId[] =>
    source.map((el, index) => {
      const id = `${prefix}e${(++elementSeq).toString(36)}`;
      const meta = elementMetaOf(el, inherited, pres.source, writablePart);
      const record: ElementRecord = {
        id,
        parent,
        z: initialFractionalIndex(index),
        src: el,
        ovr: {},
        meta,
      };
      elements[id] = record;
      if (hasDynamicSlideNumber(el)) dynamicSlideNumbers.push(id);
      if (hasDynamicSlideLink(el)) dynamicSlideLinks.push(id);
      if (el.kind === 'group') {
        record.children = addElements(el.children, id, meta.editable, writablePart, dynamicSlideNumbers, dynamicSlideLinks);
      }
      return id;
    });

  const elementsOwnedBy = (source: readonly SlideElement[], part: string | null): SlideElement[] =>
    source.filter((element) => {
      const origin = element.editInfo?.origin;
      return !part || !origin || origin.part === part;
    });

  // 访问每一项会固化惰性 getter；EditDoc 自身最终只有普通对象和数组。
  for (const slide of pres.slides) {
    const id = `${prefix}s${(++slideSeq).toString(36)}`;
    const dynamicSlideNumbers: ElementId[] = [];
    const dynamicSlideLinks: ElementId[] = [];
    const record = {
      id,
      src: slideSource(slide),
      ovr: {},
      children: [] as ElementId[],
      dynamicSlideNumbers,
      dynamicSlideLinks,
      origin: slide.editInfo?.origin ?? null,
      ...(slide.editInfo?.notes
        ? {
            notes: {
              sourcePart: slide.editInfo.notes.part,
              targetPart: slide.editInfo.notes.part,
              relationshipId: slide.editInfo.notes.relationshipId,
            },
          }
        : {}),
      ...(slide.editInfo?.layoutId ? { layoutId: slide.editInfo.layoutId } : {}),
      ...(slide.editInfo?.layoutId ? { sourceLayoutId: slide.editInfo.layoutId } : {}),
      ...(slide.editInfo?.directBackground ? { sourceDirectBackground: true as const } : {}),
      ...(slide.editInfo?.directTransition ? { sourceDirectTransition: true as const } : {}),
      ...(slide.editInfo?.hideMasterShapes ? { sourceHideMasterShapes: true as const } : {}),
      ...(slide.editInfo?.defaultShape ? { defaultShape: structuredClone(slide.editInfo.defaultShape) } : {}),
      ...(slide.editInfo?.defaultTable ? { defaultTable: structuredClone(slide.editInfo.defaultTable) } : {}),
      ...(slide.editInfo?.tableStyles ? { tableStyles: structuredClone(slide.editInfo.tableStyles) } : {}),
    };
    slides[id] = record;
    slideOrder.push(id);
    record.children = addElements(
      elementsOwnedBy(slide.elements, record.origin?.part ?? null),
      id,
      'full',
      record.origin?.part ?? null,
      dynamicSlideNumbers,
      dynamicSlideLinks,
    );
  }

  const masters: EditDoc['masters'] = Object.create(null);
  for (const source of pres.editInfo?.masters ?? []) {
    const master = {
      ...structuredClone(source),
      children: [] as ElementId[],
      ovr: {},
    } satisfies EditDoc['masters'][string];
    masters[master.id] = master;
    master.children = addElements(elementsOwnedBy(source.elements, master.id), master.id, 'full', master.id, [], []);
  }

  const layouts: EditDoc['layouts'] = Object.create(null);
  for (const source of pres.editInfo?.layouts ?? []) {
    const layout = {
      ...structuredClone(source),
      children: [] as ElementId[],
      ovr: {},
    } satisfies EditDoc['layouts'][string];
    layouts[layout.id] = layout;
    // 母版图形只在母版树保留一份；版式画布在投影阶段组合只读母版层。
    layout.children = addElements(elementsOwnedBy(source.elements, layout.id), layout.id, 'full', layout.id, [], []);
  }

  if (pres.source === 'pptx') {
    const origins = new Map<string, ElementRecord[]>();
    for (const record of Object.values(elements)) {
      if (!record.meta.origin) continue;
      const key = `${record.meta.origin.part}\0${record.meta.origin.spid}`;
      const owners = origins.get(key) ?? [];
      owners.push(record);
      origins.set(key, owners);
    }
    // 页面投影会重复同一继承锚点；只有多个可写节点争用锚点才是真歧义。
    for (const owners of origins.values()) {
      const writable = owners.filter((record) => record.meta.editable !== 'none');
      if (writable.length > 1) for (const record of writable) record.meta.editable = 'none';
    }
  }

  const pkg = pres.package ?? null;
  const patchable = pres.source === 'pptx' ? !!pkg && !pkg.disposed && slideOrder.every((id) => slides[id].origin !== null) : true;
  const sectionState = (() => {
    const records: EditDoc['sections']['records'] = {};
    const order: EditDoc['sections']['order'] = [];
    for (const [index, section] of (pres.sections ?? []).entries()) {
      const id = `${prefix}section-${index + 1}`;
      records[id] = {
        id,
        presentationId: section.id ?? `{00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}}`,
        name: section.name,
        slideIds: (section.slideIndexes ?? []).flatMap((slideIndex) => slideOrder[slideIndex] ?? []),
      };
      order.push(id);
    }
    return { records, order, edited: false };
  })();
  const doc: EditDoc = {
    meta: {
      width: pres.width,
      height: pres.height,
      source: pres.source,
      ...((pres.embeddedFontSources?.length || pres.embeddedFonts?.length) && pres.package
        ? { sourceFontParts: Object.keys(pres.package.parts).filter((path) => /^ppt\/fonts\/[^/]+\.fntdata$/i.test(path)) }
        : {}),
      ...(pres.show ? { sourceShow: { options: structuredClone(pres.show), order: [...slideOrder] } } : {}),
      readonly: !patchable,
      sourceWidth: pres.width,
      sourceHeight: pres.height,
      ...(pres.editInfo?.tableStylesPart ? { tableStylesPart: pres.editInfo.tableStylesPart } : {}),
    },
    identity: { prefix, nextSlide: slideSeq + 1, nextElement: elementSeq + 1, nextSpid: {} },
    slides,
    slideOrder,
    sections: sectionState,
    layouts,
    layoutOrder: pres.editInfo?.layouts.map((layout) => layout.id) ?? [],
    masters,
    masterOrder: pres.editInfo?.masters.map((master) => master.id) ?? [],
    themes: Object.fromEntries(
      (pres.editInfo?.themes ?? []).map((theme) => [
        theme.id,
        {
          id: theme.id,
          name: theme.name,
          src: { colors: structuredClone(theme.colors), fonts: structuredClone(theme.fonts) },
          ovr: {},
        },
      ]),
    ),
    themeOrder: pres.editInfo?.themes.map((theme) => theme.id) ?? [],
    elements,
    removedElements: {},
    imageResources: {},
    package: pkg,
    saveState: {
      baselines: Object.create(null),
      createdParts: [],
      sourceSlideParts: slideOrder.flatMap((id) => slides[id].origin?.part ?? []),
    },
  };
  pres.slides.forEach((slide, index) => {
    const id = slideOrder[index];
    const sourceAnimations = sourceAnimationSteps(doc, id, slide.animations);
    if (sourceAnimations.steps.length) doc.slides[id].sourceAnimations = sourceAnimations.steps;
    if (sourceAnimations.readonly || slide.editInfo?.animationSourceReadonly) {
      doc.slides[id].sourceAnimationsReadonly = true;
    }
  });
  if (pres.dispose) disposers.set(doc, pres.dispose);
  registerSessionAssets(doc, pres.editInfo?.assets);
  if (doc.meta.sourceFontParts?.length)
    retainPackageSource(doc, ['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', ...doc.meta.sourceFontParts]);
  return doc;
}

export function createEmptyDoc(opts: { width: number; height: number; idPrefix?: string }): EditDoc {
  assertSlideSize(opts.width, '页面宽度');
  assertSlideSize(opts.height, '页面高度');
  const prefix = sessionPrefix(opts.idPrefix);
  return {
    meta: {
      width: opts.width,
      height: opts.height,
      source: 'pptx',
      readonly: false,
      sourceWidth: opts.width,
      sourceHeight: opts.height,
    },
    identity: { prefix, nextSlide: 1, nextElement: 1, nextSpid: {} },
    slides: {},
    slideOrder: [],
    sections: { records: {}, order: [], edited: false },
    layouts: {},
    layoutOrder: [],
    masters: {},
    masterOrder: [],
    themes: {},
    themeOrder: [],
    elements: {},
    removedElements: {},
    imageResources: {},
    package: null,
    saveState: { baselines: Object.create(null), createdParts: [], sourceSlideParts: [] },
  };
}

export function allocateSlideId(doc: EditDoc): SlideId {
  for (;;) {
    const id = `${logicalIdentityPrefix(doc.identity)}s${(doc.identity.nextSlide++).toString(36)}`;
    if (!doc.slides[id] && !doc.elements[id]) return id;
  }
}

export function allocateElementId(doc: EditDoc): ElementId {
  for (;;) {
    const id = `${logicalIdentityPrefix(doc.identity)}e${(doc.identity.nextElement++).toString(36)}`;
    if (!doc.elements[id] && !doc.slides[id]) return id;
  }
}

function assignPackage(doc: EditDoc, pkg: EditDoc['package']): void {
  const previous = doc.package;
  if (previous && pkg) inheritPptxParsingContext(previous, pkg);
  if (previous !== pkg) {
    releaseLayoutProjectionCache(doc);
    releaseDesignProjectionPackage(doc);
    releaseProjectionCache(doc);
    releaseThemeProjectionPackage(doc);
    releaseDesignDependencies(doc);
  }
  (doc as { package: EditDoc['package'] }).package = pkg;
  if (previous !== pkg) (previous as OwnedOpcPackage | null)?.dispose?.();
}

/** 采用外部完整包快照会建立新的保存基线；会话中常规保存应只调用 Editor.save。 */
export function replaceDocPackage(doc: EditDoc, pkg: NonNullable<EditDoc['package']>): void {
  if (pkg.disposed) throw new Error('不能采用已经释放的 OPC 包');
  assignPackage(doc, pkg);
  doc.saveState.baselines = Object.create(null);
  doc.saveState.createdParts = [];
  doc.saveState.sourceSlideParts = doc.slideOrder.flatMap((id) => doc.slides[id].origin?.part ?? []);
}

/** 保存模块原子提交包与对应基线，不能拆成两个公开赋值。 */
export function commitSavedPackage(
  doc: EditDoc,
  pkg: NonNullable<EditDoc['package']>,
  baselines: Record<string, Uint8Array>,
  createdParts: string[],
): void {
  assignPackage(doc, pkg);
  doc.saveState.baselines = baselines;
  doc.saveState.createdParts = createdParts;
}

/** EditDoc 不内嵌函数，资源释放能力由 WeakMap 关联，因而文档本身仍可结构化克隆。 */
export function disposeDoc(doc: EditDoc): void {
  if (disposed.has(doc)) return;
  disposed.add(doc);
  disposers.get(doc)?.();
  disposers.delete(doc);
  releaseSessionAssets(doc);
  doc.saveState.baselines = Object.create(null);
  doc.saveState.createdParts = [];
  doc.saveState.sourceSlideParts = [];
  doc.imageResources = {};
  delete doc.fontResources;
  // assignPackage 只释放保存模块创建的自有包；原始解析包由上面的 Presentation.dispose 释放。
  assignPackage(doc, null);
}
