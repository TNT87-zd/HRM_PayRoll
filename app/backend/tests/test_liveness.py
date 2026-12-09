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
    check_face_region_liveness,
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
    key_file = tmp_path / "biometric.key"
    key_file.write_bytes(b"\x22" * 32)
    settings = Settings(data_dir=data, storage_dir=tmp_path / "private", liveness_threshold=0.70, biometric_key_file=key_file)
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


def frozen_face_burst(count=3):
    """Photo fixed in front of the lens: the face pixels never change, the rest of the frame does."""
    frozen = np.random.default_rng(7).integers(30, 220, (256, 256, 3), dtype=np.uint8)
    blobs = []
    for index in range(count):
        frame = np.random.default_rng(100 + index).integers(30, 220, (256, 256, 3), dtype=np.uint8)
        # JPEG blocks are 8x8 inside 16x16 MCUs, so freeze a padded band around the
        # FakeEngine bbox (30,30,220,220) to keep the face region bit-identical after encoding.
        frame[16:240, 16:240] = frozen[16:240, 16:240]
        blobs.append(cv2.imencode(".jpg", frame)[1].tobytes())
    return blobs


def test_face_region_liveness_rejects_frozen_face_with_moving_background():
    bbox = [30, 30, 220, 220]
    frames = [cv2.imdecode(np.frombuffer(blob, np.uint8), cv2.IMREAD_COLOR) for blob in frozen_face_burst()]
    frozen_ok, face_diff, frame_diff = check_face_region_liveness(frames, [bbox] * len(frames))
    assert not frozen_ok
    assert face_diff == pytest.approx(0.0, abs=0.05)
    assert frame_diff > 1.0

    live = [np.random.default_rng(index).integers(30, 220, (256, 256, 3), dtype=np.uint8) for index in range(3)]
    live_ok, live_face_diff, _ = check_face_region_liveness(live, [bbox] * len(live))
    assert live_ok and live_face_diff > 1.0

    # Missing or malformed boxes must not turn into a silent pass/fail decision of their own.
    assert check_face_region_liveness(live, [bbox, None, bbox])[0] is True
    assert check_face_region_liveness(live[:1], [bbox])[0] is True


def test_passive_detector_fails_closed_when_models_disagree():
    class StubModel:
        def __init__(self, score):
            self.score, self.model_path = score, Path(f"Stub{score}.onnx")

        def predict_real_prob(self, image_bgr, bbox_xyxy):
            return self.score

    frame, bbox = np.full((120, 120, 3), 127, dtype=np.uint8), [10, 10, 100, 100]
    # Mean of these two clears the 0.70 cutoff; the spoof verdict of the second model does not.
    models = [StubModel(0.95), StubModel(0.55)]
    assert PassiveLivenessDetector(models, threshold=0.70).evaluate(frame, bbox).passed is False
    assert PassiveLivenessDetector(models, threshold=0.70, fusion="mean").evaluate(frame, bbox).passed is True
    with pytest.raises(ValueError):
        PassiveLivenessDetector(models, fusion="average")


def test_kiosk_refuses_scans_when_anti_spoofing_model_is_missing(liveness_env, clock):
    app, client, engine, pose, liveness = liveness_env
    emp_id = profile(client).json()["employee_id"]
    completed(liveness_env[:4], emp_id)
    clock.set(datetime(2026, 11, 10, 10, 0, tzinfo=VN))
    assert shift(client, emp_id, start="2026-11-10T07:00:00+07:00", end="2026-11-10T15:00:00+07:00").status_code == 200

    app.state.face.liveness_detector = None
    assert app.state.face.liveness_degraded is True
    assert client.get("/api/health").json()["liveness_degraded"] is True

    files = [("files", (f"q{i}.jpg", picture(n), "image/jpeg")) for i, n in enumerate(range(10, 13))]
    result = client.post("/api/kiosk/recognize", files=files,
                         data={"device_id": "CN01-TB01", "scan_type": "IN", "lat": 16.0471, "lon": 108.2208}).json()
    assert result["reason"] == "liveness_unavailable"
    assert result["matched"] is False and result["recorded"] is False
    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(AttendanceRecord)) == 0


def test_kiosk_refuses_scans_when_pose_model_is_missing(liveness_env, clock):
    app, client, engine, pose, liveness = liveness_env
    emp_id = profile(client).json()["employee_id"]
    completed(liveness_env[:4], emp_id)
    clock.set(datetime(2026, 11, 10, 10, 0, tzinfo=VN))
    assert shift(client, emp_id, start="2026-11-10T07:00:00+07:00", end="2026-11-10T15:00:00+07:00").status_code == 200

    app.state.face.pose_estimator = None
    files = [("files", (f"q{i}.jpg", picture(n), "image/jpeg")) for i, n in enumerate(range(10, 13))]
    result = client.post("/api/kiosk/recognize", files=files,
                         data={"device_id": "CN01-TB01", "scan_type": "IN", "lat": 16.0471, "lon": 108.2208}).json()
    assert result["reason"] == "liveness_unavailable"
    assert result["matched"] is False and result["recorded"] is False
    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(AttendanceRecord)) == 0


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

    # 3) Photo held still while the background moves -> whole-frame motion is not enough
    frozen_face_files = [("files", (f"p{i}.jpg", blob, "image/jpeg")) for i, blob in enumerate(frozen_face_burst())]
    res_frozen_face = client.post("/api/kiosk/recognize", files=frozen_face_files, data=body).json()
    assert res_frozen_face["recorded"] is False
    assert res_frozen_face["reason"] == "spoof"

    # 4) Active liveness is server-enforced on every scan (no client opt-in): a flat
    # photo/phone screen held still fails it even though passive+temporal already passed.
    pose.queue = [Pose(0, 0, 0), Pose(0, 0, 0), Pose(0, 0, 0)]
    res_static_pose = client.post("/api/kiosk/recognize", files=distinct_files, data=body).json()
    assert res_static_pose["recorded"] is False
    assert res_static_pose["reason"] == "spoof"
    assert datetime.fromisoformat(res_static_pose["timestamp"]) == scan_time

    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(AttendanceRecord)) == 0

    # 5) Live distinct burst with micro-motion succeeds and records attendance
    pose.queue = [Pose(0, 0, 0), Pose(2.5, 0.5, 0), Pose(0.5, 0, 0)]
    res_live = client.post("/api/kiosk/recognize", files=distinct_files, data=body).json()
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
