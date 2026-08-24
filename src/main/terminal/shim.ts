import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type { AgentExecutionScope } from '../agents/scope'
import { agentScopeStorageKey } from '../agents/scope'

/**
 * Per-context PATH shims for `git` and `gh`. Every invocation in an agent PTY
 * is appended to the context's audit JSONL; remote operations (push/pull/
 * merge/rebase, gh pr create) exit 1 with an explanation unless the user
 * explicitly approved by setting GRIS_ADE_ALLOW_REMOTE=1 for that run.
 *
 * Honest limit: invoking /usr/bin/git directly bypasses the block (not the
 * transcript scan). This is audit-first defense in depth, not a sandbox.
 */

export function shimDir(context: AgentExecutionScope): string {
  return join(app.getPath('userData'), 'shims', agentScopeStorageKey(context))
}

export function auditFile(context: AgentExecutionScope): string {
  const name =
    context.scope.kind === 'task'
      ? `task-${context.scope.taskId}.jsonl`
      : `primary-${context.workspaceId}.jsonl`
  return join(app.getPath('userData'), 'audit', name)
}

// Resolving the real binary is subtle: macOS ships bash 3.2, whose
// \`command -p -v\` ignores -p and searches the CURRENT PATH — which has this
// shim first, so the shim would exec itself forever. Probe fixed locations,
// then scan PATH excluding our own directory, and keep a recursion guard.
const RESOLVE_REAL = (name: string, fallbacks: string): string => `
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"

REAL_BIN=""
for c in ${fallbacks}; do
  if [ -x "$c" ]; then REAL_BIN="$c"; break; fi
done
if [ -z "$REAL_BIN" ]; then
  OLD_IFS="$IFS"; IFS=:
  for d in $PATH; do
    if [ "$d" = "$SELF_DIR" ] || [ -z "$d" ]; then continue; fi
    if [ -x "$d/${name}" ]; then REAL_BIN="$d/${name}"; break; fi
  done
  IFS="$OLD_IFS"
fi
if [ -z "$REAL_BIN" ]; then
  echo "gris-ade shim: real ${name} not found" >&2
  exit 127
fi
# structural recursion guard: never exec ourselves
if [ "$REAL_BIN" = "$SELF_DIR/${name}" ]; then
  echo "gris-ade shim: refusing recursive ${name} invocation" >&2
  exit 127
fi`

const GIT_SHIM = `#!/bin/bash
# gris-ade git shim: audits every call, gates remote operations.
${RESOLVE_REAL('git', '/usr/bin/git /opt/homebrew/bin/git /usr/local/bin/git')}
AUDIT="\${GRIS_ADE_AUDIT_FILE:-/dev/null}"

esc() { printf '%s' "$1" | sed -e 's/\\\\/\\\\\\\\/g' -e 's/"/\\\\"/g'; }

BLOCKED=false
case "$1" in
  push|pull|merge|rebase)
    if [ "\${GRIS_ADE_ALLOW_REMOTE:-0}" != "1" ]; then BLOCKED=true; fi
    ;;
esac

printf '{"ts":"%s","source":"shim","workspaceId":"%s","scopeKind":"%s","taskId":"%s","cwd":"%s","command":"git %s","blocked":%s}\\n' \\
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(esc "\${GRIS_ADE_WORKSPACE_ID:-}")" "$(esc "\${GRIS_ADE_SCOPE_KIND:-}")" "$(esc "\${GRIS_ADE_TASK_ID:-}")" "$(esc "$PWD")" "$(esc "$*")" "$BLOCKED" >> "$AUDIT"

if [ "$BLOCKED" = "true" ]; then
  echo "gris-ade: 'git $1' is blocked in agent sessions." >&2
  echo "Remote git operations require explicit user approval in Gris ADE." >&2
  echo "Tell the user what you want to do and stop." >&2
  exit 1
fi

exec "$REAL_BIN" "$@"
`

const GH_SHIM = `#!/bin/bash
# gris-ade gh shim: audits every call, gates PR creation.
${RESOLVE_REAL('gh', '/opt/homebrew/bin/gh /usr/local/bin/gh')}
AUDIT="\${GRIS_ADE_AUDIT_FILE:-/dev/null}"

esc() { printf '%s' "$1" | sed -e 's/\\\\/\\\\\\\\/g' -e 's/"/\\\\"/g'; }

BLOCKED=false
if [ "$1" = "pr" ] && [ "$2" = "create" ] && [ "\${GRIS_ADE_ALLOW_REMOTE:-0}" != "1" ]; then
  BLOCKED=true
fi

printf '{"ts":"%s","source":"shim","workspaceId":"%s","scopeKind":"%s","taskId":"%s","cwd":"%s","command":"gh %s","blocked":%s}\\n' \\
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(esc "\${GRIS_ADE_WORKSPACE_ID:-}")" "$(esc "\${GRIS_ADE_SCOPE_KIND:-}")" "$(esc "\${GRIS_ADE_TASK_ID:-}")" "$(esc "$PWD")" "$(esc "$*")" "$BLOCKED" >> "$AUDIT"

if [ "$BLOCKED" = "true" ]; then
  echo "gris-ade: 'gh pr create' is blocked in agent sessions — ask the user." >&2
  exit 1
fi

exec "$REAL_BIN" "$@"
`

const AGENT_STATUS_SHIM = `#!/bin/bash
# gris-ade agent lifecycle bridge: provider hooks append one validated event.
case "$1" in
  working|needs-input|finished) ;;
  *) exit 2 ;;
esac

EVENT_FILE="\${GRIS_ADE_AGENT_ACTIVITY_FILE:-}"
if [ -z "$EVENT_FILE" ]; then exit 0; fi

HOOK_INPUT="$(cat)"
PROVIDER_SESSION_ID="$(printf '%s' "$HOOK_INPUT" | sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\\([a-zA-Z0-9_-]*\\)".*/\\1/p' | head -n 1)"

printf '{"activity":"%s","at":"%s","providerSessionId":"%s"}\\n' \
  "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$PROVIDER_SESSION_ID" >> "$EVENT_FILE"
`

export async function ensureShims(context: AgentExecutionScope): Promise<string> {
  const dir = shimDir(context)
  await mkdir(dir, { recursive: true })
  await mkdir(join(app.getPath('userData'), 'audit'), { recursive: true })
  await writeFile(join(dir, 'git'), GIT_SHIM)
  await writeFile(join(dir, 'gh'), GH_SHIM)
  await writeFile(join(dir, 'gris-agent-status'), AGENT_STATUS_SHIM)
  await chmod(join(dir, 'git'), 0o755)
  await chmod(join(dir, 'gh'), 0o755)
  await chmod(join(dir, 'gris-agent-status'), 0o755)
  return dir
}

/** Environment for an agent PTY: shims first on PATH plus audit routing. */
export function shimEnv(context: AgentExecutionScope): Record<string, string> {
  return {
    PATH: `${shimDir(context)}:${process.env.PATH ?? ''}`,
    GRIS_ADE_WORKSPACE_ID: context.workspaceId,
    GRIS_ADE_SCOPE_KIND: context.scope.kind,
    GRIS_ADE_TASK_ID: context.scope.kind === 'task' ? context.scope.taskId : '',
    GRIS_ADE_AUDIT_FILE: auditFile(context)
  }
}
