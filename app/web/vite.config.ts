import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const target = process.env.HRM_API_TARGET || 'http://127.0.0.1:8000';

export default defineConfig({
  base: '/app/',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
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
