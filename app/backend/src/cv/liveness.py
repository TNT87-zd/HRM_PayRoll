"""Face anti-spoofing (passive MiniFASNet ONNX + temporal/landmark liveness checks)."""
from __future__ import annotations

from dataclasses import dataclass, field
import math
from pathlib import Path
from typing import Iterable, List, Optional, Sequence, Tuple

import cv2
import numpy as np

try:
    import onnxruntime as ort
except ImportError:  # pragma: no cover
    ort = None  # type: ignore[assignment]


DEFAULT_LIVENESS_SPECS: Tuple[Tuple[str, float], ...] = (
    ("MiniFASNetV2.onnx", 2.7),
    ("MiniFASNetV1SE.onnx", 4.0),
)


@dataclass
class LivenessConfig:
    """Configuration for passive ONNX and temporal/active anti-spoofing."""

    enabled: bool = True
    threshold: float = 0.70
    min_temporal_diff: float = 0.40
    min_pose_delta_deg: float = 3.0
    min_ear_delta: float = 0.04


@dataclass
class LivenessReport:
    """Result of evaluating whether a face capture represents a live person."""

    enabled: bool
    passed: bool
    score: Optional[float] = None
    passive_score: Optional[float] = None
    temporal_diff: Optional[float] = None
    active_passed: Optional[bool] = None
    reason: str = ""
    models: List[str] = field(default_factory=list)


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits, axis=1, keepdims=True)
    exp = np.exp(shifted)
    return exp / np.sum(exp, axis=1, keepdims=True)


def _crop_face_scaled(
    image: np.ndarray,
    bbox_xyxy: Sequence[float],
    scale: float,
    out_w: int,
    out_h: int,
) -> np.ndarray:
    """Expand face bbox by `scale` clipped to frame bounds and resize to model input."""
    src_h, src_w = image.shape[:2]
    x1, y1, x2, y2 = [float(v) for v in bbox_xyxy[:4]]
    box_w = max(1.0, x2 - x1)
    box_h = max(1.0, y2 - y1)

    bounded_scale = min((src_h - 1) / box_h, (src_w - 1) / box_w, float(scale))
    bounded_scale = max(1.0, bounded_scale)
    new_w = box_w * bounded_scale
    new_h = box_h * bounded_scale

    cx = x1 + box_w / 2.0
    cy = y1 + box_h / 2.0

    crop_x1 = max(0, int(cx - new_w / 2.0))
    crop_y1 = max(0, int(cy - new_h / 2.0))
    crop_x2 = min(src_w - 1, int(cx + new_w / 2.0))
    crop_y2 = min(src_h - 1, int(cy + new_h / 2.0))

    crop = image[crop_y1 : crop_y2 + 1, crop_x1 : crop_x2 + 1]
    if crop.size == 0:
        crop = image
    return cv2.resize(crop, (int(out_w), int(out_h)))


class MiniFASNetOnnxModel:
    """Single MiniFASNet ONNX anti-spoofing classifier (class index 1 = real face)."""

    def __init__(
        self,
        model_path: Path,
        scale: float,
        providers: Optional[Sequence[str]] = None,
    ) -> None:
        if ort is None:  # pragma: no cover
            raise ImportError("onnxruntime is required for MiniFASNetOnnxModel")
        self.model_path = Path(model_path)
        self.scale = float(scale)
        self.session = ort.InferenceSession(
            str(self.model_path),
            providers=list(providers) if providers else ["CPUExecutionProvider"],
        )
        input_cfg = self.session.get_inputs()[0]
        self.input_name = input_cfg.name
        shape = input_cfg.shape
        self.input_h = int(shape[2]) if len(shape) == 4 and isinstance(shape[2], int) else 80
        self.input_w = int(shape[3]) if len(shape) == 4 and isinstance(shape[3], int) else 80
        self.output_name = self.session.get_outputs()[0].name

    def predict_real_prob(self, image_bgr: np.ndarray, bbox_xyxy: Sequence[float]) -> float:
        """Return probability [0..1] that the face region belongs to a live human."""
        crop = _crop_face_scaled(image_bgr, bbox_xyxy, self.scale, self.input_w, self.input_h)
        tensor = np.expand_dims(np.transpose(crop.astype(np.float32), (2, 0, 1)), axis=0)
        logits = self.session.run([self.output_name], {self.input_name: tensor})[0]
        probs = _softmax(np.asarray(logits, dtype=np.float32))
        if probs.shape[1] < 2:
            raise ValueError(f"Unexpected MiniFASNet output shape: {probs.shape}")
        return float(probs[0, 1])


class PassiveLivenessDetector:
    """Ensemble passive ONNX liveness detector (MiniFASNetV2 + MiniFASNetV1SE)."""

    def __init__(
        self,
        models: Sequence[MiniFASNetOnnxModel],
        threshold: float = 0.70,
    ) -> None:
        if not models:
            raise ValueError("At least one MiniFASNet ONNX model is required")
        self.models = list(models)
        self.threshold = float(threshold)
        self.model_names = [m.model_path.name for m in self.models]

    @classmethod
    def from_dir(
        cls,
        liveness_dir: Path,
        threshold: float = 0.70,
        providers: Optional[Sequence[str]] = None,
    ) -> Optional["PassiveLivenessDetector"]:
        """Load available MiniFASNet ONNX models from `liveness_dir`, or return None."""
        directory = Path(liveness_dir)
        if not directory.is_dir() or ort is None:
            return None
        loaded: List[MiniFASNetOnnxModel] = []
        for filename, scale in DEFAULT_LIVENESS_SPECS:
            candidate = directory / filename
            if candidate.is_file():
                loaded.append(MiniFASNetOnnxModel(candidate, scale=scale, providers=providers))
        if not loaded:
            return None
        return cls(loaded, threshold=threshold)

    def predict_score(self, image_bgr: np.ndarray, bbox_xyxy: Sequence[float]) -> float:
        scores = [m.predict_real_prob(image_bgr, bbox_xyxy) for m in self.models]
        return float(sum(scores) / len(scores))

    def evaluate(
        self,
        image_bgr: np.ndarray,
        bbox_xyxy: Sequence[float],
        threshold: Optional[float] = None,
    ) -> LivenessReport:
        cutoff = float(self.threshold if threshold is None else threshold)
        score = self.predict_score(image_bgr, bbox_xyxy)
        passed = score >= cutoff
        return LivenessReport(
            enabled=True,
            passed=passed,
            score=round(score, 4),
            passive_score=round(score, 4),
            reason="ok" if passed else "spoof",
            models=list(self.model_names),
        )


def check_temporal_liveness(
    images_bgr: Sequence[np.ndarray],
    min_mean_abs_diff: float = 0.40,
) -> Tuple[bool, Optional[float]]:
    """Reject identical/frozen still-frame replay bursts across consecutive frames."""
    if len(images_bgr) < 2:
        return True, None
    diffs: List[float] = []
    for prev, curr in zip(images_bgr, images_bgr[1:]):
        if prev.shape != curr.shape:
            curr_resized = cv2.resize(curr, (prev.shape[1], prev.shape[0]))
        else:
            curr_resized = curr
        diff = float(np.mean(np.abs(prev.astype(np.float32) - curr_resized.astype(np.float32))))
        diffs.append(diff)
    avg_diff = float(sum(diffs) / len(diffs))
    return avg_diff >= float(min_mean_abs_diff), round(avg_diff, 4)


def eye_aspect_ratio(eye_points: Sequence[Tuple[float, float]]) -> float:
    """Compute Eye Aspect Ratio (EAR) from 6 2D eye landmarks."""
    if len(eye_points) != 6:
        raise ValueError("eye_aspect_ratio requires 6 landmark points")
    p1, p2, p3, p4, p5, p6 = [np.asarray(pt, dtype=np.float64) for pt in eye_points]
    v1 = float(np.linalg.norm(p2 - p6))
    v2 = float(np.linalg.norm(p3 - p5))
    horiz = float(np.linalg.norm(p1 - p4))
    if horiz <= 1e-6:
        return 0.0
    return (v1 + v2) / (2.0 * horiz)


def check_active_pose_motion(
    poses: Iterable[object],
    min_delta_deg: float = 3.0,
) -> Tuple[bool, float]:
    """Verify subtle 3D head movement (yaw/pitch variation) across a frame burst."""
    pose_list = list(poses)
    if len(pose_list) < 2:
        return True, 0.0
    yaws = [float(getattr(p, "yaw", 0.0)) for p in pose_list]
    pitches = [float(getattr(p, "pitch", 0.0)) for p in pose_list]
    max_span = max(max(yaws) - min(yaws), max(pitches) - min(pitches))
    return max_span >= float(min_delta_deg), round(float(max_span), 4)
