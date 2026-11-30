export const POSES = ['front', 'left', 'right', 'up', 'down'] as const;
export type PoseKey = (typeof POSES)[number];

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
  if (Math.abs(pose.roll) > 12) return null;
  if (Math.abs(pose.yaw) <= 10 && Math.abs(pose.pitch) <= 10) return 'front';
  if (Math.abs(pose.pitch) <= 12 && Math.abs(pose.yaw) >= 15 && Math.abs(pose.yaw) <= 32) {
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

export function faceQuality(
  canvas: HTMLCanvasElement,
  bbox: [number, number, number, number],
): { valid: false; reason: string } | { valid: true; fingerprint: number[]; score: number } {
  const [x, y, width, height] = bbox;
  if (Math.min(width, height) < 100) return { valid: false, reason: 'Đến gần camera hơn' };
  if (x < 2 || y < 2 || x + width > canvas.width - 2 || y + height > canvas.height - 2) {
    return { valid: false, reason: 'Đưa trọn khuôn mặt vào khung' };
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
  let dark = 0;
  let bright = 0;
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];
    brightness += gray[i];
    if (gray[i] < 15) dark++;
    if (gray[i] > 245) bright++;
  }
  brightness /= gray.length;
  if (brightness < 40 || dark / gray.length > 0.45) {
    return { valid: false, reason: 'Cần thêm ánh sáng phía trước mặt' };
  }
  if (brightness > 225 || bright / gray.length > 0.45) {
    return { valid: false, reason: 'Tránh ánh sáng quá mạnh' };
  }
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
  if (blur < 20) return { valid: false, reason: 'Giữ yên để ảnh rõ nét' };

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
    score: 0.6 * Math.min(blur / 150, 1) + 0.4 * (1 - Math.abs(brightness - 128) / 128),
  };
}
