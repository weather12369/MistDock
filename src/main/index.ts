import { app, Menu, nativeTheme } from 'electron'
import path from 'node:path'
import { APP_NAME } from '@shared/constants'
import { ConfigStore } from './config'
import { DiscController } from './disc'
import { HoldHotkeyController } from './hotkey'
import { registerLibrarySchemePrivileges } from './library/protocol'
import { LibraryService } from './library/service'
import { initLogger, log } from './logger'
import { createNativePolling } from './native/keys'
import { SettingsService } from './settings'
import { createTray, type TrayController } from './tray'
import { WindowManager } from './window'

// Custom scheme privileges must be declared before the app is ready.
registerLibrarySchemePrivileges()

// Make the user-data directory deterministic in dev and packaged builds alike.
// It must be set before requesting the single-instance lock (the lock is scoped
// to userData) and before anything reads app.getPath('userData').
app.setName(APP_NAME)
// MISTDOCK_USER_DATA points QA / portable runs at an isolated profile so they
// never touch the real config, logs or default library.
const userDataOverride = process.env.MISTDOCK_USER_DATA?.trim()
const userDataDir = userDataOverride
  ? path.resolve(userDataOverride)
  : path.join(app.getPath('appData'), APP_NAME)
app.setPath('userData', userDataDir)

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  bootstrap()
}

function bootstrap(): void {
  let windowManager: WindowManager | null = null
  let hotkey: HoldHotkeyController | null = null
  let tray: TrayController | null = null
  let library: LibraryService | null = null
  let settings: SettingsService | null = null
  let disc: DiscController | null = null
  let quitting = false

  app.setAppUserModelId('com.mistdock.app')

  app.on('second-instance', () => {
    log.info('app', 'second instance launched; showing window')
    windowManager?.showFromSecondInstance()
  })

  app.on('before-quit', () => {
    if (quitting) return
    quitting = true
    log.info('app', 'shutting down')
    try {
      disc?.dispose()
      windowManager?.beginQuit()
      settings?.dispose()
      library?.close()
      hotkey?.stop()
      tray?.destroy()
    } catch (error) {
      log.error('app', 'error during shutdown', error)
    }
    disc = null
    settings = null
    tray = null
    library = null
    windowManager = null
    hotkey = null
  })

  // The app lives in the tray; closing/hiding the panel never quits it.
  app.on('window-all-closed', () => {
    log.debug('app', 'window-all-closed (staying in tray)')
  })

  process.on('uncaughtException', (error) => {
    log.error('process', 'uncaughtException', error)
  })
  process.on('unhandledRejection', (reason) => {
    log.error('process', 'unhandledRejection', reason)
  })

  void app.whenReady().then(() => {
    initLogger(path.join(userDataDir, 'logs'))
    log.info(
      'app',
      `${APP_NAME} starting — electron=${process.versions.electron} chrome=${process.versions.chrome} node=${process.versions.node} platform=${process.platform}`
    )
    log.info('app', `userData=${userDataDir}`)

    Menu.setApplicationMenu(null)

    const configStore = new ConfigStore(userDataDir)
    const config = configStore.get()
    const themeEnv = process.env.MISTDOCK_THEME
    nativeTheme.themeSource =
      themeEnv === 'light' || themeEnv === 'dark' || themeEnv === 'system'
        ? themeEnv
        : config.theme
    log.info(
      'app',
      `config loaded: hotkey=${config.hotkey} threshold=${config.holdThresholdMs}ms theme=${nativeTheme.themeSource} glassMode=${process.env.MISTDOCK_GLASS_MODE ?? 'default'}`
    )

    const nativePolling = createNativePolling()

    hotkey = new HoldHotkeyController(config.holdThresholdMs, {
      onShow: () => windowManager?.showFromHotkey(),
      onRelease: () => windowManager?.requestHide('hotkey'),
      onHoldChange: (held) => windowManager?.setHotkeyHeld(held)
    }, nativePolling)

    const status = hotkey.start(config.hotkey)
    if (!status.registered) {
      log.warn('app', `global shortcut not registered: ${status.lastError ?? 'unknown reason'}`)
    }

    windowManager = new WindowManager(configStore, hotkey, nativePolling)

    library = new LibraryService({
      configStore,
      windowManager,
      resourcesDir: path.join(__dirname, '../../resources'),
      onStatusChanged: () => settings?.emitChanged()
    })
    library.init()

    // Phase 5: Space + drag quick-collect disc (see docs/PHASE5.md).
    disc = new DiscController({ configStore, windowManager, library })

    settings = new SettingsService({ configStore, windowManager, hotkey, library })
    settings.init()

    tray = createTray(path.join(__dirname, '../../resources'), {
      onShow: () => windowManager?.showFromTray(),
      onResetPlacement: () => windowManager?.resetPlacement(),
      onQuit: () => app.quit()
    }, status)

    // Phase 3: keep the OS login item in sync with the persisted preference.
    try {
      const loginArgs = app.isPackaged ? [] : [app.getAppPath()]
      const loginState = app.getLoginItemSettings({ path: process.execPath, args: loginArgs })
      if (loginState.openAtLogin !== config.behavior.launchAtLogin) {
        app.setLoginItemSettings({
          openAtLogin: config.behavior.launchAtLogin,
          path: process.execPath,
          args: loginArgs
        })
      }
      log.info(
        'app',
        `launchAtLogin=${loginState.openAtLogin}${app.isPackaged ? '' : ' (dev build: points at the Electron binary)'}`
      )
    } catch (error) {
      log.warn('app', 'failed to sync login item state', error)
    }

    log.info('app', 'ready')
  })
}
