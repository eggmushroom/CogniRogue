/** 音效采样只用于战斗、连招和商店专项。 */
export function sounds({ evalJs, S, waitHand, waitFor, waitReady, clickCard, clickLabel, waitAnimation }) {
  const VERDICT_RIGHT_MS = 176;
  const VERDICT_WRONG_MS = 124;
  const RETURN_CARD_MS = 116;
  const ROUTE_MS = 196;
  const PURCHASE_MS = 236;
  const RELIC_MS = 328;

  async function watchBattleSounds(card = 'base:strike') {
    await evalJs(`cog.state.hand[0] = ${JSON.stringify(card)};
      Object.assign(cog.state.enemy, { hp: 100, maxHp: 100, block: 0, mech: undefined });
      cog.state.powers = [];
    `);
    if (!await waitHand()) throw new Error('音效测试的手牌没有停稳');
    await watchSounds();
  }

  async function watchSounds() {
    await evalJs(`(() => {
      window.__battleSamples = [];
      window.__audioStarts = [];
      window.__blockWhenSoundStarted = [];
      window.__verdictSamples = [];
      const nativeStart = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        nativeStart.apply(this, args);
        if (this.buffer) {
          const ms = Math.round(this.buffer.duration * 1000);
          __battleSamples.push(ms);
          __audioStarts.push({ ms, at: args[0] ?? 0 });
          __blockWhenSoundStarted.push(cog.state.block);
          if (ms === ${VERDICT_RIGHT_MS} || ms === ${VERDICT_WRONG_MS}) {
            __verdictSamples.push({ ms, phase: cog.state.combo?.phase, at: cog.state.combo?.at });
          }
        }
      };
    })()`);
  }

  async function expectOnlyBattleSounds(...expected) {
    const samples = await S('__battleSamples');
    if (samples.join() !== expected.join()) {
      throw new Error(`预期音效 ${expected.join()}，实际 ${samples.join()}`);
    }
  }

  async function selectAudioQuizCard() {
    await clickCard(0);
    if (!await waitFor('opt')) throw new Error('音效测试的卡牌没有出题');
    await expectOnlyBattleSounds(84); // select.wav
    await evalJs('__battleSamples.length = 0; __blockWhenSoundStarted.length = 0');
  }

  async function playAudioQuizCard() {
    await selectAudioQuizCard();
    await clickLabel('opt', await S('cog.state.panel.view.answer'));
    if (!await waitReady() || !await waitHand()) throw new Error('卡牌结算未结束');
  }

  async function waitBattleSamples(...expected) {
    if (!await waitAnimation(`[${expected}].every(ms => __battleSamples.includes(ms))`, 12000)) {
      throw Error('战斗动作没有播放预期采样：' + expected.join());
    }
  }

  return {
    VERDICT_RIGHT_MS, VERDICT_WRONG_MS, RETURN_CARD_MS, ROUTE_MS,
    PURCHASE_MS, RELIC_MS, watchBattleSounds, watchSounds, expectOnlyBattleSounds, selectAudioQuizCard,
    playAudioQuizCard, waitBattleSamples
  };
}
