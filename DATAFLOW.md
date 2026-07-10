# Gris ADE data flows

This document describes the authoritative path for user actions and background updates. The renderer requests effects; the Electron main process validates, executes, mutates `AppState`, and broadcasts the result.

## Application startup and state propagation

1. `src/main/index.ts` waits for Electron readiness and loads the persisted JSON snapshot.
2. `persistence.loadPersistedState` merges durable data with `INITIAL_APP_STATE` and clears transient Git, agent, command, violation, approval, and usage fields.
3. Main registers typed IPC handlers, auditing, background watchers, usage polling, and the main window.
4. Renderer `store.ts` requests the initial state and subscribes to `push:state`.
5. Every main-process `update()` broadcasts a complete snapshot and schedules an atomic persisted write.
6. Renderer components re-render from the pushed snapshot; `uiStore` remains local and ephemeral.

## Workspace registration and refresh

```text
Add workspace UI
  → workspace:pickAndAdd / workspace:add
  → registry.addWorkspace
  → read workspace config + discover Git repositories
  → store WorkspaceRoot and activate it
  → push:state
  → Sidebar/WorkspaceView render discoveries
```

Discovery does not authorize repository operations. `repo:register` validates the path is a Git repository, records role/base branch/remote/profile metadata, refreshes status, and moves the repository from detected to registered.

`workspace:refresh` reruns discovery, preserves duplicate resolutions, refreshes registered primary and active-worktree Git status, then broadcasts the new snapshot.

## Task creation and effective root

1. Task Wizard calls `task:plan` with the task slug and selected repository IDs.
2. Main checks branch/path collisions, worktree-directory exclusion, and whether existing paths are attachable worktrees.
3. After confirmation, `task:create` stores the task and creates or attaches each repository worktree.
4. Created worktrees use a new or selected existing branch. Attached worktrees point at externally managed paths and are marked `origin: attached`.
5. If the root repository is in scope, its ready worktree becomes `effectiveRootPath`; child repository worktrees preserve their workspace-relative paths beneath it.
6. Main refreshes Git status and broadcasts the task/worktree records.
7. Sidebar renders the active task and its per-repository worktree children.

Partial setup failures remain recorded so successful worktrees stay usable and failed entries can be retried.

## Working-context selection and navigation

Clicking a task or primary group calls `task:setActive`. Main stores `activeWorkspaceId`/`activeTaskId`. App mirrors that context into `uiStore` so new terminals, files, Git focus, and tabs are stamped with the correct workspace/task.

Clicking a repository/worktree row opens the right Git panel for the exact checkout. Double-clicking requests `pty:openScoped`, and main resolves the correct primary path, task worktree, or effective root before creating the PTY.

## Agent launch and remote-operation approval

```text
Sidebar Claude/Codex action
  → task:setActive
  → agent:spawn(workspaceId, taskId, optional repoId)
  → resolve task effective root or repository worktree
  → create audited PTY with shimmed PATH
  → store live agent session + open terminal tab
```

The shim logs Git/`gh` activity. Gated remote operations become pending approval records. The pending-operation watcher broadcasts them to Mission Control. User approval invokes `agent:approveRemote`, which reruns that exact command once through the audited path and refreshes the pending list.

PTY output uses `push:pty:data`; exit uses `push:pty:exit`. Durable transcript history is stored separately from transient live sessions.

## Git and review flow

Git panel actions send a typed `GitTarget`. Main resolves it to a registered primary checkout or ready task worktree, runs the operation through the Git layer, audits mutations, refreshes status, and broadcasts results.

Review actions open a task-scoped Review tab. `diff:task` compares every ready worktree against its recorded `baseRef`, groups files by repository, and filters generated tooling files. Selecting a file calls `diff:file` for before/after content.

The task-row `Review` action now lives in the ellipsis menu. It still selects the task context before opening the same Review tab; no review behavior moved into the menu component.

## Task ellipsis and direct cleanup

Opening the task ellipsis renders `TaskActionsMenu` inside the shared `OpenInMenu` shell.

1. The menu immediately calls `task:cleanupPlan`.
2. Main reads live Git status for each ready task worktree. Generated agent configuration is excluded from dirty-state calculation.
3. The renderer passes the returned entries to pure `directTaskCleanup`:
   - Gris-created entries become `delete` decisions;
   - externally attached entries become `detach` decisions;
   - counts drive the confirmation explanation and dirty warning.
4. The first destructive click changes the menu action to “Click again” and displays exact consequences. No mutation occurs.
5. The second click invokes `task:cleanup` with explicit decisions and `deleteBranches: false`.
6. Main recomputes the cleanup plan, validates decision IDs, and orders entries deepest-path-first.
7. Attached entries are removed from Gris ADE state only; their directories and Git worktree registrations remain untouched.
8. Created entries are removed through `git worktree remove --force`. The force flag is safe only because live planning plus explicit decisions are the policy gate; generated untracked files would otherwise make clean worktrees appear non-removable.
9. A parent worktree is not deleted while a skipped, detached, or failed nested child remains inside it.
10. Removed worktree records and transient status are cleared. If none remain, the task becomes `cleaned`, an active task context is cleared, and the empty task directory is removed.
11. Git status refresh broadcasts the final state, causing the cleaned task to leave the active sidebar list.

If execution fails, the menu shows the main-process error and allows a new two-step attempt. Task branches are preserved by this shortcut. The full `CleanupDialog` remains available for per-worktree choices and optional branch deletion.

## Workspace removal versus task cleanup

These operations intentionally have different filesystem effects:

- “Remove workspace” only unregisters the workspace from Gris ADE. It never removes repositories or worktrees from disk.
- “Delete worktree(s)” in a task menu removes Gris-created task worktree directories, detaches external ones, and preserves branches.

Both use inline two-click confirmation, but their explanatory copy must keep this distinction explicit.

## Persistence boundaries

Persisted: workspace/repository registration, tasks/worktrees, configuration, active IDs, duplicate resolutions, Open-in targets, and other durable product records.

Re-derived/transient: primary/worktree Git status, live agent sessions, pending remote operations, usage, violations, and recent command/test results. These fields are cleared during both load and persisted snapshot creation so stale operational state cannot survive a restart.
