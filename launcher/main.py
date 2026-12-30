"""Окно лаунчера Nightfall: настройки, ссылки и связь интерфейса с движком."""
import ctypes
import json
import os
import re
import subprocess
import sys
import webbrowser
from pathlib import Path

import webview

import webview2
from engine import Engine

HERE = Path(__file__).parent
# не в %APPDATA%: если лаунчер открыт из приложения-пакета Windows, там подсовывается отдельная копия папки
CONFIG = Path.home() / ".nightfall" / "launcher.json"
OLD_CONFIG = Path(os.environ["APPDATA"]) / "NightfallLauncher" / "config.json"
MIN_JAVA = 21

LINKS = {
    "discord": "",  # ссылки пока нет, кнопка неактивна
    "telegram": "https://t.me/nightfall_dlc",
    "repo": "https://github.com/vladdysslaavv/NightfalI/releases",
    "fabric": "https://fabricmc.net/use/",
    "fabric_api": "https://modrinth.com/mod/fabric-api/version/0.141.6+1.21.11",
    "ias": "https://modrinth.com/mod/in-game-account-switcher/version/9.0.8+1.21.11-fabric",
    "sodium": "https://modrinth.com/mod/sodium/version/mc1.21.11-0.8.13-fabric",
    "sodium_extra": "https://modrinth.com/mod/sodium-extra/version/mc1.21.11-0.9.1+fabric",
    "java": "https://www.oracle.com/java/technologies/downloads/#java25",
}


def total_ram_gb() -> int:
    kb = ctypes.c_ulonglong()
    ctypes.windll.kernel32.GetPhysicallyInstalledSystemMemory(ctypes.byref(kb))
    return kb.value // 1024**2 or 8


def java_version(folder: str) -> int | None:
    """Старшая версия Java в папке или None, если её там нет."""
    exe = Path(folder) / "bin" / "java.exe"
    if not exe.is_file():
        return None
    try:
        out = subprocess.run([exe, "-version"], capture_output=True, text=True, timeout=15,
                             creationflags=subprocess.CREATE_NO_WINDOW).stderr
    except (OSError, subprocess.TimeoutExpired):
        return None
    m = re.search(r'version "(?:1\.)?(\d+)', out)
    return int(m[1]) if m else None


def find_java(folder: str) -> tuple[str, int | None]:
    """Папка Java рядом с выбранной: сама она, её родитель (выбрали bin) или самая новая внутри."""
    here = Path(folder)
    for home in (here, here.parent):
        if version := java_version(str(home)):
            return str(home), version
    inside = [(v, str(d)) for d in here.iterdir() if d.is_dir() and (v := java_version(str(d)))]
    return max(inside)[::-1] if inside else (folder, None)


class Api:
    def __init__(self):
        self._window = None  # с подчёркиванием, чтобы pywebview не отдавал окно в JS
        self._ram_max = max(4, total_ram_gb())
        self._java_error = ""
        self._cfg = {"root": r"C:\Nightfall", "ram": min(6, self._ram_max), "java": "25", "java_path": "", "close": False}
        try:
            saved = json.loads((CONFIG if CONFIG.is_file() else OLD_CONFIG).read_text("utf-8"))
            self._cfg.update({k: v for k, v in saved.items() if type(v) is type(self._cfg.get(k))})
        except (OSError, ValueError, AttributeError):
            pass
        self._cfg["ram"] = max(2, min(self._ram_max, self._cfg["ram"]))
        self._engine = Engine(self._cfg)

    def _save(self, **changes):
        self._cfg.update(changes)
        CONFIG.parent.mkdir(parents=True, exist_ok=True)
        part = CONFIG.with_suffix(".part")
        part.write_text(json.dumps(self._cfg, ensure_ascii=False, indent=2), "utf-8")
        part.replace(CONFIG)
        return self.config()

    def _pick_folder(self, start: str) -> str | None:
        picked = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=start if os.path.isdir(start) else "")
        return os.path.normpath(picked[0]) if picked else None

    # --- вызывается из интерфейса ---
    def state(self):
        return self._engine.state()

    def config(self):
        return {**self._cfg, "ram_max": self._ram_max, "java_error": self._java_error, "discord": bool(LINKS["discord"])}

    def set_ram(self, gb):
        return self._save(ram=max(2, min(self._ram_max, int(gb))))

    def pick_root(self):
        folder = self._pick_folder(self._cfg["root"])
        if folder and not self._engine.busy():
            self._save(root=folder)
            self._engine.refresh()
        return self.config()

    def set_close(self, on):
        return self._save(close=bool(on))

    def set_java(self, kind):
        self._java_error = ""
        return self._save(java="own" if kind == "own" else "25")

    def pick_java(self):
        folder = self._pick_folder(self._cfg["java_path"])
        if not folder:
            return self.config()
        folder, version = find_java(folder)
        if version is None:
            self._java_error = "В этой папке нет Java"
        elif version < MIN_JAVA:
            self._java_error = f"Это Java {version}, а нужна {MIN_JAVA} или новее"
        else:
            self._java_error = ""
            return self._save(java_path=folder)
        return self.config()

    def play(self, skip_update=False):
        self._engine.play(bool(skip_update))

    def stop(self):
        self._engine.stop()

    def open_log(self):
        if self._engine.log_path.is_file():
            os.startfile(self._engine.log_path)

    def open_link(self, name):
        if LINKS.get(name):
            webbrowser.open(LINKS[name])

    def minimize(self):
        self._window.minimize()

    def close(self):
        self._window.destroy()


def on_shown(window):
    # pywebview снимает рамку уже после расчёта размера, и окно выходит меньше заданного
    window.resize(960, 680)
    # скругление средствами Windows 11; в Windows 10 просто не сработает
    try:
        ctypes.windll.dwmapi.DwmSetWindowAttribute(
            ctypes.c_void_p(window.native.Handle.ToInt64()), 33, ctypes.byref(ctypes.c_int(2)), 4)
    except (AttributeError, OSError):
        pass


def main():
    if "--check" in sys.argv:  # проверка при сборке, без окна
        bad = Api()._engine.check()
        Path(sys.argv[-1]).write_text("\n".join(bad) or "Все серверы отвечают", "utf-8")
        sys.exit(bool(bad))
    if "--webview2" in sys.argv:
        return webview2.setup()
    if not webview2.installed():
        # отдельным процессом: после чужого окна pywebview своё уже не настроит
        subprocess.run([sys.executable, *([] if getattr(sys, "frozen", False) else [__file__]), "--webview2"])
        if not webview2.installed():
            return
    api = Api()
    window = webview.create_window(
        "Nightfall", str(HERE / "ui" / "index.html"), js_api=api, width=960, height=680,
        resizable=False, frameless=True, easy_drag=False, background_color="#17161D")
    api._window = window
    window.events.shown += lambda: on_shown(window)
    webview.start(icon=str(HERE / "icon.ico"))


if __name__ == "__main__":
    main()
