# 测试与验收

[返回首页](../README.md) · [浏览器验收](#浏览器验收) · [PDF 目录评测](pdf_toc/README.md)

准备 Node.js 22+ 和 uv，在仓库根目录运行 `npm ci`。日常改动先跑相关场景，提交前跑规则检查和用户流程，不需要预先启动游戏。

规则分组及运行入口在 `tests/rules/`，卡牌、成长和学习专项检查在 `tests/checks/`，浏览器场景及运行入口在 `tests/browser/`。请从仓库根目录运行下列命令。

## 常用命令

| 命令 | 验证范围 |
| --- | --- |
| `npm test` | 与 `npm run verify` 相同：类型、模块依赖与不变量、Python、卡表、机制清点、文档、生成器以及游戏规则。不启动浏览器或请求模型。 |
| `npm run test:python` | 发现 `server` 和 `tests/pdf_toc` 下的 Python 测试，含目录评测工具本身。真实教材集通过 `COG_TOC_SAMPLES` 单独提供，未配置时对应测试跳过。 |
| `npm run stage` / `npm run stage -- save study` | 按规则组运行全部或指定测试。`npm run stage -- --list` 列出所有组。 |
| `npm run smoke` | 从首页开始的五条用户流程，Linux CI 也运行。 |
| `npm run smoke -- --list` | 列出用户流程和专项场景，不启动服务。 |
| `npm run smoke -- pdf model` | 只跑指定场景，可混选用户流程与专项。 |
| `npm run test:browser` | 所有用户流程和专项回归，逐个运行；一个场景失败不阻止后续场景。 |
| `npm run jobcheck` | 本地服务与任务执行器集成，独立于浏览器。 |
| `npm run reviewcheck` | **可选联网评测**，使用 `GEN_*` 配置的真实模型，可能产生费用。不在默认检查中。 |
| `npm run start:check` / `npm run build` | 源码启动自检 / 运行 verify 并构建。构建结果为 `dist/index.html`，由本地服务提供。 |
| `npm run docs` | 检查仓库首页 README 中引用的本地文件是否存在，不检查锚点或外部网址。 |
| `npm run build:offline` | 生成 `dist-offline/index.html`，直接用浏览器打开，不连接本地服务。此命令不会运行 `verify`。 |
| `npm run package:windows` / `npm run packagecheck:windows` | 在 Windows 构建并验证本地应用包。公开发布的离线附件是 HTML 文件。 |

## 浏览器验收

需要本机已安装 Chrome 或 Edge，必要时将 `CHROME_PATH` 指向浏览器可执行文件。Playwright Core 不下载浏览器。每个场景都有独立浏览器上下文和临时本地服务数据目录；失败截图位于 `output/browser/<场景>.png`。先用单场景命令复现，不要依赖上一个场景准备的数据。

- `browse`：打开玩法说明，退出设置，进入内置题库，查看题目解析并逐级返回。
- `study`：开局后刷新、续玩、打牌、答题、从首页查看作答详情。
- `practice`：按主题开始复习，进入答题并离开，继续该局。
- `model`：输入密钥、获取列表、选择模型、处理服务暂不可用、重试、保存并刷新验证。只有外部提供商由本机 HTTP 服务模拟，使用虚构密钥。
- `pdf`：用文件选择器上传带真实书签的临时教材，切分层级、调整页码、选章、保存、删除。校验不会提前全文转换或出题。

## 在哪一层补测试

1. **用户能否完成任务**：在 [journeys.mjs](browser/journeys.mjs) 添加用户流程。使用浏览器鼠标、键盘、表单和文件选择器，等待下一项可见结果。Canvas 没有普通 DOM 按钮，[player.mjs](browser/player.mjs) 只读取当前命中区域和绘制文字。不要写游戏状态、从答案对象读标准答案、使用调试跳转或用固定延时猜测完成时机。
2. **特殊状态下是否正确渲染或交互**：在 [regression](browser/regression/) 增加独立的 `.mjs` 模块，默认导出一个异步函数。这里可以使用开发探针构造罕见局面、检查动画帧、模拟长任务失败或旧存档。只有专项使用 [regression.mjs](browser/regression.mjs)；等按钮可用、动画结束或画布重绘，不靠固定延时。
3. **规则和数据是否正确**：把组合、边界和异常放在对应规则测试或 Python `test_*.py`，不要在浏览器里穷举。[规则测试](rules/) 中的 `*.test.ts` 自动按组发现，[fixture.ts](rules/fixture.ts) 负责题库和通用战斗准备。纯文案检查放在 `copy.test.ts`。抽题、掌握度、补题和成长有各自的 `*check.ts`，`tools/gen/selftest.ts` 管生成器。`npm run coverage` 只做机制引用清点，不是运行时覆盖率。PDF 人工基准的维护方式见 [目录评测](pdf_toc/README.md)。
