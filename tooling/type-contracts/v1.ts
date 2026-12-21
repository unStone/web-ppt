import { parse, type Presentation, type Slide, type ShowSettings, type ParseOptions } from '@web-ppt/core';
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
