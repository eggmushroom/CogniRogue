export default async function ({
  URL_, evalJs, boot, step, nextFrames, waitFor, S
}) {
  await step('血条只播放本场掉血残影，地图扣血进战斗时直接显示当前血量', async () => {
    await boot(URL_ + '?dev=battle');
    if (!await waitFor('endturn')) throw Error('战斗未就绪');
    await evalJs(`(async () => {
      const ctx = document.querySelector('#game').getContext('2d');
      const { heroX, hud: { hpTop, hpY } } = cog.battleLayout();
      const fillRect = ctx.fillRect;
      window.hpTrailPaints = 0;
      ctx.fillRect = function (x, y, w, h) {
        if (x > heroX && x < 800 && y === hpTop && h === 2 * (hpY - hpTop) && w > 0
          && this.fillStyle.startsWith('rgba(')) window.hpTrailPaints++;
        return fillRect.call(this, x, y, w, h);
      };
      cog.state.hp -= 4;
    })()`);
    await nextFrames(6);
    if (!await S('window.hpTrailPaints > 0')) throw Error('战斗内扣血没有播放残影');
    await S('Object.assign(cog.state, { screen: "map", enemy: null, panel: { k: "none" } })');
    await nextFrames(12);
    await evalJs(`(async () => {
      const { startBattle } = await import('/src/core/combat/play.ts');
      const G = cog.state;
      const node = G.map.flat().find((n) => n.type === 'fight');
      G.hp -= 8;
      window.hpTrailPaints = 0;
      startBattle(node);
    })()`);
    if (!await waitFor('endturn') || !await S('window.hpTrailPaints === 0')) throw Error('新战斗沿用了上场血条残影');
  });
}
