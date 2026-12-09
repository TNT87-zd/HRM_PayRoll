"""Phase 3 tests: BiSeNet Face Parsing ONNX + Eye Optical Transmittance Analyzer.

Covers:
- Clear prescription eyeglasses ALLOWED vs dark/mirrored sunglasses BLOCKED vs severe eyeglass glare warning
- Normal forehead bangs ALLOWED vs long hair covering eyes / >25% inner face BLOCKED (`occluded_hair`)
- Surgical/cloth mask (`occluded_mask`) vs skin-colored hand (`occluded_hand`)
- Combined natural Vietnamese warning for multiple simultaneous occlusions (e.g. mask + sunglasses)
- Separation of `extreme_pose` from `face_occluded`
- End-to-end ONNX test on real employee photo when `models/parsing/face_parsing_bisenet.onnx` is present
"""
from __future__ import annotations

from pathlib import Path
import sys

import cv2
import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from cv.face_parsing import (
    BiSeNetFaceParser,
    CLS_BG,
    CLS_CLOTH,
    CLS_EYE_G,
    CLS_HAIR,
    CLS_L_BROW,
    CLS_L_EYE,
    CLS_L_LIP,
    CLS_NOSE,
    CLS_R_BROW,
    CLS_R_EYE,
    CLS_SKIN,
    CLS_U_LIP,
    FaceOcclusionReport,
    build_occlusion_message_vn,
    evaluate_parsing_and_transmittance,
)
from test_enrollment import env, picture, profile


KPS_512 = np.array(
    [
        [185.0, 215.0],  # Left eye
        [325.0, 215.0],  # Right eye (eye_dist = 140)
        [255.0, 285.0],  # Nose tip
        [205.0, 355.0],  # Mouth left
        [305.0, 355.0],  # Mouth right
    ],
    dtype=np.float32,
)


def _synthetic_face_512():
    """Build a realistic 512x512 BGR face crop + baseline CelebAMask-HQ parsing mask."""
    img = np.full((512, 512, 3), 165, dtype=np.uint8)
    mask = np.zeros((512, 512), dtype=np.uint8)

    # Skin oval
    cv2.ellipse(mask, (255, 265), (145, 185), 0, 0, 360, CLS_SKIN, -1)
    cv2.ellipse(img, (255, 265), (145, 185), 0, 0, 360, (148, 162, 184), -1)

    # Normal hair + forehead bangs ABOVE eyebrows (y < 185)
    mask[40:180, 110:400] = CLS_HAIR
    img[40:180, 110:400] = (35, 35, 40)

    # Eyebrows
    cv2.ellipse(mask, (185, 190), (30, 8), 0, 0, 360, CLS_L_BROW, -1)
    cv2.ellipse(mask, (325, 190), (30, 8), 0, 0, 360, CLS_R_BROW, -1)

    # Eyes with bright sclera (220) + dark iris/pupil (32) -> high transmittance & natural contrast
    for cx, cls_id in ((185, CLS_L_EYE), (325, CLS_R_EYE)):
        cv2.ellipse(mask, (cx, 215), (24, 13), 0, 0, 360, cls_id, -1)
        cv2.ellipse(img, (cx, 215), (24, 13), 0, 0, 360, (220, 222, 225), -1)
        cv2.circle(img, (cx, 215), 10, (32, 30, 28), -1)

    # Nose
    cv2.ellipse(mask, (255, 280), (22, 34), 0, 0, 360, CLS_NOSE, -1)

    # Upper & lower lips
    cv2.ellipse(mask, (255, 349), (44, 10), 0, 0, 360, CLS_U_LIP, -1)
    cv2.ellipse(mask, (255, 362), (42, 11), 0, 0, 360, CLS_L_LIP, -1)
    cv2.ellipse(img, (255, 355), (44, 14), 0, 0, 360, (105, 85, 175), -1)
    return img, mask


def test_unoccluded_face_and_normal_forehead_bangs_pass():
    img, mask = _synthetic_face_512()
    rep = evaluate_parsing_and_transmittance(img, mask, KPS_512)
    assert rep.passed is True
    assert rep.primary_reason == "ok"
    assert rep.eyewear == "none"
    assert rep.occlusions == []


def test_clear_eyeglasses_allowed_vs_sunglasses_and_glare_distinguished():
    # 1) Clear prescription eyeglasses: BiSeNet sees `eye_g` frame/rims around eyes while eyeball
    # contrast and transmittance remain visible inside the lens -> ALLOWED!
    img_clear, mask_clear = _synthetic_face_512()
    for cx in (185, 325):
        cv2.ellipse(mask_clear, (cx, 215), (42, 28), 0, 0, 360, CLS_EYE_G, 8)
        cv2.ellipse(img_clear, (cx, 215), (42, 28), 0, 0, 360, (45, 45, 45), 4)
    rep_clear = evaluate_parsing_and_transmittance(img_clear, mask_clear, KPS_512)
    assert rep_clear.passed is True
    assert rep_clear.eyewear == "clear_eyeglasses"
    assert rep_clear.occlusions == []

    # Even if BiSeNet labels the whole clear lens interior as `eye_g` (hiding `l_eye`/`r_eye` class),
    # optical transmittance (bright sclera + dark iris contrast) STILL recognizes clear eyeglasses!
    img_clear_full, mask_clear_full = _synthetic_face_512()
    for cx in (185, 325):
        cv2.ellipse(mask_clear_full, (cx, 215), (40, 26), 0, 0, 360, CLS_EYE_G, -1)
    rep_clear_full = evaluate_parsing_and_transmittance(img_clear_full, mask_clear_full, KPS_512)
    assert rep_clear_full.passed is True
    assert rep_clear_full.eyewear == "clear_eyeglasses"

    # 2) Dark sunglasses: `eye_g` covers sockets, dark low-transmittance tint (luma ~30 vs skin ~164)
    img_sun, mask_sun = _synthetic_face_512()
    for cx in (185, 325):
        cv2.ellipse(mask_sun, (cx, 215), (44, 29), 0, 0, 360, CLS_EYE_G, -1)
        cv2.ellipse(img_sun, (cx, 215), (44, 29), 0, 0, 360, (28, 28, 30), -1)
    rep_sun = evaluate_parsing_and_transmittance(img_sun, mask_sun, KPS_512)
    assert rep_sun.passed is False
    assert rep_sun.eyewear == "sunglasses"
    assert rep_sun.primary_reason == "occluded_sunglasses"
    assert "sunglasses" in rep_sun.occlusions

    # 3) Severe eyeglass glare: overhead lamp blows out both lenses (> 245 white saturation)
    img_glare, mask_glare = _synthetic_face_512()
    for cx in (185, 325):
        cv2.ellipse(mask_glare, (cx, 215), (42, 28), 0, 0, 360, CLS_EYE_G, -1)
        cv2.ellipse(img_glare, (cx, 215), (30, 18), 0, 0, 360, (252, 253, 255), -1)
    rep_glare = evaluate_parsing_and_transmittance(img_glare, mask_glare, KPS_512)
    assert rep_glare.passed is False
    assert rep_glare.eyewear == "eyeglass_glare"
    assert rep_glare.primary_reason == "eyeglass_glare"
    assert "lóa đèn" in rep_glare.message_vn


def test_hair_mask_hand_and_multi_occlusion_combined_warnings():
    # 1) Long hair hanging down over one eye -> `occluded_hair`
    img_hair, mask_hair = _synthetic_face_512()
    mask_hair[160:330, 120:235] = CLS_HAIR
    img_hair[160:330, 120:235] = (25, 25, 30)
    rep_hair = evaluate_parsing_and_transmittance(img_hair, mask_hair, KPS_512)
    assert rep_hair.passed is False
    assert rep_hair.primary_reason == "occluded_hair"
    assert rep_hair.occlusions == ["hair"]

    # 2) Surgical mask covering nose tip & mouth symmetrically -> `occluded_mask`
    img_mask, mask_mask = _synthetic_face_512()
    mask_mask[270:415, 150:360] = CLS_CLOTH
    img_mask[270:415, 150:360] = (235, 210, 165)
    rep_mask = evaluate_parsing_and_transmittance(img_mask, mask_mask, KPS_512)
    assert rep_mask.passed is False
    assert rep_mask.primary_reason == "occluded_mask"
    assert rep_mask.occlusions == ["mask"]

    # 3) Skin-colored bare hand placed over nose & mouth (parsed as skin/bg erasing nose+lips) -> `occluded_hand`
    img_hand, mask_hand = _synthetic_face_512()
    mask_hand[260:400, 160:345] = CLS_SKIN
    rep_hand = evaluate_parsing_and_transmittance(img_hand, mask_hand, KPS_512)
    assert rep_hand.passed is False
    assert rep_hand.primary_reason == "occluded_hand"
    assert rep_hand.occlusions == ["hand"]

    # 4) Simultaneous Mask + Sunglasses -> lists BOTH in `occlusions` and combined Vietnamese prompt!
    img_both, mask_both = _synthetic_face_512()
    mask_both[270:415, 150:360] = CLS_CLOTH
    for cx in (185, 325):
        cv2.ellipse(mask_both, (cx, 215), (44, 29), 0, 0, 360, CLS_EYE_G, -1)
        cv2.ellipse(img_both, (cx, 215), (44, 29), 0, 0, 360, (25, 25, 25), -1)
    rep_both = evaluate_parsing_and_transmittance(img_both, mask_both, KPS_512)
    assert rep_both.passed is False
    assert rep_both.occlusions == ["mask", "sunglasses"]
    assert "khẩu trang" in rep_both.message_vn and "kính râm" in rep_both.message_vn


def test_kiosk_propagates_specific_occlusion_and_separates_extreme_pose(env):
    app, client, engine, _ = env
    profile(client)

    class StubParser:
        def __init__(self, report: FaceOcclusionReport):
            self.report = report

        def analyze(self, image_bgr, bbox, kps):
            return self.report

    app.state.face.face_parser = StubParser(
        FaceOcclusionReport(
            passed=False,
            primary_reason="occluded_sunglasses",
            occlusions=["mask", "sunglasses"],
            eyewear="sunglasses",
            message_vn=build_occlusion_message_vn(["mask", "sunglasses"]),
        )
    )
    files = [("files", (f"q{i}.jpg", picture(70 + i), "image/jpeg")) for i in range(3)]
    res = client.post(
        "/api/kiosk/recognize",
        files=files,
        data={"device_id": "CN01-TB01", "scan_type": "IN", "lat": 16.0471, "lon": 108.2208},
    ).json()
    assert res["matched"] is False
    assert res["reason"] == "occluded_sunglasses"
    assert res["occlusions"] == ["mask", "sunglasses"]
    assert "khẩu trang" in res["occlusion_message"] and "kính râm" in res["occlusion_message"]


def test_real_bisenet_onnx_on_real_employee_photo_if_available():
    project_root = Path(__file__).resolve().parents[3]
    model_path = project_root / "models/parsing/face_parsing_bisenet.onnx"
    raw_dir = project_root / "data/face/raw"
    if not model_path.is_file() or not raw_dir.is_dir():
        pytest.skip("Real BiSeNet ONNX model or sample employee photos not present")

    from cv.face_engine import FaceEngine

    fe = FaceEngine(auto_download=False)
    parser = BiSeNetFaceParser.from_path(model_path)
    assert parser is not None

    real_img = None
    real_face = None
    for candidate_path in sorted(raw_dir.rglob("*.jpg")) + sorted(raw_dir.rglob("*.png")):
        im = cv2.imread(str(candidate_path))
        if im is None:
            continue
        f, rep = fe.extract_single_face(im, check_quality=False, extract_embedding=False)
        if f is not None:
            real_img, real_face = im, f
            break
    if real_img is None or real_face is None:
        pytest.skip("No valid sample face found in data/face/raw")

    # 1) Unoccluded real employee photo passes cleanly
    rep_clean = parser.analyze(real_img, real_face.bbox, real_face.kps)
    assert rep_clean.passed is True, f"Expected real face to pass, got {rep_clean}"

    # 2) Composite surgical blue mask over nose & mouth -> detected as `mask`!
    masked_img = real_img.copy()
    pts = real_face.kps.astype(np.int32)
    eye_dist = int(np.hypot(*(pts[1] - pts[0])))
    mx1 = max(0, int(pts[2][0] - 0.72 * eye_dist))
    mx2 = min(masked_img.shape[1], int(pts[2][0] + 0.72 * eye_dist))
    my1 = max(0, int(pts[2][1] - 0.15 * eye_dist))
    my2 = min(masked_img.shape[0], int((pts[3][1] + pts[4][1]) // 2 + 0.55 * eye_dist))
    cv2.rectangle(masked_img, (mx1, my1), (mx2, my2), (225, 185, 120), -1)
    rep_masked = parser.analyze(masked_img, real_face.bbox, real_face.kps)
    assert rep_masked.passed is False
    assert rep_masked.primary_reason in {"occluded_mask", "occluded_hand"}

    # 3) Composite opaque black sunglasses over both eyes -> detected as `occluded_sunglasses`!
    sun_img = real_img.copy()
    rx, ry = int(0.34 * eye_dist), int(0.23 * eye_dist)
    for eye_pt in (pts[0], pts[1]):
        cv2.ellipse(sun_img, (int(eye_pt[0]), int(eye_pt[1])), (rx, ry), 0, 0, 360, (18, 18, 20), -1)
    cv2.line(sun_img, tuple(pts[0]), tuple(pts[1]), (18, 18, 20), max(4, eye_dist // 14))
    rep_sun = parser.analyze(sun_img, real_face.bbox, real_face.kps)
    assert rep_sun.passed is False
    assert "sunglasses" in rep_sun.occlusions
