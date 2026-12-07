# Droid Studio Lite · 中文竖版宣传片

## 成片

| 文件 | 用途 |
| --- | --- |
| `droid-studio-lite-douyin-zh-1080x1920.mp4` | 抖音 / 快手中文成片 |
| `droid-studio-lite-douyin-zh-cover-1080x1920.png` | 9:16 封面 |
| `droid-studio-lite-douyin-zh-cover-1080x1440.png` | 3:4 封面，便于抖音封面上传 |

- 规格：1080 × 1920，30 fps，46.20 秒
- 视频：H.264 High，`yuv420p`，CRF 18，固定 2 秒关键帧
- 音频：AAC 192 kbps，48 kHz，立体声
- 实测响度：−14.82 LUFS；真峰值：−1.41 dBTP
- 完整解码检查通过

## 发布文案（抖音 / 快手）

```text
GitHub 开源地址：https://github.com/suboy1219/droid-studio-lite

为了看一行日志，还要等 IDE 启动？Droid Studio Lite 把 Logcat / HiLog、设备文件浏览和文本编辑器放进一个轻量窗口。

支持 Android 与 HarmonyOS：实时筛选日志并记录为可编辑标签，浏览设备文件与鸿蒙应用沙箱，改完直接回写设备。不启动 Gradle，不加载项目索引，Windows x64 免安装。

安装：从 GitHub Release 下载 DroidStudioLite-0.1.4.exe。Android 需 adb，鸿蒙需 hdc；鸿蒙沙箱仅支持 debug 签名应用。

#Android开发 #鸿蒙开发 #程序员工具 #开源
```

## 分镜

| 时间 | 画面 | 旁白 |
| --- | --- | --- |
| 00:00–00:04.80 | 等 IDE 启动的痛点 | 为了看一眼日志，又要等 IDE 启动？ |
| 00:04.80–00:10.10 | 品牌与三个工具 | Droid Studio Lite，把日常调试缩成三个工具。 |
| 00:10.10–00:19.30 | Logcat / HiLog 过滤与记录 | Logcat 和 HiLog 实时滚动，级别、Tag、关键字都能筛。记录一下，日志就能编辑保存。 |
| 00:19.30–00:26.60 | 设备文件与鸿蒙沙箱 | 设备文件直接浏览，Android 和鸿蒙都支持，鸿蒙应用沙箱也能进。 |
| 00:26.60–00:31.70 | 编辑器保存并回写设备 | 双击打开，改完保存，自动回写设备。 |
| 00:31.70–00:38.20 | 不启动 Gradle、不建索引 | 不启动 Gradle，不建索引，一个轻量窗口，打开就能干活。 |
| 00:38.20–00:46.20 | 开源与下载入口 | Droid Studio Lite，免费开源，Windows 免安装。在 GitHub 搜索 Droid Studio Lite。 |

## 制作说明

- 配音：`edge-tts`，`zh-CN-YunxiNeural`，语速 +14%，音高 −1 Hz，逐镜头合成。
- 配乐：numpy 合成，无外部音乐素材。
- 画面：Pillow 逐帧绘制；中文产品面板使用应用内 `?demo=1` 演示模式截图，已按 README 的脱敏说明处理。
- 字幕：中文硬字幕，每行控制在约 18 字以内。
- 封面：取第 2 个镜头品牌落版帧；3:4 版本从同一帧裁切。
- AI 内容声明：含合成配音与合成配乐，发布时按平台要求勾选“AI 生成 / 合成内容”。

## 备注

同一中文 MP4 可直接用于抖音与快手；文件名中的 `douyin` 不限制使用平台。英文版使用 `video/en` 素材。
