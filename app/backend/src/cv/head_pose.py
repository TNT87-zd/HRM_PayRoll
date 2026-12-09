"""Independent server-side head pose & facial expression metrics using the shared landmark model."""
from dataclasses import dataclass
import math
from pathlib import Path
import threading
import cv2
import numpy as np


@dataclass
class Pose:
    yaw: float
    pitch: float
    roll: float
    ear: float | None = None
    smile_ratio: float | None = None


def angles_from_matrix(matrix):
    rotation = np.asarray(matrix, dtype=float).reshape(4, 4)[:3, :3]
    u, _, vt = np.linalg.svd(rotation)
    rotation = u @ vt
    if np.linalg.det(rotation) < 0:
        u[:, -1] *= -1
        rotation = u @ vt
    yaw = math.degrees(math.atan2(-rotation[2, 0], math.hypot(rotation[0, 0], rotation[1, 0])))
    pitch = math.degrees(math.atan2(rotation[2, 1], rotation[2, 2]))
    roll = math.degrees(math.atan2(rotation[1, 0], rotation[0, 0]))
    return Pose(yaw=yaw, pitch=pitch, roll=roll)


def relative_pose(pose, baseline):
    return Pose(**{key: getattr(pose, key) - baseline.get(key, 0) for key in ("yaw", "pitch", "roll")})


def classify_pose(pose):
    """Subject-relative directions for unmirrored MediaPipe input."""
    if abs(pose.roll) > 12:
        return None
    if abs(pose.yaw) <= 10 and abs(pose.pitch) <= 10:
        return "front"
    if abs(pose.pitch) <= 12 and 15 <= abs(pose.yaw) <= 32:
        return "left" if pose.yaw > 0 else "right"
    if abs(pose.yaw) <= 12 and 10 <= abs(pose.pitch) <= 22:
        return "down" if pose.pitch > 0 else "up"
    return None


def _landmark_ear_and_smile(points) -> tuple[float | None, float | None]:
    """Extract average Eye Aspect Ratio (EAR) and mouth-width smile ratio from 478 MediaPipe landmarks."""
    if len(points) < 390:
        return None, None

    def _pt(idx: int) -> np.ndarray:
        p = points[idx]
        return np.array([float(p.x), float(p.y)], dtype=np.float64)

    def _ear(idxs) -> float:
        p1, p2, p3, p4, p5, p6 = [_pt(i) for i in idxs]
        horiz = float(np.linalg.norm(p1 - p4))
        if horiz <= 1e-6:
            return 0.0
        return (float(np.linalg.norm(p2 - p6)) + float(np.linalg.norm(p3 - p5))) / (2.0 * horiz)

    ear_l = _ear((33, 160, 158, 133, 153, 144))
    ear_r = _ear((362, 385, 387, 263, 373, 380))
    avg_ear = round(0.5 * (ear_l + ear_r), 4)

    eye_span = float(np.linalg.norm(_pt(33) - _pt(263)))
    mouth_span = float(np.linalg.norm(_pt(61) - _pt(291)))
    smile = round(mouth_span / max(eye_span, 1e-5), 4)
    return avg_ear, smile


class PoseEstimator:
    def __init__(self, model_path):
        self.model_path = Path(model_path)
        self.landmarker = None
        self.lock = threading.RLock()

    def startup(self):
        if not self.model_path.is_file():
            raise RuntimeError("Thiếu model hướng mặt. Chạy scripts/setup_face_assets.py")
        import mediapipe as mp
        from mediapipe.tasks.python import BaseOptions
        from mediapipe.tasks.python.vision import FaceLandmarker, FaceLandmarkerOptions, RunningMode

        self.mp = mp
        self.landmarker = FaceLandmarker.create_from_options(
            FaceLandmarkerOptions(
                base_options=BaseOptions(
                    model_asset_path=str(self.model_path), delegate=BaseOptions.Delegate.CPU
                ),
                running_mode=RunningMode.IMAGE,
                num_faces=3,
                output_facial_transformation_matrixes=True,
                min_face_detection_confidence=0.55,
                min_face_presence_confidence=0.55,
            )
        )

    def analyze(self, image, *, target_bbox=None):
        with self.lock:
            if self.landmarker is None:
                self.startup()
            rgb = np.ascontiguousarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
            result = self.landmarker.detect(
                self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb)
            )
            num_detected = len(result.face_landmarks)
            if num_detected == 0:
                raise ValueError("no_face")

            selected_idx = 0
            if target_bbox is not None and len(target_bbox) >= 4:
                if num_detected > 1:
                    h_img, w_img = image.shape[:2]
                    tx = 0.5 * (float(target_bbox[0]) + float(target_bbox[2])) / max(1.0, float(w_img))
                    ty = 0.5 * (float(target_bbox[1]) + float(target_bbox[3])) / max(1.0, float(h_img))
                    best_dist = float("inf")
                    for idx, lm in enumerate(result.face_landmarks):
                        cx = sum(float(p.x) for p in lm) / max(1, len(lm))
                        cy = sum(float(p.y) for p in lm) / max(1, len(lm))
                        dist = math.hypot(cx - tx, cy - ty)
                        if dist < best_dist:
                            best_dist = dist
                            selected_idx = idx
            elif num_detected != 1:
                raise ValueError("multiple_faces")

            points = result.face_landmarks[selected_idx]
            if any(p.x < 0.005 or p.x > 0.995 or p.y < 0.005 or p.y > 0.995 for p in points):
                raise ValueError("face_clipped")
            pose = angles_from_matrix(result.facial_transformation_matrixes[selected_idx])
            pose.ear, pose.smile_ratio = _landmark_ear_and_smile(points)
            return pose

    def close(self):
        if self.landmarker is not None:
            self.landmarker.close()
            self.landmarker = None
