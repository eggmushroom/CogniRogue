// 八小节主题。每格半拍，负值留白；第二遍替换后半句，回到开头时保留尾音。
export type Score = 'archive' | 'rest' | 'battle' | 'boss';
const tempo = { archive: 74, rest: 64, battle: 100, boss: 116 };
const chords = [
  [38, 45, 53, 57], [34, 41, 50, 57], [41, 48, 52, 57], [36, 43, 52, 55],
  [38, 45, 53, 60], [31, 38, 50, 58], [34, 41, 53, 57], [33, 40, 52, 55],
];
const melody = [
  [69, -1, -1, 72, 74, -1, 76, -1], [77, -1, -1, -1, 74, -1, 69, -1],
  [-1, -1, 67, 69, 72, -1, -1, -1], [67, -1, -1, 64, 62, -1, -1, -1],
  [65, -1, 69, -1, -1, 72, 74, -1], [70, -1, -1, 69, 67, -1, -1, -1],
  [65, -1, -1, 62, 65, -1, 69, -1], [64, -1, -1, -1, -1, -1, 67, 64],
  [74, -1, -1, 72, 69, -1, 65, -1], [62, -1, -1, -1, 65, 69, 70, -1],
  [72, -1, 74, -1, -1, 69, 65, -1], [67, -1, -1, -1, 64, -1, -1, -1],
];

/** 唯一的乐谱游标；沿用游戏帧提前排音，实际起音时间由音频时钟决定。 */
export function createScore(ctx: AudioContext, output: AudioNode) {
  const mix = ctx.createGain();
  mix.gain.value = 0;
  mix.connect(output);
  const echo = ctx.createDelay();
  echo.delayTime.value = 0.29;
  const send = ctx.createGain();
  send.gain.value = 0.16;
  mix.connect(echo).connect(send).connect(output);
  let step = 0, next = 0, level = 0;

  function note(at: number, midi: number, volume: number, attack: number, duration: number,
    type: OscillatorType = 'sine', drop = 0) {
    const voice = ctx.createOscillator();
    const env = ctx.createGain();
    voice.type = type;
    const hz = 440 * 2 ** ((midi - 69) / 12);
    voice.frequency.setValueAtTime(hz, at);
    if (drop) voice.frequency.exponentialRampToValueAtTime(hz / drop, at + 0.083);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(volume, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    voice.connect(env).connect(mix);
    voice.onended = () => { voice.disconnect(); env.disconnect(); };
    voice.start(at);
    voice.stop(at + duration + 0.01);
  }

  function play(theme: Score, index: number, at: number, unit: number) {
    const bar = Math.floor(index / 8), beat = index % 8;
    const combat = theme === 'battle' || theme === 'boss';
    const boss = theme === 'boss';
    const chord = chords[bar % 8];
    const root = chord[0];
    const tune = melody[bar < 8 ? bar : bar - 4][beat];
    if (!beat) {
      // 持续音垫与低音分开起音，给纸张和落印声留出中高频。
      note(at, root, 0.17, 0.045, unit * 9, 'triangle');
      for (const n of chord.slice(2)) note(at, n, 0.07, unit * 1.7, unit * 11);
    }
    if (beat % 2 === 1 && (combat || beat === 3 || beat === 7)) {
      const pitch = chord[[1, 2, 1, 3][beat >> 1]] + (combat ? 0 : 12);
      note(at, pitch, 0.064, 0.008, unit * 2.7, 'triangle');
    }
    if (tune > 0 && (theme !== 'rest' || beat % 2 === 0)) {
      const pitch = tune - (boss ? 12 : 0);
      note(at, pitch, combat ? 0.09 : 0.112, 0.012, unit * 4.5);
      note(at, pitch + 12, 0.026, 0.005, unit * 1.1, 'triangle');
    }
    if (!combat) return;
    if (beat === 0 || beat === 4 || (boss && (beat === 3 || beat === 6))) {
      note(at, 52, boss ? 0.21 : 0.165, 0.003, 0.28, 'sine', 3);
      if (beat) note(at, root + (beat === 4 ? 7 : 0), 0.104, 0.009, unit * 2, 'triangle');
    }
    if (beat === 2 || beat === 6) note(at, 74, 0.052, 0.002, 0.102, 'triangle', 1.6);
  }

  return (theme: Score, target: number) => {
    const now = ctx.currentTime;
    if (target !== level) {
      level = target;
      mix.gain.setTargetAtTime(level, now, level === 0 ? 0.025 : 0.16);
    }
    if (!target || ctx.state !== 'running') return;
    // 切场延续当前和弦的拍位，下一拍改用新配器。
    const unit = 30 / tempo[theme];
    if (next < now) next = now + 0.015;
    while (next < now + 0.18) {
      play(theme, step, next, unit);
      step = (step + 1) % 128;
      next += unit;
    }
  };
}
