# Đăng ký ca và thông báo

Portal hiện có thêm màn **Đăng ký ca làm** dưới Lịch ca và màn **Thông báo**. Nhân viên đăng nhập chỉ đăng ký cho chính mình; HR/manager xem và duyệt/từ chối. Ca được duyệt mới được lưu thành ca chính (`REQ-<request_id>`), sau khi kiểm tra chi nhánh, kỳ lương đã chốt và lịch trùng. Mọi bước đều ghi audit.

API: `GET/POST /api/hrm/shift-requests`, `POST /api/hrm/shift-requests/{id}/decision`, `GET /api/hrm/notifications`, `POST /api/hrm/notifications/{id}/read`. Thông báo được lưu trong database cùng giao dịch nghiệp vụ, nên nhân viên vẫn nhận được trong app kể cả khi Zalo chưa hoạt động.

## Kênh Zalo ZBS

Zalo dùng tin nhắn mẫu ZBS qua số điện thoại. Cần OA/ZBS có quyền gửi, template đã duyệt, access token còn hiệu lực và số Zalo của nhân viên. Nhân viên tự nhập số và bật đồng ý trong Portal; API `GET/PUT /api/hrm/notifications/zalo/contact` chỉ cho tài khoản nhân viên liên kết xem/sửa số của chính mình. Không ghi số điện thoại hoặc access token vào audit.

Khai báo biến môi trường trên máy chủ (không commit giá trị thật):

```text
ZALO_ACCESS_TOKEN=<access token của OA/App>
ZALO_TEMPLATE_ID=<ID của template đã duyệt>
ZALO_TEMPLATE_DATA_JSON={"employee_code":"{employee_id}","content":"{message}","date":"{date}"}
```

Tên trường JSON phải khớp **chính xác** tham số của template được Zalo duyệt. Có thể dùng `{employee_id}`, `{title}`, `{message}`, `{date}` trong giá trị. Nội dung thông báo phải phù hợp giới hạn và mục đích đã duyệt của template. Đổi template hoặc token cần cập nhật cấu hình máy chủ; không nhập bí mật qua giao diện.

Tin mới vào `notification_outbox` với trạng thái `awaiting_configuration`. HR có thể kiểm tra `GET /api/hrm/notifications/zalo/status` và chủ động gọi `POST /api/hrm/notifications/zalo/dispatch` từ Portal. Dispatcher gửi tối đa 50 tin/lần đến endpoint ZBS chính thức, chỉ với liên hệ đã bật `opt_in`; nếu chưa cấu hình thì trả 409 và không gửi. Kết quả được ghi `sent` hoặc `failed`; những tin `failed` hiện cần HR đối chiếu thủ công, chưa có cơ chế tự thử lại. Không chạy dispatcher tự động trước khi xác minh template, đồng ý của nhân viên và quy trình token.

Tài liệu API ZBS: https://stc-developers.zdn.vn/docs/v2/zbs-template-message/gui-tin-template-qua-sdt/api-gui-tin-qua-sdt/api-gui-tin

## Giới hạn hiện tại

- Lịch đăng ký là nguyện vọng ca, chưa có quy tắc định biên, giới hạn giờ làm theo hợp đồng hoặc ca qua đêm riêng.
- Tin trong app hiện tải lại mỗi 30 giây; chưa có push/WebSocket cho thông báo.
- Gửi Zalo cần cấu hình thật, template được duyệt và số nhận tin có đồng ý. Không có SMS fallback.
