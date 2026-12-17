# ACTIVE execution state and issue fields

> **Load order (same as other `mstar-*` skills):** Before changing SSOT / residual fields using this reference, Read **`mstar-harness-core`** (SKILL.md; same-repo branches and worktrees → **`mstar-branch-worktree`**). On conflict, **`mstar-harness-core` wins**; skill index in that SKILL.md.

Execution authority is the ACTIVE DB domain in `{HARNESS_DIR}/store.db`. There is no file execution route. Root `status.json` and `{WORKFLOW_DIR}/<id>/snapshot.json` are **migration sources / retained history**, not authority.

Execution state is active-only: recognized v1/v2 execution sources are never imported, and standalone migration staging is retired. Historical shapes → **`mstar-project-governance`** `mstar-project-governance/references/migration-source-shapes.md` (archive, no execution route or live writer).

> **Authority:** ACTIVE execution state is the DB domain. Ordinary coordinator operations are store transactions with CAS receipts. Surviving `status.json` / snapshot files are migration sources / retained history, not live state. A harness with no ACTIVE store has no execution authority.

- **ACTIVE root register** — `{HARNESS_DIR}/store.db` (`execution_registry` + `execution_meta.root_updated_at`), read through `mstar status validate` (no path). PM close caller: `mstar workflow close --workflow <id>` — one store transaction writes the terminal workflow state and unregisters the workflow (procedure → `mstar-roles/references/project-manager/workflow-close.md`「Terminal write」+「Unregister」; route → lifecycle contract §4g).
- **ACTIVE workflow / plan state** — store `execution_*` tables, read through `mstar plan status` / `mstar status validate`. Rows hold source metadata, configuration, progress and completion. Workflow-wide delivery merge exclusion is `execution_integration_leases`. Per-row execution leases are removed. `<id>` is the plan or iteration workflow id.
- **Persist surface** — user-facing `mstar persist` and engine `ArtifactKind` accept `review` and `json` only. No internal status/snapshot writer remains. `mstar harness init` does not write `status.json`.
- **Legacy project registers** — legacy `projects/<id>/residuals.json` files are migration history only; the 6.0 release candidate rc.2 has no reader, so migrate them with `mstar store migrate` on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading; open items live in repository-scoped collaboration issues. Governance rules → `mstar-project-governance`.

**Migration sources:** root `status.json` and the workflow snapshot are retained history. The DB execution domain is the SSOT. **open item 的 SSOT 是 collaboration lane 的 issue**（→ § Issue capture below）；历史 project register 是**迁移历史**（6.0 候选版 rc.2 无 reader，升级前用 5.0 版本线或 6.0 候选版 rc.1 迁移）。Canonical residual definitions → **`mstar-artifacts` SKILL.md** ("Execution authority, migration sources, and open residual (summary)"); this reference covers **ACTIVE fields, severity, issue lifecycle and engine-check commands**.

**Why this matters:** The issue store is the working copy's local risk/decision SSOT. Chat-only or ephemeral findings without a store update cannot be inherited reliably. PM captures confirmed items after review and closes only after evidence-backed PM Acceptance; capture and closure authority → **`mstar-project-governance` § Issue capture**.

**Cross-clone handoff** (default git policy): tracked `{HARNESS_DIR}/AGENTS.md`, `{KNOWLEDGE_DIR}/**`, `{SPECS_DIR}/**`, and root `CONCEPTS.md` / `STRATEGY.md` when used. Residuals that must survive clone must be **promoted** (compound) or written into those tracked results — do not treat `status.json` / `workflows/` / `notes/` / `plans/` as the default clone handoff surface.

## Issue capture and open items（capture duty pointer）

**Canonical capture duty（唯一权威，逐字文本）→ `mstar-project-governance`「Issue capture」（issue-store contract §6）。** 本文件不复述该契约；下面是 artifacts 侧的**落点应用**。

- **谁捕获**：确认该结论的席位 —— PM 席位（dispatch/consolidation、QC tri、iteration close）与 PR-review 轮次 Stage 3 的 main agent。Leaf audit/QC 席位**只回证据，不写 store**。
- **open 侧映射**：residual **open** 登记 → issue capture（计划内 `mstar plan issue-add`，计划外 `mstar issue add`）；同一 finding 再次出现 → `mstar issue occurrence` 追加 occurrence，**不**新开第二个 issue。本文 § Residual findings 的 `severity` 枚举就是 issue 的 `severity` 枚举。
- **close 侧映射**：residual 关闭（`resolved` / `waived` / `duplicate` / `superseded`）→ issue 终态处置，由契约 §4 的关闭权威执行；`findings cleanup` 的 open 项是该 plan 的 **linked open issues**（`mstar status findings-cleanup <plan-id>`）。
- **激活边界**：collaboration lane 的 issue store 接受普通捕获/查询、并作为唯一权威，以 issue-store contract §7 的 activation 完成为准（staged 时 `store.not-active`）；live 切换归 cutover plan 的授权 ops 任务。register 是迁移历史，不再作为写入目标。

## Workflow Close Out and delivery

- **Completed close (Workflow Close Out)** runs `mstar workflow close --workflow <id> [--session-ref <wire>] [--expect <full-execution-token>] [--operation <id>] [--reason <text>] [--harness <absolute-path>] [--json]`. It is one ACTIVE store transaction: terminal workflow state and root unregister together. It refuses a dangling delivery merge exclusion or a non-`Done` row (fail-loud, store unchanged). An already-terminal `failed` / `stopped` workflow keeps its actual status (close never fabricates `completed`). The caller does not supply a terminal timestamp or a session path.
- Active callers with an unambiguous acquired coordinator identity may omit `--session-ref`, `--expect`, and `--operation`; the current workflow token and a fresh operation id are resolved for that invocation. Any supplied reference/token remains a checked constraint, and the caller's own `coordinator` role is still required.
- **Delivery-evidence consultation before the close (seam S3):** the registered delivery kind is consulted before a `completed` close (`failed`/`stopped` closes are never demanded delivery evidence, §5). An incomplete `development` delivery (no compound disposition or merge unproven under §4f) refuses with the `PHASE6_DELIVERY_*` codes and leaves the workflow registered and resumable. Record compound disposition or optional `merge.commit` with `mstar workflow evidence --workflow <id> --file <absolute-json>` under an acquired coordinator identity (`--session-ref` / `--expect` / `--operation` are optional checked constraints when identity is unambiguous). The PR identity derives from registered branch anchors; no PR payload is recorded. Evidence writes are idempotent and stage-by-stage mergeable; compound and merge remain updatable. Writes refuse an already-terminal lifecycle. The read-only `mstar workflow status --workflow <id> --close-check` checks local close-state facts only (terminal shape, root unregister, no dangling lease, completed plan rows) and does not consult delivery evidence.
- **Delivery kind is declared by live registration producers** (§1/§4a): `mstar plan run` declares it explicitly, never infer or default it. The shared rule pairs `development` with `--branch-work`/`--branch-target` and `verification/report-only` with `--completion-policy`. Execution state is never imported: a legacy execution fact has no import route and is re-declared through ordinary registration when its work is recovered.
- **Discard after close:** once a `completed` close has proved the promotion its kind requires, delete the terminal execution rows with `mstar workflow cleanup --workflow <id> --reason <text>`; it re-reads the stored promotion facts and leaves Git documents and collaboration work items untouched. A `failed`/`stopped` lifecycle needs no promotion.
- **Physical cleanup:** separate guarded worktree cleanup, after a verified row delivery merge or terminal merged delivery. Cleanup/close never clear merge exclusion to force eligibility; direct complete releases applicable exclusion in its verified transaction. Ownership comes from retained source metadata and actual merge evidence.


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
| `critical` | **Unsafe to ship, reachable on the normal path in this change/merge** — correctness bug, security hole, data loss, or broken public contract whose unsafe outcome can be triggered there; merge-blocking. Maps to QC **Critical** findings. |
| `high` | Not blocking — a **concrete** unsafe-to-ship defect with narrow reach or already mitigated, **or significant tech debt**; never a theoretical or rare-edge candidate the default finding bar excludes. Fix, escalate, or open a residual with PM follow-up. |
| `medium` | Should address this or next milestone; a substantive non-blocking normal-path issue, or another concrete non-blocking item; may be open residual. |
| `low` | Small impact, cheap fix; may be open residual. |
| `nit` | Informational, non-blocking findings. |

Summary vs `mstar-review-qc`: unresolved **`critical`** → usually `Request Changes`; **`high`** often “fix or explicit decision before merge”; **`medium` / `low` / `nit`** may ship with residual tracking (final **Verdict** = PM consolidation).

### 4. QC report section → JSON `severity`

Grade by **what would happen if the finding is true**, never by how uncertain you are. Whether a finding blocks turns on whether its unsafe outcome is **reachable on the normal path in this change/merge** — the axis defined in §3 — and not on the report section (Critical / Warning / Suggestion) it was filed under; the filing is a routing hint, not a severity decision. Two classes reach `high` or above: (a) **unsafe to ship** — correctness, security, data loss, broken public contract → `critical` / `high` even at low confidence; (b) **significant tech debt** → `high`. Everything else stays below: documentation accuracy, citations/line numbers, naming, wording, and test polish are `low` / `nit` — including inside a normative document — **unless the defect would itself drive an unsafe outcome**, in which case it follows the same reachability axis. Reportability comes first: the default finding bar (`mstar-review-qc/references/review-responsibility-boundaries.md` § Default finding bar) excludes theoretical and rare-edge candidates before any band is assigned.

When capturing an issue from a QC report:

| Report Findings section | JSON `severity` |
| ----------------------- | --------------- |
| **Critical** | Default `critical`. PM may record `high` only when the §3 axis puts the concrete unsafe outcome off the normal path (narrow reach or already mitigated), with the reasoning stated in `title`/`scope`. |
| **Warning** | `medium` for ordinary substantive non-blocking items. A security/correctness/data finding follows the same §3 axis as the **Critical** row: `high` when the concrete unsafe outcome is off the normal path (narrow reach or already mitigated), `critical` when it is on it — note the Warning filing in `title`/`scope`. |
| **Suggestion** | `low` or `nit`: substantive improvement → `low`; purely informational → `nit`. |

**Common mistake:** report **Warning** is not a valid `severity` string; there is no `warning` in the enum.

### 5. Cross-chain vocabulary (one axis, five severity values)

The blocking judgement is decided **once**, on the §3 axis, and reportability comes first: the default finding bar (`mstar-review-qc/references/review-responsibility-boundaries.md` § Default finding bar) excludes theoretical and rare-edge candidates before any band is assigned. Each chain's label set is a different projection of that one decision — map by **axis band**, never by label shape:

| Blocking judgement (§3 axis) | issue `severity` | PR-review merge class | plan-QC report section | L2 task review |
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

Ordinary prepare records cleanup `zero-residual | allow-residual`. A new row without recorded cleanup defaults to `allow-residual`; on reprepare, omitted `findingsCleanup` preserves the recorded value and an explicit value revises it. No ceremonial prepare record is required. Leaf Assignments mirror the selected policy for review/evidence duties, not a sealed authority. The issue store remains the sole findings store.

**New-row defaults (reprepare preserves recorded cleanup when omitted)**

| Context | Default |
| ------- | ------- |
| Formal iteration Phase 2 | `allow-residual`; explicit coordinator/user policy may select zero-residual through ordinary prepare |
| Standalone `/pm`, hotfix, `Execution mode: inline` | `allow-residual` |

### `zero-residual` (clean-session)

Intent: clear findings in the current plan session whenever possible. Open items only for **true blocker-defers**.

1. After QC: default path is **fix-now + targeted re-review**, not `Approve with residuals`.
2. Do **not** capture an open issue for items that can be fixed in this session.
3. **Low-impact findings**: fix in-session **or** drop with no capture when no tracking is needed; do not capture style-only findings.
4. **`Approve with residuals`** only when every remaining open item is a true blocker-defer (Durable Roadmap Gate written) — **except `critical`** (unsafe outcome reachable on the normal path in this change/merge, §3): a `critical` is fixed now, or the risk is explicitly accepted and the issue is **closed** per item 6, never left open as the approval's remaining item.
5. **True defer** only: external dependency; product/scope decision for a later iteration; or explicit **current-turn** user defer — plus Durable Roadmap Gate.
6. **`waived` / `risk-accepted`**: still require PM + user/architect alignment; **close the issue** (do not leave it open). Prefer a cheap fix over waive-as-shortcut.
7. Plan **Done**: prefer **no open issue linked to the plan**. If any open issues remain, **every** one must be blocker-defer with the Durable Roadmap Gate written and none may be `critical` (item 4); otherwise keep `InReview` / `Blocked`.

### `allow-residual`

Non-blocking open issues — `severity` below `critical` on the §3 axis — may ship with open items and `Approve with residuals` when no unresolved `critical` remains. This is the default mode (see Defaults above; `zero-residual` is the explicit opt-in). Capture and disclosure are hard duties under `allow-residual` — they replace the speed-vs-discipline tradeoff, not the audit trail:

1. **Capture before InReview exit**: every remaining open finding is captured as an issue **linked to this plan** with machine-enum `severity` before the plan leaves InReview (→ § Issue capture above).
2. **Disclose on every decision surface**: every consolidated QC decision, Completion Report, and Status Update states the open-item situation — the list, each issue's `severity`, and its tracking location (issue id). Silence about open findings is a gate violation, not a style issue; when nothing is open, say `N/A — none open`.
3. **Critical still blocks**: an unresolved `critical` blocks `Approve`; `medium` / `low` / `nit` may be captured and carried (fix-now remains preferred when cheap).
4. **Close-time disclosure**: close-time artifacts carry the same open-item list with `id` + `severity` + tracking location + blocker-defer flag — each plan's durable `## Review Gate Summary` (main plan), the iteration compass `## Quality Gate Summary`, and the PR delivery body (`N/A — none open` when empty). A close without these disclosures is not a close. Disclosure does not override critical-blocking, explicit `zero-residual` requirements, or the §4 closure authority: terminalizing a workflow never silently closes its open findings. `mstar status tech-debt` remains the cross-iteration visibility rollup.

> **Engine check:** run `mstar status findings-cleanup <plan-id> [--mode zero-residual|allow-residual]` (engine `findingsCleanupGate`) to enforce the mode above against the **open issues linked to the plan** in the collaboration lane. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

---

## Execution plan-row fields

ACTIVE plan rows and registered inputs live in store `execution_*` tables; read through `mstar plan status` and mutate through public plan/workflow verbs.

`id/title/file` 与规格/迭代 metadata 是 prepare 冻结的输入（`execution_inputs.input_pin_json` 的 `GitInputPin`：commit + repository-relative path + sha256），不是可编辑的登记面；文档编辑不静默刷新在途执行。知识关联用 frontmatter 来源引用与正文指针；`plans[].metadata.knowledge_refs` 仅为迁移源只读字段，不再写入 snapshot。SDD review bundle 与 durable gate summary 仍是文件产物（→ `references/plan-files-and-reports.md`）。

### Source scope and concurrent-write exclusion

Row `metadata.worktree_path` and `metadata.working_branch` record the source checkout/branch. Ordinary prepare supplies missing facts or revises a mistaken configuration; dispatch and direct completion validate the actual checkout. No per-plan identity or holder qualification is required.

Any retained execution exclusion is engine-managed bookkeeping inside ordinary coordinator actions, not a manual claim/release/transfer API. Completion releases applicable exclusion in its own transaction and retains source metadata/track Assignments for guarded cleanup. CAS, atomic transactions and operation receipts remain authoritative; age, labels and TTL never grant takeover.

---

## Iteration concurrent-write safety (Phase 2)

ACTIVE DB serializes domain writes with engine transactions, CAS and operation receipts. Feature checkouts never bootstrap another process store. Root `status.json` and workflow snapshots are not a second writer.

Actual writable tasks require L1/L2 isolation and recorded source facts, while delivery merges remain serial in the recorded delivery checkout. Read-only validators check facts, never replace coordinator operations. Runtime procedure → `mstar-iteration/references/phase-2-worktree-lease.md`; source/cleanup ownership → `mstar-branch-worktree`.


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

Source facts live in `metadata.working_branch` / `metadata.worktree_path`, not a prepared Assignment. Acceptance uses `pm-acceptance`; cleanup defaults to `allow-residual` only for a new row without a recorded value. Ordinary reprepare preserves recorded cleanup when `findingsCleanup` is omitted and revises it when explicit, without resetting progress/status or locking prose; valid metadata/defaults need no ceremony. Legacy active `mandatory` configuration recovers through ordinary prepare with `--acceptance-gate pm-acceptance`, preserving prior records; procedure → `mstar-roles/references/project-manager/acceptance.md`.

Session references, tokens and operation IDs never travel to leaf implementers/reviewers. Public recovery output includes workflow/public session ids, receipt/replay and token/version facts; never credential material.

### Operations and evidence

| Operation | Effect/admission |
|---|---|
| `show` | Read the explicitly selected row and applicable operations |
| `prepare` | Revise source metadata and acceptance/cleanup configuration while row ≠ Done; validate actual checkout, not equality with an old config |
| `progress` | Todo → InProgress or Blocked; InProgress/InReview/Blocked transitions retain their ordinary meaning, never Done |
| `issue-add` / `issue-close` | Composed issue-store writes with existing closure authority and issue CAS; row ≠ Done |
| `complete` | From InReview, or entailed InProgress → InReview in the same transaction; accept QC `Approve | Approve with residuals`, PM Acceptance `pass` matching the fixed pm-acceptance gate and findings-cleanup requirements; write Done/completion and retain source metadata |

Completion takes `qc {decision,reports,consolidated}`, `acceptance {gate,decision,report}`, optional `source_sha`, `review_base`, `review_head`, and optional delivery group `--delivery-base-sha` / `--delivery-result-sha` / `--delivery-layer-ref` (`delivery {base_sha,result_sha,layer_ref}` in a document); a stored completion written before the rename carries the same evidence under `qa`, accepted on read only. Source and review head are derived from the recorded checkout when omitted; supplied values are checked. Evidence paths are absolute existing files, recorded with informational digests. Exact replay never reruns Git or rewrites completed_at. No ownership-transfer state exists.

1. **Iteration/non-standalone:** the delivery group is required; prove the already-performed serial two-parent merge `[base, source]` in the recorded detached delivery checkout, the layer ref resolving to the result, source/review ancestry and a clean checkout. Re-witness Git at commit. Row Done creates no child PR; the row then runs its own compound, and the parent retains specs/ADR promotion/PR/merge/close.
2. **Standalone development:** source checkout/ref/clean HEAD must match registered source and evidence. The delivery group refuses. Row Done precedes its own compound/PR/proved-merge/close tail.
3. **Standalone report-only:** the delivery group refuses; complete with QC/PM Acceptance under the registered completion_policy, which is a declaration and no payload. Git fields are provenance only; no Git/delivery proof or PR is invented. Evidence-backed terminal close remains.

Route selection uses workflow type, declared kind and cardinality, never missing anchors as an exemption. Source facts that cannot be safely derived are supplied by prepare. Refusals name missing facts/current operation; real Git conflicts require resolving/aborting Git, never raw state repair. Lost output after a successful merge means retry complete with the actual SHAs, not another merge.

Register files are migration history and have no live replacement writer; issue store is findings SSOT. Read-only validators remain checks. Workflow/root/lifecycle writes remain coordinator workflow operations, not row mutations.


### Prepare configuration and coordinator recovery

Prepare configuration revisions use `mstar plan prepare` on the ACTIVE route. Delivery checkout and execution policy use `mstar worktree register` and `mstar workflow config`. Coordinator recovery uses `mstar workflow resume --recover`. There is no file-envelope writer and no snapshot writer.

---

## General constraints

- ACTIVE plan 行可含 optional **`metadata`**（prepare 冻结输入）。迁移源 snapshot 的 `plans[]` 不是第二份可编辑登记面。
- root register 仅登记 active（`running` | `paused`）；ACTIVE close 在同一 store 事务里写终态并 unregister。
- Plan ids align with `execution_plans`, linked issues and the `{SDD_DIR}` plan-id segment.
- No file update/delete duty exists for historical register keys.

---

## Residual findings lifecycle (issue dispositions)

Issues remain open until authorized disposition to `resolved`, `waived`, `superseded` or `duplicate`; closure evidence follows the issue-store contract §4.

### Who updates when

| Action | Owner | When |
| ------ | ----- | ---- |
| Implement fix | `@fullstack-dev` / assignee | Completion Report cites the issue id + evidence |
| Verify | Primary `project-manager` accepts relevant dev/ops/CI evidence; narrow direct-check exception only | A fixed issue closes only after its regression/disposition is evidenced |
| Capture / close | Primary `project-manager` (PR-review main may capture per contract) | Capture confirmed outcomes; close after verified disposition; waivers retain PM + user/architect alignment. Use public issue verbs, never hand-edit state |

Do not claim an issue “fixed” in chat/plan only without the store update.

PM should capture open items as issues after **`Approve with residuals`**; PM Acceptance states each related issue id (open / resolved this round / needs waiver).

Live items use authorized issue verbs only.

### Query open and closed (examples)

```bash
# Engine-check (read-only): store open items, ACTIVE authority and cleanup gate
mstar issue list                              # open issues in the collaboration lane
mstar status validate                         # ACTIVE authority + CAS tokens; a path argument is refused
mstar status tech-debt                        # open-issue rollup
mstar status findings-cleanup <plan-id>       # mode gate over the plan's linked open issues
```

---

## `{WORKFLOW_DIR}/<id>/notes.jsonl` (per-workflow notes ledger)

Plain append-only JSON-lines notes for merge closure, batch close and corrections. The file is not accepted-operation authority and does not compete with store plan-row status (`execution_plans`) or the issue store's open-item SSOT.

```jsonl
{"kind": "note", "ts": "2026-04-08", "text": "Short milestone"}
```

- **`@project-manager`** maintains; do not rewrite past lines — add a correction as a new line.
- New notes append here only.
- Repeated note IDs and repeated submissions append repeated records. A successful receipt returns `{id}` only; it promises neither deduplication nor accepted-operation replay.
- Each append uses one complete, LF-framed `O_APPEND` write and fsync. Short writes report failure and leave the landed bytes untouched; they never truncate, repair or rewrite peers.
- Readers tolerate blank, malformed, unrecognized and partial records and continue to later valid records. A partial tail does not prevent a later framed append.
- Scope, provenance, trusted targets and current-session checks still apply. Native SQL operation receipts/CAS and real delivery merge exclusion retain their exact semantics; notes confer no authority.

---

## `mstar status tech-debt` (open-issue rollup)

**Role:** Cross-iteration aggregate over the **open issues** in the collaboration lane. Does **not** replace the lane as the per-item SSOT. A missing, corrupt or staged lane **refuses** (exit 1) — never an empty rollup.

**Compute (canonical):** CLI / engine (do **not** hand-count):

```bash
# Engine-check (when available): the CLI prints total_open / by_severity (informational exit 0)
mstar status tech-debt
```

- Current rollup uses `readIssueRollup`: `total_open` / `by_severity`.
- The rollup **does not write** anything.

---

## Pre-merge: plan state and the store should match reality

Before merge/PR, **`@project-manager`** (or delegate) should verify: plan status and gates on the store's execution rows, the plan's linked open issues in the store (no accidental leftovers), vs review/CI.

**Common gaps:**

- An issue was opened/closed but the review surfaces still show the old state.
- Finding only in notes or chat, not captured as an issue.
- Major milestone with no `notes.jsonl` entry when team uses the workflow ledger.

## Common queries

```bash
# Engine-check (recommended): read the ACTIVE authority / the store rollup
mstar status validate                                     # ACTIVE authority + CAS tokens
mstar plan status <plan-id>                                 # ACTIVE plan row; scope/options from help
mstar status tech-debt                                    # open-issue rollup
```

## Migration sources

Execution state is active-only: recognized v1/v2 execution sources are never imported, and standalone migration staging is retired. Recover documents from Git and work items from collaboration, then `mstar store init`.

Historical execution/register file shapes, field history and retired validators → **`mstar-project-governance`** `mstar-project-governance/references/migration-source-shapes.md` (no execution route or live writer).
