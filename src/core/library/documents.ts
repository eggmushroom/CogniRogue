import type { PdfPageAnchor, PdfPreview } from '../model/types';
import type { pdfSelection } from '../model/plan';
import { refreshDocuments, refreshLibrary, refreshServiceInfo, serviceReady } from './bank';
import { observeJob, refreshJobsSoon } from './jobs';
import {
  confirmPdf, deleteRemoteDocument, hasImportedPlan, importDocumentTopics, remoteDocument, resetRemoteDocument, uploadDoc,
  type DocumentSnapshot, type JobState,
} from './remote';

/** 读取已保存的分章不会启动任务；模型可用性与设置页共用同一份状态。 */
export async function readDocument(docId: string) {
  const [saved] = await Promise.all([remoteDocument(docId), refreshServiceInfo()]);
  // 文档有计划编号但本次未读到计划内容时，也不能覆盖原来的划分。
  const unplannedText = saved?.kind === 'md' && !saved.plan && !saved.planId && !saved.job;
  return { saved, canAgentic: serviceReady(), unplannedText };
}

/** 恢复计划时保留用户上一次的分章参数，旧模型计划的重叠量按窗口的 10% 还原。 */
export function documentPlan(saved: DocumentSnapshot, previous: { agenticWindow: number; agenticOverlapChars: number }) {
  const { plan } = saved;
  const agenticWindow = plan?.agenticWindow || previous.agenticWindow;
  return {
    name: saved.name, chars: plan?.chars || saved.chars, pdfDirectory: saved.pdfDirectory,
    tier: plan?.tier ?? '', topics: plan?.topics ?? [], notes: plan?.notes ?? [],
    planId: plan ? saved.planId : '', imported: !!plan && hasImportedPlan(saved), agenticWindow,
    agenticOverlapChars: plan?.tier === 'agentic'
      ? plan.agenticOverlapChars ?? Math.floor(agenticWindow / 10) : previous.agenticOverlapChars,
  } as const;
}

export type DocumentSource = { file: File } | {
  preview: PdfPreview; selection: ReturnType<typeof pdfSelection>; pageAnchor?: PdfPageAnchor;
};

/** PDF 只提交已预览的目录和所选单元需要的定位，不重新上传或解析原文件。 */
export async function saveDocument(source: DocumentSource) {
  let result;
  if ('file' in source) {
    const { file } = source;
    try {
      result = await uploadDoc(file.name, await file.arrayBuffer());
    } catch {
      return { ok: false, error: '无法读取文件，请重新选择。' } as const;
    }
  } else {
    const { preview, selection, pageAnchor } = source;
    const pages = Object.fromEntries(selection.missing.filter(p => p.id in preview.pages).map(p => [p.id, preview.pages[p.id]]));
    result = await confirmPdf(preview.previewId, pages, preview.level, selection.selectedIds, preview.edits, pageAnchor);
  }
  if (result.ok && result.docId) void refreshDocuments();
  return result;
}

export async function approveDocumentTopics(docId: string, planId: string) {
  const result = await importDocumentTopics(docId, planId);
  if (result.ok) void refreshDocuments();
  return result;
}

export async function changeDocument(docId: string, action: 'reset' | 'delete') {
  const result = await (action === 'reset' ? resetRemoteDocument(docId) : deleteRemoteDocument(docId));
  if (result.ok) {
    refreshJobsSoon();
    await refreshLibrary();
  }
  return result;
}

type PlanUpdate =
  | { kind: 'failed'; job: JobState | null }
  | { kind: 'progress'; job: JobState }
  | { kind: 'reading' }
  | { kind: 'complete'; saved: DocumentSnapshot | null; planId: JobState['planId'] };

/** 任务完成和结果可读是两个时刻。暂时读不到只重试读取，不重复分章。 */
export function observeDocumentPlan(docId: string, id: string, update: (event: PlanUpdate) => void) {
  return observeJob(id, async job => {
    if (!job || job.state === 'fail') {
      update({ kind: 'failed', job });
      return true;
    }
    if (job.state !== 'done') {
      update({ kind: 'progress', job });
      return false;
    }
    update({ kind: 'reading' });
    const saved = await remoteDocument(docId);
    if (saved === undefined) return false;
    void refreshDocuments();
    update({ kind: 'complete', saved, planId: job.planId });
    return true;
  });
}
