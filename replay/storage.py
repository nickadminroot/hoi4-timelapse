"""Keep recording sources and user preferences separate from derived data."""

import os
import re
import shutil
import subprocess
import tarfile
from hashlib import file_digest, sha256
from pathlib import Path
from tempfile import NamedTemporaryFile

from compression import zstd

from .core import packed
from .saves import ZSTD_READ, _sources

_CACHE = re.compile(
    r"campaign\.sqlite|saves\.pack|"
    r"(?:atlas|raster|meta|series|rules|flags|flags-display-v\d+|"
    r"labels(?:-en)?(?:-v\d+)?|replacement-v\d+)\.gz"
)
_P = zstd.CompressionParameter
_ARCHIVE = {
    _P.compression_level: 9,
    _P.window_log: 29,
    _P.enable_long_distance_matching: 1,
    _P.ldm_hash_log: 18,
    _P.ldm_min_match: 128,
    _P.checksum_flag: 1,
}


def _derived(folder):
    # Only remove files the player produces. Never follow a link out of the library.
    if folder.resolve() != folder:
        raise ValueError("Проверьте каталог партии")
    for path in folder.iterdir():
        if _CACHE.fullmatch(path.name):
            if path.is_symlink() or not path.is_file():
                raise ValueError(f"Проверьте файл партии • {path}")
            yield path
        elif path.name == "frames":
            if path.is_symlink() or not path.is_dir():
                raise ValueError(f"Проверьте файл партии • {path}")
            for frame in path.iterdir():
                if (
                    not re.fullmatch(r"\d+\.gz", frame.name)
                    or frame.is_symlink()
                    or not frame.is_file()
                ):
                    raise ValueError(f"Проверьте файл партии • {frame}")
                yield frame


def _shared(path):
    # Replacing a reflink can *increase* disk usage, even with a smaller file.
    if path.stat().st_nlink > 1:
        return True
    if tool := shutil.which("btrfs"):
        result = subprocess.run(
            [tool, "filesystem", "du", "--raw", "-s", path],
            capture_output=True,
            check=False,
        )
        if not result.returncode:
            return int(result.stdout.splitlines()[1].split()[2]) > 0
    return False


def storage_info(campaign, src, manifest):
    if "external_database" in campaign.item:
        raise ValueError("У этой партии внешняя база данных")
    shared = bool(manifest and _shared(src))
    return {
        "bytes": sum(p.stat().st_size for p in _derived(campaign.folder)),
        "sourceBytes": src.stat().st_size if src.is_file() else None,
        "shared": shared,
        "canCompress": bool(
            manifest
            and not shared
            and src == Path(campaign.item["source"])
            and not src.is_symlink()
        ),
    }


def _sync_folder(folder):
    if os.name == "posix":
        fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def _stamp(path):
    s = path.stat()
    return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def _recompress(src, count, report, unchanged):
    """Preserve every tar byte, including timestamps, padding and end markers."""
    stage = "Пересжатие записи"
    report(stage, 0, count)
    with NamedTemporaryFile(dir=src.parent, delete_on_close=False) as out:
        raw = sha256()
        encoder = zstd.ZstdCompressor(options=_ARCHIVE)
        with zstd.open(src, options=ZSTD_READ) as stream:
            # The recorder flushes one block per save, retaining Zstd history.
            for i in range(count):
                header = stream.read(512)
                member = tarfile.TarInfo.frombuf(header, "utf8", "strict")
                if (
                    not member.isfile()
                    or not member.name.endswith(".hoi4")
                    or not 0 < member.size <= 512 << 20
                ):
                    raise ValueError("Ожидалась завершённая запись сборщика")
                raw.update(header)
                out.write(encoder.compress(header))
                data = stream.read(member.size + (-member.size % 512))
                raw.update(data)
                out.write(encoder.compress(data))
                out.write(encoder.flush(encoder.FLUSH_BLOCK))
                del data
                report(stage, i + 1, count)
            tail = stream.read(10241)
            if len(tail) < 1024 or len(tail) % 512 or any(tail):
                raise ValueError("Ожидалась завершённая запись сборщика")
            raw.update(tail)
            out.write(encoder.compress(tail))
            out.write(encoder.flush())
        if out.tell() >= src.stat().st_size:
            unchanged()
            return
        out.flush()
        os.fsync(out.fileno())
        out.close()
        report("Проверка пересжатой записи")
        with zstd.open(out.name, options=ZSTD_READ) as check:
            if file_digest(check, "sha256").digest() != raw.digest():
                raise ValueError("Не совпадает SHA-256 архива")
        unchanged()
        os.replace(out.name, src)
        _sync_folder(src.parent)


def archive(campaign, src, manifest, compress, report, preserve_profile):
    folder, item = campaign.folder, campaign.item
    if compress and not storage_info(campaign, src, manifest)["canCompress"]:
        raise ValueError("Пересжатие этой записи недоступно")
    if "external_database" in item:
        raise ValueError("У этой партии внешняя база данных")
    files = list(_derived(folder))

    def recording_state():
        # For loose saves, editing a file need not change the parent mtime.
        paths = [*_sources(src)]
        if manifest:
            paths.append(manifest)
        return [(path, _stamp(path)) for path in paths]

    before = recording_state()

    def unchanged():
        if recording_state() != before:
            raise ValueError("Во время проверки исходные файлы изменились")

    report("Проверка оригиналов", 0, item["count"])
    digest = campaign.saves.verify_original(
        item["count"], manifest, lambda i, n: report("Проверка оригиналов", i, n)
    )
    profile = preserve_profile()
    if compress:
        unchanged()
        _recompress(src, item["count"], report, unchanged)
    archived = dict(item, archived=True, saveDigest=digest)
    if profile:
        archived.update(profile)
    if "profileArchives" in archived:
        _sync_folder(folder / "profile")
    if not compress:
        unchanged()
    # Publish the recovery information before the first unlink. Interrupted
    # cleanup still leaves a restorable entry, never a half-playable one.
    with NamedTemporaryFile(dir=folder, delete_on_close=False) as out:
        out.write(packed(archived))
        out.flush()
        os.fsync(out.fileno())
        out.close()
        Path(out.name).replace(folder / "campaign.json")
    campaign.item = archived
    _sync_folder(folder)
    for path in files:
        path.unlink()
    if (folder / "frames").exists():
        (folder / "frames").rmdir()


def restore(campaign, dest, item):
    """Move a fully rebuilt index into place. Publish the new metadata last."""
    folder = campaign.folder
    for path in list(_derived(folder)):
        path.unlink()
    for path in dest.iterdir():
        if path.name != "campaign.json":
            path.replace(folder / path.name)
    metadata = dest / "campaign.json"
    metadata.write_bytes(packed(item))
    metadata.replace(folder / metadata.name)
