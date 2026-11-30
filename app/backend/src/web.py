"""Serve the built React app only below /app; keep legacy and API routing intact."""
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse

from config import PROJECT_ROOT


def register_web(application: FastAPI, build_dir: Path | None = None):
    build_dir = build_dir or PROJECT_ROOT / 'app/web/dist'
    assets = (build_dir / 'assets').resolve()

    @application.get('/app/assets/{asset:path}', include_in_schema=False)
    def web_asset(asset: str):
        candidate = (assets / asset).resolve()
        if not candidate.is_relative_to(assets) or not candidate.is_file():
            raise HTTPException(404, 'Không tìm thấy tài nguyên')
        return FileResponse(candidate, headers={'Cache-Control': 'public, max-age=31536000, immutable'})

    @application.get('/app', include_in_schema=False)
    @application.get('/app/{path:path}', include_in_schema=False)
    def web_page(path: str = ''):
        # Asset failures should remain 404s, not successful HTML responses.
        if path == 'assets' or path.startswith('assets/') or '.' in path.rsplit('/', 1)[-1]:
            raise HTTPException(404, 'Không tìm thấy tài nguyên')
        index = build_dir / 'index.html'
        if not index.is_file():
            return JSONResponse({'detail': 'Ứng dụng chưa sẵn sàng. Vui lòng liên hệ quản trị.'}, status_code=503)
        return FileResponse(index, headers={'Cache-Control': 'no-store'})
