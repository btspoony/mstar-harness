# External review-seat channel

Optional channel for running a PR review round in an independent `mgr` review session (non-delivery) when the current session may use it. Carrier discovery, launch, send, read, timeout/retry, patrol and cleanup are owned once by **`orche/references/channel.md`**; this page carries only the PR-loop round contract.

## When the channel exists

The channel exists only when an authorized `mgr` review session can be reused or the current session holds launch permission (`orche` / `mgr`) and the active host maps to a launcher target whose loaded carrier reports an addressable caller. Otherwise report the missing leg or missing launch permission and use the ordinary in-session review path; a `pm` session never invents a launch right. Load the carrier's own skill before any command; never mix carriers or aim at an unmapped target.

## Dispatch a review round

- The round runs in an `mgr` review session — a lead-identity session that owns the `mstar-audit` `pr` variant's multi-seat pipeline, synthesis, posting, capture and archive. A direct `/amazing-pr-review` card never owns this pipeline and must not be sent as the round prompt.
- Immediately before prompting the channel for each round, record the newest archived report path as that round's baseline; if none exists, record its absence.
- Send exactly one bounded prompt to that `mgr` session: target `pr:<n>`, the optional user-named tier only, and the **explicit Owner publishing authorization** for that PR (or the absence of it — then it is a local-report round with `comments: n/a-not-authorized`). Round 1 goes through the launch path where the channel contract and caller permission allow it; later rounds reuse the same `mgr` session through the send surface.
- Interpret waits by carrier, never by habit: a check-in timeout is not failure — inspect state per the channel contract and never resend. Derive the elapsed upper bound from the resolved tier's wall-clock budget printed by `mstar review budget` (`PR_REVIEW_TIER_BUDGETS`) plus margin, and declare overrun from elapsed time. With no user tier, let the session use the review's own inference ladder; do not add an inferred tier to the prompt.
- The `mgr` review session runs `mstar-audit/references/pr-review.md` exactly: it creates the review worktree, runs seats, synthesizes, posts only when publish-authorized and archives. This channel adds no review rule; when no authorized `mgr` session is reachable, use the ordinary in-session path.
- Keep one channel agent per PR and reuse it across rounds; do not change cwd or create extra spaces/tabs unless the user requested that topology.

## Read the result

- Wait for the channel agent to settle first; `blocked` on an approval/question dialog is the recovery case below, not a review verdict. Use `mstar review report-path` to resolve the review directory, then locate this round's **archived report file** there, asking the settled agent for its actual path if needed; the resolver's next available filename is not an existing result. Apply the round-binding predicate below, including its pre-dispatch baseline, before accepting verdict, tally, `comments:` state or review URL. If binding fails, re-dispatch the round; never accept an older report as this round's result.
- Read agent output only as progress evidence through the carrier's read surface. Alternate-screen truncation can hide content: ask the settled agent to restate the archived report path and read that file directly. Never re-run a review to recover text.

## Round loop obligations

Per round: read the archived report → apply the loop's dispatchability and decision boundaries → route bounded fixes through `mstar-dispatch-gates` § PR feedback ownership (PM only) → implementers commit locally at the existing fix sites → wait for the push gate → push one batch → prompt the same channel agent again after the new head's waves. A later round needs no extra prompt wording: the seat session's own § Re-review finds the prior report for the same target. Preserve prior reports and never rewrite history.

## Supervision boundary

Do not nudge the channel session's seats; that session supervises them itself. Coordinator supervision is only waiting on the channel session and, on overrun, re-reading the report path and declaring elapsed time. A timeout does not prove non-delivery: inspect channel state and the report path, then continue waiting as appropriate; never resend just because a wait timed out.

## Recovery / refusals

- **Skill absent / environment check fails / no mapped target / current session lacks launch permission:** follow `orche/references/channel.md` § Recovery; reuse an existing authorized `mgr` session if one exists, otherwise continue through the ordinary in-session path.
- **Start fails or not-ready:** repair via the carrier's own guidance (name collision, trust dialog, pane not at shell prompt), then retry start once; inspect an occupied terminal instead of starting over it. If unrepairable, report the cause and use the ordinary path.
- **Agent exits or is lost mid-round:** use the round baseline. On loss, read the newest archived report and resume from it only when it is this round's output — its `head:` equals the round's resolved head, its verdict is not `incomplete`, and it is the baseline's successor: a higher `report-rN.md` sequence in the same run directory, or a report whose `supersedes:` names the baseline. A baseline that never existed means any report carrying the resolved head and a non-`incomplete` verdict qualifies. Otherwise open a fresh channel agent under the same layout/cwd rules and re-dispatch the same round.
- **Archived report with `comments: failed`:** keep the local report and its error as the recorded outcome; do not advance the verdict transition. Repair the posting cause and re-dispatch the round.
- **Approval or question dialog:** read the UI through the carrier's read surface and stop for the Owner's decision; state the actual permission/product question and ask the Owner to decide before resuming. Never force past a permission decision or treat channel `blocked` as report `blocked`.

## Cleanup

When the loop ends (`ship it`, user budget or `Blocked`), leave the agent and its transcript in place as evidence. Never close a pane or remove a terminal you did not create, and never stop or restart a shared carrier service. Remove your own channel agent only when the user asks for cleanup. Delete the review worktree only through the existing review cleanup contract; channel cleanup adds no worktree deletion path.
