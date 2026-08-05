import { watch } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import type { PendingRemoteOp } from '@shared/types'
import { auditDir } from '../commands/audit'
import { getState, update } from '../store'
import { listBlockedOps } from './approvals'

/**
 * Centralized "needs approval" state. The shim appends blocked-op JSONL
 * from bash, out-of-process — main gets no signal — so we watch the audit
 * directory (debounced) with a slow fallback poll that only runs while an
 * agent session is live. State is written only when the result actually
 * changed: every update() broadcasts the full AppState.
 */

const DEBOUNCE_MS = 300
const FALLBACK_MS = 5000

export async function refreshPendingOps(): Promise<void> {
  const contexts = getState().workspaces.flatMap((workspace) => [
    { workspaceId: workspace.id, scope: { kind: 'primary' } as const },
    ...workspace.tasks
      .filter((task) => task.status === 'active')
      .map((task) => ({
        workspaceId: workspace.id,
        scope: { kind: 'task', taskId: task.id } as const
      }))
  ])
  const settled = await Promise.allSettled(
    contexts.map(async ({ workspaceId, scope }) =>
      (await listBlockedOps(workspaceId, scope)).map<PendingRemoteOp>((op) => ({
        workspaceId,
        scope,
        ...op
      }))
    )
  )
  const next = settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : []))
  if (JSON.stringify(next) !== JSON.stringify(getState().pendingRemoteOps)) {
    update((draft) => {
      draft.pendingRemoteOps = next
    })
  }
}

let timer: NodeJS.Timeout | null = null

function schedule(): void {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void refreshPendingOps()
  }, DEBOUNCE_MS)
}

export async function startPendingOpsWatcher(): Promise<void> {
  const dir = auditDir()
  await mkdir(dir, { recursive: true })
  try {
    watch(dir, () => schedule())
  } catch {
    /* fs.watch unavailable — the fallback interval still covers us */
  }
  setInterval(() => {
    if (getState().agentSessions.some((s) => s.status === 'running')) schedule()
  }, FALLBACK_MS)
  void refreshPendingOps()
}
