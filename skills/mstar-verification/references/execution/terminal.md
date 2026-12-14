# Terminal evidence

## TUI

1. Run the authorized program in a PTY at a stated terminal size, locale and relevant environment. Use isolated home/config/data directories when the program persists state.
2. Observe the initial screen and focus. Send keys or input through the PTY, not by writing application state directly.
3. Read the resulting screen or accessibility state after each meaningful transition. Include focus, selected row, dialog, status line and error text that distinguish the expected outcome.
4. Verify persistence or side effects through the program's documented state location or an independent readback. A redrawn success screen alone cannot prove a saved change.
5. Record the keys, terminal geometry, reached states and artifact references. Redact secrets and personal data from both the capture and command line.

Resize and rendering differences are evidence conditions, not product defects by themselves. Repeat only the affected scenario at the required size.

## Noninteractive CLI

Invoke the command directly with its exact arguments, working directory, environment identity and stdin. Record exit status, stdout/stderr and relevant durable effects. Distinguish a zero exit with a wrong result from a nonzero exit that correctly rejects invalid input.

For retry or idempotency claims, compare durable identities and counts before and after replay. A distinct valid request must still succeed; repeated success messages do not establish exactly-once behavior.

## Recovery

If the PTY or runner cannot reach the required state, repair the runner or report `blocked` with the missing capability. Do not replace an interactive claim with a unit test of an internal function and present it as terminal proof.
