import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * Hermetic git topology builder for tests. Recreates the monu-projects
 * shape in a temp dir: a root orchestration repo whose .gitignore hides
 * nested service repos, plus duplicate checkouts under projects/*.
 */

export async function git(dir: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', dir, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@test.local',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@test.local'
    }
  })
  return stdout
}

export async function makeRepo(
  dir: string,
  opts: { remote?: string; files?: Record<string, string> } = {}
): Promise<void> {
  await mkdir(dir, { recursive: true })
  await git(dir, 'init', '-b', 'main')
  const files = opts.files ?? { 'README.md': `# ${dir.split('/').pop()}\n` }
  for (const [name, contents] of Object.entries(files)) {
    const filePath = join(dir, name)
    await mkdir(join(filePath, '..'), { recursive: true })
    await writeFile(filePath, contents)
  }
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '-m', 'init')
  if (opts.remote) await git(dir, 'remote', 'add', 'origin', opts.remote)
}

export interface RemoteFixture {
  /** parent temp dir (usable for extra clones) */
  dir: string
  /** working clone with `origin` pointing at the bare repo */
  repo: string
  /** local bare repository standing in for the remote */
  bare: string
  cleanup: () => Promise<void>
}

/** A repo with a REAL (local, bare) remote — push/pull/fetch tests run offline. */
export async function makeRepoWithBareRemote(): Promise<RemoteFixture> {
  const dir = await mkdtemp(join(tmpdir(), 'gris-remote-'))
  const bare = join(dir, 'origin.git')
  const repo = join(dir, 'repo')
  await mkdir(bare, { recursive: true })
  await git(bare, 'init', '--bare', '-b', 'main')
  await makeRepo(repo)
  await git(repo, 'remote', 'add', 'origin', bare)
  await git(repo, 'push', '-u', 'origin', 'main')
  return { dir, repo, bare, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

export interface MonuLikeFixture {
  root: string
  serviceNames: string[]
  cleanup: () => Promise<void>
}

/** Root repo + nested gitignored service repos + projects/* duplicate checkouts. */
export async function makeMonuLikeWorkspace(
  serviceNames: string[] = ['svc-api', 'svc-web']
): Promise<MonuLikeFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gris-fixture-'))

  await makeRepo(root, {
    remote: 'git@github.com:test/root-orchestration.git',
    files: {
      'README.md': '# workspace root\n',
      'docker-compose.yml': 'services: {}\n',
      '.gitignore': [...serviceNames.map((n) => `${n}/`), 'projects/', 'worktrees/', ''].join('\n')
    }
  })
  // commit the .gitignore so check-ignore reflects it
  await git(root, 'add', '-A')
  await git(root, 'commit', '-m', 'ignore nested repos', '--allow-empty')

  for (const name of serviceNames) {
    const remote = `git@github.com:test/${name}.git`
    await makeRepo(join(root, name), { remote })
    // duplicate checkout of the same remote under projects/
    await makeRepo(join(root, 'projects', name), { remote })
  }

  return {
    root,
    serviceNames,
    cleanup: () => rm(root, { recursive: true, force: true })
  }
}
