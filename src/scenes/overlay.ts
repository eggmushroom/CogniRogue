import type { QuestionMotion } from '../gfx/motion';
import { G } from '../core/infra';
import { drawPackPanel } from './overlay/library';
import { drawPlanPanel } from './overlay/plan';
import { drawSettingsPanel } from './overlay/settings';
import { drawEndTest, drawTestDeck } from './overlay/test';
import { drawRelics } from './overlay/relics';
import { drawReport } from './report';
import { drawGrowth } from './growth';
import { drawRunAnswerReview } from './overlay/answer-review';
import { drawQuestion } from './overlay/question';
import { drawBoon, drawReplaceSave, drawRunHome, drawTopics } from './overlay/run-menu';
import { drawCardGet, drawPowerDrop, drawReward } from './overlay/rewards';
import { drawCardPick, drawGallery } from './overlay/cards';
import { drawHelp } from './overlay/help';

export function drawOverlay(t: number, entry: QuestionMotion | null, age: number, showLibraryTools: boolean) {
  const p = G.panel;
  switch (p.k) {
    case 'question': return drawQuestion(p, entry);
    case 'answer-review': return drawRunAnswerReview(p);
    case 'boon': return drawBoon(p.msg);
    case 'replace-save': return drawReplaceSave(p);
    case 'topic': return drawTopics(p);
    case 'test-deck': return drawTestDeck(p);
    case 'test-end': return drawEndTest(p);
    case 'run-home': return drawRunHome(p);
    case 'reward': return drawReward(p, age);
    case 'relics': return drawRelics(p);
    case 'powerdrop': return drawPowerDrop(p, age);
    case 'cardget': return drawCardGet(p);
    case 'cardpick': return drawCardPick(p);
    case 'deck':
    case 'pile': return drawGallery(p);
    case 'help': return drawHelp(p);
    case 'pack': return drawPackPanel(t);
    case 'settings': return drawSettingsPanel(showLibraryTools);
    case 'plan': return drawPlanPanel(p.data);
    case 'report': return drawReport(p.data);
    case 'growth': return drawGrowth(p);
    default: return;
  }
}
