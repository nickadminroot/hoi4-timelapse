"""Random access to the original HOI4 saves in a completed campaign.

Each group has a standalone Zstandard frame followed by independent frames
using the first save as a raw prefix. Even the last download needs at most
one other save. No uncompressed files are written to disk.
"""

import os
import sqlite3
import struct
import tarfile
import threading
import zipfile
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import file_digest, sha256
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import BinaryIO, NamedTuple

try:
    from compression import zstd
except ImportError as error:
    raise ImportError(
        "Replay saves require Python 3.14+ with compression.zstd"
    ) from error

_MAX_SIZE = 512 << 20  # Same cap as parser/archive.cpp, also for nested ZIPs.
ZSTD_READ = {zstd.DecompressionParameter.window_log_max: 29}
_GROUP = 16
_MAGIC = b"HOI4\x01"
_P = zstd.CompressionParameter
_OPTIONS = {
    _P.compression_level: 3,
    _P.window_log: 27,
    _P.enable_long_distance_matching: 1,
}


def _check_size(size: int) -> None:
    if type(size) is not int or not 0 < size <= _MAX_SIZE:
        raise ValueError(f"Invalid save or member size: {size!r}")


def _sources(path: Path) -> tuple[Path, ...]:
    # Keep the order and precedence of read_saves() in parser/archive.cpp.
    if not path.is_dir():
        return (path,)
    if (path / "saves.tar.zst").exists():
        return (path / "saves.tar.zst",)
    files = sorted(
        p for p in path.iterdir() if p.suffix in (".zip", ".hoi4") and p.is_file()
    )
    if not files:
        raise ValueError(f"No saves found in {path}")
    return tuple(files)


def _zip(source: Path | BytesIO, nested: bool = False) -> Iterator[BinaryIO]:
    with zipfile.ZipFile(source) as archive:
        for entry in archive.infolist():
            if entry.is_dir():
                continue
            if entry.filename.endswith(".hoi4"):
                _check_size(entry.file_size)
                with archive.open(entry) as src:
                    yield src
            elif not nested and entry.filename.endswith(".zip"):
                _check_size(entry.file_size)
                with archive.open(entry) as src:
                    yield from _zip(BytesIO(src.read(entry.file_size)), nested=True)


def _originals(files: tuple[Path, ...]) -> Iterator[BinaryIO]:
    """Yield open members so fallback can skip earlier saves without copying them."""
    for path in files:
        if path.suffix == ".hoi4":
            with path.open("rb") as src:
                size = os.fstat(src.fileno()).st_size
                _check_size(size)
                yield src
        elif path.suffix == ".zip":
            yield from _zip(path)
        else:
            mode = "r:zst" if path.suffix == ".zst" else "r:xz"
            options = {"options": ZSTD_READ} if mode == "r:zst" else {}
            with tarfile.open(path, mode, stream=True, **options) as archive:
                for member in archive:
                    if not member.isfile() or not member.name.endswith(
                        (".hoi4", ".zip")
                    ):
                        continue
                    _check_size(member.size)
                    with archive.extractfile(member) as src:
                        if member.name.endswith(".hoi4"):
                            yield src
                        else:
                            yield from _zip(BytesIO(src.read(member.size)), nested=True)
                # tar stops at the first zero header. Finish the outer stream
                # as well so a truncated or damaged trailer fails preparation.
                while archive.fileobj.read(1 << 20):
                    pass


class _Frame(NamedTuple):
    number: int
    size: int
    digest: str

    def verify(self, data: bytes) -> bytes:
        if len(data) != self.size or sha256(data).hexdigest() != self.digest:
            raise ValueError(f"Size or SHA-256 mismatch for frame {self.number}")
        return data


class _Campaign(NamedTuple):
    files: tuple[Path, ...]
    frames: tuple[_Frame, ...]
    key: bytes


def _campaign(source: Path, database: Path) -> _Campaign:
    files = _sources(source)
    key = sha256(_MAGIC + bytes([_GROUP]))
    for path in files:
        s = path.stat()
        key.update(
            repr(
                (str(path), s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
            ).encode()
        )
    frames = _frames(database)
    for frame in frames:
        key.update(repr(frame).encode())
    return _Campaign(files, frames, _MAGIC + key.digest())


def _frames(database: Path) -> tuple[_Frame, ...]:
    uri = database.as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        rows = db.execute("SELECT frame, bytes, sha256 FROM frames ORDER BY frame")
        frames = tuple(_Frame(*row) for row in rows)
    if not frames:
        raise ValueError("Campaign contains no frames")
    for i, frame in enumerate(frames, 1):
        _check_size(frame.size)
        if frame.number != i:
            raise ValueError(f"Missing frame {i} in campaign")
    return frames


def _prefix(data: bytes):
    # libzstd requires at least eight bytes for a raw dictionary.
    return zstd.ZstdDict(data, is_raw=True).as_prefix if len(data) >= 8 else None


def _jobs(campaign: _Campaign):
    prefix = None
    with closing(_originals(campaign.files)) as saves:
        for i, src in enumerate(saves):
            if i >= len(campaign.frames):
                raise ValueError("More saves than frames in campaign")
            frame = campaign.frames[i]
            data = src.read(frame.size + 1)
            if i % _GROUP == 0:
                yield frame, data, None
                prefix = _prefix(data)
            else:
                yield frame, data, prefix


def _encode(job) -> bytes:
    frame, data, prefix = job
    return zstd.compress(frame.verify(data), options=_OPTIONS, zstd_dict=prefix)


# One file, opened once per reader. A rename can never pair an old offset
# with new data. Layout: key, SHA-256 of the rest, N+1 absolute offsets, blobs.
def _offsets(src: BinaryIO, campaign: _Campaign, *, verify: bool = False):
    if src.read(len(campaign.key)) != campaign.key:
        return None
    checksum = src.read(32)
    start = src.tell()
    table = struct.Struct(f"<{len(campaign.frames) + 1}Q")
    raw = src.read(table.size)
    if len(raw) != table.size:
        return None
    offsets = table.unpack(raw)
    if offsets[0] != src.tell() or offsets[-1] != os.fstat(src.fileno()).st_size:
        return None
    for frame, a, b in zip(campaign.frames, offsets, offsets[1:]):
        # Even an incompressible Zstandard frame fits this bound.
        if not 0 < b - a <= frame.size + frame.size // 128 + 1024:
            return None
    if verify:
        src.seek(start)
        if file_digest(src, "sha256").digest() != checksum:
            return None
    return offsets


def _decode(src: BinaryIO, offsets, frame: _Frame, prefix=None) -> bytes:
    a, b = offsets[frame.number - 1 : frame.number + 1]
    src.seek(a)
    decoder = zstd.ZstdDecompressor(
        zstd_dict=prefix, options={zstd.DecompressionParameter.window_log_max: 27}
    )
    data = decoder.decompress(src.read(b - a), frame.size + 1)
    if not decoder.eof or decoder.unused_data:
        raise ValueError(f"Invalid compressed frame {frame.number}")
    return frame.verify(data)


class Saves:
    """One cache directory per campaign. Safe to read during preparation."""

    def __init__(self, source: Path, database: Path, cache: Path):
        self._source = Path(source).absolute()
        self._database = Path(database).absolute()
        self._pack = Path(cache).absolute() / "saves.pack"
        self._lock = threading.Lock()

    def prepare(self, progress: Callable[[int, int], None] | None = None) -> None:
        """Build or verify the index. Report completion only after publication."""
        with self._lock:
            campaign = _campaign(self._source, self._database)
            total = len(campaign.frames)
            try:
                with self._pack.open("rb") as src:
                    ready = _offsets(src, campaign, verify=True) is not None
            except FileNotFoundError:
                ready = False
            if not ready:
                self._build(campaign, progress)
            if progress is not None:
                progress(total, total)

    def _build(self, campaign, progress):
        total = len(campaign.frames)
        if progress is not None:
            progress(0, total)
        self._pack.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=self._pack.parent, delete_on_close=False) as out:
            out.write(campaign.key)
            start = out.tell() + 32
            table = struct.Struct(f"<{total + 1}Q")
            out.seek(start + table.size)
            offsets = [out.tell()]
            # Bound the number of large plaintext saves in flight. map preserves
            # archive order while zstd and SHA-256 run alongside decompression.
            with closing(_jobs(campaign)) as jobs, ThreadPoolExecutor(2) as pool:
                for i, blob in enumerate(pool.map(_encode, jobs, buffersize=2), 1):
                    out.write(blob)
                    offsets.append(out.tell())
                    if progress is not None and i < total:
                        progress(i, total)
            if len(offsets) != total + 1:
                raise ValueError("Fewer saves than frames in campaign")
            out.seek(start)
            out.write(table.pack(*offsets))
            out.seek(start)
            digest = file_digest(out, "sha256").digest()
            out.seek(len(campaign.key))
            out.write(digest)
            out.close()
            if _campaign(self._source, self._database).key != campaign.key:
                raise ValueError("Archive or campaign changed during preparation")
            os.replace(out.name, self._pack)

    def identity(self) -> str:
        """Ordered, fixed-width hashes identify the recording across imports."""
        return sha256(
            b"".join(bytes.fromhex(f.digest) for f in _frames(self._database))
        ).hexdigest()

    def verify_original(self, count, manifest, progress) -> str:
        """Read the entire source, never the disposable pack, before archiving."""
        campaign = _campaign(self._source, self._database)
        if len(campaign.frames) != count:
            raise ValueError("Число сейвов в базе не совпадает с карточкой партии")
        checks = manifest.read_text().splitlines() if manifest else None
        if checks is not None and len(checks) != count:
            raise ValueError("Проверьте SHA256SUMS")
        with closing(_originals(campaign.files)) as originals:
            for frame, src in zip(campaign.frames, originals, strict=True):
                frame.verify(src.read(frame.size + 1))
                if (
                    checks is not None
                    and checks[frame.number - 1] != f"{frame.digest}  {src.name}"
                ):
                    raise ValueError("Проверьте SHA256SUMS")
                progress(frame.number, count)
        if _campaign(self._source, self._database).key != campaign.key:
            raise ValueError("Во время проверки исходные файлы изменились")
        return self.identity()

    def published_frames(self) -> Iterator[bytes]:
        """Scan an indexed archive once, decoding each group's prefix just once."""
        frames = _frames(self._database)
        if self._pack.is_file():
            with self._pack.open("rb") as src:
                key = src.read(len(_MAGIC) + 32)
                src.seek(0)
                campaign = _Campaign((), frames, key)
                offsets = _offsets(src, campaign) if key.startswith(_MAGIC) else None
                if offsets is None:
                    raise ValueError("Invalid replay pack")
                for i, frame in enumerate(frames):
                    if i % _GROUP == 0:
                        data = _decode(src, offsets, frame)
                        prefix = _prefix(data)
                        yield data
                    else:
                        yield _decode(src, offsets, frame, prefix)
        else:
            with closing(_originals(_sources(self._source))) as originals:
                for frame, src in zip(frames, originals, strict=True):
                    yield frame.verify(src.read(frame.size + 1))

    def read(self, frame: int, *, published=False) -> bytes:
        """Return verified original bytes. Frame numbers start at one.

        A published replay has an immutable database. Its SHA-256, byte count
        and ordinal per save are authoritative even if the original source was
        removed. During import we also require the source identity to match.
        """
        campaign = (
            _Campaign((), _frames(self._database), _MAGIC + bytes(32))
            if published
            else _campaign(self._source, self._database)
        )
        if type(frame) is not int or not 1 <= frame <= len(campaign.frames):
            raise IndexError(f"Invalid frame: {frame!r}")
        expected = campaign.frames[frame - 1]
        try:
            with self._pack.open("rb") as src:
                if published:
                    key = src.read(len(campaign.key))
                    if not key.startswith(_MAGIC) or len(key) != len(campaign.key):
                        raise ValueError("Invalid replay pack")
                    src.seek(0)
                    campaign = campaign._replace(key=key)
                offsets = _offsets(src, campaign)
                if offsets is not None:
                    base = campaign.frames[(frame - 1) // _GROUP * _GROUP]
                    prefix = (
                        None
                        if base == expected
                        else _prefix(_decode(src, offsets, base))
                    )
                    return _decode(src, offsets, expected, prefix)
        except (FileNotFoundError, ValueError, zstd.ZstdError):
            # A damaged cache is disposable. prepare() will rebuild it.
            pass
        with closing(_originals(campaign.files or _sources(self._source))) as saves:
            for i, src in enumerate(saves, 1):
                if i == frame:
                    return expected.verify(src.read(expected.size + 1))
        raise ValueError(f"Archive is missing frame {frame}")
