import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { errorMessage, requestJSON } from '../shared/api';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorNotice,
  Loading,
  PageHeading,
} from '../shared/ui';
import { Pill } from '@/components/status-pill';
import { formatDateTimeVN } from '@/lib/format';

type AuditRow = {
  id: number;
  ts: string;
  actor: string;
  action: string;
  payload: unknown;
};

const ACTION_LABELS: Record<string, string> = {
  shift_update: 'Cập nhật lịch ca',
  shift_request: 'Gửi đăng ký ca',
  shift_request_decision: 'Duyệt đăng ký ca',
  attendance_event: 'Ghi nhận chấm công',
  attendance_assign: 'Đối soát gắn ca',
  leave_request: 'Gửi đơn nghỉ phép',
  leave_decision: 'Duyệt đơn nghỉ phép',
  payroll_advance_calculate: 'Tính tạm ứng ngày 15',
  payroll_advance_payment: 'Chi tạm ứng lương',
  payroll_calculate: 'Chạy tính lương kỳ',
  payroll_finalize: 'Chốt kỳ quyết toán lương',
  employee_account_create: 'Cấp tài khoản nhân viên',
  employee_registration_decision: 'Xử lý yêu cầu tài khoản',
  notification_created: 'Tạo thông báo',
  zalo_contact_updated: 'Cập nhật liên hệ Zalo',
  zalo_dispatch: 'Gửi hàng đợi Zalo',
};

export function AuditPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      setRows(await requestJSON<AuditRow[]>('/api/hrm/audit', { signal }));
    } catch (e) {
      if (!signal?.aborted) setError(errorMessage(e));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.actor.toLowerCase().includes(q) ||
        r.action.toLowerCase().includes(q) ||
        JSON.stringify(r.payload).toLowerCase().includes(q),
    );
  }, [query, rows]);

  return (
    <div className="space-y-5">
      <PageHeading
        title="Nhật ký thao tác"
        description="Bản ghi bất biến (Audit Trail) cho 200 thao tác nhạy cảm gần nhất trên nhân sự, công, ca làm và tiền lương."
        actions={
          <Button className="secondary" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Làm mới
          </Button>
        }
      />

      {error ? <ErrorNotice message={error} retry={() => void load()} /> : null}

      <search className="rounded-2xl border bg-card p-3.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tài khoản thực hiện, loại thao tác hoặc mã nhân viên…"
            aria-label="Tìm trong nhật ký thao tác"
            className="h-10 w-full rounded-lg border border-input bg-background pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/45"
          />
        </div>
      </search>

      {loading ? (
        <Loading>Đang tải nhật ký kiểm toán…</Loading>
      ) : filtered.length === 0 ? (
        <EmptyState title="Chưa có bản ghi nhật ký phù hợp">
          <p>Mọi thao tác sửa lịch ca, chấm công thủ công, duyệt đơn và chốt lương đều được lưu tự động.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Nhật ký thao tác hệ thống"
          headings={['#ID', 'Thời gian (VN)', 'Tài khoản', 'Thao tác', 'Dữ liệu ghi nhận']}
          footer={`Hiển thị ${filtered.length}/${rows.length} bản ghi gần nhất`}
        >
          {filtered.map((row) => (
            <tr key={row.id} className="hover:bg-muted/35">
              <td className="px-4 py-3 font-mono text-xs text-muted-foreground">#{row.id}</td>
              <td className="px-4 py-3 text-xs tabular-nums whitespace-nowrap">
                {formatDateTimeVN(row.ts)}
              </td>
              <td className="px-4 py-3 font-mono text-xs font-semibold">{row.actor}</td>
              <td className="px-4 py-3">
                <Pill tone="info">{ACTION_LABELS[row.action] ?? row.action}</Pill>
              </td>
              <td className="max-w-md px-4 py-3">
                <code className="block max-h-20 overflow-auto rounded-lg bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] break-all text-muted-foreground">
                  {JSON.stringify(row.payload)}
                </code>
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </div>
  );
}
