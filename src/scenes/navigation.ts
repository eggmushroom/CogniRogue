import { cancelPanel } from '../core/combat';
import { G } from '../core/infra';
import { ackCardGet, cancelPreview, leaveShop, requestReturnHome } from '../core/journey';
import type { ExitAction } from './exit-control';
import { backInLibrary, cancelBankDeletion } from './packio';
import { closePlan } from './plangen';
import { closeModelForm } from './settings';

const back = (run: () => void): ExitAction => ({ kind: 'back', run });
const close = (run: () => void): ExitAction => ({ kind: 'close', run });

/** Header click and Escape resolve the same parent; a root panel has only a close action. */
export function panelExit(): ExitAction | null {
  const p = G.panel;
  switch (p.k) {
    case 'pack':
      if (p.deletion) return p.deletion.pending ? null : back(cancelBankDeletion);
      return p.page ? back(backInLibrary) : close(cancelPanel);
    case 'plan': return back(closePlan);
    case 'settings': return p.form ? back(closeModelForm) : close(cancelPanel);
    case 'help': {
      const parent = p.fromSettings;
      return parent ? back(() => { G.panel = { k: 'settings', ...parent }; }) : close(cancelPanel);
    }
    case 'topic': return back(cancelPanel);
    case 'test-deck': return back(() => { G.panel = { k: 'topic', mode: 'test', picks: p.picks }; });
    case 'test-end':
    case 'run-home': return back(() => { G.panel = p.from; });
    case 'cardpick':
      if (p.pick !== undefined) return back(cancelPreview);
      return p.from ? back(cancelPanel) : close(cancelPanel);
    case 'boon':
    case 'deck':
    case 'pile': return close(cancelPanel);
    case 'answer-review': return close(() => { G.panel = { k: 'none' }; });
    case 'growth': {
      const from = p.from;
      return from ? back(() => { G.panel = { k: 'report', data: from }; })
        : close(() => { G.panel = { k: 'none' }; });
    }
    case 'relics': {
      const from = p.from;
      return from ? back(() => { G.panel = { k: 'report', data: from }; })
        : close(() => { G.panel = { k: 'none' }; });
    }
    case 'cardget': return p.returnShop ? back(ackCardGet) : close(ackCardGet);
    case 'shop': return close(leaveShop);
    default: return null;
  }
}

export function leavePanel() {
  if (G.screen === 'atlas') { G.screen = 'title'; return; }
  const exit = panelExit();
  if (exit) exit.run();
  else if (G.panel.k === 'none') requestReturnHome();
}
