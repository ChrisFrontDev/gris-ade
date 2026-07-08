import { useState } from 'react'
import type { CommandProfile, ProfileCommandKind, RepositoryRecord, WorkspaceRoot } from '@shared/types'

const KINDS: ProfileCommandKind[] = ['setup', 'build', 'test', 'lint', 'dev']

/** Edit a repo's CommandProfile. Sniffed profiles arrive as drafts —
 *  saving here confirms them, so agents may rely on the commands. */
export function CommandProfileEditor({
  workspace,
  repo,
  onClose
}: {
  workspace: WorkspaceRoot
  repo: RepositoryRecord
  onClose: () => void
}): React.JSX.Element {
  const [profile, setProfile] = useState<CommandProfile>(structuredClone(repo.commandProfile))
  const [saving, setSaving] = useState(false)

  async function save(): Promise<void> {
    setSaving(true)
    try {
      await window.gris.invoke('profile:update', {
        workspaceId: workspace.id,
        repoId: repo.id,
        profile: { ...profile, draft: false }
      })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="w-[520px] rounded-xl border border-border bg-card p-5 shadow-2xl">
        <h2 className="mb-1 text-base font-semibold">Command profile — {repo.name}</h2>
        {repo.commandProfile.draft && (
          <p className="mb-3 text-xs text-amber-500">
            Draft sniffed from package.json — review and save to confirm.
          </p>
        )}

        <div className="space-y-2">
          {KINDS.map((kind) => (
            <label key={kind} className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="w-12">{kind}</span>
              <input
                className="flex-1 rounded border border-input bg-transparent px-2 py-1 font-mono text-xs text-foreground"
                value={profile.commands[kind] ?? ''}
                placeholder="—"
                onChange={(e) =>
                  setProfile((prev) => ({
                    ...prev,
                    commands: { ...prev.commands, [kind]: e.target.value || undefined }
                  }))
                }
              />
            </label>
          ))}
        </div>

        <label className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={profile.initSubmodules}
            onChange={(e) => setProfile((prev) => ({ ...prev, initSubmodules: e.target.checked }))}
          />
          Initialize submodules in task worktrees
        </label>

        <div className="mt-4 flex justify-end gap-2">
          <button
            className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-accent"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
            disabled={saving}
            onClick={() => void save()}
          >
            Save profile
          </button>
        </div>
      </div>
    </div>
  )
}
