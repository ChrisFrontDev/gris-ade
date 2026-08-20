# Gris ADE contributor guide

This file is the repository-level operating guide for human and AI contributors. Gris ADE is an Electron application that manages real Git repositories and worktrees, so filesystem and Git mutations must be treated as product-critical operations.

## Before changing code

1. Read `ARCHITECTURE.md` and `DATAFLOW.md` for the affected flow.
2. Inspect `git status --short` and preserve unrelated user changes.
3. Plan non-trivial work before editing. Prefer small, reviewable diffs.
4. Do not run remote-affecting Git operations (`push`, `pull`, remote branch changes, or PR creation) unless the user explicitly asks.
5. Never use destructive recovery commands such as `git reset --hard` or overwrite an existing checkout.

## Required validation

Run all of these after behavior changes:

```sh
npm run typecheck
npm test
npm run build
git diff --check
```

Add or update tests for every behavior change. Git/worktree behavior must be exercised against the real temporary Git fixtures in `tests/fixtures`; mocking Git is not sufficient for critical cleanup, branch, status, or ownership flows. Critical paths should cover success and safety/failure behavior.

Keep `ARCHITECTURE.md`, `DATAFLOW.md`, or a focused feature document synchronized with behavior changes. Documentation is part of completion, not a follow-up.

## Architecture boundaries

- `src/main/` is trusted Electron main-process code. It owns the filesystem, Git, PTYs, persistence, and authoritative `AppState` mutations.
- `src/preload/` exposes the typed, allowlisted `window.gris` bridge. Do not expose raw Electron APIs to the renderer.
- `src/renderer/` is React UI and ephemeral layout/tab state. It requests mutations over typed IPC; it must not perform filesystem or Git operations directly.
- `src/shared/` contains serializable contracts and pure policy helpers usable by more than one process.
- `tests/` mirrors the main domains. Prefer pure unit tests for policy tables and real-Git integration tests for mutation paths.

When adding an IPC action, update the shared `Actions` contract, register the main-process handler, keep the preload prefix allowlist narrow, and verify request/response types remain serializable.

## Worktree safety invariants

- Only explicitly registered repositories are in operational scope.
- New worktree paths are derived from the workspace's absolute `worktreesRootPath`, never recursively from a task worktree. Every task persists its own `worktreeSetPath`, so later setting changes cannot redirect cleanup.
- If the workspace root repository is included, its task worktree is the effective root and nested repository worktrees retain their original relative topology.
- The recommended worktree root is a workspace-namespaced sibling outside the original project. A legacy/custom root inside the workspace is allowed only when the containing root repository ignores it.
- Changing the workspace worktree root applies only to future tasks. Existing worktrees are never relocated implicitly.
- Dirty created worktrees are never removed through default cleanup. Deletion requires an explicit user decision.
- Externally attached worktrees are detached by default; their directories remain on disk.
- Nested worktrees are removed deepest-first, and a parent cannot be removed while a nested survivor remains.
- Branch deletion is independent of worktree deletion and must be explicitly requested.
- Cleanup must refresh Git status and clear an active task context after the task becomes cleaned.

The task-row shortcut follows these same rules: `directTaskCleanup` maps Gris-created worktrees to `delete` and externally attached worktrees to `detach`, while `cleanupTask` remains the single mutation path.

## Renderer conventions

- Preserve the compact, utilitarian sidebar language and existing design tokens in `main.css`/Tailwind classes.
- Context menus may group secondary actions, but destructive actions belong after a separator and need explicit confirmation plus precise consequences.
- Keep task context selection separate from tab state: main-process `task:setActive` owns working context; `uiStore` owns tabs and panes.
- Reuse `OpenInMenu` for Finder/configured-app actions instead of duplicating launcher state.
- File-tree icons communicate entry type; repository/worktree identity remains a separate `repoColor` dot and must not be replaced by the folder icon.
- File/folder creation must go through typed `fs:create`, accept one child name, refuse overwrites, and validate realpath containment against the registered workspace plus its recorded task worktrees.
- File/folder rename and delete must go through typed `fs:rename`/`fs:delete`. Refuse collisions, symlink-parent escapes, registered roots, and any directory containing a workspace/repository/worktree root. Recursive delete requires explicit renderer confirmation.
- Explorer copy must go through typed `fs:copy`, authorize source and destination workspaces/worktrees independently, refuse protected sources and self-descendant folder copies, and choose a non-overwriting suffix. The internal clipboard survives panel/context changes; do not substitute the OS text clipboard.
- Rename must preserve mounted editor buffers and remap descendant tab paths; delete must count dirty affected editors before confirmation and close them only after the host mutation succeeds.
- The Agents right panel follows active context: selected task only, or all sessions in the workspace for Primary. Preserve explicit session titles and the legacy fallback for older durable history. Prefer provider-native structured messages/titles over ANSI PTY heuristics. Claude time/CWD matches must also prove that conversation text exists in the captured PTY unless a precise provider session ID is available; this prevents parallel launches from claiming the same native session. Keep raw terminal capture available as a fallback/debug view.
- Show async loading and failure states for destructive operations. Never infer that a worktree is clean solely from stale renderer state; request a live cleanup plan.
- Tab bulk-close actions operate on the visible strip, preserve dirty editors, and identify managed agent terminals through the tab's `agent` metadata rather than its label.
- Every interactive element must be keyboard-reachable and visibly focused: `:focus-visible` gets a 1px Glacier outline from `main.css`, hover-revealed actions (`hidden group-hover:*` or `opacity-0`) must pair with their `group-focus-within` twin, and rows containing them must be focusable (`role="button"`, `tabIndex={0}`, Enter/Space handling).
- Tab edge drops must use the pure grid/region helpers so left/right map to row splits, top/bottom map to column splits, and center drops only move between existing panes.
- Editor grids are scoped by workspace/task context. Mutations must update only the active `ContextLayoutState`; never reintroduce a global split tree shared by primary and task contexts.
- Inactive context surfaces remain mounted with `visibility: hidden` so xterm, Monaco, and webview state survives switching without zero-size terminal resizes.

## Coding standards

- TypeScript is strict. Maintain exhaustive types, consistent imports, and explicit error handling.
- Use `runGit` and the existing repository locks for Git operations; do not spawn ad hoc Git commands from UI code.
- Keep pure policy separate from effects when it improves testability.
- Preserve generated-file filtering (`isGeneratedPath`) when determining user-authored dirty state.
- Avoid full-file rewrites when a focused patch is possible.

## Key documents

- `ARCHITECTURE.md`: process boundaries, modules, state, and safety model.
- `DATAFLOW.md`: end-to-end request/state flows, including task cleanup.
- `multi-repo-worktree-support-prd.md`: product requirements and acceptance criteria.
- `v0.2.md`: Git/agent observability design history.
