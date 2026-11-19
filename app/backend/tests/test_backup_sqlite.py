"""Tests for online SQLite backup, integrity verification and retention pruning."""
import sqlite3
from pathlib import Path
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from backup_sqlite import backup_sqlite, verify_sqlite_backup


def test_backup_sqlite_wal_consistency_retention_and_tamper_detection(tmp_path):
    db_path = tmp_path / "hrm.sqlite3"
    with sqlite3.connect(db_path) as con:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)")
        con.execute("INSERT INTO items (name) VALUES ('alpha')")
        con.commit()

        # Keep an active writer/WAL transaction committed while taking online backup
        con.execute("INSERT INTO items (name) VALUES ('beta')")
        con.commit()

        out_dir = tmp_path / "backups"
        first = backup_sqlite(db_path, out_dir, keep=2)
        second = backup_sqlite(db_path, out_dir, keep=2)
        third = backup_sqlite(db_path, out_dir, keep=2)

    assert first["integrity"] == "ok"
    assert third["checksum_verified"] is True
    assert len(third["pruned"]) == 1
    assert len(list(out_dir.glob("hrm-*.sqlite3"))) == 2
    assert len(list(out_dir.glob("hrm-*.sqlite3.sha256"))) == 2

    verified = verify_sqlite_backup(Path(third["backup_path"]))
    assert verified["integrity"] == "ok"
    with sqlite3.connect(third["backup_path"]) as bcon:
        rows = bcon.execute("SELECT name FROM items ORDER BY id").fetchall()
    assert rows == [("alpha",), ("beta",)]

    # Tampering with checksum fails verification
    sha_file = Path(f"{third['backup_path']}.sha256")
    sha_file.write_text("0" * 64 + "  tampered.sqlite3\n", encoding="utf-8")
    with pytest.raises(RuntimeError, match="SHA-256"):
        verify_sqlite_backup(Path(third["backup_path"]))
