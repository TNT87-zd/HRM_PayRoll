import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { AccountsPage } from '../auth/accounts';

const ManageHomePage = lazy(() =>
  import('./manage-home').then((m) => ({ default: m.ManageHomePage })),
);
const OverviewPage = lazy(() =>
  import('./overview').then((m) => ({ default: m.OverviewPage })),
);
const PeoplePage = lazy(() => import('./people').then((m) => ({ default: m.PeoplePage })));
const EnrollmentPage = lazy(() =>
  import('./enrollment').then((m) => ({ default: m.EnrollmentPage })),
);
const SchedulePage = lazy(() =>
  import('./schedule').then((m) => ({ default: m.SchedulePage })),
);
const NotificationsPage = lazy(() =>
  import('./notifications').then((m) => ({ default: m.NotificationsPage })),
);
const AttendancePage = lazy(() =>
  import('./attendance').then((m) => ({ default: m.AttendancePage })),
);
const LeavePage = lazy(() => import('./leave').then((m) => ({ default: m.LeavePage })));
const AuditPage = lazy(() => import('./audit').then((m) => ({ default: m.AuditPage })));
const PayrollPage = lazy(() => import('./payroll').then((m) => ({ default: m.PayrollPage })));
const EmployeePortalPage = lazy(() =>
  import('./employee-portal').then((m) => ({ default: m.EmployeePortalPage })),
);
const KioskPage = lazy(() => import('./kiosk').then((m) => ({ default: m.KioskPage })));

/** Sibling modules register components by the path in routes.ts. */
export const modulePages: Record<string, ComponentType | LazyExoticComponent<ComponentType>> = {
  '/manage': ManageHomePage,
  '/manage/accounts': AccountsPage,
  '/manage/people': PeoplePage,
  '/manage/enrollment': EnrollmentPage,
  '/manage/schedule': SchedulePage,
  '/manage/notifications': NotificationsPage,
  '/manage/attendance': AttendancePage,
  '/manage/leave': LeavePage,
  '/manage/audit': AuditPage,
  '/manage/payroll': PayrollPage,
  '/employee': EmployeePortalPage,
  '/manage/overview': OverviewPage,
  '/kiosk': KioskPage,
};
