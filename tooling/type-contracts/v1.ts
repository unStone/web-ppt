import {
  parse,
  type Fill,
  type GradientFill,
  type GradientRect,
  type Paragraph,
  type ParagraphTabStop,
  type ParseOptions,
  type PathFillMode,
  type Presentation,
  type Shape3D,
  type ShapeElement,
  type ShapeSubPath,
  type ShowSettings,
  type Slide,
  type Stroke,
  type TextBodyLayoutProperties,
  type TextRect,
} from '@web-ppt/core';
import {
  resolvePresetTextRect,
  type ResolvedCustomGeometry,
  type ResolvedCustomSubPath,
  type TextRect as GeometryTextRect,
} from '@web-ppt/core/geometry';
import { renderSlideSvgInNode } from '@web-ppt/core/node';
import { layoutPrintPages } from '@web-ppt/core/print';
import { slideToJpeg } from '@web-ppt/core/jpeg';
import {
  elementFrameToSlideMatrix,
  elementParentToSlideMatrix,
  EDITOR_RECOVERY_VERSION,
  type EditDoc,
  type RecoveryFrame,
  type ExtensionMigrationReceipt,
  type Command,
} from '@web-ppt/edit-core';
import type { CollabMessage, CollaborationCheckpoint } from '@web-ppt/collab';
import type { PresentationDescription } from '@web-ppt/edit-core/describe';
import type { LayoutLintReport } from '@web-ppt/edit-core/lint';
import type { TemplateFillOutline } from '@web-ppt/edit-core/fill';
import type { AgentToolName } from '@web-ppt/edit-core/agent';
import type { SmartArtLayout } from '@web-ppt/edit-core/smartart';
import type { Segment } from '@web-ppt/edit-core/animations';
import { parseEquation } from '@web-ppt/edit-core/equations';
import type { ChartKind } from '@web-ppt/edit-core/chart-authoring';
import type { FontEmbeddingInput } from '@web-ppt/edit-core/font-embedding';
import type { MergeOperation } from '@web-ppt/edit-core/merge';
import { presentationToVideo } from '@web-ppt/viewer-core/video';
import { presentationToMp4 } from '@web-ppt/viewer-core/mp4';
import { presentationToGif } from '@web-ppt/viewer-core/gif';
declare const doc: EditDoc, pres: Presentation, slide: Slide, bytes: Uint8Array;
function accept<T>(value: T) {
  return value;
}
const matrix = elementFrameToSlideMatrix(doc, 'shape');
accept<number>(elementParentToSlideMatrix(doc, 'shape').a + matrix.e);
// @ts-expect-error 0.5 渲染链矩阵按元素 ID 定位，不能传绘制树序号。
elementFrameToSlideMatrix(doc, 1);
renderSlideSvgInNode(pres, slide, { measureText: (text) => text.length });
// @ts-expect-error 0.6 Node 不得隐式使用浏览器测量。
renderSlideSvgInNode(pres, slide, {});
accept<AgentToolName>('edit');
// @ts-expect-error 0.7 并入 0.8 的命令工具没有任意执行入口。
accept<AgentToolName>('eval');
const zip = { maxEntries: 2048, maxEntryBytes: 1048576 };
void parse(bytes, { zip });
// @ts-expect-error 0.8 解压预算不能用布尔值停用。
accept<ParseOptions>({ zip: false });
type Version = RecoveryFrame['version'] &
  CollabMessage['version'] &
  CollaborationCheckpoint['version'] &
  ExtensionMigrationReceipt['version'] &
  TemplateFillOutline['version'] &
  LayoutLintReport['version'] &
  PresentationDescription['version'];
accept<Version>(EDITOR_RECOVERY_VERSION);
// @ts-expect-error 不兼容的消息必须显式迁移。
accept<Version>(2);
accept<Command>({ type: 'SetNotes', id: 'slide', text: 'ok' });
accept<Command>({ type: 'RemoveEmbeddedFont', hash: 'resource' });
// @ts-expect-error 新建图表由独立入口转成扩展操作，不能当成基础命令。
accept<Command>({ type: 'AddChart' });
accept<ChartKind>('waterfall');
// @ts-expect-error 地图只支持带缓存的读取，不能伪造创建命令。
accept<ChartKind>('regionMap');
accept<SmartArtLayout>('hierarchy');
// @ts-expect-error 只允许公开布局名。
accept<SmartArtLayout>('organization');
accept<Segment>({ kind: 'line', x: 1, y: 2 });
// @ts-expect-error 三次曲线缺少两个控制点。
accept<Segment>({ kind: 'cubic', x: 1, y: 2 });
parseEquation('x^2', 'latex');
// @ts-expect-error OMML 是保存格式，不是线性输入格式。
parseEquation('<m:r/>', 'xml');
accept<ShowSettings['mode']>('kiosk');
// @ts-expect-error 演讲者工具不是文件放映模式。
accept<ShowSettings['mode']>('presenter');
void presentationToVideo(pres, { container: 'webm', audio: true, videoOverlay: true, mediaPosters: true });
void presentationToMp4(pres, { audio: true });
void presentationToGif(pres, { fps: 10 });
// @ts-expect-error GIF 没有音轨。
void presentationToGif(pres, { audio: true });
void slideToJpeg(pres, slide, 1, { quality: 0.8 });
// @ts-expect-error JPEG 质量为归一化数值。
void slideToJpeg(pres, slide, 1, { quality: '80%' });
layoutPrintPages(pres, { mode: 'handout', count: 3 });
// @ts-expect-error 五张不在讲义版式中。
layoutPrintPages(pres, { mode: 'handout', count: 5 });
accept<FontEmbeddingInput>({ family: 'Example', mime: 'font/ttf', bytes, styles: [{ bold: true, italic: false }] });
// @ts-expect-error 不接受缺少实际字体字节的登记。
accept<FontEmbeddingInput>({ family: 'Example', mime: 'font/ttf', styles: [{ bold: true, italic: false }] });
accept<MergeOperation>('subtract');
// @ts-expect-error 组合图层不是布尔运算。
accept<MergeOperation>('group');

// ── 1.1 增量类型契约（严格向后兼容 1.0） ──────────────────────────────────────────
accept<ParagraphTabStop>({ pos: 36, align: 'dec' });
accept<Pick<Paragraph, 'tabs' | 'defTabSz'>>({ tabs: [{ pos: 72, align: 'r' }], defTabSz: 48 });
// @ts-expect-error 1.1 制表位对齐只接受 OOXML ST_TextTabAlignType 枚举值。
accept<ParagraphTabStop>({ pos: 36, align: 'center' });

accept<ShapeSubPath>({ d: 'M0 0L10 0L10 10Z', fill: 'darkenLess', stroke: false });
accept<Pick<ShapeElement, 'subPaths' | 'textRect'>>({
  subPaths: [{ d: 'M0 0Z', fill: 'none', stroke: true }],
  textRect: { x: 1, y: 2, w: 30, h: 20 },
});
// @ts-expect-error 1.1 子路径填充模式只接受 DrawingML ST_PathFillMode。
accept<PathFillMode>('transparent');

accept<Shape3D>({
  lightRig: 'threePt',
  lightRotX: 10,
  lightRotY: 20,
  lightRotZ: 30,
  bevelTopPreset: 'circle',
  bevelBottomPreset: 'relaxedInset',
});
// @ts-expect-error 1.1 光源旋转角为数值（度）。
accept<Shape3D>({ lightRotZ: '30deg' });

const gradFill: GradientFill = {
  type: 'gradient',
  angle: 45,
  radial: true,
  radialPath: 'rect',
  fillToRect: { l: 0.2, t: 0.2, r: 0.8, b: 0.8 },
  tileRect: { l: 0, t: 0, r: 1, b: 1 },
  stops: [
    { pos: 0, color: '#ffffff' },
    { pos: 1, color: '#000000' },
  ],
};
accept<Fill>(gradFill);
accept<GradientRect>({ l: 0, t: 0, r: 1, b: 1 });
accept<Stroke>({ color: '#000000', width: 2, dash: null, gradientFill: gradFill });
// @ts-expect-error 1.1 径向渐变路径只接受 circle / rect / shape。
accept<GradientFill>({ ...gradFill, radialPath: 'ellipse' });
// @ts-expect-error 1.1 形状渐变描边只接受渐变填充，不接受纯色填充。
accept<Stroke>({ color: '#000000', width: 2, dash: null, gradientFill: { type: 'solid', color: '#ff0000' } });

const presetTextRect: TextRect | null = resolvePresetTextRect({ preset: 'wedgeRoundRectCallout', adj: {} }, 200, 100);
accept<GeometryTextRect | null>(presetTextRect);
accept<ResolvedCustomGeometry>({ d: 'M0 0Z', open: false, subPaths: [{ d: 'M0 0Z', fill: 'lighten', stroke: true }] });
// @ts-expect-error 1.1 自定义几何子路径填充模式不接受任意字符串。
accept<ResolvedCustomSubPath>({ d: 'M0 0Z', fill: 'solid' });
// @ts-expect-error 1.1 预设文本框求值需要 GeomSpec，不接受裸预设名。
resolvePresetTextRect('rect', 200, 100);

accept<Pick<TextBodyLayoutProperties, 'spcFirstLastPara'>>({ spcFirstLastPara: true });
// @ts-expect-error 1.1 spcFirstLastPara 为布尔值。
accept<Pick<TextBodyLayoutProperties, 'spcFirstLastPara'>>({ spcFirstLastPara: 1 });
