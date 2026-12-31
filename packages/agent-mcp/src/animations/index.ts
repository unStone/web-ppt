/**
 * Agent 动画引擎统一内部出口：
 * - read：读取页面切换、主序列与交互触发序列，映射回 EditDoc 稳定 ElementId
 * - recipes：95 项动画预设 / 运动路径封装 + 5 种高层流程编排原语编译器与 FlowRecipe 契约
 * - step-render：按步静态渲染（SVG/PNG）与按动画点击步展开静帧讲义 PPTX
 * - lint：确定性动画静态检查与稳定 reason code
 */
export {
  elementBelongsToSlide,
  elementSpid,
  indexSlideElements,
  matchGalleryPreset,
  readPresentationAnimations,
  readSlideAnimations,
  resolveSlideRef,
  safeQueryGallerySteps,
  UNSUPPORTED_PLAYBACK_PRESETS,
} from './read';
export type {
  AnimationStepSummary,
  InteractiveSequenceSummary,
  PresentationAnimationSummary,
  SlideAnimationSummary,
  SlideElementIndexItem,
  SlideTransitionSummary,
} from './read';

export {
  applyAnimationPlan,
  applyFlowRecipe,
  clearSlideAnimations,
  compileFlowRecipe,
  getAnimationPreset,
  inferConnectorWipeOption,
  insertFlowBuildNode,
  listAnimationPresets,
  listMotionPathPresets,
  normalizeRecipeStep,
  removeElementCompletely,
  reorderFlowBuildNodes,
  resolveElementRef,
  reverseMotionPath,
} from './recipes';
export type {
  AnimationPlan,
  AnimationPlanItem,
  AnimationPlanResult,
  AnimationPresetFilter,
  AnimationPresetInfo,
  CompiledFlowMetadata,
  CompiledFlowSteps,
  ElementRef,
  FlowBuildEdge,
  FlowBuildNode,
  FlowBuildRecipe,
  FlowRecipe,
  FlowRecipeResult,
  FlowStepsApplyResult,
  MorphElementChange,
  MorphEvolveApplyResult,
  MorphEvolveRecipe,
  RecipeRawStep,
  SequenceFocusRecipe,
  SequenceFocusStep,
  TimelinePatchOp,
  TimelinePatchRecipe,
  TriggerRevealBinding,
  TriggerRevealRecipe,
} from './recipes';

export {
  computeSlideStepState,
  expandSlideAnimationSteps,
  renderSlideAtStep,
  StepRenderError,
} from './step-render';
export type {
  ExpandAnimationStepsOptions,
  ExpandAnimationStepsResult,
  ExpandedSlideEntry,
  SettledElementStyle,
  SlideStepState,
  StepRenderOptions,
  StepRenderResult,
  StepStateOptions,
} from './step-render';

export { ANIMATION_LINT_REASONS, lintAnimations } from './lint';
export type {
  AnimationLintIssue,
  AnimationLintOptions,
  AnimationLintReport,
  AnimationLintReason,
  ExplicitConnectorHint,
} from './lint';
