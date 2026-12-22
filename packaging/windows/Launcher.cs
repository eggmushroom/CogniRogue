using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

class Launcher {
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    const string Home = "http://127.0.0.1:17777/";

    [STAThread]
    static int Main() {
        bool first;
        using (var guard = new Mutex(true, @"Local\CogniRogue.Desktop", out first)) {
            if (!first) {
                foreach (var p in Process.GetProcessesByName("CogniRogue")) {
                    using (p) {
                        if (p.MainWindowTitle != "CogniRogue") continue;
                        var h = p.MainWindowHandle;
                        if (IsIconic(h)) ShowWindow(h, 9);
                        SetForegroundWindow(h);
                        break;
                    }
                }
                return 0;
            }
            Application.EnableVisualStyles();
            try {
                CheckRuntime();
                return Launch();
            }
            catch (Exception e) {
                string offline = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "CogniRogue.html");
                if (File.Exists(offline)) {
                    if (MessageBox.Show(e.Message + "\n是否打开离线版？仅支持内置题库，进度与完整版分开保存。",
                        "CogniRogue", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes) {
                        try { Process.Start(offline); return 0; }
                        catch { MessageBox.Show("请用浏览器打开 CogniRogue.html。"); }
                    }
                } else MessageBox.Show(e.Message, "CogniRogue", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }
    }

    static void CheckRuntime() {
        foreach (string dll in new [] { "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll" })
            if (!File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, dll)))
                throw new IOException("缺少 " + dll + "，请完整解压 ZIP。");
        try {
            // The SDK may ignore environment overrides on hosted runners. Probe the
            // test folder explicitly, leaving normal runtime discovery unchanged.
            string folder = Environment.GetEnvironmentVariable("COG_WINDOW_CHECK") == "1"
                ? Environment.GetEnvironmentVariable("COG_CHECK_RUNTIME_FOLDER") : null;
            if (String.IsNullOrEmpty(Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString(folder)))
                throw new InvalidOperationException();
        } catch (Exception ex) {
            throw new IOException("无法加载 WebView2 Runtime，请按 README.txt 安装或修复后重新启动。", ex);
        }
    }

    static async Task CheckWindow(WebView2 view, string profile) {
        if (Environment.GetEnvironmentVariable("COG_WINDOW_CHECK") != "1") return;
        const string ready = @"(() => {
            const c = document.querySelector('canvas');
            if (!c || document.querySelector('#boot') || !c.width || !c.height) return false;
            const ctx = c.getContext('2d');
            const pixels = new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer);
            return pixels.some(pixel => pixel !== pixels[0]);
        })()";
        for (int i = 0; i < 100 && !view.IsDisposed; ++i) {
            if (await view.ExecuteScriptAsync(ready) == "true") {
                var pass = Environment.GetEnvironmentVariable("COG_STORAGE_CHECK");
                if (pass == "write")
                    await view.ExecuteScriptAsync("localStorage.setItem('cog-window-test','saved')");
                if (pass == "read" && await view.ExecuteScriptAsync("localStorage.getItem('cog-window-test') === 'saved'") != "true")
                    return;
                File.WriteAllText(Path.Combine(profile, "canvas.ok"), "OK");
                return;
            }
            await Task.Delay(250);
        }
        if (!view.IsDisposed) throw new IOException("游戏首帧验证超时。");
    }

    static int Launch() {
        string dir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "resources");
        string python = Path.Combine(dir, @"runtime\python\python.exe");
        string profile = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "CogniRogue");
        Directory.CreateDirectory(profile);
        if (!File.Exists(python) || !File.Exists(Path.Combine(dir, "launcher.py")))
            throw new IOException("请完整解压 ZIP，并保留旁边的 resources 文件夹。");
        var start = new ProcessStartInfo(python, "-I -B -X utf8 launcher.py --no-browser") {
            WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardInput = true, RedirectStandardError = true,
            StandardErrorEncoding = System.Text.Encoding.UTF8
        };
        start.EnvironmentVariables["COG_WINDOW_PIPE"] = "1";
        using (var game = new Form {
            Text = "CogniRogue", StartPosition = FormStartPosition.CenterScreen,
            ClientSize = new Size(1280,800), MinimumSize = new Size(960,600),
            BackColor = Color.FromArgb(21,32,48), ForeColor = Color.Turquoise,
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath)
        })
        using (var child = Process.Start(start))
        using (var monitor = new System.Windows.Forms.Timer { Interval = 500 }) {
            var status = new Label { Text = "CogniRogue\n正在启动游戏…", Dock = DockStyle.Fill,
                Font = new Font("Microsoft YaHei UI", 16), TextAlign = ContentAlignment.MiddleCenter };
            game.Controls.Add(status);
            var errors = child.StandardError.ReadToEndAsync();
            Exception failure = null;
            int result = 0;
            monitor.Tick += (sender, args) => {
                if (!child.HasExited) return;
                monitor.Stop();
                failure = new IOException("本地服务意外退出，请重新启动游戏。日志：" + Path.Combine(profile, "launcher.log"));
                game.Close();
            };
            game.FormClosing += (sender, args) => monitor.Stop();
            game.Shown += async (s,e) => {
                try {
                    var ready = child.StandardOutput.ReadLineAsync();
                    if (await System.Threading.Tasks.Task.WhenAny(ready, System.Threading.Tasks.Task.Delay(30000)) != ready)
                        throw new IOException("本地服务启动超时。");
                    if (game.IsDisposed) return;
                    string line = await ready;
                    if (line == null || !line.StartsWith("CogniRogue: " + Home, StringComparison.Ordinal)) {
                        string error = await Task.WhenAny(errors, Task.Delay(1000)) == errors ? await errors : null;
                        throw new IOException(String.IsNullOrWhiteSpace(error) ? "请检查是否已有游戏服务运行。" : error);
                    }
                    monitor.Start();
                    var view = new WebView2 { Dock = DockStyle.Fill,
                        CreationProperties = new CoreWebView2CreationProperties {
                            UserDataFolder = Path.Combine(profile, "webview") } };
                    game.Controls.Add(view);
                    await view.EnsureCoreWebView2Async();
                    if (game.IsDisposed) return;
                    view.CoreWebView2.Settings.AreDevToolsEnabled = false;
                    view.NavigationCompleted += async (sender,args) => {
                        if (game.IsDisposed) return;
                        try {
                            if (!args.IsSuccess) throw new IOException("游戏页面加载失败，请重新启动。");
                            view.BringToFront();
                            view.Focus();
                            await CheckWindow(view, profile);
                        } catch (Exception ex) {
                            if (game.IsDisposed) return;
                            failure = ex;
                            game.Close();
                        }
                    };
                    view.Source = new Uri(Home);
                } catch (Exception ex) {
                    result = 1;
                    if (!game.IsDisposed) {
                        failure = ex;
                        game.Close();
                    }
                }
            };
            try { Application.Run(game); }
            finally {
                child.StandardInput.Close();
                if (!child.WaitForExit(15000)) { child.Kill(); result = 1; }
            }
            if (failure != null) throw failure;
            return result;
        }
    }
}
