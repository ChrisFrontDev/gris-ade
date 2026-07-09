import { useEffect, useState } from 'react'
import type { AppState, BoardColumn, TaskRecord, WorkspaceRoot } from '@shared/types'
import { deriveColumn, displayColumn } from '@shared/board'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { activateTab, openReviewTab } from '../uiStore'

const GIT_REFRESH_MS = 10_000
const DONE_CAP = 15

const COLUMNS: Array<{ key: BoardColumn; label: string }> = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'in-progress', label: 'In progress' },
  { key: 'in-review', label: 'In review' },
  { key: 'done', label: 'Done' }
]

interface Card {
  ws: WorkspaceRoot
  task: TaskRecord
  derived: BoardColumn
  column: BoardColumn
  pinned: boolean
  runningAgents: number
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
        runningAgents: state.agentSessions.filter(
          (s) => s.taskId === task.id && s.status === 'running'
        ).length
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

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-4 flex items-baseline gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          Board
        </h2>
        <span className="text-xs text-muted-foreground">
          columns derive from live state — drag to pin; a pin releases when the state moves on
        </span>
      </div>

      <div className="grid grid-cols-4 gap-3">
        {COLUMNS.map((col) => {
          const colCards = cards.filter((c) => c.column === col.key)
          return (
            <div
              key={col.key}
              className={cn(
                'flex min-h-64 flex-col rounded-lg border border-border p-2',
                dragOver === col.key && 'border-primary/60 bg-accent/40'
              )}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(col.key)
              }}
              onDragLeave={() => setDragOver((prev) => (prev === col.key ? null : prev))}
              onDrop={(e) => void drop(e, col.key)}
            >
              <h3 className="mb-2 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {col.label} <span className="font-mono">{colCards.length}</span>
              </h3>
              <div className="flex flex-col gap-2">
                {colCards.map((card) => (
                  <BoardCard key={card.task.id} card={card} />
                ))}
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
        'rounded-md border border-border bg-panel/60 p-2',
        draggable && 'cursor-grab active:cursor-grabbing'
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
        <span className="truncate text-xs font-medium">{task.title}</span>
        {card.runningAgents > 0 && (
          <span
            className="shrink-0 font-mono text-[10px] text-amber-400"
            title={`${card.runningAgents} agent(s) running`}
          >
            ✳ {card.runningAgents}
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
        {task.status === 'active' && (
          <span className="ml-auto flex gap-1">
            <button
              className="rounded border border-border px-1 py-px text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground"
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
              className="rounded border border-border px-1 py-px text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground"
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
        {task.status !== 'active' && (
          <span className="ml-auto rounded bg-accent px-1 py-px text-[9px] uppercase text-muted-foreground">
            {task.status}
          </span>
        )}
      </div>
    </div>
  )
}
