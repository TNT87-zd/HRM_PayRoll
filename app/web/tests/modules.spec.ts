import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const password = 'test-password-123';

async function setupAndSignIn(page: Page, request: APIRequestContext) {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  await page.goto('/app/login');
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill('manager');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Giới thiệu hệ thống' })).toBeVisible();
}

test('people, schedule, manual attendance, employee leave flow, payroll, overview, notifications, audit and kiosk render cleanly', async ({
  page,
  request,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await setupAndSignIn(page, request);

  // Verify showcase banner, no desktop top bar, & clean presentation on /manage
  await expect(page.locator('header:not(main header)')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Giới thiệu hệ thống Cà phê 5TN' })).toBeVisible();
  await expect(page.getByText(/Giải pháp đồng bộ chấm công khuôn mặt AI/)).toBeVisible();
  await expect(page.getByText('Phân hệ công việc')).toHaveCount(0);
  await expect(page.getByText('Vừa chấm công')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Banner tiếp theo' })).toHaveCount(0);
  await expect(page.getByText('Ca A · 07:00 – 15:00')).toHaveCount(0);

  // Verify hover-collapsible sidebar behavior on desktop
  const aside = page.locator('aside');
  await expect(aside).toBeVisible();
  expect((await aside.boundingBox())?.width).toBe(72);
  await aside.hover();
  await expect(page.getByRole('button', { name: 'Ghim cố định thanh điều hướng' })).toBeVisible();
  await expect
    .poll(async () => (await aside.boundingBox())?.width)
    .toBe(256);
  await page.mouse.move(720, 300);
  await expect
    .poll(async () => (await aside.boundingBox())?.width)
    .toBe(72);

  // 1. People: verify instant row-click detail (no Xem button), updated face labels, and create FT barista
  await page.goto('/app/manage/people');
  await expect(page.getByRole('heading', { name: 'Nhân sự' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Xem', exact: true })).toHaveCount(0);
  await expect(page.getByText('Khuôn mặt mẫu')).toHaveCount(0);
  await expect(page.getByText('Đã đăng ký khuôn mặt').first()).toBeVisible();
  await page.locator('tbody tr').first().click();
  await expect(page.getByRole('heading', { name: 'Hồ sơ chi tiết' })).toBeVisible();
  await page.getByRole('button', { name: 'Thêm nhân viên' }).click();
  await page.getByLabel('Họ và tên', { exact: true }).fill('Nguyễn Minh Khôi');
  await page.getByLabel('Lương tháng (₫)', { exact: true }).fill('9500000');
  await page.getByRole('button', { name: 'Tạo hồ sơ nhân viên' }).click();
  await expect(page.getByRole('status')).toContainText('Đã tạo hồ sơ Nguyễn Minh Khôi');

  // 2. Schedule: assign shift via button-card selector (no combobox or raw employee IDs)
  await page.goto('/app/manage/schedule');
  await expect(page.getByRole('heading', { name: 'Lịch ca' })).toBeVisible();
  await page.getByRole('button', { name: 'Xếp ca mới' }).click();
  await expect(page.locator('#shift-preset')).toHaveCount(0);
  await expect(page.locator('dialog')).not.toContainText('NV000');
  await page.locator('dialog').getByRole('button', { name: /Ca B · Chiều tối/ }).click();
  await page.locator('dialog').getByRole('button', { name: /Ca A · Sáng/ }).click();
  await page.getByLabel('Ngày làm việc', { exact: true }).fill('2026-11-10');
  await page.getByRole('button', { name: 'Lưu lịch ca' }).click();
  await expect(page.getByRole('status')).toContainText('Đã xếp Ca A');

  // 3. Attendance: record manual IN for that shift in 2026-11
  await page.goto('/app/manage/attendance');
  await expect(page.getByRole('heading', { name: 'Bảng công' })).toBeVisible();
  await page.getByLabel('Chọn kỳ chấm công').fill('2026-11');
  await expect(page.getByText('Ca A · Sáng', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Chấm công thủ công' }).click();
  await page
    .getByLabel(/Lý do ghi nhận thủ công/)
    .fill('Xác nhận giờ vào ca sáng từ quản lý trực tiếp');
  await page.getByRole('button', { name: 'Lưu chấm công thủ công' }).click();
  await expect(page.getByRole('status')).toContainText('Đã ghi nhận Chấm công thủ công');

  // 4. Create employee account -> submit leave from Employee Portal -> approve on Leave page
  await page.goto('/app/manage/accounts');
  await page.getByText('Tạo tài khoản trực tiếp', { exact: true }).click();
  await page.getByLabel('Mã nhân viên', { exact: true }).fill('NV005');
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill('nv005.portal');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Đã tạo tài khoản nv005.portal');

  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill('nv005.portal');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Không gian của tôi' })).toBeVisible();

  await page.getByRole('tab', { name: 'Nghỉ phép' }).click();
  await page.getByLabel('Từ ngày', { exact: true }).fill('2026-11-20');
  await page.getByLabel('Đến ngày', { exact: true }).fill('2026-11-20');
  await page.getByLabel(/Lý do xin nghỉ/).fill('Khám sức khỏe định kỳ');
  await page.getByRole('button', { name: 'Gửi đơn nghỉ phép' }).click();
  await expect(page.getByRole('status')).toContainText('Đã gửi đơn xin nghỉ phép');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill('manager');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/manage$/);

  await page.goto('/app/manage/leave');
  await expect(page.getByRole('heading', { name: 'Duyệt đơn nghỉ' })).toBeVisible();
  await page
    .getByRole('row')
    .filter({ hasText: 'Khám sức khỏe định kỳ' })
    .getByRole('button', { name: 'Duyệt', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('Đã duyệt đơn nghỉ phép');

  // 5. Verify Enrollment, Payroll, Overview, Notifications, Audit and Kiosk screens
  for (const [path, heading] of [
    ['/app/manage/enrollment', 'Đăng ký khuôn mặt'],
    ['/app/manage/payroll', 'Bảng lương'],
    ['/app/manage/overview', 'Tổng quan vận hành'],
    ['/app/manage/notifications', 'Thông báo'],
    ['/app/manage/audit', 'Nhật ký thao tác'],
    ['/app/kiosk', 'Chấm công tại kiosk'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, level: 1, exact: true })).toBeVisible();
  }

  expect(pageErrors).toEqual([]);
});
