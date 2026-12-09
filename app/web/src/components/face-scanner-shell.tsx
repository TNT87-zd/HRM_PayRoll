import type { ReactNode, RefObject } from 'react';
import { Camera, CameraOff, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';

const TICKS = 72;
const SIZE = 320;
const CENTER = SIZE / 2;

function FaceGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" fill="none" className={className} aria-hidden="true">
      <g stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 32V22a12 12 0 0 1 12-12h10" />
        <path d="M68 10h10a12 12 0 0 1 12 12v10" />
        <path d="M90 68v10a12 12 0 0 1-12 12H68" />
        <path d="M32 90H22a12 12 0 0 1-12-12V68" />
        <path d="M36 38v8" />
        <path d="M64 38v8" />
        <path d="M50 38v14q0 4-4 4" />
        <path d="M36 66q14 10 28 0" />
      </g>
    </svg>
  );
}

function CheckMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" fill="none" className={className} aria-hidden="true">
      <circle cx="50" cy="50" r="44" stroke="currentColor" strokeWidth="4.5" opacity="0.35" />
      <path
        d="M30 52l15 15 27-32"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{
          strokeDasharray: 80,
          strokeDashoffset: 80,
          animation: 'face-check 0.55s 0.15s cubic-bezier(0.65, 0, 0.35, 1) forwards',
        }}
      />
    </svg>
  );
}

export function FaceScannerShell({
  videoRef,
  overlayRef,
  cameraOn,
  scanning,
  success,
  rejected = false,
  fillLight = false,
  progress = 0,
  title,
  subtitle,
  note,
  alertBanner,
  headerLeft,
  footer,
  className,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  overlayRef?: RefObject<HTMLCanvasElement | null>;
  cameraOn: boolean;
  scanning: boolean;
  success: boolean;
  rejected?: boolean;
  fillLight?: boolean;
  progress?: number;
  title: string;
  subtitle?: string;
  note?: string | null;
  alertBanner?: ReactNode;
  headerLeft?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(1, progress));
  const percent = Math.round(clamped * 100);
  const litTicks = success ? TICKS : Math.floor(clamped * TICKS);
  const ringColor = success
    ? '#30d158'
    : rejected
      ? '#ff453a'
      : fillLight
        ? '#1c1917'
        : '#ffffff';

  return (
    <div
      className={cn(
        'relative isolate flex flex-col items-center overflow-hidden rounded-3xl px-5 pt-5 pb-7 transition-colors duration-300',
        fillLight
          ? 'bg-[#fffcf2] text-[#171717] ring-8 ring-white shadow-[0_0_90px_24px_rgba(255,250,235,0.65)]'
          : 'bg-[#0b0b0f] text-white',
        className,
      )}
    >
      {!fillLight ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80 bg-[radial-gradient(60%_60%_at_50%_0%,oklch(0.5_0.09_55/0.35),transparent)]"
        />
      ) : null}

      <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <div>{headerLeft}</div>
        <div className="flex flex-wrap items-center gap-2">
          {fillLight ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-950">
              <Sun className="size-3.5 text-amber-600" aria-hidden="true" />
              Đèn bù sáng màn hình
            </span>
          ) : null}
          <span
            className={cn(
              'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs',
              fillLight ? 'bg-black/10 text-black/80' : 'bg-white/10 text-white/80',
            )}
          >
            {cameraOn ? (
              <>
                <Camera className="size-3.5 text-[#22a947]" aria-hidden="true" /> Camera đang bật
              </>
            ) : (
              <>
                <CameraOff className="size-3.5" aria-hidden="true" /> Camera tắt
              </>
            )}
          </span>
        </div>
      </div>

      {alertBanner ? <div className="mt-3 w-full max-w-[440px]">{alertBanner}</div> : null}

      <div
        className={cn(
          'relative mt-5 w-full max-w-[320px] rounded-full transition-shadow duration-300 sm:mt-6',
          fillLight && 'shadow-[0_0_0_24px_#ffffff,0_0_70px_36px_rgba(255,248,225,0.95)]',
        )}
        style={{ aspectRatio: '1 / 1' }}
      >
        <progress
          value={percent}
          max={100}
          aria-label="Tiến độ xác thực khuôn mặt"
          aria-valuetext={`${percent}%`}
          className="sr-only"
        />
        <div
          className={cn(
            'absolute inset-[11%] overflow-hidden rounded-full bg-[#15151c]',
            fillLight ? 'ring-4 ring-amber-400/70' : 'ring-1 ring-white/15',
          )}
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            aria-label="Hình ảnh trực tiếp từ camera"
            className={cn(
              'absolute inset-0 size-full -scale-x-100 object-cover transition-opacity duration-300',
              cameraOn ? 'opacity-100' : 'opacity-0',
            )}
          />
          {overlayRef ? (
            <canvas
              ref={overlayRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full -scale-x-100"
            />
          ) : null}

          {!cameraOn ? (
            <svg
              viewBox="0 0 200 200"
              className="absolute inset-0 size-full text-white/[0.07]"
              aria-hidden="true"
            >
              <ellipse cx="100" cy="82" rx="38" ry="46" fill="currentColor" />
              <path d="M24 200c4-44 34-64 76-64s72 20 76 64z" fill="currentColor" />
            </svg>
          ) : null}

          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-0 bg-black/15 transition-opacity duration-300',
              success || fillLight ? 'opacity-0' : 'opacity-100',
            )}
          />

          {scanning ? (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-65 [mask-image:radial-gradient(circle_at_50%_45%,black_30%,transparent_72%)]"
                style={{
                  backgroundImage:
                    'radial-gradient(circle, rgba(255,255,255,0.75) 1px, transparent 1.6px)',
                  backgroundSize: '13px 13px',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 h-1/2 motion-reduce:hidden"
                style={{
                  animation: 'face-sweep 1.6s ease-in-out infinite alternate',
                  top: '25%',
                  background:
                    'linear-gradient(to bottom, transparent, rgba(255,255,255,0.28), transparent)',
                }}
              />
            </>
          ) : null}

          {success ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center bg-[#30d158]/15 backdrop-blur-[2px]">
              <CheckMark className="size-24 text-[#30d158]" />
            </div>
          ) : !cameraOn ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <FaceGlyph className="size-24 text-white opacity-80" />
            </div>
          ) : null}
        </div>

        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="pointer-events-none absolute inset-0 size-full"
          aria-hidden="true"
        >
          {Array.from({ length: TICKS }, (_, i) => {
            const lit = i < litTicks;
            const inactiveStroke = fillLight ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.2)';
            return (
              <line
                key={i}
                x1={CENTER}
                y1={6}
                x2={CENTER}
                y2={success ? 22 : lit ? 24 : 20}
                transform={`rotate(${(i * 360) / TICKS} ${CENTER} ${CENTER})`}
                stroke={rejected ? '#ff453a' : lit || success ? ringColor : inactiveStroke}
                strokeWidth={lit ? 3.4 : 2.6}
                strokeLinecap="round"
                style={{
                  transition: 'stroke 0.25s, stroke-width 0.2s',
                }}
              />
            );
          })}
        </svg>

        {success ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[3%] rounded-full border-2 border-[#30d158]"
            style={{ animation: 'face-ring-pop 0.9s ease-out forwards' }}
          />
        ) : null}
      </div>

      <div className="mt-5 min-h-[76px] text-center" aria-live="polite">
        <h2 className="text-lg font-semibold tracking-tight text-balance sm:text-xl">{title}</h2>
        {subtitle ? (
          <p
            className={cn(
              'mx-auto mt-1 max-w-sm text-sm text-pretty',
              fillLight ? 'text-neutral-700' : 'text-white/70',
            )}
          >
            {subtitle}
          </p>
        ) : null}
        {note ? (
          <p
            className={cn(
              'mt-2 text-xs font-medium',
              fillLight ? 'text-amber-800' : 'text-[#ffd60a]',
            )}
          >
            {note}
          </p>
        ) : null}
      </div>

      {footer ? <div className="mt-3 flex w-full max-w-[350px] flex-col gap-2">{footer}</div> : null}
    </div>
  );
}
