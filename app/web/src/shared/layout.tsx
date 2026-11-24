import { useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { appRoutes, type AppRoute } from '../routes';
import { useSession } from '../auth/session';
import { errorMessage } from './api';
import { Button, ErrorNotice } from './ui';
const roleNames = { manager: 'Quản lý', hr: 'Nhân sự', employee: 'Nhân viên', kiosk: 'Vận hành kiosk' };
export function AppLayout({ route, children }: { route: AppRoute; children: ReactNode }) {
  const { account, signOut } = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!account) return null;
  async function logout() {
    setBusy(true); setError('');
    try { await signOut(); navigate('/login', { replace: true }); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  return <div className={`app-layout ${route.shell}`}>
    <a href="#main-content" className="skip-link">Đến nội dung chính</a>
    <header className="app-header"><Link className="brand" to={account.role === 'employee' ? '/employee' : account.role === 'kiosk' ? '/kiosk' : '/manage'}>Cà phê 5TN <span>Nhân sự & tiền lương</span></Link><div className="session"><span><strong>{account.username}</strong><small>{roleNames[account.role]}</small></span><Button className="secondary" onClick={logout} disabled={busy}>{busy ? 'Đang đăng xuất…' : 'Đăng xuất'}</Button></div></header>
    {route.shell !== 'kiosk' && <nav className="app-nav" aria-label="Điều hướng chính">{appRoutes.filter(r => r.roles.includes(account.role)).map(r => <NavLink key={r.path} to={r.path} end>{r.title}</NavLink>)}</nav>}
    <main id="main-content" className="workspace">{error && <ErrorNotice message={error} />}{children}</main>
  </div>;
}
