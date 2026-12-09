import csv
import hashlib
import io
import json
import math
import os
import re
import urllib.error
import urllib.request
import uuid
from calendar import monthrange
from datetime import date, datetime, timedelta
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from models import Employee as EmployeeRecord, WorkflowAudit
from hrm.store import settings
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ConfigDict
from hrm import core, payroll_reports as reports
from hrm import payroll_workflow as workflow
from hrm.auth import hr, user
from hrm.store import db, records, get, put, audit, ROOT

router = APIRouter(prefix='/api/hrm',tags=['HRM workflow'])

class Model(BaseModel):
    model_config = ConfigDict(extra='forbid',allow_inf_nan=False)

class Employee(Model):
    employee_id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,40}$')
    full_name: str = Field(min_length=1,max_length=120)
    branch_id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,40}$')
    contract_type: Literal['FT','PT']
    base_salary: int = Field(default=0,ge=0,le=10000000000)
    hourly_rate: int = Field(default=0,ge=0,le=100000000)
    active: bool = True

class Shift(Model):
    shift_id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,80}$')
    employee_id: str
    branch_id: str
    start: datetime
    end: datetime
    break_minutes: int = Field(default=0,ge=0,le=240)
    approved_ot_minutes: int = Field(default=0,ge=0,le=90)
    ot_multiplier: float = Field(default=1.5,ge=1,le=5)

class ManualEvent(Model):
    employee_id: str
    shift_id: str
    scan_type: Literal['IN','OUT']
    ts: datetime
    reason: str = Field(min_length=5,max_length=300)

class Leave(Model):
    employee_id: str
    start_date: date
    end_date: date
    leave_type: Literal['PAID','UNPAID']
    reason: str = Field(min_length=3,max_length=300)

class Decision(Model):
    status: Literal['approved','rejected']

class ShiftRequest(Model):
    employee_id: str
    start: datetime
    end: datetime
    note: str = Field(min_length=3,max_length=300)

class ReadNotification(Model):
    read: Literal[True]

class ZaloContact(Model):
    phone: str = Field(pattern=r'^(84|\+84)[0-9]{9,10}$')
    opt_in: bool

def notify(con, recipient, title, message, link, actor):
    item=dict(notification_id=uuid.uuid4().hex,recipient=recipient,title=title,message=message,
              link=link,created_at=datetime.now(core.VN).isoformat(),read=False)
    put(con,'notifications',item['notification_id'],item)
    # External delivery requires a verified Zalo OA/ZBS account, approved template,
    # recipient opt-in/identifier and credentials. Never send implicitly from API writes.
    if recipient!='hr':
        outbox=dict(id=uuid.uuid4().hex,notification_id=item['notification_id'],recipient=recipient,
                    channel='zalo',status='awaiting_configuration',created_at=item['created_at'])
        put(con,'notification_outbox',outbox['id'],outbox)
    audit(con,actor,'notification_created',{'id':item['notification_id'],'recipient':recipient})
    return item

class Adjustment(Model):
    allowance: int = Field(default=0,ge=0,le=10000000000)
    bonus: int = Field(default=0,ge=0,le=10000000000)
    insurance: int = Field(default=0,ge=0,le=10000000000)
    tax: int = Field(default=0,ge=0,le=10000000000)
    other_deduction: int = Field(default=0,ge=0,le=10000000000)

class Run(Model):
    standard_hours: float = Field(default=208,gt=0,le=744)
    adjustments: dict[str,Adjustment] = Field(default_factory=dict)
    note: str = Field(min_length=5,max_length=500)
    employee_id: str | None = None

class AdvancePayment(Model):
    calculation_id: str
    amount: int = Field(gt=0,le=10000000000)

class Close(Model):
    reviewed: Literal[True]
    input_hash: str


def month_check(month):
    try:
        d=date.fromisoformat(month+'-01')
        if d.strftime('%Y-%m')!=month:
            raise ValueError()
    except ValueError:
        raise HTTPException(422,'Kỳ lương phải có dạng YYYY-MM')

def unlocked(con, month):
    p=get(con,'payroll',month)
    if p and p['status']=='finalized':
        raise HTTPException(409,f'Kỳ {month} đã chốt; không được đổi công hoặc lịch ca')

def employee_exists(con,eid):
    e=get(con,'employees',eid)
    if not e or not e['active']:
        raise HTTPException(422,'Nhân viên không tồn tại hoặc đã ngừng hoạt động')
    return e

def scope(u,rows):
    return rows if u['role']=='hr' else [r for r in rows if r.get('employee_id')==u['employee_id']]

@router.get('/employees')
def employees(u=Depends(user)):
    with db() as con:
        return scope(u,records(con,'employees'))

# Employee creation and updates use /api/employees, the shared registration API.

@router.get('/shifts')
def shifts(month: str,u=Depends(user)):
    month_check(month)
    with db() as con:
        return scope(u,[s for s in records(con,'shifts') if s['start'][:7]==month])

@router.put('/shifts')
def save_shift(body: Shift,u=Depends(hr)):
    s=body.model_dump(mode='json')
    start,end=core.dt(s['start']),core.dt(s['end'])
    s['start'],s['end']=start.isoformat(),end.isoformat()
    if start.date()!=end.date() or (start.strftime('%H:%M:%S'),end.strftime('%H:%M:%S')) not in core.SHIFT_WINDOWS:
        raise HTTPException(422,'Chọn ca A 07–15, B 15–23, 1 07–12, 2 12–18 hoặc 3 18–23 trong cùng ngày')
    hours=(end-start).total_seconds()/3600
    if not 0<hours<=16 or body.break_minutes>=hours*60:
        raise HTTPException(422,'Ca phải dài 0–16 giờ, giờ nghỉ nhỏ hơn độ dài ca')
    with db(True) as con:
        e=employee_exists(con,body.employee_id)
        if e['branch_id']!=body.branch_id:
            raise HTTPException(422,'Chi nhánh ca khác chi nhánh nhân viên')
        unlocked(con,s['start'][:7])
        old=get(con,'shifts',body.shift_id)
        if old:
            unlocked(con,old['start'][:7])
            if any(x['shift_id']==body.shift_id for x in records(con,'events')):
                raise HTTPException(409,'Ca đã có log; không được sửa lịch sau chấm công')
        for other in records(con,'shifts'):
            if other['employee_id']==body.employee_id and other['shift_id']!=body.shift_id:
                if start<core.dt(other['end']) and end>core.dt(other['start']):
                    raise HTTPException(409,'Ca bị chồng thời gian')
        put(con,'shifts',body.shift_id,s)
        audit(con,u['username'],'shift_update',{'before':old,'after':s})
        notify(con,body.employee_id,'Lịch làm việc đã cập nhật',
               f"Ca {s['start']} – {s['end']} đã được xếp cho bạn.",'/portal.html#schedule',u['username'])
    return s

@router.post('/shift-requests',status_code=201)
def create_shift_request(body: ShiftRequest,u=Depends(user)):
    if u['role']!='hr' and body.employee_id!=u['employee_id']:
        raise HTTPException(403,'Chỉ được đăng ký ca cho chính mình')
    start,end=core.dt(body.start.isoformat()),core.dt(body.end.isoformat())
    hours=(end-start).total_seconds()/3600
    if not 0<hours<=16:
        raise HTTPException(422,'Ca đăng ký phải dài hơn 0 và không quá 16 giờ')
    if start<=datetime.now(core.VN):
        raise HTTPException(422,'Chỉ được đăng ký ca trong tương lai')
    item=dict(request_id=uuid.uuid4().hex,employee_id=body.employee_id,start=start.isoformat(),
              end=end.isoformat(),note=body.note,status='pending',created_at=datetime.now(core.VN).isoformat())
    with db(True) as con:
        employee_exists(con,body.employee_id)
        unlocked(con,start.strftime('%Y-%m'))
        for other in records(con,'shift_requests'):
            if other['employee_id']==body.employee_id and other['status']=='pending' and start<core.dt(other['end']) and end>core.dt(other['start']):
                raise HTTPException(409,'Đã có đăng ký ca chờ duyệt trùng thời gian')
        put(con,'shift_requests',item['request_id'],item)
        audit(con,u['username'],'shift_request',item)
        notify(con,'hr','Có đăng ký ca mới',f"Nhân viên {body.employee_id} đăng ký ca {item['start']}.",'/portal.html#schedule',u['username'])
    return item

@router.get('/shift-requests')
def list_shift_requests(u=Depends(user)):
    with db() as con:
        return scope(u,records(con,'shift_requests'))

@router.post('/shift-requests/{key}/decision')
def decide_shift_request(key: str,body: Decision,u=Depends(hr)):
    with db(True) as con:
        item=get(con,'shift_requests',key)
        if not item:
            raise HTTPException(404,'Không tìm thấy đăng ký ca')
        if item['status']!='pending':
            raise HTTPException(409,'Đăng ký ca đã được xử lý')
        start,end=core.dt(item['start']),core.dt(item['end'])
        unlocked(con,start.strftime('%Y-%m'))
        if body.status=='approved':
            employee=employee_exists(con,item['employee_id'])
            for other in records(con,'shifts'):
                if other['employee_id']==item['employee_id'] and start<core.dt(other['end']) and end>core.dt(other['start']):
                    raise HTTPException(409,'Ca được duyệt chồng lịch hiện có')
            shift=dict(shift_id='REQ-'+key,employee_id=item['employee_id'],branch_id=employee['branch_id'],
                       start=item['start'],end=item['end'],break_minutes=0,approved_ot_minutes=0,ot_multiplier=1.5)
            put(con,'shifts',shift['shift_id'],shift)
            item['shift_id']=shift['shift_id']
        item['status']=body.status
        item['reviewed_by']=u['username']
        put(con,'shift_requests',key,item)
        audit(con,u['username'],'shift_request_decision',item)
        notify(con,item['employee_id'],'Đăng ký ca đã được xử lý',
               'Đăng ký ca của bạn đã '+('được duyệt.' if body.status=='approved' else 'bị từ chối.'),
               '/portal.html#schedule',u['username'])
    return item

@router.get('/notifications')
def list_notifications(u=Depends(user)):
    recipient='hr' if u['role']=='hr' else u['employee_id']
    with db() as con:
        return sorted([n for n in records(con,'notifications') if n['recipient']==recipient],
                      key=lambda n:n['created_at'],reverse=True)[:100]

@router.post('/notifications/{key}/read')
def read_notification(key: str,body: ReadNotification,u=Depends(user)):
    recipient='hr' if u['role']=='hr' else u['employee_id']
    with db(True) as con:
        item=get(con,'notifications',key)
        if not item or item['recipient']!=recipient:
            raise HTTPException(404,'Không tìm thấy thông báo')
        item['read']=True
        put(con,'notifications',key,item)
    return item

@router.get('/notifications/zalo/contact')
def get_zalo_contact(u=Depends(user)):
    if not u['employee_id']:
        raise HTTPException(403,'Chỉ nhân viên liên kết mới xem số nhận tin')
    with db() as con:
        item=get(con,'zalo_contacts',u['employee_id'])
        return item or {'phone':'','opt_in':False}

@router.put('/notifications/zalo/contact')
def save_zalo_contact(body: ZaloContact,u=Depends(user)):
    if not u['employee_id']:
        raise HTTPException(403,'Chỉ nhân viên liên kết mới đăng ký số nhận tin')
    item={'phone':body.phone.lstrip('+'),'opt_in':body.opt_in,'employee_id':u['employee_id']}
    with db(True) as con:
        put(con,'zalo_contacts',u['employee_id'],item)
        audit(con,u['username'],'zalo_contact_updated',{'employee_id':u['employee_id'],'opt_in':body.opt_in})
    return item

@router.get('/notifications/zalo/status')
def zalo_status(u=Depends(hr)):
    with db() as con:
        items=records(con,'notification_outbox')
        return {'configured':bool(os.getenv('ZALO_ACCESS_TOKEN') and os.getenv('ZALO_TEMPLATE_ID') and os.getenv('ZALO_TEMPLATE_DATA_JSON')),
                'awaiting_configuration':sum(x['status']=='awaiting_configuration' for x in items),
                'sent':sum(x['status']=='sent' for x in items)}

@router.post('/notifications/zalo/dispatch')
def dispatch_zalo(u=Depends(hr)):
    token=os.getenv('ZALO_ACCESS_TOKEN')
    template_id=os.getenv('ZALO_TEMPLATE_ID')
    template_json=os.getenv('ZALO_TEMPLATE_DATA_JSON')
    if not all((token,template_id,template_json)):
        raise HTTPException(409,'Cần ZALO_ACCESS_TOKEN, ZALO_TEMPLATE_ID và ZALO_TEMPLATE_DATA_JSON')
    try:
        template=json.loads(template_json)
        if not isinstance(template,dict) or not all(isinstance(k,str) and isinstance(v,str) for k,v in template.items()):
            raise ValueError()
    except (ValueError,TypeError):
        raise HTTPException(422,'ZALO_TEMPLATE_DATA_JSON phải là object gồm các chuỗi')
    sent=skipped=failed=0
    with db() as con:
        pending=[x for x in records(con,'notification_outbox') if x['status']=='awaiting_configuration'][:50]
    for item in pending:
        with db() as con:
            contact=get(con,'zalo_contacts',item['recipient'])
            notification=get(con,'notifications',item['notification_id'])
        if not contact or not contact['opt_in'] or not notification:
            skipped+=1
            continue
        values={'employee_id':item['recipient'],'message':notification['message'],
                'title':notification['title'],'date':notification['created_at'][:10]}
        payload={'phone':contact['phone'],'template_id':template_id,
                 'template_data':{k:re.sub(r'\{(employee_id|message|title|date)\}',lambda match:values[match.group(1)],v)
                                  for k,v in template.items()},'tracking_id':item['id'][:32]}
        request=urllib.request.Request('https://business.openapi.zalo.me/message/template',
            data=json.dumps(payload,ensure_ascii=False).encode(),method='POST',
            headers={'access_token':token,'Content-Type':'application/json'})
        try:
            with urllib.request.urlopen(request,timeout=10) as response:
                result=json.load(response)
            success=result.get('error')==0
        except (urllib.error.URLError,ValueError,TimeoutError):
            success=False
        with db(True) as con:
            current=get(con,'notification_outbox',item['id'])
            if current and current['status']=='awaiting_configuration':
                current['status']='sent' if success else 'failed'
                current['processed_at']=datetime.now(core.VN).isoformat()
                put(con,'notification_outbox',item['id'],current)
                audit(con,u['username'],'zalo_dispatch',{'id':item['id'],'status':current['status']})
        sent+=int(success)
        failed+=int(not success)
    return {'sent':sent,'skipped_no_consent_or_contact':skipped,'failed':failed}

def record_event(con,eid,kind,ts,actor,source,reason='',shift_id=None,event_id=None,device_id=None,similarity=0):
    employee=employee_exists(con,eid)
    stamp=core.dt(ts)
    candidates=[s for s in records(con,'shifts') if s['employee_id']==eid and s['branch_id']==employee['branch_id']
                and core.dt(s['start'])-timedelta(hours=2)<=stamp<=core.dt(s['end'])+timedelta(hours=4)
                and (kind=='OUT' or stamp<core.dt(s['end']))]
    if shift_id:
        candidates=[s for s in candidates if s['shift_id']==shift_id]
    if device_id:
        p=settings().data_dir/'clean/devices.csv'
        if not p.is_file():
            raise HTTPException(422,'Thiếu danh sách thiết bị data/clean/devices.csv')
        with p.open(encoding='utf-8-sig') as f:
            device=next((r for r in csv.DictReader(f) if r['device_id']==device_id),None)
        if not device:
            raise HTTPException(422,'Thiết bị không được đăng ký')
        candidates=[s for s in candidates if s['branch_id']==device['branch_id']]
    if not candidates:
        raise HTTPException(409,'no_shift: Chưa có lịch ca phù hợp với nhân viên, chi nhánh và thời điểm chấm công')
    if len(candidates)>1:
        raise HTTPException(409,'ambiguous_shift: Có nhiều ca phù hợp; HR cần kiểm tra lịch ca')
    s=candidates[0]
    unlocked(con,s['start'][:7])
    key=event_id or uuid.uuid4().hex
    previous=get(con,'events',key)
    if previous:
        return previous
    for e in records(con,'events'):
        if e['shift_id']==s['shift_id'] and e['scan_type']==kind and abs((core.dt(e['ts'])-stamp).total_seconds())<60:
            return e
    e=dict(event_id=key,employee_id=eid,shift_id=s['shift_id'],scan_type=kind,ts=stamp.isoformat(),source=source,reason=reason,device_id=device_id,similarity=similarity)
    put(con,'events',key,e)
    audit(con,actor,'attendance_event',e)
    return e

@router.post('/events/manual')
def manual(body: ManualEvent,u=Depends(hr)):
    with db(True) as con:
        return record_event(con,body.employee_id,body.scan_type,body.ts.isoformat(),u['username'],'MANUAL',body.reason,body.shift_id)

@router.get('/events')
def events(month: str,u=Depends(user)):
    month_check(month)
    with db() as con:
        ids={s['shift_id'] for s in records(con,'shifts') if s['start'][:7]==month}
        return scope(u,[e for e in records(con,'events') if e['shift_id'] in ids])

@router.post('/events/import-live')
def import_live(u=Depends(hr)):
    p=settings().data_dir/'live/scan_log.csv'
    if not p.exists():
        return {'imported':0,'errors':[]}
    errors=[]
    imported=0
    with p.open(encoding='utf-8-sig') as f:
        for i,r in enumerate(csv.DictReader(f),2):
            key='legacy-'+hashlib.sha256(json.dumps(r,sort_keys=True).encode()).hexdigest()
            try:
                with db(True) as con:
                    if get(con,'events',key):
                        continue
                    kind=r['scan_type'].upper()
                    if kind not in ('IN','OUT'):
                        raise ValueError('scan_type không hợp lệ')
                    before=len(records(con,'events'))
                    record_event(con,r['employee_id'],kind,r['ts'],u['username'],'LEGACY_FACE',event_id=key,device_id=r['device_id'])
                    imported+=len(records(con,'events'))-before
            except (HTTPException,ValueError,KeyError) as ex:
                errors.append({'line':i,'error':str(getattr(ex,'detail',ex))})
    return {'imported':imported,'errors':errors}

@router.post('/leaves')
def request_leave(body: Leave,u=Depends(user)):
    if u['role']!='employee' or body.employee_id!=u['employee_id']:
        raise HTTPException(403,'Nhân viên chỉ được gửi đơn nghỉ phép cho chính mình')
    if body.end_date<body.start_date or (body.end_date-body.start_date).days>366:
        raise HTTPException(422,'Khoảng nghỉ không hợp lệ')
    item=body.model_dump(mode='json') | {'leave_id':uuid.uuid4().hex,'status':'pending'}
    with db(True) as con:
        employee_exists(con,body.employee_id)
        put(con,'leaves',item['leave_id'],item)
        audit(con,u['username'],'leave_request',item)
    return item

@router.get('/leaves')
def leaves(u=Depends(user)):
    with db() as con:
        rows = scope(u, records(con, 'leaves'))
        if u['role'] == 'hr':
            names = {employee['employee_id']: employee['full_name'] for employee in records(con, 'employees')}
            return [{**row, 'full_name': names.get(row['employee_id'], row['employee_id'])} for row in rows]
        return rows

@router.post('/leaves/{key}/decision')
def approve_leave(key: str,body: Decision,u=Depends(hr)):
    key = key.strip()
    with db(True) as con:
        l=get(con,'leaves',key)
        if not l:
            raise HTTPException(404,'Không tìm thấy đơn')
        if l['status']!='pending':
            raise HTTPException(409,'Đơn đã được xử lý')
        for p in records(con,'payroll'):
            if p['status']=='finalized' and l['start_date'][:7]<=p['month']<=l['end_date'][:7]:
                raise HTTPException(409,'Đơn thuộc kỳ lương đã chốt')
        if body.status=='approved':
            for other in records(con,'leaves'):
                if other['employee_id']==l['employee_id'] and other['status']=='approved' and l['start_date']<=other['end_date'] and l['end_date']>=other['start_date']:
                    raise HTTPException(409,'Trùng khoảng nghỉ đã duyệt')
        l['status']=body.status
        l['reviewed_by']=u['username']
        put(con,'leaves',key,l)
        audit(con,u['username'],'leave_decision',l)
    return l

def inputs(con,month):
    shifts=[s for s in records(con,'shifts') if s['start'][:7]==month]
    ids={s['shift_id'] for s in shifts}
    return {'shifts':shifts,'events':[e for e in records(con,'events') if e['shift_id'] in ids],
            'leaves':[l for l in records(con,'leaves') if l['status']=='approved' and l['start_date'][:7]<=month<=l['end_date'][:7]],
            'employees':records(con,'employees')}

def fingerprint(data):
    return hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()

@router.get('/attendance')
def attendance(month: str,u=Depends(user), contract_type: Literal['FT','PT'] | None = None, q: str = '',
               branch_id: str | None = None):
    month_check(month)
    with db() as con:
        data=inputs(con,month)
        query = q.strip().casefold()
        matches = {e['employee_id'] for e in data['employees']
                   if query in f"{e['employee_id']} {e['full_name']}".casefold()}
        return [row for row in scope(u, workflow.attendance_rows(data))
                if (contract_type is None or row['contract_type'] == contract_type)
                and (branch_id is None or row['branch_id'] == branch_id)
                and (not query or row['employee_id'] in matches)]


@router.get('/payroll/{month}/planning')
def payroll_planning(month: str, u=Depends(user)):
    month_check(month)
    with db() as con:
        employees = scope(u, records(con, 'employees'))
        advances = scope(u, list(workflow.month_advances(con, month).values()))
        result = {'estimates': workflow.historical_estimates(con, month, employees),
                  'advances': {row['employee_id']: row for row in advances}}
        if u['role'] == 'hr':
            data = inputs(con, month)
            snapshot = get(con, 'payroll', month)
            year, number = map(int, month.split('-'))
            month_end = date(year, number, monthrange(year, number)[1])
            now = datetime.now(core.VN)
            cutoff_date = min(month_end, now.date())
            finalized = snapshot and snapshot['status'] == 'finalized'
            hired = set(con.scalars(select(EmployeeRecord.employee_id)
                                    .where(EmployeeRecord.hire_date <= cutoff_date.isoformat())))
            scheduled = {shift['employee_id'] for shift in data['shifts']}
            roster = [employee for employee in employees if employee['contract_type'] in ('FT', 'PT')
                      and ((employee['active'] and employee['employee_id'] in hired)
                           or employee['employee_id'] in scheduled)]
            if finalized:
                roster = snapshot['rows']
            through_date = cutoff_date if cutoff_date.strftime('%Y-%m') == month else None
            comparison = dict(snapshot=snapshot, through_date=through_date, month_end=month_end,
                              advances=result['advances'])
            shifts = [shift for shift in data['shifts'] if finalized or core.dt(shift['end']) <= now]
            try:
                configuration = (snapshot.get('parameters') if finalized else None) or reports.configuration(con, month)
                cfg = configuration['payroll_2026_policy']
                if not cfg['supported_from'] <= month <= cfg['supported_until']:
                    raise ValueError('Chưa có chính sách lương công áp dụng cho kỳ này')
            except ValueError as exc:
                result['work_pay_summary'] = workflow.work_pay_summary(roster, [], shifts, month, None, str(exc), **comparison)
            else:
                rows = snapshot.get('attendance', []) if finalized else workflow.attendance_rows(data, cutoff=now)
                result['work_pay_summary'] = workflow.work_pay_summary(roster, rows, shifts, month, configuration, **comparison)
        return result


@router.get('/self')
def employee_dashboard(month: str, u=Depends(user)):
    month_check(month)
    if u['role'] != 'employee':
        raise HTTPException(403, 'Trang này dành cho tài khoản nhân viên')
    employee_id = u['employee_id']
    now = datetime.now(core.VN)
    with db() as con:
        employee = get(con, 'employees', employee_id)
        if employee is None:
            raise HTTPException(404, 'Không tìm thấy hồ sơ nhân viên')
        data = inputs(con, month)
        attendance = workflow.attendance_rows(data, employee_id=employee_id, events_until=now)
        advance = get(con, workflow.ADVANCE_KIND, workflow.advance_key(month, employee_id))
        snapshot = get(con, 'payroll', month)
        published = scope(u, snapshot['rows']) if snapshot and snapshot['status'] == 'finalized' else []
        monthly = published[0] if published else None
        daily, error = [], None
        if attendance:
            try:
                saved_policy = snapshot.get('parameters', {}).get('payroll_2026_policy') if monthly else None
                if saved_policy and snapshot.get('attendance') and monthly.get('hourly_rate') is not None:
                    cfg = saved_policy
                    daily = workflow.daily_earnings(employee_id, scope(u, snapshot['attendance']), cfg,
                                                    core.dec(monthly['hourly_rate']), now)
                else:
                    config = reports.configuration(con, month)
                    cfg = config['payroll_2026_policy']
                    contract = config['contracts'].get(employee_id)
                    core.validate_pay_period(contract, month, cfg)
                    daily = workflow.daily_earnings(employee_id, attendance, cfg,
                                                    core.hourly_wage(employee, cfg, contract), now)
            except ValueError as ex:
                error = str(ex)
        profile_fields = ('employee_id', 'full_name', 'branch_id', 'contract_type')
        monthly_fields = ('net', 'insurance', 'tax', 'advance_paid', 'balance_due', 'gross', 'other_deduction')
        return {
            'profile': {key: employee[key] for key in profile_fields},
            'shifts': scope(u, data['shifts']), 'attendance': attendance,
            'leaves': scope(u, records(con, 'leaves')),
            'daily': daily, 'daily_error': error,
            'advance': {key: advance[key] for key in ('accrued','suggested_amount','paid_amount')} if advance else None,
            'monthly': {key: monthly.get(key) for key in monthly_fields} if monthly else None,
            'as_of': now.isoformat(),
        }


@router.post('/payroll/{month}/advance/{employee_id}')
def calculate_advance(month: str, employee_id: str, u=Depends(hr)):
    month_check(month)
    day = date.fromisoformat(month + '-15')
    now = datetime.now(core.VN)
    if now.date() < day:
        raise HTTPException(409, 'Có thể tính tạm ứng từ ngày 15 của kỳ')
    with db(True) as con:
        unlocked(con, month)
        key = workflow.advance_key(month, employee_id)
        old = get(con, workflow.ADVANCE_KIND, key)
        if old and old['paid_amount']:
            raise HTTPException(409, 'Đã ghi nhận tạm ứng đã chi cho nhân viên trong kỳ')
        employee = get(con, 'employees', employee_id)
        if not employee:
            raise HTTPException(404, 'Không tìm thấy nhân viên')
        data = inputs(con, month)
        cutoff = min(now, datetime.combine(day + timedelta(days=1), datetime.min.time(), core.VN))
        try:
            config = reports.configuration(con, month)
            rows = workflow.attendance_rows(data, cutoff=cutoff, employee_id=employee_id, events_until=now)
            result = workflow.advance_preview(employee, rows, month, config['payroll_2026_policy'],
                                              config['contracts'].get(employee_id), cutoff)
        except ValueError as ex:
            raise HTTPException(422, str(ex)) from ex
        result['calculation_id'] = uuid.uuid4().hex
        put(con, workflow.ADVANCE_KIND, key, result)
        audit(con, u['username'], 'payroll_advance_calculate', result)
    return result


@router.post('/payroll/{month}/advance/{employee_id}/payment')
def record_advance_payment(month: str, employee_id: str, body: AdvancePayment, u=Depends(hr)):
    month_check(month)
    with db(True) as con:
        unlocked(con, month)
        key = workflow.advance_key(month, employee_id)
        result = get(con, workflow.ADVANCE_KIND, key)
        if not result or result['calculation_id'] != body.calculation_id:
            raise HTTPException(409, 'Tạm tính đã thay đổi. Tải lại phiếu trước khi ghi nhận.')
        if result['paid_amount']:
            if result['paid_amount'] == body.amount:
                return result
            raise HTTPException(409, 'Đã ghi nhận số tiền tạm ứng đã chi trong kỳ')
        if body.amount > result['accrued']:
            raise HTTPException(422, 'Số tiền đã chi vượt lương tạm tính đến ngày 15')
        result.update(paid_amount=body.amount, paid_at=datetime.now(core.VN).isoformat())
        put(con, workflow.ADVANCE_KIND, key, result)
        audit(con, u['username'], 'payroll_advance_payment', result)
    return result

@router.post('/payroll/{month}/calculate')
def calculate(month: str,body: Run,u=Depends(hr)):
    month_check(month)
    with db(True) as con:
        unlocked(con,month)
        data=inputs(con,month)
        employees = {e['employee_id']: e for e in data['employees']}
        target = body.employee_id
        if target is not None and target not in employees:
            raise HTTPException(404, 'Không tìm thấy nhân viên')
        if set(body.adjustments)-employees.keys():
            raise HTTPException(422,'Mã nhân viên điều chỉnh không tồn tại')
        params=body.model_dump(exclude={'employee_id'})
        now = datetime.now(core.VN)
        try:
            params.update(reports.configuration(con,month))
            cfg = params['payroll_2026_policy']
            if core.dec(params['standard_hours']) != core.dec(cfg['standard_days']) * core.dec(cfg['hours_per_day']):
                raise ValueError('Giờ chuẩn FT phải khớp cấu hình của kỳ')
        except ValueError as ex:
            raise HTTPException(422,str(ex))
        advances = workflow.month_advances(con, month)
        rows = workflow.attendance_rows(data, cutoff=now, employee_id=target)
        grouped = {}
        for row in rows:
            grouped.setdefault(row['employee_id'], []).append(row)
        selected = [target] if target is not None else sorted(
            grouped.keys() | {eid for eid, record in advances.items() if record['paid_amount']}
        )
        if not selected:
            raise HTTPException(422,'Chưa có ca đã kết thúc trong kỳ')
        previous = get(con, 'payroll', month) if target is not None else None
        pays = [row for row in (previous or {}).get('rows', []) if row['employee_id'] != target]
        errors = {eid: message for eid, message in (previous or {}).get('errors', {}).items() if eid != target}
        if target is not None:
            rows = [row for row in (previous or {}).get('attendance', []) if row['employee_id'] != target]
            rows += grouped.get(target, [])
        for eid in selected:
            try:
                advance = advances.get(eid, {})
                if not grouped.get(eid) and not advance.get('paid_amount'):
                    raise ValueError('Chưa có ca đã kết thúc trong kỳ cho nhân viên này')
                row = workflow.employee_pay(employees[eid], grouped.get(eid, []), month, params, advance)
                pays.append(row)
                if row['net'] < 0:
                    errors[eid] = 'Thực lĩnh âm do khấu trừ vượt thu nhập; đối chiếu công và hồ sơ bảo hiểm trước khi chốt.'
            except ValueError as ex:
                errors[eid] = str(ex)
        pays.sort(key=lambda row: row['employee_id'])
        paid = {eid: row['paid_amount'] for eid, row in advances.items() if row['paid_amount']}
        result=dict(month=month,status='draft',policy=params['payroll_2026_policy']['version'],parameters=params,
                    run_id=uuid.uuid4().hex,source=params.get('source','WORKFLOW'),
                    input_hash=fingerprint({"data":data,"parameters":params,"paid_advances":paid}),
                    attendance=rows,rows=pays,errors=errors,calculation_scope='employee' if target else 'all',
                    selected_employee_id=target,
                    calculated_at=now.isoformat(),calculated_by=u['username'])
        try:
            reports.archive(result)
        except OSError as ex:
            raise HTTPException(503,'Không lưu được báo cáo; kiểm tra dung lượng/quyền ghi thư mục data/reports') from ex
        put(con,'payroll_runs',result['run_id'],result)
        put(con,'payroll',month,result)
        audit(con,u['username'],'payroll_calculate',{'month':month,'input_hash':result['input_hash'],
                                                    'employee_id':target,'error_count':len(errors)})
    return result

@router.post('/payroll/{month}/finalize')
def finalize(month: str,body: Close,u=Depends(hr)):
    month_check(month)
    with db(True) as con:
        unlocked(con,month)
        p=get(con,'payroll',month)
        if not p:
            raise HTTPException(404,'Chưa tính bảng lương')
        if p.get('calculation_scope', 'all') != 'all':
            raise HTTPException(409, 'Hãy tính lại cả kỳ trước khi chốt')
        if p.get('errors'):
            raise HTTPException(409, 'Còn nhân viên có lỗi tính lương. Xem chi tiết từng hồ sơ.')
        if any(row['contract_type']=='PT' and (row['net']!=row['gross'] or row.get('insurance') or row.get('tax'))
               for row in p['rows']):
            raise HTTPException(409, 'Bản nháp còn khấu trừ lương PT. Hãy tính lại cả kỳ trước khi chốt.')
        now = datetime.now(core.VN)
        year, number = map(int, month.split('-'))
        if now.date() < date(year, number, monthrange(year, number)[1]):
            raise HTTPException(409, 'Chỉ chốt quyết toán từ ngày cuối của kỳ')
        try:
            current_params={**p['parameters'],**reports.configuration(con,month)}
        except ValueError as ex:
            raise HTTPException(422,str(ex))
        if current_params!=p['parameters']:
            raise HTTPException(409,'Cấu hình hợp đồng/chính sách đã đổi; hãy tính lại')
        data = inputs(con,month)
        payload = {'data':data,'parameters':p['parameters']}
        advances = workflow.month_advances(con, month)
        paid = {eid: row['paid_amount'] for eid, row in advances.items() if row['paid_amount']}
        if 'calculation_scope' in p or paid:
            payload['paid_advances'] = paid
        if p['input_hash']!=body.input_hash or p['input_hash']!=fingerprint(payload):
            raise HTTPException(409,'Dữ liệu đã thay đổi; cần tính và kiểm tra lại')
        if any(r['status']=='incomplete' or 'leave_and_work_conflict' in r['flags'] for r in p['attendance']):
            raise HTTPException(409,'Còn thiếu giờ vào/ra hoặc nghỉ phép trùng ngày làm')
        if any(core.dt(s['end'])>now for s in data['shifts']):
            raise HTTPException(409,'Ca làm việc chưa kết thúc')
        if any(core.dt(event['ts']) > now for event in data['events']):
            raise HTTPException(409,'Có giờ ra nằm trong tương lai; kiểm tra lại dữ liệu')
        if 'calculation_scope' in p and p['attendance'] != workflow.attendance_rows(data, cutoff=now):
            raise HTTPException(409, 'Có ca đã kết thúc hoặc lượt chấm mới đủ điều kiện; hãy tính lại')
        p.update(status='finalized',finalized_by=u['username'],finalized_at=now.isoformat())
        if not p.get('run_id'):
            raise HTTPException(409,'Bảng lương cũ chưa có mã lần tính; hãy tính lại trước khi chốt')
        try:
            reports.archive(p)
        except OSError as ex:
            raise HTTPException(503,'Không lưu được báo cáo chốt lương') from ex
        put(con,'payroll_runs',p['run_id'],p)
        put(con,'payroll',month,p)
        audit(con,u['username'],'payroll_finalize',{'month':month,'input_hash':p['input_hash']})
    return p

@router.get('/payroll/{month}')
def view_payroll(month: str,u=Depends(user)):
    month_check(month)
    with db() as con:
        p=get(con,'payroll',month)
        if not p or (u['role']!='hr' and p['status']!='finalized'):
            raise HTTPException(404,'Chưa có bảng lương được phép xem')
        if u['role']!='hr':
            return {'month':month,'status':p['status'],'policy':p['policy'],'rows':scope(u,p['rows'])}
        return p

def download(content, filename, media):
    return StreamingResponse(io.BytesIO(content),media_type=media,
                             headers={'Content-Disposition':f'attachment; filename="{filename}"'})

@router.get('/payroll/{month}/export')
def export(month: str,u=Depends(user)):
    p=view_payroll(month,u)
    return download(reports.workbook_bytes(p),f'payroll_{month}.xlsx',
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

@router.get('/attendance/export')
def export_attendance(month: str,u=Depends(user), contract_type: Literal['FT','PT'] | None = None, q: str = '',
                      branch_id: str | None = None):
    return download(reports.csv_bytes(attendance(month,u,contract_type,q,branch_id)),
                    f'attendance_{month}.csv','text/csv; charset=utf-8')

@router.get('/payroll/{month}/json')
def export_json(month: str,u=Depends(hr)):
    p=view_payroll(month,u)
    return download(json.dumps(p,ensure_ascii=False,indent=2).encode('utf-8'),f'payroll_{month}.json','application/json')

@router.get('/payroll/{month}/history')
def history(month: str,u=Depends(hr)):
    month_check(month)
    with db() as con:
        return [dict(run_id=p['run_id'],status=p['status'],calculated_at=p['calculated_at'],
                     selected_employee_id=p.get('selected_employee_id'),
                     total_net=sum(r['net'] for r in p['rows']))
                for p in records(con,'payroll_runs') if p['month']==month]

@router.get('/payroll/{month}/history/{run_id}/export')
def export_history(month: str,run_id: str,u=Depends(hr)):
    month_check(month)
    with db() as con:
        p=get(con,'payroll_runs',run_id)
        if not p or p['month']!=month:
            raise HTTPException(404,'Không tìm thấy lần tính')
    return download(reports.workbook_bytes(p),f'payroll_{month}_{p["run_id"]}.xlsx',
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

@router.get('/audit')
def audit_log(u=Depends(hr)):
    with db() as con:
        return [dict(id=r.id,ts=datetime.fromtimestamp(r.ts,core.VN).isoformat(),actor=r.actor,action=r.action,payload=json.loads(r.payload)) for r in con.scalars(select(WorkflowAudit).order_by(WorkflowAudit.id.desc()).limit(200))]


@router.get('/events/unassigned')
def unassigned(u=Depends(hr)):
    from models import AttendanceRecord, AttendanceAssignment
    with db() as con:
        rows=con.scalars(select(AttendanceRecord).where(~AttendanceRecord.id.in_(select(AttendanceAssignment.attendance_id))).order_by(AttendanceRecord.timestamp.desc()).limit(200))
        return [dict(attendance_id=e.id,employee_id=e.employee_id,scan_type=e.scan_type,
                     ts=datetime.fromtimestamp(e.timestamp,core.VN).isoformat(),device_id=e.device_id) for e in rows]

class Assign(Model):
    shift_id: str
    reason: str = Field(min_length=5,max_length=300)

@router.post('/events/{attendance_id}/assign')
def assign(attendance_id: int, body: Assign, u=Depends(hr)):
    from models import AttendanceRecord, AttendanceAssignment
    with db(True) as con:
        old=con.get(AttendanceRecord,attendance_id)
        if not old:
            raise HTTPException(404,'Không tìm thấy lượt chấm công')
        if con.scalar(select(AttendanceAssignment).where(AttendanceAssignment.attendance_id==attendance_id)):
            raise HTTPException(409,'Lượt chấm công đã được gắn ca')
        s=get(con,'shifts',body.shift_id)
        if not s or s['employee_id']!=old.employee_id:
            raise HTTPException(422,'Ca không thuộc nhân viên này')
        unlocked(con,s['start'][:7])
        stamp=datetime.fromtimestamp(old.timestamp,core.VN)
        if not core.dt(s['start'])-timedelta(hours=2)<=stamp<=core.dt(s['end'])+timedelta(hours=4):
            raise HTTPException(422,'Thời điểm quét nằm ngoài khoảng ca')
        if old.scan_type=='IN' and stamp>=core.dt(s['end']):
            raise HTTPException(422,'Giờ vào phải trước kết thúc ca')
        # For old device scans, preserve the branch check too.
        from repository import read_csv
        device=next((d for d in read_csv(settings().data_dir/'clean/devices.csv') if d['device_id']==old.device_id),None)
        if not device or device['branch_id']!=s['branch_id']:
            raise HTTPException(422,'Thiết bị không thuộc chi nhánh ca')
        con.add(AttendanceAssignment(event_id='assigned-'+str(old.id),attendance_id=old.id,
             shift_id=body.shift_id,source='RECONCILED',reason=body.reason))
        audit(con,u['username'],'attendance_assign',{'attendance_id':old.id,'shift_id':body.shift_id,'reason':body.reason})
    return {'ok':True}
