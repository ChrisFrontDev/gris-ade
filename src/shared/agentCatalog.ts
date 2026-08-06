/** Managed agent CLIs exposed consistently across every launch surface. */
export const AGENT_CLIS = ['claude', 'codex', 'kimi'] as const

export type AgentCli = (typeof AGENT_CLIS)[number]

export function isAgentCli(value: unknown): value is AgentCli {
  return typeof value === 'string' && (AGENT_CLIS as readonly string[]).includes(value)
}

const AGENT_LABELS: Record<AgentCli, string> = {
  claude: 'Claude',
  codex: 'Codex',
  kimi: 'Kimi'
}

export function agentDisplayName(agent: AgentCli): string {
  return AGENT_LABELS[agent]
}

export function agentLaunchDescription(agent: AgentCli): string {
  if (agent === 'claude') {
    return 'permissions bypassed by default; the audited git shim and cwd scoping are the guardrails'
  }
  if (agent === 'kimi') {
    return 'auto permission mode enabled; the audited git shim and cwd scoping are the guardrails'
  }
  return 'relies on cwd scoping, your own AGENTS.md (if any) and the audited git shim'
}
