#!/usr/bin/env python3
"""Watch one local HOI4 autosave and append complete snapshots to a solid tar.zst."""
import argparse
import datetime as dt
import hashlib
import itertools
import os
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path

HOME = Path.home()
STOP = False


GAME_DIR = Path('Paradox Interactive/Hearts of Iron IV')
AUTOSAVE = Path('save games/autosave.hoi4')
PROTON_DOCUMENTS = Path('drive_c/users/steamuser/Documents')


def running_game_data(native, proc=Path('/proc')):
    for process in proc.glob('[0-9]*'):
        try:
            name = (process / 'comm').read_bytes().strip().lower()
            if name == b'hoi4':
                return native
            if name == b'hoi4.exe':
                for entry in (process / 'environ').read_bytes().split(b'\0'):
                    if entry.startswith(b'WINEPREFIX='):
                        return Path(os.fsdecode(entry.split(b'=', 1)[1])) / PROTON_DOCUMENTS
        except OSError:
            continue  # Process exited or belongs to another user.


def steam_libraries(steam):
    yield steam
    try:
        config = (steam / 'steamapps/libraryfolders.vdf').read_text(errors='replace')
    except OSError:
        return
    for path in re.findall(r'^\s*"path"\s+"([^"]+)"', config, re.MULTILINE):
        yield Path(path)


def last_game_data(native, steam_roots):
    candidates = [native]
    for root in steam_roots:
        for library in steam_libraries(root):
            documents = library / 'steamapps/compatdata/394360/pfx' / PROTON_DOCUMENTS
            if (documents / GAME_DIR).is_dir():
                candidates.append(documents)

    def activity(data):
        latest = 0
        # The launch log exists even before the first autosave of a campaign.
        for relative in ('logs/system.log', AUTOSAVE):
            try:
                latest = max(latest, (data / GAME_DIR / relative).stat().st_mtime_ns)
            except OSError:
                pass
        return latest

    return max(candidates, key=activity)


def default_source():
    if os.name == 'nt':
        import ctypes
        # CSIDL_PERSONAL | CSIDL_FLAG_DONT_VERIFY follows redirected Documents
        # (including OneDrive), even before the first save exists.
        documents = ctypes.create_unicode_buffer(260)
        result = ctypes.windll.shell32.SHGetFolderPathW(None, 0x4005, None, 0, documents)
        if result:
            raise OSError('Cannot locate Documents. Pass the path to autosave.hoi4.')
        data = Path(documents.value)
    else:
        data = Path(os.environ.get('XDG_DATA_HOME') or HOME / '.local/share')
        if sys.platform.startswith('linux'):
            data = running_game_data(data) or last_game_data(data, (
                data / 'Steam', HOME / '.steam/steam',
                HOME / '.var/app/com.valvesoftware.Steam/.local/share/Steam',
            ))
    return data / GAME_DIR / AUTOSAVE


def request_stop(*_):
    global STOP
    STOP = True


def stopping(folder, cancel):
    if STOP or (cancel and cancel.is_set()) or (folder / 'STOP').exists():
        return True
    if cancel is None and os.name == 'nt' and sys.stdin and sys.stdin.isatty():
        import msvcrt
        return msvcrt.kbhit() and msvcrt.getwch() == '\r'
    return False


def compressor():
    try:
        from compression.zstd import CompressionParameter as P
        from compression.zstd import ZstdCompressor as Z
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


def save_unavailable(error):
    # Windows may deny access while the game holds a share or byte-range lock.
    return isinstance(error, FileNotFoundError) or getattr(error, 'winerror', None) in (32, 33)


def stamp(path):
    try:
        s = path.stat()
        return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns
    except OSError as error:
        if save_unavailable(error):
            return None
        raise


def windows_handle(path, *, allow_write):
    import _winapi
    share = 0x1 | 0x4  # FILE_SHARE_READ | FILE_SHARE_DELETE
    if allow_write:
        share |= 0x2  # FILE_SHARE_WRITE
    return _winapi.CreateFile(str(path), _winapi.GENERIC_READ, share, 0,
                              _winapi.OPEN_EXISTING, 0, 0)


def shared_reader(path):
    # A plain Windows open() prevents both the game from replacing the save
    # and a recorder from renaming its .part while --verify is reading it.
    if os.name != 'nt':
        return path.open('rb')
    import _winapi
    import msvcrt
    handle = windows_handle(path, allow_write=True)
    try:
        fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
    except OSError:
        _winapi.CloseHandle(handle)
        raise
    return os.fdopen(fd, 'rb')


def windows_snapshot(path):
    import _winapi
    # A writer allowing readers still conflicts with this short probe. Check
    # both sides of the read because the writer might reopen the save.
    _winapi.CloseHandle(windows_handle(path, allow_write=False))
    with shared_reader(path) as stream:
        data = stream.read()
    _winapi.CloseHandle(windows_handle(path, allow_write=False))
    return data


def linux_snapshot(path):
    # A direct rewrite may pause for seconds. Wait for open handles to close.
    probe = subprocess.run(['fuser', '-s', str(path)], check=False, stderr=subprocess.PIPE)
    if probe.stderr or probe.returncode not in (0, 1):
        raise RuntimeError(f'fuser: {probe.stderr.decode(errors="replace")}')
    if probe.returncode == 1:
        return path.read_bytes()


def snapshot(path, expected):
    try:
        data = windows_snapshot(path) if os.name == 'nt' else linux_snapshot(path)
    except OSError as error:
        if save_unavailable(error):
            return None
        raise
    if data is not None and len(data) == expected[2] and stamp(path) == expected:
        return data
    return None


def watch(source, folder, initial, seeds, cancel):
    for path in seeds:
        yield path.read_bytes(), path.stat().st_mtime_ns
    last = None if seeds else initial
    while True:
        # Check once more on stop, even if the last save arrived during compression.
        final = stopping(folder, cancel)
        if not final:
            time.sleep(0.2)
        current = stamp(source)
        if not current or not current[2]:
            last = None
        elif current != last:
            time.sleep(0.4)
            data = snapshot(source, current) if stamp(source) == current else None
            if data is not None:
                last = current
                yield data, current[3]
                del data
        if final:
            break


def sync(file):
    file.flush()
    os.fsync(file.fileno())


def record(folder, frames, codec, saved):
    compress, flush_block, finish = codec
    partial = folder / 'saves.tar.zst.part'
    previous = None
    count = 0
    manifest = folder / 'SHA256SUMS'
    with partial.open('xb') as out, manifest.open('x', encoding='ascii', newline='\n') as sums:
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
            if saved:
                saved(count, when, out.tell())
            else:
                print(f'Saved {name}  {len(data)} -> +{out.tell()-start} bytes', flush=True)
        out.write(compress(bytes(1024)))
        out.write(finish())
        sync(out)
    partial.rename(folder / 'saves.tar.zst')
    return (folder / 'saves.tar.zst').stat().st_size


def open_archive(folder):
    # Finalization can rename the file between checking the path and opening it.
    archive = folder / 'saves.tar.zst'
    if not archive.exists():
        try:
            return shared_reader(folder / 'saves.tar.zst.part')
        except FileNotFoundError:
            pass
    return shared_reader(archive)


def read_session(folder, destination):
    # Stop at the last committed member. An active frame has no Zstd footer yet.
    checks = (folder / 'SHA256SUMS').read_text().splitlines()
    if destination:
        destination.mkdir(parents=True, exist_ok=True)
    try:
        from compression.zstd import DecompressionParameter, ZstdDecompressor
        decoder = ZstdDecompressor(options={DecompressionParameter.window_log_max: 29})
    except ImportError:
        import zstandard
        decoder = zstandard.ZstdDecompressor(max_window_size=512 << 20).decompressobj()
    with open_archive(folder) as stream:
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


def run_session(source, root, seeds=(), *, cancel=None, started=None, saved=None):
    initial = stamp(source)
    codec = compressor()
    root.mkdir(parents=True, exist_ok=True)
    prefix = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d-%H%M%SZ-')
    folder = Path(tempfile.mkdtemp(prefix=prefix, dir=root)).absolute()
    frames = watch(source, folder, initial, seeds, cancel)
    if started:
        started(folder)
        # A window opened and closed before the first save leaves no empty archive.
        first = next(frames, None)
        if first is None:
            try:
                folder.rmdir()  # Only if still empty.
            except OSError:
                pass
            return 0
        frames = itertools.chain([first], frames)
        del first
    else:
        keys = 'Enter, Ctrl+C' if os.name == 'nt' else 'Ctrl+C'
        print(f'Watching: {source}\nOutput: {folder}\nWaiting for the NEXT save. '
              f'{keys} or create {folder / "STOP"} to finish.', flush=True)
    size = record(folder, frames, codec, saved)
    if not started:
        print('Closed:', folder / 'saves.tar.zst', flush=True)
    return size


def connect_console():
    # The windowed bootloader has no console. Keep redirected handles intact.
    import ctypes
    if sys.stdout is None and ctypes.windll.kernel32.AttachConsole(-1):  # ATTACH_PARENT_PROCESS
        sys.stdout = open('CONOUT$', 'w', encoding='utf-8', buffering=1)  # noqa: SIM115
        if sys.stderr is None:
            sys.stderr = sys.stdout
        if sys.stdin is None:
            sys.stdin = open('CONIN$', 'r', encoding='utf-8')  # noqa: SIM115
    if sys.stdout and not sys.stdout.isatty():
        sys.stdout.reconfigure(encoding='utf-8')


def main():
    if os.name == 'nt' and len(sys.argv) > 1 and '--gui' not in sys.argv:
        connect_console()
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--gui', action='store_true', help='Open the recorder window')
    mode.add_argument('--cli', action='store_true', help='Record in the terminal')
    parser.add_argument('source', nargs='?', type=Path, help='Local autosave.hoi4 to watch')
    parser.add_argument('root', nargs='?', type=Path, help='Folder for recordings')
    parser.add_argument('--prepend', nargs='+', type=Path, default=[],
                        help='Import completed snapshots in order before watching the current file')
    parser.add_argument('--verify', type=Path, metavar='SESSION', help='Check saved frames including a live session')
    parser.add_argument('--extract', type=Path, metavar='DEST', help='Also extract verified frames into a new or empty directory')
    args = parser.parse_args()
    if os.name != 'nt':
        os.umask(0o077)
    if args.gui and (args.verify or args.extract or args.prepend):
        parser.error('--verify, --extract and --prepend use the command line')
    if args.verify:
        return read_session(args.verify, args.extract)
    if args.extract:
        parser.error('--extract requires --verify SESSION')
    if os.name != 'nt' and not shutil.which('fuser'):
        parser.error('fuser required (psmisc)')
    root = args.root or HOME / 'HOI4-Timelapse'
    if args.gui or (os.name == 'nt' and not args.cli and not args.prepend and args.root is None):
        from recorder_gui import run_gui
        run_gui(args.source, root, default_source, run_session)
        return
    extra_signal = signal.SIGBREAK if os.name == 'nt' else signal.SIGHUP
    for sig in signal.SIGINT, signal.SIGTERM, extra_signal:
        signal.signal(sig, request_stop)
    run_session((args.source or default_source()).absolute(), root, args.prepend)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        if os.name != 'nt' or not getattr(sys, 'frozen', False):
            raise
        if sys.stderr:
            print(f'Error: {error}', file=sys.stderr)
        else:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, str(error), 'Chronos · HOI4', 0x10)
        sys.exit(1)
