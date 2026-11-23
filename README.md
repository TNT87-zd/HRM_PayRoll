**Bản tích hợp HRM trên nền main**

Hướng dẫn nhận nhánh, chạy Windows, chuyển dữ liệu cũ và kiểm thử: [docs/hrm-integration.md](docs/hrm-integration.md).

**HRM Payroll**

Chạy `./run.sh`, sau đó mở [đăng ký nhân viên](http://127.0.0.1:8000/enroll.html). Script chạy cục bộ bật chế độ demo để không cần đăng nhập; mặc định chế độ này chỉ cho phép yêu cầu từ localhost.

Để kiểm thử luồng xác thực bình thường, chạy `HRM_DEMO_MODE=0 ./run.sh`. Chế độ demo không được bật trong Docker Compose; triển khai container vẫn yêu cầu đăng nhập.

Cài đặt thư viện, model (MediaPipe + MiniFASNet liveness), tài khoản quản lý, kiểm thử và hiệu chỉnh nhận diện: [hướng dẫn triển khai](docs/employee-registration-implementation.md).

Báo cáo đánh giá kỹ thuật 3 mô hình ML, liveness và trạng thái nghiệm thu: [docs/ml-and-acceptance-report.md](docs/ml-and-acceptance-report.md).

Thiết kế chức năng: [kế hoạch đăng ký nhân viên](docs/employee-registration-plan.md).

## Script ML, Backup & Docker

```bash
# Cài dependency đã ghim (gồm openpyxl, ML & CV)
.venv/bin/python -m pip install -r app/backend/requirements-dev.txt

# Tải & kiểm tra checksum MediaPipe + MiniFASNet liveness ONNX
.venv/bin/python app/backend/scripts/setup_face_assets.py

# Huấn luyện & xuất metrics cho 3 mô hình ML (anomaly, attrition, staffing) vào models/ml/
.venv/bin/python app/backend/scripts/train_ml_models.py

# Sao lưu nóng SQLite (WAL safe) + kiểm tra SHA-256 & integrity
.venv/bin/python app/backend/scripts/backup_sqlite.py --keep 14

# Đóng gói chạy bằng Docker Compose
docker compose up --build
```

## Chạy Windows / PowerShell

Chạy tại thư mục gốc dự án, sau khi cài Python 3.12:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r app/backend/requirements.txt
.\.venv\Scripts\python.exe app/backend/scripts/setup_face_assets.py
$env:HRM_DEMO_MODE="1"
.\.venv\Scripts\python.exe -m uvicorn main:app --app-dir app/backend/src --host 127.0.0.1 --port 8000 --reload
```

Giữ terminal server mở. Mở http://127.0.0.1:8000/portal.html; chế độ demo cục bộ được bật mặc định.
Đặt `HRM_DEMO_MODE=0` trước khi chạy `run_windows.bat` để kiểm thử đăng nhập và thiết lập tài khoản quản lý.
Xem hướng dẫn triển khai để chuẩn bị model nhận diện và chuyển dữ liệu cũ; không xóa DB cũ.

## Vai trò quản lý / nhân viên

- HR / manager: hồ sơ và đăng ký mặt tại /enroll.html; phân ca, bảng công, duyệt phép, tính và chốt lương tại /portal.html.
- employee: đăng nhập cùng Portal, chỉ xem dữ liệu của mình; tài khoản phải liên kết đúng mã nhân viên.
- kiosk: đăng nhập Portal rồi chuyển sang /kiosk.html để chấm công.
- /admin.html là trang thống kê của main, không thay thế Portal quản lý–tính lương.

## Điều kiện chấm công

Cần phiên đăng nhập hợp lệ hoặc chế độ demo cục bộ, FaceID đã nạp, thiết bị đăng ký, GPS trong bán kính chi nhánh và đúng một ca phù hợp. Kiosk và bổ sung thủ công dùng chung hàm record_event; bổ sung thủ công cần quyền HR và lý do.
Không có ca trả no_shift; nhiều ca phù hợp trả ambiguous_shift. Không lưu lượt chấm công bị từ chối.
GPS dùng tọa độ chi nhánh trong data/clean/branches.csv; không tự tắt kiểm tra vị trí.
Ảnh cũ trong thư mục không đồng nghĩa template đã được nhập thành công; xem /api/health và log khởi động.
