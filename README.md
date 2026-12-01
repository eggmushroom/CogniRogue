# CogniRogue

一款单机 Roguelike 卡牌学习游戏。先按战术顺序选牌，再集中答题；答对的牌按顺序生效。自带英语题库，启动后即可玩，不用配置模型。

## 玩法

- **学习**：固定五幕 100 层，使用整份题库，按章节推进。先抽从未作答的题，再轮换未掌握的题；累计作答至少 3 次且答对多于答错，才从学习抽题中移除。
- **复习**：自选主题走短路线，优先练未掌握的错题。
- **测试**：自选主题和牌组，击败敌人后直接换敌，可主动结束或在阵亡时结算。每题只计首次作答；题池轮完后仍可继续挑战。

每回合有 5 点体力，答错扣 1 点，耗尽后剩余牌不生效。一组题全部判定后，答对的牌才按玩家选牌顺序执行；即使手牌打空，也要手动结束回合。

学习和复习使用基础牌组开局，联动牌可从战后奖励、事件、商店和部分宝物获得。宝物不进牌组；金币可用来购买卡牌和宝物。答题经验按场战斗结算，成长共五级，每级解锁三张卡进入可获得的牌池。

## 快速启动

**Windows x64**：克隆后双击 `Start-CogniRogue.cmd`，或在 PowerShell 执行：

```powershell
git clone https://github.com/eggmushroom/CogniRogue.git
cd CogniRogue
.\Start-CogniRogue.cmd
```

**macOS / Linux**：安装 Node.js 22+ 和 uv，克隆后运行 `npm start`。源码版首次启动需要联网安装依赖，启动后默认打开 `http://127.0.0.1:7777/`。

**只想离线试玩？** 在 [GitHub Releases](https://github.com/eggmushroom/CogniRogue/releases) 下载单文件 HTML，用浏览器打开即可玩内置题库，无需克隆仓库。

## 可选：用自己的资料学习

源码版可导入题库，也可从 PDF 文字层 / Markdown 生成章节题库。在「设置 → 出题模型」配置接口后可使用出题功能；再次生成同一主题时，会参考历史作答，优先为薄弱知识点出变式题。[学习闭环与复现步骤](docs/learning-loop.md)

[MIT 许可证](LICENSE) · [战斗渲染与回归测试](docs/battle-rendering.md) · [题库语料](data/sources/SOURCES.md) · [音效素材](assets/sfx/SOURCES.md)
