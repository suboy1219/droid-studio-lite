# Droid Studio Lite

**Project website:** [English](https://suboy1219.github.io/suboy/en/tools/droid-studio-lite/) · [简体中文](https://suboy1219.github.io/suboy/tools/droid-studio-lite/)

English | [简体中文](README.md)

A lightweight Android / HarmonyOS companion that keeps only the essentials of everyday debugging: **Logcat / HiLog**, **Device Explorer**, a **text editor**, and **APK / HAP installation**.

No Gradle / Hvigor startup, no project indexing. Open it, read logs, browse device files, fix a few lines.

![Overview](docs/screenshots/overview.png)

## Features

### Device connections

- Toolbar **Connect / Disconnect** controls: wireless debugging via Android `adb connect` (including Android 11+ first-time pairing) and HarmonyOS `hdc tconn`
- Disconnected devices stay in the Connect dialog for one-click recovery
- Software cannot physically disconnect USB; **Disconnect** only stops this app from accessing the device and closes its logs

### Logcat / HiLog

- Live logs (streaming on Android, 1-second increments on HarmonyOS) with level (V/D/I/W/E/F), tag, keyword and pid filters
- Android uses `adb logcat`; HarmonyOS uses `hdc` + `hilog`
- Pause / resume, follow tail, clear device log, export to txt
- Click Record to copy all currently filtered logs into a new editor tab for independent editing, searching and saving
- Click a row to select it, `Shift`-click for a range, then `Ctrl+C` or right-click to copy rows, message, tag, or selected text
- Automatic reconnect; first screen loads ~4,000 lines on Android and ~1,500 on HarmonyOS, UI keeps up to 30,000
- Virtualized list — tens of thousands of rows stay smooth

> HiLog is read incrementally (last 1,500 lines every second) so `hilog` does not replay the whole historical buffer. Extremely high-rate logs may still be dropped by the device's flow control.

![Logcat filtering](docs/screenshots/logcat-filter.png)

### Device Explorer

- Supports Android (adb) and HarmonyOS (hdc) devices
- Browse device directories with path input, breadcrumbs and parent navigation (Android starts at `/sdcard`, HarmonyOS at `/data/local/tmp`)
- The device selector labels Android / HarmonyOS; switching devices refreshes both the log and file panels
- Android app data: pick an installed app and jump to `/sdcard/Android/data/<package>`
- HarmonyOS app sandbox: pick a debug-signed app and browse its `cache` / `files` / `preferences` directories
- Create folders, upload files to the current directory, download the selected file or folder to a chosen local location, and delete (with confirmation)
- Double-click a text file to open it in the editor
- Permission-denied directories produce a clear message instead of failing silently

### Install APK / HAP

- Two sources: pick a local `.apk` / `.hap` file or download one from a URL, then replace-install it onto the current device
- Local files are passed directly to `adb` / `hdc` without copying, modifying or deleting them, and do not require a network connection
- Package type is inferred from the selected device, so there is no APK/HAP switch; replace-install uses `adb install -r` / `hdc install -r`
- Local files are validated for extension, existence, ZIP header, size limit and device platform compatibility
- Shows download percentage, install phase, and common installation failures
- Supports HTTP Basic username/password; credentials are used for that download only and are never persisted
- Remembers the most recently used package URL (one entry only) and prefills it next time
- Handles credentials embedded in the URL and filenames from `Content-Disposition`; HTML login pages are reported as authentication failures

### Text editor

- CodeMirror 6: line numbers, syntax highlighting, search & replace, line wrapping, bracket matching
- Supports JS / TS / JSX / JSON / XML / HTML / Java / Kotlin / Gradle / ArkTS (`.ets`)
- Multiple tabs; local files and device files share one workspace
- Device saves use `pull → edit → push` (`file recv → edit → file send` on HarmonyOS); Android preserves the original permission bits, while HarmonyOS sandboxes use HDC's default permissions

![Editor](docs/screenshots/editor-xml.png)

### System tray

- Minimizing the window hides it to the system tray while background tasks keep running
- Click or double-click the tray icon, or choose **Show window**, to restore it; the context menu can quit the app

## Getting started

### Run the binary

1. Android: install `adb` (Android SDK Platform-Tools)
2. HarmonyOS: install `hdc` (bundled with DevEco Studio or the HarmonyOS SDK)
3. Enable USB debugging on the phone and authorize this machine
4. Double-click `DroidStudioLite-0.1.8.exe`

The first HDC connection on HarmonyOS requires tapping “Trust / Always trust” on the device.

The portable build unpacks to a temp folder on first launch, so it takes a few extra seconds.

### Run from source

```bash
npm install
npm run dev
```

This starts both the Vite dev server and the Electron window.

### Build

```bash
npm run dist
```

Outputs a single portable executable at `release/DroidStudioLite-<version>.exe`.

If Electron or nsis downloads are slow, set the mirrors first:

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
```

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+S` | Save current file |
| `Ctrl+Shift+S` | Save as (converts to a local file) |
| `Ctrl+W` | Close current tab |
| `Ctrl+F` | Search / replace in the editor |
| `Ctrl+C` | Copy selected log rows or selected text (when the log panel has focus) |

## How adb is located

1. Manually configured path (toolbar → “adb 设置”)
2. `ANDROID_HOME` / `ANDROID_SDK_ROOT` / `ANDROID_SDK_HOME`
3. System `PATH`
4. `%LOCALAPPDATA%\Android\Sdk` and common install locations

## How hdc is located

1. Manually configured path (toolbar → “hdc 设置”)
2. `HDC_PATH`
3. `DEVECO_SDK_HOME` / `HOS_SDK_HOME` / `OHOS_SDK_HOME` / `HARMONYOS_HOME`
4. System `PATH`
5. Common DevEco Studio / Command Line Tools SDK locations

## Requirements

- Windows 10 / 11 (the code is cross-platform, but only Windows has been verified and packaged)
- A working `adb` and/or `hdc`
- USB debugging enabled on the device

## Known limitations

- On non-rooted devices, other apps' private directories under `/data/data` cannot be browsed — that is an Android permission model limit.
- Device file writes only work where the shell user has permission (e.g. `/sdcard`, `/data/local/tmp`).
- **Disconnect** for USB devices is an app-level session disconnect; it does not physically disable the USB connection.
- HarmonyOS NEXT does not run Android apps or provide `adb` / `logcat`; `hdc` is required.
- HarmonyOS app sandboxes are accessed through `hdc shell -b <bundle>` / `file send|recv -b`, and only work for **debug-signed** apps; release apps are rejected by the system.
- `chmod` inside the sandbox is restricted; edited files use HDC's default permission bits.
- The editor rejects files larger than 8 MB and binary files.
- Logcat / HiLog keeps at most 30,000 rows in the UI; use Export for anything older.
- URL installation requires a directly accessible artifact and currently supports HTTP Basic only. For Jenkins, use an API token as the password; SSO/form login needs a signed direct URL.
- The portable exe is unsigned, so SmartScreen may warn on first launch.

## Tech stack

Electron 33 · React 18 · TypeScript · Vite · CodeMirror 6 · esbuild

## About the screenshots

Screenshots in this document were captured with the built-in demo mode (`?demo=1`): device serial, model, third-party package names, private IPs and product-specific log lines are replaced or hidden. No real device or project data is included.

## License

[MIT](LICENSE)

## Help and updates

- **Help → Usage** (帮助 → 使用说明): open this README
- **Help → GitHub project** (帮助 → GitHub 项目主页): open the source repository
- **Help → Check for updates** (帮助 → 检测更新): compare the current version with the latest stable GitHub release and open its release page when an update is available; missing releases and connection errors are reported
- **Help → About** (帮助 → 关于): show the current version
