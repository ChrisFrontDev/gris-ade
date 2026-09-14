/**
 * Core data model for gris-ade, derived from the PRD's Core Concepts.
 * These types cross the IPC boundary, so everything here must be
 * structured-clone-safe (no classes, functions, or Dates — ISO strings only).
 */

import type { AgentCli } from './agentCatalog'

export type RepoRole =
  | 'root'
  | 'frontend'
  | 'backend'
  | 'docs'
  | 'infra'
  | 'sdk'
  | 'provider'
  | 'shared'
  | 'other'

/** A git repository detected on disk but not (yet) registered. Protected boundary. */
export interface DetectedRepo {
  path: string
  name: string
  remoteUrl?: string
  /** true when the parent repo's .gitignore hides this directory */
  ignoredByParent: boolean
}

/** Same repo (by normalized remote URL, or name) found at multiple paths. */
export interface DuplicateGroup {
  key: string
  candidates: DetectedRepo[]
  resolution?: { chosenPaths: string[] }
}

/** Declared commands for a repo and the context they run in. */
export interface CommandProfile {
  cwdMode: 'repo-root' | 'worktree'
  env: Record<string, string>
  commands: {
    setup?: string
    build?: string
    test?: string
    lint?: string
    dev?: string
  }
  /** PRD: worktrees are created with submodules uninitialized unless the profile opts in */
  initSubmodules: boolean
  /** true while the profile is a sniffed draft the user hasn't confirmed */
  draft: boolean
}

/** An explicitly registered git repository inside a workspace. */
export interface RepositoryRecord {
  id: string
  name: string
  /** absolute path of the primary checkout */
  path: string
  /** path relative to the workspace root; '.' for the root repo */
  relPath: string
  remoteUrl?: string
  role: RepoRole
  /** default base ref for new task branches (seeded from .worktree-manager.json) */
  baseBranch: string
  commandProfile: CommandProfile
  registeredAt: string
}

export type WorktreeOrigin = 'created' | 'attached'

export interface WorktreeRecord {
  id: string
  repoId: string
  /** Absolute path beneath the task's recorded worktreeSetPath. */
  path: string
  branch: string
  /** the ref this worktree's branch was created from — review diffs compare
   *  against merge-base(baseRef, HEAD). Optional for records persisted
   *  before it existed; consumers fall back to the repo's baseBranch. */
  baseRef?: string
  origin: WorktreeOrigin
  setupState: 'pending' | 'ready' | 'failed'
  setupError?: string
}

export type TaskDeliveryCheckKind = 'test' | 'build'
export type TaskDeliveryCheckStatus = 'passed' | 'failed' | 'skipped'

/** Durable, summary-only result for one configured delivery check. Command
 * output stays in the transient command runner so state never persists logs. */
export interface TaskDeliveryCheck {
  repoId: string
  kind: TaskDeliveryCheckKind
  status: TaskDeliveryCheckStatus
  command?: string
  exitCode: number | null
  durationMs: number
}

/** Verification is bound to exact task heads. Any later commit makes it stale. */
export interface TaskDeliveryVerification {
  id: string
  startedAt: string
  completedAt: string
  heads: Record<string, string>
  checks: TaskDeliveryCheck[]
}

/** Delivery confirmation records only refs Gris proved were contained by
 * each configured base. It does not claim a multi-repository atomic merge. */
export interface TaskDeliveryState {
  verification?: TaskDeliveryVerification
  confirmedAt?: string
  confirmedHeads?: Record<string, string>
}

export type RepoScope = 'in-scope' | 'out-of-scope'

/** A task-level linked worktree set spanning one or more repos. */
export type BoardColumn = 'backlog' | 'in-progress' | 'in-review' | 'done'

/** Manual kanban placement. Wins over the derived column only while the
 *  derived column still equals what it was when the user dragged — when
 *  live state materially changes, the signal wins again. */
export interface BoardPlacement {
  column: BoardColumn
  derivedAtSet: BoardColumn
  setAt: string
}

export interface TaskRecord {
  id: string
  slug: string
  title: string
  /** repoId → scope; repos absent from the map were not part of the task at all */
  repoScopes: Record<string, RepoScope>
  worktrees: WorktreeRecord[]
  /** Absolute directory allocated to this task's linked worktree set.
   * Optional only for persisted records created before external roots existed. */
  worktreeSetPath?: string
  /** Detached directories retained only as cleanup guards, not operational worktrees. */
  detachedWorktreePaths?: string[]
  /** root repo's task worktree when the root repo is in scope, else the workspace root path */
  effectiveRootPath: string
  createdAt: string
  /** wall-clock ms to create/attach every worktree — the PRD setup-time metric */
  setupDurationMs?: number
  status: 'active' | 'archived' | 'cleaned'
  /** manual kanban pin; absent = fully derived (see shared/board.ts) */
  board?: BoardPlacement
  /** Safe finish workflow state. Optional for legacy task records. */
  delivery?: TaskDeliveryState
}

export interface WorkspaceRoot {
  id: string
  /** absolute path of the workspace folder */
  path: string
  name: string
  /** Absolute parent for newly created task worktree sets. */
  worktreesRootPath: string
  /** RepositoryRecord id when the workspace root is itself a registered repo */
  rootRepoId?: string
  repos: RepositoryRecord[]
  tasks: TaskRecord[]
  detectedUnregistered: DetectedRepo[]
  duplicateGroups: DuplicateGroup[]
  /** Which checkout context should be restored when the app starts.
   *  Optional for legacy state; absence means `last`. */
  startupContext?: 'last' | 'primary'
  /** Most recently selected active task. Retained when switching to Primary
   *  so the context-toggle shortcut can return to it. */
  lastTaskId?: string
}

/** Live placement/safety result returned with task creation preflight. */
export interface WorktreesRootStatus {
  rootPath: string
  location: 'external' | 'workspace'
  requiresExclusion: boolean
  excluded: boolean
  ready: boolean
  error?: string
}

/** Live git state for one repo. Never persisted — always re-derived from git. */
export interface RepoGitStatus {
  repoId: string
  /** null while HEAD is detached */
  branch: string | null
  detached: boolean
  headSha: string
  dirty: boolean
  staged: string[]
  unstaged: string[]
  untracked: string[]
  /** tracking branch, e.g. 'origin/main'; null when none is configured */
  upstream: string | null
  /** distinguishes "in sync" (ahead 0, upstream set) from "never published" */
  hasUpstream: boolean
  ahead: number
  behind: number
  /** unmerged paths (also included in unstaged for existing consumers) */
  conflicted: string[]
}

/** Scope of one git operation: a repo's primary checkout, or one task worktree. */
export interface GitTarget {
  workspaceId: string
  repoId: string
  worktreeId?: string
}

/** One changed file in a diff listing (task review, git panel, commit detail). */
export interface DiffFileEntry {
  path: string
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
  additions: number
  deletions: number
}

/** Before/after contents of one file for the Monaco diff editor. */
export interface FileVersions {
  before: string
  after: string
  binary: boolean
}

/** One branch, as listed in the git panel. */
export interface GitBranchEntry {
  name: string
  sha: string
  isHead: boolean
  /** a remote-tracking branch (origin/*) rather than a local one */
  isRemote?: boolean
  upstream?: string
  ahead?: number
  behind?: number
  /** absolute worktree path when the branch is checked out somewhere —
   *  git allows one checkout per branch, so these rows can't be switched to */
  checkedOutAt?: string
}

/** One commit in the history view. */
export interface GitCommitEntry {
  sha: string
  shortSha: string
  parents: string[]
  author: string
  date: string
  subject: string
}

/** Outcome of a remote git operation, classified for actionable UI messages. */
export type SyncResult =
  | { ok: true; output: string }
  | {
      ok: false
      code: 'NO_UPSTREAM' | 'NEEDS_MERGE' | 'REJECTED_NON_FF' | 'CONFLICTS' | 'AUTH' | 'OTHER'
      message: string
    }

/** Durable working context for a managed agent. Primary means the registered
 * workspace and its primary repository checkouts; task means its worktrees. */
export type AgentScope = { kind: 'primary' } | { kind: 'task'; taskId: string }

/** One working-copy path that differed from HEAD before an agent launched.
 * The content payload lives in app data rather than the append-only history. */
export interface AgentCheckpointFile {
  path: string
  exists: boolean
  /** Git blob id of the launch-time working-copy content, when readable. */
  hash?: string
  size?: number
  /** False for oversized/unsupported files; change detection still uses hash. */
  snapshotStored: boolean
}

export interface AgentCheckpointRepo {
  repoId: string
  worktreeId?: string
  /** Exact launch commit; null supports repositories with an unborn branch. */
  head: string | null
  files: AgentCheckpointFile[]
}

/** Read-only working-copy baseline captured before the managed PTY starts. */
export interface AgentLaunchCheckpoint {
  version: 1
  capturedAt: string
  repos: AgentCheckpointRepo[]
}

/** A live agent PTY session. id doubles as the pty id. Transient. */
export interface AgentSessionRecord {
  id: string
  /** Human-readable launch label. Optional for history written by older app versions. */
  title?: string
  /** Launch directory, persisted so provider-native history can be resolved after restart/cleanup. */
  cwd?: string
  workspaceId: string
  /** Present on every new record. Optional only while reading legacy history. */
  scope?: AgentScope
  /** Legacy task-only scope written before AgentScope existed. */
  taskId?: string
  /** absent = the agent was launched at the context root, not in one repo */
  repoId?: string
  worktreeId?: string
  agent: AgentCli
  /** Present for launches made after agent-specific review was introduced. */
  launchCheckpoint?: AgentLaunchCheckpoint
  /** Native provider session identity when this launch resumes a known conversation. */
  providerSessionId?: string
  /** Current turn-level attention state. Optional for history written by older app versions. */
  activity?: 'working' | 'needs-input' | 'finished'
  /** Timestamp used to reject delayed lifecycle events from an earlier turn. */
  activityUpdatedAt?: string
  status: 'running' | 'exited'
  exitCode?: number
  startedAt: string
  endedAt?: string
}

/** A durable agent session as read back from the on-disk history index.
 *  exitCode undefined on an exited session = unknown (app crashed/quit
 *  before the exit event landed). */
export interface AgentSessionHistoryEntry extends AgentSessionRecord {
  hasTranscript: boolean
  transcriptBytes?: number
  /** Raw transcript line count when recorded by this app version. */
  outputLines?: number
  /** Cleaned best-effort tail preview; raw PTY output is not structured chat. */
  preview?: string
  /** Provider-native conversation title (for example Claude ai-title or Codex thread title). */
  structuredTitle?: string
  /** Provenance used to keep explicit/provider titles ahead of generated or prompt fallbacks. */
  structuredTitleSource?: AgentStructuredTitleSource
  /** Count of structured user/assistant text messages. */
  messageCount?: number
  hasStructuredTranscript?: boolean
}

export interface AgentTranscriptMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  timestamp?: string
}

export type AgentStructuredTitleSource = 'explicit' | 'provider' | 'generated' | 'prompt'

export interface AgentStructuredTranscript {
  provider: 'claude' | 'codex'
  sessionId: string
  title?: string
  titleSource?: AgentStructuredTitleSource
  messages: AgentTranscriptMessage[]
}

export interface AgentSessionTranscript {
  /** Raw ANSI PTY capture, retained as a provider-independent fallback. */
  content: string
  truncated: boolean
  sizeBytes: number
  structured?: AgentStructuredTranscript
}

export interface AgentMoveWorktreeRepoPlan {
  repoId: string
  repoName: string
  branch: string
  baseBranch: string
  worktreePath: string
}

/** Live, read-only eligibility result for promoting a Primary agent branch. */
export interface AgentMoveWorktreePlan {
  eligible: boolean
  reason?: string
  suggestedTitle: string
  suggestedSlug: string
  repos: AgentMoveWorktreeRepoPlan[]
}

/** A shim-blocked remote git op awaiting user approval. Transient.
 *  ts/command/cwd is the identity triple agent:approveRemote expects. */
export interface PendingRemoteOp {
  workspaceId: string
  scope: AgentScope
  ts: string
  command: string
  cwd: string
}

/** Where a command is asked to run. */
export type CommandTarget =
  | { kind: 'workspace-root' }
  | { kind: 'repo'; repoId: string }
  | { kind: 'selected'; repoIds: string[] }
  | { kind: 'all' }

/** Result of one command execution against one target. */
export interface CommandResult {
  target: CommandTarget
  repoId?: string
  cwd: string
  command: string
  exitCode: number | null
  stdout: string
  stderr: string
  durationMs: number
}

/** Read-only preflight result for one repo before task creation. */
export interface RepoTaskPlan {
  repoId: string
  repoName: string
  worktreePath: string
  suggestedBranch: string
  baseRef: string
  branchExists: boolean
  pathExists: boolean
  pathIsWorktreeOfRepo: boolean
  detachedHead: boolean
}

/** How to set up one repo's worktree, after the user resolved preflight issues. */
export type RepoTaskAction = 'create' | 'reuse-branch' | 'attach'

export interface RepoTaskSpec {
  repoId: string
  branch: string
  baseRef: string
  action: RepoTaskAction
}

export type TaskFinishVerificationStatus = 'not-run' | 'stale' | 'passed' | 'failed'

export interface TaskFinishRepoPlan {
  repoId: string
  repoName: string
  worktreeId: string
  branch: string
  baseRef: string
  setupState: WorktreeRecord['setupState']
  headSha?: string
  baseSha?: string
  dirty: boolean
  conflicted: string[]
  detached: boolean
  committedAhead: number
  baseAhead: number
  noChanges: boolean
  mergeConflict: boolean
  deliveredToBase: boolean
  remote: string | null
  hasUpstream: boolean
  unpushedCommits: number
  compareUrl?: string
  verification: TaskFinishVerificationStatus
  checks: TaskDeliveryCheck[]
  blockers: string[]
  warnings: string[]
}

/** Live, read-only projection used by the Finish Task Center. */
export interface TaskFinishPlan {
  workspaceId: string
  taskId: string
  taskTitle: string
  taskSlug: string
  refreshedAt: string
  status: 'blocked' | 'needs-verification' | 'ready-to-deliver' | 'ready-to-confirm' | 'delivered'
  canVerify: boolean
  canConfirmDelivery: boolean
  cleanupEligible: boolean
  verifiedAt?: string
  confirmedAt?: string
  runningAgentCount: number
  repos: TaskFinishRepoPlan[]
}

export type CleanupDecision = 'delete' | 'detach' | 'skip'

/** One row of a cleanup plan: what will happen to a worktree and why. */
export interface CleanupPlanEntry {
  worktreeId: string
  repoId: string
  repoName: string
  path: string
  branch: string
  origin: WorktreeOrigin
  dirty: boolean
  setupState: WorktreeRecord['setupState']
  defaultAction: CleanupDecision
  requiresConfirmation: boolean
}

export type ProfileCommandKind = 'setup' | 'build' | 'test' | 'lint' | 'dev'

export type TestOutcome = 'passed' | 'failed' | 'not-run'

/** One grouped command invocation across one or more targets. */
export interface CommandRun {
  id: string
  label: string
  startedAt: string
  finished: boolean
  results: CommandResult[]
}

/** A shim-bypass sighting: an absolute-path remote git op seen in a PTY transcript. */
export interface BypassViolation {
  ts: string
  ptyId: string
  command: string
}

/** One user-configured "Open in…" launch target (macOS `open -a <appName>`). */
export interface OpenTarget {
  /** stable key for edit/remove */
  id: string
  /** display label, e.g. "VS Code" */
  label: string
  /** the argument to `open -a`, e.g. "Visual Studio Code" */
  appName: string
}

/** One rate-limit window for an agent CLI account (5h session, weekly, model-scoped weekly). */
export interface UsageWindow {
  /** short chip label: '5h' | 'wk' | model display name e.g. 'Fable' */
  label: string
  /** 0–100, clamped */
  percent: number
  /** ISO timestamp the window resets, when known */
  resetsAt?: string
}

export interface ProviderUsage {
  provider: 'claude' | 'codex'
  /** stale = showing last-known data (expired token, 429, offline, session-log fallback) */
  status: 'ok' | 'stale'
  windows: UsageWindow[]
  /** subscriptionType (claude) / plan_type (codex), for the tooltip */
  plan?: string
  /** ISO time of the data in `windows` */
  fetchedAt: string
  /** short human reason when status !== 'ok' */
  detail?: string
  /** codex only: where the numbers came from */
  source?: 'api' | 'session-log'
}

/** Usage-limit snapshots for installed agent CLIs. A provider absent from
 *  `providers` = not installed / no creds → the renderer hides its chip. */
export interface UsageState {
  providers: Partial<Record<'claude' | 'codex', ProviderUsage>>
  /** true while a manual usage:refresh is in flight */
  refreshing?: boolean
}

/** Full application state owned by the main process and pushed to the renderer. */
export interface AppState {
  workspaces: WorkspaceRoot[]
  activeWorkspaceId?: string
  /** the selected task CONTEXT — tabs, terminals and the git panel follow it.
   *  undefined = the active workspace's primary checkouts. */
  activeTaskId?: string
  /** repoId → live git status for the active workspace */
  gitStatus: Record<string, RepoGitStatus>
  /** repoId/worktreeId → last status refresh error. Presence means the entry
   *  above is absent — failed refreshes never masquerade as 'loading…' or as
   *  stale-but-fresh state. Transient, never persisted. */
  gitStatusErrors: Record<string, string>
  /** repoId → outcome of the last profile test run. Transient, never persisted. */
  testStatus: Record<string, TestOutcome>
  /** most recent scoped command run, grouped by target. Transient. */
  lastCommandRun?: CommandRun
  /** shim-bypass flags from transcript scanning. Transient. */
  violations: BypassViolation[]
  /** worktreeId → live git status for ready task worktrees. Transient. */
  worktreeGitStatus: Record<string, RepoGitStatus>
  /** running + recently exited agent PTY sessions. Transient. */
  agentSessions: AgentSessionRecord[]
  /** shim-blocked remote ops awaiting approval, across all tasks. Transient. */
  pendingRemoteOps: PendingRemoteOp[]
  /** user-configured "Open in…" apps. Settings — persisted. */
  openTargets: OpenTarget[]
  /** agent-CLI usage limits (Claude Code / Codex). Transient, never persisted. */
  usage: UsageState
}

export const INITIAL_APP_STATE: AppState = {
  workspaces: [],
  gitStatus: {},
  gitStatusErrors: {},
  testStatus: {},
  violations: [],
  worktreeGitStatus: {},
  agentSessions: [],
  pendingRemoteOps: [],
  openTargets: [],
  usage: { providers: {} }
}
