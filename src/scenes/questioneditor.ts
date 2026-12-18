import { panelOf } from '../core/infra';
import { queueBankRefresh, registerJobs, watchJob } from './jobstate';
import { readBank } from '../core/library/bank';
import { remoteCandidateSource, remoteReviewCandidates, submitCandidateReview, updateBankQuestion, type QuestionDraft, type ReviewCandidate } from '../core/library/remote';
import type { BankPage, Question } from '../core/model';
import { ARCHIVE, C, CONTROL, CONTROL_FOCUS, FONT_TITLE, FONT_UI, UI_EDGE } from '../gfx/theme';

let current: HTMLDialogElement | undefined;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function dialog(title: string) {
  current?.close();
  const root = element('dialog');
  current = root;
  root.className = 'question-editor';
  root.setAttribute('aria-label', title);
  // 控件的取色和画布的 button() / paperFace() 一一对应，DOM 这层不再另起一套。
  const theme = {
    panel: ARCHIVE.panel, field: ARCHIVE.inset, raised: CONTROL.ghost.hover, edge: ARCHIVE.edge,
    label: ARCHIVE.label, 'label-edge': ARCHIVE.labelEdge, backing: ARCHIVE.backing,
    ink: C.ink, ink2: C.ink2, muted: C.dim, gold: CONTROL_FOCUS, red: CONTROL.danger.ink,
    primary: CONTROL.primary.fill, 'primary-hover': CONTROL.primary.hover, 'primary-ink': CONTROL.primary.ink,
    'primary-edge': CONTROL.primary.edge, 'primary-down': CONTROL.primary.down,
    danger: CONTROL.danger.fill, 'danger-hover': CONTROL.danger.hover, 'danger-down': CONTROL.danger.down,
    'danger-edge': CONTROL.danger.edge, 'button-hover-edge': CONTROL_FOCUS,
    button: CONTROL.ghost.fill, 'button-down': CONTROL.ghost.down, 'button-edge': CONTROL.ghost.edge,
    'field-edge': UI_EDGE.control, frame: ARCHIVE.rim, selected: CONTROL.selected.fill,
    disabled: CONTROL.disabled.fill, 'disabled-edge': CONTROL.disabled.edge, 'disabled-ink': CONTROL.disabled.ink,
    'font-ui': FONT_UI, 'font-title': FONT_TITLE,
  };
  for (const [name, value] of Object.entries(theme)) root.style.setProperty(`--editor-${name}`, value);
  const header = element('header');
  const close = element('button', '×');
  close.className = 'question-editor-close';
  close.setAttribute('aria-label', '关闭');
  close.onclick = () => root.close();
  header.append(element('h2', title), close);
  const body = element('div');
  body.className = 'question-editor-body';
  root.append(header, body);
  root.addEventListener('close', () => {
    if (current === root) current = undefined;
    root.remove();
  }, { once: true });
  root.addEventListener('cancel', event => event.preventDefault());
  document.body.append(root);
  root.showModal();
  // showModal 会把焦点落在第一个可聚焦元素（关闭按钮）上，浏览器随即画出金色焦点圈，
  // 打开时看起来像另一种语言的按钮；这里把焦点收回，键盘用户仍然可以 Tab 进对话框。
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  return { root, body };
}

function editor(question: QuestionDraft, submit: string, onSave: (draft: QuestionDraft) => Promise<string | void>, secondary?: HTMLButtonElement) {
  const form = element('form');
  function area(parent: HTMLElement, name: string, value: string, required: boolean) {
    const label = element('label', name);
    const input = element('textarea');
    input.value = value;
    input.rows = 2;
    input.required = required;
    input.maxLength = 8192;
    label.append(input);
    parent.append(label);
    return input;
  }
  const stem = area(form, '题干', question.stem, true);
  const optionFields = element('div');
  optionFields.className = 'question-editor-options';
  form.append(optionFields);
  const letters = ['A', 'B', 'C', 'D'];
  const options = letters.map((letter, i) => area(optionFields, `选项 ${letter}${i > 1 ? '（选填）' : ''}`, question.options[i] ?? '', i < 2));
  const answerLabel = element('label', '正确选项');
  const answer = element('select');
  letters.forEach((label, i) => answer.add(new Option(label, String(i))));
  answer.value = String(question.answer);
  answerLabel.append(answer);
  const explain = area(form, '解析', question.explain ?? '', false);
  const settings = element('div');
  settings.className = 'question-editor-settings';
  const shuffleLabel = element('label', '固定选项顺序');
  const noShuffle = element('input');
  noShuffle.type = 'checkbox';
  noShuffle.checked = question.noShuffle ?? false;
  shuffleLabel.prepend(noShuffle);
  const state = element('p');
  state.setAttribute('role', 'status');
  const button = element('button', submit);
  button.className = 'question-editor-save';
  const actions = element('div');
  actions.className = 'question-editor-actions';
  if (secondary) actions.append(secondary);
  actions.append(button);
  settings.append(answerLabel, shuffleLabel);
  form.append(settings, state, actions);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const values = options.map(option => option.value.trim());
    while (values.length && !values.at(-1)) values.pop();
    if (values.length < 2 || values.some(value => !value) || Number(answer.value) >= values.length) {
      state.textContent = '请连续填写 2–4 个选项，并选中已填写的正确选项。';
      return;
    }
    button.disabled = true;
    state.textContent = '正在处理…';
    try {
      const message = await onSave({ stem: stem.value.trim(), options: values, answer: Number(answer.value),
        explain: explain.value.trim(), noShuffle: noShuffle.checked });
      state.textContent = message ?? '';
    } finally { button.disabled = false; }
  };
  return form;
}

export function openQuestionEditor(page: BankPage, q: Question) {
  const { root, body } = dialog('管理题目');
  let saving = false;
  const toggle = element('button', q.disabled ? '恢复出题' : '停用此题');
  toggle.type = 'button';
  if (!q.disabled) toggle.className = 'question-editor-disable';
  const status = element('p');
  status.setAttribute('role', 'status');
  const save = async (change: { disabled: boolean } | { draft: QuestionDraft }) => {
    if (saving) return '正在保存…';
    saving = true;
    toggle.disabled = true;
    try {
      const result = await updateBankQuestion(page.bankId, q.topic, q.qid, change);
      if (!result.ok) return result.error ?? '保存失败。';
      queueBankRefresh(page.bankId);
      const fresh = await readBank(page.bankId);
      if (fresh.ok && panelOf('pack')?.page === page) {
        page.bank = fresh.bank;
        page.question = result.qid ?? q.qid;
        page.questionSource = undefined;
        page.sourceReader = undefined;
      }
      root.close();
    } finally {
      saving = false;
      toggle.disabled = false;
    }
  };
  toggle.onclick = async () => { status.textContent = await save({ disabled: !q.disabled }) ?? ''; };
  const note = element('p', '修改题目会生成修订版并停用旧版。旧版的作答记录仍可查看。');
  note.className = 'question-editor-note';
  const form = editor({ stem: q.q, options: q.options, answer: q.answer, explain: q.explain,
    noShuffle: !!q.noShuffle }, '保存修改', draft => save({ draft }), toggle);
  form.prepend(note, status);
  body.append(form);
}

const verdictText = (candidate: ReviewCandidate) => candidate.verdict === 'pass' ? '已入库'
  : candidate.verdict === 'reject' ? '审核未通过' : candidate.issue === 'request-failed' ? '接口失败，待审' : '待审';

export async function openCandidateReview(jobId: string, initial: ReviewCandidate[],
  onRefresh: (rows: ReviewCandidate[] | null) => void) {
  const { root, body } = dialog('候选题复核');
  const status = element('p', '正在读取审核记录…');
  status.setAttribute('role', 'status');
  const list = element('div');
  body.append(status, list);
  let reviewing = false;
  const load = async (message?: string, current?: ReviewCandidate[]) => {
    const candidates = current ?? await remoteReviewCandidates(jobId);
    if (!current) onRefresh(candidates);
    if (!root.open) return;
    status.textContent = candidates?.length ? message ?? '' : candidates ? '本任务没有需要复核的候选题。' : '无法读取候选题。';
    list.replaceChildren();
    for (const candidate of candidates ?? []) {
      const detail = element('details');
      detail.append(element('summary', `${verdictText(candidate)} · ${candidate.question.stem}`));
      for (const source of candidate.sources) {
        const evidence = element('details');
        const quote = element('p', source.excerpt);
        const full = element('button', '阅读本节全文');
        full.onclick = async () => {
          full.disabled = true;
          const section = await remoteCandidateSource(jobId, candidate.id, source.id);
          if (section) {
            quote.textContent = section.text;
            full.remove();
          } else {
            full.textContent = '全文暂不可用，重试';
            full.disabled = false;
          }
        };
        evidence.append(element('summary', source.title), quote, full);
        detail.append(evidence);
      }
      if (candidate.verdict !== 'pass') {
        const review = async (draft?: QuestionDraft) => {
          if (reviewing) return '已有候选题正在重审。';
          reviewing = true;
          try {
            const result = await submitCandidateReview(jobId, candidate.id, draft);
            if (!result.ok || !result.job) return result.error ?? '提交重审失败。';
            registerJobs([result.job]);
            status.textContent = '候选题重审已提交…';
            const finished = await watchJob(result.job.id, row => { status.textContent = row.progress?.label ?? '正在重审…'; });
            if (!finished || finished.state === 'fail') return finished?.tail || '重审未完成，请稍后再试。';
            await load(finished.progress?.label);
          } finally { reviewing = false; }
        };
        if (candidate.verdict === 'pending') {
          const retry = element('button', '直接重审');
          retry.onclick = async () => {
            retry.disabled = true;
            try { const message = await review(); if (message) status.textContent = message; }
            finally { retry.disabled = false; }
          };
          detail.append(retry);
        }
        detail.append(editor(candidate.question, '保存并重审', review));
      }
      list.append(detail);
    }
  };
  await load(undefined, initial);
}
