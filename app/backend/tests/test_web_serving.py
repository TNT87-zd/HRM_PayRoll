"""The SPA boundary must never swallow API, vendor or legacy routes."""
from fastapi import FastAPI
from fastapi.testclient import TestClient


def test_spa_direct_navigation_assets_and_missing_build(tmp_path):
    from web import register_web
    app = FastAPI()
    register_web(app, tmp_path)
    with TestClient(app) as client:
        assert client.get('/app/manage/accounts').status_code == 503
        (tmp_path / 'assets').mkdir()
        (tmp_path / 'index.html').write_text('<html lang="vi">HRM</html>')
        (tmp_path / 'assets/main.js').write_text('export {};')
        for path in ['/app', '/app/', '/app/login', '/app/manage/accounts', '/app/employee', '/app/kiosk']:
            response = client.get(path)
            assert response.status_code == 200
            assert 'text/html' in response.headers['content-type']
            assert response.headers['cache-control'] == 'no-store'
        asset = client.get('/app/assets/main.js')
        assert 'javascript' in asset.headers['content-type']
        assert asset.text == 'export {};'
        for path in ['/app/assets/missing.js', '/app/assets/%2e%2e/index.html', '/app/missing.js', '/api/missing', '/vendor/missing', '/login.html']:
            assert client.get(path).status_code == 404
