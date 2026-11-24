import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STAFFING_BRANCHES,
  buildAnomalyTable,
  buildAttritionTable,
  buildMLMetricCards,
  buildStaffingTable,
  describeMLError,
  pct,
} from '../js/admin-ml-core.mjs';

const sampleOverview = {
  ready: true,
  artifacts: {anomaly: true, attrition: true, staffing: true},
  report: {
    models: {
      anomaly: {
        primary_model: 'LightGBMClassifier',
        test_metrics: {f1: 0.9765, roc_auc: 0.9998, pr_auc: 0.9926},
      },
      attrition: {
        primary_model: 'LogisticRegression',
        group_cv_5fold_comparison: {
          LogisticRegression: {group_cv_roc_auc_mean: 0.665},
        },
        test_metrics_temporal: {roc_auc: 0.4221},
        limitation_note: 'Chỉ dùng làm tham khảo cho HR.',
      },
      staffing: {
        primary_model: 'LightGBMRegressor',
        test_metrics: {wape: 0.1763, mae: 0.5952, within_1_staff_acc: 0.9294},
      },
    },
  },
};

test('pct formats finite proportions and falls back to em dash', () => {
  assert.equal(pct(0.9765), '97.7%');
  assert.equal(pct(0), '0.0%');
  assert.equal(pct(null), '—');
  assert.equal(pct(undefined), '—');
  assert.equal(pct(Number.NaN), '—');
});

test('buildMLMetricCards builds 3 cards when ready and empty array when unavailable', () => {
  assert.deepEqual(buildMLMetricCards({ready: false, report: null}), []);
  assert.deepEqual(buildMLMetricCards(null), []);

  const cards = buildMLMetricCards(sampleOverview);
  assert.equal(cards.length, 3);
  assert.equal(cards[0].title, 'Model 1 · Bất thường (LightGBMClassifier)');
  assert.equal(cards[0].value, 'F1 0.9765');
  assert.equal(cards[0].detail, 'ROC-AUC 0.9998 · PR-AUC 0.9926');
  assert.equal(cards[1].title, 'Model 2 · Nghỉ việc (LogisticRegression)');
  assert.equal(cards[1].value, 'CV AUC 0.665');
  assert.equal(cards[1].detail, 'Test AUC theo thời gian 0.4221');
  assert.equal(cards[2].title, 'Model 3 · Nhân sự (LightGBMRegressor)');
  assert.equal(cards[2].value, 'WAPE 17.6%');
  assert.equal(cards[2].detail, 'MAE 0.5952 · ±1 người 92.9%');
});

test('buildAnomalyTable maps fields, formats percentage, and preserves plain text', () => {
  const result = buildAnomalyTable({
    total_evaluated: 120,
    flagged_count: 1,
    rows: [
      {
        event_id: 'EV<script>1</script>',
        employee_id: 'NV0005',
        branch_id: 'CN01',
        anomaly_prob: 0.9412,
        risk_level: 'high',
        top_reasons: [{feature: 'gps_distance_m'}, {feature: 'liveness_score'}],
      },
    ],
  });

  assert.equal(result.summary, 'Đã đánh giá 120 lượt · 1 lượt nghi ngờ bất thường');
  assert.deepEqual(result.headers, ['Mã sự kiện', 'Nhân viên', 'Chi nhánh', 'Xác suất', 'Mức độ', 'Yếu tố chính']);
  assert.deepEqual(result.rows, [
    ['EV<script>1</script>', 'NV0005', 'CN01', '94.1%', 'Cao', 'gps_distance_m, liveness_score'],
  ]);
});

test('buildAttritionTable formats rows, top 3 drivers, and includes limitation note', () => {
  const result = buildAttritionTable(
    {
      total_employees: 42,
      high_risk_count: 3,
      rows: [
        {
          employee_id: 'NV0012',
          branch_id: 'CN02',
          role: 'pha_che',
          attrition_prob: 0.723,
          risk_tier: 'medium',
          top_drivers: [
            {feature: 'absent_90d'},
            {feature: 'is_student'},
            {feature: 'late_rate_90d'},
            {feature: 'tenure_days'},
          ],
        },
      ],
    },
    sampleOverview,
  );

  assert.equal(result.summary, '42 nhân viên · 3 nhân viên rủi ro cao · Chỉ dùng làm tham khảo cho HR.');
  assert.deepEqual(result.headers, ['Nhân viên', 'Chi nhánh', 'Vai trò', 'Xác suất', 'Mức độ', 'Yếu tố chính']);
  assert.deepEqual(result.rows, [
    ['NV0012', 'CN02', 'pha_che', '72.3%', 'Trung bình', 'absent_90d, is_student, late_rate_90d'],
  ]);
});

test('buildStaffingTable formats branch slots and status labels', () => {
  assert.equal(STAFFING_BRANCHES.length, 4);
  const result = buildStaffingTable({
    branch_id: 'CN03',
    understaffed_slots: 1,
    total_slots: 2,
    rows: [
      {
        date: '2026-07-01',
        hour: 8,
        predicted_staff: 4.35,
        recommended_staff: 4,
        scheduled_staff: 3,
        staff_gap: 1,
        status: 'understaffed',
      },
      {
        date: '2026-07-01',
        hour: 14,
        predicted_staff: 2.1,
        recommended_staff: 2,
        scheduled_staff: null,
        staff_gap: null,
        status: 'forecast',
      },
    ],
  });

  assert.equal(result.summary, 'Chi nhánh CN03 · 1/2 khung giờ dự kiến thiếu người');
  assert.deepEqual(result.headers, ['Ngày', 'Giờ', 'Dự báo', 'Khuyến nghị', 'Đã xếp', 'Chênh lệch', 'Trạng thái']);
  assert.deepEqual(result.rows, [
    ['2026-07-01', '8:00', '4.35', '4', '3', '1', 'Thiếu người'],
    ['2026-07-01', '14:00', '2.1', '2', '—', '—', 'Dự báo'],
  ]);
});

test('describeMLError returns actionable Vietnamese fallback message', () => {
  const withoutDetail = describeMLError(null);
  assert.match(withoutDetail, /Chưa thể tải dữ liệu Phân tích AI/);
  assert.match(withoutDetail, /train_ml_models\.py/);

  const withDetail = describeMLError(new Error('Thiếu file model'));
  assert.match(withDetail, /Thiếu file model/);
});
