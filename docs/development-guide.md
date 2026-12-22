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

**右侧包只能依赖左侧包**，不能反向导入；`core` 也不能导入 `scenes`、`gfx`、`input`、`main` 或 `dev`。新增 `src` 子目录或核心包时，同时检查并登记 `tools/deps.mjs` 的归属规则。执行 `npm run check` 会运行这项依赖检查。

状态和时间相关约束由 `tools/invariants.mjs` 守护。改状态前先找现有所有者/写入入口，不要在场景里绕开 `src/core/infra/write.ts` 直接改玩家资源；新增延迟动作要考虑场景、回合或连招切换后是否仍应执行。战斗结算由 core 生成计划并提交状态，表现层消费事件绘制反馈；避免另建一套 UI 侧规则或事后补播结算。详细战斗时序见[战斗渲染与回归测试](battle-rendering.md)。

### 前端与本地服务

生产源码版由 Vite 构建成 `dist/index.html`，本地 FastAPI 服务从 `server/app.py` 注册 API，并由 `server/web.py` 提供页面回退。开发模式由 `tools/dev.mjs` 同时启动 Vite 与独立本地 API：默认页面 `127.0.0.1:5178`、API `127.0.0.1:7778`，Vite 将 `/api` 代理到 API。

浏览器侧题库/文档/任务逻辑在 `src/core/library`；服务端路由按功能拆分在 `server`。服务端运行路径集中在 `server/runtime.py`：源码服务默认把用户数据放在 `data/service`，开发模式默认用 `.cache/development`。不要把个人文档、模型配置或运行数据写入源码、测试夹具或构建提交中。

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
| TypeScript 规则/架构 | `npm run check` | `npm test` |
| 卡牌定义/卡牌数据 | `npm run cards` | `npm test` |
| 战斗、学习或成长规则 | 对应 `stage` 组 / `npm run stage -- --list` | `npm test` |
| Python API、文档或任务 | `npm run test:python` | `npm run jobcheck`；需要时再跑 `npm test` |
| 用户交互或浏览器流程 | `npm run smoke -- <场景>` | `npm run smoke` 或 `npm run test:browser` |
| 本地启动器 | `npm run start:check` | `npm run build` |
| 源码版完整发布构建 | `npm run build` | CI 还会跑 `jobcheck` 和 Linux 用户流程 |
| 离线单文件构建 | `npm run build:offline` | 需要时手动打开构建产物验收；该命令不跑完整检查 |

`npm test` 等价于项目的 `npm run verify`，覆盖类型/架构、Python、规则与生成器检查，但不等同于完整浏览器验收，也不请求真实模型。联网模型评测 `npm run reviewcheck` 可能产生费用，除非任务明确要求且配置已确认，不要运行。

### Windows 发行包

执行 `npm run package:windows`，随后运行 `npm run packagecheck:windows` 和 `npm run windowcheck:windows`。后者需要交互式桌面和 WebView2 Runtime。首次打包从 NuGet 下载锁定版本的 Microsoft.Web.WebView2，校验 SHA-256 后缓存至 `.cache/windows-package/`。离线打包时可提前在该目录放入同名 nupkg。更新 SDK 时同步核对 `tools/package_windows.py` 中的版本、摘要、程序集路径及许可文件。

## Agent 安全边界

- 仅在用户要求的范围内读写；启动或调试服务时优先使用独立数据目录，不覆盖已有 `data/service` 或存档。
- 不删除 `.venv`、缓存或用户数据来“修复”依赖；先报告具体失败，再按 `AGENTS.md` 的故障处理说明。
- 不读取、打印或提交模型密钥、私人教材及生成任务原文；测试报告只保留诊断所需的脱敏信息。
- 不因测试慢/挂起就直接判通过。记录运行命令、最后阶段和实际退出状态；未完成的验证明确标注。
