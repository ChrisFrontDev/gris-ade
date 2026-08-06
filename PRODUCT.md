# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** the author himself — Gris is his daily power tool for agent-driven development across real multi-repo workspaces.
- **Also confirmed:** other engineers and teams running AI agents across frontend/backend/service repos; platform teams maintaining shared packages and dependent apps; reviewers who need a clean per-repo diff and test summary.

## Product Purpose

Gris ADE is an Electron AI development environment (ADE) that gives a single AI session first-class, multi-repo task workspaces: it safely creates, operates on, reviews, and cleans up coordinated worktrees across multiple registered Git repositories. Success means an agent can make coordinated cross-repo changes while the user keeps precise control over repo boundaries, commands, diffs, and cleanup.

## Positioning

Two durable differentiators a neighboring ADE (Orca/Codex-like tools) could not truthfully copy today:

1. **Very strong multi-repo support:** explicit repo registration; nested-repo topology preserved (a root orchestration repo containing ignored nested repos); per-repo roles, base branches, and command profiles; linked worktree sets per task; per-repo review, verification, and cleanup.
2. **The safety/ownership model:** only explicitly registered repos are in operational scope; worktree paths derive from the workspace root, never recursively; dirty created worktrees are never removed by default cleanup; externally attached worktrees detach instead of delete; agent remote operations sit behind explicit user approval; renderer filesystem/Git mutations go through typed IPC with realpath containment.

## Operating Context

- Local macOS desktop app (Electron) managing real Git repositories and worktrees on the user's machine; filesystem and Git mutations are product-critical operations.
- Daily workflow: register workspace repos → create a task with linked worktrees → launch agents (Claude, Codex, Kimi) into scoped checkouts → review per-repo diffs → verify with configured test/build commands → finish and clean up with explicit per-worktree decisions.
- Real workspace shape (from the PRD): a parent workspace that is itself a Git repo for orchestration/docs while containing ignored nested Git repos for individual products/services.

## Capabilities and Constraints

- Repo registration with roles, base branches, remotes, and command profiles (setup/build/test/lint/dev plus env and cwd rules); agents must prefer profile commands over guessed commands.
- Task-scoped linked worktree sets, created by Gris or externally attached; nested worktrees are removed deepest-first; branch deletion is always an explicit request.
- Managed agent sessions (Claude, Codex, Kimi) launched into scoped Primary/task checkouts, with lifecycle/activity capture, transcript history, and approval gating for remote ops.
- Per-repo Git panel (stage/commit/fetch/pull/push, branches, history), review view with per-repo diffs and a base-ref lens, Finish Task delivery verification.
- **Non-goals (from the PRD):** replacing Git clients; automatically pushing, pulling, merging, or opening PRs without explicit approval; monorepo dependency management; hiding repo boundaries from users; CI/CD orchestration; destructive cleanup without dirty-state protection.

## Brand Commitments

- Name: **Gris ADE** ("Gris").
- **Single committed dark theme:** near-black Orca-inspired IDE shell with a cold blue cast, hairline borders, mono-first chrome (committed in `src/renderer/src/assets/main.css`). Repo identity is encoded as per-repo hue dots and must not be replaced by generic iconography.
- Compact, utilitarian sidebar language; keyboard-driven operation is a first-class expectation.

## Evidence on Hand

- Product requirements: `multi-repo-worktree-support-prd.md`
- Design history: `v0.2.md` (Git/agent observability)
- Architecture and flows: `ARCHITECTURE.md`, `DATAFLOW.md`, `AGENTS.md`
- **No testimonials, benchmarks, customer claims, pricing, or press exist — future work must not fabricate them.**

## Product Principles

1. **Safety before convenience:** registered-scope-only operations, never-destructive defaults, explicit user decisions for anything destructive or remote-affecting.
2. **Repo boundaries stay visible:** per-repo identity, diffs, commands, and cleanup are explicit, never flattened or hidden.
3. **The main process is the only authority:** the renderer requests mutations over typed IPC; no ad-hoc Git or filesystem access from UI code.
4. **Real-Git truth over renderer optimism:** status, cleanup plans, and delivery verification are derived from live repositories at decision time, never inferred from stale UI state.
5. **Compact, information-dense chrome:** scannability and keyboard flow outrank decoration.
