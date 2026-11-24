import { defineConfig } from '@playwright/test';
const production = process.env.HRM_WEB_PRODUCTION === '1';
export default defineConfig({
  testDir: './tests', fullyParallel: false, workers: 1,
  use: { baseURL: production ? 'http://127.0.0.1:8765' : 'http://127.0.0.1:5178', headless: true, trace: 'retain-on-failure' },
  webServer: [
    { command: '"${HRM_TEST_PYTHON:-python3}" tests/server.py', url: 'http://127.0.0.1:8765/api/auth/status', reuseExistingServer: false, timeout: 60000 },
    ...(!production ? [{ command: 'npm run dev -- --port 5178 --strictPort', url: 'http://127.0.0.1:5178/app/', env: { HRM_API_TARGET: 'http://127.0.0.1:8765' }, reuseExistingServer: false }] : []),
  ],
});
