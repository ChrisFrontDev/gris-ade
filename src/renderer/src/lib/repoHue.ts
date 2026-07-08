/**
 * Stable per-repo identity hues. The entire product is about repo
 * boundaries, so each registered repo gets a deterministic color that
 * threads through the sidebar, tabs and file tree.
 */

const GOLDEN_ANGLE = 137.508

function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function repoHue(name: string): number {
  return (hashString(name) * GOLDEN_ANGLE) % 360
}

/** dot/badge color for a repo */
export function repoColor(name: string, alpha = 1): string {
  return `oklch(0.75 0.14 ${repoHue(name).toFixed(1)} / ${alpha})`
}

/** dim wash for backgrounds/underlines */
export function repoWash(name: string): string {
  return `oklch(0.75 0.14 ${repoHue(name).toFixed(1)} / 0.14)`
}
