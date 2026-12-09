import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calculator,
  Coins,
  Download,
  FileJson,
  History,
  Lock,
  RefreshCw,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react';
import { ApiError, errorMessage, requestJSON } from '../shared/api';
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
import { Label, Textarea } from '@/components/ui/form-controls';
import { Modal } from '@/components/ui/modal';
import { Card, StatCard } from '@/components/stat-card';
import { Avatar } from '@/components/avatar';
import {
  PayrollComparisonCard, PayslipCard, type PayrollIncomePreview, type PayrollSlipData,
} from '@/components/payslip-card';
import { Pill, WorkflowStatusPill } from '@/components/status-pill';
import { buttonVariants } from '@/components/ui/button';
import { formatContractType } from '@/lib/constants';
import { currentMonthVN, formatDate, formatDateTimeVN, formatVND } from '@/lib/format';
import { cn } from '@/lib/utils';

type PayrollRow = PayrollSlipData & {
  employee_id: string;
  full_name: string;
  contract_type: 'FT' | 'PT';
  employer_insurance?: number;
  employer_total_cost?: number;
  contract_salary?: number | null;
};

type WorkPayRow = {
  employee_id: string;
  full_name: string;
  contract_type: 'FT' | 'PT';
  contract_salary: number | null;
  projected_gross: number | null;
  projected_employer_cost: number | null;
  scheduled_hours: number;
  actual_base_pay: number | null;
  gross: number | null;
  net: number | null;
  insurance: number | null;
  tax: number | null;
  other_deduction: number | null;
  employer_insurance: number | null;
  advance_paid: number;
  calculation_error: string | null;
  hourly_rate?: number | null;
  income?: PayrollIncomePreview | null;
  paid_hours: number | null;
  worked_days: number | null;
  pending_shift_count: number | null;
};

type PayrollSnapshot = {
  month: string;
  status: 'draft' | 'finalized';
  policy: string;
  run_id: string;
  input_hash: string;
  rows: PayrollRow[];
  errors?: Record<string, string>;
  calculated_at?: string;
  calculated_by?: string;
  finalized_at?: string;
  finalized_by?: string;
};

type PayrollEmployee = {
  employee_id: string;
  full_name: string;
  contract_type: 'FT' | 'PT';
  active: boolean;
};

type PlanningResponse = {
  estimates: Record<string, { amount: number; months: string[] }>;
  work_pay_summary?: {
    month: string;
    through_date: string | null;
    employees: WorkPayRow[];
    policy_error: string | null;
  };
  advances: Record<
    string,
    {
      employee_id: string;
      calculation_id: string;
      accrued: number;
      suggested_amount: number;
      paid_amount: number;
      paid_at?: string;
    }
  >;
};

type RunHistoryItem = {
  run_id: string;
  status: string;
  calculated_at: string;
  selected_employee_id?: string | null;
  total_net: number;
};

type AdjustmentDraft = {
  allowance: number;
  bonus: number;
  other_deduction: number;
};

function sumPay(values: (number | null | undefined)[]) {
  const known = values.filter((value): value is number => value != null);
  return {
    amount: known.length || !values.length ? known.reduce((sum, value) => sum + value, 0) : null,
    missing: values.length - known.length,
  };
}

function difference(actual: number | null, expected: number | null) {
  return actual == null || expected == null ? null : actual - expected;
}

function formatDifference(value: number | null) {
  return `${value != null && value > 0 ? '+' : ''}${formatVND(value)}`;
}

function comparePay(values: { planned: number | null; recorded: number | null }[]) {
  const comparable = values.filter(({ planned, recorded }) => planned != null && recorded != null);
  const missing = values.length - comparable.length;
  const planned = comparable.length || !missing ? sumPay(comparable.map((row) => row.planned)).amount : null;
  const recorded = comparable.length || !missing ? sumPay(comparable.map((row) => row.recorded)).amount : null;
  return { missing, planned, recorded, delta: difference(recorded, planned) };
}

function PayComparisonTable({ title, rows, showAmounts, isCost = false }: {
  title: string;
  rows: ({ label: string; total: boolean } & ReturnType<typeof comparePay>)[];
  showAmounts: boolean;
  isCost?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-2 [&_td]:text-right [&_thead_th:not(:first-child)]:text-right">
      <h3 className="text-sm font-semibold">{title}</h3>
      <DataTable
        caption={`Đối chiếu ${title} theo loại hợp đồng`}
        headings={['Hợp đồng', 'Dự kiến', 'Theo công ghi nhận', 'Chênh lệch']}
      >
        {rows.map(({ label, total, missing, planned, recorded, delta }) => (
          <tr key={label} className={cn(total && 'bg-muted/45 font-semibold')}>
            <th scope="row" className="px-4 py-2.5 text-left font-semibold">
              <span className="whitespace-nowrap">{label}</span>
              {showAmounts && missing > 0 ? (
                <small className="block font-normal text-muted-foreground">Thiếu {missing} hồ sơ</small>
              ) : null}
            </th>
            <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{formatVND(showAmounts ? planned : null)}</td>
            <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{formatVND(showAmounts ? recorded : null)}</td>
            <td className={cn('whitespace-nowrap px-4 py-2.5 tabular-nums',
              showAmounts && (isCost ? (delta ?? 0) > 0 : (delta ?? 0) < 0) && 'text-destructive')}>
              {formatDifference(showAmounts ? delta : null)}
            </td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

export function PayrollPage() {
  const [month, setMonth] = useState(() => currentMonthVN());
  const [tab, setTab] = useState<'sheet' | 'advance' | 'history'>('sheet');

  const [snapshot, setSnapshot] = useState<PayrollSnapshot | null>(null);
  const [planning, setPlanning] = useState<PlanningResponse | null>(null);
  const [employees, setEmployees] = useState<PayrollEmployee[]>([]);
  const [history, setHistory] = useState<RunHistoryItem[]>([]);
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [contractFilter, setContractFilter] = useState<'' | 'FT' | 'PT'>('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const loadController = useRef<AbortController | null>(null);

  // Calculate Modal
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcNote, setCalcNote] = useState('Tính bảng lương định kỳ cuối tháng');
  const [adjustments, setAdjustments] = useState<Record<string, AdjustmentDraft>>({});
  const [adjEmpId, setAdjEmpId] = useState('');
  const [calcError, setCalcError] = useState('');

  // Finalize Modal
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [reviewedConfirm, setReviewedConfirm] = useState(false);
  const [finalizeError, setFinalizeError] = useState('');

  // Advance Payment Modal
  const [payTarget, setPayTarget] = useState<{
    employee_id: string;
    full_name: string;
    calculation_id: string;
    accrued: number;
    suggested_amount: number;
  } | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payError, setPayError] = useState('');

  const loadData = useCallback(
    async () => {
      loadController.current?.abort();
      const controller = new AbortController();
      loadController.current = controller;
      const { signal } = controller;
      setLoading(true);
      setError('');
      try {
        const [planData, employeeData, histData, payrollData] = await Promise.all([
          requestJSON<PlanningResponse>(
            `/api/hrm/payroll/${encodeURIComponent(month)}/planning`,
            { signal },
          ),
          requestJSON<PayrollEmployee[]>('/api/hrm/employees', { signal }),
          requestJSON<RunHistoryItem[]>(
            `/api/hrm/payroll/${encodeURIComponent(month)}/history`,
            { signal },
          ),
          requestJSON<PayrollSnapshot>(`/api/hrm/payroll/${encodeURIComponent(month)}`, {
            signal,
          }).catch((err) => {
            if (err instanceof ApiError && err.status === 404) return null;
            throw err;
          }),
        ]);
        if (signal?.aborted) return;
        setPlanning(planData);
        setEmployees(employeeData);
        setHistory(histData);
        setSnapshot(payrollData);
        if (payrollData?.rows.length) {
          setSelectedEmpId((prev) =>
            payrollData.rows.some((r) => r.employee_id === prev)
              ? prev
              : payrollData.rows[0].employee_id,
          );
        }
      } catch (e) {
        if (!signal?.aborted) setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [month],
  );

  useEffect(() => {
    void loadData();
    return () => loadController.current?.abort();
  }, [loadData]);

  async function runCalculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setCalcError('');
    try {
      const cleanedAdjustments = Object.fromEntries(
        Object.entries(adjustments).filter(
          ([, v]) => v.allowance > 0 || v.bonus > 0 || v.other_deduction > 0,
        ),
      );
      const res = await requestJSON<PayrollSnapshot>(
        `/api/hrm/payroll/${encodeURIComponent(month)}/calculate`,
        {
          method: 'POST',
          body: {
            standard_hours: 208,
            adjustments: cleanedAdjustments,
            note: calcNote.trim(),
          },
        },
      );
      setSnapshot(res);
      if (res.rows[0]) setSelectedEmpId(res.rows[0].employee_id);
      setMessage(
        `Đã tính nháp bảng lương kỳ ${month} cho ${res.rows.length} nhân viên (Mã lần tính: ${res.run_id.slice(0, 8)}).`,
      );
      setCalcOpen(false);
      await loadData();
    } catch (e) {
      setCalcError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runFinalize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !reviewedConfirm || busy) return;
    setBusy(true);
    setFinalizeError('');
    try {
      const res = await requestJSON<PayrollSnapshot>(
        `/api/hrm/payroll/${encodeURIComponent(month)}/finalize`,
        {
          method: 'POST',
          body: {
            reviewed: true,
            input_hash: snapshot.input_hash,
          },
        },
      );
      setSnapshot(res);
      setMessage(`Đã chốt quyết toán kỳ lương ${month}. Công và lịch ca trong kỳ đã được khóa.`);
      setFinalizeOpen(false);
      await loadData();
    } catch (e) {
      setFinalizeError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function calculateAdvance(empId: string, fullName: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await requestJSON<{
        calculation_id: string;
        accrued: number;
        suggested_amount: number;
      }>(`/api/hrm/payroll/${encodeURIComponent(month)}/advance/${encodeURIComponent(empId)}`, {
        method: 'POST',
      });
      setMessage(
        `Đã tính tạm ứng kỳ ${month} cho ${fullName}: Lương tích lũy đến ngày 15 là ${formatVND(res.accrued)}.`,
      );
      await loadData();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmAdvancePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!payTarget || busy) return;
    setBusy(true);
    setPayError('');
    try {
      await requestJSON(
        `/api/hrm/payroll/${encodeURIComponent(month)}/advance/${encodeURIComponent(payTarget.employee_id)}/payment`,
        {
          method: 'POST',
          body: {
            calculation_id: payTarget.calculation_id,
            amount: Math.round(Number(payAmount)),
          },
        },
      );
      setMessage(
        `Đã ghi nhận chi tạm ứng ${formatVND(Number(payAmount))} cho ${payTarget.full_name}.`,
      );
      setPayTarget(null);
      await loadData();
    } catch (e) {
      setPayError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const rows = snapshot?.month === month ? snapshot.rows : [];
  const totalNet = rows.reduce((s, r) => s + r.net, 0);
  const errorEntries = Object.entries(snapshot?.errors ?? {});
  const workSummary = planning?.work_pay_summary?.month === month ? planning.work_pay_summary : null;
  const isFinalized = snapshot?.month === month && snapshot.status === 'finalized';
  useEffect(() => {
    if (loading || busy) return;
    const controller = new AbortController();
    let refreshing = false;
    async function refreshGross() {
      if (refreshing || document.hidden) return;
      refreshing = true;
      const currentLoad = loadController.current;
      try {
        const next = await requestJSON<PlanningResponse>(
          `/api/hrm/payroll/${encodeURIComponent(month)}/planning`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted && currentLoad === loadController.current) setPlanning(next);
      } catch {
        // Keep the last successful figures until the next refresh.
      } finally {
        refreshing = false;
      }
    }
    const timer = window.setInterval(() => void refreshGross(), 5000);
    window.addEventListener('focus', refreshGross);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshGross);
    };
  }, [month, loading, busy]);
  const workByEmployee = new Map(workSummary?.employees.map((row) => [row.employee_id, row]));
  const slipsByEmployee = new Map(rows.map((row) => [row.employee_id, row]));
  const tableEmployees = new Map<string, PayrollRow | WorkPayRow>(workByEmployee);
  for (const row of rows) tableEmployees.set(row.employee_id, row);
  const payrollEmployees = [...tableEmployees.values()].map((employee) => {
    const slip = slipsByEmployee.get(employee.employee_id);
    const work = workByEmployee.get(employee.employee_id);
    const expected = work?.projected_gross ?? null;
    const gross = isFinalized ? slip?.gross ?? null : work?.gross ?? null;
    const net = isFinalized ? slip?.net ?? null : work?.net ?? null;
    const advance = (isFinalized ? slip?.advance_paid : work?.advance_paid) ?? 0;
    const employerInsurance = isFinalized ? slip?.employer_insurance : work?.employer_insurance;
    const cost = isFinalized && slip?.employer_total_cost != null
      ? slip.employer_total_cost
      : gross == null || employerInsurance == null ? null : gross + employerInsurance;
    return {
      ...employee, slip, work, expected, gross, net, advance, cost,
      expectedCost: work?.projected_employer_cost ?? null,
      balance: net == null ? null : Math.max(0, net - advance),
      delta: difference(gross, expected),
    };
  });
  const totalGross = sumPay(payrollEmployees.map((employee) => employee.gross));
  const net = sumPay(payrollEmployees.map((employee) => employee.net));
  const balance = sumPay(payrollEmployees.map((employee) => employee.balance));
  const personnelCost = sumPay(payrollEmployees.map((employee) => employee.cost));
  const comparisonRows = [
    { label: 'FT', employees: payrollEmployees.filter((row) => row.contract_type === 'FT') },
    { label: 'PT', employees: payrollEmployees.filter((row) => row.contract_type === 'PT') },
    { label: 'Tổng cộng', employees: payrollEmployees, total: true },
  ];
  const grossComparison = comparisonRows.map(({ label, employees, total }) => ({
    label, total: Boolean(total), ...comparePay(employees.map((row) => ({ planned: row.expected, recorded: row.gross }))),
  }));
  const costComparison = comparisonRows.map(({ label, employees, total }) => ({
    label, total: Boolean(total), ...comparePay(employees.map((row) => ({ planned: row.expectedCost, recorded: row.cost }))),
  }));
  const throughDate = workSummary?.through_date;
  const hasFigures = Boolean(throughDate || isFinalized);
  const periodLabel = throughDate ? `Đến ${formatDate(throughDate)}` : 'Kỳ chưa bắt đầu hoặc chưa có dữ liệu';
  const payrollBasis = isFinalized ? 'Theo phiếu lương đã chốt' : `${periodLabel} · Tạm tính`;
  const amountHint = (missing: number, hint: string) => missing
    ? `Thiếu số liệu của ${missing} nhân viên · ${hint}`
    : hint;
  const visibleEmployees = payrollEmployees.filter(
    (employee) => !contractFilter || employee.contract_type === contractFilter,
  );
  const selectedEmployee = visibleEmployees.find((row) => row.employee_id === selectedEmpId)
    ?? visibleEmployees[0];
  const selectedRow = selectedEmployee ? slipsByEmployee.get(selectedEmployee.employee_id) : undefined;
  const employeeNames = new Map(employees.map((employee) => [employee.employee_id, employee.full_name]));
  const activeEmployees = employees.filter((employee) => employee.active);
  const advanceEmployees = employees.filter(
    (employee) => (employee.active && employee.contract_type === 'FT') || planning?.advances[employee.employee_id],
  );

  const currentAdj = adjustments[adjEmpId] ?? {
    allowance: 0,
    bonus: 0,
    other_deduction: 0,
  };
  const selectedAdjustmentIsFT = activeEmployees.some(
    (employee) => employee.employee_id === adjEmpId && employee.contract_type === 'FT',
  );

  return (
    <div className="space-y-5">
      <PageHeading
        title="Bảng lương"
        description="Tính lương tự động theo chính sách CAFE_2026_V2 (208 giờ chuẩn FT, bảo hiểm, thuế TNCN 2026), quản lý tạm ứng ngày 15 và chốt quyết toán."
        actions={
          <>
            <input
              type="month"
              aria-label="Kỳ lương"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-10 rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/45"
            />
            <Button className="secondary" onClick={() => void loadData()} disabled={loading || busy}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Làm mới
            </Button>
            {!isFinalized ? (
              <Button
                onClick={() => {
                  const defaultEmp = activeEmployees[0]?.employee_id ?? '';
                  setAdjEmpId(defaultEmp);
                  setCalcError('');
                  setCalcOpen(true);
                }}
              >
                <Calculator className="size-4" aria-hidden="true" />
                {snapshot ? 'Tính lại bảng lương' : 'Chạy tính lương'}
              </Button>
            ) : null}
            {snapshot && !isFinalized ? (
              <Button
                variant="outline"
                onClick={() => {
                  setReviewedConfirm(false);
                  setFinalizeError('');
                  setFinalizeOpen(true);
                }}
              >
                <Lock className="size-4 text-primary" aria-hidden="true" />
                Chốt kỳ lương
              </Button>
            ) : null}
          </>
        }
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void loadData()} /> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label="Tổng lương Gross"
          value={formatVND(hasFigures ? totalGross.amount : null)}
          hint={amountHint(totalGross.missing, payrollBasis)}
          icon={Banknote}
          tone="info"
        />
        <StatCard
          label="Tổng thực lĩnh (Net)"
          value={formatVND(hasFigures && !net.missing ? net.amount : null)}
          hint={amountHint(net.missing, 'Gross trừ bảo hiểm NLĐ, thuế và khấu trừ khác')}
          icon={Wallet}
        />
        <StatCard
          label="Còn phải trả nhân viên"
          value={formatVND(hasFigures && !balance.missing ? balance.amount : null)}
          hint={amountHint(balance.missing, 'Thực lĩnh trừ tạm ứng đã chi theo từng người')}
          icon={Calculator}
          tone="warning"
        />
        <StatCard
          label="Tổng chi phí nhân sự"
          value={formatVND(hasFigures && !personnelCost.missing ? personnelCost.amount : null)}
          hint={amountHint(personnelCost.missing, 'Gross cộng bảo hiểm do đơn vị đóng')}
          icon={Coins}
          tone="info"
        />
      </div>

      <Card
        title="Đối chiếu lương"
        description={`${periodLabel} · Chênh lệch = Theo công ghi nhận − Dự kiến.`}
        bodyClassName="pt-3"
      >
        <div className="grid gap-4 xl:grid-cols-2">
          <PayComparisonTable title="Gross" rows={grossComparison} showAmounts={hasFigures} />
          <PayComparisonTable title="Chi phí nhân sự" rows={costComparison} showAmounts={hasFigures} isCost />
        </div>
        <div className="mt-3 space-y-1 text-xs text-muted-foreground">
          <p>Gross dự kiến gồm lương cơ bản FT theo tỷ lệ ngày của kỳ và lương PT theo giờ các ca đã kết thúc, sau khi trừ giờ nghỉ.</p>
          <p>Chi phí nhân sự = Gross + bảo hiểm tháng do doanh nghiệp đóng. Số đối chiếu chỉ gồm hồ sơ có đủ hai số.</p>
        </div>
      </Card>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-3">
        <div className="flex gap-1 rounded-xl bg-muted p-1" role="tablist" aria-label="Phân mục lương">
          {(
            [
              { key: 'sheet', label: 'Bảng lương & Phiếu chi tiết' },
              { key: 'advance', label: 'Dự toán & Tạm ứng ngày 15' },
              { key: 'history', label: `Lịch sử lần tính (${history.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key)}
              className={cn(
                'cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors sm:text-sm',
                tab === item.key
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {snapshot ? (
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/hrm/payroll/${encodeURIComponent(month)}/export`}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              <Download className="size-3.5" aria-hidden="true" />
              Xuất Excel (.xlsx)
            </a>
            <a
              href={`/api/hrm/payroll/${encodeURIComponent(month)}/json`}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              <FileJson className="size-3.5" aria-hidden="true" />
              Tải JSON đối chiếu
            </a>
          </div>
        ) : null}
      </div>

      {loading ? (
        <Loading>Đang tải dữ liệu lương kỳ {month}…</Loading>
      ) : tab === 'sheet' ? (
        <div className="space-y-4">
          {errorEntries.length > 0 ? (
            <Card
              title="Hồ sơ lương cần đối soát"
              description="Cần khắc phục các lỗi công hoặc hợp đồng dưới đây trước khi chốt quyết toán."
              className="border-warning/40 bg-warning/10"
            >
              <ul className="space-y-2 text-sm">
                {errorEntries.map(([eid, errText]) => (
                  <li key={eid} className="flex items-start gap-2">
                    <AlertTriangle
                      className="mt-0.5 size-4 shrink-0 text-[oklch(0.48_0.12_65)]"
                      aria-hidden="true"
                    />
                    <span>
                      <strong className="font-semibold">
                        {employeeNames.get(eid) ?? eid}
                        :
                      </strong>{' '}
                      {errText}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {rows.length === 0 ? (
            <StatusNotice>
              {snapshot
                ? `Lần tính đã lưu chưa tạo được phiếu lương cho kỳ ${month}`
                : `Chưa có bảng lương được tính cho kỳ ${month}`}
            </StatusNotice>
          ) : null}
          {tableEmployees.size > 0 ? (
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="min-w-0 overflow-hidden rounded-2xl border bg-card lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                  <h2 className="font-semibold">Bảng lương nhân viên</h2>
                  <label className="flex items-center gap-2 text-sm">
                    Lọc
                    <select
                      aria-label="Lọc theo loại hợp đồng"
                      value={contractFilter}
                      onChange={(e) => setContractFilter(e.target.value as '' | 'FT' | 'PT')}
                      className="h-9 rounded-lg border border-input bg-card px-3"
                    >
                      <option value="">Tất cả</option>
                      <option value="FT">FT</option>
                      <option value="PT">PT</option>
                    </select>
                  </label>
                </div>
                {workSummary?.policy_error ? (
                  <p role="status" className="px-4 py-2 text-sm text-muted-foreground">{workSummary.policy_error}</p>
                ) : null}
                <div
                  className="w-full overflow-x-auto"
                  role="region"
                  aria-label={`Bảng lương kỳ ${month}`}
                  tabIndex={0}
                >
                  <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                    <caption className="visually-hidden">Bảng tổng hợp lương nhân viên</caption>
                    <thead>
                      <tr className="border-b bg-muted/45 text-xs text-muted-foreground">
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Nhân viên
                        </th>
                        <th scope="col" className="px-3 py-3 text-right font-semibold">
                          Công / Giờ
                        </th>
                        <th scope="col" className="px-3 py-3 text-right font-semibold">
                          Dự kiến
                        </th>
                        <th scope="col" className="px-3 py-3 text-right font-semibold">
                          Theo công
                        </th>
                        <th scope="col" className="px-3 py-3 text-right font-semibold">
                          Chênh lệch
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Trạng thái
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {visibleEmployees.map((r) => {
                        const { slip, work, expected, delta } = r;
                        const active = selectedEmployee?.employee_id === r.employee_id;
                        const hours = work?.paid_hours ?? (isFinalized ? slip?.regular_paid_hours : null);
                        const days = work?.worked_days ?? (isFinalized ? slip?.worked_days : null);
                        return (
                          <tr
                            key={r.employee_id}
                            className={cn(
                              'transition-colors hover:bg-muted/40',
                              active && 'bg-accent/60',
                            )}
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                aria-pressed={active}
                                onClick={() => setSelectedEmpId(r.employee_id)}
                                className="flex cursor-pointer items-center gap-3 text-left"
                              >
                                <Avatar name={r.full_name} size="sm" />
                                <span>
                                  <span className="block font-medium text-foreground">
                                    {r.full_name}
                                  </span>
                                  <span className="block text-xs text-muted-foreground">
                                    {r.employee_id} · {formatContractType(r.contract_type)}
                                  </span>
                                </span>
                              </button>
                            </td>
                            <td className="px-3 py-3 text-right text-xs tabular-nums">
                              <span className="block font-medium">
                                {days == null ? '—' : `${days} ngày`}
                              </span>
                              <span className="text-muted-foreground">
                                {hours == null ? '—' : `${hours.toFixed(2)}h`}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                              {formatVND(expected)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                              {formatVND(r.gross)}
                            </td>
                            <td className={cn('whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums', (delta ?? 0) < 0 && 'text-destructive')}>
                              {formatDifference(delta)}
                            </td>
                            <td className="px-4 py-3">
                              {((r.net ?? 0) < 0 || work?.calculation_error) ? <Pill tone="warning">Cần đối soát</Pill>
                                : slip ? <WorkflowStatusPill status={snapshot?.status ?? 'draft'} />
                                  : <span className="text-xs text-muted-foreground">Chưa có phiếu</span>}
                              {work?.pending_shift_count ? (
                                <small className="block text-muted-foreground">{work.pending_shift_count} ca chờ đối soát</small>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                      {!visibleEmployees.length ? (
                        <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">Không có nhân viên phù hợp với bộ lọc.</td></tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="min-w-0 lg:col-span-4">
                {selectedEmployee ? (
                  <div className="space-y-3 lg:sticky lg:top-6">
                      <PayrollComparisonCard
                        employeeName={selectedEmployee.full_name}
                        contractType={selectedEmployee.contract_type}
                        month={month}
                        paidHours={selectedEmployee.work?.paid_hours}
                        workedDays={selectedEmployee.work?.worked_days}
                        hourlyRate={selectedEmployee.work?.hourly_rate}
                        scheduledHours={selectedEmployee.work?.scheduled_hours}
                        contractSalary={selectedEmployee.work?.contract_salary}
                        basePay={selectedEmployee.work?.actual_base_pay}
                        expected={selectedEmployee.expected}
                        gross={selectedEmployee.gross}
                        delta={selectedEmployee.delta}
                        income={selectedEmployee.work?.income}
                        net={selectedEmployee.net}
                        insurance={selectedEmployee.work?.insurance}
                        tax={selectedEmployee.work?.tax}
                        otherDeduction={selectedEmployee.work?.other_deduction}
                        advance={selectedEmployee.advance}
                        balance={selectedEmployee.balance}
                        finalized={isFinalized}
                        pendingShifts={selectedEmployee.work?.pending_shift_count}
                        reason={selectedEmployee.work?.calculation_error ?? snapshot?.errors?.[selectedEmployee.employee_id]
                          ?? workSummary?.policy_error ?? undefined}
                      />
                      {selectedRow ? (
                        <details className="rounded-2xl border bg-card">
                          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Phiếu lương đã lưu</summary>
                          <PayslipCard slip={selectedRow} month={month} status={snapshot?.status} />
                        </details>
                      ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : tab === 'advance' ? (
        <Card
          title="Dự toán chi phí & Tạm ứng lương giữa kỳ (từ ngày 15)"
          description="Tính lương tích lũy thực tế đến hết ngày 15 của kỳ và ghi nhận số tiền đã tạm ứng cho nhân viên."
        >
          {advanceEmployees.length === 0 ? (
            <EmptyState title="Chưa có nhân viên FT đủ điều kiện hiển thị">
              <p>Dự toán và tạm ứng giữa kỳ áp dụng cho nhân viên FT.</p>
            </EmptyState>
          ) : (
            <DataTable
              caption="Bảng dự toán và tạm ứng lương"
              headings={[
                'Nhân viên',
                'Ước lượng lương công',
                'Lương tích lũy đến 15',
                'Mức đề xuất tạm ứng',
                'Đã chi tạm ứng',
                'Thao tác',
              ]}
            >
              {advanceEmployees.map((est) => {
                const adv = planning?.advances[est.employee_id];
                const estimate = planning?.estimates[est.employee_id];
                return (
                  <tr key={est.employee_id} className="hover:bg-muted/35">
                    <td className="px-4 py-3">
                      <strong className="block font-medium">{est.full_name}</strong>
                      <small className="text-xs text-muted-foreground">
                        {formatContractType(est.contract_type)}
                      </small>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {estimate ? formatVND(estimate.amount) : '—'}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {adv ? formatVND(adv.accrued) : 'Chưa tính'}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {adv ? formatVND(adv.suggested_amount) : '—'}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {adv?.paid_amount ? (
                        <Pill tone="success">{formatVND(adv.paid_amount)}</Pill>
                      ) : (
                        <span className="text-xs text-muted-foreground">Chưa chi</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {!isFinalized ? (
                        <div className="flex flex-wrap gap-2">
                          {!adv?.paid_amount ? (
                            <Button
                              size="xs"
                              className="secondary"
                              disabled={busy}
                              onClick={() => void calculateAdvance(est.employee_id, est.full_name)}
                            >
                              Tính tạm ứng
                            </Button>
                          ) : null}
                          {adv && !adv.paid_amount && adv.accrued > 0 ? (
                            <Button
                              size="xs"
                              disabled={busy}
                              onClick={() => {
                                setPayTarget({
                                  employee_id: est.employee_id,
                                  full_name: est.full_name,
                                  calculation_id: adv.calculation_id,
                                  accrued: adv.accrued,
                                  suggested_amount: adv.suggested_amount,
                                });
                                setPayAmount(String(adv.suggested_amount || adv.accrued));
                                setPayError('');
                              }}
                            >
                              Ghi nhận chi
                            </Button>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Kỳ đã chốt</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </DataTable>
          )}
        </Card>
      ) : (
        <Card
          title={`Lịch sử chạy bảng lương kỳ ${month}`}
          description="Mỗi lần tính nháp hoặc chốt quyết toán đều được lưu trữ độc lập để kiểm toán và tải lại file Excel."
        >
          {history.length === 0 ? (
            <EmptyState title="Chưa có lịch sử tính lương cho kỳ này">
              <p>Các lần chạy tính lương sẽ được lưu lại tại đây.</p>
            </EmptyState>
          ) : (
            <DataTable
              caption="Lịch sử các lần chạy lương"
              headings={['Mã lần tính', 'Thời điểm tính', 'Phạm vi', 'Tổng thực lĩnh', 'Trạng thái', 'Tải báo cáo']}
            >
              {history.map((item) => (
                <tr key={item.run_id} className="hover:bg-muted/35">
                  <td className="px-4 py-3 font-mono text-xs">{item.run_id.slice(0, 12)}</td>
                  <td className="px-4 py-3 text-xs tabular-nums">
                    {formatDateTimeVN(item.calculated_at)}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {item.selected_employee_id
                      ? (employeeNames.get(item.selected_employee_id) ?? item.selected_employee_id)
                      : 'Toàn bộ kỳ'}
                  </td>
                  <td className="px-4 py-3 font-semibold tabular-nums">
                    {formatVND(item.total_net)}
                  </td>
                  <td className="px-4 py-3">
                    <WorkflowStatusPill status={item.status} />
                  </td>
                  <td className="px-4 py-3">
                    <a
                      href={`/api/hrm/payroll/${encodeURIComponent(month)}/history/${encodeURIComponent(item.run_id)}/export`}
                      className={cn(buttonVariants({ variant: 'outline', size: 'xs' }))}
                    >
                      <History className="size-3" aria-hidden="true" />
                      Excel
                    </a>
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </Card>
      )}

      {/* Calculate Payroll Modal */}
      <Modal
        open={calcOpen}
        onClose={() => setCalcOpen(false)}
        title={`Chạy tính lương kỳ ${month}`}
        description="Hệ thống áp dụng giờ chuẩn FT = 208 giờ (26 ngày × 8 giờ). Bảo hiểm và thuế TNCN được tính tự động từ hợp đồng."
      >
        <form onSubmit={runCalculate} aria-busy={busy} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <legend className="visually-hidden">Tham số chạy tính lương</legend>

            {activeEmployees.length > 0 ? (
              <div className="space-y-3 rounded-2xl border bg-muted/35 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                  Điều chỉnh phụ cấp / thưởng / khấu trừ khác (tùy chọn)
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="adj-emp">Chọn nhân viên cần điều chỉnh</Label>
                  <select
                    id="adj-emp"
                    value={adjEmpId}
                    onChange={(e) => setAdjEmpId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm"
                  >
                    {activeEmployees.map((e) => (
                      <option key={e.employee_id} value={e.employee_id}>
                        {e.full_name} ({formatContractType(e.contract_type)})
                      </option>
                    ))}
                  </select>
                </div>
                {adjEmpId ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field
                      label="Phụ cấp thêm (₫)"
                      type="number"
                      min={0}
                      step={50000}
                      value={String(currentAdj.allowance)}
                      onChange={(e) =>
                        setAdjustments((prev) => ({
                          ...prev,
                          [adjEmpId]: { ...currentAdj, allowance: Number(e.target.value) || 0 },
                        }))
                      }
                    />
                    <Field
                      label="Thưởng thêm (₫)"
                      type="number"
                      min={0}
                      step={50000}
                      value={String(currentAdj.bonus)}
                      onChange={(e) =>
                        setAdjustments((prev) => ({
                          ...prev,
                          [adjEmpId]: { ...currentAdj, bonus: Number(e.target.value) || 0 },
                        }))
                      }
                    />
                    {selectedAdjustmentIsFT ? (
                      <Field
                        label="Khấu trừ khác (₫)"
                        type="number"
                        min={0}
                        step={50000}
                        value={String(currentAdj.other_deduction)}
                        onChange={(e) =>
                          setAdjustments((prev) => ({
                            ...prev,
                            [adjEmpId]: {
                              ...currentAdj,
                              other_deduction: Number(e.target.value) || 0,
                            },
                          }))
                        }
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="calc-note">
                Ghi chú lần tính lương <span className="text-destructive">*</span>
              </Label>
              <Textarea
                id="calc-note"
                required
                minLength={5}
                maxLength={500}
                value={calcNote}
                onChange={(e) => setCalcNote(e.target.value)}
              />
            </div>

            {calcError ? <ErrorNotice message={calcError} /> : null}

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button className="secondary" onClick={() => setCalcOpen(false)}>
                Hủy
              </Button>
              <Button type="submit">{busy ? 'Đang tính toán…' : 'Tính bảng lương'}</Button>
            </div>
          </fieldset>
        </form>
      </Modal>

      {/* Finalize Payroll Modal */}
      <Modal
        open={finalizeOpen}
        onClose={() => setFinalizeOpen(false)}
        title={`Chốt quyết toán kỳ lương ${month}`}
        description="Sau khi chốt, toàn bộ lịch ca, chấm công và đơn nghỉ phép thuộc kỳ này sẽ bị khóa vĩnh viễn và phiếu lương được xuất bản cho nhân viên."
      >
        <form onSubmit={runFinalize} aria-busy={busy} className="space-y-4">
          <div className="rounded-2xl border bg-muted/40 p-3.5 text-xs space-y-1">
            <p>
              <strong>Tổng thực lĩnh:</strong> {formatVND(totalNet)} ({rows.length} nhân viên)
            </p>
            <p className="font-mono text-[11px] break-all text-muted-foreground">
              Mã đối chiếu toàn vẹn (input_hash): {snapshot?.input_hash}
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm">
            <input
              type="checkbox"
              checked={reviewedConfirm}
              onChange={(e) => setReviewedConfirm(e.target.checked)}
              className="mt-0.5 size-4 accent-primary"
            />
            <span>
              Tôi đã rà soát toàn bộ bảng công, tạm ứng, bảo hiểm, thuế TNCN và xác nhận chốt quyết
              toán kỳ {month}.
            </span>
          </label>

          {finalizeError ? <ErrorNotice message={finalizeError} /> : null}

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button className="secondary" onClick={() => setFinalizeOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" disabled={!reviewedConfirm || busy}>
              {busy ? 'Đang chốt kỳ…' : 'Xác nhận chốt quyết toán'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Advance Payment Modal */}
      <Modal
        open={payTarget !== null}
        onClose={() => setPayTarget(null)}
        title={`Chi tạm ứng cho ${payTarget?.full_name ?? ''}`}
        description={`Tối đa không vượt quá lương tích lũy đến ngày 15 (${formatVND(payTarget?.accrued)}).`}
      >
        <form onSubmit={confirmAdvancePayment} aria-busy={busy} className="space-y-4">
          <Field
            label="Số tiền thực chi tạm ứng (₫)"
            type="number"
            required
            min={0}
            max={payTarget?.accrued}
            step={1000}
            value={payAmount}
            onChange={(e) => setPayAmount(e.target.value)}
          />
          {payError ? <ErrorNotice message={payError} /> : null}
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button className="secondary" onClick={() => setPayTarget(null)}>
              Hủy
            </Button>
            <Button type="submit">{busy ? 'Đang ghi nhận…' : 'Lưu chi tạm ứng'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
