import { Suspense, useEffect } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { ShieldAlert } from 'lucide-react';
import { RegisterPage } from './auth/register';
import { AuthPage } from './auth/pages';
import { useSession } from './auth/session';
import { accountHome, appRoutes, type AppRoute } from './routes';
import { AppLayout } from './shared/layout';
import { EmptyState, ErrorNotice, Loading, PageHeading } from './shared/ui';
import { modulePages } from './modules';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function RoutePage({ route }: { route: AppRoute }) {
  const { account } = useSession();
  const location = useLocation();

  if (!account) {
    return (
      <Navigate
        replace
        to={`/login?next=${encodeURIComponent('/app' + location.pathname + location.search + location.hash)}`}
      />
    );
  }

  if (!route.roles.includes(account.role)) {
    return (
      <main className="mx-auto flex min-h-[70dvh] max-w-lg flex-col items-center justify-center px-4 text-center">
        <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-destructive/10 text-destructive">
          <ShieldAlert className="size-7" aria-hidden="true" />
        </span>
        <PageHeading
          title="Bạn không có quyền truy cập"
          description="Màn hình này không thuộc phạm vi phân quyền của tài khoản hiện tại."
        />
        <Link to={accountHome(account)} className={cn(buttonVariants({ size: 'lg' }))}>
          Về không gian của tôi
        </Link>
      </main>
    );
  }

  const Module = modulePages[route.path];
  return (
    <AppLayout route={route}>
      {Module ? (
        <Suspense fallback={<Loading>Đang mở {route.title.toLocaleLowerCase('vi')}…</Loading>}>
          <Module />
        </Suspense>
      ) : (
        <>
          <PageHeading title={route.title} />
          <EmptyState title="Phân hệ đang khởi tạo">
            <p>Chọn một phân hệ trong thanh điều hướng để tiếp tục công việc.</p>
          </EmptyState>
        </>
      )}
    </AppLayout>
  );
}

export function App() {
  const session = useSession();
  const location = useLocation();

  useEffect(() => {
    const title = appRoutes.find((r) => r.path === location.pathname)?.title || 'Tài khoản';
    document.title = `${title} · Cà phê 5TN`;
    document.querySelector<HTMLElement>('h1')?.focus();
  }, [location.pathname, session.loading]);

  if (session.loading) {
    return (
      <main className="mx-auto max-w-md px-4 py-24">
        <Loading>Đang khôi phục phiên làm việc…</Loading>
      </main>
    );
  }

  if (session.error) {
    return (
      <main className="mx-auto max-w-md px-4 py-24">
        <ErrorNotice message={session.error} retry={() => void session.refresh()} />
      </main>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/setup" element={<AuthPage mode="setup" />} />
      {appRoutes.map((route) => (
        <Route key={route.path} path={route.path} element={<RoutePage route={route} />} />
      ))}
      <Route
        path="/"
        element={<Navigate replace to={session.account ? accountHome(session.account) : '/login'} />}
      />
      <Route
        path="*"
        element={
          <main className="mx-auto flex min-h-[70dvh] max-w-md flex-col items-center justify-center px-4 text-center">
            <PageHeading
              title="Không tìm thấy trang"
              description="Đường dẫn bạn vừa mở không tồn tại trên hệ thống."
            />
            <Link to="/" className={cn(buttonVariants({ size: 'lg' }))}>
              Về trang chính
            </Link>
          </main>
        }
      />
    </Routes>
  );
}
