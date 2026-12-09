"""Semantic Face Parsing (BiSeNet 19-class CelebAMask-HQ ONNX) & Eye Optical Transmittance Analyzer.

Accurately distinguishes:
  - `clear_eyeglasses` (prescription/clear glasses — ALLOWED for both Enrollment & Kiosk)
  - `eyeglass_glare` (strong overhead/screen lamp reflection saturating lenses — specific tilt hint)
  - `occluded_sunglasses` (dark sunglasses, dark photochromic lenses, or opaque mirrored lenses — BLOCKED)
  - `occluded_mask` (surgical/cloth face masks covering nose & lips — BLOCKED)
  - `occluded_hair` (long hair covering eyes or >25% of inner face; normal forehead bangs ALLOWED)
  - `occluded_hand` (hand or foreign object covering lower/mid face — BLOCKED)
"""
from __future__ import annotations

from dataclasses import dataclass, field
import math
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np

try:
    import onnxruntime as ort
except ImportError:  # pragma: no cover
    ort = None  # type: ignore[assignment]

# CelebAMask-HQ 19 semantic class indices produced by BiSeNet (`parsing_resnet18.onnx`)
CLS_BG = 0
CLS_SKIN = 1
CLS_L_BROW = 2
CLS_R_BROW = 3
CLS_L_EYE = 4
CLS_R_EYE = 5
CLS_EYE_G = 6  # Eyeglasses / Sunglasses
CLS_L_EAR = 7
CLS_R_EAR = 8
CLS_EAR_R = 9
CLS_NOSE = 10
CLS_MOUTH = 11
CLS_U_LIP = 12
CLS_L_LIP = 13
CLS_NECK = 14
CLS_NECK_L = 15
CLS_CLOTH = 16
CLS_HAIR = 17
CLS_HAT = 18

_IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

OCCLUSION_ACTION_LABELS_VN: Dict[str, str] = {
    "mask": "tháo khẩu trang",
    "sunglasses": "tháo kính râm / kính tối màu",
    "eyeglass_glare": "hơi cúi nhẹ cằm để tránh lóa đèn trên tròng kính",
    "hair": "vén gọn tóc khỏi vùng mắt và khuôn mặt",
    "hand": "bỏ tay hoặc vật che khỏi khuôn mặt",
}

OCCLUSION_NAME_VN: Dict[str, str] = {
    "mask": "khẩu trang",
    "sunglasses": "kính râm",
    "eyeglass_glare": "lóa tròng kính",
    "hair": "tóc che mặt",
    "hand": "tay/vật cản",
}

OCCLUSION_REASON_CODES: Dict[str, str] = {
    "mask": "occluded_mask",
    "sunglasses": "occluded_sunglasses",
    "eyeglass_glare": "eyeglass_glare",
    "hair": "occluded_hair",
    "hand": "occluded_hand",
}


@dataclass
class FaceOcclusionConfig:
    """Thresholds for fine-grained occlusion and eyeglasses vs sunglasses classification."""

    max_inner_hair_ratio: float = 0.25  # Hair covering >25% of inner face (below eyebrows)
    max_eye_hair_ratio: float = 0.26  # Hair covering >26% of either eye socket
    min_lip_visible_ratio: float = 0.010  # Minimum visible lip fraction inside lower-face ROI
    min_nose_visible_ratio: float = 0.08  # Minimum visible nose fraction inside nose-tip ROI
    sunglasses_max_luma_ratio: float = 0.46  # Eye-socket luma / reference skin luma cutoff for dark lenses
    sunglasses_max_eye_vis: float = 0.025  # Below this, BiSeNet cannot see eyeball through lens
    sunglasses_max_norm_contrast: float = 0.26  # Normalized (P92 - P10) / skin_luma inside eye socket
    eyeglass_min_parse_ratio: float = 0.05  # Minimum `eye_g` presence around eye sockets to tag clear glasses
    glare_pixel_cutoff: int = 242
    both_eyes_glare_ratio: float = 0.30
    single_eye_severe_glare_ratio: float = 0.48


@dataclass
class FaceOcclusionReport:
    """Detailed semantic occlusion and eyewear analysis result."""

    passed: bool
    primary_reason: str = "ok"
    occlusions: List[str] = field(default_factory=list)
    eyewear: str = "none"  # "none" | "clear_eyeglasses" | "eyeglass_glare" | "sunglasses"
    message_vn: str = ""
    metrics: Dict[str, float] = field(default_factory=dict)


def build_occlusion_message_vn(occlusions: Sequence[str]) -> str:
    """Compose a natural Vietnamese warning listing one or multiple detected occlusions."""
    if not occlusions:
        return ""
    unique: List[str] = []
    for item in occlusions:
        if item not in unique:
            unique.append(item)
    if len(unique) == 1:
        code = unique[0]
        if code == "mask":
            return "Phát hiện đang đeo khẩu trang — vui lòng tháo khẩu trang để chấm công"
        if code == "sunglasses":
            return "Phát hiện đang đeo kính râm / kính tối màu che mắt — vui lòng tháo kính để chấm công"
        if code == "eyeglass_glare":
            return "Tròng kính cận đang bị lóa đèn — vui lòng hơi cúi nhẹ cằm xuống để chấm công"
        if code == "hair":
            return "Tóc đang che khuất vùng mắt/khuôn mặt — vui lòng vén tóc gọn để chấm công"
        if code == "hand":
            return "Khuôn mặt đang bị tay hoặc vật cản che khuất — vui lòng bỏ vật che để chấm công"
    names = ", ".join(OCCLUSION_NAME_VN.get(c, c) for c in unique)
    actions = " và ".join(OCCLUSION_ACTION_LABELS_VN.get(c, c) for c in unique)
    return f"Khuôn mặt đang bị che khuất ({names}) — vui lòng {actions} để chấm công"


def crop_face_for_parsing(
    image_bgr: np.ndarray,
    bbox: Sequence[float],
    kps: Sequence[Sequence[float]],
    target_size: int = 512,
    pad_ratio: float = 0.25,
) -> Tuple[np.ndarray, np.ndarray]:
    """Crop padded face region resized to `(target_size, target_size)` and map 5-point `kps`."""
    h_img, w_img = image_bgr.shape[:2]
    x1, y1, x2, y2 = [float(v) for v in bbox[:4]]
    bw = max(2.0, x2 - x1)
    bh = max(2.0, y2 - y1)
    pad_x = bw * pad_ratio
    pad_y = bh * pad_ratio

    cx1 = max(0, int(math.floor(x1 - pad_x)))
    cy1 = max(0, int(math.floor(y1 - pad_y)))
    cx2 = min(w_img, int(math.ceil(x2 + pad_x)))
    cy2 = min(h_img, int(math.ceil(y2 + pad_y)))
    if cx2 <= cx1 + 1 or cy2 <= cy1 + 1:
        cx1, cy1, cx2, cy2 = 0, 0, w_img, h_img

    crop = image_bgr[cy1:cy2, cx1:cx2]
    crop_h, crop_w = crop.shape[:2]
    resized = cv2.resize(crop, (target_size, target_size), interpolation=cv2.INTER_LINEAR)

    pts = np.asarray(kps, dtype=np.float32).copy()
    scale_x = float(target_size) / float(max(1, crop_w))
    scale_y = float(target_size) / float(max(1, crop_h))
    pts[:, 0] = (pts[:, 0] - cx1) * scale_x
    pts[:, 1] = (pts[:, 1] - cy1) * scale_y
    return resized, pts


def evaluate_parsing_and_transmittance(
    crop_bgr_512: np.ndarray,
    parsing_mask_512: np.ndarray,
    kps_512: np.ndarray,
    config: Optional[FaceOcclusionConfig] = None,
) -> FaceOcclusionReport:
    """Pure, deterministic analyzer combining 512x512 semantic parsing mask + optical eye metrics."""
    cfg = config or FaceOcclusionConfig()
    h, w = parsing_mask_512.shape[:2]
    gray = (
        cv2.cvtColor(crop_bgr_512, cv2.COLOR_BGR2GRAY)
        if crop_bgr_512.ndim == 3
        else crop_bgr_512
    )

    pts = np.asarray(kps_512, dtype=np.float32)
    eye_l, eye_r, nose, mouth_l, mouth_r = pts[0], pts[1], pts[2], pts[3], pts[4]
    eye_vec = eye_r - eye_l
    eye_dist = max(float(np.hypot(eye_vec[0], eye_vec[1])), 24.0)
    angle_deg = math.degrees(math.atan2(float(eye_vec[1]), float(eye_vec[0])))
    mid_eye = 0.5 * (eye_l + eye_r)
    mid_mouth = 0.5 * (mouth_l + mouth_r)

    # Reference skin luminance from parsed skin pixels (fallback to upper cheeks/forehead)
    skin_pixels = gray[parsing_mask_512 == CLS_SKIN]
    if skin_pixels.size >= 200:
        skin_luma = float(np.median(skin_pixels))
    else:
        fh_mask = np.zeros((h, w), dtype=np.uint8)
        fh_cy = max(10, int(mid_eye[1] - 0.36 * eye_dist))
        cv2.ellipse(
            fh_mask,
            (int(mid_eye[0]), fh_cy),
            (max(4, int(0.42 * eye_dist)), max(4, int(0.18 * eye_dist))),
            angle_deg,
            0,
            360,
            255,
            -1,
        )
        fh_px = gray[fh_mask > 0]
        skin_luma = float(np.median(fh_px)) if fh_px.size > 0 else max(float(np.median(gray)), 40.0)
    skin_luma = max(skin_luma, 22.0)

    # 1. Eye socket optical & semantic inspection (Left & Right)
    eye_vis_list: List[float] = []
    glass_frac_list: List[float] = []
    hair_eye_list: List[float] = []
    luma_ratio_list: List[float] = []
    contrast_norm_list: List[float] = []
    glare_list: List[float] = []

    for center in (eye_l, eye_r):
        cx_i, cy_i = int(round(float(center[0]))), int(round(float(center[1])))
        socket_mask = np.zeros((h, w), dtype=np.uint8)
        rx_s = max(4, int(round(0.26 * eye_dist)))
        ry_s = max(3, int(round(0.18 * eye_dist)))
        cv2.ellipse(socket_mask, (cx_i, cy_i), (rx_s, ry_s), angle_deg, 0, 360, 255, -1)

        frame_mask = np.zeros((h, w), dtype=np.uint8)
        cv2.ellipse(
            frame_mask,
            (cx_i, cy_i),
            (max(5, int(round(0.36 * eye_dist))), max(4, int(round(0.26 * eye_dist)))),
            angle_deg,
            0,
            360,
            255,
            -1,
        )

        sock_sel = socket_mask > 0
        frm_sel = frame_mask > 0
        sock_total = max(1, int(np.count_nonzero(sock_sel)))
        frm_total = max(1, int(np.count_nonzero(frm_sel)))

        sock_classes = parsing_mask_512[sock_sel]
        frm_classes = parsing_mask_512[frm_sel]
        sock_gray = gray[sock_sel]

        eye_vis = float(np.count_nonzero((sock_classes == CLS_L_EYE) | (sock_classes == CLS_R_EYE))) / sock_total
        glass_frac = float(np.count_nonzero(frm_classes == CLS_EYE_G)) / frm_total
        hair_eye = float(np.count_nonzero(sock_classes == CLS_HAIR)) / sock_total

        if sock_gray.size > 0:
            glare_frac = float(np.count_nonzero(sock_gray >= cfg.glare_pixel_cutoff)) / sock_total
            # Exclude saturated glare speckles when computing dark-lens transmittance luma
            non_glare = sock_gray[sock_gray < cfg.glare_pixel_cutoff]
            mean_eye_luma = float(non_glare.mean()) if non_glare.size >= 10 else float(sock_gray.mean())
            luma_ratio = mean_eye_luma / skin_luma
            contrast_norm = float(np.percentile(sock_gray, 92) - np.percentile(sock_gray, 10)) / skin_luma
        else:
            glare_frac, luma_ratio, contrast_norm = 0.0, 1.0, 0.5

        eye_vis_list.append(eye_vis)
        glass_frac_list.append(glass_frac)
        hair_eye_list.append(hair_eye)
        luma_ratio_list.append(luma_ratio)
        contrast_norm_list.append(contrast_norm)
        glare_list.append(glare_frac)

    occlusions: List[str] = []
    eyewear = "none"

    max_hair_eye = max(hair_eye_list)
    mean_eye_vis = 0.5 * (eye_vis_list[0] + eye_vis_list[1])
    max_eye_vis = max(eye_vis_list)
    mean_glass_frac = 0.5 * (glass_frac_list[0] + glass_frac_list[1])
    max_glass_frac = max(glass_frac_list)
    mean_luma_ratio = 0.5 * (luma_ratio_list[0] + luma_ratio_list[1])
    mean_contrast_norm = 0.5 * (contrast_norm_list[0] + contrast_norm_list[1])

    # 2. Inner facial polygon below eyebrow line (bangs above eyebrows are deliberately excluded!)
    inner_face_mask = np.zeros((h, w), dtype=np.uint8)
    top_y = max(0, int(round(mid_eye[1] - 0.14 * eye_dist)))
    bot_y = min(h, int(round(mid_mouth[1] + 0.34 * eye_dist)))
    face_cx = int(round(0.5 * (mid_eye[0] + mid_mouth[0])))
    face_cy = int(round(0.5 * (top_y + bot_y)))
    rx_inner = max(8, int(round(0.74 * eye_dist)))
    ry_inner = max(8, int(round(0.52 * max(12.0, bot_y - top_y))))
    cv2.ellipse(inner_face_mask, (face_cx, face_cy), (rx_inner, ry_inner), angle_deg, 0, 360, 255, -1)
    # Clip strictly below eyebrow top line so forehead fringe never triggers `occluded_hair`
    if top_y > 0:
        inner_face_mask[:top_y, :] = 0
    inner_sel = inner_face_mask > 0
    inner_total = max(1, int(np.count_nonzero(inner_sel)))
    inner_classes = parsing_mask_512[inner_sel]
    inner_hair_ratio = float(np.count_nonzero(inner_classes == CLS_HAIR)) / inner_total

    hair_occluding_eyes = max_hair_eye > cfg.max_eye_hair_ratio
    if hair_occluding_eyes or inner_hair_ratio > cfg.max_inner_hair_ratio:
        occlusions.append("hair")

    # 3. Eyewear classification (only evaluate glasses if hair isn't covering both eyes)
    both_glared = (
        glare_list[0] >= cfg.both_eyes_glare_ratio and glare_list[1] >= cfg.both_eyes_glare_ratio
    )
    severe_glare_hiding_eyes = (
        max(glare_list) >= cfg.single_eye_severe_glare_ratio
        and max_eye_vis < cfg.sunglasses_max_eye_vis
        and max_glass_frac >= cfg.eyeglass_min_parse_ratio
    )

    if both_glared or severe_glare_hiding_eyes:
        eyewear = "eyeglass_glare"
        occlusions.append("eyeglass_glare")
    elif not hair_occluding_eyes:
        eyes_hidden_in_parser = (
            eye_vis_list[0] < cfg.sunglasses_max_eye_vis
            and eye_vis_list[1] < cfg.sunglasses_max_eye_vis
        )
        # Sunglasses criteria:
        # (a) Parser detects `eye_g` covering sockets opaque + no eyeball visible + dark or flat mirrored tint, OR
        # (b) Both eye sockets are darkly tinted relative to skin with no visible eyeball structure
        opaque_parsed_sunglasses = (
            mean_glass_frac >= 0.30
            and eyes_hidden_in_parser
            and (
                mean_luma_ratio < (cfg.sunglasses_max_luma_ratio + 0.08)
                or mean_contrast_norm < cfg.sunglasses_max_norm_contrast
            )
        )
        dark_unparsed_sunglasses = (
            eyes_hidden_in_parser
            and luma_ratio_list[0] < cfg.sunglasses_max_luma_ratio
            and luma_ratio_list[1] < cfg.sunglasses_max_luma_ratio
            and mean_contrast_norm < (cfg.sunglasses_max_norm_contrast + 0.04)
        )
        if opaque_parsed_sunglasses or dark_unparsed_sunglasses:
            eyewear = "sunglasses"
            occlusions.append("sunglasses")
        elif max_glass_frac >= cfg.eyeglass_min_parse_ratio:
            # Eyeballs and/or clear sclera-iris contrast are visible right through the lenses!
            eyewear = "clear_eyeglasses"

    # 4. Lower-face (Nose & Mouth) occlusion: Mask vs Hand/Foreign Object
    lower_mask = np.zeros((h, w), dtype=np.uint8)
    low_y1 = max(0, int(round(nose[1] - 0.16 * eye_dist)))
    low_y2 = min(h, int(round(mid_mouth[1] + 0.36 * eye_dist)))
    low_x1 = max(0, int(round(mid_mouth[0] - 0.65 * eye_dist)))
    low_x2 = min(w, int(round(mid_mouth[0] + 0.65 * eye_dist)))
    if low_y2 > low_y1 + 4 and low_x2 > low_x1 + 4:
        lower_mask[low_y1:low_y2, low_x1:low_x2] = 255
    low_sel = lower_mask > 0
    low_total = max(1, int(np.count_nonzero(low_sel)))
    low_classes = parsing_mask_512[low_sel]

    lip_visible_ratio = float(
        np.count_nonzero(
            (low_classes == CLS_MOUTH) | (low_classes == CLS_U_LIP) | (low_classes == CLS_L_LIP)
        )
    ) / low_total
    cloth_bg_ratio = float(
        np.count_nonzero(
            (low_classes == CLS_CLOTH) | (low_classes == CLS_BG) | (low_classes == CLS_HAT)
        )
    ) / low_total
    hair_lower_ratio = float(np.count_nonzero(low_classes == CLS_HAIR)) / low_total

    nose_box = parsing_mask_512[
        max(0, int(nose[1] - 0.18 * eye_dist)) : min(h, int(nose[1] + 0.14 * eye_dist)),
        max(0, int(nose[0] - 0.22 * eye_dist)) : min(w, int(nose[0] + 0.22 * eye_dist)),
    ]
    nose_visible_ratio = (
        float(np.count_nonzero(nose_box == CLS_NOSE)) / float(max(1, nose_box.size))
        if nose_box.size > 0
        else 0.0
    )

    lips_missing = lip_visible_ratio < cfg.min_lip_visible_ratio
    if lips_missing and hair_lower_ratio < 0.35:
        # BiSeNet (CelebAMask-HQ) has no dedicated surgical-mask class, so a smooth mask
        # may be parsed either as `cloth`/`bg` OR hallucinated as `skin`, while `u_lip`/`l_lip`
        # reliably drop to ~0.0 (measured 0.075-0.163 on real unoccluded faces vs 0.000 masked).
        # Distinguish symmetric non-skin mask (`mask`) from skin-toned hand / asymmetric object (`hand`).
        mid_x = (low_x1 + low_x2) // 2
        left_half = parsing_mask_512[low_y1:low_y2, low_x1:mid_x]
        right_half = parsing_mask_512[low_y1:low_y2, mid_x:low_x2]
        left_foreign = float(
            np.count_nonzero((left_half == CLS_CLOTH) | (left_half == CLS_BG))
        ) / float(max(1, left_half.size))
        right_foreign = float(
            np.count_nonzero((right_half == CLS_CLOTH) | (right_half == CLS_BG))
        ) / float(max(1, right_half.size))
        sym_foreign = min(left_foreign, right_foreign) / max(left_foreign, right_foreign, 1e-4)

        is_mask_by_color = False
        if crop_bgr_512.ndim == 3 and low_y2 > low_y1 + 4 and mid_x > low_x1 + 2 and low_x2 > mid_x + 2:
            lab_img = cv2.cvtColor(crop_bgr_512, cv2.COLOR_BGR2LAB).astype(np.float32)
            # Sample upper-face reference skin above nose tip (unoccluded by lower-face mask)
            upper_skin_mask = (parsing_mask_512 == CLS_SKIN) & (
                np.arange(h)[:, None] < int(max(20, nose[1] - 0.15 * eye_dist))
            )
            ref_lab_px = lab_img[upper_skin_mask]
            if ref_lab_px.shape[0] >= 50:
                ref_lab = np.median(ref_lab_px, axis=0)
                left_lab = np.median(lab_img[low_y1:low_y2, low_x1:mid_x].reshape(-1, 3), axis=0)
                right_lab = np.median(lab_img[low_y1:low_y2, mid_x:low_x2].reshape(-1, 3), axis=0)
                mouth_lab = 0.5 * (left_lab + right_lab)
                skin_delta_e = float(np.linalg.norm(mouth_lab - ref_lab))
                lr_delta_e = float(np.linalg.norm(left_lab - right_lab))
                if skin_delta_e >= 14.0 and lr_delta_e <= 18.0:
                    is_mask_by_color = True

        if (cloth_bg_ratio >= 0.14 and sym_foreign >= 0.50) or is_mask_by_color:
            occlusions.append("mask")
        else:
            occlusions.append("hand")

    # Canonical ordering for primary_reason: mask -> sunglasses -> eyeglass_glare -> hair -> hand
    priority_order = ["mask", "sunglasses", "eyeglass_glare", "hair", "hand"]
    ordered = [c for c in priority_order if c in occlusions]
    passed = len(ordered) == 0
    primary_reason = "ok" if passed else OCCLUSION_REASON_CODES[ordered[0]]
    message_vn = build_occlusion_message_vn(ordered)

    return FaceOcclusionReport(
        passed=passed,
        primary_reason=primary_reason,
        occlusions=ordered,
        eyewear=eyewear,
        message_vn=message_vn,
        metrics={
            "mean_eye_vis": round(mean_eye_vis, 4),
            "mean_glass_frac": round(mean_glass_frac, 4),
            "mean_eye_luma_ratio": round(mean_luma_ratio, 4),
            "mean_eye_contrast_norm": round(mean_contrast_norm, 4),
            "max_eye_glare": round(max(glare_list), 4),
            "inner_hair_ratio": round(inner_hair_ratio, 4),
            "max_hair_eye": round(max_hair_eye, 4),
            "lip_visible_ratio": round(lip_visible_ratio, 4),
            "nose_visible_ratio": round(nose_visible_ratio, 4),
            "cloth_bg_ratio": round(cloth_bg_ratio, 4),
        },
    )


class BiSeNetFaceParser:
    """ONNX Runtime wrapper for CelebAMask-HQ 19-class BiSeNet face parsing + transmittance analyzer."""

    def __init__(
        self,
        model_path: Path | str,
        providers: Optional[Sequence[str]] = None,
        config: Optional[FaceOcclusionConfig] = None,
        intra_op_num_threads: int = 4,
    ) -> None:
        if ort is None:  # pragma: no cover
            raise ImportError("onnxruntime is required for BiSeNetFaceParser")
        self.model_path = Path(model_path)
        self.config = config or FaceOcclusionConfig()
        so = ort.SessionOptions()
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        if intra_op_num_threads > 0:
            so.intra_op_num_threads = int(intra_op_num_threads)

        available = ort.get_available_providers()
        if providers:
            resolved = [p for p in providers if p in available] or ["CPUExecutionProvider"]
        else:
            preferred = ["CUDAExecutionProvider", "CoreMLExecutionProvider", "CPUExecutionProvider"]
            resolved = [p for p in preferred if p in available] or ["CPUExecutionProvider"]

        self.session = ort.InferenceSession(str(self.model_path), sess_options=so, providers=resolved)
        self.input_name = self.session.get_inputs()[0].name
        self.output_name = self.session.get_outputs()[0].name

    @classmethod
    def from_path(
        cls,
        model_path: Path | str,
        providers: Optional[Sequence[str]] = None,
        config: Optional[FaceOcclusionConfig] = None,
    ) -> Optional["BiSeNetFaceParser"]:
        target = Path(model_path)
        if not target.is_file() or ort is None:
            return None
        return cls(target, providers=providers, config=config)

    def parse_mask(self, crop_bgr_512: np.ndarray) -> np.ndarray:
        """Run BiSeNet inference on a 512x512 BGR face crop and return `(512, 512)` uint8 class IDs."""
        if crop_bgr_512.shape[:2] != (512, 512):
            crop_bgr_512 = cv2.resize(crop_bgr_512, (512, 512), interpolation=cv2.INTER_LINEAR)
        rgb = cv2.cvtColor(crop_bgr_512, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        norm = (rgb - _IMAGENET_MEAN) / _IMAGENET_STD
        tensor = np.expand_dims(np.transpose(norm, (2, 0, 1)), axis=0)
        logits = self.session.run([self.output_name], {self.input_name: tensor})[0]
        return np.argmax(logits[0], axis=0).astype(np.uint8)

    def analyze(
        self,
        image_bgr: np.ndarray,
        bbox: Sequence[float],
        kps: Sequence[Sequence[float]],
    ) -> FaceOcclusionReport:
        crop_512, kps_512 = crop_face_for_parsing(image_bgr, bbox, kps, target_size=512)
        mask_512 = self.parse_mask(crop_512)
        return evaluate_parsing_and_transmittance(crop_512, mask_512, kps_512, self.config)
