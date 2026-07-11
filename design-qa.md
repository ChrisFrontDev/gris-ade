# Agent session history design QA

- Source visual truth: `/var/folders/sk/18hkmk9d5ll1bf4hfg3cd9yw0000gn/T/codex-clipboard-57a169fb-6f8b-4212-8f3a-bdf24a38c6f2.png`
- Implementation screenshot: `/var/folders/sk/18hkmk9d5ll1bf4hfg3cd9yw0000gn/T/orca-computer-use/47165c57-ac2d-4ce7-bc94-86444f016518-screenshot.png`
- Viewport: 1620 × 1018 logical pixels at 2× density; the sidebar region was normalized to 678 × 720 for comparison.
- State: dark theme, `feat-improve-agent-sessions` task selected, Agents panel open, three exited sessions, all rows collapsed.
- Full-view comparison: `/tmp/agent-history-comparison-final.png`
- Focused comparison: the complete source is already a readable, tightly cropped sidebar component, so the normalized full component is also the focused comparison. No smaller crop was needed to inspect typography, icons, spacing, pills, or separators.

## Findings

- No actionable P0, P1, or P2 mismatch remains. The implementation preserves the source hierarchy: prominent title, two-line conversational summary, agent/activity/age metadata, context pills, divided full-width rows, and a right-aligned action cluster.
- [P3] Context wording intentionally differs. The source uses product-specific labels such as `Current worktree`, `main`, and a named prompt; Gris ADE shows its actual branch and repository identities. This is real data, not visual drift, and should remain.
- [P3] Gris ADE uses the existing application font, color tokens, Lucide controls, and `AgentLogo` assets. Their stroke and optical weight differ slightly from the reference, but using the established design system keeps the panel consistent with the rest of the product.

## Required fidelity surfaces

- Fonts and typography: existing sans/monospace system preserved; title weight, two-line truncation, small metadata hierarchy, and relative-time treatment match the reference intent.
- Spacing and layout rhythm: full-width separators and compact row cadence match after the density correction below. The 320 px minimum opening width prevents the four actions from crowding the title.
- Colors and visual tokens: existing dark panel, muted foreground, border, hover, agent-logo, and repository-hue tokens are used consistently; contrast remains readable without introducing a foreign palette.
- Image quality and asset fidelity: there are no raster images in this component. Existing vector icon-library controls and the product's provider logo component remain sharp at 2× density; no placeholder or handcrafted asset was introduced.
- Copy and content: Claude rows prefer the provider's structured title, latest assistant message, and message count. Honest fallback copy remains for sessions without provider-native conversation data, while raw terminal capture stays accessible.

## Comparison history

1. Initial comparison: `/tmp/agent-history-comparison-before.png`
   - [P2] Rows were visibly taller than the reference, reducing history density and cutting the third row's metadata above the fold.
   - Fix: reduced row vertical padding from `py-3` to `py-2` and tightened the metadata and pill gaps from `mt-2` to `mt-1` in `AgentPanel.tsx`.
2. Post-fix comparison: `/tmp/agent-history-comparison-final.png`
   - The divider cadence and above-the-fold density now align with the reference without shrinking the action targets or forcing single-line previews.
   - No P0/P1/P2 findings remain.

## Primary interactions tested

- Expand/collapse exposes status, scope, start time, and end time.
- Overflow opens an anchored, keyboard-dismissible menu with terminal, transcript, and worktree actions; unavailable live terminals are disabled.
- Transcript action opens the durable read-only transcript tab. Claude sessions default to the structured user/assistant conversation and expose terminal replay as a secondary mode.
- Task-scoped filtering, refresh, and repository/branch labels remained visible throughout the pass.

## Implementation checklist

- [x] Match row hierarchy and divided-list structure.
- [x] Add preview, activity, relative time, and context pills.
- [x] Wire transcript, live terminal, expand/collapse, overflow, and reveal actions.
- [x] Keep narrow-panel behavior readable while preserving manual resize.
- [x] Verify source and implementation together after the density fix.

## Structured Claude follow-up QA

- Built application was launched against an isolated copy of the real Gris state/session history so the user's running Codex terminal remained uninterrupted.
- The target history row exposed `Identify current model`, the Claude response preview, and `2 msgs`.
- Opening the row produced a tab labeled `Identify current model · transcript`, selected `conversation`, and rendered both `You: which model are you?` and Claude's Opus 4.8 response.
- The adjacent empty Claude launch retained its fallback title/byte count and did not claim the structured conversation.

## Follow-up polish

- A Codex provider-native adapter can adopt the same transcript contract later; Codex currently retains the raw-terminal fallback.

final result: passed
