import { formatContractType } from '@/lib/constants';
import { formatVND } from '@/lib/format';
import { cn } from '@/lib/utils';

export type PayrollSlipData = {
  employee_id?: string;
  full_name?: string;
  contract_type?: string;
  period?: string;
  paid_days?: number;
  worked_days?: number;
  regular_paid_hours?: number;
  ot_hours?: number;
  hourly_rate?: number;
  base_pay?: number;
  ot_pay?: number;
  night_extra_pay?: number;
  meal_allowance?: number;
  fixed_allowance?: number;
  allowance?: number;
  attendance_bonus?: number;
  bonus?: number;
  gross: number;
  insurance: number;
  employee_bhxh?: number;
  employee_bhyt?: number;
  employee_bhtn?: number;
  tax: number;
  tax_method?: string;
  other_deduction?: number;
  net: number;
  advance_paid?: number;
  balance_due?: number;
};

export type PayrollIncomePreview = Pick<PayrollSlipData,
  'base_pay' | 'ot_pay' | 'night_extra_pay' | 'allowance' | 'bonus'>;

function Line({
  label,
  value,
  negative,
  muted,
  signed,
}: {
  label: string;
  value: number | null | undefined;
  negative?: boolean;
  muted?: boolean;
  signed?: boolean;
}) {
  const amount = value ?? 0;
  if (amount === 0 && muted) return null;
  return (
    <div className="flex items-center justify-between gap-4 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('font-medium tabular-nums', negative && amount > 0 && 'text-destructive')}>
        {negative && amount > 0 ? '− ' : ''}
        {signed && amount > 0 ? '+' : ''}{formatVND(value)}
      </dd>
    </div>
  );
}

const TAX_METHOD_VN: Record<string, string> = {
  pt_no_withholding: 'Theo chính sách PT',
  progressive_2026: 'Biểu lũy tiến 2026',
  verified_commitment: 'Cam kết miễn khấu trừ',
  withholding_10pct_per_payment: 'Khấu trừ 10%',
};

export function PayrollComparisonCard({
  employeeName, contractType, month, paidHours, workedDays, hourlyRate, basePay,
  expected, gross, delta, scheduledHours, contractSalary, income, pendingShifts, reason,
  net, insurance, tax, otherDeduction, advance, balance, finalized,
}: {
  employeeName: string;
  contractType: string;
  month: string;
  paidHours?: number | null;
  workedDays?: number | null;
  hourlyRate?: number | null;
  basePay?: number | null;
  expected: number | null;
  gross: number | null;
  delta: number | null;
  scheduledHours?: number;
  contractSalary?: number | null;
  income?: PayrollIncomePreview | null;
  pendingShifts?: number | null;
  reason?: string;
  net: number | null;
  insurance?: number | null;
  tax?: number | null;
  otherDeduction?: number | null;
  advance: number;
  balance: number | null;
  finalized: boolean;
}) {
  const baseDelta = basePay == null || expected == null ? null : basePay - expected;
  return (
    <section aria-label="Chi tiết đối chiếu lương" className="overflow-hidden rounded-2xl border bg-card">
      <div className="space-y-1.5 bg-primary p-5 text-primary-foreground">
        <h3 className="text-sm opacity-85">Chi tiết đối chiếu · Kỳ {month}</h3>
        <p className="text-xl font-semibold">{employeeName}</p>
        <p className="text-sm opacity-85">{formatContractType(contractType)} · {finalized ? 'Đã chốt kỳ' : 'Tạm tính theo công'}</p>
      </div>
      <div className="space-y-4 p-5">
        <dl className="divide-y">
          {contractType === 'PT' && scheduledHours != null ? (
            <div className="flex justify-between gap-4 py-2 text-sm">
              <dt className="text-muted-foreground">Giờ theo lịch</dt>
              <dd>{scheduledHours.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ</dd>
            </div>
          ) : null}
          {contractSalary != null ? <Line label="Lương hợp đồng cả kỳ" value={contractSalary} /> : null}
          {workedDays != null ? (
            <div className="flex justify-between gap-4 py-2 text-sm">
              <dt className="text-muted-foreground">Ngày làm đã ghi nhận</dt><dd>{workedDays} ngày</dd>
            </div>
          ) : null}
          {paidHours != null ? (
            <div className="flex justify-between gap-4 py-2 text-sm">
              <dt className="text-muted-foreground">Giờ hưởng lương</dt>
              <dd>{paidHours.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ</dd>
            </div>
          ) : null}
          {hourlyRate != null ? <Line label="Đơn giá giờ" value={hourlyRate} /> : null}
          <Line label="Gross dự kiến" value={expected} />
          <Line label="Lương cơ bản theo công" value={basePay} />
          <Line label="Chênh lệch lương cơ bản theo giờ / công" value={baseDelta} signed />
          {income ? (
            <>
              <Line label="Tăng ca được duyệt" value={income.ot_pay} muted />
              <Line label="Phụ trội giờ đêm" value={income.night_extra_pay} muted />
              <Line label="Phụ cấp" value={income.allowance} muted />
              <Line label="Thưởng" value={income.bonus} muted />
            </>
          ) : null}
          <div className="flex justify-between gap-4 py-2 text-sm font-semibold">
            <dt>Gross theo công</dt><dd className="tabular-nums">{formatVND(gross)}</dd>
          </div>
          <Line label="Chênh lệch Gross" value={delta} signed />
        </dl>
        <div className="rounded-xl bg-muted/55 p-3 text-sm">
          <p className="font-semibold">Từ Gross đến thực lĩnh</p>
          <dl className="divide-y">
            <Line label="Bảo hiểm NLĐ" value={insurance} negative muted />
            <Line label="Thuế TNCN" value={tax} negative muted />
            <Line label="Khấu trừ khác" value={otherDeduction} negative muted />
            <Line label="Thực lĩnh (Net)" value={net} />
            <Line label="Đã chi tạm ứng" value={advance} negative muted />
            <Line label="Còn phải trả" value={balance} />
          </dl>
          {reason ? <p className="mt-1 text-muted-foreground">{reason}</p> : null}
          {pendingShifts ? <p className="mt-1">{pendingShifts} ca chờ đối soát.</p> : null}
        </div>
      </div>
    </section>
  );
}

export function PayslipCard({
  slip,
  month,
  status = 'draft',
}: {
  slip: PayrollSlipData;
  month: string;
  status?: 'draft' | 'finalized' | string;
}) {
  const manualAllowance = Math.max(
    0,
    (slip.allowance ?? 0) - (slip.meal_allowance ?? 0) - (slip.fixed_allowance ?? 0),
  );
  const manualBonus = Math.max(0, (slip.bonus ?? 0) - (slip.attendance_bonus ?? 0));

  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="bg-primary p-5 text-primary-foreground">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm opacity-85">Thực lĩnh (Net) · Kỳ {month}</p>
            <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">
              {formatVND(slip.net)}
            </p>
          </div>
          <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium">
            {status === 'finalized' ? 'Đã chốt kỳ' : 'Bản nháp'}
          </span>
        </div>
        <p className="mt-3 text-sm opacity-85">
          {slip.full_name ?? 'Nhân viên'}
          {slip.contract_type ? ` · ${formatContractType(slip.contract_type)}` : ''}
          {typeof slip.worked_days === 'number'
            ? ` · ${slip.worked_days} ngày đi làm (${(slip.regular_paid_hours ?? 0).toFixed(1)}h)`
            : ''}
        </p>
      </div>

      <div className="p-5">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Thu nhập (Chính sách CAFE_2026_V2)
        </h3>
        <dl className="mt-1 divide-y">
          {slip.base_pay !== undefined ? (
            <Line
              label={`Lương giờ công chuẩn${slip.paid_days !== undefined ? ` (${slip.paid_days.toFixed(1)} công)` : ''}`}
              value={slip.base_pay}
            />
          ) : null}
          <Line
            label={`Tăng ca được duyệt${slip.ot_hours ? ` (${slip.ot_hours.toFixed(1)}h)` : ''}`}
            value={slip.ot_pay}
            muted
          />
          <Line label="Phụ cấp làm đêm" value={slip.night_extra_pay} muted />
          <Line label="Phụ cấp ăn ca" value={slip.meal_allowance} muted />
          <Line label="Phụ cấp cố định theo HĐ" value={slip.fixed_allowance} muted />
          <Line label="Phụ cấp điều chỉnh khác" value={manualAllowance} muted />
          <Line label="Thưởng chuyên cần" value={slip.attendance_bonus} muted />
          <Line label="Thưởng bổ sung" value={manualBonus} muted />
        </dl>
        <div className="flex items-center justify-between border-t py-2.5 text-sm font-semibold">
          <span>Tổng thu nhập (Gross)</span>
          <span className="tabular-nums">{formatVND(slip.gross)}</span>
        </div>

        <h3 className="mt-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Khấu trừ & Nghĩa vụ
        </h3>
        <dl className="mt-1 divide-y">
          <Line
            label={
              slip.employee_bhxh !== undefined
                ? `Bảo hiểm NLĐ (BHXH ${formatVND(slip.employee_bhxh)} · BHYT ${formatVND(slip.employee_bhyt)} · BHTN ${formatVND(slip.employee_bhtn)})`
                : 'Bảo hiểm bắt buộc (BHXH · BHYT · BHTN)'
            }
            value={slip.insurance}
            negative
          />
          <Line
            label={`Thuế TNCN${slip.tax_method ? ` (${TAX_METHOD_VN[slip.tax_method] ?? slip.tax_method})` : ''}`}
            value={slip.tax}
            negative
          />
          <Line label="Khấu trừ khác" value={slip.other_deduction} negative muted />
          <Line label="Đã chi tạm ứng kỳ này" value={slip.advance_paid} negative muted />
        </dl>

        {typeof slip.balance_due === 'number' ? (
          <div className="mt-2 flex items-center justify-between rounded-xl bg-accent/60 px-3.5 py-2.5 text-sm font-semibold text-accent-foreground">
            <span>Còn phải thanh toán cuối kỳ</span>
            <span className="tabular-nums">{formatVND(slip.balance_due)}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
