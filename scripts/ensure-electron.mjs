import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

// npm 11 may skip dependency install scripts. Make sure the Electron binary exists
// before `electron-vite dev` tries to launch it.
const root = process.cwd()
const electronDir = path.join(root, 'node_modules', 'electron')
const installScript = path.join(electronDir, 'install.js')

const binaryCandidates = [path.join(electronDir, 'dist', 'electron.exe')]

if (binaryCandidates.some((candidate) => existsSync(candidate))) {
  process.exit(0)
}

if (!existsSync(installScript)) {
  console.error('[ensure-electron] node_modules/electron/install.js not found. Run `npm install` first.')
  process.exit(0)
}

console.log('[ensure-electron] Electron binary missing; downloading via install.js ...')
const env = {
  ...process.env,
  // npmmirror is much faster from this network; override with ELECTRON_MIRROR if needed.
  ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/'
}

const result = spawnSync(process.execPath, [installScript], {
  cwd: root,
  env,
  stdio: 'inherit'
})

if (result.status !== 0) {
  console.error('[ensure-electron] download failed. Retry with `npm run ensure:electron`.')
  process.exit(result.status ?? 1)
}

console.log('[ensure-electron] Electron binary is ready.')
