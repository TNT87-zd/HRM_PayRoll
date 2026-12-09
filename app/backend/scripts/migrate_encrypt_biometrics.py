"""Idempotent, resumable migration to encrypt existing plaintext biometric embeddings with AES-256-GCM.

Usage:
    HRM_BIOMETRIC_KEY_FILE=/path/to/biometric.key .venv/bin/python app/backend/scripts/migrate_encrypt_biometrics.py --dry-run
    HRM_BIOMETRIC_KEY_FILE=/path/to/biometric.key .venv/bin/python app/backend/scripts/migrate_encrypt_biometrics.py
    HRM_BIOMETRIC_KEY_FILE=/path/to/new.key HRM_BIOMETRIC_KEY_ID=v2 HRM_BIOMETRIC_KEY_FILE_PREVIOUS=v1=/path/to/old.key \
        .venv/bin/python app/backend/scripts/migrate_encrypt_biometrics.py --reencrypt-active-key
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import numpy as np
from sqlalchemy import select

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "app/backend/src"))

from config import Settings
from cv.matching import validate_embeddings
from database import Base, begin_write, bump_counter, open_database
from models import Counter, FaceSample, FaceTemplate
from services.biometric_crypto import (
    BiometricDecryptionError,
    BiometricEncryptionService,
    is_encrypted_envelope,
)
from services.face_service import GALLERY_COUNTER_NAME


def _envelope_key_id(blob: bytes) -> str | None:
    if not is_encrypted_envelope(blob):
        return None
    key_id_len = blob[5]
    return blob[6 : 6 + key_id_len].decode("utf-8")


def migrate_biometric_encryption(
    db,
    crypto: BiometricEncryptionService,
    *,
    dry_run: bool = False,
    reencrypt_active_key: bool = False,
) -> dict:
    """Encrypt plaintext FaceTemplate.vectors and FaceSample.embedding rows idempotently."""
    if not crypto.configured:
        raise RuntimeError("BiometricEncryptionService chưa được cấu hình khoá active (HRM_BIOMETRIC_KEY_FILE)")

    summary = {
        "dry_run": dry_run,
        "active_key_id": crypto.active_key_id,
        "templates_encrypted": 0,
        "templates_reencrypted": 0,
        "templates_skipped": 0,
        "samples_encrypted": 0,
        "samples_reencrypted": 0,
        "samples_skipped": 0,
    }

    if not dry_run:
        begin_write(db)

    templates = db.scalars(select(FaceTemplate)).all()
    for tmpl in templates:
        blob = bytes(tmpl.vectors)
        if is_encrypted_envelope(blob):
            # Verify existing ciphertext is readable under configured active/previous keys.
            vectors = crypto.decrypt_vectors(blob, vector_count=tmpl.vector_count)
            validate_embeddings(vectors, batch=True)
            if reencrypt_active_key and _envelope_key_id(blob) != crypto.active_key_id:
                if not dry_run:
                    tmpl.vectors = crypto.encrypt_vectors(vectors)
                summary["templates_reencrypted"] += 1
            else:
                summary["templates_skipped"] += 1
            continue

        expected_bytes = tmpl.vector_count * 512 * 4
        if len(blob) != expected_bytes:
            raise BiometricDecryptionError(
                f"FaceTemplate {tmpl.id}: kích thước byte ({len(blob)}) không khớp plaintext ({expected_bytes}) hay envelope HBIO"
            )
        vectors = np.frombuffer(blob, dtype=np.float32).reshape(tmpl.vector_count, 512).copy()
        validate_embeddings(vectors, batch=True)
        if not dry_run:
            tmpl.vectors = crypto.encrypt_vectors(vectors)
        summary["templates_encrypted"] += 1

    samples = db.scalars(select(FaceSample)).all()
    for sample in samples:
        blob = bytes(sample.embedding)
        if is_encrypted_envelope(blob):
            vec = crypto.decrypt_vectors(blob, vector_count=1)
            validate_embeddings(vec, batch=False)
            if reencrypt_active_key and _envelope_key_id(blob) != crypto.active_key_id:
                if not dry_run:
                    sample.embedding = crypto.encrypt_vectors(vec)
                summary["samples_reencrypted"] += 1
            else:
                summary["samples_skipped"] += 1
            continue

        if len(blob) != 512 * 4:
            raise BiometricDecryptionError(
                f"FaceSample {sample.id}: kích thước byte ({len(blob)}) không khớp plaintext 512-D float32"
            )
        vec = np.frombuffer(blob, dtype=np.float32).reshape(512).copy()
        validate_embeddings(vec, batch=False)
        if not dry_run:
            sample.embedding = crypto.encrypt_vectors(vec)
        summary["samples_encrypted"] += 1

    changed = (
        summary["templates_encrypted"]
        + summary["templates_reencrypted"]
        + summary["samples_encrypted"]
        + summary["samples_reencrypted"]
    )
    if not dry_run:
        if changed > 0:
            bump_counter(db, Counter, GALLERY_COUNTER_NAME)
        db.commit()
    else:
        db.rollback()
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="Kiểm tra và đếm bản ghi cần mã hoá mà không ghi DB")
    parser.add_argument(
        "--reencrypt-active-key",
        action="store_true",
        help="Mã hoá lại cả các bản ghi đang dùng khoá cũ sang khoá active mới (key rotation)",
    )
    args = parser.parse_args()

    settings = Settings()
    crypto = BiometricEncryptionService.from_settings(settings)
    engine, factory = open_database(settings.database_url)
    Base.metadata.create_all(engine)
    try:
        with factory() as db:
            report = migrate_biometric_encryption(
                db,
                crypto,
                dry_run=args.dry_run,
                reencrypt_active_key=args.reencrypt_active_key,
            )
            print(json.dumps(report, ensure_ascii=False, indent=2))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
