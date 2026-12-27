using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace LectureLens
{
    // No browser-supplied path becomes an install or deletion target. The
    // browser chooses a drive id; the native picker returns any other parent.
    sealed class Installation
    {
        public string Home { get; set; }
        public string Owner { get; set; }
        public string Release { get; set; }
        public string Version { get; set; }
        public int Build { get; set; }
        public bool DisableChecks { get; set; }
        public string Skipped { get; set; }
        public string Agent { get; set; }
        public bool Startup { get; set; }
        public int Idle { get; set; }

        public Installation() { Idle = 15; }
        const string Mark = ".lecture-owner";
        const string Protocol = @"Software\Classes\lecturelens";
        const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string Label = "LectureLens Launcher";
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
#if SANDBOX_TEST
        public static readonly string Test = Path.GetFullPath(Environment.GetEnvironmentVariable("LL_TEST_AREA"));
        static readonly string Control = Path.Combine(Test, "control");
        static readonly string Local = Path.Combine(Test, "programs");
#else
        static readonly string Local = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
        static readonly string Control = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LectureLens", "Launcher");
#endif
        static readonly string FileName = Path.Combine(Control, "install.json");

        public bool Installed { get { return !String.IsNullOrEmpty(Release); } }
        public string Data { get { return Path.Combine(Home, "data"); } }

        public static Installation Load()
        {
            if (!File.Exists(FileName)) return new Installation();
            var value = new JavaScriptSerializer().Deserialize<Installation>(File.ReadAllText(FileName));
            if (value == null || !Regex.IsMatch(value.Owner ?? "", "^[a-f0-9]{32}$") ||
                !Path.IsPathRooted(value.Home) || !Regex.IsMatch(Path.GetFileName(value.Home), @"^LectureLens( \(\d+\))?$"))
                throw new InvalidDataException("找不到原安装记录。请先检查原来的安装盘。");
            return value;
        }

        // Old launchers didn't save the build number of the first numbered ZIP.
        public int InstalledBuild()
        {
            if (Build > 0) return Build;
            string file = Path.Combine(Folder(Release), "LectureLens", "release.json");
            if (!File.Exists(file)) return 0;
            var meta = new JavaScriptSerializer().Deserialize<Manifest>(File.ReadAllText(file));
            if (meta == null || meta.version != Version) throw new InvalidDataException("请核对原安装版本。");
            return meta.build;
        }

        public void Save()
        {
            Directory.CreateDirectory(Control);
            Guard(Control);
            string temp = FileName + ".new";
            var json = new JavaScriptSerializer().Serialize(new {
                Home, Owner, Release, Version, Agent, Startup, Idle, Build, DisableChecks, Skipped
            });
            File.WriteAllText(temp, json, Utf8);
            if (File.Exists(FileName)) File.Replace(temp, FileName, null);
            else File.Move(temp, FileName);
        }

        static IEnumerable<DriveInfo> Drives()
        {
#if SANDBOX_TEST
            return new DriveInfo[0];
#else
            return DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed && d.IsReady);
#endif
        }

        public static object[] Choices()
        {
            var items = new List<object>();
            foreach (var drive in Drives()) {
                try { items.Add(new { id = drive.Name, free = drive.AvailableFreeSpace }); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            return items.ToArray();
        }

        static string Browse()
        {
#if SANDBOX_TEST
            return Path.Combine(Test, "folder");
#else
            string result = null;
            var thread = new Thread(() => {
                using (var dialog = new FolderBrowserDialog()) {
                    dialog.Description = "选择要存放 LectureLens 的文件夹，确定后将新建独立子目录并开始安装";
                    dialog.ShowNewFolderButton = true;
                    if (dialog.ShowDialog() == DialogResult.OK) result = dialog.SelectedPath;
                }
            });
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            thread.Join();
            return result;
#endif
        }

        public bool Select(string choice)
        {
            if (Home != null) {
                if (choice != "reuse") throw new InvalidOperationException("请使用已保存的安装位置。");
                Check(Home);
                return true;
            }
            string parent;
            if (choice == "folder") parent = Browse();
            else if (choice == "local") parent = Directory.CreateDirectory(Local).FullName;
            else {
                var drive = Drives().FirstOrDefault(d => d.Name == choice);
                if (drive == null) throw new InvalidOperationException("请选择列表中的本机磁盘。");
                parent = drive.Name;
            }
            if (String.IsNullOrEmpty(parent)) return false;
            parent = Path.GetFullPath(parent);
            if (!Directory.Exists(parent) || parent.StartsWith(@"\\") ||
                new DriveInfo(Path.GetPathRoot(parent)).DriveType != DriveType.Fixed)
                throw new InvalidOperationException("请选择这台电脑上的固定磁盘或文件夹。");
            Guard(parent);
            if (new DriveInfo(Path.GetPathRoot(parent)).AvailableFreeSpace < 1200L * 1024 * 1024)
                throw new InvalidOperationException("磁盘空间不足，请至少留出 1.2 GB。");
            string root = Path.Combine(parent, "LectureLens");
            for (int n = 2; Directory.Exists(root) || File.Exists(root); ++n)
                root = Path.Combine(parent, "LectureLens (" + n + ")");
            if (root.Length > 145) throw new InvalidOperationException("此路径过长，请选靠近磁盘根目录的位置。");
            // Create in a unique private sibling and use a no-overwrite rename.
            string id = Guid.NewGuid().ToString("N");
            string pending = Path.Combine(parent, ".LectureLens-" + id);
            Directory.CreateDirectory(pending);
            File.WriteAllText(Path.Combine(pending, Mark), id, Utf8);
            Directory.Move(pending, root);
            Home = root;
            Owner = id;
            Save();
            return true;
        }

        static void Guard(string path)
        {
            var d = new DirectoryInfo(Path.GetFullPath(path));
            for (; d != null; d = d.Parent)
                if ((d.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("该路径含目录链接，请选择普通本地文件夹。");
        }

        public void Check(string path)
        {
            Guard(path);
            string marker = Path.Combine(path, Mark);
            if (!File.Exists(marker) || (File.GetAttributes(marker) & FileAttributes.ReparsePoint) != 0 ||
                File.ReadAllText(marker) != Owner)
                throw new InvalidOperationException("无法确认安装目录的归属。请检查原磁盘和目录，未改动现有文件。");
        }

        public string Area(string name)
        {
            Check(Home);
            if (!Regex.IsMatch(name, @"^(data|packages|tools|app-[a-f0-9]{32})$"))
                throw new InvalidOperationException("无效的组件目录。");
            string path = Path.Combine(Home, name);
            if (!Directory.Exists(path)) {
                Directory.CreateDirectory(path);
                File.WriteAllText(Path.Combine(path, Mark), Owner, Utf8);
            }
            Check(path);
            return path;
        }

        public string Folder(string release)
        {
            if (!Regex.IsMatch(release ?? "", "^app-[a-f0-9]{32}$"))
                throw new InvalidOperationException("未安装本机服务。");
            Check(Home);
            string folder = Path.Combine(Home, release);
            Check(folder);
            return folder;
        }

        static void CheckTree(string path)
        {
            foreach (string f in Directory.EnumerateFileSystemEntries(path)) {
                var flags = File.GetAttributes(f);
                if ((flags & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("安装目录中有链接，已停止清理，请先移走链接。");
                if ((flags & FileAttributes.Directory) != 0) CheckTree(f);
            }
        }

        public void Remove(string name)
        {
            Check(Home);
            if (!Regex.IsMatch(name ?? "", @"^(data|packages|tools|app-[a-f0-9]{32})$"))
                throw new InvalidOperationException("无效的组件目录。");
            var path = Path.GetFullPath(Path.Combine(Home, name));
            if (!Directory.Exists(path)) return;
            if (!String.Equals(Path.GetDirectoryName(path), Home, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("请检查安装位置。");
            Check(path);
            CheckTree(path);
            Directory.Delete(path, true);
        }

        public void CleanReleases()
        {
            Check(Home);
            foreach (string dir in Directory.GetDirectories(Home, "app-*")) {
                string name = Path.GetFileName(dir);
                if (name == Release || !Regex.IsMatch(name, "^app-[a-f0-9]{32}$")) continue;
                if (File.Exists(Path.Combine(dir, Mark))) Remove(name);
            }
        }

        public string AgentFile(string version)
        {
            Guard(Control);
            if (!Regex.IsMatch(version ?? "", "^[a-f0-9]{7,40}$"))
                throw new InvalidOperationException("无效的发布版本。");
            return Path.Combine(Control, "LectureLens-" + version + ".exe");
        }

        public void CheckRegistration()
        {
#if !SANDBOX_TEST
            using (var key = Registry.CurrentUser.OpenSubKey(Protocol)) {
                if (key != null && !Object.Equals(key.GetValue("LectureLensOwner"), Owner))
                    throw new InvalidOperationException("系统中的 lecturelens 协议已被占用，未替换原有配置。");
            }
            using (var key = Registry.CurrentUser.OpenSubKey(Run)) {
                object prior = key == null ? null : key.GetValue(Label);
                if (prior != null && !Regex.IsMatch(prior.ToString(), "^\"" + Regex.Escape(Control)
                    + @"\\LectureLens-[a-f0-9]{7,40}\.exe"" --background$", RegexOptions.IgnoreCase))
                    throw new InvalidOperationException("同名登录启动项已存在，未改动其他程序的设置。");
            }
#endif
        }

        public void Register(bool enabled)
        {
            CheckRegistration();
            string file = AgentFile(Agent);
            if (!File.Exists(file)) throw new InvalidOperationException("启动器文件不存在，请重新安装。");
#if !SANDBOX_TEST
            using (var key = Registry.CurrentUser.CreateSubKey(Protocol)) {
                key.SetValue("LectureLensOwner", Owner);
                key.SetValue("", "URL:LectureLens");
                key.SetValue("URL Protocol", "");
                using (var action = key.CreateSubKey(@"shell\open\command"))
                    action.SetValue("", "\"" + file + "\" --wake");
            }
            using (var key = Registry.CurrentUser.CreateSubKey(Run)) {
                if (enabled) key.SetValue(Label, "\"" + file + "\" --background");
                else key.DeleteValue(Label, false);
            }
#endif
            Startup = enabled;
            Save();
        }

        public void Unregister()
        {
#if !SANDBOX_TEST
            string file = AgentFile(Agent);
            using (var key = Registry.CurrentUser.OpenSubKey(Run, true))
                if (key != null && (string)key.GetValue(Label) == "\"" + file + "\" --background")
                    key.DeleteValue(Label, false);
            bool ours;
            using (var root = Registry.CurrentUser.OpenSubKey(Protocol))
                using (var key = Registry.CurrentUser.OpenSubKey(Protocol + @"\shell\open\command"))
                    ours = root != null && Object.Equals(root.GetValue("LectureLensOwner"), Owner)
                        && key != null && Object.Equals(key.GetValue(""), "\"" + file + "\" --wake");
            if (ours) Registry.CurrentUser.DeleteSubKeyTree(Protocol, false);
#endif
            Startup = false;
            Save();
        }

        public void RemoveAgent(bool erase)
        {
            Guard(Control);
            foreach (string file in Directory.GetFiles(Control, "LectureLens-*.exe")) {
                if (!Regex.IsMatch(Path.GetFileName(file), @"^LectureLens-[a-f0-9]{7,40}\.exe$")) continue;
                if (String.Equals(file, Application.ExecutablePath, StringComparison.OrdinalIgnoreCase)) {
                    // Windows locks the running image until this process exits.
                    // Retire it into the user's temporary directory, not an autorun.
                    string dest = Path.Combine(Path.GetTempPath(), "LectureLens-" + Guid.NewGuid().ToString("N") + ".tmp");
                    File.Move(file, dest);
                } else File.Delete(file);
            }
            if (erase) {
                Check(Home);
                File.Delete(Path.Combine(Home, Mark));
                if (!Directory.EnumerateFileSystemEntries(Home).Any()) Directory.Delete(Home);
                File.Delete(FileName);
            }
        }
    }
}
