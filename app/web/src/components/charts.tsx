import { cn } from '@/lib/utils';

export type DailyBarDatum = {
  label: string;
  present: number;
  late: number;
  absent?: number;
};

export function DailyAttendanceBars({ data }: { data: DailyBarDatum[] }) {
  if (!data.length) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        Chưa có dữ liệu chấm công theo ngày.
      </p>
    );
  }
  const slice = data.slice(-10);
  const max = Math.max(1, ...slice.map((d) => Math.max(d.present, d.late) + (d.absent ?? 0)));

  return (
    <div>
      <div
        className="flex h-52 items-end gap-2 sm:gap-3"
        role="img"
        aria-label="Biểu đồ chuyên cần theo ngày"
      >
        {slice.map((d) => {
          const onTime = Math.max(0, d.present - d.late);
          const absent = d.absent ?? 0;
          const total = onTime + d.late + absent;
          const pct = Math.max(8, (total / max) * 84);
          return (
            <div key={d.label} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-1.5">
              <span className="truncate text-center text-[11px] font-medium tabular-nums text-muted-foreground">
                {d.present}
              </span>
              <div
                className="flex flex-col-reverse overflow-hidden rounded-lg bg-muted/40"
                style={{ height: `${pct}%` }}
              >
                {onTime > 0 ? <div className="bg-success" style={{ flex: onTime }} /> : null}
                {d.late > 0 ? <div className="bg-warning" style={{ flex: d.late }} /> : null}
                {absent > 0 ? <div className="bg-destructive/80" style={{ flex: absent }} /> : null}
              </div>
              <span className="truncate text-center text-[11px] tabular-nums text-muted-foreground">
                {d.label}
              </span>
            </div>
          );
        })}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-success" aria-hidden="true" /> Đúng giờ
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-warning" aria-hidden="true" /> Đi trễ
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-destructive/80" aria-hidden="true" /> Vắng mặt
        </li>
      </ul>
    </div>
  );
}

export function HorizontalRankBars({
  labels,
  values,
  unit = '',
  tone = 'primary',
}: {
  labels: string[];
  values: number[];
  unit?: string;
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'info';
}) {
  if (!labels.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Chưa có dữ liệu.</p>;
  }
  const max = Math.max(1, ...values);
  const colors = {
    primary: 'bg-primary',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-destructive',
    info: 'bg-info',
  };
  return (
    <ul className="space-y-3">
      {labels.map((label, idx) => {
        const val = values[idx] ?? 0;
        const pct = Math.max(4, Math.min(100, (val / max) * 100));
        return (
          <li key={`${label}-${idx}`} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
              <span className="truncate font-medium">{label}</span>
              <span className="shrink-0 font-semibold tabular-nums text-muted-foreground">
                {val}
                {unit}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn('h-full rounded-full transition-all', colors[tone])}
                style={{ width: `${pct}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ScoreBar({
  value,
  tone = 'primary',
}: {
  value: number;
  tone?: 'primary' | 'success' | 'warning' | 'danger';
}) {
  const colors = {
    primary: 'bg-primary',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-destructive',
  };
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className={cn('h-full rounded-full', colors[tone])} style={{ width: `${clamped}%` }} />
    </div>
  );
}
