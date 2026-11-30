# CogniRogue

一款单机 Roguelike 卡牌学习游戏。先按战术顺序选牌，再集中答题；答对的牌按顺序生效。自带英语题库，启动后即可玩，不用配置模型。

每局结算时，作答、答对和推进楼层都会累积经验。成长共五级，每级解锁三张联动卡牌，加入后续牌局的奖励池，不改变起手牌。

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

[MIT 许可证](LICENSE) · [题库语料](data/sources/SOURCES.md) · [音效素材](assets/sfx/SOURCES.md)
