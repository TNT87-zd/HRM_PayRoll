"""Online SQLite backup with WAL consistency, integrity check, SHA-256 and retention.

Usage:
  .venv/bin/python app/backend/scripts/backup_sqlite.py
  .venv/bin/python app/backend/scripts/backup_sqlite.py --db data/private/hrm.sqlite3 --out-dir data/private/backups --keep 14
  .venv/bin/python app/backend/scripts/backup_sqlite.py --verify data/private/backups/hrm-20261116-190000.sqlite3
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from sqlalchemy.engine import make_url
from config import Settings


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_sqlite_backup(backup_path: Path) -> dict:
    """Verify integrity_check and optional .sha256 sidecar of a SQLite backup."""
    backup_path = Path(backup_path).resolve()
    if not backup_path.is_file():
        raise FileNotFoundError(f"Không tìm thấy file backup: {backup_path}")

    checksum_path = Path(f"{backup_path}.sha256")
    actual_sha256 = _sha256(backup_path)
    checksum_verified = None
    if checksum_path.is_file():
        expected = checksum_path.read_text(encoding="utf-8").strip().split()[0]
        if expected != actual_sha256:
            raise RuntimeError(f"Sai checksum SHA-256 cho {backup_path.name}")
        checksum_verified = True

    with sqlite3.connect(backup_path.as_uri() + "?mode=ro", uri=True) as con:
        status = con.execute("PRAGMA integrity_check").fetchone()
        if not status or status[0] != "ok":
            raise RuntimeError(f"SQLite integrity_check thất bại: {status}")
        tables = [
            row[0]
            for row in con.execute(
                "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
            )
        ]

    return {
        "backup_path": str(backup_path),
        "size_bytes": backup_path.stat().st_size,
        "sha256": actual_sha256,
        "checksum_verified": checksum_verified,
        "integrity": "ok",
        "table_count": len(tables),
    }


def backup_sqlite(
    source_db: Path,
    out_dir: Path,
    keep: int = 14,
    prefix: str = "hrm",
) -> dict:
    """Create a consistent online snapshot via sqlite3.Connection.backup()."""
    source_db = Path(source_db).resolve()
    if not source_db.is_file():
        raise FileNotFoundError(f"Không tìm thấy database nguồn: {source_db}")
    if keep < 1:
        raise ValueError("--keep phải >= 1")

    out_dir = Path(out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
    target_path = out_dir / f"{prefix}-{stamp}.sqlite3"
    tmp_path = out_dir / f".{target_path.name}.tmp"

    try:
        with sqlite3.connect(source_db.as_uri() + "?mode=ro", uri=True, timeout=30.0) as src:
            with sqlite3.connect(tmp_path) as dst:
                src.backup(dst)
                dst.commit()
        tmp_path.replace(target_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    digest = _sha256(target_path)
    checksum_path = Path(f"{target_path}.sha256")
    checksum_path.write_text(f"{digest}  {target_path.name}\n", encoding="utf-8")

    verified = verify_sqlite_backup(target_path)

    backups = sorted(out_dir.glob(f"{prefix}-*.sqlite3"), key=lambda p: p.name)
    pruned: list[str] = []
    while len(backups) > keep:
        oldest = backups.pop(0)
        oldest.unlink(missing_ok=True)
        Path(f"{oldest}.sha256").unlink(missing_ok=True)
        pruned.append(oldest.name)

    return {**verified, "pruned": pruned, "retained": len(backups) + 1 if pruned else len(backups)}


def resolve_default_db(settings: Settings) -> Path:
    db_path = make_url(settings.database_url).database
    if not db_path:
        raise ValueError(f"Chỉ hỗ trợ backup SQLite cục bộ, nhận URL: {settings.database_url}")
    return Path(db_path)


def main() -> None:
    settings = Settings()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=None, help="Đường dẫn SQLite nguồn")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=settings.storage_dir / "backups",
        help="Thư mục lưu file backup",
    )
    parser.add_argument("--keep", type=int, default=14, help="Số bản backup gần nhất giữ lại")
    parser.add_argument("--verify", type=Path, default=None, help="Kiểm tra tính toàn vẹn 1 file backup")
    args = parser.parse_args()

    if args.verify is not None:
        report = verify_sqlite_backup(args.verify)
    else:
        source = args.db if args.db is not None else resolve_default_db(settings)
        report = backup_sqlite(source, args.out_dir, keep=args.keep)
    print(report)


if __name__ == "__main__":
    main()
