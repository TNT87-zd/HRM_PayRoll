import {
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { Button as ShadcnButton, type buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/form-controls';
import { cn } from '@/lib/utils';
import type { VariantProps } from 'class-variance-authority';

type LegacyVariantProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants>;

export function Button({ className = '', variant, size = 'lg', type = 'button', ...props }: LegacyVariantProps) {
  let resolvedVariant = variant;
  let cleanedClass = className;
  if (!resolvedVariant) {
    if (/\bsecondary\b/.test(className)) {
      resolvedVariant = 'outline';
      cleanedClass = className.replace(/\bsecondary\b/g, '').trim();
    } else if (/\bdanger\b/.test(className)) {
      resolvedVariant = 'destructive';
      cleanedClass = className.replace(/\bdanger\b/g, '').trim();
    } else if (/\btext-button\b/.test(className)) {
      resolvedVariant = 'link';
      cleanedClass = cn('h-auto px-0 py-1', className.replace(/\btext-button\b/g, '').trim());
    }
  }
  return (
    <ShadcnButton
      type={type}
      variant={resolvedVariant ?? 'default'}
      size={size}
      className={cleanedClass}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  id,
  className,
  required,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  error?: string;
}) {
  const generated = useId();
  const fieldId = id || generated;
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={fieldId}>{label}</Label>
      <Input
        id={fieldId}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${fieldId}-help` : undefined}
        {...props}
      />
      {error || hint ? (
        <p
          id={`${fieldId}-help`}
          className={cn('text-xs', error ? 'font-medium text-destructive' : 'text-muted-foreground')}
        >
          {error || hint}
        </p>
      ) : null}
    </div>
  );
}

export function ErrorNotice({
  message,
  retry,
  className,
}: {
  message: string;
  retry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'my-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p className="min-w-0 font-medium">{message}</p>
      </div>
      {retry ? (
        <ShadcnButton type="button" variant="outline" size="sm" onClick={retry}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Thử lại
        </ShadcnButton>
      ) : null}
    </div>
  );
}

export function StatusNotice({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        'my-3 flex items-start gap-2.5 rounded-2xl border border-success/25 bg-success/12 px-4 py-3 text-sm font-medium text-[oklch(0.38_0.12_152)]',
        className,
      )}
    >
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0">{children}</p>
    </div>
  );
}

export function Loading({ children = 'Đang tải dữ liệu…' }: { children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 rounded-2xl border bg-card px-5 py-6 text-sm text-muted-foreground">
      <span
        aria-hidden="true"
        className="size-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary"
      />
      <span>{children}</span>
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed bg-card px-6 py-10 text-center">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      {children ? <div className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function PageHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1
          tabIndex={-1}
          className="text-2xl font-semibold tracking-tight text-balance outline-none sm:text-[28px]"
        >
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-2xl text-sm text-pretty text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function DataTable({
  caption,
  headings,
  children,
  footer,
}: {
  caption: string;
  headings: string[];
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border bg-card">
      <div className="w-full overflow-x-auto" role="region" aria-label={caption} tabIndex={0}>
        <table className="w-full border-collapse text-left text-sm">
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr className="border-b bg-muted/45 text-xs text-muted-foreground">
              {headings.map((h) => (
                <th scope="col" key={h} className="px-4 py-3 font-semibold whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">{children}</tbody>
        </table>
      </div>
      {footer ? <div className="border-t px-4 py-3 text-xs text-muted-foreground">{footer}</div> : null}
    </div>
  );
}
