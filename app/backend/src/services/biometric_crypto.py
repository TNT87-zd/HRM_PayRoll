"""AES-256-GCM at-rest encryption for biometric embeddings and face templates.

Envelope binary wire format (self-describing, stored inside existing LargeBinary columns):
    MAGIC (4B: b"HBIO")
    || FORMAT_VERSION (1B: 0x01)
    || KEY_ID_LEN (1B: 1..64)
    || KEY_ID (UTF-8 bytes)
    || NONCE (12B random per encryption)
    || CIPHERTEXT + GCM_TAG (N + 16B)

Design invariants (ADR-002):
- Fail-closed: missing key, wrong key, unknown key_id, or 1-bit tampering raises
  `BiometricCryptoError` and NEVER falls back to plaintext.
- Never auto-generates an ephemeral key on process startup/restart.
- Supports key rotation via `previous_keys` (`HRM_BIOMETRIC_KEY_FILE_PREVIOUS`).
"""
from __future__ import annotations

import base64
import os
from pathlib import Path
from typing import Dict, Mapping, Optional

import numpy as np
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ENVELOPE_MAGIC = b"HBIO"
ENVELOPE_VERSION = 1
NONCE_BYTES = 12
GCM_TAG_BYTES = 16
AES_256_KEY_BYTES = 32
DEFAULT_AAD = b"hrm-biometric-v1"


class BiometricCryptoError(RuntimeError):
    """Base error for all biometric key and encryption/decryption failures."""


class BiometricKeyMissingError(BiometricCryptoError):
    """Raised when no valid biometric encryption key is configured or readable."""


class BiometricDecryptionError(BiometricCryptoError):
    """Raised when ciphertext is malformed, unencrypted, tampered, or uses an unknown key."""


def parse_key_bytes(raw: bytes, source: str = "key") -> bytes:
    """Parse a 32-byte AES-256 key from raw binary, 64-char hex, or urlsafe-base64."""
    if len(raw) == AES_256_KEY_BYTES:
        return bytes(raw)
    stripped = raw.strip()
    if len(stripped) == AES_256_KEY_BYTES:
        return bytes(stripped)
    try:
        text = stripped.decode("ascii")
    except UnicodeDecodeError as exc:
        raise BiometricKeyMissingError(
            f"Khoá sinh trắc học không hợp lệ tại {source}: cần 32 byte nhị phân, 64 ký tự hex hoặc base64"
        ) from exc
    if len(text) == 64:
        try:
            decoded = bytes.fromhex(text)
            if len(decoded) == AES_256_KEY_BYTES:
                return decoded
        except ValueError:
            pass
    try:
        padded = text + "=" * (-len(text) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
        if len(decoded) == AES_256_KEY_BYTES:
            return decoded
    except Exception:
        pass
    raise BiometricKeyMissingError(
        f"Độ dài khoá sinh trắc học không hợp lệ tại {source} (cần đúng 32 bytes cho AES-256)"
    )


def load_key_file(path: Path | str) -> bytes:
    target = Path(path)
    if not target.is_file():
        raise BiometricKeyMissingError(f"Không tìm thấy tệp khoá sinh trắc học: {target}")
    try:
        raw = target.read_bytes()
    except OSError as exc:
        raise BiometricKeyMissingError(f"Không đọc được tệp khoá sinh trắc học: {target}") from exc
    if not raw:
        raise BiometricKeyMissingError(f"Tệp khoá sinh trắc học rỗng: {target}")
    return parse_key_bytes(raw, source=str(target))


def parse_previous_key_specs(spec: str) -> Dict[str, bytes]:
    """Parse `HRM_BIOMETRIC_KEY_FILE_PREVIOUS` entries.

    Supported entry formats (comma-separated):
      - `key_id=/path/to/old.key` (explicit key ID)
      - `/path/to/old.key` (key ID defaults to file stem, e.g. `k0.key` -> `k0`)
    """
    keys: Dict[str, bytes] = {}
    if not spec or not spec.strip():
        return keys
    for item in spec.split(","):
        token = item.strip()
        if not token:
            continue
        if "=" in token:
            key_id, raw_path = token.split("=", 1)
            key_id = key_id.strip()
            path = Path(raw_path.strip())
        else:
            path = Path(token)
            key_id = path.stem or "previous"
        if not key_id or len(key_id.encode("utf-8")) > 64:
            raise BiometricKeyMissingError(f"key_id khoá cũ không hợp lệ: {key_id!r}")
        keys[key_id] = load_key_file(path)
    return keys


def is_encrypted_envelope(blob: bytes | memoryview | None) -> bool:
    """Return True if `blob` starts with a structurally valid HBIO v1 header."""
    if not blob:
        return False
    data = bytes(blob)
    if len(data) < 4 + 1 + 1 + 1 + NONCE_BYTES + GCM_TAG_BYTES:
        return False
    if data[:4] != ENVELOPE_MAGIC or data[4] != ENVELOPE_VERSION:
        return False
    key_id_len = data[5]
    if not 1 <= key_id_len <= 64:
        return False
    min_total = 6 + key_id_len + NONCE_BYTES + GCM_TAG_BYTES
    return len(data) >= min_total


class BiometricEncryptionService:
    """AES-256-GCM envelope encryptor/decryptor with key-ID routing for rotation."""

    def __init__(
        self,
        active_key: Optional[bytes] = None,
        active_key_id: str = "v1",
        previous_keys: Optional[Mapping[str, bytes]] = None,
    ) -> None:
        key_id_bytes = active_key_id.encode("utf-8") if active_key_id else b""
        if not 1 <= len(key_id_bytes) <= 64:
            raise BiometricKeyMissingError("HRM_BIOMETRIC_KEY_ID phải dài 1..64 bytes UTF-8")
        self.active_key_id = active_key_id
        self._ciphers: Dict[str, AESGCM] = {}
        self._active_cipher: Optional[AESGCM] = None

        if previous_keys:
            for kid, kbytes in previous_keys.items():
                parsed = parse_key_bytes(kbytes, source=f"previous:{kid}")
                self._ciphers[kid] = AESGCM(parsed)

        if active_key is not None:
            parsed_active = parse_key_bytes(active_key, source=f"active:{active_key_id}")
            self._active_cipher = AESGCM(parsed_active)
            self._ciphers[active_key_id] = self._active_cipher

    @property
    def configured(self) -> bool:
        return self._active_cipher is not None

    @classmethod
    def from_settings(cls, settings) -> "BiometricEncryptionService":
        """Construct from `Settings`; lazy fail-closed if no key file is configured yet.

        If `biometric_key_file` IS configured on `Settings` (non-empty) and the file is
        missing or invalid, raises `BiometricKeyMissingError` immediately. If not set,
        returns an unconfigured instance that fails closed as soon as `encrypt`/`decrypt`
        is invoked (allowing non-biometric endpoints/tests to boot without an unused key).
        """
        key_file = getattr(settings, "biometric_key_file", None)
        key_id = getattr(settings, "biometric_key_id", "v1") or "v1"
        prev_spec = getattr(settings, "biometric_key_file_previous", "") or ""
        previous = parse_previous_key_specs(prev_spec) if prev_spec else {}
        if key_file:
            active_bytes = load_key_file(key_file)
            return cls(active_key=active_bytes, active_key_id=key_id, previous_keys=previous)
        return cls(active_key=None, active_key_id=key_id, previous_keys=previous)

    def encrypt(self, plaintext: bytes | memoryview, *, aad: bytes = DEFAULT_AAD) -> bytes:
        if self._active_cipher is None:
            raise BiometricKeyMissingError(
                "Thiếu khoá mã hoá sinh trắc học (HRM_BIOMETRIC_KEY_FILE); từ chối lưu dữ liệu plaintext"
            )
        raw = bytes(plaintext)
        if not raw:
            raise ValueError("Không thể mã hoá dữ liệu sinh trắc học rỗng")
        key_id_bytes = self.active_key_id.encode("utf-8")
        nonce = os.urandom(NONCE_BYTES)
        ciphertext = self._active_cipher.encrypt(nonce, raw, aad)
        header = ENVELOPE_MAGIC + bytes([ENVELOPE_VERSION, len(key_id_bytes)]) + key_id_bytes
        return header + nonce + ciphertext

    def decrypt(self, envelope: bytes | memoryview, *, aad: bytes = DEFAULT_AAD) -> bytes:
        if not self._ciphers:
            raise BiometricKeyMissingError(
                "Thiếu khoá mã hoá sinh trắc học (HRM_BIOMETRIC_KEY_FILE); từ chối đọc dữ liệu"
            )
        if not envelope:
            raise BiometricDecryptionError("Dữ liệu sinh trắc học rỗng")
        data = bytes(envelope)
        if not is_encrypted_envelope(data):
            raise BiometricDecryptionError(
                "Dữ liệu sinh trắc học không đúng định dạng mã hoá HBIO v1 (từ chối fallback plaintext)"
            )
        key_id_len = data[5]
        offset = 6 + key_id_len
        try:
            key_id = data[6:offset].decode("utf-8")
        except UnicodeDecodeError as exc:
            raise BiometricDecryptionError("Header key_id bị hỏng trong bản ghi sinh trắc học") from exc
        cipher = self._ciphers.get(key_id)
        if cipher is None:
            raise BiometricDecryptionError(
                f"Không tìm thấy khoá giải mã cho key_id={key_id!r} (kiểm tra HRM_BIOMETRIC_KEY_FILE_PREVIOUS)"
            )
        nonce = data[offset : offset + NONCE_BYTES]
        ciphertext = data[offset + NONCE_BYTES :]
        try:
            return cipher.decrypt(nonce, ciphertext, aad)
        except InvalidTag as exc:
            raise BiometricDecryptionError(
                "Giải mã AES-256-GCM thất bại: sai khoá hoặc dữ liệu sinh trắc học đã bị can thiệp"
            ) from exc

    def encrypt_vectors(self, vectors: np.ndarray, *, aad: bytes = DEFAULT_AAD) -> bytes:
        arr = np.ascontiguousarray(vectors, dtype=np.float32)
        return self.encrypt(arr.tobytes(), aad=aad)

    def decrypt_vectors(
        self,
        envelope: bytes | memoryview,
        *,
        vector_count: Optional[int] = None,
        dim: int = 512,
        aad: bytes = DEFAULT_AAD,
    ) -> np.ndarray:
        raw = self.decrypt(envelope, aad=aad)
        elem_bytes = 4 * dim
        if len(raw) == 0 or len(raw) % elem_bytes != 0:
            raise BiometricDecryptionError(
                f"Kích thước byte sau giải mã ({len(raw)}) không chia hết cho vector {dim}-D float32"
            )
        inferred_count = len(raw) // elem_bytes
        if vector_count is not None and inferred_count != vector_count:
            raise BiometricDecryptionError(
                f"Số lượng vector sau giải mã ({inferred_count}) không khớp vector_count={vector_count}"
            )
        arr = np.frombuffer(raw, dtype=np.float32).copy()
        if vector_count == 1 and dim == len(arr):
            return arr.reshape(dim)
        return arr.reshape(inferred_count, dim)
