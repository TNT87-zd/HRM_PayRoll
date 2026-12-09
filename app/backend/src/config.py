"""Shared configuration for enrollment, recognition and private storage."""
import os
from dataclasses import dataclass, field
from pathlib import Path
from sqlalchemy.engine import URL

PROJECT_ROOT = Path(__file__).resolve().parents[3]
FACE_THRESHOLD, FACE_MIN_MARGIN = 0.55, 0.08
FACE_THRESHOLD_HIGH, FACE_THRESHOLD_LOW = 0.58, 0.48
FACE_MIN_MARGIN_LOW = 0.05
LIVENESS_THRESHOLD, LIVENESS_MIN_TEMPORAL_DIFF = 0.70, 0.40
LIVENESS_HIGH_THRESHOLD, LIVENESS_LOW_THRESHOLD = 0.85, 0.55
LIVENESS_MIN_FACE_DIFF, LIVENESS_MIN_FACE_RATIO = 0.30, 0.25
OCCLUSION_MIN_LIP_PIXEL_RATIO, OCCLUSION_MAX_STRAIGHT_EDGE_RATIO = 0.015, 0.45
DUPLICATE_WINDOW_SEC, GEOFENCE_RADIUS_M = 60, 50
POSES = ("front", "left", "right", "up", "down")
FAST_ENROLL_POSES = ("front", "left", "right")
FAST_POSE_TARGETS = {"front": 2, "left": 1, "right": 1}
MIN_ENROLL_SAMPLES = 5
CONSENT_VERSION = "face-attendance-v1"
MODEL_VERSION = "buffalo_l:w600k_r50:512-v1"
PREPROCESSING_VERSION = "arcface-112-rgb-l2:baseline-v1"


def configured_database_url() -> str:
    if url := os.getenv("HRM_DB_URL"):
        return url
    if secret := os.getenv("HRM_DB_PASSWORD_FILE"):
        password = Path(secret).read_text(encoding="utf-8").rstrip("\r\n")
        if not password:
            raise ValueError("HRM_DB_PASSWORD_FILE is empty")
        return URL.create(
            "postgresql+psycopg",
            username=os.environ["HRM_DB_USER"],
            password=password,
            host=os.environ["HRM_DB_HOST"],
            database=os.environ["HRM_DB_NAME"],
        ).render_as_string(hide_password=False)
    return ""


def _configured_providers() -> tuple[str, ...] | None:
    raw = os.getenv("HRM_ONNX_PROVIDERS", "").strip()
    if not raw:
        return None
    items = tuple(p.strip() for p in raw.split(",") if p.strip())
    return items or None


def _configured_key_file() -> Path | None:
    raw = os.getenv("HRM_BIOMETRIC_KEY_FILE", "").strip()
    return Path(raw) if raw else None


@dataclass
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(os.getenv("HRM_DATA_DIR", PROJECT_ROOT / "data")))
    storage_dir: Path = field(default_factory=lambda: Path(os.getenv("HRM_STORAGE_DIR", PROJECT_ROOT / "data/private")))
    database_url: str = field(default_factory=configured_database_url)
    biometric_key_file: Path | None = field(default_factory=_configured_key_file)
    biometric_key_id: str = field(default_factory=lambda: os.getenv("HRM_BIOMETRIC_KEY_ID", "v1").strip() or "v1")
    biometric_key_file_previous: str = field(default_factory=lambda: os.getenv("HRM_BIOMETRIC_KEY_FILE_PREVIOUS", "").strip())
    delete_crops_on_commit: bool = field(default_factory=lambda: os.getenv("HRM_DELETE_CROPS_ON_COMMIT", "1") == "1")
    min_enroll_samples: int = field(default_factory=lambda: int(os.getenv("HRM_MIN_ENROLL_SAMPLES", MIN_ENROLL_SAMPLES)))
    onnx_providers: tuple[str, ...] | None = field(default_factory=_configured_providers)
    landmark_model: Path = field(default_factory=lambda: PROJECT_ROOT / "models/mediapipe/face_landmarker.task")
    face_parsing_model: Path = field(default_factory=lambda: Path(os.getenv("HRM_FACE_PARSING_MODEL", PROJECT_ROOT / "models/parsing/face_parsing_bisenet.onnx")))
    face_parsing_enabled: bool = field(default_factory=lambda: os.getenv("HRM_FACE_PARSING_ENABLED", "1") == "1")
    liveness_dir: Path = field(default_factory=lambda: Path(os.getenv("HRM_LIVENESS_DIR", PROJECT_ROOT / "models/liveness")))
    liveness_enabled: bool = field(default_factory=lambda: os.getenv("HRM_LIVENESS_ENABLED", "1") == "1")
    liveness_threshold: float = field(default_factory=lambda: float(os.getenv("HRM_LIVENESS_THRESHOLD", LIVENESS_THRESHOLD)))
    liveness_high_threshold: float = field(default_factory=lambda: float(os.getenv("HRM_LIVENESS_HIGH_THRESHOLD", LIVENESS_HIGH_THRESHOLD)))
    liveness_low_threshold: float = field(default_factory=lambda: float(os.getenv("HRM_LIVENESS_LOW_THRESHOLD", LIVENESS_LOW_THRESHOLD)))
    liveness_min_temporal_diff: float = field(default_factory=lambda: float(os.getenv("HRM_LIVENESS_MIN_TEMPORAL_DIFF", LIVENESS_MIN_TEMPORAL_DIFF)))
    liveness_fusion: str = field(default_factory=lambda: os.getenv("HRM_LIVENESS_FUSION", "min"))
    liveness_min_face_diff: float = field(default_factory=lambda: float(os.getenv("HRM_LIVENESS_MIN_FACE_DIFF", LIVENESS_MIN_FACE_DIFF)))
    liveness_min_face_ratio: float = field(default_factory=lambda: float(os.getenv("HRM_LIVENESS_MIN_FACE_RATIO", LIVENESS_MIN_FACE_RATIO)))
    active_liveness_challenge_ttl: int = field(default_factory=lambda: int(os.getenv("HRM_ACTIVE_LIVENESS_CHALLENGE_TTL", "12")))
    spoof_cues_enabled: bool = field(default_factory=lambda: os.getenv("HRM_SPOOF_CUES_ENABLED", "1") == "1")
    occlusion_check_enabled: bool = field(default_factory=lambda: os.getenv("HRM_OCCLUSION_CHECK_ENABLED", "1") == "1")
    occlusion_min_lip_pixel_ratio: float = field(default_factory=lambda: float(os.getenv("HRM_OCCLUSION_MIN_LIP_PIXEL_RATIO", OCCLUSION_MIN_LIP_PIXEL_RATIO)))
    occlusion_max_straight_edge_ratio: float = field(default_factory=lambda: float(os.getenv("HRM_OCCLUSION_MAX_STRAIGHT_EDGE_RATIO", OCCLUSION_MAX_STRAIGHT_EDGE_RATIO)))
    active_liveness_required: bool = field(default_factory=lambda: os.getenv("HRM_ACTIVE_LIVENESS_REQUIRED", "1") == "1")
    adaptive_lighting_enabled: bool = field(default_factory=lambda: os.getenv("HRM_ADAPTIVE_LIGHTING_ENABLED", "1") == "1")
    dual_threshold_enabled: bool = field(default_factory=lambda: os.getenv("HRM_DUAL_THRESHOLD_ENABLED", "1") == "1")
    demo_mode: bool = field(default_factory=lambda: os.getenv("HRM_DEMO_MODE", "0") == "1")
    ml_models_dir: Path = field(default_factory=lambda: Path(os.getenv("HRM_ML_MODELS_DIR", PROJECT_ROOT / "models/ml")))
    threshold: float = field(default_factory=lambda: float(os.getenv("HRM_FACE_THRESHOLD", FACE_THRESHOLD)))
    threshold_high: float = field(default_factory=lambda: float(os.getenv("HRM_FACE_THRESHOLD_HIGH", FACE_THRESHOLD_HIGH)))
    threshold_low: float = field(default_factory=lambda: float(os.getenv("HRM_FACE_THRESHOLD_LOW", FACE_THRESHOLD_LOW)))
    min_margin: float = field(default_factory=lambda: float(os.getenv("HRM_FACE_MIN_MARGIN", FACE_MIN_MARGIN)))
    min_margin_low: float = field(default_factory=lambda: float(os.getenv("HRM_FACE_MIN_MARGIN_LOW", FACE_MIN_MARGIN_LOW)))
    session_ttl: int = 1800
    auth_ttl: int = 28800
    old_template_retention_days: int = 30
    max_image_bytes: int = 5 * 1024 * 1024
    max_image_pixels: int = 4_000_000
    secure_cookie: bool = field(default_factory=lambda: os.getenv("HRM_SECURE_COOKIE", "0") == "1")
    model_version: str = MODEL_VERSION
    preprocessing_version: str = PREPROCESSING_VERSION

    def __post_init__(self):
        self.data_dir, self.storage_dir = Path(self.data_dir), Path(self.storage_dir)
        self.landmark_model, self.liveness_dir, self.ml_models_dir, self.face_parsing_model = (
            Path(self.landmark_model),
            Path(self.liveness_dir),
            Path(self.ml_models_dir),
            Path(self.face_parsing_model),
        )
        if self.biometric_key_file is not None:
            self.biometric_key_file = Path(self.biometric_key_file)
        if not self.database_url:
            self.database_url = f"sqlite:///{self.storage_dir / 'hrm.sqlite3'}"


DB_URL = Settings().database_url
