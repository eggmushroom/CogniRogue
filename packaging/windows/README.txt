CogniRogue — Windows x64 完整版

1. 完整解压 ZIP（不要直接在压缩包里运行）。
2. 双击 CogniRogue.exe（请保留同级 DLL 文件和 resources 文件夹），在应用自己的 WebView2 窗口中运行（不启动 Edge/Chrome 浏览器）。需要 Microsoft Edge WebView2 Runtime。
3. 从 PDF、Markdown 或纯文本文档建题库，无需另装 Python、Node.js 或 uv。
   使用模型分章或生成题目之前，在「设置 → 全局模型」填写自己的模型配置；
   只有模型相关操作需要访问你配置的模型接口。
   配置模型后，在学习模式下使用文档题库时，本章剩余新题降到 5 道以内会触发后台补题。
   每批新题至少答过一道才会再次补题。新题在连招结算后加入本局。
   模型任务会向你配置的接口发送所需原文和相关作答反馈，服务商可能收费。
   内置题库、复习和测试均不会自动补题。
4. 关闭游戏窗口会停止本地服务。重复双击不会再启动一套服务。
   出题任务关窗后有 3 秒收尾时间，超时将中断并标记失败。排队任务下次启动继续。

缺少 WebView2 Runtime 时可安装微软提供的 Evergreen 运行库：
https://developer.microsoft.com/microsoft-edge/webview2/
也可直接打开 CogniRogue.html 离线使用内置题库，进度与完整版分开保存。

本机地址：http://127.0.0.1:17777/
数据和启动日志：%LOCALAPPDATA%\CogniRogue
升级时先退出，再把新版解压到新目录运行；题库、文档和答题记录不在解压目录里。
应用窗口数据保存在数据目录的 webview 子目录；浏览器 localStorage/IndexedDB 旧存档尚不能自动迁移。
要继续使用原浏览器，请运行 resources\Start-CogniRogue.cmd --no-browser，手动访问本机地址，按 Ctrl+C 退出。
源码运行产生的数据不会被自动迁移到这个目录。

如果启动提示缺少 Visual C++ 运行库，请从 Microsoft 安装 v14 x64 运行库后重新启动：
https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist

组件说明：
- WebView2 SDK 的许可和声明见 resources/WebView2-LICENSE.txt 和 resources/WebView2-NOTICE.txt。
- 项目许可证见 resources/LICENSE，内置语料来源见 resources/SOURCES.md。
- Node.js 与 Python 的许可证分别放在 resources/runtime/node 与 resources/runtime/python 中。
- Python 包的许可证保留在各自的 site-packages 元数据中；PDF 引擎为 PyMuPDF。
