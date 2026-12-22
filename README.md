# CogniRogue

[![正式版本](https://img.shields.io/github/v/release/eggmushroom/CogniRogue)](https://github.com/eggmushroom/CogniRogue/releases/latest)
[![主分支构建与测试](https://github.com/eggmushroom/CogniRogue/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/eggmushroom/CogniRogue/actions/workflows/verify.yml)
[![MIT 许可证](https://img.shields.io/github/license/eggmushroom/CogniRogue)](LICENSE)

**一款用答题驱动战斗的单机 Roguelike 卡牌游戏。** 先排好出牌顺序，再逐张答题。答对的牌才会生效，先防守还是先攻击由你决定。

**[下载离线版 CogniRogue.html](https://github.com/eggmushroom/CogniRogue/releases/latest/download/CogniRogue.html)** · [快速启动](#快速启动) · [玩家指南](docs/player-guide.md) · [更新日志](CHANGELOG.md)

| 选牌：先选护板，再选冲拳 | 答题：答对这道题，护板才会生效 |
| :---: | :---: |
| ![战斗中依次选中展开护板和活塞冲拳，等待答题出牌](docs/images/combo.webp) | ![第一题要求选出英文单词 continue 的中文意思，对应展开护板](docs/images/quiz.webp) |

**[观看实机演示（37 秒 · MP4）](docs/media/cognirogue-gameplay.mp4)** · 看一次三张牌的连招：第二题答错后，第一张和第三张牌如何结算？

## 快速启动

**Windows x64 免安装完整版**：如果发布页提供 `CogniRogue-Windows-x64.zip`，请完整解压，双击 `CogniRogue.exe`，保留同级 DLL 和 `resources` 文件夹。需要 WebView2 Runtime 和 Visual C++ v14 x64 运行库。关闭游戏窗口即可退出。

**想先玩一局？** 下载上方的 `CogniRogue.html`，直接用浏览器打开，选择「开始游戏 → 学习」。内置英语题库有 5 个主题、400 道题。下载后可离线游玩，无需安装或配置模型。若直链无法下载，可在[正式发布页](https://github.com/eggmushroom/CogniRogue/releases/latest)的 **Assets** 中找到同名文件。

**想用自己的教材？** 运行源码版。它包含离线版的玩法，还能管理题库、导入 PDF、Markdown 或纯文本，按章节生成练习。只有模型分章、出题和审核等功能需要配置模型。

### 运行源码版

从[发布页](https://github.com/eggmushroom/CogniRogue/releases/latest)下载并解压 **Source code (zip)**，或用 Git 获取 `main` 分支：

```sh
git clone https://github.com/eggmushroom/CogniRogue.git
cd CogniRogue
```

在仓库根目录按平台启动，首次运行需要联网安装依赖。

| 平台 | 准备与启动 |
| --- | --- |
| Windows x64 | 双击 `Start-CogniRogue.cmd`，或在 PowerShell 运行 `.\Start-CogniRogue.cmd`。启动脚本会按需下载工具。 |
| macOS / Linux | 安装 Node.js 22+ 和 uv，然后运行 `npm start`。 |

Windows 完整版使用应用内 WebView2 窗口，不需要启动 Chrome/Edge；需安装 WebView2 Runtime。Windows、macOS 和 Linux 的源码版均使用本机 Chrome、Edge 或 Chromium。关闭窗口会停止本地服务。旧浏览器进度不会自动迁移，详见[手动启动与存档](docs/player-guide.md#手动启动与存档)。

## 选择玩法

- **学习**：沿着五幕、共 75 层的地图逐章推进。战斗中穿插错题，沿途可以收集卡牌和宝物、在营地调整牌组。
- **复习**：选几个主题走一条短路线，优先练习还没掌握的错题。
- **测试**：自选主题和牌组，连续挑战敌人，直到主动结束或阵亡。每道题只计第一次作答。

想核对刚才的答案，点击战斗顶栏的「本局已答」。回到首页后，可以在「答题记录」中按局复盘。

## 用自己的资料出题

在源码版中，打开「设置 → 全局模型」测试连接并保存，再到「题库 → 从文档建题库」上传资料。确认章节、勾选主题后，点击「生成所选主题」。PDF 可按章或节划分，并在出题前校正页码。

> **数据与费用**：文档保存在本机。使用模型功能时，所需的原文和相关作答反馈会发送到你配置的接口，服务商可能收费。只玩内置题库不需要模型。

[导入教材与校正页码](docs/player-guide.md#用自己的资料出题) · [抽题、复练与自动补题](docs/learning-loop.md)

## 开发与贡献

前端使用 TypeScript 和 Canvas，本地服务使用 Python 和 FastAPI。准备好 Node.js 22+ 和 uv 后，在仓库根目录运行：

```sh
npm ci
npm run dev
```

开发页面默认位于 `http://127.0.0.1:5178/`，API 使用端口 `7778`，数据单独保存在 `.cache/development/`。按 `Ctrl+C` 停止开发服务。

- [开发者与 Agent 指南](docs/development-guide.md) · [测试与构建](tests/README.md) · [战斗渲染](docs/battle-rendering.md) · [本地启动与就绪检查](AGENTS.md)
- 欢迎通过 [Issues](https://github.com/eggmushroom/CogniRogue/issues) 反馈问题。请附上版本、系统、运行方式和复现步骤，勿上传密钥、私人文档或未经检查的任务日志。
- 提交改动前运行 `npm test`。涉及界面或交互时，再运行 `npm run smoke` 验证玩家流程。

## 许可与素材

项目代码采用 [MIT 许可证](LICENSE)。[内置英语题库](packs/words.md)由[词表脚本](tools/words.mjs)生成。其他语料和音效的来源及许可分别见[语料说明](data/sources/SOURCES.md)和[音效说明](assets/sfx/SOURCES.md)。
