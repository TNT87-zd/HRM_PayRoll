"""Phase 2 tests: 2-3 person Primary Subject Lock, ROI-aware low-light/backlight/glare recovery,
Centroid+Top2 outlier resistance, Dual-Threshold Gray-Zone multi-frame voting, and Fast-Track inference."""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
import sys

import cv2
import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from cv.face_engine import select_primary_face
from cv.matching import l2_normalize, match
from cv.preprocessing import adaptive_illumination_normalize, boost_dark_frame_for_detection
from cv.quality import assess_face_quality, measure_roi_lighting
from cv.types import DetectedFace, FaceQualityConfig
from hrm.core import VN
from test_enrollment import completed, env, picture, profile
from test_hrm_integration import shift


def test_primary_subject_lock_with_2_to_3_people_in_frame():
    shape = (480, 640)  # H, W

    # Case 1: Primary person at kiosk center + 2 colleagues queuing behind (35% and 20% area)
    # Old code rejected at >= 25% area; Primary Subject Lock locks onto person 0 cleanly!
    det_queue = np.array(
        [
            [210, 120, 430, 360, 0.98],  # Primary: 220x240 = 52,800 centered
            [450, 170, 580, 310, 0.94],  # Colleague 2 behind: 130x140 = 18,200 (~34.5% area)
            [60, 190, 160, 300, 0.90],   # Colleague 3 behind: 100x110 = 11,000 (~20.8% area)
        ],
        dtype=np.float32,
    )
    primary_idx, num_competing, secondaries = select_primary_face(det_queue, shape)
    assert primary_idx == 0
    assert num_competing == 1
    assert len(secondaries) == 2

    # Case 2: Primary person centered inside reticle, colleague slightly smaller standing on outer edge
    det_centered_vs_edge = np.array(
        [
            [230, 140, 410, 340, 0.97],  # Centered (320, 240), area 36,000
            [495, 150, 635, 345, 0.95],  # Far right edge (565, 247), area 27,300 (ratio 1.31)
        ],
        dtype=np.float32,
    )
    p_idx2, num_comp2, _ = select_primary_face(det_centered_vs_edge, shape)
    assert p_idx2 == 0 and num_comp2 == 1

    # Case 3: Two people standing shoulder-to-shoulder at same distance competing for center -> CONTENTION
    det_contention = np.array(
        [
            [170, 130, 320, 310, 0.96],  # Left-center (245, 220), area 27,000
            [325, 135, 470, 310, 0.96],  # Right-center (397, 222), area 25,375 (ratio 1.06 < 1.65)
        ],
        dtype=np.float32,
    )
    _, num_comp3, sec3 = select_primary_face(det_contention, shape)
    assert num_comp3 == 2
    assert len(sec3) == 1


def test_roi_lighting_diagnosis_and_adaptive_split_branch_recovery():
    # 1) Backlit frame: bright window background (240), dark face oval (38)
    backlit = np.full((320, 320, 3), 240, dtype=np.uint8)
    rng = np.random.default_rng(12)
    cv2.ellipse(backlit, (160, 165), (58, 72), 0, 0, 360, (38, 38, 38), -1)
    # Add texture inside face so Laplacian blur gate passes
    noise = rng.integers(-22, 22, backlit.shape, dtype=np.int16)
    backlit = np.clip(backlit.astype(np.int16) + noise, 0, 255).astype(np.uint8)

    bbox = np.array([85, 75, 235, 255], dtype=np.float32)
    kps = np.array([[135, 140], [185, 140], [160, 168], [140, 200], [180, 200]], dtype=np.float32)
    face = DetectedFace(
        bbox=bbox,
        det_score=0.95,
        kps=kps,
        aligned_face=cv2.resize(backlit[75:255, 85:235], (112, 112)),
    )
    mean_b, inner_b, outer_b, _ = measure_roi_lighting(backlit, bbox)
    # Whole-bbox mean looks fine (~110+), ONLY inner-vs-outer diagnosis catches backlight!
    assert mean_b > 90.0 and inner_b < 60.0 and (outer_b - inner_b) > 70.0

    report = assess_face_quality(backlit, face, config=FaceQualityConfig())
    assert report.is_valid is True
    assert report.lighting_condition == "backlit"
    assert report.needs_enhancement is True

    restored, adjusted, cond = adaptive_illumination_normalize(
        face.aligned_face,
        lighting_condition=report.lighting_condition,
        inner_luma=report.inner_brightness,
    )
    assert adjusted is True and cond == "backlit"
    restored_gray = cv2.cvtColor(restored, cv2.COLOR_BGR2GRAY)
    orig_gray = cv2.cvtColor(face.aligned_face, cv2.COLOR_BGR2GRAY)
    # Center of restored face must be significantly brighter than dark original center
    assert float(restored_gray[35:85, 35:85].mean()) > float(orig_gray[35:85, 35:85].mean()) + 30.0

    # 2) Well-lit normal image is left bit-for-bit untouched (100% compatible with baseline templates)
    normal = np.clip(128 + rng.integers(-25, 25, (112, 112, 3)), 0, 255).astype(np.uint8)
    same, adj_norm, cond_norm = adaptive_illumination_normalize(normal, lighting_condition="normal")
    assert adj_norm is False and cond_norm == "normal"
    assert np.array_equal(same, normal)

    # 3) Very dark full frame gets gamma-boosted for SCRFD detection without mutating raw input
    dark_frame = np.full((120, 120, 3), 24, dtype=np.uint8)
    boosted, was_dark = boost_dark_frame_for_detection(dark_frame)
    assert was_dark is True and float(boosted.mean()) > 75.0
    assert int(dark_frame.mean()) == 24


def test_centroid_top2_resists_outlier_and_dual_threshold_promotes_gray_zone(env, clock):
    app, client, engine, _ = env
    basis = np.eye(6, 512, dtype=np.float32)

    # 1) Outlier resistance: template has 5 consistent samples along basis[0] + 1 noisy sample along basis[1].
    # An impostor aligned with basis[1] would get cosine 1.0 under naive max(), but must be rejected by Centroid+Top2!
    samples = np.vstack([basis[0]] * 4 + [l2_normalize(0.82 * basis[0] + 0.57 * basis[1])])
    centroid = l2_normalize(samples.mean(axis=0))
    template = np.vstack([centroid, samples])
    impostor_res = match(
        basis[1],
        {"EMP1": template},
        threshold=0.55,
        min_margin=0.08,
        threshold_high=0.58,
        threshold_low=0.48,
    )
    assert impostor_res.matched is False
    assert impostor_res.zone == "rejected"

    # 2) Dual-Threshold Gray-Zone end-to-end on Kiosk:
    # Enroll employee in CN01 along basis[0], then query with a degraded glasses/low-light vector (cosine ~ 0.53,
    # inside [0.48, 0.58) gray zone).
    emp_cn01 = profile(client, branch_id="CN01").json()["employee_id"]
    engine.vector = basis[0]
    completed(env, emp_cn01)

    scan_time = datetime(2026, 11, 10, 10, 0, tzinfo=VN)
    clock.set(scan_time)
    assert shift(client, emp_cn01, start="2026-11-10T07:00:00+07:00", end="2026-11-10T15:00:00+07:00").status_code == 200

    # Construct query with exact similarity 0.53 to basis[0] (gray zone: 0.48 <= 0.53 < 0.58)
    gray_query = l2_normalize(0.53 * basis[0] + np.sqrt(1.0 - 0.53**2) * basis[2])
    files = [("files", (f"q{i}.jpg", picture(50 + i), "image/jpeg")) for i in range(3)]

    # Unanimous 3-frame burst at matching branch CN01 -> promoted & recorded!
    engine.queue = [gray_query, gray_query, gray_query]
    res_promoted = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={"device_id": "CN01-TB01", "scan_type": "IN", "lat": 16.0471, "lon": 108.2208},
    ).json()
    assert res_promoted["matched"] is True
    assert res_promoted["recorded"] is True
    assert res_promoted["threshold_zone"] == "gray_promoted"

    # Now enroll an employee at CN02 along basis[3]; scanning at CN01 kiosk in gray zone (0.53)
    # MUST NOT promote because branch affinity fails (CN02 != CN01)!
    emp_cn02 = profile(client, branch_id="CN02").json()["employee_id"]
    engine.vector = basis[3]
    completed(env, emp_cn02)
    gray_wrong_branch = l2_normalize(0.53 * basis[3] + np.sqrt(1.0 - 0.53**2) * basis[4])
    engine.queue = [gray_wrong_branch, gray_wrong_branch, gray_wrong_branch]
    res_wrong_branch = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={"device_id": "CN01-TB01", "scan_type": "IN", "lat": 16.0471, "lon": 108.2208},
    ).json()
    assert res_wrong_branch["matched"] is False
    assert res_wrong_branch["recorded"] is False
    assert res_wrong_branch["reason"] == "below_threshold"
