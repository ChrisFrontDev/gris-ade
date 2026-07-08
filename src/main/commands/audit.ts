import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * Append-only JSONL command audit log. Phase 5's agent-behavior acceptance
 * criteria are verified against this file ("zero remote git operations
 * without approval"), so every command execution path writes here.
 */

export interface AuditEntry {
  ts: string
  source: 'runner' | 'git' | 'shim' | 'pty'
  taskId?: string
  repoId?: string
  cwd: string
  command: string
  exitCode?: number
}

export function auditDir(): string {
  return join(app.getPath('userData'), 'audit')
}

export async function appendAudit(entry: AuditEntry): Promise<void> {
  const dir = auditDir()
  await mkdir(dir, { recursive: true })
  const file = join(dir, entry.taskId ? `task-${entry.taskId}.jsonl` : 'global.jsonl')
  await appendFile(file, JSON.stringify(entry) + '\n')
}
