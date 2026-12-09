"""Phase 1 tests: AES-256-GCM biometric encryption, key rotation, migration, Gallery Counter RAM cache,
DB-level multi-connection concurrency, post-commit crop deletion recovery, and fast 5-sample 3-pose enrollment."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import sys
import time
import uuid

import numpy as np
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from config import Settings
from migrate_encrypt_biometrics import migrate_biometric_encryption
from models import Counter, Employee, EnrollmentSession, FaceSample, FaceTemplate
from services.biometric_crypto import (
    BiometricDecryptionError,
    BiometricEncryptionService,
    BiometricKeyMissingError,
    is_encrypted_envelope,
)
from services.face_service import FaceService, GALLERY_COUNTER_NAME
from test_enrollment import completed, env, picture, profile, start, upload


def test_aes_gcm_roundtrip_fail_closed_and_key_rotation(tmp_path):
    key_v1 = os.urandom(32)
    key_v2 = os.urandom(32)
    key_v1_path = tmp_path / "v1.key"
    key_v2_path = tmp_path / "v2.key"
    key_v1_path.write_bytes(key_v1)
    key_v2_path.write_text(key_v2.hex() + "\n", encoding="utf-8")

    crypto_v1 = BiometricEncryptionService(active_key=key_v1, active_key_id="v1")
    vecs = np.linalg.qr(np.random.default_rng(7).standard_normal((512, 6)))[0].T.astype(np.float32)

    envelope = crypto_v1.encrypt_vectors(vecs)
    assert is_encrypted_envelope(envelope)
    assert vecs.tobytes()[:32] not in envelope
    recovered = crypto_v1.decrypt_vectors(envelope, vector_count=6)
    assert np.allclose(recovered, vecs)

    # 1-byte tampering -> fail-closed
    tampered = bytearray(envelope)
    tampered[-5] ^= 0xFF
    with pytest.raises(BiometricDecryptionError):
        crypto_v1.decrypt_vectors(bytes(tampered), vector_count=6)

    # Plaintext bytes must never be accepted by decrypt
    with pytest.raises(BiometricDecryptionError):
        crypto_v1.decrypt_vectors(vecs.tobytes(), vector_count=6)

    # Wrong key / missing previous key -> fail-closed
    crypto_wrong = BiometricEncryptionService(active_key=os.urandom(32), active_key_id="v1")
    with pytest.raises(BiometricDecryptionError):
        crypto_wrong.decrypt_vectors(envelope, vector_count=6)

    # Unconfigured service -> fail-closed
    unconfigured = BiometricEncryptionService(active_key=None)
    with pytest.raises(BiometricKeyMissingError):
        unconfigured.encrypt_vectors(vecs)
    with pytest.raises(BiometricKeyMissingError):
        unconfigured.decrypt_vectors(envelope)

    # Key rotation: v2 active + v1 in previous_keys reads old v1 data and writes v2 data
    settings_rot = Settings(
        storage_dir=tmp_path / "priv",
        biometric_key_file=key_v2_path,
        biometric_key_id="v2",
        biometric_key_file_previous=f"v1={key_v1_path}",
    )
    crypto_rot = BiometricEncryptionService.from_settings(settings_rot)
    assert np.allclose(crypto_rot.decrypt_vectors(envelope, vector_count=6), vecs)
    env_v2 = crypto_rot.encrypt_vectors(vecs)
    crypto_v2_only = BiometricEncryptionService(active_key=key_v2, active_key_id="v2")
    assert np.allclose(crypto_v2_only.decrypt_vectors(env_v2, vector_count=6), vecs)


def test_plaintext_migration_is_idempotent_and_supports_rotation(env, tmp_path):
    app, client, *_ = env
    emp_id = profile(client).json()["employee_id"]
    sess = completed(env, emp_id)

    # Simulate legacy plaintext rows in DB
    plain_mat = np.eye(6, 512, dtype=np.float32)
    plain_vec = np.eye(1, 512, dtype=np.float32)[0]
    with app.state.session_factory() as db:
        tmpl = db.scalar(select(FaceTemplate).where(FaceTemplate.session_id == sess["session_id"]))
        tmpl.vectors = plain_mat.tobytes()
        tmpl.vector_count = 6
        sample = db.scalars(select(FaceSample).where(FaceSample.session_id == sess["session_id"])).first()
        sample.embedding = plain_vec.tobytes()
        db.commit()

    # Before migration, FaceService must fail-closed on unencrypted template
    with pytest.raises(BiometricDecryptionError):
        app.state.face.load_gallery()

    with app.state.session_factory() as db:
        dry = migrate_biometric_encryption(db, app.state.biometric_crypto, dry_run=True)
        assert dry["templates_encrypted"] == 1 and dry["samples_encrypted"] == 1

    with app.state.session_factory() as db:
        first_run = migrate_biometric_encryption(db, app.state.biometric_crypto)
        assert first_run["templates_encrypted"] == 1
        assert first_run["samples_encrypted"] == 1
        second_run = migrate_biometric_encryption(db, app.state.biometric_crypto)
        assert second_run["templates_encrypted"] == 0
        assert second_run["templates_skipped"] >= 1

    app.state.face.load_gallery()
    assert app.state.face.gallery[emp_id].shape == (6, 512)


def test_gallery_ram_cache_hit_miss_and_invalidation(env):
    app, client, *_ = env
    emp_id = profile(client).json()["employee_id"]
    completed(env, emp_id)

    face = app.state.face
    with app.state.session_factory() as db:
        face.ensure_gallery_fresh(db)
        loads_before = face.db_load_count
        # Repeated ensure_gallery_fresh without DB mutation -> cache HIT (0 full reloads)
        for _ in range(5):
            face.ensure_gallery_fresh(db)
        assert face.db_load_count == loads_before

    # Deactivating employee bumps Counter(face_gallery_version) and invalidates cache immediately
    assert client.patch(f"/api/employees/{emp_id}", json={"employment_status": "inactive"}).status_code == 200
    assert emp_id not in face.gallery
    assert face.db_load_count > loads_before


def test_fast_5_sample_3_direction_enrollment_and_crop_crash_recovery(env):
    app, client, *_ = env
    emp_id = profile(client).json()["employee_id"]
    session = start(client, emp_id)

    # Fast 5-sample sweep across only 3 directions (2 front + 2 left + 1 right — no up/down!)
    fast_poses = ["front", "front", "left", "left", "right"]
    res, *_ = upload(env, emp_id, session, poses=fast_poses)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "ready_to_commit"
    assert body["sample_count"] == 5

    committed = client.post(f'/api/employees/{emp_id}/face/sessions/{session["session_id"]}/commit')
    assert committed.status_code == 200, committed.text
    assert committed.json()["ready"] is True
    assert app.state.face.gallery[emp_id].shape == (6, 512)

    # Simulate crash right after DB commit before crop folder was unlinked: recreate folder & run cleanup()
    orphan_dir = app.state.enrollment.path(f'face/enrollments/{emp_id}/{session["session_id"]}')
    orphan_dir.mkdir(parents=True, exist_ok=True)
    (orphan_dir / "leftover.jpg").write_bytes(b"crop")
    with app.state.session_factory() as db:
        app.state.enrollment.cleanup(db)
    assert not orphan_dir.exists()
    assert emp_id in app.state.face.gallery


def test_concurrent_duplicate_identity_commit_across_independent_db_connections(env):
    app, client, *_ = env
    emp_a = profile(client).json()["employee_id"]
    emp_b = profile(client).json()["employee_id"]

    sess_a = start(client, emp_a)
    sess_b = start(client, emp_b)
    upload(env, emp_a, sess_a, poses=["front", "front", "left", "left", "right"])
    upload(env, emp_b, sess_b, poses=["front", "front", "left", "left", "right"])

    def commit_independent(session_id: str):
        with app.state.session_factory() as independent_db:
            sess_obj = independent_db.get(EnrollmentSession, session_id)
            try:
                app.state.enrollment.commit(independent_db, sess_obj)
                return "ok"
            except Exception as exc:
                detail = getattr(exc, "detail", str(exc))
                if isinstance(detail, dict) and detail.get("code") == "duplicate_identity":
                    return "duplicate_identity"
                raise

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = sorted(pool.map(commit_independent, [sess_a["session_id"], sess_b["session_id"]]))

    assert outcomes == ["duplicate_identity", "ok"]
    with app.state.session_factory() as db:
        active_count = sum(
            1 for eid in (emp_a, emp_b) if db.get(Employee, eid).active_template_id is not None
        )
        assert active_count == 1
