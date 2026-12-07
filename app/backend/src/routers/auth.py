"""Local first-run setup and revocable HttpOnly login sessions."""
import hashlib
import hmac
import secrets
import time
from typing import Literal
from urllib.parse import urlparse
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import delete, select, update
from database import get_db, insert_if_missing
from models import Counter, Employee, LoginSession, User, UserEmployee
from schemas import Credentials

router = APIRouter(prefix="/api/auth", tags=["auth"])
COOKIE = "hrm_session"
DEMO_USERNAME = "__hrm_local_demo__"
DEMO_EMPLOYEE_USERNAME = "nhanvien.demo"
DEMO_EMPLOYEE_ID = "DEMO-NV01"
RESERVED_DEMO_USERNAMES = {DEMO_USERNAME, DEMO_EMPLOYEE_USERNAME}


class DemoSwitchPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["manager", "employee"]


def client_address(request):
    return request.client.host if request.client else "unknown"


def local_setup_allowed(request):
    return client_address(request) in {"127.0.0.1", "::1"} and request.url.hostname in {"127.0.0.1", "::1", "localhost"}


def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600_000).hex()
    return f"pbkdf2_sha256${salt}${digest}"


def verify_password(password, encoded):
    try:
        if encoded.startswith('legacy_scrypt$'):
            salt,digest=encoded.split('$',1)[1].split(':')
            actual=hashlib.scrypt(password.encode(),salt=bytes.fromhex(salt),n=16384,r=8,p=1).hex()
            return hmac.compare_digest(actual,digest)
        _, salt, _ = encoded.split("$")
        return hmac.compare_digest(hash_password(password, salt), encoded)
    except (ValueError, TypeError):
        return False


def ensure_demo_user(db):
    user = db.scalar(select(User).where(User.username == DEMO_USERNAME))
    if user is None:
        user = User(username=DEMO_USERNAME, password_hash=hash_password(secrets.token_urlsafe(48)),
                    role="manager")
        db.add(user)
        db.commit()
    elif user.role != "manager":
        raise RuntimeError(f"Reserved demo account {DEMO_USERNAME!r} must be an enabled manager")
    elif not user.enabled:
        user.enabled = True
        db.commit()
    return user


def ensure_demo_employee(db):
    """Link the demo login to a dedicated DEMO-prefixed profile, never to a real employee."""
    employee = db.get(Employee, DEMO_EMPLOYEE_ID)
    if employee is None:
        employee = Employee(employee_id=DEMO_EMPLOYEE_ID, full_name="Nhân viên Demo", branch_id="CN01",
                            role="phuc_vu", contract_type="FT", primary_shift="A", hire_date="2026-01-01")
        db.add(employee)
    employee.employment_status = "active"

    user = db.scalar(select(User).where(User.username == DEMO_EMPLOYEE_USERNAME))
    if user is None:
        user = User(username=DEMO_EMPLOYEE_USERNAME, password_hash=hash_password(secrets.token_urlsafe(48)),
                    role="employee")
        db.add(user)
    user.role, user.enabled = "employee", True
    db.flush()

    link = db.get(UserEmployee, user.id)
    if link is not None and link.employee_id != DEMO_EMPLOYEE_ID:
        db.delete(link)
        db.flush()
        link = None
    if link is None:
        db.add(UserEmployee(user_id=user.id, employee_id=DEMO_EMPLOYEE_ID))
    db.commit()
    return user, employee


def demo_employee_info(db):
    user = db.scalar(select(User).where(User.username == DEMO_EMPLOYEE_USERNAME, User.enabled.is_(True)))
    link = db.get(UserEmployee, user.id) if user else None
    employee = db.get(Employee, link.employee_id) if link else None
    if employee is None:
        return None
    return {"username": user.username, "employee_id": employee.employee_id, "full_name": employee.full_name}


def disable_demo_user(db):
    """Run when demo mode is off: no demo login may stay usable or keep a profile linked."""
    for username in RESERVED_DEMO_USERNAMES:
        user = db.scalar(select(User).where(User.username == username))
        if user is None:
            continue
        user.enabled = False
        link = db.get(UserEmployee, user.id)
        if link is not None:
            db.delete(link)
    employee = db.get(Employee, DEMO_EMPLOYEE_ID)
    if employee is not None:
        employee.employment_status = "inactive"
    db.commit()


def demo_mode_active(request: Request) -> bool:
    return bool(request.app.state.settings.demo_mode and local_setup_allowed(request))


def same_origin(request: Request):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        if origin and urlparse(origin).netloc != request.url.netloc:
            raise HTTPException(403, "Nguồn gửi yêu cầu không hợp lệ")


def session_user(request: Request, db=Depends(get_db)):
    token = request.cookies.get(COOKIE, "")
    login = db.get(LoginSession, hashlib.sha256(token.encode()).hexdigest()) if token else None
    user = db.get(User, login.user_id) if login and login.expires_at > time.time() else None
    if user and user.enabled:
        return user
    if demo_mode_active(request):
        user = db.scalar(select(User).where(User.username == DEMO_USERNAME))
        if user is None or not user.enabled or user.role != "manager":
            raise HTTPException(503, "Tài khoản demo chưa được khởi tạo đúng cách")
        return user
    return None


def require_user(request: Request, user=Depends(session_user)):
    same_origin(request)
    if user is None:
        raise HTTPException(401, "Vui lòng đăng nhập")
    return user


def require_hr(user=Depends(require_user)):
    if user.role not in {"hr", "manager"}:
        raise HTTPException(403, "Cần quyền HR hoặc quản lý")
    return user


def account_payload(request: Request, db, user: User):
    link = db.get(UserEmployee, user.id)
    employee = db.get(Employee, link.employee_id) if link else None
    return {
        "username": user.username,
        "role": user.role,
        "demo_switch_available": demo_mode_active(request),
        "employee_id": link.employee_id if link else None,
        "full_name": employee.full_name if employee else None,
    }


def set_login(request, response, db, user):
    token = secrets.token_urlsafe(32)
    db.add(LoginSession(token_hash=hashlib.sha256(token.encode()).hexdigest(), user_id=user.id,
                        expires_at=time.time() + request.app.state.settings.auth_ttl))
    db.commit()
    response.set_cookie(COOKIE, token, max_age=request.app.state.settings.auth_ttl,
                        httponly=True, samesite="strict", secure=request.app.state.settings.secure_cookie)
    return account_payload(request, db, user)


@router.get("/status")
def status(request: Request, db=Depends(get_db)):
    is_demo = demo_mode_active(request)
    demo_emp = demo_employee_info(db) if is_demo else None
    return {
        "setup_required": db.scalar(select(User.id).where(~User.username.in_(RESERVED_DEMO_USERNAMES)).limit(1)) is None,
        "local_setup_allowed": local_setup_allowed(request),
        "demo_mode_available": is_demo,
        "demo_employee": demo_emp,
    }


@router.post("/setup")
def setup(payload: Credentials, request: Request, response: Response, db=Depends(get_db)):
    same_origin(request)
    if not local_setup_allowed(request):
        raise HTTPException(403, "Thiết lập tài khoản đầu tiên từ localhost")
    insert_if_missing(db, Counter, name="auth_setup", value=0)
    db.execute(update(Counter).where(Counter.name == "auth_setup").values(value=Counter.value + 1))
    if db.scalar(select(User.id).where(~User.username.in_(RESERVED_DEMO_USERNAMES)).limit(1)) is not None:
        db.rollback()
        raise HTTPException(409, "Tài khoản quản trị đã được thiết lập")
    user = User(username=payload.username, password_hash=hash_password(payload.password), role="manager")
    db.add(user)
    db.flush()
    return set_login(request, response, db, user)


@router.post("/login")
def login(payload: Credentials, request: Request, response: Response, db=Depends(get_db)):
    same_origin(request)
    address, now = client_address(request), time.monotonic()
    attempts = request.app.state.login_attempts
    attempts[address] = [t for t in attempts.get(address, []) if now - t < 300]
    if len(attempts[address]) >= 10:
        raise HTTPException(429, "Thử lại sau 5 phút")
    user = db.scalar(select(User).where(User.username == payload.username))
    encoded = user.password_hash if user else request.app.state.dummy_password_hash
    valid = verify_password(payload.password, encoded)
    if not user or not user.enabled or not valid:
        attempts[address].append(now)
        raise HTTPException(401, "Tên đăng nhập hoặc mật khẩu không đúng")
    attempts.pop(address, None)
    db.execute(delete(LoginSession).where(LoginSession.expires_at < time.time()))
    return set_login(request, response, db, user)


@router.post("/demo-switch")
def demo_switch(payload: DemoSwitchPayload, request: Request, response: Response, db=Depends(get_db)):
    same_origin(request)
    if not demo_mode_active(request):
        raise HTTPException(403, "Chuyển nhanh tài khoản chỉ khả dụng ở chế độ demo trên localhost")
    token = request.cookies.get(COOKIE, "")
    if token:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == hashlib.sha256(token.encode()).hexdigest()))
    if payload.role == "employee":
        emp_user, _ = ensure_demo_employee(db)
        return set_login(request, response, db, emp_user)
    demo_user = ensure_demo_user(db)
    db.commit()
    response.delete_cookie(COOKIE)
    return account_payload(request, db, demo_user)


@router.get("/me")
def me(request: Request, user=Depends(require_user), db=Depends(get_db)):
    return account_payload(request, db, user)


@router.post("/logout")
def logout(request: Request, response: Response, db=Depends(get_db)):
    same_origin(request)
    token = request.cookies.get(COOKIE, "")
    db.execute(delete(LoginSession).where(LoginSession.token_hash == hashlib.sha256(token.encode()).hexdigest()))
    db.commit()
    response.delete_cookie(COOKIE)
    return {"ok": True}


def require_operator(user=Depends(require_user)):
    if user.role not in {"hr", "manager", "kiosk"}:
        raise HTTPException(403, "Cần quyền vận hành kiosk")
    return user
