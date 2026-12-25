import type { EditDoc, ElementId } from '../types';
import { alignElementsPatches } from './align-elements';
import { distributeElementsPatches } from './distribute-elements';
import { groupPatches } from './group';
import { ungroupPatches } from './ungroup';
import { editTextPatches } from './edit-text';
import { fitTextShapePatches } from './fit-text-shape';
import { pasteElementsPatches } from './paste-elements';
import { removeElementPatches } from './element-tree';
import { setZPatches } from './set-z';
import { setRunPropsPatches } from './set-run-props';
import { clearFormatPatches } from './clear-format';
import { setParaPropsPatches } from './set-para-props';
import { SET_FLIP_COMMAND_FIELDS, setFlipPatches } from './set-flip';
import { setXfrmPatches } from './set-xfrm';
import { setBodyPropsPatches } from './set-body-props';
import { insertRowPatches } from './insert-row';
import {
  insertColumnPatches,
  mergeCellsPatches,
  removeColumnPatches,
  removeRowPatches,
  setCellPropsPatches,
  setColumnWidthPatches,
  setRowHeightPatches,
  splitCellPatches,
} from './edit-table-grid';
import { addShapePatches } from './add-shape';
import { addImagePatches } from './add-image';
import { addTablePatches } from './add-table';
import { addSlidePatches } from './add-slide';
import { moveSlidePatches } from './slide-order';
import { removeSlidePatches } from './remove-slide';
import { duplicateSlidePatches } from './duplicate-slide';
import { addSectionPatches, moveSectionPatches, removeSectionPatches, renameSectionPatches } from './sections';
import { setSlideSizePatches } from './slide-size';
import { setFillPatches } from './set-fill';
import { setStrokePatches } from './set-stroke';
import { setEffectsPatches } from './set-effects';
import { setLinkPatches } from './set-link';
import { setCropPatches } from './set-crop';
import { setGeometryPatches } from './set-geometry';
import { convertToCustomGeometryPatches } from './convert-to-custom-geometry';
import { setAdjPatches, setPresetPatches } from './set-preset';
import { replaceImagePatches } from './replace-image';
import {
  setBackgroundCropPatches,
  setBackgroundImagePatches,
  setBackgroundPatches,
  setHiddenPatches,
  setTransitionPatches,
} from './set-slide-properties';
import { setLayoutPatches } from './slide-layout';
import { setNotesPatches } from './slide-notes';
import { setAnimationsPatches } from './set-animations';
import { setTableStylePatches } from './set-table-style';
import { setNamePatches } from './element-name';
import { setAltTextPatches } from './element-alt-text';
import { applyFormatPatches } from './apply-format';
import { replaceTextPatches } from './replace-text';
import { assertElementUnlocked, setElementHiddenPatches, setLockedPatches } from './element-interaction';
import type {
  AddImageCommand,
  AddSectionCommand,
  AddShapeCommand,
  AddSlideCommand,
  AddTableCommand,
  AlignElementsCommand,
  ClearFormatCommand,
  Command,
  CommandPatches,
  DistributeElementsCommand,
  DuplicateSlideCommand,
  EditTextCommand,
  FitTextShapeCommand,
  GroupCommand,
  MoveSectionCommand,
  MoveSlideCommand,
  PasteElementsCommand,
  RemoveElementCommand,
  RemoveSectionCommand,
  RemoveSlideCommand,
  RenameSectionCommand,
  ReplaceImageCommand,
  SetCropCommand,
  SetFlipCommand,
  InsertColumnCommand,
  InsertRowCommand,
  MergeCellsCommand,
  RemoveColumnCommand,
  RemoveRowCommand,
  SetAltTextCommand,
  SetAnimationsCommand,
  SetBackgroundCommand,
  SetBackgroundCropCommand,
  SetBackgroundImageCommand,
  SetBodyPropsCommand,
  SetCellPropsCommand,
  SetColumnWidthCommand,
  SetEffectsCommand,
  SetElementHiddenCommand,
  SetFillCommand,
  SetHiddenCommand,
  SetTransitionCommand,
  SetLayoutCommand,
  SetLinkCommand,
  SetLockedCommand,
  SetNameCommand,
  SetNotesCommand,
  SetParaPropsCommand,
  SetRowHeightCommand,
  SetRunPropsCommand,
  SetSlideSizeCommand,
  SetStrokeCommand,
  SetTableStyleCommand,
  SetXfrmCommand,
  SetZCommand,
  SplitCellCommand,
  UngroupCommand,
} from './types';
import type { ConvertToCustomGeometryCommand, SetAdjCommand, SetGeometryCommand, SetPresetCommand } from './geometry-types';
import type { ApplyFormatCommand } from './format-painter-types';
import type { ReplaceTextCommand } from '../text-search-types';
import { NUMERIC_XFRM_FIELDS } from './xfrm';
import { setThemePatches } from './theme';
import { removeEmbeddedFontPatches, setEmbeddedFontPatches } from './font-embedding';
import type { SetThemeCommand } from './theme-types';
import { setMasterTextStylePatches } from './master-text-style';
import type { SetMasterTextStyleCommand } from './master-text-style-types';
import type { RemoveEmbeddedFontCommand, SetEmbeddedFontCommand } from './font-embedding';
import { extensionCommandPatches } from '../extension-runtime';
import type { ExtensionCommand } from './types';
import { assertDataObject } from '../data-validation';

interface CommandRegistration {
  readonly keys: ReadonlySet<PropertyKey>;
  readonly target: 'id' | 'ids' | 'to' | 'none';
  readonly selectInserted?: boolean;
  readonly patches: (doc: EditDoc, command: Command, origin: string) => CommandPatches;
}

function register<C extends Command>(
  fields: readonly PropertyKey[],
  handler: (doc: EditDoc, command: C, origin: string) => CommandPatches,
  options: Pick<CommandRegistration, 'target' | 'selectInserted'> = { target: 'id' },
): CommandRegistration {
  return {
    keys: new Set(['type', ...fields]),
    target: options.target,
    selectInserted: options.selectInserted,
    patches: handler as CommandRegistration['patches'],
  };
}

const COMMANDS: Readonly<Record<Command['type'], CommandRegistration>> = {
  Extension: register<ExtensionCommand>(['namespace', 'scope', 'id', 'payload'], extensionCommandPatches),
  SetTheme: register<SetThemeCommand>(['id', 'clrScheme', 'fontScheme'], setThemePatches, { target: 'none' }),
  SetEmbeddedFont: register<SetEmbeddedFontCommand>(['family', 'styles', 'bytes', 'mime', 'subset'], setEmbeddedFontPatches, {
    target: 'none',
  }),
  RemoveEmbeddedFont: register<RemoveEmbeddedFontCommand>(['hash'], removeEmbeddedFontPatches, { target: 'none' }),
  SetMasterTextStyle: register<SetMasterTextStyleCommand>(['target', 'category', 'level', 'paragraph', 'run'], setMasterTextStylePatches, {
    target: 'none',
  }),
  SetXfrm: register<SetXfrmCommand>(['id', ...NUMERIC_XFRM_FIELDS], setXfrmPatches),
  SetFlip: register<SetFlipCommand>(['id', ...SET_FLIP_COMMAND_FIELDS], setFlipPatches),
  RemoveElement: register<RemoveElementCommand>(['id'], removeElementPatches),
  SetZ: register<SetZCommand>(['id', 'to'], setZPatches),
  SetName: register<SetNameCommand>(['id', 'name'], setNamePatches),
  SetAltText: register<SetAltTextCommand>(['id', 'title', 'descr'], setAltTextPatches),
  SetLocked: register<SetLockedCommand>(['id', 'locked'], setLockedPatches),
  SetElementHidden: register<SetElementHiddenCommand>(['id', 'hidden'], setElementHiddenPatches),
  ApplyFormat: register<ApplyFormatCommand>(['from', 'to', 'mask', 'fromCell', 'toCell', 'fromRange', 'toRange'], applyFormatPatches, {
    target: 'to',
  }),
  ReplaceText: register<ReplaceTextCommand>(['scope', 'from', 'to', 'matchCase', 'wholeWord'], replaceTextPatches, { target: 'none' }),
  AlignElements: register<AlignElementsCommand>(['ids', 'edge'], alignElementsPatches, { target: 'ids' }),
  DistributeElements: register<DistributeElementsCommand>(['ids', 'axis'], distributeElementsPatches, { target: 'ids' }),
  Group: register<GroupCommand>(['ids'], groupPatches, { target: 'ids' }),
  Ungroup: register<UngroupCommand>(['id'], ungroupPatches),
  PasteElements: register<PasteElementsCommand>(['payload', 'at'], pasteElementsPatches, { target: 'none' }),
  AddShape: register<AddShapeCommand>(['slideId', 'target', 'preset', 'rect'], addShapePatches, { target: 'none', selectInserted: true }),
  AddImage: register<AddImageCommand>(['slideId', 'target', 'placeholderId', 'bytes', 'mime', 'rect'], addImagePatches, {
    target: 'none',
    selectInserted: true,
  }),
  ReplaceImage: register<ReplaceImageCommand>(['id', 'bytes', 'mime'], replaceImagePatches),
  SetCrop: register<SetCropCommand>(['id', 'crop'], setCropPatches),
  SetGeometry: register<SetGeometryCommand>(['id', 'geometry'], setGeometryPatches),
  ConvertToCustomGeometry: register<ConvertToCustomGeometryCommand>(['id'], convertToCustomGeometryPatches),
  SetPreset: register<SetPresetCommand>(['id', 'preset'], setPresetPatches),
  SetAdj: register<SetAdjCommand>(['id', 'name', 'value'], setAdjPatches),
  AddTable: register<AddTableCommand>(['slideId', 'target', 'rows', 'cols', 'rect', 'placeholderId'], addTablePatches, {
    target: 'none',
    selectInserted: true,
  }),
  AddSlide: register<AddSlideCommand>(['layoutId', 'at'], addSlidePatches, { target: 'none' }),
  MoveSlide: register<MoveSlideCommand>(['id', 'at'], moveSlidePatches, { target: 'none' }),
  RemoveSlide: register<RemoveSlideCommand>(['id'], removeSlidePatches, { target: 'none' }),
  DuplicateSlide: register<DuplicateSlideCommand>(['id'], duplicateSlidePatches, { target: 'none' }),
  AddSection: register<AddSectionCommand>(['name', 'slideIds', 'at'], addSectionPatches, { target: 'none' }),
  RenameSection: register<RenameSectionCommand>(['id', 'name'], renameSectionPatches, { target: 'none' }),
  MoveSection: register<MoveSectionCommand>(['id', 'at'], moveSectionPatches, { target: 'none' }),
  RemoveSection: register<RemoveSectionCommand>(['id'], removeSectionPatches, { target: 'none' }),
  SetSlideSize: register<SetSlideSizeCommand>(['w', 'h', 'fit'], setSlideSizePatches, { target: 'none' }),
  SetBackground: register<SetBackgroundCommand>(['id', 'target', 'fill'], setBackgroundPatches, { target: 'none' }),
  SetBackgroundImage: register<SetBackgroundImageCommand>(['id', 'bytes', 'mime', 'crop', 'alpha', 'tile'], setBackgroundImagePatches, {
    target: 'none',
  }),
  SetBackgroundCrop: register<SetBackgroundCropCommand>(['id', 'crop'], setBackgroundCropPatches, { target: 'none' }),
  SetHidden: register<SetHiddenCommand>(['id', 'v'], setHiddenPatches, { target: 'none' }),
  SetTransition: register<SetTransitionCommand>(['id', 'target', 't'], setTransitionPatches, { target: 'none' }),
  SetAnimations: register<SetAnimationsCommand>(['slideId', 'steps'], setAnimationsPatches, { target: 'none' }),
  SetLayout: register<SetLayoutCommand>(['id', 'layoutId'], setLayoutPatches, { target: 'none' }),
  SetNotes: register<SetNotesCommand>(['id', 'text'], setNotesPatches, { target: 'none' }),
  SetFill: register<SetFillCommand>(['id', 'fill'], setFillPatches),
  SetStroke: register<SetStrokeCommand>(['id', 'stroke'], setStrokePatches),
  SetEffects: register<SetEffectsCommand>(['id', 'effects'], setEffectsPatches),
  SetLink: register<SetLinkCommand>(['id', 'target'], setLinkPatches),
  EditText: register<EditTextCommand>(['id', 'cell', 'ops'], editTextPatches),
  SetRunProps: register<SetRunPropsCommand>(['id', 'cell', 'range', 'props'], setRunPropsPatches),
  ClearFormat: register<ClearFormatCommand>(['id', 'cell', 'range'], clearFormatPatches),
  SetParaProps: register<SetParaPropsCommand>(['id', 'cell', 'range', 'props'], setParaPropsPatches),
  FitTextShape: register<FitTextShapeCommand>(['id'], fitTextShapePatches),
  SetBodyProps: register<SetBodyPropsCommand>(['id', 'cell', 'props'], setBodyPropsPatches),
  InsertRow: register<InsertRowCommand>(['id', 'at'], insertRowPatches),
  InsertColumn: register<InsertColumnCommand>(['id', 'at'], insertColumnPatches),
  RemoveRow: register<RemoveRowCommand>(['id', 'row'], removeRowPatches),
  RemoveColumn: register<RemoveColumnCommand>(['id', 'column'], removeColumnPatches),
  SetRowHeight: register<SetRowHeightCommand>(['id', 'row', 'height'], setRowHeightPatches),
  SetColumnWidth: register<SetColumnWidthCommand>(['id', 'column', 'width'], setColumnWidthPatches),
  MergeCells: register<MergeCellsCommand>(['id', 'from', 'to'], mergeCellsPatches),
  SplitCell: register<SplitCellCommand>(['id', 'cell'], splitCellPatches),
  SetCellProps: register<SetCellPropsCommand>(['id', 'cell', 'props'], setCellPropsPatches),
  SetTableStyle: register<SetTableStyleCommand>(
    ['id', 'styleId', 'firstRow', 'lastRow', 'bandRow', 'firstCol', 'lastCol', 'bandCol'],
    setTableStylePatches,
  ),
};

export function assertPureCommand(input: Command): void {
  const typeDescriptor = input && Object.getOwnPropertyDescriptor(input, 'type');
  if (!typeDescriptor || !('value' in typeDescriptor)) {
    throw new Error('命令 type 必须是可序列化的数据字段');
  }
  const type = typeDescriptor.value as Command['type'];
  const registration = COMMANDS[type];
  assertDataObject(input, registration ? registration.keys : ['type', 'id'], '命令');
  if (!registration || registration.target === 'id') {
    const id = (input as Partial<Command> & { id?: unknown }).id;
    if (typeof id !== 'string' || !id) throw new Error('命令 id 必须是非空字符串');
  }
}

/** 批处理冲突检测与命令注册共享目标语义；非法动态输入留给纯数据校验给出具体错误。 */
export function commandTargetIds(command: Command): readonly ElementId[] {
  if (command.type === 'Extension' && command.scope === 'slide') return [];
  const registration = COMMANDS[(command as Partial<Command>).type as Command['type']];
  const target = registration ? registration.target : 'id';
  if (target === 'none') return [];
  if (target === 'ids') {
    const ids = (command as Partial<AlignElementsCommand | DistributeElementsCommand | GroupCommand>).ids;
    return Array.isArray(ids) ? ids.filter((id): id is ElementId => typeof id === 'string' && !!id) : [];
  }
  const id = (command as unknown as Record<string, unknown>)[target];
  return typeof id === 'string' && id ? [id] : [];
}

export function commandSelectsInsertedElement(command: Command): boolean {
  const registration = COMMANDS[(command as Partial<Command>).type as Command['type']];
  return !!registration && registration.selectInserted === true;
}

export function commandPatches(doc: EditDoc, command: Command, origin: string): CommandPatches {
  assertPureCommand(command);
  const registration = COMMANDS[command.type];
  if (!registration) throw new Error(`不支持的命令：${String((command as Partial<Command>).type)}`);
  // 锁定是树语义；在分发表统一拦截，避免新增内容命令时遗漏祖先锁定。
  if (command.type !== 'SetLocked' && command.type !== 'SetElementHidden') {
    for (const id of commandTargetIds(command)) assertElementUnlocked(doc, id);
  }
  return registration.patches(doc, command, origin);
}
