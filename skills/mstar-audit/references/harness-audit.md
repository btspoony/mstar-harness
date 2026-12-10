# Harness Audit Variant

Audit the code around the model: loop limits, tools and results, context management, subagents, injected text, request settings and session lifecycle. Load `model-fit-audit.md` first; it owns assumptions, provenance, action vocabulary and reporting.

## 1. Inventory and existing evidence

Map every component that shapes what the model sees, may do or is stopped by:

- Loop caps, stop conditions, refusal/empty-response handling and interrupt/restart behavior.
- Tool loading, preconditions, result formatting, truncation, errors and long-running completion delivery.
- Compaction, context resets, session rotation and history edits.
- Subagents, reviewers, specialists, spawn limits and blocking handoffs.
- Reminders, diagnostics, dates, elapsed time and token counts.
- Model, thinking/effort, output limits, tool choice, cache, retry and streaming settings.
- Session-start/resume side effects.

Read retained logs for counts by billing class, cache hit rate, turns, tool calls/errors and capped or truncated outcomes. Never quote raw log lines. Read a stated sample of transcripts for repeated failures, workarounds, parameter misuse and agent-reported tool confusion; count affected runs without quoting user content.

If usage is not attributable or model identity is not observed, say so. Missing accounting is itself a candidate finding; do not fabricate totals.

## 2. Component classes

Apply the shared four classes before scanning patterns. A cap or timeout is a measured value: name the target-model distribution that should set it. A permission check, staleness check or recovery fact stays.

## 3. Harness pattern groups

### Guards the model may now supply

Look for read-before-edit gates, mandatory todo/think tools, fixed sprint resets, intermediate reviewers, specialist stages and every-tool-loaded startup. Remove only with target-model evidence and a surviving permission or control owner.

A check against written completion criteria is not a verification ritual. A reviewer that enforces a written safety/security policy is a control, not a quality reviewer.

### Per-model settings

Delegation nudges and mandates, verification text, progress cadences, autonomy appends and tool-use/batching reminders are re-set, not deleted wholesale. A standing mandate becomes a statement of when delegation pays. Code that always spawns a child makes the child optional to the model or records why the fixed spawn is required.

### Mechanics and resource signals

Check hidden or undersized turn/time/spend/output caps, single-request timeouts, carried-over effort settings, output limits that exclude thinking, disabled thinking, history edits, context countdowns and task budgets without continuation.

The model needs real elapsed time and any budget it must plan around. A visible but undersized budget can stop work early; size it from observed demand and provide resume. Record capped and timed-out runs distinctly from success and quality failure.

### Model-independent defects

Check cache-breaking volatile prefixes, silent truncation, fixed-string errors, failures that look successful, per-line result overhead, text-parsed tool calls, compaction triggers, empty accepted turns, contradictions between prompt and implementation, and start/resume code whose side effects are not safe to repeat.

Prefer code over prose when code can enforce the fact. Keep hard limits as backstops and pair every refusal with its supported recovery.

### Worth adding

Only when the repository's workload justifies it:

- An unattended-run tool for reporting a broken task/environment, with no secrets and a fixed acknowledgment.
- The date when task correctness depends on it.
- Elapsed time for long or latency-sensitive runs, shared by lead and children.

## 4. Harness keep list

In addition to the shared keep list:

- Deterministic checks, security layers and permission gates stay where they run.
- A check of written completion criteria stays; a review of every step does not.
- A current measured win stays until new evidence changes it.
- Exact fragile-operation scripts and host protocol adapters stay.
- Unknown resource measurements stay unknown; never synthesize a countdown.

## 5. Report

Use the shared report and `dx` category, with `Assumption` and `Tuned for` on each finding. The proposed diff labels each hunk mechanical or behavioral. `measure` findings name the metric and experiment but do not change a value. `re-set` is allowed only when the target's own documented contract rejects the current value.

The audit does not run the harness or call a model. Its verification handoff names the real-task cohort, baseline repeats, protected-risk cases and cost approval needed before adoption.
