import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = process.env.HRM_API_TARGET || 'http://127.0.0.1:8000';
export default defineConfig({
  base: '/app/',
  plugins: [react()],
  server: {
    // Preserve Host and Origin together: FastAPI enforces same-origin writes.
    proxy: {
      '^/api/': { target, changeOrigin: false },
      '^/ws/': { target, ws: true, changeOrigin: false },
      '^/(?!app(?:/|$))[^?]*\\.html': { target, changeOrigin: false },
      '^/(vendor|js|css|assets)/': { target, changeOrigin: false },
    },
  },
});
