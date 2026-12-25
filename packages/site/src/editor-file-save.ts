import type { EditDoc } from '@web-ppt/edit-core';
import type { EditorSession } from '@web-ppt/editor';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';

/** 仅当文稿含新建图表资源时按需加载 chart-authoring，确保扩展已注册且保存计划完备，普通文稿零开销。 */
export async function ensureChartAuthoringSaveReady(doc: EditDoc): Promise<number> {
  if (!doc.chartResources || !Object.keys(doc.chartResources).length) return 0;
  const { registerChartAuthoring, chartAuthoringSavePlan } = await import('@web-ppt/edit-core/chart-authoring');
  registerChartAuthoring();
  return chartAuthoringSavePlan(doc).parts.length;
}

/** 序列化与交付分离：文件流 close 失败时不能提前移动保存点。 */
export async function prepareFileSave(session: EditorSession) {
  const editor = session.editor;
  const confirm = editor.captureSavepoint();
  let changed = false;
  const release = editor.subscribe((change) => {
    if (change.source !== 'selection') changed = true;
  });
  try {
    const doc = editor.doc;
    await ensureChartAuthoringSaveReady(doc);
    const result = await (await import('@web-ppt/edit-core/save')).serializeEditDoc(doc);
    if (result.package !== doc.package) disposeOpcPackage(result.package);
    return {
      bytes: result.bytes,
      get changed() {
        return changed || session.disposed;
      },
      confirm(): boolean {
        if (session.disposed) return false;
        confirm();
        return !editor.isDirty();
      },
      release,
    };
  } catch (error) {
    release();
    throw error;
  }
}

export async function writeLocalFile(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<void> {
  const writable = await handle.createWritable();
  try {
    await writable.write(new Uint8Array(bytes));
    await writable.close();
  } catch (error) {
    try {
      await writable.abort();
    } catch {
      /* 保留原始交付错误，不用清理错误覆盖它。 */
    }
    throw error;
  }
}
