# Tool selection

Select by **surface + claim + declared evidence kind**, in that order. External helpers are optional and remain outside the `mstar-*` load order.

| Surface and claim | Preferred practice | Decisive evidence or limit |
|---|---|---|
| Web display or interactive form | `ego-browser` | Pair viewport, theme, data and step. A still can show clipping, not keyboard order or persistence. |
| Web flow requiring video | Independent Playwright Chromium context | One context drives and records from the first action. No pre-driving in another browser and no still substitute. |
| Web still fallback | `agent-browser`, then headless Chromium | Only when the primary is unavailable or refuses the surface; keep the declared still and disclose the helper. |
| Native desktop or cross-app handoff | CUA Driver (`cua-driver`) | Fresh window/accessibility state and the receiving application's result. Focus alone does not prove transfer. |
| Electron renderer plus native shell | Authorized CDP driver plus CUA Driver | Correlate renderer and native observations with the same input and session. DOM alone cannot prove a native save. |
| TUI | PTY at a stated size | Keys plus resulting screen, focus and relevant durable state. |
| Noninteractive CLI | Direct invocation | Arguments, exit status, streams and relevant durable effects. |
| API or plugin | Isolated request/state readback, or authorized host load and invocation | Compare identities and counts across retries. A fixture cannot establish installation or live-provider behavior. |

## Selection procedure

1. Name the claim and evidence kind. If the claim needs persistence, transfer or a transition, include the corresponding readback.
2. Use the project's existing driver when it reaches the authorized surface and produces that kind.
3. Probe the selected helper on a disposable target. Read its current skill/guide before use; do not copy vendor commands into this skill.
4. If it refuses, use only a sanctioned fallback for the **same** surface and kind. Otherwise repair the capability or report `blocked` with the missing prerequisite.

## Limits

- Recordly is optional manual GUI recording/editing, never an automated fallback or load-order dependency.
- A sandbox is an isolation option, not a different verification target.
- A browser helper cannot establish a native desktop, installed plugin, device or deployed-environment claim.
- Tool versions and capabilities change. Version-specific observations belong in the run record, not in a permanent role rule.
