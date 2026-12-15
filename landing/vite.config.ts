import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

// Vite config — https://vitejs.dev/config/
export default defineConfig({
  // La landing se publica en la raíz de su dominio (Cloudflare Pages, ADR-013).
  base: '/',
  plugins: [react(), tailwindcss()],
  server: {
    // En desarrollo la página pide /api/... al mismo origen y Vite lo reenvía a la API local.
    proxy: { '/api': 'http://localhost:3000' },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
