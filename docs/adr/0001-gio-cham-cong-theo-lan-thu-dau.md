# Giờ chấm công lấy theo Lần thử đầu khi có Từ chối nhầm

Một phút trễ quá 5 phút làm mất trọn thưởng chuyên cần, nên nếu Giờ chấm công là lúc quét thành công thì nhân viên bị Từ chối nhầm sẽ chịu thiệt vì lỗi của máy. Vì vậy khi nhân viên quét thành công (bằng khuôn mặt hoặc Chấm công dự phòng) trong vòng 10 phút sau một Lượt quét bị từ chối, Giờ chấm công được lấy theo Lần thử đầu. Điều này chỉ áp dụng khi lượt bị từ chối có người giống nhất chính là nhân viên đó, độ giống ≥ 0,40 và không bị gắn Nghi giả mạo. Không đủ điều kiện thì vẫn dùng giờ quét thành công và gắn cờ để HR xem.

## Considered Options

- Giữ giờ quét thành công: đơn giản nhưng đẩy rủi ro do máy sang nhân viên.
- Luôn để HR điều chỉnh tay: công bằng nhưng tạo khối lượng duyệt lớn mỗi ngày.

## Consequences

Mọi Lượt quét, kể cả bị từ chối, phải được lưu lại cùng người giống nhất và độ giống, vì đó là căn cứ để lùi Giờ chấm công. Đổi ngưỡng 0,40 hay cửa sổ 10 phút sẽ làm thay đổi trực tiếp phút trễ và lương.
