using System;
using System.Drawing;
using System.Windows.Forms;

namespace LectureLens
{
    // The tray and HTTP panel share the same Host and command gate. Neither
    // owns a second service or changes manual installations.
    sealed class Desktop : ApplicationContext
    {
        static readonly Color Ink = Color.FromArgb(32, 35, 55);
        static readonly Color Muted = Color.FromArgb(83, 93, 117);
        static readonly Color Accent = Color.FromArgb(96, 67, 223);
        static readonly Color Green = Color.FromArgb(24, 113, 83);
        static readonly Color Red = Color.FromArgb(162, 49, 62);

        readonly Func<PanelState> state;
        readonly Func<Command, bool> begin;
        readonly Icon brand = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        readonly NotifyIcon tray;
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly Form window = new Form();
        readonly Timer repaint = new Timer { Interval = 400 };
        readonly Label title = TextLine("", 19, Ink, true);
        readonly Label detail = TextLine("", 10, Muted);
        readonly Label feedback = TextLine("", 10, Muted);
        readonly Label address = TextLine("", 9, Muted);
        readonly ProgressBar progress = new ProgressBar { Dock = DockStyle.Fill, Margin = Padding.Empty, Visible = false };
        readonly Button power = ActionButton("停止服务", false);
        readonly Button course = ActionButton("打开课程", true);
        readonly Button update = ActionButton("检查更新", false);
        readonly ToolStripMenuItem summary = new ToolStripMenuItem { Enabled = false };
        readonly ToolStripMenuItem trayPower, trayCourse, trayUpdate, trayQuit;

        public Desktop(Func<PanelState> read, Func<Command, bool> send, string panel, string site)
        {
            state = read;
            begin = send;
            trayPower = new ToolStripMenuItem("启动服务", null, (s, e) => Power());
            EventHandler openCourse = (sender, e) => {
                var s = state();
                if (s.running) Host.Browse(site + "?launch");
                else if (CanPower(s)) Run("start");
            };
            trayCourse = new ToolStripMenuItem("打开课程", null, openCourse);
            trayUpdate = new ToolStripMenuItem("检查更新", null, (s, e) => { ShowPanel(false); Update(); });
            trayQuit = new ToolStripMenuItem("退出启动器", null, (s, e) => Run("exit"));
            menu.Items.AddRange(new ToolStripItem[] {
                summary, trayCourse, new ToolStripMenuItem("打开控制窗口", null, (s, e) => ShowPanel()),
                new ToolStripSeparator(), trayUpdate,
                new ToolStripMenuItem("网页设置", null, (s, e) => Host.Browse(panel)),
                new ToolStripSeparator(), trayPower, trayQuit
            });
            menu.Opening += (s, e) => Refresh();
            tray = new NotifyIcon { Icon = brand, Text = "LectureLens · 本机服务", ContextMenuStrip = menu, Visible = true };
            tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) ShowPanel(); };

            window.Text = "LectureLens · 本机服务";
            window.Icon = brand;
            window.AutoScaleMode = AutoScaleMode.Dpi;
            window.Font = new Font("Microsoft YaHei UI", 10);
            window.BackColor = Color.White;
            window.ForeColor = Ink;
            window.FormBorderStyle = FormBorderStyle.FixedSingle;
            window.StartPosition = FormStartPosition.CenterScreen;
            window.MaximizeBox = false;
            window.ClientSize = new Size(528, 266);

            var layout = new TableLayoutPanel {
                Dock = DockStyle.Fill, Padding = new Padding(24, 20, 24, 14), ColumnCount = 1, RowCount = 7
            };
            foreach (int height in new[] { 24, 37, 29, 44, 48, 8, 20 })
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
            var brandName = TextLine("LECTURELENS  /  本机控制", 10, Accent, true);
            layout.Controls.Add(brandName, 0, 0);
            layout.Controls.Add(title, 0, 1);
            layout.Controls.Add(detail, 0, 2);
            layout.Controls.Add(feedback, 0, 4);
            layout.Controls.Add(progress, 0, 5);
            layout.Controls.Add(address, 0, 6);

            var buttons = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = false, Margin = Padding.Empty };
            var settings = ActionButton("网页设置", false);
            power.Click += (s, e) => Power();
            course.Click += openCourse;
            update.Click += (s, e) => Update();
            settings.Click += (s, e) => Host.Browse(panel);
            buttons.Controls.AddRange(new Control[] { course, update, settings, power });
            layout.Controls.Add(buttons, 0, 3);
            window.Controls.Add(layout);
            window.FormClosing += (s, e) => {
                if (e.CloseReason != CloseReason.UserClosing && e.CloseReason != CloseReason.TaskManagerClosing)
                    return;
                e.Cancel = true;
                window.Hide();
            };
            window.VisibleChanged += (s, e) => repaint.Enabled = window.Visible;
            repaint.Tick += (s, e) => Refresh();
            // Create the dispatcher handle even if the app starts in the tray.
            var handle = window.Handle;
        }

        static Label TextLine(string value, float size, Color color, bool bold = false)
        {
            return new Label {
                Text = value, Dock = DockStyle.Fill, ForeColor = color, AutoEllipsis = true,
                Margin = Padding.Empty, TextAlign = ContentAlignment.MiddleLeft,
                Font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular)
            };
        }

        static Button ActionButton(string value, bool primary)
        {
            var button = new Button {
                Text = value, Size = new Size(110, 35), Margin = new Padding(0, 4, 10, 4),
                FlatStyle = FlatStyle.Flat, BackColor = primary ? Accent : Color.White,
                ForeColor = primary ? Color.White : Ink
            };
            button.FlatAppearance.BorderColor = primary ? Accent : Color.FromArgb(214, 217, 231);
            return button;
        }

        public void ShowPanel(bool check = true)
        {
            if (check && state().installed) begin(new Command { action = "autoCheck" });
            Refresh();
            if (!window.Visible) window.Show();
            if (window.WindowState == FormWindowState.Minimized) window.WindowState = FormWindowState.Normal;
            window.Activate();
        }

        void Run(string action)
        {
            if (!begin(new Command { action = action, openReader = action == "start" })) ShowPanel();
            Refresh();
        }

        void Power()
        {
            var s = state();
            if (CanPower(s)) Run(s.running ? "stop" : "start");
        }

        void Update()
        {
            var s = state();
            if (s.canCancel) { Run("cancel"); return; }
            if (s.available == "") { Run("check"); return; }
            var text = String.Format("{0} → {1}  ·  后端 {2:F1} MB\n{3}\n\n将重启本机服务，保留课程、学习记录和模型。请先保存更改，下载已导出的课程包。继续吗？",
                s.version, s.available, s.size / 1000000.0, s.summary);
            if (MessageBox.Show(window, text, "原地升级 LectureLens", MessageBoxButtons.OKCancel,
                                MessageBoxIcon.Information) == DialogResult.OK)
                begin(new Command { action = "update", version = s.available });
            Refresh();
        }

        static bool CanPower(PanelState s)
        {
            return s.installed && !s.exiting && s.operation == "" && s.busy == "" && (s.running || !s.alive);
        }

        void Refresh()
        {
            var s = state();
            string status = s.exiting ? "正在退出" : s.operation == "stop" ? "正在停止" :
                s.operation == "install" ? "正在安装" : s.operation == "update" ? "正在检查或更新" :
                s.operation == "uninstall" ? "正在卸载" :
                s.operation == "start" || s.operation == "resume" ? "正在启动" :
                s.running ? "服务运行中" : !s.installed ? "尚未安装" :
                s.alive ? "正在停止" : s.paused ? "服务已停止" : "服务待命";
            title.Text = summary.Text = status;
            title.ForeColor = s.running ? Green : Ink;
            detail.Text = s.operation == "install" ? "安装期间可以在网页中设置 AI 和翻译。" :
                s.busy != "" ? "正在" + s.busy + " · 任务结束后才可停止" :
                s.running ? "服务仅供这台电脑使用。" :
                !s.installed ? "在网页设置中选择安装位置。" :
                s.paused ? "手动停止后，课程页不会自动唤醒服务。" : "需要处理课程时再启动服务。";
            feedback.ForeColor = s.error != "" ? Red : Muted;
            feedback.Text = s.error != "" ? s.error :
                s.operation != "" && !s.exiting ? (s.label == "" ? "正在准备…" : s.label) +
                    (s.percent > 0 ? " · " + s.percent + "%" : "") :
                s.checking ? "正在检查更新…" :
                s.available != "" ? String.Format("发现新版 {0}  ·  后端 {1:F1} MB", s.available, s.size / 1000000.0) :
                s.notice != "" ? s.notice : s.updateMessage != "" ? s.updateMessage :
                "关闭窗口只会收回托盘，不会停止服务。";
            address.Text = s.installed ? s.site + "   ·   版本 " + s.version : "";
            bool measured = s.operation != "" && s.percent > 0;
            progress.Style = measured ? ProgressBarStyle.Continuous : ProgressBarStyle.Marquee;
            if (measured) progress.Value = s.percent;
            progress.Visible = !s.exiting && (s.operation != "" || s.busy != "" || (s.alive && !s.running));
            // Keep opening a course primary; never turn that button into Stop
            // as soon as the service becomes ready.
            course.Text = s.running ? "打开课程" : "启动服务";
            power.Visible = trayCourse.Visible = s.running;
            trayPower.Text = s.running ? "停止服务" : "启动服务";
            power.Enabled = trayPower.Enabled = CanPower(s);
            update.Text = s.canCancel ? "取消下载" : s.checking ? "检查中…" :
                s.available != "" ? "立即更新" : "检查更新";
            trayUpdate.Text = s.available != "" && !s.canCancel && !s.checking ?
                "更新到 " + s.available : update.Text;
            update.ForeColor = s.available == "" ? Ink : Accent;
            update.Enabled = trayUpdate.Enabled = s.canCancel || (s.installed && !s.exiting &&
                s.operation == "" && !s.checking && (s.available == "" || s.busy == ""));
            course.Enabled = trayCourse.Enabled = s.running ? !s.exiting && s.operation == "" : CanPower(s);
            trayQuit.Enabled = !s.exiting && s.operation == "" && s.busy == "";
        }

        public void Finish()
        {
            try { window.BeginInvoke(new Action(ExitThread)); }
            catch (InvalidOperationException) { } // The Windows session already ended.
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) {
                tray.Visible = false;
                tray.Dispose();
                menu.Dispose();
                repaint.Dispose();
                window.Dispose();
                brand.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
