import { isDocumentTopic } from '../core/model/study';
import { G, panelOf } from '../core/infra';
import {
  activeBankId, readBankSnapshot, removeServiceBank, useBank, type BankRow,
} from '../core/library';
import { remoteQuestionSource, remoteSourceSection } from '../core/library/remote';
import type { BankPage, Question } from '../core/model';

export async function openBank(id: string) {
  const p = panelOf('pack');
  if (!p || p.loading) return;
  p.loading = true;
  const result = await readBankSnapshot(id);
  if (G.panel !== p) return;
  G.panel = { k: 'pack', ok: result.ok, msg: result.ok ? '' : result.msg,
    page: result.ok ? { bankId: id } : undefined };
}

export async function selectBank() {
  const p = panelOf('pack');
  const page = p?.page;
  if (!p || !page || p.loading || page.bankId === activeBankId()) return;
  p.loading = true;
  p.msg = '';
  const result = await useBank(page.bankId, () => G.panel === p);
  if (G.panel !== p) return;
  p.loading = false;
  p.ok = result.ok;
  p.msg = result.ok ? '' : result.msg;
}

export function openBankTopic(topic: string) {
  const p = panelOf('pack');
  if (p?.page && !p.loading) G.panel = { ...p, page: { ...p.page, topic } };
}

export function closeQuestionSource(page: BankPage) {
  if (panelOf('pack')?.page === page) {
    page.questionSource = undefined;
    page.sourceReader = undefined;
  }
}

export const canManageQuestion = (fromDocument: boolean, q: Question) => fromDocument && isDocumentTopic(q.topic);

export async function openQuestionSource(page: BankPage, q: Question, fromDocument: boolean) {
  if (panelOf('pack')?.page !== page || page.question !== q.qid) return;
  if (!canManageQuestion(fromDocument, q)) {
    page.questionSource = { qid: q.qid, state: 'empty' };
    return;
  }
  const pending = page.questionSource = { qid: q.qid, state: 'loading' };
  const source = await remoteQuestionSource(page.bankId, q.topic, q.qid);
  if (panelOf('pack')?.page !== page || page.questionSource !== pending) return;
  page.questionSource = source
    ? { qid: q.qid, state: 'ready', source }
    : { qid: q.qid, state: source === null ? 'empty' : 'error' };
}

export async function openSourceSection(page: BankPage, id: string) {
  if (panelOf('pack')?.page !== page || !page.topic || !page.question) return;
  const evidence = page.questionSource;
  if (evidence?.state !== 'ready' || evidence.qid !== page.question) return;
  const cited = evidence.source.sections.find((section) => section.id === id);
  if (!cited) return;
  const target = { id, title: cited.title, documentName: evidence.source.documentName };
  const pending = page.sourceReader = { ...target, state: 'loading' };
  const section = await remoteSourceSection(page.bankId, page.topic, page.question, id);
  if (panelOf('pack')?.page !== page || page.sourceReader !== pending) return;
  page.sourceReader = section ? { ...target, section, state: 'ready' }
    : { ...target, state: section === null ? 'empty' : 'error' };
}

export function backInLibrary() {
  const page = panelOf('pack')?.page;
  if (!page) return;
  if (page.sourceReader) {
    page.sourceReader = undefined;
    return;
  }
  const { bankId, topic } = page;
  G.panel = { k: 'pack', ok: true, msg: '', page: topic ? { bankId, lastTopic: topic } : undefined };
}

export function askToDeleteBank(row: BankRow, fromDocument: boolean) {
  const p = panelOf('pack');
  if (!p || p.deletion || row.builtin || !row.remote) return;
  G.panel = { ...p, deletion: { id: row.id, name: row.name, fromDocument, pending: false } };
}

export function cancelBankDeletion() {
  const p = panelOf('pack');
  if (p?.deletion && !p.deletion.pending) G.panel = { ...p, deletion: undefined };
}

export async function confirmBankDeletion() {
  const p = panelOf('pack');
  const target = p?.deletion;
  if (!target || target.pending) return;
  target.pending = true;
  const result = await removeServiceBank(target.id);
  if (G.panel === p) {
    G.panel = { k: 'pack', ok: result.ok, msg: result.msg, page: result.ok ? undefined : p.page };
  }
}
