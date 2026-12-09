from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from itertools import groupby

from hrm import core
from hrm.store import get, records

ADVANCE_KIND = 'payroll_advance'
ADVANCE_RATE = Decimal('0.90')


def advance_key(month, employee_id):
    return f'{month}:{employee_id}'


def month_advances(con, month):
    return {
        record['employee_id']: record
        for record in records(con, ADVANCE_KIND) if record['month'] == month
    }


def historical_estimates(con, month, employees):
    first = date.fromisoformat(month + '-01')
    months = []
    for _ in range(2):
        first = (first - timedelta(days=1)).replace(day=1)
        months.append(first.isoformat()[:7])
    history = {}
    for previous in months:
        snapshot = get(con, 'payroll', previous)
        if snapshot and snapshot['status'] == 'finalized':
            for row in snapshot['rows']:
                if row['contract_type'] == 'FT' and row.get('base_pay') is not None:
                    history.setdefault(row['employee_id'], []).append((previous, row['base_pay']))
    estimates = []
    for employee in employees:
        if employee['contract_type'] != 'FT':
            continue
        samples = history.get(employee['employee_id'], [])
        estimate = {
            'employee_id': employee['employee_id'],
            'full_name': employee['full_name'],
            'contract_type': employee['contract_type'],
        }
        if samples:
            estimate['estimated_gross'] = min(amount for _, amount in samples)
        estimates.append(estimate)
    return estimates


def attendance_rows(data, *, cutoff=None, employee_id=None, events_until=None):
    types = {e['employee_id']: e['contract_type'] for e in data['employees']}
    events = {}
    events_until = events_until or cutoff
    for event in data['events']:
        if events_until is None or core.dt(event['ts']) <= events_until:
            events.setdefault(event['shift_id'], []).append(event)
    rows = []
    for shift in sorted(data['shifts'], key=lambda shift: shift['start']):
        if employee_id is not None and shift['employee_id'] != employee_id:
            continue
        try:
            if cutoff is not None and core.dt(shift['end']) > cutoff:
                continue
            row, = core.timesheet([shift], events.get(shift['shift_id'], []), data['leaves'])
        except ValueError as ex:
            row = dict(shift_id=shift['shift_id'], employee_id=shift['employee_id'],
                       branch_id=shift['branch_id'], work_date=shift['start'][:10],
                       status='invalid', flags=[str(ex)])
        rows.append({'contract_type': types.get(row['employee_id']), **row})
    return rows


def employee_pay(employee, rows, month, parameters, advance):
    employee_id = employee['employee_id']
    cfg = parameters['payroll_2026_policy']
    pending = [row for row in rows if row['status'] == 'incomplete']
    if any(row['status'] == 'invalid' for row in rows):
        raise ValueError('Có ca chấm công không hợp lệ. Kiểm tra chi tiết ở bảng công.')
    if employee['contract_type'] == 'PT':
        rows = [row for row in rows if row['status'] != 'incomplete']
        if pending and not any(row['status'] in ('present', 'paid_leave') for row in rows):
            raise ValueError('Chưa có ca đủ lượt vào/ra hoặc phép có lương để tính.')
    metrics = core.metrics_from_rows(employee_id, rows, cfg)
    row = core.calculate_employee(employee, metrics, parameters['contracts'].get(employee_id),
                                  month, cfg, parameters['adjustments'].get(employee_id),
                                  allow_negative_net=employee['contract_type'] == 'FT',
                                  pending_shifts=len(pending))
    already_paid = advance.get('paid_amount', 0)
    row.update(pending_shift_count=len(pending), advance_paid=already_paid,
               balance_due=row['net']-already_paid)
    return row


def reviewed_shifts(employee_id, rows, cfg):
    payable, pending = [], 0
    for row in rows:
        if row['status'] in ('invalid', 'incomplete', 'absent') or {
            'leave_and_work_conflict', 'unsupported_shift_window'
        }.intersection(row['flags']):
            pending += 1
            continue
        try:
            core.metrics_from_rows(employee_id, [row], cfg)
        except ValueError:
            pending += 1
            continue
        payable.append(row)
    return payable, pending


def work_pay_summary(employees, rows, shifts, month, configuration, policy_error=None, *,
                     snapshot, through_date, month_end, advances):
    cfg = configuration['payroll_2026_policy'] if configuration else None
    contracts = configuration['contracts'] if configuration else {}
    snapshot = snapshot or {}
    finalized = snapshot.get('status') == 'finalized'
    adjustments = snapshot.get('parameters', {}).get('adjustments', {})
    by_employee = defaultdict(list)
    for row in rows:
        by_employee[row['employee_id']].append(row)
    scheduled = defaultdict(Decimal)
    for shift in shifts:
        seconds = (core.dt(shift['end']) - core.dt(shift['start'])).total_seconds()
        minutes = max(0, core.dec(seconds) / 60 - shift['break_minutes'])
        eid = shift['employee_id']
        scheduled[eid] += minutes / 60

    result = []
    income_keys = ('base_pay', 'ot_pay', 'night_extra_pay', 'allowance', 'bonus')
    pay_keys = ('gross', 'net', 'insurance', 'tax', 'other_deduction', 'employer_insurance')
    for employee in employees:
        eid = employee['employee_id']
        typ = employee['contract_type']
        salary = employee.get('contract_salary' if finalized else 'base_salary')
        rate_value = core.dec((salary if typ == 'FT' else employee.get('hourly_rate')) or 0)
        planned_hours = scheduled.get(eid, 0)
        projected_gross = None
        if through_date and rate_value > 0:
            if typ == 'FT':
                projected_gross = core.money(rate_value * through_date.day / month_end.day)
            else:
                projected_gross = core.money(rate_value * planned_hours)
        advance_paid = advances.get(eid, {}).get('paid_amount', 0)
        item = dict(employee_id=eid, full_name=employee['full_name'], contract_type=typ,
                    contract_salary=core.money(rate_value) if typ == 'FT' and rate_value > 0 else None,
                    projected_gross=projected_gross, projected_employer_cost=None,
                    scheduled_hours=float(planned_hours),
                    actual_base_pay=None, paid_hours=None, worked_days=None, hourly_rate=None,
                    income=None, pending_shift_count=None, calculation_error=None,
                    advance_paid=advance_paid, **dict.fromkeys(pay_keys))
        result.append(item)
        if finalized:
            item.update({key: employee.get(key) for key in pay_keys})
            employer_insurance = employee.get('employer_insurance')
            if employer_insurance is None and employee.get('employer_total_cost') is not None:
                employer_insurance = employee['employer_total_cost'] - employee['gross']
            if projected_gross is not None and employer_insurance is not None:
                item['projected_employer_cost'] = projected_gross + employer_insurance
            item.update(actual_base_pay=employee.get('base_pay'),
                        paid_hours=employee.get('regular_paid_hours'), worked_days=employee.get('worked_days'),
                        hourly_rate=employee.get('hourly_rate'), pending_shift_count=employee.get('pending_shift_count'),
                        advance_paid=employee.get('advance_paid', advance_paid),
                        income={key: employee.get(key) for key in income_keys})
            continue
        if not cfg or not through_date:
            continue
        contract = contracts.get(eid)
        if projected_gross is not None and contract:
            try:
                # Monthly employer contributions use the agreed contract basis, independent of hours worked.
                budget = core.calculate_employee(employee, {}, contract, month, cfg, allow_negative_net=True)
            except ValueError:
                pass  # A contract that needs review cannot supply a reliable employer contribution.
            else:
                item['projected_employer_cost'] = projected_gross + budget['employer_insurance']
        employee_rows = by_employee[eid]
        payable, pending = reviewed_shifts(eid, employee_rows, cfg)
        metrics = core.metrics_from_rows(eid, payable, cfg)
        metrics['unpaid_workdays'] = len({row['work_date'] for row in employee_rows
                                          if row['status'] in ('absent', 'unpaid_leave')})
        paid_hours = metrics['regular_hours'] + metrics['paid_leave_hours']
        item.update(paid_hours=float(paid_hours), worked_days=metrics['worked_days'], pending_shift_count=pending)
        adjustment = adjustments.get(eid, {})
        has_activity = bool(employee_rows or any(adjustment.values()) or advance_paid)
        if not has_activity:
            item.update(dict.fromkeys(pay_keys, 0))
        if rate_value <= 0:
            if has_activity:
                item['calculation_error'] = 'Chưa cấu hình mức lương của nhân viên cho kỳ này.'
            continue
        rate = core.hourly_wage(employee, cfg, {})
        item['hourly_rate'] = float(rate)
        if not has_activity:
            item.update(actual_base_pay=0, income=dict.fromkeys(income_keys, 0))
            continue
        income = core.payroll_income(metrics, metrics, rate, cfg, contract or {}, adjustment,
                                     contract_type=typ, pending_shifts=pending)
        item.update(gross=income['gross'], actual_base_pay=income['base_pay'],
                    income={key: income[key] for key in income_keys})
        try:
            pay = core.calculate_employee(employee, metrics, contract, month, cfg, adjustment,
                                          allow_negative_net=typ == 'FT', pending_shifts=pending)
        except ValueError as exc:
            item['calculation_error'] = str(exc)
        else:
            item.update({key: pay[key] for key in pay_keys})

    return dict(month=month, through_date=through_date, employees=result, policy_error=policy_error)


def daily_earnings(employee_id, rows, cfg, rate, now):
    """Estimate earned gross pay by shift start date using the monthly pay rules."""
    eligible = [
        row for row in rows if row['work_date'] <= now.date().isoformat()
        and (not row.get('scheduled_end') or core.dt(row['scheduled_end']) <= now)
    ]
    daily = []
    for day, shifts in groupby(sorted(eligible, key=lambda row: row['work_date']), key=lambda row: row['work_date']):
        payable, pending = reviewed_shifts(employee_id, shifts, cfg)
        metrics = core.metrics_from_rows(employee_id, payable, cfg)
        base, ot, hours, _ = core.work_pay(metrics, rate)
        night = core.money(rate * metrics['regular_night_hours'] * Decimal('.3'))
        daily.append(dict(work_date=day, regular_paid_hours=float(hours), base_pay=base, ot_pay=ot,
                          night_extra_pay=night, amount=base+ot+night if payable else None,
                          pending_shift_count=pending))
    return daily


def advance_preview(employee, rows, month, cfg, contract, cutoff):
    employee_id = employee['employee_id']
    if employee['contract_type'] != 'FT':
        raise ValueError('Tạm ứng ngày 15 chỉ áp dụng cho nhân viên full-time')
    core.validate_pay_period(contract, month, cfg)
    pending = 0
    verified = []
    for row in rows:
        if row['status'] in ('invalid', 'incomplete') or {'leave_and_work_conflict', 'unsupported_shift_window'}.intersection(row['flags']):
            pending += 1
        elif row['status'] == 'present':
            verified.append({**row, 'check_out': min(core.dt(row['check_out']), cutoff).isoformat()})
    if not verified:
        raise ValueError('Chưa có công hợp lệ đến ngày 15 để tính tạm ứng')
    metrics = core.metrics_from_rows(employee_id, verified, cfg)
    rate = core.hourly_wage(employee, cfg, contract)
    base, overtime, paid_hours, _ = core.work_pay(metrics, rate)
    accrued = base + overtime
    if not accrued:
        raise ValueError('Chưa phát sinh lương công hoặc OT đến ngày 15')
    return dict(month=month, employee_id=employee_id, through_date=month+'-15',
                base_pay=base, ot_pay=overtime, accrued=accrued,
                paid_days=float(paid_hours / core.dec(cfg['hours_per_day'])),
                suggested_amount=core.money(Decimal(accrued)*ADVANCE_RATE),
                pending_shift_count=pending, paid_amount=0,
                calculated_at=datetime.now(core.VN).isoformat())
