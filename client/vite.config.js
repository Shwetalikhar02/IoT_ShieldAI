import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const API = process.env.VITE_DEV_API || 'http://localhost:4000'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': { target: API, changeOrigin: true },
      '/socket.io': { target: API, ws: true, changeOrigin: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: { manualChunks: { monaco: ['monaco-editor/editor/editor.api'], charts: ['recharts'] } },
    },
  },
})
