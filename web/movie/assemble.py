"""Build a chaptered map film, optionally with music or a recorded voice."""

import argparse
import json
import subprocess
import wave
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory

from voice import language, scenes, stamp


def quote(value):
    return "".join(("\\" if c in r"\;#=" else "") + c for c in value.replace("\n", " "))


def chapter_marks(plan):
    """Give individually timed pages their own markers within a single clip."""
    for shot in scenes(plan):
        start = shot["startFrame"]
        frames = round(shot["seconds"] * plan["fps"])
        if shot is plan.get("scene") and shot.get("chapters"):
            cursor, title = start, shot["title"]
            for second, label in shot["chapters"]:
                split = start + round(second * plan["fps"])
                if not cursor < split < start + frames or not label.strip():
                    raise ValueError("Invalid map chapter at " + str(second))
                yield cursor, split, title
                cursor, title = split, label
            yield cursor, start + frames, title
            continue
        if shot.get("compare") == "bombing" and shot["seconds"] == 38:
            # Both pages are present. Single-page exports last 18 or 20 s.
            split = start + 18 * plan["fps"]
            yield start, split, shot["title"]
            yield (
                split,
                start + frames,
                (
                    "Industrial downtime"
                    if language(plan) == "en"
                    else "Простой промышленности"
                ),
            )
            continue
        fronts = shot.get("fronts") if shot.get("compare") == "frontHistory" else None
        if not fronts or not all(title for _, title in fronts):
            yield start, start + frames, shot["title"]
            continue
        # The renderer samples both endpoints, at i / (frames - 1).
        count = len(fronts)
        if frames < count:
            raise ValueError("Fewer video frames than front pages")
        cursor = start
        for i, (_, title) in enumerate(fronts, 1):
            end = start + (
                frames if i == count else ((frames - 1) * i + count - 1) // count
            )
            yield cursor, end, title
            cursor = end


def chapter_text(plan):
    fps = plan["fps"]
    chapters = [";FFMETADATA1"]
    index = []
    for start, end, title in chapter_marks(plan):
        chapters += [
            "[CHAPTER]",
            f"TIMEBASE=1/{fps}",
            f"START={start}",
            f"END={end}",
            "title=" + quote(title),
        ]
        index.append(f"{stamp(start / fps)[:8]}  {title}")
    return "\n".join(chapters) + "\n", "\n".join(index) + "\n"


def narration(root, plan, destination):
    fps = plan["fps"]
    pos = 0
    # Calculate every position from the absolute video timestamp to avoid drift.
    with wave.open(str(destination), "wb") as out:
        out.setparams((1, 2, 48000, 0, "NONE", ""))

        def pad(to):
            nonlocal pos
            target = round(to * 48000)
            if target < pos:
                raise ValueError(f"Overlapping voice recordings at {to:.3f}s")
            out.writeframesraw(bytes(2 * (target - pos)))
            pos = target

        for s in scenes(plan):
            start = s["startFrame"] / fps
            for b in s.get("beats", []):
                pad(start + b["start"])
                with wave.open(str(root / b["file"]), "rb") as r:
                    if (r.getframerate(), r.getnchannels(), r.getsampwidth()) != (
                        48000,
                        1,
                        2,
                    ):
                        raise ValueError("Expected mono 48 kHz PCM16: " + b["file"])
                    samples = r.readframes(r.getnframes())
                    out.writeframesraw(samples)
                    pos += len(samples) // 2
            pad(start + s["seconds"])


def video_size(plan):
    resolution = plan.get("resolution", "1080p")
    if resolution == "2160p":
        return 3840, 2160
    if resolution == "1080p":
        return 1920, 1080
    raise ValueError("Expected 1080p or 2160p")


def verify(clip, frames, fps, size):
    info = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=nb_frames,r_frame_rate,width,height",
            "-of",
            "json",
            str(clip),
        ]
    )
    stream = json.loads(info)["streams"][0]
    if (stream["width"], stream["height"]) != size:
        raise ValueError(
            f"Render {clip.name} again, expected {size[0]}x{size[1]}, "
            f"got {stream['width']}x{stream['height']}"
        )
    if int(stream["nb_frames"]) != frames or Fraction(stream["r_frame_rate"]) != fps:
        raise ValueError(
            f"Render {clip.name} again, expected {frames} frames at {fps} fps"
        )


def timing(plan):
    """The same integer frame counts drive cuts, chapters and audio length."""
    fps = plan.setdefault("fps", 60 if "scene" in plan else 24)
    if not isinstance(fps, int) or fps < 1 or not scenes(plan):
        raise ValueError("Invalid frame rate or empty timeline")
    frames = 0
    for s in scenes(plan):
        if s.setdefault("startFrame", frames) != frames:
            raise ValueError(f"Inconsistent start of {s['title']}")
        # Match Math.round for positive durations, including half frames.
        count = int(s["seconds"] * fps + 0.5)
        if count < 2:
            raise ValueError(f"Shot too short: {s['title']}")
        frames += count
        s["seconds"] = count / fps
    return frames / fps


def voice_mix(args, gain, seconds, music, lang):
    graph = (
        "[2:a]highpass=f=68,acompressor=threshold=0.08:ratio=2.4:attack=10:release=180:makeup=1.45,"
        "pan=stereo|c0=c0|c1=c0"
    )
    if music:
        args += ["-i", music]
        graph += (
            f"[speech];[4:a]aresample=48000,volume={gain}dB[score];"
            "[speech][score]amix=inputs=2:duration=first:normalize=0"
        )
    # Two passes keep the relative dynamics of speech, music and pauses intact.
    norm = "loudnorm=I=-16:TP=-1.6:LRA=10"
    run = subprocess.run(
        [
            *args,
            "-loglevel",
            "info",
            "-filter_complex",
            graph + "," + norm + ":print_format=json[mix]",
            "-map",
            "[mix]",
            "-f",
            "null",
            "-",
        ],
        stderr=subprocess.PIPE,
        text=True,
        check=True,
    )
    stats, _ = json.JSONDecoder().raw_decode(run.stderr[run.stderr.rfind("{") :])
    norm += (
        f":measured_I={stats['input_i']}:measured_TP={stats['input_tp']}:measured_LRA={stats['input_lra']}"
        f":measured_thresh={stats['input_thresh']}:offset={stats['target_offset']}:linear=true"
    )
    args += [
        "-filter_complex",
        graph + "," + norm + f",aresample=48000,atrim=duration={seconds:.9f}[mix]",
        "-map",
        "[mix]",
        "-map",
        "3:s:0",
        "-metadata:s:a:0",
        f"language={lang}",
        "-metadata:s:s:0",
        f"language={lang}",
        "-disposition:s:0",
        "0",
        "-c:s",
        "mov_text",
    ]


def export(root, dest, plan, music, gain, title, *, voice=False):
    seconds = timing(plan)
    fps = plan["fps"]
    size = video_size(plan)
    clips = root / "clips"
    files = []
    for i, shot in enumerate(scenes(plan), 1):
        name = f"{i:03}.mp4"
        verify(clips / name, round(shot["seconds"] * fps), fps, size)
        files.append(f"file {name}")
    chapters, index = chapter_text(plan)
    (clips / "cuts.txt").write_text("\n".join(files) + "\n", encoding="utf-8")
    (root / "chapters.txt").write_text(index, encoding="utf-8")
    with TemporaryDirectory(dir=dest.parent) as tmp:
        path = Path(tmp)
        (path / "chapters.ini").write_text(chapters, encoding="utf-8")
        args = [
            "ffmpeg",
            "-nostdin",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "concat",
            "-i",
            clips / "cuts.txt",
            "-f",
            "ffmetadata",
            "-i",
            path / "chapters.ini",
        ]
        if voice:
            narration(root, plan, path / "speech.wav")
            args += [
                "-i",
                path / "speech.wav",
                "-f",
                "srt",
                "-i",
                root / "captions.srt",
            ]
            # Keep input arguments ahead of stream mapping in the analysis pass.
            voice_mix(
                args, gain, seconds, music, "eng" if language(plan) == "en" else "rus"
            )
        elif music:
            # Map music alone, even if a previous production left WAV and SRT
            # files in the same workspace. Pad a short score and trim a long one.
            args += [
                "-i",
                music,
                "-map",
                "2:a:0",
                "-af",
                f"aresample=48000,volume={gain}dB,apad,atrim=duration={seconds:.9f}",
                "-metadata:s:a:0",
                "language=zxx",
            ]
        args += [
            "-map",
            "0:v:0",
            "-map_chapters",
            "1",
            "-metadata",
            "title=" + title,
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "384k" if size[1] == 2160 else "224k",
            # FFmpeg can choose an excessively fine chapter time base when
            # combining H.264, 48 kHz audio and mov_text. Keep chapter durations
            # within MP4 sample limits, with exact integer ticks per video frame.
            "-video_track_timescale",
            str(fps * 1000),
            "-movie_timescale",
            str(fps * 1000),
            "-movflags",
            "+faststart",
            path / "film.mp4",
        ]
        subprocess.run(args, check=True)
        film = path / "film.mp4"
        verify(film, round(seconds * fps), fps, size)
        info = subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_chapters", "-of", "json", str(film)]
        )
        stored = json.loads(info)["chapters"]
        for chap, (start, _, name) in zip(stored, chapter_marks(plan), strict=True):
            if (
                abs(float(chap["start_time"]) * fps - start) > 0.5
                or chap["tags"]["title"] != name
            ):
                raise ValueError("Invalid chapter in exported film: " + name)
        film.replace(dest)
    print(f"{dest}   {stamp(seconds)}   {len(files)} cuts")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("destination", type=Path)
    p.add_argument("--music", type=Path, help="Optional, starts at t=0 and plays once")
    p.add_argument(
        "--voice", action="store_true", help="Include prepared narration and captions"
    )
    p.add_argument(
        "--gain", type=float, help="Music gain in dB (default 0, or -22 under speech)"
    )
    p.add_argument("--title")
    args = p.parse_args()
    plan = json.loads((args.root / "plan.json").read_text(encoding="utf-8"))
    gain = args.gain if args.gain is not None else (-22 if args.voice else 0)
    export(
        args.root,
        args.destination,
        plan,
        args.music,
        gain,
        args.title or ("Chronos" if language(plan) == "en" else "Хронос"),
        voice=args.voice,
    )


if __name__ == "__main__":
    main()
