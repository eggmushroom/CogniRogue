/** Markdown 源文档只建一次标题与正文索引；规划和生成按行范围取数。 */
/** 默认预算：6000 字。一次生成喂一节，留出记忆与指令的空间。 */
export const DEFAULT_BUDGET = 6000;

const isFence = (line: string) => /^\s*(```|~~~)/.test(line);
const headingOf = (line: string) => {
  const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
  return m ? { level: m[1].length, text: m[2] } : null;
};

interface Heading {
  line: number;
  level: number;
  text: string;
  parentLine: number;
  path: string[];
  occurrence: number;
}

/** 一次划分共用的行索引。行号从 0 开始，区间左闭右开；原文保留页标，段落忽略页标。 */
export function indexSource(text: string) {
  const lines = text.split(/\r?\n/);
  const headings: Heading[] = [];
  const stack: Heading[] = [];
  const occurrences = new Map<string, number>();
  let fence: string | null = null;
  let page: number | undefined;
  const tokens = lines.map((raw, line) => {
    const trimmed = raw.trim();
    const anchor = /^<!--\s*cognirogue-page:\s*(\d+)\s*-->$/.exec(trimmed);
    if (anchor) page = Number(anchor[1]);
    const marker = isFence(raw) ? trimmed.slice(0, 3) : null;
    if (marker) {
      if (!fence) fence = marker;
      else if (marker === fence) fence = null;
    }
    const heading = !fence && !marker && headingOf(raw);
    if (heading) {
      while (stack.length && stack.at(-1)!.level >= heading.level) stack.pop();
      const occurrence = (occurrences.get(heading.text) ?? 0) + 1;
      occurrences.set(heading.text, occurrence);
      const parent = stack.at(-1);
      const path = [...(parent?.path ?? []), heading.text];
      const entry = { ...heading, line, path, occurrence, parentLine: parent?.line ?? -1 };
      stack.push(entry);
      headings.push(entry);
    }
    const kind = heading ? 'heading' : anchor || (!trimmed && !fence) ? 'blank' : 'text';
    return { line, text: anchor ? '' : raw, kind, headingCount: headings.length, page: !anchor && trimmed && page ? page : 0 };
  });

  // 每行记录截至该行的标题数量，按行查父标题或取子区间无需从头遍历标题树。
  const before = (line: number) => line <= 0 ? 0 : tokens[line - 1]?.headingCount ?? headings.length;
  const headingAtOrBefore = (line: number): Heading | undefined => headings[before(line + 1) - 1];
  const headingsIn = (from: number, to: number) => headings.slice(before(from), before(to));
  const slice = (from: number, to: number) => lines.slice(Math.max(0, from), Math.max(0, to)).join('\n');
  function pageRange(from: number, to: number) {
    if (page === undefined) return null;
    let start = Math.max(0, from), end = Math.min(to, lines.length) - 1;
    while (start <= end && !tokens[start].page) start++;
    if (start > end) return null;
    while (!tokens[end].page) end--;
    return { pageFrom: tokens[start].page, pageTo: tokens[end].page };
  }
  function hasBody(from = 0, to = lines.length) {
    for (let i = Math.max(0, from); i < Math.min(to, lines.length); i++) if (tokens[i].kind === 'text') return true;
    return false;
  }
  const title = headings.find(h => h.level === 1)?.text ?? '';
  return { text, title, tokens, headings, headingAtOrBefore, headingsIn, slice, pageRange, hasBody };
}

export type SourceIndex = ReturnType<typeof indexSource>;

/**
 * 段落：按空行分组，**代码块不拆**，标题单独成段。
 *
 * 段落是「默认划分」和「模型划分」的最小单位：切点只能落在段落之间，
 * 这样两种划分都不会把一句话、一个代码块劈成两半。
 */
export interface Para {
  from: number;
  to: number;
  text: string;
  chars: number;
}

export function paragraphsOf(md: SourceIndex): Para[] {
  const out: Para[] = [];
  let cur: string[] = [];
  let from = 0;
  const flush = (end: number) => {
    const text = cur.join('\n').trim();
    if (text) out.push({ from, to: end, text, chars: text.length });
    cur = [];
  };
  for (const t of md.tokens) {
    if (t.kind === 'blank') { flush(t.line); from = t.line + 1; continue; }
    if (t.kind === 'heading' && cur.length) { flush(t.line); from = t.line; }
    if (!cur.length) from = t.line;
    cur.push(t.text);
  }
  flush(md.tokens.length);
  return out;
}

/** 标题层级不匹配时只预览原始目录，不为错误提示分块或读取整章。 */
export function tocPreview({ headings }: SourceIndex): string {
  let preview = '';
  for (const { level, text } of headings) {
    preview += `${'#'.repeat(level)} ${text}\n`;
    if (preview.length >= 600) break;
  }
  return preview.slice(0, 600).trimEnd();
}

/**
 * 按段落切成不超过 `budget` 的若干段；单段超预算时再按行切，仍然不切断一行。
 */
export function splitText(text: string, budget: number): string[] {
  const blocks = text.split(/\n[ \t]*\n/).map((b) => b.trim()).filter(Boolean);
  const packed: string[] = [];
  let cur = '';
  for (const b of blocks) {
    if (!cur) { cur = b; continue; }
    if (cur.length + b.length + 2 <= budget) { cur += '\n\n' + b; continue; }
    packed.push(cur);
    cur = b;
  }
  if (cur) packed.push(cur);

  // 单段就超预算（一整段没有空行）：只能按行装，仍然不切断任何一行。
  const out: string[] = [];
  for (const p of packed) {
    if (p.length <= budget) { out.push(p); continue; }
    let buf = '';
    for (const ln of p.split('\n')) {
      if (buf && buf.length + ln.length + 1 > budget) { out.push(buf); buf = ln; }
      else buf = buf ? buf + '\n' + ln : ln;
    }
    if (buf) out.push(buf);
  }
  return out;
}

/** 一段行号区间：计划、切分、取数都用它描述"这一节是哪几行"。 */
export interface Block {
  /** 起始行（含）。 */
  from: number;
  /** 结束行（不含）。 */
  to: number;
  /** 这一节的名字：有标题用标题，没有就用开头几个字。 */
  title: string;
  chars: number;
}

/** 没有标题可用时，拿正文开头当名字：一条空标题比没有更糟。 */
function titleFromText(text: string): string {
  const flat = text
    .split('\n')
    .map((l) => l.replace(/^[#>\-*\s]+/, '').trim())
    .find((l) => l && !l.startsWith('```'));
  return (flat ?? '未命名').slice(0, 18);
}

/**
 * 默认划分：段落装箱到 `size` 字左右。
 *
 * 这里 `size` 是**目标**而不是硬上限：单段就超过 size 时它自成一节，
 * 绝不在段落中间下刀 —— 切一半的段落喂给模型，等于让它对着半句话出题。
 * 真要在超长节里再切，是生成一侧按 `splitText` 分块的事，不属于划分。
 */
export function blocksOf(md: SourceIndex, size: number): Block[] {
  const paras = paragraphsOf(md);
  const out: Block[] = [];
  let cur: Para[] = [];
  let chars = 0;

  const flush = () => {
    if (!cur.length) return;
    const from = cur[0].from;
    const to = cur[cur.length - 1].to;
    const head = md.headingsIn(from, to)[0];
    out.push({ from, to, title: head?.text ?? titleFromText(cur[0].text), chars });
    cur = [];
    chars = 0;
  };

  for (const p of paras) {
    // 标题另起一节：章节边界不该被装箱算法抹平；其余段落攒到目标大小再收
    const isHead = p.text.startsWith('#');
    if (cur.length && (isHead || chars + p.chars > size)) flush();
    cur.push(p);
    chars += p.chars;
  }
  flush();
  return out;
}
