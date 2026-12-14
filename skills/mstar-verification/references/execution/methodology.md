# Execution methodology

## Design the observation

1. Start with the goal item and criterion. Name the actor, initial state, operation, expected observable change, forbidden side effects and the smallest plausible wrong result.
2. Reuse a decisive existing check when it reaches that state. Add a boundary, invalid input, retry, cancellation or reordered operation only when it distinguishes the wrong result.
3. Select the evidence kind before choosing a helper: a still for a display or form, a short video for a meaningful flow, a state/durable readback for behavior, or terminal output for a TUI/CLI.
4. Bind the scenario to the authorized environment, build, revisions, data and tool. For a frontend final task, use the plan's named scenario and accepted head; for independent E2E, use the request's named target and scenarios.

## Probe without widening scope

Prefer the project's reusable driver when it can produce the declared kind within the authorized target. Probe the chosen helper's real capability and permissions on a disposable target first. A CLI-driven helper is checked by version, `--help` and one throwaway capture; a GUI-only helper is checked by app version and a short manual launch/record check.

Do not install a helper, open an account, attach to an unnamed session or change the target as a fallback. A sandbox may isolate an authorized run; it may not silently replace the named environment.

## Drive and read back

1. Observe and retain the before state, or state why it is unavailable.
2. Drive only the named steps. Record the reached state, not merely the attempted action.
3. Read the result from the surface and, where the claim concerns persistence or transfer, from an independent durable state or receiving application.
4. Preserve failures, dialogs and partial results. After an interrupting dialog, check whether the action landed before retrying.
5. Record expected and observed results separately, then apply the owning report's outcome vocabulary.

## Keep the evidence kind

Repair a failed capture or report the exact missing capability and bounded recovery. A screenshot is not a flow video; a successful click is not a saved change; a test double is not an installed product. A helper unavailable for one sanctioned fallback leads to repair or `blocked`, never a weaker artifact presented as equivalent.

## Finish

Return the shared observation fields in the owning report, including what the evidence proves and leaves unverified. Do not assign a product score or acceptance verdict.
