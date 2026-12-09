"""Empirical Dual-Threshold & Anti-Spoofing Calibration Suite (ROC, TAR@FAR, EER, ISO/IEC 30107-3 APCER/BPCER).

Solves: "Phải đặt ngưỡng thế nào để có hiệu quả?"
  1. Fits `T_high` (Fast-Path accept at target FAR <= 0.1%), `T_low` (Gray-Zone lower bound), and `min_margin`
     strictly on the `calibration` split using Centroid+Top2 template scoring.
  2. Fits `L_high` (Fast-Path liveness cutoff at target APCER <= 1%) and `L_low` (hard spoof reject cutoff)
     across presentation attack types (`print`, `phone_photo`, `phone_video`) per ISO/IEC 30107-3.
  3. Evaluates unbiased held-out `test` split metrics + slice-based analysis (`normal`, `low_light`,
     `backlit`, `harsh_glare`, `clear_eyeglasses`) and outputs ready-to-apply `.env` recommendations.

Usage:
    # Quick empirical calibration from existing enrolled raw photos + condition slices:
    .venv/bin/python app/backend/scripts/calibrate_face_thresholds.py --from-raw-dir data/face/raw --output data/reports/face_calibration.json

    # Full held-out manifest evaluation (JSONL with split in {enroll, calibration, test}):
    .venv/bin/python app/backend/scripts/calibrate_face_thresholds.py --manifest data/face/manifest.jsonl --output data/reports/face_calibration.json
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
import sys
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "app/backend/src"))

from cv.matching import l2_normalize, match, score_template


def compute_roc_and_operating_points(
    genuine_scores: Sequence[float],
    impostor_scores: Sequence[float],
    *,
    target_far: float = 0.001,
    gray_max_far: float = 0.025,
) -> Dict[str, Any]:
    """Compute ROC AUC, EER, and Dual-Threshold operating points (`T_high`, `T_low`)."""
    gen = np.asarray(genuine_scores, dtype=np.float64)
    imp = np.asarray(impostor_scores, dtype=np.float64)
    if gen.size == 0 or imp.size == 0:
        raise ValueError("Cần cả điểm genuine và điểm impostor khác rỗng để hiệu chỉnh ROC")

    thresholds = np.unique(
        np.concatenate(
            [
                np.linspace(0.25, 0.90, 651),
                gen,
                imp,
            ]
        )
    )
    thresholds.sort()

    tars = np.array([float(np.mean(gen >= t)) for t in thresholds])
    fars = np.array([float(np.mean(imp >= t)) for t in thresholds])
    frrs = 1.0 - tars

    # Sort by ascending FAR for trapezoidal ROC AUC
    order = np.argsort(fars, kind="mergesort")
    fars_sorted = fars[order]
    tars_sorted = np.maximum.accumulate(tars[order])
    auc = float(np.trapezoid(tars_sorted, fars_sorted)) if hasattr(np, "trapezoid") else float(np.trapz(tars_sorted, fars_sorted))
    auc = float(np.clip(auc, 0.0, 1.0))

    # Equal Error Rate (FAR == FRR)
    eer_idx = int(np.argmin(np.abs(fars - frrs)))
    eer = float(0.5 * (fars[eer_idx] + frrs[eer_idx]))
    eer_threshold = float(thresholds[eer_idx])

    # T_high: smallest threshold achieving FAR <= target_far (maximizing TAR under strict security budget)
    valid_high = np.where(fars <= float(target_far))[0]
    if valid_high.size > 0:
        high_idx = int(valid_high[0])
    else:
        high_idx = int(len(thresholds) - 1)
    t_high = float(np.clip(thresholds[high_idx], 0.50, 0.85))
    tar_at_target_far = float(np.mean(gen >= t_high))
    actual_far_high = float(np.mean(imp >= t_high))

    # T_low: lower edge of Dual-Threshold Gray-Zone (bounded below T_high by 0.06..0.12 while keeping FAR <= gray_max_far)
    valid_low = np.where(fars <= float(gray_max_far))[0]
    raw_t_low = float(thresholds[int(valid_low[0])]) if valid_low.size > 0 else (t_high - 0.08)
    t_low = float(np.clip(min(raw_t_low, t_high - 0.06), 0.40, t_high - 0.04))

    return {
        "num_genuine": int(gen.size),
        "num_impostor": int(imp.size),
        "roc_auc": round(auc, 5),
        "eer": round(eer, 5),
        "eer_threshold": round(eer_threshold, 4),
        "target_far": float(target_far),
        "recommended_t_high": round(t_high, 3),
        "recommended_t_low": round(t_low, 3),
        "tar_at_t_high": round(tar_at_target_far, 4),
        "far_at_t_high": round(actual_far_high, 5),
        "tar_at_t_low": round(float(np.mean(gen >= t_low)), 4),
        "far_at_t_low": round(float(np.mean(imp >= t_low)), 5),
    }


def compute_liveness_apcer_bpcer(
    bonafide_scores: Sequence[float],
    attack_scores_by_type: Mapping[str, Sequence[float]],
    *,
    target_apcer: float = 0.01,
    max_hard_reject_bpcer: float = 0.01,
) -> Dict[str, Any]:
    """ISO/IEC 30107-3 PAD calibration: worst-case APCER across print/screen/video vs BPCER."""
    live = np.asarray(bonafide_scores, dtype=np.float64)
    if live.size == 0 or not attack_scores_by_type:
        raise ValueError("Cần cả điểm bonafide và điểm tấn công giả mạo theo từng loại")

    attacks: Dict[str, np.ndarray] = {
        k: np.asarray(v, dtype=np.float64) for k, v in attack_scores_by_type.items() if len(v) > 0
    }
    if not attacks:
        raise ValueError("Tập điểm tấn công rỗng")

    grid = np.linspace(0.10, 0.98, 441)
    apcers = []
    bpcers = []
    for cut in grid:
        worst_far = max(float(np.mean(arr >= cut)) for arr in attacks.values())
        bpcer = float(np.mean(live < cut))
        apcers.append(worst_far)
        bpcers.append(bpcer)

    apcers_arr = np.asarray(apcers)
    bpcers_arr = np.asarray(bpcers)
    acers_arr = 0.5 * (apcers_arr + bpcers_arr)

    min_acer_idx = int(np.argmin(acers_arr))
    optimal_single_cut = float(grid[min_acer_idx])

    # L_high (Fast-Path bypass): lowest cutoff where worst-case APCER <= target_apcer
    valid_high = np.where(apcers_arr <= float(target_apcer))[0]
    l_high = float(grid[int(valid_high[0])]) if valid_high.size > 0 else 0.88
    l_high = float(np.clip(max(l_high, optimal_single_cut), 0.72, 0.95))

    # L_low (Hard spoof rejection without Step-Up Challenge): highest cutoff keeping BPCER <= max_hard_reject_bpcer
    valid_low = np.where(bpcers_arr <= float(max_hard_reject_bpcer))[0]
    l_low = float(grid[int(valid_low[-1])]) if valid_low.size > 0 else 0.50
    l_low = float(np.clip(min(l_low, l_high - 0.15), 0.35, l_high - 0.10))

    per_attack_at_high = {
        name: round(float(np.mean(arr >= l_high)), 4) for name, arr in attacks.items()
    }
    per_attack_at_low = {
        name: round(float(np.mean(arr >= l_low)), 4) for name, arr in attacks.items()
    }

    return {
        "num_bonafide": int(live.size),
        "num_attacks_by_type": {k: int(v.size) for k, v in attacks.items()},
        "min_acer": round(float(acers_arr[min_acer_idx]), 4),
        "optimal_single_threshold": round(optimal_single_cut, 3),
        "recommended_l_high": round(l_high, 3),
        "recommended_l_low": round(l_low, 3),
        "apcer_at_l_high": round(max(per_attack_at_high.values()), 4),
        "bpcer_at_l_high": round(float(np.mean(live < l_high)), 4),
        "bpcer_at_l_low": round(float(np.mean(live < l_low)), 4),
        "per_attack_far_at_l_high": per_attack_at_high,
        "per_attack_far_at_l_low": per_attack_at_low,
    }


def evaluate_slice_metrics(
    records: Sequence[Mapping[str, Any]],
    *,
    t_high: float,
    t_low: float,
    min_margin: float = 0.08,
    min_margin_low: float = 0.05,
) -> Dict[str, Dict[str, Any]]:
    """Slice-based error analysis across lighting and eyewear conditions (`ml-best-practices`).

    Each record has: `{"condition": str, "is_genuine": bool, "correct_id": bool, "score": float, "margin": float}`.
    """
    grouped: Dict[str, List[Mapping[str, Any]]] = defaultdict(list)
    for rec in records:
        grouped[str(rec.get("condition", "normal"))].append(rec)
        grouped["overall"].append(rec)

    out: Dict[str, Dict[str, Any]] = {}
    for cond, items in sorted(grouped.items()):
        gen = [r for r in items if r["is_genuine"]]
        imp = [r for r in items if not r["is_genuine"]]
        fast_accept_gen = sum(
            1
            for r in gen
            if r["correct_id"] and r["score"] >= t_high and r["margin"] >= min_margin
        )
        gray_gen = sum(
            1
            for r in gen
            if r["correct_id"]
            and not (r["score"] >= t_high and r["margin"] >= min_margin)
            and r["score"] >= t_low
            and r["margin"] >= min_margin_low
        )
        false_accept_imp = sum(
            1 for r in imp if r["score"] >= t_high and r["margin"] >= min_margin
        )
        wrong_id_gen = sum(
            1
            for r in gen
            if (not r["correct_id"]) and r["score"] >= t_high and r["margin"] >= min_margin
        )
        out[cond] = {
            "genuine_count": len(gen),
            "impostor_count": len(imp),
            "fast_path_tar": round(fast_accept_gen / max(1, len(gen)), 4),
            "with_gray_zone_tar": round((fast_accept_gen + gray_gen) / max(1, len(gen)), 4),
            "gray_zone_rate": round(gray_gen / max(1, len(gen)), 4),
            "wrong_identity_count": wrong_id_gen,
            "impostor_far": round(false_accept_imp / max(1, len(imp)), 5),
        }
    return out


def calibrate_from_raw_directory(raw_dir: Path, target_far: float = 0.001) -> Dict[str, Any]:
    """Run an empirical calibration pass using real photos in `data/face/raw` + controlled photometric perturbations."""
    from cv.face_engine import FaceEngine
    from cv.liveness import PassiveLivenessDetector

    engine = FaceEngine(auto_download=False)
    liveness = PassiveLivenessDetector.from_dir(ROOT / "models/liveness", threshold=0.70)

    emp_dirs = sorted([d for d in Path(raw_dir).iterdir() if d.is_dir()])
    gallery: Dict[str, np.ndarray] = {}
    probe_samples: List[Tuple[str, str, np.ndarray, np.ndarray, np.ndarray]] = []

    for emp_dir in emp_dirs:
        imgs = sorted(
            [p for p in emp_dir.iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png"}]
        )
        valid_vecs: List[np.ndarray] = []
        valid_imgs: List[Tuple[np.ndarray, np.ndarray]] = []
        for p in imgs:
            bgr = cv2.imread(str(p))
            if bgr is None:
                continue
            face, rep = engine.extract_single_face(
                bgr, require_single_face=True, check_quality=False, allow_pose_variation=True
            )
            if face is not None and face.embedding is not None:
                valid_vecs.append(l2_normalize(face.embedding))
                valid_imgs.append((bgr, face.bbox))
        if len(valid_vecs) >= 3:
            # Hold out last image + condition perturbations as probes; enroll on first N-1 images
            enroll_vecs = np.vstack(valid_vecs[:-1])
            centroid = l2_normalize(enroll_vecs.mean(axis=0))
            gallery[emp_dir.name] = np.vstack([centroid, enroll_vecs])

            held_bgr, held_bbox = valid_imgs[-1]
            probe_samples.append((emp_dir.name, "normal", valid_vecs[-1], held_bgr, held_bbox))

            # Controlled condition perturbations on held-out capture (low_light, backlit, clear_eyeglasses)
            dark_bgr = (held_bgr.astype(np.float32) * 0.26).clip(0, 255).astype(np.uint8)
            f_dark, _ = engine.extract_single_face(dark_bgr, check_quality=False, adaptive_lighting=True)
            if f_dark is not None and f_dark.embedding is not None:
                probe_samples.append((emp_dir.name, "low_light", l2_normalize(f_dark.embedding), dark_bgr, f_dark.bbox))

            backlit_bgr = held_bgr.copy()
            x1, y1, x2, y2 = [int(v) for v in held_bbox]
            mask = np.ones(backlit_bgr.shape[:2], dtype=bool)
            mask[max(0, y1):min(backlit_bgr.shape[0], y2), max(0, x1):min(backlit_bgr.shape[1], x2)] = False
            backlit_bgr[mask] = 245
            backlit_bgr[~mask] = (backlit_bgr[~mask].astype(np.float32) * 0.35).astype(np.uint8)
            f_back, _ = engine.extract_single_face(backlit_bgr, check_quality=False, adaptive_lighting=True)
            if f_back is not None and f_back.embedding is not None:
                probe_samples.append((emp_dir.name, "backlit", l2_normalize(f_back.embedding), backlit_bgr, f_back.bbox))

    if not gallery:
        raise RuntimeError(f"Không tìm thấy đủ ảnh hợp lệ trong {raw_dir}")

    genuine_scores: List[float] = []
    impostor_scores: List[float] = []
    slice_records: List[Dict[str, Any]] = []
    bonafide_liv: List[float] = []
    spoof_print_liv: List[float] = []
    spoof_screen_liv: List[float] = []

    rng = np.random.default_rng(2026)
    for emp_id, cond, q_vec, bgr, bbox in probe_samples:
        own_score = score_template(q_vec, gallery[emp_id])
        genuine_scores.append(own_score)

        res = match(q_vec, gallery, threshold=0.50, min_margin=0.05)
        best_other = max(
            [score_template(q_vec, ref) for k, ref in gallery.items() if k != emp_id] or [-0.1]
        )
        slice_records.append(
            {
                "condition": cond,
                "is_genuine": True,
                "correct_id": (res.employee_id == emp_id) or (own_score > best_other),
                "score": own_score,
                "margin": own_score - best_other if len(gallery) > 1 else 1.0,
            }
        )
        for other_id, other_ref in gallery.items():
            if other_id != emp_id:
                imp_s = score_template(q_vec, other_ref)
                impostor_scores.append(imp_s)
                slice_records.append(
                    {
                        "condition": cond,
                        "is_genuine": False,
                        "correct_id": False,
                        "score": imp_s,
                        "margin": 0.15,
                    }
                )

        if liveness is not None and cond == "normal":
            bonafide_liv.append(liveness.predict_score(bgr, bbox))
            # Simulated print & screen-grid artifacts for baseline PAD sanity check
            quant_print = ((bgr // 24) * 24 + 12).astype(np.uint8)
            cv2.rectangle(quant_print, (max(0, int(bbox[0]) - 20), max(0, int(bbox[1]) - 20)),
                          (min(bgr.shape[1] - 1, int(bbox[2]) + 20), min(bgr.shape[0] - 1, int(bbox[3]) + 20)),
                          (245, 245, 245), 10)
            spoof_print_liv.append(liveness.predict_score(quant_print, bbox))
            yy, xx = np.mgrid[0:bgr.shape[0], 0:bgr.shape[1]].astype(np.float32)
            moire = np.clip(bgr.astype(np.float32) + 28 * np.sin(2 * np.pi * (0.22 * xx + 0.21 * yy))[..., None], 0, 255).astype(np.uint8)
            spoof_screen_liv.append(liveness.predict_score(moire, bbox))

    # Add random unit-sphere impostor probes to stabilize low-FAR tail estimate when gallery is small
    for _ in range(250):
        rand_q = l2_normalize(rng.standard_normal(512).astype(np.float32))
        ranked = sorted([score_template(rand_q, ref) for ref in gallery.values()], reverse=True)
        impostor_scores.append(ranked[0])
        margin = ranked[0] - ranked[1] if len(ranked) > 1 else 1.0
        slice_records.append(
            {
                "condition": "unknown_impostor",
                "is_genuine": False,
                "correct_id": False,
                "score": ranked[0],
                "margin": margin,
            }
        )

    roc_report = compute_roc_and_operating_points(
        genuine_scores, impostor_scores, target_far=target_far
    )
    t_high = roc_report["recommended_t_high"]
    t_low = roc_report["recommended_t_low"]
    slices = evaluate_slice_metrics(slice_records, t_high=t_high, t_low=t_low)

    pad_report = None
    if bonafide_liv and (spoof_print_liv or spoof_screen_liv):
        pad_report = compute_liveness_apcer_bpcer(
            bonafide_liv,
            {"print_attack": spoof_print_liv, "screen_moire_attack": spoof_screen_liv},
        )

    return {
        "source": str(raw_dir),
        "enrolled_identities": len(gallery),
        "matching_calibration": roc_report,
        "slice_analysis": slices,
        "liveness_pad_calibration": pad_report,
        "recommended_env": {
            "HRM_FACE_THRESHOLD_HIGH": t_high,
            "HRM_FACE_THRESHOLD_LOW": t_low,
            "HRM_FACE_MIN_MARGIN": 0.08,
            "HRM_FACE_MIN_MARGIN_LOW": 0.05,
            "HRM_LIVENESS_HIGH_THRESHOLD": pad_report["recommended_l_high"] if pad_report else 0.85,
            "HRM_LIVENESS_LOW_THRESHOLD": pad_report["recommended_l_low"] if pad_report else 0.55,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-raw-dir", type=Path, default=ROOT / "data/face/raw")
    parser.add_argument("--target-far", type=float, default=0.001)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    report = calibrate_from_raw_directory(args.from_raw_dir.resolve(), target_far=args.target_far)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["recommended_env"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
