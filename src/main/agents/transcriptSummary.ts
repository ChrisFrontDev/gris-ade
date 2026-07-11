import { stripVTControlCharacters } from 'node:util'

const PREVIEW_MAX_CHARS = 280

function terminalLines(raw: string): string[] {
  const text = stripVTControlCharacters(raw)
  const lines: string[] = []
  let current = ''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '\r') {
      if (text[index + 1] === '\n') {
        lines.push(current)
        current = ''
        index++
      } else {
        // Terminal carriage-return redraw: only the latest version matters.
        current = ''
      }
    } else if (char === '\n') {
      lines.push(current)
      current = ''
    } else if (char === '\b') {
      current = current.slice(0, -1)
    } else if (char === '\t' || char.charCodeAt(0) >= 32) {
      current += char
    }
  }
  if (current) lines.push(current)
  return lines
}

function meaningfulLine(line: string): string | undefined {
  const normalized = line.replace(/\s+/g, ' ').trim()
  if (normalized.length < 4 || !/[\p{L}\p{N}]/u.test(normalized)) return undefined
  if (
    /^(tip|model|directory|permissions|context|tokens|esc to|shift\+tab|ctrl\+|press enter)\b/i.test(
      normalized
    )
  ) {
    return undefined
  }
  if (/^[>›❯]?\s*[~/][^\s]*\s*$/.test(normalized)) return undefined
  return normalized
}

/** Best-effort human preview from a raw ANSI PTY tail; never presented as structured chat. */
export function transcriptPreview(raw: string): string | undefined {
  const lines: string[] = []
  for (const line of terminalLines(raw)) {
    const meaningful = meaningfulLine(line)
    if (meaningful && meaningful !== lines.at(-1)) lines.push(meaningful)
  }
  if (lines.length === 0) return undefined

  const recent = lines.slice(-24)
  const roleIndex = recent.findLastIndex((line) => /^(agent|assistant|you|user):\s+/i.test(line))
  const selected = roleIndex >= 0 ? recent.slice(roleIndex, roleIndex + 2) : recent.slice(-2)
  const joined = selected.join(' ')
  return joined.length <= PREVIEW_MAX_CHARS
    ? joined
    : `${joined.slice(0, PREVIEW_MAX_CHARS - 1).trimEnd()}…`
}
