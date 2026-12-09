# Spec v2.0: Nâng cấp Toàn diện Bảo mật, Hiệu năng, Thị giác Máy tính & Chống Giả mạo — Face Enrollment & Face Attendance

- **Status:** Approved — v2.0 (Unified Security + CV/UX Upgrade)
- **Ngày cập nhật:** 2026-12-08
- **Phạm vi hợp nhất:** Kế thừa toàn bộ 3 ADR bảo mật/đồng thời của bản v1 (`ADR-001` Concurrency & Counter Cache, `ADR-002` AES-256-GCM Encryption, `ADR-003` Biometric Retention) và tích hợp kiến trúc CV/UX mới giải quyết 7 bài toán vận hành thực tế.

---

## 1. Mục tiêu Thiết kế v2.0

| # | Nhóm vấn đề | Giải pháp kiến trúc v2.0 |
|---|---|---|
| 1 | Tốc độ nhận diện & đăng ký | Tự động bật `CUDA`/`CoreML`/`CPU` ONNX; RAM Gallery Cache theo `Counter("face_gallery_version")`; Web Worker Smart Trigger ở Kiosk + Single-Best-Frame ArcFace (< 0.8s); Đăng ký quét mượt 3 hướng chính / 5 mẫu (~4–6s, `vector_count=6`, tương thích ngược `vector_count=11`) |
| 2 | Thiếu sáng, ngược sáng, chói sáng | Kiosk tự bật **Screen Fill-Light** khi mặt tối/ngược sáng; đo riêng bầu dục tâm mặt vs nền ngoài; tách nhánh ảnh gốc cho MiniFASNet và nhánh Adaptive Gamma + LAB-L CLAHE + nén vùng lóa cho ArcFace |
| 3 | Ảnh in, ảnh điện thoại, video quay sẵn | Phòng thủ Thích ứng Đa lớp: MiniFASNet Ensemble + `check_face_region_liveness` + `cv/spoof_cues.py` (FFT Moiré, viền khung phẳng, thị sai 3D mũi–má) + **Step-Up Random Challenge 1 lần** (`FaceLivenessChallenge`, TTL 10–12s, tiêu thụ nguyên tử) khi rơi vào vùng nghi ngờ |
| 4 | Vật che khuất (khẩu trang, kính râm, tóc, tay) | Model nhẹ **BiSeNet Face Parsing ONNX** (`cv/face_parsing.py`) phân tích theo vùng ngữ nghĩa: `occluded_mask`, `occluded_sunglasses`, `occluded_hair` (chỉ khi che mắt hoặc >25% mặt trong), `occluded_hand`, tách riêng khỏi lỗi lệch góc `extreme_pose`; hỗ trợ thông báo gộp đa vật che |
| 5 | Khung hình có 2–3 người | **Primary Subject Lock**: tính điểm ưu tiên theo diện tích & khoảng cách tâm vòng ngắm; tự động chấm cho 1 người chính ở gần/tâm (bỏ qua người xếp hàng phía sau), chỉ chặn `multiple_faces_contention` khi >=2 người đứng ngang hàng cùng tranh vùng tâm |
| 6 | Phân biệt Kính cận vs Kính râm | Đo độ xuyên sáng hốc mắt ($R_{\text{luma}}$), tương phản củng mạc–mống mắt ($C_{\text{eye}}$) và tỷ lệ lóa ($G_{\text{eye}}$) bên trong vùng `eye_g`: chấp nhận `clear_eyeglasses` cả khi Đăng ký & Chấm công, tách riêng cảnh báo `eyeglass_glare` và `occluded_sunglasses` |
| 7 | Ngưỡng nhận diện & hiệu chỉnh | Điểm gộp `0.5 * Centroid + 0.5 * Top2_Samples`; **Ngưỡng Kép (Dual-Threshold)** (`T_high`, `T_low`) kết hợp bầu chọn đa frame + đối chiếu chi nhánh ở vùng xám; công cụ `scripts/calibrate_face_thresholds.py` xuất ROC, `TAR@FAR<=0.1%`, EER và `APCER/BPCER` |
| 8 | Bảo mật sinh trắc & hậu kiểm gian lận | Mã hoá AES-256-GCM (`BiometricEncryptionService`, envelope `HBIO\x01`, hỗ trợ xoay khoá); xoá ảnh crop sau `commit()`; `begin_write(db)` nguyên tử; ghi log `FaceSecurityEvent` (chỉ metadata, không lưu ảnh) đẩy cảnh báo lên HR Dashboard; hướng dẫn gặp Quản lý xác nhận thủ công sau >=3 lần thất bại |

---

## 2. Hợp đồng Dữ liệu, Bảo mật & Concurrency

### 2.1. Envelope Mã hoá Sinh trắc (ADR-002)
- Lưu trực tiếp trong cột `LargeBinary` hiện có (`FaceTemplate.vectors`, `FaceSample.embedding`):
  `b"HBIO" (4B) || version=0x01 (1B) || key_id_len (1B) || key_id (UTF-8) || nonce (12B) || ciphertext+tag`
- Khoá đọc từ `HRM_BIOMETRIC_KEY_FILE` + `HRM_BIOMETRIC_KEY_ID` (và `HRM_BIOMETRIC_KEY_FILE_PREVIOUS` khi xoay khoá). Fail-closed tuyệt đối khi thiếu/sai khoá hoặc dữ liệu bị sửa đổi.
- Script `app/backend/scripts/migrate_encrypt_biometrics.py` hỗ trợ `--dry-run`, idempotent, resumable.

### 2.2. Gallery Cache & Nguyên tử hoá Transaction (ADR-001)
- Bảng `Counter` giữ dòng `name="face_gallery_version"`.
- `enrollment_service.commit()` gọi `begin_write(db)` -> nạp gallery mới nhất kiểm tra trùng danh tính -> ghi `FaceTemplate` mã hoá -> tăng `face_gallery_version` -> `db.commit()` -> xoá thư mục ảnh crop (`ADR-003`).
- Mọi thao tác đổi `employment_status`, retire/xoá template đều tăng `face_gallery_version` trong cùng transaction.
- `FaceService.ensure_gallery_fresh(db)` kiểm tra nhanh `Counter.value` trước mỗi lượt nhận diện; chỉ giải mã nạp lại RAM khi version thay đổi.

### 2.3. Bảng Challenge & Sự kiện Bảo mật
- `face_liveness_challenges`: `token (PK)`, `device_id`, `expected_motion` (`turn_left` | `turn_right` | `blink` | `smile`), `created_at`, `expires_at`, `consumed_at` (tiêu thụ bằng `UPDATE ... WHERE consumed_at IS NULL AND expires_at > :now`).
- `face_security_events`: `id (PK)`, `timestamp`, `device_id`, `branch_id`, `event_type`, `reason_detail`, `liveness_score`, `similarity`, `suspected_employee_id` (không lưu ảnh khuôn mặt).
