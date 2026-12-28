---
plan_id: <plan id — equals the registered plan row id>
title: <Feature Name>
execution: sdd
working_branch: <branch that carries this plan's work>
main_worktree_branch: <recorded residency of the primary checkout (main worktree) — PM observes and records before the lifecycle writes, then passes it unchanged in writable Assignments; never invented at check time, and never `branch.base` (that is a creation/merge anchor, not a residency fact)>
delivery_kind: development
verification_surface: <visual | behavioral | none — owner-confirmed in Prepare; choose by evidence obligation: visual for user-visible capture, behavioral for deterministic command/state probes or tests, none only when neither is owed>
verification_cadence: <final | sync-checkpoint | async-sidecar — final for normal delivery; sync-checkpoint or async-sidecar only with its declared cadence section; external-e2e only in a separately authorized mstar-e2e workflow, never a development plan>
verification_confirmation: <owner-confirmed — required for visual and behavioral; omit for none>
prototype_revision: <confirmed prototype baseline revision — required for visual and whenever criteria judge a screenshot/video; optional for behavioral/none unless declared; any declared revision requires prototype_confirmation>
prototype_confirmation: <owner-confirmed — the owner confirmed prototype_revision; declared exactly when prototype_revision is>
goal_contract_revision: <revision id of this plan's Goal Contract — advances only when a confirmed part changes>
goal_contract_confirmed_revision: <revision id the owner confirmed — must equal goal_contract_revision to lock>
goal_contract_confirmation: <owner-confirmed — the owner confirmed goal_contract_confirmed_revision>
goal_contract_confirmed_at: <YYYY-MM-DD the owner confirmed that revision>
rollout_safety: <optional: feature-flagged | reversible-migration | irreversible-contract — structured Probe:/Command:/Run:/Expected:/Verify:/code in `## Rollback Probe`/`## Ability-to-Fail`, or labeled field outside Non-goals>
status: Todo
---
# [Feature Name] Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `mstar-sdd` (recommended) or inline execution. Steps use checkbox (`- [ ]`) syntax.

## Goal Contract

### Goal
[TODO: the outcome the owner asked for, in the owner's words]

### Target users
[TODO: who the change is for; whose workflow changes and whose does not]

### Expected behavior change
[TODO: what a user observes before and after; enumerate at least one goal item here as `- G1: <observable change>`, even for a single-goal plan, and use those ids in ## Acceptance Criteria]

### Non-goals
[TODO: what the owner excluded or did not ask for]

### Success signals
[TODO: how the owner will know it worked, in the owner's terms — one per goal item]

### Assumptions
[TODO: what the author inferred and the owner did not say; a change here alone needs no renewed confirmation]

## Architecture

[How the change is built. For development, include the trial or its source and applicable revision, feedback disposition and decision; link shared designs and explain this slice's differences. Record reused/rejected recall inputs or an honest empty result.]

**Tech Stack:** [Key technologies]

## Verification Checkpoints

<!-- Omit unless `verification_cadence: sync-checkpoint`. Replace this comment with one `- CP<N>: goals=G<N>; probe=<discriminating probe and expected vs disproving observation>` item per Verification Checkpoint (concrete, non-placeholder probe) naming its slice boundary (`delivery.head_ref` for inter-plan), first-tested `G<N>` items and Assumptions, gated dependents, In-slice claims and Deferred-to-later-CP exclusions. Contract → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints. -->

## Async Verification

<!-- Omit unless `verification_cadence: async-sidecar`. Replace this comment with one `key: value` line per required field (concrete non-blank value): `base_sha` (immutable anchor `branch.base` / `delivery.base_sha`), `bootstrap`, `probe`, `scenarios`, `redaction`; `visual` requires an ephemeral port, isolated temp state dir and real local visuals, `behavioral` a deterministic command/state probe. Contract → `mstar-verification/references/shared/async-sidecar.md` § Async Verification. -->

## Global Constraints

[Project requirements — version floors, naming, exact values — copied verbatim from spec. Every task includes them. Verification scope follows `mstar-harness-core` § 定向执行与验证边界: only changed behavior and direct contracts; no local full suites without user permission. Development plans never assign device, deployed-environment, live-provider, authenticated-account or installed-artifact `external-e2e` as a task/gate; each layer proves itself via `contract-integration` or local `hermetic-e2e` (ephemeral port, temp state dir, seed fixtures), and real-environment checks live only in a separately requested `mstar-e2e` workflow (`verification_cadence: external-e2e`). Frontend `visual` + `final` adds its declared local capture (`mstar-phase-gates/references/verification.md`).]

Development AC boundary: [For every task, replace any requirement for live API/provider receipts, a named/authenticated host/account, installed plugin/artifact, a device, or deployed-environment proof with isolated fixtures, `contract-integration`, local `hermetic-e2e`, `invariant-unit` (zero-mock pure-core exception only), locally built CLI/MCP evidence, or the plan's declared local capture. Record real-environment behavior as unverified; only a separately authorized operational/E2E workflow owns real scenarios.]

Edit attribution example (synthetic only): [local ignored record: `2026-01-01T00:00:00Z | editor-seat | unknown | example-iteration | docs/example.md`; use actual local edit time and observable model-or-`unknown` for real work. Bounded verification checks the local record and never copies real entries into this tracked template.]

## Acceptance Criteria

One row per criterion: `ID` (stable, e.g. `AC-1`), `Contract revision` (the `goal_contract_revision` above), `Goal items` (`G<N>` ids, comma-separated), exactly one `Evidence type` — `hermetic-e2e`, `contract-integration`, `invariant-unit`, `trace`, `screenshot/video` or `manual checklist` — `Prototype revision` (the confirmed revision for a visual criterion, else `N/A`), and the Definition. An untraced row, uncovered goal item, missing/ambiguous evidence type, or task with no `Satisfies:` line refuses lock.

| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |
|---|---|---|---|---|---|
| AC-1 | r1 | G1 | contract-integration | N/A | After replaying a timed-out export with the same request key, exactly one file remains and both attempts resolve to its identity. |

## Engine lifecycle

Who advances this plan row's engine state, and what records each transition:

- **Route is declared, not inferred** — the engine selects the completion route from the workflow's registered `type` and declared `delivery_kind`, never from delivery anchors that happen to be absent. Missing anchors neither choose a route nor waive genuinely missing registration facts.
- **Direct coordinator sequence** — revisable `prepare` for missing/corrected facts → `progress` for start/review/block → `complete` with independent QC, PM Acceptance and declared-route evidence. Defaults are `pm-acceptance` / `allow-residual`; acceptance and legacy-active-gate recovery → `skills/pm/references/acceptance.md`. Public verbs own state changes; no per-row bind, seal or ceremonial prepare.
  - **iteration/non-standalone:** perform the serial merge in the recorded delivery checkout, then complete with source/review/QC/PM Acceptance evidence and delivery group `delivery: {base_sha,result_sha,layer_ref}`. The engine verifies Git and atomically writes Done/completion, retains ownership metadata and releases applicable exclusion. Row Done creates no child PR; the row then runs its own compound on the delivery line.
  - **standalone development:** complete from clean registered source checkout/ref and reviewed commit without delivery-group inputs. Workflow stays running for its own compound/PR/proved-merge/close.
  - **standalone report-only:** complete with QC/PM Acceptance under the registered completion_policy. No invented Git, delivery, compound, PR or merge; the policy is a registration-time declaration, not a payload to record. Evidence-backed terminal close remains.
- **Evidence order** — for a **development** plan, `compound` disposition runs **after** the row is `Done`: an iteration row writes and commits the capture's tracked knowledge/CONCEPTS changes in the delivery worktree and records the outcome in the plan's `## Review Gate Summary` (reasoned `skipped` with no tracked change commits nothing); a standalone development row records `delivery.compound` in the delivery-branch checkout before the PR head is finalized. Delivery merge proof follows the authorized merge; the terminal close consults delivery evidence only for a standalone `type: plan` workflow. Report-only plans record no compound, PR or merge.

Semantics, routes, and failure behavior → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md` §3–§5; PM step sequence → `mstar-artifacts/references/plan-management.md`.

---

### Task 1: [Component Name]

**Effort (agent-oriented):** [XS–XL band per `mstar-conventions/references/effort-estimation.md` — a size estimate, not a round ceiling]

**Split point:** [where the task splits if it cannot close its Files and gates in one round — capacity criterion → `mstar-artifacts/references/plan-quality-bar.md` item 7 (Task shape / session fit)]

**Compile cluster:** [optional name shared by tasks that must compile together, or omit when the layer split is left to the iteration's build probe]

**Files:**
- Create: `exact/path/to/file`
- Modify: `exact/path/existing.py`
- Test: `tests/path/test.py` + exact affected case (executable changes only)
- Out of scope: [excluded files/behavior]

Satisfies: [criterion ids from ## Acceptance Criteria, e.g. AC-1]

**Interfaces:**
- Consumes: [signatures from earlier tasks]
- Produces: [what later tasks rely on]

Use the executable path below only for executable behavior; for non-executable docs/policy replace Steps 1–5 with the scoped-check alternative; do not invent tests.

Verification surface map — each code-surface Files entry names its check: `packages/engine/src`, `packages/cli/src`, `hooks/src` literals → `bun run lint:ascii-literals`; `skills/**` → `bun run validation:drift`; `scripts/**` → that script's own test or run; prose → scoped-check. No repo-wide suite for insurance; package-code plans run affected packages' `typecheck`/`typecheck:src` on the integrated branch before bounded verification; else generated prereqs + `bunx tsc --noEmit` in each package; build only if it runs tsc after them; record exact command/result (`mstar-artifacts/references/plan-quality-bar.md` items 2 and 6).

- [ ] **Step 1: Write the failing black-box contract test** (`contract-integration` or `hermetic-e2e`; `invariant-unit` only with zero mocks and noted justification)

```python
# complete black-box contract test code
```

- [ ] **Step 2: Run contract test — expect FAIL**

Run: `pytest tests/path/test.py -k exact_case -v` (replace with the actual affected selector)

- [ ] **Step 3: Lock test** (`.mstar/locked-paths.json` or `MSTAR_LOCKED_PATHS` via `hooks/mstar-write-gate.mjs`; unlock outside the turn; automated `mstar verify lock-tests` / `unlock-tests --reason` is planned follow-up)

- [ ] **Step 4: Minimal production implementation**

- [ ] **Step 5: Run the locked contract test — expect PASS**

Reuse unaffected evidence with its original range and applicability; do not repeat checks just because HEAD changed.

- [ ] **Step 6: Commit**
  This task's commit uses the already-configured identity; missing/failing identity is Blocked, never fabricate or use per-commit identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).

### Scoped-check alternative (non-executable docs/policy)

- [ ] Read the changed text and its directly referenced contract/target.
- [ ] Apply only the assigned text change.
- [ ] Run the named scoped check, e.g. `rg -n 'expected-reference' docs/changed.md`, against actual changed files; record expected and observed results. For policy, include the triggering scenario and before/after expected action.
- [ ] Record `Verification mode: scoped-check` with the complete fields from `mstar-sdd/references/file-handoffs.md` § Verification evidence; no fabricated test files or outputs.
- [ ] Commit only the assigned files. Stop when these criteria are evidenced.

### Visual-evidence alternative (frontend plan, `verification_surface: visual`, `verification_cadence: final`)

The plan's final task captures on the accepted source head and owes local records plus retained local artifacts; the publisher's head reconciliation, publication on the PR, link read-back and cleanup follow `mstar-phase-gates/references/verification.md`:

- [ ] Build and serve the changed surface locally and deterministically.
- [ ] Run each named scenario; capture a still for a static display or interactive form and a concise video for a meaningful interactive flow, excluding secrets, credentials and personal data.
- [ ] Record per scenario its `Criterion`, `Contract revision`, `Prototype revision`, `Contract result` and `Prototype result` (`match | mismatch | missing`), the capture head, command, tool and environment, viewport/theme, steps, expected result, actual result, outcome (`passed | failed | blocked`) and artifact path.
- [ ] Carry the before state (a before/after pair, or why it is unavailable) and state what the capture proves and what it leaves unverified.
- [ ] Retain the artifacts at their recorded paths until publication is verified; this plus the records above completes the task — no PR, issue or published URL is required.
- [ ] A failing or indeterminate scenario is a finding or `Blocked`, never a silent downgrade to `behavioral`.

## Plan self-review (PM before locked)

1. **Spec coverage:** every spec requirement maps to a task
2. **Placeholder check:** task-owned paths/checks are concrete; executable tests have a real case, docs/policy have scoped evidence
3. **Type consistency:** names match across tasks
4. **Capacity (task shape / session fit):** every task closes its declared Files and verification gates in one implementer round — effort band declared, split point named, budget pressure never shortens verification (`mstar-artifacts/references/plan-quality-bar.md` item 7)
5. **Compile clusters:** tasks sharing a compile cluster are not split into different publication layers, and an undeclared cluster leaves layer shape to the build probe (`mstar-iteration/references/pr-stack.md`「Sizing」)
6. **Verification declaration:** every plan carries `verification_surface` and `verification_cadence` selected by evidence obligation; `visual` carries owner-confirmed surface and, for `visual` + `final`, its final capture task and confirmed prototype; `behavioral` needs no prototype baseline; neither obligation declares `none` with `final` (`mstar-phase-gates/references/verification.md`)

## SDD runtime (ephemeral)

When using `mstar-sdd`, artifacts live under `{SDD_DIR}` (see `mstar-conventions`). Do not duplicate briefs/reports in this file.
