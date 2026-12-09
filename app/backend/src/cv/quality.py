"""ROI-aware image quality & lighting diagnosis (low-light, backlight, specular glare)."""

from __future__ import annotations

from typing import List, Optional, Tuple

import cv2
import numpy as np

from .alignment import estimate_pose_ratios
from .types import DetectedFace, FaceQualityConfig, FaceQualityReport


def measure_roi_lighting(
    image: np.ndarray,
    bbox: np.ndarray,
    glare_pixel_threshold: int = 245,
) -> Tuple[float, float, float, float]:
    """Return `(mean_bbox_luma, inner_oval_luma, outer_ring_luma, inner_glare_ratio)`.

    Separating the inner facial oval from the surrounding halo catches severe
    backlighting (where a bright window/door behind the employee keeps whole-bbox
    mean brightness around ~110 while the actual face is at ~35) as well as
    localized overhead/side spotlight glare.
    """
    h_img, w_img = image.shape[:2]
    x1 = max(0, min(int(bbox[0]), w_img - 1))
    y1 = max(0, min(int(bbox[1]), h_img - 1))
    x2 = max(x1 + 1, min(int(bbox[2]), w_img))
    y2 = max(y1 + 1, min(int(bbox[3]), h_img))

    raw_crop = image[y1:y2, x1:x2]
    if raw_crop.size == 0:
        return 0.0, 0.0, 0.0, 0.0

    gray = (
        cv2.cvtColor(raw_crop, cv2.COLOR_BGR2GRAY)
        if raw_crop.ndim == 3
        else raw_crop
    )
    ch, cw = gray.shape[:2]
    mean_bbox = float(gray.mean())

    # Central facial oval mask (cheeks, eyes, nose, mouth — excludes background corners)
    oval_mask = np.zeros((ch, cw), dtype=np.uint8)
    cx, cy = cw // 2, int(ch * 0.52)
    ax, ay = max(1, int(cw * 0.34)), max(1, int(ch * 0.38))
    cv2.ellipse(oval_mask, (cx, cy), (ax, ay), 0, 0, 360, 255, -1)

    inner_pixels = gray[oval_mask > 0]
    if inner_pixels.size == 0:
        inner_pixels = gray.reshape(-1)
    inner_luma = float(inner_pixels.mean())
    glare_ratio = float(np.count_nonzero(inner_pixels >= glare_pixel_threshold)) / float(
        max(1, inner_pixels.size)
    )

    # Outer context ring: expanded 35% margin around bbox minus the inner facial oval
    pad_x = int((x2 - x1) * 0.35)
    pad_y = int((y2 - y1) * 0.35)
    ox1 = max(0, x1 - pad_x)
    oy1 = max(0, y1 - pad_y)
    ox2 = min(w_img, x2 + pad_x)
    oy2 = min(h_img, y2 + pad_y)
    ext_crop = image[oy1:oy2, ox1:ox2]
    ext_gray = (
        cv2.cvtColor(ext_crop, cv2.COLOR_BGR2GRAY)
        if ext_crop.ndim == 3
        else ext_crop
    )
    ext_mask = np.ones(ext_gray.shape[:2], dtype=np.uint8) * 255
    # Punch out the inner face region inside extended coordinates
    rel_cx = (x1 - ox1) + cx
    rel_cy = (y1 - oy1) + cy
    cv2.ellipse(
        ext_mask,
        (rel_cx, rel_cy),
        (max(1, int(cw * 0.42)), max(1, int(ch * 0.45))),
        0,
        0,
        360,
        0,
        -1,
    )
    outer_pixels = ext_gray[ext_mask > 0]
    outer_luma = float(outer_pixels.mean()) if outer_pixels.size > 0 else mean_bbox

    return mean_bbox, inner_luma, outer_luma, glare_ratio


def assess_face_quality(
    image: np.ndarray,
    face: DetectedFace,
    num_faces_in_frame: int = 1,
    config: Optional[FaceQualityConfig] = None,
    require_single_face: bool = True,
    allow_pose_variation: bool = False,
) -> FaceQualityReport:
    """Đánh giá chất lượng khuôn mặt kết hợp chẩn đoán ánh sáng theo vùng (ROI-aware)."""
    cfg = config or FaceQualityConfig()
    reasons: List[str] = []

    if num_faces_in_frame == 0:
        return FaceQualityReport(
            is_valid=False,
            num_faces=0,
            reasons=["no_face"],
        )

    if require_single_face and num_faces_in_frame > 1:
        reasons.append("multiple_faces")

    h_img, w_img = image.shape[:2]
    x1 = max(0, min(int(face.bbox[0]), w_img - 1))
    y1 = max(0, min(int(face.bbox[1]), h_img - 1))
    x2 = max(x1 + 1, min(int(face.bbox[2]), w_img))
    y2 = max(y1 + 1, min(int(face.bbox[3]), h_img))

    face_w = int(x2 - x1)
    face_h = int(y2 - y1)

    if face.det_score < (cfg.min_det_score * (0.75 if allow_pose_variation else 1.0)):
        reasons.append("low_det_score")

    if face_w < cfg.min_face_size or face_h < cfg.min_face_size:
        reasons.append("face_too_small")

    raw_crop = image[y1:y2, x1:x2]
    if raw_crop.size > 0:
        raw_gray = np.asarray(
            cv2.cvtColor(raw_crop, cv2.COLOR_BGR2GRAY) if raw_crop.ndim == 3 else raw_crop,
            dtype=np.uint8,
        )
        lap_raw = np.asarray(cv2.Laplacian(raw_gray, cv2.CV_64F), dtype=np.float64)
        blur_raw = float(lap_raw.var())
    else:
        blur_raw = 0.0

    if face.aligned_face is not None and face.aligned_face.size > 0:
        aligned_gray = np.asarray(
            cv2.cvtColor(face.aligned_face, cv2.COLOR_BGR2GRAY)
            if face.aligned_face.ndim == 3
            else face.aligned_face,
            dtype=np.uint8,
        )
        lap_aligned = np.asarray(cv2.Laplacian(aligned_gray, cv2.CV_64F), dtype=np.float64)
        blur_aligned = float(lap_aligned.var())
    else:
        blur_aligned = 0.0

    blur_score = max(blur_raw, blur_aligned)

    mean_bbox, inner_luma, outer_luma, glare_ratio = measure_roi_lighting(
        image, face.bbox, glare_pixel_threshold=cfg.glare_pixel_threshold
    )
    if raw_crop.size == 0 and face.aligned_face is not None and face.aligned_face.size > 0:
        mean_bbox = inner_luma = outer_luma = float(aligned_gray.mean())

    # Slightly relax Laplacian threshold in low light where contrast before CLAHE is naturally compressed
    effective_min_blur = cfg.min_blur_score * (0.65 if inner_luma < cfg.low_light_trigger else 1.0)
    if blur_score < effective_min_blur:
        reasons.append("too_blurry")

    lighting_condition = "normal"
    needs_enhancement = False
    backlight_delta = outer_luma - inner_luma

    if inner_luma < cfg.min_brightness:
        lighting_condition = "extreme_dark"
        reasons.append("too_dark")
    elif inner_luma > cfg.max_brightness or glare_ratio > cfg.max_glare_ratio:
        lighting_condition = "extreme_glare"
        reasons.append("too_bright")
    else:
        if backlight_delta >= cfg.backlight_diff_trigger and inner_luma < 115.0:
            lighting_condition = "backlit"
            needs_enhancement = True
        elif inner_luma < cfg.low_light_trigger:
            lighting_condition = "low_light"
            needs_enhancement = True
        elif glare_ratio >= cfg.glare_ratio_trigger or inner_luma > 198.0:
            lighting_condition = "harsh_glare"
            needs_enhancement = True

    yaw_ratio, pitch_ratio = estimate_pose_ratios(face.kps)
    pose_scale = 2.5 if allow_pose_variation else 1.0
    max_yaw = cfg.max_yaw_ratio * pose_scale
    max_pitch = cfg.max_pitch_ratio * pose_scale

    if yaw_ratio > max_yaw or pitch_ratio > max_pitch:
        reasons.append("extreme_pose")

    return FaceQualityReport(
        is_valid=(len(reasons) == 0),
        num_faces=num_faces_in_frame,
        det_score=float(face.det_score),
        face_width=face_w,
        face_height=face_h,
        blur_score=blur_score,
        brightness=mean_bbox,
        inner_brightness=round(inner_luma, 2),
        outer_brightness=round(outer_luma, 2),
        glare_ratio=round(glare_ratio, 4),
        lighting_condition=lighting_condition,
        needs_enhancement=needs_enhancement,
        yaw_ratio=yaw_ratio,
        pitch_ratio=pitch_ratio,
        reasons=reasons,
    )
