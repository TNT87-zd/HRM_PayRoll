import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Clock,
  Download,
  Edit3,
  Link2,
  RefreshCw,
  Search,
  UserCheck,
  UserX,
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
import { Modal } from '@/components/ui/modal';
import { Avatar } from '@/components/avatar';
import { Card, StatCard } from '@/components/stat-card';
import { AttendanceStatusPill, Pill } from '@/components/status-pill';
import { buttonVariants } from '@/components/ui/button';
import {
  formatBranchName,
  formatBranchShort,
  formatContractType,
  presetFromTimes,
} from '@/lib/constants';
import { currentMonthVN, formatDate, formatDateTimeVN, formatTimeVN } from '@/lib/format';
import { cn } from '@/lib/utils';

type HrmEmployee = {
  employee_id: string;
  full_name: string;
  branch_id: string;
  contract_type: 'FT' | 'PT';
};

type AttendanceRow = {
  shift_id: string;
  employee_id: string;
  full_name?: string;
  branch_id: string;
  contract_type?: string;
  work_date: string;
  status: string;
  check_in: string | null;
  check_out: string | null;
  regular_hours: number;
  paid_leave_hours: number;
  ot_hours: number;
  late_minutes: number;
  early_minutes: number;
  flags: string[];
  source: string;
  scheduled_start: string;
  scheduled_end: string;
};

type UnassignedScan = {
  attendance_id: number;
  employee_id: string;
  scan_type: 'IN' | 'OUT';
  ts: string;
  device_id: string;
};

type ShiftItem = {
  shift_id: string;
  employee_id: string;
  branch_id: string;
  start: string;
  end: string;
};

export function AttendancePage() {
  const [month, setMonth] = useState(() => currentMonthVN());
  const [contractFilter, setContractFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [query, setQuery] = useState('');

  const [employees, setEmployees] = useState<HrmEmployee[]>([]);
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [unassigned, setUnassigned] = useState<UnassignedScan[]>([]);
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Manual Attendance Modal
  const [manualOpen, setManualOpen] = useState(false);
  const [manualShiftId, setManualShiftId] = useState('');
  const [manualScanType, setManualScanType] = useState<'IN' | 'OUT'>('IN');
  const [manualTime, setManualTime] = useState('07:00');
  const [manualReason, setManualReason] = useState('');
  const [manualError, setManualError] = useState('');

  // Reconcile Unassigned Scan Modal
  const [assignTarget, setAssignTarget] = useState<UnassignedScan | null>(null);
  const [assignShiftId, setAssignShiftId] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [assignError, setAssignError] = useState('');

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({ month });
      if (contractFilter) params.set('contract_type', contractFilter);
      if (branchFilter) params.set('branch_id', branchFilter);
      if (query.trim()) params.set('q', query.trim());

      try {
        const [empList, attRows, unRows, monthShifts] = await Promise.all([
          requestJSON<HrmEmployee[]>('/api/hrm/employees', { signal }),
          requestJSON<AttendanceRow[]>(`/api/hrm/attendance?${params.toString()}`, { signal }),
          requestJSON<UnassignedScan[]>('/api/hrm/events/unassigned', { signal }),
          requestJSON<ShiftItem[]>(`/api/hrm/shifts?month=${encodeURIComponent(month)}`, { signal }),
        ]);
        setEmployees(empList);
        setRows(attRows);
        setUnassigned(unRows);
        setShifts(monthShifts);
      } catch (e) {
        if (!signal?.aborted) setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [branchFilter, contractFilter, month, query],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  const empMap = useMemo(
    () => Object.fromEntries(employees.map((e) => [e.employee_id, e])),
    [employees],
  );

  const branches = useMemo(
    () => Array.from(new Set(rows.map((r) => r.branch_id))).sort(),
    [rows],
  );

  const stats = useMemo(() => {
    const present = rows.filter((r) => r.status === 'present').length;
    const late = rows.filter((r) => r.late_minutes > 0).length;
    const incomplete = rows.filter((r) => r.status === 'incomplete').length;
    const absent = rows.filter((r) => r.status === 'absent').length;
    return { present, late, incomplete, absent };
  }, [rows]);

  function describeShift(s: ShiftItem) {
    const empName = empMap[s.employee_id]?.full_name ?? 'Nhân viên';
    const preset = presetFromTimes(s.start, s.end);
    const shiftLabel = preset ? preset.shortName : 'Ca làm';
    return `${empName} — ${formatDate(s.start.slice(0, 10))} · ${shiftLabel} (${s.start.slice(11, 16)}–${s.end.slice(11, 16)})`;
  }

  function openManualModal(prefillShift?: AttendanceRow) {
    const targetShift = prefillShift?.shift_id ?? shifts[0]?.shift_id ?? '';
    setManualShiftId(targetShift);
    if (prefillShift) {
      const missingIn = !prefillShift.check_in;
      setManualScanType(missingIn ? 'IN' : 'OUT');
      setManualTime(
        missingIn
          ? prefillShift.scheduled_start.slice(11, 16)
          : prefillShift.scheduled_end.slice(11, 16),
      );
    } else {
      setManualScanType('IN');
      setManualTime('07:00');
    }
    setManualReason('');
    setManualError('');
    setManualOpen(true);
  }

  async function submitManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const shift = shifts.find((s) => s.shift_id === manualShiftId);
    if (!shift) {
      setManualError('Vui lòng chọn ca làm việc cần ghi nhận chấm công thủ công.');
      return;
    }
    const dayPart = shift.start.slice(0, 10);
    const empName = empMap[shift.employee_id]?.full_name ?? 'nhân viên';
    setBusy(true);
    setManualError('');
    try {
      await requestJSON('/api/hrm/events/manual', {
        method: 'POST',
        body: {
          employee_id: shift.employee_id,
          shift_id: shift.shift_id,
          scan_type: manualScanType,
          ts: `${dayPart}T${manualTime}:00+07:00`,
          reason: manualReason.trim(),
        },
      });
      setMessage(
        `Đã ghi nhận Chấm công thủ công (${manualScanType === 'IN' ? 'Vào ca' : 'Ra ca'}) cho ${empName}.`,
      );
      setManualOpen(false);
      await loadData();
    } catch (e) {
      setManualError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitAssign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assignTarget || busy) return;
    const empName = empMap[assignTarget.employee_id]?.full_name ?? 'nhân viên';
    setBusy(true);
    setAssignError('');
    try {
      await requestJSON(`/api/hrm/events/${assignTarget.attendance_id}/assign`, {
        method: 'POST',
        body: {
          shift_id: assignShiftId,
          reason: assignReason.trim(),
        },
      });
      setMessage(`Đã gắn lượt quét của ${empName} vào lịch ca làm việc.`);
      setAssignTarget(null);
      await loadData();
    } catch (e) {
      setAssignError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const exportParams = new URLSearchParams({ month });
  if (contractFilter) exportParams.set('contract_type', contractFilter);
  if (branchFilter) exportParams.set('branch_id', branchFilter);
  if (query.trim()) exportParams.set('q', query.trim());

  const assignTargetName = assignTarget
    ? (empMap[assignTarget.employee_id]?.full_name ?? 'nhân viên')
    : '';

  return (
    <div className="space-y-5">
      <PageHeading
        title="Bảng công"
        description="Đối soát Giờ chấm công theo ca, xử lý ca thiếu lượt vào/ra, nhập Chấm công thủ công có lý do và xuất dữ liệu CSV."
        actions={
          <>
            <Button className="secondary" onClick={() => void loadData()} disabled={loading || busy}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Làm mới
            </Button>
            <a
              href={`/api/hrm/attendance/export?${exportParams.toString()}`}
              className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}
            >
              <Download className="size-4" aria-hidden="true" />
              Xuất CSV
            </a>
            <Button onClick={() => openManualModal()} disabled={shifts.length === 0}>
              <Edit3 className="size-4" aria-hidden="true" />
              Chấm công thủ công
            </Button>
          </>
        }
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void loadData()} /> : null}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Ca đủ công (Có mặt)" value={stats.present} icon={UserCheck} tone="success" />
        <StatCard
          label="Ca có đi trễ (> 5 phút)"
          value={stats.late}
          hint="Ảnh hưởng thưởng chuyên cần"
          icon={Clock}
          tone="warning"
        />
        <StatCard
          label="Thiếu lượt vào / ra"
          value={stats.incomplete}
          hint="Cần bổ sung trước khi tính lương"
          icon={AlertTriangle}
          tone="danger"
        />
        <StatCard label="Ca vắng mặt" value={stats.absent} icon={UserX} tone="info" />
      </div>

      {/* Filters + Monthly Timesheet Table */}
      <div className="overflow-hidden rounded-2xl border bg-card">
        <search className="border-b p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <input
              type="month"
              aria-label="Chọn kỳ chấm công"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className={cn(selectClassName, 'sm:w-44')}
            />
            <div className="relative min-w-[200px] flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm theo họ tên nhân viên…"
                aria-label="Tìm trong bảng công"
                className="h-10 w-full rounded-lg border border-input bg-background pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/45"
              />
            </div>
            <select
              aria-label="Lọc loại hợp đồng"
              value={contractFilter}
              onChange={(e) => setContractFilter(e.target.value)}
              className={cn(selectClassName, 'sm:w-44')}
            >
              <option value="">Mọi loại hợp đồng</option>
              <option value="FT">Toàn thời gian</option>
              <option value="PT">Bán thời gian</option>
            </select>
            <select
              aria-label="Lọc chi nhánh"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className={cn(selectClassName, 'sm:w-48')}
            >
              <option value="">Tất cả chi nhánh</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {formatBranchName(b)}
                </option>
              ))}
            </select>
          </div>
        </search>

        {loading ? (
          <div className="p-5">
            <Loading>Đang tổng hợp bảng công kỳ {month}…</Loading>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState title={`Chưa có dữ liệu công trong kỳ ${month}`}>
              <p>Xếp lịch ca tại mục Lịch ca hoặc chọn kỳ tháng khác để tra cứu.</p>
            </EmptyState>
          </div>
        ) : (
          <DataTable
            caption={`Bảng công kỳ ${month}`}
            headings={[
              'Ngày',
              'Nhân viên',
              'Ca làm & Khung giờ',
              'Giờ vào – ra',
              'Giờ chuẩn / OT',
              'Trạng thái & Nguồn',
              'Bổ sung',
            ]}
            footer={`Tổng cộng ${rows.length} dòng công trong kỳ ${month}`}
          >
            {rows.map((row) => {
              const empName =
                row.full_name || empMap[row.employee_id]?.full_name || 'Nhân viên';
              const preset = presetFromTimes(row.scheduled_start, row.scheduled_end);
              return (
                <tr key={row.shift_id} className="hover:bg-muted/35">
                  <td className="px-4 py-3 font-medium tabular-nums whitespace-nowrap">
                    {formatDate(row.work_date)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={empName} size="sm" />
                      <div>
                        <strong className="block font-medium text-foreground">{empName}</strong>
                        <small className="text-xs text-muted-foreground">
                          {formatBranchShort(row.branch_id)}
                          {row.contract_type ? ` · ${formatContractType(row.contract_type)}` : ''}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="block font-semibold text-foreground">
                      {preset ? preset.shortName : 'Ca làm việc'}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {row.scheduled_start.slice(11, 16)} – {row.scheduled_end.slice(11, 16)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums whitespace-nowrap">
                    {formatTimeVN(row.check_in)} – {formatTimeVN(row.check_out)}
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums">
                    <span className="font-semibold text-foreground">
                      {row.regular_hours.toFixed(2)}h
                    </span>
                    {row.ot_hours > 0 ? (
                      <span className="ml-1.5 text-primary">+{row.ot_hours.toFixed(2)}h OT</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <AttendanceStatusPill status={row.status} lateMinutes={row.late_minutes} />
                      <Pill tone="neutral">{row.source}</Pill>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {row.status === 'incomplete' || row.status === 'absent' ? (
                      <Button
                        size="xs"
                        className="secondary"
                        onClick={() => openManualModal(row)}
                      >
                        Ghi bổ sung
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </DataTable>
        )}
      </div>

      {/* Unassigned Scans Section */}
      {unassigned.length > 0 ? (
        <Card
          title="Lượt quét chưa gắn ca"
          description={`${unassigned.length} lượt quét tại kiosk chưa tự động khớp lịch ca — gắn thủ công để tính công`}
        >
          <DataTable
            caption="Danh sách lượt quét chưa gắn ca"
            headings={['Nhân viên', 'Loại quét', 'Thời điểm', 'Thiết bị', 'Thao tác']}
          >
            {unassigned.slice(0, 25).map((u) => {
              const candidateShifts = shifts.filter((s) => s.employee_id === u.employee_id);
              const scanEmpName = empMap[u.employee_id]?.full_name ?? 'Nhân viên';
              return (
                <tr key={u.attendance_id} className="hover:bg-muted/35">
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-2.5 font-medium">
                      <Avatar name={scanEmpName} size="sm" />
                      <span>{scanEmpName}</span>
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={u.scan_type === 'IN' ? 'success' : 'info'}>
                      {u.scan_type === 'IN' ? 'Vào ca' : 'Ra ca'}
                    </Pill>
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums">{formatDateTimeVN(u.ts)}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{u.device_id}</td>
                  <td className="px-4 py-3">
                    <Button
                      size="xs"
                      className="secondary"
                      disabled={candidateShifts.length === 0}
                      onClick={() => {
                        setAssignTarget(u);
                        setAssignShiftId(candidateShifts[0]?.shift_id ?? '');
                        setAssignReason('');
                        setAssignError('');
                      }}
                    >
                      <Link2 className="size-3.5" aria-hidden="true" />
                      Gắn ca
                    </Button>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </Card>
      ) : null}

      {/* Manual Attendance Modal */}
      <Modal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        title="Chấm công thủ công"
        description="Chỉ sử dụng khi HR xác minh nhân viên làm việc thực tế nhưng thiếu lượt quét tại kiosk. Mọi thao tác được ghi vào Nhật ký thao tác."
      >
        <form onSubmit={submitManual} aria-busy={busy} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <legend className="visually-hidden">Nhập chấm công thủ công</legend>
            <div className="space-y-1.5">
              <Label htmlFor="manual-shift">
                Ca làm việc trong kỳ {month} <span className="text-destructive" aria-hidden="true">*</span>
              </Label>
              <select
                id="manual-shift"
                required
                value={manualShiftId}
                onChange={(e) => setManualShiftId(e.target.value)}
                className={selectClassName}
              >
                {shifts.map((s) => (
                  <option key={s.shift_id} value={s.shift_id}>
                    {describeShift(s)}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="manual-type">Loại lượt chấm</Label>
                <select
                  id="manual-type"
                  value={manualScanType}
                  onChange={(e) => setManualScanType(e.target.value as 'IN' | 'OUT')}
                  className={selectClassName}
                >
                  <option value="IN">Vào ca (IN)</option>
                  <option value="OUT">Ra ca (OUT)</option>
                </select>
              </div>
              <Field
                label="Giờ thực tế"
                type="time"
                required
                value={manualTime}
                onChange={(e) => setManualTime(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="manual-reason">
                Lý do ghi nhận thủ công <span className="text-destructive" aria-hidden="true">*</span>
              </Label>
              <Textarea
                id="manual-reason"
                required
                minLength={5}
                maxLength={300}
                value={manualReason}
                onChange={(e) => setManualReason(e.target.value)}
                placeholder="VD: Mất điện tại quầy lúc 15:00, quản lý ca xác nhận giờ ra thực tế."
              />
            </div>

            {manualError ? <ErrorNotice message={manualError} /> : null}

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button className="secondary" onClick={() => setManualOpen(false)}>
                Hủy
              </Button>
              <Button type="submit">{busy ? 'Đang ghi nhận…' : 'Lưu chấm công thủ công'}</Button>
            </div>
          </fieldset>
        </form>
      </Modal>

      {/* Reconcile Unassigned Scan Modal */}
      <Modal
        open={assignTarget !== null}
        onClose={() => setAssignTarget(null)}
        title={`Gắn ca cho lượt quét · ${assignTargetName}`}
        description="Chọn ca làm việc tương ứng của nhân viên và nhập lý do đối soát."
      >
        <form onSubmit={submitAssign} aria-busy={busy} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <legend className="visually-hidden">Gắn ca cho lượt quét</legend>
            <div className="space-y-1.5">
              <Label htmlFor="assign-shift">Ca làm việc của {assignTargetName}</Label>
              <select
                id="assign-shift"
                required
                value={assignShiftId}
                onChange={(e) => setAssignShiftId(e.target.value)}
                className={selectClassName}
              >
                {shifts
                  .filter((s) => s.employee_id === assignTarget?.employee_id)
                  .map((s) => (
                    <option key={s.shift_id} value={s.shift_id}>
                      {describeShift(s)}
                    </option>
                  ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="assign-reason">
                Lý do đối soát <span className="text-destructive" aria-hidden="true">*</span>
              </Label>
              <Textarea
                id="assign-reason"
                required
                minLength={5}
                maxLength={300}
                value={assignReason}
                onChange={(e) => setAssignReason(e.target.value)}
                placeholder="VD: Bổ sung lịch ca sau khi nhân viên đổi ca đột xuất."
              />
            </div>

            {assignError ? <ErrorNotice message={assignError} /> : null}

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button className="secondary" onClick={() => setAssignTarget(null)}>
                Hủy
              </Button>
              <Button type="submit">{busy ? 'Đang lưu…' : 'Xác nhận gắn ca'}</Button>
            </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
}
