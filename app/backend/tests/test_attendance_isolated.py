"""Attendance tests with a prepared shift, without shift requests or face enrollment."""
from test_enrollment import env, profile
from hrm.core import timesheet


def test_timesheet_from_supplied_events():
    shifts = [dict(shift_id='test-shift', employee_id='NV0001', branch_id='CN01',
                   start='2026-01-02T07:00:00+07:00', end='2026-01-02T15:00:00+07:00',
                   break_minutes=0, approved_ot_minutes=0, ot_multiplier=1.5)]
    events = [dict(shift_id='test-shift', scan_type='IN', ts='2026-01-02T07:10:00+07:00'),
              dict(shift_id='test-shift', scan_type='OUT', ts='2026-01-02T15:00:00+07:00')]

    row = timesheet(shifts, events, [])[0]

    assert row['status'] == 'present'
    assert row['late_minutes'] == 10
    assert row['regular_hours'] == 7.8333


def test_manual_attendance_with_directly_prepared_shift(env):
    _, client, *_ = env
    employee_id = profile(client).json()['employee_id']
    shift = dict(shift_id='test-shift', employee_id=employee_id, branch_id='CN01',
                 start='2026-01-02T07:00:00+07:00', end='2026-01-02T15:00:00+07:00')
    response = client.put('/api/hrm/shifts', json=shift)
    assert response.status_code == 200, response.text

    for scan_type, ts in [('IN', '2026-01-02T07:10:00+07:00'),
                          ('OUT', '2026-01-02T15:00:00+07:00')]:
        response = client.post('/api/hrm/events/manual', json=dict(
            employee_id=employee_id, shift_id='test-shift', scan_type=scan_type,
            ts=ts, reason='Kiểm thử chấm công độc lập'))
        assert response.status_code == 200, response.text

    rows = client.get('/api/hrm/attendance?month=2026-01').json()
    assert len(rows) == 1
    assert rows[0]['status'] == 'present'
    assert rows[0]['late_minutes'] == 10
    assert rows[0]['regular_hours'] == 7.8333
