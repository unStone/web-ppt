/** 内部素材、SVG 矢量几何、离线教学图标库、原位替换与教学 Storyboard 生成统一出口。 */

export {
  buildSvgCreateCommands,
  buildSvgUpdateCommands,
  fitRectToAspect,
  insertSvgVectorShape,
  normalizeSvgColor,
  parseSvgPathData,
  parseSvgToCustomGeometry,
} from './svg-geometry';
export type {
  InsertSvgShapeOptions,
  InsertSvgShapeResult,
  ParsedSvgVector,
  RectBox,
  SvgVectorOptions,
  SvgViewBox,
} from './svg-geometry';

export {
  BUILTIN_ICONS,
  getBuiltinIcon,
  listBuiltinIcons,
  searchBuiltinIcons,
} from './icon-library';
export type { IconCategory, IconDefinition, IconSearchOptions } from './icon-library';

export {
  replaceAssetInPlace,
  replaceTextInPlace,
  scanLocalAssets,
} from './replace-in-place';
export type {
  AssetSource,
  LocalAssetEntry,
  ReplaceAssetInPlaceInput,
  ReplaceAssetInPlaceResult,
  ReplaceTextInPlaceInput,
  ReplaceTextInPlaceResult,
  ScanLocalAssetsOptions,
  ScanLocalAssetsResult,
} from './replace-in-place';

export { generateTeachingDeck } from './storyboard';
export type {
  AccentSlot,
  AnimationPlan,
  AnimationPlanItem,
  CompareColumn,
  CompareGridSlide,
  ConceptCardItem,
  ConceptCardsSlide,
  ElementRef,
  FlowBuildEdge,
  FlowBuildNode,
  FlowBuildRecipe,
  FlowRecipe,
  GenerateTeachingDeckResult,
  InteractiveQaSlide,
  ProcessFlowSlide,
  ProcessFlowStep,
  QaOption,
  SequenceFocusRecipe,
  SequenceFocusStep,
  SolutionStep,
  StepSolutionSlide,
  StoryboardElementBinding,
  StoryboardSlideBinding,
  TeachingContentSlide,
  TeachingDeckOptions,
  TeachingDeckOutline,
  TeachingSectionSlide,
  TeachingSlideSpec,
  TeachingTitleSlide,
  TimelineMilestone,
  TimelineSlide,
  TriggerRevealBinding,
  TriggerRevealRecipe,
} from './storyboard';
