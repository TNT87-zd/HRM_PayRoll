import type { Account, Role } from './auth/types';
export type AppRoute = { path: string; title: string; roles: Role[]; shell: 'management' | 'employee' | 'kiosk'; legacy?: string; issue?: number };
const management: Role[] = ['hr', 'manager'];
export const appRoutes: AppRoute[] = [
  { path: '/manage', title: 'Giới thiệu hệ thống', roles: management, shell: 'management' },
  { path: '/manage/accounts', title: 'Tài khoản nhân viên', roles: management, shell: 'management' },
  { path: '/manage/people', title: 'Nhân sự', roles: management, shell: 'management', legacy: '/portal.html#people', issue: 29 },
  { path: '/manage/enrollment', title: 'Đăng ký khuôn mặt', roles: management, shell: 'management', legacy: '/enroll.html', issue: 29 },
  { path: '/manage/schedule', title: 'Lịch ca', roles: management, shell: 'management', legacy: '/portal.html#schedule', issue: 30 },
  { path: '/manage/notifications', title: 'Thông báo', roles: management, shell: 'management', legacy: '/portal.html#notifications', issue: 30 },
  { path: '/manage/attendance', title: 'Bảng công', roles: management, shell: 'management', legacy: '/portal.html#attendance', issue: 31 },
  { path: '/manage/leave', title: 'Duyệt đơn nghỉ', roles: management, shell: 'management', legacy: '/portal.html#leave', issue: 31 },
  { path: '/manage/audit', title: 'Nhật ký thao tác', roles: management, shell: 'management', legacy: '/portal.html#audit', issue: 31 },
  { path: '/manage/payroll', title: 'Bảng lương', roles: management, shell: 'management', legacy: '/portal.html#salary', issue: 32 },
  { path: '/employee', title: 'Không gian của tôi', roles: ['employee'], shell: 'employee', legacy: '/employee.html', issue: 33 },
  { path: '/manage/overview', title: 'Tổng quan vận hành', roles: management, shell: 'management', legacy: '/admin.html', issue: 34 },
  { path: '/kiosk', title: 'Chấm công tại kiosk', roles: [...management, 'kiosk'], shell: 'kiosk', legacy: '/kiosk.html', issue: 35 },
];
export function accountHome(account: Account) {
  return account.role === 'employee' ? '/employee' : account.role === 'kiosk' ? '/kiosk' : '/manage';
}
const legacyPaths: Record<string, string> = {
  '/admin.html': '/manage/overview', '/employee.html': '/employee', '/kiosk.html': '/kiosk', '/enroll.html': '/manage/enrollment',
};
const portalHashes: Record<string, string> = { '#approvals': '/manage/accounts', '#people': '/manage/people', '#schedule': '/manage/schedule', '#attendance': '/manage/attendance', '#leave': '/manage/leave', '#salary': '/manage/payroll', '#notifications': '/manage/notifications', '#audit': '/manage/audit' };
/** Allow only registered, role-permitted destinations; never navigate to supplied origins. */
export function permittedDestination(account: Account, next: string) {
  if (!next.startsWith('/') || next.startsWith('//') || /[\\\u0000-\u001f]/.test(next)) return accountHome(account);
  let url: URL;
  try { url = new URL(next, window.location.origin); } catch { return accountHome(account); }
  if (url.origin !== window.location.origin) return accountHome(account);
  let path = url.pathname.replace(/^\/app(?=\/|$)/, '') || '/';
  let hash = url.hash;
  if (path === '/portal.html') { path = portalHashes[hash] || '/manage'; hash = ''; }
  else if (legacyPaths[path]) path = legacyPaths[path];
  const route = appRoutes.find(r => r.path === path && r.roles.includes(account.role));
  return route ? path + url.search + hash : accountHome(account);
}
