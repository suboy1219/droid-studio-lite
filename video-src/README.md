# Video source

Code-driven vertical product promo for Droid Studio Lite. The timeline JSON is the source of truth for copy, shot length and subtitle timing; the renderer never hard-codes scene text.

## Structure

```text
video-src/
├─ style.py              palette, fonts, cards, backgrounds, helpers
├─ build_assets.py       edge-tts voiceover + numpy music + mix
├─ render_video.py       Pillow frames -> ffmpeg rawvideo
├─ zh/timeline.json      Chinese copy, shots and filled timings
├─ en/timeline.json      English copy, shots and filled timings
└─ assets/               generated voice/music (gitignored)
```

## Requirements

- Python 3 with Pillow, numpy, imageio-ffmpeg and edge-tts
- Windows fonts: `msyh.ttc`, `msyhbd.ttc`, `segoeui.ttf`, `segoeuib.ttf`, `seguisb.ttf`, `CascadiaMono.ttf`
- Network access for the first edge-tts generation

## Commands

```powershell
# Generate/re-time voiceover and mix music for both languages
python video-src/build_assets.py --lang all --force-tts

# Preview selected seconds without encoding
python video-src/render_video.py --lang zh --preview 0,7.4,15.5,29,43 --preview-only

# Render final MP4 and cover
python video-src/render_video.py --lang zh
python video-src/render_video.py --lang en
```

## Timeline

- `vo`: plain TTS text, no line breaks
- `sub`: manually wrapped hard subtitles
- `min`: minimum shot duration
- `audio`, `start`, `dur`, `vo_at`: filled by `build_assets.py`
- `layout`: one of `hook`, `brand`, `logs`, `files`, `editor`, `why`, `cta`

The shot duration rule is `max(min, audio + 1.12 s)`, rounded up to 0.05 s. Voice starts 0.62 s into each shot.

## Visual notes

- Chinese feature panels use the sanitized `docs/screenshots/*.png` demo-mode captures.
- The English cut redraws the feature panels with English labels; the shipping UI uses Chinese labels. This is disclosed in the English post copy file.
- Music is synthesized locally with four chords, a 55 Hz drone, air noise, heartbeat pulses and transition whooshes. No third-party audio is used.
- `ffmpeg` is supplied by `imageio-ffmpeg`; it does not need to be on `PATH`.
