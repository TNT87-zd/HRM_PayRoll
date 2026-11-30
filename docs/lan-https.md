# Thử HTTPS nội bộ trên Windows

Máy Windows chạy HRM giữ PostgreSQL ở `127.0.0.1:5432`, FastAPI ở `127.0.0.1:8000` và Caddy nhận HTTPS trên IP Wi‑Fi ở cổng `8443`. Máy khác cần kết nối được đến IP Wi‑Fi đó. Caddy tự tạo và duy trì chứng chỉ bằng CA nội bộ, kể cả khi chưa có tên miền.

## 1. Chuẩn bị

Chạy `ipconfig` và lấy IPv4 của bộ kết nối **Wi‑Fi**. Các ví dụ dùng `192.168.110.137` với subnet `192.168.110.0/24`. Nếu lần kiểm tra của bạn cho địa chỉ khác, thay IP trong các lệnh và đường dẫn. Lấy Caddy cho Windows từ [trang phát hành chính thức](https://github.com/caddyserver/caddy/releases), giải nén `caddy.exe` vào `data/private/caddy-runtime/` nếu chưa có sẵn.

Nếu FastAPI đang chạy từ một phiên cũ ở cổng 8000, dừng phiên đó trước để khởi động lại với cấu hình bên dưới.

## 2. Chạy ba dịch vụ

Mở ba cửa sổ PowerShell tại `D:\ZiDan\HRM_Payroll`. Giữ các cửa sổ mở khi thử. Nếu PostgreSQL đã nhận kết nối tại cổng 5432, dùng tiến trình đó.

**Cửa sổ 1 — PostgreSQL**

```powershell
& .\data\private\postgres-runtime\pgsql\bin\postgres.exe -D .\data\private\postgres-local -h 127.0.0.1 -p 5432
```

**Cửa sổ 2 — FastAPI**, sau khi PostgreSQL sẵn sàng

```powershell
$env:HRM_SECURE_COOKIE = '1'
.\.venv\Scripts\python.exe -m uvicorn main:app --app-dir app/backend/src --host 127.0.0.1 --port 8000 --env-file .env
```

**Cửa sổ 3 — Caddy**, sau khi FastAPI báo khởi động hoàn tất

```powershell
$env:HRM_LAN_IP = '192.168.110.137'
$env:HRM_CADDY_DATA = (Join-Path (Get-Location).Path 'data/private/caddy-lan').Replace('\', '/')
& .\data\private\caddy-runtime\caddy.exe run --config deploy/Caddyfile.lan --adapter caddyfile
```

## 3. Mở cổng LAN

Trên máy chủ, mở PowerShell bằng **Run as administrator**. Với mạng Wi‑Fi có hồ sơ **Private**, địa chỉ IP và subnet như ví dụ:

```powershell
New-NetFirewallRule -DisplayName 'HRM LAN HTTPS 8443' -Direction Inbound -Action Allow -Protocol TCP -LocalAddress 192.168.110.137 -LocalPort 8443 -RemoteAddress 192.168.110.0/24 -Profile Private -InterfaceAlias 'Wi-Fi'
```

Quy tắc cổng 8000 cũ áp dụng cho lần chạy HTTP. Ca thử này dùng cổng 8443.

## 4. Tin cậy chứng chỉ trên thiết bị thử

Sau khi Caddy chạy, lấy **chỉ tệp chứng chỉ gốc công khai** `data/private/caddy-lan/pki/authorities/local/root.crt` từ máy chủ qua một kênh bạn kiểm soát. Giữ thư mục PKI và các tệp `.key` trên máy chạy Caddy. Thiết bị đã tin cậy CA này sẽ tin các chứng chỉ do CA đó cấp, nên chỉ cài trên thiết bị dùng để thử.

- **Windows:** Chép `root.crt` vào thư mục hiện tại của thiết bị rồi chạy `Import-Certificate -FilePath .\root.crt -CertStoreLocation Cert:\CurrentUser\Root`. Khởi động lại trình duyệt nếu cần.
- **iPhone hoặc iPad:** Mở tệp chứng chỉ và cài hồ sơ trong **Cài đặt → Cài đặt chung → VPN & Quản lý thiết bị**. Sau đó vào **Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng chỉ** và bật tin cậy hoàn toàn cho chứng chỉ vừa cài. [Hướng dẫn của Apple](https://support.apple.com/en-us/102390)

Mở `https://192.168.110.137:8443` và đăng nhập bằng tài khoản HRM hiện có. Khi HTTPS đã được thiết bị tin cậy, thử chức năng camera và cấp quyền truy cập. Camera vẫn cần tài nguyên MediaPipe, model và các điều kiện chấm công nêu trong README.

Nếu trình duyệt báo không thể kết nối, dùng `Test-NetConnection 192.168.110.137 -Port 8443` trên máy Windows khác để kiểm tra đường mạng. Nếu trình duyệt báo lỗi chứng chỉ, kiểm tra thiết bị đã tin cậy đúng CA và URL dùng đúng IP trong cấu hình Caddy.

Khi thử xong, nhấn `Ctrl+C` để dừng Caddy, sau đó FastAPI rồi PostgreSQL. Giữ thư mục `data/private/caddy-lan` để dùng lại cùng CA ở lần sau.

## Dùng tên ngắn `hrm.tntcoffe`

1. Trong trang quản lý router, tìm cấu hình **Local DNS**, **DNS Host Override** hoặc mục tương đương. Tạo bản ghi A cho `hrm.tntcoffe` trỏ về `192.168.110.137`. Thiết bị truy cập cần dùng DNS nội bộ đã cấu hình. Trên Windows có thể thử bằng file `hosts`, ví dụ thêm dòng `192.168.110.137 hrm.tntcoffe`. Cấu hình `hosts` chỉ có hiệu lực trên máy Windows đã sửa.
2. Khởi động lại riêng Caddy theo bước 2. Caddy hỗ trợ cả `hrm.tntcoffe` và IP trên cổng 8443. Nếu muốn dùng tên nội bộ khác đã được khai báo DNS, đặt `$env:HRM_LAN_HOST` trước lệnh chạy Caddy.
3. Mở `https://hrm.tntcoffe:8443` trong Safari. Nếu thiết bị đã tin cậy CA của Caddy và máy chủ giữ nguyên thư mục `data/private/caddy-lan`, chứng chỉ mới cho tên này dùng cùng CA. Đăng nhập lại một lần vì trình duyệt lưu phiên theo hostname.

Nếu router chưa hỗ trợ DNS nội bộ, trên iPhone có thể mở đường dẫn IP, bấm **Chia sẻ → Thêm vào màn hình chính** và đặt tên **HRM** để vào bằng một chạm.
