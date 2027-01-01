using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace LectureLens
{
    sealed class Command
    {
        public string action { get; set; }
        public string version { get; set; }
        public string drive { get; set; }
        public string confirmation { get; set; }
        public int? minutes { get; set; }
        public bool? enabled { get; set; }
        // Tray starts have no browser tab of their own. Never open another tab
        // for a panel navigation, a background wake or an update restart.
        internal bool openReader;
    }

    sealed class PanelState
    {
        public bool installed, running, alive, paused, startup, exiting;
        public string home, version, busy, site, operation, error, notice, label;
        public string available, summary, updateMessage;
        public long size;
        public bool checking, automatic, canCancel;
        public int idle, percent;
        public object[] drives;
    }

    sealed class Host
    {
#if SANDBOX_TEST
        public const int Port = 47314, Service = 47316;
#else
        public const int Port = 7314, Service = 7316;
#endif
        const string Web = "https://icebearhound.github.io";
        static readonly string Reader = Web + "/LectureLens/?backend#local=" + Service;
        const string Loop = "http://127.0.0.1:";
        static readonly string Address = Loop + Port;
        static readonly string Site = Loop + Service;
        readonly HttpListener listener = new HttpListener();
        readonly Installation installation = Installation.Load();
        readonly Worker worker;
        readonly object gate = new object();
        volatile string operation = "", error = "", notice = "", label = "";
        volatile int percent;
        volatile bool exiting;
        volatile Manifest offer;
        volatile bool checking;
        volatile bool cancelling;
        bool CanCancel { get { return operation == "update" && percent < 11 && !cancelling; } }
        volatile string updateMessage = "";
        DateTime lastCheck;
        readonly object[] drives = Installation.Choices();

        Host() { worker = new Worker(installation); }

        internal static void Browse(string address)
        {
#if !SANDBOX_TEST
            try {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(address) { UseShellExecute = true });
            } catch (System.ComponentModel.Win32Exception) {
                MessageBox.Show("无法打开默认浏览器。请手动访问 " + address, "LectureLens",
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
#endif
        }

        [STAThread]
        public static void Main(string[] args)
        {
            // Framework's standalone csc targets the legacy TLS defaults.
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            bool interactive = args.Length == 0;
            // No URI or command argument is evaluated. Registration opens only
            // the listener; the browser must make a separate same-origin choice.
            if (!interactive && args[0] != "--background" && args[0] != "--wake") return;
            bool owns;
            using (var once = new Mutex(true, @"Local\LectureLens.Control." + Port, out owns)) {
                if (!owns) { if (interactive) Browse(Installation.Load().Installed ? Reader : Address + "/"); return; }
                try {
                    if (!Environment.Is64BitOperatingSystem) throw new PlatformNotSupportedException();
                    var host = new Host();
                    host.listener.Prefixes.Add(Address + "/");
                    host.listener.Start();
                    using (host.listener) {
#if SANDBOX_TEST
                        if (Environment.GetEnvironmentVariable("LL_TEST_TRAY") != "1") { host.Listen(); return; }
#endif
                        Application.EnableVisualStyles();
                        Application.SetCompatibleTextRenderingDefault(false);
                        using (var desktop = new Desktop(host.State, host.Begin, Address + "/", Reader)) {
                            var http = new Thread(() => {
                                try { host.Listen(); }
                                finally { desktop.Finish(); }
                            }) { IsBackground = true };
                            http.Start();
#if SANDBOX_TEST
                            desktop.ShowPanel();
#else
                            if (interactive) {
                                if (host.installation.Installed) host.Begin(new Command { action = "start", openReader = true });
                                else Browse(Address + "/");
                            }
#endif
                            Application.Run(desktop);
                        }
                    }
                } catch (Exception e) {
#if SANDBOX_TEST
                    Console.Error.WriteLine(e.ToString());
#else
                    if (interactive)
                        MessageBox.Show(e is HttpListenerException ? "启动器端口 " + Port + " 已占用，请稍后重试。" :
                            "无法打开本机启动器，请检查系统版本和安装目录。需要 Windows 10 或 11 x64。",
                            "LectureLens", MessageBoxButtons.OK, MessageBoxIcon.Warning);
#endif
                }
            }
        }

        void Listen()
        {
            while (listener.IsListening) {
                try {
                    var context = listener.GetContext();
                    ThreadPool.QueueUserWorkItem(_ => {
                        try { Handle(context); }
                        catch (Exception) {
                            try { Json(context.Response, new { error = "请求无效，请刷新面板。" }, 400); }
                            catch (Exception) { }
                        } finally {
                            try { context.Response.Close(); } catch (Exception) { }
                        }
                    });
                }
                catch (HttpListenerException) { return; }
                catch (ObjectDisposedException) { return; }
            }
        }

        static void Json(HttpListenerResponse response, object value, int code = 200)
        {
            response.StatusCode = code;
            response.ContentType = "application/json; charset=utf-8";
            byte[] data = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(value));
            response.ContentLength64 = data.Length;
            response.OutputStream.Write(data, 0, data.Length);
        }

        PanelState State()
        {
            Manifest found = offer;
            return new PanelState {
                installed = installation.Installed, home = installation.Home, version = installation.Version,
                running = worker.Ready, alive = worker.Running, paused = worker.Paused, busy = worker.Busy, site = Site,
                idle = installation.Idle, startup = installation.Startup,
                checking = checking, automatic = !installation.DisableChecks, updateMessage = updateMessage,
                canCancel = CanCancel,
                available = found == null ? "" : found.version, size = found == null ? 0 : found.backend.size,
                summary = found == null ? "" : found.summary,
                operation = operation, error = error, notice = notice, label = label, percent = percent,
                drives = drives, exiting = exiting
            };
        }

        void Asset(HttpListenerResponse response, string name, string type)
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)) {
                response.ContentType = type;
                response.ContentLength64 = stream.Length;
                stream.CopyTo(response.OutputStream);
            }
        }

        void Handle(HttpListenerContext context)
        {
            var req = context.Request;
            var res = context.Response;
            string path = req.Url.AbsolutePath;
            string origin = req.Headers["Origin"];
            res.Headers["Cache-Control"] = "no-store";
            res.Headers["Referrer-Policy"] = "no-referrer";
            res.Headers["X-Content-Type-Options"] = "nosniff";
            res.Headers["Content-Security-Policy"] = "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'";
            if (!IPAddress.IsLoopback(req.RemoteEndPoint.Address) || req.Headers["Host"] != "127.0.0.1:" + Port) {
                res.StatusCode = 403; return;
            }
            bool get = req.HttpMethod == "GET";
            if (path == "/probe" && get) {
                if (origin == Web || origin == Site) res.Headers["Access-Control-Allow-Origin"] = origin;
                Json(res, new { app = "LectureLens", installed = installation.Installed, ready = worker.Ready });
                return;
            }
            // Readers can wake an idle (never manually stopped) service. No CORS
            // for paths, settings, installation, update, shutdown or removal.
            if (path == "/wake" && (origin == Site || origin == Web)) {
                res.Headers["Access-Control-Allow-Origin"] = origin;
                res.Headers["Access-Control-Allow-Methods"] = "POST";
                res.Headers["Access-Control-Allow-Headers"] = "X-LectureLens";
                if (req.HttpMethod == "OPTIONS") { res.StatusCode = 204; return; }
                if (req.HttpMethod != "POST" || req.Headers["X-LectureLens"] != "1") { res.StatusCode = 403; return; }
                Wake(res);
                return;
            }
            if (get && (path == "/" || path == "/new" || path == "/open")) {
                Asset(res, "panel.html", "text/html; charset=utf-8"); return;
            }
            if (get && path == "/panel.js") { Asset(res, "panel.js", "text/javascript; charset=utf-8"); return; }
            if (get && path == "/panel.css") { Asset(res, "panel.css", "text/css; charset=utf-8"); return; }
            if (get && path == "/mark.svg") { Asset(res, "mark.svg", "image/svg+xml"); return; }
            if (req.Headers["X-LectureLens"] != "1" || (origin != null && origin != Address)) {
                res.StatusCode = 403; return;
            }
            if (get && path == "/state") { Json(res, State()); return; }
            if (path != "/control" || origin != Address || req.HttpMethod != "POST" ||
                req.ContentLength64 <= 0 || req.ContentLength64 > 4096 || req.ContentType != "application/json") {
                res.StatusCode = 403; return;
            }
            Command cmd;
            using (var stream = new StreamReader(req.InputStream, Encoding.UTF8)) {
                cmd = new JavaScriptSerializer().Deserialize<Command>(stream.ReadToEnd());
            }
            if (cmd == null || !Begin(cmd)) {
                Json(res, new { error = "当前操作尚未结束，或操作无效。" }, 409); return;
            }
            Json(res, State(), 202);
        }

        void Wake(HttpListenerResponse response)
        {
            if (installation.Installed && !worker.Ready && !worker.Paused && !exiting) {
                if (operation == "") Begin(new Command { action = "resume" });
                for (int i = 0; i < 200 && !worker.Ready && operation != ""; ++i) Thread.Sleep(100);
            }
            Json(response, new { ready = worker.Ready }, worker.Ready ? 200 : 409);
        }

        // Reading the feed never takes the service gate: even a slow network
        // must not block starting a course or finishing an active import.
        void Check(bool automatic)
        {
            if (!installation.Installed || checking ||
                (automatic && (installation.DisableChecks || lastCheck == DateTime.Today))) return;
            lastCheck = DateTime.Today;
            checking = true;
            offer = null;
            updateMessage = "";
            if (!automatic) error = notice = "";
            new Thread(() => {
                try {
                    var info = Packages.Latest();
                    if (info.version == installation.Version) updateMessage = "已是最新版本。";
                    else if (info.build <= installation.InstalledBuild()) updateMessage = "未发现更高版本，已保留当前版本。";
                    else if (!automatic || installation.Skipped != info.version) offer = info;
                } catch (Exception) {
                    updateMessage = "无法读取更新清单，请检查 GitHub Pages 连接后重试。";
                } finally { checking = false; }
            }) { IsBackground = true }.Start();
        }

        bool Begin(Command cmd)
        {
            lock (gate) {
                if (cmd.action == "cancel") {
                    if (!CanCancel) return false;
                    cancelling = true;
                    label = "正在取消下载…";
                    return true;
                }
                if (exiting || operation != "" || String.IsNullOrEmpty(cmd.action)) return false;
                if (cmd.action == "check" || cmd.action == "autoCheck") {
                    Check(cmd.action == "autoCheck");
                    return true;
                }
                if (cmd.action == "update" && (checking || offer == null || cmd.version != offer.version))
                    return false;
                error = notice = label = "";
                cancelling = false;
                percent = 0;
                operation = cmd.action;
                var thread = new Thread(() => {
                    try { Execute(cmd); }
                    catch (OperationCanceledException) { notice = "已取消下载，当前版本未改变。"; }
                    catch (WebException e) { error = "网络连接失败。请检查能否访问 GitHub Pages 和 Python 官网，再点重试。（" + e.Status + "）"; }
                    catch (UnauthorizedAccessException) { error = "没有写入权限。请关闭占用文件的程序，或选择自己的文件夹。"; }
                    catch (InvalidDataException e) { error = e.Message; }
                    catch (InvalidOperationException e) { error = e.Message; }
                    catch (IOException) { error = "无法读写安装目录，请检查剩余空间及文件占用。"; }
                    catch (Exception) { error = "操作未完成，请检查安装目录和权限后重试。"; }
                    finally { operation = ""; }
                });
                thread.Start();
                return true;
            }
        }

        void Progress(int value, string text)
        {
            lock (gate) {
                if (cancelling) throw new OperationCanceledException();
                label = text;
                percent = value;
            }
        }

        void Execute(Command cmd)
        {
            if (cmd.action == "install" || cmd.action == "update") {
                bool update = cmd.action == "update";
                if (update != installation.Installed) throw new InvalidOperationException("请刷新安装状态。");
                if (update && worker.Busy != "")
                    throw new InvalidOperationException("正在" + worker.Busy + "，请等任务结束后再更新。");
                if (!update) {
                    Progress(0, cmd.drive == "folder" ? "请在系统窗口中选择文件夹" : "准备安装目录");
                    if (!installation.Select(cmd.drive)) return;
                }
                installation.CheckRegistration();
                var packages = new Packages(installation, worker, Progress);
                var confirmed = offer;
                offer = null;
                updateMessage = "";
                notice = packages.Deploy(update ? confirmed : null);
                Progress(100, notice);
                return;
            }
            if (cmd.action == "exit") {
                worker.Stop(true);
                Close();
                return;
            }
            if (cmd.action == "uninstall") {
                if (String.IsNullOrEmpty(installation.Home)) throw new InvalidOperationException("未找到安装目录。");
                bool erase = cmd.confirmation == "删除课程数据";
                if (cmd.confirmation != "保留课程数据" && !erase) throw new InvalidOperationException("请确认是否保留课程数据。");
                installation.Check(installation.Home);
                Progress(15, "等待服务安全退出");
                worker.Stop(true);
                if (!String.IsNullOrEmpty(installation.Agent)) installation.Unregister();
                installation.Release = installation.Version = installation.Agent = null;
                installation.Save();
                Progress(40, "移除程序文件与下载缓存");
                installation.CleanReleases();
                installation.Remove("tools");
                installation.Remove("packages");
                if (erase) installation.Remove("data");
                installation.RemoveAgent(erase);
                Progress(100, erase ? "已卸载并清除课程数据。" : "已卸载，课程和学习记录已保留。");
                notice = label;
                Close();
                return;
            }
            if (!installation.Installed) throw new InvalidOperationException("请先选择位置安装。");
            switch (cmd.action) {
                case "skip":
                    if (offer == null || offer.version != cmd.version) throw new InvalidOperationException("请先检查更新。");
                    installation.Skipped = offer.version;
                    installation.Save();
                    offer = null;
                    updateMessage = "已跳过此版本，仍可手动检查。";
                    break;
                case "automatic":
                    if (!cmd.enabled.HasValue) throw new InvalidOperationException("请选择是否自动检查。");
                    installation.DisableChecks = !cmd.enabled.Value;
                    installation.Save();
                    break;
                case "start":
                case "resume":
                    Progress(0, "正在启动本机服务");
                    worker.Start(cmd.action == "start");
                    if (cmd.openReader && worker.Ready) Browse(Reader);
                    break;
                case "stop":
                    Progress(0, "正在保存并退出");
                    worker.Stop(true);
                    notice = "本机服务已停止。";
                    break;
                case "idle":
                    if (cmd.minutes == null) throw new InvalidOperationException("请选择闲置时间。");
                    worker.SetIdle(cmd.minutes.Value);
                    notice = "闲置设置已保存。";
                    break;
                case "startup":
                    if (cmd.enabled == null) throw new InvalidOperationException("请选择是否登录自启。");
                    installation.Register(cmd.enabled.Value);
                    notice = installation.Startup ? "登录时只启动轻量启动器。" : "已关闭登录自启。";
                    break;
                default: throw new InvalidOperationException("操作无效。");
            }
        }

        void Close()
        {
            exiting = true;
            // Let the last state poll report success before closing the listener.
            Thread.Sleep(2500);
            listener.Close();
        }
    }
}
