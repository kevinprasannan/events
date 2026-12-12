import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In development the API runs on :5082. Vite proxies /api and /uploads so the app can use relative URLs.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    strictPort: true, // fail instead of moving to another port
    host: true, // also reachable from other devices on the LAN
    proxy: {
      '/api': 'http://localhost:5082',
      '/uploads': 'http://localhost:5082',
    },
  },
  build: {
    // Output straight into the API's wwwroot so one ASP.NET app serves everything in production.
    outDir: '../server/Marketplace4Travel.Api/wwwroot',
    emptyOutDir: true,
    // Route pages are lazy (App.tsx); big libraries get their own cached chunks (27 Nov 2026).
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('/leaflet/')) return 'leaflet'
          if (id.includes('/driver.js/')) return 'driver'
          if (id.includes('/simple-icons/')) return 'brand-icons'
          if (/\/(react|react-dom|scheduler|react-router|react-router-dom|@tanstack)\//.test(id)) return 'react'
          return undefined
        },
      },
    },
  },
})
