using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;

namespace LectureLens
{
    // Only the child started here is controllable. A manually launched 7315
    // service, or any other process using a port, is never stopped.
    sealed class Worker
    {
        public enum Preparation { Components, Check, Snapshot }
        readonly Installation install;
        readonly ManualResetEvent change = new ManualResetEvent(false);
        Process child;
        volatile bool ready;
        volatile string busy = "";
        volatile bool refused;
        public bool Paused { get; private set; }
        public bool Running {
            get {
                var process = child;
                try { return process != null && !process.HasExited; }
                catch (InvalidOperationException) { return false; } // disposed after exit
            }
        }
        public bool Ready { get { return ready && Running; } }
        public string Busy { get { return Running ? busy : ""; } }

        public Worker(Installation cfg) { install = cfg; }

        static Process Python(Installation cfg, string directory, string args, bool probe)
        {
            var python = Path.Combine(directory, "python");
            var setup = new ProcessStartInfo {
                FileName = Path.Combine(python, "python.exe"),
                WorkingDirectory = Path.Combine(directory, "LectureLens"),
                Arguments = "-s -X utf8 -m server." + args,
                CreateNoWindow = true, UseShellExecute = false,
                RedirectStandardInput = true, RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = new UTF8Encoding(false),
                StandardErrorEncoding = new UTF8Encoding(false)
            };
            setup.EnvironmentVariables["LECTURELENS_HOME"] = probe ? Path.Combine(directory, "probe") : cfg.Area("data");
            setup.EnvironmentVariables["LECTURELENS_TOOLS"] = cfg.Area("tools");
            setup.EnvironmentVariables["PATH"] = Path.Combine(python, "node") + ";" + setup.EnvironmentVariables["PATH"];
            return new Process { StartInfo = setup };
        }

        public static void Prepare(Installation cfg, string directory, Preparation stage, Action<string> report = null)
        {
            bool snapshot = stage == Preparation.Snapshot, check = stage == Preparation.Check;
            string action = snapshot ? "managed --snapshot" : check ? "managed --check" : "win_runtime";
            using (var task = Python(cfg, directory, action, !snapshot)) {
                task.Start();
                task.BeginErrorReadLine();
                string line, error = null;
                bool ok = false;
                while ((line = task.StandardOutput.ReadLine()) != null) {
                    if (line.StartsWith("LL:error ")) error = line.Substring(9);
                    else if (line == "LL:checked") ok = true;
                    else if (report != null) report(line);
                }
                task.WaitForExit();
                if (snapshot && (task.ExitCode != 0 || !ok))
                    throw new InvalidOperationException("无法备份更新前的资料库，已保留原版本。请检查磁盘空间和文件权限。");
                if (task.ExitCode != 0 || (check && !ok))
                    throw new InvalidOperationException(error ?? (check ? "运行检查未通过。请确认系统为 Windows 10 或 11 x64。" : "基础组件安装失败，请检查网络与磁盘空间后重试。"));
            }
        }

        public void Start(bool request)
        {
            if (!request && Paused) throw new InvalidOperationException("服务已手动停止，请从面板启动。");
            if (Ready) return;
            if (Running && !child.WaitForExit(10000))
                throw new InvalidOperationException("服务仍在启动或关闭，请稍后重试。");
            var previous = child;
            child = null;
            if (previous != null) previous.Dispose();
            var directory = install.Folder(install.Release);
            var task = Python(install, directory, "managed --port " + Host.Service + " --launcher " + Host.Port + " --idle " + install.Idle, false);
            change.Reset();
            ready = false;
            busy = "";
            Paused = false;
            task.EnableRaisingEvents = true;
            task.Exited += (s, e) => { if (task == child) { ready = false; change.Set(); } };
            task.OutputDataReceived += (s, e) => {
                string line = e.Data;
                if (task != child || line == null) return;
                if (line == "LL:ready") { ready = true; change.Set(); }
                else if (line == "LL:stopping" || line == "LL:idle") ready = false;
                else if (line.StartsWith("LL:busy ")) busy = line.Substring(8);
                else if (line.StartsWith("LL:refused ")) { busy = line.Substring(11); refused = true; change.Set(); }
            };
            try { task.Start(); }
            catch { task.Dispose(); throw; }
            child = task;
            task.BeginOutputReadLine();
            task.BeginErrorReadLine();
            if (task.HasExited || !change.WaitOne(60000) || !Ready)
                throw new InvalidOperationException("服务未能启动，请检查端口 " + Host.Service + " 是否已被占用。");
        }

        public void SetIdle(int minutes)
        {
            if (minutes != 0 && minutes != 5 && minutes != 15 && minutes != 30 && minutes != 60)
                throw new InvalidOperationException("请选择列表中的闲置时间。");
            if (Ready) child.StandardInput.WriteLine("idle " + minutes);
            install.Idle = minutes;
            install.Save();
        }

        public void Stop(bool manual)
        {
            if (Running) {
                change.Reset();
                refused = false;
                if (Running) {
                    try { child.StandardInput.WriteLine("stop"); }
                    catch (IOException) { if (!child.HasExited) throw; }
                }
                if (Running && !change.WaitOne(45000)) throw new InvalidOperationException("服务还在处理请求，未强制关闭。");
                if (refused && Running) throw new InvalidOperationException("正在" + busy + "，请等任务结束后再操作。");
                if (!child.WaitForExit(5000)) throw new InvalidOperationException("正在退出，请稍后重试。");
            }
            Paused = manual;
        }
    }
}
