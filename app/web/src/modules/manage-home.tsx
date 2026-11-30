import type { CSSProperties } from 'react';
import { Sparkles } from 'lucide-react';
import { BannerCarousel } from '@/components/banner-carousel';

export function ManageHomePage() {
  return (
    <div className="motion-hero-enter relative flex min-h-[calc(100dvh-5rem)] flex-col items-center justify-center py-2">
      {/* Ambient warm coffee-cream glow behind the showcase stage */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-6 -top-6 -bottom-10 -z-10 overflow-hidden"
      >
        <div
          className="motion-halo absolute -top-10 left-1/2 h-72 w-[34rem] -translate-x-1/2 rounded-full bg-[oklch(0.86_0.085_76/0.38)] blur-3xl"
          style={{ '--halo-dur': '10s', '--halo-delay': '0s' } as CSSProperties}
        />
        <div
          className="motion-halo absolute right-[8%] -bottom-12 h-72 w-96 rounded-full bg-[oklch(0.76_0.1_58/0.22)] blur-3xl"
          style={{ '--halo-dur': '12s', '--halo-delay': '2.5s' } as CSSProperties}
        />
      </div>

      {/* Centered Editorial Hero Lockup + 1-sentence Solution Statement */}
      <header className="mx-auto mb-7 flex max-w-3xl flex-col items-center text-center sm:mb-9">
        <span className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/15 bg-accent/70 px-3.5 py-1 text-xs font-semibold text-accent-foreground shadow-2xs">
          <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
          <span>Cà phê 5TN · Quản trị vận hành thông minh</span>
        </span>

        <h1 className="font-display bg-gradient-to-br from-[oklch(0.22_0.045_46)] via-[oklch(0.36_0.085_50)] to-[oklch(0.52_0.11_58)] bg-clip-text text-[clamp(2.25rem,1.5rem+2.5vw,3.6rem)] leading-[1.15] font-bold tracking-tight text-balance text-transparent">
          Giới thiệu hệ thống
        </h1>

        <p className="mt-3.5 max-w-[54ch] text-[clamp(1rem,0.94rem+0.3vw,1.15rem)] leading-[1.6] font-medium text-pretty text-muted-foreground">
          Giải pháp đồng bộ chấm công khuôn mặt AI, điều phối lịch ca và quyết toán lương minh
          bạch — tối ưu vận hành cho từng cửa hàng Cà phê 5TN.
        </p>

        <div
          aria-hidden="true"
          className="mt-5 h-[2px] w-16 rounded-full bg-gradient-to-r from-transparent via-primary/45 to-transparent"
        />
      </header>

      <BannerCarousel showcase />
    </div>
  );
}
