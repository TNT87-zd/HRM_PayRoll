"""End-to-end tests for ML training pipeline, artifacts, explainability and API endpoints."""
from datetime import datetime, timedelta
from pathlib import Path
import sys
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from config import Settings
from main import create_app
from ml.datasets import load_feature_table
from ml.train_models import train_all_models
from models import User
from routers.auth import hash_password
from test_enrollment import FakeEngine, FakePose


def _make_synthetic_features(data_dir: Path) -> None:
    rng = np.random.default_rng(42)
    fdir = data_dir / "features"
    fdir.mkdir(parents=True, exist_ok=True)

    # 1. Synthetic features_anomaly
    n_anom = 600
    splits_a = np.array(["train"] * 360 + ["val"] * 120 + ["test"] * 120)
    is_anom = (rng.random(n_anom) < 0.12).astype(int)
    gps = np.where(is_anom == 1, rng.uniform(150, 1200, n_anom), rng.uniform(1, 20, n_anom))
    live = np.where(is_anom == 1, rng.uniform(0.05, 0.55, n_anom), rng.uniform(0.85, 0.99, n_anom))
    sim = np.where(is_anom == 1, rng.uniform(0.45, 0.65, n_anom), rng.uniform(0.70, 0.95, n_anom))
    anom_df = pd.DataFrame({
        "event_id": np.arange(1, n_anom + 1),
        "ts": pd.date_range("2025-01-01", periods=n_anom, freq="h"),
        "employee_id": [f"NV{1 + (i % 12):04d}" for i in range(n_anom)],
        "branch_id": [f"CN0{1 + (i % 4)}" for i in range(n_anom)],
        "role": rng.choice(["phuc_vu", "pha_che", "thu_ngan", "quan_ly"], n_anom),
        "contract_type": rng.choice(["FT", "PT"], n_anom),
        "tenure_days": rng.integers(30, 800, n_anom),
        "hour": rng.integers(6, 23, n_anom),
        "dow": rng.integers(0, 7, n_anom),
        "is_weekend": rng.integers(0, 2, n_anom),
        "is_holiday": np.zeros(n_anom, dtype=int),
        "event_is_checkout": rng.integers(0, 2, n_anom),
        "method_qr": np.zeros(n_anom, dtype=int),
        "is_manual": np.zeros(n_anom, dtype=int),
        "has_face_score": np.ones(n_anom, dtype=int),
        "face_similarity": sim,
        "liveness_score": live,
        "gps_distance_m": gps,
        "scheduled_present": np.ones(n_anom, dtype=int),
        "minutes_from_plan": rng.normal(0, 5, n_anom),
        "secs_since_prev_emp_event": np.where(is_anom == 1, 15.0, 28800.0),
        "secs_since_prev_device_event": rng.uniform(30, 1200, n_anom),
        "events_same_day_so_far": np.where(is_anom == 1, 4, 1),
        "minute_dev_vs_own_30": rng.normal(0, 4, n_anom),
        "minute_z_vs_own_30": rng.normal(0, 1, n_anom),
        "sim_dev_vs_own_30": rng.normal(0, 0.03, n_anom),
        "is_anomaly": is_anom,
        "anomaly_type": np.where(is_anom == 1, "gps_mismatch", ""),
        "split": splits_a,
    })
    anom_df.to_parquet(fdir / "features_anomaly.parquet", index=False)

    # 2. Synthetic features_attrition (with enough unique employees across 5 StratifiedGroupKFold splits)
    rows_at = []
    for emp_idx in range(1, 31):
        emp_id = f"NV{emp_idx:04d}"
        high_risk = emp_idx % 4 == 0
        for m_idx, sp in enumerate(["train"] * 6 + ["val"] * 2 + ["embargo"] * 2 + ["test"] * 2):
            rows_at.append({
                "snapshot_date": pd.Timestamp("2025-01-01") + pd.DateOffset(months=m_idx),
                "employee_id": emp_id,
                "branch_id": f"CN0{1 + (emp_idx % 4)}",
                "role": ["phuc_vu", "pha_che", "thu_ngan", "quan_ly"][emp_idx % 4],
                "contract_type": "PT" if emp_idx % 2 == 0 else "FT",
                "is_student": int(emp_idx % 2 == 0),
                "tenure_days": 60 + m_idx * 30,
                "wage_ratio": 0.9 if high_risk else 1.05,
                "sched_90d": 50,
                "present_90d": 42 if high_risk else 49,
                "late_rate_90d": 0.35 if high_risk else 0.05,
                "late_rate_30d": 0.40 if high_risk else 0.05,
                "avg_late_minutes_90d": 8.0 if high_risk else 1.2,
                "absent_90d": 2 if high_risk else 0,
                "leave_days_90d": 2,
                "ot_hours_90d": 4.0 if high_risk else 14.0,
                "avg_weekly_hours_90d": 22.0 if high_risk else 38.0,
                "manual_fix_90d": 1 if high_risk else 0,
                "branch_turnover_90d": 0.15 if high_risk else 0.05,
                "month_of_year": 1 + (m_idx % 12),
                "is_real_face": 0,
                "left_next_60d": int(high_risk and (m_idx % 3 == 0)),
                "split": sp,
            })
    pd.DataFrame(rows_at).to_parquet(fdir / "features_attrition.parquet", index=False)

    # 3. Synthetic features_staffing_hourly
    dates = pd.date_range("2025-01-01", periods=60, freq="D")
    rows_st = []
    for d_idx, d in enumerate(dates):
        sp = "train" if d_idx < 36 else ("val" if d_idx < 48 else "test")
        for b in ("CN01", "CN02"):
            for h in (7, 8, 12, 18):
                base_orders = 25 if h in (8, 18) else 12
                orders = int(base_orders + rng.integers(-2, 4))
                rows_st.append({
                    "branch_id": b,
                    "date": d,
                    "hour": h,
                    "dow": int(d.dayofweek),
                    "month": int(d.month),
                    "is_holiday": 0,
                    "is_rain": int(d_idx % 5 == 0),
                    "orders_lag_7d": float(base_orders),
                    "scheduled_staff": 3.0,
                    "present_staff": 3.0,
                    "orders": orders,
                    "revenue_vnd": orders * 50000,
                    "required_staff_est": max(2, int(round(orders / 6.0))),
                    "orders_per_present_staff": round(orders / 3.0, 2),
                    "split": sp,
                })
    pd.DataFrame(rows_st).to_parquet(fdir / "features_staffing_hourly.parquet", index=False)


@pytest.fixture
def ml_env(tmp_path):
    data = tmp_path / "data"
    (data / "clean").mkdir(parents=True)
    (data / "raw").mkdir()
    (data / "clean/branches.csv").write_text("branch_id,branch_name,lat,lon\nCN01,Chi nhánh 1,16.0471,108.2208\n")
    (data / "clean/devices.csv").write_text("device_id,branch_id\nCN01-TB01,CN01\n")
    (data / "raw/shifts.csv").write_text("shift_id,shift_name,contract_type,start_time,end_time\nFT_AM,Ca sáng,FT,07:00,15:00\n")
    (data / "clean/employees.csv").write_text("employee_id,full_name,branch_id,role,contract_type,primary_shift,hire_date,base_salary,hourly_rate\nNV0001,Nhân viên gốc,CN01,phuc_vu,FT,FT_AM,2026-01-01,8000000,\n")
    _make_synthetic_features(data)
    ml_dir = tmp_path / "models_ml"
    train_all_models(data, ml_dir)
    settings = Settings(data_dir=data, storage_dir=tmp_path / "private", ml_models_dir=ml_dir)
    app = create_app(settings, FakeEngine(), FakePose())

    @app.middleware("http")
    async def local_test_peer(request, call_next):
        request.scope["client"] = ("127.0.0.1", 12345)
        return await call_next(request)

    with TestClient(app, base_url="http://127.0.0.1") as client:
        assert client.post("/api/auth/setup", json={"username": "manager", "password": "test-enrollment-password"}).status_code == 200
        yield app, client, ml_dir


def test_ml_training_artifacts_and_prediction_endpoints(ml_env):
    app, client, ml_dir = ml_env
    for name in ("anomaly_bundle.joblib", "attrition_bundle.joblib", "staffing_bundle.joblib", "metrics.json"):
        assert (ml_dir / name).is_file()

    overview = client.get("/api/analytics/ml/overview")
    assert overview.status_code == 200
    body = overview.json()
    assert body["ready"] is True
    assert set(body["report"]["models"]) == {"anomaly", "attrition", "staffing"}
    assert "orders" in body["report"]["models"]["staffing"]["excluded_leakage_columns"]

    # Anomaly list + ad-hoc predict
    anomalies = client.get("/api/analytics/ml/anomalies", params={"only_flagged": "true", "limit": 10})
    assert anomalies.status_code == 200
    assert anomalies.json()["flagged_count"] >= 1

    pred_anom = client.post(
        "/api/analytics/ml/anomaly/predict",
        json={"gps_distance_m": 950.0, "liveness_score": 0.20, "face_similarity": 0.50, "events_same_day_so_far": 5},
    )
    assert pred_anom.status_code == 200
    assert pred_anom.json()["is_flagged"] is True
    assert len(pred_anom.json()["top_reasons"]) == 3

    # Attrition list + ad-hoc predict
    attr = client.get("/api/analytics/ml/attrition", params={"limit": 10})
    assert attr.status_code == 200
    assert attr.json()["total_employees"] > 0

    pred_attr = client.post(
        "/api/analytics/ml/attrition/predict",
        json={"late_rate_90d": 0.45, "absent_90d": 3, "is_student": 1, "wage_ratio": 0.85},
    )
    assert pred_attr.status_code == 200
    assert 0.0 <= pred_attr.json()["attrition_prob"] <= 1.0
    assert len(pred_attr.json()["top_drivers"]) == 5

    # Staffing list + ad-hoc predict
    staff = client.get("/api/analytics/ml/staffing", params={"branch_id": "CN01", "limit": 10})
    assert staff.status_code == 200
    assert staff.json()["total_slots"] > 0

    pred_staff = client.post(
        "/api/analytics/ml/staffing/predict",
        json={"branch_id": "CN01", "hour": 8, "dow": 5, "month": 7, "orders_lag_7d": 28.0, "scheduled_staff": 2.0},
    )
    assert pred_staff.status_code == 200
    assert pred_staff.json()["recommended_staff"] >= 2
    assert pred_staff.json()["status"] in {"understaffed", "balanced", "overstaffed"}

    # RBAC: employee role cannot access /api/analytics/ml/*
    with app.state.session_factory() as db:
        db.add(User(username="staff01", password_hash=hash_password("staff-password-123"), role="employee"))
        db.commit()
    client.post("/api/auth/logout")
    assert client.post("/api/auth/login", json={"username": "staff01", "password": "staff-password-123"}).status_code == 200
    assert client.get("/api/analytics/ml/overview").status_code == 403


def test_default_data_dir_has_feature_parquets(tmp_path):
    defaults = Settings()
    for name in ("features_anomaly", "features_attrition", "features_staffing_hourly"):
        frame = load_feature_table(defaults.data_dir, name)
        assert not frame.empty

    settings = Settings(storage_dir=tmp_path / "private")
    app = create_app(settings, FakeEngine(), FakePose())

    @app.middleware("http")
    async def local_test_peer(request, call_next):
        request.scope["client"] = ("127.0.0.1", 12345)
        return await call_next(request)

    with TestClient(app, base_url="http://127.0.0.1") as client:
        assert client.post("/api/auth/setup", json={"username": "manager", "password": "test-enrollment-password"}).status_code == 200
        admin_page = client.get("/admin.html")
        assert admin_page.status_code == 200
        assert "#phan-tich-ai" in admin_page.text
        assert client.get("/api/analytics/ml/overview").status_code == 200
        assert client.get("/api/analytics/ml/anomalies", params={"only_flagged": "true", "limit": 5}).status_code == 200
        assert client.get("/api/analytics/ml/attrition", params={"limit": 5}).status_code == 200
        assert client.get("/api/analytics/ml/staffing", params={"branch_id": "CN01", "limit": 5}).status_code == 200
