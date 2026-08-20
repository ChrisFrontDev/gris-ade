import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readWorkspaceConfig } from '../../src/main/workspace/config'
import { discoverRepos } from '../../src/main/workspace/discovery'

/**
 * Read-only smoke test against the real monu-projects fixture.
 * Opt-in: only runs when GRIS_REAL_FIXTURE points at the workspace, e.g.
 *   GRIS_REAL_FIXTURE=/Users/christiansantos/Developer/personal/monu/monu-projects npm test
 */
const fixtureRoot = process.env.GRIS_REAL_FIXTURE

describe.runIf(!!fixtureRoot)('real monu-projects fixture (read-only)', () => {
  const SERVICES = ['debt-tracker-monu', 'monucpfcheck', 'influencer-program-web', 'cdc-scp-api']

  it('reads the external .worktree-manager.json', async () => {
    const config = await readWorkspaceConfig(fixtureRoot!)
    expect(config?.worktreesDir).toBe('worktrees')
    expect(config?.projects.map((p) => p.name).sort()).toEqual([...SERVICES].sort())
  })

  it('discovers the 4 gitignored service repos plus their projects/* duplicates as 4 duplicate groups', async () => {
    const result = await discoverRepos(fixtureRoot!, join(fixtureRoot!, 'worktrees'))

    expect(result.rootIsRepo).toBe(true)

    for (const name of SERVICES) {
      const topLevel = result.detected.find((d) => d.path === join(fixtureRoot!, name))
      const duplicate = result.detected.find((d) => d.path === join(fixtureRoot!, 'projects', name))
      expect(topLevel, `top-level ${name}`).toBeDefined()
      expect(topLevel?.ignoredByParent, `${name} gitignored`).toBe(true)
      expect(duplicate, `projects/${name}`).toBeDefined()
    }

    const groupsWithBothPaths = result.duplicateGroups.filter((g) => g.candidates.length >= 2)
    expect(groupsWithBothPaths.length).toBeGreaterThanOrEqual(4)
  })
})
