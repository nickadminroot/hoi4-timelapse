"""Time a film to optional narration before running render.mjs."""

import argparse
import hashlib
import json
import re
import wave
from pathlib import Path


def language(plan):
    code = plan.get("language", "ru")
    if code not in ("ru", "en"):
        raise ValueError(f"Unsupported language: {code}")
    return code


def scenes(plan):
    """Keep already recorded legacy clips usable in the audio and mux passes."""
    if "scene" not in plan:
        return plan.get("shots", [])
    if "shots" in plan:
        raise ValueError("Expected one European scene")
    scene = plan["scene"]
    scene.setdefault("title", "Europe" if language(plan) == "en" else "Европа")
    return [scene, *plan.get("finale", [])]


def stamp(t):
    m, ms = divmod(round(t * 1000), 60000)
    return f"{m // 60:02}:{m % 60:02}:{ms // 1000:02},{ms % 1000:03}"


def subtitles(line, start, end):
    # Divide long lines at natural pauses, with roughly equal reading speeds.
    parts = re.split(r"(?<=[,.?!…]) +", line)
    groups = []
    for part in parts:
        if groups and len(groups[-1]) + len(part) < 79:
            groups[-1] += " " + part
        else:
            groups.append(part)
    total = sum(len(x) for x in groups)
    t = start
    for part in groups:
        until = t + (end - start) * len(part) / total
        yield f"{stamp(t)} --> {stamp(until)}\n{part}"
        t = until


def prepare(plan, synth):
    fps, cursor = plan.setdefault("fps", 60 if "scene" in plan else 24), 0
    if not isinstance(fps, int) or fps < 1 or not scenes(plan):
        raise ValueError("Expected positive integer fps and at least one shot")
    captions = []
    for index, shot in enumerate(scenes(plan)):
        # A narrated map can end with silent statistics chapters.
        if index and "scene" in plan and not shot.get("beats"):
            shot["startFrame"] = cursor
            cursor += int(shot["seconds"] * fps + 0.5)
            continue
        t = shot.get("lead", 0.7)
        if not shot["beats"] or t < 0 or shot.get("tail", 0.65) < 0:
            raise ValueError("Missing beats or negative padding in " + shot["title"])
        cues = []
        for beat in shot["beats"]:
            text = beat["text"]
            if not text.strip() or beat.get("pause", 0.65) < 0:
                raise ValueError(
                    "Empty narration or negative pause in " + shot["title"]
                )
            filename, length = synth(text, beat.get("recording"))
            beat.update(start=round(t, 5), file=filename, duration=length)
            cues.append((t, beat))
            at = cursor / fps + t
            captions.extend(
                subtitles(beat.get("subtitle", text.replace("+", "")), at, at + length)
            )
            t += length + beat.get("pause", 0.65)
        frames = round((t + shot.get("tail", 0.65)) * fps)
        duration = frames / fps
        shot.update(seconds=duration, startFrame=cursor, notes=[], pace=[])
        for at, beat in cues:
            if "frame" in beat:
                shot["pace"].append([at / duration, beat["frame"]])
            if "note" in beat:
                shot["notes"].append([max(0, (at - 0.35) / duration), *beat["note"]])
        cursor += frames
    return "\n\n".join(f"{i}\n{line}" for i, line in enumerate(captions, 1)) + "\n"


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("script", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument(
        "--model", type=Path, help="Trusted local Silero v5_ru torch package"
    )
    p.add_argument("--speaker", default="aidar")
    args = p.parse_args()
    root = args.output
    (root / "voice").mkdir(exist_ok=True, parents=True)
    model = None
    version = hashlib.sha256(args.model.read_bytes()).hexdigest() if args.model else ""

    def synth(text, recording):
        nonlocal model
        key = hashlib.sha256((version + args.speaker + text).encode()).hexdigest()[:24]
        filename = recording or "voice/" + key + ".wav"
        path = root / filename
        if not path.exists():
            if recording or not args.model:
                raise ValueError(
                    f"Provide 48 kHz mono PCM16 recording {path} for {text!r}, or pass --model"
                )
            import soundfile
            import torch

            if model is None:
                torch.set_num_threads(5)
                model = torch.package.PackageImporter(str(args.model)).load_pickle(
                    "tts_models", "model"
                )
            torch.manual_seed(27)
            a = model.apply_tts(text=text, speaker=args.speaker, sample_rate=48000)
            soundfile.write(path, a.numpy(), 48000, subtype="PCM_16")
        with wave.open(str(path), "rb") as f:
            if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (48000, 1, 2):
                raise ValueError(filename)
            return filename, f.getnframes() / 48000

    plan = json.loads(args.script.read_text(encoding="utf-8"))
    srt = prepare(plan, synth)
    (root / "captions.srt").write_text(srt, encoding="utf-8")
    (root / "plan.json").write_text(
        json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    for i, s in enumerate(scenes(plan), 1):
        print(
            f"{i:03}  {stamp(s['startFrame'] / plan['fps'])}  {s['seconds']:5.1f}  {s['title']}"
        )
    print("Total", sum(s["seconds"] for s in scenes(plan)))


if __name__ == "__main__":
    main()
