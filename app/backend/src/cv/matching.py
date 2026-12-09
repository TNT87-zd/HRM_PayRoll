"""Embedding normalization, robust Centroid+Top2 scoring, and Dual-Threshold matching."""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple

import numpy as np

from .types import MatchResult


def l2_normalize(vec: np.ndarray, axis: int = -1, eps: float = 1e-12) -> np.ndarray:
    """Chuẩn hóa vector hoặc ma trận vector theo chuẩn L2."""
    arr = np.asarray(vec, dtype=np.float32)
    norm = np.linalg.norm(arr, axis=axis, keepdims=True)
    return arr / np.maximum(norm, eps)


def cosine_similarity(vec_a: np.ndarray, vec_b: np.ndarray) -> float:
    """Tính Cosine Similarity giữa 2 vector 1D (trong khoảng [-1, 1])."""
    a = l2_normalize(vec_a.reshape(-1))
    b = l2_normalize(vec_b.reshape(-1))
    return float(np.dot(a, b))


def validate_embeddings(value: np.ndarray, *, batch: bool = False) -> np.ndarray:
    """Validate the 512-D embedding contract before scoring or enrollment."""
    arr = np.asarray(value, dtype=np.float32)
    valid_shape = (
        (arr.ndim == 2 and arr.shape[0] > 0 and arr.shape[1] == 512)
        if batch
        else arr.shape == (512,)
    )
    if not valid_shape:
        raise ValueError(f"Embedding shape không hợp lệ: {arr.shape}")
    if not np.isfinite(arr).all():
        raise ValueError("Embedding phải chứa các giá trị hữu hạn")
    norms = np.linalg.norm(arr.astype(np.float64), axis=-1)
    if np.any(norms <= 1e-12):
        raise ValueError("Embedding không được là vector zero")
    return arr


def score_template(query_norm: np.ndarray, ref_arr: np.ndarray) -> float:
    """Compute robust template similarity against `[centroid, sample_1, ..., sample_K]`.

    For full enrolled templates (`M >= 4` rows, where row 0 is the L2-normalized centroid
    and rows `1..K` are multi-pose samples), blends centroid similarity (45%) with
    weighted top-2 pose similarities (55%: 0.65*top1 + 0.35*top2). This prevents a single
    noisy outlier sample from inflating impostor scores while maintaining high pose
    invariance. For small raw vector sets (`M <= 3`), falls back to `max`.
    """
    if ref_arr.ndim == 1:
        ref_norm = l2_normalize(ref_arr)
        return float(np.dot(query_norm, ref_norm))
    if ref_arr.ndim != 2:
        raise ValueError(f"Embedding shape không hợp lệ: {ref_arr.shape}")
    ref_norm = l2_normalize(ref_arr, axis=1)
    sims = ref_norm @ query_norm
    if ref_norm.shape[0] >= 4:
        centroid_sim = float(sims[0])
        sample_sims = np.sort(sims[1:])[::-1]
        top1 = float(sample_sims[0])
        top2 = float(sample_sims[1]) if sample_sims.size > 1 else top1
        blended = 0.45 * centroid_sim + 0.55 * (0.65 * top1 + 0.35 * top2)
        return float(blended)
    return float(np.max(sims))


def match(
    query_embedding: np.ndarray,
    gallery: Dict[str, np.ndarray],
    threshold: float = 0.55,
    min_margin: float = 0.08,
    *,
    threshold_high: Optional[float] = None,
    threshold_low: Optional[float] = None,
    min_margin_low: Optional[float] = None,
) -> MatchResult:
    """Match a 512-D query embedding against the gallery with optional Dual-Threshold zones.

    When `threshold_high` and `threshold_low` are provided:
      - `zone="high"`: `best_score >= threshold_high` and `margin >= min_margin` -> confident Fast-Path match.
      - `zone="gray"`: `best_score >= threshold_low` and `margin >= min_margin_low` -> candidate returned
        with `matched=False, reason="gray_zone"` so the caller can promote to multi-frame unanimous
        voting + branch/shift context verification.
      - `zone="rejected"`: below `threshold_low` (`below_threshold`) or margin too tight (`ambiguous_margin`).
    When `threshold_high`/`threshold_low` are omitted, operates in classic single-threshold mode
    (`zone="high"` when matched, `"rejected"` otherwise) for full backward compatibility.
    """
    if not np.isfinite(threshold) or not -1 <= threshold <= 1:
        raise ValueError("threshold phải thuộc [-1, 1]")
    if not np.isfinite(min_margin) or min_margin < 0:
        raise ValueError("min_margin phải hữu hạn và không âm")
    query = validate_embeddings(query_embedding)
    if not gallery:
        return MatchResult(
            matched=False,
            employee_id=None,
            similarity=0.0,
            second_best_employee_id=None,
            second_best_similarity=0.0,
            margin=0.0,
            threshold=threshold,
            min_margin=min_margin,
            reason="empty_gallery",
            zone="rejected",
        )

    q = l2_normalize(query)
    scores: List[Tuple[str, float]] = []

    for emp_id, ref in gallery.items():
        ref_arr = np.asarray(ref, dtype=np.float32)
        validate_embeddings(ref_arr, batch=ref_arr.ndim == 2)
        scores.append((emp_id, score_template(q, ref_arr)))

    scores.sort(key=lambda item: item[1], reverse=True)
    best_emp, best_score = scores[0]
    if len(scores) > 1:
        second_emp, second_score = scores[1]
        margin = float(best_score - second_score)
    else:
        second_emp, second_score = None, -1.0
        margin = float("inf")

    dual_mode = threshold_high is not None and threshold_low is not None
    t_high = float(threshold_high) if dual_mode else float(threshold)
    t_low = float(threshold_low) if dual_mode else float(threshold)
    m_low = float(min_margin_low if min_margin_low is not None else min_margin * 0.65)

    if best_score >= t_high:
        if len(scores) > 1 and margin < min_margin:
            if dual_mode and margin >= m_low:
                return MatchResult(
                    matched=False,
                    employee_id=best_emp,
                    similarity=best_score,
                    second_best_employee_id=second_emp,
                    second_best_similarity=second_score,
                    margin=margin,
                    threshold=t_high,
                    min_margin=min_margin,
                    reason="gray_zone",
                    zone="gray",
                )
            return MatchResult(
                matched=False,
                employee_id=None,
                similarity=best_score,
                second_best_employee_id=second_emp,
                second_best_similarity=second_score,
                margin=margin,
                threshold=t_high,
                min_margin=min_margin,
                reason="ambiguous_margin",
                zone="rejected",
            )
        return MatchResult(
            matched=True,
            employee_id=best_emp,
            similarity=best_score,
            second_best_employee_id=second_emp,
            second_best_similarity=second_score,
            margin=margin,
            threshold=t_high,
            min_margin=min_margin,
            reason="accepted",
            zone="high",
        )

    if dual_mode and best_score >= t_low:
        if len(scores) > 1 and margin < m_low:
            return MatchResult(
                matched=False,
                employee_id=None,
                similarity=best_score,
                second_best_employee_id=second_emp,
                second_best_similarity=second_score,
                margin=margin,
                threshold=t_low,
                min_margin=m_low,
                reason="ambiguous_margin",
                zone="rejected",
            )
        return MatchResult(
            matched=False,
            employee_id=best_emp,
            similarity=best_score,
            second_best_employee_id=second_emp,
            second_best_similarity=second_score,
            margin=margin,
            threshold=t_high,
            min_margin=min_margin,
            reason="gray_zone",
            zone="gray",
        )

    return MatchResult(
        matched=False,
        employee_id=None,
        similarity=best_score,
        second_best_employee_id=second_emp,
        second_best_similarity=second_score,
        margin=margin,
        threshold=t_low if dual_mode else threshold,
        min_margin=min_margin,
        reason="below_threshold",
        zone="rejected",
    )
