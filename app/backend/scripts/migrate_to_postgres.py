"""Copy one SQLite snapshot into an empty PostgreSQL database."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
from itertools import islice
from pathlib import Path
import sqlite3
import sys

from dotenv import load_dotenv
from sqlalchemy import create_engine, func, inspect, select, text, tuple_
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from config import PROJECT_ROOT, Settings
from database import Base, begin_write, open_database
from models import LegacyHoliday, LoginSession


def snapshot(source: Path, backup_dir: Path) -> Path:
    if not source.is_file():
        raise ValueError("Không tìm thấy SQLite nguồn.")
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
    target = backup_dir / f"sqlite_before_postgres_{stamp}.sqlite3"
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original:
        with closing(sqlite3.connect(target)) as backup:
            original.backup(backup)
            if backup.execute("PRAGMA quick_check").fetchone() != ("ok",):
                raise ValueError("SQLite nguồn không qua kiểm tra toàn vẹn.")
            if backup.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("SQLite nguồn có liên kết dữ liệu bị lỗi.")
    return target


def copy_table(source, target, table):
    """Verify every copied value by primary key, including byte arrays and JSON."""
    rows = source.execute(select(table)).mappings()
    primary = list(table.primary_key.columns)
    count = 0
    while batch := list(islice(rows, 250)):
        target.execute(table.insert(), batch)
        if len(primary) == 1:
            condition = primary[0].in_([row[primary[0].name] for row in batch])
        else:
            condition = tuple_(*primary).in_([tuple(row[col.name] for col in primary) for row in batch])
        actual = {
            tuple(row[col.name] for col in primary): dict(row)
            for row in target.execute(select(table).where(condition)).mappings()
        }
        if any(actual.get(tuple(row[col.name] for col in primary)) != dict(row) for row in batch):
            raise ValueError(f"Dữ liệu đối chiếu không khớp ở bảng {table.name}.")
        count += len(batch)

    key = table.autoincrement_column
    if count and key is not None:
        maximum = target.scalar(select(func.max(key)))
        target.execute(text("""
            SELECT setval(pg_get_serial_sequence(:table_name, :column_name), :maximum)
        """), {"table_name": table.name, "column_name": key.name, "maximum": maximum})
    if target.scalar(select(func.count()).select_from(table)) != count:
        raise ValueError(f"Số dòng đối chiếu không khớp ở bảng {table.name}.")
    return count


def migrate(backup, url):
    if make_url(url).get_backend_name() not in {"postgres", "postgresql"}:
        raise ValueError("HRM_DB_URL phải trỏ đến PostgreSQL.")
    source_engine = create_engine(
        "sqlite://", creator=lambda: sqlite3.connect(backup.as_uri() + "?mode=ro", uri=True),
    )
    target_engine, factory = open_database(url)
    try:
        with source_engine.connect() as source, factory.begin() as session:
            inspector = inspect(source)
            names = set(inspector.get_table_names())
            tables = Base.metadata.sorted_tables
            expected = {table.name for table in tables}
            if names - expected or expected - names - {LegacyHoliday.__tablename__}:
                raise ValueError(f"Schema SQLite khác mô hình hiện tại: {', '.join(sorted(names ^ expected))}.")
            for table in tables:
                if table.name in names and {col["name"] for col in inspector.get_columns(table.name)} != set(table.c.keys()):
                    raise ValueError(f"Các cột trong SQLite không khớp mô hình ở bảng {table.name}.")
            begin_write(session)
            target = session.connection()
            Base.metadata.create_all(target)
            for table in tables:
                if target.scalar(select(func.count()).select_from(table)):
                    raise ValueError(f"PostgreSQL đã có dữ liệu ở bảng {table.name}. Hãy dùng cơ sở dữ liệu trống.")
            counts = {}
            for table in tables:
                if table.name != LoginSession.__tablename__ and table.name in names:
                    counts[table.name] = copy_table(source, target, table)
        return counts
    finally:
        source_engine.dispose()
        target_engine.dispose()


def main():
    load_dotenv(PROJECT_ROOT / ".env")
    settings = Settings()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=settings.storage_dir / "hrm.sqlite3")
    parser.add_argument("--backup-dir", type=Path, default=PROJECT_ROOT / "data/backups/postgres")
    args = parser.parse_args()
    try:
        if make_url(settings.database_url).get_backend_name() not in {"postgres", "postgresql"}:
            raise ValueError("Cần cấu hình HRM_DB_URL trỏ đến PostgreSQL trước khi chạy.")
        backup = snapshot(args.source.resolve(), args.backup_dir.resolve())
        print(f"Bản sao SQLite: {backup}", flush=True)
        counts = migrate(backup, settings.database_url)
    except (ValueError, OSError) as err:
        parser.exit(1, f"{err}\n")
    except (SQLAlchemyError, sqlite3.Error, ImportError) as err:
        # Driver errors may contain connection details or sensitive SQL parameters.
        parser.exit(1, f"Chuyển dữ liệu thất bại ({type(err).__name__}). Kiểm tra kết nối, quyền và schema PostgreSQL.\n")
    for table, count in counts.items():
        print(f"{table}: {count}")
    print("Đã đối chiếu và lưu dữ liệu. Người dùng cần đăng nhập lại.")


if __name__ == "__main__":
    main()
