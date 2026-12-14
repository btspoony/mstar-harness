# Browser evidence

Read the current `ego-browser` skill and run its version-matched guide before a browser task. Use the user's authorized tab or a project-owned local context; opening another tab or environment needs matching authorization.

## Still of a display or interactive form

1. Bind the scenario to build/head, input data, viewport, theme and interaction step.
2. Drive the form or interaction in `ego-browser`; keep an interactive surface with it rather than forcing a recorder.
3. Capture the still after the expected state is reached. Pair before/after when the surface changed.
4. Read back the resulting page state. If the claim concerns saving or persistence, add the durable observation; the still alone cannot prove it.

If `ego-browser` is unavailable or refuses the surface, use `agent-browser` or headless Chromium for the same declared still. Record the actual helper and why the primary could not be used. If no sanctioned still helper can reach the surface, repair or block the scenario.

## Flow video

Use an independent Playwright Chromium context for the entire flow. That context drives the first action, acknowledges screencast frames and encodes the clip. Do not pre-drive the scenario in `ego-browser`, attach Playwright to its bridge, or combine captures from different sessions into one flow.

The investigated `ego-browser` 2.2.1 runtime exposes no stable continuous-recording API and its restricted CDP bridge does not route screencast acknowledgements. Treat it as a stills and interaction helper. A declared flow video has no alternate automated recorder: repair the recording capability or block the scenario. A screenshot never stands in for it.

Recordly may be used by a human operator to polish an already captured flow; it is not an agent-invoked fallback.

## Privacy and coverage

Exclude credentials, tokens and personal data from the captured viewport and stored artifact. State which transitions the artifact shows and which states remain unobserved. Static frames cannot establish tab order, persistence or an announced error; request the smallest transition or accessible-state observation for those claims.
