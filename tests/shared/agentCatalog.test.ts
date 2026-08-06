import { describe, expect, it } from 'vitest'
import {
  AGENT_CLIS,
  agentDisplayName,
  agentLaunchDescription,
  isAgentCli
} from '../../src/shared/agentCatalog'

describe('managed agent catalog', () => {
  it('keeps every launch surface on the complete catalog', () => {
    expect(AGENT_CLIS).toEqual(['claude', 'codex', 'kimi'])
    expect(AGENT_CLIS.map(agentDisplayName)).toEqual(['Claude', 'Codex', 'Kimi'])
    expect(isAgentCli('kimi')).toBe(true)
    expect(isAgentCli('shell')).toBe(false)
  })

  it('documents the safety posture for every agent', () => {
    for (const agent of AGENT_CLIS) {
      expect(agentLaunchDescription(agent)).toContain('audited git shim')
    }
    expect(agentLaunchDescription('kimi')).toContain('auto permission mode')
  })
})
