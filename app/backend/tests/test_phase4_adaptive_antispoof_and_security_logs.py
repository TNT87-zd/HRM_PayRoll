"""Phase 4 tests: Physical Spoof Cues (Moiré FFT, Screen/Paper Bezel, 3D Parallax),
Adaptive Step-Up Server Challenge (one-time atomic consume, TTL, device binding, directional motion),
and metadata-only FaceSecurityEvent logging to HR Analytics."""
from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path
import sys

import cv2
import numpy as np
import pytest
from sqlalchemy import func, select

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from cv.head_pose import Pose
from cv.liveness import verify_challenge_motion
from cv.spoof_cues import (
    check_3d_landmark_parallax,
    check_moire_fft_pattern,
    check_rectangular_bezel_frame,
)
from hrm.core import VN
from models import AttendanceRecord, FaceSecurityEvent
from test_enrollment import completed, picture, profile
from test_hrm_integration import shift
from test_liveness import liveness_env


def test_physical_spoof_cues_moire_bezel_and_3d_parallax():
    rng = np.random.default_rng(99)
    # 1) Smooth natural gradient vs periodic diagonal Moiré screen interference
    yy, xx = np.mgrid[0:200, 0:200].astype(np.float32)
    natural = np.clip(130 + 25 * np.sin(xx / 45.0) + rng.normal(0, 4, (200, 200)), 0, 255).astype(np.uint8)
    natural_bgr = cv2.cvtColor(natural, cv2.COLOR_GRAY2BGR)
    moire_pattern = np.clip(
        natural.astype(np.float32) + 36.0 * np.sin(2 * np.pi * (0.19 * xx + 0.17 * yy)),
        0,
        255,
    ).astype(np.uint8)
    moire_bgr = cv2.cvtColor(moire_pattern, cv2.COLOR_GRAY2BGR)

    bbox = [36, 36, 164, 164]
    nat_moire = check_moire_fft_pattern(natural_bgr, bbox)
    scr_moire = check_moire_fft_pattern(moire_bgr, bbox)
    assert nat_moire < 5.5
    assert scr_moire > 7.0

    # 2) Bright phone/print rectangle framing a face against dark room background
    dark_room = np.full((360, 360, 3), 35, dtype=np.uint8)
    # Bright screen card [75..285, 90..270] enclosing face [115..245, 120..240]
    cv2.rectangle(dark_room, (90, 75), (270, 285), (215, 215, 215), -1)
    bezel_score = check_rectangular_bezel_frame(dark_room, [120, 115, 240, 245])
    assert bezel_score >= 0.68

    # Uniform JPEG noise must not false-trigger rectangular bezel
    jpeg_noise = cv2.imdecode(np.frombuffer(picture(17), np.uint8), cv2.IMREAD_COLOR)
    assert check_rectangular_bezel_frame(jpeg_noise, [50, 50, 180, 180]) < 0.50

    # 3) Rigid 2D planar photo shake vs real 3D nose rotation parallax
    base_kps = np.array([[80, 80], [160, 80], [120, 115], [90, 155], [150, 155]], dtype=np.float32)
    # Pure rigid 2D translation by (+22, +8) px -> all 5 points move identically
    planar_suspect, ratio_2d = check_3d_landmark_parallax([base_kps, base_kps + np.array([22.0, 8.0], dtype=np.float32)])
    assert planar_suspect is True and ratio_2d < 0.01

    # 3D head yaw: nose protrudes forward so it shifts more horizontally than eye/mouth anchor plane
    rotated_kps = base_kps + np.array([12.0, 0.0], dtype=np.float32)
    rotated_kps[2, 0] += 8.5  # Out-of-plane nose parallax!
    planar_3d, ratio_3d = check_3d_landmark_parallax([base_kps, rotated_kps])
    assert planar_3d is False and ratio_3d > 0.15


def test_verify_challenge_motions_directional_and_expression():
    # Turn left (+yaw) passes turn_left, fails turn_right
    left_burst = [Pose(0, 0, 0), Pose(6.0, 0.5, 0), Pose(13.5, 1.0, 0)]
    assert verify_challenge_motion(left_burst, "turn_left")[0] is True
    assert verify_challenge_motion(left_burst, "turn_right")[0] is False

    # Blink (EAR dip) & Smile (mouth-corner widening)
    blink_burst = [Pose(0, 0, 0, ear=0.29), Pose(0.5, 0, 0, ear=0.14), Pose(0.2, 0, 0, ear=0.28)]
    assert verify_challenge_motion(blink_burst, "blink")[0] is True

    smile_burst = [
        Pose(0, 0, 0, smile_ratio=0.46),
        Pose(0.5, 0, 0, smile_ratio=0.50),
        Pose(0.3, 0, 0, smile_ratio=0.55),
    ]
    assert verify_challenge_motion(smile_burst, "smile")[0] is True


def test_adaptive_step_up_challenge_blocks_video_replay_and_logs_security_events(liveness_env, clock):
    app, client, engine, pose, liveness = liveness_env
    emp_id = profile(client).json()["employee_id"]
    completed(liveness_env[:4], emp_id)

    t0 = datetime(2026, 11, 10, 10, 0, tzinfo=VN)
    clock.set(t0)
    assert shift(client, emp_id, start="2026-11-10T07:00:00+07:00", end="2026-11-10T15:00:00+07:00").status_code == 200

    files = [("files", (f"q{i}.jpg", picture(80 + i), "image/jpeg")) for i in range(3)]
    form = {"device_id": "CN01-TB01", "scan_type": "IN", "lat": 16.0471, "lon": 108.2208}

    # 1) Suspicious gray-zone passive liveness (0.72 in [0.55, 0.85)) with micro-motion (like an OLED video!)
    # -> Must NOT record attendance; must demand a one-time Server Challenge!
    liveness.score = 0.72
    pose.queue = [Pose(0, 0, 0), Pose(2.2, 0.4, 0), Pose(0.8, 0.1, 0)]
    res_stepup = client.post("/api/kiosk/recognize", files=files, data=form).json()
    assert res_stepup["recorded"] is False
    assert res_stepup["matched"] is False
    assert res_stepup["reason"] == "challenge_required"
    assert res_stepup["challenge"] is not None
    first_token = res_stepup["challenge"]["token"]

    # 2) Pre-recorded video replay submits with token, but performs random wiggle / wrong direction!
    # Issue deterministic `turn_left` challenge via /api/kiosk/challenge to test wrong motion & single-use:
    ch = client.post(
        "/api/kiosk/challenge",
        json={"device_id": "CN01-TB01", "preferred_motion": "turn_left"},
    )
    assert ch.status_code == 200
    token_left = ch.json()["token"]
    assert ch.json()["expected_motion"] == "turn_left"

    # Video turns RIGHT (-14 deg) instead of requested LEFT -> rejected as `spoof` & logged!
    pose.queue = [Pose(0, 0, 0), Pose(-7.0, 0.3, 0), Pose(-14.0, 0.2, 0)]
    res_wrong_dir = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={**form, "challenge_token": token_left},
    ).json()
    assert res_wrong_dir["recorded"] is False
    assert res_wrong_dir["reason"] == "spoof"

    # 3) Reusing the already-consumed token_left a second time -> `challenge_invalid` (AC-13)!
    pose.queue = [Pose(0, 0, 0), Pose(8.0, 0, 0), Pose(15.0, 0, 0)]
    res_reused = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={**form, "challenge_token": token_left},
    ).json()
    assert res_reused["recorded"] is False
    assert res_reused["reason"] == "challenge_invalid"

    # 4) Expired token (clock advances +20s past 12s TTL) -> `challenge_invalid` (AC-13)!
    clock.set(t0 + timedelta(seconds=20))
    res_expired = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={**form, "challenge_token": first_token},
    ).json()
    assert res_expired["reason"] == "challenge_invalid"

    # 5) Fresh `turn_left` challenge executed by real live employee -> ACCEPTED & RECORDED!
    fresh_ch = client.post(
        "/api/kiosk/challenge",
        json={"device_id": "CN01-TB01", "preferred_motion": "turn_left"},
    ).json()
    pose.queue = [Pose(0, 0, 0), Pose(6.5, 0.2, 0), Pose(14.0, 0.4, 0)]
    res_ok = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={**form, "challenge_token": fresh_ch["token"]},
    ).json()
    assert res_ok["matched"] is True
    assert res_ok["recorded"] is True
    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(AttendanceRecord)) == 1
        sec_count = db.scalar(select(func.count()).select_from(FaceSecurityEvent))
        assert sec_count == 3  # 1 challenge_failed + 2 challenge_invalid

    # 6) HR Dashboard security-events endpoint returns metadata-only alerts (zero images)
    sec_feed = client.get("/api/analytics/security-events?branch_id=CN01").json()
    assert sec_feed["total"] == 3
    assert sec_feed["by_branch"]["CN01"] == 3
    assert "challenge_failed" in sec_feed["by_type"]
    assert any(item["suspected_employee_id"] == emp_id for item in sec_feed["items"])


def test_fast_track_accepts_still_live_human_without_false_static_pose_rejection(liveness_env, clock):
    """Regression test for live Kiosk Fast-Track burst (~170ms window, ~0.15 deg natural sway):
    high-confidence live person (liveness=1.0) standing still must succeed on Fast-Path without
    false `static_pose` rejection, while frozen-face photos are still blocked."""
    app, client, engine, pose, liveness = liveness_env
    emp_id = profile(client).json()["employee_id"]
    completed(liveness_env[:4], emp_id)

    scan_time = datetime(2026, 11, 10, 10, 0, tzinfo=VN)
    clock.set(scan_time)
    assert shift(client, emp_id, start="2026-11-10T07:00:00+07:00", end="2026-11-10T15:00:00+07:00").status_code == 200

    liveness.score = 1.0
    # Natural micro-sway of a still live human over 170ms (~0.18 deg < 1.5 deg)
    pose.queue = [Pose(-2.05, -1.40, 0.70), Pose(-2.15, -1.22, 0.74), Pose(-2.08, -1.36, 0.72)]
    files = [("files", (f"q{i}.jpg", picture(90 + i), "image/jpeg")) for i in range(3)]
    res = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={
            "device_id": "CN01-TB01",
            "scan_type": "IN",
            "lat": 16.0471,
            "lon": 108.2208,
            "fast_track": "true",
        },
    ).json()
    assert res["matched"] is True, res
    assert res["recorded"] is True, res
    assert res["employee_id"] == emp_id
    assert res["reason"] == "accepted"


def test_pose_estimator_target_bbox_ignores_background_person():
    """When `target_bbox` is supplied (Kiosk Primary Subject Lock), PoseEstimator picks the
    landmark set closest to `target_bbox` even if a second person sits behind in the frame;
    without `target_bbox` (Enrollment), multiple faces still raise `multiple_faces`."""
    from types import SimpleNamespace
    from cv.head_pose import PoseEstimator

    pe = PoseEstimator(Path("unused.task"))
    pe.mp = SimpleNamespace(
        ImageFormat=SimpleNamespace(SRGB=1),
        Image=lambda image_format, data: data,
    )

    def _make_landmarks(cx_norm: float, cy_norm: float):
        return [SimpleNamespace(x=cx_norm, y=cy_norm) for _ in range(400)]

    eye_mat = np.eye(4, dtype=np.float32)
    rot_bg = np.array(
        [[np.cos(0.4), 0, np.sin(0.4), 0], [0, 1, 0, 0], [-np.sin(0.4), 0, np.cos(0.4), 0], [0, 0, 0, 1]],
        dtype=np.float32,
    )
    pe.landmarker = SimpleNamespace(
        detect=lambda _: SimpleNamespace(
            face_landmarks=[_make_landmarks(0.85, 0.65), _make_landmarks(0.48, 0.45)],
            facial_transformation_matrixes=[rot_bg, eye_mat],
        )
    )

    frame = np.zeros((480, 640, 3), dtype=np.uint8)
    # Strict mode (no target_bbox, e.g. Enrollment) rejects multiple faces
    with pytest.raises(ValueError, match="multiple_faces"):
        pe.analyze(frame)

    # Kiosk mode with primary subject target_bbox around (0.48*640, 0.45*480) = [220, 130, 395, 300]
    pose = pe.analyze(frame, target_bbox=[220, 130, 395, 300])
    assert abs(pose.yaw) < 0.5
