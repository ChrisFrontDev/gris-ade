# App Spine Brief — Gris ADE

Shape output: information architecture and experience spine for the whole app.
Inside the committed Tide Chart world (DESIGN.md); no visual decisions here.
Status: confirmed direction, pre-implementation.

## 1. Job and audience

Engineers (the author daily; external teams) running coordinated multi-repo agent work. Pure Operate mode: they arrive dozens of times per day in short orient-bursts between longer work stretches, often mid-thought, and must never have to remember where something lives.

## 2. Outcome and proof

One loop — **orient → act → verify → ship/clean** — with three zoom levels and one persistent spine. Success: at any moment there is exactly one obvious place to look for a given question, every surface owns exactly one job, and no surface duplicates another's truth. Proof is live `AppState` everywhere; summaries always route to the real thing.

## 3. Selected direction: Fleet → Harbor → Berth, with the Keel

- **Keel (sidebar):** the persistent spine across all zoom levels — workspace tree, Primary/task contexts, per-repo launchers, ambient badges. Both map and launchpad; the user-identified anchor of the app. It carries orientation hints (branches, dirty dots, counts) but never detailed status lists.
- **Fleet (Mission Control):** cross-workspace triage — "across everything, what needs me right now?" It routes outward; it is never a workplace.
- **Harbor (Workspace Overview):** this workspace's home berth — what's here / what needs me / what happened lately (shipped).
- **Berth (Primary/task context):** editor grid + right panels — where work actually happens.
- **Lens (Kanban):** the pipeline view over the same loop — task state across time. A lens on the loop, not a fourth home.
- **⌘K:** the keyboard verb that teleports across all levels; the spine for users who never touch the mouse.

The loop closes: orient (Fleet/Harbor) → Berth (work) → Review (verify) → Finish (ship/clean) → back to orient.

## 4. Scope and boundaries

**Untouched (judgment call, confirmed):** sidebar tree as primary navigation; tab strip as per-context open surfaces; ⌘K launcher; per-context editor layouts; right-panel Files/Git/Agents modes; all Tide Chart tokens and components.

**Anti-goals:** no nested navigation; no dashboard-ification (charts, KPI tiles, sparklines); no fourth home surface; no surface re-displaying another's data; no wizard-ification of flows; no persistent "everything is fine" decorations.

## 5. Screen roles — one job each

| Surface | Single job | Never does |
|---|---|---|
| Keel (sidebar) | Navigate, launch, ambient badges | Detailed status lists |
| Fleet (Mission Control) | Cross-workspace triage, route outward | Per-repo detail (routes to Harbor/Berth) |
| Harbor (Overview) | This workspace's home berth | Cross-workspace anything |
| Lens (Board) | Pipeline state across time | Attention triage (points at Fleet) |
| Berth (editor grid) | Work: terminals, editors, browser | Orientation summaries |
| Right panels | Files = filesystem · Git = mutation · Agents = supervision | Each other's jobs |
| Review | Per-repo diff truth | Status summary |
| Finish | Delivery verification + cleanup | Anything else |

## 6. Flows

- **Cold start** → Harbor (or restored Berth context). Status derives progressively on launch (shipped).
- **Fleet triage** → row routes to the exact Harbor section or Berth panel that owns the answer.
- **Orient → act handoff:** attention rows route to the precise owning surface (pattern proven by the overview's Needs-attention section).
- **Keel shortcuts:** click repo → source control; double-click → terminal; hover → agent launchers. ⌘K for everything else.

## 7. States and ranges

- Empty Fleet: guidance empties (shipped, good). Empty Harbor: repo table's register prompt covers it. Board: per-column empty microcopy (shipped, good).
- Ranges: 1–5 workspaces, 0–8 repos each, 0–N active tasks; triage lists cap with "and N more" rather than scroll forever.

## 8. Prioritized re-org backlog

**P0 — cheap, do now:**
1. **Fleet routing parity.** Mission Control rows gain the overview's attention routing: needs-attention rows → owning surface (git panel / review / agents), not just `select`/`review`. *Files:* `screens/MissionControlView.tsx`, shared row grammar with `OverviewSections.tsx`. *Tests:* extract the attention-item model to a shared pure helper; unit-test ordering and routing targets.
2. **Lens points at triage.** Board header gains a Beacon Amber attention chip when Fleet has items, linking to Mission Control — the lens points at triage, never duplicates it. *Files:* `screens/KanbanView.tsx`, reuse the shared attention model from #1. *Tests:* pure helper for the count; unit test.

**P1 — moderate:**
3. **One attention language.** Restyle Fleet's needs-attention rows with the Harbor grammar (pod markers, chips, mono meta, truncate+tooltip) — same item model, same look, both levels. *Files:* `MissionControlView.tsx`, `lib/overviewSignals.ts` (shared). *Tests:* shared-helper tests from #1 cover it.
4. **Keel badge unification.** Sidebar `1t · 3r` badge + dirty dots adopt the same chip/dot grammar; tooltips stay. *Files:* `components/Sidebar.tsx`. *Tests:* existing renderer suite.

**P2 — bigger, schedule:**
5. **Board cards with real data.** Shape what a task card carries (title, in-scope repo dots, agent activity, verification state, pin affordance) before tasks land on the board; then implement. *Entry point:* its own `/impeccable shape board` round.
6. **First-run flow.** No-workspaces state: guided add → register → first task. *Entry point:* `/impeccable onboard`.

Every backlog item follows repo standards: pure policy in `lib/` with unit tests, real-git integration tests where behavior changes, docs sync, live verification.

## Open decisions (for the builder, don't invent)

- Fleet keeps its own needs-attention section (recommended, restyled per #3) rather than becoming a pure router — it remains the cross-workspace morning page.
- Board cards: agent activity badges deferred to #5's shape round.
- Whether Harbor's command runner ever moves to Berth (not scheduled; revisit only if Berth gains a persistent command surface).
