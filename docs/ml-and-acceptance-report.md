# Báo cáo Đánh giá Kỹ thuật & Trạng thái Nghiệm thu Hệ thống

Cập nhật: **23/11/2026** — tài liệu phản ánh đúng trạng thái thực tế của mã nguồn, dữ liệu, mô hình và hạ tầng trong `HRM_PayRoll` tại thời điểm kiểm thử.

---

## 1. Tóm tắt trạng thái theo từng phân hệ

| Phân hệ | Trạng thái hiện tại | Phạm vi & giới hạn thực tế |
|---|---|---|
| **Môi trường & CI** | Đã chuẩn hóa và ghim dependency | [app/backend/requirements.txt](../app/backend/requirements.txt) ghim phiên bản (bao gồm `openpyxl`, `scikit-learn`, `lightgbm`, `joblib`, `pyarrow`). Đã thêm CI [.github/workflows/ci.yml](../.github/workflows/ci.yml); chưa chạy trực tiếp trên GitHub runner từ local. |
| **Đóng gói & Vận hành DB** | Đã có cấu hình đóng gói & backup | Đã thêm [Dockerfile](../Dockerfile), [Dockerfile.local](../Dockerfile.local), [docker-compose.yml](../docker-compose.yml), [compose.shared.yml](../compose.shared.yml) và [backup_sqlite.py](../app/backend/scripts/backup_sqlite.py) (WAL online backup + `PRAGMA integrity_check` + SHA-256 + retention). Hỗ trợ cả SQLite và PostgreSQL; chưa dùng Alembic migration và chưa có stack observability tập trung. |
| **Face Recognition & Liveness** | Đã bật MiniFASNet ONNX + kiểm tra đa khung hình | `FaceService` nạp `MiniFASNetV2.onnx` (scale 2.7) + `MiniFASNetV1SE.onnx` (scale 4.0), kiểm tra sai khác giữa các frame liên tiếp (`check_temporal_liveness`) và hỗ trợ active pose-motion (`active_challenge`). Chưa đánh giá FAR/FRR/APCER/BPCER trên tập ảnh/video thực địa tại cửa hàng; mới xác minh trên mẫu kiểm thử chuẩn và test tổng hợp. |
| **Chấm công & Tính lương** | Hoạt động với chính sách 2026 | Kiosk + Portal + SQLite/PostgreSQL chạy thông suốt, có audit trail, khóa kỳ lương, xuất Excel. Engine [core.py](../app/backend/src/hrm/core.py) tự tính bảo hiểm bắt buộc (10,5% NLĐ / 21,5% DN) và thuế TNCN lũy tiến 5 bậc 2026 (giảm trừ 15,5 triệu / 6,2 triệu) theo cấu hình trong [payroll_2026_policy.json](../app/backend/src/hrm/payroll_2026_policy.json). |
| **3 Mô hình ML & API dự báo** | Đã train, lưu artifact và mở API + UI dự báo | Pipeline trong `app/backend/src/ml/` sinh artifact vào `models/ml/` từ `data/features/*.parquet` và mở `/api/analytics/ml/*` + mục **Phân tích AI** (`#phan-tich-ai`) trên [admin.html](../app/frontend/admin.html). Dữ liệu huấn luyện là dữ liệu mô phỏng (`data/features/*.parquet`), không phải lịch sử giao dịch thực tế ngoài cửa hàng. |

---

## 2. Kết quả đánh giá thực nghiệm 3 mô hình ML

Tất cả mô hình được huấn luyện qua `app/backend/scripts/train_ml_models.py`, dùng chia tách theo thời gian có sẵn (`split` = `train` / `val` / `embargo` / `test`) và loại bỏ các cột rò rỉ tương lai.

### 2.1. Model 1 — Phát hiện bất thường chấm công (`features_anomaly.parquet`)
- **Dữ liệu:** `31,826` train / `10,371` val / `8,641` test (tỷ lệ dương ~1.24%–1.41%).
- **Mô hình chính:** `LightGBMClassifier` (`class_weight='balanced'`, ngưỡng tối ưu trên `val`: `0.92`).
- **Baseline đối chiếu:** `IsolationForest` (unsupervised, học trên mẫu bình thường của `train`).
- **Kết quả trên tập `test`:**
  - `LightGBMClassifier`: **F1 = 0.9765**, Precision = **0.9811**, Recall = **0.9720**, ROC-AUC = **0.9998**, PR-AUC = **0.9926** (TP=104, FP=2, TN=8,532, FN=3).
  - `IsolationForest` baseline: F1 = `0.0877`, ROC-AUC = `0.7346`, PR-AUC = `0.0463`.
  - Recall theo loại bất thường trên `test`: `burst_duplicate` `1.00`, `long_session` `1.00`, `low_similarity_manual` `1.00`, `off_hours` `1.00`, `gps_mismatch` `0.9375`, `spoof_attempt` `0.8462`.
- **Đối chiếu KPI [plan.md](../plan.md):** Đạt mục tiêu $F1 \ge 0.88$ trên dữ liệu mô phỏng. Giải thích từng lượt dùng TreeSHAP (`pred_contrib=True`).

### 2.2. Model 2 — Dự báo nguy cơ nghỉ việc 60 ngày (`features_attrition.parquet`)
- **Dữ liệu:** `2,433` train / `409` val / `907` embargo / `667` test. Đã loại bỏ cột `is_real_face` (cờ đánh dấu vị trí thành viên nhóm trong mô phỏng).
- **So sánh 5-fold `StratifiedGroupKFold` (nhóm theo `employee_id`, chống rò rỉ cùng nhân viên giữa train/test):**
  - `LogisticRegression` (`C=0.05`, `class_weight='balanced'`): **ROC-AUC = 0.6650 ± 0.0903**, PR-AUC = **0.2100** (base rate dương ~5.8%).
  - `RandomForestClassifier`: ROC-AUC = `0.6293 ± 0.0877`, PR-AUC = `0.2099`.
  - `LightGBMClassifier` (regularized): ROC-AUC = `0.6085 ± 0.1044`, PR-AUC = `0.2043`.
- **Kết quả trên tập `test` theo thời gian (`2026-05` → `2026-07`):**
  - ROC-AUC = **0.4221**, PR-AUC = **0.0551**, F1 = `0.0278` (ngưỡng `0.65` từ `val`).
- **Nhận định trung thực (chưa đạt KPI `ROC-AUC >= 0.85`):**
  - Trong tập `test` cuối kỳ chỉ còn **8 nhân viên dương tính** (35 dòng snapshot) sau khi phần lớn nhân viên có biến ẩn `unrest` cao đã nghỉ việc ở giai đoạn `train`. Vì thế đánh giá theo lát cắt thời gian cuối cùng có độ nhiễu cao và không thể tuyên bố đạt `ROC-AUC >= 0.85`. Hiện hệ thống chỉ nên dùng điểm rủi ro và top yếu tố đóng góp (`absent_90d`, `is_student`, `avg_late_minutes_90d`, `late_rate_90d`) làm **chỉ báo tham khảo cho HR**, không tự động quyết định nhân sự.

### 2.3. Model 3 — Dự báo nhu cầu nhân sự theo giờ (`features_staffing_hourly.parquet`)
- **Dữ liệu:** `30,736` train / `9,928` val / `8,296` test.
- **Kiểm soát rò rỉ dữ liệu:** Loại bỏ hoàn toàn các biến thực chứng cùng giờ (`orders`, `revenue_vnd`, `present_staff`, `orders_per_present_staff`); chỉ sử dụng thông tin có trước giờ làm (`branch_id`, `hour`, `dow`, `month`, `is_holiday`, `is_rain`, `orders_lag_7d`, và các lag/rolling quá khứ `orders_lag_1d`, `orders_lag_14d`, `orders_roll7d_same_hour_mean`, `orders_roll4w_same_dow_mean`).
- **Kết quả trên tập `test`:**
  - `LightGBMRegressor`: **MAE = 0.5952** người, **RMSE = 0.8039**, **WAPE = 17.63%**, dự báo đúng số nguyên **52.71%**, sai số trong **±1 người = 92.94%**.
  - Baseline `TrainBranchHourMedian`: MAE = `0.7398`, RMSE = `1.1213`, WAPE = `21.91%`, ±1 người = `84.58%`.
- **Đối chiếu KPI [plan.md](../plan.md):** Chưa chạm ngưỡng `WAPE <= 15%` (đạt **17.63%**) do biến thiên ngẫu nhiên Poisson theo giờ của số đơn hàng khi dự báo đúng chuẩn không dùng biến tương lai.

---

## 3. Trạng thái Anti-Spoofing / Liveness trên Kiosk

- Module [liveness.py](../app/backend/src/cv/liveness.py) triển khai:
  1. **Passive ONNX:** ensemble `MiniFASNetV2.onnx` (crop scale `2.7`) và `MiniFASNetV1SE.onnx` (crop scale `4.0`), lấy **min** (không phải trung bình) xác suất lớp `Real` của 2 model — một model báo giả mạo là đủ để từ chối. Xác minh trên ảnh mẫu công khai cho điểm `0.9998` (người thật) vs `0.0933` và `0.0183` (ảnh giả mạo).
  2. **Temporal Anti-Replay:** `check_temporal_liveness` chặn chuỗi frame giống hệt nhau / khung hình đóng băng trên cụm 3 frame Kiosk.
  3. **Face-Region Anti-Replay:** `check_face_region_liveness` so sánh chuyển động trong vùng mặt với chuyển động toàn khung hình — chặn ảnh/điện thoại giữ cố định trước camera khi chỉ có nền phía sau di chuyển (temporal check thông thường không bắt được trường hợp này).
  4. **Active Pose Motion (bắt buộc, không còn tùy chọn client):** `check_active_pose_motion` dùng `PoseEstimator` (MediaPipe) kiểm tra vi chuyển động góc đầu thật trên mọi lượt quét khi `HRM_ACTIVE_LIVENESS_REQUIRED=1` (mặc định bật) — ảnh phẳng/màn hình điện thoại không tái tạo được chuyển động 3D này. Thiếu model pose → từ chối toàn bộ lượt quét (`liveness_unavailable`) thay vì bỏ qua kiểm tra.
- `/api/health` phản ánh động `liveness_enabled` (`True` khi model ONNX đã nạp thành công, `False` khi thiếu model hoặc tắt bằng cấu hình) và `liveness_degraded` (`True` khi bật cấu hình nhưng không nạp được model — kiosk sẽ từ chối mọi lượt quét thay vì chạy không an toàn).
- **Giới hạn hiện tại:** Ngưỡng mặc định `0.70` chưa được hiệu chuẩn (APCER/BPCER) trên tập video quay trực tiếp qua webcam thực tế tại từng chi nhánh dưới các điều kiện ánh sáng khác nhau; chưa phù hợp để tuyên bố chống giả mạo tuyệt đối ở cấp độ production ngân hàng/tài chính nếu chưa kiểm thử thực địa.

---

## 4. Kết quả kiểm thử đã chạy sau chỉnh sửa cuối

- `pytest app/backend/tests -v`: **59 passed, 0 failed** (gồm test đăng ký mặt, tích hợp HRM, xuất Excel, liveness/anti-spoofing, đồng hồ ứng dụng `#9`, 3 mô hình ML + API dự báo + kiểm tra `data/features/*.parquet`, và backup SQLite WAL).
- `node --test app/frontend/tests/face-capture.test.mjs app/frontend/tests/admin-ml.test.mjs`: **12 passed, 0 failed** (`6` test thu ảnh khuôn mặt + `6` test module chuyển đổi dữ liệu Phân tích AI).
- `node --check` trên toàn bộ 14 file JS/MJS trong `app/frontend/js/` và `python -m compileall` trên `app/backend/src` + `app/backend/scripts`: đạt toàn bộ.
