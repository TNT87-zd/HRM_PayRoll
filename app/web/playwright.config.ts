import { defineConfig } from '@playwright/test';
const production = process.env.HRM_WEB_PRODUCTION === '1';
const apiPort = Number(process.env.HRM_TEST_API_PORT || 8765);
const webPort = Number(process.env.HRM_TEST_WEB_PORT || 5178);
const apiOrigin = `http://127.0.0.1:${apiPort}`;
const webOrigin = `http://127.0.0.1:${webPort}`;
export default defineConfig({
  testDir: './tests', fullyParallel: false, workers: 1,
  use: { baseURL: production ? apiOrigin : webOrigin, headless: true, trace: 'retain-on-failure' },
  webServer: [
    { command: '"${HRM_TEST_PYTHON:-python3}" tests/server.py', url: `${apiOrigin}/api/auth/status`, reuseExistingServer: false, timeout: 60000 },
    ...(!production ? [{ command: `npm run dev -- --port ${webPort} --strictPort`, url: `${webOrigin}/app/`, env: { HRM_API_TARGET: apiOrigin }, reuseExistingServer: false }] : []),
  ],
});
