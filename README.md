# Nightfall
Nightfall для Minecraft 1.21.11 (Fabric).

## Лаунчер

Код лаунчера лежит в папке `launcher`. Он качает Minecraft с серверов Mojang, Fabric, Java 25 с сайта Oracle, моды с Modrinth и джарку Nightfall из релизов этого репозитория, а потом запускает игру.

Собрать самому (Windows, Python 3.12):

```
cd launcher
pip install -r requirements.txt
python build.py
```

Готовый файл появится в `launcher/dist/NightfallLauncher.exe`.
