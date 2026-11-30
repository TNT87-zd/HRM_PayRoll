import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  X,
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
import { Label, selectClassName } from '@/components/ui/form-controls';
import { Modal } from '@/components/ui/modal';
import { Card } from '@/components/stat-card';
import { Avatar } from '@/components/avatar';
import { ShiftPresetPicker } from '@/components/shift-preset-picker';
import { WorkflowStatusPill } from '@/components/status-pill';
import {
  formatBranchName,
  formatBranchShort,
  formatContractType,
  presetFromTimes,
  SHIFT_PRESETS,
  type ShiftPresetKey,
} from '@/lib/constants';
import { formatDateTimeVN, todayISOVN } from '@/lib/format';
import { cn } from '@/lib/utils';

type HrmEmployee = {
  employee_id: string;
  full_name: string;
  branch_id: string;
  contract_type: 'FT' | 'PT';
  active: boolean;
};

type ShiftItem = {
  shift_id: string;
  employee_id: string;
  branch_id: string;
  start: string;
  end: string;
  break_minutes: number;
  approved_ot_minutes: number;
  ot_multiplier: number;
};

type ShiftRequestItem = {
  request_id: string;
  employee_id: string;
  start: string;
  end: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
};

const DAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function mondayOf(isoDate: string) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const diff = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - diff);
  return dt;
}

function addDaysUTC(base: Date, offset: number) {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export function SchedulePage() {
  const today = todayISOVN();
  const [weekStart, setWeekStart] = useState(() => mondayOf(today));
  const [branchFilter, setBranchFilter] = useState('');

  const [allEmployees, setAllEmployees] = useState<HrmEmployee[]>([]);
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [requests, setRequests] = useState<ShiftRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Modal state for assigning / editing a shift
  const [modalOpen, setModalOpen] = useState(false);
  const [formEmpId, setFormEmpId] = useState('');
  const [formDate, setFormDate] = useState(today);
  const [formPreset, setFormPreset] = useState<ShiftPresetKey>('A');
  const [formShiftId, setFormShiftId] = useState('');
  const [formBreak, setFormBreak] = useState('0');
  const [formOt, setFormOt] = useState('0');
  const [formError, setFormError] = useState('');

  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysUTC(weekStart, i)),
    [weekStart],
  );
  const monthsInWeek = useMemo(
    () => Array.from(new Set(days.map((d) => d.slice(0, 7)))),
    [days],
  );

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const [emps, reqs, ...monthLists] = await Promise.all([
          requestJSON<HrmEmployee[]>('/api/hrm/employees', { signal }),
          requestJSON<ShiftRequestItem[]>('/api/hrm/shift-requests', { signal }),
          ...monthsInWeek.map((m) =>
            requestJSON<ShiftItem[]>(`/api/hrm/shifts?month=${encodeURIComponent(m)}`, { signal }),
          ),
        ]);
        setAllEmployees(emps);
        setRequests(reqs);
        const map = new Map<string, ShiftItem>();
        for (const list of monthLists) {
          for (const item of list) map.set(item.shift_id, item);
        }
        setShifts(Array.from(map.values()));
      } catch (e) {
        if (!signal?.aborted) setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [monthsInWeek],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  const employees = useMemo(() => allEmployees.filter((e) => e.active), [allEmployees]);
  const empMap = useMemo(
    () => Object.fromEntries(allEmployees.map((e) => [e.employee_id, e])),
    [allEmployees],
  );
  const branches = useMemo(
    () => Array.from(new Set(employees.map((e) => e.branch_id))).sort(),
    [employees],
  );
  const filteredEmployees = useMemo(
    () => employees.filter((e) => !branchFilter || e.branch_id === branchFilter),
    [branchFilter, employees],
  );

  const selectedFormEmp = empMap[formEmpId] ?? employees[0];

  function openAssignModal(emp: HrmEmployee, dateIso: string, existing?: ShiftItem) {
    setFormEmpId(emp.employee_id);
    setFormDate(dateIso);
    if (existing) {
      const matched = presetFromTimes(existing.start, existing.end);
      setFormPreset(matched?.code ?? 'A');
      setFormShiftId(existing.shift_id);
      setFormBreak(String(existing.break_minutes));
      setFormOt(String(existing.approved_ot_minutes));
    } else {
      const defaultCode: ShiftPresetKey = emp.contract_type === 'PT' ? '1' : 'A';
      setFormPreset(defaultCode);
      setFormShiftId('');
      setFormBreak('0');
      setFormOt('0');
    }
    setFormError('');
    setModalOpen(true);
  }

  async function saveShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const emp = empMap[formEmpId] ?? employees.find((e) => e.employee_id === formEmpId);
    const preset = SHIFT_PRESETS.find((p) => p.code === formPreset);
    if (!emp || !preset) return;

    const cleanDate = formDate.replace(/-/g, '');
    const shiftId = formShiftId || `CA-${emp.employee_id}-${cleanDate}-${preset.code}`;
    setBusy(true);
    setFormError('');
    try {
      await requestJSON('/api/hrm/shifts', {
        method: 'PUT',
        body: {
          shift_id: shiftId,
          employee_id: emp.employee_id,
          branch_id: emp.branch_id,
          start: `${formDate}T${preset.startTime}+07:00`,
          end: `${formDate}T${preset.endTime}+07:00`,
          break_minutes: Number(formBreak) || 0,
          approved_ot_minutes: Number(formOt) || 0,
          ot_multiplier: 1.5,
        },
      });
      setMessage(`Đã xếp ${preset.label} ngày ${formDate} cho ${emp.full_name}.`);
      setModalOpen(false);
      await loadData();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function decideRequest(req: ShiftRequestItem, status: 'approved' | 'rejected') {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    const empName = empMap[req.employee_id]?.full_name ?? 'nhân viên';
    try {
      await requestJSON(`/api/hrm/shift-requests/${encodeURIComponent(req.request_id)}/decision`, {
        method: 'POST',
        body: { status },
      });
      setMessage(`${status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'} đăng ký ca của ${empName}.`);
      await loadData();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const pendingRequests = requests.filter((r) => r.status === 'pending');

  return (
    <div className="space-y-5">
      <PageHeading
        title="Lịch ca"
        description="Phân công ca làm việc theo tuần và phê duyệt yêu cầu đăng ký ca từ nhân viên."
        actions={
          <>
            <Button className="secondary" onClick={() => void loadData()} disabled={loading || busy}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Làm mới
            </Button>
            {employees[0] ? (
              <Button onClick={() => openAssignModal(employees[0], today)}>
                <CalendarPlus className="size-4" aria-hidden="true" />
                Xếp ca mới
              </Button>
            ) : null}
          </>
        }
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void loadData()} /> : null}

      {/* Weekly Team Schedule Grid */}
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="Tuần trước"
              onClick={() => setWeekStart((w) => mondayOf(addDaysUTC(w, -7)))}
              className="grid size-9 cursor-pointer place-items-center rounded-lg border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <span className="min-w-44 text-center text-sm font-semibold tabular-nums">
              {days[0].slice(8, 10)}/{days[0].slice(5, 7)} – {days[6].slice(8, 10)}/
              {days[6].slice(5, 7)}/{days[6].slice(0, 4)}
            </span>
            <button
              type="button"
              aria-label="Tuần sau"
              onClick={() => setWeekStart((w) => mondayOf(addDaysUTC(w, 7)))}
              className="grid size-9 cursor-pointer place-items-center rounded-lg border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
            <Button
              size="sm"
              className="secondary"
              onClick={() => setWeekStart(mondayOf(today))}
            >
              Tuần này
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Lọc lịch theo chi nhánh"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className={cn(selectClassName, 'h-9 w-48 text-xs')}
            >
              <option value="">Tất cả chi nhánh</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {formatBranchName(b)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="p-5">
            <Loading>Đang tải bảng phân ca tuần…</Loading>
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="p-6">
            <EmptyState title="Chưa có nhân viên đang hoạt động">
              <p>Thêm nhân viên tại mục Nhân sự trước khi xếp lịch làm việc.</p>
            </EmptyState>
          </div>
        ) : (
          <div
            className="w-full overflow-x-auto"
            role="region"
            aria-label="Lưới lịch ca theo tuần"
            tabIndex={0}
          >
            <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
              <caption className="visually-hidden">Lịch phân ca theo tuần của đội ngũ</caption>
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="sticky left-0 z-10 w-60 border-b bg-card px-4 py-3 text-left text-xs font-semibold text-muted-foreground"
                  >
                    Nhân viên
                  </th>
                  {days.map((d, idx) => {
                    const isToday = d === today;
                    return (
                      <th
                        scope="col"
                        key={d}
                        className={cn(
                          'border-b px-2 py-3 text-center text-xs font-semibold',
                          isToday ? 'text-primary' : 'text-muted-foreground',
                        )}
                      >
                        {DAY_LABELS[idx]}
                        <span
                          className={cn(
                            'mx-auto mt-1 grid h-6 w-fit min-w-6 place-items-center rounded-full px-1.5 text-xs tabular-nums',
                            isToday && 'bg-primary text-primary-foreground',
                          )}
                        >
                          {d.slice(8, 10)}/{d.slice(5, 7)}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {filteredEmployees.map((emp) => (
                  <tr key={emp.employee_id} className="hover:bg-muted/25">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 border-b bg-card px-4 py-2.5 text-left font-normal"
                    >
                      <span className="flex items-center gap-2.5">
                        <Avatar name={emp.full_name} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-foreground">
                            {emp.full_name}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {formatBranchShort(emp.branch_id)} ·{' '}
                            {formatContractType(emp.contract_type)}
                          </span>
                        </span>
                      </span>
                    </th>
                    {days.map((dayIso) => {
                      const cellShifts = shifts.filter(
                        (s) => s.employee_id === emp.employee_id && s.start.slice(0, 10) === dayIso,
                      );
                      return (
                        <td key={dayIso} className="border-b px-1.5 py-2 align-top">
                          <div className="flex flex-col gap-1">
                            {cellShifts.map((sh) => {
                              const preset = presetFromTimes(sh.start, sh.end);
                              return (
                                <button
                                  key={sh.shift_id}
                                  type="button"
                                  onClick={() => openAssignModal(emp, dayIso, sh)}
                                  className={cn(
                                    'flex cursor-pointer flex-col rounded-lg border px-2 py-1.5 text-left leading-tight transition-opacity hover:opacity-85',
                                    preset?.badgeClass ?? 'border-primary/25 bg-primary/10 text-primary',
                                  )}
                                >
                                  <span className="text-xs font-semibold">
                                    {preset ? `Ca ${preset.code}` : 'Ca làm'}
                                  </span>
                                  <span className="mt-0.5 text-[11px] tabular-nums opacity-85">
                                    {sh.start.slice(11, 16)}–{sh.end.slice(11, 16)}
                                  </span>
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              aria-label={`Xếp ca cho ${emp.full_name} ngày ${dayIso}`}
                              onClick={() => openAssignModal(emp, dayIso)}
                              className={cn(
                                'cursor-pointer rounded-lg border border-dashed border-border/80 px-2 py-1 text-center text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent/40 hover:text-primary',
                                cellShifts.length > 0 && 'py-0.5 text-[10px]',
                              )}
                            >
                              + Xếp ca
                            </button>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Shift Requests Section */}
      <Card
        title="Yêu cầu đăng ký ca từ nhân viên"
        description={
          pendingRequests.length > 0
            ? `${pendingRequests.length} yêu cầu đang chờ phê duyệt`
            : 'Tất cả đăng ký ca đã được xử lý'
        }
      >
        {requests.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            Chưa có yêu cầu đăng ký ca nào từ nhân viên.
          </p>
        ) : (
          <DataTable
            caption="Danh sách yêu cầu đăng ký ca"
            headings={['Nhân viên', 'Khung giờ đăng ký', 'Ghi chú', 'Gửi lúc', 'Trạng thái', 'Thao tác']}
          >
            {requests.map((req) => {
              const reqEmp = empMap[req.employee_id];
              const reqName = reqEmp?.full_name ?? 'Nhân viên';
              return (
                <tr key={req.request_id} className="hover:bg-muted/35">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={reqName} size="sm" />
                      <div>
                        <strong className="block font-medium text-foreground">{reqName}</strong>
                        {reqEmp ? (
                          <small className="text-xs text-muted-foreground">
                            {formatBranchShort(reqEmp.branch_id)} ·{' '}
                            {formatContractType(reqEmp.contract_type)}
                          </small>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Clock className="size-3.5 text-primary" aria-hidden="true" />
                      {formatDateTimeVN(req.start)} → {req.end.slice(11, 16)}
                    </span>
                  </td>
                  <td className="max-w-xs px-4 py-3 text-xs text-muted-foreground">{req.note}</td>
                  <td className="px-4 py-3 text-xs tabular-nums text-muted-foreground">
                    {formatDateTimeVN(req.created_at)}
                  </td>
                  <td className="px-4 py-3">
                    <WorkflowStatusPill status={req.status} />
                  </td>
                  <td className="px-4 py-3">
                    {req.status === 'pending' ? (
                      <div className="flex gap-2">
                        <Button
                          size="xs"
                          disabled={busy}
                          onClick={() => void decideRequest(req, 'approved')}
                        >
                          <Check className="size-3.5" aria-hidden="true" />
                          Duyệt
                        </Button>
                        <Button
                          size="xs"
                          className="danger"
                          disabled={busy}
                          onClick={() => void decideRequest(req, 'rejected')}
                        >
                          <X className="size-3.5" aria-hidden="true" />
                          Từ chối
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Đã xử lý</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </DataTable>
        )}
      </Card>

      {/* Assign / Update Shift Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          formShiftId && selectedFormEmp
            ? `Cập nhật ca làm · ${selectedFormEmp.full_name}`
            : 'Xếp ca làm việc'
        }
        description="Chọn trực tiếp khung ca chuẩn theo chính sách Cà phê 5TN — hệ thống sẽ tự gửi thông báo đến nhân viên."
      >
        <form onSubmit={saveShift} aria-busy={busy} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <legend className="visually-hidden">Thông tin ca làm việc</legend>

            {formShiftId && selectedFormEmp ? (
              <div className="space-y-1.5">
                <span className="block text-sm leading-none font-medium text-foreground">
                  Nhân viên
                </span>
                <div className="flex items-center gap-3 rounded-2xl border bg-muted/45 px-3.5 py-2.5">
                  <Avatar name={selectedFormEmp.full_name} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {selectedFormEmp.full_name}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatBranchName(selectedFormEmp.branch_id)} ·{' '}
                      {formatContractType(selectedFormEmp.contract_type)}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="shift-emp">
                  Nhân viên <span className="text-destructive" aria-hidden="true">*</span>
                </Label>
                <select
                  id="shift-emp"
                  required
                  value={formEmpId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setFormEmpId(nextId);
                    const target = empMap[nextId];
                    if (target) {
                      setFormPreset(target.contract_type === 'PT' ? '1' : 'A');
                    }
                  }}
                  className={selectClassName}
                >
                  {employees.map((e) => (
                    <option key={e.employee_id} value={e.employee_id}>
                      {e.full_name} — {formatBranchShort(e.branch_id)} ·{' '}
                      {formatContractType(e.contract_type)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <ShiftPresetPicker
              label="Chọn ca làm việc"
              required
              value={formPreset}
              onChange={setFormPreset}
            />

            <div className="grid gap-3.5 sm:grid-cols-3">
              <Field
                label="Ngày làm việc"
                type="date"
                required
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
              />
              <Field
                label="Nghỉ giữa ca (phút)"
                type="number"
                min={0}
                max={240}
                value={formBreak}
                onChange={(e) => setFormBreak(e.target.value)}
              />
              <Field
                label="OT tối đa (0–90 phút)"
                type="number"
                min={0}
                max={90}
                value={formOt}
                onChange={(e) => setFormOt(e.target.value)}
              />
            </div>

            {formError ? <ErrorNotice message={formError} /> : null}

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button className="secondary" onClick={() => setModalOpen(false)}>
                Hủy
              </Button>
              <Button type="submit">{busy ? 'Đang lưu…' : 'Lưu lịch ca'}</Button>
            </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
}
