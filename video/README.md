# Video deliverables

Two 9:16 product promos for Droid Studio Lite v0.1.4:

| Language | Video | Cover | Copy / storyboard |
| --- | --- | --- | --- |
| 中文 | `zh/droid-studio-lite-douyin-zh-1080x1920.mp4` | `zh/droid-studio-lite-douyin-zh-cover-1080x1920.png` | `zh/droid-studio-lite-zh.md` |
| English | `en/droid-studio-lite-x-en-1080x1920.mp4` | `en/droid-studio-lite-x-en-cover-1080x1920.png` | `en/droid-studio-lite-en.md` |

The Chinese cut is shared by Douyin and Kuaishou; an extra 3:4 cover is provided for Douyin. The English cut is intended for X.

## Specs

- 1080 × 1920, 30 fps
- H.264 High / `yuv420p`, CRF 18, 2-second GOP
- AAC 192 kbps, 48 kHz, stereo
- Chinese: 46.20 s, −14.82 LUFS, −1.41 dBTP
- English: 43.50 s, −14.05 LUFS, −1.42 dBTP
- Both files pass a full decode check

## Rebuild

Source and reproduction steps are in `../video-src/README.md`.

The current final MP4s are tracked as part of this deliverable. Future large re-renders should go to a GitHub Release or object storage. Voice/music generation assets remain ignored.
