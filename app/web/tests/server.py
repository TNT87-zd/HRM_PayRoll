"""Real FastAPI, disposable files/SQLite; never reads operational data or secrets."""
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
TEST_PORT = int(os.environ.get('HRM_TEST_API_PORT', '8765'))
sys.path.insert(0, str(ROOT / 'backend/src'))
# Set isolation BEFORE importing modules (some read Settings at import time).
with tempfile.TemporaryDirectory(prefix='hrm-web-test-') as directory:
    root = Path(directory)
    data = root / 'data'
    (data / 'clean').mkdir(parents=True)
    (data / 'raw').mkdir()
    for key in list(os.environ):
        if key.startswith(('HRM_', 'ZALO_')):
            del os.environ[key]
    os.environ.update(HRM_DATA_DIR=str(data), HRM_STORAGE_DIR=str(root / 'private'),
                      HRM_DB_URL=f'sqlite:///{root}/test.sqlite3', HRM_DEMO_MODE='0', HRM_LIVENESS_ENABLED='0')
    (data / 'clean/branches.csv').write_text('branch_id,branch_name,lat,lon\nCN01,Chi nhánh kiểm thử,16,108\n')
    (data / 'clean/employees.csv').write_text(
        'employee_id,full_name,branch_id,role,contract_type,primary_shift,hire_date,base_salary,hourly_rate\n' +
        ''.join(f'NV00{i},Nhân viên kiểm thử {i},CN01,phuc_vu,FT,FT_AM,2026-01-01,8000000,\n' for i in range(1, 9)))
    (data / 'clean/devices.csv').write_text('device_id,branch_id\nTEST,CN01\n')
    (data / 'raw/shifts.csv').write_text('shift_id,shift_name,contract_type,start_time,end_time\nFT_AM,Ca sáng,FT,07:00,15:00\n')
    from config import Settings
    from main import create_app
    import uvicorn
    app = create_app(Settings(landmark_model=root / 'no-model', ml_models_dir=root / 'ml'))
    legacy_mount = app.router.routes.pop()
    assert legacy_mount.path == ''
    # Test fixture controls exist ONLY in this disposable loopback server.
    # Auth requests themselves still use real password verification and sessions.
    from sqlalchemy import select, update
    from models import User, LoginSession
    from routers.auth import hash_password

    @app.post('/__test__/roles')
    def seed_roles():
        with app.state.session_factory() as db:
            for role in ('hr', 'kiosk'):
                username = role + '-staff'
                if db.scalar(select(User).where(User.username == username)) is None:
                    db.add(User(username=username, role=role, password_hash=hash_password('test-password-123')))
            db.commit()
        return {'ok': True}

    @app.post('/__test__/expire')
    def expire_sessions():
        with app.state.session_factory() as db:
            db.execute(update(LoginSession).values(expires_at=0))
            db.commit()
        return {'ok': True}

    app.router.routes.append(legacy_mount)
    uvicorn.run(app, host='127.0.0.1', port=TEST_PORT)
