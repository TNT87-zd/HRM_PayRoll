import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LogIn,
  LogOut,
  MapPin,
  Play,
  ScanFace,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { errorMessage, requestJSON } from '../shared/api';
import { FaceScannerShell } from '@/components/face-scanner-shell';
import { Avatar } from '@/components/avatar';
import { Pill } from '@/components/status-pill';
import { KIOSK_REASONS_VN } from '@/lib/constants';
import { scaledDimensions } from '@/lib/face-capture';
import { cn } from '@/lib/utils';

type HealthStatus = {
  status: string;
  engine_ready: boolean;
  gallery_size: number;
  liveness_enabled: boolean;
  liveness_models: string[];
  threshold: number;
};

type RecognizeResult = {
  matched: boolean;
  employee_id: string | null;
  full_name: string | null;
  similarity: number;
  reason: string;
  bbox: number[] | null;
  liveness_score: number | null;
  timestamp: string | null;
  recorded: boolean;
  status_msg: string | null;
};

type ScanLogItem = {
  id: string;
  name: string;
  employeeId: string;
  scanType: 'IN' | 'OUT';
  time: string;
  similarity: number;
  ok: boolean;
  detail: string;
};

const NO_LOG_REASONS = new Set([
  'verifying',
  'low_quality',
  'multiple_faces',
  'engine_unavailable',
  'empty_gallery',
  'no_face',
]);

export function KioskPage() {
  const [scanMode, setScanMode] = useState<'IN' | 'OUT'>('IN');
  const [deviceId, setDeviceId] = useState('CN01-TB01');
  const [autoScan, setAutoScan] = useState(true);
  const [activeChallenge, setActiveChallenge] = useState(false);
  const [soundOn, setSoundOn] = useState(false);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<'idle' | 'accepted' | 'rejected'>('idle');
  const [similarity, setSimilarity] = useState(0);
  const [livenessScore, setLivenessScore] = useState<number | null>(null);

  const [title, setTitle] = useState('Đang chờ quét VÀO CA…');
  const [subtitle, setSubtitle] = useState('Đứng trước camera nơi đủ sáng, giữ một người trong khung.');
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [gpsNote, setGpsNote] = useState('Đang xác định vị trí GPS chi nhánh…');
  const [logs, setLogs] = useState<ScanLogItem[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const cooldownUntilRef = useRef(0);

  // Start camera & health check & geolocation
  useEffect(() => {
    let cancelled = false;
    requestJSON<HealthStatus>('/api/health', { auth: false })
      .then((h) => {
        if (!cancelled) setHealth(h);
      })
      .catch(() => undefined);

    let watchId: number | null = null;
    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (cancelled) return;
          setGpsCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
          setGpsNote('Đã khóa tọa độ GPS hợp lệ');
        },
        (err) => {
          if (cancelled) return;
          setGpsCoords(null);
          setGpsNote(`Chưa lấy được GPS: ${err.message}`);
        },
        { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 },
      );
    } else {
      setGpsNote('Trình duyệt không hỗ trợ định vị GPS');
    }

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'user', width: 1280, height: 720 }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
        setCameraOn(true);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraOn(false);
          setSubtitle('Không mở được camera. Vui lòng cấp quyền truy cập máy ảnh trên trình duyệt.');
        }
      });

    return () => {
      cancelled = true;
      if (watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (!soundOn || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'vi-VN';
        window.speechSynthesis.speak(u);
      } catch {
        // ignore speech synthesis errors
      }
    },
    [soundOn],
  );

  const performScan = useCallback(
    async (manualTrigger = false) => {
      if (busyRef.current) return;
      if (!manualTrigger && Date.now() < cooldownUntilRef.current) return;
      if (!videoRef.current || !videoRef.current.videoWidth) return;
      if (!gpsCoords) {
        if (manualTrigger) setSubtitle(gpsNote);
        return;
      }

      busyRef.current = true;
      setBusy(true);
      try {
        const fd = new FormData();
        const canvas = document.createElement('canvas');
        for (let i = 0; i < 3; i++) {
          const vw = videoRef.current.videoWidth;
          const vh = videoRef.current.videoHeight;
          const dims = scaledDimensions(vw, vh, 640);
          canvas.width = dims.width;
          canvas.height = dims.height;
          canvas.getContext('2d')?.drawImage(videoRef.current, 0, 0, dims.width, dims.height);
          const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
          if (!blob) return;
          fd.append('files', blob, `frame_${i}.jpg`);
          if (i < 2) await new Promise((r) => window.setTimeout(r, 170));
        }
        fd.append('device_id', deviceId.trim());
        fd.append('scan_type', scanMode);
        fd.append('lat', String(gpsCoords.lat));
        fd.append('lon', String(gpsCoords.lon));
        if (activeChallenge) fd.append('active_challenge', 'true');

        const res = await requestJSON<RecognizeResult>('/api/kiosk/recognize', {
          method: 'POST',
          body: fd,
        });

        if (res.reason === 'no_face') {
          if (manualTrigger) {
            setTitle('Chưa thấy khuôn mặt trong khung');
            setSubtitle('Đưa khuôn mặt vào giữa vòng tròn và thử lại.');
          }
          return;
        }

        setSimilarity(res.similarity ?? 0);
        setLivenessScore(res.liveness_score);

        const ok = res.recorded === true;
        const empName = res.full_name || res.employee_id || 'Khách / Chưa khớp';
        const why = KIOSK_REASONS_VN[res.reason] || res.reason || 'Từ chối';
        const info =
          res.status_msg ||
          (ok ? `Đã ghi nhận ${scanMode === 'IN' ? 'VÀO CA' : 'RA CA'}` : why);
        const timeStr = new Date(res.timestamp || Date.now()).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });

        if (ok) {
          setLastOutcome('accepted');
          setTitle(`${empName} · ${scanMode === 'IN' ? 'VÀO CA' : 'RA CA'}`);
          setSubtitle(`${info} · Độ khớp ${(res.similarity * 100).toFixed(1)}%`);
          speak(`Xin chào ${empName}, ${info}`);
          cooldownUntilRef.current = Date.now() + 5000;
        } else {
          setLastOutcome('rejected');
          setTitle(res.reason === 'duplicate' ? empName : 'Chưa ghi nhận chấm công');
          setSubtitle(why);
          cooldownUntilRef.current = Date.now() + 2600;
        }

        if (!NO_LOG_REASONS.has(res.reason)) {
          setLogs((prev) => [
            {
              id: `${Date.now()}-${Math.random()}`,
              name: empName,
              employeeId: res.employee_id || '—',
              scanType: scanMode,
              time: timeStr,
              similarity: res.similarity ?? 0,
              ok,
              detail: info,
            },
            ...prev.slice(0, 7),
          ]);
        }

        window.setTimeout(() => {
          setLastOutcome('idle');
          setTitle(`Đang chờ quét ${scanMode === 'IN' ? 'VÀO CA' : 'RA CA'}…`);
          setSubtitle('Nhìn thẳng vào camera, giữ một người trong khung hình.');
        }, ok ? 4500 : 2500);
      } catch (e) {
        setLastOutcome('rejected');
        setTitle('Tạm dừng nhận diện');
        setSubtitle(errorMessage(e));
        cooldownUntilRef.current = Date.now() + 4000;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [activeChallenge, deviceId, gpsCoords, gpsNote, scanMode, speak],
  );

  useEffect(() => {
    if (!autoScan || !cameraOn) return;
    const id = window.setInterval(() => {
      void performScan(false);
    }, 1200);
    return () => window.clearInterval(id);
  }, [autoScan, cameraOn, performScan]);

  function switchMode(next: 'IN' | 'OUT') {
    setScanMode(next);
    setLastOutcome('idle');
    cooldownUntilRef.current = 0;
    setTitle(`Đang chờ quét ${next === 'IN' ? 'VÀO CA' : 'RA CA'}…`);
    setSubtitle('Nhìn thẳng vào camera, giữ một người trong khung hình.');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-white outline-none">
            Chấm công tại kiosk
          </h1>
          <p className="mt-1 text-sm text-white/65">
            Nhận diện 3 khung hình liên tiếp kết hợp chống giả mạo MiniFASNet ONNX tại chi nhánh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={autoScan}
            onClick={() => setAutoScan((v) => !v)}
            className={cn(
              'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors',
              autoScan ? 'bg-[#30d158]/20 text-[#30d158]' : 'bg-white/10 text-white/75',
            )}
          >
            <Play className="size-3.5" aria-hidden="true" />
            Quét tự động: {autoScan ? 'Bật' : 'Tắt'}
          </button>
          <button
            type="button"
            aria-pressed={soundOn}
            onClick={() => setSoundOn((v) => !v)}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-xs font-medium text-white/85 hover:bg-white/15"
          >
            {soundOn ? (
              <Volume2 className="size-3.5 text-[#30d158]" aria-hidden="true" />
            ) : (
              <VolumeX className="size-3.5" aria-hidden="true" />
            )}
            Âm báo: {soundOn ? 'Bật' : 'Tắt'}
          </button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Main Kiosk Scanner */}
        <div className="lg:col-span-7">
          <FaceScannerShell
            videoRef={videoRef}
            overlayRef={overlayRef}
            cameraOn={cameraOn}
            scanning={busy}
            success={lastOutcome === 'accepted'}
            rejected={lastOutcome === 'rejected'}
            progress={busy ? 0.65 : similarity}
            title={title}
            subtitle={subtitle}
            note={!gpsCoords ? gpsNote : null}
            headerLeft={
              <div
                role="radiogroup"
                aria-label="Chế độ chấm công"
                className="inline-flex rounded-full bg-white/10 p-1 text-sm"
              >
                {(
                  [
                    { key: 'IN', label: 'Vào ca', icon: LogIn },
                    { key: 'OUT', label: 'Ra ca', icon: LogOut },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    role="radio"
                    aria-checked={scanMode === opt.key}
                    onClick={() => switchMode(opt.key)}
                    className={cn(
                      'flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 font-semibold transition-colors',
                      scanMode === opt.key
                        ? 'bg-white text-black'
                        : 'text-white/70 hover:text-white',
                    )}
                  >
                    <opt.icon className="size-4" aria-hidden="true" />
                    {opt.label}
                  </button>
                ))}
              </div>
            }
            footer={
              <>
                <button
                  type="button"
                  disabled={busy || !cameraOn}
                  onClick={() => void performScan(true)}
                  className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-white text-[15px] font-semibold text-black transition-opacity hover:bg-white/90 disabled:opacity-45"
                >
                  <ScanFace className="size-5" aria-hidden="true" />
                  {busy
                    ? 'Đang đối chiếu 3 khung hình…'
                    : `Quét ${scanMode === 'IN' ? 'Vào ca' : 'Ra ca'} ngay`}
                </button>
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-2xl bg-white/5 p-3 text-xs text-white/80">
                  <div>
                    <span className="block text-white/50">Điểm tương đồng</span>
                    <strong className="font-semibold tabular-nums">
                      {similarity > 0 ? `${(similarity * 100).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-white/50">Liveness (Người thật)</span>
                    <strong className="font-semibold tabular-nums">
                      {livenessScore !== null ? `${(livenessScore * 100).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                </div>
              </>
            }
            className="min-h-[620px] ring-1 ring-white/10"
          />
        </div>

        {/* Right Rail: Device Status + Scan Log */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-3xl border border-white/10 bg-[#12121a] p-5 text-white">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Trạng thái Kiosk đã đăng ký</h2>
              <ShieldCheck className="size-5 text-[#30d158]" aria-hidden="true" />
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="kiosk-device-id" className="text-white/65">
                  Mã thiết bị
                </label>
                <input
                  id="kiosk-device-id"
                  type="text"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="h-8 w-36 rounded-lg border border-white/15 bg-white/5 px-2.5 text-right font-mono text-xs text-white outline-none focus:border-white/40"
                />
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="flex items-center gap-1.5 text-white/65">
                  <MapPin className="size-3.5" aria-hidden="true" /> Định vị chi nhánh
                </span>
                <span className={cn('font-medium', gpsCoords ? 'text-[#30d158]' : 'text-[#ffd60a]')}>
                  {gpsCoords
                    ? `${gpsCoords.lat.toFixed(4)}, ${gpsCoords.lon.toFixed(4)}`
                    : 'Chờ cấp quyền GPS'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="text-white/65">Bộ nhận diện InsightFace</span>
                <span className={cn('font-medium', health?.engine_ready ? 'text-[#30d158]' : 'text-[#ffd60a]')}>
                  {health?.engine_ready
                    ? `Sẵn sàng (${health.gallery_size} mẫu)`
                    : 'Đang kiểm tra…'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="text-white/65">Chống giả mạo (Liveness)</span>
                <span className="font-medium text-white/90">
                  {health?.liveness_enabled
                    ? `Bật (${health.liveness_models.join(' + ') || 'ONNX'})`
                    : 'Theo cấu hình máy chủ'}
                </span>
              </div>

              <label className="flex cursor-pointer items-center gap-2 border-t border-white/10 pt-3 text-white/80">
                <input
                  type="checkbox"
                  checked={activeChallenge}
                  onChange={(e) => setActiveChallenge(e.target.checked)}
                  className="size-4 accent-[#30d158]"
                />
                <span>Yêu cầu chuyển động đầu nhẹ (Active Liveness)</span>
              </label>
            </div>
          </div>

          <div className="rounded-3xl border border-white/10 bg-[#12121a] p-5 text-white">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Nhật ký lượt quét phiên này</h2>
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs text-white/75">
                {logs.length} lượt
              </span>
            </div>

            {logs.length === 0 ? (
              <p className="py-10 text-center text-xs text-white/50">
                Kết quả các lượt quét vào/ra ca sẽ hiển thị trực tiếp tại đây.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {logs.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5"
                  >
                    <Avatar name={item.name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">{item.name}</p>
                      <p className="truncate text-xs text-white/60">{item.detail}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-xs font-medium tabular-nums text-white/85">
                        {item.time}
                      </span>
                      <Pill tone={item.ok ? 'success' : 'danger'}>
                        {item.ok ? (item.scanType === 'IN' ? 'Vào ca' : 'Ra ca') : 'Từ chối'}
                      </Pill>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
