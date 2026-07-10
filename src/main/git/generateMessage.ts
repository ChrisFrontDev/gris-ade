import { execFile } from 'node:child_process'
import { runGit } from './exec'

/**
 * Draft a commit message from the checkout's pending changes via the claude
 * CLI in headless print mode (-p). Reuses the user's existing CLI auth — no
 * API key handling here. Read-only: nothing is staged, committed or written.
 */

const DIFF_CAP = 40_000
const TIMEOUT_MS = 60_000

export async function generateCommitMessage(dir: string): Promise<string> {
  const staged = await runGit(dir, ['diff', '--cached'])
  let diff = staged.stdout
  let scopeNote = 'the staged changes'
  if (diff.trim() === '') {
    // nothing staged yet — describe everything pending so the user can
    // generate first and stage after
    diff = (await runGit(dir, ['diff'])).stdout
    const untracked = (
      await runGit(dir, ['ls-files', '--others', '--exclude-standard'])
    ).stdout.trim()
    if (untracked !== '') diff += `\n\nNew untracked files:\n${untracked}`
    scopeNote = 'the pending changes'
  }
  if (diff.trim() === '') throw new Error('No changes to describe')
  if (diff.length > DIFF_CAP) diff = `${diff.slice(0, DIFF_CAP)}\n… (diff truncated)`

  const log = await runGit(dir, ['log', '-15', '--format=%s'], { allowFail: true })
  const recentSubjects = log.code === 0 ? log.stdout.trim() : ''

  const prompt = [
    'You are writing a git commit message.',
    '',
    "Repository's recent commit subjects — match their style and convention:",
    recentSubjects === '' ? '(no history yet)' : recentSubjects,
    '',
    `Write a commit message for ${scopeNote} in the diff below. Rules:`,
    '- Output ONLY the commit message text: no preamble, no markdown fences, no quotes.',
    '- First line: concise subject, at most 72 characters, following the convention above.',
    '- Add a short body (blank line after the subject) only when the change needs explaining.',
    '',
    'Diff:',
    diff
  ].join('\n')

  const raw = await runClaude(dir, prompt)
  const message = clean(raw)
  if (message === '') throw new Error('claude returned an empty message')
  return message
}

function clean(raw: string): string {
  let text = raw.trim()
  // strip a wrapping code fence if the model added one despite instructions
  const fence = text.match(/^```[a-z]*\n([\s\S]*?)\n?```$/)
  if (fence) text = fence[1].trim()
  return text
}

function runClaude(cwd: string, prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'claude',
      ['-p', '--model', 'haiku'],
      { cwd, env: process.env, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            reject(new Error('claude CLI not found on PATH — install it to generate messages'))
          } else if (error.killed) {
            reject(new Error('claude timed out generating a message'))
          } else {
            reject(new Error(`claude failed: ${stderr.trim() || error.message}`))
          }
          return
        }
        resolve(stdout)
      }
    )
    child.stdin?.write(prompt)
    child.stdin?.end()
  })
}
