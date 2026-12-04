import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { financeApiPlugin } from './server/apiPlugin'

// lantern.local.json (gitignored) can set dataDir, host and port for this machine
const localPath = path.resolve(__dirname, 'lantern.local.json')
const local: { host?: string; port?: number } = fs.existsSync(localPath)
  ? JSON.parse(fs.readFileSync(localPath, 'utf-8'))
  : {}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ...(process.env.VITE_DEMO_MODE === '1' ? [] : [financeApiPlugin()]),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // Localhost only by default: this serves your bank data
    host: process.env.HOST || local.host || '127.0.0.1',
    port: Number(process.env.PORT || local.port || 5190),
    strictPort: true,
  },
})
