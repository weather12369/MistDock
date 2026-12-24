import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'

const sharedAlias = { '@shared': resolve(__dirname, 'src/shared') }

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' mistdock: data: blob:",
  "media-src 'self' blob: mistdock:",
  "font-src 'self' data:",
  "connect-src 'self' mistdock:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'"
].join('; ')

/**
 * Adds a strict Content-Security-Policy to the built index.html only. The dev
 * server needs Vite's inline react-refresh preamble, so no CSP is injected in
 * dev mode.
 */
function productionCsp(): Plugin {
  return {
    name: 'mistdock-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`
      )
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: sharedAlias },
    build: {
      rollupOptions: {
        // Keep Node's built-in SQLite external so Vite never tries to bundle it.
        external: ['node:sqlite']
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: sharedAlias }
  },
  renderer: {
    resolve: {
      alias: {
        ...sharedAlias,
        '@renderer': resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss(), productionCsp()],
    build: {
      rollupOptions: {
        // Two pages: the main panel and the quick-collect disc overlay.
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          disc: resolve(__dirname, 'src/renderer/disc.html')
        }
      }
    }
  }
})
