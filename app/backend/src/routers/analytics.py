import io
import os
from contextvars import ContextVar
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import pandas as pd
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from config import Settings
from ml.service import MLAnalyticsService
from models import AttendanceRecord, Employee, FaceSecurityEvent
from hrm.data_snapshot import daily_rows
from hrm import store as workflow_store
from hrm import admin_overview, core, payroll_reports

repository_factory = ContextVar("analytics_repository_factory", default=None)
ml_service_var: ContextVar[Optional[MLAnalyticsService]] = ContextVar("analytics_ml_service", default=None)

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


class AnomalyPredictInput(BaseModel):
    model_config = ConfigDict(extra="allow")
    branch_id: str = "CN01"
    role: str = "phuc_vu"
    contract_type: Literal["FT", "PT"] = "FT"
    tenure_days: int = Field(default=180, ge=0)
    hour: int = Field(default=8, ge=0, le=23)
    dow: int = Field(default=1, ge=0, le=6)
    is_weekend: int = Field(default=0, ge=0, le=1)
    is_holiday: int = Field(default=0, ge=0, le=1)
    event_is_checkout: int = Field(default=0, ge=0, le=1)
    method_qr: int = Field(default=0, ge=0, le=1)
    is_manual: int = Field(default=0, ge=0, le=1)
    has_face_score: int = Field(default=1, ge=0, le=1)
    face_similarity: Optional[float] = 0.78
    liveness_score: Optional[float] = 0.94
    gps_distance_m: float = Field(default=5.0, ge=0.0)
    scheduled_present: int = Field(default=1, ge=0, le=1)
    minutes_from_plan: Optional[float] = 0.0
    secs_since_prev_emp_event: Optional[float] = 28800.0
    secs_since_prev_device_event: Optional[float] = 600.0
    events_same_day_so_far: int = Field(default=1, ge=0)
    minute_dev_vs_own_30: Optional[float] = 0.0
    minute_z_vs_own_30: Optional[float] = 0.0
    sim_dev_vs_own_30: Optional[float] = 0.0


class AttritionPredictInput(BaseModel):
    model_config = ConfigDict(extra="allow")
    branch_id: str = "CN01"
    role: str = "phuc_vu"
    contract_type: Literal["FT", "PT"] = "PT"
    is_student: int = Field(default=0, ge=0, le=1)
    tenure_days: int = Field(default=180, ge=0)
    wage_ratio: float = Field(default=1.0, gt=0)
    sched_90d: int = Field(default=45, ge=0)
    present_90d: int = Field(default=43, ge=0)
    late_rate_90d: float = Field(default=0.1, ge=0.0, le=1.0)
    late_rate_30d: float = Field(default=0.1, ge=0.0, le=1.0)
    avg_late_minutes_90d: float = Field(default=2.0, ge=0.0)
    absent_90d: int = Field(default=0, ge=0)
    leave_days_90d: int = Field(default=1, ge=0)
    ot_hours_90d: float = Field(default=8.0, ge=0.0)
    avg_weekly_hours_90d: float = Field(default=32.0, ge=0.0)
    manual_fix_90d: int = Field(default=0, ge=0)
    branch_turnover_90d: float = Field(default=0.1, ge=0.0, le=1.0)
    month_of_year: int = Field(default=11, ge=1, le=12)


class StaffingPredictInput(BaseModel):
    model_config = ConfigDict(extra="allow")
    branch_id: str = "CN01"
    hour: int = Field(default=8, ge=0, le=23)
    dow: int = Field(default=5, ge=0, le=6)
    month: int = Field(default=11, ge=1, le=12)
    is_holiday: int = Field(default=0, ge=0, le=1)
    is_rain: int = Field(default=0, ge=0, le=1)
    orders_lag_7d: Optional[float] = 20.0
    scheduled_staff: Optional[float] = None


def _get_ml_service() -> MLAnalyticsService:
    svc = ml_service_var.get()
    if svc is not None:
        return svc
    s = Settings()
    return MLAnalyticsService(s.data_dir, s.ml_models_dir)


@router.get('/branch-dashboard')
def dashboard(day: date | None = None, days: int = 1):
    if days not in (1, 7, 30):
        raise HTTPException(422, 'Khoảng báo cáo hỗ trợ 1, 7 hoặc 30 ngày')
    now = datetime.now(core.VN)
    selected = day or now.date()
    if selected > now.date() or selected.year < 2000:
        raise HTTPException(422, 'Chọn ngày báo cáo hợp lệ, đến ngày hôm nay')
    with workflow_store.db() as con:
        return admin_overview.branch_dashboard(con, selected, days, now)


@router.get('/branch-dashboard/export')
def dashboard_export(day: date | None = None, days: int = 1):
    report = dashboard(day, days)
    columns = ('work_date', 'employee_id', 'full_name', 'branch_id', 'shift_id', 'status',
               'check_in', 'check_out', 'regular_hours', 'ot_hours', 'late_minutes', 'source')
    rows = [{key: row.get(key) for key in columns} for row in report['attendance']]
    filename = f"cham_cong_{report['branch']['id']}_{report['start_date']}_{report['date']}.csv"
    return StreamingResponse(io.BytesIO(payroll_reports.csv_bytes(rows, columns)), media_type='text/csv; charset=utf-8',
                             headers={'Content-Disposition': f'attachment; filename="{filename}"'})

# Định vị thư mục data/clean an toàn (hỗ trợ cả chạy qua app hoặc standalone)
try:
    from config import PROJECT_ROOT
    DATA = PROJECT_ROOT / "data" / "clean"
except Exception:
    DATA = Path(__file__).resolve().parents[4] / "data" / "clean"

COLS = [
    "work_date", "employee_id", "full_name", "branch_name", "shift_id", "status",
    "check_in_ts", "check_out_ts", "late_minutes", "early_leave_minutes",
    "worked_hours", "ot_hours"
]

VN = {
    "work_date": "Ngày", "employee_id": "Mã NV", "full_name": "Họ tên",
    "branch_name": "Chi nhánh", "shift_id": "Ca", "status": "Trạng thái",
    "check_in_ts": "Giờ vào", "check_out_ts": "Giờ ra", "late_minutes": "Phút trễ",
    "early_leave_minutes": "Phút về sớm", "worked_hours": "Giờ làm", "ot_hours": "Giờ OT"
}

STATUS_VN = {
    "present": "Có mặt",
    "absent": "Vắng",
    "leave": "Nghỉ phép",
    "on_leave": "Nghỉ phép",
    "holiday": "Nghỉ lễ",
    "paid_leave": "Nghỉ hưởng lương",
    "unpaid_leave": "Nghỉ không lương",
    "incomplete": "Thiếu lượt vào/ra",
}

ROLE_VN = {
    "quan_ly": "Quản lý",
    "pha_che": "Pha chế",
    "thu_ngan": "Thu ngân",
    "phuc_vu": "Phục vụ",
    "bao_ve": "Bảo vệ",
    "tap_vu": "Tạp vụ",
}

# Bộ đệm dữ liệu thông minh: tự động reload khi file CSV bị thay đổi mtime
_CACHE: Dict[str, Dict[str, Any]] = {}


def _get_mtime(path: Path) -> float:
    try:
        return path.stat().st_mtime
    except OSError:
        return 0.0


def _load_daily() -> pd.DataFrame:
    factory = repository_factory.get()
    if factory is None:
        return pd.DataFrame(columns=COLS)
    with factory() as con:
        rows = daily_rows(con)
    if not rows:
        return pd.DataFrame(columns=COLS)
    df = pd.DataFrame(rows)
    df['work_date'] = pd.to_datetime(df['work_date'])
    df['check_in_ts'] = df['check_in']
    df['check_out_ts'] = df['check_out']
    df['early_leave_minutes'] = df['early_minutes']
    df['worked_hours'] = df['regular_hours'] + df['ot_hours']
    return df


def _load_branches() -> pd.DataFrame:
    try:
        p = workflow_store.settings().data_dir / "clean/branches.csv"
    except LookupError:
        p = DATA / "branches.csv"
    mtime = _get_mtime(p)
    if "branches" in _CACHE and _CACHE["branches"]["mtime"] == mtime:
        return _CACHE["branches"]["data"].copy()
    if not p.is_file():
        return pd.DataFrame()
    df = pd.read_csv(p)
    _CACHE["branches"] = {"mtime": mtime, "data": df}
    return df.copy()


def _load_events() -> pd.DataFrame:
    factory = repository_factory.get()
    if factory is None:
        return pd.DataFrame()
    with factory() as con:
        records = con.scalars(select(AttendanceRecord)).all()
        rows = [{"employee_id": r.employee_id, "ts": r.timestamp,
                 "device_id": r.device_id, "similarity": r.similarity,
                 "scan_type": r.scan_type} for r in records]
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows)
    df['ts'] = pd.to_datetime(df['ts'], unit='s', utc=True).dt.tz_convert('Asia/Ho_Chi_Minh').dt.tz_localize(None)
    return df


def _names() -> Dict[str, str]:
    factory = repository_factory.get()
    if factory is not None:
        with factory() as db:
            return {employee.employee_id: employee.full_name for employee in db.scalars(select(Employee)).all()}
    p = DATA / "employees.csv"
    mtime = _get_mtime(p)
    if "names" in _CACHE and _CACHE["names"]["mtime"] == mtime:
        return _CACHE["names"]["data"]
    if not p.is_file():
        return {}
    try:
        e = pd.read_csv(p)
        col = next((c for c in ("full_name", "name", "ho_ten") if c in e.columns), None)
        if col and "employee_id" in e.columns:
            d = dict(zip(e["employee_id"], e[col].fillna("")))
        elif "role" in e.columns and "employee_id" in e.columns:
            role_title = e["role"].map(ROLE_VN).fillna(e["role"])
            d = dict(zip(e["employee_id"], role_title))
        else:
            d = {}
        _CACHE["names"] = {"mtime": mtime, "data": d}
        return d
    except Exception:
        pass
    return {}


def _filtered(branch_id: str | None = None, start: str | None = None,
              end: str | None = None, only_late: bool = False) -> pd.DataFrame:
    d = _load_daily()
    b = _load_branches()
    if d.empty:
        return pd.DataFrame(columns=COLS)

    if branch_id:
        d = d[d["branch_id"] == branch_id]

    if start:
        try:
            start_dt = pd.to_datetime(start)
            d = d[d["work_date"] >= start_dt]
        except (ValueError, TypeError):
            pass

    if end:
        try:
            end_dt = pd.to_datetime(end)
            d = d[d["work_date"] <= end_dt]
        except (ValueError, TypeError):
            pass

    if only_late:
        d = d[d["late_minutes"] > 0]

    if not b.empty and "branch_name" in b.columns:
        d = d.merge(b[["branch_id", "branch_name"]], on="branch_id", how="left")
    elif "branch_id" in d.columns:
        d["branch_name"] = d["branch_id"]
    else:
        d["branch_name"] = ""

    names = _names()
    d["full_name"] = d["employee_id"].map(names).fillna(d["employee_id"])

    for c in COLS:
        if c not in d.columns:
            d[c] = None

    return d.sort_values(["work_date", "employee_id"], ascending=[False, True])


@router.get("/meta")
def meta():
    d = _load_daily()
    b = _load_branches()

    branches = []
    if not b.empty and "branch_id" in b.columns and "branch_name" in b.columns:
        branches = [{"id": r.branch_id, "name": r.branch_name} for r in b.itertuples()]

    min_date = ""
    max_date = ""
    if not d.empty and "work_date" in d.columns:
        min_val = d["work_date"].min()
        max_val = d["work_date"].max()
        if pd.notna(min_val):
            min_date = str(min_val.date())
        if pd.notna(max_val):
            max_date = str(max_val.date())

    return {
        "branches": branches,
        "min_date": min_date,
        "max_date": max_date,
    }


@router.get("/summary")
def summary():
    d = _load_daily()
    if d.empty:
        return {
            "date": "",
            "total_employees": len(_names()),
            "present": 0,
            "late": 0,
            "absent": 0,
        }

    last = d["work_date"].max()
    day = d[d["work_date"] == last]
    names = _names()
    total_employees = len(names) if names else int(d["employee_id"].nunique())

    return {
        "date": str(last.date()) if pd.notna(last) else "",
        "total_employees": total_employees,
        "present": int((day["status"] == "present").sum()),
        "late": int((day["late_minutes"] > 0).sum()),
        "absent": int((day["status"] == "absent").sum()),
    }


@router.get("/status-share")
def status_share():
    d = _load_daily()
    if d.empty:
        return {"labels": ["Đúng giờ", "Đi trễ"], "values": [0, 0]}

    present = d["status"] == "present"
    late = d["late_minutes"] > 0
    on_time_count = int((present & ~late).sum())
    late_count = int(late.sum())

    labels = ["Đúng giờ", "Đi trễ"]
    values = [on_time_count, late_count]

    # Các trạng thái còn lại (Vắng, Nghỉ phép...) được Việt hóa
    rest = d[~present & ~late]["status"].value_counts()
    for st, count in rest.items():
        st_vn = STATUS_VN.get(str(st).lower(), str(st))
        labels.append(st_vn)
        values.append(int(count))

    return {"labels": labels, "values": values}


@router.get("/late-top")
def late_top():
    d = _load_daily()
    if d.empty:
        return {"labels": [], "values": []}

    # Chỉ xếp hạng những nhân viên có số phút đi trễ > 0
    late_records = d[d["late_minutes"] > 0]
    if late_records.empty:
        return {"labels": [], "values": []}

    s = late_records.groupby("employee_id")["late_minutes"].sum().nlargest(10)
    names = _names()
    labels = []
    for emp in s.index:
        emp_str = str(emp)
        name = names.get(emp_str, "")
        labels.append(f"{emp_str} · {name}" if name else emp_str)
    return {"labels": labels, "values": s.astype(int).tolist()}


@router.get("/by-branch")
def by_branch():
    d = _load_daily()
    b = _load_branches()
    if d.empty:
        return {"labels": [], "values": []}

    g = d.groupby("branch_id")["late_minutes"].mean().round(1).reset_index()
    if not b.empty and "branch_id" in b.columns and "branch_name" in b.columns:
        # Dùng merge right để không bỏ sót chi nhánh chưa có dữ liệu chấm công
        g = b[["branch_id", "branch_name"]].merge(g, on="branch_id", how="left")
        g["late_minutes"] = g["late_minutes"].fillna(0.0)
    else:
        g["branch_name"] = g["branch_id"]

    return {"labels": g["branch_name"].tolist(), "values": g["late_minutes"].tolist()}


@router.get("/by-hour")
def by_hour():
    e = _load_events()
    if e.empty or "ts" not in e.columns:
        return {"labels": [], "values": []}
    s = e["ts"].dt.hour.value_counts().sort_index()
    return {"labels": [f"{h}h" for h in s.index], "values": s.astype(int).tolist()}


@router.get("/by-date")
def by_date():
    d = _load_daily()
    if d.empty or "work_date" not in d.columns:
        return {"labels": [], "present": [], "late": []}

    g = d.groupby("work_date").agg(
        present=("status", lambda s: int((s == "present").sum())),
        late=("late_minutes", lambda s: int((s > 0).sum())),
    )
    labels = pd.to_datetime(g.index).strftime("%d/%m").tolist()
    return {
        "labels": labels,
        "present": g["present"].tolist(),
        "late": g["late"].tolist(),
    }


@router.get("/heatmap")
def heatmap(branch_id: str | None = None):
    d = _load_daily()
    if d.empty:
        return {"dates": [], "rows": []}

    if branch_id:
        d = d[d["branch_id"] == branch_id]

    if d.empty:
        return {"dates": [], "rows": []}

    d = d.assign(v=d["late_minutes"].where(d["status"] == "present", -1))
    p = d.pivot_table(index="employee_id", columns="work_date", values="v", aggfunc="max")
    names = _names()
    rows = [
        {"id": str(emp), "name": names.get(str(emp), ""),
         "values": [None if pd.isna(x) else float(x) for x in r.tolist()]}
        for emp, r in p.iterrows()
    ]
    dates = pd.to_datetime(p.columns).strftime("%d/%m").tolist()
    return {"dates": dates, "rows": rows}


@router.get("/attendance")
def attendance(branch_id: str | None = None, start: str | None = None,
               end: str | None = None, only_late: bool = False, limit: int = 300):
    df = _filtered(branch_id, start, end, only_late)
    if df.empty:
        return {"total": 0, "rows": []}

    out = df[COLS].head(limit).copy()
    if "work_date" in out.columns and pd.api.types.is_datetime64_any_dtype(out["work_date"]):
        out["work_date"] = out["work_date"].dt.strftime("%Y-%m-%d")
    raw_rows = out.to_dict("records")
    rows = [
        {k: (None if pd.isna(v) else v) for k, v in r.items()}
        for r in raw_rows
    ]
    return {"total": int(len(df)), "rows": rows}


@router.get("/export")
def export(branch_id: str | None = None, start: str | None = None,
           end: str | None = None, only_late: bool = False):
    df = _filtered(branch_id, start, end, only_late)[COLS].copy()
    if not df.empty and "work_date" in df.columns and pd.api.types.is_datetime64_any_dtype(df["work_date"]):
        df["work_date"] = df["work_date"].dt.strftime("%Y-%m-%d")
    df = df.rename(columns=VN)
    buf = io.BytesIO()
    df.to_excel(buf, index=False, sheet_name="Chấm công")
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="cham_cong.xlsx"'},
    )


@router.get("/ml/overview")
def ml_overview():
    return _get_ml_service().overview()


@router.get("/ml/anomalies")
def ml_anomalies(limit: int = 50, split: str = "test", only_flagged: bool = False):
    try:
        return _get_ml_service().list_anomalies(
            limit=limit,
            split=split,
            only_flagged=only_flagged,
            db_factory=repository_factory.get(),
        )
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.post("/ml/anomaly/predict")
def ml_anomaly_predict(payload: AnomalyPredictInput):
    try:
        return _get_ml_service().score_anomaly([payload.model_dump()])[0]
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.get("/ml/attrition")
def ml_attrition(limit: int = 50, split: str = "test"):
    try:
        return _get_ml_service().list_attrition(limit=limit, split=split)
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.post("/ml/attrition/predict")
def ml_attrition_predict(payload: AttritionPredictInput):
    try:
        return _get_ml_service().score_attrition([payload.model_dump()])[0]
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.get("/ml/staffing")
def ml_staffing(branch_id: str = "CN01", split: str = "test", limit: int = 32):
    try:
        return _get_ml_service().list_staffing(branch_id=branch_id, split=split, limit=limit)
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.post("/ml/staffing/predict")
def ml_staffing_predict(payload: StaffingPredictInput):
    try:
        return _get_ml_service().forecast_staffing([payload.model_dump()])[0]
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.get("/security-events")
def security_events(branch_id: str | None = None, limit: int = 50):
    """Return metadata-only spoof & liveness security alerts for HR Dashboard & Anomaly monitoring."""
    factory = repository_factory.get()
    if factory is None:
        return {"total": 0, "by_branch": {}, "by_type": {}, "items": []}
    safe_limit = max(1, min(int(limit), 200))
    names = _names()
    with factory() as db:
        query = select(FaceSecurityEvent)
        if branch_id:
            query = query.where(FaceSecurityEvent.branch_id == branch_id)
        rows = db.scalars(query.order_by(FaceSecurityEvent.timestamp.desc(), FaceSecurityEvent.id.desc())).all()
        by_branch: Dict[str, int] = {}
        by_type: Dict[str, int] = {}
        for r in rows:
            if r.branch_id:
                by_branch[r.branch_id] = by_branch.get(r.branch_id, 0) + 1
            by_type[r.event_type] = by_type.get(r.event_type, 0) + 1
        items = [
            {
                "id": r.id,
                "timestamp": datetime.fromtimestamp(r.timestamp, tz=core.VN).isoformat(),
                "device_id": r.device_id,
                "branch_id": r.branch_id,
                "event_type": r.event_type,
                "reason_detail": r.reason_detail,
                "liveness_score": r.liveness_score,
                "similarity": r.similarity,
                "suspected_employee_id": r.suspected_employee_id,
                "suspected_full_name": names.get(r.suspected_employee_id or "", None),
            }
            for r in rows[:safe_limit]
        ]
    return {
        "total": len(rows),
        "by_branch": by_branch,
        "by_type": by_type,
        "items": items,
    }
