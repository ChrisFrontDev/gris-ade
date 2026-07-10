import { join } from 'node:path'
import { BrowserWindow, shell } from 'electron'
import { PUSH } from '@shared/ipc'
import { isCloseTabShortcut } from '@shared/shortcuts'

export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Gris ADE',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0a0a0a',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // browser tabs are <webview> guests (isolated, no node integration)
      webviewTag: true
    }
  })

  win.once('ready-to-show', () => win.show())

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  // Electron's default macOS application menu owns Cmd+W and would close the
  // BrowserWindow before React sees it. Convert that accelerator into a typed
  // renderer command so Gris closes the focused tab instead.
  win.webContents.on('before-input-event', (event, input) => {
    if (!isCloseTabShortcut(input)) return
    event.preventDefault()
    win.webContents.send(PUSH.closeActiveTab)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}
