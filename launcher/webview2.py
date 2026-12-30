"""WebView2 от Microsoft: без него окно лаунчера не откроется. На Windows 11 уже есть, на старых ставим сами."""
import ctypes
import subprocess
import tempfile
import threading
import winreg
from pathlib import Path

import requests

SETUP = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"  # официальная ссылка Microsoft, около 2 МБ
CLIENT = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"


def installed() -> bool:
    for hive, path in ((winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\WOW6432Node\{CLIENT}"),
                       (winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\{CLIENT}"),
                       (winreg.HKEY_CURRENT_USER, rf"SOFTWARE\{CLIENT}")):
        try:
            with winreg.OpenKey(hive, path) as key:
                if winreg.QueryValueEx(key, "pv")[0] not in ("", "0.0.0.0"):
                    return True
        except OSError:
            pass
    return False


def _install():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        setup = Path(folder) / "MicrosoftEdgeWebview2Setup.exe"
        answer = requests.get(SETUP, timeout=(10, 60))
        answer.raise_for_status()
        setup.write_bytes(answer.content)
        subprocess.run([setup, "/silent", "/install"], timeout=900)


def _window(work, place=None):
    """Маленькое окно с бегущей полоской, пока идёт work()."""
    import clr
    clr.AddReference("System.Windows.Forms")
    clr.AddReference("System.Drawing")
    from System.Drawing import Color, ContentAlignment, Font, Point, Size
    from System.Threading import ApartmentState, Thread, ThreadStart
    from System.Windows.Forms import Application, Form, FormBorderStyle, FormStartPosition, Label, Panel, Timer

    def show():
        form = Form()
        form.Text, form.FormBorderStyle = "Nightfall", getattr(FormBorderStyle, "None")
        form.ClientSize, form.BackColor = Size(420, 112), Color.FromArgb(23, 22, 29)
        form.StartPosition = FormStartPosition.CenterScreen
        if place:
            form.StartPosition, form.Location = FormStartPosition.Manual, Point(*place)
        text = Label()
        text.Text, text.ForeColor, text.Font = "Ставлю WebView2 от Microsoft", Color.White, Font("Segoe UI Semibold", 11.0)
        text.SetBounds(28, 26, 364, 28)
        text.TextAlign = ContentAlignment.MiddleLeft
        track, bar = Panel(), Panel()
        track.BackColor, bar.BackColor = Color.FromArgb(45, 42, 56), Color.FromArgb(124, 92, 191)
        track.SetBounds(28, 70, 364, 6)
        bar.SetBounds(-110, 0, 110, 6)
        track.Controls.Add(bar)
        form.Controls.Add(text)
        form.Controls.Add(track)

        job = threading.Thread(target=work, daemon=True)
        timer = Timer()
        timer.Interval = 15

        def tick(*_):
            bar.Left = bar.Left + 4 if bar.Left < 364 else -110
            if not job.is_alive():
                timer.Stop()
                form.Close()

        timer.Tick += tick
        job.start()
        timer.Start()
        Application.Run(form)

    thread = Thread(ThreadStart(show))
    thread.SetApartmentState(ApartmentState.STA)
    thread.Start()
    thread.Join()


def setup():
    def work():
        try:
            _install()
        except (requests.RequestException, OSError, subprocess.SubprocessError):
            pass  # получилось или нет, решает installed()

    while not installed():
        _window(work)
        if not installed() and ctypes.windll.user32.MessageBoxW(
                None, "Не получилось поставить WebView2 от Microsoft. Проверь интернет.", "Nightfall", 0x15) != 4:
            return  # 0x15: «Повтор» и «Отмена», 4: нажали «Повтор»
