import { useEffect, useState } from 'react'
import { GripVertical, Sparkles } from 'lucide-react'
import type { AppState, BoardColumn, TaskRecord, WorkspaceRoot } from '@shared/types'
import { deriveColumn, displayColumn } from '@shared/board'
import { cn, plural } from '@/lib/utils'
import {
  cardAgentBadges,
  cardRepoMeta,
  cardVerification,
  type CardAgentBadges,
  type CardRepoMeta,
  type CardVerification
} from '@/lib/boardCards'
import { fleetAttentionCount } from '@/lib/missionControl'
import { repoColor } from '@/lib/repoHue'
import { activateTab, openMissionControl, openReviewTab } from '../uiStore'
import { Chip } from '../components/Chip'

const GIT_REFRESH_MS = 10_000
const DONE_CAP = 15

const COLUMNS: Array<{ key: BoardColumn; label: string; emptyHint: string }> = [
  { key: 'backlog', label: 'Backlog', emptyHint: 'no queued tasks' },
  { key: 'in-progress', label: 'In progress', emptyHint: 'nothing in flight' },
  { key: 'in-review', label: 'In review', emptyHint: 'nothing waiting on review' },
  { key: 'done', label: 'Done', emptyHint: 'nothing finished yet' }
]

interface Card {
  ws: WorkspaceRoot
  task: TaskRecord
  derived: BoardColumn
  column: BoardColumn
  pinned: boolean
  badges: CardAgentBadges
  verification: CardVerification | undefined
  repoMeta: CardRepoMeta
}

/**
 * Cross-workspace kanban with HYBRID columns: placement derives from live
 * state (shared/board.ts) unless the user pinned a card by dragging — and
 * a pin auto-releases when the derived column moves. Drops go through
 * task:setBoardColumn; the state push re-renders, so there is no local
 * board state to drift.
 */
export function KanbanView({ state }: { state: AppState }): React.JSX.Element {
  const [dragOver, setDragOver] = useState<BoardColumn | null>(null)

  // same freshness policy as Mission Control: slow poll while visible so
  // the dirty/ahead derivation doesn't stagnate
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void window.gris.invoke('git:refreshStatus', {})
      }
    }, GIT_REFRESH_MS)
    void window.gris.invoke('git:refreshStatus', {})
    return () => clearInterval(timer)
  }, [])

  const cards: Card[] = state.workspaces.flatMap((ws) => {
    const active = ws.tasks.filter((t) => t.status === 'active')
    const done = ws.tasks
      .filter((t) => t.status !== 'active')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, DONE_CAP)
    return [...active, ...done].map((task) => {
      const derived = deriveColumn(task, {
        worktreeGitStatus: state.worktreeGitStatus,
        agentSessions: state.agentSessions
      })
      const column = displayColumn(task, derived)
      return {
        ws,
        task,
        derived,
        column,
        pinned: column !== derived,
        badges: cardAgentBadges(state.agentSessions, task.id),
        verification: cardVerification(task, state.worktreeGitStatus),
        repoMeta: cardRepoMeta(task, state.worktreeGitStatus)
      }
    })
  })

  async function drop(e: React.DragEvent, column: BoardColumn): Promise<void> {
    e.preventDefault()
    setDragOver(null)
    const raw = e.dataTransfer.getData('text/plain')
    const [workspaceId, taskId] = raw.split(':')
    if (!workspaceId || !taskId) return
    const card = cards.find((c) => c.ws.id === workspaceId && c.task.id === taskId)
    if (!card || card.task.status !== 'active') return
    // dropping on the derived column = "no opinion" → clear the pin
    await window.gris.invoke('task:setBoardColumn', {
      workspaceId,
      taskId,
      column: column === card.derived ? null : column
    })
  }

  const triageCount = fleetAttentionCount(state)

  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col">
      <div className="mb-4 flex items-baseline gap-3">
        <h2 className="text-[15px] font-semibold">Board</h2>
        <span className="text-xs text-muted-foreground">
          columns follow live task state — drag a card to pin it; the pin releases when the task moves on
        </span>
        {triageCount > 0 && (
          <button
            className="ml-auto flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
            title="These items need a human — triage them in mission control"
            onClick={() => openMissionControl()}
          >
            <Chip variant="pending">{triageCount}</Chip>
            needs attention →
          </button>
        )}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-4 gap-3">
        {COLUMNS.map((col) => {
          const colCards = cards.filter((c) => c.column === col.key)
          return (
            <div
              key={col.key}
              className={cn(
                'flex min-h-64 flex-col overflow-y-auto rounded-lg border border-border bg-panel/40 p-2',
                dragOver === col.key && 'border-primary/60 bg-accent/40'
              )}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(col.key)
              }}
              onDragLeave={() => setDragOver((prev) => (prev === col.key ? null : prev))}
              onDrop={(e) => void drop(e, col.key)}
            >
              <h3 className="mb-2 flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {col.label}
                <Chip>{colCards.length}</Chip>
              </h3>
              <div className="flex flex-col gap-2">
                {colCards.map((card) => (
                  <BoardCard key={card.task.id} card={card} />
                ))}
                {colCards.length === 0 && (
                  <p className="rounded-md border border-dashed border-border/60 px-2 py-4 text-center text-[11px] text-muted-foreground/60">
                    {col.emptyHint}
                  </p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function BoardCard({ card }: { card: Card }): React.JSX.Element {
  const { ws, task } = card
  const draggable = task.status === 'active'
  return (
    <div
      className={cn(
        'group rounded-md border border-border bg-panel p-2 shadow-sm transition-[border-color,box-shadow]',
        draggable && 'cursor-grab hover:border-primary/30 hover:shadow-md active:cursor-grabbing'
      )}
      draggable={draggable}
      onDragStart={(e) => {
        if (!draggable) {
          e.preventDefault()
          return
        }
        e.dataTransfer.setData('text/plain', `${ws.id}:${task.id}`)
        e.dataTransfer.effectAllowed = 'move'
      }}
    >
      <div className="flex items-center gap-1.5">
        {draggable && (
          <GripVertical
            size={11}
            className="-ml-0.5 shrink-0 text-muted-foreground/0 transition-colors group-hover:text-muted-foreground/60"
          />
        )}
        <span className="truncate text-xs font-medium">{task.title}</span>
        {card.badges.needsInput > 0 && (
          <span
            className="flex shrink-0 items-center gap-0.5 font-mono text-[10px] text-amber-400"
            title={`${plural(card.badges.needsInput, 'agent')} waiting for your input`}
          >
            <Sparkles size={10} /> {card.badges.needsInput}!
          </span>
        )}
        {card.badges.running - card.badges.needsInput > 0 && (
          <span
            className="flex shrink-0 items-center gap-0.5 font-mono text-[10px] text-muted-foreground"
            title={`${plural(card.badges.running - card.badges.needsInput, 'agent')} running`}
          >
            <Sparkles size={10} /> {card.badges.running - card.badges.needsInput}
          </span>
        )}
        {card.pinned && (
          <span className="ml-auto flex shrink-0 items-center gap-0.5 rounded bg-accent px-1 py-px text-[9px] uppercase text-muted-foreground">
            manual
            <button
              className="px-0.5 hover:text-foreground"
              title="Clear the manual placement — follow the derived column again"
              onClick={() =>
                void window.gris.invoke('task:setBoardColumn', {
                  workspaceId: ws.id,
                  taskId: task.id,
                  column: null
                })
              }
            >
              ×
            </button>
          </span>
        )}
      </div>
      <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
        {task.slug} · {ws.name}
      </p>
      <div className="mt-1.5 flex items-center gap-1">
        {task.worktrees.map((wt) => {
          const repo = ws.repos.find((r) => r.id === wt.repoId)
          return (
            <span
              key={wt.id}
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                wt.setupState === 'failed' && 'bg-destructive',
                wt.setupState === 'pending' && 'bg-amber-500'
              )}
              style={
                wt.setupState === 'ready'
                  ? { background: repoColor(repo?.name ?? wt.repoId) }
                  : undefined
              }
              title={`${repo?.name ?? wt.repoId} · ${wt.setupState}`}
            />
          )
        })}
        {(card.repoMeta.dirty > 0 || card.repoMeta.ahead > 0) && (
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
            {card.repoMeta.dirty > 0 && (
              <span className="text-amber-400">{card.repoMeta.dirty} dirty</span>
            )}
            {card.repoMeta.dirty > 0 && card.repoMeta.ahead > 0 && ' · '}
            {card.repoMeta.ahead > 0 && `↑${card.repoMeta.ahead}`}
          </span>
        )}
        {card.verification && (
          <Chip
            variant={
              card.verification === 'verified'
                ? 'ok'
                : card.verification === 'failed'
                  ? 'danger'
                  : 'pending'
            }
            title={
              card.verification === 'verified'
                ? 'delivery checks passed on the current task heads'
                : card.verification === 'failed'
                  ? 'delivery checks failed on the current task heads'
                  : 'commits landed after verification — run checks again in Finish'
            }
          >
            {card.verification}
          </Chip>
        )}
        {task.status === 'active' && (
          <span className="ml-auto flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            <button
              className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Make this the working context"
              onClick={() => {
                void window.gris
                  .invoke('task:setActive', { workspaceId: ws.id, taskId: task.id })
                  .then(() => activateTab('overview'))
              }}
            >
              select
            </button>
            <button
              className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Review this task's diffs"
              onClick={() => {
                void window.gris
                  .invoke('task:setActive', { workspaceId: ws.id, taskId: task.id })
                  .then(() => openReviewTab(ws.id, task.id, `review · ${task.slug}`))
              }}
            >
              review
            </button>
          </span>
        )}
        {task.status !== 'active' && <Chip className="ml-auto">{task.status}</Chip>}
      </div>
    </div>
  )
}
