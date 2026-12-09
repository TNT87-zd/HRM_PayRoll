export const ROLE_VN: Record<string, string> = {
  quan_ly: 'Quản lý',
  pha_che: 'Pha chế',
  thu_ngan: 'Thu ngân',
  phuc_vu: 'Phục vụ',
  bao_ve: 'Bảo vệ',
  tap_vu: 'Tạp vụ',
};

export const ROLE_OPTIONS = Object.entries(ROLE_VN).map(([value, label]) => ({ value, label }));

export const BRANCH_NAMES: Record<string, string> = {
  CN01: 'Chi nhánh Hải Châu',
  CN02: 'Chi nhánh Thanh Khê',
  CN03: 'Chi nhánh Sơn Trà',
};

export const BRANCH_SHORT_NAMES: Record<string, string> = {
  CN01: 'Hải Châu',
  CN02: 'Thanh Khê',
  CN03: 'Sơn Trà',
};

export function formatBranchName(branchId?: string | null): string {
  if (!branchId) return 'Chi nhánh chính';
  return BRANCH_NAMES[branchId] ?? `Chi nhánh ${branchId}`;
}

export function formatBranchShort(branchId?: string | null): string {
  if (!branchId) return 'Chi nhánh chính';
  return BRANCH_SHORT_NAMES[branchId] ?? branchId;
}

export function formatContractType(contractType?: string | null): string {
  if (contractType === 'FT') return 'Toàn thời gian';
  if (contractType === 'PT') return 'Bán thời gian';
  return contractType || '';
}

export const PRIMARY_SHIFT_VN: Record<string, string> = {
  A: 'Ca A · Sáng',
  B: 'Ca B · Chiều tối',
  '1': 'Ca 1 · Sáng PT',
  '2': 'Ca 2 · Chiều PT',
  '3': 'Ca 3 · Tối PT',
  HANH_CHINH: 'Ca hành chính',
  CA_SANG: 'Ca sáng',
  CA_CHIEU: 'Ca chiều',
  CA_TOI: 'Ca tối',
  PT_SANG: 'Ca sáng PT',
  PT_CHIEU: 'Ca chiều PT',
  PT_TOI: 'Ca tối PT',
};

export const LEGACY_SHIFT_TO_CODE: Record<string, string> = {
  HANH_CHINH: 'A',
  CA_SANG: 'A',
  CA_CHIEU: 'B',
  CA_TOI: 'B',
  PT_SANG: '1',
  PT_CHIEU: '2',
  PT_TOI: '3',
};

export function formatPrimaryShift(shiftCode?: string | null, shiftName?: string | null): string {
  if (!shiftCode) return '';
  if (PRIMARY_SHIFT_VN[shiftCode]) return PRIMARY_SHIFT_VN[shiftCode];
  if (shiftName) return shiftName;
  return shiftCode;
}

export type ShiftPresetKey = 'A' | 'B' | '1' | '2' | '3';

export type ShiftPreset = {
  code: ShiftPresetKey;
  shortName: string;
  timeRange: string;
  label: string;
  startTime: string;
  endTime: string;
  hours: number;
  group: 'FT' | 'PT';
  badgeClass: string;
};

export const SHIFT_PRESETS: ShiftPreset[] = [
  {
    code: 'A',
    shortName: 'Ca A · Sáng',
    timeRange: '07:00 – 15:00',
    label: 'Ca A · Sáng (07:00 – 15:00)',
    startTime: '07:00:00',
    endTime: '15:00:00',
    hours: 8,
    group: 'FT',
    badgeClass: 'bg-info/12 text-[oklch(0.42_0.12_235)] border-info/25',
  },
  {
    code: 'B',
    shortName: 'Ca B · Chiều tối',
    timeRange: '15:00 – 23:00',
    label: 'Ca B · Chiều tối (15:00 – 23:00)',
    startTime: '15:00:00',
    endTime: '23:00:00',
    hours: 8,
    group: 'FT',
    badgeClass: 'bg-warning/18 text-[oklch(0.46_0.11_65)] border-warning/30',
  },
  {
    code: '1',
    shortName: 'Ca 1 · Sáng PT',
    timeRange: '07:00 – 12:00',
    label: 'Ca 1 · Sáng PT (07:00 – 12:00)',
    startTime: '07:00:00',
    endTime: '12:00:00',
    hours: 5,
    group: 'PT',
    badgeClass: 'bg-success/12 text-[oklch(0.45_0.14_152)] border-success/25',
  },
  {
    code: '2',
    shortName: 'Ca 2 · Chiều PT',
    timeRange: '12:00 – 18:00',
    label: 'Ca 2 · Chiều PT (12:00 – 18:00)',
    startTime: '12:00:00',
    endTime: '18:00:00',
    hours: 6,
    group: 'PT',
    badgeClass: 'bg-primary/10 text-primary border-primary/25',
  },
  {
    code: '3',
    shortName: 'Ca 3 · Tối PT',
    timeRange: '18:00 – 23:00',
    label: 'Ca 3 · Tối PT (18:00 – 23:00)',
    startTime: '18:00:00',
    endTime: '23:00:00',
    hours: 5,
    group: 'PT',
    badgeClass: 'bg-secondary text-secondary-foreground border-border',
  },
];

export function presetFromTimes(startIso: string, endIso: string): ShiftPreset | undefined {
  const st = startIso.slice(11, 19);
  const et = endIso.slice(11, 19);
  return SHIFT_PRESETS.find((p) => p.startTime === st && p.endTime === et);
}

export const ATTENDANCE_STATUS_VN: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }
> = {
  present: { label: 'Có mặt', tone: 'success' },
  absent: { label: 'Vắng mặt', tone: 'danger' },
  incomplete: { label: 'Thiếu lượt vào/ra', tone: 'warning' },
  paid_leave: { label: 'Nghỉ hưởng lương', tone: 'info' },
  unpaid_leave: { label: 'Nghỉ không lương', tone: 'neutral' },
  leave: { label: 'Nghỉ phép', tone: 'info' },
  on_leave: { label: 'Nghỉ phép', tone: 'info' },
  holiday: { label: 'Nghỉ lễ', tone: 'info' },
};

export const KIOSK_REASONS_VN: Record<string, string> = {
  accepted: 'Hợp lệ',
  verifying: 'Đang xác thực, giữ nguyên khuôn mặt…',
  duplicate: 'Nhân viên vừa chấm công trong vòng 60 giây',
  below_threshold: 'Không khớp nhân viên nào (người lạ)',
  low_similarity: 'Độ tương đồng thấp, không khớp nhân viên đã đăng ký',
  ambiguous_margin: 'Khó phân biệt giữa hai hồ sơ, vui lòng nhìn thẳng và thử lại',
  empty_gallery: 'Hệ thống chưa có nhân viên nào đăng ký khuôn mặt',
  outside_geofence: 'Thiết bị nằm ngoài bán kính chấm công của chi nhánh',
  low_quality: 'Ảnh chưa đủ rõ nét, hãy giữ yên và nhìn thẳng vào camera',
  too_dark: 'Khuôn mặt quá tối — hãy đứng gần màn hình để đèn bù sáng hỗ trợ',
  too_bright: 'Ánh sáng chiếu quá chói — vui lòng tránh nguồn đèn rọi thẳng vào mặt',
  extreme_pose: 'Khuôn mặt đang nghiêng lệch góc — vui lòng nhìn thẳng vào camera',
  face_occluded: 'Không thấy rõ khuôn mặt, hãy tháo khẩu trang/vật che mặt và nhìn thẳng vào camera',
  occluded_mask: 'Phát hiện đang đeo khẩu trang — vui lòng tháo khẩu trang để chấm công',
  occluded_sunglasses: 'Phát hiện đang đeo kính râm / kính tối màu che mắt — vui lòng tháo kính để chấm công',
  eyeglass_glare: 'Tròng kính cận đang bị lóa đèn — vui lòng hơi cúi nhẹ cằm xuống để chấm công',
  occluded_hair: 'Tóc đang che khuất vùng mắt/khuôn mặt — vui lòng vén tóc gọn để chấm công',
  occluded_hand: 'Khuôn mặt đang bị tay hoặc vật cản che khuất — vui lòng bỏ vật che để chấm công',
  multiple_faces: 'Phát hiện nhiều người đứng ngang nhau ở tâm — vui lòng từng người bước vào vòng tròn',
  unstable_identity: 'Kết quả chưa ổn định giữa các khung hình, hãy giữ yên và thử lại',
  challenge_required: 'Vui lòng thực hiện thử thách chuyển động ngắn trên màn hình để xác thực người thật',
  challenge_invalid: 'Phiên thử thách đã hết hạn hoặc không hợp lệ — vui lòng quét lại',
  engine_unavailable: 'Model nhận diện chưa sẵn sàng',
  liveness_unavailable: 'Chưa nạp được model chống giả mạo; tạm dừng chấm công bằng khuôn mặt',
  spoof: 'Từ chối quét: phát hiện dấu hiệu ảnh tĩnh/màn hình/video giả mạo (đã ghi nhật ký bảo mật)',
};
