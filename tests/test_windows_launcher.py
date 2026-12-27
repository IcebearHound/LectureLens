"""Win64 only. Isolated local controller; no real registration, network downloads or user library."""

from http.client import HTTPConnection
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest

from scripts.windows_release import compile_launcher, publish


@unittest.skipUnless(os.name == "nt", "Windows Launcher")
class WindowsLauncher(unittest.TestCase):
    def test_closing_native_window_keeps_controller_running(self):
        import ctypes
        from ctypes import wintypes

        ui = ctypes.WinDLL("user32", use_last_error=True)
        ui.FindWindowW.argtypes = (wintypes.LPCWSTR, wintypes.LPCWSTR)
        ui.FindWindowW.restype = wintypes.HWND
        ui.IsWindowVisible.argtypes = (wintypes.HWND,)
        ui.IsWindow.argtypes = (wintypes.HWND,)
        ui.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
        with TemporaryDirectory() as directory:
            root = Path(directory)
            exe = root / "native.exe"
            compile_launcher(exe, test=True)
            process = subprocess.Popen(
                [exe, "--background"],
                env={**os.environ, "LL_TEST_AREA": str(root), "LL_TEST_TRAY": "1"},
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            port = 47314
            origin = f"http://127.0.0.1:{port}"
            try:
                for _ in range(100):
                    window = ui.FindWindowW(None, "LectureLens · 本机服务")
                    if window and ui.IsWindowVisible(window):
                        break
                    self.assertIsNone(process.poll(), "launcher exited before showing the native window")
                    time.sleep(0.05)
                else:
                    self.fail("native control window did not appear")
                owner = wintypes.DWORD()
                ui.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
                ui.GetWindowThreadProcessId(window, ctypes.byref(owner))
                self.assertEqual(owner.value, process.pid)
                self.assertTrue(ui.PostMessageW(window, 0x0112, 0xF060, 0))  # WM_SYSCOMMAND / SC_CLOSE
                for _ in range(100):
                    if not ui.IsWindowVisible(window):
                        break
                    time.sleep(0.05)
                self.assertFalse(ui.IsWindowVisible(window))
                self.assertTrue(ui.IsWindow(window), "close should hide the window, not destroy it")
                conn = HTTPConnection("127.0.0.1", port, timeout=4)
                try:
                    conn.request(
                        "POST", "/control", '{"action":"exit"}',
                        {"Origin": origin, "Content-Type": "application/json", "X-LectureLens": "1"},
                    )
                    res = conn.getresponse()
                    self.assertEqual(res.status, 202)
                    res.read()
                finally:
                    conn.close()
                self.assertEqual(process.wait(timeout=10), 0)
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=10)

    def test_nonblocking_control_pipe_does_not_stall_spawn(self):
        # Do not send any command until the worker has finished: this caught
        # an inherited, blocking console read stalling the very first import.
        code = """
from concurrent.futures import ProcessPoolExecutor
from server.managed import _pipe
commands = _pipe()
assert next(commands) == ''
with ProcessPoolExecutor(max_workers=2) as pool:
    assert list(pool.map(abs, (-42, 314))) == [42, 314]
"""
        with subprocess.Popen(
            [sys.executable, "-c", code], stdin=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW
        ) as child:
            try:
                self.assertEqual(child.wait(timeout=20), 0)
            finally:
                child.stdin.close()

    def test_only_explicit_local_commands_and_verified_installs(self):
        port = 47314
        origin = f"http://127.0.0.1:{port}"
        with socket.socket() as sock:
            if not sock.connect_ex(("127.0.0.1", port)):
                self.skipTest("isolated test port is already in use")
        with TemporaryDirectory() as directory:
            test = Path(directory).resolve()
            family = test / "folder" / "LectureLens"
            family.mkdir(parents=True)
            unrelated = family / "notes.txt"
            unrelated.write_text("mine")
            exe = test / "panel.exe"
            compile_launcher(exe, test=True)
            release = test / "release"
            release.mkdir()
            bundle = release / "LectureLens-Backend.zip"
            bundle.write_bytes(b"verified")
            publish(release, exe, "deadbee")
            bundle.write_bytes(b"tampered")
            process = subprocess.Popen(
                [exe],
                env={**os.environ, "LL_TEST_AREA": str(test)},
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            headers = {"Origin": origin, "Content-Type": "application/json", "X-LectureLens": "1"}

            def request(path, payload=None, extra=None):
                conn = HTTPConnection("127.0.0.1", port, timeout=4)
                try:
                    conn.request(
                        "GET" if payload is None else "POST",
                        path,
                        json.dumps(payload) if payload is not None else None,
                        headers=headers if extra is None else extra,
                    )
                    res = conn.getresponse()
                    return res.status, res.read()
                finally:
                    conn.close()

            def status():
                self.assertIsNone(process.poll())
                return json.loads(request("/state")[1])

            def settled():
                for _ in range(150):
                    s = status()
                    if not s["operation"] and not s["checking"]:
                        return s
                    time.sleep(0.05)
                self.fail("installation did not finish")

            try:
                for _ in range(100):
                    try:
                        status()
                        break
                    except OSError:
                        time.sleep(0.1)
                self.assertFalse(status()["installed"])
                self.assertEqual(request("/state", extra={})[0], 403)
                public = {**headers, "Origin": "https://icebearhound.github.io"}
                probe = json.loads(request("/probe", extra=public)[1])
                self.assertEqual(set(probe), {"app", "installed", "ready"})
                self.assertEqual(request("/control", {"action": "install", "drive": "local"}, public)[0], 403)
                request("/control", {"action": "install", "drive": str(family)})
                self.assertFalse(settled()["home"])
                request("/control", {"action": "install", "drive": "folder"})
                s = settled()
                self.assertIn("下载不完整", s["error"])
                self.assertFalse(s["installed"])
                self.assertEqual(Path(s["home"]), test / "folder" / "LectureLens (2)")
                self.assertEqual(unrelated.read_text(), "mine")
                self.assertFalse(list(Path(s["home"]).glob("app-*")))
                request("/control", {"action": "uninstall", "confirmation": "yes"})
                self.assertIn("确认", settled()["error"])
                self.assertTrue(Path(s["home"]).is_dir())
                # Simulate a previously installed copy. No working Python
                # runtime is needed to test checks and pre-switch failures.
                request("/control", {"action": "exit"})
                self.assertEqual(process.wait(timeout=10), 0)
                record = test / "control/install.json"
                previous = json.loads(record.read_bytes())
                previous.update(Release="app-" + "a" * 32, Version="1234567", Build=3)
                record.write_text(json.dumps(previous))
                publish(release, exe, "deadbee", 4, "新版")
                process = subprocess.Popen(
                    [exe],
                    env={**os.environ, "LL_TEST_AREA": str(test)},
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
                for _ in range(100):
                    try:
                        status()
                        break
                    except OSError:
                        time.sleep(0.1)
                upgrade = {"action": "update", "version": "deadbee"}
                self.assertEqual(request("/control", upgrade)[0], 409)
                request("/control", {"action": "autoCheck"})
                offer = settled()
                self.assertEqual(offer["version"], "1234567")
                self.assertEqual(offer["available"], "deadbee")
                self.assertEqual(offer["summary"], "新版")
                self.assertEqual(offer["size"], bundle.stat().st_size)
                self.assertFalse(list(Path(s["home"]).glob("app-*")))
                self.assertEqual(request("/control", upgrade, public)[0], 403)
                self.assertEqual(request("/control", {"action": "update"})[0], 409)
                request("/control", dict(upgrade, action="skip"))
                self.assertFalse(settled()["available"])
                request("/control", {"action": "check"})
                self.assertEqual(settled()["available"], "deadbee")
                publish(release, exe, "abc1234", 5)
                request("/control", upgrade)
                self.assertIn("已变化", settled()["error"])
                publish(release, exe, "abc1234", 2)
                request("/control", {"action": "check"})
                self.assertFalse(settled()["available"])
                publish(release, exe, "deadbee", 4)
                request("/control", {"action": "check"})
                self.assertTrue(settled()["available"])
                bundle.write_bytes(b"corrupt!")
                request("/control", upgrade)
                failure = settled()
                self.assertIn("下载不完整", failure["error"])
                self.assertEqual(failure["version"], "1234567")
                self.assertFalse(list(Path(s["home"]).glob("app-*")))
                request("/control", {"action": "uninstall", "confirmation": "删除课程数据"})
                self.assertEqual(process.wait(timeout=15), 0)
                self.assertFalse(Path(s["home"]).exists())
                self.assertEqual(unrelated.read_text(), "mine")
            finally:
                if process.poll() is None:
                    # The sandbox never hosts a live backend or user data.
                    process.terminate()
                    process.wait(timeout=10)
