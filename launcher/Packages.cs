using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace LectureLens
{
    sealed class Package
    {
        public long size { get; set; }
        public string sha256 { get; set; }
        public string url { get; set; }
        public void Validate()
        {
            if (size < 1 || size > 512L * 1024 * 1024 || !Regex.IsMatch(sha256 ?? "", "^[0-9a-f]{64}$"))
                throw new InvalidDataException("发布清单无效，未安装。");
        }
    }

    sealed class Manifest
    {
        public int format { get; set; }
        public int build { get; set; }
        public string summary { get; set; }
        public string version { get; set; }
        public Package backend { get; set; }
        public Package launcher { get; set; }
    }

    sealed class Recipe
    {
        public Package python { get; set; }
    }

    sealed class Packages
    {
        const string Origin = "https://icebearhound.github.io/LectureLens/";
        readonly Installation install;
        readonly Worker worker;
        readonly Action<int, string> progress;

        public Packages(Installation cfg, Worker service, Action<int, string> report)
        {
            install = cfg; worker = service; progress = report;
        }

        static Stream Open(string source)
        {
#if SANDBOX_TEST
            if (source.StartsWith(Origin)) return File.OpenRead(Path.Combine(Installation.Test, "release", new Uri(source).Segments[new Uri(source).Segments.Length - 1]));
#endif
            var request = (HttpWebRequest)WebRequest.Create(source);
            request.AllowAutoRedirect = false;
            request.Timeout = 45000;
            request.ReadWriteTimeout = 45000;
            request.UserAgent = "LectureLens Windows";
            var response = (HttpWebResponse)request.GetResponse();
            if (response.StatusCode != HttpStatusCode.OK) {
                response.Close();
                throw new InvalidDataException("无法读取发布文件，请稍后再试。");
            }
            return response.GetResponseStream();
        }

        public static Manifest Latest()
        {
            using (var stream = Open(Origin + "windows.json?t=" + DateTime.UtcNow.Ticks))
            using (var reader = new StreamReader(stream, Encoding.UTF8)) {
                var text = new char[8192];
                int count = reader.ReadBlock(text, 0, text.Length);
                var m = new JavaScriptSerializer().Deserialize<Manifest>(new string(text, 0, count));
                if (count == text.Length || m == null || m.format != 1 || m.build < 0 || m.backend == null || m.launcher == null ||
                    !Regex.IsMatch(m.version ?? "", "^[a-f0-9]{7,40}$"))
                    throw new InvalidDataException("版本清单无效，请从官网重新下载启动器。");
                m.backend.Validate(); m.launcher.Validate();
                return m;
            }
        }

        // Distribution integrity is mandatory before extracting code or
        // registering an agent. Never execute a URL/path provided by the page.
        static bool Verified(string file, Package package)
        {
            if (!File.Exists(file) || new FileInfo(file).Length != package.size) return false;
            using (var data = File.OpenRead(file))
            using (var verifier = SHA256.Create()) {
                return Hex(verifier.ComputeHash(data)) == package.sha256;
            }
        }

        void Fetch(string source, Package package, string path, string label, int start, int end)
        {
            package.Validate();
            progress(start, label);
            if (Verified(path, package)) { progress(end, label); return; }
            string part = path + "." + Guid.NewGuid().ToString("N") + ".part";
            try {
                using (var verifier = SHA256.Create())
                using (var input = Open(source))
                using (var output = new FileStream(part, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    var buffer = new byte[131072];
                    long received = 0;
                    int read;
                    while ((read = input.Read(buffer, 0, buffer.Length)) > 0) {
                        received += read;
                        if (received > package.size) throw new InvalidDataException("下载超过预期长度。");
                        output.Write(buffer, 0, read);
                        verifier.TransformBlock(buffer, 0, read, null, 0);
                        progress(start + (int)((end - start) * received / package.size),
                            String.Format("{0} · {1:F1} / {2:F1} MB", label, received / 1000000.0, package.size / 1000000.0));
                    }
                    verifier.TransformFinalBlock(new byte[0], 0, 0);
                    if (received != package.size || Hex(verifier.Hash) != package.sha256)
                        throw new InvalidDataException("下载不完整或版本正在更新，请重试。");
                }
                if (File.Exists(path)) File.Replace(part, path, null);
                else File.Move(part, path);
            } finally { if (File.Exists(part)) File.Delete(part); }
        }

        static string Hex(byte[] bytes)
        {
            return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
        }

        static void Unpack(string zip, string target, string prefix)
        {
            string root = Path.GetFullPath(target) + Path.DirectorySeparatorChar;
            Directory.CreateDirectory(target);
            using (var bundle = ZipFile.OpenRead(zip)) {
                foreach (var entry in bundle.Entries) {
                    string file = entry.FullName;
                    if (!file.StartsWith(prefix, StringComparison.Ordinal) || file.Contains("\\") ||
                        file.Contains(":") || file.StartsWith("/") || file.Contains("../"))
                        throw new InvalidDataException("压缩包文件名无效。");
                    string path = Path.GetFullPath(Path.Combine(root, file));
                    if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("安装文件路径无效。");
                    if (String.IsNullOrEmpty(entry.Name)) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    entry.ExtractToFile(path, false);
                }
            }
        }

        void Components(string directory, Manifest info, string packages)
        {
            string version = "?v=" + info.version;
            string bundle = Path.Combine(directory, "app.zip");
            Fetch(Origin + "LectureLens-Backend.zip" + version, info.backend, bundle, "下载学习平台", 3, 11);
            progress(11, "解压学习平台");
            Unpack(bundle, directory, "LectureLens/");
            File.Delete(bundle);
            var release = Path.Combine(directory, "LectureLens", "release.json");
            var identity = new JavaScriptSerializer().Deserialize<Manifest>(File.ReadAllText(release));
            if (identity == null || identity.version != info.version || identity.build != info.build)
                throw new InvalidDataException("后端与发布版本不匹配，请重新检查更新。");
            string recipe = Path.Combine(directory, "LectureLens", "server", "runtime.lock.json");
            var py = new JavaScriptSerializer().Deserialize<Recipe>(File.ReadAllText(recipe)).python;
            if (py == null || !Regex.IsMatch(py.url ?? "", @"^https://www\.python\.org/ftp/python/3\.14\.\d+/python-3\.14\.\d+-embed-amd64\.zip$"))
                throw new InvalidDataException("未识别的 Python 版本，请更新启动器。");
            string interpreter = Path.Combine(packages, Path.GetFileName(py.url));
            Fetch(py.url, py, interpreter, "准备独立 Python 运行环境", 11, 21);
            progress(21, "解压独立 Python 运行环境");
            string runtime = Path.Combine(directory, "python");
            Unpack(interpreter, runtime, "");
            File.WriteAllText(Path.Combine(runtime, "python314._pth"),
                "python314.zip\n.\n..\\LectureLens\nLib\\site-packages\nLib\\site-packages\\win32\nLib\\site-packages\\win32\\lib\nimport site\n", Encoding.ASCII);
            progress(21, "准备文档转换与模型连接组件");
            Worker.Prepare(install, directory, Worker.Preparation.Components, line => {
                if (line == "LL:unpack") progress(83, "展开已校验的基础组件");
                if (!line.StartsWith("LL:bytes ")) return;
                string[] a = line.Split(' ');
                long done, total;
                if (a.Length == 3 && Int64.TryParse(a[1], out done) && Int64.TryParse(a[2], out total) && total > 0)
                    progress(21 + (int)(done * 61 / total), String.Format("准备基础组件 · {0:F0} / {1:F0} MB", done / 1000000.0, total / 1000000.0));
            });
            progress(88, "检查文档转换、数据库与 MCP 运行环境");
            Worker.Prepare(install, directory, Worker.Preparation.Check);
            string agent = install.AgentFile(info.version);
            if (!Verified(agent, info.launcher) && Verified(System.Windows.Forms.Application.ExecutablePath, info.launcher))
                File.Copy(System.Windows.Forms.Application.ExecutablePath, agent, true);
            else Fetch(Origin + "LectureLens-Launcher.exe" + version, info.launcher, agent, "准备轻量启动器", 89, 91);
        }

        public string Deploy(Manifest confirmed)
        {
            bool update = confirmed != null;
            progress(2, "检查官方发布版本");
            var info = Latest();
            if (update && (info.version != confirmed.version || info.build != confirmed.build ||
                info.backend.size != confirmed.backend.size || info.launcher.size != confirmed.launcher.size ||
                info.backend.sha256 != confirmed.backend.sha256 || info.launcher.sha256 != confirmed.launcher.sha256 ||
                info.version == install.Version || info.build <= install.Build))
                throw new InvalidDataException("发布版本已变化，请重新检查更新。");
            string next = "app-" + Guid.NewGuid().ToString("N");
            string previous = install.Release;
            string oldAgent = install.Agent;
            string oldVersion = install.Version;
            int oldBuild = install.Build;
            string target = install.Area(next);
            string preparing = Path.Combine(target, ".installing");
            File.WriteAllText(preparing, info.version);
            bool switched = false;
            bool restart = false;
            try {
                Components(target, info, install.Area("packages"));
                File.Delete(preparing);
                progress(92, "切换版本，保留原有课程");
                restart = worker.Ready;
                worker.Stop(false);
                switched = true;
                if (File.Exists(Path.Combine(install.Data, "study.sqlite"))) {
                    progress(94, "备份更新前的课程索引和学习记录");
                    Worker.Prepare(install, target, Worker.Preparation.Snapshot);
                }
                install.Release = next;
                install.Build = info.build;
                install.Version = install.Agent = info.version;
                progress(96, "启动本机服务");
                worker.Start(true);
                install.Register(install.Startup);
            } catch {
                if (switched) {
                    if (worker.Running) worker.Stop(false);
                    install.Release = previous; install.Agent = oldAgent; install.Version = oldVersion;
                    install.Build = oldBuild;
                    install.Save();
                    if (previous != null) {
                        install.Register(install.Startup);
                        if (restart) worker.Start(true);
                    }
                }
                install.Remove(next);
                throw;
            }
            try { install.CleanReleases(); }
            catch (Exception) { return "新版本已启动，旧版目录仍在使用，稍后可重试清理。"; }
            return update ? "已更新，课程和学习记录都在原位。" : "本机服务已就绪。";
        }
    }
}
