# Plan Quality Bar

The standard every implementation plan must meet before lock and dispatch. Applies to `{PLAN_DIR}` main plans and SDD task-briefs derived from them. Extends the Plan 质量门 in **`mstar-phase-gates`** and `plan.main.md`.

## Core principle: write for a zero-context executor
SDD implementers start in a fresh session without Prepare conversation or spec context, possibly days later under another model. "The pattern discussed above" is a broken plan. **The plan is the spec**: everything the executor needs is in the file or reachable from a path it names.

## Prepare-writing bar (Phase 1 editing roles)
Phase 1 editing roles (`architect` → `writing-specialist`, plus PM's product drafts) write the context carrier that dispatched roles read from disk — never from PM's chat. Hold drafts to the plan's self-containment bar:
- **Context first, depth second:** locked direction, settled decisions, open questions with owners, non-goal rationale, constraint sources, acceptance seed, branch policy. Coarse detail is fine; an *unmarked* hole is not.
- **Owned markers:** every unfinished part uses `TODO(owner: …)` (`mstar-iteration/references/phase-1-prepare.md` §1.3). Each editing role discharges markers naming it, re-owns the rest to `PM`, and reports counts. Unowned `TBD` is banned at all stages.
- **No role-owned marker survives compass lock** — cleared (or re-owned to `PM` and raised to user) before compass `status: locked`.

## Quality checklist
Before lock, verify all eight items:
### 1. Self-contained context
- **Exact file paths** for create/modify/test (never "the relevant module"), plus short **current-state excerpts** (`file:line`) for modified code.
- **Conventions:** name the repo pattern (errors, naming, layering) and one exemplar file.
- **Interfaces:** consumed/produced signatures verbatim; for observable behaviour changes list direct consumers found at prepare time (or state none). Caller mapping → `mstar-coding-behavior` § Workflow step 2.
- **Goal Contract:** one `## Goal Contract` with six parts (Goal, Target users, Expected behavior change, Non-goals, Success signals, Assumptions) plus `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation: owner-confirmed`, `goal_contract_confirmed_at`. Changing the first five bumps revision; Assumptions do not. Absent/unparseable frontmatter or missing/invalid `plan_id` hard-refuses; other gaps emit Yellow `recovery.warnings[]` (`mstar-phase-gates` § Prepare).
- **Criterion and task trace:** one `## Acceptance Criteria` table (`ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition`): repeat revision, name `- G<N>: …`, pick one evidence type (`hermetic-e2e`, `contract-integration`, `invariant-unit`, `trace`, `screenshot/video`, `manual checklist`); optional `rollout_safety` (`feature-flagged` | `reversible-migration` | `irreversible-contract`). Tasks put `Satisfies: <ids>` after Files. Trace gaps emit Yellow warnings.
- **Orthogonal verification:** front matter `verification_surface` (`visual` | `behavioral` | `none`), `verification_cadence` (`final` | `sync-checkpoint` | `async-sidecar`), `verification_confirmation: owner-confirmed` for `visual`/`behavioral`; `visual` needs confirmed `prototype_revision`; `none` uses `final` (`mstar-phase-gates/references/verification.md`).
- **Cadence sections:** `sync-checkpoint` adds `## Verification Checkpoints` only at high-risk pivots (load-bearing Assumption first exercise, cross-plan handoff, irreversible integration): slice boundary, first-tested `G<N>` and Assumptions, discriminating dev-layer probe with expected/disproving observation (no mock-only rerun, live provider, deployed env, device or account), gated dependents, In-slice claims and Deferred exclusions. `async-sidecar` adds `## Async Verification` with immutable `base_sha`, local `bootstrap`/`probe`, paired `scenarios` and `redaction` (`visual`: ephemeral port, temp state dir, real local visuals). `final`/`none` omit both. Contracts → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints and `mstar-verification/references/shared/async-sidecar.md` § Async Verification.
### 2. Verification gates
Name changed behavior, exact scoped command and expected result (or reusable evidence with applicability). Use only checks this change needs. Package-code plans run affected packages' `typecheck`/`typecheck:src` on the integrated branch before bounded verification; else generated prereqs + `bunx tsc --noEmit` per package; build only if it runs tsc; record exact command/result; no full-repo suite (`mstar-harness-core` § 定向执行与验证边界).

Development ACs and gates stay in the change's layer: never require live API/provider receipts, named/authenticated hosts/accounts, installed plugins/artifacts, devices, or deployed environments — those belong only to separately authorized operational/E2E scope. Rewrite in Prepare with isolated fixtures, `contract-integration`, local `hermetic-e2e` (ephemeral port, temp dir, seed fixtures), zero-mock `invariant-unit`, local CLI/MCP, or declared local capture (`visual` + `final` frontend adds one final local capture task before PR; `mstar-phase-gates/references/verification.md`). Review judgment, not a keyword lint.

| Pattern | Weak (do not use) | Strong (scope first) |
|---------|-------------------|----------------------|
| Executable bug | "run the tests" | `pytest tests/test_orders.py -k rejects_empty_order -v` → relevant regression fails before and passes after fix |
| Documentation | "run all docs checks" | `rg -n 'new-target' docs/setup.md` → changed reference matches verified target; record actual output |
| Removal | "scan the source tree" | `rg -n 'oldPattern' src/orders.ts tests/test_orders.py` → no matches in affected files |

Resolve real selectors before locking; no scoped entry → report the gap (never substitute a suite). Docs/policy use `Verification mode: scoped-check` evidence per `mstar-sdd/SKILL.md` with before/after criteria for policy. Lock pre-written black-box tests via `.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS` or `mstar verify lock-tests --paths <p1,p2>`; shared `evaluateHostWriteGate` (OMP/OpenCode/DSH/hooks) enforces tamper-lock and `write.verification-state-protected`; unlock outside the turn via coordinator-only `mstar verify unlock-tests --paths <path> --reason "<why>"` (leaf `verify.leaf-seat-forbidden`).

Surface map — every code-surface Files entry names its check or `lint.plan-quality.verification-set` fires. Only paths right after the Files label count:

| Files surface | Mapped check |
|---------------|--------------|
| `packages/engine/src`, `packages/cli/src`, `hooks/src` code literals | `bun run lint:ascii-literals` |
| `skills/**` | `bun run validation:drift` |
| repo-root `scripts/*.ts` | that script's own test/run (`bun test scripts/<name>.test.ts`, `bun run <script>`); `packages/*/scripts/*.ts` maps to nothing (tests beside it) |
| prose | scoped-check |

### 3. Hard boundaries
Each task lists **In scope** (only files it may modify) and **Out of scope** (related-looking files not to touch, with one-line reason).
### 4. STOP conditions
Plan-specific escape hatches, not boilerplate ("If `config.ts` no longer exports `getDb`, STOP — plan 003's migration may have landed first"; "If step 2 fails for a reason other than the missing import, STOP — `User.email` non-null assumption may be false"). Executor stops and reports instead of improvising.
### 5. Drift check
Stamp `planned-at-sha`; before execution run `git diff --stat <planned-at-sha>..HEAD -- <in-scope-paths>`. Changed in-scope files → compare current-state excerpts against live code; mismatch → STOP. In SDD this is `BASE_SHA` before Task 1.
### 6. Done criteria (machine-checkable)
Keep only selected, change-relevant criteria (drop inapplicable examples): scoped regression passes with red/green evidence; or docs scoped check resolves target (`scoped-check`, no test file); `git diff --check -- <in-scope-files>` exits 0; `git status --short` shows no out-of-scope edits. No repo-wide build/test/lint/typecheck for insurance (full suites are CI-owned absent explicit user exception). "Works correctly" is not a done criterion.
### 7. Task shape / session fit
Each task closes its declared Files and gates in **one focused implementer round**:
- **Effort (agent-oriented):** XS–XL band (`mstar-conventions/references/effort-estimation.md`); multi-session band never authorizes multi-round closure — split until each task closes alone.
- **Named split point:** where it breaks if one round fails, so PM splits without re-deriving.
- **Split strategies:** stack · by file group · horizontal (shared code first) · vertical (full-stack slices) (`mstar-audit/references/pr-review-operations.md` § Sizing & change shape); PR size thresholds stay review-owned.
- **Verification is not the shock absorber:** budget pressure never shortens/waives verification — stop and report for split/re-dispatch.
### 8. Run lifecycle ownership (file-native `mstar run`)
Declare how delivery progress and merge landing are tracked and by whom. Single-track Direct Contract needs no run ledger. Multi-track, stacked, or cross-session work uses `mstar run` on `{RUNS_DIR}/<id>/ledger.{json,md}`: primary coordinator / PM runs `mstar run init --id <id> --plan <plan-id>` → `mstar run track` → `mstar run status` → `mstar run land` (merge proof on target), then post-merge `mstar run archive` per Run Close Out (`mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out). PM owns front matter `status`; never hand-edit `ledger.json`.

## Relationship to existing plan elements

| This quality bar | Existing mstar element |
|------------------|----------------------|
| Self-contained context | `plan.main.md` front matter declarations (`plan_id`, `title`, `execution`, `working_branch`, `main_worktree_branch`, `delivery_kind`, `verification_*`, `rollout_safety`, `goal_contract_*`, `prototype_*`, `status`) + `## Goal Contract`, Global Constraints, Files/Interfaces |
| Verification gates | `plan.main.md` per-step "Run: `cmd`" lines |
| Hard boundaries | per-task Files (Create/Modify) + Out of scope |
| STOP conditions | per-task STOP conditions |
| Drift check | `planned-at-sha` / SDD `BASE_SHA` |
| Done criteria | per-step checkboxes with machine-checkable commands |
| Task shape / session fit | per-task **Effort** / **Split point** + `mstar-phase-gates` capacity check |
| Run lifecycle ownership | `plan.main.md` **Run tracking** note (`mstar run init|track|status|land|archive`) + PM front matter `status` |

## When to apply

| Plan source | Applies |
|-------------|---------|
| PM/architect Prepare | Full bar before `plan(locked)` |
| SDD task-brief (`mstar-sdd` brief under `{SDD_DIR}`) | Inherits from plan; brief carries excerpts forward |
| Hotfix (`inline`) | Relaxed — see `mstar-phase-gates` hotfix exception |

## Attribution
Self-containment, verification-gate, STOP-condition, and drift-check concepts adapted from [improve](https://github.com/shadcn/improve) (MIT, © shadcn).
