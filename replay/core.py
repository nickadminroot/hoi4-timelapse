"""Common I/O for immutable campaign data and derived caches."""

import gzip
import json
import sqlite3
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def snapshot(path: Path):
    if not path.is_file():
        raise FileNotFoundError(f"База партии не найдена. Проверьте путь {path}")
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
    db.execute("PRAGMA mmap_size=2147483648")
    db.execute("PRAGMA query_only=ON")
    if db.execute("PRAGMA user_version").fetchone()[0] not in (2, 3, 4):
        db.close()
        raise ValueError(
            "Нужна база парсера версии 2, 3 или 4. Импортируйте архив заново."
        )
    return closing(db)


def packed(obj) -> bytes:
    return json.dumps(
        obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode()


def store(dest: Path, obj, level=4):
    raw = obj if isinstance(obj, (bytes, bytearray)) else packed(obj)
    with gzip.open(dest, "wb", compresslevel=level) as stream:
        stream.write(raw)


def rows(db, query, args=()):
    cursor = db.execute(query, args)
    names = [col[0] for col in cursor.description]
    return [dict(zip(names, row)) for row in cursor]
