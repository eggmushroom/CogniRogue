import type { GrowthParts } from '../model/types';
import { readStore, writeStore } from './storage';

export const PROGRESS_KEY = 'cognirogue.growth.v1';
const EMPTY: GrowthParts = { attempts: 0, accuracy: 0, exploration: 0, victory: 0 };
const KEYS = Object.keys(EMPTY) as (keyof GrowthParts)[];
type Claim = { id: string; settled: GrowthParts; baseline?: GrowthParts; transient?: boolean };
type Profile = { xp: number; claims: Claim[] };
let cached: Profile | undefined;

function validParts(p: GrowthParts | undefined): p is GrowthParts {
  return !!p && KEYS.every(k => Number.isSafeInteger(p[k]) && p[k] >= 0);
}

function profile(): Profile {
  if (cached) return cached;
  try {
    const p = JSON.parse(readStore(PROGRESS_KEY) ?? 'null') as Partial<Profile> | null;
    if (p && typeof p.xp === 'number' && Number.isSafeInteger(p.xp) && p.xp >= 0) {
      return cached = {
        xp: p.xp,
        claims: Array.isArray(p.claims) ? p.claims.filter(c => c && typeof c.id === 'string' && validParts(c.settled)
          && (!c.baseline || (validParts(c.baseline) && KEYS.every(k => c.baseline![k] <= c.settled[k])))) : [],
      };
    }
  } catch { /* A bad profile must not prevent starting a run. */ }
  return cached = { xp: 0, claims: [] };
}

export const growthXp = () => profile().xp;
export const sumGrowth = (xp: GrowthParts) => KEYS.reduce((sum, k) => sum + xp[k], 0);

/** Drop the process-local cache; simulations use this to start independent profiles. */
export function resetGrowthCache() { cached = undefined; }

/** Settle only the difference from this run's high-water mark, including after a checkpoint replay. */
export function creditRunXp(id: string, target: GrowthParts, { legacy = false, transient = false } = {}): number {
  if (!id) return 0;
  const current = profile();
  const old = current.claims.find(c => c.id === id);
  if (legacy && old) return 0;
  const settled = { ...target };
  for (const k of KEYS) settled[k] = Math.max(target[k], old?.settled[k] ?? 0);
  const earned = legacy ? 0 : sumGrowth(settled) - sumGrowth(old?.settled ?? EMPTY);
  if (!legacy && earned === 0) return 0;
  const next = { id, settled, baseline: legacy ? settled : old?.baseline, transient: transient || undefined };
  const others = current.claims.filter(c => c.id !== id);
  // A test run has no checkpoint; keep the most recently suspended map run independently.
  const claims = transient
    ? [next, ...others.filter(c => !c.transient).slice(0, 2)]
    : [next, ...others.slice(0, 2)];
  cached = { xp: Math.min(Number.MAX_SAFE_INTEGER, current.xp + earned), claims };
  writeStore(PROGRESS_KEY, JSON.stringify(cached));
  return earned;
}

export function runXp(id: string): GrowthParts {
  const c = profile().claims.find(item => item.id === id);
  const xp = { ...EMPTY };
  if (c) for (const k of KEYS) xp[k] = c.settled[k] - (c.baseline?.[k] ?? 0);
  return xp;
}
