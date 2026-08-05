import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { app } from 'electron'
import type {
  AgentCheckpointFile,
  AgentCheckpointRepo,
  AgentLaunchCheckpoint,
  AgentSessionRecord,
  DiffFileEntry,
  FileVersions,
  GitTarget,
  WorkspaceRoot
} from '@shared/types'
import { runGit } from '../git/exec'
import { resolveCheckout } from '../git/scope'

const MAX_SNAPSHOT_FILE_BYTES = 2 * 1024 * 1024
const MAX_SNAPSHOT_TOTAL_BYTES = 20 * 1024 * 1024
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface AgentCheckpointTarget {
  repoId: string
  worktreeId?: string
  dir: string
}

interface SnapshotPayload {
  repoId: string
  worktreeId?: string
  path: string
  contentBase64: string
}

interface StoredCheckpoint {
  version: 1
  snapshots: SnapshotPayload[]
}

export interface CapturedAgentCheckpoint {
  checkpoint: AgentLaunchCheckpoint
  snapshots: SnapshotPayload[]
}

interface WorkingState {
  exists: boolean
  hash?: string
  size?: number
  content?: Buffer
}

function checkpointsDir(): string {
  return join(app.getPath('userData'), 'sessions', 'checkpoints')
}

function checkpointPath(sessionId: string): string {
  if (!UUID_RE.test(sessionId)) throw new Error(`Invalid session id: ${sessionId}`)
  return join(checkpointsDir(), `${sessionId}.json`)
}

function gitBlobHash(content: Buffer): string {
  return createHash('sha1')
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest('hex')
}

async function hashLargeFile(path: string, size: number): Promise<string> {
  const hash = createHash('sha1').update(`blob ${size}\0`)
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function workingState(dir: string, path: string): Promise<WorkingState> {
  const absolute = safeWorkingPath(dir, path)
  let info
  try {
    info = await lstat(absolute)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false }
    throw cause
  }
  if (info.isSymbolicLink()) {
    const content = Buffer.from(await readlink(absolute))
    return { exists: true, hash: gitBlobHash(content), size: content.length, content }
  }
  if (!info.isFile()) return { exists: true }
  if (info.size > MAX_SNAPSHOT_FILE_BYTES) {
    return {
      exists: true,
      hash: await hashLargeFile(absolute, info.size),
      size: info.size
    }
  }
  const content = await readFile(absolute)
  return { exists: true, hash: gitBlobHash(content), size: content.length, content }
}

function safeWorkingPath(dir: string, path: string): string {
  if (!path || isAbsolute(path)) throw new Error(`Unsafe checkpoint path: ${path}`)
  const absolute = resolve(dir, path)
  const rel = relative(resolve(dir), absolute)
  if (rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(rel)) {
    throw new Error(`Unsafe checkpoint path: ${path}`)
  }
  return absolute
}

async function changedPathsAtLaunch(dir: string, head: string | null): Promise<string[]> {
  const tracked = head
    ? await runGit(dir, ['diff', '--name-only', '-z', '--no-renames', head, '--'])
    : await runGit(dir, ['ls-files', '-z'])
  const untracked = await runGit(dir, ['ls-files', '--others', '--exclude-standard', '-z'])
  return [...new Set([...tracked.stdout.split('\0'), ...untracked.stdout.split('\0')].filter(Boolean))]
}

/** Capture exact pre-launch working contents without writing Git refs, the
 * index, or the working tree. Only already-dirty files need payload copies. */
export async function captureAgentCheckpoint(
  targets: AgentCheckpointTarget[]
): Promise<CapturedAgentCheckpoint | undefined> {
  const snapshots: SnapshotPayload[] = []
  const repos: AgentCheckpointRepo[] = []
  let storedBytes = 0

  for (const target of targets) {
    try {
      const headResult = await runGit(target.dir, ['rev-parse', '--verify', 'HEAD'], {
        allowFail: true
      })
      const head = headResult.code === 0 ? headResult.stdout.trim() : null
      const files: AgentCheckpointFile[] = []
      for (const path of await changedPathsAtLaunch(target.dir, head)) {
        const state = await workingState(target.dir, path)
        const canStore =
          !!state.content && storedBytes + state.content.length <= MAX_SNAPSHOT_TOTAL_BYTES
        if (canStore) {
          snapshots.push({
            repoId: target.repoId,
            worktreeId: target.worktreeId,
            path,
            contentBase64: state.content!.toString('base64')
          })
          storedBytes += state.content!.length
        }
        files.push({
          path,
          exists: state.exists,
          hash: state.hash,
          size: state.size,
          snapshotStored: !state.exists || canStore
        })
      }
      repos.push({
        repoId: target.repoId,
        worktreeId: target.worktreeId,
        head,
        files
      })
    } catch {
      // Checkpointing is observability, never a launch gate. A failed repo is
      // omitted while other registered targets remain reviewable.
    }
  }

  if (repos.length === 0) return undefined
  return {
    checkpoint: { version: 1, capturedAt: new Date().toISOString(), repos },
    snapshots
  }
}

export async function persistAgentCheckpoint(
  sessionId: string,
  captured: CapturedAgentCheckpoint
): Promise<void> {
  const path = checkpointPath(sessionId)
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  const stored: StoredCheckpoint = { version: 1, snapshots: captured.snapshots }
  await writeFile(tmp, JSON.stringify(stored), 'utf8')
  await rename(tmp, path)
}

async function readStoredCheckpoint(sessionId: string): Promise<StoredCheckpoint | undefined> {
  try {
    const parsed = JSON.parse(await readFile(checkpointPath(sessionId), 'utf8')) as StoredCheckpoint
    return parsed.version === 1 && Array.isArray(parsed.snapshots) ? parsed : undefined
  } catch {
    return undefined
  }
}

function snapshotFor(
  stored: StoredCheckpoint | undefined,
  repo: AgentCheckpointRepo,
  path: string
): Buffer | undefined {
  const candidates = stored?.snapshots.filter(
    (candidate) =>
      candidate.repoId === repo.repoId &&
      candidate.path === path
  )
  const snapshot =
    candidates?.find((candidate) => candidate.worktreeId === repo.worktreeId) ?? candidates?.[0]
  return snapshot ? Buffer.from(snapshot.contentBase64, 'base64') : undefined
}

async function baselineState(
  dir: string,
  repo: AgentCheckpointRepo,
  path: string,
  stored: StoredCheckpoint | undefined,
  includeContent: boolean
): Promise<WorkingState> {
  const launchFile = repo.files.find((candidate) => candidate.path === path)
  if (launchFile) {
    const content = launchFile.exists ? snapshotFor(stored, repo, path) : undefined
    return {
      exists: launchFile.exists,
      hash: launchFile.hash,
      size: launchFile.size,
      content: includeContent ? content : undefined
    }
  }
  if (!repo.head) return { exists: false }
  const hash = await runGit(dir, ['rev-parse', '--verify', `${repo.head}:${path}`], {
    allowFail: true
  })
  if (hash.code !== 0) return { exists: false }
  if (!includeContent) return { exists: true, hash: hash.stdout.trim() }
  const content = await runGit(dir, ['show', `${repo.head}:${path}`], { allowFail: true })
  return {
    exists: content.code === 0,
    hash: hash.stdout.trim(),
    content: content.code === 0 ? Buffer.from(content.stdout) : undefined
  }
}

async function currentCandidatePaths(
  dir: string,
  repo: AgentCheckpointRepo
): Promise<{ paths: string[]; untracked: Set<string> }> {
  let tracked: string[]
  if (repo.head) {
    const available = await runGit(dir, ['cat-file', '-e', `${repo.head}^{commit}`], {
      allowFail: true
    })
    if (available.code !== 0) throw new Error(`Launch commit ${repo.head.slice(0, 8)} is unavailable`)
    const result = await runGit(dir, [
      'diff',
      '--name-only',
      '-z',
      '--no-renames',
      repo.head,
      '--'
    ])
    tracked = result.stdout.split('\0').filter(Boolean)
  } else {
    const result = await runGit(dir, ['ls-files', '-z'])
    tracked = result.stdout.split('\0').filter(Boolean)
  }
  const untracked = await runGit(dir, ['ls-files', '--others', '--exclude-standard', '-z'])
  const untrackedPaths = untracked.stdout.split('\0').filter(Boolean)
  return {
    paths: [
      ...new Set([
      ...tracked,
      ...untrackedPaths,
      ...repo.files.map((file) => file.path)
      ])
    ],
    untracked: new Set(untrackedPaths)
  }
}

function statesDiffer(before: WorkingState, after: WorkingState): boolean {
  if (before.exists !== after.exists) return true
  if (!before.exists) return false
  return !before.hash || !after.hash || before.hash !== after.hash
}

async function numstat(
  dir: string,
  before: Buffer | undefined,
  after: Buffer | undefined
): Promise<{ additions: number; deletions: number }> {
  if (!before || !after) return { additions: 0, deletions: 0 }
  const temp = await mkdtemp(join(tmpdir(), 'gris-agent-diff-'))
  const beforePath = join(temp, 'before')
  const afterPath = join(temp, 'after')
  try {
    await Promise.all([writeFile(beforePath, before), writeFile(afterPath, after)])
    const result = await runGit(
      dir,
      ['diff', '--no-index', '--numstat', '--', beforePath, afterPath],
      { allowFail: true }
    )
    const [additions, deletions] = result.stdout.split('\t')
    return {
      additions: Number.isFinite(Number(additions)) ? Number(additions) : 0,
      deletions: Number.isFinite(Number(deletions)) ? Number(deletions) : 0
    }
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

interface RawCheckpointChange extends DiffFileEntry {
  beforeHash?: string
  afterHash?: string
}

async function repoChanges(
  dir: string,
  repo: AgentCheckpointRepo,
  stored: StoredCheckpoint | undefined
): Promise<DiffFileEntry[]> {
  const changes: RawCheckpointChange[] = []
  const candidates = await currentCandidatePaths(dir, repo)
  for (const path of candidates.paths) {
    const [before, after] = await Promise.all([
      baselineState(dir, repo, path, stored, true),
      workingState(dir, path)
    ])
    if (!statesDiffer(before, after)) continue
    const stats = await numstat(
      dir,
      before.exists ? before.content : Buffer.alloc(0),
      after.exists ? after.content : Buffer.alloc(0)
    )
    changes.push({
      path,
      status: !before.exists
        ? candidates.untracked.has(path)
          ? 'untracked'
          : 'added'
        : !after.exists
          ? 'deleted'
          : 'modified',
      ...stats,
      beforeHash: before.hash,
      afterHash: after.hash
    })
  }

  // Exact-content moves are presented as one rename instead of add + delete.
  const consumed = new Set<string>()
  for (const added of changes.filter(
    (change) =>
      (change.status === 'added' || change.status === 'untracked') && change.afterHash
  )) {
    const deleted = changes.find(
      (change) =>
        change.status === 'deleted' &&
        !consumed.has(change.path) &&
        change.beforeHash === added.afterHash
    )
    if (deleted) {
      added.status = 'renamed'
      added.additions = 0
      added.deletions = 0
      consumed.add(deleted.path)
    }
  }
  return changes
    .filter((change) => !consumed.has(change.path))
    .map(({ beforeHash: _beforeHash, afterHash: _afterHash, ...change }) => change)
    .sort((left, right) => left.path.localeCompare(right.path))
}

export async function listAgentCheckpointDiffs(
  session: AgentSessionRecord,
  workspace: WorkspaceRoot
): Promise<
  Array<{
    repoId: string
    repoName: string
    target: GitTarget
    files: DiffFileEntry[]
  }>
> {
  const checkpoint = session.launchCheckpoint
  if (!checkpoint) throw new Error('This session predates launch checkpoints')
  const stored = await readStoredCheckpoint(session.id)
  return Promise.all(
    checkpoint.repos.map(async (repoCheckpoint) => {
      const target: GitTarget = {
        workspaceId: workspace.id,
        repoId: repoCheckpoint.repoId,
        worktreeId: repoCheckpoint.worktreeId
      }
      const resolved = resolveCheckout(target)
      return {
        repoId: resolved.repo.id,
        repoName: resolved.repo.name,
        target,
        files: await repoChanges(resolved.dir, repoCheckpoint, stored)
      }
    })
  )
}

export async function agentCheckpointFileVersions(
  session: AgentSessionRecord,
  workspace: WorkspaceRoot,
  target: GitTarget,
  path: string
): Promise<FileVersions> {
  if (target.workspaceId !== workspace.id) throw new Error('Checkpoint workspace mismatch')
  const repoCheckpoint = session.launchCheckpoint?.repos.find(
    (repo) => repo.repoId === target.repoId && repo.worktreeId === target.worktreeId
  )
  if (!repoCheckpoint) throw new Error('File is outside this launch checkpoint')
  const resolved = resolveCheckout(target)
  safeWorkingPath(resolved.dir, path)
  const stored = await readStoredCheckpoint(session.id)
  const [before, after] = await Promise.all([
    baselineState(resolved.dir, repoCheckpoint, path, stored, true),
    workingState(resolved.dir, path)
  ])
  if (!statesDiffer(before, after)) throw new Error('File no longer differs from launch')
  if ((before.exists && !before.content) || (after.exists && !after.content)) {
    return { before: '', after: '', binary: true }
  }
  const beforeText = before.content?.toString('utf8') ?? ''
  const afterText = after.content?.toString('utf8') ?? ''
  const binary = beforeText.includes('\0') || afterText.includes('\0')
  return binary
    ? { before: '', after: '', binary: true }
    : { before: beforeText, after: afterText, binary: false }
}

/** Remove payloads that no retained history record references. */
export async function pruneAgentCheckpoints(keptIds: Set<string>): Promise<void> {
  let files: string[]
  try {
    files = await readdir(checkpointsDir())
  } catch {
    return
  }
  for (const file of files) {
    const id = file.replace(/\.json$/, '')
    if (!keptIds.has(id)) await rm(join(checkpointsDir(), file), { force: true }).catch(() => {})
  }
}
