"""Kiosk recognition, Adaptive Step-Up Liveness Challenges, and metadata-only Spoof Security Logging."""
from datetime import timezone
import math
import secrets
from typing import Optional, Sequence

import cv2
import numpy as np
from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from starlette.concurrency import run_in_threadpool

from cv.liveness import (
    CHALLENGE_INSTRUCTIONS_VN,
    CHALLENGE_MOTIONS,
    check_active_pose_motion,
    check_face_region_liveness,
    check_temporal_liveness,
    verify_challenge_motion,
)
from cv.spoof_cues import evaluate_physical_spoof_cues
from database import begin_write, get_db
from models import AttendanceRecord, FaceLivenessChallenge, FaceSecurityEvent
from routers.auth import require_operator, same_origin
from routers.ws import manager
from schemas import ChallengePrompt, RecognizeResponse

router = APIRouter()


class ChallengeCreateRequest(BaseModel):
    device_id: str = Field(min_length=1, max_length=80)
    preferred_motion: Optional[str] = None


def issue_liveness_challenge(
    db,
    device_id: str,
    *,
    ttl_sec: int = 12,
    now_ts: float,
    preferred_motion: Optional[str] = None,
) -> dict:
    """Create and persist a single-use, device-bound, time-limited random liveness challenge."""
    motion = (
        preferred_motion
        if preferred_motion in CHALLENGE_MOTIONS
        else secrets.choice(CHALLENGE_MOTIONS)
    )
    token = secrets.token_urlsafe(24)
    expires_at = float(now_ts) + max(5, int(ttl_sec))
    db.add(
        FaceLivenessChallenge(
            token=token,
            device_id=device_id,
            expected_motion=motion,
            created_at=float(now_ts),
            expires_at=expires_at,
            consumed_at=None,
        )
    )
    db.commit()
    return {
        "token": token,
        "expected_motion": motion,
        "instruction_vn": CHALLENGE_INSTRUCTIONS_VN[motion],
        "expires_at": round(expires_at, 3),
    }


def consume_liveness_challenge(db, token: str, device_id: str, *, now_ts: float) -> Optional[str]:
    """Atomically consume a one-time challenge token (`WHERE consumed_at IS NULL AND expires_at > now`)."""
    if not token or not device_id:
        return None
    stmt = (
        update(FaceLivenessChallenge)
        .where(
            FaceLivenessChallenge.token == token,
            FaceLivenessChallenge.device_id == device_id,
            FaceLivenessChallenge.consumed_at.is_(None),
            FaceLivenessChallenge.expires_at > float(now_ts),
        )
        .values(consumed_at=float(now_ts))
        .returning(FaceLivenessChallenge.expected_motion)
    )
    expected_motion = db.scalar(stmt)
    db.commit()
    return str(expected_motion) if expected_motion else None


def log_security_event(
    db,
    *,
    timestamp: float,
    device_id: str,
    branch_id: str = "",
    event_type: str,
    reason_detail: str = "",
    liveness_score: Optional[float] = None,
    similarity: Optional[float] = None,
    suspected_employee_id: Optional[str] = None,
) -> None:
    """Persist metadata-only security/spoof attempt record (zero face images stored)."""
    db.rollback()
    db.add(
        FaceSecurityEvent(
            timestamp=float(timestamp),
            device_id=device_id,
            branch_id=branch_id,
            event_type=event_type,
            reason_detail=reason_detail[:120],
            liveness_score=liveness_score,
            similarity=similarity,
            suspected_employee_id=suspected_employee_id,
        )
    )
    db.commit()


def _select_sharpest_frame_index(images: Sequence[np.ndarray]) -> int:
    if len(images) <= 1:
        return 0
    best_idx = 0
    best_score = -1.0
    for idx, img in enumerate(images):
        h, w = img.shape[:2]
        roi = img[h // 6 : (5 * h) // 6, w // 6 : (5 * w) // 6]
        if roi.size == 0:
            roi = img
        small = cv2.resize(roi, (128, 128), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY) if small.ndim == 3 else small
        score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        if score > best_score:
            best_score = score
            best_idx = idx
    return best_idx


def _analyze_pose_for_subject(pose_estimator, image: np.ndarray, bbox: Optional[Sequence[float]] = None):
    """Analyze head pose for the locked primary subject, remaining compatible with 1-arg test stubs."""
    try:
        return pose_estimator.analyze(image, target_bbox=bbox)
    except TypeError:
        return pose_estimator.analyze(image)


def _verify_burst_liveness_and_pose(
    face,
    images: Sequence[np.ndarray],
    bboxes: Sequence,
    template_result: dict,
    *,
    expected_challenge_motion: Optional[str] = None,
    agg_liveness: Optional[float] = None,
    fast_track: bool = False,
):
    """Evaluate face-region temporal motion, physical spoof cues, active motion, and Step-Up Challenge."""
    suspected_emp = template_result.get("employee_id")
    if face.liveness_enabled and len(images) >= 2:
        face_ok, _, _ = check_face_region_liveness(
            images,
            bboxes,
            min_face_diff=face.settings.liveness_min_face_diff,
            min_face_ratio=face.settings.liveness_min_face_ratio,
        )
        if not face_ok:
            return {
                **template_result,
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "suspected_employee_id": suspected_emp,
                "spoof_detail": "frozen_face_region",
                "reason": "spoof",
            }

    cue_suspicious = False
    cue_detail = ""
    if face.liveness_enabled and face.settings.spoof_cues_enabled and bboxes:
        cue_rep = evaluate_physical_spoof_cues(images, bboxes)
        if cue_rep.hard_spoof and expected_challenge_motion is None:
            return {
                **template_result,
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "suspected_employee_id": suspected_emp,
                "spoof_detail": ",".join(cue_rep.cues) or "physical_spoof_cue",
                "reason": "spoof",
            }
        if cue_rep.suspicious:
            cue_suspicious = True
            cue_detail = ",".join(cue_rep.cues)

    if face.liveness_enabled and face.settings.active_liveness_required and len(images) >= 2:
        if face.pose_estimator is None:
            return {
                **template_result,
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "reason": "liveness_unavailable",
            }
        try:
            poses = [
                _analyze_pose_for_subject(
                    face.pose_estimator,
                    img,
                    bboxes[idx] if idx < len(bboxes) else None,
                )
                for idx, img in enumerate(images)
            ]
        except (ValueError, RuntimeError):
            return {
                **template_result,
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "reason": "low_quality",
            }

        if expected_challenge_motion is not None:
            passed_challenge, _ = verify_challenge_motion(poses, expected_challenge_motion)
            if not passed_challenge:
                return {
                    **template_result,
                    "matched": False,
                    "employee_id": None,
                    "full_name": None,
                    "suspected_employee_id": suspected_emp,
                    "spoof_detail": f"challenge_failed:{expected_challenge_motion}",
                    "reason": "spoof",
                }
        elif not fast_track:
            # Legacy non-fast-track bursts (raw API calls without Web Worker Smart Trigger)
            # retain the 1.5-deg pose-motion check; Fast-Track bursts intentionally capture a
            # stabilized 170ms window (~0.1-0.5 deg natural sway) and rely on high-confidence
            # passive ensemble + face-region motion + physical cues (or Step-Up Challenge if gray).
            motion_ok, _ = check_active_pose_motion(poses, min_delta_deg=1.5)
            if not motion_ok:
                return {
                    **template_result,
                    "matched": False,
                    "employee_id": None,
                    "full_name": None,
                    "suspected_employee_id": suspected_emp,
                    "spoof_detail": "static_pose",
                    "reason": "spoof",
                }

    # Adaptive Step-Up Trigger:
    # If no server challenge has been completed yet, and EITHER passive liveness sits in the
    # suspicious gray band `[liveness_low_threshold, liveness_high_threshold)` OR a physical
    # screen/border cue fired, demand a randomized one-time server challenge!
    if face.liveness_enabled and expected_challenge_motion is None:
        in_liveness_gray_band = (
            agg_liveness is not None
            and agg_liveness < face.settings.liveness_high_threshold
        )
        if in_liveness_gray_band or cue_suspicious:
            return {
                **template_result,
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "suspected_employee_id": suspected_emp,
                "liveness_score": agg_liveness,
                "spoof_detail": cue_detail or "liveness_gray_zone",
                "reason": "challenge_required",
            }
    return None


def recognize_group(
    face,
    images,
    device_id: str = "",
    lat=None,
    lon=None,
    *,
    branch_id: str = "",
    fast_track: bool = False,
    expected_challenge_motion: Optional[str] = None,
):
    if face.liveness_enabled and len(images) >= 2:
        temporal_ok, _ = check_temporal_liveness(
            images,
            min_mean_abs_diff=face.settings.liveness_min_temporal_diff,
        )
        if not temporal_ok:
            return {
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "similarity": 0.0,
                "reason": "spoof",
                "spoof_detail": "frozen_frames",
                "bbox": None,
                "secondary_bboxes": [],
                "occlusions": [],
                "lighting_condition": "normal",
                "lighting_adjusted": False,
                "threshold_zone": None,
                "liveness_score": 0.0,
                "distance_m": None,
                "timestamp": face.clock().astimezone(timezone.utc).isoformat(),
                "gallery_version": face.gallery_version,
                "recorded": False,
            }

    can_fast_track = (
        fast_track
        and len(images) >= 2
        and face.engine is not None
        and hasattr(face.engine, "embed_aligned_face")
    )
    if can_fast_track:
        key_idx = _select_sharpest_frame_index(images)
        key_res = face.recognize(images[key_idx], device_id, lat, lon, branch_id=branch_id)
        if key_res["matched"] and key_res.get("threshold_zone") == "high":
            bboxes = [None] * len(images)
            bboxes[key_idx] = key_res["bbox"]
            liveness_scores = (
                [key_res["liveness_score"]] if key_res.get("liveness_score") is not None else []
            )
            companion_failed = None
            low_cut = min(face.settings.liveness_low_threshold, face.settings.liveness_threshold)
            with face.lock:
                for idx, img in enumerate(images):
                    if idx == key_idx:
                        continue
                    comp_face, comp_rep = face.engine.extract_single_face(
                        img,
                        require_single_face=True,
                        check_quality=True,
                        adaptive_lighting=face.settings.adaptive_lighting_enabled,
                        extract_embedding=False,
                    )
                    if comp_face is None or not comp_rep.is_valid:
                        companion_failed = {
                            **key_res,
                            "matched": False,
                            "employee_id": None,
                            "full_name": None,
                            "reason": (
                                "multiple_faces"
                                if comp_rep and "multiple_faces" in comp_rep.reasons
                                else "no_face"
                                if comp_face is None
                                else "low_quality"
                            ),
                        }
                        break
                    bboxes[idx] = [float(v) for v in comp_face.bbox]
                    if face.liveness_enabled:
                        liv = face.liveness_detector.evaluate(img, comp_face.bbox, threshold=low_cut)
                        liveness_scores.append(liv.score)
                        if not liv.passed:
                            companion_failed = {
                                **key_res,
                                "matched": False,
                                "employee_id": None,
                                "full_name": None,
                                "suspected_employee_id": key_res.get("employee_id"),
                                "liveness_score": liv.score,
                                "spoof_detail": "passive_liveness_low",
                                "reason": "spoof",
                            }
                            break
            if companion_failed is not None:
                companion_failed.pop("gray_candidate_id", None)
                return companion_failed
            agg_liv = min(liveness_scores) if liveness_scores else None
            liveness_err = _verify_burst_liveness_and_pose(
                face,
                images,
                bboxes,
                key_res,
                expected_challenge_motion=expected_challenge_motion,
                agg_liveness=agg_liv,
                fast_track=True,
            )
            if liveness_err is not None:
                liveness_err.pop("gray_candidate_id", None)
                return liveness_err
            final = {**key_res, "liveness_score": agg_liv}
            final.pop("gray_candidate_id", None)
            return final
        if key_res.get("threshold_zone") != "gray":
            key_res.pop("gray_candidate_id", None)
            return key_res

    results = [
        face.recognize(image, device_id, lat, lon, branch_id=branch_id) for image in images
    ]
    hard_failed = next(
        (r for r in results if not r["matched"] and r.get("threshold_zone") != "gray"),
        None,
    )
    if hard_failed is not None:
        cleaned = dict(hard_failed)
        cleaned.pop("gray_candidate_id", None)
        return cleaned

    candidate_ids = {
        r["employee_id"] if r["matched"] else r.get("gray_candidate_id") for r in results
    }
    if len(candidate_ids) != 1 or None in candidate_ids:
        cleaned = {
            **results[-1],
            "matched": False,
            "employee_id": None,
            "full_name": None,
            "reason": "unstable_identity",
        }
        cleaned.pop("gray_candidate_id", None)
        return cleaned

    emp_id = next(iter(candidate_ids))
    any_gray = any(r.get("threshold_zone") == "gray" for r in results)

    if any_gray:
        mean_sim = sum(r["similarity"] for r in results) / len(results)
        emp_branch = face.employee_branches.get(emp_id, "")
        branch_ok = not branch_id or not emp_branch or (emp_branch == branch_id)
        if len(results) < 2 or mean_sim < (face.settings.threshold_low + 0.02) or not branch_ok:
            cleaned = {
                **results[-1],
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "similarity": round(min(r["similarity"] for r in results), 4),
                "reason": "below_threshold",
                "threshold_zone": "rejected",
            }
            cleaned.pop("gray_candidate_id", None)
            return cleaned

    liveness_scores = [
        r["liveness_score"] for r in results if r.get("liveness_score") is not None
    ]
    agg_liveness = min(liveness_scores) if liveness_scores else None
    template_res = {
        **results[-1],
        "employee_id": emp_id,
        "full_name": face.names.get(emp_id, emp_id),
    }

    liveness_err = _verify_burst_liveness_and_pose(
        face,
        images,
        [r["bbox"] for r in results],
        template_res,
        expected_challenge_motion=expected_challenge_motion,
        agg_liveness=agg_liveness,
        fast_track=fast_track,
    )
    if liveness_err is not None:
        liveness_err.pop("gray_candidate_id", None)
        return liveness_err

    final_res = {
        **template_res,
        "matched": True,
        "reason": "accepted",
        "threshold_zone": "gray_promoted" if any_gray else "high",
        "similarity": round(min(result["similarity"] for result in results), 4),
        "liveness_score": agg_liveness,
    }
    final_res.pop("gray_candidate_id", None)
    return final_res


def record_attendance(db, face, result, device_id, scan_type, actor="kiosk", *, clock):
    """Serialize duplicate checks and persist one canonical attendance record + assignment."""
    if not result["matched"]:
        return result
    from hrm.api import record_event
    from hrm.core import VN

    db.rollback()
    with face.lock:
        try:
            begin_write(db)
            now_dt = clock().astimezone(VN)
            previous = db.scalar(
                select(AttendanceRecord)
                .where(
                    AttendanceRecord.employee_id == result["employee_id"],
                    AttendanceRecord.scan_type == scan_type,
                    AttendanceRecord.timestamp > now_dt.timestamp() - 60,
                )
                .order_by(AttendanceRecord.id.desc())
            )
            if previous:
                db.rollback()
                return {**result, "reason": "duplicate", "recorded": False}
            event = record_event(
                db,
                result["employee_id"],
                scan_type,
                now_dt.isoformat(),
                actor,
                "FACE",
                device_id=device_id,
                similarity=result["similarity"],
            )
            db.commit()
        except Exception:
            db.rollback()
            raise
    return {
        **result,
        "recorded": True,
        "reason": "accepted",
        "status_msg": f"Đã ghi {scan_type} · ca {event['shift_id']}",
        "timestamp": event["ts"],
    }


@router.post("/challenge", response_model=ChallengePrompt)
def create_challenge(
    request: Request,
    payload: ChallengeCreateRequest = Body(...),
    db=Depends(get_db),
    account=Depends(require_operator),
):
    from repository import read_csv

    same_origin(request)
    settings = request.app.state.settings
    device_id = payload.device_id.strip()
    device = next(
        (d for d in read_csv(settings.data_dir / "clean/devices.csv") if d["device_id"] == device_id),
        None,
    )
    if not device:
        raise HTTPException(422, "Thiết bị Kiosk chưa được đăng ký")
    now_ts = request.app.state.clock().timestamp()
    return issue_liveness_challenge(
        db,
        device_id,
        ttl_sec=settings.active_liveness_challenge_ttl,
        now_ts=now_ts,
        preferred_motion=payload.preferred_motion,
    )


@router.post("/recognize", response_model=RecognizeResponse)
async def recognize(
    request: Request,
    files: list[UploadFile] | None = File(None),
    file: UploadFile | None = File(None),
    device_id: str = Form(..., min_length=1, max_length=80),
    scan_type: str = Form(...),
    lat: float | None = Form(None),
    lon: float | None = Form(None),
    fast_track: bool = Form(False),
    challenge_token: str | None = Form(None),
    db=Depends(get_db),
    account=Depends(require_operator),
):
    from repository import read_csv
    from routers.employees import receive_recognition_images
    from services.geofence import GEOFENCE_RADIUS_M, haversine_m

    same_origin(request)
    scan_type = scan_type.strip().upper()
    if scan_type not in {"IN", "OUT"}:
        raise HTTPException(422, "scan_type phải là IN hoặc OUT")
    if (lat is None) != (lon is None) or (
        lat is not None and (not -90 <= lat <= 90 or not -180 <= lon <= 180)
    ):
        raise HTTPException(422, "Tọa độ không hợp lệ")

    if lat is None or lon is None or not math.isfinite(lat) or not math.isfinite(lon):
        raise HTTPException(422, "Cần tọa độ GPS hợp lệ; cho phép trình duyệt truy cập vị trí")
    settings = request.app.state.settings
    device = next(
        (d for d in read_csv(settings.data_dir / "clean/devices.csv") if d["device_id"] == device_id),
        None,
    )
    branch = next(
        (
            b
            for b in read_csv(settings.data_dir / "clean/branches.csv")
            if device and b["branch_id"] == device["branch_id"]
        ),
        None,
    )
    if not branch:
        raise HTTPException(422, "Thiết bị hoặc chi nhánh chưa được đăng ký")
    try:
        distance = haversine_m(lat, lon, float(branch["lat"]), float(branch["lon"]))
    except (KeyError, ValueError):
        raise HTTPException(422, "Chi nhánh chưa có tọa độ hợp lệ")
    if not math.isfinite(distance) or distance > GEOFENCE_RADIUS_M:
        raise HTTPException(403, "Ngoài vùng chấm công của chi nhánh")

    upload_list = files or ([file] if file is not None else [])
    if not upload_list:
        raise HTTPException(422, "Chưa gửi ảnh nhận diện")

    clock = request.app.state.clock
    now_dt = clock().astimezone(timezone.utc)
    now_ts = now_dt.timestamp()
    face = request.app.state.face
    face.ensure_gallery_fresh(db)
    if face.engine is None:
        raise HTTPException(503, "Model nhận diện chưa sẵn sàng; kiểm tra /api/health")

    expected_motion: Optional[str] = None
    if challenge_token is not None and challenge_token.strip():
        expected_motion = consume_liveness_challenge(
            db, challenge_token.strip(), device_id, now_ts=now_ts
        )
        if expected_motion is None:
            log_security_event(
                db,
                timestamp=now_ts,
                device_id=device_id,
                branch_id=branch["branch_id"],
                event_type="challenge_invalid",
                reason_detail="token_expired_reused_or_wrong_device",
            )
            return {
                "matched": False,
                "employee_id": None,
                "full_name": None,
                "similarity": 0.0,
                "reason": "challenge_invalid",
                "timestamp": now_dt.isoformat(),
                "gallery_version": face.gallery_version,
                "recorded": False,
            }

    images = await receive_recognition_images(upload_list, settings)
    result = await run_in_threadpool(
        recognize_group,
        face,
        images,
        device_id,
        lat,
        lon,
        branch_id=branch["branch_id"],
        fast_track=fast_track,
        expected_challenge_motion=expected_motion,
    )

    if result.get("reason") == "challenge_required":
        prompt = issue_liveness_challenge(
            db,
            device_id,
            ttl_sec=settings.active_liveness_challenge_ttl,
            now_ts=now_ts,
        )
        result["challenge"] = prompt
        result.pop("spoof_detail", None)
        result.pop("suspected_employee_id", None)
        return result

    if result.get("reason") == "spoof":
        detail = str(result.pop("spoof_detail", "") or "spoof_detected")
        suspected_emp = result.pop("suspected_employee_id", None)
        event_type = "challenge_failed" if detail.startswith("challenge_failed") else "spoof_attempt"
        await run_in_threadpool(
            log_security_event,
            db,
            timestamp=now_ts,
            device_id=device_id,
            branch_id=branch["branch_id"],
            event_type=event_type,
            reason_detail=detail,
            liveness_score=result.get("liveness_score"),
            similarity=result.get("similarity"),
            suspected_employee_id=suspected_emp,
        )
        await manager.broadcast(
            {
                "event": "security_alert",
                "device_id": device_id,
                "branch_id": branch["branch_id"],
                "event_type": event_type,
                "reason_detail": detail,
                "liveness_score": result.get("liveness_score"),
                "timestamp": result.get("timestamp"),
            }
        )
        return result

    result.pop("spoof_detail", None)
    result.pop("suspected_employee_id", None)
    result = await run_in_threadpool(
        record_attendance,
        db,
        face,
        result,
        device_id,
        scan_type,
        account.username,
        clock=clock,
    )
    if result.get("recorded"):
        await manager.broadcast(
            {
                "event": "attendance",
                "employee_id": result["employee_id"],
                "full_name": result["full_name"],
                "scan_type": scan_type,
                "status_msg": result.get("status_msg"),
                "timestamp": result["timestamp"],
            }
        )
    return result
