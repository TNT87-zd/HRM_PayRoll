# Xây lại frontend bằng React, TypeScript và Vite

Ngày 24/11/2026, quyết định xây lại toàn bộ frontend bằng React, TypeScript và Vite, thiết kế giao diện mới hoàn toàn và kết nối backend FastAPI hiện có. Hướng này thay cấu trúc các trang HTML/JavaScript riêng lẻ bằng component và module dùng chung, trong khi giữ API hiện tại làm nền cho việc tích hợp nghiệp vụ. Hạn bàn giao được xác định là 30/11/2026.

## Considered Options

- Chỉ đổi giao diện trên cấu trúc hiện tại.
- Làm lại giao diện và tổ chức lại code dùng chung trên nền frontend hiện có.
- Xây lại frontend với bộ công nghệ mới: phương án được chọn.

## Consequences

Frontend cần bước kiểm tra TypeScript và build Vite trong quy trình phát triển, kiểm thử và đóng gói. Bản demo Smart Attendance trong repo chỉ là nguồn tham khảo; xác thực, camera và dữ liệu nghiệp vụ của frontend mới phải được tích hợp với backend thật.

Giao diện mới dùng bộ công nghệ UI gồm Tailwind CSS v4, shadcn/Base UI và Lucide Icons trên nền sáng kem – nâu cà phê ấm mang thương hiệu Cà phê 5TN, tập trung vào bảng dữ liệu, thẻ thống kê và thao tác rõ ràng. Màn quản lý được tối ưu cho máy tính (kèm thanh điều hướng dưới trên di động), cổng nhân viên cho điện thoại, kiosk cho màn hình cố định có camera.

Trong đợt chuyển frontend này, kiosk giữ cơ chế đang chạy: phiên đăng nhập vận hành, kiểm tra GPS và thiết bị, lựa chọn Vào ca / Ra ca. ADR 0002 vẫn là định hướng cho một thay đổi backend riêng; quyết định hiện tại giới hạn phạm vi chuyển frontend, không đánh dấu chính sách đó là đã được triển khai. Chính sách Giờ chấm công không thay đổi trong đợt này.
