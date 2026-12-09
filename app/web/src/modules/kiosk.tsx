import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Glasses,
  LogIn,
  LogOut,
  MapPin,
  Play,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UserCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { errorMessage, requestJSON } from '../shared/api';
import { FaceScannerShell } from '@/components/face-scanner-shell';
import { Avatar } from '@/components/avatar';
import { Pill } from '@/components/status-pill';
import { KIOSK_REASONS_VN } from '@/lib/constants';
import { measureSceneLighting, scaledDimensions } from '@/lib/face-capture';
import { cn } from '@/lib/utils';

type HealthStatus = {
  status: string;
  engine_ready: boolean;
  gallery_size: number;
  liveness_enabled: boolean;
  liveness_degraded: boolean;
  liveness_models: string[];
  face_parsing_ready?: boolean;
  biometric_encryption?: boolean;
  execution_providers?: string[];
  threshold: number;
  threshold_high?: number;
  threshold_low?: number;
};

type ChallengePrompt = {
  token: string;
  expected_motion: string;
  instruction_vn: string;
  expires_at: number;
};

type RecognizeResult = {
  matched: boolean;
  employee_id: string | null;
  full_name: string | null;
  similarity: number;
  reason: string;
  bbox: number[] | null;
  secondary_bboxes?: number[][];
  occlusions?: string[];
  occlusion_message?: string | null;
  eyewear?: string | null;
  lighting_condition?: string;
  lighting_adjusted?: boolean;
  threshold_zone?: string | null;
  challenge?: ChallengePrompt | null;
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
  'too_dark',
  'too_bright',
  'extreme_pose',
  'face_occluded',
  'occluded_mask',
  'occluded_sunglasses',
  'eyeglass_glare',
  'occluded_hair',
  'occluded_hand',
  'multiple_faces',
  'challenge_required',
  'engine_unavailable',
  'liveness_unavailable',
  'empty_gallery',
  'no_face',
]);

export function KioskPage() {
  const [scanMode, setScanMode] = useState<'IN' | 'OUT'>('IN');
  const [deviceId, setDeviceId] = useState('CN01-TB01');
  const [autoScan, setAutoScan] = useState(true);
  const [soundOn, setSoundOn] = useState(false);
  const [fillLightMode, setFillLightMode] = useState<'auto' | 'on' | 'off'>('auto');
  const [autoFillDetected, setAutoFillDetected] = useState(false);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<'idle' | 'accepted' | 'rejected'>('idle');
  const [similarity, setSimilarity] = useState(0);
  const [livenessScore, setLivenessScore] = useState<number | null>(null);
  const [activeChallenge, setActiveChallenge] = useState<ChallengePrompt | null>(null);
  const [challengeRemainingSec, setChallengeRemainingSec] = useState(0);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [eyewearBadge, setEyewearBadge] = useState<string | null>(null);

  const [title, setTitle] = useState('Đang chờ quét VÀO CA…');
  const [subtitle, setSubtitle] = useState(
    'Đứng vào vòng tròn trung tâm (chấp nhận kính cận; tự bỏ qua đồng nghiệp xếp hàng phía sau).',
  );
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [gpsNote, setGpsNote] = useState('Đang xác định vị trí GPS chi nhánh…');
  const [logs, setLogs] = useState<ScanLogItem[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerReadyRef = useRef(false);
  const stableTicksRef = useRef(0);
  const busyRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const activeChallengeRef = useRef<ChallengePrompt | null>(null);
  activeChallengeRef.current = activeChallenge;

  const fillLightActive =
    fillLightMode === 'on' || (fillLightMode === 'auto' && autoFillDetected);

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
          setSubtitle(
            'Không mở được camera. Vui lòng cấp quyền truy cập máy ảnh trên trình duyệt.',
          );
        }
      });

    return () => {
      cancelled = true;
      if (watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
      workerRef.current?.terminate();
      workerRef.current = null;
      workerReadyRef.current = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  // Countdown timer for active Step-Up Challenge
  useEffect(() => {
    if (!activeChallenge) {
      setChallengeRemainingSec(0);
      return;
    }
    const updateRemaining = () => {
      const left = Math.max(0, Math.ceil(activeChallenge.expires_at - Date.now() / 1000));
      setChallengeRemainingSec(left);
      if (left <= 0) {
        setActiveChallenge(null);
      }
    };
    updateRemaining();
    const timer = window.setInterval(updateRemaining, 350);
    return () => window.clearInterval(timer);
  }, [activeChallenge]);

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

  const drawOverlayBoxes = useCallback(
    (
      primaryBox: [number, number, number, number] | null,
      secondaryBoxes: [number, number, number, number][],
      contending: boolean,
    ) => {
      const canvas = overlayRef.current;
      if (!canvas) return;
      const w = canvas.clientWidth || 250;
      const h = canvas.clientHeight || 250;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);

      // Draw muted dashed boxes for background colleagues in queue
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = contending ? 'rgba(255, 214, 10, 0.85)' : 'rgba(255, 255, 255, 0.38)';
      for (const sb of secondaryBoxes) {
        ctx.strokeRect(sb[0] * w, sb[1] * h, sb[2] * w, sb[3] * h);
      }
      ctx.restore();

      // Draw crisp primary subject lock box
      if (primaryBox) {
        ctx.save();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = contending ? '#ffd60a' : '#30d158';
        ctx.strokeRect(
          primaryBox[0] * w,
          primaryBox[1] * h,
          primaryBox[2] * w,
          primaryBox[3] * h,
        );
        ctx.restore();
      }
    },
    [],
  );

  const performScan = useCallback(
    async (manualTrigger = false, challengeOverride?: ChallengePrompt | null) => {
      if (busyRef.current) return;
      if (!manualTrigger && Date.now() < cooldownUntilRef.current) return;
      if (!videoRef.current || !videoRef.current.videoWidth) return;
      if (!gpsCoords) {
        if (manualTrigger) setSubtitle(gpsNote);
        return;
      }

      const pendingChallenge =
        challengeOverride !== undefined ? challengeOverride : activeChallengeRef.current;
      const frameCount = pendingChallenge ? 5 : 3;
      const frameIntervalMs = pendingChallenge ? 230 : 90;

      busyRef.current = true;
      setBusy(true);
      try {
        const fd = new FormData();
        const canvas = document.createElement('canvas');
        for (let i = 0; i < frameCount; i++) {
          const vw = videoRef.current.videoWidth;
          const vh = videoRef.current.videoHeight;
          const dims = scaledDimensions(vw, vh, 640);
          canvas.width = dims.width;
          canvas.height = dims.height;
          canvas.getContext('2d')?.drawImage(videoRef.current, 0, 0, dims.width, dims.height);
          const blob = await new Promise<Blob | null>((r) =>
            canvas.toBlob(r, 'image/jpeg', 0.84),
          );
          if (!blob) return;
          fd.append('files', blob, `frame_${i}.jpg`);
          if (i + 1 < frameCount) {
            await new Promise((r) => window.setTimeout(r, frameIntervalMs));
          }
        }
        fd.append('device_id', deviceId.trim());
        fd.append('scan_type', scanMode);
        fd.append('lat', String(gpsCoords.lat));
        fd.append('lon', String(gpsCoords.lon));
        fd.append('fast_track', pendingChallenge ? 'false' : 'true');
        if (pendingChallenge?.token) {
          fd.append('challenge_token', pendingChallenge.token);
        }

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
        setEyewearBadge(
          res.eyewear === 'clear_eyeglasses'
            ? 'Đã nhận diện kính cận trong suốt (Hợp lệ)'
            : null,
        );

        // Step-Up Random Challenge issued by server!
        if (res.reason === 'challenge_required' && res.challenge) {
          setActiveChallenge(res.challenge);
          setLastOutcome('idle');
          setTitle('Xác thực người thật bổ sung');
          setSubtitle(res.challenge.instruction_vn);
          speak(res.challenge.instruction_vn);
          // Give the employee ~1.05s to read the Vietnamese prompt and begin the instructed motion
          window.setTimeout(() => {
            if (activeChallengeRef.current?.token === res.challenge?.token) {
              void performScan(true, res.challenge);
            }
          }, 1050);
          return;
        }

        if (pendingChallenge) {
          setActiveChallenge(null);
        }

        const ok = res.recorded === true;
        const empName = res.full_name || res.employee_id || 'Khách / Chưa khớp';
        const why =
          res.occlusion_message ||
          KIOSK_REASONS_VN[res.reason] ||
          res.reason ||
          'Từ chối chấm công';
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
          setConsecutiveFailures(0);
          setTitle(`${empName} · ${scanMode === 'IN' ? 'VÀO CA' : 'RA CA'}`);
          setSubtitle(
            `${info} · Độ khớp ${(res.similarity * 100).toFixed(1)}%${res.lighting_adjusted ? ' · Đã khôi phục sáng' : ''}`,
          );
          speak(`Xin chào ${empName}, ${info}`);
          // Short 1.5s queue cooldown so the next employee behind them can step in quickly
          cooldownUntilRef.current = Date.now() + 1500;
        } else {
          setLastOutcome('rejected');
          if (res.reason !== 'duplicate') {
            setConsecutiveFailures((prev) => prev + 1);
          }
          setTitle(res.reason === 'duplicate' ? empName : 'Chưa ghi nhận chấm công');
          setSubtitle(why);
          if (
            res.occlusions?.length ||
            res.reason === 'spoof' ||
            res.reason === 'multiple_faces'
          ) {
            speak(why);
          }
          cooldownUntilRef.current = Date.now() + 1800;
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
          if (activeChallengeRef.current) return;
          setLastOutcome('idle');
          setTitle(`Đang chờ quét ${scanMode === 'IN' ? 'VÀO CA' : 'RA CA'}…`);
          setSubtitle(
            'Đứng vào vòng tròn trung tâm (chấp nhận kính cận; tự bỏ qua đồng nghiệp xếp hàng phía sau).',
          );
        }, ok ? 2600 : 2400);
      } catch (e) {
        setLastOutcome('rejected');
        setTitle('Tạm dừng nhận diện');
        setSubtitle(errorMessage(e));
        cooldownUntilRef.current = Date.now() + 3200;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [deviceId, gpsCoords, gpsNote, scanMode, speak],
  );

  // Web Worker Smart Trigger & Local Multi-Face / Lighting Monitor
  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    let timerId: number | null = null;

    const worker = new Worker('/js/face-worker.js');
    workerRef.current = worker;
    const probeCanvas = document.createElement('canvas');
    const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

    worker.onmessage = ({ data }) => {
      if (cancelled) return;
      if (data?.type === 'ready') {
        workerReadyRef.current = true;
      }
    };
    worker.onerror = () => {
      workerReadyRef.current = false;
    };
    worker.postMessage({ type: 'init' });

    const monitorTick = async () => {
      if (cancelled) return;
      if (
        videoRef.current &&
        videoRef.current.videoWidth > 0 &&
        probeCtx &&
        workerRef.current &&
        workerReadyRef.current &&
        !busyRef.current
      ) {
        const vw = videoRef.current.videoWidth;
        const vh = videoRef.current.videoHeight;
        const dims = scaledDimensions(vw, vh, 480);
        probeCanvas.width = dims.width;
        probeCanvas.height = dims.height;
        probeCtx.drawImage(videoRef.current, 0, 0, dims.width, dims.height);

        try {
          const bitmap = await createImageBitmap(probeCanvas);
          const summary = await new Promise<{
            count: number;
            competingCount?: number;
            bbox?: [number, number, number, number];
            secondaryBboxes?: [number, number, number, number][];
          }>((resolve, reject) => {
            if (!workerRef.current) return reject(new Error('closed'));
            const handler = ({ data }: MessageEvent) => {
              if (data?.type === 'frame') {
                workerRef.current?.removeEventListener('message', handler);
                resolve(data);
              } else if (data?.type === 'error') {
                workerRef.current?.removeEventListener('message', handler);
                reject(new Error(data.message));
              }
            };
            workerRef.current.addEventListener('message', handler);
            workerRef.current.postMessage(
              { type: 'frame', image: bitmap, timestamp: Math.round(performance.now()) },
              [bitmap],
            );
          });

          if (summary.count === 0 || !summary.bbox) {
            stableTicksRef.current = 0;
            drawOverlayBoxes(null, [], false);
          } else {
            const contending = (summary.competingCount ?? 1) > 1;
            drawOverlayBoxes(summary.bbox, summary.secondaryBboxes ?? [], contending);

            const pxBox: [number, number, number, number] = [
              summary.bbox[0] * dims.width,
              summary.bbox[1] * dims.height,
              summary.bbox[2] * dims.width,
              summary.bbox[3] * dims.height,
            ];
            const light = measureSceneLighting(probeCanvas, pxBox);
            setAutoFillDetected(light.needsFillLight);

            if (contending) {
              stableTicksRef.current = 0;
              setTitle('Phát hiện nhiều người đứng ngang nhau');
              setSubtitle(
                'Vui lòng từng người bước vào vòng tròn trung tâm để hệ thống khóa đúng khuôn mặt.',
              );
            } else {
              stableTicksRef.current += 1;
              if (
                autoScan &&
                !activeChallengeRef.current &&
                stableTicksRef.current >= 2 &&
                Date.now() >= cooldownUntilRef.current
              ) {
                stableTicksRef.current = 0;
                void performScan(false);
              }
            }
          }
        } catch {
          // Fallback silently if worker frame dropped
        }
      } else if (
        autoScan &&
        !workerReadyRef.current &&
        !busyRef.current &&
        Date.now() >= cooldownUntilRef.current
      ) {
        // Graceful fallback interval if WebAssembly worker is still loading
        void performScan(false);
      }

      if (!cancelled) {
        timerId = window.setTimeout(
          () => void monitorTick(),
          workerReadyRef.current ? 160 : 1100,
        );
      }
    };

    timerId = window.setTimeout(() => void monitorTick(), 300);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      worker.terminate();
      workerReadyRef.current = false;
    };
  }, [autoScan, cameraOn, drawOverlayBoxes, performScan]);

  function switchMode(next: 'IN' | 'OUT') {
    setScanMode(next);
    setLastOutcome('idle');
    setActiveChallenge(null);
    cooldownUntilRef.current = 0;
    setTitle(`Đang chờ quét ${next === 'IN' ? 'VÀO CA' : 'RA CA'}…`);
    setSubtitle(
      'Đứng vào vòng tròn trung tâm (chấp nhận kính cận; tự bỏ qua đồng nghiệp xếp hàng phía sau).',
    );
  }

  function cycleFillLightMode() {
    setFillLightMode((prev) => (prev === 'auto' ? 'on' : prev === 'on' ? 'off' : 'auto'));
  }

  const alertBanner = activeChallenge ? (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-2xl border border-amber-400/60 bg-amber-500/20 px-3.5 py-2.5 text-left text-xs text-amber-100"
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
        <div>
          <p className="font-semibold text-white">Thử thách chống video giả mạo</p>
          <p className="mt-0.5 text-amber-100">{activeChallenge.instruction_vn}</p>
        </div>
      </div>
      <span className="shrink-0 rounded-full bg-black/35 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-amber-200">
        {challengeRemainingSec}s
      </span>
    </div>
  ) : consecutiveFailures >= 3 ? (
    <div
      role="alert"
      className={cn(
        'flex items-start justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left text-xs',
        fillLightActive
          ? 'border-red-400 bg-red-50 text-red-950'
          : 'border-red-500/45 bg-red-500/15 text-red-100',
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" aria-hidden="true" />
        <div>
          <p className="font-semibold">Quét chưa thành công {consecutiveFailures} lần liên tiếp</p>
          <p className="mt-0.5 opacity-90">
            Nếu khuôn mặt đang dán băng y tế hoặc camera chi nhánh gặp sự cố, vui lòng liên hệ{' '}
            <strong>Quản lý chi nhánh</strong> để xác nhận chấm công thủ công (có ghi nhận kiểm toán).
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setConsecutiveFailures(0)}
        className="shrink-0 cursor-pointer rounded-lg bg-black/20 px-2 py-1 text-[11px] font-medium hover:bg-black/30"
      >
        Đã hiểu
      </button>
    </div>
  ) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight text-white outline-none"
          >
            Chấm công tại kiosk
          </h1>
          <p className="mt-1 text-sm text-white/65">
            Fast-Track nhận diện &lt; 0.8s, tự bù sáng ngược sáng, phân biệt kính cận/kính râm/khẩu trang và chống giả mạo thích ứng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={cycleFillLightMode}
            className={cn(
              'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors',
              fillLightActive
                ? 'bg-amber-400/25 text-amber-200'
                : 'bg-white/10 text-white/80 hover:bg-white/15',
            )}
          >
            <Sun className="size-3.5" aria-hidden="true" />
            Bù sáng:{' '}
            {fillLightMode === 'auto'
              ? autoFillDetected
                ? 'Tự động (Đang bật)'
                : 'Tự động'
              : fillLightMode === 'on'
                ? 'Luôn bật'
                : 'Tắt'}
          </button>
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
        <div className="lg:col-span-7">
          <FaceScannerShell
            videoRef={videoRef}
            overlayRef={overlayRef}
            cameraOn={cameraOn}
            scanning={busy}
            fillLight={fillLightActive}
            success={lastOutcome === 'accepted'}
            rejected={lastOutcome === 'rejected'}
            progress={busy ? 0.7 : similarity}
            title={title}
            subtitle={subtitle}
            note={!gpsCoords ? gpsNote : eyewearBadge}
            alertBanner={alertBanner}
            headerLeft={
              <div
                role="radiogroup"
                aria-label="Chế độ chấm công"
                className={cn(
                  'inline-flex rounded-full p-1 text-sm',
                  fillLightActive ? 'bg-black/10' : 'bg-white/10',
                )}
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
                        ? fillLightActive
                          ? 'bg-neutral-900 text-white'
                          : 'bg-white text-black'
                        : fillLightActive
                          ? 'text-neutral-700 hover:text-black'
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
                  className={cn(
                    'flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full text-[15px] font-semibold transition-opacity disabled:opacity-45',
                    fillLightActive
                      ? 'bg-neutral-900 text-white hover:bg-neutral-800'
                      : 'bg-white text-black hover:bg-white/90',
                  )}
                >
                  <ScanFace className="size-5" aria-hidden="true" />
                  {busy
                    ? activeChallenge
                      ? 'Đang kiểm tra chuyển động thử thách…'
                      : 'Đang xác thực Fast-Track…'
                    : activeChallenge
                      ? 'Thực hiện thử thách & Quét ngay'
                      : `Quét ${scanMode === 'IN' ? 'Vào ca' : 'Ra ca'} ngay`}
                </button>
                <div
                  className={cn(
                    'mt-2 grid grid-cols-2 gap-2 rounded-2xl p-3 text-xs',
                    fillLightActive ? 'bg-black/6 text-neutral-800' : 'bg-white/5 text-white/80',
                  )}
                >
                  <div>
                    <span className="block opacity-60">Điểm tương đồng</span>
                    <strong className="font-semibold tabular-nums">
                      {similarity > 0 ? `${(similarity * 100).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                  <div>
                    <span className="block opacity-60">Liveness (Người thật)</span>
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
                  className="h-8 w-36 rounded-lg border border-white/15 bg-white/5 px-2.5 text-right font-mono text-xs text-white outline-none focus-visible:border-white/50"
                />
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="flex items-center gap-1.5 text-white/65">
                  <MapPin className="size-3.5" aria-hidden="true" /> Định vị chi nhánh
                </span>
                <span
                  className={cn('font-medium', gpsCoords ? 'text-[#30d158]' : 'text-[#ffd60a]')}
                >
                  {gpsCoords
                    ? `${gpsCoords.lat.toFixed(4)}, ${gpsCoords.lon.toFixed(4)}`
                    : 'Chờ cấp quyền GPS'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="text-white/65">Bộ nhận diện & RAM Cache</span>
                <span
                  className={cn(
                    'font-medium',
                    health?.engine_ready ? 'text-[#30d158]' : 'text-[#ffd60a]',
                  )}
                >
                  {health?.engine_ready
                    ? `Sẵn sàng (${health.gallery_size} hồ sơ)`
                    : 'Đang kiểm tra…'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="flex items-center gap-1.5 text-white/65">
                  <Glasses className="size-3.5" aria-hidden="true" /> Phân tích kính & vật che
                </span>
                <span className="font-medium text-white/90">
                  {health?.face_parsing_ready
                    ? 'BiSeNet ONNX + Độ xuyên sáng mắt'
                    : 'Kiểm tra che khuất tiêu chuẩn'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="flex items-center gap-1.5 text-white/65">
                  <UserCheck className="size-3.5" aria-hidden="true" /> Đa người & Chống giả mạo
                </span>
                <span
                  className={cn(
                    'font-medium',
                    health?.liveness_degraded ? 'text-[#ff453a]' : 'text-white/90',
                  )}
                >
                  {health?.liveness_degraded
                    ? 'Thiếu model — tạm dừng chấm công'
                    : 'Khóa 1 người chính + Step-Up Liveness'}
                </span>
              </div>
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
