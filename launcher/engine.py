"""Движок лаунчера: ставит Minecraft, Fabric, моды и Java, потом запускает игру.

Minecraft берётся оттуда же, откуда его берёт Gradle при запуске из IntelliJ:
манифест, клиент, библиотеки и ресурсы с серверов Mojang. Каждый файл сверяется по хешу.
"""
import ctypes
import hashlib
import json
import shutil
import subprocess
import threading
import traceback
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import Path

import requests
from minecraft_launcher_lib._helper import get_library_path, parse_rule_list
from minecraft_launcher_lib.command import get_minecraft_command

MINECRAFT = "1.21.11"
LOADER = "0.18.5"
PROFILE = f"fabric-loader-{LOADER}-{MINECRAFT}"
REPO = "https://api.github.com/repositories/1517287934"  # NightfalI; по номеру, чтобы пережить смену ника и имени

MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
ASSETS = "https://resources.download.minecraft.net"
FABRIC = f"https://meta.fabricmc.net/v2/versions/loader/{MINECRAFT}/{LOADER}/profile/json"
JAVA = "https://download.oracle.com/java/25/latest/jdk-25_windows-x64_bin.zip"
CDN = "https://cdn.modrinth.com/data"


@dataclass
class File:
    url: str
    path: Path
    size: int
    digest: str  # "sha1:..." или "sha256:..."

    def missing(self) -> bool:
        return not self.path.is_file() or self.path.stat().st_size != self.size


MODS = [  # что писать в панели, адрес, имя, размер, хеш
    ("Качаю Fabric API", f"{CDN}/P7dR8mSH/versions/6qAuTtLR/fabric-api-0.141.6%2B1.21.11.jar",
     "fabric-api-0.141.6+1.21.11.jar", 2426039, "sha1:c98467cbbaf4d197377266795ae015f4130d65b6"),
    ("Качаю Account Switcher", f"{CDN}/cudtvDnd/versions/MwO8YI2m/IAS-9.0.8%2B1.21.11-fabric.jar",
     "IAS-9.0.8+1.21.11-fabric.jar", 320896, "sha1:63353bc5531c6444cf43e76cc26a572bdca7a629"),
    ("Качаю Sodium", f"{CDN}/AANobbMI/versions/Ny3XyYle/sodium-fabric-0.8.13%2Bmc1.21.11.jar",
     "sodium-fabric-0.8.13+mc1.21.11.jar", 1907864, "sha1:e757883c4959582bed8b057c1f830cb84f325567"),
    # новее не ставить без обновления Fabric Loader: с 0.9.2 нужен Loader 0.19.2
    ("Качаю Sodium Extra", f"{CDN}/PtjYWJkn/versions/zmsIDdn6/sodium-extra-fabric-0.9.1%2Bmc1.21.11.jar",
     "sodium-extra-fabric-0.9.1+mc1.21.11.jar", 442450, "sha1:49783b5a7f2bec3330ab4e776f91620e5646ac87"),
]


class Cancelled(Exception):
    pass


class Problem(Exception):
    """Понятная человеку причина, показывается в панели."""

    def __init__(self, text: str = "", can_skip: bool = False, log: bool = False):
        super().__init__(text)
        self.can_skip, self.log = can_skip, log


def has_window(pid: int) -> bool:
    user32, found = ctypes.windll.user32, []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def look(hwnd, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(hwnd):
            found.append(hwnd)
        return True

    user32.EnumWindows(look, 0)
    return bool(found)


class Engine:
    def __init__(self, cfg: dict):
        self._cfg = cfg
        self._lock = threading.Lock()
        self._cancel = threading.Event()
        self._thread = None
        self._http = requests.Session()
        self._http.mount("https://", requests.adapters.HTTPAdapter(pool_maxsize=16))
        self._screen, self._message, self._progress, self._problem, self._inside = "install", "", 0.0, None, False
        self.refresh()

    # --- состояние для интерфейса ---
    def busy(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def refresh(self):
        """Перечитать папку: вдруг выбрали другую."""
        self._root = Path(self._cfg["root"])
        self._set("ready" if self._installed() else "install")

    def state(self) -> dict:
        installed = self._installed()
        with self._lock:
            return {
                "screen": self._screen, "message": self._message, "progress": self._progress,
                "inside": self._inside, "installed": installed, "portal": 1 if installed else self._progress,
                "can_skip": bool(self._problem and self._problem.can_skip),
                "log": bool(self._problem and self._problem.log),
            }

    def _set(self, screen: str, message: str = "", progress: float = 0.0, problem: Problem | None = None, inside: bool = False):
        with self._lock:
            self._screen, self._message, self._progress, self._problem, self._inside = screen, message, progress, problem, inside

    # --- запись о том, что уже стоит ---
    @property
    def _note(self) -> Path:
        return self._root / "launcher.json"

    def _read_note(self) -> dict:
        try:
            return json.loads(self._note.read_text("utf-8"))
        except (OSError, ValueError):
            return {}

    def _installed(self) -> bool:
        return self._note.is_file() and (self._root / "mods" / "nightfall.jar").is_file()

    # --- управление ---
    def play(self, skip_update: bool = False):
        if self.busy():
            return
        self._cancel.clear()
        self._root = Path(self._cfg["root"])
        self._set("loading", "Проверяю файлы")
        self._thread = threading.Thread(target=self._run, args=(skip_update,), daemon=True)
        self._thread.start()

    def stop(self):
        self._cancel.set()

    @property
    def log_path(self) -> Path:
        return self._root / "logs" / "launcher.log"

    def _run(self, skip_update: bool):
        try:
            self._install(skip_update)
            self._launch()
        except Cancelled:
            self._set("ready" if self._installed() else "install")
        except Problem as e:
            self._set("error", str(e), problem=e)
        except requests.RequestException:
            self._set("error", "Не всё скачалось, проверь интернет", problem=Problem(log=self._save_error()))
        except OSError as e:
            self._set("error", "На диске кончилось место" if e.errno == 28 else f"Нет доступа к {self._root}")
        except Exception:
            self._set("error", "Что-то сломалось", problem=Problem(log=self._save_error()))

    def _save_error(self) -> bool:
        """Настоящая причина ошибки, чтобы её можно было прислать."""
        try:
            self.log_path.parent.mkdir(parents=True, exist_ok=True)
            self.log_path.write_text(traceback.format_exc(), "utf-8")
            return True
        except OSError:
            return False

    # --- загрузка ---
    def check(self) -> list[str]:
        """Достаёт ли лаунчер до всех серверов. Нужна при сборке exe."""
        bad = []
        for url in (JAVA, JAVA + ".sha256", MANIFEST, FABRIC, f"{REPO}/releases/latest", *(m[1] for m in MODS)):
            try:
                self._http.head(url, timeout=(10, 30), allow_redirects=True).raise_for_status()
            except requests.RequestException as e:
                bad.append(f"{url}: {e}")
        return bad

    def _check(self):
        if self._cancel.is_set():
            raise Cancelled

    def _get(self, url: str) -> requests.Response:
        self._check()
        answer = self._http.get(url, timeout=(10, 30))
        answer.raise_for_status()
        return answer

    def _saved_json(self, url: str, path: Path, sha1: str | None = None) -> dict:
        """Описание версии. Сохраняется, чтобы потом играть и без интернета."""
        if not path.is_file():
            data = self._get(url).content
            if sha1 and hashlib.sha1(data).hexdigest() != sha1:
                raise requests.RequestException(f"bad hash: {url}")
            path.parent.mkdir(parents=True, exist_ok=True)
            part = path.with_name(path.name + ".part")
            part.write_bytes(data)
            part.replace(path)
        return json.loads(path.read_bytes())

    def _fetch(self, f: File, count):
        algo, want = f.digest.split(":")
        f.path.parent.mkdir(parents=True, exist_ok=True)
        part = f.path.with_name(f.path.name + ".part")
        for attempt in range(3):
            got, digest = 0, hashlib.new(algo)
            try:
                with self._http.get(f.url, stream=True, timeout=(10, 30)) as r, open(part, "wb") as out:
                    r.raise_for_status()
                    for chunk in r.iter_content(1 << 17):
                        self._check()
                        out.write(chunk)
                        digest.update(chunk)
                        got += len(chunk)
                        count(len(chunk))
                if digest.hexdigest() != want:
                    raise requests.RequestException(f"bad hash: {f.url}")
                part.replace(f.path)
                return
            except Cancelled:
                part.unlink(missing_ok=True)
                raise
            except requests.RequestException:
                part.unlink(missing_ok=True)
                count(-got)
                if attempt == 2:
                    raise
                if self._cancel.wait(1 + attempt):
                    raise Cancelled

    def _install(self, skip_update: bool):
        root, note = self._root, self._read_note()
        groups: list[tuple[str, list[File]]] = []

        java_zip = None
        if not self._java().is_file():
            if self._cfg["java"] == "own":
                raise Problem("Выбери папку с Java в настройках")
            head = self._http.head(JAVA, timeout=(10, 30), allow_redirects=True)
            head.raise_for_status()
            sha = self._get(JAVA + ".sha256").text.split()[0]
            java_zip = File(JAVA, root / "java-25.zip", int(head.headers["Content-Length"]), "sha256:" + sha)
            groups.append(("Качаю Java 25", [java_zip]))

        # Minecraft, как в Gradle: манифест -> описание версии -> клиент, библиотеки, ресурсы
        base = root / "versions" / MINECRAFT
        described, entry = base / f"{MINECRAFT}.json", {"url": "", "sha1": None}
        if not described.is_file():
            entry = next(v for v in self._get(MANIFEST).json()["versions"] if v["id"] == MINECRAFT)
        game = self._saved_json(entry["url"], described, entry["sha1"])
        client = game["downloads"]["client"]
        files = [File(client["url"], base / f"{MINECRAFT}.jar", client["size"], "sha1:" + client["sha1"])]
        for lib in game["libraries"]:
            if "rules" not in lib or parse_rule_list(lib["rules"], {}):
                a = lib["downloads"]["artifact"]
                files.append(File(a["url"], root / "libraries" / a["path"], a["size"], "sha1:" + a["sha1"]))
        groups.append((f"Качаю Minecraft {MINECRAFT}", files))

        index = game["assetIndex"]
        objects = self._saved_json(index["url"], root / "assets" / "indexes" / f"{game['assets']}.json", index["sha1"])["objects"]
        sizes = {o["hash"]: o["size"] for o in objects.values()}
        groups.append(("Качаю звуки и текстуры", [
            File(f"{ASSETS}/{h[:2]}/{h}", root / "assets" / "objects" / h[:2] / h, size, "sha1:" + h) for h, size in sizes.items()]))

        profile_path = root / "versions" / PROFILE / f"{PROFILE}.json"
        if not profile_path.is_file():
            self._save_profile(profile_path)
        files = []
        for lib in json.loads(profile_path.read_bytes())["libraries"]:
            path = Path(get_library_path(lib["name"], root))
            files.append(File(self._maven(lib), path, lib["size"], "sha1:" + lib["sha1"]))
        groups.append((f"Ставлю Fabric {LOADER}", files))

        mods = root / "mods"
        for text, url, name, size, digest in MODS:
            groups.append((text, [File(url, mods / name, size, digest)]))

        target, version = mods / "nightfall.jar", note.get("nightfall")
        if not (skip_update and target.is_file()):
            self._set("loading", "Ищу новую версию Nightfall")
            jar = self._release(target)
            if jar.digest != version or jar.missing():
                target.unlink(missing_ok=True)
                groups.append(("Качаю Nightfall", [jar]))
            version = jar.digest

        todo = [(text, missing) for text, files in groups if (missing := [f for f in files if f.missing()])]
        total = sum(f.size for _, files in todo for f in files) or 1
        done, guard = 0, threading.Lock()
        for text, files in todo:
            def count(n, text=text):
                nonlocal done
                with guard:
                    done += n
                    self._set("loading", text, .97 * min(1, done / total))

            count(0)
            with ThreadPoolExecutor(16) as pool:
                jobs = [pool.submit(self._fetch, f, count) for f in files]
                try:
                    for job in jobs:
                        job.result()
                except BaseException:
                    pool.shutdown(wait=False, cancel_futures=True)
                    raise
            if java_zip in files:
                self._set("loading", "Распаковываю Java 25", .97 * done / total)
                self._unpack(java_zip.path)

        # старые версии модов, которые ставил сам лаунчер; чужие моды не трогаем
        ours = [m[2] for m in MODS]
        for old in set(note.get("mods", [])) - set(ours):
            (mods / Path(old).name).unlink(missing_ok=True)
        self._note.write_text(json.dumps({"nightfall": version, "mods": ours}), "utf-8")

    @staticmethod
    def _maven(lib: dict) -> str:
        return lib["url"].rstrip("/") + "/" + Path(get_library_path(lib["name"], "")).relative_to("libraries").as_posix()

    def _save_profile(self, path: Path):
        profile = self._get(FABRIC).json()
        profile["jar"] = MINECRAFT  # чтобы запуск брал клиент из папки самой игры
        for lib in profile["libraries"]:
            if "size" not in lib or "sha1" not in lib:  # у самого загрузчика их нет в описании, но они лежат рядом
                url = self._maven(lib)
                head = self._http.head(url, timeout=(10, 30), allow_redirects=True, headers={"Accept-Encoding": "identity"})
                head.raise_for_status()
                lib["size"], lib["sha1"] = int(head.headers["Content-Length"]), self._get(url + ".sha1").text.split()[0]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(profile), "utf-8")

    def _release(self, target: Path) -> File:
        """Свежая джарка. Источник один: релизы на GitHub."""
        have = target.is_file()
        try:
            assets = self._get(f"{REPO}/releases/latest").json()["assets"]
            a = next(a for a in assets if a["name"].endswith(".jar") and a.get("digest"))
        except StopIteration:
            raise Problem("В релизе на GitHub нет джарки", can_skip=have)
        except requests.RequestException as e:
            if e.response is not None and e.response.status_code == 404:
                raise Problem("На GitHub пока нет релиза", can_skip=have)
            raise Problem("Не удалось скачать обновление" if have else "Не удалось скачать Nightfall", can_skip=have)
        return File(a["browser_download_url"], target, a["size"], a["digest"])

    def _unpack(self, archive: Path):
        temp, home = self._root / "java-25.part", self._root / "java-25"
        shutil.rmtree(temp, ignore_errors=True)
        with zipfile.ZipFile(archive) as z:
            for item in z.infolist():
                self._check()
                z.extract(item, temp)
        shutil.rmtree(home, ignore_errors=True)
        next(temp.iterdir()).replace(home)  # внутри архива одна папка jdk-25.x
        temp.rmdir()
        archive.unlink()

    # --- игра ---
    def _java(self) -> Path:
        home = Path(self._cfg["java_path"] or "?") if self._cfg["java"] == "own" else self._root / "java-25"
        return home / "bin" / "javaw.exe"

    def _launch(self):
        self._check()
        self._set("loading", "Запускаю игру", 1)
        name = "Player"  # аккаунт выбирают уже в игре, через Account Switcher
        offline = uuid.UUID(bytes=hashlib.md5(f"OfflinePlayer:{name}".encode()).digest(), version=3)
        command = get_minecraft_command(PROFILE, self._root, {
            "username": name, "uuid": str(offline), "token": "0",
            "executablePath": str(self._java()), "jvmArguments": [f"-Xmx{self._cfg['ram']}G"],
            "launcherName": "Nightfall", "launcherVersion": "1.0",
        })
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.log_path, "wb") as log:
            game = subprocess.Popen(command, cwd=self._root, stdout=log, stderr=subprocess.STDOUT)
        self._set("loading", "Запускаю игру", 1, inside=True)  # игрок идёт в портал, пока майн грузится
        opened = False
        while game.poll() is None:
            if not opened and has_window(game.pid):
                opened = True
                self._set("running", "Игра запущена", inside=True)
            if self._cancel.wait(.3):
                game.terminate()
                game.wait()
                raise Cancelled
        if game.returncode:
            raise Problem("Игра вылетела", log=True)
        self._set("ready")
