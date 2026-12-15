# Droid Studio Lite

**Droid Studio Lite is a lightweight Windows debugging utility for Android and HarmonyOS, with ADB Logcat, HDC HiLog, device file explorer, text editing and APK/HAP installation.**

**项目介绍 / Project website:** [简体中文](https://suboy1219.github.io/suboy/tools/droid-studio-lite/) · [English](https://suboy1219.github.io/suboy/en/tools/droid-studio-lite/)


[English](README.en.md) | 简体中文

一个轻量的 Android / HarmonyOS 开发辅助工具，只保留日常调试里最常用的几个能力：**Logcat / HiLog**、**Device Explorer**、**文本编辑器**和 **APK / HAP 安装**。

不启动 Gradle / Hvigor，不加载项目索引，打开就能看日志、翻设备文件、改几行代码。

![总览](docs/screenshots/overview.png)

## 功能

### 设备连接

- 工具栏提供「连接 / 断开」：无线调试支持 Android `adb connect`（含 Android 11+ 首次配对）和 HarmonyOS `hdc tconn`
- 断开的设备会保留在「连接」窗口中，可一键恢复
- USB 设备无法由软件物理断开；「断开」只停止本应用访问并关闭日志，重新连接后恢复

### Logcat / HiLog

- 实时日志（Android 流式，HarmonyOS 每秒增量），支持级别（V/D/I/W/E/F）、tag、关键字、pid 过滤
- Android 使用 `adb logcat`，HarmonyOS 使用 `hdc` + `hilog`
- 暂停 / 恢复、自动跟随最新、清空设备日志、导出为 txt
- 点击「记录」将当前筛选的全部日志复制到新的编辑器标签页，支持独立编辑、搜索和保存
- 点击选中行、`Shift` 连选；`Ctrl+C` 或右键菜单复制整行、消息、tag、选中文本
- 断线自动重连；Android 首屏约 4000 行，HarmonyOS 约 1500 行，界面最多保留 3 万行
- 虚拟滚动，几万行也不卡

> HarmonyOS 的 HiLog 采用每秒读取尾部 1500 行的增量方式，避免 `hilog` 回放整段历史缓冲区；极端高频日志下可能跳过个别行。

![Logcat 过滤](docs/screenshots/logcat-filter.png)

### Device Explorer

- 同时支持 Android（adb）与 HarmonyOS（hdc）设备
- 浏览设备目录：Android 默认 `/sdcard`，HarmonyOS 默认 `/data/local/tmp`
- 设备下拉框会标注 Android / HarmonyOS；切换设备后，日志与文件面板同步更新
- Android「应用目录」：选择已安装应用，跳转到 `/sdcard/Android/data/<包名>`
- 鸿蒙「应用沙箱」：选择 debug 签名的应用，浏览 `cache` / `files` / `preferences` 等沙箱目录
- 支持路径直达、面包屑、上级目录
- 新建文件夹；上传文件到当前目录；下载选中的文件或文件夹并选择本地保存位置；删除（二次确认）
- 双击文本文件直接在编辑器中打开
- 无权限目录会给出明确提示，而不是静默失败

### 安装 APK / HAP

- 支持“本地文件”和“下载 URL”两种方式：选择本地 `.apk` / `.hap` 直接安装，或从 URL 下载后覆盖安装到当前设备
- 本地文件直接传给 `adb` / `hdc`，不会复制、修改或删除原文件，也无需网络
- 安装包类型由当前设备自动判断，不需要手动选择 APK / HAP；覆盖安装使用 `adb install -r` / `hdc install -r`
- 本地文件会校验扩展名、文件存在性、ZIP 文件头、大小上限与设备平台是否匹配
- 显示下载百分比、安装阶段和常见安装失败原因
- 支持 HTTP Basic 用户名 / 密码；凭据仅用于本次下载，不会写入配置
- 自动记住最近一次使用的安装包 URL（仅保留一条），下次打开安装窗口时直接填入
- 支持 URL 内嵌凭据和 `Content-Disposition` 文件名；如果 URL 返回 HTML 登录页会直接提示认证失败

### 文本编辑器

- CodeMirror 6：行号、语法高亮、查找替换、自动换行、括号匹配
- 支持 JS / TS / JSX / JSON / XML / HTML / Java / Kotlin / Gradle / ArkTS（`.ets`）
- 多标签，本地文件与设备文件共用一个工作区
- 设备文件保存走 `pull → 编辑 → push`（HarmonyOS 为 `file recv → 编辑 → file send`）；Android 保留原文件权限位，HarmonyOS 沙箱内使用 HDC 默认权限位

![编辑器](docs/screenshots/editor-xml.png)

### 系统托盘

- 最小化窗口时自动隐藏到系统托盘，后台任务照常运行
- 单击 / 双击托盘图标，或选择「显示主窗口」即可恢复；右键菜单可直接退出

## 快速开始

### 直接运行

1. Android：确保本机已安装 `adb`（Android SDK Platform-Tools）
2. HarmonyOS：确保本机已安装 `hdc`（DevEco Studio 或 HarmonyOS SDK 自带）
3. 手机开启「USB 调试」并授权本机
4. 双击 `DroidStudioLite-0.1.8.exe`

HarmonyOS 首次通过 HDC 连接时，需要在设备弹窗中点击「信任 / 始终信任」。

首次启动会解压到临时目录，比安装版稍慢几秒，之后正常。

### 从源码运行

```bash
npm install
npm run dev
```

`npm run dev` 会同时启动 Vite 开发服务器和 Electron 窗口。

### 打包

```bash
npm run dist
```

产物为单文件免安装版 `release/DroidStudioLite-<version>.exe`。

如果 Electron / nsis 下载缓慢，可先设置镜像：

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
```

## 快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+S` | 保存当前文件 |
| `Ctrl+Shift+S` | 另存为（转为本地文件） |
| `Ctrl+W` | 关闭当前标签 |
| `Ctrl+F` | 在编辑器中搜索 / 替换 |
| `Ctrl+C` | 复制日志选中行或选中文本（焦点在日志区时） |

## adb 查找顺序

1. 应用内手动指定（工具栏「adb 设置」）
2. `ANDROID_HOME` / `ANDROID_SDK_ROOT` / `ANDROID_SDK_HOME`
3. 系统 `PATH`
4. `%LOCALAPPDATA%\Android\Sdk` 及常见安装目录

## hdc 查找顺序

1. 应用内手动指定（工具栏「hdc 设置」）
2. `HDC_PATH`
3. `DEVECO_SDK_HOME` / `HOS_SDK_HOME` / `OHOS_SDK_HOME` / `HARMONYOS_HOME`
4. 系统 `PATH`
5. DevEco Studio / Command Line Tools 的常见 SDK 目录

## 环境要求

- Windows 10 / 11（代码本身跨平台，但目前只在 Windows 上验证与打包）
- 本机可用的 `adb` 和/或 `hdc`
- 设备已开启 USB 调试

## 已知限制

- 非 root 设备无法浏览 `/data/data` 下其他应用的私有目录，这是 Android 权限模型限制。
- 设备文件写入只对 shell 用户有权限的位置生效（如 `/sdcard`、`/data/local/tmp`）。
- USB 设备的「断开」是应用内会话断开，不会物理禁用 USB 连接；重新连接后可继续调试。
- HarmonyOS NEXT 不运行 Android 应用，也不提供 `adb` / `logcat`，必须使用 `hdc`。
- HarmonyOS 应用沙箱通过 `hdc shell -b <bundle>` / `file send|recv -b` 访问，仅支持 **debug 签名** 的应用；release 应用会被系统拒绝。
- 沙箱内 `chmod` 受系统限制，编辑保存后的文件使用 HDC 的默认权限位。
- 编辑器上限 8 MB，二进制文件会被拒绝打开。
- Logcat / HiLog 界面最多保留 3 万行，更早的日志需通过「导出」保存。
- HiLog 以 1 秒间隔读取尾部 1500 行，极高频日志可能被设备的 hilog 流控丢弃。
- URL 安装要求安装包可直接访问；目前只支持 HTTP Basic 认证。Jenkins 可把 API Token 作为密码，SSO / 表单登录需先获取签名直链。
- 便携版 exe 未做代码签名，首次运行可能出现 SmartScreen 提示。

## 技术栈

Electron 33 · React 18 · TypeScript · Vite · CodeMirror 6 · esbuild

## 关于截图

文档中的截图由应用内演示模式（URL 参数 `?demo=1`）生成：设备序列号、型号、第三方包名、内网 IP 与产品相关日志均已替换或隐藏，不包含真实设备与项目信息。

## License

[MIT](LICENSE)

## 帮助与更新

- **帮助 → 使用说明**：打开本项目 README
- **帮助 → GitHub 项目主页**：打开源码仓库
- **帮助 → 检测更新**：比较当前版本与 GitHub 最新正式发布版，发现新版后可打开发布页下载；无正式发布版或网络失败时会显示提示
- **帮助 → 关于**：查看当前版本
