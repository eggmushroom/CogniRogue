import { readStore, writeStore } from '../core/infra/storage';
import type { CardCommit } from '../core/infra/events';
import { createScore, type Score } from './score';
import type { HeroMove } from '../core/combat/hero-moves';
import lightningUrl from '../../assets/sfx/lightning.wav';
import laserUrl from '../../assets/sfx/laser.wav';
import volleyUrl from '../../assets/sfx/volley.wav';
import dataUrl from '../../assets/sfx/data.wav';
import matrixUrl from '../../assets/sfx/matrix.wav';
import type { EnemyAttackStyle } from './foes/motion';
import gainUrl from '../../assets/sfx/gain.wav';
import growUrl from '../../assets/sfx/grow.wav';
import jamUrl from '../../assets/sfx/jam.wav';
import rushUrl from '../../assets/sfx/rush.wav';
import pageUrl from '../../assets/sfx/page.wav';
import watchUrl from '../../assets/sfx/watch.wav';
import hurtUrl from '../../assets/sfx/hurt.wav';
import blockUrl from '../../assets/sfx/block.wav';
import thrustUrl from '../../assets/sfx/thrust.wav';
import selectUrl from '../../assets/sfx/select.wav';
import drawUrl from '../../assets/sfx/draw.wav';
import playUrl from '../../assets/sfx/play.wav';
import discardUrl from '../../assets/sfx/discard.wav';
import guardUrl from '../../assets/sfx/guard.wav';
import shatterUrl from '../../assets/sfx/shatter.wav';
import healUrl from '../../assets/sfx/heal.wav';
import verdictRightUrl from '../../assets/sfx/verdict-right.wav';
import verdictWrongUrl from '../../assets/sfx/verdict-wrong.wav';
import victoryUrl from '../../assets/sfx/victory.wav';
import defeatUrl from '../../assets/sfx/defeat.wav';
import returnCardUrl from '../../assets/sfx/return-card.wav';
import routeUrl from '../../assets/sfx/route.wav';
import purchaseUrl from '../../assets/sfx/purchase.wav';
import relicUrl from '../../assets/sfx/relic.wav';

// Vite embeds these short clips in the standalone HTML.
const clips = {
  lightning: { url: lightningUrl, gain: .40 },
  laser: { url: laserUrl, gain: .34 },
  volley: { url: volleyUrl, gain: .43 },
  data: { url: dataUrl, gain: .31 },
  matrix: { url: matrixUrl, gain: .32 },
  gain: { url: gainUrl, gain: 0.37 },
  grow: { url: growUrl, gain: 0.41 },
  jam: { url: jamUrl, gain: 0.44 },
  rush: { url: rushUrl, gain: 0.34 },
  page: { url: pageUrl, gain: 0.22 },
  watch: { url: watchUrl, gain: 0.21 },
  hurt: { url: hurtUrl, gain: 0.82 },
  block: { url: blockUrl, gain: 0.68 },
  shatter: { url: shatterUrl, gain: 0.76 },
  thrust: { url: thrustUrl, gain: 0.49 },
  select: { url: selectUrl, gain: 0.20 },
  draw: { url: drawUrl, gain: 0.32 },
  play: { url: playUrl, gain: 0.38 },
  discard: { url: discardUrl, gain: 0.34 },
  guard: { url: guardUrl, gain: 0.39 },
  heal: { url: healUrl, gain: 0.50 },
  verdictRight: { url: verdictRightUrl, gain: 0.37 },
  verdictWrong: { url: verdictWrongUrl, gain: 0.41 },
  victory: { url: victoryUrl, gain: 0.53 },
  defeat: { url: defeatUrl, gain: 0.58 },
  returnCard: { url: returnCardUrl, gain: 0.19 },
  route: { url: routeUrl, gain: 0.24 },
  purchase: { url: purchaseUrl, gain: 0.27 },
  relic: { url: relicUrl, gain: 0.31 },
};
type Cue = keyof typeof clips;
const kinds = Object.keys(clips) as Cue[];

// Keep the key so previous mute preferences carry over from "打击音效".
const KEY = 'cognirogue.impactSound';
const VOLUME = 0.86;
type Channel = 'music' | 'effects';
function storedVolume(channel: Channel) {
  const raw = readStore(`cognirogue.volume.${channel}`);
  return raw && /^\d{1,3}$/.test(raw) ? Math.min(100, Number(raw)) : 100;
}
const volumes = { music: storedVolume('music'), effects: storedVolume('effects') };
export const volume = (channel: Channel) => volumes[channel];
export function setVolume(channel: Channel, value: number) {
  const next = Math.max(0, Math.min(100, Math.round(value)));
  if (!Number.isFinite(next) || next === volumes[channel]) return;
  volumes[channel] = next;
  writeStore(`cognirogue.volume.${channel}`, String(next));
  if (channel === 'effects' && bus && ctx) bus.gain.setTargetAtTime(effectsGain(), ctx.currentTime, 0.015);
}
const effectsGain = () => enabled ? VOLUME * volumes.effects / 100 : 0;
let enabled = readStore(KEY) !== 'off';
const MUSIC_KEY = 'cognirogue.music';
let music = (readStore(MUSIC_KEY) ?? (enabled ? 'on' : 'off')) !== 'off';
let score: ReturnType<typeof createScore> | undefined;
let master: GainNode | undefined;
let quietUntil = 0;
let ctx: AudioContext | undefined;
let bus: GainNode | undefined;
let victoryEndsAt = 0;
const sounds = new Map<Cue, AudioBuffer>();
const prefetched = new Map<Cue, Promise<ArrayBuffer | null>>();
const decoding = new Set<Cue>();

export const battleSoundEnabled = () => enabled;
export const musicEnabled = () => music;

export function toggleMusic() {
  music = !music;
  writeStore(MUSIC_KEY, music ? 'on' : 'off');
  if (music) unlock();
}

export function updateScore(theme: Score, reading: boolean) {
  if (!ctx || !score) return;
  try {
    const quiet = reading || ctx.currentTime < quietUntil;
    score(theme, !music || document.hidden ? 0 : (quiet ? 0.065 : 0.225) * volumes.music / 100);
  } catch { score = undefined; }
}

export function toggleBattleSound() {
  // 从只有总静音的旧存档迁移后，首次切换就固定音乐偏好。
  if (readStore(MUSIC_KEY) == null) writeStore(MUSIC_KEY, music ? 'on' : 'off');
  enabled = !enabled;
  writeStore(KEY, enabled ? 'on' : 'off');
  if (bus && ctx) bus.gain.setTargetAtTime(effectsGain(), ctx.currentTime, 0.015);
  if (enabled) unlock();
}

function unlock() {
  if ((!enabled && !music) || typeof AudioContext === 'undefined') return;
  try {
    if (!ctx) {
      ctx = new AudioContext();
      bus = ctx.createGain();
      bus.gain.value = effectsGain();
      master = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -7;
      limiter.knee.value = 6;
      limiter.ratio.value = 10;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.14;
      bus.connect(master).connect(limiter).connect(ctx.destination);
      score = createScore(ctx, master);
    }
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    if (enabled) preload(ctx);
  } catch {
    // Audio availability must not affect the game.
  }
}

export function bindBattleAudio() {
  if (enabled) {
    for (const kind of kinds) void loadClip(kind);
    // Decode ahead of the first input so even the first card's immediate cue
    // can play. This context can't output audio and needs no user gesture.
    try {
      if (typeof OfflineAudioContext !== 'undefined') preload(new OfflineAudioContext(1, 1, 32000));
    } catch { /* The live context will decode on first input instead. */ }
  }
  // Some browsers only allow resume during user input, not in the impact frame.
  const unlockFromInput = (event: Event) => { if (event.isTrusted) unlock(); };
  // Give the audio context the press-to-release window for immediate pick-up cues.
  window.addEventListener('pointerdown', unlockFromInput, true);
  window.addEventListener('pointerup', unlockFromInput, true);
  window.addEventListener('keydown', unlockFromInput, true);
  document.addEventListener('visibilitychange', () => {
    if (!master || !ctx) return;
    master.gain.setTargetAtTime(document.hidden ? 0 : 1, ctx.currentTime, 0.02);
  });
}

function loadClip(kind: Cue) {
  let pending = prefetched.get(kind);
  if (!pending) {
    pending = readClip(clips[kind].url)
      .catch(() => null)
      .then((bytes) => {
        if (!bytes) prefetched.delete(kind);
        return bytes;
      });
    prefetched.set(kind, pending);
  }
  return pending;
}

async function readClip(url: string) {
  if (url.startsWith('data:')) {
    // A standalone file must work even when the browser is in offline mode.
    const bytes = atob(url.slice(url.indexOf(',') + 1));
    const data = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) data[i] = bytes.charCodeAt(i);
    return data.buffer;
  }
  const response = await fetch(url);
  return response.ok ? response.arrayBuffer() : null;
}

function preload(context: BaseAudioContext) {
  for (const kind of kinds) {
    if (sounds.has(kind) || decoding.has(kind)) continue;
    decoding.add(kind);
    void loadClip(kind)
      .then(async (bytes) => {
        if (bytes) sounds.set(kind, await context.decodeAudioData(bytes));
      })
      .catch(() => {}) // Audio load or decode failures must not block play.
      .finally(() => { prefetched.delete(kind); decoding.delete(kind); });
  }
}

export function playBattleSound(kind: Cue, force?: number, segment = 0, rate = 1) {
  if (!enabled || document.hidden || ctx?.state !== 'running' || !bus) return;
  const sample = sounds.get(kind);
  if (!sample) return; // Never play a late impact if the clip is still loading.
  try {
    const hit = ctx.createBufferSource();
    const level = ctx.createGain();
    hit.buffer = sample;
    if (force !== undefined) {
      const weight = Math.min(1, Math.sqrt(Math.max(0, force) / 20));
      const pitch = kind === 'guard' ? 1 : 1.08 - weight * 0.2 + [0, 0.045, -0.025][segment % 3];
      hit.playbackRate.value = pitch;
      level.gain.value = clips[kind].gain * (0.72 + weight * 0.28) * (segment > 0 ? 0.9 : 1);
    } else {
      level.gain.value = clips[kind].gain;
    }
    hit.connect(level).connect(bus);
    hit.playbackRate.value *= rate;
    hit.onended = () => { hit.disconnect(); level.disconnect(); };
    const now = ctx.currentTime;
    // 过幕时胜利与宝物同时结算，让拾取声等胜利尾音落下再响。
    const startAt = kind === 'relic' ? Math.max(now, victoryEndsAt) : now;
    hit.start(startAt);
    if (kind === 'victory') victoryEndsAt = startAt + sample.duration / hit.playbackRate.value + 0.04;
    if (kind === 'victory' || kind === 'defeat') quietUntil = startAt + 1.1;
  } catch {
    // An interrupted audio device should not interrupt the animation.
  }
}

const releaseCues: Record<HeroMove, [Cue, number]> = {
  drive: ['thrust', 1.17], lift: ['thrust', 1], hammer: ['thrust', .74], draw: ['thrust', .86],
  ram: ['rush', .72], bash: ['guard', .83], drill: ['volley', .68],
  pulse: ['laser', 1.42], reflect: ['laser', 1.16], heat: ['laser', .72], probe: ['volley', 1.4],
  lightning: ['lightning', 1], laser: ['laser', 1], volley: ['volley', 1], data: ['data', 1], matrix: ['matrix', 1],
};

export function playRelease(player: boolean, move: HeroMove, style: EnemyAttackStyle, force: number, seq: number) {
  if (player) {
    const [cue, rate] = releaseCues[move];
    playBattleSound(cue, undefined, seq, rate);
  } else {
    playBattleSound('rush', force, seq, { slash: 1.16, thrust: 1.33, slam: 0.68, pulse: 0.79, spray: 0.98 }[style]);
  }
}

/** 按整手选主音，不按抽牌、飘字等事件的先后抢播。 */
function cardCue(card: CardCommit): Cue | undefined {
  if (card.attack) return 'thrust';
  if (card.wrong) return undefined; // 答错提示由判定印章播放。
  if (card.hurt > 0) return 'hurt';
  if (card.block > 0) return 'guard';
  if (card.heal > 0) return 'heal';
  if (card.draw > 0) return 'draw';
  return 'play';
}

export function playCardSound(card: CardCommit) {
  if (card.gain && !card.wrong) playBattleSound('gain');
  const kind = cardCue(card);
  if (card.gain && kind === 'play') return;
  // 光弧与护盾亮起在实际开始演出时播放。
  if (!kind || kind === 'thrust' || kind === 'guard') return;
  playBattleSound(kind, kind === 'hurt' ? card.hurt : undefined);
}

const litCards = new WeakSet<CardCommit>();

export function playGuardGlow(card?: CardCommit) {
  if (card) {
    if (cardCue(card) !== 'guard' || litCards.has(card)) return;
    litCards.add(card);
  }
  playBattleSound('guard', card?.block);
}
