# 游戏音效来源

除项目原创合成音效外，本目录的音效来自 OpenGameArt 上的 **CC0 1.0** 素材包。CC0 素材不受项目代码的 MIT 许可证约束。

- Kenney · [50 RPG Sound Effects](https://opengameart.org/content/50-rpg-sound-effects)、[54 Casino Sound Effects](https://opengameart.org/content/54-casino-sound-effects-cards-dice-chips)
- [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

| 游戏素材 | 原始文件 | 用途 |
| --- | --- | --- |
| `lightning.wav`、`laser.wav`、`volley.wav`、`data.wav`、`matrix.wav` | 项目原创合成 | 放电、热束、短促连射、数据下落和矩阵聚合 |
| `thrust.wav`、`rush.wav` | 项目原创合成 | 活塞弹射、纸面扫风，按双方动作和段数调速 |
| `gain.wav`、`grow.wav` | 项目原创合成 | 玩家蓄势与敌方强化，高低音区呼应 |
| `page.wav`、`jam.wav`、`watch.wav` | 项目原创合成 | 翻页、塞牌、观察 |
| `hurt.wav` | 项目原创合成 | 双方扣血时的短促接触和下沉冲击 |
| `block.wav` | 项目原创合成 | 盾面受力的木质敲击与短共振 |
| `select.wav` | `card-fan-1.ogg` | 成功拿起选定的一张牌，轻而短；不用于悬停 |
| `draw.wav` | `cards-pack-take-out-1.ogg` + `card-slide-6.ogg` | 每批抽牌开始：先是牌边松动，再是卡纸滑出 |
| `play.wav` | `card-place-1.ogg` | 一张牌成功打出 |
| `discard.wav` | `card-place-4.ogg` + `card-place-3.ogg` | 回合末弃牌落堆：牌叠的闷落与纸边收尾，每批一次 |
| `guard.wav` | 项目原创合成 | 盾面展开时的气流、上扬和弦与合拢声 |
| `shatter.wav` | 项目原创合成 | 破盾时的低频冲击与碎片短音 |
| `heal.wav` | 项目原创合成 | 双方实际回血 |
| `verdict-right.wav` | 项目原创合成 | 对勾盖章：两下轻柔上扬的木质音 |
| `verdict-wrong.wav` | 项目原创合成 | 错叉盖章：一下短而低的闷声 |
| `victory.wav`、`defeat.wav` | 项目原创合成 | 上行终止与下行收束 |
| `return-card.wav` | 项目原创合成 | 从连招队列撤回手牌：很轻的卡纸滑动声 |
| `route.wav` | 项目原创合成 | 进入可前往的地图节点：短促的纸面落印 |
| `purchase.wav` | 项目原创合成 | 交易成功：柔和短金币声，卡牌与宝物共用 |
| `relic.wav` | 项目原创合成 | 获得掉落宝物：柔和两音，必要时等待胜利声结束 |

这些片段均为 32 kHz / 16-bit mono WAV，以便嵌入离线 HTML。原创片段可在仓库根目录执行 `python tools/synth-battle-sfx.py` 重新生成，无需下载素材。

背景音乐由 `src/gfx/score.ts` 内的原创旋律与和弦实时合成，场景切换时共用拍位，不依赖网络或外部音源。
