import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type OpenInResult = { ok: true } | { ok: false; message: string }

type Exec = (cmd: string, args: string[]) => Promise<unknown>

/**
 * Launch a path in a macOS app via `open -a <appName> <path>`. Failures are
 * classified into a result the menu shows inline — a typo'd app name is a
 * user-facing condition, not an exception. `exec` is injectable for tests.
 */
export async function openInApp(
  path: string,
  appName: string,
  exec: Exec = execFileAsync
): Promise<OpenInResult> {
  const app = appName.trim()
  if (app === '' || app.includes('/')) {
    return { ok: false, message: `Invalid app name: '${appName}'` }
  }
  if (process.platform !== 'darwin') {
    return { ok: false, message: 'Open in… is only supported on macOS' }
  }
  try {
    await exec('open', ['-a', app, path])
    return { ok: true }
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e)
    if (/unable to find application/i.test(raw)) {
      return {
        ok: false,
        message: `App '${app}' not found — check the name in Edit apps…`
      }
    }
    // strip the execFile preamble ("Command failed: open -a …") when present
    const detail = raw.split('\n').filter(Boolean).pop() ?? raw
    return { ok: false, message: detail.trim() }
  }
}
