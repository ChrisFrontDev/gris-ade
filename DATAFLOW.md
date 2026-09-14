# Gris ADE data flows

This document describes the authoritative path for user actions and background updates. The renderer requests effects; the Electron main process validates, executes, mutates `AppState`, and broadcasts the result.

## Application startup and state propagation

1. `src/main/index.ts` waits for Electron readiness and loads the persisted JSON snapshot.
2. `persistence.loadPersistedState` merges durable data with `INITIAL_APP_STATE`, clears transient Git, agent, command, violation, approval, and usage fields, then applies the active workspace's startup preference. `primary` clears the restored task; `last` (and legacy records without a preference) restores it only if that task is still active.
3. Main registers typed IPC handlers, auditing, background watchers, usage polling, and the main window.
4. Main kicks off a cold-start `refreshGitStatus` across every persisted workspace. Each repo/worktree broadcasts as its status lands (progressive, not batched); a failed refresh drops any stale entry and records `gitStatusErrors[id]` so surfaces show an explicit error instead of perpetual "loading…". Mission Control still re-refreshes on a 10 s interval while visible.
5. Renderer `store.ts` requests the initial state and subscribes to `push:state`.
6. Every main-process `update()` broadcasts a complete snapshot and schedules an atomic persisted write.
7. Renderer components re-render from the pushed snapshot; `uiStore` remains local and ephemeral.

## Workspace registration and refresh

```text
Add workspace UI
  → workspace:pickAndAdd / workspace:add
  → registry.addWorkspace
  → resolve explicit worktrees_dir, or default to <workspace-parent>/worktrees/<workspace-name>
  → discover Git repositories
  → store WorkspaceRoot and activate it
  → push:state
  → Sidebar/WorkspaceView render discoveries
```

Discovery does not authorize repository operations. `repo:register` validates the path is a Git repository, records role/base branch/remote/profile metadata, refreshes status, and moves the repository from detected to registered.

`workspace:refresh` reruns discovery, preserves duplicate resolutions, refreshes registered primary and active-worktree Git status, then broadcasts the new snapshot.

Changing the future-task location calls `workspace:chooseWorktreesRoot` or `workspace:useRecommendedWorktreesRoot`. Main resolves symlinks through the nearest existing ancestor, verifies writability, rejects protected repository/worktree overlaps, and persists the absolute `worktreesRootPath`. Existing tasks and `WorktreeRecord.path` values are unchanged.

## Task creation and effective root

1. Task Wizard calls `task:plan` with the task slug and selected repository IDs.
2. Main validates the configured root, checks branch/path collisions, conditionally checks exclusion for an in-workspace root, and identifies attachable existing worktrees. External roots do not require an ignore rule.
3. After confirmation, `task:create` persists the task's absolute `worktreeSetPath` and creates or attaches each repository worktree.
4. Created worktrees use a new or selected existing branch. Attached worktrees point at externally managed paths and are marked `origin: attached`.
5. If the root repository is in scope, its ready worktree becomes `effectiveRootPath`; child repository worktrees preserve their workspace-relative paths beneath it.
6. Main refreshes Git status and broadcasts the task/worktree records.
7. Sidebar renders the active task and its per-repository worktree children.

Partial setup failures remain recorded so successful worktrees stay usable and failed entries can be retried.

## Working-context selection and navigation

Clicking a task or primary group calls `task:setActive`. Main stores `activeWorkspaceId`/`activeTaskId`. Before paint, App mirrors that context into `uiStore`. The store snapshots the departing context's grid, pane sizes, tab assignments, per-pane active tabs, focus, and maximization, then restores or initializes the destination layout. Primary is a separate context from every task, and identical task IDs in different workspaces remain separate because the workspace ID is part of the key.

Selecting a task also records that workspace's `lastTaskId`; selecting Primary intentionally leaves it intact. `Cmd/Ctrl+Shift+P` calls `task:togglePrimaryLast`: an active task moves to Primary, while Primary returns to the remembered task only when it remains active. Task creation and Primary-to-worktree promotion also seed `lastTaskId`; cleanup clears it when the remembered task becomes cleaned. Workspace settings persist `last context` or `Primary` through `workspace:setStartupContext` without changing the current context immediately. The worktree-root preference likewise changes only future task allocation; existing contexts stay bound to recorded paths.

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

Copy/Paste uses a renderer-owned reference clipboard rather than the macOS/Finder clipboard:

```text
Copy ordinary file/folder (menu or focused-panel Cmd+C)
  → store source workspace/path/name/kind in uiStore.fileClipboard
  → clipboard indicator remains visible across panel/context switches

Paste (menu or focused-panel Cmd+V)
  → resolve destination (selected folder; selected file's parent; visible root fallback)
  → fs:copy(source workspace/path, destination workspace/parent)
  → authorize and realpath-check both sides
  → reject protected source or destination inside source folder
  → choose original name, `copy`, `copy 2`, ... without overwriting
  → recursive host copy + refresh destination + select copied entry
```

Text inputs and editable content keep native clipboard shortcuts. Repeated Paste keeps the source in the internal clipboard, enabling deliberate multiple copies. Renaming a copied source remaps the clipboard path; deleting it clears the clipboard. A stale or externally removed source returns an inline explorer error without mutating the destination.

Rename and delete extend that same flow:

```text
Rename ordinary file/folder
  → inline prefilled name (Enter submits; Escape cancels)
  → fs:rename validates parent containment + protected roots + sibling collision
  → host rename
  → remap selected/expanded/cached tree paths
  → remap matching editor paths without recreating Monaco buffers
  → refresh parent listing

Delete ordinary file/folder
  → first click counts matching open and dirty editor tabs
  → show exact permanent/recursive consequence
  → second click invokes fs:delete
  → main revalidates containment and protected roots
  → recursive remove for folders
  → close confirmed editor tabs + prune tree cache + refresh parent
```

Workspace, repository, detected-project, and worktree roots are never copy/rename/delete sources in this flow. A directory containing one of those roots is protected as well, preventing an apparently ordinary parent-folder action from duplicating or invalidating registered topology. Rename refuses to replace an existing sibling. Dirty editor buffers remain mounted across rename; deletion closes them only after the warning and second click.

## Tab context menu and batch closing

1. Right-clicking a visible tab activates it and opens `TabContextMenu` at the pointer, clipped to the viewport.
2. `tabIdsForCloseAction` resolves Close, Close Others, Close to the Right, Close Saved, Close All Except Agents, or Close All against that pane's visible strip.
3. Bulk actions always exclude dirty editor tabs. Close Saved affects saved editor tabs only; Close All also includes read-only views, browsers, and ordinary terminals.
4. Close All Except Agents additionally excludes terminal tabs whose explicit `agent` metadata identifies any managed catalog agent (Claude, Codex, or Kimi), whether the PTY is running or exited.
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
Sidebar, Agents panel, task/worktree row, or command-launcher catalog action
  → task:setActive when entering a task context
  → agent:spawn(workspaceId, AgentScope, optional repoId)
  → resolve the Primary workspace/repository checkout or task effective root/worktree
  → capture each launch target's HEAD plus pre-existing dirty-file snapshots
  → create an isolated activity event file + provider lifecycle hooks
  → create audited PTY with shimmed PATH and activity routing env
  → store live agent session as process=running, activity=needs-input
  → append the titled durable history start event
  → open terminal tab
```

The shim logs Git/`gh` activity to a workspace-and-scope-specific audit stream. Gated remote operations become pending approval records carrying the same `AgentScope`. The pending-operation watcher scans Primary and active task streams and broadcasts the results to Mission Control. User approval invokes `agent:approveRemote`, which verifies that the command CWD still belongs to the selected Primary checkout or task worktree, reruns that exact command once through the audited path, and refreshes the pending list.

PTY output uses `push:pty:data`; exit uses `push:pty:exit`. Durable transcript history is stored separately from transient live sessions. While output is buffered, main counts newline-delimited output; the exit history event persists that count before the buffer is discarded.

Turn-level attention follows a provider-neutral lifecycle:

```text
new interactive session
  → needs-input

terminal Enter or provider UserPromptSubmit
  → working

provider PermissionRequest / elicitation / agent-needs-input notification
  → needs-input

provider Stop / StopFailure
  → finished (PTY may remain open for another turn)

PTY exit
  → process exited + activity finished
```

Claude loads these hooks from a Gris-owned session plugin passed with `--plugin-dir`; Codex receives additive per-invocation hook config. Neither path modifies user or repository provider configuration. Hooks call `gris-agent-status`, which accepts only the three activity values and appends a timestamped JSONL event to the session's private event file. The shim also extracts a safe native `session_id` from provider hook input when present. Main watches that file, ignores malformed, delayed, and post-exit activity events, updates the live PTY-to-provider binding, and appends identity changes to durable history immediately so a crash cannot erase the exact match. An in-place provider conversation reset may therefore replace the prior binding while retaining the Gris PTY record. Kimi launches with `--auto` through the same scoped PTY and audited PATH, but currently has no provider lifecycle hook. If hooks are unavailable, terminal input still moves the session to `working`; Gris conservatively leaves it there until another authoritative event or process exit rather than interpreting silence.

Claude launches also persist the resolved launch CWD. On history refresh or exit, main attempts provider-native enrichment:

```text
Gris agent session + raw PTY tail
  → extract exact `claude --resume <session-id>` when present
  → otherwise locate nearest Claude JSONL by launch CWD/time
  → for time-only matches, require provider message text in this PTY capture
  → parse ai-title + user/assistant text messages
  → expose/persist provider ID, title, message count, latest preview
```

Codex follows the same presentation contract with its own native sources:

```text
Gris Codex session + launch CWD/time + bounded raw PTY evidence
  → open newest ~/.codex/state_<n>.sqlite read-only
  → resolve the exact hook/persisted thread ID when available
  → otherwise inspect every nearby thread with the same CWD/start window
  → require rollout conversation text in a bounded first/last-edge sample of this PTY capture
  → choose the newest proven match, including a later thread created by an in-place reset
  → read optional explicit name + fallback title + rollout_path from the threads row
  → parse legacy event_msg user_message/agent_message records and 0.148+ item_completed UserMessage/AgentMessage records from rollout JSONL
  → keep explicit/provider-generated titles unchanged
  → if the native title equals the first prompt, request a concise title through isolated codex exec --ephemeral
  → cache the generated title, or retain the prompt title when generation is unavailable
  → expose/persist provider ID, title + provenance, message count, latest assistant preview
```

Codex `response_item`, reasoning, token, tool, and TUI redraw records never become chat messages. SQLite remains provider-owned and read-only; Gris stores only the resolved presentation metadata in its append-only session history on exit. The Codex title request is a separate model invocation that consumes normal Codex usage. It runs from the host temp directory with read-only sandboxing, no approval bypass, no user config, no durable thread, and only a capped copy of the first Codex user message; it never receives AGENTS/system context or another provider's prompt. Failure is non-blocking for session correctness and retains the existing prompt-derived label. Kimi sessions retain raw terminal history and can accept a validated known session ID through `--session`; Gris does not manufacture structured Kimi chat messages or guess a provider ID from terminal output.

The Agents right-sidebar mode loads durable history through `agent:sessionHistory` and merges it with `AppState.agentSessions`. Claude and Codex structured metadata win over terminal heuristics; raw ANSI preview, output-line count, and byte size remain fallbacks. Exact provider identity comes from resume metadata or lifecycle hooks; legacy recovery stays guarded by conversation-text correlation and samples at most 512 KiB from each transcript edge so long-running capped recordings retain early proof. With a task selected the renderer filters to that task; in Primary it includes every session in the active workspace. Live records determine process/activity state, durable records determine transcript availability and presentation metadata, and sessions sort by attention (`needs-input`, `working`, `recent`) before recency. While any scoped session process is running, the panel silently refreshes provider metadata every five seconds so a newly generated title/message appears without reopening the panel.

Every row favors an explicit provider name, a provider- or Gris-generated semantic title, the prompt fallback, an explicit launch title, and finally the task title over a mechanical agent/repository label. Context chips distinguish `Primary · repository` from `Task · task-name`, and Primary offers all/Primary/tasks filters while preserving its workspace-wide view. Collapsed rows show the latest response plus provider, message/output count, age, and explicit lifecycle state. Resumable rows show a direct resume shortcut even while collapsed, and `Resume conversation` is also the first overflow action. Expanding a row calls `agent:sessionTranscript`, takes only the last three matched provider messages, and renders them as `Latest turns`; raw PTY content is never eligible for those cards. `View Log` explicitly opens terminal replay. Resume either focuses the surviving live terminal or calls `agent:spawn` with the validated provider session ID, original provider, stored scope, and repository target. Main converts that ID to Claude `--resume` or Codex `resume` arguments, resolves Primary sessions back to their original registered checkout and task sessions back to their worktree, creates a new managed PTY, and records the resumed provider identity in the new session. Missing provider IDs, inactive tasks, missing worktrees, and unsafe IDs disable or reject resume rather than guessing. Legacy history records containing only `taskId` normalize to task scope; older records without either field normalize to Primary. Overflow retains resume, live terminal, full conversation, terminal replay, review, move, and reveal actions. Context-changing actions restore the original Primary or task context. The fixed workspace header keeps the title and Files/Git/Agents switch in its first row, with contextual actions in a second row before scrollable content: launch, refresh, and scoped session controls for Agents, and create-file/create-folder/refresh for Files. The switch shows a scoped amber count while any live session needs input. Opening Agents widens a narrower panel to 320 px once, but user resizing remains authoritative afterward.

For checkpointed sessions, `Review this agent's changes` restores the stored context and opens a session-specific Review tab. `diff:agent` re-resolves every recorded `GitTarget`, compares the current checkout with its launch commit plus dirty-file snapshots, and removes files whose content is unchanged from launch. `diff:agentFile` returns the launch-time and current contents. Each resumed launch receives a new checkpoint, so its review is scoped to that managed run. Legacy sessions without checkpoint metadata keep history, transcript, and resume support but disable agent-specific review.

Completed checkpointed Primary sessions with a provider-native ID expose `Move to worktree`. The confirmation dialog calls `agent:moveToWorktreePlan` for fresh status, branch, base, worktree-root safety/exclusion, collision, and checkout checks. Dirty, running, detached, legacy, already-task-scoped, base-branch-work, and unavailable-identity cases are informational blockers; Gris never commits, stashes, resets, or deletes to make them eligible.

On confirmation, `agent:moveToWorktree` revalidates each checkout under its repository lock, switches Primary from the working branch to the configured base, creates existing-branch worktrees in the standard task topology, and records a ready task. Any pre-commit setup failure removes created worktrees deepest-first and switches Primary back to its original branches. Success appends a durable session-relocation event, remaps launch-checkpoint targets to the new worktrees, retains the provider session ID, selects the task context, and makes later resume/review actions operate there.

## Git and review flow

Git panel actions send a typed `GitTarget`. Main resolves it to a registered Primary checkout or ready task worktree, runs the operation through the Git layer, audits mutations, refreshes status, and broadcasts results. Primary surfaces also show an informational `PRIMARY · LIVE CHECKOUT` indicator with aggregate dirty, ahead, and conflict counts; it does not gate agent launch.

Review actions open a context-scoped Review tab. `diff:context` compares every authorized checkout in that context, groups files by repository, and filters generated tooling files. Task worktrees use their recorded `baseRef`; Primary repositories use their configured `baseBranch`. Both paths include committed branch changes plus staged, unstaged, deleted, renamed, and untracked files. Selecting a file calls `diff:file` with the resolved `GitTarget`. The per-repository base picker remains persistent for task worktrees and view-only for Primary so review never mutates workspace configuration or Git state.

The task-row `Review` action lives in the ellipsis menu and selects the task context before opening the shared Review tab. Primary exposes Review from its row and Mission Control. Mission Control includes direct-checkout dirty, conflict, and unpushed-commit alerts alongside approvals and agent activity; activating a direct alert selects Primary, while task alerts restore their task context.

## Finish Task delivery flow

Opening `Finish task…` creates a task-scoped center tab and calls `task:finishPlan`. Main resolves only the task's recorded worktrees and returns a fresh repository-by-repository projection: setup and dirty state, conflicts, task/base commits, unpublished work, configured checks, GitHub compare handoff, merge forecast, and whether the base contains the task head. Planning changes no refs or working-copy files.

`Run test + build` invokes `task:verifyDelivery`. Running managed task agents and dirty, detached, conflicted, failed-setup, unavailable-base, or forecast-conflict repositories block the run. Main executes each configured command in its task worktree through the scoped audited runner, records pass/fail/skip summaries, and binds them to exact head SHAs. Full output remains in transient command state. Any later task commit makes verification stale.

The center never merges or pushes. Source Control handles explicit Git operations, and GitHub repositories may open a compare page for PR creation. After delivery, refresh/fetch updates the configured local base. `task:confirmDelivery` re-plans and succeeds only when every repository's base contains its verified task head. It persists the confirmed heads and moves a quiet task to Done on the derived board while those heads still match the live task checkouts. Cleanup appears as a separate action and retains the existing per-worktree decisions, dirty protection, and optional branch deletion.

## Task ellipsis and direct cleanup

Opening the task ellipsis renders `TaskActionsMenu` inside the shared `OpenInMenu` shell.

1. The menu immediately calls `task:cleanupPlan`.
2. Main reads live Git status for each ready task worktree and every existing failed/pending worktree directory. Any status failure rejects planning and cleanup before deletion; the renderer displays the error and blocks submission. Generated agent configuration is excluded from dirty-state calculation.
3. The renderer passes the returned entries to pure `directTaskCleanup`:
   - Gris-created entries become `delete` decisions;
   - externally attached entries become `detach` decisions;
   - counts drive the confirmation explanation and dirty warning.
4. The first destructive click changes the menu action to “Click again” and displays exact consequences. No mutation occurs.
5. The second click invokes `task:cleanup` with explicit decisions and `deleteBranches: false`.
6. Main recomputes the cleanup plan, validates decision IDs, and orders entries deepest-path-first.
7. Detached entries are removed from the operational worktree list only; their directories and Git worktree registrations remain untouched. Their paths persist as cleanup guards on the task, so later attempts and restarts cannot remove a containing worktree while those directories exist.
8. Created entries are removed through `git worktree remove --force`. The force flag is safe only because live planning plus explicit decisions are the policy gate; generated untracked files would otherwise make clean worktrees appear non-removable.
9. A parent worktree is not deleted while a skipped, detached, or failed nested child remains inside it.
10. Removed worktree records and transient status are cleared. If none remain, the task becomes `cleaned`, an active task context is cleared, and only that task's recorded empty `worktreeSetPath` is removed. The workspace's current future-task preference is not consulted.
11. Git status refresh broadcasts the final state, causing the cleaned task to leave the active sidebar list.

If execution fails, the menu shows the main-process error and allows a new two-step attempt. Task branches are preserved by this shortcut. The full `CleanupDialog` remains available for per-worktree choices and optional branch deletion.

## Workspace removal versus task cleanup

These operations intentionally have different filesystem effects:

- “Remove workspace” only unregisters the workspace from Gris ADE. It never removes repositories or worktrees from disk.
- “Delete worktree(s)” in a task menu removes Gris-created task worktree directories, detaches external ones, and preserves branches.

Both use inline two-click confirmation, but their explanatory copy must keep this distinction explicit.

## Persistence boundaries

Persisted: workspace/repository registration, absolute future-task `worktreesRootPath`, per-task `worktreeSetPath`, tasks/worktrees, summary-only task delivery checks and confirmed heads, configuration, active IDs, duplicate resolutions, Open-in targets, and other durable product records. Legacy relative roots are normalized during load without relocating worktrees.

Re-derived/transient: primary/worktree Git status and per-repo status-refresh errors, live agent sessions, pending remote operations, usage, violations, and recent command/test results. These fields are cleared during both load and persisted snapshot creation so stale operational state cannot survive a restart.
