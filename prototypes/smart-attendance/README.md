# Smart Attendance UI demo

Bản demo độc lập, dùng React 18, MUI v5, Recharts và Framer Motion. Không thay đổi ứng dụng HRM hiện có.

```bash
npm install
npm run dev
```

Mở URL do Vite in ra. Đăng nhập bằng email bất kỳ; email chứa `admin` sẽ vào trang quản trị, các email khác vào dashboard nhân viên. Mật khẩu demo chỉ cần không để trống.

Các route ban đầu gồm `/`, `/login`, `/register`, `/mark-attendance`, `/dashboard`, `/attendance`, `/profile`, `/face-capture` và `/admin`.

Đã bổ sung luồng nghiệp vụ của hệ thống hiện tại: `/operations` (trung tâm HR), `/schedule` (lịch ca), `/timesheet` (bảng công và bổ sung thủ công), `/leaves` (gửi và duyệt đơn), `/payroll` (phiếu lương, bản nháp và chốt kỳ), `/reconcile` (gắn lượt quét cũ vào ca) và `/audit` (nhật ký). Các màn HR yêu cầu vai trò admin trong demo; nhân viên chỉ vào đơn nghỉ và phiếu lương cá nhân. Các thay đổi mô phỏng ở màn nghiệp vụ được giữ trong `sessionStorage` của tab.

Màn `/schedule` dùng bảng phân ca theo tuần: hàng là nhân viên, cột là ngày, màu thể hiện vị trí. Có lọc theo tên/chi nhánh/vị trí, chuyển tuần, xem chi tiết ca và thêm ca từ từng ô. Danh sách ca mẫu của bảng này được lưu riêng trong `sessionStorage` để thử thiết kế, chưa đồng bộ với bảng công demo.

Dữ liệu nhân sự, biểu đồ và công thức lương là minh họa. Camera, MediaPipe, liveness, embedding, JWT và các thao tác ghi/xóa dữ liệu chưa kết nối backend; luồng camera chỉ mô phỏng trạng thái. CSV xuất từ dữ liệu mẫu. Không dùng bảng lương demo để chi trả thật.

## Bản tinh chỉnh giao diện

Trang `/` là tổng quan demo với thanh điều hướng cố định, bộ theme MUI chung trong `src/designTheme.js` và bố cục responsive trong `src/demo-shell.css`. Mở trang chủ không cần đăng nhập; các liên kết xem thử sẽ tạo phiên quản lý mô phỏng nếu chưa có phiên. Dữ liệu không được gửi sang backend thật.
