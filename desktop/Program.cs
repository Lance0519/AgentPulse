using System.Diagnostics;
using System.Drawing;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AgentPulse;

internal sealed class AppSettings
{
    private const int CurrentSettingsVersion = 2;

    public int SettingsVersion { get; set; } = 0;
    public int X { get; set; } = -1;
    public int Y { get; set; } = -1;
    public int Width { get; set; } = 1280;
    public int Height { get; set; } = 820;
    public bool Maximized { get; set; } = false;
    public bool MinimizeToTrayOnClose { get; set; } = false;
    public bool MuteNotifications { get; set; } = false;
    public string ThemeMode { get; set; } = "dark";
    public string ThemeBgHex { get; set; } = "#09090b";
    public string ThemeCaptionHex { get; set; } = "#0f0f12";
    public string ThemeTextHex { get; set; } = "#f4f4f5";
    public string ThemeMutedTextHex { get; set; } = "#a1a1aa";

    private static string SettingsPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "AgentPulse",
        "settings.json"
    );

    public static AppSettings Load()
    {
        try
        {
            if (File.Exists(SettingsPath))
            {
                var json = File.ReadAllText(SettingsPath);
                var parsed = JsonSerializer.Deserialize<AppSettings>(json);
                if (parsed != null)
                {
                    // Migrate v1 settings (which defaulted MinimizeToTrayOnClose to true and auto-saved it)
                    if (parsed.SettingsVersion < CurrentSettingsVersion)
                    {
                        parsed.MinimizeToTrayOnClose = false;
                        parsed.SettingsVersion = CurrentSettingsVersion;
                        parsed.Save();
                    }
                    return parsed;
                }
            }
        }
        catch { }
        return new AppSettings { SettingsVersion = CurrentSettingsVersion };
    }

    public void Save()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(SettingsPath)!);
            var json = JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(SettingsPath, json);
        }
        catch { }
    }
}

// Win32 Job Object with KILL_ON_JOB_CLOSE so child Node telemetry engine NEVER becomes an orphan process
internal sealed class ChildProcessJob : IDisposable
{
    private IntPtr _handle;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string? lpName);

    [DllImport("kernel32.dll")]
    private static extern bool SetInformationJobObject(IntPtr hJob, int infoType, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

    [DllImport("kernel32.dll")]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr hObject);

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    private const int JobObjectExtendedLimitInformation = 9;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    public ChildProcessJob()
    {
        _handle = CreateJobObject(IntPtr.Zero, null);
        if (_handle == IntPtr.Zero) return;

        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            BasicLimitInformation = new JOBOBJECT_BASIC_LIMIT_INFORMATION
            {
                LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            }
        };

        int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        IntPtr ptr = Marshal.AllocHGlobal(length);
        try
        {
            Marshal.StructureToPtr(info, ptr, false);
            SetInformationJobObject(_handle, JobObjectExtendedLimitInformation, ptr, (uint)length);
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
    }

    public void Attach(Process proc)
    {
        if (_handle != IntPtr.Zero)
        {
            try { AssignProcessToJobObject(_handle, proc.Handle); } catch { }
        }
    }

    public void Dispose()
    {
        if (_handle != IntPtr.Zero)
        {
            CloseHandle(_handle);
            _handle = IntPtr.Zero;
        }
    }
}

internal static class Program
{
    private const string MutexName = "Local\\AgentPulseDesktopSingleton_v1";
    public const string ShowEventName = "Local\\AgentPulseShowWindowEvent_v1";

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [STAThread]
    static void Main(string[] args)
    {
        using var mutex = new Mutex(true, MutexName, out bool createdNew);
        if (!createdNew)
        {
            // Signal the running instance (works even when hidden in system tray with MainWindowHandle == 0!)
            try
            {
                using var evt = EventWaitHandle.OpenExisting(ShowEventName);
                evt.Set();
            }
            catch
            {
                foreach (var proc in Process.GetProcessesByName("AgentPulse"))
                {
                    if (proc.Id != Environment.ProcessId && proc.MainWindowHandle != IntPtr.Zero)
                    {
                        ShowWindow(proc.MainWindowHandle, 9);
                        SetForegroundWindow(proc.MainWindowHandle);
                        break;
                    }
                }
            }
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());
    }
}

internal sealed class MainForm : Form
{
    private const int Port = 4310;
    private static readonly string BaseUrl = $"http://127.0.0.1:{Port}";
    private static readonly string HealthUrl = $"{BaseUrl}/api/health";
    private static readonly string EventsUrl = $"{BaseUrl}/api/events";
    private const string RunRegKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunRegName = "AgentPulse";

    private const int WM_HOTKEY = 0x0312;
    private const int HOTKEY_ID = 0x4150;
    private const uint MOD_ALT = 0x0001;
    private const uint MOD_CONTROL = 0x0002;
    private const uint MOD_NOREPEAT = 0x4000;
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_CAPTION_COLOR = 35;
    private const int DWMWA_TEXT_COLOR = 36;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("user32.dll")]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    private readonly WebView2 _webView;
    private readonly NotifyIcon _trayIcon;
    private readonly Label _splashLabel;
    private readonly AppSettings _settings;
    private readonly ChildProcessJob _childJob = new();
    private readonly CancellationTokenSource _alertCts = new();
    private readonly EventWaitHandle _showEvent = new(false, EventResetMode.AutoReset, Program.ShowEventName);
    private readonly ToolStripMenuItem _closeToTrayItem;
    private readonly ToolStripMenuItem _startWithWinItem;
    private readonly ToolStripMenuItem _muteAlertsItem;

    private Process? _serverProcess;
    private bool _ownsServerProcess;
    private bool _reallyExiting;
    private bool _trayHintShown;
    private bool _showListenerStarted;

    public MainForm()
    {
        _settings = AppSettings.Load();

        Text = "Agent Pulse";
        MinimumSize = new Size(880, 580);
        Width = Math.Clamp(_settings.Width, 880, 3200);
        Height = Math.Clamp(_settings.Height, 580, 2000);
        ApplyRestoredPosition();
        var initBg = ParseHexColor(_settings.ThemeBgHex, Color.FromArgb(17, 17, 20));
        var initText = ParseHexColor(_settings.ThemeTextHex, Color.FromArgb(228, 228, 231));
        var initMuted = ParseHexColor(_settings.ThemeMutedTextHex, Color.FromArgb(158, 158, 169));
        BackColor = initBg;
        ForeColor = initText;

        try
        {
            var exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (exeIcon != null) Icon = exeIcon;
        }
        catch { }

        _splashLabel = new Label
        {
            Text = "Starting Agent Pulse...",
            Dock = DockStyle.Fill,
            TextAlign = ContentAlignment.MiddleCenter,
            ForeColor = initMuted,
            BackColor = initBg,
            Font = new Font("Segoe UI", 11f, FontStyle.Regular)
        };
        Controls.Add(_splashLabel);

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = initBg,
            Visible = false
        };
        Controls.Add(_webView);

        // System Tray Menu
        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Show / Hide (Ctrl+Alt+P)", null, (_, _) => ToggleVisibility());
        trayMenu.Items.Add("Open in Browser", null, (_, _) => OpenInExternalBrowser());
        trayMenu.Items.Add(new ToolStripSeparator());

        _closeToTrayItem = new ToolStripMenuItem("Close to Tray")
        {
            CheckOnClick = true,
            Checked = _settings.MinimizeToTrayOnClose
        };
        _closeToTrayItem.CheckedChanged += (_, _) =>
        {
            _settings.MinimizeToTrayOnClose = _closeToTrayItem.Checked;
            _settings.Save();
        };
        trayMenu.Items.Add(_closeToTrayItem);

        _startWithWinItem = new ToolStripMenuItem("Start with Windows")
        {
            CheckOnClick = true,
            Checked = IsAutoStartEnabled()
        };
        _startWithWinItem.CheckedChanged += (_, _) => SetAutoStart(_startWithWinItem.Checked);
        trayMenu.Items.Add(_startWithWinItem);

        _muteAlertsItem = new ToolStripMenuItem("Mute Notifications")
        {
            CheckOnClick = true,
            Checked = _settings.MuteNotifications
        };
        _muteAlertsItem.CheckedChanged += (_, _) =>
        {
            _settings.MuteNotifications = _muteAlertsItem.Checked;
            _settings.Save();
        };
        trayMenu.Items.Add(_muteAlertsItem);

        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Install Global Hooks (Antigravity + Claude)", null, (_, _) => RunCliSubcommand("install-hooks"));
        trayMenu.Items.Add("Restart Telemetry Engine", null, async (_, _) => await RestartEngineAsync());
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Quit Agent Pulse", null, (_, _) => BeginInvoke(QuitApp));

        _trayIcon = new NotifyIcon
        {
            Text = "Agent Pulse (Ctrl+Alt+P)",
            Icon = Icon ?? SystemIcons.Application,
            ContextMenuStrip = trayMenu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => RestoreWindow();
        _trayIcon.BalloonTipClicked += (_, _) => RestoreWindow();

        HandleCreated += (_, _) =>
        {
            ApplyWindowTheme();
            RegisterHotKey(Handle, HOTKEY_ID, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.P);
            if (!_showListenerStarted)
            {
                _showListenerStarted = true;
                _ = Task.Run(() => ListenForShowSignal(_alertCts.Token));
            }
        };
        Shown += async (_, _) => await InitializeAsync();
        ResizeEnd += (_, _) => PersistWindowBounds();
        FormClosing += OnFormClosing;
    }

    private void ApplyRestoredPosition()
    {
        if (_settings.X >= 0 && _settings.Y >= 0)
        {
            var rect = new Rectangle(_settings.X, _settings.Y, Width, Height);
            bool visibleOnAnyScreen = Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(rect));
            if (visibleOnAnyScreen)
            {
                StartPosition = FormStartPosition.Manual;
                Location = new Point(_settings.X, _settings.Y);
            }
            else
            {
                StartPosition = FormStartPosition.CenterScreen;
            }
        }
        else
        {
            StartPosition = FormStartPosition.CenterScreen;
        }

        if (_settings.Maximized)
        {
            WindowState = FormWindowState.Maximized;
        }
    }

    private void PersistWindowBounds()
    {
        if (WindowState == FormWindowState.Normal)
        {
            _settings.X = Location.X;
            _settings.Y = Location.Y;
            _settings.Width = Width;
            _settings.Height = Height;
            _settings.Maximized = false;
        }
        else if (WindowState == FormWindowState.Maximized)
        {
            _settings.Maximized = true;
        }
        _settings.Save();
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == HOTKEY_ID)
        {
            ToggleVisibility();
            return;
        }
        base.WndProc(ref m);
    }

    private void ToggleVisibility()
    {
        if (Visible && WindowState != FormWindowState.Minimized && GetForegroundWindow() == Handle)
        {
            Hide();
        }
        else
        {
            RestoreWindow();
        }
    }

    private static bool IsAutoStartEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunRegKey, false);
            return key?.GetValue(RunRegName) != null;
        }
        catch { return false; }
    }

    private static void SetAutoStart(bool enable)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunRegKey, true);
            if (key == null) return;
            if (enable) key.SetValue(RunRegName, $"\"{Application.ExecutablePath}\"");
            else key.DeleteValue(RunRegName, false);
        }
        catch { }
    }

    private static Color ParseHexColor(string? hex, Color fallback)
    {
        if (string.IsNullOrWhiteSpace(hex)) return fallback;
        var clean = hex.Trim().TrimStart('#');
        if (clean.Length == 6 &&
            byte.TryParse(clean.Substring(0, 2), System.Globalization.NumberStyles.HexNumber, null, out byte r) &&
            byte.TryParse(clean.Substring(2, 2), System.Globalization.NumberStyles.HexNumber, null, out byte g) &&
            byte.TryParse(clean.Substring(4, 2), System.Globalization.NumberStyles.HexNumber, null, out byte b))
        {
            return Color.FromArgb(255, r, g, b);
        }
        return fallback;
    }

    private static int ToColorRef(Color c) => (c.B << 16) | (c.G << 8) | c.R;

    private void ApplyWindowTheme()
    {
        var isLight = string.Equals(_settings.ThemeMode, "light", StringComparison.OrdinalIgnoreCase);
        var bgColor = ParseHexColor(_settings.ThemeBgHex, isLight ? Color.FromArgb(244, 246, 249) : Color.FromArgb(17, 17, 20));
        var captionColor = ParseHexColor(_settings.ThemeCaptionHex, bgColor);
        var textColor = ParseHexColor(_settings.ThemeTextHex, isLight ? Color.FromArgb(15, 23, 42) : Color.FromArgb(244, 244, 245));
        var mutedColor = ParseHexColor(_settings.ThemeMutedTextHex, isLight ? Color.FromArgb(100, 116, 139) : Color.FromArgb(158, 158, 169));

        try
        {
            BackColor = bgColor;
            ForeColor = textColor;
            if (!_splashLabel.IsDisposed)
            {
                _splashLabel.BackColor = bgColor;
                _splashLabel.ForeColor = mutedColor;
            }
            if (!_webView.IsDisposed)
            {
                _webView.DefaultBackgroundColor = bgColor;
            }
        }
        catch { }

        if (!IsHandleCreated) return;
        try
        {
            int dark = isLight ? 0 : 1;
            DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));

            int captionRef = ToColorRef(captionColor);
            DwmSetWindowAttribute(Handle, DWMWA_CAPTION_COLOR, ref captionRef, sizeof(int));

            int textRef = ToColorRef(textColor);
            DwmSetWindowAttribute(Handle, DWMWA_TEXT_COLOR, ref textRef, sizeof(int));
        }
        catch { }
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (_reallyExiting || IsDisposed) return;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var t) || t.GetString() != "theme_changed") return;

            var mode = root.TryGetProperty("mode", out var m) ? m.GetString() : "dark";
            var bg = root.TryGetProperty("bg", out var b) ? b.GetString() : null;
            var captionBg = root.TryGetProperty("captionBg", out var cb) ? cb.GetString() : bg;
            var text = root.TryGetProperty("text", out var tx) ? tx.GetString() : null;
            var mutedText = root.TryGetProperty("mutedText", out var mt) ? mt.GetString() : null;

            bool changed =
                _settings.ThemeMode != (mode ?? "dark") ||
                (!string.IsNullOrWhiteSpace(bg) && _settings.ThemeBgHex != bg) ||
                (!string.IsNullOrWhiteSpace(captionBg) && _settings.ThemeCaptionHex != captionBg) ||
                (!string.IsNullOrWhiteSpace(text) && _settings.ThemeTextHex != text);

            _settings.ThemeMode = mode == "light" ? "light" : "dark";
            if (!string.IsNullOrWhiteSpace(bg)) _settings.ThemeBgHex = bg;
            if (!string.IsNullOrWhiteSpace(captionBg)) _settings.ThemeCaptionHex = captionBg;
            if (!string.IsNullOrWhiteSpace(text)) _settings.ThemeTextHex = text;
            if (!string.IsNullOrWhiteSpace(mutedText)) _settings.ThemeMutedTextHex = mutedText;

            ApplyWindowTheme();
            if (changed) _settings.Save();
        }
        catch { }
    }

    private string? ResolveAppRoot()
    {
        var exeDir = AppContext.BaseDirectory;
        var candidates = new[]
        {
            Path.Combine(exeDir, "app"),
            exeDir,
            Path.GetFullPath(Path.Combine(exeDir, "..", "..")),
            Path.GetFullPath(Path.Combine(exeDir, "..", "..", "..", ".."))
        };
        foreach (var dir in candidates)
        {
            if (File.Exists(Path.Combine(dir, "bin", "pulse.mjs")))
                return dir;
        }
        return null;
    }

    private async Task<bool> IsServerHealthyAsync(int timeoutMs = 450, CancellationToken ct = default)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMilliseconds(timeoutMs) };
            using var res = await http.GetAsync(HealthUrl, ct);
            return res.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    private static string ResolveNodeExecutable(string appRoot)
    {
        var bundledNode = Path.Combine(appRoot, "runtime", "node.exe");
        if (File.Exists(bundledNode)) return bundledNode;
        return "node";
    }

    private bool StartLocalServer()
    {
        if (_reallyExiting || IsDisposed) return false;

        var appRoot = ResolveAppRoot();
        if (appRoot == null)
        {
            const string msg = "Keep AgentPulse.exe inside its extracted folder (next to the 'app' directory) so it can load its UI and telemetry engine.";
            _splashLabel.Text = msg;
            MessageBox.Show(msg, "Agent Pulse — Missing 'app' Folder", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return false;
        }

        var nodeExe = ResolveNodeExecutable(appRoot);
        var psi = new ProcessStartInfo
        {
            FileName = nodeExe,
            Arguments = $"--max-old-space-size=140 \"{Path.Combine(appRoot, "bin", "pulse.mjs")}\" --port {Port}",
            WorkingDirectory = appRoot,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden
        };

        try
        {
            var started = Process.Start(psi);
            if (started == null) return false;

            if (_reallyExiting || IsDisposed)
            {
                try { started.Kill(entireProcessTree: true); } catch { }
                started.Dispose();
                return false;
            }

            _serverProcess = started;
            _ownsServerProcess = true;
            _childJob.Attach(_serverProcess);
            return true;
        }
        catch (Exception ex)
        {
            if (!_reallyExiting && !IsDisposed)
                _splashLabel.Text = $"Node.js is required to run the telemetry engine.\n{ex.Message}";
            return false;
        }
    }

    private async Task InitializeAsync()
    {
        var ct = _alertCts.Token;
        try
        {
            if (!await IsServerHealthyAsync(450, ct))
            {
                if (_reallyExiting || IsDisposed || ct.IsCancellationRequested) return;
                _splashLabel.Text = "Starting low-RAM telemetry engine...";
                if (!StartLocalServer()) return;

                var deadline = DateTime.UtcNow.AddSeconds(12);
                while (DateTime.UtcNow < deadline && !_reallyExiting && !IsDisposed && !ct.IsCancellationRequested)
                {
                    if (await IsServerHealthyAsync(400, ct)) break;
                    await Task.Delay(180, ct);
                }
            }

            if (_reallyExiting || IsDisposed || ct.IsCancellationRequested) return;

            if (!await IsServerHealthyAsync(800, ct))
            {
                if (!_reallyExiting && !IsDisposed)
                    _splashLabel.Text = "Telemetry server did not respond on 127.0.0.1:4310.";
                return;
            }

            if (_reallyExiting || IsDisposed || ct.IsCancellationRequested) return;

            // Start smart background SSE listener for unfocused native notifications
            _ = Task.Run(() => ListenForAlertsLoopAsync(ct));

            var userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AgentPulse",
                "WebView2"
            );
            Directory.CreateDirectory(userDataDir);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            if (_reallyExiting || IsDisposed || ct.IsCancellationRequested) return;

            await _webView.EnsureCoreWebView2Async(env);
            if (_reallyExiting || IsDisposed || ct.IsCancellationRequested) return;

            _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            _webView.CoreWebView2.Settings.IsZoomControlEnabled = true;
            _webView.CoreWebView2.Settings.AreDevToolsEnabled = true;
            _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;

            _webView.NavigationCompleted += (_, _) =>
            {
                if (!_reallyExiting && !IsDisposed)
                {
                    _webView.Visible = true;
                    _splashLabel.Visible = false;
                }
            };

            _webView.CoreWebView2.Navigate(BaseUrl);
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            if (!_reallyExiting && !IsDisposed)
                _splashLabel.Text = $"WebView2 initialization failed:\n{ex.Message}";
        }
    }

    private async Task ListenForAlertsLoopAsync(CancellationToken ct)
    {
        using var http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, EventsUrl);
                using var res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                using var stream = await res.Content.ReadAsStreamAsync(ct);
                using var reader = new StreamReader(stream);

                string? currentEvent = null;
                while (!ct.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(ct);
                    if (line == null) break;
                    if (line.StartsWith("event:"))
                    {
                        currentEvent = line.Substring(6).Trim();
                    }
                    else if (line.StartsWith("data:") && currentEvent == "alert_event")
                    {
                        var payload = line.Substring(5).Trim();
                        HandleAlertJson(payload);
                        currentEvent = null;
                    }
                    else if (string.IsNullOrEmpty(line))
                    {
                        currentEvent = null;
                    }
                }
            }
            catch
            {
                try { await Task.Delay(2500, ct); } catch { break; }
            }
        }
    }

    private void HandleAlertJson(string json)
    {
        if (_settings.MuteNotifications || _reallyExiting || IsDisposed) return;
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var kind = root.TryGetProperty("kind", out var k) ? k.GetString() : "completed";
            var title = root.TryGetProperty("title", out var t) ? t.GetString() : "Agent Pulse";
            var msg = root.TryGetProperty("message", out var m) ? m.GetString() : "";

            if (_reallyExiting || IsDisposed || !IsHandleCreated) return;
            BeginInvoke(() =>
            {
                if (_reallyExiting || IsDisposed) return;
                // Smart unfocused rule: only notify when Agent Pulse is hidden, minimized, or not focused
                bool isFocused = Visible && WindowState != FormWindowState.Minimized && GetForegroundWindow() == Handle;
                if (isFocused || _settings.MuteNotifications) return;

                var icon = kind switch
                {
                    "error" => ToolTipIcon.Error,
                    "anomaly" => ToolTipIcon.Warning,
                    _ => ToolTipIcon.Info
                };
                _trayIcon.ShowBalloonTip(3500, title ?? "Agent Pulse", string.IsNullOrWhiteSpace(msg) ? "Agent update" : msg, icon);
            });
        }
        catch { }
    }

    private void RunCliSubcommand(string subcommand)
    {
        var appRoot = ResolveAppRoot();
        if (appRoot == null) return;
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = ResolveNodeExecutable(appRoot),
                Arguments = $"\"{Path.Combine(appRoot, "bin", "pulse.mjs")}\" {subcommand}",
                WorkingDirectory = appRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true
            };
            using var p = Process.Start(psi);
            var output = p?.StandardOutput.ReadToEnd() ?? "";
            p?.WaitForExit(4000);
            _trayIcon.ShowBalloonTip(2500, "Agent Pulse", string.IsNullOrWhiteSpace(output) ? "Hooks updated." : output.Trim(), ToolTipIcon.Info);
        }
        catch { }
    }

    private async Task RestartEngineAsync()
    {
        var ct = _alertCts.Token;
        try
        {
            if (_reallyExiting || IsDisposed || ct.IsCancellationRequested) return;
            if (!_ownsServerProcess && await IsServerHealthyAsync(350, ct))
            {
                if (_reallyExiting || IsDisposed) return;
                if (_webView.CoreWebView2 != null) _webView.CoreWebView2.Reload();
                _trayIcon.ShowBalloonTip(2000, "Agent Pulse", "Reloaded view (attached to external server).", ToolTipIcon.Info);
                return;
            }
            StopManagedServer();
            await Task.Delay(250, ct);
            if (_reallyExiting || IsDisposed || ct.IsCancellationRequested) return;
            if (StartLocalServer())
            {
                for (int i = 0; i < 30 && !_reallyExiting && !IsDisposed && !ct.IsCancellationRequested; i++)
                {
                    if (await IsServerHealthyAsync(350, ct)) break;
                    await Task.Delay(180, ct);
                }
                if (!_reallyExiting && !IsDisposed && _webView.CoreWebView2 != null) _webView.CoreWebView2.Reload();
            }
        }
        catch (OperationCanceledException) { }
    }

    private void RestoreWindow()
    {
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        TopMost = true;
        Activate();
        BringToFront();
        TopMost = false;
    }

    private void ListenForShowSignal(CancellationToken ct)
    {
        var handles = new WaitHandle[] { _showEvent, ct.WaitHandle };
        while (!ct.IsCancellationRequested)
        {
            try
            {
                int idx = WaitHandle.WaitAny(handles);
                if (idx == 0 && !_reallyExiting && !IsDisposed && IsHandleCreated)
                {
                    BeginInvoke(RestoreWindow);
                }
                else
                {
                    break;
                }
            }
            catch
            {
                break;
            }
        }
    }

    private void OpenInExternalBrowser()
    {
        try { Process.Start(new ProcessStartInfo { FileName = BaseUrl, UseShellExecute = true }); } catch { }
    }

    private void StopManagedServer()
    {
        if (_ownsServerProcess && _serverProcess != null)
        {
            try
            {
                if (!_serverProcess.HasExited)
                {
                    _serverProcess.Kill(entireProcessTree: true);
                    _serverProcess.WaitForExit(1500);
                }
            }
            catch { }
            finally
            {
                _serverProcess.Dispose();
                _serverProcess = null;
                _ownsServerProcess = false;
            }
        }
    }

    private void PerformShutdown()
    {
        if (_reallyExiting) return;
        _reallyExiting = true;

        PersistWindowBounds();
        try { _alertCts.Cancel(); } catch { }
        try { if (IsHandleCreated) UnregisterHotKey(Handle, HOTKEY_ID); } catch { }

        try
        {
            _trayIcon.Visible = false;
            _trayIcon.ContextMenuStrip?.Dispose();
            _trayIcon.Dispose();
        }
        catch { }

        try
        {
            if (!_webView.IsDisposed) _webView.Dispose();
        }
        catch { }

        StopManagedServer();
        _childJob.Dispose();
    }

    private void QuitApp()
    {
        PerformShutdown();
        if (!IsDisposed) Close();
        Application.Exit();
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_reallyExiting && e.CloseReason == CloseReason.UserClosing && _settings.MinimizeToTrayOnClose)
        {
            e.Cancel = true;
            PersistWindowBounds();
            Hide();
            if (!_trayHintShown && !_settings.MuteNotifications)
            {
                _trayHintShown = true;
                _trayIcon.ShowBalloonTip(2200, "Agent Pulse is running in tray", "Press Ctrl+Alt+P anytime to show or hide.", ToolTipIcon.Info);
            }
            return;
        }

        PerformShutdown();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        PerformShutdown();
        base.OnFormClosed(e);
        Application.Exit();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            PerformShutdown();
            try { _showEvent.Dispose(); } catch { }
            try { _alertCts.Dispose(); } catch { }
        }
        base.Dispose(disposing);
    }
}
