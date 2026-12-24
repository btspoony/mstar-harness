# Plan Management Reference

Use for `{HARNESS_DIR}` / `{PLAN_DIR}` initialization, status syncing and plan lifecycle operations. Delivery-kind declarations, lifecycle stages, evidence contracts, failure semantics and engine seams are owned by `references/plan-workflow-lifecycle-contract.md`; this reference keeps the PM operational sequence and command surface.

## Directory Discovery

Follow `mstar-conventions` for canonical discovery: the harness root is fixed at `<git main worktree root>/.mstar`; `.mstarc` declares only the corpus and sub-directory layout.

- `harness_dir`, `MSTAR_HARNESS_DIR`, `.agents/`, `.plans/` and `plans/` never select a root: the first two are parsed or read and ignored, the rest are never probed.
- A legacy-only checkout resolves no harness root; `mstar harness init` creates one (an existing collaboration lane advances only its own schema via `mstar store upgrade --operator <name>`).
- `{PLAN_DIR}` defaults to `.mstar/plans/`.

## Initialization Checklist

1. Bootstrap with `mstar harness init`. It creates `{HARNESS_DIR}`, `{PLAN_DIR}`, `iterations/`, `sdd/`, `reviews/` and `{NOTES_DIR}` (default `.mstar/notes/`).
   - It writes the tracked `.mstarc` at the harness dir's parent at `<workspace-root>/.agents/` with `knowledge_dir` / `specs_dir` / `adr_dir` = `.agents/*`, never `harness_dir`; only when no `.mstarc` is in scope and that parent lies inside the scaffold root. Existing files are never edited.
   - It creates resolved `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` / `{ADR_DIR}`, seeds the ADR tree (`README.md`, `proposed/TEMPLATE.md`, `implemented/TEMPLATE.md`, four buckets; class dirs on first record) and writes `<workspace-root>/.agents/AGENTS.md` (never `{HARNESS_DIR}/AGENTS.md`). Reruns are no-ops.
2. Activate execution authority with `mstar store init`. File-era inputs are never read or imported (`docs/migration-6.0.md`); `mstar store upgrade --operator <name>` advances only the collaboration lane. A harness without an ACTIVE store has no execution authority.
3. Ensure the Morning Star process-artifact gitignore set is present (canonical snippet → `mstar-conventions` SKILL.md「Git 跟踪策略」): `{HARNESS_DIR}/` as a whole — `archived/`, `iterations/`, `plans/`, `sdd/`, `reviews/`, `status.json`, `workflows/`, `notes/`, `store.db`. `.mstarc` and `.agents/**` are tracked, so they need no ignore rule. Per-plan `{SDD_DIR}/review/` is created by the SDD/review flow when needed.
4. Optional: `{KNOWLEDGE_DIR}/README.md` (defaults under `.agents/` in a bootstrap layout). The scaffold creates `{NOTES_DIR}`; `workflows/` subdirs are created on demand by engine writers — no pre-creation.
5. Assignment homes are created on demand when the PM writes an `Assignment file` document: `<base>/<identity>/assignments` of the sdd / iteration / workflow base (`resolveAssignmentDir`, precedence plan → iteration → workflow), with flat `{HARNESS_DIR}/assignments` as a read-only source. Symbols → `mstar-conventions` § 路径符号 (`{ASSIGNMENT_DIR}`); document shape → `mstar-dispatch-gates/references/dispatch-and-assignment.md` § Assignment Template (Canonical).

If legacy plan directories already exist, reuse them; avoid dual-structure duplication.

## Git Tracking Policy

**Principle:** process stays local; results are shared with the team. The default-tracked and default-gitignored sets and canonical snippet live in `mstar-conventions` SKILL.md「Git 跟踪策略」.

In the bootstrap layout the harness dir is one fully ignored `.mstar/` declared by tracked `.mstarc`; tracked results are `.agents/AGENTS.md`, `.agents/knowledge/**`, `.agents/specs/**` and `.agents/adr/**` (the layout declaration is the source of truth, so a re-pointed corpus stays tracked at its declared path).

- Under **ACTIVE** execution authority, registry, workflow/plan rows, sessions, leases and frozen inputs live in `{HARNESS_DIR}/store.db` (read via `mstar status validate` / `mstar plan status`, resolving `controlHarnessDir` with `mstar harness paths` first; mutate via public `mstar` verbs).
- Retired file-era inputs are refused (`execution.consumer-not-ready` / `execution.direct-write-refused`; `docs/migration-6.0.md`). Keep authored main plan markdown current without default `git add`/`git commit`. Open findings are store issues; promote durable decisions into tracked knowledge/specs/`.agents/AGENTS.md`.
- If a project explicitly opts into tracking process artifacts, record that policy in `.agents/AGENTS.md` and ensure team alignment.

## PM Operations

- On plan create/update: use `mstar plan run` or the appropriate `mstar plan` verb to maintain the store-backed registry and workflow/plan rows in the same coordination round; keep the authored main plan aligned. File synchronization is not a state route.
- Before first non-trivial implement dispatch: ensure the authored main plan exists with front matter `plan_id`, and that id is registered.
- After each Completion Report: sync status before the next dispatch (`report-to-status` is Yellow advisory per `mstar-phase-gates/SKILL.md` — lag warns rather than hard-blocks).
- On entering `InReview`: ensure the review bundle path (`{SDD_DIR}/review/`) and aligned review metadata are set; write durable gate summaries back to the main plan/status artifacts.
- On `Done`: ensure every confirmed finding is captured as an issue linked to the plan, with closures carrying disposition and evidence (capture contract → `mstar-collaboration`「Issue capture」).
- At plan commitment: register the workflow through the authorized producer (`mstar plan run`, command shape below) under an independently acquired identity; it takes no `--session-ref` (no session row exists before the workflow does). No verb imports or lifts a retired execution source.
- Record compound disposition and, when needed, `merge.commit` (or `merge.commits` in landing order when the delivery landed as several squashes) through `mstar workflow evidence --workflow <id> --file <payload.json>`; PR identity derives from registered branch anchors.

```text
mstar plan run --plan-file plans/<id>.md
  --delivery-kind <development|verification/report-only>
  [--branch-base <branch>] [--branch-work <branch> --branch-target <branch> | --completion-policy <text>]
  [--operation <id>] [--harness <dir>]
```

Delivery kind is declared here, never inferred: `development` requires `--branch-work` + `--branch-target`, while `verification/report-only` requires `--completion-policy` (declaration semantics → `references/plan-workflow-lifecycle-contract.md` §1/§4a).

### Row Completion Routes

- **Direct row operations:** the primary coordinator selects workflow/plan for `show`, revisable `prepare`, `progress`, `issue-add`, `issue-close` and `complete`. Defaults are `pm-acceptance` / `allow-residual`; valid source facts/defaults need no ceremonial prepare. Active legacy `mandatory` rows use ordinary prepare (which records `pm-acceptance`) then completion retry, preserving state and historical evidence → `skills/pm/references/acceptance.md`. Leaves receive task instructions, not engine authority.
- After independent QC and PM Acceptance, direct `complete` records evidence and writes `Done` transactionally with the `acceptance: {gate: "pm-acceptance", decision: "pass", report: "<real report>"}` carrier (a stored completion written before the rename carries `qa` and reads through the single read-side acknowledgement).
  - **Iteration/non-standalone:** the coordinator performs the real serial merge in the recorded delivery checkout, then supplies its actual `base_sha`, `result_sha` and `layer_ref` to complete. The engine verifies the layer ref resolving to the result, source/review ancestry, two-parent merge ancestry and the detached delivery checkout at the recorded line, then releases applicable write/merge exclusion. No child PR is created. Route semantics → `references/plan-workflow-lifecycle-contract.md` §3–§4.
  - **Standalone development:** complete verifies the source commit, registered `branch.work` and clean source checkout without the iteration delivery group. The workflow remains running for its own compound/PR/merge/close tail.
  - **Standalone report-only:** complete with QC/PM Acceptance under the registered completion policy, a registration-time declaration with no payload to record. No Git merge or source proof is invented, and delivery-group inputs refuse. The workflow remains running until terminal close.
- **Recovery:** retry the same ordinary operation and retain its applied/partial/replay receipt. An exact completion replay performs no Git again and changes no completion timestamp. Missing source facts use prepare; stopped coordinator recovery uses `mstar workflow resume --recover`, never a per-row identity.

## Delivery Tails

- **Iteration row (after Done):** run compound disposition (`created` / `updated` / reasoned `skipped`; review → `mstar-knowledge`, steps → `mstar-knowledge/references/compound-workflow.md`) in the recorded delivery worktree; record it in the plan's authored `## Review Gate Summary` (the completion payload is written and not amended).
- Advance the plan's layer ref over tracked knowledge/CONCEPTS changes only when the capture changed tracked files; reasoned `skipped` with no tracked change needs no commit. No per-row PR or workflow delivery evidence; the next row starts only after this step finishes.
- **Standalone development (after Done), four steps:** (1) compound disposition in the checkout carrying the delivery branch, before the PR head is finalized; (2) publish the PR, drive it to merge-ready, then authorize and verify the merge through `mstar-delivery/references/pr-delivery.md` with its standalone authorization source (project merge requirements + owner approval naming PR and head; absent → STOP, never invent a compass).
- (3) close through `mstar-artifacts/references/workflow-close.md`「Terminal write」→「Unregister」→「Projection reconciliation」→「Cleanup handoff」, whose delivery-evidence consult proves the merge by the local Git association rule; (4) optionally discard terminal rows with `mstar workflow cleanup --workflow <id> --reason <text>`, which re-reads promotion evidence instead of re-proving the merge; stage semantics and failure behavior → `references/plan-workflow-lifecycle-contract.md` §3–§4.
- **Standalone report-only (after Done):** the tail is the close itself — `mstar workflow close --workflow <id> [--session-ref <wire>] [--operation <id>] [--reason <text>]` writes `completed` on every-Done rows plus QC/PM Acceptance and the registered policy, then unregisters the root entry.
- `mstar workflow status --workflow <id> --close-check` is diagnostic/recovery only. Terminal execution rows may then be discarded via `mstar workflow cleanup --workflow <id> --reason <text>`; no compound, PR or merge stage exists for this kind.
- **Standalone development PR body:** follow `mstar-delivery/references/pr-description.md`, including `## Visual evidence` and the `verification_surface: visual` publication gate in `mstar-delivery/references/pr-delivery.md` § Publish the PR.
- Reconcile a `verification_surface: visual` plan's accepted local capture to the publishable head before PR creation, publish it on the PR after it exists (scenario summary and key screenshots in body, long material in linked comments), read back every link before merge-ready, and discard local artifacts last.
- When the first publication head differs from the acceptance head, record why each capture still applies without rewriting its recorded head or recapture affected scenarios before creation.
- **Active own-scope mutations / close:** when caller identity unambiguously selects the current scope, the session reference, current token and operation id may be omitted; the CLI derives the scope token and generates one fresh operation id. Registration derives its root creation token internally; workflow writes derive workflow tokens and plan writes plan tokens when omitted. Explicit references/tokens are checked constraints.
- **`failed` / `stopped` exposure:** `mstar workflow close --outcome failed|stopped --reason <text>` runs under the acquired coordinator identity against the DB lifecycle's terminal branch; it records terminal status and removes the ACTIVE registry row in one operation, so `mstar workflow cleanup` follows directly. Never hand-edit or close as `completed`; a registry residue repairs by restating the same `--outcome`, not by a completed close (semantics → `references/plan-workflow-lifecycle-contract.md` §4h/§5).
- **Merge-ready check:** standalone `development` plans and iterations use `mstar-delivery/references/pr-delivery.md`「Merge-ready checklist」 (no pre-merge `--close-check`; `mstar workflow status --close-check` is post-close only).

## Plan / Status NEVER

- **NEVER** let store-backed workflow/plan rows and authored main plan markdown drift within the same coordination round — reconcile through public engine verbs and plan edits, or mark `Blocked`; never patch ACTIVE root/snapshot files.
- Keep `report-to-status` synced after each Completion Report (Yellow advisory per `mstar-phase-gates/SKILL.md`; lag emits warnings rather than hard-blocking the next dispatch).

## Stage Transitions

- Non-hotfix path: `specify -> clarify -> plan -> tasks -> implement -> InReview -> Done`.
- Standalone development plans: row `Done` is not workflow completion — the delivery tail runs to proved merge + terminal close.
- Standalone report-only plans: row `Done` is not completion — `workflow close` plus close-out projection finish it; no PR or merge exists.
- Iterations: at terminal close, a readable checkout + target ref with non-matching proof soft-lands with `recovery.warnings[]` `delivery.merge-unverified-locally`; missing/unreadable checkout or unresolved target stays hard `PHASE6_DELIVERY_MERGE_UNPROVEN` (use `--outcome stopped` for genuinely unlanded stacks).
- Hotfix path may be compressed but needs a post-fix clarify/RCA follow-up note. One minimal workflow/plan registration precedes the first edit; the fix commits and its draft PR open immediately after that commit without the pre-PR full ceremony.
- Base is mode-specific: a standalone hotfix opens from the registered branch onto the recorded target branch; an iteration hotfix is carried by the iteration's layer ref (`mstar-iteration/references/pr-stack.md`) with no separate PR against target.
- Draft opening is not entry into PR delivery or merge authorization; promotion plus every merge gate stays in force.
- New constraints during implement: write back to the plan before continuing.

## Hard Blocks

Red/Yellow authority → `mstar-phase-gates` (SSOT). Core hard stops include safety, merge and store-integrity boundaries (no direct feature commits to `main`, no unauthorized PR merges, no bypassed write locks or path constraints); explicit blind-packet contamination (`verify.packet-contaminated`), undisposed Steering Memos (`coordination.steering-unresolved`), unresolved blocking findings (`coordination.findings-open`), scope mismatch (`coordination.scope-mismatch`); and missing plan file/status registration before first implement.

Ceremony gaps (task board, report-to-status sync, absent/imperfect local QC or acceptance reports, plan-quality lints) soft-land as Yellow advisory `recovery.warnings[]`.
