"""Resolve the same local campaign dictionary as the player for offline exports."""

import json
import sys
from pathlib import Path

from .library import Campaign
from .localize import LANGUAGES


def dictionary(folder: Path, language: str):
    if language not in LANGUAGES:
        raise ValueError(f"Unsupported language: {language}")
    item = json.loads((folder / "campaign.json").read_bytes())
    return Campaign(folder, item).labels(language)


if __name__ == "__main__":
    print(dictionary(Path(sys.argv[1]), sys.argv[2]).name)
