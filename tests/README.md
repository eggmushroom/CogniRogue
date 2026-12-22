# 测试与验收

[返回首页](../README.md) · [浏览器验收](#浏览器验收) · [PDF 目录评测](pdf_toc/README.md)

准备 Node.js 22+ 和 uv，在仓库根目录运行 `npm ci`。日常改动先跑相关场景，提交前跑规则检查和用户流程，不需要预先启动游戏。

规则分组及运行入口在 `tests/rules/`，卡牌、成长和学习专项检查在 `tests/checks/`，浏览器场景及运行入口在 `tests/browser/`。请从仓库根目录运行下列命令。

## 常用命令

| 命令 | 验证范围 |
| --- | --- |
| `npm test` | 类型、架构、Python、卡牌、文档、生成器、学习成长和全部规则。不打开浏览器或请求真实模型。 |
| `npm test -- --list` | 列出默认测试组和单独运行的集成测试。 |
| `npm test -- cards drawcheck` | 只跑指定专项检查，可组合多组。 |
| `npm test -- python` | 运行 `server` 和 `tests/pdf_toc` 下的测试。未配置 `COG_TOC_SAMPLES` 时跳过外部教材样本。 |
| `npm test -- stage` / `npm test -- stage save study` | 运行全部或指定规则组。用 `npm test -- stage --list` 查看组名。 |
| `npm test -- jobs` | 用本地模拟网关检查真实任务执行器、失败恢复、补题和审核。 |
| `npm run dev:check` | 用独立目录和空闲端口验证开发页面、API 代理、内置题库、来源、数据锁和端口冲突。 |
| `npm run smoke` | 从首页开始的五条用户流程，Linux CI 也运行。 |
| `npm run smoke -- --list` / `npm run smoke -- pdf model` | 列出场景或运行指定场景。 |
| `npm run smoke -- --all` | 依次跑全部用户流程和专项回归。 |
| `npm run docs` | 检查 README 本地文件链接，不检查锚点或外部网址。 |
| `npm run build` / `npm run build:offline` | 前者先运行 `npm test` 再构建桌面包页面。后者只生成离线 HTML。 |
| `npm run package:windows` | 构建完整版 ZIP。用 `npm run packagecheck:windows` 验证包内容和服务，再用 `npm run windowcheck:windows` 验证真实窗口。 |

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
3. **规则和数据是否正确**：把组合、边界和异常放在对应规则测试或 Python `test_*.py`，不要在浏览器里穷举。[规则测试](rules/) 中的 `*.test.ts` 自动按组发现，[fixture.ts](rules/fixture.ts) 负责题库和通用战斗准备。纯文案检查放在 `copy.test.ts`。抽题、掌握度、补题和成长有各自的 `*check.ts`，`tools/gen/selftest.ts` 管生成器。`npm test -- coverage` 只做机制引用清点，不是运行时覆盖率。PDF 人工基准的维护方式见 [目录评测](pdf_toc/README.md)。
