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

Clicking a task or primary group calls `task:setActive`. Main stores `activeWorkspaceId`/`activeTaskId`. Before paint, App mirrors that context into `uiStore`. The store snapshots the departing context's grid, pane sizes, tab assignments, per-pane active tabs, focus, and maximization, then restores or initializes the destination layout. Primary is a separate context from every task, and identical task IDs in different workspaces remain separate because the workspace ID is part of the key.

App keeps every visited context grid mounted in a stable keyed wrapper. Inactive wrappers are invisible and ignore pointer events, but retain their dimensions; xterm, Monaco, and webview children therefore keep runtime state without resizing PTYs to zero. Overview, review, mission, transcript, diff, and board surfaces render only in the active context.

Clicking a repository/worktree row opens the right Git panel for the exact checkout. Double-clicking requests `pty:openScoped`, and main resolves the correct primary path, task worktree, or effective root before creating the PTY.

Tab-opening helpers derive their destination context from the new tab's own workspace/task fields. If an agent spawn or file-open promise finishes after the user has switched elsewhere, the tab is inserted and activated in its destination layout cache; the currently visible layout is untouched. Returning to the destination reveals the tab in its previously focused pane.

## File explorer and entry creation

Directory rows are loaded lazily through `fs:list`. The response includes entry kind, ignore state, repository ownership, and repository-root identity. The renderer maps entry names to file-type icons while continuing to render repository identity as the existing colored dot.

```text
Select/right-click file, folder, or worktree root
  → resolve target directory (folder itself; file's parent; visible root fallback)
  → choose New File or New Folder
  → inline name input (Enter submits; Escape cancels)
  → fs:create(workspaceId, parentPath, name, kind)
  → main validates a single child name and realpath containment
  → exclusive write (`wx`) or non-recursive mkdir
  → refresh parent listing
  → open new file tab or expand new folder
```

The authorized roots are the registered workspace path and task worktree paths already recorded under that workspace, including attached external worktrees. A symlinked parent resolving outside those roots is rejected. Existing entries are never replaced. Errors return to the inline input without dismissing it, so the user can correct the name.

Right-click menus use the shared `OpenInMenu`: explorer actions (open/expand and create) appear first, followed by Reveal in Finder and configured application launchers. The header New File/New Folder buttons use the same creation state and target policy as the context menu.

## Tab context menu and batch closing

1. Right-clicking a visible tab activates it and opens `TabContextMenu` at the pointer, clipped to the viewport.
2. `tabIdsForCloseAction` resolves Close, Close Others, Close to the Right, Close Saved, Close All Except Agents, or Close All against that pane's visible strip.
3. Bulk actions always exclude dirty editor tabs. Close Saved affects saved editor tabs only; Close All also includes read-only views, browsers, and ordinary terminals.
4. Close All Except Agents additionally excludes terminal tabs whose explicit `agent` metadata identifies Claude or Codex, whether the PTY is running or exited.
5. Closing one dirty editor requires an explicit “Close without Saving” confirmation. The tab close button and `Cmd+W` use the shared discard dialog; the context menu confirms inline.
6. `closeTabs` disposes every selected terminal PTY, removes all selected tabs in one UI-state transaction, selects fallbacks within their original groups, and prunes empty panes.

## Tab drag and split creation

1. Drag start writes the tab ID to the existing Gris drag MIME type and records it in `App` for live feedback.
2. Dropping over another tab or strip retains the existing reorder/move behavior.
3. Dragging over pane content calls `paneDropRegion`, which selects the nearest edge inside a 25% threshold or the center otherwise.
4. A visual overlay previews `split left`, `split right`, `split top`, `split bottom`, or `move here` before the drop.
5. Edge drops call `splitTab`; left/right create row siblings and top/bottom create column siblings. Before/after placement preserves the physical direction requested.
6. Center drops move the tab to an existing pane. Center drops in the source pane are a no-op, and a pane's only tab cannot split beside itself because that would create an empty source.
7. The destination becomes focused and maximization is cleared so the new split is immediately visible.

## Cmd+W routing

```text
macOS Cmd+W
  → BrowserWindow before-input-event
  → exact-shortcut validation + preventDefault
  → push:ui:close-active-tab
  → renderer finds active tab in focused group
  → close immediately, or confirm if editor is dirty
```

This path deliberately bypasses Electron's default window-close accelerator. The red traffic-light control and modified window shortcuts retain their native behavior.

## Agent launch and remote-operation approval

```text
Sidebar Claude/Codex action
  → task:setActive
  → agent:spawn(workspaceId, taskId, optional repoId)
  → resolve task effective root or repository worktree
  → create audited PTY with shimmed PATH
  → store live agent session with its human-readable launch title
  → append the titled durable history start event
  → open terminal tab
```

The shim logs Git/`gh` activity. Gated remote operations become pending approval records. The pending-operation watcher broadcasts them to Mission Control. User approval invokes `agent:approveRemote`, which reruns that exact command once through the audited path and refreshes the pending list.

PTY output uses `push:pty:data`; exit uses `push:pty:exit`. Durable transcript history is stored separately from transient live sessions.

The Agents right-sidebar mode loads durable history through `agent:sessionHistory` and merges it with `AppState.agentSessions`. With a task selected it filters to that task; in Primary it includes every session in the active workspace. Live records determine status, durable records determine transcript availability, and running sessions sort above completed sessions. Every row shows the stored session title; history written by older versions receives an agent/repository or agent/task-root fallback title. Terminal opens the surviving `term:<sessionId>` tab, while Transcript opens the durable read-only transcript and restores the original task context when it is still active.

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
