# Gris ADE architecture

## Purpose

Gris ADE is a macOS-focused Electron development environment for running AI coding agents across one or more explicitly registered Git repositories. Agents can work directly in the live Primary checkouts or inside a task's coordinated worktrees. Both modes provide scoped PTYs, per-repository review, audited remote operations, durable history, and resume; task mode additionally owns worktree creation and cleanup.

The architecture prioritizes repository-boundary correctness, explicit destructive actions, and a narrow renderer-to-host trust boundary.

## Runtime layers

### Electron main process

`src/main/index.ts` initializes the single application instance, loads persisted state, registers IPC and Git auditing, starts background usage/pending-operation pollers, creates the window, and flushes PTYs/transcripts/state during shutdown.

The main process owns all privileged effects:

- `workspace/`: workspace config, discovery, registration, ownership, and file access.
- `tasks/`: task planning/creation/retry, effective-root computation, delivery readiness, task metadata, and cleanup.
- `git/`: command execution, locks, status, diff, worktrees, branches, staging, commit history, and sync.
- `agents/`: agent spawning, read-only launch checkpoints, relocatable session history, approvals, and blocked-operation observation.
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
- `components/AgentPanel.tsx`: active-context session history with summaries, metadata, details, review, resume, and Primary-to-worktree promotion actions.
- `components/AgentSessionMenu.tsx`: anchored overflow actions for one session row.
- `components/TranscriptTab.tsx`: provider-native read-only conversation with a separately labeled, explicit raw terminal replay.
- `screens/ReviewView.tsx`: context and launch-checkpoint diffs grouped by repository.
- `screens/FinishTaskView.tsx`: multi-repository verification, delivery handoff, containment confirmation, and cleanup entry.
- `screens/WorkspaceView.tsx`: workspace startup-context and future-task worktree-location preferences, repository table, active tasks, scoped commands, and the lower-half signal sections — a hide-when-empty Needs attention section (status errors, pending approvals, dirty/ahead checkouts), Recent activity (command/test outcomes), and Recent agent sessions, all derived from live `AppState` and routing to the git panel, mission control, or Agents panel. While a workspace has zero registered repos, a first-run Detected section replaces the void: discovered repos with explicit per-path registration (plus a register-all shortcut), self-dismissing on first registration.
- `screens/MissionControlView.tsx`: cross-workspace attention and agent status. Its needs-attention model (conflicts, setup/agent/test failures, violations, unpushed, dirty, and status-refresh errors) is shared with the Board header's triage chip, which counts the same items plus pending approvals and routes here. Fleet and the workspace overview render attention through one shared `AttentionRow` grammar (pod marker, kind chip, mono detail, route arrow), with chip tones from a single kind→variant map in `lib/missionControl.ts`.
- `screens/KanbanView.tsx`: the pipeline lens — hybrid columns derived from live state with manual pins that auto-release. Card derivation (verification bound to live heads, AgentScope-based running/needs-input badges, per-repo dirty/unpushed meta) lives in `lib/boardCards.ts`; destructive decisions stay out of cards and in the Finish view.

### Shared contracts and policy

`src/shared/types.ts` defines serializable application records. `src/shared/ipc.ts` defines typed IPC. Pure policy that must be testable independently can also live in `src/shared`, such as `taskCleanup.ts` and `context.ts`.

`directTaskCleanup(entries)` is the policy adapter for the task-row shortcut. It does not touch Git or state. It produces explicit cleanup decisions and counts:

- created worktree → `delete`;
- attached worktree → `detach`;
- dirty-delete count → confirmation copy in the renderer.

## State model

`AppState` contains workspaces, active workspace/task context, registered repositories, task/worktree records, configured Open-in targets, live Git status (plus per-repo refresh errors — a failed status refresh drops the stale entry and records the error rather than presenting endless "loading…"), command/test outcomes, agent sessions, pending approvals, violations, and usage data. Each workspace may persist a startup-context policy (`last` or `primary`) and the last selected active task. Tasks may persist summary-only delivery verification and confirmation records; command output remains transient. The global active task still represents the currently displayed checkout; `lastTaskId` is retained when Primary is selected only to support the explicit context toggle. New managed-agent records carry a discriminated `AgentScope` (`primary` or `task`); the optional legacy `taskId` field is read only for durable history compatibility. New launches also carry checkpoint metadata: the exact launch commit plus hashes for paths already dirty at launch.

Durable configuration and records are persisted as JSON under Electron's user-data directory. `WorkspaceRoot.worktreesRootPath` is the absolute parent used by future tasks; each task records its own absolute `worktreeSetPath`, so changing the workspace preference never redirects an existing task or its cleanup. Legacy state containing a relative `worktreesDir` is migrated to the exact old absolute location without moving files. Writes use a temporary file followed by atomic rename. Git status, agent sessions, approvals, usage, violations, and recent command/test data are transient and re-derived after restart.

The store broadcasts whole-state snapshots. This is intentionally simple for the current application size; features should avoid creating a second authoritative domain store in the renderer.

## Tab and pane interaction architecture

`uiStore.ts` owns the global tab records plus an independent `ContextLayoutState` for every visited workspace/task context. The key is `<workspaceId>::<taskId>` or `<workspaceId>::primary`. Each snapshot owns its recursive `GridNode`, pane sizes, tab-to-pane assignments, active tab per pane, focused pane, and maximized pane. Switching context saves the departing snapshot and restores the destination; a first visit receives one `main` pane. Terminal tabs launched through `agent:spawn` carry explicit catalog-backed `AgentCli` metadata; ordinary terminals do not. This makes “Close All Except Agents” independent of labels, exit status, or the transient agent-session retention window.

`App.tsx` renders every visited context as a stable keyed surface. Only the active surface is visible and interactive; inactive surfaces use `visibility: hidden` rather than unmounting or `display: none`. Terminal, editor, and browser components therefore retain xterm scrollback, unsaved Monaco state, and webview navigation while still receiving real layout dimensions. Non-persistent overview/review/mission/board content renders only for the active context.

The right-click menu resolves actions only against the tabs visible in its strip. `tabInteractions.ts` is the pure policy layer: it selects close candidates, preserves dirty editor tabs during bulk actions, recognizes managed agents, and maps pointer coordinates to pane drop regions. `closeTabs` applies selected closures in one state transaction, disposes terminal PTYs, recalculates active tabs, and prunes empty grid leaves once.

The pane grid's pure structural mutation lives in `gridModel.ts`. Dropping on left/right inserts a row sibling, top/bottom inserts a column sibling, and center moves the tab to an existing group. The existing split toolbar calls the same grid model. A source pane is pruned only if moving the tab leaves it empty within that context. Tab opens carry workspace/task identity, so an asynchronous agent launch that completes after a context switch updates the destination layout rather than the currently rendered one.

Electron's default macOS menu consumes `Cmd+W` before React receives a key event. `windows.ts` intercepts the exact, unmodified shortcut through `before-input-event`, prevents the window-close accelerator, and sends `push:ui:close-active-tab`. The renderer then closes the active tab in the focused group or asks for confirmation when it is a dirty editor. Modified shortcuts and key repeats are not intercepted. The renderer handles exact `Cmd/Ctrl+Shift+P` through the shared shortcut policy and requests `task:togglePrimaryLast`; main validates that the remembered task is still active before changing context.

## File explorer architecture

`FilePanel` is rooted at the active task's ready top-level worktrees, or at the workspace root when Primary/workspace mode is selected. Listings remain lazy through `fs:list`; repository roots retain their `repoColor` dot while `fileVisual.ts` classifies exact filenames and extensions for `FileEntryIcon`. Selection is renderer-only and determines where the header New File/New Folder actions operate. A selected directory is the target; a selected file targets its parent; no selection falls back to the first visible root.

Right-clicking any file, directory, or worktree root opens the shared `OpenInMenu` shell at the pointer. Explorer-specific actions precede the existing Finder/configured-app actions. New entries use an inline input inside the target directory; Enter submits and Escape cancels. Rename uses the same keyboard behavior with the current name prefilled and the filename stem selected. Copy records an ordinary entry in `uiStore.fileClipboard`; Paste targets a selected folder or a selected file's parent and remains available across context, panel, and workspace switches. Focused file-tree rows also route `Cmd+C`/`Cmd+V`, while inputs retain native text clipboard behavior. Delete is separated from ordinary actions and requires a second explicit click; folders are removed recursively. A successful mutation refreshes the parent and reconciles selection, expanded paths, and lazy-listing caches.

Mutations cross the typed bridge as `fs:create`, `fs:rename`, `fs:copy`, and `fs:delete`. The main process accepts exactly one child name, rejects separators/traversal and existing rename targets, resolves source/destination parents and every authorized root through `realpath`, and allows changes only below the registered workspace root or a worktree recorded on one of its tasks. Files use exclusive `wx` creation and folders use non-recursive `mkdir`, so creation cannot overwrite an existing entry. Rename performs an explicit sibling collision check before the host rename; delete uses recursive `rm` only after renderer confirmation.

Copy supports files, symlinks, and recursive ordinary folders, including copies between two registered Gris workspaces/worktrees. It never overwrites: a collision produces `name copy`, then `name copy 2`, with a file extension kept at the end. A realpath check rejects destinations inside the source directory, including symlinked descendant routes, before calling host `cp` with `force: false` and `errorOnExist: true`.

Workspace roots, registered and detected repository roots, task worktree roots, and any parent directory containing one of those protected roots cannot be copied, renamed, or deleted from the file explorer. They remain valid Paste destinations because adding an ordinary child does not invalidate topology. Symlinked parents resolving outside authorized roots are rejected. `fs:write` uses the same workspace/worktree scope, including explicitly attached external worktrees.

Renaming a file or folder remaps every descendant editor tab to its new disk path without changing tab IDs, pane assignments, or dirty flags. Mounted `EditorTab` and Monaco models treat the path update as a rename: the buffer is not reloaded or recreated, and only Monaco language selection follows an extension change. Reopening the renamed file resolves the existing tab by workspace/path, preventing a duplicate caused by its intentionally stable tab ID. Confirmed deletion closes all editor tabs beneath the removed path, including dirty tabs explicitly counted in the confirmation copy.

Markdown code/preview switches retain the current buffer in `EditorTab`. Returning to code seeds the remounted Monaco editor from that buffer, including unsaved or empty content, rather than the original disk snapshot. Switching modes does not reread the file or clear its dirty state.

Editor writes authorize the real parent and final file destination against canonical workspace/worktree roots. In-scope file symlinks remain editable; external and dangling links are rejected. Missing ordinary files use exclusive creation, and existing canonical targets are written without following a final symlink.

Cleanup planning aborts on status errors, including existing directories from failed setup. Detached paths persist on the task as `detachedWorktreePaths`: these are deletion guards only, not authorized operational roots. Cleanup compares canonical paths across the workspace's tasks, protecting containing worktrees across aliases, retries, and restarts until the retained directories are removed externally.

## Agent session sidebar

`uiStore.rightPanel` selects Files, Git, or Agents. Opening Agents gives the panel at least 320 px so its title and action cluster remain usable, while later manual resizing is still honored. `AgentPanel` follows the current context: a selected task shows only its sessions; Primary shows all sessions for the active workspace, with all/Primary/tasks filtering and a context chip on every row. Resumable rows keep a visible resume shortcut whether collapsed or expanded, and the overflow menu exposes the same action with the destination context named in its tooltip. The shared `agentCatalog.ts` is the launch-surface source of truth for Claude, Codex, and Kimi, so the Agents panel, Primary sidebar, task/worktree rows, and command launcher expose the same set at workspace-root and per-repository scopes. `agentSessionList.ts` merges transient live records with the durable JSONL history by session ID. Live state owns process/activity status, history supplies transcript availability and presentation metadata, and sessions sort by attention before recency.

Live records separate PTY process state from turn-level attention. `status` remains `running`/`exited`; optional `activity` is `working`, `needs-input`, or `finished`. New interactive sessions begin at `needs-input`, prompt submission moves them to `working`, provider permission/elicitation events move them to `needs-input`, and provider stop events move them to `finished` while leaving the terminal process alive. Exit always finalizes the activity as `finished`. Timestamped activity mutations reject delayed hook events and all post-exit updates.

Lifecycle capture is injected only into Gris-launched processes and never edits provider-owned global or project configuration. Claude receives a Gris-owned runtime plugin under Electron `userData` through `--plugin-dir`. Codex receives additive session-layer lifecycle hooks through CLI config overrides plus a one-invocation hook trust bypass. Both call the generated `gris-agent-status` PATH shim, which validates the activity and appends one JSONL event to an isolated per-launch file. When hook input includes a safe native `session_id`, the same event binds the PTY to that provider conversation; identity changes caused by an in-place conversation reset replace the previous binding and append a durable identity event immediately rather than waiting for PTY exit. `activity.ts` watches that file and applies events to the matching live record. Kimi launches with `--auto` inside the same audited, checkpointed PTY but has no native Gris lifecycle hook; the PTY input callback provides its conservative `working` fallback when Enter submits input. Without an authoritative provider hook, Gris does not guess that a quiet process has finished.

New launches store their `AgentScope` and spawn label in the durable start event. Primary repository labels include `Primary`; task labels retain the task/worktree language. The title field remains optional so pre-title history is compatible, and a legacy `taskId` is normalized to task scope when reading old records. `agent:spawn` also accepts an optional validated provider session ID for context-aware resume. Claude receives `--resume <id>`, Codex receives `resume <id>`, and Kimi receives `--session <id>` after the normal scoped safety/activity arguments; the resumed launch returns to its original Primary checkout or active task worktree as a distinct Gris PTY record while retaining the provider conversation identity. Automatic provider-native ID discovery and structured conversation parsing remain Claude/Codex-only; Kimi retains the provider-independent raw terminal history until a native adapter is available.

`claudeSession.ts` is the provider-native adapter for Claude Code. It locates `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`, parses only user/assistant text plus `ai-title`, ignores tool results and sidechains, and caches documents by file size/mtime. Exited sessions use Claude's resume ID from the ANSI tail when available. Running/legacy sessions may match by launch CWD and nearest timestamp, but Gris accepts that weaker match only when normalized provider conversation text is also present in the PTY capture; simultaneous empty launches therefore cannot claim another session's conversation. New starts persist their launch CWD, and exit events persist matched provider ID, title, message count, transcript availability, and preview. Legacy records derive CWD from their still-registered task/worktree topology.

`codexSession.ts` is the equivalent native adapter for Codex. It opens the newest `~/.codex/state_<n>.sqlite` database read-only, uses the `threads` row as the authoritative session ID, CWD, start time, rollout path, fallback `title`, and optional explicit `name`, then parses canonical conversational `event_msg` records from that rollout JSONL: legacy `user_message`/`agent_message` payloads and Codex 0.148+ `item_completed` `UserMessage`/`AgentMessage` items. It deliberately ignores duplicated `response_item` messages, token events, reasoning, tools, and terminal redraws. Exact persisted or hook-reported provider IDs are authoritative. Legacy CWD/time recovery considers every nearby same-CWD thread, requires provider conversation text in the captured PTY, and chooses the newest proven match so a later conversation created by an in-place reset replaces an initial throwaway thread without allowing parallel launches to claim one another. Rollout documents are cached by file size/mtime; resolved metadata is persisted into Gris history when the session exits.

Codex CLI commonly stores the literal first user message in `threads.title`. Gris marks that value as a prompt fallback when it matches the first structured user message. `sessionTitle.ts` preserves an explicit Codex `name` or a genuinely provider-generated title; otherwise it requests a concise semantic title through an isolated `codex exec --ephemeral` run. The metadata run uses low reasoning, a temporary non-project CWD, ignores user configuration, does not bypass approvals, has read-only sandboxing, receives only the first Codex user prompt (capped at 6,000 characters), and bounds accepted output to eight words and 60 characters. This is a separate Codex model request and consumes the user's normal Codex usage. Successful results and short failure cooldowns are cached per provider session. If Codex is missing, unauthenticated, times out, or returns unusable output, the prompt-derived native title remains the fallback. Claude prompts are never sent through this Codex-only path; Claude's native `ai-title` remains authoritative.

`transcriptSummary.ts` remains the provider-independent fallback for compact session previews: it strips ANSI control sequences from the last 32 KiB of recorded PTY output, models carriage-return redraws, rejects terminal chrome/metadata, and returns a bounded best-effort preview. Provider-correlation reads are separate: they sample at most 512 KiB from each edge of the recording, so early conversation proof remains available after a long-running TUI reaches the 10 MiB durable transcript cap. Exit events also persist the raw output-line count; older history falls back to transcript size. Full-width divided rows prefer explicit, provider-generated, or Gris-generated structured titles in that order, followed by prompt/task/mechanical fallbacks, plus latest assistant previews and message counts. Title provenance is persisted with the append-only history metadata so older prompt-derived Codex records can be refreshed under the current policy. `TranscriptTab` always opens provider-native user/assistant messages as the conversation view. It never substitutes raw PTY output when provider matching is unavailable; that state explains the mismatch and requires an explicit `Terminal replay` action. Raw replay removes the final alternate-screen restore sequence so full-screen agent TUIs do not end on a blank primary buffer.

The Agents panel follows the Orca accordion model. Its fixed workspace header uses two rows: the workspace title and Files/Git/Agents switch remain on top, while refresh and the scoped session count sit directly beneath them. The Files panel follows the same hierarchy, placing create-file, create-folder, and refresh actions beneath its title/navigation row. Collapsed agent rows show the provider title, a two-line latest response, provider/activity/age metadata, and an explicit `Working`, `Needs input`, `Finished`, `Failed`, or `Interrupted` state. Expanding a row fetches `agent:sessionTranscript` and renders only the latest three provider-native user/assistant messages inside `Latest turns`. The footer exposes `Resume in Worktree` and `View Log`; the latter always means raw terminal replay and never masquerades as conversation. Sessions still sort by attention before recency, and the shared switch shows an amber count for scoped sessions needing input. Motion is supplementary and uses reduced-motion-aware utilities; state never depends on color alone.

## Workspace and repository topology

A workspace is a filesystem root plus registered repositories. Discovery only produces suggestions; registration explicitly grants operational scope.

New workspaces without an explicit `.worktree-manager.json` location default to a namespaced sibling: `<workspace-parent>/worktrees/<workspace-name>/`. Relative configured values resolve from the original workspace; absolute values remain absolute. The main process canonicalizes user-selected roots, requires a writable existing ancestor, and rejects filesystem-root, repository, existing-worktree, and symlink-resolved overlaps. A custom root inside the workspace remains supported for compatibility, but a containing root repository must ignore it. External roots require no repository ignore mutation.

Each task is allocated `<worktreesRootPath>/<task-slug>/` and persists that directory. For tasks that include the workspace's root repository, the root repository worktree becomes the task's effective root and other repository worktrees are placed beneath it at their original relative paths. Without a root-repository worktree, task worktrees are siblings inside the recorded task directory. Changing `worktreesRootPath` affects future tasks only.

Ownership resolution uses the nearest repository root, preventing a parent repository from claiming files inside a nested repository.

## Git and agent safety model

All application Git effects go through `src/main/git/exec.ts` and repository-level locking. Renderer actions identify a `GitTarget` (`workspaceId`, `repoId`, optional `worktreeId`); the main process resolves the real checkout path. The shared context-review projection derives Primary targets only from registered repositories and task targets only from ready recorded worktrees.

Before a managed PTY starts, `agents/checkpoint.ts` captures each relevant checkout's `HEAD` and the working-copy content of paths that already differ from it. Capture runs only read-only Git and filesystem operations. Snapshot payloads live outside the append-only history index under `userData/sessions/checkpoints`; history stores serializable hashes and target metadata. Agent-specific review compares the current authorized checkout with that launch baseline, so unchanged pre-existing dirt disappears while later committed and uncommitted work remains visible. Individual payloads over 2 MB and aggregate payloads over 20 MB retain hashes for change detection but render as unavailable/binary diffs. Checkpoint payloads follow session-history retention.

`tasks/promotePrimary.ts` owns the Primary-to-worktree transaction. A live preflight requires an exited, checkpointed Primary session with a provider identity; every checkpoint checkout must be clean, attached to a local non-detached branch, and able to return to its configured local base. Repositories with no post-launch work already on base remain out of scope; post-launch commits made directly on base are blocked until the user creates a working branch. Execution revalidates status under repository locks, switches Primary checkouts to base, and checks out the existing working branches into the normal derived task paths. Nested root-repository topology is preserved. If setup fails before task/session state is committed, created worktrees are removed deepest-first and switched Primary branches are restored. The completed task remaps checkpoint targets and appends a relocation event to durable history, preserving the provider session ID for resume in the new worktree.

`tasks/delivery.ts` owns the non-mutating Finish Task readiness projection. It resolves only recorded task worktrees, reads live status and configured base refs, counts committed divergence, forecasts conflicts with `git merge-tree`, and checks whether each base contains the exact task head. Running managed task agents block verification, confirmation, and Finish-center cleanup. Verification runs each repository's configured test then build command, retains their combined output in transient command state, and persists only outcomes bound to the pre-run head SHA. A commit created during or after verification makes the record stale. Gris never merges, commits, stashes, resets, pushes, or deletes during delivery planning or verification. Source Control and a GitHub compare URL are explicit handoffs; confirmation succeeds only after every repository's configured base contains its verified head. Cleanup remains a separate per-worktree confirmation.

Agent PTYs receive a shimmed `PATH`. The Git/`gh` shims audit commands and gate remote-affecting operations. Task audit paths retain their historical task IDs; Primary audit and shim state is isolated per workspace. Explicit user approval reruns a blocked operation once through the same context's audited path after revalidating that its CWD is an allowed Primary root or task root/worktree. An audit bridge also records application-initiated Git mutations.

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
- Primary-mode tests cover managed workspace/repository launches, context-aware resume/history, isolated audit approvals, Mission Control routing, multi-repository review, launch-checkpoint subtraction, clean branch promotion, dirty/base-branch blockers, and coordinated nested-worktree promotion against real Git fixtures.
- Finish Task tests cover dirty and failed-check blockers, stale head-bound verification, merge conflict forecasting, GitHub handoff generation, exact base containment, and coordinated multi-repository confirmation against real Git fixtures.
- File-explorer tests cover filename-to-icon classification, toolbar/paste target selection, clipboard shortcut routing, exclusive entry creation, recursive file/folder copy, collision suffixes, cross-workspace paste, descendant-loop rejection, rename collisions/content preservation, recursive delete, protected roots, traversal/symlink escape rejection, external recorded-worktree writes, clipboard lifecycle, and open-editor path reconciliation.
- Agent-session tests cover task/workspace scoping, live/history precedence, attention ordering, stale/post-exit lifecycle rejection, exact provider-ID capture through the real generated hook shim, durable identity updates, provider hook configuration, explicit/provider/generated/prompt title priority and sanitization, message-count activity, Claude JSONL parsing, Codex SQLite/rollout parsing, exact-ID and guarded multi-candidate time/CWD matching, bounded transcript-edge recovery, structured IPC reads, and alternate-screen replay fallback. Codex fixtures use a real temporary SQLite database rather than a mocked query layer.
- Git and worktree behavior uses temporary repositories in `tests/fixtures/makeFixture.ts`.
- Main-process Electron imports are replaced by `tests/stubs/electron.ts` where appropriate.
- Lifecycle tests validate real directory and branch outcomes, including external-root creation, legacy in-workspace exclusion, location changes that preserve older task cleanup, dirty protection, attached worktree survival, nested deletion ordering, and the task-menu shortcut.

The release validation baseline is typecheck, complete Vitest suite, production Electron/Vite build, and whitespace validation.
