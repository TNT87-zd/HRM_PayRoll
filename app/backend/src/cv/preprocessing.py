"""Photometric preprocessing policies & split-branch adaptive illumination normalization."""
from __future__ import annotations

import math
from typing import Optional, Tuple

import cv2
import numpy as np

POLICIES = ("baseline", "gamma", "clahe", "white_balance", "sharpen", "denoise", "adaptive")


def enhance_face(image: np.ndarray, policy: str = "baseline") -> np.ndarray:
    if policy == "baseline":
        return image.copy()
    if policy == "gamma":
        brightness = float(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).mean())
        gamma = 0.85 if brightness < 90 else 1.15 if brightness > 180 else 1.0
        table = np.clip(255 * (np.arange(256) / 255) ** gamma, 0, 255).astype(np.uint8)
        return cv2.LUT(image, table)
    if policy == "clahe":
        lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
        lab[:, :, 0] = cv2.createCLAHE(clipLimit=1.5, tileGridSize=(4, 4)).apply(lab[:, :, 0])
        return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)
    if policy == "white_balance":
        values = image.astype(np.float32)
        means = values.mean(axis=(0, 1))
        scale = np.clip(means.mean() / np.maximum(means, 1), 0.85, 1.15)
        return np.clip(values * scale, 0, 255).astype(np.uint8)
    if policy == "sharpen":
        return cv2.addWeighted(image, 1.25, cv2.GaussianBlur(image, (3, 3), 0), -0.25, 0)
    if policy == "denoise":
        return cv2.bilateralFilter(image, 3, 15, 15)
    if policy == "adaptive":
        normalized, _, _ = adaptive_illumination_normalize(image, lighting_condition="auto")
        return normalized
    raise ValueError(f"Unknown preprocessing policy: {policy}")


def adaptive_illumination_normalize(
    aligned_bgr: np.ndarray,
    *,
    lighting_condition: str = "auto",
    inner_luma: Optional[float] = None,
) -> Tuple[np.ndarray, bool, str]:
    """Condition-triggered photometric recovery for ArcFace recognition ONLY.

    Leaves well-lit normal frames bit-for-bit untouched (`baseline`-compatible with
    existing enrolled templates). Activates only when `low_light`, `backlit`, or
    `harsh_glare` is detected, combining:
      1. Soft knee highlight roll-off on specular glare (> 205 L-channel),
      2. Adaptive Gamma lift/compression toward target luma 124,
      3. Gentle LAB L-channel CLAHE blended 75/25 (+ edge-preserving chroma denoise in very dark scenes).
    """
    if aligned_bgr is None or aligned_bgr.size == 0:
        return aligned_bgr, False, "empty"

    h, w = aligned_bgr.shape[:2]
    gray = cv2.cvtColor(aligned_bgr, cv2.COLOR_BGR2GRAY) if aligned_bgr.ndim == 3 else aligned_bgr

    # Measure inner oval of aligned 112x112 face if not supplied
    oval = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(oval, (w // 2, int(h * 0.54)), (max(1, int(w * 0.36)), max(1, int(h * 0.40))), 0, 0, 360, 255, -1)
    inner_px = gray[oval > 0]
    measured_inner = float(inner_px.mean()) if inner_px.size > 0 else float(gray.mean())
    luma = float(inner_luma) if inner_luma is not None and inner_luma > 0 else measured_inner
    glare_frac = float(np.count_nonzero(inner_px >= 245)) / float(max(1, inner_px.size))
    p90 = float(np.percentile(gray, 92))
    p25 = float(np.percentile(inner_px, 25)) if inner_px.size > 0 else luma

    cond = lighting_condition
    if cond == "auto":
        if p90 - p25 > 135 and luma < 110:
            cond = "backlit"
        elif luma < 68.0:
            cond = "low_light"
        elif glare_frac >= 0.07 or luma > 198.0:
            cond = "harsh_glare"
        else:
            cond = "normal"

    if cond == "normal":
        return aligned_bgr.copy(), False, "normal"

    work = aligned_bgr.copy()
    if luma < 38.0:
        # Suppress low-light sensor noise while keeping eye/nose edges sharp
        work = cv2.bilateralFilter(work, d=3, sigmaColor=18, sigmaSpace=18)

    lab = cv2.cvtColor(work, cv2.COLOR_BGR2LAB)
    l_chan = lab[:, :, 0].astype(np.float32)

    # 1. Soft knee highlight compression for glare & backlit background bleed
    if cond in {"harsh_glare", "backlit"} or glare_frac >= 0.04:
        knee = 200.0
        over = l_chan > knee
        if np.any(over):
            l_chan[over] = knee + 46.0 * np.tanh((l_chan[over] - knee) / 52.0)

    # 2. Adaptive Gamma toward target facial luminance (~124)
    target_luma = 124.0
    safe_luma = float(np.clip(luma, 14.0, 242.0))
    gamma = math.log(target_luma / 255.0) / math.log(safe_luma / 255.0)
    gamma = float(np.clip(gamma, 0.42, 1.35))
    l_gamma = 255.0 * np.power(np.clip(l_chan / 255.0, 0.0, 1.0), gamma)

    # 3. Gentle CLAHE on LAB L-channel blended with Gamma curve
    l_u8 = np.clip(l_gamma, 0.0, 255.0).astype(np.uint8)
    clip_limit = 2.2 if cond == "backlit" else 1.8
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=(4, 4))
    l_clahe = clahe.apply(l_u8).astype(np.float32)
    l_blended = np.clip(0.72 * l_clahe + 0.28 * l_gamma, 0.0, 255.0).astype(np.uint8)

    lab[:, :, 0] = l_blended
    restored = cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)
    return restored, True, cond


def boost_dark_frame_for_detection(image_bgr: np.ndarray) -> Tuple[np.ndarray, bool]:
    """Fast LUT gamma lift on full frame ONLY when global luminance is very dark (< 48),
    helping SCRFD detect faces in dim morning/night shifts without altering raw_image."""
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY) if image_bgr.ndim == 3 else image_bgr
    mean_val = float(gray.mean())
    if mean_val >= 48.0:
        return image_bgr, False
    gamma = float(np.clip(math.log(105.0 / 255.0) / math.log(max(mean_val, 10.0) / 255.0), 0.42, 0.80))
    lut = np.clip(255.0 * np.power(np.arange(256, dtype=np.float32) / 255.0, gamma), 0, 255).astype(np.uint8)
    return cv2.LUT(image_bgr, lut), True
