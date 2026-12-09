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
            policy_error: null,
            employees: [
              {
                employee_id: 'FT001', full_name: 'Nhân viên kiểm thử', contract_type: 'FT', contract_salary: 10400000,
                projected_ft_pay: 11502000,
                projected_employee_insurance: 1092000,
                projected_employer_insurance: 200000,
                projected_tax: 10000,
                gross: month === '2026-11' ? novemberGross : month === '2026-10' ? 400000 : null,
                gross_deductions: month === '2026-11' ? Math.round(novemberGross * 0.105) : 42000,
                actual_base_pay: month === '2026-11' ? 400000 : 0, paid_hours: month === '2026-11' ? 8 : 0,
                worked_days: month === '2026-11' ? 1 : 0, pending_shift_count: month === '2026-11' ? 1 : 0,
                hourly_rate: 50000, income: { ot_pay: novemberGross - 400000 },
              },
              ...(month === '2026-11' ? [{
                employee_id: 'PT002', full_name: 'Nhân viên chưa có công', contract_type: 'PT',
                gross: 0, paid_hours: 0, worked_days: 0, hourly_rate: 30000,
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
  await expect(page.getByText('Tổng lương dự kiến FT', { exact: true })).toBeVisible();
  await expect(page.getByText('Tổng lương dự kiến FT + PT', { exact: true })).toBeVisible();
  await page.getByLabel('Kỳ lương', { exact: true }).fill('2026-11');
  await expect(page.getByText('Lần tính đã lưu chưa tạo được phiếu lương cho kỳ 2026-11')).toBeVisible();
  const pendingDetails = page.getByRole('region', { name: 'Chi tiết lương tạm tính' });
  await expect(pendingDetails.getByText('Còn công thiếu')).toBeVisible();
  await expect(page.getByText('Nhân viên kiểm thử:')).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Lương dự kiến theo hợp đồng' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /Lương công thực tế/ })).toBeVisible();
  const employee = page.getByRole('row').filter({ hasText: 'FT001' });
  await expect(employee).toContainText('10.400.000 ₫');
  await expect(employee).toContainText('400.000 ₫');
  await expect(employee).toContainText('1 ca chờ đối soát');
  await expect(pendingDetails.getByText('50.000 ₫', { exact: true })).toBeVisible();
  await expect(pendingDetails.getByText('75.000 ₫', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Nhân viên chưa có công/ }).click();
  await expect(pendingDetails.getByText('Nhân viên chưa có công')).toBeVisible();
  await expect(pendingDetails.getByText('30.000 ₫', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Nhân viên kiểm thử/ }).click();
  await expect(page.getByText('475.000 ₫', { exact: true })).toHaveCount(3);
  await expect(page.getByText('1.577.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('524.875 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('425.125 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('Tổng chi phí dự kiến', { exact: true })).toBeVisible();
  await expect(page.getByText('1.102.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('Gross toàn bộ + tổng chi phí dự kiến')).toBeVisible();
  novemberGross = 550000;
  await expect(page.getByText('550.000 ₫', { exact: true })).toHaveCount(3, { timeout: 10000 });
  await expect(page.getByText('1.652.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('607.750 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('492.250 ₫', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Dự toán & Tạm ứng ngày 15' }).click();
  await expect(page.getByText('6.000.000 ₫')).toBeVisible();
  await page.getByLabel('Kỳ lương', { exact: true }).fill('2026-10');
  await page.getByRole('tab', { name: 'Bảng lương & Phiếu chi tiết' }).click();
  const partTime = page.getByRole('row').filter({ hasText: 'Nhân viên bán thời gian' });
  await expect(partTime.getByRole('cell', { name: '620.000 ₫', exact: true })).toHaveCount(3);
  await expect(employee.getByRole('cell', { name: '-300.000 ₫', exact: true })).toHaveCount(1);
  await expect(page.getByText('11.502.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('12.122.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('2.122.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('1.062.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('978.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('1.102.000 ₫', { exact: true })).toBeVisible();
  const filter = page.getByRole('combobox', { name: 'Lọc theo loại hợp đồng' });
  await filter.selectOption('PT');
  await expect(partTime).toBeVisible();
  await expect(employee).toHaveCount(0);
  await expect(page.getByText('12.122.000 ₫', { exact: true })).toBeVisible();
  await expect(page.getByText('Thực lĩnh (Net) · Kỳ 2026-10')).toBeVisible();
  await filter.selectOption('FT');
  await expect(employee).toBeVisible();
  await expect(partTime).toHaveCount(0);
  await filter.selectOption('');
  await expect(employee).toBeVisible();
  await expect(partTime).toBeVisible();
  expect(pageErrors).toEqual([]);
});
