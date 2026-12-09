"""Public facade for face detection, Primary Subject Lock, adaptive lighting, enrollment and matching."""

from __future__ import annotations

import math
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple, Union

import cv2
import numpy as np

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "cv"

from .alignment import ARCFACE_SRC_KPS, align_face_5p, estimate_pose_ratios
from .matching import cosine_similarity, l2_normalize, match
from .model_store import ModelStore
from .onnx_backend import ArcFaceOnnxRecognizer, SCRFDOnnxDetector, ort, _ORT_IMPORT_ERROR
from .preprocessing import adaptive_illumination_normalize, boost_dark_frame_for_detection
from .quality import assess_face_quality
from .types import DetectedFace, EnrollmentResult, FaceQualityConfig, FaceQualityReport, MatchResult

_PROJECT_ROOT = Path(__file__).resolve().parents[4]


def select_primary_face(
    det: np.ndarray,
    image_shape: Tuple[int, int],
    *,
    dominance_area_ratio: float = 1.65,
    min_relevant_area_ratio: float = 0.14,
    center_zone_radius: float = 0.44,
) -> Tuple[int, int, List[List[float]]]:
    """Select the primary foreground subject among 1..N detected faces at a Kiosk.

    Returns `(primary_idx, num_competing_faces, secondary_bboxes)`:
    - Computes priority $P_i = A_i \\cdot \\exp(-1.1 \\cdot d_i^2)$ where $A_i$ is bbox area
      and $d_i$ is normalized distance from the Kiosk reticle center `(0.5*W, 0.48*H)`.
    - Automatically locks onto a single primary person (`num_competing_faces = 1`) when:
        1. Their face area dominates the runner-up by `>= dominance_area_ratio` (e.g. person
           standing in front while 1-2 colleagues queue behind), OR
        2. Only the primary face is inside the central reticle zone (`d <= center_zone_radius`)
           and has `>= 1.10x` the area of peripheral faces.
    - Reports contention (`num_competing_faces >= 2`) ONLY when 2-3 people stand at comparable
      distance competing for the central zone, preventing mis-attribution and piggyback spoofing.
    """
    num_faces = int(det.shape[0])
    if num_faces == 0:
        return -1, 0, []
    if num_faces == 1:
        return 0, 1, []

    h_img, w_img = max(1, int(image_shape[0])), max(1, int(image_shape[1]))
    areas = np.maximum(1.0, (det[:, 2] - det[:, 0]) * (det[:, 3] - det[:, 1]))
    max_area = float(np.max(areas))

    cx = 0.5 * (det[:, 0] + det[:, 2])
    cy = 0.5 * (det[:, 1] + det[:, 3])
    dx = (cx - 0.50 * w_img) / (0.50 * w_img)
    dy = (cy - 0.48 * h_img) / (0.50 * h_img)
    dist_sq = dx * dx + dy * dy
    dist = np.sqrt(dist_sq)

    priorities = areas * np.exp(-1.1 * dist_sq)
    relevant_indices = [
        i for i in range(num_faces) if float(areas[i]) >= max_area * float(min_relevant_area_ratio)
    ]
    if not relevant_indices:
        relevant_indices = [int(np.argmax(priorities))]

    ranked = sorted(relevant_indices, key=lambda idx: float(priorities[idx]), reverse=True)
    primary_idx = ranked[0]
    secondary_bboxes = [
        [float(v) for v in det[i, :4]] for i in range(num_faces) if i != primary_idx
    ]

    if len(ranked) == 1:
        return primary_idx, 1, secondary_bboxes

    runner_idx = ranked[1]
    area_ratio = float(areas[primary_idx]) / max(float(areas[runner_idx]), 1.0)
    primary_centered = float(dist[primary_idx]) <= center_zone_radius
    runner_centered = float(dist[runner_idx]) <= center_zone_radius

    if area_ratio >= float(dominance_area_ratio):
        return primary_idx, 1, secondary_bboxes
    if primary_centered and not runner_centered and area_ratio >= 1.10:
        return primary_idx, 1, secondary_bboxes

    competing = [
        i
        for i in ranked
        if float(areas[i]) >= float(areas[primary_idx]) / float(dominance_area_ratio)
        and (float(dist[i]) <= center_zone_radius or not primary_centered)
    ]
    return primary_idx, max(2, len(competing)), secondary_bboxes


class FaceEngine:
    """Wrapper thống nhất cho pipeline InsightFace (SCRFD + ArcFace) chạy ONNX Runtime."""

    KNOWN_PACK_FILES = ModelStore.KNOWN_PACK_FILES

    def __init__(
        self,
        model_pack: str = "buffalo_l",
        model_root: Optional[Union[str, Path]] = None,
        det_model_path: Optional[Union[str, Path]] = None,
        rec_model_path: Optional[Union[str, Path]] = None,
        det_size: Tuple[int, int] = (640, 640),
        det_thresh: float = 0.50,
        nms_thresh: float = 0.40,
        providers: Optional[Sequence[str]] = None,
        intra_op_num_threads: int = 4,
        quality_config: Optional[FaceQualityConfig] = None,
        auto_download: bool = True,
    ) -> None:
        if ort is None:  # pragma: no cover
            raise ImportError(
                "Chưa cài đặt `onnxruntime`. Vui lòng chạy: pip install onnxruntime opencv-python numpy"
            ) from _ORT_IMPORT_ERROR

        self.model_pack = model_pack
        if model_root is not None:
            self.model_root = Path(model_root).expanduser()
        elif "INSIGHTFACE_ROOT" in os.environ:
            self.model_root = Path(os.environ["INSIGHTFACE_ROOT"]).expanduser()
        else:
            project_model_root = _PROJECT_ROOT / "models" / "insightface"
            home_model_root = Path.home() / ".insightface"
            if (home_model_root / "models" / model_pack).is_dir() and not (
                project_model_root / "models" / model_pack
            ).is_dir():
                self.model_root = home_model_root
            else:
                self.model_root = project_model_root
        self.det_size = det_size
        self.det_thresh = det_thresh
        self.nms_thresh = nms_thresh
        self.quality_config = quality_config or FaceQualityConfig(
            min_det_score=max(0.50, det_thresh)
        )

        available = ort.get_available_providers()
        if providers is None:
            preferred = ["CUDAExecutionProvider", "CoreMLExecutionProvider", "CPUExecutionProvider"]
            resolved_providers = [p for p in preferred if p in available] or ["CPUExecutionProvider"]
        else:
            resolved_providers = [p for p in providers if p in available] or ["CPUExecutionProvider"]
        self.providers: List[str] = resolved_providers

        self.session_options = ort.SessionOptions()
        self.session_options.graph_optimization_level = (
            ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        )
        if intra_op_num_threads > 0:
            self.session_options.intra_op_num_threads = int(intra_op_num_threads)

        det_path, rec_path = ModelStore(
            model_pack=self.model_pack,
            model_root=self.model_root,
            providers=self.providers,
            det_size=self.det_size,
            det_thresh=self.det_thresh,
        ).resolve_paths(
            det_model_path=det_model_path,
            rec_model_path=rec_model_path,
            auto_download=auto_download,
        )
        self.det_model_path = det_path
        self.rec_model_path = rec_path

        self.detector = SCRFDOnnxDetector(
            model_path=det_path,
            input_size=det_size,
            det_thresh=det_thresh,
            nms_thresh=nms_thresh,
            providers=self.providers,
            session_options=self.session_options,
        )
        self.recognizer = ArcFaceOnnxRecognizer(
            model_path=rec_path,
            input_size=(112, 112),
            providers=self.providers,
            session_options=self.session_options,
        )

    @staticmethod
    def read_image(image_or_path: Union[str, Path, np.ndarray]) -> np.ndarray:
        """Đọc ảnh từ đường dẫn hoặc kiểm tra mảng numpy BGR đầu vào."""
        if isinstance(image_or_path, (str, Path)):
            img = cv2.imread(str(image_or_path))
            if img is None:
                raise ValueError(f"Không thể đọc file ảnh: {image_or_path}")
            return np.asarray(img, dtype=np.uint8)
        if isinstance(image_or_path, np.ndarray):
            if image_or_path.ndim != 3 or image_or_path.shape[2] != 3:
                raise ValueError(
                    f"Ảnh numpy phải có dạng (H, W, 3) BGR, nhận được {image_or_path.shape}"
                )
            return image_or_path
        raise TypeError(f"Kiểu dữ liệu ảnh không được hỗ trợ: {type(image_or_path)}")

    def detect(
        self,
        image_or_path: Union[str, Path, np.ndarray],
        max_num: int = 0,
        extract_embedding: bool = False,
        check_quality: bool = True,
        allow_pose_variation: bool = False,
        adaptive_lighting: bool = True,
    ) -> List[DetectedFace]:
        """Phát hiện toàn bộ khuôn mặt trong khung hình, căn chỉnh 112x112 và tùy chọn trích vector."""
        image = self.read_image(image_or_path)
        det, kpss = self.detector.detect(image, max_num=max_num)
        if int(det.shape[0]) == 0 and adaptive_lighting:
            boosted, was_dark = boost_dark_frame_for_detection(image)
            if was_dark:
                det, kpss = self.detector.detect(boosted, det_thresh=min(self.det_thresh, 0.42), max_num=max_num)
        num_faces = int(det.shape[0])

        faces: List[DetectedFace] = []
        rec_inputs: List[np.ndarray] = []

        for i in range(num_faces):
            bbox = det[i, :4].copy()
            score = float(det[i, 4])
            kps = kpss[i].copy()
            aligned = align_face_5p(image, kps, image_size=112)

            face_obj = DetectedFace(
                bbox=bbox,
                det_score=score,
                kps=kps,
                aligned_face=aligned,
            )
            if check_quality:
                face_obj.quality = assess_face_quality(
                    image=image,
                    face=face_obj,
                    num_faces_in_frame=num_faces,
                    config=self.quality_config,
                    require_single_face=False,
                    allow_pose_variation=allow_pose_variation,
                )
            rec_face = aligned
            if adaptive_lighting and face_obj.quality and face_obj.quality.needs_enhancement:
                rec_face, adjusted, _ = adaptive_illumination_normalize(
                    aligned,
                    lighting_condition=face_obj.quality.lighting_condition,
                    inner_luma=face_obj.quality.inner_brightness,
                )
                face_obj.lighting_adjusted = adjusted
            faces.append(face_obj)
            rec_inputs.append(rec_face)

        if extract_embedding and rec_inputs:
            embeddings = self.recognizer.get_embeddings_batch(rec_inputs)
            for face_obj, emb in zip(faces, embeddings):
                face_obj.embedding = emb

        return faces

    def extract_single_face(
        self,
        image_or_path: Union[str, Path, np.ndarray],
        require_single_face: bool = True,
        check_quality: bool = True,
        allow_pose_variation: bool = False,
        min_secondary_face_area_ratio: float = 0.25,
        adaptive_lighting: bool = True,
        extract_embedding: bool = True,
    ) -> Tuple[Optional[DetectedFace], FaceQualityReport]:
        """Phát hiện khuôn mặt chính bằng Primary Subject Lock, khôi phục ánh sáng thích ứng cho nhánh ArcFace."""
        image = self.read_image(image_or_path)
        det_thresh = min(self.det_thresh, 0.45) if allow_pose_variation else self.det_thresh
        det, kpss = self.detector.detect(image, det_thresh=det_thresh, max_num=0)
        if int(det.shape[0]) == 0 and adaptive_lighting:
            boosted, was_dark = boost_dark_frame_for_detection(image)
            if was_dark:
                det, kpss = self.detector.detect(
                    boosted, det_thresh=min(det_thresh, 0.42), max_num=0
                )
        num_faces = int(det.shape[0])

        if num_faces == 0:
            report = FaceQualityReport(
                is_valid=False,
                num_faces=0,
                reasons=["no_face"],
            )
            return None, report

        if float(min_secondary_face_area_ratio) <= 0.0:
            # Strict single-face mode used during Enrollment so no background face can contaminate a session
            areas = (det[:, 2] - det[:, 0]) * (det[:, 3] - det[:, 1])
            best_idx = int(np.argmax(areas))
            num_foreground_faces = num_faces
            secondary_bboxes = [
                [float(v) for v in det[i, :4]] for i in range(num_faces) if i != best_idx
            ]
        else:
            best_idx, num_foreground_faces, secondary_bboxes = select_primary_face(
                det,
                image.shape[:2],
                dominance_area_ratio=1.65,
                min_relevant_area_ratio=min(0.25, float(min_secondary_face_area_ratio)),
            )

        bbox = det[best_idx, :4].copy()
        score = float(det[best_idx, 4])
        kps = kpss[best_idx].copy()
        aligned = align_face_5p(image, kps, image_size=112)

        face_obj = DetectedFace(
            bbox=bbox,
            det_score=score,
            kps=kps,
            aligned_face=aligned,
            secondary_bboxes=secondary_bboxes,
        )

        report = assess_face_quality(
            image=image,
            face=face_obj,
            num_faces_in_frame=num_foreground_faces,
            config=self.quality_config,
            require_single_face=require_single_face,
            allow_pose_variation=allow_pose_variation,
        )
        face_obj.quality = report

        if check_quality and not report.is_valid:
            return face_obj, report

        if extract_embedding:
            rec_input = aligned
            if adaptive_lighting and report.needs_enhancement:
                rec_input, adjusted, _ = adaptive_illumination_normalize(
                    aligned,
                    lighting_condition=report.lighting_condition,
                    inner_luma=report.inner_brightness,
                )
                face_obj.lighting_adjusted = adjusted
            face_obj.embedding = self.recognizer.get_embedding(rec_input)

        return face_obj, report

    def embed_aligned_face(
        self,
        face_obj: DetectedFace,
        *,
        adaptive_lighting: bool = True,
    ) -> np.ndarray:
        """Lazily extract 512-D embedding for an already-detected face (used in Gray-Zone burst promotion)."""
        if face_obj.embedding is not None:
            return face_obj.embedding
        if face_obj.aligned_face is None:
            raise ValueError("DetectedFace thiếu aligned_face để trích xuất embedding")
        rec_input = face_obj.aligned_face
        if adaptive_lighting and face_obj.quality and face_obj.quality.needs_enhancement:
            rec_input, adjusted, _ = adaptive_illumination_normalize(
                rec_input,
                lighting_condition=face_obj.quality.lighting_condition,
                inner_luma=face_obj.quality.inner_brightness,
            )
            face_obj.lighting_adjusted = adjusted
        face_obj.embedding = self.recognizer.get_embedding(rec_input)
        return face_obj.embedding

    def get_embedding(
        self,
        image_or_path: Union[str, Path, np.ndarray],
        require_single_face: bool = True,
        check_quality: bool = True,
        allow_pose_variation: bool = False,
    ) -> np.ndarray:
        face, report = self.extract_single_face(
            image_or_path=image_or_path,
            require_single_face=require_single_face,
            check_quality=check_quality,
            allow_pose_variation=allow_pose_variation,
        )
        if face is None or face.embedding is None:
            raise ValueError(
                f"Không thể trích xuất embedding hợp lệ. Lý do: {', '.join(report.reasons)}"
            )
        return face.embedding

    def enroll_from_images(
        self,
        images_or_dir: Union[str, Path, Sequence[Union[str, Path, np.ndarray]]],
        employee_id: Optional[str] = None,
        min_valid_images: int = 3,
        min_intra_similarity: float = 0.35,
        check_quality: bool = True,
    ) -> EnrollmentResult:
        from .enrollment import enroll_from_images

        return enroll_from_images(
            self,
            images_or_dir=images_or_dir,
            employee_id=employee_id,
            min_valid_images=min_valid_images,
            min_intra_similarity=min_intra_similarity,
            check_quality=check_quality,
        )

    @staticmethod
    def match(
        query_embedding: np.ndarray,
        gallery: Dict[str, np.ndarray],
        threshold: float = 0.55,
        min_margin: float = 0.08,
    ) -> MatchResult:
        return match(
            query_embedding=query_embedding,
            gallery=gallery,
            threshold=threshold,
            min_margin=min_margin,
        )

    def enroll_gallery_from_root(
        self,
        raw_root_or_emp_dir: Union[str, Path],
        min_valid_images: int = 3,
    ) -> Tuple[Dict[str, np.ndarray], List[EnrollmentResult]]:
        from .enrollment import enroll_gallery_from_root

        return enroll_gallery_from_root(
            self,
            raw_root_or_emp_dir=raw_root_or_emp_dir,
            min_valid_images=min_valid_images,
        )

    def run_webcam(
        self,
        gallery: Dict[str, np.ndarray],
        camera_id: int = 0,
        threshold: float = 0.55,
        min_margin: float = 0.08,
        mirror: bool = True,
        save_dir: Optional[Union[str, Path]] = None,
    ) -> None:  # pragma: no cover
        from .webcam import run_webcam

        return run_webcam(
            self,
            gallery=gallery,
            camera_id=camera_id,
            threshold=threshold,
            min_margin=min_margin,
            mirror=mirror,
            save_dir=save_dir,
        )


InsightFaceEngine = FaceEngine


def main() -> None:
    from .cli import main as cli_main
    cli_main()


if __name__ == "__main__":
    main()
