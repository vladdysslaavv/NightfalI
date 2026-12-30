"""Собирает dist/NightfallLauncher.exe и проверяет, что он достаёт все серверы. Запуск: python build.py"""
import shutil
import ssl
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
NAME = "NightfallLauncher"
VERSION = (1, 0, 0, 0)

# то, что видно в свойствах exe: безымянные файлы антивирусы подозревают чаще
ABOUT = f"""VSVersionInfo(
  ffi=FixedFileInfo(filevers={VERSION}, prodvers={VERSION}, mask=0x3f, flags=0, OS=0x40004, fileType=1, subtype=0, date=(0, 0)),
  kids=[StringFileInfo([StringTable('040904B0', [
      StringStruct('CompanyName', 'Nightfall'), StringStruct('ProductName', 'Nightfall Launcher'),
      StringStruct('FileDescription', 'Nightfall Launcher'), StringStruct('OriginalFilename', '{NAME}.exe'),
      StringStruct('FileVersion', '{".".join(map(str, VERSION))}'), StringStruct('ProductVersion', '{".".join(map(str, VERSION))}')])]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])])"""

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
    temp = Path(temp)
    data = [f"{HERE / 'ui'};ui", f"{HERE / 'icon.ico'};."]
    # Python из Codex читает этот файл рядом с ssl.py при каждом соединении; без него exe остаётся без сети
    extra = Path(ssl.__file__).with_name("codex-rejected-cas.pem")
    if extra.is_file():
        data.append(f"{extra};.")
    (temp / "about.txt").write_text(ABOUT, "utf-8")
    subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onefile", "--windowed", "--noupx",
                    "--version-file", temp / "about.txt",
                    "--log-level", "WARN", "--name", NAME, "--distpath", temp / "dist", "--workpath", temp / "build",
                    "--specpath", temp, "--icon", HERE / "icon.ico", "--collect-data", "minecraft_launcher_lib",
                    *(x for d in data for x in ("--add-data", d)), HERE / "main.py"], check=True)
    exe, report = temp / "dist" / f"{NAME}.exe", temp / "check.txt"
    code = subprocess.run([exe, "--check", report], timeout=120).returncode
    print(report.read_text("utf-8") if report.is_file() else "проверка не запустилась")
    if code:
        sys.exit("Сборка не прошла проверку сети, старый exe не тронут")
    (HERE / "dist").mkdir(exist_ok=True)
    ready, old = HERE / "dist" / f"{NAME}.exe", HERE / "dist" / f"{NAME}.old"
    try:
        old.unlink(missing_ok=True)
        if ready.is_file():
            ready.replace(old)  # открытый exe Windows не даёт перезаписать, но переименовать даёт
        shutil.copyfile(exe, ready)
        old.unlink(missing_ok=True)
    except PermissionError:
        if not ready.is_file():
            raise
        print("Старая версия ещё открыта, её остаток удалится при следующей сборке")
    print("Готово:", ready)
