import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import espressoImg from '@/assets/banners/espresso.png';
import latteImg from '@/assets/banners/latte.png';
import counterImg from '@/assets/banners/counter.png';
import { cn } from '@/lib/utils';

type Slide = {
  src: string;
  alt: string;
  title: string;
  description: string;
};

const SLIDES: Slide[] = [
  {
    src: espressoImg,
    alt: 'Barista đang pha espresso trong quán cà phê buổi sáng',
    title: 'Mỗi ly cà phê ngon bắt đầu từ một đội ngũ đúng giờ',
    description:
      'Chấm công nhận diện khuôn mặt nhanh chóng tại quầy kèm chống giả mạo thông minh.',
  },
  {
    src: latteImg,
    alt: 'Ly latte art đặt trên bàn gỗ cùng bánh croissant',
    title: 'Phối hợp nhịp nhàng giữa pha chế, phục vụ và thu ngân',
    description:
      'Sắp xếp lịch làm việc linh hoạt, rõ ràng và đồng bộ tức thời trên toàn chuỗi cửa hàng.',
  },
  {
    src: counterImg,
    alt: 'Quầy pha chế quán cà phê lúc hoàng hôn',
    title: 'Chế độ đãi ngộ và bảng lương minh bạch mỗi kỳ',
    description:
      'Tự động tổng hợp công, thưởng chuyên cần và phiếu lương chi tiết cho từng nhân sự.',
  },
];

const AROMA_MOTES = [
  { left: '14%', bottom: '16%', size: 10, dur: '7.5s', delay: '0s' },
  { left: '30%', bottom: '10%', size: 15, dur: '9.2s', delay: '1.4s' },
  { left: '48%', bottom: '20%', size: 11, dur: '8.4s', delay: '2.8s' },
  { left: '66%', bottom: '12%', size: 16, dur: '10.2s', delay: '0.7s' },
  { left: '82%', bottom: '18%', size: 12, dur: '8.2s', delay: '3.2s' },
] as const;

const INTERVAL_MS = 6000;

export function BannerCarousel({
  className,
  compact = false,
  showcase = false,
}: {
  className?: string;
  compact?: boolean;
  showcase?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduceMotion(mq.matches);
    const onChange = () => setReduceMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // In clean showcase mode without visible controls, keep gentle auto-rotation active even while hovering to explore parallax
  const running = showcase ? !reduceMotion : !paused && !hovering && !reduceMotion;

  useEffect(() => {
    if (!running) return;
    const id = window.setTimeout(() => setIndex((i) => (i + 1) % SLIDES.length), INTERVAL_MS);
    return () => window.clearTimeout(id);
  }, [running, index]);

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!showcase || reduceMotion || event.pointerType === 'touch') return;
    if (!window.matchMedia('(hover: hover)').matches) return;
    const el = containerRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const xRatio = (event.clientX - rect.left) / rect.width;
    const yRatio = (event.clientY - rect.top) / rect.height;
    const offsetX = (xRatio - 0.5) * -16;
    const offsetY = (yRatio - 0.5) * -10;

    if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    rafRef.current = window.requestAnimationFrame(() => {
      el.style.setProperty('--parallax-x', `${offsetX.toFixed(1)}px`);
      el.style.setProperty('--parallax-y', `${offsetY.toFixed(1)}px`);
      el.style.setProperty('--spot-x', `${(xRatio * 100).toFixed(1)}%`);
      el.style.setProperty('--spot-y', `${(yRatio * 100).toFixed(1)}%`);
      el.style.setProperty('--spot-opacity', '1');
    });
  }

  function handlePointerLeave() {
    setHovering(false);
    const el = containerRef.current;
    if (!el) return;
    el.style.setProperty('--parallax-x', '0px');
    el.style.setProperty('--parallax-y', '0px');
    el.style.setProperty('--spot-opacity', '0');
  }

  return (
    <div
      ref={containerRef}
      role="group"
      aria-roledescription="carousel"
      aria-label="Giới thiệu hệ thống Cà phê 5TN"
      onMouseEnter={() => setHovering(true)}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={
        {
          '--parallax-x': '0px',
          '--parallax-y': '0px',
          '--spot-x': '50%',
          '--spot-y': '50%',
          '--spot-opacity': '0',
        } as CSSProperties
      }
      className={cn(
        'relative isolate flex overflow-hidden rounded-3xl bg-[oklch(0.18_0.03_50)] text-white shadow-xl ring-1 ring-white/12',
        showcase
          ? 'mx-auto w-full max-w-6xl min-h-[clamp(19rem,46dvh,27rem)] rounded-[1.75rem] shadow-2xl shadow-[oklch(0.28_0.06_50/0.2)]'
          : compact
            ? 'min-h-44 sm:min-h-52'
            : 'min-h-64 sm:min-h-80',
        className,
      )}
    >
      {SLIDES.map((slide, i) => {
        const active = i === index;
        return (
          <div
            key={slide.title}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} / ${SLIDES.length}`}
            aria-hidden={!active}
            className={cn(
              'inset-0 flex w-full items-center transition-opacity duration-1000 ease-in-out',
              active ? 'relative z-10 opacity-100' : 'pointer-events-none absolute z-0 opacity-0',
            )}
          >
            <div
              className="absolute -inset-4 transition-transform duration-500 ease-out"
              style={
                showcase
                  ? {
                      transform:
                        'translate3d(var(--parallax-x, 0px), var(--parallax-y, 0px), 0)',
                    }
                  : undefined
              }
            >
              <div
                key={active ? `on-${index}` : 'off'}
                className="banner-zoom size-full"
                style={
                  active && !reduceMotion
                    ? {
                        animation: `banner-zoom ${(INTERVAL_MS + 1800) / 1000}s ease-out forwards`,
                        animationPlayState: running ? 'running' : 'paused',
                      }
                    : undefined
                }
              >
                <img
                  src={slide.src}
                  alt={slide.alt}
                  loading={i === 0 ? undefined : 'lazy'}
                  fetchPriority={i === 0 ? 'high' : 'low'}
                  className="size-full object-cover"
                />
              </div>
            </div>

            <div
              aria-hidden="true"
              className={cn(
                'absolute inset-0',
                showcase
                  ? 'bg-gradient-to-r from-[oklch(0.14_0.03_48/0.86)] via-[oklch(0.16_0.03_48/0.48)] to-transparent'
                  : 'bg-gradient-to-r from-black/75 via-black/45 to-transparent',
              )}
            />

            <div
              className={cn(
                'relative z-10 flex w-full flex-col justify-center',
                showcase
                  ? 'px-7 py-10 sm:px-12 sm:py-14 lg:px-16'
                  : compact
                    ? 'px-5 py-6 sm:px-8'
                    : 'px-6 py-8 sm:px-10',
              )}
            >
              <div
                className={cn(
                  'transition-all duration-700 ease-out',
                  showcase ? 'max-w-xl' : 'max-w-xl',
                  active ? 'translate-y-0 opacity-100 delay-150' : 'translate-y-3 opacity-0',
                )}
              >
                <p
                  className={cn(
                    'font-semibold tracking-tight text-balance drop-shadow-sm',
                    showcase
                      ? 'font-display text-[clamp(1.5rem,1.15rem+1.6vw,2.45rem)] leading-[1.2]'
                      : compact
                        ? 'text-lg leading-[1.25] sm:text-2xl'
                        : 'text-xl leading-[1.25] sm:text-3xl',
                  )}
                >
                  {slide.title}
                </p>
                <p
                  className={cn(
                    'mt-3 max-w-[46ch] leading-[1.6] text-pretty text-white/85',
                    showcase
                      ? 'text-[clamp(0.9375rem,0.88rem+0.25vw,1.0625rem)]'
                      : compact
                        ? 'hidden text-sm sm:block'
                        : 'text-sm sm:text-base',
                  )}
                >
                  {slide.description}
                </p>
              </div>
            </div>
          </div>
        );
      })}

      {/* Showcase ambient effects: warm cursor spotlight, coffee-aroma bokeh & subtle progress hairline */}
      {showcase ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-500"
            style={{
              opacity: 'var(--spot-opacity, 0)',
              background:
                'radial-gradient(520px circle at var(--spot-x, 50%) var(--spot-y, 50%), oklch(0.84 0.11 76 / 0.16), transparent 65%)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
          >
            {AROMA_MOTES.map((mote, idx) => (
              <span
                key={idx}
                className="motion-aroma absolute rounded-full bg-[oklch(0.88_0.1_78/0.32)] blur-[1px]"
                style={
                  {
                    left: mote.left,
                    bottom: mote.bottom,
                    width: `${mote.size}px`,
                    height: `${mote.size}px`,
                    '--aroma-dur': mote.dur,
                    '--aroma-delay': mote.delay,
                  } as CSSProperties
                }
              />
            ))}
          </div>
          {!reduceMotion ? (
            <span
              key={`hairline-${index}`}
              aria-hidden="true"
              className="pointer-events-none absolute right-0 bottom-0 left-0 z-20 h-[2px] origin-left bg-gradient-to-r from-[oklch(0.78_0.11_70/0.35)] via-[oklch(0.88_0.13_78/0.85)] to-[oklch(0.94_0.08_82)]"
              style={{
                animation: `banner-progress ${INTERVAL_MS}ms linear forwards`,
                animationPlayState: running ? 'running' : 'paused',
              }}
            />
          ) : null}
        </>
      ) : (
        <div className="absolute right-4 bottom-4 z-20 flex items-center gap-2 sm:right-6 sm:bottom-5">
          <div className="flex items-center gap-1.5 rounded-full bg-black/35 px-2.5 py-2 backdrop-blur">
            {SLIDES.map((slide, i) => (
              <button
                key={slide.title}
                type="button"
                aria-label={`Chuyển đến banner ${i + 1}`}
                aria-current={i === index}
                onClick={() => setIndex(i)}
                className={cn(
                  'h-2 cursor-pointer rounded-full transition-all',
                  i === index ? 'w-6 bg-white' : 'w-2 bg-white/50 hover:bg-white/80',
                )}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Tiếp tục tự chuyển banner' : 'Tạm dừng tự chuyển banner'}
            className="grid size-8 cursor-pointer place-items-center rounded-full bg-black/35 text-white backdrop-blur transition-colors hover:bg-black/55 active:scale-[0.96]"
          >
            {paused ? (
              <Play className="size-3.5" aria-hidden="true" />
            ) : (
              <Pause className="size-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
