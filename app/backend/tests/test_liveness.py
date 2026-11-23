"""Anti-spoofing / liveness unit and Kiosk integration tests (no camera required)."""
from datetime import datetime
from pathlib import Path
import sys
import cv2
import numpy as np
import pytest
from sqlalchemy import func, select

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from config import Settings
from cv.head_pose import Pose
from cv.liveness import (
    LivenessReport,
    PassiveLivenessDetector,
    check_active_pose_motion,
    check_temporal_liveness,
    eye_aspect_ratio,
)
from main import create_app
from models import AttendanceRecord
from test_enrollment import FakeEngine, FakePose, completed, picture, profile
from test_hrm_integration import shift
from hrm.core import VN
from fastapi.testclient import TestClient


class FakeLivenessDetector:
    """Configurable stub mimicking PassiveLivenessDetector for isolated API tests."""

    def __init__(self, score: float = 0.95):
        self.score = score
        self.model_names = ["FakeMiniFASNetV2.onnx"]

    def evaluate(self, image_bgr, bbox_xyxy, threshold=0.70):
        passed = self.score >= threshold
        return LivenessReport(
            enabled=True,
            passed=passed,
            score=round(self.score, 4),
            passive_score=round(self.score, 4),
            reason="ok" if passed else "spoof",
            models=list(self.model_names),
        )


@pytest.fixture
def liveness_env(tmp_path, clock):
    data = tmp_path / "data"
    (data / "clean").mkdir(parents=True)
    (data / "raw").mkdir()
    (data / "clean/branches.csv").write_text("branch_id,branch_name,lat,lon\nCN01,Chi nhánh 1,16.0471,108.2208\n")
    (data / "clean/devices.csv").write_text("device_id,branch_id\nCN01-TB01,CN01\n")
    (data / "raw/shifts.csv").write_text("shift_id,shift_name,contract_type,start_time,end_time\nFT_AM,Ca sáng,FT,07:00,15:00\n")
    (data / "clean/employees.csv").write_text("employee_id,full_name,branch_id,role,contract_type,primary_shift,hire_date,base_salary,hourly_rate\nNV0001,Nhân viên gốc,CN01,phuc_vu,FT,FT_AM,2026-01-01,8000000,\n")
    settings = Settings(data_dir=data, storage_dir=tmp_path / "private", liveness_threshold=0.70)
    engine, pose = FakeEngine(), FakePose()
    liveness = FakeLivenessDetector(score=0.96)
    app = create_app(settings, engine, pose, liveness_detector=liveness, clock=clock)

    @app.middleware("http")
    async def local_test_peer(request, call_next):
        request.scope["client"] = ("127.0.0.1", 12345)
        return await call_next(request)

    with TestClient(app, base_url="http://127.0.0.1") as client:
        assert client.post("/api/auth/setup", json={"username": "manager", "password": "test-enrollment-password"}).status_code == 200
        yield app, client, engine, pose, liveness


def test_temporal_and_active_liveness_helpers():
    frame_a = np.full((120, 120, 3), 100, dtype=np.uint8)
    frame_b = np.full((120, 120, 3), 105, dtype=np.uint8)
    ok_same, diff_same = check_temporal_liveness([frame_a, frame_a.copy()], min_mean_abs_diff=0.40)
    assert not ok_same and diff_same == 0.0
    ok_diff, diff_val = check_temporal_liveness([frame_a, frame_b], min_mean_abs_diff=0.40)
    assert ok_diff and diff_val == pytest.approx(5.0)

    open_eye = [(0, 0), (1, 2), (3, 2), (4, 0), (3, -2), (1, -2)]
    closed_eye = [(0, 0), (1, 0.1), (3, 0.1), (4, 0), (3, -0.1), (1, -0.1)]
    assert eye_aspect_ratio(open_eye) > 0.8
    assert eye_aspect_ratio(closed_eye) < 0.1

    static_ok, span0 = check_active_pose_motion([Pose(0, 0, 0), Pose(0.2, 0.1, 0)], min_delta_deg=1.5)
    assert not static_ok and span0 < 1.5
    moved_ok, span1 = check_active_pose_motion([Pose(0, 0, 0), Pose(3.2, 0.2, 0)], min_delta_deg=1.5)
    assert moved_ok and span1 >= 3.0


def test_kiosk_blocks_spoof_and_static_replay_and_accepts_live(liveness_env, clock):
    app, client, engine, pose, liveness = liveness_env
    health = client.get("/api/health").json()
    assert health["liveness_enabled"] is True
    assert health["liveness_models"] == ["FakeMiniFASNetV2.onnx"]

    emp_id = profile(client).json()["employee_id"]
    completed(liveness_env[:4], emp_id)
    scan_time = datetime(2026, 11, 10, 10, 0, tzinfo=VN)
    clock.set(scan_time)
    assert shift(client, emp_id, start="2026-11-10T07:00:00+07:00", end="2026-11-10T15:00:00+07:00").status_code == 200

    # 1) Passive spoof score below threshold -> rejected without DB write
    liveness.score = 0.12
    distinct_files = [("files", (f"q{i}.jpg", picture(n), "image/jpeg")) for i, n in enumerate(range(10, 13))]
    body = {"device_id": "CN01-TB01", "scan_type": "IN", "lat": 16.0471, "lon": 108.2208}
    res_spoof = client.post("/api/kiosk/recognize", files=distinct_files, data=body).json()
    assert res_spoof["matched"] is False
    assert res_spoof["recorded"] is False
    assert res_spoof["reason"] == "spoof"
    assert res_spoof["liveness_score"] == pytest.approx(0.12)
    assert datetime.fromisoformat(res_spoof["timestamp"]) == scan_time

    # 2) Frozen/identical still-photo burst -> rejected even if passive score is high
    liveness.score = 0.96
    frozen_blob = picture(25)
    frozen_files = [("files", (f"f{i}.jpg", frozen_blob, "image/jpeg")) for i in range(3)]
    res_frozen = client.post("/api/kiosk/recognize", files=frozen_files, data=body).json()
    assert res_frozen["recorded"] is False
    assert res_frozen["reason"] == "spoof"
    assert datetime.fromisoformat(res_frozen["timestamp"]) == scan_time

    # 3) Active challenge fails when head pose is completely static across frames
    pose.queue = [Pose(0, 0, 0), Pose(0, 0, 0), Pose(0, 0, 0)]
    res_static_pose = client.post(
        "/api/kiosk/recognize",
        files=distinct_files,
        data={**body, "active_challenge": "true"},
    ).json()
    assert res_static_pose["recorded"] is False
    assert res_static_pose["reason"] == "spoof"
    assert datetime.fromisoformat(res_static_pose["timestamp"]) == scan_time

    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(AttendanceRecord)) == 0

    # 4) Live distinct burst with micro-motion succeeds and records attendance
    pose.queue = [Pose(0, 0, 0), Pose(2.5, 0.5, 0), Pose(0.5, 0, 0)]
    res_live = client.post(
        "/api/kiosk/recognize",
        files=distinct_files,
        data={**body, "active_challenge": "true"},
    ).json()
    assert res_live["matched"] is True
    assert res_live["recorded"] is True
    assert res_live["liveness_score"] == pytest.approx(0.96)
    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(AttendanceRecord)) == 1


def test_real_minifasnet_onnx_if_installed():
    liveness_dir = Path(__file__).resolve().parents[3] / "models/liveness"
    detector = PassiveLivenessDetector.from_dir(liveness_dir, threshold=0.70, providers=["CPUExecutionProvider"])
    if detector is None:
        pytest.skip("MiniFASNet ONNX assets not downloaded in this environment")
    assert set(detector.model_names) == {"MiniFASNetV2.onnx", "MiniFASNetV1SE.onnx"}
    synthetic = np.full((240, 240, 3), 127, dtype=np.uint8)
    report = detector.evaluate(synthetic, [40, 40, 200, 200])
    assert 0.0 <= report.score <= 1.0
    assert report.enabled is True
