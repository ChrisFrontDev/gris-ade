import { randomUUID } from 'node:crypto'
import os from 'node:os'
import { BrowserWindow } from 'electron'
import * as nodePty from 'node-pty'
import { PUSH } from '@shared/ipc'
import { appendAudit } from '../commands/audit'
import { update } from '../store'

/**
 * PTY session manager. Sessions live in the main process so terminals
 * survive renderer reloads; output is mirrored into a capped transcript
 * buffer that later feeds the command audit scanning (Phase 5).
 */

const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024

interface PtySession {
  id: string
  pty: nodePty.IPty
  cwd: string
  transcript: string[]
  transcriptBytes: number
  onInput?: (id: string, data: string) => void
}

const sessions = new Map<string, PtySession>()

/**
 * Tab label for a scoped terminal: the repo name, or the workspace name for a
 * workspace-root scope. (The old fallback 'root' read like the Unix user.)
 */
export function scopedPtyLabel(workspace: { name: string }, repo?: { name: string }): string {
  return repo ? repo.name : workspace.name
}

export interface CreatePtyOptions {
  cwd?: string
  shell?: string
  args?: string[]
  cols?: number
  rows?: number
  /** merged over process.env — used for agent shim PATH and audit routing */
  env?: Record<string, string>
  /** invoked when the process exits on its own — pty.ts stays agent-agnostic */
  onExit?: (id: string, exitCode: number) => void
  /** raw output tap (e.g. durable transcript recording) — same agnosticism */
  onData?: (id: string, data: string) => void
  /** raw input tap (e.g. an agent prompt submission) — same agnosticism */
  onInput?: (id: string, data: string) => void
}

export function createPty(opts: CreatePtyOptions): { id: string } {
  const id = randomUUID()
  const shell = opts.shell ?? process.env.SHELL ?? '/bin/zsh'
  const cwd = opts.cwd ?? os.homedir()

  const pty = nodePty.spawn(shell, opts.args ?? [], {
    name: 'xterm-256color',
    cols: opts.cols ?? 80,
    rows: opts.rows ?? 24,
    cwd,
    env: { ...(process.env as Record<string, string>), ...opts.env }
  })

  const session: PtySession = {
    id,
    pty,
    cwd,
    transcript: [],
    transcriptBytes: 0,
    onInput: opts.onInput
  }
  sessions.set(id, session)

  pty.onData((data) => {
    appendTranscript(session, data)
    scanForShimBypass(session, data)
    opts.onData?.(id, data)
    send(PUSH.ptyData, { id, data })
  })

  pty.onExit(({ exitCode }) => {
    sessions.delete(id)
    opts.onExit?.(id, exitCode)
    send(PUSH.ptyExit, { id, exitCode })
  })

  return { id }
}

export function writePty(id: string, data: string): void {
  const session = sessions.get(id)
  if (!session) return
  session.onInput?.(id, data)
  session.pty.write(data)
}

export function resizePty(id: string, cols: number, rows: number): void {
  if (cols > 0 && rows > 0) sessions.get(id)?.pty.resize(cols, rows)
}

export function disposePty(id: string): void {
  const session = sessions.get(id)
  if (!session) return
  sessions.delete(id)
  session.pty.kill()
}

export function getTranscript(id: string): string {
  return sessions.get(id)?.transcript.join('') ?? ''
}

export function disposeAllPtys(): void {
  for (const id of [...sessions.keys()]) disposePty(id)
}

/**
 * The PATH shim can be bypassed by calling git via an absolute path — the
 * shim's documented limit. Transcript scanning catches that case: any
 * absolute-path remote git op (or gh pr create) seen in PTY output raises
 * a violation flag and lands in the audit log. Heuristic by nature (ANSI
 * noise, chunk boundaries) — it flags, it does not block.
 */
const BYPASS_RE = /(\/[\w./-]*\/(?:git|gh))\s+(push|pull|merge|rebase|pr\s+create)\b/g

function scanForShimBypass(session: PtySession, data: string): void {
  for (const match of data.matchAll(BYPASS_RE)) {
    const command = `${match[1]} ${match[2]}`
    void appendAudit({
      ts: new Date().toISOString(),
      source: 'pty',
      cwd: session.cwd,
      command,
      exitCode: undefined
    })
    update((draft) => {
      draft.violations.push({ ts: new Date().toISOString(), ptyId: session.id, command })
      if (draft.violations.length > 100) draft.violations.shift()
    })
  }
}

function appendTranscript(session: PtySession, data: string): void {
  session.transcript.push(data)
  session.transcriptBytes += data.length
  while (session.transcriptBytes > MAX_TRANSCRIPT_BYTES && session.transcript.length > 1) {
    const dropped = session.transcript.shift()!
    session.transcriptBytes -= dropped.length
  }
}

function send<T>(channel: string, payload: T): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}
