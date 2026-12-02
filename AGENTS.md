# CogniRogue Agent Guide

CogniRogue 是单机卡牌学习游戏。源码版由 TypeScript/Canvas 前端和 Python 本地服务组成；内置英语题库不需要模型配置。以下命令在仓库根目录执行。

## 本地启动

Windows x64（PowerShell）：

```powershell
.\Start-CogniRogue.cmd --no-browser
```

macOS / Linux（需要 Node.js 22+ 和 uv）：

```sh
npm start -- --no-browser
```

首次启动需要联网安装依赖。用独立的持久终端运行，等待 `CogniRogue: http://127.0.0.1:7777/` 或同样格式的实际地址。服务要保持运行，不能等进程退出再验证；试玩结束后可在该终端按 `Ctrl+C` 停止。

## 就绪检查

从启动日志取地址，对同一服务执行以下检查。下面使用默认端口；Windows PowerShell 用 `curl.exe` 代替 `curl`。

```sh
curl -fsS http://127.0.0.1:7777/api/health
curl -fsS http://127.0.0.1:7777/api/banks
```

1. `/api/health` 返回 HTTP 200，且 `apiVersion` 为 `1`。
2. `/api/banks` 返回 HTTP 200，且列表中存在 `id` 为 `words` 的题库。
3. 两项都通过后打开启动地址，告诉用户从「开始游戏」进入。没有浏览器工具时返回地址。未通过时报告失败项和实际错误。

## 故障处理

- **端口占用**：在启动终端改用空闲端口，例如 PowerShell 先运行 `$env:PORT = '7778'`；macOS / Linux 运行 `PORT=7778 npm start -- --no-browser`。按新地址检查，不停止无关进程。
- **Windows 卡在 pip 安装**：取消本次启动，在新 PowerShell 设置 `$env:PIP_NO_CACHE_DIR = '1'`、`$env:PIP_DEFAULT_TIMEOUT = '12'` 和 `$env:PIP_RETRIES = '1'`，然后重试一次原启动命令。不要清理系统缓存或删除 `.venv`。
- **仍未启动**：给出失败阶段和日志，提供 [README 的离线试玩入口](README.md#快速启动)。仅启动游戏时，不修改源码、模型设置或已有存档，不要求提供模型密钥。

## 改动验证

| 改动范围 | 命令 |
| --- | --- |
| README 链接 | `npm run docs` |
| 源码启动脚本 | `npm run start:check`（独立数据目录，不打开浏览器） |
| 游戏逻辑与源码版构建 | `npm run build`（运行完整检查后生成 `dist/index.html`，供本地服务使用） |
| Release 离线 HTML | `npm run build:offline`（生成 `dist-offline/index.html`，不执行完整检查；直接用浏览器打开，不连接本地服务） |
