import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calculator,
  Coins,
  Download,
  FileCheck2,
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
import { PayslipCard, type PayrollSlipData } from '@/components/payslip-card';
import { Pill, WorkflowStatusPill } from '@/components/status-pill';
import { buttonVariants } from '@/components/ui/button';
import { formatContractType } from '@/lib/constants';
import { currentMonthVN, formatDateTimeVN, formatVND } from '@/lib/format';
import { cn } from '@/lib/utils';

type PayrollRow = PayrollSlipData & {
  employee_id: string;
  full_name: string;
  contract_type: 'FT' | 'PT';
  employer_total_cost?: number;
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

type PlanningResponse = {
  estimates: {
    employee_id: string;
    full_name: string;
    contract_type: string;
    estimated_gross?: number;
    estimated_net?: number;
  }[];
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

export function PayrollPage() {
  const [month, setMonth] = useState(() => currentMonthVN());
  const [tab, setTab] = useState<'sheet' | 'advance' | 'history'>('sheet');

  const [snapshot, setSnapshot] = useState<PayrollSnapshot | null>(null);
  const [planning, setPlanning] = useState<PlanningResponse | null>(null);
  const [history, setHistory] = useState<RunHistoryItem[]>([]);
  const [selectedEmpId, setSelectedEmpId] = useState('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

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
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const [planData, histData, payrollData] = await Promise.all([
          requestJSON<PlanningResponse>(
            `/api/hrm/payroll/${encodeURIComponent(month)}/planning`,
            { signal },
          ),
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
        setPlanning(planData);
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
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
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

  const rows = snapshot?.rows ?? [];
  const totalNet = rows.reduce((s, r) => s + r.net, 0);
  const totalGross = rows.reduce((s, r) => s + r.gross, 0);
  const totalEmployerCost = rows.reduce(
    (s, r) => s + (r.employer_total_cost ?? r.gross),
    0,
  );
  const selectedRow = rows.find((r) => r.employee_id === selectedEmpId) ?? rows[0] ?? null;
  const errorEntries = Object.entries(snapshot?.errors ?? {});
  const isFinalized = snapshot?.status === 'finalized';

  const currentAdj = adjustments[adjEmpId] ?? {
    allowance: 0,
    bonus: 0,
    other_deduction: 0,
  };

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
                  const defaultEmp = planning?.estimates[0]?.employee_id ?? '';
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

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Tổng thực lĩnh (Net)"
          value={snapshot ? formatVND(totalNet) : '—'}
          hint={`${rows.length} phiếu lương trong kỳ`}
          icon={Wallet}
          tone="primary"
        />
        <StatCard
          label="Tổng thu nhập (Gross)"
          value={snapshot ? formatVND(totalGross) : '—'}
          hint="Bao gồm OT, ăn ca & chuyên cần"
          icon={Banknote}
          tone="info"
        />
        <StatCard
          label="Tổng chi phí đơn vị"
          value={snapshot ? formatVND(totalEmployerCost) : '—'}
          hint="Gross + BHXH/BHYT/BHTN doanh nghiệp"
          icon={Coins}
          tone="warning"
        />
        <StatCard
          label="Trạng thái kỳ lương"
          value={
            snapshot
              ? snapshot.status === 'finalized'
                ? 'Đã chốt kỳ'
                : 'Bản nháp'
              : 'Chưa tính'
          }
          hint={snapshot?.policy ?? 'CAFE_2026_V2'}
          icon={FileCheck2}
          tone={isFinalized ? 'success' : 'primary'}
        />
      </div>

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
              title="Cảnh báo hồ sơ chưa tính được lương"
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
                        {planning?.estimates.find((e) => e.employee_id === eid)?.full_name ??
                          'Nhân viên'}
                        :
                      </strong>{' '}
                      {errText}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {!snapshot || rows.length === 0 ? (
            <EmptyState
              title={`Chưa có bảng lương được tính cho kỳ ${month}`}
              action={
                <Button
                  onClick={() => {
                    setAdjEmpId(planning?.estimates[0]?.employee_id ?? '');
                    setCalcOpen(true);
                  }}
                >
                  <Calculator className="size-4" aria-hidden="true" />
                  Chạy tính lương kỳ {month}
                </Button>
              }
            >
              <p>
                Bấm Chạy tính lương để tổng hợp toàn bộ ca đã kết thúc, phụ cấp ăn ca, thưởng chuyên
                cần, bảo hiểm và thuế TNCN 2026.
              </p>
            </EmptyState>
          ) : (
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="overflow-hidden rounded-2xl border bg-card lg:col-span-7">
                <div
                  className="w-full overflow-x-auto"
                  role="region"
                  aria-label={`Bảng lương kỳ ${month}`}
                  tabIndex={0}
                >
                  <table className="w-full min-w-[560px] border-collapse text-left text-sm">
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
                          Gross
                        </th>
                        <th scope="col" className="px-3 py-3 text-right font-semibold">
                          Thực lĩnh (Net)
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Trạng thái
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {rows.map((r) => {
                        const active = selectedRow?.employee_id === r.employee_id;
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
                                    {formatContractType(r.contract_type)}
                                  </span>
                                </span>
                              </button>
                            </td>
                            <td className="px-3 py-3 text-right text-xs tabular-nums">
                              <span className="block font-medium">
                                {r.worked_days ?? 0} ngày
                              </span>
                              <span className="text-muted-foreground">
                                {(r.regular_paid_hours ?? 0).toFixed(1)}h
                              </span>
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                              {formatVND(r.gross)}
                            </td>
                            <td className="px-3 py-3 text-right font-semibold tabular-nums">
                              {formatVND(r.net)}
                            </td>
                            <td className="px-4 py-3">
                              <WorkflowStatusPill status={snapshot.status} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="lg:col-span-5">
                {selectedRow ? (
                  <div className="lg:sticky lg:top-6">
                    <PayslipCard slip={selectedRow} month={month} status={snapshot.status} />
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      ) : tab === 'advance' ? (
        <Card
          title="Dự toán chi phí & Tạm ứng lương giữa kỳ (từ ngày 15)"
          description="Tính lương tích lũy thực tế đến hết ngày 15 của kỳ và ghi nhận số tiền đã tạm ứng cho nhân viên."
        >
          {!planning?.estimates.length ? (
            <EmptyState title="Chưa có danh sách nhân viên trong kỳ">
              <p>Thêm hồ sơ nhân sự đang làm việc để lập dự toán và tính tạm ứng.</p>
            </EmptyState>
          ) : (
            <DataTable
              caption="Bảng dự toán và tạm ứng lương"
              headings={[
                'Nhân viên',
                'Lương tích lũy đến 15',
                'Mức đề xuất tạm ứng',
                'Đã chi tạm ứng',
                'Thao tác',
              ]}
            >
              {planning.estimates.map((est) => {
                const adv = planning.advances[est.employee_id];
                return (
                  <tr key={est.employee_id} className="hover:bg-muted/35">
                    <td className="px-4 py-3">
                      <strong className="block font-medium">{est.full_name}</strong>
                      <small className="text-xs text-muted-foreground">
                        {formatContractType(est.contract_type)}
                      </small>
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
                      ? (planning?.estimates.find(
                          (e) => e.employee_id === item.selected_employee_id,
                        )?.full_name ?? 'Cá nhân')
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

            {planning?.estimates.length ? (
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
                    {planning.estimates.map((e) => (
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
