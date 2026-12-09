"""Phase 6 tests: Empirical Dual-Threshold ROC/TAR@FAR & ISO/IEC 30107-3 APCER/BPCER calibration suite."""
from __future__ import annotations

from pathlib import Path
import sys

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from calibrate_face_thresholds import (
    calibrate_from_raw_directory,
    compute_liveness_apcer_bpcer,
    compute_roc_and_operating_points,
    evaluate_slice_metrics,
)


def test_roc_operating_points_and_dual_threshold_selection():
    rng = np.random.default_rng(42)
    # Genuine scores centered around 0.72, impostor scores centered around 0.22
    genuine = np.clip(rng.normal(0.72, 0.08, 400), 0.35, 0.98)
    impostor = np.clip(rng.normal(0.22, 0.11, 2000), -0.20, 0.57)

    rep = compute_roc_and_operating_points(genuine, impostor, target_far=0.001)
    assert rep["roc_auc"] > 0.99
    assert rep["eer"] < 0.03
    assert rep["far_at_t_high"] <= 0.001
    assert rep["recommended_t_low"] < rep["recommended_t_high"]
    assert rep["tar_at_t_low"] >= rep["tar_at_t_high"]


def test_iso_30107_3_liveness_apcer_bpcer_calibration():
    rng = np.random.default_rng(108)
    bonafide = np.clip(rng.normal(0.92, 0.04, 300), 0.65, 0.999)
    attacks = {
        "print_photo": np.clip(rng.normal(0.25, 0.10, 200), 0.01, 0.60),
        "phone_photo": np.clip(rng.normal(0.38, 0.12, 200), 0.05, 0.72),
        "phone_video": np.clip(rng.normal(0.54, 0.13, 200), 0.10, 0.83),
    }
    pad = compute_liveness_apcer_bpcer(bonafide, attacks, target_apcer=0.01)
    assert pad["apcer_at_l_high"] <= 0.01
    assert pad["recommended_l_low"] < pad["recommended_l_high"]
    assert pad["bpcer_at_l_low"] <= 0.01


def test_slice_based_error_analysis_tracks_gray_zone_recovery():
    records = [
        {"condition": "normal", "is_genuine": True, "correct_id": True, "score": 0.74, "margin": 0.25},
        {"condition": "low_light", "is_genuine": True, "correct_id": True, "score": 0.53, "margin": 0.14},
        {"condition": "clear_eyeglasses", "is_genuine": True, "correct_id": True, "score": 0.55, "margin": 0.07},
        {"condition": "normal", "is_genuine": False, "correct_id": False, "score": 0.31, "margin": 0.10},
    ]
    slices = evaluate_slice_metrics(records, t_high=0.58, t_low=0.48, min_margin=0.08, min_margin_low=0.05)
    assert slices["normal"]["fast_path_tar"] == 1.0
    assert slices["low_light"]["fast_path_tar"] == 0.0
    assert slices["low_light"]["with_gray_zone_tar"] == 1.0
    assert slices["clear_eyeglasses"]["with_gray_zone_tar"] == 1.0
    assert slices["overall"]["impostor_far"] == 0.0


def test_end_to_end_raw_dir_calibration_if_real_models_present():
    raw_dir = Path(__file__).resolve().parents[3] / "data/face/raw"
    if not raw_dir.is_dir():
        pytest.skip("Sample raw directory not available")
    report = calibrate_from_raw_directory(raw_dir)
    assert report["enrolled_identities"] >= 1
    assert report["matching_calibration"]["roc_auc"] >= 0.90
    env_rec = report["recommended_env"]
    assert env_rec["HRM_FACE_THRESHOLD_LOW"] < env_rec["HRM_FACE_THRESHOLD_HIGH"]
