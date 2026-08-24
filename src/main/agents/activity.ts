import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type { AgentSessionRecord } from '@shared/types'

type AgentActivity = NonNullable<AgentSessionRecord['activity']>

interface ActivityEvent {
  activity: AgentActivity
  at: string
  providerSessionId?: string
}

export interface AgentActivityMonitor {
  env: Record<string, string>
  dispose: () => void
}

const ACTIVITIES = new Set<AgentActivity>(['working', 'needs-input', 'finished'])
const PROVIDER_SESSION_ID_RE = /^[a-z0-9][a-z0-9_-]{7,127}$/i

function activityDir(): string {
  return join(app.getPath('userData'), 'agent-activity')
}

function parseActivityEvent(line: string): ActivityEvent | undefined {
  try {
    const value = JSON.parse(line) as Partial<ActivityEvent>
    if (!value.activity || !ACTIVITIES.has(value.activity) || !value.at) return undefined
    if (Number.isNaN(Date.parse(value.at))) return undefined
    const providerSessionId = value.providerSessionId?.trim()
    return {
      activity: value.activity,
      at: value.at,
      ...(providerSessionId && PROVIDER_SESSION_ID_RE.test(providerSessionId)
        ? { providerSessionId }
        : {})
    }
  } catch {
    return undefined
  }
}

/**
 * Watch one append-only lifecycle file written by provider hooks. A random
 * bridge token keeps concurrent sessions isolated without exposing the PTY id
 * to the hook configuration.
 */
export async function startAgentActivityMonitor(
  onActivity: (activity: AgentActivity, at: string, providerSessionId?: string) => void
): Promise<AgentActivityMonitor> {
  const dir = activityDir()
  const eventFile = join(dir, `${randomUUID()}.jsonl`)
  await mkdir(dir, { recursive: true })
  await writeFile(eventFile, '', { flag: 'wx' })

  let consumed = 0
  let pending = ''
  let disposed = false
  let watcher: FSWatcher | undefined
  let drainQueue = Promise.resolve()

  const drain = async (): Promise<void> => {
    const content = await readFile(eventFile, 'utf8').catch(() => '')
    if (content.length < consumed) consumed = 0
    const chunk = pending + content.slice(consumed)
    consumed = content.length
    const lines = chunk.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      const event = parseActivityEvent(line)
      if (event) onActivity(event.activity, event.at, event.providerSessionId)
    }
  }

  const queueDrain = (): void => {
    drainQueue = drainQueue.then(drain, drain)
  }

  watcher = watch(eventFile, { persistent: false }, queueDrain)

  return {
    env: { GRIS_ADE_AGENT_ACTIVITY_FILE: eventFile },
    dispose: () => {
      if (disposed) return
      disposed = true
      watcher?.close()
      queueDrain()
      void drainQueue.finally(() => rm(eventFile, { force: true }))
    }
  }
}

export const __test = { parseActivityEvent }
