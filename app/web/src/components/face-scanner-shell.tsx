import type { ReactNode, RefObject } from 'react';
import { Camera, CameraOff } from 'lucide-react';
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
  progress = 0,
  title,
  subtitle,
  note,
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
  progress?: number;
  title: string;
  subtitle?: string;
  note?: string | null;
  headerLeft?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(1, progress));
  const litTicks = success ? TICKS : Math.floor(clamped * TICKS);
  const ringColor = success ? '#30d158' : rejected ? '#ff453a' : '#ffffff';

  return (
    <div
      className={cn(
        'relative isolate flex flex-col items-center overflow-hidden rounded-3xl bg-[#0b0b0f] px-5 pt-5 pb-7 text-white',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80 bg-[radial-gradient(60%_60%_at_50%_0%,oklch(0.5_0.09_55/0.35),transparent)]"
      />

      <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <div>{headerLeft}</div>
        <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white/80">
          {cameraOn ? (
            <>
              <Camera className="size-3.5 text-[#30d158]" aria-hidden="true" /> Camera đang bật
            </>
          ) : (
            <>
              <CameraOff className="size-3.5" aria-hidden="true" /> Camera tắt
            </>
          )}
        </span>
      </div>

      <div
        className="relative mt-6 w-full max-w-[320px] sm:mt-7"
        style={{ aspectRatio: '1 / 1' }}
      >
        <div className="absolute inset-[11%] overflow-hidden rounded-full bg-[#15151c] ring-1 ring-white/15">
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
              className="pointer-events-none absolute inset-0 size-full"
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
              'pointer-events-none absolute inset-0 bg-black/20 transition-opacity duration-300',
              success ? 'opacity-0' : 'opacity-100',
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
                className="pointer-events-none absolute inset-x-0 h-1/2"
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

        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
          {Array.from({ length: TICKS }, (_, i) => {
            const lit = i < litTicks;
            return (
              <line
                key={i}
                x1={CENTER}
                y1={6}
                x2={CENTER}
                y2={success ? 22 : lit ? 24 : 20}
                transform={`rotate(${(i * 360) / TICKS} ${CENTER} ${CENTER})`}
                stroke={rejected ? '#ff453a' : lit || success ? ringColor : 'rgba(255,255,255,0.2)'}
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
        <h3 className="text-lg font-semibold tracking-tight text-balance sm:text-xl">{title}</h3>
        {subtitle ? (
          <p className="mx-auto mt-1 max-w-sm text-sm text-pretty text-white/65">{subtitle}</p>
        ) : null}
        {note ? <p className="mt-2 text-xs text-[#ffd60a]">{note}</p> : null}
      </div>

      {footer ? <div className="mt-3 flex w-full max-w-[340px] flex-col gap-2">{footer}</div> : null}
    </div>
  );
}
