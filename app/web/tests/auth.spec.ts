import { test, expect, type Page } from '@playwright/test';
const password = 'test-password-123';
const apiOrigin = `http://127.0.0.1:${Number(process.env.HRM_TEST_API_PORT || 8765)}`;
async function credentials(page: Page, username: string) {
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill(username);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
}
test('first manager setup, session restoration and logout', async ({ page }) => {
  await page.goto('/app/login');
  await page.getByRole('link', { name: 'Thiết lập quản lý đầu tiên' }).click();
  await credentials(page, 'manager');
  await page.getByRole('button', { name: 'Tạo tài khoản quản lý' }).click();
  await expect(page.getByRole('heading', { name: 'Giới thiệu hệ thống' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('manager', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(page.getByRole('heading', { name: 'Đăng nhập', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Thiết lập quản lý đầu tiên' })).toHaveCount(0);
});

async function login(page: Page, username = 'manager', next = '') {
  await page.goto('/app/login' + (next ? '?next=' + encodeURIComponent(next) : ''));
  await credentials(page, username);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}
test('employee requests an account, manager approves, employee can sign in', async ({ page, request }) => {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  await page.goto('/app/login');
  await page.getByRole('link', { name: 'Gửi yêu cầu đăng ký' }).click();
  await page.getByLabel('Mã nhân viên').fill('NV001');
  await credentials(page, 'approved-staff');
  await page.getByRole('button', { name: 'Gửi yêu cầu đăng ký' }).click();
  await expect(page.getByRole('status')).toContainText('chờ quản lý duyệt');
  await login(page, 'approved-staff');
  await expect(page.getByRole('alert')).toContainText('không đúng');
  await login(page, 'manager', '/app/manage/accounts');
  const row = page.getByRole('row').filter({ hasText: 'approved-staff' });
  await expect(row).toContainText('Chờ duyệt');
  await page.screenshot({ path: 'test-results/accounts-desktop.png', fullPage: true });
  await row.getByRole('button', { name: 'Duyệt', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Đã duyệt');
  await page.reload();
  await expect(page.getByText('Không có yêu cầu chờ duyệt')).toBeVisible();
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await login(page, 'approved-staff', '/app/manage/accounts');
  await expect(page).toHaveURL(/\/app\/employee$/);
  await expect(page.getByRole('link', { name: 'Tài khoản nhân viên', exact: true })).toHaveCount(0);
  await page.goto('/app/manage/accounts');
  await expect(page.getByRole('heading', { name: 'Bạn không có quyền truy cập' })).toBeVisible();
  expect((await page.request.get('/api/hrm/auth/employee-registrations')).status()).toBe(403);
});

test('manager rejects a request; it stays rejected after reload and cannot log in', async ({ page, request }) => {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  const registration = await request.post('/api/hrm/auth/employee-register', { data: { username: 'rejected-staff', password, employee_id: 'NV002' } });
  expect(registration.status()).toBe(202);
  await login(page, 'manager', '/portal.html#approvals');
  await page.getByRole('row').filter({ hasText: 'rejected-staff' }).getByRole('button', { name: 'Từ chối', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Đã từ chối');
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'rejected-staff' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await login(page, 'rejected-staff');
  await expect(page.getByRole('alert')).toContainText('không đúng');
});

test('manager creates a real employee account directly and duplicate creation shows an error', async ({ page, request }) => {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  await login(page, 'manager', '/app/manage/accounts');
  await page.getByText('Tạo tài khoản trực tiếp', { exact: true }).click();
  await page.getByLabel('Mã nhân viên').fill('NV003');
  await credentials(page, 'direct-staff');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Đã tạo tài khoản direct-staff');
  await page.getByLabel('Mã nhân viên').fill('NV003');
  await credentials(page, 'duplicate-staff');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('đã có tài khoản');
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'direct-staff');
  await expect(page.getByRole('heading', { name: 'Không gian của tôi' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('direct-staff', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/employee-mobile.png', fullPage: true });
});

test('hostile next destinations never escape the app; allowed deep links survive login', async ({ page, request }) => {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  for (const next of ['//evil.example', '/\\evil.example', 'https://evil.example', '/app/login?next=//evil.example', '/api/auth/logout']) {
    await login(page, 'manager', next);
    await expect(page).toHaveURL(/\/app\/manage$/);
    await page.getByRole('button', { name: 'Đăng xuất' }).click();
  }
  await page.goto('/app/manage/leave?month=2026-11');
  await expect(page.getByRole('heading', { name: 'Đăng nhập', exact: true })).toBeVisible();
  await credentials(page, 'manager');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/manage\/leave\?month=2026-11$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Duyệt đơn nghỉ' })).toBeVisible();
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await page.goto('/app/login?next=/portal.html#leave');
  await credentials(page, 'manager');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/manage\/leave$/);
});

test('expired server session returns to login with destination retained', async ({ page, request }) => {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  await login(page, 'manager', '/app/manage/accounts');
  await expect(page.getByRole('heading', { name: 'Tài khoản nhân viên' })).toBeVisible();
  expect((await request.post(`${apiOrigin}/__test__/expire`)).ok()).toBe(true);
  await page.getByRole('button', { name: 'Làm mới yêu cầu' }).click();
  await expect(page.getByRole('status')).toContainText('Phiên đăng nhập đã hết hạn');
  await credentials(page, 'manager');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/manage\/accounts$/);
});

test('HR has management access and cookie WebSocket; kiosk has its own restricted shell', async ({ page, request }) => {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  expect((await request.post(`${apiOrigin}/__test__/roles`)).ok()).toBe(true);
  await login(page, 'hr-staff');
  await expect(page.getByRole('link', { name: 'Tài khoản nhân viên', exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => new Promise<boolean>(resolve => {
    const socket = new WebSocket(location.origin.replace('http', 'ws') + '/ws/events');
    const timer = setTimeout(() => { socket.close(); resolve(false); }, 5000);
    socket.onopen = () => { clearTimeout(timer); socket.close(); resolve(true); };
    socket.onerror = () => { clearTimeout(timer); resolve(false); };
  }))).toBe(true);
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await login(page, 'kiosk-staff', '/app/manage/accounts');
  await expect(page).toHaveURL(/\/app\/kiosk$/);
  await expect(page.getByRole('navigation', { name: 'Điều hướng chính' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Chấm công tại kiosk' })).toBeVisible();
  expect((await page.request.get('/api/hrm/auth/employee-registrations')).status()).toBe(403);
  await page.goto('/app/employee');
  await expect(page.getByRole('heading', { name: 'Bạn không có quyền truy cập' })).toBeVisible();
});

test('network failures show recovery; a stale approval is rejected by the backend', async ({ page, request }) => {
  await request.post('/api/auth/setup', { data: { username: 'manager', password } });
  await request.post('/api/hrm/auth/employee-register', { data: { username: 'stale-staff', password, employee_id: 'NV004' } });
  await login(page, 'manager', '/app/manage/accounts');
  const row = page.getByRole('row').filter({ hasText: 'stale-staff' });
  await expect(row).toBeVisible();
  const pending = (await (await page.request.get('/api/hrm/auth/employee-registrations')).json()).find((r: { username: string }) => r.username === 'stale-staff');
  await page.request.post('/api/hrm/auth/employee-registrations/NV004', { data: { request_id: pending.request_id, approved: false } });
  await row.getByRole('button', { name: 'Duyệt', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Yêu cầu đã thay đổi');
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(row).toHaveCount(0);
  await page.route('**/api/hrm/auth/employee-registrations', route => route.abort());
  await page.getByRole('button', { name: 'Làm mới yêu cầu' }).click();
  await expect(page.getByRole('alert')).toContainText('Không kết nối được máy chủ');
  await page.unroute('**/api/hrm/auth/employee-registrations');
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByText('Không có yêu cầu chờ duyệt')).toBeVisible();
});
