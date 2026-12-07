import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeftRight, RefreshCw, Sparkles, UserCheck, UserPlus, UserX } from 'lucide-react';
import { CredentialFields, readCredentials } from './credentials';
import { useSession } from './session';
import type { DemoEmployeeInfo } from './types';
import { errorMessage, requestJSON } from '../shared/api';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorNotice,
  Loading,
  PageHeading,
  StatusNotice,
} from '../shared/ui';
import { Avatar } from '@/components/avatar';
import { WorkflowStatusPill } from '@/components/status-pill';
import { formatBranchName } from '@/lib/constants';
import { formatDateTimeVN } from '@/lib/format';

type Registration = {
  employee_id: string;
  full_name: string;
  branch_id: string;
  username: string;
  request_id: string;
  requested_at: string;
};

const endpoint = '/api/hrm/auth/employee-registrations';

export function AccountsPage() {
  const { account, switchDemoRole } = useSession();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Registration[]>([]);
  const [demoEmployee, setDemoEmployee] = useState<DemoEmployeeInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      setRows(await requestJSON<Registration[]>(endpoint, { signal }));
    } catch (e) {
      if (!signal?.aborted) setError(errorMessage(e));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    if (account?.demo_switch_available) {
      requestJSON<{ demo_employee?: DemoEmployeeInfo | null }>('/api/auth/status', { auth: false, signal: controller.signal })
        .then((res) => setDemoEmployee(res.demo_employee ?? null))
        .catch(() => undefined);
    }
    return () => controller.abort();
  }, [load, account?.demo_switch_available]);

  async function decide(row: Registration, approved: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await requestJSON(`${endpoint}/${encodeURIComponent(row.employee_id)}`, {
        method: 'POST',
        body: { request_id: row.request_id, approved },
      });
      setMessage(`${approved ? 'Đã duyệt' : 'Đã từ chối'} yêu cầu của ${row.username}.`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const result = await requestJSON<{ username: string }>('/api/hrm/auth/employee-accounts', {
        method: 'POST',
        body: readCredentials(form, true),
      });
      form.reset();
      setMessage(`Đã tạo tài khoản ${result.username}. Nhân viên có thể đăng nhập ngay.`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title="Tài khoản nhân viên"
        description="Xác nhận tên đăng nhập với nhân viên trước khi cấp quyền truy cập cổng cá nhân."
        actions={
          <Button className="secondary" onClick={() => void load()} disabled={loading || busy}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Làm mới yêu cầu
          </Button>
        }
      />

      {account?.demo_switch_available && demoEmployee ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:px-5">
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              <span>Tài khoản nhân viên tích hợp sẵn để Demo & Test</span>
            </p>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Nhân viên: <strong className="text-foreground">{demoEmployee.full_name}</strong> (
              <span className="font-mono">{demoEmployee.employee_id}</span>) · Tài khoản:{' '}
              <code className="rounded bg-background px-1.5 py-0.5 font-mono font-semibold text-foreground">
                {demoEmployee.username}
              </code>
            </p>
          </div>
          <Button
            type="button"
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await switchDemoRole('employee');
                navigate('/employee', { replace: true });
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
            disabled={busy}
          >
            <ArrowLeftRight className="size-4" aria-hidden="true" />
            Mở cổng nhân viên ngay
          </Button>
        </div>
      ) : null}

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void load()} /> : null}

      {loading ? (
        <Loading>Đang tải yêu cầu đăng ký…</Loading>
      ) : !error ? (
        rows.length ? (
          <DataTable
            caption={`${rows.length} yêu cầu đăng ký`}
            headings={['Nhân viên', 'Tên đăng nhập', 'Gửi lúc', 'Trạng thái', 'Thao tác']}
            footer={`${rows.length} yêu cầu đang chờ xử lý`}
          >
            {rows.map((row) => (
              <tr key={row.request_id} className="hover:bg-muted/35">
                <td className="px-4 py-3.5">
                  <div className="flex items-center gap-3">
                    <Avatar name={row.full_name || row.username} size="sm" />
                    <div>
                      <strong className="block font-medium text-foreground">
                        {row.full_name || row.username}
                      </strong>
                      <small className="text-xs text-muted-foreground">
                        {formatBranchName(row.branch_id)}
                      </small>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3.5 font-mono text-xs font-medium sm:text-sm">{row.username}</td>
                <td className="px-4 py-3.5 tabular-nums text-muted-foreground">
                  {formatDateTimeVN(row.requested_at)}
                </td>
                <td className="px-4 py-3.5">
                  <WorkflowStatusPill status="pending" />
                </td>
                <td className="px-4 py-3.5">
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => void decide(row, true)} disabled={busy}>
                      <UserCheck className="size-3.5" aria-hidden="true" />
                      Duyệt
                    </Button>
                    <Button
                      size="sm"
                      className="danger"
                      onClick={() => void decide(row, false)}
                      disabled={busy}
                    >
                      <UserX className="size-3.5" aria-hidden="true" />
                      Từ chối
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="Không có yêu cầu chờ duyệt">
            <p>Các yêu cầu đăng ký mới từ nhân viên sẽ xuất hiện tại đây để bạn phê duyệt.</p>
          </EmptyState>
        )
      ) : null}

      <details className="group rounded-2xl border bg-card p-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-base font-semibold">
          <span className="flex items-center gap-2">
            <UserPlus className="size-4 text-primary" aria-hidden="true" />
            <span>Tạo tài khoản trực tiếp</span>
          </span>
          <span className="text-xs font-medium text-muted-foreground group-open:hidden">Mở biểu mẫu</span>
          <span className="hidden text-xs font-medium text-muted-foreground group-open:inline">Thu gọn</span>
        </summary>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Cấp ngay tài khoản đăng nhập cho nhân viên đang làm việc bằng mã nhân viên đã có trong hồ sơ.
        </p>
        <form onSubmit={create} aria-busy={busy} className="mt-5 max-w-lg">
          <fieldset disabled={busy} className="space-y-4">
            <legend className="visually-hidden">Cấp tài khoản trực tiếp</legend>
            <CredentialFields employee newPassword />
            <Button type="submit" size="lg">
              {busy ? 'Đang xử lý…' : 'Tạo tài khoản'}
            </Button>
          </fieldset>
        </form>
      </details>
    </div>
  );
}
