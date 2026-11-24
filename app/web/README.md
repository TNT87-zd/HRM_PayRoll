# React frontend — issue #28

This package implements authentication and account administration for the approved
React rebuild (ADR 0003, issues #27/#28). The existing `app/frontend` remains
functional. No business/auth policy changed.

## Run and build

Use Node 22.22+ (required by the locked React Router release) and the
backend's Python dependencies. Install exact versions with `npm ci` in `app/web`.

- `npm run dev`: Vite on loopback; open `/app/`. Start the normal FastAPI backend
  separately. `HRM_API_TARGET` defaults to `http://127.0.0.1:8000`.
- `npm run typecheck`: strict TypeScript checks, including browser tests/config.
- `npm run build`: typecheck, then generate `app/web/dist`.
- Production: build before starting the normal FastAPI app. Open `/app/` on the
  backend origin. Ship `dist` with the backend; it is ignored by Git.

Vite proxies `/api/`, `/ws/`, legacy HTML and legacy resource paths. It preserves
Host and Origin together so FastAPI's existing same-origin write checks still
apply. Use a localhost URL for first-manager setup; the server decides whether it
is allowed. Cookies remain HttpOnly, SameSite and server-controlled. Nothing is
stored in localStorage and there is no frontend token or demo-auth path.

FastAPI's `web.register_web` serves hashed files under `/app/assets` and index HTML
under `/app` only. HTML is not cached; hashed assets are immutable. Missing assets
are 404, a missing build is 503. `/`, `/api`, `/ws`, vendor/model resources and
legacy pages retain their existing behavior. The SPA serves no private data until
the real auth endpoint restores a session; API authorization remains authoritative.

## Shared contracts for sibling agents

- `src/routes.ts`: canonical route metadata, role allowlists, shell selection,
  role home, and permitted post-login destinations. Paths here are relative to
  the BrowserRouter basename `/app`.
- `src/modules/index.tsx`: map a registered path to the module's React component.
  Add your component here; **do not replace App, SessionProvider or AppLayout**.
  Components already render inside a role-gated shell. See `AccountsPage`.
- `src/auth/session.tsx`: `useSession()` exposes account, loading/error/expired,
  refresh, signIn and signOut. The account preserves the actual backend role
  (`manager`, `hr`, `employee`, `kiosk`); `/api/hrm/auth/me` normalizes managers to
  HR, so use `/api/auth/me` for shell identity.
- `src/shared/api.ts`: `requestJSON<T>(path, { method, body, signal, headers })`,
  `ApiError.status`, `errorMessage`, `websocketURL`. Bodies are serialized JSON;
  cancellation is supported. Protected 401 responses clear the session and retain
  the requested destination for re-login. Public auth requests use `auth: false`.
  Session revalidation also runs on focus, visibility, pageshow and every minute.
- `src/shared/ui.tsx`: Button, Field (input/label/hint/error), PageHeading,
  DataTable (caption/headers/scroll region), Loading, ErrorNotice, StatusNotice,
  EmptyState. Native forms/fieldsets provide submit and disabled semantics.
- `src/shared/layout.tsx` and `src/styles.css`: management sidebar, employee mobile
  shell and separate kiosk shell. Use the existing typography, surfaces, focus
  treatment and form/table classes. Main text is 16px; supporting labels >=14px.

Example attachment:

```tsx
import { PeoplePage } from './people/PeoplePage';
export const modulePages: Record<string, ComponentType> = {
  '/manage/accounts': AccountsPage,
  '/manage/people': PeoplePage,
};
```

Use `Link`/`useNavigate` from `react-router` with `/manage/...` (no `/app` prefix).
For new destinations, add metadata and matching permission checks in `routes.ts`;
keep navigation and next-destination allowlists in sync. Existing routes are exact
paths. If a module introduces parameterized detail routes, extend route matching
and the permitted-destination check together and test direct navigation.

## Route ownership

All URLs below have the `/app` prefix in a browser. Unimplemented module routes
currently offer a working legacy-screen link, without prototype data or claims
that the module is complete. Replace the fallback through `modulePages` as each
assigned module is implemented.

| Routes | Owner | Status |
| --- | --- | --- |
| `/login`, `/setup`, `/register` | #28 | Implemented |
| `/manage`, `/manage/accounts` | #28 | Implemented |
| `/manage/people`, `/manage/enrollment` | #29 | Legacy handoff |
| `/manage/schedule`, `/manage/notifications` | #30 | Legacy handoff |
| `/manage/attendance`, `/manage/leave`, `/manage/audit` | #31 | Legacy handoff |
| `/manage/payroll` | #32 | Legacy handoff |
| `/employee` | #33 | Mobile shell + legacy handoff |
| `/manage/overview` | #34 | Legacy handoff |
| `/kiosk` | #35 | Separate shell + legacy handoff |

HR/manager roles can reach management and kiosk routes. Employees can reach only
`/employee`; kiosk accounts only `/kiosk`. Wrong-role direct navigation displays an
access-denied page. A wrong-role or hostile `next` falls back to the role home.

Post-login `next` accepts existing `/admin.html`, `/employee.html`, `/enroll.html`,
`/kiosk.html`, and `/portal.html` fragments (`approvals`, `leave`, `people`,
`schedule`, `attendance`, `salary`, `notifications`, `audit`), mapping them to the
new routes while preserving query parameters. Existing legacy links themselves
continue to work unchanged; no forced redirect removes a working old module.
Issue #36 owns final integration/packaging and any later switch of the root URL.

## Verification

```sh
# From app/web; backend requirements must already be installed.
npm ci
npx playwright install chromium
npm run build
HRM_TEST_PYTHON=/absolute/path/to/python npm test
HRM_TEST_PYTHON=/absolute/path/to/python npm run test:production
```

`HRM_TEST_PYTHON` defaults to `python3`. Playwright starts a disposable FastAPI
server on 8765 and, for development tests, Vite on 5178. It refuses to reuse an
existing server. Do not run the two browser suites concurrently on these ports.
For parallel worktrees, set unique `HRM_TEST_API_PORT` and `HRM_TEST_WEB_PORT`
values for each test run. Both the harness and auth fixture requests honor them.
`tests/server.py` sets isolated data/storage/SQLite settings before importing the
backend, disables demo mode, clears inherited HRM/Zalo configuration, and creates
synthetic employee records. Test-only loopback fixtures seed real HR/kiosk password
accounts and expire real server sessions. They are never registered in production.
No auth API is mocked. The only browser interception simulates a network failure.
Camera, ML inference and outbound notification workflows are not exercised.

Eight browser scenarios cover setup, login/logout, restore, registration, approval,
rejection, direct creation, duplicate errors, employee/HR/kiosk access, hostile next,
deep links, expiry, stale approval conflicts, network recovery, mobile overflow and
cookie WebSocket connection. The same suite runs against Vite's proxy and the actual
production build served by FastAPI. Screenshots/traces live under `test-results`.

Supporting checks (from repository root):

```sh
python -m pytest app/backend/tests/test_web_serving.py app/backend/tests/test_payroll_workflow.py app/backend/tests/test_hrm_integration.py app/backend/tests/test_enrollment.py -q
```

CI installs Node/Python dependencies, builds/typechecks, and runs both headless
browser variants alongside existing backend and legacy frontend checks.

Dependency choices were checked against the official [React setup guidance](https://react.dev/learn/creating-a-react-app),
[Vite integration guidance](https://vite.dev/guide/backend-integration),
[Vite server options](https://vite.dev/config/server-options), and
[React Router declarative routing](https://reactrouter.com/start/declarative/routing).
Only React, React DOM and React Router are runtime dependencies; styling is plain
CSS. Vite, TypeScript and Playwright are development dependencies, with a lockfile.

## Acceptance limits

This issue delivers the auth/account shell, not modules #29–#35 or final integration
#36. Real-camera/device/GPS/liveness acceptance, ML assets and notification delivery
remain with those tickets. No production deployment, push, PR, tracker mutation,
new database policy, or payroll formula change is included.
