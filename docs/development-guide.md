# 开发者与 Agent 指南

[返回首页](../README.md) · [Agent 操作约定](../AGENTS.md) · [测试与验收](../tests/README.md) · [战斗渲染](battle-rendering.md) · [抽题与补题](learning-loop.md)

本文面向维护源码的开发者和代码 Agent，说明从哪里读、如何改、怎样验证。玩家启动与使用说明见[玩家指南](player-guide.md)。命令默认从仓库根目录运行；涉及数据或存档的实验请使用隔离目录。

## 仓库地图

| 路径 | 职责 | 常见入口 |
| --- | --- | --- |
| `src/main.ts` | 浏览器组合根、启动、帧循环与场景调用 | 游戏启动、全局帧循环 |
| `src/core/model` | 类型、数值与效果数据、平衡和学习规则 | 领域数据或规则定义 |
| `src/core/infra` | 全局状态、持久化、事件、调度器与写入通道 | 状态、存档、时钟、资源写入 |
| `src/core/cards` | 卡牌定义、注册表、套牌和协同关系 | 加卡、改卡牌数据 |
| `src/core/library` | 题目、题库、抽题、学习状态和远端同步 | 题库/抽题/作答流程 |
| `src/core/map`, `combat`, `journey` | 地图生成、战斗计划与结算、旅程/奖励/存档 | 游戏流程与规则改动 |
| `src/scenes`, `src/gfx`, `src/input.ts` | 场景交互、Canvas 绘制、输入和音效 | UI、动画、交互改动 |
| `server/app.py` | FastAPI 应用组合根和路由装配 | API 路由注册、应用创建 |
| `server/*.py` | API、存储、文档/PDF、模型设置、生成任务与生命周期 | 本地服务行为 |
| `tools/gen/`, `tools/runpool.ts` | 随完整发行包运行的出题、分章与审核程序 | `npm run service:build` |
| `tools/pdf*.py` | 发行包内的 PDF 解析与页码处理 | `tests/pdf_toc/` |
| `packaging/windows/` | EXE 窗口、服务引导和兼容入口 | `Launcher.cs`、`launcher.py` |
| `tools/` 其余文件 | 启动、构建、测试、素材生成与打包 | 验收脚本或开发辅助 |
| `tests/`, `server/test_*.py` | 规则、浏览器旅程、服务与 PDF 目录测试 | 回归测试 |

## 架构与依赖边界

### 前端

`src/main.ts` 是组合根：初始化 Canvas、题库和存档，推进帧循环，并调用场景层。`core` 保存规则和状态，不应依赖表现层；`scenes`/`gfx` 负责读取规则结果并呈现交互与动画。

`src/core` 的包依赖顺序由左向右递增：

```text
model → infra → cards → library → map → combat → journey
```

**右侧包只能依赖左侧包**，不能反向导入；`core` 也不能导入 `scenes`、`gfx`、`input`、`main` 或 `dev`。新增 `src` 子目录或核心包时，同时检查并登记 `tools/deps.mjs` 的归属规则。执行 `npm test -- check` 会运行这项依赖检查。

状态和时间相关约束由 `tools/invariants.mjs` 守护。改状态前先找现有所有者/写入入口，不要在场景里绕开 `src/core/infra/write.ts` 直接改玩家资源；新增延迟动作要考虑场景、回合或连招切换后是否仍应执行。战斗结算由 core 生成计划并提交状态，表现层消费事件绘制反馈；避免另建一套 UI 侧规则或事后补播结算。详细战斗时序见[战斗渲染与回归测试](battle-rendering.md)。

### 出牌与答题

每局用 `G.cardPlay` 选择出牌方式。新局和旧断点默认走 `quiz`。内部入口 `startGameOnlyRun()` 用 `direct` 启动无题库的五幕地图，暂不接入首页、断点和跨局经验。学习局在常规题全部通过后也能直接结算剩余牌，但该局仍为 `quiz`，之后有新题或复习到期时可继续提问。

- `combat/play.ts` 处理选牌和提交，战斗界面通过 `playRequirement()` 读取当前出牌条件。不要用题库为空推断纯游戏模式。
- `combat/questions.ts` 和 `combat/answer.ts` 负责取题、题面、判定和学习记账。只有提交真实答案才产生学习记录。
- `combat/combo.ts` 执行有序连招。直接发动的牌与答对的牌共用牌效和弃牌流程，直接发动不会触发答题宝物。卡牌数值和战斗动画仍由同一份结算计划驱动。
- 纯游戏局忽略答题体力，开放完整奖励卡池，保留同名牌上限。新增依赖答题的宝物时在 `model/power-data.ts` 标记 `quizOnly: true`，商店和掉落都会排除它。敌人的错答反应和答题加伤分别挂在 `onMiss` 和 `quizAttackBonus`，纯游戏开战时会移除相应机制，保留原始行动表。

运行 `npm test -- stage direct questions study combo` 检查无题库开战、学习续档和连招中途免答。运行 `npm run smoke -- direct` 检查浏览器内的免答出牌。

### 前端与本地服务

安装 Node.js 22+ 和 uv，在仓库根目录运行 `npm ci`，再运行 `npm run dev`。首次运行由 uv 按 `uv.lock` 准备 Python 环境。`tools/dev.mjs` 启动 Vite（默认 `127.0.0.1:5178`）和 FastAPI（默认 `127.0.0.1:7778`），浏览器只打开 Vite 地址。`/api` 代理保留 Host，`server/desktop.py` 负责来源检查和单实例锁。按 `Ctrl+C` 同时关闭两个进程。

开发数据默认在 `.cache/development/`。并行调试时同时指定不同的 `WEB_PORT`、`API_PORT` 和 `COG_SOURCE_DATA`。旧源码启动器的 `data/service/` 和独立浏览器配置不会自动迁移。需要旧进度时保留原版本、原数据和浏览器配置，不要直接以开发环境覆盖。不要提交个人文档、密钥或运行数据。

桌面版使用 `dist/index.html` 和同一套本地 API，`server/app.py` 注册路由，`server/web.py` 提供页面。离线版单独构建到 `dist-offline/index.html`，只使用内置题库。浏览器侧题库和任务管理在 `src/core/library`，服务端路径在 `server/runtime.py`。

## 常用工作流

1. 先确认需求属于规则、表现、题库、服务端还是打包；从上表入口沿 import/调用链追踪，不要先做跨层重构。
2. 阅读该模块现有测试和相邻实现；规则改动优先补规则测试，服务端改动补 Python 测试，用户可见流程改动补/更新 smoke 场景。
3. 做最小改动，保持数据所有权和依赖方向；若规则或用户行为变化，同步更新对应开发文档/玩家文档及 `CHANGELOG.md`（发布版本变更时）。
4. 先跑与改动直接相关的检查，再按风险扩大验证；提交前检查 `git diff` 和 `git status`，确认没有生成物、个人数据或密钥。

不要为“看起来更整齐”而顺手重排大量文件或改写无关模块。先说明关键假设；发现架构约束与需求冲突时，先定位不变量及其测试，再选择改法。

## 验证选择

| 改动 | 最小相关验证 | 扩大验证 |
| --- | --- | --- |
| README 本地链接 | `npm run docs` | — |
| TypeScript 规则/架构 | `npm test -- check` | `npm test` |
| 卡牌定义/卡牌数据 | `npm test -- cards` | `npm test` |
| 战斗、学习或成长规则 | 对应 `stage` 组 / `npm test -- stage --list` | `npm test` |
| Python API、文档或任务 | `npm test -- python` | `npm test -- jobs`；需要时再跑 `npm test` |
| 用户交互或浏览器流程 | `npm run smoke -- <场景>` | `npm run smoke` 或 `npm run smoke -- --all` |
| 开发服务与 Vite 代理 | `npm run dev:check` | `npm run build` |
| 桌面包前端构建 | `npm run build` | CI 还会跑 `npm test -- jobs` 和 Linux 用户流程 |
| 离线单文件构建 | `npm run build:offline` | 需要时手动打开构建产物验收；该命令不跑完整检查 |

`npm test` 覆盖类型、架构、Python、规则与生成器检查，不启动浏览器或请求真实模型。`npm test -- --list` 列出测试组。完整说明见[测试与验收](../tests/README.md)。

### 可选工具

`npm run tool -- --list` 列出辅助工具。`npm run tool -- sim --runs=800` 运行平衡模拟。`plan`、`gen` 分别用于分章和出题。`words` 会重写内置词表，`sources` 会下载和提取语料。`reviewcheck` 会调用真实模型并可能产生费用，仅在明确需要且配置已确认时运行。以上工具均不随开发服务自动执行。

### Windows 发行包

执行 `npm run package:windows`，随后运行 `npm run packagecheck:windows` 和 `npm run windowcheck:windows`。后者需要交互式桌面和 WebView2 Runtime。首次打包从 NuGet 下载锁定版本的 Microsoft.Web.WebView2，校验 SHA-256 后缓存至 `.cache/windows-package/`。离线打包时可提前在该目录放入同名 nupkg。更新 SDK 时同步核对 `tools/package_windows.py` 中的版本、摘要、程序集路径及许可文件。

## Agent 安全边界

- 仅在用户要求的范围内读写；启动或调试服务时优先使用独立数据目录，不覆盖已有 `data/service` 或存档。
- 不删除 `.venv`、缓存或用户数据来“修复”依赖；先报告具体失败，再按 `AGENTS.md` 的故障处理说明。
- 不读取、打印或提交模型密钥、私人教材及生成任务原文；测试报告只保留诊断所需的脱敏信息。
- 不因测试慢/挂起就直接判通过。记录运行命令、最后阶段和实际退出状态；未完成的验证明确标注。
