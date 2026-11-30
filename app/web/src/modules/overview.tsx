import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  Clock,
  Download,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  UserCheck,
  Users,
  UserX,
} from 'lucide-react';
import { errorMessage, requestJSON } from '../shared/api';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorNotice,
  Loading,
  PageHeading,
} from '../shared/ui';
import { Card, StatCard } from '@/components/stat-card';
import { DailyAttendanceBars, HorizontalRankBars, ScoreBar } from '@/components/charts';
import { Pill } from '@/components/status-pill';
import { buttonVariants } from '@/components/ui/button';
import { ROLE_VN } from '@/lib/constants';
import { formatDateTimeVN } from '@/lib/format';
import { cn } from '@/lib/utils';

type SummaryResponse = {
  date: string;
  total_employees: number;
  present: number;
  late: number;
  absent: number;
};

type ByDateResponse = {
  labels: string[];
  present: number[];
  late: number[];
};

type LabelValues = {
  labels: string[];
  values: number[];
};

type MlOverview = {
  ready: boolean;
  artifacts: { anomaly: boolean; attrition: boolean; staffing: boolean };
};

type AnomalyList = {
  total_evaluated: number;
  flagged_count: number;
  rows: {
    event_id: string;
    ts: string;
    employee_id: string;
    branch_id: string;
    face_similarity: number | null;
    liveness_score: number | null;
    anomaly_prob: number;
    is_flagged: boolean;
    risk_level: 'high' | 'medium' | 'low';
    top_reasons: { feature: string; contribution: number }[];
  }[];
};

type AttritionList = {
  total_employees: number;
  high_risk_count: number;
  rows: {
    employee_id: string;
    branch_id: string;
    role: string;
    contract_type: string;
    tenure_days: number;
    late_rate_90d: number;
    absent_90d: number;
    attrition_prob: number;
    risk_tier: 'high' | 'medium' | 'low';
    is_high_risk: boolean;
  }[];
};

type StaffingList = {
  branch_id: string;
  total_slots: number;
  understaffed_slots: number;
  rows: {
    date: string;
    hour: number;
    predicted_staff: number;
    recommended_staff: number;
    scheduled_staff: number | null;
    staff_gap: number | null;
    status: string;
  }[];
};

export function OverviewPage() {
  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [byDate, setByDate] = useState<ByDateResponse | null>(null);
  const [lateTop, setLateTop] = useState<LabelValues | null>(null);
  const [byBranch, setByBranch] = useState<LabelValues | null>(null);
  const [byHour, setByHour] = useState<LabelValues | null>(null);

  const [mlMeta, setMlMeta] = useState<MlOverview | null>(null);
  const [anomalies, setAnomalies] = useState<AnomalyList | null>(null);
  const [attrition, setAttrition] = useState<AttritionList | null>(null);
  const [staffing, setStaffing] = useState<StaffingList | null>(null);
  const [mlTab, setMlTab] = useState<'anomalies' | 'attrition' | 'staffing'>('anomalies');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const [sum, dates, topLate, branches, hours, mlInfo] = await Promise.all([
        requestJSON<SummaryResponse>('/api/analytics/summary', { signal }),
        requestJSON<ByDateResponse>('/api/analytics/by-date', { signal }),
        requestJSON<LabelValues>('/api/analytics/late-top', { signal }),
        requestJSON<LabelValues>('/api/analytics/by-branch', { signal }),
        requestJSON<LabelValues>('/api/analytics/by-hour', { signal }),
        requestJSON<MlOverview>('/api/analytics/ml/overview', { signal }).catch(() => null),
      ]);
      setSummary(sum);
      setByDate(dates);
      setLateTop(topLate);
      setByBranch(branches);
      setByHour(hours);
      setMlMeta(mlInfo);

      if (mlInfo?.artifacts.anomaly) {
        requestJSON<AnomalyList>('/api/analytics/ml/anomalies?limit=12', { signal })
          .then(setAnomalies)
          .catch(() => undefined);
      }
      if (mlInfo?.artifacts.attrition) {
        requestJSON<AttritionList>('/api/analytics/ml/attrition?limit=12', { signal })
          .then(setAttrition)
          .catch(() => undefined);
      }
      if (mlInfo?.artifacts.staffing) {
        requestJSON<StaffingList>('/api/analytics/ml/staffing?limit=16', { signal })
          .then(setStaffing)
          .catch(() => undefined);
      }
    } catch (e) {
      if (!signal?.aborted) setError(errorMessage(e));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const dailyChartData =
    byDate?.labels.map((label, idx) => ({
      label,
      present: byDate.present[idx] ?? 0,
      late: byDate.late[idx] ?? 0,
    })) ?? [];

  return (
    <div className="space-y-5">
      <PageHeading
        title="Tổng quan vận hành"
        description="Phân tích chuyên cần toàn chuỗi, khung giờ cao điểm quét khuôn mặt và hệ thống 3 mô hình học máy dự báo rủi ro."
        actions={
          <>
            <Button className="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Làm mới
            </Button>
            <a
              href="/api/analytics/export"
              className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}
            >
              <Download className="size-4" aria-hidden="true" />
              Xuất báo cáo Excel
            </a>
          </>
        }
      />

      {error ? <ErrorNotice message={error} retry={() => void load()} /> : null}

      {loading ? (
        <Loading>Đang tải dữ liệu phân tích & mô hình học máy…</Loading>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard
              label="Tổng nhân sự hệ thống"
              value={summary?.total_employees ?? 0}
              hint={summary?.date ? `Ngày dữ liệu gần nhất: ${summary.date}` : 'Toàn chuỗi'}
              icon={Users}
              tone="primary"
            />
            <StatCard
              label="Có mặt (ngày gần nhất)"
              value={summary?.present ?? 0}
              hint="Đủ lượt vào và ra ca"
              icon={UserCheck}
              tone="success"
            />
            <StatCard
              label="Đi trễ (ngày gần nhất)"
              value={summary?.late ?? 0}
              hint="Trễ trên 5 phút so với giờ ca"
              icon={Clock}
              tone="warning"
            />
            <StatCard
              label="Vắng mặt (ngày gần nhất)"
              value={summary?.absent ?? 0}
              hint="Chưa có đơn nghỉ được duyệt"
              icon={UserX}
              tone="danger"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            <Card
              className="lg:col-span-7"
              title="Diễn biến chuyên cần theo ngày"
              description="Số ca có mặt và số ca đi trễ trong các ngày làm việc gần nhất"
            >
              <DailyAttendanceBars data={dailyChartData} />
            </Card>

            <Card
              className="lg:col-span-5"
              title="Mật độ lượt quét theo khung giờ"
              description="Phân bố thời điểm chấm công thực tế tại Kiosk"
            >
              <HorizontalRankBars
                labels={byHour?.labels ?? []}
                values={byHour?.values ?? []}
                unit=" lượt"
                tone="primary"
              />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            <Card
              className="lg:col-span-6"
              title="Nhân sự có tổng phút đi trễ cao"
              description="Xếp hạng tích lũy để quản lý nhắc nhở kịp thời"
              action={<AlertTriangle className="size-5 text-warning" aria-hidden="true" />}
            >
              <HorizontalRankBars
                labels={lateTop?.labels ?? []}
                values={lateTop?.values ?? []}
                unit=" phút"
                tone="warning"
              />
            </Card>

            <Card
              className="lg:col-span-6"
              title="Trung bình phút trễ theo chi nhánh"
              description="Đối sánh kỷ luật giờ giấc giữa các cơ sở"
            >
              <HorizontalRankBars
                labels={byBranch?.labels ?? []}
                values={byBranch?.values ?? []}
                unit=" phút"
                tone="info"
              />
            </Card>
          </div>

          {/* Machine Learning Insights Section */}
          <Card
            title="Phân tích AI & Dự báo Học máy (ML Analytics)"
            description="Kết hợp mô hình phát hiện bất thường chấm công, dự báo nghỉ việc 60 ngày và dự báo định biên nhân sự theo giờ."
            action={
              <Pill tone={mlMeta?.ready ? 'success' : 'warning'}>
                <BrainCircuit className="mr-1 size-3.5" aria-hidden="true" />
                {mlMeta?.ready ? '3/3 Model sẵn sàng' : 'Đang kiểm tra model'}
              </Pill>
            }
          >
            <div
              className="mb-4 flex flex-wrap gap-1 rounded-xl bg-muted p-1"
              role="tablist"
              aria-label="Mô hình học máy"
            >
              {(
                [
                  {
                    key: 'anomalies',
                    label: `Bất thường & Nghi giả mạo (${anomalies?.flagged_count ?? 0})`,
                    icon: ShieldAlert,
                  },
                  {
                    key: 'attrition',
                    label: `Nguy cơ nghỉ việc (${attrition?.high_risk_count ?? 0})`,
                    icon: TrendingDown,
                  },
                  {
                    key: 'staffing',
                    label: `Dự báo thiếu nhân sự (${staffing?.understaffed_slots ?? 0} khung giờ)`,
                    icon: Users,
                  },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={mlTab === t.key}
                  onClick={() => setMlTab(t.key)}
                  className={cn(
                    'flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm',
                    mlTab === t.key
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <t.icon className="size-4" aria-hidden="true" />
                  {t.label}
                </button>
              ))}
            </div>

            {mlTab === 'anomalies' ? (
              !anomalies?.rows.length ? (
                <EmptyState title="Chưa có dữ liệu đánh giá bất thường">
                  <p>Model sẽ chấm điểm các lượt quét trực tiếp và tập kiểm định tại đây.</p>
                </EmptyState>
              ) : (
                <DataTable
                  caption="Danh sách lượt chấm công có điểm bất thường cao"
                  headings={[
                    'Thời điểm',
                    'Nhân viên',
                    'Độ khớp / Liveness',
                    'Xác suất bất thường',
                    'Mức rủi ro (Chỉ HR thấy)',
                    'Yếu tố tác động chính',
                  ]}
                >
                  {anomalies.rows.map((r, i) => (
                    <tr key={`${r.event_id}-${i}`} className="hover:bg-muted/35">
                      <td className="px-4 py-3 text-xs tabular-nums whitespace-nowrap">
                        {formatDateTimeVN(r.ts)}
                      </td>
                      <td className="px-4 py-3 font-medium">
                        {r.employee_id} · <span className="text-xs text-muted-foreground">{r.branch_id}</span>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {r.face_similarity !== null ? `${(r.face_similarity * 100).toFixed(1)}%` : '—'} /{' '}
                        {r.liveness_score !== null ? `${(r.liveness_score * 100).toFixed(1)}%` : '—'}
                      </td>
                      <td className="w-40 px-4 py-3">
                        <div className="space-y-1">
                          <span className="text-xs font-semibold tabular-nums">
                            {(r.anomaly_prob * 100).toFixed(1)}%
                          </span>
                          <ScoreBar
                            value={r.anomaly_prob * 100}
                            tone={r.risk_level === 'high' ? 'danger' : r.risk_level === 'medium' ? 'warning' : 'success'}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Pill
                          tone={
                            r.risk_level === 'high'
                              ? 'danger'
                              : r.risk_level === 'medium'
                                ? 'warning'
                                : 'success'
                          }
                        >
                          {r.is_flagged ? 'Nghi giả mạo / Cần rà soát' : 'Bình thường'}
                        </Pill>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {r.top_reasons.map((d) => d.feature).join(', ')}
                      </td>
                    </tr>
                  ))}
                </DataTable>
              )
            ) : mlTab === 'attrition' ? (
              !attrition?.rows.length ? (
                <EmptyState title="Chưa có dự báo biến động nhân sự">
                  <p>Chạy huấn luyện model để xem dự báo nguy cơ nghỉ việc 60 ngày tới.</p>
                </EmptyState>
              ) : (
                <DataTable
                  caption="Dự báo nguy cơ nghỉ việc trong 60 ngày tới"
                  headings={[
                    'Nhân viên',
                    'Chức vụ & HĐ',
                    'Thâm niên',
                    'Tỷ lệ trễ / Vắng 90d',
                    'Xác suất nghỉ việc',
                    'Phân nhóm',
                  ]}
                >
                  {attrition.rows.map((r) => (
                    <tr key={r.employee_id} className="hover:bg-muted/35">
                      <td className="px-4 py-3 font-medium">
                        {r.employee_id} · <span className="text-xs text-muted-foreground">{r.branch_id}</span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {ROLE_VN[r.role] ?? r.role} ({r.contract_type})
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">{r.tenure_days} ngày</td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {(r.late_rate_90d * 100).toFixed(0)}% · {r.absent_90d} ngày vắng
                      </td>
                      <td className="w-40 px-4 py-3">
                        <div className="space-y-1">
                          <span className="text-xs font-semibold tabular-nums">
                            {(r.attrition_prob * 100).toFixed(1)}%
                          </span>
                          <ScoreBar
                            value={r.attrition_prob * 100}
                            tone={r.risk_tier === 'high' ? 'danger' : r.risk_tier === 'medium' ? 'warning' : 'success'}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Pill
                          tone={
                            r.risk_tier === 'high'
                              ? 'danger'
                              : r.risk_tier === 'medium'
                                ? 'warning'
                                : 'success'
                          }
                        >
                          {r.risk_tier === 'high'
                            ? 'Nguy cơ cao'
                            : r.risk_tier === 'medium'
                              ? 'Cần quan tâm'
                              : 'Ổn định'}
                        </Pill>
                      </td>
                    </tr>
                  ))}
                </DataTable>
              )
            ) : !staffing?.rows.length ? (
              <EmptyState title="Chưa có dự báo nhu cầu nhân sự theo giờ">
                <p>Model staffing dự báo số nhân sự khuyến nghị theo lượng đơn và thời tiết.</p>
              </EmptyState>
            ) : (
              <DataTable
                caption="Dự báo nhu cầu nhân sự theo khung giờ"
                headings={['Ngày', 'Khung giờ', 'Khuyến nghị AI', 'Đã xếp lịch', 'Chênh lệch', 'Đánh giá']}
              >
                {staffing.rows.map((r, idx) => (
                  <tr key={`${r.date}-${r.hour}-${idx}`} className="hover:bg-muted/35">
                    <td className="px-4 py-3 text-xs tabular-nums">{r.date}</td>
                    <td className="px-4 py-3 font-medium tabular-nums">{r.hour}:00</td>
                    <td className="px-4 py-3 font-semibold tabular-nums">
                      {r.recommended_staff} người ({r.predicted_staff})
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {r.scheduled_staff ?? '—'}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {r.staff_gap !== null ? (r.staff_gap > 0 ? `+${r.staff_gap}` : r.staff_gap) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <Pill
                        tone={
                          r.status === 'understaffed'
                            ? 'danger'
                            : r.status === 'overstaffed'
                              ? 'warning'
                              : 'success'
                        }
                      >
                        {r.status === 'understaffed'
                          ? 'Thiếu người'
                          : r.status === 'overstaffed'
                            ? 'Dư định biên'
                            : 'Cân bằng'}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </DataTable>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
