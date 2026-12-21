# Plan Quality Bar

The standard every implementation plan must meet before it is locked and dispatched. Applies to `{PLAN_DIR}` main plans and the SDD task-briefs derived from them. Extends the Plan 质量门 in **`mstar-phase-gates`** and the `plan.main.md` template.

## Core principle: write for a zero-context executor

SDD implementers start with a fresh session — they have not seen the Prepare conversation, the spec, or other tasks. A plan may be executed sessions or days later by a different model. If a plan references "the pattern discussed above" or "as agreed in clarify", it is broken.

The plan is the spec. Everything the executor needs must be in the file or reachable from a file path it names.

## Prepare-writing bar (Phase 1 editing roles)

The Phase 1 editing roles (`architect` → `writing-specialist`, plus PM's own product drafts) carry the mirror-image obligation of the principle above: **they are the ones who write the context carrier.** The PM draft and the compass are the artifact a fresh session reads, and a dispatched Phase 1 role works from disk — never from the PM's conversation. A decision that lives only in that conversation is invisible to the role, which will re-derive it wrong.

So the draft is held to the same self-containment standard as a plan:

- **Context first, depth second.** Locked direction, settled decisions, open questions with owners, non-goal rationale, constraint sources, acceptance seed, branch policy. Coarse detail is legitimate; an *unmarked* hole is not — it has no owner and no place to be discharged.
- **Every unfinished part carries its owner.** The marker grammar is defined once, in `mstar-iteration/references/phase-1-prepare.md` §1.3 (`TODO(owner: …)`); this file cites it and does not restate it.
- **An editing role discharges the markers naming it** in its own edit pass, re-owning to `PM` whatever it cannot close, and reports the count.
- **No role-owned marker survives the compass lock.** Cleared (or explicitly re-owned to `PM` and raised to the user) before compass `status: locked` — never silently dropped.

The unowned-`TBD` ban is unchanged at every stage.

## Quality checklist

Before a plan is locked, verify every item:

### 1. Self-contained context

- Every task names **exact file paths** (create / modify / test), not "the relevant module".
- **Current-state excerpts** — when a task modifies existing code, include the code as it exists today (short, with `file:line` markers), enough that the executor can confirm it is looking at the right thing.
- **Conventions to follow** — name the repo pattern (error handling, naming, layering) and point to one exemplar file: "Error handling follows the Result pattern — see `src/lib/result.ts` and its use in `src/users/api.ts:40-60`. Match it."
- **Interfaces** — consumed and produced signatures are listed verbatim, not paraphrased. When a task changes externally observable behaviour, its Interfaces also list the direct consumers found at prepare time, or state that none exist, so the executor inherits the blast radius; the implementer-side (`fullstack-dev*`, `frontend-dev`, `ops-engineer`) caller and consumer mapping stays with `mstar-coding-behavior` § Workflow, step 2 — Read the affected flow.
- **Goal Contract** — one `## Goal Contract` section with all six parts (Goal, Target users, Expected behavior change, Non-goals, Success signals, Assumptions), each carrying visible content, and front matter naming `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation: owner-confirmed` and `goal_contract_confirmed_at`. Only five parts are owner-confirmed — Goal, Target users, Expected behavior change, Non-goals and Success signals: changing one advances the revision and needs renewed confirmation; Assumptions are author inferences and change without a new revision. Admission refuses an incomplete or stale contract (`mstar-phase-gates` § Prepare, `docs/adr/archived/process/2026-12-11-goal-driven-delivery.md`).
- **Criterion and task trace** — one `## Acceptance Criteria` table with the six columns `ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition`: every row repeats the plan's contract revision, names at least one goal item enumerated as `- G<N>: …` in Expected behavior change or Success signals, and declares exactly one evidence type — `test`, `trace`, `screenshot/video` or `manual checklist`. Every task carries `Satisfies: <criterion ids>` right after its Files block. An untraced criterion, an uncovered goal item, an invalid evidence type or an untraced task refuses lock, naming the id and the correction (`mstar-phase-gates` § Prepare).
- **Orthogonal verification declaration** — front matter declares `verification_surface` (`visual` | `behavioral` | `none`), `verification_cadence` (`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`; `external-e2e` only in a separately authorized `mstar-e2e` workflow, never a development plan) and, when the surface is `visual` or `behavioral`, `verification_confirmation: owner-confirmed`. A `visual` plan also declares the confirmed `prototype_revision`; a `behavioral` plan needs no prototype baseline unless it declares one; a plan with neither obligation declares `none` with `final`. Lock refuses `none` + non-final cadence, `external-e2e` in development, and missing cadence section/required field. Contract → `mstar-phase-gates/references/verification.md`.
- **Cadence sections** — `sync-checkpoint` includes `## Verification Checkpoints` only at high-risk pivots (first exercise of a load-bearing Assumption, cross-plan contract handoff, or irreversible/expensive-to-unwind integration point); each Verification Checkpoint names its slice boundary (`delivery.head_ref` for inter-plan), first-tested `G<N>` items and Assumptions, one discriminating dev-layer probe with expected/disproving observation (no mock-only rerun, live provider, deployed environment, device or authenticated account), gated dependents, In-slice claims and Deferred-to-later-CP exclusions. `async-sidecar` includes `## Async Verification` with immutable `base_sha` (`branch.base` / `delivery.base_sha`), deterministic local `bootstrap` and `probe`, paired `scenarios` and `redaction`; `visual` needs an ephemeral port, temp state dir and real local visuals; `behavioral` a deterministic command/state probe. `final` and `none` omit both sections; `external-e2e` exists only in a separately authorized `mstar-e2e` workflow. Contracts → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints and `mstar-verification/references/shared/async-sidecar.md` § Async Verification.

### 2. Verification gates

Each verification step names the changed behavior, exact scoped command and expected result, or reusable evidence with its applicability. Use only checks needed for this change; discovering a repository command does not make it a gate. Package-code plans run affected packages' `typecheck`/`typecheck:src` on the integrated branch before plan QC; else generated prereqs + `bunx tsc --noEmit` in each package; build only if it runs tsc after them; record exact command/result; no full-repo suite. Scope authority → `mstar-harness-core` § 定向执行与验证边界. Verification gates stay inside the change's own layer: a development task never gates on a device, deployed environment, live provider, authenticated account, or installed artifact — that verification lives only in a separately requested `mstar-e2e` workflow (`external-e2e`), whose scenario rows are its tasks. A frontend plan's owner-confirmed `verification_surface: visual` with `verification_cadence: final` adds one final local capture task before the PR; declaration, evidence shape and boundary → **`mstar-phase-gates/references/verification.md`**.

Development ACs must not require a live API, provider receipt, named/authenticated host or account, installed plugin/artifact, a device, or deployed-environment proof. In Prepare, reject and rewrite such ACs in the same review using isolated fixtures, relevant unit/component/integration checks, a locally built CLI/MCP, or declared local capture. This is a review judgment, not a keyword lint: separately authorized operational/E2E scenarios belong to their independent workflow.

| Pattern | Weak (do not use) | Strong (scope first) |
|---------|-------------------|----------------------|
| Executable bug | "run the tests" | `pytest tests/test_orders.py -k rejects_empty_order -v` → the relevant regression fails before the fix and passes after |
| Documentation | "run all docs checks" | `rg -n 'new-target' docs/setup.md` → the changed reference matches the verified target; record actual output |
| Removal | "scan the source tree" | `rg -n 'oldPattern' src/orders.ts tests/test_orders.py` → no matches in the affected files |

These are examples, not commands to copy into every plan. Resolve actual paths/selectors before locking. No available scoped entry → report the exact gap; do not substitute a package/workspace suite. Non-executable docs/policy use `Verification mode: scoped-check` evidence per `mstar-sdd/references/file-handoffs.md`, with before/after criteria for policy changes. Executable changes retain their corresponding unit-test evidence.

The surface map — a Files entry on a code surface must name the check that surface maps to, or `lint.plan-quality.verification-set` fires. A Files entry surfaces only the paths it lists right after the label (`- Modify: \`a.ts\`, \`b.ts\``); prose before them or a quoted command line names no surface:

| Files surface | Mapped check |
|---------------|--------------|
| `packages/engine/src`, `packages/cli/src`, `hooks/src` code literals | `bun run lint:ascii-literals` |
| `skills/**` | `bun run validation:drift` |
| repo-root `scripts/*.ts` | that script's own test or run (`bun test scripts/<name>.test.ts`, `bun run <script>`), not `lint:ascii-literals`; a package-local `packages/*/scripts/*.ts` maps to nothing, its tests live beside it |
| prose | scoped-check |

### 3. Hard boundaries

Each task lists:

- **In scope** — the only files the executor should modify.
- **Out of scope** — files that look related but must not be touched, with a one-line reason ("deprecated path, scheduled for deletion").

### 4. STOP conditions

Plan-specific escape hatches — not boilerplate. Name the risks particular to this work:

- "If `config.ts` no longer exports `getDb`, STOP — the migration in plan 003 may have landed first."
- "If the test in step 2 fails for a reason other than the missing import, STOP — the assumption that `User.email` is non-nullable may be false."

The executor stops and reports instead of improvising. This is what lets a weaker model execute safely.

### 5. Drift check

Stamp the commit the plan was written against. Before execution, the executor (or PM) runs `git diff --stat <planned-at-sha>..HEAD -- <in-scope-paths>`. If any in-scope file changed, the executor compares the plan's "current state" excerpts against live code before proceeding. On mismatch → STOP condition.

In SDD, this maps to the `BASE_SHA` recorded before Task 1.

### 6. Done criteria (machine-checkable)

All **selected, change-relevant** criteria must hold. Remove inapplicable example rows rather than creating unnecessary work:

- Executable bug: `pytest tests/test_orders.py -k rejects_empty_order -v` passes; record the relevant red/green evidence
- Docs-only alternative: `rg -n 'new-target' docs/setup.md` matches the changed reference and its target resolves; record scoped-check evidence, no test file needed
- `git diff --check -- <in-scope-files>` exits 0
- No files outside the in-scope list are modified (`git status --short`)

Do not add repository-wide build/test/lint/typecheck gates for insurance. Full suites remain CI-owned unless the user explicitly authorizes a bounded local exception; this template never implies one.

"Works correctly" is not a done criterion.

### 7. Task shape / session fit

Each task fits **one focused implementer round** — the round closes the task's declared Files list and verification gates, not a slice of them:

- **Effort (agent-oriented)** — every task cites its band from the existing XS–XL scale (`mstar-conventions/references/effort-estimation.md`). A size estimate and a one-round closure assertion are distinct: a multi-session band never authorizes a multi-round task — split until each task can close its own Files and gates.
- **Named split point** — every task states where it breaks if one-round closure fails, so PM can split without re-deriving the boundary.
- **Split strategies** — apply the review split shapes (`mstar-audit/references/pr-review.md` § Sizing & change shape) to task boundaries, each slice with explicit interfaces and independent proof: stack · by file group · horizontal (shared code first) · vertical (full-stack slices). They shape task boundaries; PR line-count thresholds stay review-owned.
- **Verification is not the shock absorber** — **Budget pressure MUST NOT shorten or waive any assigned scoped verification.** If the round cannot close, stop and report for split/re-dispatch instead of cutting checks.

### 8. Engine lifecycle ownership

**Who advances this row's state, when and with what evidence?** Name the primary coordinator's ordinary prepare/progress/complete actions and declared route: iteration complete verifies the already-performed serial merge; standalone development verifies its registered source without the iteration delivery group; standalone report-only needs only QC/PM Acceptance under the policy declared at registration. After Done, iteration and development run compound disposition (iteration rows continue to the next while the parent retains specs/ADR promotion/PR/proved-merge/close; development retains compound/PR/proved-merge/close); report-only closes terminally without compound, fabricated Git or PR. Missing facts use the supported ordinary operation, not hand-edited state. Semantic authority → `plan-workflow-lifecycle-contract.md` §3 (delivery routes) and §4 (evidence contracts); steps → `mstar-roles/references/project-manager/plan-management.md`.

## Relationship to existing plan elements

| This quality bar | Existing mstar element |
|------------------|----------------------|
| Self-contained context | `plan.main.md` front matter — the declarations `plan_id`, `title`, `execution`, `working_branch`, `main_worktree_branch`, `delivery_kind`, `verification_surface`, `verification_cadence`, `verification_confirmation`, `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation`, `goal_contract_confirmed_at`, `prototype_revision`, `prototype_confirmation`, `status` live there and nowhere else in the plan; body labels are never declarations — plus the `## Goal Contract` section, Global Constraints and per-task Files/Interfaces |
| Verification gates | `plan.main.md` per-step "Run: `cmd`" lines |
| Hard boundaries | `plan.main.md` per-task Files (Create/Modify) — extended with explicit Out-of-scope |
| STOP conditions | New — not previously formalized |
| Drift check | SDD `BASE_SHA` — generalized to all plans |
| Done criteria | `plan.main.md` per-step checkboxes — elevated to machine-checkable |
| Task shape / session fit | `plan.main.md` per-task **Effort (agent-oriented)** / **Split point** slots + `mstar-phase-gates` capacity quick-check — one-round Files-plus-gates closure per task |
| Engine lifecycle ownership | `plan.main.md` **Engine lifecycle** block — scoped verb sequence, declared completion routes (iteration / standalone development / standalone report-only), delivery-tail evidence order |

## When to apply

| Plan source | Applies |
|-------------|---------|
| PM/architect Prepare | Full bar before `plan(locked)` |
| SDD task-brief (extracted from plan) | Inherits from plan; `mstar sdd task-brief` carries excerpts forward |
| Hotfix (`inline`) | Relaxed — see `mstar-phase-gates` hotfix exception |

## Attribution

The self-containment, verification-gate, STOP-condition, and drift-check concepts are adapted from the [improve](https://github.com/shadcn/improve) skill (MIT, © shadcn), integrated into Morning Star's plan-artifact conventions.
