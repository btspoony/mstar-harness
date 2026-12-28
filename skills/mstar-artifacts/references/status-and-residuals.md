# ACTIVE execution state and issue fields

> **Load order (same as other `mstar-*` skills):** Before changing SSOT / residual fields using this reference, Read **`mstar-harness-core`** (SKILL.md; same-repo branches and worktrees → **`mstar-branch-worktree`**). On conflict, **`mstar-harness-core` wins**; skill index in that SKILL.md.

ACTIVE execution authority is `{HARNESS_DIR}/store.db` only (CAS transactions + receipts; no file execution route, no legacy import; see `references/plan-workflow-lifecycle-contract.md` and `docs/migration-6.0.md`). Root `status.json`, `{WORKFLOW_DIR}/<id>/snapshot.json` and legacy project registers are retained history only. To recover after losing a store, restore documents from Git and work items from collaboration, then run `mstar store init`.

- **ACTIVE root register** — `execution_registry` + `execution_meta.root_updated_at` (read via `mstar status validate`, no path; closed via `mstar workflow close`).
- **ACTIVE workflow / plan state** — `execution_*` tables (read via `mstar plan status` / `mstar status validate`). Workflow-wide delivery merge exclusion is `execution_integration_leases`; per-row execution leases are removed.
- **Persist surface** — `mstar persist` and engine `ArtifactKind` accept `review` and `json` only; `mstar harness init` does not write `status.json`.

Canonical definitions → **`mstar-artifacts` SKILL.md**; this reference covers **ACTIVE fields, severity, issue lifecycle and engine-check commands**. Chat-only findings cannot be inherited reliably; capture/closure authority → **`mstar-collaboration` § Issue capture**.

**Cross-clone handoff** (default git policy): promote durable decisions/residuals into tracked `.agents/AGENTS.md`, `{KNOWLEDGE_DIR}/**`, `{SPECS_DIR}/**`, and root `CONCEPTS.md` / `STRATEGY.md` — never rely on `status.json` / `workflows/` / `notes/` / `plans/`.

## Issue capture and open items（capture duty pointer）

**Canonical capture duty（唯一权威，逐字文本）→ `mstar-collaboration`「Issue capture」（issue-store contract §6）。** 本文件不复述该契约；下面是 artifacts 侧的**落点应用**。

- **谁捕获**：确认该结论的席位 —— PM 席位（dispatch/consolidation、bounded verification、iteration close）与 PR-review 轮次 Stage 3 的 main agent。Leaf audit/review 席位**只回证据，不写 store**。
- **open 侧映射**：residual **open** 登记 → issue capture（计划内 `mstar plan issue-add`，计划外 `mstar issue add`）；同一 finding 再次出现 → `mstar issue occurrence` 追加 occurrence，**不**新开第二个 issue。本文 § Residual findings 的 `severity` 枚举就是 issue 的 `severity` 枚举。
- **close 侧映射**：residual 关闭（`resolved` / `waived` / `duplicate` / `superseded`）→ issue 终态处置，由契约 §4 的关闭权威执行；`findings cleanup` 的 open 项是该 plan 的 **linked open issues**（`mstar plan findings-cleanup <plan-id>`）。
- **激活边界**：collaboration lane 的 issue store 接受普通捕获/查询并作为唯一权威，仅在 ACTIVE authority 下（staged 时拒绝 `store.not-active`）；file-era register 是迁移历史，当前构建不读写。

## Workflow Close Out and delivery

Procedure → `references/workflow-close.md`; declaration, seam S3 and discard semantics → `references/plan-workflow-lifecycle-contract.md` §1/§4a/§4g/§4h/§6:

- **Completed close** (`mstar workflow close --workflow <id>`): one store transaction writes terminal state and unregisters (omits `--session-ref`/`--operation` when caller identity is unambiguous; caller role `coordinator` still required; refuses dangling merge exclusion or non-`Done` row; preserves `failed`/`stopped`).
- **Delivery evidence & seam S3**: record compound or optional `merge.commit` via `mstar workflow evidence --workflow <id> --file <absolute-json>` (idempotent, refuses terminal lifecycles). Advisory/soft-landing/refusal codes (`delivery.compound-advisory`, `delivery.merge-unverified-locally`, `PHASE6_DELIVERY_MERGE_UNPROVEN`, `PLAN_DELIVERY_*`) and `failed`/`stopped` exemption → lifecycle contract §4g + §6; post-close probe → `mstar workflow status --workflow <id> --close-check`.
- **Declaration / discard / physical cleanup**: `mstar plan run` declares delivery kind explicitly (never inferred); `mstar workflow cleanup --workflow <id> --reason <text>` discards terminal rows (re-reads promotion facts only, never Git/docs/issues); physical worktree cleanup runs separately per `mstar-branch-worktree`.


## Fail-loud handoff contract

Findings must pass engine validation **before** they are captured: the capture path (`mstar issue add` / `mstar plan issue-add`) validates the capture input at the domain boundary and refuses a malformed submission (exit 1, nothing written) — a capture never degrades into a silent partial write.

Register files remain replacement-retired writer targets (`coordination.store`).

dsh-derived findings map their keys per the engine-residual validation verification spec §5; dsh keys never enter the schema.

---

## Residual findings: `severity` (SSOT, machine field)

Each captured issue's **`severity`** must be from this enum. QC report Markdown **Critical / Warning / Suggestion** are **section titles** — **do not** copy them verbatim into JSON `severity`.

### 1. Allowed values

Only these five, **lowercase English**:

`critical`, `high`, `medium`, `low`, `nit`

### 2. Total order (heavy → light)

`critical` > `high` > `medium` > `low` > `nit`

- `nit` is the lowest severity.
- **Refused** in JSON: `warning`, `Major`, non-English, or any value not listed. `validateResidual` reports `status.residual.invalid-severity` and lists the accepted values (`critical | high | medium | low | nit`).

### 3. Meaning and gate relationship

| `severity` | Meaning |
| ---------- | ------- |
| `critical` | **Unsafe to ship, reachable on the normal path in this change/merge** — correctness bug, security hole, data loss, or broken public contract whose unsafe outcome can be triggered there; merge-blocking. Maps to review **Critical** findings. |
| `high` | Not blocking — a **concrete** unsafe-to-ship defect with narrow reach or already mitigated, **or significant tech debt**; never a theoretical or rare-edge candidate the default finding bar excludes. Fix, escalate, or open a residual with PM follow-up. |
| `medium` | Should address this or next milestone; a substantive non-blocking normal-path issue, or another concrete non-blocking item; may be open residual. |
| `low` | Small impact, cheap fix; may be open residual. |
| `nit` | Informational, non-blocking findings. |

Summary vs unified review: unresolved **`critical`** → usually `Request Changes`; **`high`** often “fix or explicit decision before merge”; **`medium` / `low` / `nit`** may ship with residual tracking (final verdict belongs to the selected review round or activated acceptance owner).

### 4. Review report section → JSON `severity`

Grade by **what would happen if the finding is true**, never by how uncertain you are. Whether a finding blocks turns on whether its unsafe outcome is **reachable on the normal path in this change/merge** — the axis defined in §3 — and not on the report section (Critical / Warning / Suggestion) it was filed under; the filing is a routing hint, not a severity decision. Two classes reach `high` or above: (a) **unsafe to ship** — correctness, security, data loss, broken public contract → `critical` / `high` even at low confidence; (b) **significant tech debt** → `high`. Everything else stays below: documentation accuracy, citations/line numbers, naming, wording, and test polish are `low` / `nit` — including inside a normative document — **unless the defect would itself drive an unsafe outcome**, in which case it follows the same reachability axis. Reportability comes first: the default finding bar (`mstar-audit/references/finding-format.md` § What disqualifies a finding) excludes theoretical and rare-edge candidates before any band is assigned.

When capturing an issue from a review report:

| Report Findings section | JSON `severity` |
| ----------------------- | --------------- |
| **Critical** | Default `critical`. PM may record `high` only when the §3 axis puts the concrete unsafe outcome off the normal path (narrow reach or already mitigated), with the reasoning stated in `title`/`scope`. |
| **Warning** | `medium` for ordinary substantive non-blocking items. A security/correctness/data finding follows the same §3 axis as the **Critical** row: `high` when the concrete unsafe outcome is off the normal path (narrow reach or already mitigated), `critical` when it is on it — note the Warning filing in `title`/`scope`. |
| **Suggestion** | `low` or `nit`: substantive improvement → `low`; purely informational → `nit`. |

**Common mistake:** report **Warning** is not a valid `severity` string; there is no `warning` in the enum.

### 5. Cross-chain vocabulary (one axis, five severity values)

The blocking judgement is decided **once**, on the §3 axis, and reportability comes first: the default finding bar (`mstar-audit/references/finding-format.md` § What disqualifies a finding) excludes theoretical and rare-edge candidates before any band is assigned. Each chain's label set is a different projection of that one decision — map by **axis band**, never by label shape:

| Blocking judgement (§3 axis) | issue `severity` | PR-review merge class | unified review report section | L2 task review |
| ---------------------------- | ------------------- | ----------------- | ---------------------- | -------------- |
| **Blocking** — unsafe outcome reachable on the normal path in this change/merge | `critical` | `must-fix` (implementation) · `may-fix` (tests / docs) | **Critical** | `Critical` |
| High impact, non-blocking — concrete unsafe-to-ship defect with narrow reach or already mitigated, or significant tech debt (never a theoretical/rare-edge candidate) | `high` | `should-fix` (implementation) · `may-fix` (tests / docs) | **Warning** | `Important` |
| Substantive, non-blocking normal-path issue | `medium` | `should-fix` (implementation) · `may-fix` (tests / docs) | **Warning** | `Important` |
| Small and cheap | `low` | `may-fix` (implementation or tests) · `nit` (docs) | **Suggestion** | `Minor` |
| Style / naming / wording | `nit` | `nit` (implementation, tests or docs) | **Suggestion** | `Minor` |

`may-fix` is not a band of its own: it is the PR-review projection's surface-capped class. The surface cap changes **only** the PR-review class — it never lowers the `severity` the issue is captured at, so a documentation finding at the blocking band is recorded as `critical` even though the PR-review chain classes it `may-fix`. Capture the issue at the band the finding earns, not at the class label.

**A cross-chain translation never changes the judgement** — a label is a projection of the axis, so moving a finding between chains must not promote or demote it; the PR-review `may-fix` surface cap is a projection rule, not a demotion.

---

## Findings cleanup modes

Plan-level policy for whether non-blocking QC/PM Acceptance findings may remain as **open issues linked to the plan** or must be cleared in the current plan session.

### Effective coordinator configuration

Ordinary prepare records cleanup `zero-residual | allow-residual` (new-row default `allow-residual`; reprepare preserves omitted `findingsCleanup` and revises explicit values). Leaf Assignments mirror the policy for evidence duties only.

| Context | New-row default |
| ------- | --------------- |
| Formal iteration Phase 2 | `allow-residual` (explicit opt-in to `zero-residual` via prepare) |
| Standalone `pm`, hotfix, `Execution mode: inline` | `allow-residual` |

### `zero-residual` (clean-session)

Intent: clear findings in the current plan session whenever possible. Open items only for **true blocker-defers**.

1. After QC: default path is **fix-now + targeted re-review**, not `Approve with residuals`.
2. Do **not** capture an open issue for items that can be fixed in this session.
3. **Low-impact findings**: fix in-session **or** drop with no capture when no tracking is needed; do not capture style-only findings.
4. **`Approve with residuals`** only when every remaining open item is a true blocker-defer (Tracked Follow-up Gate written) — **except `critical`** (unsafe outcome reachable on the normal path in this change/merge, §3): a `critical` is fixed now, or the risk is explicitly accepted and the issue is **closed** per item 6, never left open as the approval's remaining item.
5. **True defer** only: external dependency; product/scope decision for a later iteration; or explicit **current-turn** user defer — plus Tracked Follow-up Gate.
6. **`waived` / `risk-accepted`**: still require PM + user/architect alignment; **close the issue** (do not leave it open). Prefer a cheap fix over waive-as-shortcut.
7. Plan **Done**: prefer **no open issue linked to the plan**. If any open issues remain, **every** one must be blocker-defer with the Tracked Follow-up Gate written and none may be `critical` (item 4); otherwise keep `InReview` / `Blocked`.

### `allow-residual`

Non-blocking open issues — `severity` below `critical` on the §3 axis — may ship with open items and `Approve with residuals` when no unresolved `critical` remains. This is the default mode (see Defaults above; `zero-residual` is the explicit opt-in). Capture and disclosure are hard duties under `allow-residual` — they replace the speed-vs-discipline tradeoff, not the audit trail:

1. **Capture before InReview exit**: every remaining open finding is captured as an issue **linked to this plan** with machine-enum `severity` before the plan leaves InReview (→ § Issue capture above).
2. **Disclose on every decision surface**: every consolidated QC decision, Completion Report, and Status Update states the open-item situation — the list, each issue's `severity`, and its tracking location (issue id). Silence about open findings is a gate violation, not a style issue; when nothing is open, say `N/A — none open`.
3. **Critical still blocks**: an unresolved `critical` blocks `Approve`; `medium` / `low` / `nit` may be captured and carried (fix-now remains preferred when cheap).
4. **Close-time disclosure**: close-time artifacts carry the same open-item list with `id` + `severity` + tracking location + blocker-defer flag — each plan's durable `## Review Gate Summary` (main plan), the iteration compass `## Quality Gate Summary`, and the PR delivery body (`N/A — none open` when empty). A close without these disclosures is not a close. Disclosure does not override critical-blocking, explicit `zero-residual` requirements, or the §4 closure authority: terminalizing a workflow never silently closes its open findings. `mstar issue tech-debt` remains the cross-iteration visibility rollup.

> **Engine check:** run `mstar plan findings-cleanup <plan-id> [--mode zero-residual|allow-residual]` (engine `findingsCleanupGate`) to enforce the mode above against the **open issues linked to the plan** in the collaboration lane. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

---

## Execution plan-row fields

`id/title/file` and spec/iteration metadata are prepare-frozen inputs (`execution_inputs.input_pin_json` `GitInputPin`: commit + repository-relative path + sha256); `plans[].metadata.knowledge_refs` is migration-history read-only. Review bundle and durable summaries remain file artifacts (`references/plan-files-and-reports.md`).

### Source scope and concurrent-write exclusion

Row `metadata.worktree_path` / `metadata.working_branch` record the source checkout/branch (updated via ordinary prepare, validated on dispatch/completion). Any retained execution exclusion is engine-managed bookkeeping released in completion's transaction; age, labels and TTL never grant takeover.

---

## Iteration concurrent-write safety (Phase 2)

Feature checkouts never bootstrap another process store. Writable tasks require L1/L2 isolation and recorded source facts; delivery merges remain serial in the delivery checkout. Procedure → `mstar-iteration/references/phase-2-worktree-lease.md`; source/cleanup ownership → `mstar-branch-worktree`.


### Delivery merge exclusion (ACTIVE `execution_integration_leases`)

One workflow-wide exclusion authorizing one plan feature branch merge into the delivery line (`delivery.head_ref`, or the registered `branch.base` before the first accepted layer). Live state is the store row. `mstar worktree verify` reports the lease fact; it does not claim or release it.

| Field | Type | Required | Semantics |
| --- | --- | --- | --- |
| `holder` | non-empty string | Yes | Workflow-wide cooperative writer identity; not a per-plan PM seat. |
| `claimed_at` | RFC 3339 UTC (`Z`) | Yes | Acquisition time (audit only). |
| `plan_id` | non-empty string | Yes | `plans[].id` of the feature being integrated. |
| `source_branch` | non-empty string | Yes | Plan feature branch to integrate. |
| `target_branch` | non-empty string | Yes | Resolved delivery-line target: the recorded `delivery.head_ref`, else the registered `branch.base` — no other target is valid. |
| `session_label` | string | No | Display only. |

## Direct coordinator operations — sole runtime field home

The selected workflow has one primary coordinator. Every row operation explicitly addresses workflow and plan; coordinator references carry no per-plan scope. The ACTIVE store is the only execution route. Never clone process state into a feature checkout.

Exclusivity is per workflow, not per store: one `{HARNESS_DIR}/store.db` may serve concurrent coordinators of different workflows (each binding its own `execution_sessions` row), while a second session addressing an already-held workflow is refused with the envelope code `execution.session-unavailable` carrying the seat cause `coordination.identity-mismatch` in `details.recoveryFacts.unresolved[0].code`, and writes nothing — bounded work that needs no coordinator seat runs under direct mode (`mstar roles direct --role <role-id>`) instead of contending for one.

### Authority, CAS and receipts

| Item | Meaning |
|---|---|
| Root execution token | ACTIVE CAS for root creation/registration |
| Workflow execution token | ACTIVE CAS for coordinator binding, workflow transitions/evidence/close/recovery |
| Plan execution token | ACTIVE CAS for the selected row's ordinary mutations |
| Coordinator session reference | `exec-session-v1:<base64url>` names store/epoch/workflow/coordinator session; lookup, never bearer authorization |
| Operation id | Exact same request replays the recorded receipt; different semantics under the same id refuse |
| Plan coordination revision | Store row `coordination.revision`; not the execution token, a schema version, a date, a byte digest or mtime |

ACTIVE actions acquire caller identity independently and revalidate identity/root/store/epoch/row in their transaction. Session/token/operation defaults may be derived for unambiguous own scope; explicit values remain checked constraints. Resume is a read-only context lookup, never recovery or permission to replace an owner. CLI transport → `mstar-use-cli/references/plan-and-workflow.md`; iteration procedure → `mstar-iteration/references/phase-2-worktree-lease.md`.

### Stored coordination

| Level | Field | Meaning |
|---|---|---|
| Workflow | coordinator session | One workflow-wide ACTIVE binding (`execution_sessions`): `storeId`, `epoch`, `workflowId`, `role: coordinator`, `sessionId`. A session reference is a lookup, not a file path; `status validate` reports the coordinator by role and epoch, never its `sessionId`, because on an opted-in MCP connection that id is a bearer identity for coordinator-scoped writes |
| Workflow | `coordination.identity_recoveries` | Migration-source recovery history only. Live coordinator recovery is `mstar workflow resume --recover` |
| Row | `coordination.revision` | Row CAS revision |
| Row | `coordination.prepared` | `{qa_gate, findings_cleanup, prepared_by, prepared_at}`; stored prepare configuration (the gate key keeps its original name, unlike the completion carrier's `acceptance` member); ordinary configuration, no Assignment seal |
| Row | `coordination.progress` | `{status, summary, evidence_paths[], track_branches?}`; source/track ownership and plan-area evidence checks remain |
| Row | `coordination.completion` | Source branch/SHA/worktree, review base/head, hashed QC/PM Acceptance evidence, optional verified delivery result, completed_by/completed_at |

Source facts live in `metadata.working_branch` / `metadata.worktree_path`. Acceptance uses `pm-acceptance` (legacy active `mandatory` recovery → `skills/pm/references/acceptance.md`); cleanup defaults follow § Findings cleanup modes above. Session references, tokens and operation IDs never travel to leaves; recovery output never exposes credential material.

### Operations and evidence

| Operation | Effect/admission |
|---|---|
| `show` | Read the explicitly selected row and applicable operations |
| `prepare` | Revise source metadata and acceptance/cleanup configuration while row ≠ Done; validate actual checkout, not equality with an old config |
| `progress` | Todo → InProgress or Blocked; InProgress/InReview/Blocked transitions retain their ordinary meaning, never Done |
| `issue-add` / `issue-close` | Composed issue-store writes with existing closure authority and issue CAS; row ≠ Done |
| `complete` | From InReview, or entailed InProgress → InReview in the same transaction; accept QC `Approve | Approve with residuals`, PM Acceptance `pass` matching the fixed pm-acceptance gate and findings-cleanup requirements; write Done/completion and retain source metadata |

Completion takes `qc {decision,reports,consolidated}`, `acceptance {gate,decision,report}`, optional `source_sha`, `review_base`, `review_head`, and optional delivery group `--delivery-base-sha` / `--delivery-result-sha` / `--delivery-layer-ref` (`delivery {base_sha,result_sha,layer_ref}` in a document); a stored completion written before the rename carries the same evidence under `qa`, accepted on read only. Source and review head are derived from the recorded checkout when omitted; supplied values are checked. Evidence paths are absolute existing files, recorded with informational digests. Exact replay never reruns Git or rewrites completed_at. No ownership-transfer state exists.

Route selection, per-route completion proofs and outer delivery obligations → `references/plan-workflow-lifecycle-contract.md` §3–§4. Refusals name missing facts/current operation; resolve real Git conflicts in Git, never raw state. Lost output after a successful merge → retry complete with the actual SHAs, not another merge.

### Prepare configuration and coordinator recovery

Use `mstar plan prepare` (configuration), `mstar worktree register` (delivery checkout), `mstar workflow config` (execution policy), and `mstar workflow resume --recover` (coordinator recovery).

---

## General constraints

- Root register holds active workflows only (`running` | `paused`); plan IDs align with `execution_plans`, linked issues and the `{SDD_DIR}` plan-id segment.

---

## Residual findings lifecycle (issue dispositions)

Issues remain open until authorized disposition to `resolved`, `waived`, `superseded` or `duplicate`; closure evidence follows the issue-store contract §4.

### Who updates when

| Action | Owner | When |
| ------ | ----- | ---- |
| Implement fix | `@fullstack-dev` / assignee | Completion Report cites the issue id + evidence |
| Verify | Primary `pm` accepts relevant dev/ops/CI evidence; narrow direct-check exception only | A fixed issue closes only after its regression/disposition is evidenced |
| Capture / close | Primary `pm` (PR-review main may capture per contract) | Capture confirmed outcomes; close after verified disposition; waivers retain PM + user/architect alignment. Use public issue verbs, never hand-edit state |

Do not claim an issue “fixed” in chat/plan only without the store update.

PM should capture open items as issues after **`Approve with residuals`**; PM Acceptance states each related issue id (open / resolved this round / needs waiver).

Live items use authorized issue verbs only.

### Query open and closed (examples)

```bash
# Engine-check (read-only): store open items, ACTIVE authority, plan row and cleanup gate
mstar issue list                              # open issues in the collaboration lane
mstar status validate                         # ACTIVE authority (read-only; no path option)
mstar plan status <plan-id>                   # ACTIVE plan row; scope/options from help
mstar issue tech-debt                        # open-issue rollup
mstar plan findings-cleanup <plan-id>       # mode gate over the plan's linked open issues
```

---

## `{WORKFLOW_DIR}/<id>/notes.jsonl` (per-workflow notes ledger)

Plain append-only JSON-lines notes for merge closure, batch close and corrections. The file is not accepted-operation authority and does not compete with store plan-row status (`execution_plans`) or the issue store's open-item SSOT.

```jsonl
{"kind": "note", "ts": "2026-04-08", "text": "Short milestone"}
```

- **`@pm`** maintains; do not rewrite past lines — add a correction as a new line.
- New notes append here only.
- Repeated note IDs and repeated submissions append repeated records. A successful receipt returns `{id}` only; it promises neither deduplication nor accepted-operation replay.
- Each append uses one complete, LF-framed `O_APPEND` write and fsync. Short writes report failure and leave the landed bytes untouched; they never truncate, repair or rewrite peers.
- Readers tolerate blank, malformed, unrecognized and partial records and continue to later valid records. A partial tail does not prevent a later framed append.
- Scope, provenance, trusted targets and current-session checks still apply. Native SQL operation receipts/CAS and real delivery merge exclusion retain their exact semantics; notes confer no authority.

---

## `mstar issue tech-debt` (open-issue rollup)

**Role:** Cross-iteration aggregate over the **open issues** in the collaboration lane. Does **not** replace the lane as the per-item SSOT. A missing, corrupt or staged lane **refuses** (exit 1) — never an empty rollup.

**Compute (canonical):** CLI / engine (do **not** hand-count):

```bash
# Engine-check (when available): the CLI prints total_open / by_severity (informational exit 0)
mstar issue tech-debt
```

- Current rollup uses `readIssueRollup`: `total_open` / `by_severity`.
- The rollup **does not write** anything.

---

## Pre-merge: plan state and the store should match reality

Before merge/PR, **`@pm`** (or delegate) should verify: plan status and gates on the store's execution rows, the plan's linked open issues in the store (no accidental leftovers), vs review/CI.

**Common gaps:**

- An issue was opened/closed but the review surfaces still show the old state.
- Finding only in notes or chat, not captured as an issue.
- Major milestone with no `notes.jsonl` entry when team uses the workflow ledger.
