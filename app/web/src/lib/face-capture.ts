export const POSES = ['front', 'left', 'right', 'up', 'down'] as const;
export type PoseKey = (typeof POSES)[number];

export const FAST_ENROLL_POSES = ['front', 'left', 'right'] as const;
export type FastPoseKey = (typeof FAST_ENROLL_POSES)[number];

// 5 samples total across 3 natural horizontal directions (~4-6s non-blocking sweep)
export const FAST_POSE_TARGETS: Record<FastPoseKey, number> = {
  front: 2,
  left: 2,
  right: 1,
};
export const FAST_TOTAL_SAMPLES = 5;

export const POSE_LABELS: Record<PoseKey, string> = {
  front: 'Nhìn thẳng',
  left: 'Quay sang trái',
  right: 'Quay sang phải',
  up: 'Ngước nhẹ',
  down: 'Cúi nhẹ',
};

export type PoseAngles = { yaw: number; pitch: number; roll: number };

export type CandidateFrame = {
  blob: Blob;
  url: string;
  captured_at: number;
  angles: PoseAngles;
  absolute: PoseAngles;
  fingerprint: number[];
  score: number;
  sample_id?: string;
};

export type SceneLightingReport = {
  innerLuma: number;
  outerLuma: number;
  glareRatio: number;
  needsFillLight: boolean;
  condition: 'normal' | 'low_light' | 'backlit' | 'harsh_glare';
};

export function scaledDimensions(width: number, height: number, maxDimension = 640) {
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export function relativePose(pose: PoseAngles, baseline: PoseAngles | null): PoseAngles {
  return {
    yaw: pose.yaw - (baseline?.yaw ?? 0),
    pitch: pose.pitch - (baseline?.pitch ?? 0),
    roll: pose.roll - (baseline?.roll ?? 0),
  };
}

export function classifyPose(pose: PoseAngles): PoseKey | null {
  if (Math.abs(pose.roll) > 14) return null;
  if (Math.abs(pose.yaw) <= 11 && Math.abs(pose.pitch) <= 12) return 'front';
  if (Math.abs(pose.pitch) <= 15 && Math.abs(pose.yaw) >= 13 && Math.abs(pose.yaw) <= 35) {
    return pose.yaw > 0 ? 'left' : 'right';
  }
  if (Math.abs(pose.yaw) <= 12 && Math.abs(pose.pitch) >= 10 && Math.abs(pose.pitch) <= 22) {
    return pose.pitch > 0 ? 'down' : 'up';
  }
  return null;
}

export function diverse(a: CandidateFrame, b: CandidateFrame) {
  if (Math.abs(a.captured_at - b.captured_at) < 0.3) return false;
  let difference = 0;
  for (let i = 0; i < a.fingerprint.length; i++) {
    difference += Math.abs(a.fingerprint[i] - b.fingerprint[i]);
  }
  difference /= a.fingerprint.length || 1;
  const delta = Math.abs(a.angles.yaw - b.angles.yaw) + Math.abs(a.angles.pitch - b.angles.pitch);
  return difference >= 1.5 || delta >= 3;
}

export function bestPair(
  candidates: CandidateFrame[],
  pose: PoseKey,
  locked: CandidateFrame[] = [],
): [CandidateFrame, CandidateFrame] | null {
  const ranked = candidates
    .filter((c) => !locked.some((s) => s.sample_id && s.sample_id === c.sample_id))
    .sort((a, b) => b.score - a.score);
  const pool = [...locked, ...ranked];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const pair: [CandidateFrame, CandidateFrame] = [pool[i], pool[j]];
      if (!locked.every((s) => pair.includes(s)) || !diverse(pair[0], pair[1])) continue;
      if (pose === 'front' && classifyPose(relativePose(pair[1].absolute, pair[0].absolute)) !== 'front') {
        continue;
      }
      return pair;
    }
  }
  return null;
}

export function bestSingle(candidates: CandidateFrame[]): CandidateFrame | null {
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => b.score - a.score)[0] ?? null;
}

export function measureSceneLighting(
  canvas: HTMLCanvasElement,
  bbox: [number, number, number, number],
): SceneLightingReport {
  const [bx, by, bw, bh] = bbox;
  const padX = bw * 0.32;
  const padY = bh * 0.32;
  const ox = Math.max(0, bx - padX);
  const oy = Math.max(0, by - padY);
  const ow = Math.min(canvas.width - ox, bw + 2 * padX);
  const oh = Math.min(canvas.height - oy, bh + 2 * padY);

  const probe = document.createElement('canvas');
  probe.width = 96;
  probe.height = 96;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx || ow < 8 || oh < 8) {
    return { innerLuma: 120, outerLuma: 120, glareRatio: 0, needsFillLight: false, condition: 'normal' };
  }
  ctx.drawImage(canvas, ox, oy, ow, oh, 0, 0, 96, 96);
  const data = ctx.getImageData(0, 0, 96, 96).data;

  let innerSum = 0;
  let innerCount = 0;
  let glareCount = 0;
  let outerSum = 0;
  let outerCount = 0;

  for (let r = 0; r < 96; r++) {
    const ny = (r - 48) / 26;
    for (let c = 0; c < 96; c++) {
      const nx = (c - 48) / 22;
      const idx = (r * 96 + c) * 4;
      const luma = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      const radSq = nx * nx + ny * ny;
      if (radSq <= 1.0) {
        innerSum += luma;
        innerCount++;
        if (luma >= 245) glareCount++;
      } else if (radSq >= 1.35) {
        outerSum += luma;
        outerCount++;
      }
    }
  }

  const innerLuma = innerCount > 0 ? innerSum / innerCount : 120;
  const outerLuma = outerCount > 0 ? outerSum / outerCount : innerLuma;
  const glareRatio = innerCount > 0 ? glareCount / innerCount : 0;
  const backlit = outerLuma - innerLuma >= 60 && innerLuma < 112;
  const lowLight = innerLuma < 68;
  const harshGlare = glareRatio >= 0.09 || innerLuma > 205;

  const condition = backlit
    ? 'backlit'
    : lowLight
      ? 'low_light'
      : harshGlare
        ? 'harsh_glare'
        : 'normal';

  return {
    innerLuma,
    outerLuma,
    glareRatio,
    needsFillLight: backlit || lowLight,
    condition,
  };
}

export function faceQuality(
  canvas: HTMLCanvasElement,
  bbox: [number, number, number, number],
):
  | { valid: false; reason: string; needsFillLight?: boolean }
  | { valid: true; fingerprint: number[]; score: number; lighting: SceneLightingReport } {
  const [x, y, width, height] = bbox;
  if (Math.min(width, height) < 92) return { valid: false, reason: 'Đến gần camera hơn' };
  if (x < 2 || y < 2 || x + width > canvas.width - 2 || y + height > canvas.height - 2) {
    return { valid: false, reason: 'Đưa trọn khuôn mặt vào khung' };
  }

  const lighting = measureSceneLighting(canvas, bbox);
  if (lighting.innerLuma < 18) {
    return {
      valid: false,
      reason: 'Khuôn mặt quá tối — hãy đứng gần màn hình để đèn bù sáng hỗ trợ',
      needsFillLight: true,
    };
  }
  if (lighting.innerLuma > 242 || lighting.glareRatio > 0.62) {
    return { valid: false, reason: 'Tránh nguồn đèn chiếu chói trực tiếp vào khuôn mặt' };
  }

  const sample = document.createElement('canvas');
  sample.width = 128;
  sample.height = 128;
  const context = sample.getContext('2d', { willReadFrequently: true });
  if (!context) return { valid: false, reason: 'Không khởi tạo được bộ đệm ảnh' };
  context.drawImage(canvas, x, y, width, height, 0, 0, 128, 128);
  const pixels = context.getImageData(0, 0, 128, 128).data;
  const gray = new Float32Array(128 * 128);
  let brightness = 0;
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];
    brightness += gray[i];
  }
  brightness /= gray.length;

  let sum = 0;
  let squares = 0;
  let count = 0;
  for (let row = 1; row < 127; row++) {
    for (let column = 1; column < 127; column++) {
      const i = row * 128 + column;
      const lap = gray[i - 1] + gray[i + 1] + gray[i - 128] + gray[i + 128] - 4 * gray[i];
      sum += lap;
      squares += lap * lap;
      count++;
    }
  }
  const blur = squares / count - (sum / count) ** 2;
  const minBlur = lighting.needsFillLight ? 13 : 19;
  if (blur < minBlur) {
    return {
      valid: false,
      reason: 'Giữ yên để ảnh rõ nét',
      needsFillLight: lighting.needsFillLight,
    };
  }

  const fpCanvas = document.createElement('canvas');
  fpCanvas.width = 32;
  fpCanvas.height = 32;
  const fp = fpCanvas.getContext('2d', { willReadFrequently: true });
  if (!fp) return { valid: false, reason: 'Không đọc được đặc trưng ảnh' };
  fp.drawImage(sample, 0, 0, 32, 32);
  const data = fp.getImageData(0, 0, 32, 32).data;
  const fingerprint = Array.from({ length: 1024 }, (_, i) =>
    Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]),
  );
  return {
    valid: true,
    fingerprint,
    lighting,
    score: 0.65 * Math.min(blur / 150, 1) + 0.35 * (1 - Math.abs(brightness - 126) / 128),
  };
}
