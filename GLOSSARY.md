# HRM Payroll — Chấm công khuôn mặt

Hệ thống quản lý nhân sự và tính lương cho chuỗi cafe, trong đó nhân viên chấm công bằng khuôn mặt tại kiosk của chi nhánh.

## Chấm công

**Lượt quét**:
Một lần nhân viên đứng trước kiosk để hệ thống nhận diện, dù kết quả là chấp nhận hay từ chối.
_Avoid_: scan, lần nhận diện

**Lần thử đầu**:
Lượt quét sớm nhất của một nhân viên trong một chuỗi lượt quét liên tiếp cho cùng một lần vào hoặc ra ca.
_Avoid_: lần quét đầu tiên trong ngày

**Giờ chấm công**:
Thời điểm được ghi cho một lần vào hoặc ra ca và được dùng để tính trễ, về sớm và lương.
_Avoid_: giờ quét, timestamp

**Chấm công dự phòng**:
Chấm công tại kiosk bằng mã nhân viên và mã PIN khi nhận diện khuôn mặt không thành công.
_Avoid_: chấm công thủ công, chấm tay

**Chấm công thủ công**:
Chấm công do HR nhập trực tiếp kèm lý do, không qua kiosk.
_Avoid_: chấm công dự phòng

**Chờ duyệt**:
Trạng thái của một lần chấm công chưa được tính vào lương cho đến khi HR xác nhận.

## Nhận diện

**Khuôn mặt mẫu**:
Bộ đặc trưng khuôn mặt đang dùng của một nhân viên, tạo ra từ một lần đăng ký khuôn mặt do HR thực hiện.
_Avoid_: FaceID, template, gallery

**Nhận nhầm**:
Kiosk chấp nhận một người là một nhân viên khác.
_Avoid_: false accept, khớp sai

**Từ chối nhầm**:
Kiosk từ chối một nhân viên đã đăng ký khuôn mặt hợp lệ đang đứng trước kiosk.
_Avoid_: false reject, không nhận ra

**Nghi giả mạo**:
Lượt quét bị nghi là dùng ảnh, video hoặc màn hình thay cho người thật. Chỉ HR được thấy nhãn này.
_Avoid_: spoof, gian lận

## Thiết bị

**Kiosk đã đăng ký**:
Máy chấm công cố định đã được quản lý kích hoạt và gắn với đúng một chi nhánh.
_Avoid_: thiết bị, device
