# Triển khai HRM cho cả nhóm

Mỗi thành viên mở cùng một địa chỉ HTTPS và dùng tài khoản HRM của mình. Một bản FastAPI phục vụ giao diện, đăng nhập và nghiệp vụ. PostgreSQL lưu dữ liệu trên máy chủ, FastAPI kết nối qua mạng nội bộ Docker. Caddy nhận kết nối web ở cổng 80/443 và cấp chứng chỉ cho tên miền.

## 1. Chuẩn bị máy chủ

- Dùng máy chủ Linux x86-64 có Docker Engine, Docker Compose v2, IP truy cập được và đủ dung lượng cho PostgreSQL, báo cáo và model FaceID.
- Trong DNS của tên miền, tạo bản ghi A cho tên định dùng, ví dụ `hrm.example.com`, trỏ đến IPv4 của máy chủ. Bật TCP 80 và 443 trên tường lửa máy chủ. Nếu có bản ghi AAAA, IPv6 đó cũng phải truy cập được.
- Đưa mã nguồn lên máy chủ bằng repo được phép chia sẻ. Image chỉ đóng gói danh mục chi nhánh, thiết bị và ca làm từ `data/clean`. Tách mật khẩu, ảnh khuôn mặt và dữ liệu PostgreSQL ra khỏi Git.

## 2. Thiết lập lần đầu trên máy chủ

Từ thư mục gốc của repo trên Linux, chạy:

```bash
cp deploy/.env.example deploy/.env
# Sửa HRM_DOMAIN trong deploy/.env thành hostname DNS đã tạo.
install -d -m 700 deploy/secrets deploy/restore
(umask 077; set -C; openssl rand -hex 32 > deploy/secrets/postgres_password.txt)
chmod 444 deploy/secrets/postgres_password.txt

hrm() { docker compose --env-file deploy/.env -f compose.shared.yml "$@"; }
hrm config --quiet
hrm up -d --wait postgres
```

Thư mục máy chủ `deploy/secrets` giới hạn quyền truy cập. Container đọc tệp mật khẩu qua Docker Compose secret. Hãy giữ nguyên mật khẩu đã tạo khi cập nhật bản triển khai.

## 3. Chuyển dữ liệu CN01 hiện tại

Chọn bước này khi muốn dùng dữ liệu PostgreSQL hiện có. Trước khi xuất lần cuối, dừng FastAPI cũ để dữ liệu đang chuyển có mốc rõ ràng và giữ PostgreSQL nguồn chạy. Từ PowerShell trên máy Windows hiện tại, ở thư mục dự án, chạy:

```powershell
New-Item -ItemType Directory -Force .\data\backups\shared | Out-Null
$dump = '.\data\backups\shared\hrm_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.dump'
& .\data\private\postgres-runtime\pgsql\bin\pg_dump.exe -h 127.0.0.1 -p 5432 -U hrm_dev -d hrm_dev -W --format=custom --exclude-table-data=public.login_sessions --file=$dump
if ($LASTEXITCODE -ne 0) { throw 'Xuất PostgreSQL thất bại' }
```

Nhập mật khẩu PostgreSQL nguồn ở lời nhắc. Chuyển tệp dump qua SSH hoặc kênh riêng được phép đến `deploy/restore/hrm.dump` trên máy chủ. Trên máy chủ, khi PostgreSQL đích còn trống và trước lần chạy FastAPI đầu tiên:

```bash
hrm cp deploy/restore/hrm.dump postgres:/tmp/hrm.dump
hrm exec -T postgres pg_restore -U hrm -d hrm --no-owner --no-privileges --single-transaction --exit-on-error /tmp/hrm.dump
hrm exec -T postgres psql -U hrm -d hrm -c 'SELECT branch_id, COUNT(*) FROM employees GROUP BY branch_id;'
hrm exec -T postgres rm /tmp/hrm.dump
```

Đối chiếu số hồ sơ với nguồn. Tài khoản hiện có giữ nguyên mật khẩu và quyền. Mọi người đăng nhập lại trên địa chỉ mới. Nếu phục hồi báo lỗi, xem lỗi và xử lý trước khi khởi động FastAPI.

**Tệp FaceID.** Đặt các model ONNX đang dùng (`det_10g.onnx`, `w600k_r50.onnx`) vào `deploy/restore/buffalo_l/` trên máy chủ. Dùng đúng phiên bản model từ máy nguồn để tiếp tục nhận diện với các mẫu đã đăng ký. Nếu có ảnh đăng ký từ `data/private/face/` và được phép chuyển, đặt phần thư mục đó tại `deploy/restore/face/`. Những tệp này cần đi qua kênh riêng. Mẫu nhận diện trong PostgreSQL đi theo bản dump.

```bash
hrm build app
hrm run --rm --no-deps --user 0 -v "$PWD/deploy/restore:/restore:ro" app sh -ec '
  if [ -d /restore/buffalo_l ]; then
    cp -R /restore/buffalo_l/. /app/models/insightface/models/buffalo_l/
    chown -R hrm:hrm /app/models/insightface/models/buffalo_l
  fi
  if [ -d /restore/face ]; then
    cp -R /restore/face /app/data/private/
    chown -R hrm:hrm /app/data/private/face
  fi
'
```

## 4. Mở hệ thống cho cả nhóm

```bash
hrm up -d --build --wait
hrm ps
```

Nếu khởi tạo DB mới và chưa có tài khoản, tạo quản lý từ terminal máy chủ:

```bash
hrm exec app python app/backend/scripts/bootstrap_shared_manager.py
```

Mở `https://<HRM_DOMAIN>/` từ một máy khác. Đăng nhập quản lý, đối chiếu danh sách nhân viên và bảng công với dữ liệu nguồn, rồi thử tài khoản nhân viên để kiểm tra lịch và công của chính họ. Thành viên có thể tự đăng ký tài khoản nhân viên và quản lý duyệt trong **Phê duyệt tài khoản**.

Nếu HTTPS chưa lên, kiểm tra DNS và cổng 80/443 rồi xem `hrm logs --tail 50 proxy`. Nếu FastAPI chưa sẵn sàng, xem `hrm logs --tail 50 app postgres`.

## Cập nhật và sao lưu

Sau khi cập nhật mã nguồn trên máy chủ, chạy lại `hrm up -d --build --wait`. Compose giữ PostgreSQL, tệp riêng và báo cáo trong các volume. Mỗi khi mở terminal mới, khai báo lại hàm `hrm` ở bước 2.

Ví dụ sao lưu trên Linux:

```bash
stamp=$(date +%Y%m%d_%H%M%S)
umask 077
hrm exec -T postgres pg_dump -U hrm -d hrm --format=custom --exclude-table-data=public.login_sessions > "deploy/restore/pg_${stamp}.dump"
hrm exec -T app tar -czf - -C /app/data private reports > "deploy/restore/files_${stamp}.tar.gz"
```

Lưu bản sao ở nơi riêng có kiểm soát truy cập. Khi cần bản sao PostgreSQL và ảnh khớp cùng một thời điểm, tạm ngừng ghi trong suốt hai lệnh. Sử dụng máy chủ thử nghiệm để kiểm tra phục hồi trước khi thay đổi hệ thống đang dùng.
