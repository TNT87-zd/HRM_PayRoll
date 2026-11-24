import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { accountHome } from '../routes';
import { errorMessage, requestJSON } from '../shared/api';
import { Button, ErrorNotice, StatusNotice } from '../shared/ui';
import { CredentialFields, readCredentials } from './credentials';
import { AuthLayout } from './pages';
import { useSession } from './session';
export function RegisterPage() {
  const { account } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  if (account) return <Navigate replace to={accountHome(account)} />;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const form = event.currentTarget;
    setError(''); setBusy(true);
    try {
      await requestJSON('/api/hrm/auth/employee-register', { method: 'POST', auth: false, body: readCredentials(form, true) });
      form.reset(); setSent(true);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  return <AuthLayout title="Đăng ký tài khoản nhân viên">
    <p>Gửi yêu cầu bằng mã nhân viên của bạn. Quản lý sẽ xác nhận trước khi bạn có thể đăng nhập.</p>
    {sent ? <StatusNotice>Đã gửi yêu cầu đăng ký, đang chờ quản lý duyệt. Bạn có thể đăng nhập sau khi được duyệt.</StatusNotice> : <form onSubmit={submit} aria-busy={busy}><fieldset disabled={busy}>
      <CredentialFields employee newPassword />{error && <ErrorNotice message={error} />}
      <Button type="submit">{busy ? 'Đang gửi yêu cầu…' : 'Gửi yêu cầu đăng ký'}</Button>
    </fieldset></form>}
    <nav className="auth-links"><Link to="/login">Quay lại đăng nhập</Link></nav>
  </AuthLayout>;
}
