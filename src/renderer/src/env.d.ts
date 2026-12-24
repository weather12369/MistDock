/// <reference types="vite/client" />
import type { MistDockApi } from '@shared/api'

declare global {
  interface Window {
    mistdock: MistDockApi
  }
}

export {}
