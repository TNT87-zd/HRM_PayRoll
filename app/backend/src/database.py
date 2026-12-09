from fastapi import Request
from sqlalchemy import create_engine, event, text
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, sessionmaker


class Base(DeclarativeBase):
    pass


def open_database(url):
    url = make_url(url)
    backend = url.get_backend_name()
    if backend in {"postgres", "postgresql"}:
        if url.drivername in {"postgres", "postgresql"}:
            url = url.set(drivername="postgresql+psycopg")
        engine = create_engine(url, pool_pre_ping=True)
        return engine, sessionmaker(bind=engine, expire_on_commit=False)
    if backend != "sqlite":
        raise ValueError("HRM_DB_URL must point to SQLite or PostgreSQL")

    engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": 30})
    @event.listens_for(engine, "connect")
    def configure_sqlite(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA busy_timeout=30000")

    return engine, sessionmaker(bind=engine, expire_on_commit=False)


def begin_write(db):
    """Serialize attendance and payroll changes until this transaction ends."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(1213353293, 1)"))
    else:
        db.execute(text("BEGIN IMMEDIATE"))


def insert_if_missing(db, model, **values):
    insert = postgresql_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    db.execute(insert(model).values(**values).on_conflict_do_nothing())


def bump_counter(db, counter_model, name: str) -> int:
    """Atomically initialize-if-missing and increment a named integer counter inside the active transaction."""
    from sqlalchemy import update
    insert_if_missing(db, counter_model, name=name, value=0)
    val = db.scalar(
        update(counter_model)
        .where(counter_model.name == name)
        .values(value=counter_model.value + 1)
        .returning(counter_model.value)
    )
    return int(val or 0)


def get_db(request: Request):
    with request.app.state.session_factory() as db:
        yield db
