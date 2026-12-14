import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In sviluppo le chiamate a /api e /charts vengono inoltrate al backend Node:
// niente URL scritti nel codice e niente problemi di CORS.
const BACKEND_URL = process.env.VITE_BACKEND_URL || 'http://localhost:3001'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': BACKEND_URL,
      '/charts': BACKEND_URL,
    },
  },
})
