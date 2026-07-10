# Gris ADE architecture

## Purpose

Gris ADE is a macOS-focused Electron development environment for running AI coding agents across one or more explicitly registered Git repositories. A task can create or attach a coordinated set of worktrees, launch Claude or Codex in a scoped PTY, review changes per repository, and safely clean up the task.

The architecture prioritizes repository-boundary correctness, explicit destructive actions, and a narrow renderer-to-host trust boundary.

## Runtime layers

### Electron main process

`src/main/index.ts` initializes the single application instance, loads persisted state, registers IPC and Git auditing, starts background usage/pending-operation pollers, creates the window, and flushes PTYs/transcripts/state during shutdown.

The main process owns all privileged effects:

- `workspace/`: workspace config, discovery, registration, ownership, and file access.
- `tasks/`: task planning/creation/retry, effective-root computation, task metadata, and cleanup.
- `git/`: command execution, locks, status, diff, worktrees, branches, staging, commit history, and sync.
- `agents/`: agent spawning, session history, approvals, and blocked-operation observation.
- `terminal/`: PTY lifecycle and audited Git/`gh` shims.
- `commands/`: scoped command execution and audit records.
- `usage/`: Claude/Codex usage polling.
- `store.ts`: the authoritative in-memory `AppState`.
- `persistence.ts`: debounced atomic persistence of durable state.

Main-process mutations use `update()`, which broadcasts the complete state to all renderer windows and schedules persistence.

### Preload bridge

`src/preload/index.ts` exposes only `window.gris.invoke` and `window.gris.on` through Electron's context bridge. Invoke channels are restricted by `ALLOWED_INVOKE_PREFIXES`; push subscriptions are restricted to the shared `PUSH` values. The renderer never receives `ipcRenderer`, Node filesystem APIs, or a general command-execution primitive.

The full request/response contract lives in `src/shared/ipc.ts`. This contract is the source of truth for renderer calls and main handlers.

### React renderer

`src/renderer/src/App.tsx` composes the sidebar, tab/pane grid, right-side Files/Git/Agents panel, status bar, task wizard, and global shortcuts.

Renderer state has two sources:

- `store.ts` subscribes to main-process `AppState` broadcasts. Workspace, task, Git, agent, and command data are authoritative here.
- `uiStore.ts` owns ephemeral local UI state: tabs, active pane, splits, panel widths, right-panel mode, and per-workspace Git focus.

Key UI areas are:

- `components/Sidebar.tsx`: workspace, primary checkout, task, and worktree navigation.
- `components/TaskActionsMenu.tsx`: Review, Finder/app launchers, and task worktree removal.
- `components/OpenInMenu.tsx`: shared Finder and configured-app popover shell.
- `components/TabContextMenu.tsx`: pane-local close management, including agent preservation.
- `components/UnsavedTabCloseDialog.tsx`: explicit discard confirmation for close-button and shortcut flows.
- `components/FilePanel.tsx`: context-aware file explorer, row actions, and inline file/folder creation.
- `components/FileEntryIcon.tsx`: compact file-type and open/closed-folder icon presentation; repository hue dots remain a separate identity signal.
- `components/GitPanel.tsx`: source-control operations for one checkout at a time.
- `components/AgentPanel.tsx`: active-context session list merged from live state and durable history.
- `screens/ReviewView.tsx`: task diffs grouped by repository.
- `screens/WorkspaceView.tsx`: repository table, active tasks, and scoped commands.
- `screens/MissionControlView.tsx`: cross-workspace attention and agent status.

### Shared contracts and policy

`src/shared/types.ts` defines serializable application records. `src/shared/ipc.ts` defines typed IPC. Pure policy that must be testable independently can also live in `src/shared`, such as `taskCleanup.ts`.

`directTaskCleanup(entries)` is the policy adapter for the task-row shortcut. It does not touch Git or state. It produces explicit cleanup decisions and counts:

- created worktree → `delete`;
- attached worktree → `detach`;
- dirty-delete count → confirmation copy in the renderer.

## State model

`AppState` contains workspaces, active workspace/task context, registered repositories, task/worktree records, configured Open-in targets, live Git status, command/test outcomes, agent sessions, pending approvals, violations, and usage data.

Durable configuration and records are persisted as JSON under Electron's user-data directory. Writes use a temporary file followed by atomic rename. Git status, agent sessions, approvals, usage, violations, and recent command/test data are transient and re-derived after restart.

The store broadcasts whole-state snapshots. This is intentionally simple for the current application size; features should avoid creating a second authoritative domain store in the renderer.

## Tab and pane interaction architecture

`uiStore.ts` owns the global tab records plus an independent `ContextLayoutState` for every visited workspace/task context. The key is `<workspaceId>::<taskId>` or `<workspaceId>::primary`. Each snapshot owns its recursive `GridNode`, pane sizes, tab-to-pane assignments, active tab per pane, focused pane, and maximized pane. Switching context saves the departing snapshot and restores the destination; a first visit receives one `main` pane. Terminal tabs launched through `agent:spawn` carry explicit `agent: 'claude' | 'codex'` metadata; ordinary terminals do not. This makes “Close All Except Agents” independent of labels, exit status, or the transient agent-session retention window.

`App.tsx` renders every visited context as a stable keyed surface. Only the active surface is visible and interactive; inactive surfaces use `visibility: hidden` rather than unmounting or `display: none`. Terminal, editor, and browser components therefore retain xterm scrollback, unsaved Monaco state, and webview navigation while still receiving real layout dimensions. Non-persistent overview/review/mission/board content renders only for the active context.

The right-click menu resolves actions only against the tabs visible in its strip. `tabInteractions.ts` is the pure policy layer: it selects close candidates, preserves dirty editor tabs during bulk actions, recognizes managed agents, and maps pointer coordinates to pane drop regions. `closeTabs` applies selected closures in one state transaction, disposes terminal PTYs, recalculates active tabs, and prunes empty grid leaves once.

The pane grid's pure structural mutation lives in `gridModel.ts`. Dropping on left/right inserts a row sibling, top/bottom inserts a column sibling, and center moves the tab to an existing group. The existing split toolbar calls the same grid model. A source pane is pruned only if moving the tab leaves it empty within that context. Tab opens carry workspace/task identity, so an asynchronous agent launch that completes after a context switch updates the destination layout rather than the currently rendered one.

Electron's default macOS menu consumes `Cmd+W` before React receives a key event. `windows.ts` intercepts the exact, unmodified shortcut through `before-input-event`, prevents the window-close accelerator, and sends `push:ui:close-active-tab`. The renderer then closes the active tab in the focused group or asks for confirmation when it is a dirty editor. Modified shortcuts and key repeats are not intercepted.

## File explorer architecture

`FilePanel` is rooted at the active task's ready top-level worktrees, or at the workspace root when Primary/workspace mode is selected. Listings remain lazy through `fs:list`; repository roots retain their `repoColor` dot while `fileVisual.ts` classifies exact filenames and extensions for `FileEntryIcon`. Selection is renderer-only and determines where the header New File/New Folder actions operate. A selected directory is the target; a selected file targets its parent; no selection falls back to the first visible root.

Right-clicking any file, directory, or worktree root opens the shared `OpenInMenu` shell at the pointer. Explorer-specific actions precede the existing Finder/configured-app actions. New entries use an inline input inside the target directory; Enter submits and Escape cancels. A successful file creation refreshes the parent and opens an editor tab, while a folder creation refreshes and expands the new directory.

Creation crosses the typed bridge as `fs:create`. The main process accepts exactly one child name, rejects separators/traversal and existing targets, resolves the parent and every authorized root through `realpath`, and allows writes only below the registered workspace root or a worktree recorded on one of its tasks. Files use exclusive `wx` creation and folders use non-recursive `mkdir`, so neither path can overwrite an existing entry. `fs:write` uses the same workspace/worktree scope, including explicitly attached external worktrees.

## Agent session sidebar

`uiStore.rightPanel` selects Files, Git, or Agents. `AgentPanel` follows the current context: a selected task shows only its sessions; Primary shows all sessions for the active workspace. `agentSessionList.ts` merges transient live records with the durable JSONL history by session ID. Live state owns running/exited status, history supplies transcript availability, running sessions sort first, and the rest sort newest-first.

New launches store the spawn label as `AgentSessionRecord.title` and write it into the durable start event. The field remains optional so pre-title history is compatible; the renderer reconstructs the same agent/repository or agent/task-root label for older records. Each row displays that title prominently and exposes terminal and transcript actions when those resources still exist. Opening either action restores the session's active task when that task remains active.

## Workspace and repository topology

A workspace is a filesystem root plus registered repositories. Discovery only produces suggestions; registration explicitly grants operational scope.

For tasks that include the workspace's root repository, the root repository worktree becomes the task's effective root. Other repository worktrees are placed beneath it at their original relative paths. Without a root-repository worktree, task worktrees are siblings under `<workspace>/<worktreesDir>/<task-slug>/`.

Ownership resolution uses the nearest repository root, preventing a parent repository from claiming files inside a nested repository.

## Git and agent safety model

All application Git effects go through `src/main/git/exec.ts` and repository-level locking. Renderer actions identify a `GitTarget` (`workspaceId`, `repoId`, optional `worktreeId`); the main process resolves the real checkout path.

Agent PTYs receive a shimmed `PATH`. The Git/`gh` shims audit commands and gate remote-affecting operations. Explicit user approval reruns a blocked operation through the audited path. An audit bridge also records application-initiated Git mutations.

## Cleanup architecture

There is one worktree mutation engine: `cleanupTask` in `src/main/tasks/tasks.ts`.

1. `cleanupPlan` refreshes each ready worktree's status and excludes generated tooling files from user dirty state.
2. `planCleanup` assigns safe defaults: clean created worktrees delete, dirty created worktrees skip, attached worktrees detach.
3. The caller supplies explicit overrides where the user confirmed a destructive action.
4. `cleanupTask` validates IDs, removes nested paths deepest-first, blocks deletion of a parent containing a surviving child, optionally deletes Gris-created branches, updates records/context, removes an empty task directory, and refreshes Git status.

The full `CleanupDialog` exposes per-worktree choices. The task ellipsis is a shortcut: it shows live consequences, requires two clicks, deletes all created worktrees, detaches all attached worktrees, and preserves branches.

## Testing strategy

- Pure transformations and parsing use fast Vitest unit tests.
- Tab close selection, drop-region calculation, grid insertion order, and shortcut recognition have focused pure tests.
- Context-layout tests cover task-to-task, task-to-primary, cross-workspace isolation, exact restoration, and late async tab routing.
- File-explorer tests cover filename-to-icon classification, toolbar target selection, exclusive entry creation, traversal/symlink escape rejection, and external recorded-worktree writes.
- Agent-session list tests cover task/workspace scoping, live/history precedence, running-first ordering, explicit titles, and legacy title reconstruction.
- Git and worktree behavior uses temporary repositories in `tests/fixtures/makeFixture.ts`.
- Main-process Electron imports are replaced by `tests/stubs/electron.ts` where appropriate.
- Lifecycle tests validate real directory and branch outcomes, including dirty protection, attached worktree survival, nested deletion ordering, and the task-menu shortcut.

The release validation baseline is typecheck, complete Vitest suite, production Electron/Vite build, and whitespace validation.
