# Parallel dispatch (invoke-capable hosts)

Shared PM dispatch contract for **any** host that uses subagent / Task / Agent invoke (Antigravity `invoke_subagent`, OpenCode task tool, Cursor Task, Kimi **Agent** / **AgentSwarm**, Qoder **Agent**, omp **`task`** with **`agent`** / **`tasks[]`**, Codex only when a callable multi-agent / Task tool is actually available). Process SSOT also in `mstar-dispatch-gates`.

If the active host has no callable invoke tool, this reference does not create delegation capability — mark dispatch **`Blocked`** and report to the user. Do not substitute PM-thread or single-session role execution unless the user explicitly overrides harness dispatch for this turn.

## Paste-only failure

Printing `## Assignment` in the main thread **without** matching host invocations is **not** delegation; downstream work **does not start**. Parallel dispatch makes this worse (N Assignments printed, zero invokes).

## Prerequisite vs dispatch turn

- **Prerequisite turn** (optional): `bash` / `read` / `glob` / `grep` to collect facts (`merge-base`, `Review range`, `git rev-parse`, paths). **Do not** emit **any** batch dispatch in this message unless `N = 1` and that single call *is* the dispatch.
- **Dispatch turn** (when `N ≥ 2`): the **first** message that emits **any** dispatch for the batch must contain **all `N`** invocations. If not ready for all `N`, emit **zero** dispatches — finish prep, then one message with **`N`** calls.

## Mandatory order (dispatch turn)

1. Finalize all `N` Assignment payloads (after any prerequisite turn). **Build each invoke entry envelope-first**: set the role-binding field (agy `TypeName` / omp `agent` / Cursor `subagent_type` / OpenCode `subagent` / Kimi·ZCode·Qoder `subagent_type`) + `name` *before* writing the long Assignment body.
2. Count distinct `execute_as` sessions (`N`).
3. Issue **`N` host invocations first** — Antigravity: **`N` `invoke_subagent`** calls with `TypeName` matching `execute_as` (else `self` + C5b); OpenCode: **N `task` tool** calls with **subagent**; Cursor: **N `Task`** with `subagent_type` (JSON field shape → `cursor.md` § Task invoke schema); Kimi: **N `Agent`** calls (each prompt carries **Act as** + skill load; `subagent_type` ∈ {`coder`,`explore`,`plan`} only — see `kimi.md` C5/C5b); Qoder: **N `Agent`** calls with the plugin-qualified role id when available and role-bound prompts (see `qoder.md`); omp: **one `task` call with N `tasks[]`** (or N `task` calls) with `agent` = live-schema role id matching `execute_as` when listed (else generic built-in) + **Act as** / skill load (see `omp.md` C5/C5b); each with one Assignment body. For parallel work, **all `N` tool calls in one assistant message** when the host allows.
4. Optionally post a short **Status Update** after invocations (audit trail only — does not replace step 3).

## Hard rules

- **Emit zero until batch-ready**: if `N ≥ 2` and only one invoke is possible now, **do not** send that one; complete payloads, then **`N` in one message**.
- Do not end the dispatch turn until **`N` invocations emitted**, or mark `Blocked` / `dispatch incomplete`.
- Dual-track implement: **`N = 2` ⇒ two invocations in one message** when parallel is required.
- Status Update on dispatch turns: **`Subagent invokes issued: N`** (must match Assignment count). If Assignments were written but `N = 0` → **`dispatch failed — paste-only`**; fix next message.
- **Per-item field completeness (same severity as paste-only)**: every invocation must carry the role-binding field set to **`execute_as`** — agy **`TypeName`** / omp **`agent`** / Cursor **`subagent_type`** / OpenCode **`subagent`** / Kimi·ZCode·Qoder **`subagent_type`** (Qoder may use its plugin-qualified role or documented generic fallback). A missing field (e.g. omp omitting `agent` ⇒ silent generic `task` fallback) = **dispatch incomplete** even though count = N passes. Sequential **N=1** Review-&-Edit turns are not exempt — re-set the field on **every** dispatch.

## QC default (initial wave)

- **`execution_mode: sdd`**: **N=3** tri-review + branch review-package path → `{SDD_DIR}/review/qc1.md`…`qc3.md` + consolidated.
- **`inline` / override**: **N=1** → `{SDD_DIR}/review/qc.md`.

## QC iteration / SDD (same rule)

Formal iteration Phase 2 uses the same SDD + tri rule — not a separate carve-out.

## QC full tri-review（非 SDD 但显式 tri）

当 plan 为 **`execution_mode: inline`** 或单轨，但 Assignment 仍写 **`qc_mode: full tri-review`** 时：

- Launch `qc-specialist`, `qc-specialist-2`, `qc-specialist-3` in **one** dispatch turn (**N=3**).
- Post-dispatch: verify three distinct agent IDs; on mismatch → invalid dispatch.

（**SDD 默认**已在上一节；本节仅覆盖显式 tri 的非 SDD 场景。）

## SDD implement

- Follow **`mstar-sdd`** § Ready-task scheduling: independent ready tasks run concurrently after per-track worktree and artifact isolation; fresh implementers, one fresh reviewer per task.
- Serialize only actual dependencies, overlapping writers, one sticky session, and integration merges. PM alone updates shared progress.
- When the host only exposes separate asynchronous starts, issue every ready call before waiting for any result; same-message packaging is required only when supported.

## QC targeted re-review (after fixes)

- Assignment: **`QC re-review: targeted — reviewers: <role-ids>`** → **N** = listed seats only (1–3), **one** dispatch turn with **N** invocations.
- Do **not** default to three invocations after a routine fix round. Each listed seat receives only its findings and fix delta; tri seat count never expands review scope.
- Post-dispatch: verify only **dispatched** seats returned; PM updates same bundle `qc-consolidated.md` and durable plan summary (see `mstar-artifacts/references/plan-files-and-reports.md`).

## Self-check before send

1. Required assignments this turn? (`N`)
2. Prerequisite-only message? → **zero** batch dispatches unless `N = 1`.
3. Dispatch message contains **exactly `N`** invocation calls?
4. **Each** invocation carries its role-binding field set to **`execute_as`** (agy `TypeName` / omp `agent` / Cursor `subagent_type` / OpenCode `subagent` / Kimi·ZCode·Qoder `subagent_type`, allowing Qoder's qualified role or documented generic fallback)? A bare `task`/prompt item with no role field = **incomplete**, even at **N=1**.
5. QC initial: **`execution_mode: sdd`** → **N=3**? **`inline`** → **N=1**? Targeted re-review → **N** = Assignment reviewer count?
6. SDD implement → independent ready tasks isolated and concurrent? Sticky resume limited to one sequential owner track?
