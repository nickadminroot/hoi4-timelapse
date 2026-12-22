"""Resolve the same local campaign dictionary as the player for offline exports."""

import json
import sys
from pathlib import Path

from .library import Campaign
from .localize import LANGUAGES

if __name__ == "__main__":
    folder = Path(sys.argv[1])
    language = sys.argv[2]
    if language not in LANGUAGES:
        raise ValueError(f"Unsupported language: {language}")
    campaign = Campaign(folder, json.loads((folder / "campaign.json").read_bytes()))
    print(campaign.labels(language).name)
