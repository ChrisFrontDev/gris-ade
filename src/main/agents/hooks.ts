import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'

const STATUS_COMMAND = 'gris-agent-status'

function command(activity: 'working' | 'needs-input' | 'finished'): string {
  return `${STATUS_COMMAND} ${activity}`
}

const CLAUDE_HOOKS = {
  hooks: {
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: command('working') }] }],
    PermissionRequest: [
      { matcher: '*', hooks: [{ type: 'command', command: command('needs-input') }] }
    ],
    Notification: [
      {
        matcher: 'permission_prompt|elicitation_dialog|agent_needs_input',
        hooks: [{ type: 'command', command: command('needs-input') }]
      }
    ],
    Elicitation: [{ hooks: [{ type: 'command', command: command('needs-input') }] }],
    ElicitationResult: [{ hooks: [{ type: 'command', command: command('working') }] }],
    Stop: [{ hooks: [{ type: 'command', command: command('finished') }] }],
    StopFailure: [{ hooks: [{ type: 'command', command: command('finished') }] }]
  }
}

/** Create a session-only Claude plugin so existing user/project hooks remain untouched. */
export async function ensureClaudeActivityPlugin(): Promise<string> {
  const root = join(app.getPath('userData'), 'agent-hooks', 'claude')
  await mkdir(join(root, '.claude-plugin'), { recursive: true })
  await mkdir(join(root, 'hooks'), { recursive: true })
  await writeFile(
    join(root, '.claude-plugin', 'plugin.json'),
    `${JSON.stringify({
      name: 'gris-agent-activity',
      description: 'Reports Claude lifecycle state to Gris ADE.',
      version: '1.0.0',
      author: { name: 'Gris ADE' }
    }, null, 2)}\n`
  )
  await writeFile(join(root, 'hooks', 'hooks.json'), `${JSON.stringify(CLAUDE_HOOKS, null, 2)}\n`)
  return root
}

function codexHook(activity: 'working' | 'needs-input' | 'finished', matcher?: string): string {
  const matcherEntry = matcher ? `matcher=${JSON.stringify(matcher)},` : ''
  return `[{${matcherEntry}hooks=[{type="command",command=${JSON.stringify(command(activity))},timeout=5}]}]`
}

/** Session-layer Codex hooks are additive and bypass trust only for Gris-owned hook commands. */
export function codexActivityArgs(): string[] {
  return [
    '--dangerously-bypass-hook-trust',
    '-c',
    `hooks.UserPromptSubmit=${codexHook('working')}`,
    '-c',
    `hooks.PermissionRequest=${codexHook('needs-input', '.*')}`,
    '-c',
    `hooks.Stop=${codexHook('finished')}`
  ]
}

export const __test = { CLAUDE_HOOKS }
