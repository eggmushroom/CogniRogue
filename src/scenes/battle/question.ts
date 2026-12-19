import { questionEntry, reduceMotion } from '../../gfx/motion';
import { G, panelOf } from '../../core/infra';
import { planStrike } from '../../core/combat/preview';
import { defOf, isUpgraded } from '../../core/cards';
import { advanceAnswer, judgeAnswer, submitCombo } from '../../core/combat';
import { lockInput } from '../../input';
import { boundsOf, questionPose } from './hand-motion';
import { drawHandFace } from './hand';

let returning: { panel: typeof G.panel; age: number } | undefined;
interface CardBounds {
  x: number; y: number; w: number; h: number; rotation: number;
}
interface QuizCard extends CardBounds {
  drawFront(): void;
}
let questionOrigin: (QuizCard & { panel: NonNullable<ReturnType<typeof panelOf<'question'>>> }) | null = null;
export function questionChoice() {
  const line = G.combo;
  if (G.panel.k === 'question' && line?.phase === 'answer') return line.cards[line.at]?.response?.choice;
}

export function questionCard() {
  return questionOrigin?.panel === G.panel && !reduceMotion() ? questionOrigin : null;
}

export function chooseOption(choice: number) {
  const result = judgeAnswer(choice);
  if (!result) return;
  // 答对立即开始收牌；答错留在题面，等玩家看完正解。
  if (result === 'right') returnQuestionCard();
  else lockInput();
}

export function returnQuestionCard() {
  if (questionChoice() === undefined || returning?.panel === G.panel) return;
  returning = { panel: G.panel, age: 0 };
  lockInput();
}

export function advanceQuestion(age: number, dt: number) {
  if (returning?.panel !== G.panel) returning = undefined;
  if (returning) {
    returning.age += dt;
    if (questionCard()) {
      const motion = questionEntry(returning.age, true);
      if (motion.progress > 0) return motion;
    } else if (G.panel.k === 'question' && questionChoice() === G.panel.view.answer && returning.age < .10) {
      // 关闭转场时仍留一瞬显示勾选反馈。
      return { progress: 1, ready: false };
    }
    returning = undefined;
    advanceAnswer();
    age = 0;
  }
  prepareQuestionCard();
  return questionCard() ? questionEntry(age) : null;
}

function prepareQuestionCard() {
  const quiz = panelOf('question');
  if (questionOrigin?.panel === quiz) return;
  questionOrigin = null;
  if (!quiz || !G.combo || reduceMotion()) return;
  const id = G.hand[quiz.idx];
  const pose = questionPose(quiz.idx);
  if (!id || !pose) return;
  const bounds = boundsOf(pose);
  const scale = pose.scale;
  questionOrigin = { panel: quiz, ...bounds,
    drawFront: () => drawHandFace(scale, defOf(id), planStrike(id), isUpgraded(id)),
  };
}

export function commitSelectedCards() {
  if (!submitCombo()) return;
  prepareQuestionCard();
  lockInput();
}
