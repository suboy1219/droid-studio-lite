from __future__ import annotations

import argparse
import asyncio
import json
import math
import subprocess
import wave
from pathlib import Path

import edge_tts
import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = ROOT.parent
ASSETS = ROOT / "assets"
SR = 48_000


def load_timeline(lang: str) -> tuple[Path, dict]:
    path = ROOT / lang / "timeline.json"
    return path, json.loads(path.read_text(encoding="utf-8"))


def save_timeline(path: Path, timeline: dict) -> None:
    path.write_text(json.dumps(timeline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


async def synthesize(text: str, mp3_path: Path, voice: dict) -> None:
    last_error: Exception | None = None
    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(4):
        try:
            communicate = edge_tts.Communicate(
                text,
                voice["name"],
                rate=voice["rate"],
                pitch=voice["pitch"],
                volume="+0%",
            )
            await communicate.save(str(mp3_path))
            if mp3_path.exists() and mp3_path.stat().st_size > 4096:
                return
            raise RuntimeError("empty or truncated audio")
        except Exception as exc:  # edge-tts raises several transport errors
            last_error = exc
            print(f"  tts retry {attempt + 1}/4: {exc}")
        await asyncio.sleep(1.2 + attempt)
    raise RuntimeError(f"TTS failed: {text}") from last_error


def mp3_to_wav(ffmpeg: str, mp3_path: Path, wav_path: Path) -> None:
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(mp3_path),
            "-ac",
            "1",
            "-ar",
            str(SR),
            "-c:a",
            "pcm_s16le",
            str(wav_path),
        ],
        check=True,
    )
    if not wav_path.exists() or wav_path.stat().st_size < 4096:
        raise RuntimeError(f"converted WAV is empty: {wav_path}")


def wav_info(path: Path) -> tuple[int, int, int]:
    with wave.open(str(path), "rb") as handle:
        return handle.getnframes(), handle.getframerate(), handle.getnchannels()


def read_wav_mono(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as handle:
        if handle.getframerate() != SR:
            raise RuntimeError(f"expected {SR} Hz: {path}")
        if handle.getnchannels() != 1:
            raise RuntimeError(f"expected mono: {path}")
        raw = handle.readframes(handle.getnframes())
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def add_signal(track: np.ndarray, start: int, signal: np.ndarray, pan: float = 0.0) -> None:
    if start >= track.shape[0] or len(signal) == 0:
        return
    signal = signal[: track.shape[0] - start]
    left_gain = math.sqrt(max(0.0, 0.5 * (1.0 - pan)))
    right_gain = math.sqrt(max(0.0, 0.5 * (1.0 + pan)))
    track[start : start + len(signal), 0] += signal * left_gain
    track[start : start + len(signal), 1] += signal * right_gain


def make_whoosh(rng: np.random.Generator, duration: float = 0.55) -> np.ndarray:
    n = int(duration * SR)
    local = np.arange(n, dtype=np.float32) / SR
    noise = rng.normal(0.0, 1.0, n).astype(np.float32)
    kernel = np.ones(80, dtype=np.float32) / 80.0
    noise = np.convolve(noise, kernel, mode="same")
    env = np.sin(np.pi * np.clip(local / duration, 0.0, 1.0)) ** 2
    sweep = np.sin(2.0 * np.pi * (220.0 + 1_500.0 * local / duration) * local)
    return (noise * 0.11 + sweep * 0.018) * env


def make_impact(rng: np.random.Generator, duration: float = 0.75) -> np.ndarray:
    n = int(duration * SR)
    local = np.arange(n, dtype=np.float32) / SR
    env = np.exp(-local * 5.5).astype(np.float32)
    tone = np.sin(2.0 * np.pi * (62.0 - 22.0 * local / duration) * local)
    thump = rng.normal(0.0, 1.0, n).astype(np.float32)
    thump = np.convolve(thump, np.ones(200, dtype=np.float32) / 200.0, mode="same")
    return (tone * 0.16 + thump * 0.035) * env


def synthesize_music(total: float, scene_starts: list[float]) -> np.ndarray:
    n_total = int(math.ceil(total * SR))
    track = np.zeros((n_total, 2), dtype=np.float32)
    rng = np.random.default_rng(1207)

    bpm = 84.0
    beat = 60.0 / bpm
    bar = 4.0 * beat
    eighth = beat / 2.0
    chords = [
        ([220.00, 261.63, 329.63], 110.00),
        ([174.61, 220.00, 261.63], 87.31),
        ([130.81, 164.81, 196.00], 65.41),
        ([196.00, 246.94, 293.66], 98.00),
    ]
    phases = rng.uniform(0.0, math.tau, 12).astype(np.float32)

    bar_starts = np.arange(0.0, total, bar)
    for bar_index, bar_start in enumerate(bar_starts):
        chord, root = chords[bar_index % len(chords)]
        start = int(bar_start * SR)
        duration = min(bar + 0.65, total - bar_start)
        if duration <= 0:
            continue
        n = int(duration * SR)
        local = np.arange(n, dtype=np.float32) / SR
        attack = np.clip(local / 0.55, 0.0, 1.0)
        release = np.clip((duration - local) / 0.85, 0.0, 1.0)
        env = np.minimum(attack, release)
        for note_index, frequency in enumerate(chord):
            phase = phases[(bar_index * 3 + note_index) % len(phases)]
            left_wave = (
                np.sin(math.tau * frequency * 0.9985 * local + phase)
                + 0.28 * np.sin(math.tau * frequency * 2.0 * local + phase * 0.7)
            )
            right_wave = (
                np.sin(math.tau * frequency * 1.0015 * local + phase + 0.22)
                + 0.28 * np.sin(math.tau * frequency * 2.0 * local + phase * 0.7 + 0.3)
            )
            gain = 0.030 if note_index == 0 else 0.022
            add_signal(track, start, left_wave.astype(np.float32) * env * gain, -0.32)
            add_signal(track, start, right_wave.astype(np.float32) * env * gain, 0.32)

        bass_n = int(min(bar * 1.1, total - bar_start) * SR)
        bass_local = np.arange(bass_n, dtype=np.float32) / SR
        bass_env = np.minimum(
            np.clip(bass_local / 0.08, 0.0, 1.0),
            np.exp(-bass_local * 1.15) * 0.8 + 0.2,
        )
        bass = (
            np.sin(math.tau * root * bass_local + phases[bar_index % len(phases)])
            + 0.18 * np.sin(math.tau * root * 2.0 * bass_local)
        ).astype(np.float32)
        add_signal(track, start, bass * bass_env * 0.065, 0.0)

        kick_n = int(min(0.42, total - bar_start) * SR)
        kick_local = np.arange(kick_n, dtype=np.float32) / SR
        kick = np.sin(math.tau * (58.0 - 20.0 * kick_local) * kick_local) * np.exp(-kick_local * 15.0)
        add_signal(track, start, kick.astype(np.float32) * 0.065, 0.0)

    arp_starts = np.arange(0.0, total, eighth)
    for index, arp_start in enumerate(arp_starts):
        if index % 8 in (0, 6):
            continue
        bar_index = int(arp_start // bar)
        chord, _ = chords[bar_index % len(chords)]
        frequency = chord[index % len(chord)] * (2.0 if index % 3 else 4.0)
        start = int(arp_start * SR)
        duration = min(0.55, total - arp_start)
        n = int(duration * SR)
        local = np.arange(n, dtype=np.float32) / SR
        env = np.exp(-local * 10.0) * np.clip(local / 0.008, 0.0, 1.0)
        pluck = np.sin(math.tau * frequency * local) + 0.16 * np.sin(math.tau * frequency * 2.0 * local)
        pan = -0.42 if index % 2 == 0 else 0.42
        add_signal(track, start, pluck.astype(np.float32) * env * 0.021, pan)

    local_all = np.arange(n_total, dtype=np.float32) / SR
    drone = np.sin(math.tau * 55.0 * local_all) * (
        0.022 + 0.006 * np.sin(math.tau * 0.055 * local_all)
    )
    add_signal(track, 0, drone.astype(np.float32), 0.0)

    air_rate = 240
    air_small = rng.normal(0.0, 1.0, int(total * air_rate) + 4).astype(np.float32)
    air_small[1:] = air_small[1:] - air_small[:-1] * 0.985
    air = np.interp(local_all, np.arange(len(air_small)) / air_rate, air_small).astype(np.float32)
    air *= 0.006
    add_signal(track, 0, air, -0.18)
    add_signal(track, 0, np.roll(air, 331), 0.18)

    for index, scene_start in enumerate(scene_starts):
        if index == 0:
            impact = make_impact(rng)
            add_signal(track, int(scene_start * SR), impact, 0.0)
            continue
        whoosh = make_whoosh(rng)
        add_signal(track, int(max(0.0, scene_start - 0.18) * SR), whoosh, -0.15 if index % 2 else 0.15)
        if index == len(scene_starts) - 1:
            add_signal(track, int(scene_start * SR), make_impact(rng), 0.0)

    peak = float(np.max(np.abs(track)))
    if peak > 0:
        track = track / peak * 0.58

    fade_start = max(0, n_total - int(1.4 * SR))
    fade = np.linspace(1.0, 0.0, n_total - fade_start, dtype=np.float32)[:, None]
    track[fade_start:] *= fade
    return track


def build_mix(timeline: dict) -> Path:
    lang = timeline["lang"]
    voice_dir = ASSETS / "voice" / lang
    mix_path = ASSETS / f"mix_{lang}.wav"
    total = float(timeline["total"])
    n_total = int(math.ceil(total * SR))
    voice_track = np.zeros((n_total, 2), dtype=np.float32)
    for scene in timeline["scenes"]:
        wav_path = voice_dir / f"{scene['id']}.wav"
        samples = read_wav_mono(wav_path)
        peak = float(np.max(np.abs(samples)))
        if peak > 0:
            samples = samples / peak * 0.88
        start = int(round((float(scene["start"]) + float(scene["vo_at"])) * SR))
        end = min(n_total, start + len(samples))
        voice_track[start:end, 0] += samples[: end - start]
        voice_track[start:end, 1] += samples[: end - start]

    scene_starts = [float(scene["start"]) for scene in timeline["scenes"]]
    music = synthesize_music(total, scene_starts)
    bed = music * 0.20
    mix = np.clip(voice_track + bed, -0.98, 0.98)

    pcm = (mix * 32767.0).astype("<i2")
    mix_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(mix_path), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(SR)
        handle.writeframes(pcm.tobytes())
    return mix_path


async def build_language(lang: str, force_tts: bool) -> None:
    timeline_path, timeline = load_timeline(lang)
    voice_dir = ASSETS / "voice" / lang
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    print(f"\n[{lang}] generating {len(timeline['scenes'])} voice clips")
    cursor = 0.0
    for index, scene in enumerate(timeline["scenes"], start=1):
        mp3_path = voice_dir / f"{scene['id']}.mp3"
        wav_path = voice_dir / f"{scene['id']}.wav"
        if force_tts or not mp3_path.exists() or mp3_path.stat().st_size <= 4096:
            await synthesize(scene["vo"], mp3_path, timeline["voice"])
        mp3_to_wav(ffmpeg, mp3_path, wav_path)
        frames, sample_rate, channels = wav_info(wav_path)
        if sample_rate != SR or channels != 1:
            raise RuntimeError(f"unexpected audio format: {wav_path}")
        audio_duration = frames / sample_rate
        duration = max(float(scene["min"]), audio_duration + 1.12)
        duration = math.ceil(duration * 20.0) / 20.0
        scene["audio"] = round(audio_duration, 3)
        scene["start"] = round(cursor, 3)
        scene["dur"] = round(duration, 3)
        scene["vo_at"] = 0.62
        cursor = round(cursor + duration, 3)
        print(
            f"  {index}. {scene['id']}: voice={audio_duration:5.2f}s "
            f"shot={duration:5.2f}s start={scene['start']:5.2f}s"
        )
    timeline["total"] = round(cursor, 3)
    if float(timeline.get("cover_time", 0)) >= cursor:
        timeline["cover_time"] = round(max(0.0, cursor * 0.25), 3)
    save_timeline(timeline_path, timeline)
    print(f"[{lang}] total={timeline['total']:.2f}s, writing mix")
    mix_path = build_mix(timeline)
    print(f"[{lang}] mix: {mix_path} ({mix_path.stat().st_size / 1024 / 1024:.2f} MiB)")


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lang", choices=["zh", "en", "all"], default="all")
    parser.add_argument("--force-tts", action="store_true")
    args = parser.parse_args()
    languages = ["zh", "en"] if args.lang == "all" else [args.lang]
    for lang in languages:
        await build_language(lang, args.force_tts)


if __name__ == "__main__":
    asyncio.run(main())
