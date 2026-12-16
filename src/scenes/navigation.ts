import { cancelPanel } from '../core/combat';
import { G } from '../core/infra';
import { ackCardGet, browseShop, cancelPreview, leaveShop } from '../core/journey';
import type { ExitAction } from './exit-control';
import { backInLibrary, cancelBankDeletion } from './packio';
import { cancelDocumentAction, closePlan } from './plangen';
import { closeDisplaySettings, closeModelForm } from './settings';

const back = (run: () => void): ExitAction => ({ kind: 'back', run });
const close = (run: () => void): ExitAction => ({ kind: 'close', run });

/** The header returns to the parent or closes a root panel. */
export function panelExit(): ExitAction | null {
  const p = G.panel;
  switch (p.k) {
    case 'pack':
      if (p.deletion) return p.deletion.pending ? null : back(cancelBankDeletion);
      return p.page ? back(backInLibrary) : close(cancelPanel);
    case 'plan': return back(p.data.confirmAction ? cancelDocumentAction : closePlan);
    case 'settings': return p.shortcuts ? back(() => { p.shortcuts = undefined; })
      : p.display ? back(closeDisplaySettings) : p.form ? back(closeModelForm) : close(cancelPanel);
    case 'help': {
      const parent = p.fromSettings;
      return parent ? back(() => { G.panel = { k: 'settings', ...parent }; }) : close(cancelPanel);
    }
    case 'topic': return back(cancelPanel);
    case 'test-deck': return back(() => { G.panel = { k: 'topic', mode: 'test', picks: p.picks, draft: p.deck, undo: p.undo }; });
    case 'test-end':
    case 'run-home': return back(() => { G.panel = p.from; });
    case 'cardpick':
      if (p.pick !== undefined) return back(cancelPreview);
      return p.from ? back(cancelPanel) : close(cancelPanel);
    case 'deck': return close(() => { G.panel = p.resume ?? { k: 'none' }; });
    case 'boon':
    case 'pile': return close(cancelPanel);
    case 'answer-review': return close(() => { G.panel = p.resume ?? { k: 'none' }; });
    case 'growth': {
      const from = p.from;
      return from ? back(() => { G.panel = { k: 'report', data: from }; })
        : close(() => { G.panel = { k: 'none' }; });
    }
    case 'relics': {
      const from = p.from;
      if (p.focus?.viaList) return back(() => { G.panel = { ...p, focus: undefined }; });
      return from ? back(() => { G.panel = { k: 'report', data: from }; })
        : close(() => { G.panel = p.resume ?? { k: 'none' }; });
    }
    case 'cardget': return p.returnShop ? back(ackCardGet) : close(ackCardGet);
    case 'shop': return p.browsing ? back(() => browseShop(false)) : close(leaveShop);
    default: return null;
  }
}
