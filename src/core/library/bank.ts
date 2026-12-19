import { CATALOG } from '../cards/catalog';
import { readStore, writeStore } from '../infra/storage';
import type { Question, QuestionBank } from '../model/types';
import { QUESTION_FORMAT, parseAnyQuestionBank } from './parse';
import { deleteRemoteBank, remoteBankData, remoteBanks, remoteDocument, remoteDocuments, serviceInfo, type RemoteDocument, type ServiceInfo } from './remote';

/**
 * 载入的题库，也是唯一允许外部替换的东西。
 * 卡池在 `cards/catalog.ts` 写死，换题库只换题目。
 *
 * 这里是**整份**题库（所有主题）。一局开局时 `library/stage.ts` 从它按主题取一批题，
 * 拼成本局的临时题库；阶段不再各自切一份。
 * `BANK` 是 let 绑定，调试入口必须用 getter 读。
 * `byTopic` 的键只是分组名，不设白名单。
 */
export let BANK: QuestionBank = { name: '（尚未载入题库）', byTopic: {}, issues: [] };

export const sourceBank = (): QuestionBank => BANK;

export const bankTopicTitle = (bank: QuestionBank, id: string): string => bank.byTopic[id]?.[0]?.topicTitle ?? id;

export const countQuestions = (bank: QuestionBank): number =>
  Object.values(bank.byTopic).reduce((n, pool) => n + pool.length, 0);
export const bankQuestionCount = (): number => countQuestions(BANK);

/** 把题库摊平成一个池，按题号去重；同一次载入里顺序稳定。 */
export function flattenBank(bank: QuestionBank): Question[] {
  const out: Question[] = [];
  const seen = new Set<string>();
  for (const pool of Object.values(bank.byTopic)) {
    for (const q of pool) {
      if (seen.has(q.qid)) continue;
      seen.add(q.qid);
      out.push(q);
    }
  }
  return out;
}

let flatBankCache: { bank: QuestionBank; questions: Question[] } | null = null;

/** 当前题库的全部题目（所有主题）。 */
export function allQuestions(): Question[] {
  if (!flatBankCache || flatBankCache.bank !== BANK) {
    flatBankCache = { bank: BANK, questions: flattenBank(BANK).filter(q => !q.disabled) };
  }
  return flatBankCache.questions;
}

type BankRead = { ok: true; msg: string; bank: QuestionBank } | { ok: false; msg: string; missing?: boolean };

/**
 * 读取外部题库：**只校验格式，不校验主题**。
 *
 * 解析层把不合规的题收进 `issues`，这里有任何一条就整体拒绝并把前几条
 * 原样报出来（静默丢题会让写题人以为题写进去了）。校验失败时原题库
 * 原封不动，不会出现「一半是新题、一半是旧题」的中间状态。
 */
function parseBank(text: string): BankRead {
  let next: QuestionBank;
  try {
    next = parseAnyQuestionBank(text);
  } catch (err) {
    return { ok: false, msg: '解析失败：' + (err as Error).message };
  }

  const issues = next.issues;
  if (issues.length) {
    // 面板上放不下长篇诊断，只列前两条；其余用计数带过
    const shown = issues.slice(0, 2).join('；');
    const more = issues.length > 2 ? ` ……另有 ${issues.length - 2} 处` : '';
    return {
      ok: false,
      msg: `已拒绝：${issues.length} 处格式不合规，原题库保持不变。${shown}${more}。`
        + `格式要求：${QUESTION_FORMAT}。`,
    };
  }

  const total = countQuestions(next);
  if (!total) {
    return { ok: false, msg: `没有解析出任何题目。格式要求：${QUESTION_FORMAT}。` };
  }

  const pools = Object.keys(next.byTopic).length;
  return {
    ok: true,
    bank: next,
    msg: `载入「${next.name}」：${total} 道题 / ${pools} 个题池。`
      + `卡池仍是内置的 ${CATALOG.length} 张卡；下一局开局会按主题从这里取题。`,
  };
}

/** 换的是整份题库；本局已经建好的临时题库不受影响。 */
export function loadQuestionBank(text: string): { ok: boolean; msg: string } {
  const result = parseBank(text);
  if (result.ok) BANK = result.bank;
  return result;
}

/* ── 题库档案：内置题库 + 本机服务题库 ─────────────────────────── */
const ACTIVE_KEY = 'cognirogue.bank.active.v1';
let selectedBankId = readStore(ACTIVE_KEY) ?? '';

function setActiveBank(id: string, bank: QuestionBank) {
  BANK = bank;
  selectedBankId = id;
  writeStore(ACTIVE_KEY, id);
}

/** 随程序走的英语题库。 */
interface ShippedBank {
  id: string;
  name: string;
  bank: QuestionBank;
  total: number;
  topics: number;
  msg: string;
}

let shipped: ShippedBank | null = null;

/** 最新有效快照按题库编号缓存，不依赖首页选中的题库。 */
const remoteSnapshots = new Map<string, { version: number; result: BankRead; shape: ReturnType<typeof shapeOf> }>();
let bankReadVersion = 0;
let documents: RemoteDocument[] = [];
export const listDocuments = (): readonly RemoteDocument[] => documents;
// 上传、确认和删除都可能触发刷新；较早发出的请求不能回滚新的文档清单。
let documentReadVersion = 0;
export async function refreshDocuments(): Promise<void> {
  const version = ++documentReadVersion;
  const rows = await remoteDocuments();
  if (rows && version === documentReadVersion) documents = rows;
}
/** 服务在不在 / 能不能出题 / 配的是哪个模型。**它不是必需项**：不在的时候玩家照样有完整的内置题库。 */
let serviceInfoNow: ServiceInfo | null = null;
export const serviceOnline = (): boolean => !!serviceInfoNow;
export const serviceReady = (): boolean => !!serviceInfoNow?.canGenerate;
export const serviceModelName = (): string => serviceInfoNow?.model ?? '';
/** 模型接口地址，给设置页的输入框当默认值（key 不在此列，它永远不下发）。 */
export const serviceModelBase = (): string => serviceInfoNow?.baseUrl ?? '';

const shapeOf = (b: QuestionBank) => ({
  total: countQuestions(b),
  topics: Object.keys(b.byTopic).length,
});

export function activeBankId(): string {
  const id = selectedBankId;
  if (shipped?.id === id || remoteSnapshots.get(id)?.result.ok) return id;
  return shipped?.id || 'words';
}

export function bankSnapshot(id: string): QuestionBank | undefined {
  if (id === activeBankId()) return BANK;
  if (shipped?.id === id) return shipped.bank;
  const saved = remoteSnapshots.get(id)?.result;
  return saved?.ok ? saved.bank : undefined;
}

export interface BankRow {
  id: string;
  name: string;
  total: number;
  topics: number;
  on: boolean;
  /** 随程序走的英语题库不可删除。 */
  builtin: boolean;
  /** 由本机服务提供（`npm start`）：切它要等一次网络往返。 */
  remote?: boolean;
}

export function listBanks(): BankRow[] {
  const on = activeBankId();
  const rows: BankRow[] = shipped ? [{
    id: shipped.id, name: shipped.name, total: shipped.total, topics: shipped.topics,
    on: shipped.id === on, builtin: true,
  }] : [];
  for (const [id, { result, shape }] of remoteSnapshots) {
    if (!result.ok) continue;
    rows.push({ id, name: result.bank.name, ...shape, on: id === on, builtin: false, remote: true });
  }
  return rows;
}

/** 文档与生成题库共用编号。先列独立题库，再按文档顺序展示已生成和待生成的内容。 */
export function libraryCatalog(rows: BankRow[]) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const linked = documents.map(doc => {
    const bank = byId.get(doc.docId);
    byId.delete(doc.docId);
    return { doc, bank };
  });
  const builtin: BankRow[] = [], standalone: BankRow[] = [], tests: BankRow[] = [];
  for (const bank of byId.values()) {
    if (bank.builtin) builtin.push(bank);
    else if (!bank.on && bank.total === 1 && bank.topics === 1 && /^A 库\s*\d{13}$/.test(bank.name)) tests.push(bank);
    else standalone.push(bank);
  }
  return { builtin, standalone, linked, tests };
}

/** 启动时解析一次内置题库；格式错误就让构建产物失败，不静默少一份。 */
export function initBank(id: string, md: string): void {
  const result = loadQuestionBank(md);
  if (!result.ok) throw new Error('内置题库「' + id + '」无效：' + result.msg);
  shipped = { id, name: BANK.name, bank: BANK, msg: result.msg, ...shapeOf(BANK) };
}

/** 浏览题库不改变新一局用的题源。 */
export async function readBank(id: string): Promise<BankRead> {
  if (shipped?.id === id) return { ok: true, bank: shipped.bank, msg: shipped.msg };
  const data = await remoteBankData(id);
  if (data === null) return { ok: false, missing: true, msg: '这份题库不存在或已删除。' };
  if (data === undefined) return { ok: false, msg: '服务没有回答，这份题库取不到 —— 服务是不是停了？内置题库不受影响。' };
  const result = parseBank(data.text);
  if (result.ok && data.agentQuestions) result.bank.agentQuestions = data.agentQuestions;
  // 文档题库按生成完成顺序追加，展示和学习都应跟随原文目录。
  if (result.ok) {
    const entries = Object.entries(result.bank.byTopic);
    if (entries.length > 1 && entries.some(([, pool]) => pool[0]?.topicTitle)) {
      const plan = (await remoteDocument(id))?.plan;
      if (plan?.topics?.length) {
        const rank = new Map(plan.topics.map((topic, i) => [topic.id, i]));
        const last = plan.topics.length;
        entries.sort(([a], [b]) => (rank.get(a) ?? last) - (rank.get(b) ?? last));
        const sorted: QuestionBank['byTopic'] = Object.create(null);
        for (const [id, pool] of entries) sorted[id] = pool;
        result.bank.byTopic = sorted;
      }
    }
  }
  return result;
}

function forgetRemoteBank(id: string, version: number) {
  const result = { ok: false, missing: true, msg: '这份题库不存在或已删除。' } as const;
  remoteSnapshots.set(id, { version, result, shape: { total: 0, topics: 0 } });
  if (selectedBankId === id && shipped) setActiveBank(shipped.id, shipped.bank);
  return result;
}

/** 浏览和切换共用同一份带版本的快照，浏览不会改变当前选择。 */
export async function readBankSnapshot(id: string): Promise<BankRead> {
  if (shipped?.id === id) return readBank(id);
  const version = ++bankReadVersion;
  const result = await readBank(id);
  const cached = remoteSnapshots.get(id);
  // 一个较早开始的请求不能覆盖后来成功读到的题库。
  if (cached && cached.version > version) return cached.result;
  if (result.ok) {
    remoteSnapshots.set(id, { version, result, shape: shapeOf(result.bank) });
    if (selectedBankId === id) BANK = result.bank;
  } else if (result.missing) {
    return forgetRemoteBank(id, version);
  }
  return result;
}

const discovering = new Map<string, Promise<BankRead>>();

/** 清单与首次任务快照共享在途读取。实际发布和编辑必须另读新版。 */
export async function refreshBank(id: string, discovery = false): Promise<'ready' | 'missing' | 'retry'> {
  const read = (discovery && discovering.get(id)) || readBankSnapshot(id);
  discovering.set(id, read);
  try {
    const result = await read;
    return result.ok ? 'ready' : result.missing ? 'missing' : 'retry';
  } finally {
    if (discovering.get(id) === read) discovering.delete(id);
  }
}

/** 用户退出页面后，迟到的原文不能覆盖后来选中的题库。 */
export async function useBank(id: string, stillSelected = () => true): Promise<BankRead> {
  const result = await readBankSnapshot(id);
  if (!stillSelected()) return { ok: false, msg: '' };
  if (result.ok) setActiveBank(id, result.bank);
  return result;
}

/**
 * 问一次服务的状态：在不在、能不能出题。**不问题库清单**，很便宜，面板可以常调。
 */
export async function refreshServiceInfo(): Promise<boolean> {
  serviceInfoNow = await serviceInfo();
  return !!serviceInfoNow;
}

/** 启动、重连或文档变动后，同步服务状态、题库与文档清单。 */
export async function refreshLibrary(): Promise<number> {
  if (!(await refreshServiceInfo())) return 0;
  const [count] = await Promise.all([refreshRemoteBanks(), refreshDocuments()]);
  return count;
}

/**
 * 问一次服务：还有哪些题库。
 *
 * 题数、主题数在**这里**数（`parse.ts` 是"什么叫一道题"的唯一真相），服务端只报文件名和字节数。
 * 解析不了的直接不列 —— 列出来玩家点进去也是坏的。
 * 上次用的那份如果正好是服务端的，这会儿才能接上。
 */
async function refreshRemoteBanks(): Promise<number> {
  const version = ++bankReadVersion;
  const rows = await remoteBanks();
  if (!rows) return 0;
  const ids = new Set(rows.map(row => row.id).filter(id => id !== shipped?.id));
  for (const [id, snapshot] of remoteSnapshots) {
    if (!ids.has(id) && snapshot.version <= version) forgetRemoteBank(id, version);
  }
  for (const id of ids) {
    // 清单请求发出后，任务轮询可能已经取回了一份更新的快照。
    if ((remoteSnapshots.get(id)?.version ?? 0) > version) continue;
    await refreshBank(id, true);
  }
  return [...ids].filter(id => remoteSnapshots.get(id)?.result.ok).length;
}

export async function removeServiceBank(id: string): Promise<{ ok: boolean; msg: string }> {
  const bank = remoteSnapshots.get(id)?.result;
  if (!bank?.ok) return { ok: false, msg: '没有这份题库。' };
  if (!(await deleteRemoteBank(id))) return { ok: false, msg: '题库没有删除，请检查本机服务。' };
  forgetRemoteBank(id, ++bankReadVersion);
  return { ok: true, msg: `删除了「${bank.bank.name}」。` };
}
