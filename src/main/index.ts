import { app, BrowserWindow } from 'electron'
import { flushAllTranscriptsSync, pruneHistory } from './agents/history'
import { startPendingOpsWatcher } from './agents/pendingOps'
import {
  configureSessionTitleGenerator,
  generateSessionTitleWithCodex
} from './agents/sessionTitle'
import { registerGitAudit } from './git/auditBridge'
import { registerIpcHandlers } from './ipc'
import { flushPersist, loadPersistedState, schedulePersist } from './persistence'
import { getState, onPersist, replaceState } from './store'
import { disposeAllPtys } from './terminal/pty'
import { startUsagePoller } from './usage/poller'
import { refreshGitStatus } from './workspace/registry'

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  void main()
}

async function main(): Promise<void> {
  await app.whenReady()

  replaceState(await loadPersistedState())
  onPersist(schedulePersist)
  configureSessionTitleGenerator(generateSessionTitleWithCodex)
  registerIpcHandlers()
  registerGitAudit()
  void startPendingOpsWatcher()
  startUsagePoller()
  void pruneHistory().catch(() => {})

  const { createMainWindow } = await import('./windows')
  createMainWindow()

  // Cold-start derivation: without this, gitStatus stayed empty until the user
  // opened Mission Control (the only polling view) or clicked Refresh, leaving
  // the overview/sidebar on 'loading…' indefinitely. Progressive per-repo
  // broadcasts make repos pop in as their status lands.
  void Promise.allSettled(getState().workspaces.map((w) => refreshGitStatus(w.id)))

  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    // transcripts first: killing the PTYs may drop their final exit events
    flushAllTranscriptsSync()
    disposeAllPtys()
    void flushPersist(getState())
  })
}
