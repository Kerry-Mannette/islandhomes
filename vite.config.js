import react from '@vitejs/plugin-react'
// Vite build and React plugin configuration.
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  preview: {
    allowedHosts: ['islandhomes-production.up.railway.app'],
  },
})
// Vite build and React plugin configuration.
