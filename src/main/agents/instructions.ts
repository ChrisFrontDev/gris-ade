import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WorktreeRecord } from '@shared/types'

/**
 * Agent enforcement files written into task worktrees.
 *
 * gris-ade NEVER writes or modifies CLAUDE.md / AGENTS.md — those belong to
 * the user's repository (overwriting them destroyed real working
 * agreements). Boundary enforcement is delivered exclusively through
 * .claude/settings.json (permission denies) and the audited PATH shim.
 */

export async function writeAgentSettings(
  worktree: WorktreeRecord,
  settingsJson: string
): Promise<void> {
  await mkdir(join(worktree.path, '.claude'), { recursive: true })
  await writeFile(join(worktree.path, '.claude', 'settings.json'), settingsJson)
}
