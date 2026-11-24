import { useEffect } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { RegisterPage } from './auth/register';
import { AuthPage } from './auth/pages';
import { useSession } from './auth/session';
import { accountHome, appRoutes, type AppRoute } from './routes';
import { AppLayout } from './shared/layout';
import { EmptyState, ErrorNotice, Loading, PageHeading } from './shared/ui';
import { modulePages } from './modules';
function RoutePage({ route }: { route: AppRoute }) {
  const { account } = useSession();
  const location = useLocation();
  if (!account) return <Navigate replace to={`/login?next=${encodeURIComponent('/app' + location.pathname + location.search + location.hash)}`} />;
  if (!route.roles.includes(account.role)) return <main className="access-denied"><PageHeading title="Bạn không có quyền truy cập" description="Màn hình này không thuộc quyền của tài khoản hiện tại." /><Link to={accountHome(account)}>Về không gian của tôi</Link></main>;
  const Module = modulePages[route.path];
  return <AppLayout route={route}>{Module ? <Module /> : <>
    <PageHeading title={route.title} description={route.path === '/manage' ? 'Chọn công việc cần xử lý hôm nay.' : undefined} />
    {route.path === '/manage' ? <div className="task-list"><Link to="/manage/accounts"><strong>Tài khoản nhân viên</strong><span>Duyệt yêu cầu đăng ký và cấp tài khoản cho đội ngũ.</span></Link>{appRoutes.filter(r => r.legacy && r.roles.includes(account.role)).map(r => <Link key={r.path} to={r.path}>{r.title}<span>Mở công việc</span></Link>)}</div>
      : <EmptyState title="Tiếp tục công việc của bạn"><p>Mở màn hình {route.title.toLocaleLowerCase('vi')} để thực hiện công việc.</p>{route.legacy && <a className="button" href={route.legacy}>Mở {route.title.toLocaleLowerCase('vi')}</a>}</EmptyState>}
  </>}</AppLayout>;
}
export function App() {
  const session = useSession();
  const location = useLocation();
  useEffect(() => {
    const title = appRoutes.find(r => r.path === location.pathname)?.title || 'Tài khoản';
    document.title = `${title} · Cà phê 5TN`;
    document.querySelector<HTMLElement>('h1')?.focus();
  }, [location.pathname, session.loading]);
  if (session.loading) return <main className="session-state"><Loading>Đang khôi phục phiên…</Loading></main>;
  if (session.error) return <main className="session-state"><ErrorNotice message={session.error} retry={() => void session.refresh()} /></main>;
  return <Routes>
    <Route path="/login" element={<AuthPage />} />
    <Route path="/register" element={<RegisterPage />} />
    <Route path="/setup" element={<AuthPage mode="setup" />} />
    {appRoutes.map(route => <Route key={route.path} path={route.path} element={<RoutePage route={route} />} />)}
    <Route path="/" element={<Navigate replace to={session.account ? accountHome(session.account) : '/login'} />} />
    <Route path="*" element={<main className="session-state"><PageHeading title="Không tìm thấy trang" /><Link to="/">Về trang chính</Link></main>} />
  </Routes>;
}
