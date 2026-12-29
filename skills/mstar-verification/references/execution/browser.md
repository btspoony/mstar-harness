# Browser evidence

Read the current `ego-browser` skill and version-matched guide before browser tasks. Use the user's authorized tab or project-owned local context; another tab or environment needs authorization.

## Still of a display or interactive form

1. Bind scenario to build/head, input, viewport, theme, and step.
2. Drive the surface in `ego-browser`; keep it interactive rather than forcing a recorder.
3. Capture to `{HARNESS_DIR}/evidence/<workflow-id>/{prototype,base,cp-<k>}/<attempt>/captures/<scenario-id>.png` (never `{SDD_DIR}/`); with `prototype_file` always capture prototype baseline, and pair Base/CP unless `base_status` is `feature-absent` (`--base-reason`) or `not-applicable`.
4. Read back state; stills alone cannot prove persistence.

Producer stills feed Evaluation sequentially; confirmed-prototype UI packs `--surface visual` with prototype/base/CP stills.

If `ego-browser` is unavailable or refuses, use `agent-browser` or headless Chromium for the same still, record why; else repair or block.

## Flow video

Use an independent Playwright Chromium context for the full flow (drives first action, acknowledges screencast frames, encodes clip). Never pre-drive in `ego-browser`, attach to its bridge or splice sessions.

`ego-browser` 2.2 lacks stable recording and drops screencast acks; use it for stills/interaction only. Flow videos have no fallback: repair or block (never substitute still). Recordly is human-only polish.

## Privacy and coverage

Exclude credentials, tokens, personal data. Note observed transitions and unobserved states; static frames cannot prove tab order, persistence or announced errors — add the smallest transition or state check.
