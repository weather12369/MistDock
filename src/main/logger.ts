import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import path from 'node:path'

type Level = 'info' | 'warn' | 'error' | 'debug'

const MAX_LOG_BYTES = 2 * 1024 * 1024
let logFilePath: string | null = null

export function initLogger(logDir: string): void {
  try {
    mkdirSync(logDir, { recursive: true })
    const file = path.join(logDir, 'main.log')
    if (existsSync(file) && statSync(file).size > MAX_LOG_BYTES) {
      renameSync(file, path.join(logDir, 'main.prev.log'))
    }
    logFilePath = file
  } catch (error) {
    console.warn('[logger] could not initialise log file:', error)
  }
}

export function getLogFilePath(): string | null {
  return logFilePath
}

function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ''}`
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function write(level: Level, scope: string, message: string, meta?: unknown): void {
  const suffix = meta === undefined ? '' : ` ${describe(meta)}`
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] [${scope}] ${message}${suffix}`
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)

  if (logFilePath) {
    try {
      appendFileSync(logFilePath, `${line}\n`, 'utf8')
    } catch {
      // Logging must never take the app down.
    }
  }
}

export const log = {
  info: (scope: string, message: string, meta?: unknown) => write('info', scope, message, meta),
  warn: (scope: string, message: string, meta?: unknown) => write('warn', scope, message, meta),
  error: (scope: string, message: string, meta?: unknown) => write('error', scope, message, meta),
  debug: (scope: string, message: string, meta?: unknown) => {
    if (process.env.MISTDOCK_DEBUG === '1') write('debug', scope, message, meta)
  }
}
