# ADR: Expose real resource limits and make capped work resumable

Status: proposed — visible resource accounting and resumable capped runs are the selected direction, but limits must be measured per model and route before their values change.
Date: 2026-12-10
Scope: agent budgets, review caps, evaluation timeouts, elapsed-time signals, run outcomes, and resume behavior.

## Problem

Morning Star bounds work without consistently giving the agent the facts needed to pace it. `skills/mstar-harness-core/references/execution-contract.md:56` gives review seats a default of twelve file opens or ten minutes. `skills/mstar-roles/references/project-manager/dispatch-and-assignment.md:156-167` requires either a review `budget` and `return_shape`, or a presence-only `task_budget`. The latter describes one-round capacity but is not an enforced or observable token or time allowance. `scripts/skill-eval/README.md:450-453` documents process termination on timeout, while comparison identity records `timeoutMs`; neither fact is an elapsed-time signal inside the agent's context.

A hidden limit is not a plan. The agent may start work it cannot finish, or stop while time remains. A limit sized for an older model can also cut off a newer model before it completes. The article's experiments show that a visible but undersized budget can cause premature handoff, so visibility alone is not the fix.

Capped work has a second problem: a timeout or exhausted expansion budget can look like a failed task, a completed task, or a reviewer's incomplete verdict. `docs/specs/tooling/skill-eval-measurement.md` distinguishes unknown outcomes and incomplete usage, but the runtime needs an equally explicit contract for elapsed time, cap consumption and continuation. `docs/adr/implemented/process/2026-09-17-bounded-review-seats.md` already distinguishes a truncated review from a failed evidence channel; this record extends resource honesty without changing that verdict rule.

The goal is not larger limits. It is to make limits real, visible where they affect planning, and recoverable when they stop the work.

## Proposal

Treat resource settings as measured per-model configuration. Keep hard limits as backstops and give the agent the resource facts that affect its decisions.

- Every run-ending limit has an owner, a protected purpose, a measurement source and an observable outcome. A limit with no recovery path is a defect.
- Long-running agents and delegated children receive elapsed time from one run start. When a task has a time budget, they receive the remaining time as well.
- Token budgets are shown only when the harness can measure and enforce or account for them honestly. A presence-only `task_budget` is a capacity declaration, not a fake token counter.
- Review seats receive their expansion cap and elapsed time. Reaching the cap stops expansion and preserves the earned verdict with truncated coverage, as the bounded-review contract already requires.
- A run that reaches a turn, time, spend or output cap is recorded as `capped`; a process timeout is recorded as `timed_out`. Neither is silently counted as a normal success or an ordinary quality failure.
- Capped work leaves enough state to resume: completed units, current position, unfinished scope and the evidence already earned. Resume continues from that state rather than replaying completed work.
- A sub-agent that reaches its budget can be resumed with the remaining task and its existing context where the host supports it. If the host cannot resume, the result says so and the lead chooses a new bounded assignment explicitly.
- Limit values are calibrated from observed distributions on the target model and route. Removed or raised limits are measured for success, protected-risk failures, total usage and latency; they are not chosen from prose intuition.
- Cache-hostile per-turn clock text is appended through the host's supported mechanism, not inserted into earlier messages or a rebuilt system prompt.

This proposal does not prescribe a universal timeout, token count or file-open cap. It makes the existing values measurable and recoverable first. A value changes only with evidence or because the target platform rejects it.

## Alternatives considered

- **Keep limits hidden and tune them when runs fail.** Preserves simple prompts but gives the agent no chance to pace work and makes cap-induced failures hard to distinguish from quality failures. Rejected.
- **Show every static limit as a countdown.** Improves visibility but can make an undersized or stale number an early-stop instruction. Rejected without measurement and enforcement/accounting.
- **Remove limits so the model can always finish.** Avoids premature stops but removes protection against runaway cost, stalled tools and unbounded parallel work. Rejected.
- **Record every cap as a generic failure.** Simple to aggregate but conflates a recoverable resource stop with a wrong result and encourages retries from scratch. Rejected.
- **Visible, measured, recoverable limits (this proposal).** Keeps hard backstops while giving the model planning facts and the operator a truthful outcome. Chosen.

## Acceptance criteria

- Each enforced run-ending limit names its owner, purpose, measurement source and recovery operation.
- Long-running lead and child contexts expose elapsed time from a shared origin; time-budgeted tasks expose the remaining allowance.
- Review caps remain expansion stops and preserve the existing truncated-coverage verdict semantics.
- Evaluation and runtime reports distinguish `completed`, `capped`, `timed_out`, infrastructure failure and quality failure; capped or timed-out units do not count as verified passes.
- A capped unit resumes without repeating completed units or losing earned evidence; an unresumable host reports that limitation explicitly.
- A budget sized below observed task demand has a documented continuation path and does not produce a false completion claim.
- Same-model before/after measurements cover cap frequency, premature stops, resume success, total usage, success rate and latency.

## Risks

- **Visible budgets can cause early stopping.** Size them from observed work, test the effect, and provide continuation; do not infer that a larger visible number is always better.
- **Clock injection can invalidate conversation prefixes or caches.** Use host-supported append-only signals and verify resume behavior on each target host.
- **Resume can duplicate side effects.** Resume skips only verified completed units and carries operation identity; interrupted work is revalidated before it is repeated.
- **A hard cap may still be too small.** Keep the recovery operation in the same change as the cap, and record `capped` rather than hiding the shortfall.
- **Different hosts expose different clock or usage data.** Report unavailable measurements explicitly; never synthesize a countdown from an unrelated estimate.
- **More resource telemetry adds context.** Keep it compact and relevant to the current run, and measure its cost alongside the work it governs.

## References

- [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) — undersized token budgets and no sense of time.
- [Claude API harness-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/harness-audit.md) — measured caps, countdowns, elapsed time and resume.
- `docs/specs/tooling/skill-eval-measurement.md` — current usage, outcome and comparison identity limits.
- `docs/adr/implemented/process/2026-09-17-bounded-review-seats.md` — current review budget and truncation semantics.
