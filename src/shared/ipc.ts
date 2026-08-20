import type {
  AgentScope,
  AgentMoveWorktreePlan,
  AgentSessionHistoryEntry,
  AgentSessionTranscript,
  AppState,
  BoardColumn,
  CleanupDecision,
  CleanupPlanEntry,
  CommandProfile,
  CommandResult,
  CommandTarget,
  DiffFileEntry,
  FileVersions,
  GitBranchEntry,
  GitCommitEntry,
  GitTarget,
  OpenTarget,
  ProfileCommandKind,
  RepoGitStatus,
  RepoRole,
  RepoTaskPlan,
  RepoTaskSpec,
  TaskFinishPlan,
  SyncResult,
  WorktreesRootStatus
} from './types'
import type { AgentCli } from './agentCatalog'

/**
 * The typed IPC contract between renderer and main.
 *
 * Actions are request/response pairs the renderer invokes and main handles.
 * Push channels flow main → renderer only (state snapshots, PTY output).
 * The preload bridge only forwards channels declared here.
 */

export interface Actions {
  'app:getState': { req: void; res: AppState }

  /** Opens a native folder picker, then registers the workspace. null = user cancelled. */
  'workspace:pickAndAdd': { req: void; res: { workspaceId: string } | null }
  'workspace:add': { req: { path: string }; res: { workspaceId: string } }
  'workspace:setActive': { req: { workspaceId: string }; res: void }
  'workspace:setStartupContext': {
    req: { workspaceId: string; startupContext: 'last' | 'primary' }
    res: void
  }
  /** Choose the parent used by future tasks. Existing worktrees are never moved. */
  'workspace:chooseWorktreesRoot': {
    req: { workspaceId: string }
    res: { path: string } | null
  }
  'workspace:useRecommendedWorktreesRoot': {
    req: { workspaceId: string }
    res: { path: string }
  }
  'workspace:refresh': { req: { workspaceId: string }; res: void }
  'workspace:remove': { req: { workspaceId: string }; res: void }

  'repo:register': {
    req: { workspaceId: string; path: string; role?: RepoRole }
    res: { repoId: string }
  }
  'repo:unregister': { req: { workspaceId: string; repoId: string }; res: void }
  'repo:setRole': { req: { workspaceId: string; repoId: string; role: RepoRole }; res: void }
  'repo:resolveDuplicate': {
    req: { workspaceId: string; key: string; chosenPaths: string[] }
    res: void
  }

  /** Read-only preflight: collisions, existing paths, detached HEADs, exclusion check. */
  'task:plan': {
    req: { workspaceId: string; slug: string; repoIds: string[] }
    res: { repos: RepoTaskPlan[]; worktreesRoot: WorktreesRootStatus }
  }
  'task:create': {
    req: { workspaceId: string; title: string; slug: string; specs: RepoTaskSpec[] }
    res: { taskId: string }
  }
  'task:retryWorktree': {
    req: { workspaceId: string; taskId: string; worktreeId: string; spec: RepoTaskSpec }
    res: void
  }
  'task:cleanupPlan': {
    req: { workspaceId: string; taskId: string }
    res: { entries: CleanupPlanEntry[] }
  }
  'task:cleanup': {
    req: {
      workspaceId: string
      taskId: string
      decisions: Record<string, CleanupDecision>
      deleteBranches: boolean
    }
    res: void
  }
  /** Live delivery readiness across every task repository. */
  'task:finishPlan': { req: { workspaceId: string; taskId: string }; res: TaskFinishPlan }
  /** Run configured test/build commands and bind their results to current heads. */
  'task:verifyDelivery': {
    req: { workspaceId: string; taskId: string }
    res: TaskFinishPlan
  }
  /** Persist delivery only after every base contains its verified task head. */
  'task:confirmDelivery': {
    req: { workspaceId: string; taskId: string }
    res: TaskFinishPlan
  }
  'task:excludeWorktreesRoot': {
    req: { workspaceId: string; mode: 'gitignore' | 'exclude' }
    res: void
  }
  /** Select the working context: a task (tabs/git follow it) or, with
   *  taskId omitted, the workspace's primary checkouts. */
  'task:setActive': { req: { workspaceId: string; taskId?: string }; res: void }
  /** Toggle between Primary and the most recently selected still-active task. */
  'task:togglePrimaryLast': { req: { workspaceId: string }; res: void }
  /** Pin a task to a kanban column; null clears the manual placement. */
  'task:setBoardColumn': {
    req: { workspaceId: string; taskId: string; column: BoardColumn | null }
    res: void
  }
  /** Rename a task branch (created worktrees only). */
  'worktree:renameBranch': {
    req: { workspaceId: string; taskId: string; worktreeId: string; branch: string }
    res: void
  }
  /** Durably change the ref a worktree's review diffs compare against. */
  'worktree:setBaseRef': {
    req: { workspaceId: string; taskId: string; worktreeId: string; baseRef: string }
    res: void
  }

  /** Scoped one-shot execution; command omitted = use each repo's profile command for `kind`. */
  'command:run': {
    req: {
      workspaceId: string
      target: CommandTarget
      command?: string
      kind: ProfileCommandKind | 'adhoc'
      taskId?: string
    }
    res: { results: CommandResult[] }
  }
  'profile:update': {
    req: { workspaceId: string; repoId: string; profile: CommandProfile }
    res: void
  }
  /** Interactive terminal scoped to a repo (or the effective root when repoId is absent). */
  'pty:openScoped': {
    req: { workspaceId: string; repoId?: string; taskId?: string }
    res: { id: string; cwd: string; label: string }
  }
  /** Launch an agent CLI inside Primary or a task PTY (shimmed PATH, audited).
   *  repoId omitted = launch at the selected context root (multi-repo scope). */
  'agent:spawn': {
    req: {
      workspaceId: string
      scope: AgentScope
      repoId?: string
      agent: AgentCli
      /** Provider-native conversation to resume inside the same working scope. */
      resumeSessionId?: string
    }
    res: { id: string; cwd: string; label: string }
  }
  /** Durable session history from disk (survives restarts), newest first. */
  'agent:sessionHistory': {
    req: { limit?: number }
    res: { sessions: AgentSessionHistoryEntry[] }
  }
  /** Read structured provider messages plus raw ANSI fallback (last 2 MB max). */
  'agent:sessionTranscript': {
    req: { id: string }
    res: AgentSessionTranscript
  }
  /** Read-only safety/checkout plan for moving a completed Primary session. */
  'agent:moveToWorktreePlan': {
    req: { sessionId: string; slug?: string }
    res: AgentMoveWorktreePlan
  }
  /** Promote clean Primary branches into a task and relocate session resume state. */
  'agent:moveToWorktree': {
    req: { sessionId: string; title: string; slug: string }
    res: { workspaceId: string; taskId: string }
  }
  /** Remote git operations the shim blocked for this task (pending approval). */
  'agent:blockedOps': {
    req: { workspaceId: string; scope: AgentScope }
    res: { ops: Array<{ ts: string; command: string; cwd: string }> }
  }
  /** Approve one blocked operation: re-run it once through the audited shim. */
  'agent:approveRemote': {
    req: {
      workspaceId: string
      scope: AgentScope
      op: { ts: string; command: string; cwd: string }
    }
    res: { exitCode: number | null }
  }

  /** Lazy directory listing for the file panel (ignored + ownership flags). */
  'fs:list': {
    req: { workspaceId: string; path: string }
    res: {
      entries: Array<{
        name: string
        path: string
        kind: 'dir' | 'file'
        ignored: boolean
        ownerRepoId?: string
        isRepoRoot: boolean
      }>
    }
  }
  /** Reveal a path in Finder. */
  'fs:reveal': { req: { path: string }; res: void }
  /** Launch a path in a configured app. Classified result — app-not-found is
   *  a user-facing condition, not an exception. */
  'os:openIn': {
    req: { path: string; appName: string }
    res: { ok: true } | { ok: false; message: string }
  }
  /** Replace the persisted Open-in app list. */
  'os:setOpenTargets': { req: { targets: OpenTarget[] }; res: void }
  /** Read a file for the editor. */
  'fs:read': { req: { path: string }; res: { content: string; binary: boolean } }
  /** Write editor contents back. Only registered workspace/worktree paths are allowed. */
  'fs:write': { req: { path: string; content: string }; res: void }
  /** Create one empty file or folder inside a registered workspace. Never overwrites. */
  'fs:create': {
    req: { workspaceId: string; parentPath: string; name: string; kind: 'file' | 'dir' }
    res: { path: string; kind: 'file' | 'dir' }
  }
  /** Rename one ordinary entry without replacing a sibling. */
  'fs:rename': {
    req: { workspaceId: string; path: string; name: string }
    res: { oldPath: string; path: string; kind: 'file' | 'dir' }
  }
  /** Permanently remove one ordinary file or directory. Protected roots are refused. */
  'fs:delete': {
    req: { workspaceId: string; path: string }
    res: { path: string; kind: 'file' | 'dir' }
  }
  /** Copy one ordinary entry into an authorized directory without overwriting. */
  'fs:copy': {
    req: {
      sourceWorkspaceId: string
      sourcePath: string
      destinationWorkspaceId: string
      parentPath: string
    }
    res: { sourcePath: string; path: string; name: string; kind: 'file' | 'dir' }
  }
  /** Name-substring file search across the workspace (bounded walk). */
  'fs:search': {
    req: { workspaceId: string; query: string }
    res: { results: Array<{ name: string; path: string; relPath: string }> }
  }

  /** Changed files for Primary checkouts or every ready worktree of a task,
   * grouped per repo. baseOverrides uses the response overrideKey. */
  'diff:context': {
    req: { workspaceId: string; scope: AgentScope; baseOverrides?: Record<string, string> }
    res: {
      repos: Array<{
        repoId: string
        repoName: string
        target: GitTarget
        overrideKey: string
        recordedBase: string
        files: Array<{
          path: string
          status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
          additions: number
          deletions: number
        }>
      }>
    }
  }
  /** Changes made after one agent launch, excluding its pre-launch dirt. */
  'diff:agent': {
    req: { sessionId: string }
    res: {
      workspaceId: string
      scope: AgentScope
      repos: Array<{
        repoId: string
        repoName: string
        target: GitTarget
        files: Array<{
          path: string
          status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
          additions: number
          deletions: number
        }>
      }>
    }
  }
  /** Launch-time/current contents for an agent-specific changed file. */
  'diff:agentFile': {
    req: { sessionId: string; target: GitTarget; path: string }
    res: { before: string; after: string; binary: boolean }
  }
  /** Before/after contents of one file for the Monaco diff editor. */
  'diff:file': {
    req: {
      target: GitTarget
      path: string
      baseRef: string
    }
    res: { before: string; after: string; binary: boolean }
  }

  /** Live status + remote presence for one checkout (repo or task worktree). */
  'git:status': { req: GitTarget; res: { status: RepoGitStatus; remote: string | null } }
  'git:stage': { req: GitTarget & { paths: string[] }; res: void }
  'git:unstage': { req: GitTarget & { paths: string[] }; res: void }
  /** DESTRUCTIVE: restore tracked paths to HEAD, delete untracked/added ones.
   *  The renderer confirms with the user before invoking. */
  'git:discard': { req: GitTarget & { paths: string[] }; res: void }
  'git:commit': { req: GitTarget & { message: string; amend?: boolean }; res: { sha: string } }
  /** Draft a commit message from the staged (or all pending) changes via the
   *  claude CLI in headless mode. Read-only; may take a few seconds. */
  'git:generateCommitMessage': { req: GitTarget; res: { message: string } }
  'git:branches': {
    req: GitTarget & { includeRemotes?: boolean }
    res: { branches: GitBranchEntry[] }
  }
  'git:createBranch': {
    req: GitTarget & { name: string; from?: string; checkout: boolean }
    res: void
  }
  'git:checkout': { req: GitTarget & { ref: string }; res: void }
  /** Remote ops return a classified result instead of throwing — the UI
   *  turns codes into actionable guidance. */
  'git:fetch': { req: GitTarget; res: SyncResult }
  /** fromBranch pulls from an explicit remote branch instead of the upstream. */
  'git:pull': { req: GitTarget & { ffOnly?: boolean; fromBranch?: string }; res: SyncResult }
  'git:push': { req: GitTarget & { setUpstream?: boolean }; res: SyncResult }
  'git:log': { req: GitTarget & { limit: number; skip: number }; res: { commits: GitCommitEntry[] } }
  'git:commitFiles': { req: GitTarget & { sha: string }; res: { files: DiffFileEntry[] } }
  'git:commitFile': { req: GitTarget & { sha: string; path: string }; res: FileVersions }
  /** Working-copy preview: HEAD vs working tree, or HEAD vs index (staged). */
  'git:fileDiff': { req: GitTarget & { path: string; staged?: boolean }; res: FileVersions }
  /** Recompute gitStatus + worktreeGitStatus; workspaceId omitted = all. */
  'git:refreshStatus': { req: { workspaceId?: string }; res: void }

  /** Re-poll agent-CLI usage limits now. Resolves when the cycle completes;
   *  results arrive via the state broadcast (`usage` field). */
  'usage:refresh': { req: void; res: void }

  'pty:create': {
    req: { cwd?: string; shell?: string; args?: string[]; cols?: number; rows?: number }
    res: { id: string }
  }
  'pty:write': { req: { id: string; data: string }; res: void }
  'pty:resize': { req: { id: string; cols: number; rows: number }; res: void }
  'pty:dispose': { req: { id: string }; res: void }
}

export type ActionName = keyof Actions
export type ActionReq<K extends ActionName> = Actions[K]['req']
export type ActionRes<K extends ActionName> = Actions[K]['res']

/** Channel prefixes the preload bridge accepts for invoke(). Grows with each phase. */
export const ALLOWED_INVOKE_PREFIXES = [
  'app:',
  'workspace:',
  'repo:',
  'task:',
  'worktree:',
  'command:',
  'pty:',
  'agent:',
  'diff:',
  'profile:',
  'fs:',
  'git:',
  'os:',
  'usage:'
] as const

/** Push channels (main → renderer). */
export const PUSH = {
  state: 'push:state',
  ptyData: 'push:pty:data',
  ptyExit: 'push:pty:exit',
  closeActiveTab: 'push:ui:close-active-tab'
} as const

export type PushChannel = (typeof PUSH)[keyof typeof PUSH]

export interface PtyDataEvent {
  id: string
  data: string
}

export interface PtyExitEvent {
  id: string
  exitCode: number
}

export interface PushPayloads {
  [PUSH.state]: AppState
  [PUSH.ptyData]: PtyDataEvent
  [PUSH.ptyExit]: PtyExitEvent
  [PUSH.closeActiveTab]: void
}

/** Shape of the API the preload script exposes as window.gris. */
export interface GrisBridge {
  invoke<K extends ActionName>(channel: K, payload: ActionReq<K>): Promise<ActionRes<K>>
  on<C extends PushChannel>(channel: C, listener: (payload: PushPayloads[C]) => void): () => void
}
