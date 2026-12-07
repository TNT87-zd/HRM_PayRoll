import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import {
  ArrowLeftRight,
  BarChart3,
  CalendarDays,
  ScanFace,
  ShieldCheck,
  UserRound,
  Wallet,
} from 'lucide-react';
import { requestJSON, errorMessage } from '../shared/api';
import { Button, ErrorNotice, Loading, StatusNotice } from '../shared/ui';
import { permittedDestination } from '../routes';
import { useSession } from './session';
import { CredentialFields, readCredentials } from './credentials';
import type { Account, DemoEmployeeInfo } from './types';
import { Logo } from '@/components/logo';
import { BannerCarousel } from '@/components/banner-carousel';

type AuthStatus = {
  setup_required: boolean;
  local_setup_allowed: boolean;
  demo_mode_available?: boolean;
  demo_employee?: DemoEmployeeInfo | null;
};

const HIGHLIGHTS = [
  { icon: ScanFace, label: 'Chấm công khuôn mặt & Liveness' },
  { icon: CalendarDays, label: 'Điều phối lịch ca A/B & PT' },
  { icon: Wallet, label: 'Tính lương chuẩn 2026' },
  { icon: BarChart3, label: 'Phân tích chuyên cần & AI/ML' },
];

export function AuthPage({ mode = 'login' }: { mode?: 'login' | 'setup' }) {
  const session = useSession();
  const location = useLocation();
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const requested = new URLSearchParams(location.search).get('next') || '';
  const next = requested.includes('#') ? requested : requested + location.hash;

  const loadStatus = () => {
    setStatusError('');
    requestJSON<AuthStatus>('/api/auth/status', { auth: false })
      .then(setStatus)
      .catch((e) => setStatusError(errorMessage(e)));
  };

  useEffect(loadStatus, [mode]);

  if (session.account) return <Navigate replace to={permittedDestination(session.account, next)} />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      session.signIn(
        await requestJSON<Account>(`/api/auth/${mode}`, {
          method: 'POST',
          body: readCredentials(event.currentTarget),
          auth: false,
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
      if (mode === 'setup') loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function quickSwitch(role: 'manager' | 'employee') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await session.switchDemoRole(role);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const allowed = status?.setup_required && status.local_setup_allowed;

  return (
    <AuthLayout title={mode === 'setup' ? 'Thiết lập quản lý đầu tiên' : 'Đăng nhập'}>
      <p className="mt-1.5 text-sm text-muted-foreground">
        {mode === 'setup'
          ? 'Tạo tài khoản quản lý đầu tiên trên máy chủ cục bộ để bắt đầu vận hành hệ thống.'
          : 'Đăng nhập bằng tài khoản được cấp để mở không gian làm việc của bạn.'}
      </p>

      {session.expired ? (
        <StatusNotice>Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.</StatusNotice>
      ) : null}
      {statusError ? <ErrorNotice message={statusError} retry={loadStatus} /> : null}
      {mode === 'setup' && !status && !statusError ? <Loading /> : null}
      {mode === 'setup' && status && !allowed ? (
        <ErrorNotice
          message={
            status.setup_required
              ? 'Chỉ có thể thiết lập quản lý đầu tiên trực tiếp trên máy chủ qua localhost.'
              : 'Hệ thống đã có tài khoản quản lý. Vui lòng đăng nhập.'
          }
        />
      ) : null}

      {mode === 'login' && status?.demo_mode_available ? (
        <div className="mt-5 rounded-2xl border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <ArrowLeftRight className="size-4 text-primary" aria-hidden="true" />
            <span>Chuyển nhanh chế độ Demo & Test</span>
          </div>
          {status.demo_employee ? (
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              Tài khoản nhân viên tích hợp sẵn:{' '}
              <code className="rounded bg-background px-1.5 py-0.5 font-mono font-semibold text-foreground">
                {status.demo_employee.username}
              </code>{' '}
              ({status.demo_employee.full_name} · {status.demo_employee.employee_id}). Chỉ vào được bằng nút
              bên dưới trên localhost.
            </p>
          ) : null}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button
              type="button"
              size="sm"
              onClick={() => void quickSwitch('employee')}
              disabled={busy}
            >
              <UserRound className="size-3.5" aria-hidden="true" />
              Vào cổng Nhân viên
            </Button>
            <Button
              type="button"
              size="sm"
              className="secondary"
              onClick={() => void quickSwitch('manager')}
              disabled={busy}
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              Vào cổng Quản lý
            </Button>
          </div>
        </div>
      ) : null}

      {mode === 'login' || allowed ? (
        <form onSubmit={submit} aria-busy={busy} className="mt-5">
          <fieldset disabled={busy} className="space-y-4">
            <legend className="visually-hidden">
              {mode === 'setup' ? 'Thông tin tài khoản quản lý' : 'Thông tin đăng nhập'}
            </legend>
            <CredentialFields newPassword={mode === 'setup'} />
            {error ? <ErrorNotice message={error} /> : null}
            <Button type="submit" size="xl" className="mt-2 w-full">
              {busy
                ? 'Đang xử lý…'
                : mode === 'setup'
                  ? 'Tạo tài khoản quản lý'
                  : 'Đăng nhập'}
            </Button>
          </fieldset>
        </form>
      ) : null}

      <nav
        aria-label="Tài khoản"
        className="mt-6 flex flex-col gap-2.5 border-t pt-5 text-sm"
      >
        {mode === 'login' ? (
          <>
            <Link
              to="/register"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Gửi yêu cầu đăng ký
            </Link>
            {allowed ? (
              <Link
                to={`/setup${location.search}${location.hash}`}
                className="font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Thiết lập quản lý đầu tiên
              </Link>
            ) : null}
          </>
        ) : (
          <Link
            to={`/login${location.search}${location.hash}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Quay lại đăng nhập
          </Link>
        )}
      </nav>
    </AuthLayout>
  );
}

export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col justify-center px-4 py-6 sm:px-6 lg:py-10">
      <div className="mb-6 flex items-center justify-between">
        <Logo markClassName="size-10" subtitle="Chấm công khuôn mặt & nhân sự chuỗi cà phê" />
        <span className="hidden items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground sm:inline-flex">
          <ShieldCheck className="size-3.5 text-success" aria-hidden="true" />
          Bảo mật phiên nội bộ & sinh trắc học
        </span>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-12 lg:items-stretch">
        <div className="hidden flex-col justify-between gap-6 lg:col-span-7 lg:flex">
          <BannerCarousel className="h-full min-h-[360px] flex-1" />
          <ul className="flex flex-wrap gap-2">
            {HIGHLIGHTS.map((h) => (
              <li
                key={h.label}
                className="flex items-center gap-2 rounded-full border bg-card px-3.5 py-2 text-xs font-medium text-foreground"
              >
                <h.icon className="size-4 text-primary" aria-hidden="true" />
                {h.label}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-3xl border bg-card p-6 shadow-xs sm:p-8 lg:col-span-5">
          <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">
            {title}
          </h1>
          {children}
        </div>
      </div>
    </main>
  );
}
