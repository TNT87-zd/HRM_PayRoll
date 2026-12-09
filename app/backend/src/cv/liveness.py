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
        fusion: str = "min",
    ) -> None:
        if not models:
            raise ValueError("At least one MiniFASNet ONNX model is required")
        if fusion not in {"min", "mean"}:
            raise ValueError(f"Unsupported liveness fusion: {fusion}")
        self.models = list(models)
        self.threshold = float(threshold)
        self.fusion = fusion
        self.model_names = [m.model_path.name for m in self.models]

    @classmethod
    def from_dir(
        cls,
        liveness_dir: Path,
        threshold: float = 0.70,
        providers: Optional[Sequence[str]] = None,
        fusion: str = "min",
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
        return cls(loaded, threshold=threshold, fusion=fusion)

    def predict_score(self, image_bgr: np.ndarray, bbox_xyxy: Sequence[float]) -> float:
        scores = [m.predict_real_prob(image_bgr, bbox_xyxy) for m in self.models]
        # Averaging lets one model's high score hide another's spoof verdict; a print/screen
        # attack that only fools one of the two crop scales must still fail the ensemble.
        if self.fusion == "min":
            return float(min(scores))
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


def _mean_abs_diff(prev: np.ndarray, curr: np.ndarray) -> float:
    return float(np.mean(np.abs(prev.astype(np.float32) - curr.astype(np.float32))))


def check_face_region_liveness(
    images_bgr: Sequence[np.ndarray],
    bboxes_xyxy: Sequence[Sequence[float]],
    min_face_diff: float = 0.30,
    min_face_ratio: float = 0.25,
) -> Tuple[bool, Optional[float], Optional[float]]:
    """Reject a burst whose face pixels are frozen while the rest of the frame moves.

    A whole-frame motion check passes as soon as anything moves, so a photo fixed in
    front of the lens clears it on background movement alone. Comparing the face region
    against overall frame motion keeps that bypass closed without needing an absolute
    motion threshold, which would depend on lighting and sensor noise.
    """
    if len(images_bgr) < 2 or len(bboxes_xyxy) < len(images_bgr):
        return True, None, None
    face_diffs: List[float] = []
    frame_diffs: List[float] = []
    for index, (prev, curr) in enumerate(zip(images_bgr, images_bgr[1:])):
        if prev.shape != curr.shape:
            curr = cv2.resize(curr, (prev.shape[1], prev.shape[0]))
        height, width = prev.shape[:2]
        boxes = [bboxes_xyxy[index], bboxes_xyxy[index + 1]]
        if any(box is None or len(box) < 4 for box in boxes):
            return True, None, None
        # Union of both boxes: the face must have moved somewhere inside this region.
        x1 = max(0, int(min(box[0] for box in boxes)))
        y1 = max(0, int(min(box[1] for box in boxes)))
        x2 = min(width, int(max(box[2] for box in boxes)) + 1)
        y2 = min(height, int(max(box[3] for box in boxes)) + 1)
        if x2 - x1 < 2 or y2 - y1 < 2:
            return True, None, None
        face_diffs.append(_mean_abs_diff(prev[y1:y2, x1:x2], curr[y1:y2, x1:x2]))
        frame_diffs.append(_mean_abs_diff(prev, curr))
    face_diff = sum(face_diffs) / len(face_diffs)
    frame_diff = sum(frame_diffs) / len(frame_diffs)
    frozen_face = face_diff < float(min_face_diff)
    motion_elsewhere = face_diff < float(min_face_ratio) * frame_diff
    return not (frozen_face or motion_elsewhere), round(face_diff, 4), round(frame_diff, 4)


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


CHALLENGE_INSTRUCTIONS_VN = {
    "turn_left": "Vui lòng quay nhẹ khuôn mặt sang TRÁI để xác thực người thật",
    "turn_right": "Vui lòng quay nhẹ khuôn mặt sang PHẢI để xác thực người thật",
    "blink": "Vui lòng NHÁY MẮT 1–2 lần để xác thực người thật",
    "smile": "Vui lòng MỈM CƯỜI nhẹ để xác thực người thật",
}

CHALLENGE_MOTIONS = tuple(CHALLENGE_INSTRUCTIONS_VN.keys())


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


def verify_challenge_motion(
    poses: Iterable[object],
    expected_motion: str,
) -> Tuple[bool, float]:
    """Verify that a live frame burst executed the exact server-issued random challenge action."""
    pose_list = list(poses)
    if len(pose_list) < 2:
        return False, 0.0

    yaws = [float(getattr(p, "yaw", 0.0)) for p in pose_list]
    ears = [float(e) for p in pose_list if (e := getattr(p, "ear", None)) is not None]
    smiles = [float(s) for p in pose_list if (s := getattr(p, "smile_ratio", None)) is not None]

    if expected_motion == "turn_left":
        # MediaPipe positive yaw = subject turned left
        delta = max(yaws) - yaws[0]
        peak = max(yaws)
        passed = (delta >= 8.5 or peak >= 12.0) and min(yaws) >= -14.0
        return passed, round(max(delta, peak), 4)

    if expected_motion == "turn_right":
        # MediaPipe negative yaw = subject turned right
        delta = yaws[0] - min(yaws)
        peak = -min(yaws)
        passed = (delta >= 8.5 or peak >= 12.0) and max(yaws) <= 14.0
        return passed, round(max(delta, peak), 4)

    if expected_motion == "blink":
        if len(ears) >= 2:
            ear_span = max(ears) - min(ears)
            passed = ear_span >= 0.055 or (min(ears) <= 0.19 and max(ears) >= 0.23)
            return passed, round(ear_span, 4)
        return False, 0.0

    if expected_motion == "smile":
        if len(smiles) >= 2:
            smile_span = max(smiles) - min(smiles)
            passed = smile_span >= 0.045 or max(smiles) >= 0.56
            return passed, round(max(smile_span, max(smiles)), 4)
        return False, 0.0

    return False, 0.0
