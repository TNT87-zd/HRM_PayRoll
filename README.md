**Bản tích hợp HRM trên nền main**

Hướng dẫn nhận nhánh, chạy Windows, chuyển dữ liệu cũ và kiểm thử: [docs/hrm-integration.md](docs/hrm-integration.md).

**HRM Payroll**

Chạy `./run.sh`, sau đó mở [đăng ký nhân viên](http://127.0.0.1:8000/enroll.html).

Cài đặt thư viện, model, tài khoản quản lý, kiểm thử và hiệu chỉnh nhận diện: [hướng dẫn triển khai](docs/employee-registration-implementation.md).

Thiết kế chức năng: [kế hoạch đăng ký nhân viên](docs/employee-registration-plan.md).

## Dành cho thành viên nhóm

**Dùng bản trình diễn trên máy chủ của nhóm.** Mở link do người chạy demo gửi và đăng nhập bằng tài khoản HRM. Nếu chạy qua Wi‑Fi, thiết bị cần truy cập được mạng nội bộ của máy chủ. Máy chủ giữ FastAPI và PostgreSQL chạy. Thành viên chỉ cần trình duyệt để xem lịch làm, bảng công và lương theo quyền tài khoản.

**Tự chạy trên Windows sau khi pull.** Cần Python 3.12, Docker Compose hoặc PostgreSQL cài sẵn, và một file `.env` cục bộ tạo từ `.env.example`. Sau khi thay đổi đã được merge vào `main`, thành viên đã clone repo chạy:

```powershell
git switch main
git pull --ff-only origin main
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r app/backend/requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Với file `.env` mới, đặt mật khẩu PostgreSQL cục bộ trong cả `POSTGRES_PASSWORD` và phần mật khẩu của `HRM_DB_URL`. Nếu dùng Docker, chạy `docker compose -f compose.postgres.yml up -d --wait`, rồi chạy `.\run_windows.bat`. Nếu dùng PostgreSQL cài sẵn, xem mục [Chạy với PostgreSQL](#chạy-với-postgresql). Mở `http://127.0.0.1:8000`. Với cơ sở dữ liệu mới, chọn **Thiết lập tài khoản quản lý đầu tiên** trên trang đăng nhập.

- **Lịch ca, bảng công, tài khoản và bảng lương của máy trình diễn** nằm trong PostgreSQL của máy đó. Muốn tập độc lập với cùng một bộ dữ liệu giả, dùng [script tạo dữ liệu demo](#dữ-liệu-demo-cho-cả-nhóm).
- **Thử bằng camera trên máy riêng** cần thêm MediaPipe và hai model ONNX của FaceID. Chạy `.\.venv\Scripts\python.exe app/backend/scripts/setup_face_assets.py` để cài MediaPipe. Đặt các model ONNX theo [hướng dẫn đăng ký nhân viên](docs/employee-registration-implementation.md).
- **Thứ tự tập demo** là đăng nhập quản lý → phân ca → ghi nhận hoặc bổ sung chấm công → tính lương từng nhân viên. Sau đó đổi sang tài khoản nhân viên để xem lịch, bảng công và lương cá nhân.

## Dữ liệu demo cho cả nhóm

Bộ demo tạo mới dữ liệu giả cho CN01 trong tháng **10/2026**, gồm một nhân viên FT, một nhân viên PT, lịch ca, chấm công, OT đã duyệt, một ca PT thiếu lượt ra và cấu hình lương để bấm tính. Cơ sở dữ liệu `hrm_demo` chạy riêng ở cổng PostgreSQL `55432`, FastAPI demo ở cổng `8001`.

Sau khi pull code, cài Python 3.12 và thư viện như phần trên. Mở PowerShell ở thư mục dự án. Nếu dùng Docker Compose, tạo file cấu hình demo:

```powershell
if (-not (Test-Path .env.demo)) { Copy-Item .env.demo.example .env.demo }
notepad .env.demo
```

Trong `.env.demo`, thay `replace_with_a_private_password` ở cả hai chỗ bằng cùng một mật khẩu cục bộ gồm chữ và số. Lưu file, rồi chạy:

```powershell
docker compose --env-file .env.demo -p hrm-demo -f compose.postgres.yml up -d --wait
.\.venv\Scripts\python.exe -X utf8 app/backend/scripts/seed_demo.py
.\.venv\Scripts\python.exe -m uvicorn main:app --app-dir app/backend/src --host 127.0.0.1 --port 8001 --env-file .env.demo
```

Nếu dùng PostgreSQL cài sẵn, tạo trước database trống tên `hrm_demo` trên máy và sửa `HRM_DB_URL` trong `.env.demo` cho đúng cổng và tài khoản, rồi chạy hai lệnh Python. Chạy script trước lần mở FastAPI cho database mới. Chạy lại script sẽ giữ dữ liệu và mật khẩu đã có.

Mở [bảng chấm công demo tháng 10/2026](http://127.0.0.1:8001/portal.html?month=2026-10#attendance). Script hỏi mật khẩu HRM của nhóm demo lúc tạo dữ liệu. Tài khoản `demo_manager` dùng mật khẩu quản lý. Hai tài khoản `demo_ft` và `demo_pt` dùng mật khẩu nhân viên demo bạn vừa nhập.

- Đăng nhập `demo_manager`, mở **Bảng chấm công** và tìm ca `O26-DEMO-PT01-20261026` thiếu lượt ra. Mở **Tính lương** và bấm tính từng nhân viên hoặc cả kỳ. Mục **Duyệt đơn nghỉ** có một đơn giả lập đang chờ duyệt.
- Đổi sang `demo_ft` hoặc `demo_pt`, chọn kỳ **10/2026** để xem dữ liệu cá nhân. Các lượt chấm công có nguồn `GENERATED_TEST` và được loại khỏi chỉ số vận hành trên trang Tổng quan. Bộ demo phục vụ bảng công và tính lương, chưa có ảnh hay mẫu khuôn mặt.
- Để dừng bản demo, nhấn `Ctrl+C` ở cửa sổ FastAPI, rồi chạy `docker compose --env-file .env.demo -p hrm-demo -f compose.postgres.yml stop` nếu dùng Docker.

## Chạy Windows / PowerShell

Chạy tại thư mục gốc dự án, sau khi cài Python 3.12:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r app/backend/requirements.txt
.\.venv\Scripts\python.exe app/backend/scripts/setup_face_assets.py
.\.venv\Scripts\python.exe -m uvicorn main:app --app-dir app/backend/src --host 127.0.0.1 --port 8000 --reload
```

Giữ terminal server mở. Đăng nhập tại http://127.0.0.1:8000/login.html.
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

Cần phiên đăng nhập hợp lệ, FaceID đã nạp, thiết bị đăng ký, GPS trong bán kính chi nhánh và đúng một ca phù hợp. Kiosk và bổ sung thủ công dùng chung hàm record_event; bổ sung thủ công cần quyền HR và lý do.
Không có ca trả no_shift; nhiều ca phù hợp trả ambiguous_shift. Không lưu lượt chấm công bị từ chối.
GPS dùng tọa độ chi nhánh trong data/clean/branches.csv; không tự tắt kiểm tra vị trí.
Ảnh cũ trong thư mục không đồng nghĩa template đã được nhập thành công; xem /api/health và log khởi động.
