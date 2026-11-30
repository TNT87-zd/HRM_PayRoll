import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { ATTENDANCE_STATUS_VN } from '@/lib/constants';

export type PillTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const TONES: Record<PillTone, string> = {
  success: 'bg-success/12 text-[oklch(0.43_0.14_152)]',
  warning: 'bg-warning/20 text-[oklch(0.45_0.11_65)]',
  danger: 'bg-destructive/10 text-destructive',
  info: 'bg-info/12 text-[oklch(0.42_0.12_235)]',
  neutral: 'bg-muted text-muted-foreground',
};

export function Pill({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: PillTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        TONES[tone],
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {children}
    </span>
  );
}

export function AttendanceStatusPill({
  status,
  lateMinutes = 0,
}: {
  status: string;
  lateMinutes?: number;
}) {
  if (status === 'present' && lateMinutes > 0) {
    return <Pill tone="warning">Đi trễ ({lateMinutes}p)</Pill>;
  }
  const entry = ATTENDANCE_STATUS_VN[status] ?? { label: status, tone: 'neutral' as const };
  return <Pill tone={entry.tone}>{entry.label}</Pill>;
}

export function EmployeeStatusPill({ status }: { status?: string | boolean }) {
  const active = status === true || status === 'active';
  return active ? (
    <Pill tone="success">Đang làm việc</Pill>
  ) : (
    <Pill tone="neutral">Ngừng hoạt động</Pill>
  );
}

export function FaceStatusPill({
  hasFace,
  faceStatus,
}: {
  hasFace?: boolean;
  faceStatus?: string;
}) {
  if (hasFace || faceStatus === 'registered' || faceStatus === 'legacy') {
    return <Pill tone="success">Đã đăng ký khuôn mặt</Pill>;
  }
  return <Pill tone="warning">Chưa đăng ký</Pill>;
}

export function WorkflowStatusPill({ status }: { status: string }) {
  const map: Record<string, { tone: PillTone; label: string }> = {
    pending: { tone: 'warning', label: 'Chờ duyệt' },
    approved: { tone: 'success', label: 'Đã duyệt' },
    rejected: { tone: 'danger', label: 'Từ chối' },
    draft: { tone: 'warning', label: 'Bản nháp' },
    finalized: { tone: 'success', label: 'Đã chốt kỳ' },
    sent: { tone: 'success', label: 'Đã gửi' },
    failed: { tone: 'danger', label: 'Gửi lỗi' },
    awaiting_configuration: { tone: 'info', label: 'Chờ gửi Zalo' },
  };
  const item = map[status] ?? { tone: 'neutral' as const, label: status };
  return <Pill tone={item.tone}>{item.label}</Pill>;
}
