"""Create an isolated HRM demo with synthetic October 2026 records."""
import json
import sys
from getpass import getpass
from pathlib import Path

from dotenv import dotenv_values
from sqlalchemy import inspect
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from config import PROJECT_ROOT
from database import Base, begin_write, open_database
from hrm.core import load_policy
from hrm.october_import import MONTH, generate
from hrm.store import audit, employee_dict, put
from models import Employee, MigrationRecord, User, UserEmployee
from routers.auth import hash_password
from schemas import Credentials


DEMO_MARKER = "synthetic-hrm-demo-v1"
FT_ID, PT_ID = "DEMO-FT01", "DEMO-PT01"


def demo_url(value):
    if not value:
        raise ValueError("Cần cấu hình HRM_DB_URL trong .env.demo.")
    try:
        url = make_url(value)
    except (SQLAlchemyError, ValueError):
        raise ValueError("HRM_DB_URL trong .env.demo không đúng định dạng.") from None
    if (url.drivername not in {"postgres", "postgresql", "postgresql+psycopg"}
            or url.database != "hrm_demo"
            or url.host not in {"127.0.0.1", "localhost", "::1"}
            or url.query):
        raise ValueError("Cần PostgreSQL cục bộ với database hrm_demo trong .env.demo.")
    return url


def seed_demo(url, manager_password, staff_password):
    url = demo_url(url)
    engine, factory = open_database(url)
    try:
        with factory.begin() as session:
            begin_write(session)
            connection = session.connection()
            tables = inspect(connection).get_table_names()
            if "migration_records" in tables and session.get(MigrationRecord, DEMO_MARKER):
                return None
            if tables:
                raise ValueError("Database hrm_demo đã có bảng. Hãy dùng database demo mới và chạy seed trước FastAPI.")
            Base.metadata.create_all(connection)

            employees = [
                Employee(employee_id=FT_ID, full_name="Nhân viên mẫu Toàn thời gian",
                         branch_id="CN01", role="pha_che", contract_type="FT",
                         primary_shift="A", hire_date="2026-01-01", base_salary=9_000_000),
                Employee(employee_id=PT_ID, full_name="Nhân viên mẫu Bán thời gian",
                         branch_id="CN01", role="phuc_vu", contract_type="PT",
                         primary_shift="2", hire_date="2026-01-01", hourly_rate=32_000),
            ]
            session.add_all(employees)
            session.flush()
            policy = load_policy()
            policy["weekly_rest_days"] = {}
            package = generate([employee_dict(employee) for employee in employees], policy)
            missing = next(event for event in reversed(package["events"])
                           if event["employee_id"] == PT_ID and event["scan_type"] == "OUT")

            for shift in package["shifts"]:
                put(session, "shifts", shift["shift_id"], shift)
            for event in package["events"]:
                if event is not missing:
                    put(session, "events", event["event_id"], event)
            put(session, "payroll_config", MONTH, package["configuration"])
            put(session, "leaves", "demo-leave-pt01", {
                "leave_id": "demo-leave-pt01", "employee_id": PT_ID, "status": "pending",
                "start_date": "2026-11-25", "end_date": "2026-11-25", "leave_type": "UNPAID",
                "reason": "Đơn nghỉ giả lập để thử phê duyệt",
            })

            manager = Credentials(username="demo_manager", password=manager_password)
            session.add(User(username=manager.username, password_hash=hash_password(manager.password), role="manager"))
            for username, employee in [("demo_ft", employees[0]), ("demo_pt", employees[1])]:
                account = Credentials(username=username, password=staff_password)
                user = User(username=account.username, password_hash=hash_password(account.password), role="employee")
                session.add(user)
                session.flush()
                session.add(UserEmployee(user_id=user.id, employee_id=employee.employee_id))

            summary = {
                "month": MONTH, "employees": len(employees), "shifts": len(package["shifts"]),
                "events": len(package["events"]) - 1, "missing_checkout": missing["shift_id"],
            }
            detail = json.dumps({"source": "synthetic_demo"})
            # Startup must not import roster CSVs or old face photos into this database.
            session.add_all(MigrationRecord(name=name, detail=detail) for name in
                            (DEMO_MARKER, "employees-csv-v1", "legacy-face-v1"))
            audit(session, "demo-seed", "demo_seeded", summary)
            return summary
    finally:
        engine.dispose()


def read_password(label):
    password = getpass(f"Mật khẩu HRM {label} (12–128 ký tự): ")
    if not 12 <= len(password) <= 128 or getpass("Nhập lại mật khẩu: ") != password:
        raise ValueError("Mật khẩu không hợp lệ hoặc nhập lại chưa khớp.")
    return password


def main():
    try:
        env = dotenv_values(PROJECT_ROOT / ".env.demo", interpolate=False)
        url = demo_url(env.get("HRM_DB_URL"))
        manager = read_password("quản lý demo")
        staff = read_password("nhân viên demo")
        summary = seed_demo(url, manager, staff)
    except ValueError as err:
        raise SystemExit(str(err)) from None
    except SQLAlchemyError:
        raise SystemExit("Không tạo được demo. Kiểm tra PostgreSQL và .env.demo.") from None
    if summary is None:
        print("Dữ liệu demo đã có. Giữ nguyên dữ liệu và mật khẩu HRM hiện tại.")
        return
    print(f"Đã tạo demo {MONTH}: {summary['employees']} nhân viên, {summary['shifts']} ca, "
          f"{summary['events']} lượt chấm công. Ca thiếu OUT: {summary['missing_checkout']}.")
    print("Tài khoản HRM: demo_manager, demo_ft, demo_pt.")


if __name__ == "__main__":
    main()
