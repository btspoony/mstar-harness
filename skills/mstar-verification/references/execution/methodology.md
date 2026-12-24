# Execution methodology

## Design the observation

1. Start from goal/criterion: actor, initial state, operation, expected observable change, forbidden side effects and smallest plausible wrong result.
2. Reuse a decisive check for that state; add boundary, invalid input, retry, cancellation or reordering only to distinguish the wrong result.
3. Select evidence kind before helper: still for display/form, short video for meaningful flow, state/durable readback for behavior, terminal output for TUI/CLI.
4. Bind scenario to authorized environment/build/revisions/data/tool. Frontend finals use the plan's named scenario/accepted head; independent E2E uses the request's named target/scenarios.

## Probe without widening scope

Prefer the project's reusable driver for the declared kind on the authorized target; check capability/permissions on a disposable target first (CLI: version, `--help`, one throwaway capture; GUI: app version, short manual launch/record check). Never install helpers, open accounts, attach to unnamed sessions or change targets as fallback. A sandbox may isolate authorized runs, not silently replace the named environment.

## Drive and read back

Observe and retain the before state or explain unavailability; drive only named steps; record reached state, not attempts. Read the surface and, for persistence/transfer, independent durable state/receiving app. Preserve failures, dialogs and partial results; after a dialog interrupts, check if the action landed before retrying. Record expected/observed results separately; apply the owning report's outcome vocabulary.

## Read in layers

Pass 1 (locate): read `text`, `transcript`, `low` resolution, narrow page ranges, table `visible_cells` or time windows first. Pass 2 (confirm): escalate only contested, failed or to-be-judged pages/frames/cells to `high` resolution or exact range on the same file handle. Slicing narrows window/layer only; keep declared evidence kind (a still never substitutes for a flow video) and original provenance/revision binding; add no engine media transcoding.

## Keep the evidence kind

Repair failed captures or report exact missing capability/bounded recovery. A screenshot is not a flow video; a successful click is not a saved change; a test double is not an installed product. A helper unavailable for a sanctioned fallback means repair or `blocked`, never a weaker artifact as equivalent.

## Finish

Return shared observation fields in the owning report: proven/unverified scope. Assign no product score/acceptance verdict.
