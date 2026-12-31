"""Exercise the real watcher (including the packaged Windows executable)."""

import hashlib
import io
import os
import random
import runpy
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
from pathlib import Path

from compression import zstd

SCRIPT = Path(__file__).resolve().parents[1] / 'hoi4-watch.py'
EXE = os.environ.get('HOI4_WATCH_EXE')
COMMAND = [EXE] if EXE else [sys.executable, SCRIPT]


@unittest.skipUnless(sys.platform.startswith('linux'), 'Linux game discovery')
class SourceTest(unittest.TestCase):
    def test_running_game(self):
        recorder = runpy.run_path(str(SCRIPT))
        with tempfile.TemporaryDirectory() as tmp:
            proc = Path(tmp)
            process = proc / '42'
            process.mkdir()
            native = proc / 'native'
            detect = recorder['running_game_data']
            (process / 'comm').write_bytes(b'hoi4.exe\n')
            self.assertIsNone(detect(native, proc))
            (process / 'environ').write_bytes(b'OTHER=1\0WINEPREFIX=/my games/pfx/\0')
            self.assertEqual(detect(native, proc), Path('/my games/pfx/drive_c/users/steamuser/Documents'))
            (process / 'comm').write_bytes(b'hoi4\n')
            self.assertEqual(detect(native, proc), native)

    def test_secondary_steam_library(self):
        recorder = runpy.run_path(str(SCRIPT))
        with tempfile.TemporaryDirectory() as tmp:
            native = Path(tmp)
            steam = native / 'Steam'
            library = native / 'Extra games'
            detect = recorder['last_game_data']
            self.assertEqual(detect(native, [steam]), native)
            (steam / 'steamapps').mkdir(parents=True)
            (steam / 'steamapps/libraryfolders.vdf').write_text(f'\t"path"\t"{library}"\n')
            proton = library / 'steamapps/compatdata/394360/pfx/drive_c/users/steamuser/Documents'
            for data, filename, timestamp in [(native, 'save games/autosave.hoi4', 1),
                                              (proton, 'logs/system.log', 2),
                                              (native, 'logs/system.log', 3)]:
                path = data / 'Paradox Interactive/Hearts of Iron IV' / filename
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
                os.utime(path, (timestamp, timestamp))
                self.assertEqual(detect(native, [steam]), data)


class RecorderTest(unittest.TestCase):
    def test_live_reader_allows_finalization(self):
        open_archive = runpy.run_path(str(SCRIPT))['open_archive']
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            partial = folder / 'saves.tar.zst.part'
            partial.write_bytes(b'in progress')
            with open_archive(folder) as stream:
                partial.rename(folder / 'saves.tar.zst')
                self.assertEqual(stream.read(), b'in progress')

    def test_continuous_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            source = base / 'старый сейв.hoi4'
            source.write_bytes(b'previous game')
            root = base / 'Мои записи'
            log = base / 'log.txt'
            with log.open('wb') as output:
                process = subprocess.Popen([*COMMAND, source, root], stdin=subprocess.DEVNULL,
                                           stdout=output, stderr=subprocess.STDOUT)
            try:
                def wait_until(condition):
                    deadline = time.monotonic() + 30
                    while not condition():
                        if process.poll() is not None or time.monotonic() >= deadline:
                            self.fail(f'Watcher stopped or timed out: {log.read_bytes()!r}')
                        time.sleep(0.05)

                wait_until(lambda: any(root.glob('*/SHA256SUMS')))
                session, = root.iterdir()
                sums = session / 'SHA256SUMS'
                partial = session / 'saves.tar.zst.part'
                archive = session / 'saves.tar.zst'
                time.sleep(1)
                self.assertEqual(sums.read_bytes(), b'')

                # Hold a writer open longer than the stability delay. A reader
                # can see the first half, but must not commit it as a save.
                first = b'HOI4bin' + random.Random(42).randbytes(2 << 20)
                with source.open('wb') as writer:
                    writer.write(first[:1000])
                    writer.flush()
                    time.sleep(1.5)
                    self.assertEqual(sums.read_bytes(), b'')
                    writer.write(first[1000:])
                wait_until(lambda: sums.read_bytes().count(b'\n') >= 1)
                self.assertTrue(partial.exists())
                self.assertFalse(archive.exists())
                self.assertFalse(list(session.glob('*.zip')))
                dest = base / 'Восстановлено'
                subprocess.run([*COMMAND, '--verify', session, '--extract', dest],
                               check=True, timeout=30)
                recovered, = dest.iterdir()
                self.assertEqual(recovered.read_bytes(), first)

                source.write_bytes(first)  # Duplicate content with a new timestamp.
                time.sleep(1.5)
                self.assertEqual(sums.read_bytes().count(b'\n'), 1)
                second = first[:-10] + b'next day!!'
                staging = base / 'replacement'
                staging.write_bytes(second)
                staging.replace(source)
                wait_until(lambda: sums.read_bytes().count(b'\n') >= 2)
                (session / 'STOP').touch()
                self.assertEqual(process.wait(timeout=30), 0, log.read_bytes())
            finally:
                if process.poll() is None:
                    for folder in root.glob('*/SHA256SUMS'):
                        (folder.parent / 'STOP').touch()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()

            self.assertFalse(partial.exists())
            self.assertEqual(source.read_bytes(), second)
            subprocess.run([*COMMAND, '--verify', session], check=True, timeout=30)
            # Two nearly identical incompressible saves fit into little more
            # than one. Flushing a frame per save would break this property.
            compressed = archive.read_bytes()
            self.assertLess(len(compressed), len(first) * 1.1)
            decoder = zstd.ZstdDecompressor()
            payload = decoder.decompress(compressed)
            self.assertTrue(decoder.eof)
            self.assertEqual(decoder.unused_data, b'')
            with tarfile.open(fileobj=io.BytesIO(payload)) as tar:
                entries = tar.getmembers()
                self.assertEqual(len(entries), 2)
                manifest = b''
                for index, (member, expected) in enumerate(zip(entries, (first, second), strict=True), 1):
                    self.assertRegex(member.name, rf'^{index:06}_\d{{8}}-\d{{6}}Z\.hoi4$')
                    with tar.extractfile(member) as stream:
                        self.assertEqual(stream.read(), expected)
                    digest = hashlib.sha256(expected).hexdigest()
                    manifest += f'{digest}  {member.name}\n'.encode('ascii')
                self.assertEqual(sums.read_bytes(), manifest)


if __name__ == '__main__':
    unittest.main()
