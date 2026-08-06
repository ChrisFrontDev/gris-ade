import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { AppState } from '@shared/types'
import { INITIAL_APP_STATE } from '@shared/types'
import { startupTaskId } from '@shared/context'

/**
 * Debounced atomic JSON persistence.
 * Writes go to a temp file then rename() — a crash mid-write can never
 * leave a truncated state file. Git state is intentionally not persisted;
 * it is always re-derived from git itself.
 */

const DEBOUNCE_MS = 500

function stateFile(): string {
  return join(app.getPath('userData'), 'state', 'app.json')
}

let timer: NodeJS.Timeout | null = null
let pending: AppState | null = null

export async function loadPersistedState(): Promise<AppState> {
  try {
    const raw = await readFile(stateFile(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<AppState>
    const loaded: AppState = {
      ...structuredClone(INITIAL_APP_STATE),
      ...parsed,
      // live/transient state never survives a restart
      gitStatus: {},
      gitStatusErrors: {},
      testStatus: {},
      lastCommandRun: undefined,
      violations: [],
      worktreeGitStatus: {},
      agentSessions: [],
      pendingRemoteOps: [],
      usage: { providers: {} }
    }
    const workspace = loaded.workspaces.find((candidate) => candidate.id === loaded.activeWorkspaceId)
    loaded.activeTaskId = startupTaskId(workspace, loaded.activeTaskId)
    return loaded
  } catch {
    return structuredClone(INITIAL_APP_STATE)
  }
}

export function schedulePersist(state: AppState): void {
  pending = state
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    if (pending) void persistNow(pending)
    pending = null
  }, DEBOUNCE_MS)
}

export async function persistNow(state: AppState): Promise<void> {
  const file = stateFile()
  await mkdir(dirname(file), { recursive: true })
  const snapshot: AppState = {
    ...state,
    gitStatus: {},
    gitStatusErrors: {},
    testStatus: {},
    lastCommandRun: undefined,
    violations: [],
    worktreeGitStatus: {},
    agentSessions: [],
    pendingRemoteOps: [],
    usage: { providers: {} }
  }
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(snapshot, null, 2), 'utf8')
  await rename(tmp, file)
}

export async function flushPersist(state: AppState): Promise<void> {
  if (timer) {
    clearTimeout(timer)
    timer = null
    pending = null
  }
  await persistNow(state)
}
