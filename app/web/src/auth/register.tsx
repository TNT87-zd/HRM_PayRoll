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
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setError('');
    setBusy(true);
    try {
      await requestJSON('/api/hrm/auth/employee-register', {
        method: 'POST',
        auth: false,
        body: readCredentials(form, true),
      });
      form.reset();
      setSent(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Đăng ký tài khoản nhân viên">
      <p className="mt-1.5 text-sm text-muted-foreground">
        Gửi yêu cầu bằng mã nhân viên đã có trên hệ thống. Quản lý sẽ xác nhận trước khi bạn đăng nhập.
      </p>

      {sent ? (
        <StatusNotice className="mt-5">
          Đã gửi yêu cầu đăng ký, đang chờ quản lý duyệt. Bạn có thể đăng nhập sau khi được duyệt.
        </StatusNotice>
      ) : (
        <form onSubmit={submit} aria-busy={busy} className="mt-5">
          <fieldset disabled={busy} className="space-y-4">
            <legend className="visually-hidden">Thông tin đăng ký nhân viên</legend>
            <CredentialFields employee newPassword />
            {error ? <ErrorNotice message={error} /> : null}
            <Button type="submit" size="xl" className="mt-2 w-full">
              {busy ? 'Đang gửi yêu cầu…' : 'Gửi yêu cầu đăng ký'}
            </Button>
          </fieldset>
        </form>
      )}

      <nav aria-label="Điều hướng xác thực" className="mt-6 border-t pt-5 text-sm">
        <Link to="/login" className="font-medium text-primary underline-offset-4 hover:underline">
          Quay lại đăng nhập
        </Link>
      </nav>
    </AuthLayout>
  );
}
