export const STAFFING_BRANCHES = [
  {id: 'CN01', name: 'CN01 · Hải Châu'},
  {id: 'CN02', name: 'CN02 · Thanh Khê'},
  {id: 'CN03', name: 'CN03 · Sơn Trà'},
  {id: 'CN04', name: 'CN04 · Ngũ Hành Sơn'},
];

export const RISK_LABELS = {
  high: 'Cao',
  medium: 'Trung bình',
  low: 'Thấp',
};

export const STAFFING_STATUS_LABELS = {
  understaffed: 'Thiếu người',
  overstaffed: 'Dư người',
  balanced: 'Cân bằng',
  forecast: 'Dự báo',
};

export function pct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return (value * 100).toFixed(1) + '%';
}

function textOrDash(value) {
  return value == null || value === '' ? '—' : String(value);
}

export function buildMLMetricCards(overview) {
  if (!overview?.ready || !overview?.report?.models) return [];
  const models = overview.report.models;
  const anomaly = models.anomaly || {};
  const attrition = models.attrition || {};
  const staffing = models.staffing || {};
  const attritionPrimary = attrition.primary_model || 'LogisticRegression';
  const attritionCvMean = attrition.group_cv_5fold_comparison?.[attritionPrimary]?.group_cv_roc_auc_mean;

  return [
    {
      id: 'anomaly',
      icon: '⚠',
      title: `Model 1 · Bất thường (${anomaly.primary_model || 'LightGBM'})`,
      value: `F1 ${anomaly.test_metrics?.f1 ?? '—'}`,
      detail: `ROC-AUC ${anomaly.test_metrics?.roc_auc ?? '—'} · PR-AUC ${anomaly.test_metrics?.pr_auc ?? '—'}`,
    },
    {
      id: 'attrition',
      icon: '⇄',
      title: `Model 2 · Nghỉ việc (${attritionPrimary})`,
      value: `CV AUC ${attritionCvMean ?? '—'}`,
      detail: `Test AUC theo thời gian ${attrition.test_metrics_temporal?.roc_auc ?? '—'}`,
    },
    {
      id: 'staffing',
      icon: '◔',
      title: `Model 3 · Nhân sự (${staffing.primary_model || 'LightGBM'})`,
      value: `WAPE ${pct(staffing.test_metrics?.wape)}`,
      detail: `MAE ${staffing.test_metrics?.mae ?? '—'} · ±1 người ${pct(staffing.test_metrics?.within_1_staff_acc)}`,
    },
  ];
}

export function buildAnomalyTable(anomaliesResponse) {
  const rows = Array.isArray(anomaliesResponse?.rows) ? anomaliesResponse.rows : [];
  const total = anomaliesResponse?.total_evaluated ?? 0;
  const flagged = anomaliesResponse?.flagged_count ?? 0;
  return {
    summary: `Đã đánh giá ${total} lượt · ${flagged} lượt nghi ngờ bất thường`,
    headers: ['Mã sự kiện', 'Nhân viên', 'Chi nhánh', 'Xác suất', 'Mức độ', 'Yếu tố chính'],
    rows: rows.map(row => [
      textOrDash(row.event_id),
      textOrDash(row.employee_id),
      textOrDash(row.branch_id),
      pct(row.anomaly_prob),
      RISK_LABELS[row.risk_level] || textOrDash(row.risk_level),
      (Array.isArray(row.top_reasons) ? row.top_reasons : [])
        .map(item => item?.feature)
        .filter(Boolean)
        .join(', ') || '—',
    ]),
  };
}

export function buildAttritionTable(attritionResponse, overview) {
  const rows = Array.isArray(attritionResponse?.rows) ? attritionResponse.rows : [];
  const total = attritionResponse?.total_employees ?? 0;
  const highRisk = attritionResponse?.high_risk_count ?? 0;
  const note = overview?.report?.models?.attrition?.limitation_note || '';
  const base = `${total} nhân viên · ${highRisk} nhân viên rủi ro cao`;
  return {
    summary: note ? `${base} · ${note}` : base,
    headers: ['Nhân viên', 'Chi nhánh', 'Vai trò', 'Xác suất', 'Mức độ', 'Yếu tố chính'],
    rows: rows.map(row => [
      textOrDash(row.employee_id),
      textOrDash(row.branch_id),
      textOrDash(row.role),
      pct(row.attrition_prob),
      RISK_LABELS[row.risk_tier] || textOrDash(row.risk_tier),
      (Array.isArray(row.top_drivers) ? row.top_drivers : [])
        .slice(0, 3)
        .map(item => item?.feature)
        .filter(Boolean)
        .join(', ') || '—',
    ]),
  };
}

export function buildStaffingTable(staffingResponse) {
  const rows = Array.isArray(staffingResponse?.rows) ? staffingResponse.rows : [];
  const branchId = textOrDash(staffingResponse?.branch_id || 'CN01');
  const understaffed = staffingResponse?.understaffed_slots ?? 0;
  const total = staffingResponse?.total_slots ?? 0;
  return {
    summary: `Chi nhánh ${branchId} · ${understaffed}/${total} khung giờ dự kiến thiếu người`,
    headers: ['Ngày', 'Giờ', 'Dự báo', 'Khuyến nghị', 'Đã xếp', 'Chênh lệch', 'Trạng thái'],
    rows: rows.map(row => [
      textOrDash(row.date),
      `${row.hour ?? 0}:00`,
      textOrDash(row.predicted_staff),
      textOrDash(row.recommended_staff),
      row.scheduled_staff == null ? '—' : String(row.scheduled_staff),
      row.staff_gap == null ? '—' : String(row.staff_gap),
      STAFFING_STATUS_LABELS[row.status] || textOrDash(row.status),
    ]),
  };
}

export function describeMLError(error) {
  const base = 'Chưa thể tải dữ liệu Phân tích AI. Hãy kiểm tra file model trong models/ml/ hoặc chạy app/backend/scripts/train_ml_models.py.';
  const detail = typeof error === 'string' ? error.trim() : (typeof error?.message === 'string' ? error.message.trim() : '');
  return detail ? `${base} (${detail})` : base;
}
