import { readStore, writeStore } from './storage';

export const PROGRESS_KEY = 'cognirogue.growth.v1';
const RECEIPTS = 64;
type Profile = { xp: number; settled: string[] };
const empty = (): Profile => ({ xp: 0, settled: [] });
let cached: Profile | undefined;

function readProfile(): Profile {
  try {
    const p = JSON.parse(readStore(PROGRESS_KEY) ?? 'null') as Partial<Profile> | null;
    if (p && typeof p.xp === 'number' && Number.isSafeInteger(p.xp) && p.xp >= 0) {
      return {
        xp: p.xp,
        settled: Array.isArray(p.settled) ? p.settled.filter(id => typeof id === 'string').slice(0, RECEIPTS) : [],
      };
    }
  } catch { /* A bad profile must not prevent starting a run. */ }
  return empty();
}

export const growthXp = () => (cached ??= readProfile()).xp;

/** Drop the process-local cache; simulations use this to start independent profiles. */
export function resetGrowthCache() { cached = undefined; }

/** Write XP and its idempotency receipt together. */
export function creditXpOnce(receipt: string, xp: number) {
  const saved = readProfile();
  const current = cached && cached.xp > saved.xp ? cached : saved;
  cached = current;
  const before = current.xp;
  if (!receipt || xp <= 0 || current.settled.includes(receipt)) return { before, total: before, earned: 0 };
  const total = Math.min(Number.MAX_SAFE_INTEGER, before + xp);
  cached = { xp: total, settled: [receipt, ...current.settled.slice(0, RECEIPTS - 1)] };
  writeStore(PROGRESS_KEY, JSON.stringify(cached));
  return { before, total, earned: total - before };
}
