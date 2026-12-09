import importlib.util
import logging
from contextlib import asynccontextmanager
import mimetypes
from urllib.parse import quote
from fastapi import FastAPI, Request, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from clock import Clock, system_clock
from config import PROJECT_ROOT, Settings
from database import Base, open_database
from repository import seed_employees
from routers import analytics, auth, employees, kiosk, ws
from services.enrollment_service import EnrollmentService
from services.face_service import FaceService
from cv.head_pose import PoseEstimator
from hrm import store as workflow_store
from hrm.api import router as workflow_router
from hrm.auth import router as workflow_auth_router
from ml.service import MLAnalyticsService
from web import register_web

logger = logging.getLogger("uvicorn.error")
mimetypes.init()
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")

def create_app(settings=None, face_engine=None, pose_estimator=None, liveness_detector=None,
               face_parser=None, biometric_crypto=None, clock: Clock | None = None):
    settings = settings or Settings()
    clock = clock or system_clock

    @asynccontextmanager
    async def lifespan(application):
        settings.storage_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        engine, factory = open_database(settings.database_url)
        Base.metadata.create_all(engine)
        application.state.engine, application.state.session_factory = engine, factory
        with factory() as db:
            seed_employees(db, settings)
            if settings.demo_mode:
                auth.ensure_demo_user(db)
                auth.ensure_demo_employee(db)
            else:
                auth.disable_demo_user(db)
        estimator = pose_estimator or PoseEstimator(settings.landmark_model)
        auto_load_liveness = (face_engine is None) if liveness_detector is None else False
        auto_load_parsing = (face_engine is None) if face_parser is None else False
        face = FaceService(
            settings,
            factory,
            engine=face_engine,
            liveness_detector=liveness_detector,
            pose_estimator=estimator,
            face_parser=face_parser,
            biometric_crypto=biometric_crypto,
            auto_load_liveness=auto_load_liveness,
            auto_load_parsing=auto_load_parsing,
            clock=clock,
        )
        application.state.face = face
        application.state.biometric_crypto = face.crypto
        face.startup()
        face.import_legacy_gallery()
        enrollment = EnrollmentService(settings, factory, face, estimator)
        application.state.enrollment = enrollment
        with factory() as db:
            enrollment.cleanup(db)
        application.state.ml = MLAnalyticsService(settings.data_dir, settings.ml_models_dir)
        application.state.dummy_password_hash = auth.hash_password("invalid-login-password")
        yield
        if hasattr(estimator, "close"):
            estimator.close()
        engine.dispose()

    application = FastAPI(title="HRM Payroll API", lifespan=lifespan)
    application.state.settings = settings
    application.state.clock = clock
    application.state.login_attempts = {}

    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.middleware("http")
    async def request_context(request: Request, call_next):
        if request.url.path.startswith("/api/"):
            try:
                auth.same_origin(request)
            except Exception as exc:
                if hasattr(exc, "status_code"):
                    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
                raise
            content_length = request.headers.get("content-length", "0")
            if content_length.isdigit() and int(content_length) > 55 * 1024 * 1024:
                return JSONResponse({"detail": "Yêu cầu vượt giới hạn dung lượng"}, status_code=413)
        token = analytics.repository_factory.set(getattr(application.state, "session_factory", None))
        ml_token = analytics.ml_service_var.set(getattr(application.state, "ml", None))
        workflow_token = workflow_store.context.set((getattr(application.state, "session_factory", None), settings))
        try:
            response = await call_next(request)
            response.headers["X-Content-Type-Options"] = "nosniff"
            if request.url.path.startswith("/api/"):
                response.headers["Cache-Control"] = "no-store"
            return response
        finally:
            analytics.repository_factory.reset(token)
            analytics.ml_service_var.reset(ml_token)
            workflow_store.context.reset(workflow_token)

    application.include_router(auth.router)
    application.include_router(workflow_router)
    application.include_router(workflow_auth_router)
    application.include_router(employees.router, prefix="/api/employees", tags=["employees"])
    application.include_router(kiosk.router, prefix="/api/kiosk", tags=["kiosk"])
    application.include_router(analytics.router, dependencies=[Depends(auth.require_hr)])
    application.include_router(ws.router)

    @application.get("/api/health")
    def health(request: Request):
        face = request.app.state.face
        return {"status": "ok", "engine_ready": face.engine is not None, "engine_error": face.error,
                "pose_model_available": settings.landmark_model.is_file() and importlib.util.find_spec("mediapipe") is not None,
                "web_assets_available": (PROJECT_ROOT / "app/frontend/vendor/mediapipe/vision_bundle.mjs").is_file(),
                "gallery_size": len(face.gallery), "gallery_version": face.gallery_version,
                "preprocessing_policy": "baseline",
                "liveness_enabled": face.liveness_enabled,
                "liveness_degraded": face.liveness_degraded,
                "liveness_models": face.liveness_models,
                "face_parsing_ready": face.face_parser is not None,
                "liveness_threshold": settings.liveness_threshold,
                "liveness_high_threshold": settings.liveness_high_threshold,
                "liveness_low_threshold": settings.liveness_low_threshold,
                "biometric_encryption": face.crypto.configured,
                "execution_providers": face.execution_providers,
                "threshold": settings.threshold,
                "threshold_high": settings.threshold_high,
                "threshold_low": settings.threshold_low,
                "min_margin": settings.min_margin}

    @application.get("/api/face-assets/face_landmarker.task", include_in_schema=False)
    def landmark_asset():
        if not settings.landmark_model.is_file():
            return JSONResponse({"detail": "Thiếu model. Chạy app/backend/scripts/setup_face_assets.py"}, status_code=503)
        return FileResponse(settings.landmark_model, media_type="application/octet-stream")

    @application.get("/", include_in_schema=False)
    def home():
        return RedirectResponse('/app', status_code=303)

    @application.get("/admin.html", include_in_schema=False)
    @application.get("/portal.html", include_in_schema=False)
    @application.get("/employee.html", include_in_schema=False)
    def dashboard_page(request: Request, account=Depends(auth.session_user)):
        path = request.url.path
        headers = {"Cache-Control": "no-store"}
        if account is None:
            target = path + ('?' + request.url.query if request.url.query else '')
            return RedirectResponse('/login.html?next=' + quote(target, safe=''), status_code=303, headers=headers)
        if account.role == 'kiosk':
            return RedirectResponse('/kiosk.html', status_code=303, headers=headers)
        if account.role == 'employee' and path != '/employee.html':
            return RedirectResponse('/employee.html', status_code=303, headers=headers)
        if account.role in {'hr', 'manager'} and path == '/employee.html':
            return RedirectResponse('/admin.html', status_code=303, headers=headers)
        return FileResponse(PROJECT_ROOT / "app/frontend" / path[1:], headers=headers)

    register_web(application)
    application.mount("/", StaticFiles(directory=str(PROJECT_ROOT / "app/frontend"), html=True), name="frontend")
    return application


app = create_app()
