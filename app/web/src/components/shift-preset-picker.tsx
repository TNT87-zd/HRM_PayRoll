import { Check, Clock } from 'lucide-react';
import { SHIFT_PRESETS, type ShiftPresetKey } from '@/lib/constants';
import { cn } from '@/lib/utils';

export function ShiftPresetPicker({
  value,
  onChange,
  label = 'Khung ca chuẩn',
  required = false,
  className,
}: {
  value: ShiftPresetKey;
  onChange: (next: ShiftPresetKey) => void;
  label?: string;
  required?: boolean;
  name?: string;
  className?: string;
}) {
  return (
    <fieldset className={cn('space-y-2', className)}>
      <legend className="text-sm leading-none font-medium text-foreground">
        {label}
        {required ? (
          <span className="ml-1 text-destructive" aria-hidden="true">
            *
          </span>
        ) : null}
      </legend>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {SHIFT_PRESETS.map((preset) => {
          const selected = value === preset.code;
          return (
            <button
              key={preset.code}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(preset.code)}
              className={cn(
                'flex min-h-14 cursor-pointer flex-col justify-between rounded-xl border px-3 py-2.5 text-left transition-all select-none active:scale-[0.98]',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                selected
                  ? 'border-primary bg-accent/85 text-accent-foreground shadow-xs ring-1 ring-primary/30'
                  : 'border-border bg-card text-foreground hover:border-primary/40 hover:bg-muted/55',
              )}
            >
              <span className="flex w-full items-center justify-between gap-1.5">
                <span className="text-xs font-semibold">{preset.shortName}</span>
                {selected ? (
                  <span
                    aria-hidden="true"
                    className="grid size-4 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
                  >
                    <Check className="size-2.5 stroke-[2.75]" />
                  </span>
                ) : (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
                    {preset.hours}h
                  </span>
                )}
              </span>
              <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground tabular-nums">
                <Clock className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                {preset.timeRange}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
