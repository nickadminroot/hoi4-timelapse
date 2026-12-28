"""Build the Windows recorder, a per-user MSI and a portable ZIP from one payload."""
import argparse
import os
import subprocess
import sys
from importlib import metadata
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

PROJECT = Path(__file__).resolve().parents[1]
OUT = PROJECT / 'build/windows'
PAYLOAD = OUT / 'hoi4-watch'


def licenses():
    notices = []

    def add(name, text):
        notices.extend([name, '=' * len(name), '', text.strip(), ''])

    add('Chronos / hoi4-watch', (PROJECT / 'LICENSE').read_text(encoding='utf-8'))
    python = Path(sys.base_prefix)
    add(f'CPython {sys.version.split()[0]} and bundled libraries',
        (python / 'LICENSE.txt').read_text(encoding='utf-8'))
    for library in ('tcl', 'tk'):
        bundle, = (python / 'tcl').glob(f'lib{library}*.zip')
        with ZipFile(bundle) as archive:
            add(bundle.stem[3:], archive.read(f'{library}_library/license.terms').decode())
    dist = metadata.distribution('PyInstaller')
    add(f'PyInstaller {dist.version}', dist.read_text('licenses/COPYING.txt'))
    return '\n'.join(notices).replace('\r\n', '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wix', default='wix', help='Path to WiX 5 wix.exe')
    args = parser.parse_args()
    os.chdir(PROJECT)
    subprocess.run([sys.executable, '-m', 'PyInstaller', '--noconfirm', '--onedir', '--windowed',
                    '--noupx', '--icon', PROJECT / 'hoi4-watch.ico', '--specpath', 'build',
                    '--workpath', 'build/pyinstaller', '--distpath', OUT, 'hoi4-watch.py'], check=True)
    (PAYLOAD / 'LICENSES.txt').write_text(licenses(), encoding='utf-8', newline='\r\n')
    subprocess.run([args.wix, 'build', '-arch', 'x64', '-d', f'Payload={PAYLOAD}',
                    '-pdbtype', 'none', '-o', OUT / 'Chronos-Recorder.msi',
                    'windows/recorder.wxs'], check=True)
    with ZipFile(OUT / 'HOI4-Timelapse.zip', 'w', compression=ZIP_DEFLATED) as archive:
        for file in sorted(PAYLOAD.rglob('*')):
            if file.is_file():
                archive.write(file, file.relative_to(OUT))


if __name__ == '__main__':
    main()
