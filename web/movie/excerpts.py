"""Attach the corresponding parts of a local score to individual Full HD cuts."""

import argparse
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from assemble import timing, verify
from voice import scenes


def intervals(plan, cuts):
    """Absolute start, frame count, title, in the input order of render.mjs clips."""
    timing(plan)
    parts, fps = scenes(plan), plan["fps"]
    if not isinstance(cuts, list) or not cuts:
        raise ValueError("Empty cut list")
    for cut in cuts:
        chapter = cut["chapter"]
        if type(chapter) is not int or not 1 <= chapter <= len(parts):
            raise ValueError(f"Invalid chapter {chapter}")
        part = parts[chapter - 1]
        start = int(cut.get("from", 0) * fps + 0.5)
        end = int(cut.get("to", part["seconds"]) * fps + 0.5)
        if (
            "at" in cut
            or cut.get("from", 0) < 0
            or not 0 <= start < end <= round(part["seconds"] * fps)
        ):
            raise ValueError(f"Invalid clip in chapter {chapter}")
        yield part["startFrame"] + start, end - start, cut.get("title", part["title"])


def export(source, destination, plan, cuts, score):
    jobs = list(intervals(plan, cuts))
    fps = plan["fps"]
    if source.resolve() == destination.resolve():
        raise ValueError("Choose a separate output directory for the scored clips")
    destination.mkdir(parents=True, exist_ok=True)
    for i, (start, count, title) in enumerate(jobs, 1):
        name = f"{i:03}.mp4"
        verify(source / name, count, fps, (1920, 1080))
        duration = count / fps
        fade = min(0.38, duration / 3)
        with TemporaryDirectory(dir=destination) as folder:
            result = Path(folder) / name
            subprocess.run(
                [
                    "ffmpeg",
                    "-nostdin",
                    "-v",
                    "error",
                    "-i",
                    str(source / name),
                    "-ss",
                    str(start / fps),
                    "-t",
                    str(duration),
                    "-i",
                    str(score),
                    "-map",
                    "0:v:0",
                    "-map",
                    "1:a:0",
                    "-c:v",
                    "copy",
                    "-af",
                    f"afade=t=in:d={fade},afade=t=out:st={duration - fade}:d={fade}",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "320k",
                    "-metadata",
                    f"title={title}",
                    "-movflags",
                    "+faststart",
                    str(result),
                ],
                check=True,
            )
            audio = subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    "a:0",
                    "-show_entries",
                    "stream=duration",
                    "-of",
                    "csv=p=0",
                    str(result),
                ]
            )
            if not audio or abs(float(audio) - duration) > 0.024:
                raise ValueError(f"Music does not cover the full clip {name}")
            result.replace(destination / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("plan", "cuts", "source", "score", "destination"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    export(
        args.source,
        args.destination,
        json.loads(args.plan.read_bytes()),
        json.loads(args.cuts.read_bytes()),
        args.score,
    )
