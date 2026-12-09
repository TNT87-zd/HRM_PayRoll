import { expect, test } from '@playwright/test';

test('switching to a saved payroll run with errors keeps the page usable', async ({ page }) => {
  const pageErrors: string[] = [];
  let novemberGross = 475000;
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-12-07T09:00:00+07:00'));
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { role: 'manager', username: 'manager' } }),
  );
  await page.route('**/api/hrm/notifications', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/hrm/employees', (route) =>
    route.fulfill({
      json: [{ employee_id: 'FT001', full_name: 'Nhân viên kiểm thử', contract_type: 'FT', active: true }],
    }),
  );
  await page.route('**/api/hrm/payroll/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/planning')) {
      const month = path.split('/').at(-2);
      return route.fulfill({
        json: {
          estimates: month === '2026-11' ? { FT001: { amount: 6000000, months: ['2026-10'] } } : {},
          advances: {},
          work_pay_summary: {
            month,
            through_date: month === '2026-12' ? '2026-12-07' : `${month}-${month === '2026-10' ? '31' : '30'}`,
            policy_error: null,
            employees: [
              {
                employee_id: 'FT001', full_name: 'Nhân viên kiểm thử', contract_type: 'FT', contract_salary: 10400000,
                projected_gross: month === '2026-12' ? 2348387 : 10400000,
                projected_employer_cost: month === '2026-12' ? 2558387 : month === '2026-10' ? 10490000 : 10610000,
                employer_insurance: month === '2026-10' ? 90000 : 200000,
                gross: month === '2026-11' ? novemberGross : month === '2026-10' ? 400000 : 0,
                net: month === '2026-11' ? novemberGross - 100000 : month === '2026-10' ? -300000 : 0,
                insurance: month === '2026-11' ? 100000 : 690000,
                advance_paid: month === '2026-11' ? 80000 : 0,
                actual_base_pay: month === '2026-12' ? 0 : 400000, paid_hours: month === '2026-12' ? 0 : 8,
                worked_days: month === '2026-11' ? 1 : 0, pending_shift_count: month === '2026-11' ? 1 : 0,
                hourly_rate: 50000, income: { ot_pay: month === '2026-11' ? novemberGross - 400000 : 0 },
              },
              ...(month === '2026-11' ? [{
                employee_id: 'PT002', full_name: 'Nhân viên chưa có công', contract_type: 'PT',
                projected_gross: 300000, projected_employer_cost: null, scheduled_hours: 10, gross: 0, net: 0, employer_insurance: 0,
                paid_hours: 0, actual_base_pay: 0, worked_days: 0, hourly_rate: 30000,
              }] : []),
              ...(month === '2026-10' ? [{
                employee_id: 'PT001', full_name: 'Nhân viên bán thời gian', contract_type: 'PT',
                projected_gross: 600000, projected_employer_cost: 655000, scheduled_hours: 20, gross: 620000, net: 620000, employer_insurance: 55000,
                paid_hours: 20, actual_base_pay: 600000, hourly_rate: 30000, income: { allowance: 20000 },
              }] : []),
            ],
          },
        },
      });
    }
    if (path.endsWith('/history')) return route.fulfill({ json: [] });
    if (path.endsWith('/2026-10')) {
      return route.fulfill({
        json: {
          month: '2026-10', status: 'draft', rows: [
            { employee_id: 'FT001', full_name: 'Nhân viên kiểm thử', contract_type: 'FT',
              contract_salary: 10400000, gross: 400000, insurance: 690000,
              employer_insurance: 90000, tax: 10000, net: -300000 },
            { employee_id: 'PT001', full_name: 'Nhân viên bán thời gian', contract_type: 'PT',
              gross: 620000, insurance: 0, employer_insurance: 55000, tax: 0, net: 620000 },
          ],
        },
      });
    }
    if (path.endsWith('/2026-11')) {
      return route.fulfill({
        json: { month: '2026-11', status: 'draft', rows: [], errors: { FT001: 'Còn công thiếu' } },
      });
    }
    return route.fulfill({ status: 404, json: { detail: 'Chưa có bảng lương' } });
  });

  await page.goto('/app/manage/payroll');
  await expect(page.getByText('Chưa có bảng lương được tính cho kỳ 2026-12')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bảng lương nhân viên' })).toBeVisible();
  await expect(page.getByText('Đến 07/12/2026 · Chênh lệch', { exact: false })).toBeVisible();
  const comparison = page.getByRole('table', { name: 'Đối chiếu Gross theo loại hợp đồng' });
  const costComparison = page.getByRole('table', { name: 'Đối chiếu Chi phí nhân sự theo loại hợp đồng' });
  await expect(comparison.getByRole('rowheader', { name: 'Tổng cộng' })).toBeVisible();
  const stat = (label: string) => page.getByText(label, { exact: true }).locator('../..');
  await page.getByLabel('Kỳ lương', { exact: true }).fill('2026-11');
  await expect(page.getByText('Lần tính đã lưu chưa tạo được phiếu lương cho kỳ 2026-11')).toBeVisible();
  const pendingDetails = page.getByRole('region', { name: 'Chi tiết đối chiếu lương' });
  await expect(pendingDetails.getByText('Còn công thiếu')).toBeVisible();
  await expect(page.getByText('Nhân viên kiểm thử:')).toBeVisible();
  const employees = page.getByRole('table', { name: 'Bảng tổng hợp lương nhân viên' });
  await expect(employees.getByRole('columnheader', { name: 'Dự kiến' })).toBeVisible();
  await expect(employees.getByRole('columnheader', { name: 'Theo công' })).toBeVisible();
  const employee = page.getByRole('row').filter({ hasText: 'FT001' });
  await expect(employee).toContainText('10.400.000 ₫');
  await expect(employee).toContainText('475.000 ₫');
  await expect(employee).toContainText('-9.925.000 ₫');
  await expect(employee).toContainText('1 ca chờ đối soát');
  await expect(pendingDetails.getByText('50.000 ₫', { exact: true })).toBeVisible();
  await expect(pendingDetails.getByText('75.000 ₫', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Nhân viên chưa có công/ }).click();
  await expect(pendingDetails.getByText('Nhân viên chưa có công')).toBeVisible();
  await expect(pendingDetails.getByText('30.000 ₫', { exact: true })).toBeVisible();
  await expect(pendingDetails.getByText('10 giờ', { exact: true })).toBeVisible();
  await expect(comparison.getByRole('row', { name: /^PT / })).toContainText('-300.000 ₫');
  await expect(costComparison.getByRole('row', { name: /^PT / })).toContainText('Thiếu 1 hồ sơ');
  const costTotal = costComparison.getByRole('row', { name: /^Tổng cộng / });
  await expect(costTotal).toContainText('10.610.000 ₫');
  await expect(costTotal).toContainText('675.000 ₫');
  await expect(costTotal).toContainText('-9.935.000 ₫');
  await page.getByRole('button', { name: /Nhân viên kiểm thử/ }).click();
  await expect(stat('Tổng lương Gross')).toContainText('475.000 ₫');
  await expect(stat('Tổng chi phí nhân sự')).toContainText('675.000 ₫');
  await expect(stat('Tổng thực lĩnh (Net)')).toContainText('375.000 ₫');
  await expect(stat('Còn phải trả nhân viên')).toContainText('295.000 ₫');
  novemberGross = 550000;
  await expect(stat('Tổng lương Gross')).toContainText('550.000 ₫', { timeout: 10000 });
  await expect(stat('Tổng chi phí nhân sự')).toContainText('750.000 ₫');
  await expect(stat('Tổng thực lĩnh (Net)')).toContainText('450.000 ₫');
  await expect(stat('Còn phải trả nhân viên')).toContainText('370.000 ₫');
  await page.getByRole('tab', { name: 'Dự toán & Tạm ứng ngày 15' }).click();
  await expect(page.getByText('6.000.000 ₫')).toBeVisible();
  await page.getByLabel('Kỳ lương', { exact: true }).fill('2026-10');
  await page.getByRole('tab', { name: 'Bảng lương & Phiếu chi tiết' }).click();
  const partTime = page.getByRole('row').filter({ hasText: 'Nhân viên bán thời gian' });
  await expect(partTime).toContainText('600.000 ₫');
  await expect(partTime).toContainText('620.000 ₫');
  await expect(partTime).toContainText('+20.000 ₫');
  await expect(stat('Tổng lương Gross')).toContainText('1.020.000 ₫');
  await expect(stat('Tổng chi phí nhân sự')).toContainText('1.165.000 ₫');
  await expect(costComparison.getByRole('row', { name: /^PT / })).toContainText('+20.000 ₫');
  await expect(costTotal).toContainText('11.145.000 ₫');
  await expect(stat('Tổng thực lĩnh (Net)')).toContainText('320.000 ₫');
  await expect(stat('Còn phải trả nhân viên')).toContainText('620.000 ₫');
  const filter = page.getByRole('combobox', { name: 'Lọc theo loại hợp đồng' });
  await filter.selectOption('PT');
  await expect(partTime).toBeVisible();
  await expect(employee).toHaveCount(0);
  await expect(stat('Tổng chi phí nhân sự')).toContainText('1.165.000 ₫');
  await expect(pendingDetails.getByText('Phụ cấp', { exact: true })).toBeVisible();
  await page.getByText('Phiếu lương đã lưu', { exact: true }).click();
  await expect(page.getByText('Thực lĩnh (Net) · Kỳ 2026-10')).toBeVisible();
  await filter.selectOption('FT');
  await expect(employee).toBeVisible();
  await expect(partTime).toHaveCount(0);
  await filter.selectOption('');
  await expect(employee).toBeVisible();
  await expect(partTime).toBeVisible();
  expect(pageErrors).toEqual([]);
});
