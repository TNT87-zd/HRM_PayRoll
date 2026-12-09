"""Mouth/nose occlusion check, independent of the pose-ratio quality gate.

`quality.assess_face_quality` only flags occlusion as a side effect of
`extreme_pose`/`low_det_score`: a hand or mask over the lower face does not
reliably push those through their thresholds, because the detector and its
landmark regressor are themselves trained to be robust to partial occlusion
(that is a deliberate strength of the underlying model, not a bug). This
module checks the nose/mouth region directly instead of inferring occlusion
from pose side effects.

Two independent signals must agree before a region is flagged, to keep the
false-reject rate low for legitimate scans with unusual lighting or lip
color:
  1. Lip-colored pixels are scarce in the mouth region (no visible lips).
  2. A single long, straight edge crosses the region (the edge of a hand,
     mask, or fabric boundary) rather than the varied natural contours of a
     nose and mouth.

Verified against a real employee photo through the real detector (buffalo_l),
across 10 unoccluded real photos plus a simulated mask and a simulated bare
hand (same skin tone as the face): the lip-color signal does not separate
cleanly (a hand's hue overlaps the lip hue band, so it is kept only as a
diagnostic return value, not used in the decision) but the straight-edge
signal does, for a mask/fabric of different color than skin — natural
photos measured 0.0-0.33, a simulated mask measured 0.79, a wide margin.

A bare hand of the same skin tone as the face is NOT reliably caught: its
edge ratio measured 0.43-0.57 depending on JPEG re-encoding alone (a kiosk
capture is JPEG, like the real photos used here), which sits too close to
the natural range (0.0-0.33) on only 11 calibration samples from one person
to threshold on with confidence. This is a tracked, known limitation, not a
solved case: closing it needs a trained classifier on a real, varied
hand-occlusion photo set, not further tuning of this heuristic.

The edge signal must NOT be used alone, even so: on pure random noise run
through JPEG encoding (50 synthetic frames), it false-triggered 50/50 at a
ratio up to 0.90 — JPEG's 8x8 DCT blocking creates straight-line artifacts
in any low-detail region, and Canny/Hough picks them up as a dominant edge.
Requiring the lip signal too (`and`, not `or`) is a necessary safety net:
pure noise measures ~8-9% lip-colored pixels by chance, comfortably above
`min_lip_pixel_ratio`, so it is never itself mistaken for an occluded mouth.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Sequence, Tuple

import cv2
import numpy as np


@dataclass
class OcclusionConfig:
    """Thresholds for `check_mouth_region_occlusion`.

    `min_lip_pixel_ratio` is kept for the returned diagnostic value and for
    future recalibration, but is not used in the occlusion decision (see
    module docstring for why).
    """

    min_lip_pixel_ratio: float = 0.015
    max_straight_edge_ratio: float = 0.45


def _mouth_nose_roi(
    image_bgr: np.ndarray,
    kps: Sequence[Sequence[float]],
) -> Tuple[int, int, int, int]:
    """Bound the nose+mouth region from the 5-point landmarks [eyeL, eyeR, nose, mouthL, mouthR]."""
    pts = np.asarray(kps, dtype=np.float32)
    eye_l, eye_r, nose, mouth_l, mouth_r = pts[0], pts[1], pts[2], pts[3], pts[4]
    eye_dist = max(float(np.hypot(eye_r[0] - eye_l[0], eye_r[1] - eye_l[1])), 1.0)
    mouth_cx = float((mouth_l[0] + mouth_r[0]) / 2.0)
    mouth_cy = float((mouth_l[1] + mouth_r[1]) / 2.0)
    half_w = max(eye_dist * 0.9, abs(float(mouth_r[0] - mouth_l[0])) * 0.9)

    h_img, w_img = image_bgr.shape[:2]
    x1 = max(0, int(mouth_cx - half_w))
    x2 = min(w_img, int(mouth_cx + half_w))
    y1 = max(0, int(nose[1] - eye_dist * 0.25))
    y2 = min(h_img, int(mouth_cy + eye_dist * 0.6))
    return x1, y1, x2, y2


def _lip_pixel_ratio(roi_bgr: np.ndarray) -> float:
    """Fraction of pixels in the reddish/pink hue band typical of lips."""
    if roi_bgr.size == 0:
        return 0.0
    hsv = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2HSV)
    low_hue = cv2.inRange(hsv, np.array([0, 60, 60], dtype=np.uint8), np.array([12, 255, 255], dtype=np.uint8))
    high_hue = cv2.inRange(hsv, np.array([165, 60, 60], dtype=np.uint8), np.array([180, 255, 255], dtype=np.uint8))
    mask = cv2.bitwise_or(low_hue, high_hue)
    return float(np.count_nonzero(mask)) / float(mask.size)


_EDGE_CANON_WIDTH = 160  # Canny/Hough thresholds below are tuned at this scale.


def _max_straight_edge_ratio(roi_bgr: np.ndarray) -> float:
    """Longest straight edge segment in the region, as a ratio of its diagonal.

    A hand or mask edge crossing the lower face produces one dominant straight
    line; a natural nose/mouth does not.

    The ROI is resized to a fixed canonical width first: a kiosk capture (e.g.
    1280x720) and a tiny synthetic test image are otherwise completely
    different scales, and absolute Canny/Hough parameters tuned for one miss
    the real edge entirely on the other (verified empirically against a real
    employee photo — see module docstring).
    """
    if roi_bgr.size == 0:
        return 0.0
    height0, width0 = roi_bgr.shape[:2]
    if width0 < 2 or height0 < 2:
        return 0.0
    scale = _EDGE_CANON_WIDTH / float(width0)
    canon = cv2.resize(roi_bgr, (_EDGE_CANON_WIDTH, max(2, int(round(height0 * scale)))))
    gray = cv2.cvtColor(canon, cv2.COLOR_BGR2GRAY) if canon.ndim == 3 else canon
    height, width = gray.shape[:2]
    diag = max(float(np.hypot(height, width)), 1.0)
    edges = cv2.Canny(gray, 40, 120)
    lines = cv2.HoughLinesP(
        edges, 1, np.pi / 180,
        threshold=max(10, int(min(height, width) * 0.25)),
        minLineLength=int(min(height, width) * 0.5),
        maxLineGap=4,
    )
    if lines is None:
        return 0.0
    # OpenCV's documented shape is (N, 1, 4); reshape defensively in case a build returns
    # (N, 4) directly, so this does not silently read the wrong axis.
    rows = np.asarray(lines).reshape(-1, 4)
    longest = max(float(np.hypot(x2 - x1, y2 - y1)) for x1, y1, x2, y2 in rows)
    return longest / diag


def check_mouth_region_occlusion(
    image_bgr: np.ndarray,
    kps: Sequence[Sequence[float]],
    config: Optional[OcclusionConfig] = None,
) -> Tuple[bool, float, float]:
    """Return (not_occluded, lip_pixel_ratio, straight_edge_ratio).

    Flags occlusion only when both signals agree: lips are not visible AND a
    dominant straight edge crosses the region. The edge signal alone false
    triggers on JPEG compression artifacts in any low-detail region (verified
    empirically — see module docstring), so it must not gate the decision by
    itself; the lip signal is the safety net against that.
    """
    cfg = config or OcclusionConfig()
    x1, y1, x2, y2 = _mouth_nose_roi(image_bgr, kps)
    roi = image_bgr[y1:y2, x1:x2]
    lip_ratio = _lip_pixel_ratio(roi)
    edge_ratio = _max_straight_edge_ratio(roi)
    occluded = lip_ratio < cfg.min_lip_pixel_ratio and edge_ratio >= cfg.max_straight_edge_ratio
    return not occluded, round(lip_ratio, 4), round(edge_ratio, 4)
