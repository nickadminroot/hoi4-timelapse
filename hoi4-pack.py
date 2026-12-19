#!/usr/bin/env python3
"""Repack a completed session without extracting it to disk."""
import argparse
import lzma
import tarfile
import tempfile
import zipfile
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('session', type=Path)
folder = parser.parse_args().session.resolve()
frames = sorted(folder.glob('*.zip'))
if not frames:
    parser.error('No ZIP frames found')
out = folder.with_name(folder.name + '.tar.xz')
if out.exists():
    parser.error(f'Already exists: {out}')
# Keep enough previous plaintext to find matches one full save apart.
filters = [dict(id=lzma.FILTER_LZMA2, preset=3, dict_size=128 << 20)]
with tempfile.TemporaryDirectory(dir=folder.parent) as temp:
    partial = Path(temp) / 'session.tar.xz'
    with lzma.open(partial, 'wb', filters=filters) as stream, \
            tarfile.open(fileobj=stream, mode='w|') as tar:
        for index, path in enumerate(frames, 1):
            print(f'{index}/{len(frames)} {path.name}', flush=True)
            with zipfile.ZipFile(path) as archive:
                items = archive.infolist()
                if len(items) != 1 or not items[0].filename.lower().endswith('.hoi4'):
                    raise ValueError(f'Expected one HOI4 save in {path}')
                info = tarfile.TarInfo(path.stem + '.hoi4')
                info.size = items[0].file_size
                info.mtime = int(path.stat().st_mtime)
                with archive.open(items[0]) as src:
                    tar.addfile(info, src)
    if out.exists():
        raise FileExistsError(out)
    partial.rename(out)
print(f'{out} ({out.stat().st_size:,} bytes)')
