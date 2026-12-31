---
plan_id: <plan id — stable identifier; also passed to optional `mstar run init --plan <id>`>
title: <Feature Name>
execution: sdd
working_branch: <branch that carries this plan's work>
main_worktree_branch: <residency of the primary checkout — PM observes and records from Git before dispatch, then passes unchanged in writable Assignments; never invented, never `branch.base`>
delivery_kind: development
verification_surface: <visual | behavioral | none — owner-confirmed in Prepare; visual for user-visible capture, behavioral for deterministic command/state probes or tests, none only when neither is owed>
verification_cadence: <final | sync-checkpoint | async-sidecar — final for normal delivery; sync-checkpoint or async-sidecar only with its declared cadence section below>
verification_confirmation: <owner-confirmed — required for visual and behavioral; omit for none>
prototype_revision: <confirmed prototype baseline revision — required for visual and whenever criteria judge screenshot/video; optional for behavioral/none unless declared; any declared revision requires prototype_confirmation>
prototype_confirmation: <owner-confirmed — owner confirmed prototype_revision; declared exactly when prototype_revision is>
goal_contract_revision: <revision id of Goal Contract — advances only when a confirmed part changes>
goal_contract_confirmed_revision: <revision id the owner confirmed — must equal goal_contract_revision to lock>
goal_contract_confirmation: <owner-confirmed — owner confirmed goal_contract_confirmed_revision>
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
[TODO: what a user observes before and after; enumerate at least one goal item as `- G1: <observable change>` and use those ids in ## Acceptance Criteria]
### Non-goals
[TODO: what the owner excluded or did not ask for]
### Success signals
[TODO: how the owner will know it worked, in the owner's terms — one per goal item]
### Assumptions
[TODO: what the author inferred and the owner did not say; a change here alone needs no renewed confirmation]

## Architecture
[How the change is built: trial/source and applicable revision, feedback disposition and decision; link shared designs and explain this slice's differences; record reused/rejected recall inputs or an honest empty result.]
**Tech Stack:** [Key technologies]

## Verification Checkpoints
<!-- Omit unless `verification_cadence: sync-checkpoint`. Replace this comment with one `- CP<N>: goals=G<N>; probe=<discriminating probe and expected vs disproving observation>` item per Verification Checkpoint (concrete, non-placeholder probe) naming its slice boundary, first-tested `G<N>` items and Assumptions, gated dependents, In-slice claims and Deferred-to-later-CP exclusions. Contract → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints. -->
## Async Verification
<!-- Omit unless `verification_cadence: async-sidecar`. Replace this comment with one `key: value` line per required field (concrete non-blank value): `base_sha` (immutable base commit anchor), `bootstrap`, `probe`, `scenarios`, `redaction`; `visual` requires an ephemeral port, isolated temp state dir and real local visuals, `behavioral` a deterministic command/state probe. Contract → `mstar-verification/references/shared/async-sidecar.md` § Async Verification. -->

## Global Constraints
- [Version floors, naming, exact values — copied verbatim from spec. Verification scope follows `mstar-harness-core` § 定向执行与验证边界: only changed behavior and direct contracts; no local full suites without user permission. Development plans never gate on device, deployed-environment, live-provider, authenticated-account or installed-artifact checks: each layer proves itself via `contract-integration` or local `hermetic-e2e` (ephemeral port, temp state dir, seed fixtures); real-environment scenarios belong only to a separately requested operational/E2E scope. Frontend `visual` + `final` adds its declared local capture (`mstar-phase-gates/references/verification.md`).]
- Development AC boundary: [Replace any requirement for live API/provider receipts, named/authenticated host/account, installed plugin/artifact, device, or deployed-environment proof with isolated fixtures, `contract-integration`, local `hermetic-e2e`, `invariant-unit` (zero-mock pure-core exception only), locally built CLI/MCP evidence, or declared local capture. Record real-environment behavior as unverified.]
- Edit attribution example (synthetic only): [local ignored record: `2026-01-01T00:00:00Z | editor-seat | unknown | example-iteration | docs/example.md`; use actual local edit time and observable model-or-`unknown` for real work.]

## Acceptance Criteria
One row per criterion: `ID`, `Contract revision` (`goal_contract_revision`), `Goal items` (`G<N>` ids), one `Evidence type` (`hermetic-e2e`, `contract-integration`, `invariant-unit`, `trace`, `screenshot/video` or `manual checklist`), `Prototype revision` (confirmed revision for visual criterion, else `N/A`), and Definition. Untraced row, uncovered goal, ambiguous evidence type, or missing `Satisfies:` refuses lock.

| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |
|---|---|---|---|---|---|
| AC-1 | r1 | G1 | contract-integration | N/A | After replaying a timed-out export with the same request key, exactly one file remains and both attempts resolve to its identity. |

## Run tracking (optional file-native ledger)
Single-track Direct Contract plans need no run ledger. For multi-track, stacked, or cross-session delivery, PM tracks state in `{RUNS_DIR}/<run-id>/ledger.{json,md}` via `mstar run init --id <id> --plan <plan_id>` → `mstar run track` → `mstar run land` / `mstar run status`, closing with `mstar run archive` after verified merge → projection alignment → explicit worktree cleanup (`mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out). Front matter `status` is updated by PM only.

### Task 1: [Component Name]
- **Effort (agent-oriented):** [XS–XL band per `mstar-conventions/references/effort-estimation.md` — size estimate, not a round ceiling]
- **Split point:** [where the task splits if it cannot close Files and gates in one round — `mstar-artifacts/references/plan-quality-bar.md` item 7]
- **Compile cluster:** [optional name shared by tasks that must compile together; omit to leave layer split to build probe]

**Files:**
- Create: `exact/path/to/file`
- Modify: `exact/path/existing.py`
- Test: `tests/path/test.py` + exact affected case (executable changes only)
- Out of scope: [excluded files/behavior]

Satisfies: [criterion ids from ## Acceptance Criteria, e.g. AC-1]

**Interfaces:**
- Consumes: [signatures from earlier tasks]
- Produces: [what later tasks rely on]

Use the executable path below only for executable behavior; for docs/policy replace Steps 1–6 with the scoped-check alternative; do not invent tests. Surface map — code-surface Files entries name their check: `packages/engine/src`, `packages/cli/src`, `hooks/src` literals → `bun run lint:ascii-literals`; `skills/**` → `bun run validation:drift`; `scripts/**` → that script's own test/run; prose → scoped-check. Package-code plans run affected `typecheck`/`typecheck:src` on the integrated branch before bounded verification (else generated prereqs + `bunx tsc --noEmit` per package); no repo-wide suite (`mstar-artifacts/references/plan-quality-bar.md` items 2 and 6).

- [ ] **Step 1: Write the failing black-box contract test** (`contract-integration` or `hermetic-e2e`; `invariant-unit` only with zero mocks and justification)

      ```python
      # complete black-box contract test code
      ```

- [ ] **Step 2: Run contract test — expect FAIL**
      Run: `pytest tests/path/test.py -k exact_case -v` (replace with actual affected selector)
- [ ] **Step 3: Lock test** (lock via `mstar verify lock-tests --paths tests/path/test.py` or `.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS`; shared `evaluateHostWriteGate` enforces tamper-lock and `write.verification-state-protected`; unlock outside the turn via coordinator-only `mstar verify unlock-tests --paths tests/path/test.py --reason "<why>"`)
- [ ] **Step 4: Minimal production implementation**
- [ ] **Step 5: Run the locked contract test — expect PASS** (reuse unaffected evidence with its original range and applicability; do not re-run just because HEAD changed)
- [ ] **Step 6: Commit** — use the already-configured git identity; missing/failing identity is Blocked, never fabricate or override per commit (`mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER).

### Scoped-check alternative (non-executable docs/policy)
- [ ] Read the changed text and its directly referenced contract/target.
- [ ] Apply only the assigned text change.
- [ ] Run the named scoped check, e.g. `rg -n 'expected-reference' docs/changed.md`, on actual changed files; record expected and observed results. For policy include the triggering scenario and before/after action.
- [ ] Record `Verification mode: scoped-check` with the evidence fields required by `mstar-sdd/SKILL.md`; no fabricated test files or outputs.
- [ ] Commit only the assigned files. Stop when these criteria are evidenced.

### Visual-evidence alternative (frontend plan, `verification_surface: visual`, `verification_cadence: final`)
The final task captures on the accepted source head and owes local records plus retained local artifacts; head reconciliation, PR publication, link read-back and cleanup follow `mstar-phase-gates/references/verification.md`:
- [ ] Build and serve the changed surface locally and deterministically.
- [ ] Run each named scenario; capture a still (static display / interactive form) or concise video (interactive flow), excluding secrets and personal data.
- [ ] Record per scenario `Criterion`, `Contract revision`, `Prototype revision`, `Contract result` and `Prototype result` (`match | mismatch | missing`), capture head, command, tool, environment, viewport/theme, steps, expected/actual result, outcome (`passed | failed | blocked`) and artifact path.
- [ ] Carry the before state (pair, or why unavailable) and state what the capture proves and leaves unverified.
- [ ] Retain artifacts at their recorded paths until publication is verified; these records complete the task — no PR, issue or URL required.
- [ ] A failing or indeterminate scenario is a finding or `Blocked`, never a silent downgrade to `behavioral`.

## Plan self-review (PM before locked)
1. **Spec coverage:** every spec requirement maps to a task
2. **Placeholder check:** task-owned paths/checks are concrete; executable tests have a real case, docs/policy have scoped evidence
3. **Type consistency:** names match across tasks
4. **Capacity (task shape / session fit):** every task closes its Files and gates in one implementer round — effort band, split point, verification never cut (`mstar-artifacts/references/plan-quality-bar.md` item 7)
5. **Compile clusters:** shared clusters not split across publication layers (`mstar-iteration/references/pr-stack.md`「Sizing」)
6. **Verification declaration:** `verification_surface` and `verification_cadence` by evidence obligation; `visual` + `final` has final capture task and confirmed prototype; neither visual nor behavioral obligation declares `none` with `final` (`mstar-phase-gates/references/verification.md`)

## SDD runtime (ephemeral)
When using `mstar-sdd`, artifacts live under `{SDD_DIR}` (see `mstar-conventions`). Do not duplicate briefs/reports in this file.
