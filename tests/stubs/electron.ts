import { tmpdir } from 'node:os'

/** Minimal electron stub for main-process modules under vitest (node env).
 *  Broadcast becomes a no-op; userData lands in the OS temp dir. */
export const BrowserWindow = {
  getAllWindows: (): unknown[] => []
}

export const app = {
  getPath: (): string => tmpdir()
}
