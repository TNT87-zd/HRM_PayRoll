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

# Đóng gói chạy bằng Docker Compose (docker-compose.yml dùng Dockerfile.local; bản triển khai dùng chung của nhóm dùng compose.shared.yml)
docker compose up --build
```

Giữ terminal server mở. Đăng nhập tại http://127.0.0.1:8000/login.html.
Lần đầu chưa có tài khoản: thiết lập quản lý ở /enroll.html.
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
Đặt `HRM_DEMO_MODE=0` trước khi chạy `run_windows.bat` để kiểm thử đăng nhập tại http://127.0.0.1:8000/login.html.
Lần đầu chưa có tài khoản: thiết lập quản lý ở /enroll.html.
Xem hướng dẫn triển khai để chuẩn bị model nhận diện và chuyển dữ liệu cũ; không xóa DB cũ.

## Chạy với PostgreSQL

FastAPI dùng PostgreSQL khi `HRM_DB_URL` trỏ đến PostgreSQL. Hai lệnh `run_windows.bat` và `./run.sh` đọc cấu hình từ `.env` ở thư mục gốc. Nếu chạy Uvicorn trực tiếp, thêm `--env-file .env`.

**Tạo PostgreSQL trên máy phát triển**

1. Cài thư viện từ `app/backend/requirements.txt`. Sao chép `.env.example` thành `.env` nếu máy chưa có file này. Đặt mật khẩu riêng ở cả hai dòng. Các giá trị ví dụ dùng cổng 5432 và cơ sở dữ liệu `hrm_dev`.
2. Với Docker, chạy `docker compose -f compose.postgres.yml up -d --wait`. Nếu máy đã có PostgreSQL, có thể dùng cơ sở dữ liệu do bạn tạo sẵn và cập nhật `HRM_DB_URL` tương ứng.
3. Nếu cần chuyển dữ liệu từ máy đang dùng SQLite, dừng FastAPI để ngừng ghi vào SQLite. Trước khi khởi động FastAPI với PostgreSQL lần đầu, chạy lệnh dưới đây. Lệnh yêu cầu PostgreSQL đích trống, lưu một bản sao SQLite trong `data/backups/postgres/`, rồi chép và đối chiếu các bảng trong một giao dịch.

```powershell
.\.venv\Scripts\python.exe -X utf8 app/backend/scripts/migrate_to_postgres.py
.\run_windows.bat
```

Tài khoản, mật khẩu và vai trò được giữ lại. Người dùng đăng nhập lại để có phiên PostgreSQL. Tệp riêng phục vụ FaceID vẫn nằm trong thư mục lưu trữ của ứng dụng.

`export_month.py --month YYYY-MM` và `manage_payroll_config.py` đọc cơ sở dữ liệu được cấu hình trong `.env`. Khi nhập cấu hình lương vào PostgreSQL, script dùng `pg_dump` để sao lưu trước khi ghi. Script `import_october.py` chỉ dành cho bước nhập bộ dữ liệu cũ vào SQLite. Lần chuyển sang PostgreSQL đã mang theo dữ liệu tháng 10 hiện có.

**Chạy lại PostgreSQL bản ZIP trên máy đã chuyển dữ liệu**

Nếu máy này dùng bộ PostgreSQL bản ZIP đã giải nén trong `data/private/postgres-runtime`, mở PowerShell tại thư mục dự án và chạy:

```powershell
& .\data\private\postgres-runtime\pgsql\bin\postgres.exe -D .\data\private\postgres-local -h 127.0.0.1 -p 5432
```

Giữ terminal PostgreSQL mở và chạy `run_windows.bat` ở terminal khác. PostgreSQL bản ZIP và Docker dùng cùng cổng mặc định, nên chỉ cần chạy một máy chủ cho cấu hình này.

**Dùng chung cho cả nhóm**

Triển khai một bản FastAPI và PostgreSQL trên máy chủ chung theo [hướng dẫn triển khai cho cả nhóm](docs/shared-deployment.md). Thành viên mở URL HTTPS và đăng nhập bằng tài khoản HRM. Hướng dẫn có lệnh sao lưu PostgreSQL hiện tại, phục hồi dữ liệu CN01 và bật HTTPS.

Để thử bằng điện thoại hoặc máy khác trong cùng Wi‑Fi, xem [chạy HTTPS nội bộ trên Windows](docs/lan-https.md).

## Vai trò quản lý / nhân viên

- HR / manager: hồ sơ và đăng ký mặt tại /enroll.html; phân ca, bảng công, duyệt phép, tính và chốt lương tại /portal.html.
- Hồ sơ có thể lưu trước khi xếp ca và điền lương. Quản lý nhập lương tháng FT hoặc đơn giá giờ PT trong **Tính lương → Mức lương & chốt kỳ**.
- Nhân viên: xem lịch làm, bảng chấm công, lương tạm tính theo ngày và phiếu tháng đã chốt tại `/employee.html`. Nhân viên tự đăng ký từ trang đăng nhập. Quản lý mở **Phê duyệt tài khoản** từ Dashboard hoặc Portal (`/portal.html#approvals`).
- Nhân viên gửi đơn ở tab **Nghỉ phép**. Quản lý xử lý từng đơn ở **Duyệt đơn nghỉ** (`/portal.html#leave`).
- Kiosk: đăng nhập bằng tài khoản kiosk để vào `/kiosk.html`.
- `/admin.html` trình bày Tổng quan và chuyên cần của Hải Châu (CN01) từ cơ sở dữ liệu đang cấu hình. Bộ lọc theo ngày áp dụng cho biểu đồ, nhật ký, bảng chuyên cần và CSV. Các bản ghi được đánh dấu thử nghiệm được loại khỏi chỉ số vận hành.
- Dữ liệu vận hành và danh mục của dự án dùng CN01 Hải Châu. Script `app/backend/scripts/consolidate_hai_chau.py` mặc định chỉ xem trước và sao lưu khi chạy với `--apply`. Tính lại bản nháp lương đã lưu trước khi chốt sau lần chuyển chi nhánh.

## Điều kiện chấm công

Cần phiên đăng nhập hợp lệ hoặc chế độ demo cục bộ, FaceID đã nạp, thiết bị đăng ký, GPS trong bán kính chi nhánh và đúng một ca phù hợp. Kiosk và bổ sung thủ công dùng chung hàm record_event; bổ sung thủ công cần quyền HR và lý do.
Không có ca trả no_shift; nhiều ca phù hợp trả ambiguous_shift. Không lưu lượt chấm công bị từ chối.
GPS dùng tọa độ chi nhánh trong data/clean/branches.csv; không tự tắt kiểm tra vị trí.
Ảnh cũ trong thư mục không đồng nghĩa template đã được nhập thành công; xem /api/health và log khởi động.
