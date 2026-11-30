import { cn } from '@/lib/utils';

export function LogoMark({
  className,
  decorative = true,
}: {
  className?: string;
  decorative?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Logo Cà phê 5TN'}
      className={cn('size-9 shrink-0', className)}
    >
      <rect width="48" height="48" rx="13" className="fill-primary" />
      <rect
        x="1.5"
        y="1.5"
        width="45"
        height="45"
        rx="11.5"
        fill="none"
        className="stroke-primary-foreground/12"
        strokeWidth="1"
      />

      {/* Ba làn khói cà phê bốc lên */}
      <g
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        className="stroke-[oklch(0.92_0.04_78)]"
      >
        <path
          className="steam-rise"
          style={{ animation: 'steam-rise 2.6s ease-in-out infinite' }}
          d="M17.5 18c-1.5-2.1 1.6-3.4 0-5.8"
        />
        <path
          className="steam-rise"
          style={{ animation: 'steam-rise 2.6s ease-in-out 0.8s infinite' }}
          d="M23 17c-1.7-2.4 1.8-3.8 0-6.8"
        />
        <path
          className="steam-rise"
          style={{ animation: 'steam-rise 2.6s ease-in-out 1.6s infinite' }}
          d="M28.5 18c-1.5-2.1 1.6-3.4 0-5.8"
        />
      </g>

      {/* Quai tách cà phê */}
      <path
        d="M31.2 23.8h2.1a3.4 3.4 0 0 1 0 6.8h-2.8"
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-[oklch(0.96_0.025_80)]"
      />

      {/* Thân tách sứ */}
      <path
        d="M13.5 21.5h19v4.8a9.5 9.5 0 0 1-19 0v-4.8z"
        className="fill-[oklch(0.96_0.025_80)]"
      />

      {/* Lớp crema cà phê trên miệng tách */}
      <ellipse cx="23" cy="21.8" rx="7.6" ry="1.7" className="fill-[oklch(0.52_0.1_55)]" />

      {/* Đĩa lót tách */}
      <path
        d="M11.5 38.2c3.8 1.6 19.2 1.6 23 0"
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        className="stroke-[oklch(0.92_0.035_78)]"
      />
    </svg>
  );
}

export function Logo({
  className,
  markClassName,
  subtitle = 'Nhân sự & tiền lương',
  collapsed = false,
}: {
  className?: string;
  markClassName?: string;
  subtitle?: string;
  collapsed?: boolean;
}) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <LogoMark className={markClassName} />
      <span
        className={cn(
          'flex min-w-0 flex-col leading-tight transition-opacity duration-200',
          collapsed ? 'visually-hidden opacity-0' : 'opacity-100',
        )}
      >
        <span className="truncate text-[15px] font-semibold tracking-tight text-foreground">
          Cà phê 5TN
        </span>
        {subtitle ? (
          <span className="truncate text-xs text-muted-foreground">{subtitle}</span>
        ) : null}
      </span>
    </span>
  );
}
