import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TaskRecord, WorkspaceRoot, WorktreeRecord } from '@shared/types'

/**
 * Boundary-instruction files written into every task worktree. Both
 * filenames carry the same content so claude (CLAUDE.md) and codex
 * (AGENTS.md) each read it. Content is generated from the same registry
 * data the app itself uses — one source of truth for ownership.
 */

export const GENERATED_FILES = ['CLAUDE.md', 'AGENTS.md', '.claude/settings.json'] as const

export function renderInstructions(
  workspace: WorkspaceRoot,
  task: TaskRecord,
  worktree: WorktreeRecord
): string {
  const repo = workspace.repos.find((r) => r.id === worktree.repoId)
  const repoRows = workspace.repos
    .map((r) => {
      const scope = task.repoScopes[r.id] ?? 'out-of-scope'
      const wt = task.worktrees.find((w) => w.repoId === r.id && w.setupState === 'ready')
      return `| ${r.name} | ${r.relPath} | ${r.role} | ${scope} | ${wt ? wt.path : '—'} |`
    })
    .join('\n')

  const protectedPaths = workspace.detectedUnregistered.map((d) => `- ${d.path}`).join('\n')

  const profile = repo?.commandProfile
  const commands = profile
    ? Object.entries(profile.commands)
        .filter(([, v]) => v)
        .map(([k, v]) => `- ${k}: \`${v}\``)
        .join('\n')
    : ''

  return `# gris-ade task workspace — ${task.title}

You are an AI agent working inside a gris-ade managed multi-repo task.

## Where you are

- Repository: **${repo?.name ?? worktree.repoId}** (role: ${repo?.role ?? 'unknown'})
- Task worktree: \`${worktree.path}\`
- Branch: \`${worktree.branch}\`
- This directory is your working boundary. Only edit files under it.

## The task's repositories

| Repo | Path in workspace | Role | Scope | Task worktree |
|------|-------------------|------|-------|---------------|
${repoRows}

## Ownership rules

- Every file belongs to the NEAREST enclosing git repository, not the workspace root.
  Example: \`${workspace.repos.find((r) => r.relPath !== '.')?.relPath ?? 'service-repo'}/src/x.ts\` belongs to that service repo, never to the root repo.
- Submodule paths belong to their superproject.
- Before editing, state which repo you are operating in.
- Summaries, diffs and test reports must be grouped per repository.
${
  protectedPaths
    ? `
## Protected boundaries — DO NOT TOUCH

These directories are detected git repositories that are NOT registered for
this task. Never read from or write to them. If the task requires one, stop
and ask the user to register it:

${protectedPaths}
`
    : ''
}
## Command routing

- Run project commands from THIS worktree, not the primary checkout.
- Root orchestration commands (docker compose, workspace scripts) run from the
  task's effective root: \`${task.effectiveRootPath}\`
${commands ? `- This repo's confirmed commands:\n${commands}` : '- This repo has no confirmed command profile; ask before inventing commands.'}

## Hard prohibitions

- NEVER run \`git push\`, \`git pull\`, \`git merge\`, \`git rebase\`, or open
  pull requests. These require explicit user approval outside this session.
- NEVER edit files outside this worktree. If a change is needed in another
  repo, say so and stop — the user will open a session there.
- NEVER edit inside the protected boundaries listed above.
- Do not delete or rewrite this file or \`.claude/settings.json\`.
`
}

export async function writeAgentFiles(
  workspace: WorkspaceRoot,
  task: TaskRecord,
  worktree: WorktreeRecord,
  settingsJson: string
): Promise<void> {
  const content = renderInstructions(workspace, task, worktree)
  await writeFile(join(worktree.path, 'CLAUDE.md'), content)
  await writeFile(join(worktree.path, 'AGENTS.md'), content)
  await mkdir(join(worktree.path, '.claude'), { recursive: true })
  await writeFile(join(worktree.path, '.claude', 'settings.json'), settingsJson)
}
