import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { requestJSON, errorMessage } from '../shared/api';
import { Button, ErrorNotice, Loading, StatusNotice } from '../shared/ui';
import { permittedDestination } from '../routes';
import { useSession } from './session';
import { CredentialFields, readCredentials } from './credentials';
import type { Account } from './types';
type AuthStatus = { setup_required: boolean; local_setup_allowed: boolean };
export function AuthPage({ mode = 'login' }: { mode?: 'login' | 'setup' }) {
  const session = useSession();
  const location = useLocation();
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requested = new URLSearchParams(location.search).get('next') || '';
  const next = requested.includes('#') ? requested : requested + location.hash;
  const loadStatus = () => { setStatusError(''); requestJSON<AuthStatus>('/api/auth/status', { auth: false }).then(setStatus).catch(e => setStatusError(errorMessage(e))); };
  useEffect(loadStatus, [mode]);
  if (session.account) return <Navigate replace to={permittedDestination(session.account, next)} />;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try { session.signIn(await requestJSON<Account>(`/api/auth/${mode}`, { method: 'POST', body: readCredentials(event.currentTarget), auth: false })); }
    catch (e) { setError(errorMessage(e)); if (mode === 'setup') loadStatus(); }
    finally { setBusy(false); }
  }
  const allowed = status?.setup_required && status.local_setup_allowed;
  return <AuthLayout title={mode === 'setup' ? 'Thiết lập quản lý đầu tiên' : 'Đăng nhập'}>
    <p>{mode === 'setup' ? 'Tạo tài khoản quản lý để bắt đầu vận hành nhân sự.' : 'Đăng nhập để mở không gian làm việc của bạn.'}</p>
    {session.expired && <StatusNotice>Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.</StatusNotice>}
    {statusError && <ErrorNotice message={statusError} retry={loadStatus} />}
    {mode === 'setup' && !status && !statusError && <Loading />}
    {mode === 'setup' && status && !allowed && <ErrorNotice message={status.setup_required ? 'Chỉ có thể thiết lập quản lý đầu tiên trên máy chủ qua localhost.' : 'Hệ thống đã có tài khoản quản lý. Vui lòng đăng nhập.'} />}
    {(mode === 'login' || allowed) && <form onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy}><CredentialFields newPassword={mode === 'setup'} />
        {error && <ErrorNotice message={error} />}
        <Button type="submit">{busy ? 'Đang xử lý…' : mode === 'setup' ? 'Tạo tài khoản quản lý' : 'Đăng nhập'}</Button>
      </fieldset>
    </form>}
    <nav className="auth-links" aria-label="Tài khoản">
      {mode === 'login' ? <>
        <Link to="/register">Gửi yêu cầu đăng ký</Link>
        {allowed && <Link to={`/setup${location.search}${location.hash}`}>Thiết lập quản lý đầu tiên</Link>}
      </> : <Link to={`/login${location.search}${location.hash}`}>Quay lại đăng nhập</Link>}
    </nav>
  </AuthLayout>;
}
export function AuthLayout({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className="auth-layout"><section className="auth-intro"><span className="brand-mark" aria-hidden="true">5</span><p className="brand">Cà phê 5TN</p><h2>Nhân sự & tiền lương</h2><p>Một nơi để quản lý công việc và chăm lo đội ngũ mỗi ngày.</p></section><section className="auth-panel"><h1>{title}</h1>{children}</section></main>;
}
