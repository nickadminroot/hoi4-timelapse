"""Build a chaptered MP4 from the numbered clips and timed voice recordings."""

import argparse
import json
import subprocess
import wave
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory

from voice import stamp


def quote(value):
    return "".join(("\\" if c in r"\;#=" else "") + c for c in value.replace("\n", " "))


def chapter_text(plan):
    fps = plan["fps"]
    chapters = [";FFMETADATA1"]
    index = []
    for s in plan["shots"]:
        start = s["startFrame"]
        end = start + round(s["seconds"] * fps)
        title = s["title"]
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

        for s in plan["shots"]:
            start = s["startFrame"] / fps
            for b in s["beats"]:
                pad(start + b["start"])
                with wave.open(str(root / b["file"]), "rb") as r:
                    if (r.getframerate(), r.getnchannels(), r.getsampwidth()) != (48000, 1, 2):
                        raise ValueError("Expected mono 48 kHz PCM16: " + b["file"])
                    samples = r.readframes(r.getnframes())
                    out.writeframesraw(samples)
                    pos += len(samples) // 2
            pad(start + s["seconds"])


def verify(clip, frames, fps):
    info = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=nb_frames,r_frame_rate",
            "-of",
            "json",
            str(clip),
        ]
    )
    stream = json.loads(info)["streams"][0]
    if int(stream["nb_frames"]) != frames or Fraction(stream["r_frame_rate"]) != fps:
        raise ValueError(f"Render {clip.name} again, expected {frames} frames at {fps} fps")


def export(root, dest, plan, music, gain, title):
    fps = plan["fps"]
    clips = root / "clips"
    files = []
    for i, shot in enumerate(plan["shots"], 1):
        name = f"{i:03}.mp4"
        verify(clips / name, round(shot["seconds"] * fps), fps)
        files.append(f"file {name}")
    chapters, index = chapter_text(plan)
    (clips / "cuts.txt").write_text("\n".join(files) + "\n", encoding="utf-8")
    (root / "chapters.txt").write_text(index, encoding="utf-8")
    seconds = sum(round(s["seconds"] * fps) for s in plan["shots"]) / fps
    with TemporaryDirectory(dir=dest.parent) as tmp:
        path = Path(tmp)
        (path / "chapters.ini").write_text(chapters, encoding="utf-8")
        narration(root, plan, path / "speech.wav")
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
            "-i",
            path / "speech.wav",
            "-f",
            "srt",
            "-i",
            root / "captions.srt",
            "-f",
            "ffmetadata",
            "-i",
            path / "chapters.ini",
        ]
        graph = (
            "[1:a]highpass=f=68,acompressor=threshold=0.08:ratio=2.4:attack=10:release=180:makeup=1.45,"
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
            "0:v:0",
            "-map",
            "[mix]",
            "-map",
            "2:s:0",
            "-map_chapters",
            "3",
            "-metadata",
            "title=" + title,
            "-metadata:s:a:0",
            "language=rus",
            "-metadata:s:s:0",
            "language=rus",
            "-disposition:s:0",
            "0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "224k",
            "-c:s",
            "mov_text",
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
        verify(film, round(seconds * fps), fps)
        info = subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_chapters", "-of", "json", str(film)]
        )
        stored = json.loads(info)["chapters"]
        for chap, shot in zip(stored, plan["shots"], strict=True):
            if (
                abs(float(chap["start_time"]) * fps - shot["startFrame"]) > 0.5
                or chap["tags"]["title"] != shot["title"]
            ):
                raise ValueError("Invalid chapter in exported film: " + shot["title"])
        film.replace(dest)
    print(f"{dest}   {stamp(seconds)}   {len(files)} cuts")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("destination", type=Path)
    p.add_argument("--music", type=Path, help="Optional, starts at t=0 and plays once")
    p.add_argument("--gain", type=float, default=-22, help="Music gain in dB")
    p.add_argument("--title", default="Хронос")
    args = p.parse_args()
    plan = json.loads((args.root / "plan.json").read_text(encoding="utf-8"))
    export(args.root, args.destination, plan, args.music, args.gain, args.title)


if __name__ == "__main__":
    main()
