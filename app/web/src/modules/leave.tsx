import { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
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
import { Pill, WorkflowStatusPill } from '@/components/status-pill';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

type LeaveItem = {
  leave_id: string;
  employee_id: string;
  full_name?: string;
  start_date: string;
  end_date: string;
  leave_type: 'PAID' | 'UNPAID';
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by?: string;
};

export function LeavePage() {
  const [rows, setRows] = useState<LeaveItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      setRows(await requestJSON<LeaveItem[]>('/api/hrm/leaves', { signal }));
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

  async function decide(item: LeaveItem, status: 'approved' | 'rejected') {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await requestJSON(`/api/hrm/leaves/${encodeURIComponent(item.leave_id)}/decision`, {
        method: 'POST',
        body: { status },
      });
      setMessage(
        `${status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'} đơn nghỉ phép của ${item.full_name || item.employee_id}.`,
      );
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const filtered = rows.filter((r) => statusFilter === 'all' || r.status === statusFilter);
  const pendingCount = rows.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-5">
      <PageHeading
        title="Duyệt đơn nghỉ"
        description="Xem xét đơn xin nghỉ hưởng lương (PAID) hoặc không hưởng lương (UNPAID) của nhân viên trước khi chốt kỳ lương."
        actions={
          <Button className="secondary" onClick={() => void load()} disabled={loading || busy}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Làm mới
          </Button>
        }
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void load()} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-3.5">
        <p className="px-1 text-sm text-muted-foreground">
          {pendingCount > 0 ? (
            <>
              Có <strong className="font-semibold text-foreground">{pendingCount}</strong> đơn nghỉ
              đang chờ xử lý
            </>
          ) : (
            'Không có đơn nghỉ nào tồn đọng'
          )}
        </p>
        <div className="flex gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Lọc trạng thái đơn">
          {(
            [
              { key: 'all', label: 'Tất cả' },
              { key: 'pending', label: 'Chờ duyệt' },
              { key: 'approved', label: 'Đã duyệt' },
              { key: 'rejected', label: 'Từ chối' },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={statusFilter === f.key}
              onClick={() => setStatusFilter(f.key)}
              className={cn(
                'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                statusFilter === f.key
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <Loading>Đang tải danh sách đơn nghỉ phép…</Loading>
      ) : filtered.length === 0 ? (
        <EmptyState title="Không có đơn nghỉ phép phù hợp">
          <p>Các đơn nghỉ phép do nhân viên gửi từ cổng cá nhân sẽ hiển thị tại đây.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Danh sách đơn xin nghỉ phép"
          headings={['Nhân viên', 'Khoảng ngày nghỉ', 'Hình thức', 'Lý do', 'Trạng thái', 'Thao tác']}
          footer={`Hiển thị ${filtered.length}/${rows.length} đơn nghỉ phép`}
        >
          {filtered.map((item) => (
            <tr key={item.leave_id} className="hover:bg-muted/35">
              <td className="px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <Avatar name={item.full_name || 'Nhân viên'} size="sm" />
                  <div>
                    <strong className="block font-medium text-foreground">
                      {item.full_name || 'Nhân viên'}
                    </strong>
                  </div>
                </div>
              </td>
              <td className="px-4 py-3.5 text-sm font-medium tabular-nums whitespace-nowrap">
                {formatDate(item.start_date)} → {formatDate(item.end_date)}
              </td>
              <td className="px-4 py-3.5">
                <Pill tone={item.leave_type === 'PAID' ? 'info' : 'neutral'}>
                  {item.leave_type === 'PAID' ? 'Nghỉ hưởng lương' : 'Nghỉ không lương'}
                </Pill>
              </td>
              <td className="max-w-xs px-4 py-3.5 text-xs text-muted-foreground">{item.reason}</td>
              <td className="px-4 py-3.5">
                <WorkflowStatusPill status={item.status} />
                {item.reviewed_by ? (
                  <small className="mt-0.5 block text-[11px] text-muted-foreground">
                    Bởi {item.reviewed_by}
                  </small>
                ) : null}
              </td>
              <td className="px-4 py-3.5">
                {item.status === 'pending' ? (
                  <div className="flex gap-2">
                    <Button size="xs" disabled={busy} onClick={() => void decide(item, 'approved')}>
                      <Check className="size-3.5" aria-hidden="true" />
                      Duyệt
                    </Button>
                    <Button
                      size="xs"
                      className="danger"
                      disabled={busy}
                      onClick={() => void decide(item, 'rejected')}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                      Từ chối
                    </Button>
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">Đã khóa</span>
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </div>
  );
}
