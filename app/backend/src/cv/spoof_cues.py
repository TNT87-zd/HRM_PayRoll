"""Physical 2D presentation attack cues: FFT Moiré lattice, screen/paper bezel edges, and 3D landmark parallax."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import List, Optional, Sequence, Tuple

import cv2
import numpy as np


@dataclass
class SpoofCueConfig:
    """Thresholds for physical screen/print presentation cues."""

    moire_peak_ratio_trigger: float = 6.8  # Sharp off-axis periodic peak over radial median in 2D FFT
    moire_hard_cutoff: float = 10.5
    bezel_step_contrast_min: float = 20.0  # Minimum step-contrast across a screen/paper border
    bezel_score_trigger: float = 0.68  # Paired parallel border score framing the face
    planar_parallax_min_yaw_px: float = 6.0  # Minimum inter-frame nose shift to evaluate 3D parallax


@dataclass
class SpoofCueReport:
    """Aggregated physical presentation cue assessment."""

    suspicious: bool = False
    hard_spoof: bool = False
    cues: List[str] = field(default_factory=list)
    moire_score: float = 0.0
    bezel_score: float = 0.0
    parallax_score: float = 0.0


def check_moire_fft_pattern(
    image_bgr: np.ndarray,
    bbox: Sequence[float],
    *,
    roi_size: int = 128,
) -> float:
    """Measure periodic screen pixel-grid / Moiré spikes in the 2D Fourier spectrum.

    Returns the peak-to-radial-median power ratio in the mid-high frequency annulus
    `r in [20..54]`, excluding the 0° and 90° cardinal axes (where natural horizontal/vertical
    facial contours and JPEG 8x8 DCT frequencies reside).
    """
    h_img, w_img = image_bgr.shape[:2]
    x1 = max(0, min(int(bbox[0]), w_img - 2))
    y1 = max(0, min(int(bbox[1]), h_img - 2))
    x2 = max(x1 + 2, min(int(bbox[2]), w_img))
    y2 = max(y1 + 2, min(int(bbox[3]), h_img))

    crop = image_bgr[y1:y2, x1:x2]
    if crop.size == 0 or min(crop.shape[:2]) < 32:
        return 0.0
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY) if crop.ndim == 3 else crop
    canon = cv2.resize(gray, (roi_size, roi_size), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    canon -= float(canon.mean())

    win_1d = np.hanning(roi_size).astype(np.float32)
    windowed = canon * np.outer(win_1d, win_1d)
    spectrum = np.fft.fftshift(np.fft.fft2(windowed))
    log_mag = np.log1p(np.abs(spectrum))

    cy, cx = roi_size // 2, roi_size // 2
    yy, xx = np.ogrid[:roi_size, :roi_size]
    dy = np.abs(yy - cy)
    dx = np.abs(xx - cx)
    radius = np.hypot(dx, dy)

    # Off-axis mid-high frequency ring: avoids DC, low-freq face shading, and cardinal JPEG 8x8 axes (freq 16, 32, 48)
    annulus = (radius >= 20.0) & (radius <= 54.0) & (dx >= 5) & (dy >= 5)
    vals = log_mag[annulus]
    if vals.size < 32:
        return 0.0
    med = float(np.median(vals))
    mad = float(np.median(np.abs(vals - med))) + 1e-4
    p999 = float(np.percentile(vals, 99.8))
    z_peak = max(0.0, (p999 - med) / (1.4826 * mad))
    return round(z_peak, 4)


def check_rectangular_bezel_frame(
    image_bgr: np.ndarray,
    bbox: Sequence[float],
    *,
    min_step_contrast: float = 20.0,
) -> float:
    """Detect a physical phone bezel or printed photo border enclosing the face bbox.

    Looks strictly in the outer margin ring (`1.06x .. 2.30x` of face bbox) for paired
    parallel straight edges (left+right OR top+bottom) that ALSO exhibit genuine step
    luminance contrast across the boundary (preventing false triggers on JPEG block noise).
    """
    h_img, w_img = image_bgr.shape[:2]
    fx1, fy1, fx2, fy2 = [float(v) for v in bbox[:4]]
    fw = max(8.0, fx2 - fx1)
    fh = max(8.0, fy2 - fy1)

    rx1 = max(0, int(fx1 - 0.65 * fw))
    ry1 = max(0, int(fy1 - 0.55 * fh))
    rx2 = min(w_img, int(fx2 + 0.65 * fw))
    ry2 = min(h_img, int(fy2 + 0.55 * fh))

    if rx2 - rx1 < 60 or ry2 - ry1 < 60:
        return 0.0

    region = image_bgr[ry1:ry2, rx1:rx2]
    gray = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY) if region.ndim == 3 else region
    # Smooth out 8x8 JPEG MCU blocking artifacts while keeping sharp physical device edges
    blurred = cv2.GaussianBlur(gray, (5, 5), 1.1)
    edges = cv2.Canny(blurred, 75, 180)

    # Mask out the inner face box itself so facial contours don't count as bezel borders
    ix1 = max(0, int(fx1 - rx1 + 0.04 * fw))
    iy1 = max(0, int(fy1 - ry1 + 0.04 * fh))
    ix2 = min(edges.shape[1], int(fx2 - rx1 - 0.04 * fw))
    iy2 = min(edges.shape[0], int(fy2 - ry1 - 0.04 * fh))
    if ix2 > ix1 and iy2 > iy1:
        edges[iy1:iy2, ix1:ix2] = 0

    min_len = int(min(fw, fh) * 0.55)
    lines = cv2.HoughLinesP(
        edges,
        1,
        np.pi / 180,
        threshold=max(24, min_len // 2),
        minLineLength=max(24, min_len),
        maxLineGap=8,
    )
    if lines is None:
        return 0.0

    rh, rw = blurred.shape[:2]
    left_border, right_border, top_border, bottom_border = 0.0, 0.0, 0.0, 0.0

    for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4):
        dx = float(x2 - x1)
        dy = float(y2 - y1)
        length = float(np.hypot(dx, dy))
        if length < min_len:
            continue
        angle = abs(np.degrees(np.arctan2(dy, dx)))
        mx = 0.5 * (x1 + x2)
        my = 0.5 * (y1 + y2)

        # Vertical border candidate (near 90 deg)
        if 80.0 <= angle <= 100.0:
            xa = max(0, int(mx) - 6)
            xb = min(rw - 1, int(mx) + 6)
            ya, yb = max(0, min(y1, y2)), min(rh, max(y1, y2))
            if yb > ya + 6 and xb > xa + 2:
                step = abs(float(blurred[ya:yb, xa].mean()) - float(blurred[ya:yb, xb].mean()))
                if step >= min_step_contrast:
                    norm_len = min(1.0, length / max(fh, 1.0))
                    if mx < ix1 + 0.1 * fw:
                        left_border = max(left_border, norm_len)
                    elif mx > ix2 - 0.1 * fw:
                        right_border = max(right_border, norm_len)

        # Horizontal border candidate (near 0 or 180 deg)
        elif angle <= 10.0 or angle >= 170.0:
            ya = max(0, int(my) - 6)
            yb = min(rh - 1, int(my) + 6)
            xa, xb = max(0, min(x1, x2)), min(rw, max(x1, x2))
            if xb > xa + 6 and yb > ya + 2:
                step = abs(float(blurred[ya, xa:xb].mean()) - float(blurred[yb, xa:xb].mean()))
                if step >= min_step_contrast:
                    norm_len = min(1.0, length / max(fw, 1.0))
                    if my < iy1 + 0.1 * fh:
                        top_border = max(top_border, norm_len)
                    elif my > iy2 - 0.1 * fh:
                        bottom_border = max(bottom_border, norm_len)

    # Require paired parallel framing (left+right or top+bottom, or 3+ rectangle sides)
    lr_pair = min(left_border, right_border)
    tb_pair = min(top_border, bottom_border)
    quad_score = 0.5 * lr_pair + 0.5 * tb_pair if (lr_pair > 0 and tb_pair > 0) else max(lr_pair, tb_pair) * 0.85
    return round(float(quad_score), 4)


def check_3d_landmark_parallax(
    kps_list: Sequence[Optional[np.ndarray]],
    *,
    min_nose_shift_px: float = 5.0,
) -> Tuple[bool, float]:
    """Check whether nose displacement exhibits 3D out-of-plane parallax vs rigid 2D translation.

    On a real 3D head rotating slightly, the protruding nose tip shifts relative to the
    midpoint of the 4 planar anchors `[eye_l, eye_r, mouth_l, mouth_r]`. On a flat photo
    merely translated/shaken in-plane in front of the lens, all 5 points shift identically
    (relative parallax ratio ~ 0.0 while global shift is large).
    Returns `(is_planar_translation_suspect, parallax_ratio)`.
    """
    valid = [np.asarray(k, dtype=np.float32) for k in kps_list if k is not None and np.asarray(k).shape == (5, 2)]
    if len(valid) < 2:
        return False, 0.0

    first = valid[0]
    eye_dist = max(float(np.hypot(*(first[1] - first[0]))), 12.0)
    max_global_shift = 0.0
    max_rel_nose_shift = 0.0

    def _rel_nose(pts: np.ndarray) -> np.ndarray:
        anchor = 0.25 * (pts[0] + pts[1] + pts[3] + pts[4])
        scale = max(float(np.hypot(*(pts[1] - pts[0]))), 12.0)
        return (pts[2] - anchor) / scale

    rel0 = _rel_nose(first)
    for pts in valid[1:]:
        global_shift = float(np.hypot(*(pts[2] - first[2])))
        rel_shift = float(np.linalg.norm(_rel_nose(pts) - rel0)) * eye_dist
        max_global_shift = max(max_global_shift, global_shift)
        max_rel_nose_shift = max(max_rel_nose_shift, rel_shift)

    if max_global_shift < min_nose_shift_px:
        return False, 0.0
    ratio = max_rel_nose_shift / max(max_global_shift, 1e-3)
    # Pure rigid 2D translation of a flat photo has significant global shift (> 12px) with almost zero relative nose shift
    suspect = max_global_shift >= 14.0 and ratio < 0.025
    return suspect, round(float(ratio), 4)


def evaluate_physical_spoof_cues(
    images_bgr: Sequence[np.ndarray],
    bboxes: Sequence[Optional[Sequence[float]]],
    kps_list: Optional[Sequence[Optional[np.ndarray]]] = None,
    config: Optional[SpoofCueConfig] = None,
) -> SpoofCueReport:
    """Evaluate Moiré FFT, screen/paper bezel edges, and 2D rigid translation across a frame burst."""
    cfg = config or SpoofCueConfig()
    if not images_bgr or not bboxes:
        return SpoofCueReport()

    moire_scores: List[float] = []
    bezel_scores: List[float] = []
    for img, box in zip(images_bgr, bboxes):
        if img is None or box is None or len(box) < 4:
            continue
        moire_scores.append(check_moire_fft_pattern(img, box))
        bezel_scores.append(
            check_rectangular_bezel_frame(img, box, min_step_contrast=cfg.bezel_step_contrast_min)
        )

    max_moire = max(moire_scores) if moire_scores else 0.0
    max_bezel = max(bezel_scores) if bezel_scores else 0.0
    planar_suspect, parallax_ratio = (
        check_3d_landmark_parallax(kps_list, min_nose_shift_px=cfg.planar_parallax_min_yaw_px)
        if kps_list
        else (False, 0.0)
    )

    cues: List[str] = []
    if max_moire >= cfg.moire_peak_ratio_trigger:
        cues.append("screen_moire")
    if max_bezel >= cfg.bezel_score_trigger:
        cues.append("device_or_paper_border")
    if planar_suspect:
        cues.append("planar_2d_motion")

    hard_spoof = (max_moire >= cfg.moire_hard_cutoff) or (
        "screen_moire" in cues and "device_or_paper_border" in cues
    )
    return SpoofCueReport(
        suspicious=len(cues) > 0,
        hard_spoof=hard_spoof,
        cues=cues,
        moire_score=round(max_moire, 4),
        bezel_score=round(max_bezel, 4),
        parallax_score=parallax_ratio,
    )
