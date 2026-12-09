import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  CheckCircle2,
  Glasses,
  RotateCcw,
  ScanFace,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { createIdempotencyKey, errorMessage, requestJSON } from '../shared/api';
import { ErrorNotice, Loading, PageHeading, StatusNotice } from '../shared/ui';
import { Card } from '@/components/stat-card';
import { Avatar } from '@/components/avatar';
import { FaceStatusPill } from '@/components/status-pill';
import { FaceScannerShell } from '@/components/face-scanner-shell';
import { selectClassName } from '@/components/ui/form-controls';
import { formatBranchShort, KIOSK_REASONS_VN } from '@/lib/constants';
import {
  bestPair,
  bestSingle,
  classifyPose,
  faceQuality,
  FAST_ENROLL_POSES,
  FAST_POSE_TARGETS,
  FAST_TOTAL_SAMPLES,
  POSE_LABELS,
  relativePose,
  scaledDimensions,
  type CandidateFrame,
  type FastPoseKey,
  type PoseAngles,
} from '@/lib/face-capture';
import { cn } from '@/lib/utils';

type EmployeeItem = {
  employee_id: string;
  full_name: string;
  branch_id: string;
  role_vn: string;
  employment_status: string;
  has_face: boolean;
  face_status: string;
};

type EnrollmentOptions = {
  consent_version: string;
  consent_text: string;
  samples_per_pose: number;
  min_samples?: number;
};

type EnrollmentSessionView = {
  session_id: string;
  employee_id: string;
  status: 'capturing' | 'ready_to_commit' | 'committed' | string;
  pose_counts: Record<string, number>;
  sample_count?: number;
  ready: boolean;
  baseline?: PoseAngles;
  rejected_samples?: { pose: string; reasons: string[] }[];
};

type VerifyPreviewResult = {
  matched: boolean;
  employee_id: string | null;
  full_name: string | null;
  similarity: number;
  verified_expected: boolean;
  reason: string;
  occlusion_message?: string | null;
};

export function EnrollmentPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialEmpId = searchParams.get('employee_id') ?? '';

  const [options, setOptions] = useState<EnrollmentOptions | null>(null);
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [faceFilter, setFaceFilter] = useState('');
  const [selected, setSelected] = useState<EmployeeItem | null>(null);

  const [consent, setConsent] = useState(false);
  const [session, setSession] = useState<EnrollmentSessionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [autoFillLight, setAutoFillLight] = useState(false);

  const [guideTitle, setGuideTitle] = useState('Chọn nhân viên để bắt đầu');
  const [guideSubtitle, setGuideSubtitle] = useState(
    'Quét mượt 3 hướng ngang (Nhìn thẳng, Trái, Phải — 5 mẫu trong ~4–6 giây). Được phép đeo kính cận trong suốt.',
  );
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [verifyResult, setVerifyResult] = useState<VerifyPreviewResult | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const activeRunRef = useRef(0);
  const baselineRef = useRef<PoseAngles | null>(null);
  const candidatesRef = useRef<Record<FastPoseKey, CandidateFrame[]>>({
    front: [],
    left: [],
    right: [],
  });
  const pendingCountsRef = useRef<Record<FastPoseKey, number>>({
    front: 0,
    left: 0,
    right: 0,
  });
  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const sessionRef = useRef<EnrollmentSessionView | null>(null);
  sessionRef.current = session;

  const stopHardware = useCallback(() => {
    activeRunRef.current += 1;
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    workerRef.current?.terminate();
    workerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setScanning(false);
    setCameraOn(false);
    setAutoFillLight(false);
  }, []);

  useEffect(() => () => stopHardware(), [stopHardware]);

  const loadDirectory = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({ page: '1', page_size: '50' });
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (faceFilter) params.set('face_status', faceFilter);
      try {
        const [opts, list] = await Promise.all([
          options
            ? Promise.resolve(options)
            : requestJSON<EnrollmentOptions>('/api/employees/options', { signal }),
          requestJSON<{ items: EmployeeItem[] }>(`/api/employees?${params.toString()}`, { signal }),
        ]);
        if (!options) setOptions(opts);
        setEmployees(list.items);
        if (initialEmpId && !selected) {
          const match = list.items.find((e) => e.employee_id === initialEmpId.toUpperCase());
          if (match) {
            setSelected(match);
            setGuideTitle(`Sẵn sàng đăng ký cho ${match.full_name}`);
          } else {
            const detail = await requestJSON<EmployeeItem>(
              `/api/employees/${encodeURIComponent(initialEmpId)}`,
              { signal },
            ).catch(() => null);
            if (detail) {
              setSelected(detail);
              setGuideTitle(`Sẵn sàng đăng ký cho ${detail.full_name}`);
            }
          }
        }
      } catch (e) {
        if (!signal?.aborted) setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [faceFilter, initialEmpId, options, searchQuery, selected],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDirectory(controller.signal);
    return () => controller.abort();
  }, [loadDirectory]);

  function selectEmployee(emp: EmployeeItem) {
    stopHardware();
    setSelected(emp);
    setSession(null);
    setVerifyResult(null);
    setMessage('');
    setError('');
    setCameraNote(null);
    pendingCountsRef.current = { front: 0, left: 0, right: 0 };
    setSearchParams({ employee_id: emp.employee_id }, { replace: true });
    setGuideTitle(`Sẵn sàng đăng ký cho ${emp.full_name}`);
    setGuideSubtitle(
      'Xác nhận đồng ý dữ liệu sinh trắc học rồi bấm Bắt đầu quét nhanh 3 hướng (~4–6 giây).',
    );
  }

  function effectivePoseCount(pose: FastPoseKey, counts?: Record<string, number>): number {
    return (counts?.[pose] ?? 0) + pendingCountsRef.current[pose];
  }

  function nextNeededPose(counts: Record<string, number> | undefined): FastPoseKey | null {
    for (const pose of FAST_ENROLL_POSES) {
      if (effectivePoseCount(pose, counts) < FAST_POSE_TARGETS[pose]) {
        return pose;
      }
    }
    return null;
  }

  async function initPoseWorker(): Promise<Worker> {
    return new Promise((resolve, reject) => {
      const worker = new Worker('/js/face-worker.js');
      const timeout = window.setTimeout(() => {
        worker.terminate();
        reject(new Error('Quá thời gian khởi tạo MediaPipe FaceLandmarker'));
      }, 20000);
      worker.onerror = (ev) => {
        window.clearTimeout(timeout);
        worker.terminate();
        reject(new Error(ev.message || 'Lỗi Web Worker nhận diện hướng mặt'));
      };
      worker.onmessage = ({ data }) => {
        if (data?.type === 'ready') {
          window.clearTimeout(timeout);
          resolve(worker);
        } else if (data?.type === 'error') {
          window.clearTimeout(timeout);
          worker.terminate();
          reject(new Error(data.message || 'Không nạp được model hướng mặt'));
        }
      };
      worker.postMessage({ type: 'init' });
    });
  }

  async function uploadPoseFrames(
    empId: string,
    sessId: string,
    pose: FastPoseKey,
    frames: CandidateFrame[],
  ) {
    const fd = new FormData();
    const manifest = frames.map((item, idx) => {
      const sampleId = crypto.randomUUID();
      fd.append('files', item.blob, `${pose}_${idx}.jpg`);
      return {
        sample_id: sampleId,
        pose,
        captured_at: item.captured_at,
      };
    });
    fd.append('manifest', JSON.stringify(manifest));
    return requestJSON<EnrollmentSessionView>(
      `/api/employees/${encodeURIComponent(empId)}/face/sessions/${encodeURIComponent(sessId)}/samples`,
      { method: 'POST', body: fd },
    );
  }

  function enqueuePoseUpload(
    empId: string,
    sessId: string,
    pose: FastPoseKey,
    frames: CandidateFrame[],
    runId: number,
  ) {
    pendingCountsRef.current[pose] += frames.length;
    uploadQueueRef.current = uploadQueueRef.current
      .then(async () => {
        try {
          const updated = await uploadPoseFrames(empId, sessId, pose, frames);
          pendingCountsRef.current[pose] = Math.max(
            0,
            pendingCountsRef.current[pose] - frames.length,
          );
          if (activeRunRef.current !== runId && updated.status !== 'ready_to_commit') {
            setSession(updated);
            sessionRef.current = updated;
            return;
          }
          setSession(updated);
          sessionRef.current = updated;
          if (updated.baseline && typeof updated.baseline.yaw === 'number') {
            baselineRef.current = updated.baseline;
          }
          if (updated.rejected_samples?.length) {
            const firstReason = updated.rejected_samples[0]?.reasons?.[0] ?? '';
            const vnReason =
              KIOSK_REASONS_VN[firstReason] ||
              `Cần chụp lại hướng ${POSE_LABELS[pose]} rõ nét, không che khuất`;
            setCameraNote(vnReason);
          }
          if (updated.status === 'ready_to_commit') {
            stopHardware();
            setGuideTitle('Đã thu đủ 5 mẫu cho 3 hướng chính!');
            setGuideSubtitle('Bấm "Lưu & Kích hoạt đăng ký khuôn mặt" bên dưới để hoàn tất.');
          }
        } catch (uploadErr) {
          pendingCountsRef.current[pose] = Math.max(
            0,
            pendingCountsRef.current[pose] - frames.length,
          );
          setError(errorMessage(uploadErr));
        }
      })
      .catch(() => undefined);
  }

  async function startCapture() {
    if (!selected || !options || !consent || busy || scanning) return;
    setError('');
    setMessage('');
    setVerifyResult(null);
    setCameraNote(null);
    setBusy(true);

    const runId = ++activeRunRef.current;
    try {
      let currentSession = session;
      if (!currentSession || currentSession.status === 'committed') {
        currentSession = await requestJSON<EnrollmentSessionView>(
          `/api/employees/${encodeURIComponent(selected.employee_id)}/face/sessions`,
          {
            method: 'POST',
            headers: { 'Idempotency-Key': createIdempotencyKey() },
            body: { consent: true, consent_version: options.consent_version },
          },
        );
        setSession(currentSession);
        sessionRef.current = currentSession;
      }

      baselineRef.current =
        currentSession.baseline && typeof currentSession.baseline.yaw === 'number'
          ? currentSession.baseline
          : null;
      candidatesRef.current = { front: [], left: [], right: [] };
      pendingCountsRef.current = { front: 0, left: 0, right: 0 };

      setGuideTitle('Đang khởi động camera & bộ đo góc mặt…');
      setGuideSubtitle('Vui lòng cho phép trình duyệt truy cập camera.');

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (activeRunRef.current !== runId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraOn(true);

      const worker = await initPoseWorker();
      if (activeRunRef.current !== runId) {
        worker.terminate();
        return;
      }
      workerRef.current = worker;
      setScanning(true);
      setBusy(false);

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const step = async () => {
        if (activeRunRef.current !== runId || !videoRef.current || !ctx || !workerRef.current) {
          return;
        }
        const activeSession = sessionRef.current;
        const targetPose = nextNeededPose(activeSession?.pose_counts);
        if (!targetPose) {
          setGuideTitle('Đang đồng bộ mẫu cuối lên máy chủ…');
          setGuideSubtitle('Giữ nguyên trong giây lát.');
          loopTimerRef.current = window.setTimeout(() => void step(), 180);
          return;
        }

        setGuideTitle(`Hướng cần thu: ${POSE_LABELS[targetPose]}`);
        setGuideSubtitle(
          'Quay đầu nhẹ liên tục theo hướng dẫn — hệ thống tự chụp và gửi nền không dừng camera.',
        );

        const vw = videoRef.current.videoWidth;
        const vh = videoRef.current.videoHeight;
        if (vw > 0 && vh > 0) {
          const dims = scaledDimensions(vw, vh, 640);
          canvas.width = dims.width;
          canvas.height = dims.height;
          ctx.drawImage(videoRef.current, 0, 0, dims.width, dims.height);

          try {
            const bitmap = await createImageBitmap(canvas);
            const analysis = await new Promise<{
              count: number;
              angles?: PoseAngles;
              bbox?: [number, number, number, number];
            }>((resolve, reject) => {
              if (!workerRef.current) return reject(new Error('worker_closed'));
              workerRef.current.onmessage = ({ data }) =>
                data?.type === 'error' ? reject(new Error(data.message)) : resolve(data);
              workerRef.current.postMessage(
                { type: 'frame', image: bitmap, timestamp: Math.round(performance.now()) },
                [bitmap],
              );
            });

            if (analysis.count === 0) {
              setCameraNote('Không thấy khuôn mặt trong khung.');
            } else if (analysis.count > 1) {
              setCameraNote('Chỉ để một người đứng trong khung hình khi đăng ký.');
            } else if (analysis.angles && analysis.bbox) {
              const pxBox: [number, number, number, number] = [
                analysis.bbox[0] * dims.width,
                analysis.bbox[1] * dims.height,
                analysis.bbox[2] * dims.width,
                analysis.bbox[3] * dims.height,
              ];
              const q = faceQuality(canvas, pxBox);
              if (!q.valid) {
                if (q.needsFillLight) setAutoFillLight(true);
                setCameraNote(q.reason);
              } else {
                setAutoFillLight(q.lighting.needsFillLight);
                const rel =
                  targetPose === 'front' && !baselineRef.current
                    ? analysis.angles
                    : relativePose(analysis.angles, baselineRef.current);
                const detected = classifyPose(rel);
                if (detected !== targetPose) {
                  setCameraNote(`Hãy chuyển sang tư thế: ${POSE_LABELS[targetPose]}`);
                } else {
                  setCameraNote(null);
                  const blob = await new Promise<Blob | null>((r) =>
                    canvas.toBlob(r, 'image/jpeg', 0.88),
                  );
                  if (blob && activeSession) {
                    if (targetPose === 'front' && !baselineRef.current) {
                      baselineRef.current = analysis.angles;
                    }
                    const frame: CandidateFrame = {
                      blob,
                      url: '',
                      captured_at: Date.now() / 1000,
                      angles: rel,
                      absolute: analysis.angles,
                      fingerprint: q.fingerprint,
                      score: q.score,
                    };
                    const bucket = [...candidatesRef.current[targetPose], frame].slice(-8);
                    candidatesRef.current[targetPose] = bucket;

                    const needed =
                      FAST_POSE_TARGETS[targetPose] -
                      effectivePoseCount(targetPose, activeSession.pose_counts);

                    if (needed >= 2) {
                      const pair = bestPair(bucket, targetPose);
                      if (pair) {
                        candidatesRef.current[targetPose] = [];
                        enqueuePoseUpload(
                          selected.employee_id,
                          activeSession.session_id,
                          targetPose,
                          pair,
                          runId,
                        );
                      }
                    } else if (needed === 1) {
                      const single = bestSingle(bucket);
                      if (single) {
                        candidatesRef.current[targetPose] = [];
                        enqueuePoseUpload(
                          selected.employee_id,
                          activeSession.session_id,
                          targetPose,
                          [single],
                          runId,
                        );
                      }
                    }
                  }
                }
              }
            }
          } catch {
            // Ignore transient frame errors while loop is active
          }
        }

        if (activeRunRef.current === runId) {
          loopTimerRef.current = window.setTimeout(() => void step(), 150);
        }
      };

      void step();
    } catch (e) {
      stopHardware();
      setBusy(false);
      setError(errorMessage(e));
    }
  }

  async function commitEnrollment() {
    if (!selected || !session || busy) return;
    setBusy(true);
    setError('');
    try {
      await uploadQueueRef.current;
      const committedSession = await requestJSON<EnrollmentSessionView>(
        `/api/employees/${encodeURIComponent(selected.employee_id)}/face/sessions/${encodeURIComponent(session.session_id)}/commit`,
        { method: 'POST' },
      );
      setSession(committedSession);
      setMessage(
        `Đã mã hoá AES-256-GCM vector khuôn mặt, xoá ảnh crop tạm và kích hoạt cho ${selected.full_name}.`,
      );
      setGuideTitle('Đã đăng ký khuôn mặt thành công');
      setGuideSubtitle('Bạn có thể bấm Kiểm tra nhận diện thử để xác minh ngay trên camera.');
      await loadDirectory();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancelSession() {
    stopHardware();
    pendingCountsRef.current = { front: 0, left: 0, right: 0 };
    if (!selected || !session || session.status === 'committed') {
      setSession(null);
      return;
    }
    setBusy(true);
    try {
      await requestJSON(
        `/api/employees/${encodeURIComponent(selected.employee_id)}/face/sessions/${encodeURIComponent(session.session_id)}`,
        { method: 'DELETE' },
      );
      setSession(null);
      setMessage('Đã hủy phiên thu nhận khuôn mặt hiện tại.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runVerifyPreview() {
    if (!selected || busy) return;
    setBusy(true);
    setError('');
    setVerifyResult(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraOn(true);
      setGuideTitle('Đang chụp nhanh 3 khung hình kiểm tra…');
      await new Promise((r) => window.setTimeout(r, 380));

      const fd = new FormData();
      const canvas = document.createElement('canvas');
      for (let i = 0; i < 3; i++) {
        const vw = videoRef.current?.videoWidth || 640;
        const vh = videoRef.current?.videoHeight || 480;
        const dims = scaledDimensions(vw, vh, 640);
        canvas.width = dims.width;
        canvas.height = dims.height;
        canvas.getContext('2d')?.drawImage(videoRef.current!, 0, 0, dims.width, dims.height);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
        if (blob) fd.append('files', blob, `verify_${i}.jpg`);
        if (i < 2) await new Promise((r) => window.setTimeout(r, 110));
      }
      stopHardware();
      const res = await requestJSON<VerifyPreviewResult>(
        `/api/employees/${encodeURIComponent(selected.employee_id)}/face/verify-preview`,
        { method: 'POST', body: fd },
      );
      setVerifyResult(res);
      setGuideTitle(
        res.verified_expected ? 'Đối chiếu khớp chính xác!' : 'Chưa khớp nhân viên mong đợi',
      );
      setGuideSubtitle(
        res.occlusion_message ||
          `Độ tương đồng: ${(res.similarity * 100).toFixed(1)}% · Mã kết quả: ${KIOSK_REASONS_VN[res.reason] || res.reason || 'ok'}`,
      );
    } catch (e) {
      stopHardware();
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const totalCollected = FAST_ENROLL_POSES.reduce(
    (sum, p) => sum + Math.min(FAST_POSE_TARGETS[p], session?.pose_counts?.[p] ?? 0),
    0,
  );
  const progress = totalCollected / FAST_TOTAL_SAMPLES;
  const readyToCommit = session?.status === 'ready_to_commit';
  const committed = session?.status === 'committed';

  return (
    <div className="space-y-5">
      <PageHeading
        title="Đăng ký khuôn mặt"
        description="Quét mượt 3 hướng ngang (5 mẫu trong ~4–6 giây), hỗ trợ người đeo kính cận, tự bù sáng màn hình và mã hoá vector AES-256-GCM."
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} /> : null}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <Card title="1. Chọn nhân viên" description="Chỉ đăng ký cho nhân viên đang làm việc.">
            <div className="mb-3 flex gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm tên hoặc mã NV…"
                  aria-label="Tìm nhân viên đăng ký khuôn mặt"
                  className="h-9 w-full rounded-lg border border-input bg-background pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/45"
                />
              </div>
              <select
                aria-label="Lọc trạng thái khuôn mặt"
                value={faceFilter}
                onChange={(e) => setFaceFilter(e.target.value)}
                className={cn(selectClassName, 'h-9 w-40 text-xs')}
              >
                <option value="">Tất cả</option>
                <option value="missing">Chưa có mẫu</option>
                <option value="registered">Đã có mẫu</option>
              </select>
            </div>

            {loading ? (
              <Loading>Đang tải danh sách…</Loading>
            ) : (
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {employees.map((emp) => {
                  const active = selected?.employee_id === emp.employee_id;
                  return (
                    <button
                      key={emp.employee_id}
                      type="button"
                      disabled={scanning || busy}
                      onClick={() => selectEmployee(emp)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors',
                        active
                          ? 'border-primary bg-accent/65'
                          : 'border-transparent bg-muted/40 hover:bg-muted',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={emp.full_name} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{emp.full_name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {formatBranchShort(emp.branch_id)} · {emp.role_vn}
                          </span>
                        </span>
                      </span>
                      <FaceStatusPill hasFace={emp.has_face} faceStatus={emp.face_status} />
                    </button>
                  );
                })}
                {employees.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Không có nhân viên phù hợp.
                  </p>
                ) : null}
              </div>
            )}
          </Card>

          <Card title="2. Xác nhận đồng ý & Tiến độ 3 hướng chính (5 mẫu)">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border bg-muted/35 p-3 text-xs leading-relaxed text-foreground">
              <input
                type="checkbox"
                checked={consent}
                disabled={scanning || busy}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span>
                {options?.consent_text ??
                  'Tôi đồng ý thu nhận và lưu vector khuôn mặt đã mã hoá để đăng ký nhận diện và chấm công tại đơn vị.'}
              </span>
            </label>

            <div className="mt-3 flex items-start gap-2 rounded-xl border border-info/25 bg-info/8 p-2.5 text-xs text-muted-foreground">
              <Glasses className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                <strong>Chấp nhận kính cận trong suốt:</strong> Nhân viên bị cận có thể đeo kính cận
                bình thường. Vui lòng tháo khẩu trang, tháo kính râm và vén tóc khỏi vùng mắt.
              </span>
            </div>

            <ul className="mt-4 grid grid-cols-3 gap-2">
              {FAST_ENROLL_POSES.map((pose) => {
                const target = FAST_POSE_TARGETS[pose];
                const count = Math.min(target, session?.pose_counts?.[pose] ?? 0);
                const done = count >= target;
                return (
                  <li
                    key={pose}
                    className={cn(
                      'flex items-center justify-between rounded-xl border px-3 py-2 text-xs',
                      done
                        ? 'border-success/35 bg-success/10 text-[oklch(0.38_0.12_152)]'
                        : 'bg-card',
                    )}
                  >
                    <span className="font-medium">{POSE_LABELS[pose]}</span>
                    <span className="font-semibold tabular-nums">
                      {count}/{target}
                    </span>
                  </li>
                );
              })}
            </ul>

            {verifyResult ? (
              <div
                className={cn(
                  'mt-4 rounded-xl border p-3 text-xs',
                  verifyResult.verified_expected
                    ? 'border-success/30 bg-success/10 text-[oklch(0.38_0.12_152)]'
                    : 'border-warning/40 bg-warning/15 text-foreground',
                )}
              >
                <p className="font-semibold">
                  {verifyResult.verified_expected
                    ? `Khớp chính xác: ${verifyResult.full_name} (${(verifyResult.similarity * 100).toFixed(1)}%)`
                    : verifyResult.occlusion_message ||
                      `Chưa khớp (${KIOSK_REASONS_VN[verifyResult.reason] || verifyResult.reason || 'thử lại'})`}
                </p>
              </div>
            ) : null}
          </Card>
        </div>

        <div className="lg:col-span-7">
          <FaceScannerShell
            videoRef={videoRef}
            cameraOn={cameraOn}
            scanning={scanning}
            fillLight={autoFillLight}
            success={Boolean(committed || readyToCommit)}
            progress={progress}
            title={guideTitle}
            subtitle={guideSubtitle}
            note={cameraNote}
            headerLeft={
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium',
                  autoFillLight ? 'bg-black/10 text-black' : 'bg-white/10 text-white',
                )}
              >
                <ShieldCheck className="size-3.5 text-[#22a947]" aria-hidden="true" />
                {selected ? `${selected.full_name} · ${selected.employee_id}` : 'Chưa chọn nhân viên'}
              </span>
            }
            footer={
              <>
                {readyToCommit ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void commitEnrollment()}
                    className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#30d158] text-[15px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <CheckCircle2 className="size-5" aria-hidden="true" />
                    {busy ? 'Đang mã hoá & kích hoạt…' : 'Lưu & Kích hoạt đăng ký khuôn mặt'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!selected || !consent || busy || scanning}
                    onClick={() => void startCapture()}
                    className={cn(
                      'flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full text-[15px] font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-45',
                      autoFillLight
                        ? 'bg-neutral-900 text-white hover:bg-neutral-800'
                        : 'bg-white text-black hover:bg-white/90',
                    )}
                  >
                    <ScanFace className="size-5" aria-hidden="true" />
                    {scanning
                      ? `Đang quét mượt (${totalCollected}/${FAST_TOTAL_SAMPLES})…`
                      : committed
                        ? 'Đăng ký lại khuôn mặt'
                        : 'Bắt đầu quét nhanh 3 hướng'}
                  </button>
                )}

                <div className="flex gap-2">
                  {scanning || (session && session.status !== 'committed') ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void cancelSession()}
                      className={cn(
                        'flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-medium',
                        autoFillLight
                          ? 'bg-black/10 text-black hover:bg-black/15'
                          : 'bg-white/10 text-white hover:bg-white/15',
                      )}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      Hủy phiên quét
                    </button>
                  ) : null}

                  {selected?.has_face || committed ? (
                    <button
                      type="button"
                      disabled={busy || scanning}
                      onClick={() => void runVerifyPreview()}
                      className={cn(
                        'flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-medium disabled:opacity-45',
                        autoFillLight
                          ? 'bg-black/10 text-black hover:bg-black/15'
                          : 'bg-white/10 text-white hover:bg-white/15',
                      )}
                    >
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      Kiểm tra nhận diện thử
                    </button>
                  ) : null}

                  {scanning ? (
                    <button
                      type="button"
                      onClick={stopHardware}
                      className={cn(
                        'flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-medium',
                        autoFillLight
                          ? 'bg-black/10 text-black hover:bg-black/15'
                          : 'bg-white/10 text-white hover:bg-white/15',
                      )}
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      Tạm dừng camera
                    </button>
                  ) : null}
                </div>
                <p
                  className={cn(
                    'mt-1 text-center text-xs',
                    autoFillLight ? 'text-neutral-600' : 'text-white/45',
                  )}
                >
                  Chỉ lưu vector đặc trưng mã hoá AES-256-GCM; ảnh chụp tạm được xoá ngay sau khi kích hoạt (phiên đồng ý{' '}
                  {options?.consent_version ?? 'hiện hành'}).
                </p>
              </>
            }
            className="min-h-[600px]"
          />
        </div>
      </div>
    </div>
  );
}
