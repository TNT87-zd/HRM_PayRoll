"""Recognition against versioned, AES-256-GCM encrypted templates with Counter-backed RAM cache."""
from __future__ import annotations

import hashlib
import logging
import threading
from datetime import timezone
from typing import Dict, Optional

import numpy as np
from sqlalchemy import select

from clock import Clock, system_clock
from config import PROJECT_ROOT, Settings
from cv.liveness import PassiveLivenessDetector
from cv.matching import l2_normalize, match, validate_embeddings
from cv.occlusion import OcclusionConfig, check_mouth_region_occlusion
from database import bump_counter
from models import Counter, Employee, FaceTemplate, MigrationRecord
from services.biometric_crypto import (
    BiometricCryptoError,
    BiometricEncryptionService,
)
from services.geofence import GEOFENCE_RADIUS_M

logger = logging.getLogger("uvicorn.error")
FACE_RAW_DIR = PROJECT_ROOT / "data/face/raw"
EMPLOYEES_CSV = PROJECT_ROOT / "data/clean/employees.csv"
GALLERY_COUNTER_NAME = "face_gallery_version"


class FaceService:
    def __init__(
        self,
        settings: Optional[Settings] = None,
        session_factory=None,
        engine=None,
        liveness_detector=None,
        pose_estimator=None,
        face_parser=None,
        biometric_crypto: Optional[BiometricEncryptionService] = None,
        auto_load_liveness: bool = True,
        auto_load_parsing: bool = True,
        clock: Clock = system_clock,
    ):
        self.settings = settings or Settings()
        self.session_factory = session_factory
        self.clock = clock
        self.engine = engine
        self.liveness_detector = liveness_detector
        self.pose_estimator = pose_estimator
        self.face_parser = face_parser
        self.crypto = biometric_crypto or BiometricEncryptionService.from_settings(self.settings)
        self._auto_load_liveness = auto_load_liveness
        self._auto_load_parsing = auto_load_parsing
        self.gallery: Dict[str, np.ndarray] = {}
        self.names: Dict[str, str] = {}
        self.employee_branches: Dict[str, str] = {}
        self.template_ids: Dict[str, str] = {}
        self.gallery_version = "empty"
        self._cached_counter_version: Optional[int] = None
        self.db_load_count = 0
        self.error: Optional[str] = None
        self.lock = threading.RLock()

    @property
    def liveness_enabled(self) -> bool:
        return bool(self.settings.liveness_enabled and self.liveness_detector is not None)

    @property
    def liveness_degraded(self) -> bool:
        """Anti-spoofing is required by configuration but no detector could be loaded."""
        return bool(self.settings.liveness_enabled and self.liveness_detector is None)

    @property
    def liveness_models(self) -> list[str]:
        if not self.liveness_enabled:
            return []
        return list(getattr(self.liveness_detector, "model_names", ["custom"]))

    @property
    def execution_providers(self) -> list[str]:
        if self.engine is not None and hasattr(self.engine, "providers"):
            return list(self.engine.providers)
        return list(self.settings.onnx_providers or ["CPUExecutionProvider"])

    def startup(self, db=None):
        configured_providers = list(self.settings.onnx_providers) if self.settings.onnx_providers else None
        if self.engine is None:
            try:
                from cv.face_engine import FaceEngine
                self.engine = FaceEngine(
                    model_pack="buffalo_l",
                    auto_download=False,
                    providers=configured_providers,
                )
                self.error = None
            except Exception as exc:
                self.error = str(exc)
                logger.warning("FaceEngine chưa sẵn sàng: %s", exc)
        resolved_providers = getattr(self.engine, "providers", None) or configured_providers
        if self.liveness_detector is None and self._auto_load_liveness and self.settings.liveness_enabled:
            try:
                self.liveness_detector = PassiveLivenessDetector.from_dir(
                    self.settings.liveness_dir,
                    threshold=self.settings.liveness_threshold,
                    providers=resolved_providers,
                    fusion=self.settings.liveness_fusion,
                )
                if self.liveness_detector is None:
                    logger.error(
                        "Thiếu model liveness ONNX tại %s — kiosk sẽ từ chối mọi lượt quét",
                        self.settings.liveness_dir,
                    )
            except Exception as exc:
                logger.error("Không nạp được model liveness ONNX (kiosk sẽ từ chối quét): %s", exc)
        if self.face_parser is None and self._auto_load_parsing and self.settings.face_parsing_enabled:
            try:
                from cv.face_parsing import BiSeNetFaceParser
                self.face_parser = BiSeNetFaceParser.from_path(
                    self.settings.face_parsing_model,
                    providers=resolved_providers,
                )
            except Exception as exc:
                logger.warning("Không nạp được BiSeNet Face Parsing ONNX (dùng fallback occlusion): %s", exc)
        model_path = getattr(self.engine, "rec_model_path", None)
        if model_path:
            digest = hashlib.sha256()
            with open(model_path, "rb") as model_file:
                for block in iter(lambda: model_file.read(1024 * 1024), b""):
                    digest.update(block)
            self.settings.model_version = f"buffalo_l:{digest.hexdigest()[:16]}"
        if self.session_factory:
            self.load_gallery(db)

    @staticmethod
    def current_counter_version(db) -> int:
        val = db.scalar(select(Counter.value).where(Counter.name == GALLERY_COUNTER_NAME))
        return int(val or 0)

    def ensure_gallery_fresh(self, db=None) -> str:
        """Cheap version check against `Counter(face_gallery_version)`; reloads only on version miss."""
        if db is None:
            with self.session_factory() as own:
                return self.ensure_gallery_fresh(own)
        db_ver = self.current_counter_version(db)
        if self._cached_counter_version is not None and self._cached_counter_version == db_ver:
            return self.gallery_version
        with self.lock:
            db_ver_locked = self.current_counter_version(db)
            if self._cached_counter_version is not None and self._cached_counter_version == db_ver_locked:
                return self.gallery_version
            return self._load_gallery_locked(db, known_counter_version=db_ver_locked)

    def load_gallery(self, db=None) -> str:
        """Force reload gallery snapshot from DB (used on startup and inside write transactions)."""
        if db is None:
            with self.session_factory() as own:
                return self.load_gallery(own)
        with self.lock:
            return self._load_gallery_locked(db)

    def _load_gallery_locked(self, db, known_counter_version: Optional[int] = None) -> str:
        counter_ver = (
            known_counter_version
            if known_counter_version is not None
            else self.current_counter_version(db)
        )
        gallery: Dict[str, np.ndarray] = {}
        names: Dict[str, str] = {}
        branches: Dict[str, str] = {}
        template_ids: Dict[str, str] = {}
        employees = db.scalars(
            select(Employee)
            .where(Employee.employment_status == "active")
            .execution_options(populate_existing=True)
        ).all()
        for employee in employees:
            names[employee.employee_id] = employee.full_name
            branches[employee.employee_id] = employee.branch_id or ""
            template = (
                db.get(FaceTemplate, employee.active_template_id)
                if employee.active_template_id
                else None
            )
            if (
                not template
                or template.model_version != self.settings.model_version
                or template.preprocessing_version != self.settings.preprocessing_version
            ):
                continue
            # Fail-closed on BiometricCryptoError (wrong/missing key or tampered ciphertext).
            vectors = self.crypto.decrypt_vectors(
                template.vectors,
                vector_count=template.vector_count,
            )
            try:
                validate_embeddings(vectors, batch=True)
                gallery[employee.employee_id] = l2_normalize(vectors, axis=1)
                template_ids[employee.employee_id] = template.id
            except (ValueError, TypeError):
                logger.error("Bỏ qua template hỏng sau giải mã: %s", template.id)
        digest_src = f"v{counter_ver}:{sorted(template_ids.items())}:{sorted(branches.items())}"
        version = hashlib.sha256(digest_src.encode("utf-8")).hexdigest()[:16]
        # Atomic snapshot replacement
        (
            self.gallery,
            self.names,
            self.employee_branches,
            self.template_ids,
            self.gallery_version,
            self._cached_counter_version,
        ) = (gallery, names, branches, template_ids, version, counter_ver)
        self.db_load_count += 1
        return version

    def import_legacy_gallery(self):
        """Preserve already-working faces once, encrypting templates when biometric key is configured."""
        if self.engine is None or not self.crypto.configured:
            return
        import json
        import uuid
        with self.session_factory() as db:
            if db.get(MigrationRecord, "legacy-face-v1"):
                return
            imported, rejected = [], []
            for directory in sorted((self.settings.data_dir / "face/raw").glob("*")):
                employee = db.get(Employee, directory.name)
                if not directory.is_dir() or not employee or employee.active_template_id:
                    continue
                try:
                    result = self.engine.enroll_from_images(directory, employee_id=employee.employee_id)
                    if not result.success:
                        rejected.append(employee.employee_id)
                        continue
                    vectors = np.vstack([result.centroid_embedding] + result.embeddings).astype(np.float32)
                    validate_embeddings(vectors, batch=True)
                    encrypted = self.crypto.encrypt_vectors(vectors)
                    template_id = str(uuid.uuid4())
                    db.add(
                        FaceTemplate(
                            id=template_id,
                            employee_id=employee.employee_id,
                            vectors=encrypted,
                            vector_count=len(vectors),
                            model_version=self.settings.model_version,
                            preprocessing_version=self.settings.preprocessing_version,
                        )
                    )
                    employee.active_template_id, employee.is_real_face = template_id, True
                    imported.append(employee.employee_id)
                except BiometricCryptoError:
                    raise
                except Exception:
                    logger.exception("Không nhập được bộ FaceID cũ: %s", employee.employee_id)
                    rejected.append(employee.employee_id)
            if imported:
                bump_counter(db, Counter, GALLERY_COUNTER_NAME)
            db.add(
                MigrationRecord(
                    name="legacy-face-v1",
                    detail=json.dumps({"imported": imported, "rejected": rejected}),
                )
            )
            db.commit()
            self.load_gallery(db)

    def get_employee_face_status(self, employee_id, db):
        self.ensure_gallery_fresh(db)
        employee = db.get(Employee, employee_id)
        template = (
            db.get(FaceTemplate, employee.active_template_id)
            if employee and employee.active_template_id
            else None
        )
        ready = bool(
            template
            and self.template_ids.get(employee_id) == template.id
            and employee_id in self.gallery
        )
        status = (
            ("legacy" if template and not template.session_id else "ready")
            if ready
            else "needs_refresh"
            if template
            else "not_registered"
        )
        return {
            "ready": ready,
            "status": status,
            "photo_count": max(0, template.vector_count - 1) if template else 0,
        }

    def recognize(
        self,
        img_bgr,
        device_id: str = "",
        lat=None,
        lon=None,
        *,
        branch_id: str = "",
        dual_threshold: Optional[bool] = None,
    ):
        result = dict(
            matched=False,
            employee_id=None,
            full_name=None,
            similarity=0.0,
            reason="",
            bbox=None,
            secondary_bboxes=[],
            occlusions=[],
            occlusion_message=None,
            eyewear=None,
            lighting_condition="normal",
            lighting_adjusted=False,
            threshold_zone=None,
            liveness_score=None,
            distance_m=None,
            timestamp=self.clock().astimezone(timezone.utc).isoformat(),
            gallery_version=self.gallery_version,
            recorded=False,
        )
        if self.engine is None:
            result["reason"] = "engine_unavailable"
            return result
        if self.liveness_degraded:
            result["reason"] = "liveness_unavailable"
            return result
        with self.lock:
            face, report = self.engine.extract_single_face(
                img_bgr,
                require_single_face=True,
                check_quality=True,
                adaptive_lighting=self.settings.adaptive_lighting_enabled,
            )
            if face is None:
                result["reason"] = "no_face"
                return result
            result["bbox"] = [float(v) for v in face.bbox]
            result["secondary_bboxes"] = list(getattr(face, "secondary_bboxes", []) or [])
            result["lighting_condition"] = getattr(report, "lighting_condition", "normal")
            result["lighting_adjusted"] = bool(getattr(face, "lighting_adjusted", False))
            if not report.is_valid or face.embedding is None:
                if "multiple_faces" in report.reasons:
                    result["reason"] = "multiple_faces"
                elif "extreme_pose" in report.reasons:
                    result["reason"] = "extreme_pose"
                elif "too_dark" in report.reasons:
                    result["reason"] = "too_dark"
                elif "too_bright" in report.reasons:
                    result["reason"] = "too_bright"
                elif "low_det_score" in report.reasons:
                    result["reason"] = "face_occluded"
                else:
                    result["reason"] = "low_quality"
                return result
            if self.settings.occlusion_check_enabled:
                if self.face_parser is not None:
                    occ_report = self.face_parser.analyze(img_bgr, face.bbox, face.kps)
                    result["eyewear"] = occ_report.eyewear
                    if not occ_report.passed:
                        result["reason"] = occ_report.primary_reason
                        result["occlusions"] = list(occ_report.occlusions)
                        result["occlusion_message"] = occ_report.message_vn
                        return result
                else:
                    not_occluded, _, _ = check_mouth_region_occlusion(
                        img_bgr,
                        face.kps,
                        OcclusionConfig(
                            min_lip_pixel_ratio=self.settings.occlusion_min_lip_pixel_ratio,
                            max_straight_edge_ratio=self.settings.occlusion_max_straight_edge_ratio,
                        ),
                    )
                    if not not_occluded:
                        result["reason"] = "face_occluded"
                        result["occlusions"] = ["mask"]
                        return result
            if self.liveness_enabled:
                # CRITICAL: Always evaluate MiniFASNet on raw un-enhanced `img_bgr`.
                # Hard-reject below `liveness_low_threshold`; gray band `[low, high)` is
                # handled by `recognize_group` via Adaptive Step-Up Random Challenge.
                low_cut = min(self.settings.liveness_low_threshold, self.settings.liveness_threshold)
                liveness = self.liveness_detector.evaluate(
                    img_bgr,
                    face.bbox,
                    threshold=low_cut,
                )
                result["liveness_score"] = liveness.score
                if not liveness.passed:
                    result["reason"] = "spoof"
                    result["spoof_detail"] = "passive_liveness_low"
                    return result

            use_dual = (
                self.settings.dual_threshold_enabled
                if dual_threshold is None
                else bool(dual_threshold)
            )
            if use_dual:
                candidate = match(
                    face.embedding,
                    self.gallery,
                    self.settings.threshold,
                    self.settings.min_margin,
                    threshold_high=self.settings.threshold_high,
                    threshold_low=self.settings.threshold_low,
                    min_margin_low=self.settings.min_margin_low,
                )
            else:
                candidate = match(
                    face.embedding,
                    self.gallery,
                    self.settings.threshold,
                    self.settings.min_margin,
                )
            result["similarity"] = round(candidate.similarity, 4)
            result["reason"] = candidate.reason
            result["threshold_zone"] = candidate.zone
            if candidate.zone == "gray" and candidate.employee_id:
                result["gray_candidate_id"] = candidate.employee_id
                return result
            if not candidate.matched:
                return result
            distance = None
            result["distance_m"] = round(distance, 1) if distance is not None else None
            if distance is not None and distance > GEOFENCE_RADIUS_M:
                result["reason"] = "outside_geofence"
                return result
            result.update(
                matched=True,
                employee_id=candidate.employee_id,
                full_name=self.names.get(candidate.employee_id, candidate.employee_id),
            )
            return result


face_service = FaceService()
