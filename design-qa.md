# Orca Agents panel clone — design QA

- Source visual truth: `/var/folders/sk/18hkmk9d5ll1bf4hfg3cd9yw0000gn/T/codex-clipboard-0cb6c169-dff1-4e72-8f83-cb51e2f88a5f.png`
- Implementation screenshot: `/var/folders/sk/18hkmk9d5ll1bf4hfg3cd9yw0000gn/T/orca-computer-use/0a9208be-1873-4136-bba4-f620ac5ab254-screenshot.png`
- Viewport: 1440 × 900 logical pixels at 2× density. The saved Gris panel was manually wider than the 349 px source panel; comparisons preserve pixel density and pad the narrower source instead of stretching it.
- State: dark theme, `feat-improve-agent-sessions` selected, Agents panel open, `qual é o seu modelo ?` and `Identify current model` expanded with provider-native turns.
- Initial full-view comparison: `artifacts/design-qa/comparison-initial.png`
- Final normalized comparison: `artifacts/design-qa/comparison-final-half.png`
- Final focused comparison: `artifacts/design-qa/comparison-focused-final.png`

## Findings

- No actionable P0, P1, or P2 mismatch remains. The implementation matches the source hierarchy: workspace count header, flat divided session rows, two-line collapsed summaries, provider/activity/age metadata, title-level expand and overflow controls, inset `Latest turns` card, message cards, and Resume/View Log footer.
- [P3] The implementation panel is wider because Gris preserves the user's manually resized sidebar. The component remains responsive down to its 320 px opening minimum; the source is approximately 349 px wide.
- [P3] Gris adds explicit lifecycle text and state color to collapsed metadata. This intentional deviation preserves the product requirement to distinguish Working, Needs input, Finished, Failed, and Interrupted without relying on color alone.

## Required fidelity surfaces

- Fonts and typography: system sans is preserved. Workspace/session headings, uppercase message labels, message body, metadata, truncation, line height, and optical weights now match the source density after the typography correction.
- Spacing and layout rhythm: header height, full-width separators, row cadence, 12 px inset cards, message gaps, radii, footer division, and action padding align with the source. Wider wrapping differences are expected at the saved Gris panel width.
- Colors and visual tokens: near-black panel/card layers, low-contrast borders, muted metadata, bright primary action, and hover/focus treatments match the source while using Gris tokens.
- Image quality and asset fidelity: the reference contains no raster imagery. Gris uses its existing provider logos and installed icon library; no placeholder, CSS-drawn, inline, or generated asset was introduced.
- Copy and content: source titles/messages are reproduced from real provider history. `Latest turns` contains only matched provider messages. `View Log` names the raw terminal path explicitly.

## Comparison history

1. Initial comparison: `artifacts/design-qa/comparison-initial.png`
   - [P2] Gris session titles, collapsed rows, and message bodies were visibly larger than the source, making each session too tall.
   - Fix: reduced workspace/session headings by 1 px, tightened title-row and collapsed metadata spacing, and reduced conversation body type while retaining accessible action targets.
2. Post-fix comparisons: `artifacts/design-qa/comparison-final-half.png` and `artifacts/design-qa/comparison-focused-final.png`
   - The focused `Identify current model` comparison confirms matching title hierarchy, inset-card geometry, message labels, footer division, button treatment, and compact vertical rhythm.
   - No P0/P1/P2 findings remain.

## Primary interactions tested

- Workspace and session expand/collapse controls expose correct accessibility state.
- Expanding structured Codex and Claude sessions loads only provider-native messages and shows the latest three turns.
- Overflow exposes live terminal, conversation, terminal replay, and reveal actions with unavailable actions disabled.
- Panel navigation exposes Files/Git/Agents plus refresh.
- Provider resume argument construction and unsafe-ID rejection are covered for Claude and Codex in `tests/agents/spawn.test.ts`.

## Implementation checklist

- [x] Match workspace header and count.
- [x] Match collapsed and expanded accordion states.
- [x] Render provider-native Latest Turns without raw-terminal fallback.
- [x] Wire Resume in Worktree and View Log.
- [x] Preserve explicit lifecycle states.
- [x] Verify the implementation against the supplied reference after density correction.

## Follow-up polish

- P3 only: a future iteration could add the reference tooltip treatment for the compact top Resume button.

## Header placement correction

- User correction source: `/var/folders/sk/18hkmk9d5ll1bf4hfg3cd9yw0000gn/T/codex-clipboard-2cc1df82-976c-4ea9-abd7-ab2dcaf883c6.png`
- Verified implementation crop: `artifacts/design-qa/agents-header-controls-final.png`
- The Files/Git/Agents switch and refresh action are fixed in the workspace header above the scroll container. The bottom floating panel-navigation control was removed, and the Orca session rows were unchanged.

## Contextual toolbar placement correction

- User correction sources: `/var/folders/sk/18hkmk9d5ll1bf4hfg3cd9yw0000gn/T/codex-clipboard-9943de6e-1565-473a-80f0-f78cb352c4da.png` and `/var/folders/sk/18hkmk9d5ll1bf4hfg3cd9yw0000gn/T/codex-clipboard-b3ce2580-0b6c-4f1e-aad1-e40827f34fa8.png`
- Verified Agents crop: `artifacts/design-qa/agents-two-row-header-final.png`
- Verified Files crop: `artifacts/design-qa/files-two-row-header-final.png`
- The title and Files/Git/Agents switch stay in the first fixed row. Agent refresh/count and File create/create-folder/refresh controls now occupy a dedicated second row directly below the text, before panel content. No session-row or file-tree behavior changed.

final result: passed
