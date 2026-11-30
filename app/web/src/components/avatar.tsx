import { cn } from '@/lib/utils';
import { initials } from '@/lib/format';

const TINTS = [
  'bg-primary/12 text-primary',
  'bg-success/15 text-[oklch(0.45_0.14_152)]',
  'bg-warning/20 text-[oklch(0.45_0.11_65)]',
  'bg-info/15 text-[oklch(0.42_0.12_235)]',
  'bg-destructive/12 text-destructive',
];

function hash(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

const SIZES = {
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-14 text-lg',
  xl: 'size-20 text-2xl',
};

export function Avatar({
  name,
  size = 'md',
  className,
}: {
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-grid shrink-0 place-items-center rounded-full font-semibold',
        TINTS[hash(name) % TINTS.length],
        SIZES[size],
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
