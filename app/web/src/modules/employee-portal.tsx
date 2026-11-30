import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router';
import {
  Bell,
  CalendarCheck,
  CalendarPlus,
  Clock,
  FileText,
  Phone,
  RefreshCw,
  Timer,
  Wallet,
} from 'lucide-react';
import { errorMessage, requestJSON } from '../shared/api';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorNotice,
  Field,
  Loading,
  PageHeading,
  StatusNotice,
} from '../shared/ui';
import { Label, selectClassName, Textarea } from '@/components/ui/form-controls';
import { BannerCarousel } from '@/components/banner-carousel';
import { Card, StatCard } from '@/components/stat-card';
import { PayslipCard, type PayrollSlipData } from '@/components/payslip-card';
import { ShiftPresetPicker } from '@/components/shift-preset-picker';
import { AttendanceStatusPill, Pill, WorkflowStatusPill } from '@/components/status-pill';
import {
  formatBranchName,
  formatBranchShort,
  presetFromTimes,
  SHIFT_PRESETS,
  type ShiftPresetKey,
} from '@/lib/constants';
import {
  currentMonthVN,
  formatDate,
  formatDateTimeVN,
  formatTimeVN,
  formatVND,
  todayISOVN,
} from '@/lib/format';
import { cn } from '@/lib/utils';

type SelfDashboard = {
  profile: {
    employee_id: string;
    full_name: string;
    branch_id: string;
    contract_type: 'FT' | 'PT';
  };
  shifts: {
    shift_id: string;
    start: string;
    end: string;
    branch_id: string;
    approved_ot_minutes: number;
  }[];
  attendance: {
    shift_id: string;
    work_date: string;
    status: string;
    check_in: string | null;
    check_out: string | null;
    regular_hours: number;
    ot_hours: number;
    late_minutes: number;
  }[];
  leaves: {
    leave_id: string;
    start_date: string;
    end_date: string;
    leave_type: 'PAID' | 'UNPAID';
    reason: string;
    status: 'pending' | 'approved' | 'rejected';
  }[];
  daily: {
    work_date: string;
    base_pay?: number | null;
    ot_pay?: number | null;
    amount?: number | null;
    pending_shift_count?: number;
  }[];
  daily_error: string | null;
  advance: {
    accrued: number;
    suggested_amount: number;
    paid_amount: number;
  } | null;
  monthly: PayrollSlipData | null;
};

type ShiftRequestItem = {
  request_id: string;
  start: string;
  end: string;
  note: string;
  status: string;
  created_at: string;
};

type NotificationItem = {
  notification_id: string;
  title: string;
  message: string;
  created_at: string;
  read: boolean;
};

export function EmployeePortalPage() {
  const location = useLocation();
  const [month, setMonth] = useState(() => currentMonthVN());
  const [tab, setTab] = useState<'overview' | 'schedule' | 'leave' | 'payslip' | 'profile'>(
    'overview',
  );

  const [selfData, setSelfData] = useState<SelfDashboard | null>(null);
  const [shiftRequests, setShiftRequests] = useState<ShiftRequestItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [zaloPhone, setZaloPhone] = useState('84');
  const [zaloOptIn, setZaloOptIn] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Shift request form
  const [reqDate, setReqDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 86400000);
    return todayISOVN(tomorrow);
  });
  const [reqPreset, setReqPreset] = useState<ShiftPresetKey>('A');
  const [reqNote, setReqNote] = useState('');

  // Leave request form
  const [leaveStart, setLeaveStart] = useState(() => todayISOVN());
  const [leaveEnd, setLeaveEnd] = useState(() => todayISOVN());
  const [leaveType, setLeaveType] = useState<'PAID' | 'UNPAID'>('PAID');
  const [leaveReason, setLeaveReason] = useState('');

  useEffect(() => {
    if (location.hash === '#notifications') setTab('overview');
  }, [location.hash]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const [selfRes, reqRes, notifRes, zaloRes] = await Promise.all([
          requestJSON<SelfDashboard>(`/api/hrm/self?month=${encodeURIComponent(month)}`, {
            signal,
          }),
          requestJSON<ShiftRequestItem[]>('/api/hrm/shift-requests', { signal }),
          requestJSON<NotificationItem[]>('/api/hrm/notifications', { signal }),
          requestJSON<{ phone: string; opt_in: boolean }>('/api/hrm/notifications/zalo/contact', {
            signal,
          }).catch(() => ({ phone: '', opt_in: false })),
        ]);
        setSelfData(selfRes);
        setShiftRequests(reqRes);
        setNotifications(notifRes);
        if (zaloRes.phone) setZaloPhone(zaloRes.phone);
        setZaloOptIn(zaloRes.opt_in);
      } catch (e) {
        if (!signal?.aborted) setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [month],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function submitShiftRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selfData || busy) return;
    const preset = SHIFT_PRESETS.find((p) => p.code === reqPreset);
    if (!preset) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await requestJSON('/api/hrm/shift-requests', {
        method: 'POST',
        body: {
          employee_id: selfData.profile.employee_id,
          start: `${reqDate}T${preset.startTime}+07:00`,
          end: `${reqDate}T${preset.endTime}+07:00`,
          note: reqNote.trim(),
        },
      });
      setReqNote('');
      setMessage('Đã gửi yêu cầu đăng ký ca. Quản lý sẽ xem xét và phản hồi qua thông báo.');
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitLeave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selfData || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await requestJSON('/api/hrm/leaves', {
        method: 'POST',
        body: {
          employee_id: selfData.profile.employee_id,
          start_date: leaveStart,
          end_date: leaveEnd,
          leave_type: leaveType,
          reason: leaveReason.trim(),
        },
      });
      setLeaveReason('');
      setMessage('Đã gửi đơn xin nghỉ phép lên bộ phận nhân sự.');
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveZaloContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await requestJSON('/api/hrm/notifications/zalo/contact', {
        method: 'PUT',
        body: {
          phone: zaloPhone.trim(),
          opt_in: zaloOptIn,
        },
      });
      setMessage('Đã lưu cấu hình nhận thông báo lịch ca qua Zalo.');
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function markRead(id: string) {
    try {
      await requestJSON(`/api/hrm/notifications/${encodeURIComponent(id)}/read`, {
        method: 'POST',
        body: { read: true },
      });
      setNotifications((prev) =>
        prev.map((n) => (n.notification_id === id ? { ...n, read: true } : n)),
      );
    } catch {
      // ignore
    }
  }

  const todayIso = todayISOVN();
  const todayShift = selfData?.shifts.find((s) => s.start.slice(0, 10) === todayIso);
  const presentCount = selfData?.attendance.filter((a) => a.status === 'present').length ?? 0;
  const lateCount = selfData?.attendance.filter((a) => a.late_minutes > 0).length ?? 0;
  const totalOt =
    selfData?.attendance.reduce((s, a) => s + (a.ot_hours ?? 0), 0) ?? 0;
  const accruedTotal =
    selfData?.daily.reduce((s, d) => s + (d.amount ?? 0), 0) ?? 0;

  return (
    <div className="space-y-5">
      <PageHeading
        title="Không gian của tôi"
        description={
          selfData
            ? `Xin chào ${selfData.profile.full_name} (${selfData.profile.employee_id} · Chi nhánh ${selfData.profile.branch_id})`
            : 'Theo dõi lịch làm việc, bảng công cá nhân, đơn nghỉ phép và phiếu lương.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              aria-label="Chọn tháng xem dữ liệu cá nhân"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-9 rounded-lg border border-input bg-card px-3 text-xs sm:text-sm"
            />
            <Button size="sm" className="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Làm mới
            </Button>
          </div>
        }
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void load()} /> : null}

      {/* Mobile-friendly Segmented Tab Bar */}
      <div
        className="flex gap-1 overflow-x-auto rounded-2xl border bg-card p-1.5"
        role="tablist"
        aria-label="Mục cá nhân"
      >
        {(
          [
            { key: 'overview', label: 'Tổng quan' },
            { key: 'schedule', label: 'Lịch & Đăng ký ca' },
            { key: 'leave', label: 'Nghỉ phép' },
            { key: 'payslip', label: 'Phiếu lương' },
            { key: 'profile', label: 'Hồ sơ & Zalo' },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            className={cn(
              'shrink-0 cursor-pointer rounded-xl px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm',
              tab === item.key
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Loading>Đang tải dữ liệu cá nhân kỳ {month}…</Loading>
      ) : !selfData ? (
        <EmptyState title="Chưa tải được hồ sơ cá nhân">
          <p>Kiểm tra kết nối hoặc liên hệ quản lý nếu tài khoản chưa được gắn mã nhân viên.</p>
        </EmptyState>
      ) : tab === 'overview' ? (
        <div className="space-y-4">
          <BannerCarousel compact />

          {/* Today's Shift Highlight Banner */}
          <div className="flex flex-col justify-between gap-4 rounded-2xl bg-primary p-5 text-primary-foreground sm:flex-row sm:items-center sm:p-6">
            <div>
              <p className="text-xs font-medium opacity-85">Ca làm việc hôm nay ({formatDate(todayIso)})</p>
              <p className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">
                {todayShift
                  ? `${todayShift.start.slice(11, 16)} – ${todayShift.end.slice(11, 16)} (${todayShift.shift_id})`
                  : 'Hôm nay bạn không có lịch phân ca'}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-xs opacity-90">
                <Clock className="size-3.5" aria-hidden="true" />
                Chấm công trực tiếp bằng khuôn mặt tại Kiosk cố định của chi nhánh {selfData.profile.branch_id}.
              </p>
            </div>
            <Button
              variant="secondary"
              size="lg"
              onClick={() => setTab('schedule')}
              className="shrink-0"
            >
              <CalendarPlus className="size-4" aria-hidden="true" />
              Xem lịch & Đăng ký ca
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard
              label="Ca đã đi làm"
              value={`${presentCount}/${selfData.shifts.length}`}
              hint={`Kỳ ${month}`}
              icon={CalendarCheck}
              tone="success"
            />
            <StatCard
              label="Số ca đi trễ"
              value={`${lateCount} lần`}
              hint="Trên 5 phút sau giờ vào ca"
              icon={Clock}
              tone="warning"
            />
            <StatCard
              label="Giờ tăng ca"
              value={`${totalOt.toFixed(1)}h`}
              hint="OT đã được phê duyệt"
              icon={Timer}
              tone="info"
            />
            <StatCard
              label={selfData.monthly ? 'Thực lĩnh đã chốt' : 'Thu nhập tạm tính'}
              value={
                selfData.monthly
                  ? formatVND(selfData.monthly.net)
                  : accruedTotal > 0
                    ? formatVND(accruedTotal)
                    : '—'
              }
              hint={selfData.monthly ? 'Đã chốt quyết toán' : 'Tích lũy theo ca hoàn tất'}
              icon={Wallet}
              tone="primary"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-7" title="Lịch sử chấm công trong kỳ">
              {selfData.attendance.length === 0 ? (
                <p className="py-6 text-sm text-muted-foreground">
                  Chưa có dữ liệu chấm công trong kỳ {month}.
                </p>
              ) : (
                <ul className="divide-y">
                  {selfData.attendance.slice(0, 10).map((row) => (
                    <li
                      key={row.shift_id}
                      className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                    >
                      <div>
                        <p className="text-sm font-medium">{formatDate(row.work_date)}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatTimeVN(row.check_in)} – {formatTimeVN(row.check_out)} ·{' '}
                          {row.regular_hours.toFixed(1)}h
                        </p>
                      </div>
                      <AttendanceStatusPill status={row.status} lateMinutes={row.late_minutes} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card
              className="lg:col-span-5"
              title="Thông báo của tôi"
              action={<Bell className="size-4 text-primary" aria-hidden="true" />}
            >
              {notifications.length === 0 ? (
                <p className="py-6 text-sm text-muted-foreground">Chưa có thông báo mới.</p>
              ) : (
                <ul id="notifications" className="space-y-3">
                  {notifications.slice(0, 6).map((n) => (
                    <li
                      key={n.notification_id}
                      className={cn(
                        'rounded-xl border p-3 text-xs',
                        !n.read ? 'border-primary/30 bg-accent/40' : 'bg-background/50',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <strong className="font-semibold text-foreground">{n.title}</strong>
                        {!n.read ? (
                          <button
                            type="button"
                            onClick={() => void markRead(n.notification_id)}
                            className="shrink-0 cursor-pointer text-[11px] font-medium text-primary hover:underline"
                          >
                            Đã xem
                          </button>
                        ) : null}
                      </div>
                      <p className="mt-1 text-muted-foreground">{n.message}</p>
                      <span className="mt-1 block tabular-nums text-[11px] text-muted-foreground">
                        {formatDateTimeVN(n.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      ) : tab === 'schedule' ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <Card
            className="lg:col-span-7"
            title={`Ca làm việc được phân công (${month})`}
            description={`Tổng cộng ${selfData.shifts.length} ca trong kỳ`}
          >
            {selfData.shifts.length === 0 ? (
              <EmptyState title="Chưa có lịch ca trong kỳ này">
                <p>Bạn có thể gửi yêu cầu đăng ký ca ở biểu mẫu bên cạnh.</p>
              </EmptyState>
            ) : (
              <ul className="grid gap-2.5 sm:grid-cols-2">
                {selfData.shifts.map((sh) => {
                  const preset = presetFromTimes(sh.start, sh.end);
                  return (
                    <li key={sh.shift_id} className="rounded-2xl border bg-background/60 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold tabular-nums">
                          {formatDate(sh.start.slice(0, 10))}
                        </span>
                        <Pill tone="info">{formatBranchShort(sh.branch_id)}</Pill>
                      </div>
                      <p className="mt-1 text-sm font-medium text-primary tabular-nums">
                        {sh.start.slice(11, 16)} – {sh.end.slice(11, 16)}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {preset ? preset.shortName : 'Ca làm việc'}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <div className="space-y-4 lg:col-span-5">
            <Card
              title="Đăng ký ca làm tương lai"
              description="Chỉ đăng ký cho các ngày sắp tới. HR sẽ duyệt để tạo lịch chính thức."
            >
              <form onSubmit={submitShiftRequest} aria-busy={busy} className="space-y-3.5">
                <Field
                  label="Ngày muốn đăng ký"
                  type="date"
                  required
                  value={reqDate}
                  onChange={(e) => setReqDate(e.target.value)}
                />
                <ShiftPresetPicker
                  label="Chọn khung ca"
                  value={reqPreset}
                  onChange={setReqPreset}
                />
                <div className="space-y-1.5">
                  <Label htmlFor="emp-req-note">
                    Ghi chú <span className="text-destructive">*</span>
                  </Label>
                  <Textarea
                    id="emp-req-note"
                    required
                    minLength={3}
                    maxLength={300}
                    value={reqNote}
                    onChange={(e) => setReqNote(e.target.value)}
                    placeholder="VD: Em rảnh sáng thứ Bảy tuần sau, xin nhận thêm ca."
                  />
                </div>
                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? 'Đang gửi…' : 'Gửi đăng ký ca'}
                </Button>
              </form>
            </Card>

            {shiftRequests.length > 0 ? (
              <Card title="Yêu cầu ca đã gửi">
                <ul className="space-y-2.5 text-xs">
                  {shiftRequests.slice(0, 6).map((r) => (
                    <li
                      key={r.request_id}
                      className="flex items-center justify-between gap-2 rounded-xl border p-2.5"
                    >
                      <div>
                        <p className="font-medium tabular-nums">
                          {formatDateTimeVN(r.start)} → {r.end.slice(11, 16)}
                        </p>
                        <p className="text-muted-foreground">{r.note}</p>
                      </div>
                      <WorkflowStatusPill status={r.status} />
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
          </div>
        </div>
      ) : tab === 'leave' ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <Card
            className="lg:col-span-5"
            title="Gửi đơn xin nghỉ phép"
            description="Chọn khoảng ngày nghỉ và hình thức nghỉ hưởng lương hoặc không lương."
          >
            <form onSubmit={submitLeave} aria-busy={busy} className="space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Từ ngày"
                  type="date"
                  required
                  value={leaveStart}
                  onChange={(e) => setLeaveStart(e.target.value)}
                />
                <Field
                  label="Đến ngày"
                  type="date"
                  required
                  value={leaveEnd}
                  onChange={(e) => setLeaveEnd(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-leave-type">Hình thức nghỉ</Label>
                <select
                  id="emp-leave-type"
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value as 'PAID' | 'UNPAID')}
                  className={selectClassName}
                >
                  <option value="PAID">Nghỉ hưởng lương (PAID)</option>
                  <option value="UNPAID">Nghỉ không hưởng lương (UNPAID)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-leave-reason">
                  Lý do xin nghỉ <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="emp-leave-reason"
                  required
                  minLength={3}
                  maxLength={300}
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="VD: Giải quyết việc gia đình / Khám sức khỏe định kỳ."
                />
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                <FileText className="size-4" aria-hidden="true" />
                {busy ? 'Đang gửi đơn…' : 'Gửi đơn nghỉ phép'}
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-7" title="Lịch sử đơn nghỉ phép của tôi">
            {selfData.leaves.length === 0 ? (
              <EmptyState title="Bạn chưa gửi đơn nghỉ phép nào">
                <p>Trạng thái phê duyệt của các đơn nghỉ sẽ được cập nhật trực tiếp tại đây.</p>
              </EmptyState>
            ) : (
              <DataTable
                caption="Lịch sử đơn nghỉ phép cá nhân"
                headings={['Khoảng ngày', 'Loại nghỉ', 'Lý do', 'Trạng thái']}
              >
                {selfData.leaves.map((l) => (
                  <tr key={l.leave_id} className="hover:bg-muted/35">
                    <td className="px-4 py-3 text-xs font-medium tabular-nums whitespace-nowrap">
                      {formatDate(l.start_date)} → {formatDate(l.end_date)}
                    </td>
                    <td className="px-4 py-3">
                      <Pill tone={l.leave_type === 'PAID' ? 'info' : 'neutral'}>
                        {l.leave_type === 'PAID' ? 'Hưởng lương' : 'Không lương'}
                      </Pill>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{l.reason}</td>
                    <td className="px-4 py-3">
                      <WorkflowStatusPill status={l.status} />
                    </td>
                  </tr>
                ))}
              </DataTable>
            )}
          </Card>
        </div>
      ) : tab === 'payslip' ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-6">
            {selfData.monthly ? (
              <PayslipCard
                slip={{
                  ...selfData.monthly,
                  employee_id: selfData.profile.employee_id,
                  full_name: selfData.profile.full_name,
                  contract_type: selfData.profile.contract_type,
                }}
                month={month}
                status="finalized"
              />
            ) : (
              <Card
                title={`Phiếu lương chính thức kỳ ${month}`}
                description="Phiếu lương chính thức sẽ xuất hiện ngay sau khi bộ phận Nhân sự chốt quyết toán cuối kỳ."
              >
                {selfData.advance ? (
                  <div className="space-y-2 rounded-2xl border bg-accent/40 p-4 text-sm">
                    <p className="font-semibold">Thông tin tạm ứng giữa kỳ:</p>
                    <p>Lương tích lũy đến ngày 15: {formatVND(selfData.advance.accrued)}</p>
                    <p>Đã nhận tạm ứng: {formatVND(selfData.advance.paid_amount)}</p>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Kỳ {month} hiện chưa chốt quyết toán. Bạn có thể theo dõi thu nhập tạm tính theo
                    từng ca ở bảng bên cạnh.
                  </p>
                )}
              </Card>
            )}
          </div>

          <Card
            className="lg:col-span-6"
            title="Thu nhập tạm tính theo từng ca đã hoàn tất"
            description="Đối chiếu minh bạch từng ngày làm việc trong kỳ"
          >
            {selfData.daily_error ? (
              <p className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">
                {selfData.daily_error}
              </p>
            ) : selfData.daily.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">
                Chưa có ca hoàn tất đủ giờ vào/ra để tạm tính thu nhập ngày.
              </p>
            ) : (
              <DataTable
                caption="Thu nhập tạm tính theo ngày"
                headings={['Ngày', 'Lương giờ chuẩn', 'Tăng ca (OT)', 'Tổng ngày']}
              >
                {selfData.daily.map((d) => (
                  <tr key={d.work_date} className="hover:bg-muted/35">
                    <td className="px-4 py-2.5 text-xs font-medium tabular-nums">
                      {formatDate(d.work_date)}
                    </td>
                    <td className="px-4 py-2.5 text-xs tabular-nums text-muted-foreground">
                      {d.base_pay !== null && d.base_pay !== undefined ? formatVND(d.base_pay) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-xs tabular-nums text-muted-foreground">
                      {d.ot_pay ? formatVND(d.ot_pay) : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums">
                      {d.amount !== null && d.amount !== undefined ? (
                        formatVND(d.amount)
                      ) : (
                        <span className="text-xs font-normal text-muted-foreground">
                          Chờ hoàn tất ca ({d.pending_shift_count ?? 1})
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </DataTable>
            )}
          </Card>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          <Card className="lg:col-span-6" title="Thông tin hồ sơ nhân sự">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl border p-3">
                <dt className="text-xs text-muted-foreground">Họ và tên</dt>
                <dd className="mt-1 font-semibold">{selfData.profile.full_name}</dd>
              </div>
              <div className="rounded-xl border p-3">
                <dt className="text-xs text-muted-foreground">Mã nhân viên</dt>
                <dd className="mt-1 font-mono font-semibold">{selfData.profile.employee_id}</dd>
              </div>
              <div className="rounded-xl border p-3">
                <dt className="text-xs text-muted-foreground">Chi nhánh làm việc</dt>
                <dd className="mt-1 font-semibold">
                  {formatBranchName(selfData.profile.branch_id)}
                </dd>
              </div>
              <div className="rounded-xl border p-3">
                <dt className="text-xs text-muted-foreground">Loại hợp đồng</dt>
                <dd className="mt-1 font-semibold">
                  {selfData.profile.contract_type === 'FT'
                    ? 'Toàn thời gian (FT)'
                    : 'Bán thời gian (PT)'}
                </dd>
              </div>
            </dl>
          </Card>

          <Card
            className="lg:col-span-6"
            title="Nhận thông báo lịch ca qua Zalo"
            description="Nhập số điện thoại định dạng 84xxxxxxxxx để nhận tin nhắn ZBS khi quản lý xếp hoặc duyệt ca."
          >
            <form onSubmit={saveZaloContact} aria-busy={busy} className="space-y-4">
              <Field
                label="Số điện thoại Zalo (bắt đầu bằng 84)"
                type="tel"
                inputMode="numeric"
                required
                pattern="^(84|\+84)[0-9]{9,10}$"
                value={zaloPhone}
                onChange={(e) => setZaloPhone(e.target.value)}
                placeholder="84903123456"
              />
              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={zaloOptIn}
                  onChange={(e) => setZaloOptIn(e.target.checked)}
                  className="size-4 accent-primary"
                />
                <span>Đồng ý nhận tin nhắn thông báo ca làm qua Zalo OA</span>
              </label>
              <Button type="submit" disabled={busy}>
                <Phone className="size-4" aria-hidden="true" />
                {busy ? 'Đang lưu…' : 'Lưu cài đặt Zalo'}
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
