import { BAL } from '../model/data';
import { G } from '../infra/state';
import { loseStamina } from '../infra/write';
import { usePower } from '../cards/charges';
import { shuffleOptions } from '../library/question';
import { recordAnswer, recordRetry } from '../library/stagemem';
import { isRetired, neverAnswered, studyRefillTrigger, studyTopicLabel, studyTurnBlocked } from '../library/stage';
import { replayCombo, resolveDirect } from './combo';
import { takeQuestion } from './questions';

/** 每题立即判定并扣除失误体力；整组结束才按原顺序发动牌效。 */
export function judgeAnswer(choice: number) {
  if (G.cardPlay !== 'quiz' || G.panel.k !== 'question' || G.busy || G.combo?.phase !== 'answer') return;
  const { idx, qid, q, view } = G.panel;
  const line = G.combo;
  const card = line.cards[line.at];
  if (card?.result !== 'pending' || line.slots[line.at] !== idx || G.hand[idx] !== card.id) return;
  if (!Number.isInteger(choice) || choice < 0 || choice >= view.options.length) return;
  const right = choice === view.answer;
  const attempt = { qid, right, choice: view.originalIndices[choice] + 1, optionOrder: view.originalIndices.slice() };
  G.runAnswers.push({ type: 'answer', ...attempt });
  card.result = right ? 'right' : 'wrong';
  card.response = { choice, q, view };
  const firstAttempt = !G.qAnswered[qid];
  G.qAnswered[qid] = true;
  if (right) {
    G.runOk += 1;
    if (G.endless && firstAttempt) G.endless.firstCorrect += 1;
    G.qSolved[qid] = true;
  } else {
    G.runBad += 1;
    loseStamina();
  }
  // 题库可能回退到其他主题；按原题主题和洗牌前的选项序号记账。
  if (G.endless && !firstAttempt) {
    recordRetry(attempt, q.topic);
  } else {
    const firstStudyAnswer = G.practice?.study && neverAnswered(q);
    const refill = firstStudyAnswer && studyRefillTrigger(q);
    recordAnswer({ stageTopic: q.topic, ...attempt, refill });
    if (G.practice?.study && (firstStudyAnswer || isRetired(q))) G.stageTopic = studyTopicLabel();
  }
  return card.result;
}

/** 错题允许停在原题面复核；推进只消费一次已判定的答题记录。 */
export function advanceAnswer() {
  const line = G.combo;
  if (G.panel.k !== 'question' || G.busy || line?.phase !== 'answer') return;
  if (line.slots[line.at] !== G.panel.idx || !line.cards[line.at]?.response) return;
  line.at += 1;
  G.panel = { k: 'none' };
  nextComboQuestion();
}

/** 无交互的模拟和规则检查直接推进。 */
export function answer(choice: number) {
  if (judgeAnswer(choice)) advanceAnswer();
}

export function nextComboQuestion() {
  if (G.screen !== 'battle' || G.busy || G.panel.k !== 'none' || G.combo?.phase !== 'answer') return;
  const line = G.combo;
  if (line.at >= line.cards.length || G.stamina <= 0) return replayCombo(line);

  const idx = line.slots[line.at];
  const q = takeQuestion();
  if (!q) {
    if (G.practice?.study) {
      if (!studyTurnBlocked()) return resolveDirect(line);
      // 本回合题量不足，没配到题的牌留在手里。
      line.slots.length = line.at;
      line.cards.length = line.at;
    }
    return replayCombo(line);
  }
  let view = shuffleOptions(q);
  // 放大镜只在这一场第一次有足够选项时生效。
  if (view.options.length >= BAL.loupeMinOptions && usePower('loupe')) {
    const source = view;
    const wrongs = source.options.map((_, i) => i).filter((i) => i !== source.answer);
    const drop = wrongs[Math.floor(Math.random() * wrongs.length)];
    view = {
      options: source.options.filter((_, i) => i !== drop),
      originalIndices: source.originalIndices.filter((_, i) => i !== drop),
      answer: source.answer - Number(drop < source.answer),
    };
  }
  G.panel = { k: 'question', idx, qid: q.qid, topic: q.topic, q, view };
}
