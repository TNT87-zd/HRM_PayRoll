import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  CalendarCheck2,
  CalendarDays,
  ClipboardList,
  FileCheck2,
  History,
  LayoutDashboard,
  LogOut,
  Pin,
  PinOff,
  ScanFace,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { appRoutes, type AppRoute } from '../routes';
import { useSession } from '../auth/session';
import { errorMessage, requestJSON } from './api';
import { ErrorNotice } from './ui';
import { Logo, LogoMark } from '@/components/logo';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const roleNames = {
  manager: 'Quản lý',
  hr: 'Nhân sự (HR)',
  employee: 'Nhân viên',
  kiosk: 'Vận hành kiosk',
} as const;

const ROUTE_ICONS: Record<string, LucideIcon> = {
  '/manage': Sparkles,
  '/manage/overview': BarChart3,
  '/manage/people': Users,
  '/manage/enrollment': ScanFace,
  '/manage/accounts': ShieldCheck,
  '/manage/schedule': CalendarDays,
  '/manage/attendance': ClipboardList,
  '/manage/leave': FileCheck2,
  '/manage/payroll': Wallet,
  '/manage/notifications': Bell,
  '/manage/audit': History,
  '/employee': UserRound,
  '/kiosk': CalendarCheck2,
};

const MOBILE_MANAGER_PATHS = [
  '/manage',
  '/manage/people',
  '/manage/schedule',
  '/manage/attendance',
  '/manage/payroll',
];

const SHORT_TITLES: Record<string, string> = {
  '/manage': 'Giới thiệu',
  '/manage/people': 'Nhân sự',
  '/manage/schedule': 'Lịch ca',
  '/manage/attendance': 'Bảng công',
  '/manage/payroll': 'Lương',
};

const SIDEBAR_PIN_KEY = 'hrm:sidebar-pinned';

type NotificationRow = { notification_id: string; read: boolean };

export function AppLayout({ route, children }: { route: AppRoute; children: ReactNode }) {
  const { account, signOut, switchDemoRole } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const asideRef = useRef<HTMLElement | null>(null);

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true,
  );

  // Auto-hide/expand on hover by default; optional pin to keep docked
  const [pinned, setPinned] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_PIN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [hovered, setHovered] = useState(false);
  const [focusedWithin, setFocusedWithin] = useState(false);

  const sidebarExpanded = pinned || hovered || focusedWithin;

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    setIsDesktop(mq.matches);
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!account || account.role === 'kiosk') {
      setUnreadCount(0);
      return;
    }
    const controller = new AbortController();
    requestJSON<NotificationRow[]>('/api/hrm/notifications', { signal: controller.signal })
      .then((rows) => setUnreadCount(rows.filter((r) => !r.read).length))
      .catch(() => undefined);
    return () => controller.abort();
  }, [account, location.pathname]);

  if (!account) return null;

  const homePath =
    account.role === 'employee' ? '/employee' : account.role === 'kiosk' ? '/kiosk' : '/manage';
  const permittedRoutes = appRoutes.filter((r) => r.roles.includes(account.role));
  const todayFormatted = new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date());

  const isInternalDemo = account.username.startsWith('__');
  const isEmployeeDemo = account.username === 'nhanvien.demo';
  const displayAccountName = isInternalDemo
    ? 'Quản trị viên'
    : isEmployeeDemo && account.full_name
      ? account.full_name
      : account.username;
  const displayRoleSubtitle = isInternalDemo
    ? `${roleNames[account.role]} · Phiên demo`
    : isEmployeeDemo
      ? `Nhân viên Demo${account.employee_id ? ` · ${account.employee_id}` : ''}`
      : account.employee_id
        ? `${roleNames[account.role]} · ${account.employee_id}`
        : roleNames[account.role];
  const avatarSeed = isInternalDemo ? roleNames[account.role] : displayAccountName;
  const canSwitchDemo = Boolean(account.demo_switch_available);
  const switchTargetRole = account.role === 'employee' ? 'manager' : 'employee';
  const switchLabel =
    account.role === 'employee' ? 'Đổi về Quản lý' : 'Đổi sang Nhân viên';

  function togglePin() {
    setPinned((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_PIN_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  function handlePointerEnter(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'touch') return;
    if (window.matchMedia('(hover: hover)').matches) {
      setHovered(true);
    }
  }

  function handlePointerLeave(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'touch') return;
    setHovered(false);
  }

  function handleBlur(event: FocusEvent<HTMLElement>) {
    const nextTarget = event.relatedTarget as Node | null;
    if (!asideRef.current?.contains(nextTarget)) {
      setFocusedWithin(false);
    }
  }

  async function handleDemoSwitch() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await switchDemoRole(switchTargetRole);
      navigate(next.role === 'employee' ? '/employee' : '/manage', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError('');
    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (route.shell === 'kiosk') {
    return (
      <div className="min-h-dvh bg-[#09090d] text-white">
        <a href="#main-content" className="visually-hidden rounded-lg bg-white px-4 py-2 text-black">
          Đến nội dung chính
        </a>
        <header className="border-b border-white/10 bg-[#0e0e14]/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <LogoMark className="size-9" />
              <div>
                <p className="text-sm font-semibold tracking-tight text-white">Cà phê 5TN · Kiosk</p>
                <p className="text-xs text-white/60">{todayFormatted}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {account.role !== 'kiosk' ? (
                <Link
                  to="/manage"
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/10"
                >
                  Về cổng quản lý
                </Link>
              ) : null}
              {canSwitchDemo ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleDemoSwitch()}
                  disabled={busy}
                  className="border-amber-400/30 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 hover:text-amber-100"
                >
                  <ArrowLeftRight className="size-3.5" aria-hidden="true" />
                  {switchLabel}
                </Button>
              ) : null}
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-white/85">
                <strong className="font-semibold">{displayAccountName}</strong> ·{' '}
                {roleNames[account.role]}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={logout}
                disabled={busy}
                className="border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white"
              >
                <LogOut className="size-3.5" aria-hidden="true" />
                {busy ? 'Đang đăng xuất…' : 'Đăng xuất'}
              </Button>
            </div>
          </div>
        </header>
        <main id="main-content" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
          {error ? <ErrorNotice message={error} /> : null}
          {children}
        </main>
      </div>
    );
  }

  const mobileNavItems =
    route.shell === 'management'
      ? MOBILE_MANAGER_PATHS.map((p) => permittedRoutes.find((r) => r.path === p)).filter(
          (r): r is AppRoute => Boolean(r),
        )
      : [];

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main-content"
        className="visually-hidden fixed top-2 left-2 z-50 rounded-lg border bg-card px-4 py-2 text-sm font-medium shadow-md"
      >
        Đến nội dung chính
      </a>

      {/* Desktop Auto-Expand Hover Sidebar (with integrated account & logout footer) */}
      {isDesktop ? (
        <aside
          ref={asideRef}
          onPointerEnter={handlePointerEnter}
          onPointerLeave={handlePointerLeave}
          onFocus={() => setFocusedWithin(true)}
          onBlur={handleBlur}
          className={cn(
            'fixed inset-y-0 left-0 z-30 flex flex-col border-r bg-sidebar transition-[width,box-shadow] duration-200 ease-out',
            sidebarExpanded ? 'w-64' : 'w-[72px]',
            sidebarExpanded && !pinned && 'shadow-2xl shadow-black/10',
          )}
        >
          <div
            className={cn(
              'flex items-center pt-5 pb-4 transition-[padding] duration-200',
              sidebarExpanded ? 'justify-between px-4' : 'justify-center px-2',
            )}
          >
            <Link to={homePath} className="inline-flex min-w-0 items-center">
              <Logo
                collapsed={!sidebarExpanded}
                subtitle={account.role === 'employee' ? 'Cổng nhân viên' : 'Quản trị nhân sự & lương'}
                markClassName="size-10"
              />
            </Link>
            {sidebarExpanded ? (
              <button
                type="button"
                aria-pressed={pinned}
                aria-label={pinned ? 'Bỏ ghim thanh điều hướng' : 'Ghim cố định thanh điều hướng'}
                onClick={togglePin}
                className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {pinned ? (
                  <PinOff className="size-4 text-primary" aria-hidden="true" />
                ) : (
                  <Pin className="size-4" aria-hidden="true" />
                )}
              </button>
            ) : null}
          </div>

          <nav
            aria-label="Điều hướng chính"
            className={cn(
              'flex flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto pb-3 transition-[padding] duration-200',
              sidebarExpanded ? 'px-3' : 'items-center px-2',
            )}
          >
            {permittedRoutes.map((item) => {
              const Icon = ROUTE_ICONS[item.path] ?? LayoutDashboard;
              const hasBadge = item.path === '/manage/notifications' && unreadCount > 0;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  end={item.path === '/manage' || item.path === '/employee'}
                  className={({ isActive }) =>
                    cn(
                      'relative flex items-center rounded-xl text-sm font-medium transition-colors',
                      sidebarExpanded
                        ? 'min-h-10 w-full justify-between gap-2.5 px-3 py-2'
                        : 'size-11 justify-center',
                      isActive
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )
                  }
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                    <span
                      className={cn(
                        'truncate transition-opacity duration-150',
                        sidebarExpanded ? 'opacity-100' : 'visually-hidden',
                      )}
                    >
                      {item.title}
                    </span>
                  </span>
                  {hasBadge ? (
                    sidebarExpanded ? (
                      <span className="rounded-full bg-destructive px-1.5 py-0.5 text-[11px] leading-none font-semibold text-white">
                        {unreadCount}
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-sidebar"
                      />
                    )
                  ) : null}
                </NavLink>
              );
            })}
          </nav>

          {/* Integrated Account & Logout Footer (icon anchors stay fixed horizontally on expand) */}
          <div
            className={cn(
              'flex flex-col gap-1.5 border-t py-3 transition-[padding] duration-200',
              sidebarExpanded ? 'px-3' : 'items-center px-2',
            )}
          >
            <div
              className={cn(
                'flex items-center rounded-xl bg-muted/60 transition-colors',
                sidebarExpanded ? 'w-full gap-2.5 px-2.5 py-2' : 'size-11 justify-center',
              )}
            >
              <Avatar name={avatarSeed} size="sm" />
              <div className={cn('min-w-0 flex-1 leading-tight', !sidebarExpanded && 'visually-hidden')}>
                <p className="truncate text-sm font-semibold text-foreground">
                  {displayAccountName}
                </p>
                <p className="truncate text-xs text-muted-foreground">{displayRoleSubtitle}</p>
              </div>
            </div>

            {canSwitchDemo ? (
              <button
                type="button"
                onClick={() => void handleDemoSwitch()}
                disabled={busy}
                className={cn(
                  'flex cursor-pointer items-center rounded-xl bg-primary/10 text-sm font-medium text-primary transition-colors hover:bg-primary/15 active:scale-[0.98] disabled:opacity-50',
                  sidebarExpanded
                    ? 'min-h-10 w-full gap-2.5 px-3 py-2'
                    : 'size-11 justify-center',
                )}
              >
                <ArrowLeftRight className="size-[18px] shrink-0" aria-hidden="true" />
                <span className={cn('truncate', !sidebarExpanded && 'visually-hidden')}>
                  {switchLabel}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={logout}
              disabled={busy}
              title="Đăng xuất"
              className={cn(
                'flex cursor-pointer items-center rounded-xl text-sm font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive active:scale-[0.98] disabled:opacity-50',
                sidebarExpanded
                  ? 'min-h-10 w-full gap-2.5 px-3 py-2'
                  : 'size-11 justify-center',
              )}
            >
              <LogOut className="size-[18px] shrink-0" aria-hidden="true" />
              <span className={cn('truncate', !sidebarExpanded && 'visually-hidden')}>
                {busy ? 'Đang đăng xuất…' : 'Đăng xuất'}
              </span>
            </button>
          </div>
        </aside>
      ) : null}

      {/* Main Content Area (No top bar on desktop; compact top bar only on mobile/tablet) */}
      <div
        className={cn(
          'transition-[padding] duration-200 ease-out',
          pinned ? 'lg:pl-64' : 'lg:pl-[72px]',
        )}
      >
        {!isDesktop ? (
          <header className="sticky top-0 z-20 border-b bg-background/95 pt-[env(safe-area-inset-top,0px)] backdrop-blur">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
              <Link to={homePath} className="flex min-w-0 items-center gap-2">
                <LogoMark className="size-8" />
                <span className="truncate text-sm font-semibold">Cà phê 5TN</span>
              </Link>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={account.role === 'employee' ? '/employee#notifications' : '/manage/notifications'}
                  aria-label={
                    unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : 'Thông báo'
                  }
                  className="relative grid size-9 place-items-center rounded-lg border bg-card text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Bell className="size-4" aria-hidden="true" />
                  {unreadCount > 0 ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-card"
                    />
                  ) : null}
                </Link>
                <span className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground">
                  {displayAccountName}
                </span>
                {canSwitchDemo ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleDemoSwitch()}
                    disabled={busy}
                  >
                    <ArrowLeftRight className="size-3.5" aria-hidden="true" />
                    {switchLabel}
                  </Button>
                ) : null}
                <Button type="button" variant="outline" size="sm" onClick={logout} disabled={busy}>
                  <LogOut className="size-3.5" aria-hidden="true" />
                  {busy ? 'Đang đăng xuất…' : 'Đăng xuất'}
                </Button>
              </div>
            </div>

            {permittedRoutes.length > 1 ? (
              <nav
                aria-label="Điều hướng di động"
                className="flex gap-1 overflow-x-auto border-t px-3 py-1.5"
              >
                {permittedRoutes.map((item) => (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === '/manage' || item.path === '/employee'}
                    className={({ isActive }) =>
                      cn(
                        'shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors',
                        isActive
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )
                    }
                  >
                    {item.title}
                  </NavLink>
                ))}
              </nav>
            ) : null}
          </header>
        ) : null}

        <main
          id="main-content"
          className={cn(
            'mx-auto w-full max-w-[1440px] px-4 pt-5 sm:px-6 lg:px-8 lg:pt-7 lg:pb-10 xl:px-10',
            mobileNavItems.length > 0 ? 'pb-24' : 'pb-12',
          )}
        >
          {error ? <ErrorNotice message={error} /> : null}
          {children}
        </main>
      </div>

      {/* Mobile Bottom Shortcut Bar for Management */}
      {!isDesktop && mobileNavItems.length > 0 ? (
        <nav
          aria-label="Lối tắt quản lý"
          className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur"
        >
          {mobileNavItems.map((item) => {
            const Icon = ROUTE_ICONS[item.path] ?? LayoutDashboard;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/manage'}
                className={({ isActive }) =>
                  cn(
                    'flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-medium',
                    isActive ? 'text-primary' : 'text-muted-foreground',
                  )
                }
              >
                <Icon className="size-5" aria-hidden="true" />
                <span className="truncate">{SHORT_TITLES[item.path] ?? item.title}</span>
              </NavLink>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
