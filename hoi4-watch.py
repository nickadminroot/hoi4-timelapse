#!/usr/bin/env python3
"""Watch one local HOI4 autosave and append complete snapshots to a solid tar.zst."""
import argparse
import datetime as dt
import hashlib
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tarfile
import tempfile
import time

HOME = Path.home()
DATA = Path(os.environ.get('XDG_DATA_HOME') or HOME / '.local/share')
SOURCE = DATA / 'Paradox Interactive/Hearts of Iron IV/save games/autosave.hoi4'
STOP = False


def request_stop(*_):
    global STOP
    STOP = True


def compressor():
    try:
        from compression.zstd import ZstdCompressor as Z, CompressionParameter as P
    except ImportError:
        try:
            import zstandard as zs
        except ImportError:
            raise SystemExit('Use Python 3.14+ with compression.zstd or install zstandard')
        params = zs.ZstdCompressionParameters.from_level(
            6, window_log=27, enable_ldm=1, write_checksum=1)
        z = zs.ZstdCompressor(compression_params=params).compressobj()
        return z.compress, lambda: z.flush(zs.COMPRESSOBJ_FLUSH_BLOCK), z.flush
    z = Z(options={P.compression_level: 6, P.window_log: 27,
                   P.enable_long_distance_matching: 1, P.checksum_flag: 1})
    return z.compress, lambda: z.flush(Z.FLUSH_BLOCK), lambda: z.flush(Z.FLUSH_FRAME)


def stamp(path):
    try:
        s = path.stat()
        return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns
    except FileNotFoundError:
        return None


def snapshot(path, expected):
    # A direct rewrite may pause for seconds. Wait for open handles to close.
    probe = subprocess.run(['fuser', '-s', str(path)], stderr=subprocess.PIPE)
    if probe.stderr or probe.returncode not in (0, 1):
        raise RuntimeError(f'fuser: {probe.stderr.decode(errors="replace")}')
    if probe.returncode == 0:
        return None
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return None
    if len(data) == expected[2] and stamp(path) == expected:
        return data
    return None


def watch(source, folder, initial, seeds):
    for path in seeds:
        yield path.read_bytes(), path.stat().st_mtime_ns
    last = None if seeds else initial
    while not STOP and not (folder / 'STOP').exists():
        time.sleep(0.2)
        current = stamp(source)
        if not current or not current[2]:
            last = None
            continue
        if current == last:
            continue
        time.sleep(0.4)
        if stamp(source) != current:
            continue
        data = snapshot(source, current)
        if data is not None:
            last = current
            yield data, current[3]
            del data


def sync(file):
    file.flush()
    os.fsync(file.fileno())


def record(folder, frames, codec):
    compress, flush_block, finish = codec
    partial = folder / 'saves.tar.zst.part'
    previous = None
    count = 0
    with partial.open('xb') as out, (folder / 'SHA256SUMS').open('x') as sums:
        for data, timestamp in frames:
            digest = hashlib.sha256(data).hexdigest()
            if digest == previous:
                continue
            count += 1
            when = dt.datetime.fromtimestamp(timestamp // 10**9, dt.timezone.utc)
            name = f'{count:06}_{when:%Y%m%d-%H%M%S}Z.hoi4'
            entry = tarfile.TarInfo(name)
            entry.size, entry.mtime = len(data), timestamp // 10**9
            start = out.tell()
            # Tar members are 512-byte aligned. Flush a block, retaining history.
            out.write(compress(entry.tobuf()))
            out.write(compress(data))
            out.write(compress(bytes(-len(data) % 512)))
            out.write(flush_block())
            sync(out)
            sums.write(f'{digest}  {name}\n')
            sync(sums)
            previous = digest
            print(f'Saved {name}  {len(data)} -> +{out.tell()-start} bytes', flush=True)
        out.write(compress(bytes(1024)))
        out.write(finish())
        sync(out)
    partial.rename(folder / 'saves.tar.zst')
    print('Closed:', folder / 'saves.tar.zst', flush=True)


def read_session(folder, destination):
    # Stop at the last committed member. An active frame has no Zstd footer yet.
    checks = (folder / 'SHA256SUMS').read_text().splitlines()
    archive = folder / 'saves.tar.zst'
    if not archive.exists():
        archive = folder / 'saves.tar.zst.part'
    if destination:
        destination.mkdir(parents=True, exist_ok=True)
    try:
        from compression.zstd import DecompressionParameter, ZstdDecompressor
        decoder = ZstdDecompressor(options={DecompressionParameter.window_log_max: 29})
    except ImportError:
        import zstandard
        decoder = zstandard.ZstdDecompressor(max_window_size=512 << 20).decompressobj()
    with archive.open('rb') as stream:
        buffer = bytearray()

        def take(size):
            while len(buffer) < size:
                chunk = stream.read(16384)
                if not chunk:
                    raise SystemExit('Unexpected end of archive')
                buffer.extend(decoder.decompress(chunk))
            data = buffer[:size]
            del buffer[:size]
            return data

        for line in checks:
            digest, name = line.split()
            info = tarfile.TarInfo.frombuf(bytes(take(512)), 'utf8', 'strict')
            if (info.name != name or Path(name).name != name or not name.endswith('.hoi4')
                    or not info.isfile() or info.size <= 0):
                raise SystemExit(f'Invalid entry: {name}')
            data = take(info.size)
            take(-info.size % 512)
            if hashlib.sha256(data).hexdigest() != digest:
                raise SystemExit(f'Checksum mismatch: {name}')
            if destination:
                with (destination / name).open('xb') as output:
                    output.write(data)
            del data
    print(f'Verified {len(checks)} saves')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', nargs='?', type=Path, default=SOURCE)
    parser.add_argument('root', nargs='?', type=Path, default=HOME / 'HOI4-Timelapse')
    parser.add_argument('--prepend', nargs='+', type=Path, default=[],
                        help='Import completed snapshots in order before watching the current file')
    parser.add_argument('--verify', type=Path, metavar='SESSION', help='Check saved frames including a live session')
    parser.add_argument('--extract', type=Path, metavar='DEST', help='Also extract verified frames into a new or empty directory')
    args = parser.parse_args()
    os.umask(0o077)
    if args.verify:
        return read_session(args.verify, args.extract)
    if args.extract:
        parser.error('--extract requires --verify SESSION')
    if not shutil.which('fuser'):
        parser.error('fuser required (psmisc)')
    for sig in signal.SIGINT, signal.SIGTERM, signal.SIGHUP:
        signal.signal(sig, request_stop)
    source = args.source.absolute()
    initial = stamp(source)
    codec = compressor()
    args.root.mkdir(parents=True, exist_ok=True)
    prefix = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d-%H%M%SZ-')
    folder = Path(tempfile.mkdtemp(prefix=prefix, dir=args.root)).absolute()
    print(f'Watching: {source}\nOutput: {folder}\nCtrl+C or create {folder}/STOP to finish.', flush=True)
    record(folder, watch(source, folder, initial, args.prepend), codec)


if __name__ == '__main__':
    main()
