# Command reference

The slash commands this repository ships live in [`commands/`](../commands). This page indexes all twelve: the work mode and view each one runs, what it does, the argument form it accepts, which sibling to reach for, and the skill that owns its semantics.

Two boundaries hold across the page. Every command is a **user entry point** — none of them is a subagent target, and a leaf executor that receives one refuses it on role grounds. And this page is a **router, not a second protocol home**: the mode contract is **`mstar-harness-core`** → `references/entry-contract.md`, every behavioural rule stays with its owning skill, while the `mstar-harness` binary reference — the `plan` verbs, flags and exit codes — stays with the **`mstar-use-cli`** skill, and install / `init` / `doctor` with [`INSTALL.md`](../INSTALL.md).

## Work modes

Every entry declares one of two modes (`mstar-harness-core` → `references/entry-contract.md` is the SSOT):

- **`lead`** — `project-manager` owns orchestration: the state machine, QC, PM Acceptance, the delivery chain and Done. The three `/iteration-*` commands are the lead command entries; the `pm` skill entry is the plain single-plan/hotfix route.
- **`direct`** — no orchestrator: one View completes one bounded unit and stops. `read-only` writes no tracked file and no store row, so the report is the deliverable; `writable` writes tracked files inside the declared scope only, publishing an AC list before the first edit and an `AC | Evidence | Result` table at the end; `verification` runs only explicitly authorized environment checks and delivers their evidence report; `coordination` relays one bounded message with no View, tracked write or lifecycle row and delivers a communication report.

A direct command never becomes a coordinator and dispatches no second role seat beyond a read-only `scout` / `explore` fan-out under an explicit delegation grant. When a request needs multi-plan or iteration work, the delivery chain, merge authorization or independent multi-seat review, the direct entry stops and names the lead entry to use instead.

The routed direct **skill** entry is `drt`: skill-form only, with no slash command of its own — a skill-invoking host loads it as a skill (e.g. `/skill:drt`), and it selects its own closure from the role capability declarations at run time. A registered standalone task pack (`/amazing-wish`, `/orche-with-wish`, `/amazing-audit`, `/amazing-test-audit`, `/amazing-pr-review`, `/amazing-e2e-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-skills-improve`, `orche`) never passes through that loader: it boots only the bounded closure its own card declares (`mstar-harness-core` → `references/entry-contract.md` § Standalone task-pack boot). `drt` routes by explicit binding first, then request shape, and runs under the same direct contract. Naming: `amazing-*` is a direct command without repository writes (read-only or verification), `codebase-*` is a direct command with repository writes, and `iteration-*` is the lead iteration lifecycle; `orche-with-wish` is the standalone Wish-to-PM handoff command. `pm`, `drt` and `orche` are the three skill entries; `orche` is the standalone coordination entry.

## Store CLI: bootstrap, collaboration upgrade, backup and recovery

The `store` verbs administer project harnesses, including the main worktree's canonical control root. `--harness <path>` selects that project explicitly; omitting it uses normal discovery from the working directory. CLI and MCP use the same domain operations. Native SQLite transactions/CAS, authorization, verified-backup checks and migration/activation guards remain; application file/directory mutexes do not.

Bootstrap is `mstar harness init` followed by `mstar store init`, which creates and activates the fresh execution store at the single `execution-base-active-only` schema and establishes the repository's collaboration authority. Execution state is disposable: this release has no execution import, export, restore or schema upgrade, and a store written by another generation refuses `store.schema-unsupported` rather than being read or upgraded. That recovery is create-only, so it cannot replace the refused file in place: recover work items from Git and collaboration; if the file still holds collaboration rows, publish that lane first with a release or build that admits its recorded generation and verify the handoff; once the file owns no collaboration data, move the retired `store.db` (with its `-wal`/`-shm` sidecars) aside or remove it and run `mstar store init`, or start from a fresh clone.

`store init --discard-legacy` retires file-era inputs that would block initialization through the `legacy_input_retirement` ledger. A tree whose only historical inputs are execution-era (`status.json`, workflow snapshots) retires them beside a freshly published collaboration lane. A tree holding a project register or an `iterations/` index first needs the reviewed register migration — `store migrate --out <path>`, review the manifest, `store migrate --apply --manifest <path>`, `store activate --manifest <path> --operator <name>` — and then the same discard. `store retire --manifest <path>` archives the reviewed register files. If a post-publication handle acquisition fails (`store.created-handle-failed`), the store was published and is never recreated; the refusal names the state it published and the same-entry continuation, and `store init --discard-legacy` resumes a staged discard.

`store init --discard-legacy` is the finish of a collaboration cutover while file-era inputs remain: its admission accepts an ACTIVE lane whose recorded activation or active cutover publication describes the live generation, and it retires the inputs into `retired-legacy/<epoch>/` and `legacy_input_retirement` without importing them into the lane. When no file-era input remains beside an active lane it refuses `store.upgrade-state-changed` with reason `discard-legacy-not-applicable`; the continuation is plain `store init --harness <abs>` without the flag.

Terminal execution rows are removed only by the promotion-checked discard, `workflow discard --workflow <id> --reason "<text>" [--expect <revision>] [--operation <id>]`: one store transaction deletes a terminal, unregistered lifecycle's rows after re-reading the promotion its kind requires from what the close stored, keeps the discard's own receipt as the replay anchor, and leaves Git documents, the planboard and collaboration work items untouched. A completed development plan whose delivery block was never recorded is repaired first with `workflow evidence --workflow <id> --reason "<text>" --file <absolute-json>`, which fills only the absent `compound` (and optional `merge`); a row status, completion-record, delivery-kind or policy gap has no mutating repair — preserve the execution store as evidence and escalate. On both terminal operations `--expect` is the positive header revision `status validate` lists for the closed header, not the workflow token active workflow commands take.

`store upgrade --operator <name>` is the collaboration lane's schema route only. It advances an admitted older collaboration lane to the current version, or publishes the lane for this scope when none exists; it never imports or upgrades execution state, and when it publishes a missing lane it reads `store.db` solely to refuse a combined source (`collaboration.cutover-required`). `store backup --out <abs-manifest>` publishes the verified collaboration image beside its manifest; execution state is not part of a backup. `store collaboration restore --harness <abs> --backup <abs-manifest> --operator <name> --attestation <abs>` restores that image create-only into an absent target.

A combined store that still owns collaboration rows is handed on by the reviewed cutover: `store collaboration plan --harness <abs> --out <abs-manifest>`, then `apply --harness <abs> --manifest <abs-manifest>`, then `activate --harness <abs> --manifest <abs-manifest> --operator <name> --attestation <abs-json>`. A combined source written by an earlier execution generation must be fenced by a release or build that admits that source generation; the current build cannot read it and refuses with `store.schema-unsupported` instead of staging a cutover. For a combined source this build can read, runtime collaboration reads, `store init` and `store upgrade` refuse `collaboration.cutover-required` until the handoff completes; an earlier generation is refused as `store.schema-unsupported` and needs the compatible release or build named above. A replacement checkout binds an already published authority with `store collaboration adopt --harness <abs> [--expect-store <store-id>]`; `store init` never adopts. The remote lane adds `store collaboration remote status|bind|observe|…`, whose host procedure belongs to the `mstar-remote-collaboration` skill. A checkout that recorded a selector observation and whose canonical origin genuinely stopped publishing the selector leaves `collaboration.stale-binding` only through the CLI-only `store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>`: it publishes a create-only receipt first, then removes the observation, and retires a v3 binding only after proving the origin publishes none and its cache holds zero unsettled intents.

For an earlier generation such as a schema-18 combined store the compatible releases are the published bridge line — `5.0.0`, `5.0.1` and `5.1.0` — and `5.2.0` and later refuse it. `adopt` binds a lane at any generation this build can upgrade, so a lane the bridge published is bound with this build's `adopt` and then advanced with `store upgrade`; a released `5.3.0` still binds a v1 or current-version lane only and refuses that lane with `store.schema-drift` under `collaboration.unreadable`, so on that binary the same `adopt` runs with the `5.1.0` bridge. Once that handoff is verified, the refused or intermediate `store.db` and its `-wal`/`-shm` sidecars are moved to a retained path and `store init --harness <abs>` creates the fresh execution store: plain when no file-era input remains, otherwise `store init --discard-legacy`, whose admission accepts an active cutover publication for the live lane and which retires the inputs into `retired-legacy/<epoch>/` and `legacy_input_retirement` without importing them. The versioned sequence, the read-only preflight and its isolated single-row cleanup are in the [bridge runbook](migration-5.0.md#bridge-from-a-legacy-combined-store).

`store composite-abandon --harness <abs> --operation <operation-id> --operator <name> --reason <text>` releases a stuck cross-domain reservation. Workflow notes are ordinary admitted append facts, not execution authority; current-session, provenance and trusted-target checks govern admission, but an admitted append may finish after a later session revocation, and repeated IDs may append again.

Exact flags, schema and exit codes are owned by the current command help (`mstar schema --command store.<verb>`) and the `mstar-use-cli` skill.

| Command | Work mode | View | Purpose | Owning skill |
|---------|-----------|------|---------|--------------|
| [`/iteration-start`](#iteration-start) | `lead` | `project-manager` | Start an iteration: interactive direction lock, then the full lifecycle | `mstar-iteration` |
| [`/iteration-drive`](#iteration-drive) | `lead` | `project-manager` | Drive/resume the selected locked iteration with one primary coordinator | `mstar-iteration` |
| [`/iteration-loop`](#iteration-loop) | `lead` | `project-manager` | The same lifecycle end to end, autonomous lock, minimal human intervention | `mstar-iteration` |
| [`/amazing-audit`](#amazing-audit) | `direct · read-only` | `code-reviewer` | Read-only survey of a codebase → a prioritized review report | `mstar-audit` |
| [`/amazing-wish`](#amazing-wish) | `direct · read-only` | `none` | Delusional-first product wish: three approaches, an order-of-magnitude target and the cheapest falsifying experiment | `mstar-wish` |
| [`/orche-with-wish`](#orche-with-wish) | `direct · writable` | `none` | Wish report when no Wish Prompt exists; otherwise save the lead design and send the Wish Prompt to a PM agent session through `orche` / `herdr-core` | `orche-with-wish` |
| [`/amazing-test-audit`](#amazing-test-audit) | `direct · read-only` | `code-reviewer` | Read-only test-suite audit → findings to delete / repair / consolidate tests | `mstar-audit` (`tests` focus) |
| [`/amazing-pr-review`](#amazing-pr-review) | `direct · read-only` | `code-reviewer` | Read-only pre-merge review of a PR / branch / diff → one verdict | `mstar-audit` (`pr` variant) |
| [`/amazing-e2e-check`](#amazing-e2e-check) | `direct · verification` | `ops-engineer` | Explicitly requested E2E / browser / device / deployment verification | `mstar-e2e` |
| [`/codebase-comment-cleanup`](#codebase-comment-cleanup) | `direct · writable` | `fullstack-dev` | Triage every code comment into delete / ADR / issue / keep-with-shape, ratcheted per PR | `mstar-coding-behavior` |
| [`/codebase-arch-governance`](#codebase-arch-governance) | `direct · writable` | `fullstack-dev` | Converge a codebase toward its ideal shape in closed, verified batches | `mstar-coding-behavior` |
| [`/codebase-skills-improve`](#codebase-skills-improve) | `direct · writable` | `prompt-engineer` | Audit agent-facing text and lift each requirement to its strongest carrier | `mstar-skill-authoring` |

iteration-start locks interactively, iteration-drive resumes an already locked iteration, and iteration-loop runs the whole lifecycle autonomously. None launches a per-row PM.

## /iteration-start

```text
/iteration-start [direction] [pause]
```

**Purpose** — Phase 1 of an iteration: research, interactive direction lock with `grill-me`, compass and plans, the Review & Edit chain, PM lock, registration (`branch.base` / `branch.target`) and its detached delivery worktree — then auto-continue into execute, close and the delivery chain.

**When** — you are starting a new iteration and want to converge on its direction with the PM. `pause` stops after Phase 1 (lock + recorded detached delivery worktree) so you can inspect the artifacts and continue later with `/iteration-drive`; `/iteration-loop` is the same lifecycle with an autonomous lock instead.

**Args** — `direction` is a free-text hint that narrows the candidate scope and seeds `grill-me`; it is not a lock, and the lock stays interactive. A token that is exactly `pause` (case-insensitive) is the flag; the remaining tokens join into `direction`, so `/iteration-start pause` is a pause with an empty hint.

**Hosts** — Cursor Plan mode takes the alternate Phase 1 path (empty CreatePlan scaffold → feedback loop → deferred grill) instead of the plain path; every other host runs the plain path. It is the only command that reads the bundled, non-`mstar-*` `skills/grill-me/` skill.

**Defined in** — [`commands/iteration-start.md`](../commands/iteration-start.md); semantics → `mstar-iteration` (`references/phase-1-prepare.md` for Phase 1 detail, `references/command-shared-invariants.md` for the shared invariants from execute through delivery); host dispatch → `mstar-host`.

## /iteration-drive

```text
/iteration-drive
```

**Purpose** — drive the active iteration to completion: Autonomous Execute with layered PRs published and driven to merge-ready alongside it, then authorized and merged in stack order during execution or afterward → iteration-close → any nonempty close-delta layer → the whole-chain proof → Workflow Close Out. Done is Workflow Close Out complete (Terminal write → Unregister → Projection reconciliation → Cleanup handoff); neither an open PR, nor a merged PR, nor a merge-ready exit is Done by itself.

**When/arguments** — resume or advance an already locked iteration, with no arguments. Reject every nonempty argument shape before boot; never reinterpret unsupported input as whole-iteration authorization. PM stays in the primary session; a leaf receiving this command refuses it.

**Defined in** — [`commands/iteration-drive.md`](../commands/iteration-drive.md); phase route and transition gates → `mstar-iteration` (`references/phase-2-worktree-lease.md`, `references/phase-3-iteration-close.md`, `mstar-roles/references/project-manager/pr-delivery.md`, `mstar-roles/references/project-manager/workflow-close.md`); helper-skill discovery → `references/pr-helper-discovery.md`.

### Direct row operations

The primary coordinator uses ordinary `show`, revisable `prepare`, `progress`, `issue-add`, `issue-close` and direct `complete`. Source facts live in row metadata. Acceptance uses `pm-acceptance`; a new row without recorded cleanup defaults to `allow-residual`. On reprepare, omitted `findingsCleanup` preserves the recorded value; an explicit value revises it. Valid facts/defaults need no ceremony. Active configuration remains revisable. Completion records the `acceptance: {gate, decision, report}` carrier, which requires `pm-acceptance`, `pass` and a real acceptance report; optional `acceptance-gate` is fixed-value, not a selector, and `qa_gate` remains only the stored prepare-configuration key. An active historical `mandatory` row recovers through same-row `plan prepare --acceptance-gate pm-acceptance`, then completion retry, preserving progress, issues, source metadata, unrelated rows and historical authorship. Leaf Assignments carry task scope/evidence, not coordinator authority.

All rows use the same workflow coordinator, transaction/CAS/receipt discipline and declared-route completion:

| Route | Direct completion proof | Outer obligation |
|---|---|---|
| Iteration/non-standalone | Reviewed source, independent QC, PM Acceptance and the real serial two-parent delivery merge into the delivery head ref in the recorded detached delivery worktree, with the actual delivery base/result SHAs and layer ref | Row then runs its own compound; parent specs/ADR promotion/PR/verified merge/terminal close; no child PR |
| Standalone development | Reviewed source, independent QC, PM Acceptance and clean registered source checkout/ref, without the iteration delivery group | Own compound/PR/verified merge/terminal close |
| Standalone report-only | QC/PM Acceptance under the registered completion policy, without a fulfilment payload or invented Git delivery proof | Evidence-backed terminal close; no compound/PR/merge |

Completion never performs Git merge or an ownership transfer. The coordinator explicitly merges once in the recorded detached delivery worktree and then complete verifies the actual result. Lost output means retry complete against actual facts, not a second merge. Resolve/abort a real conflict in Git. Exact replay preserves completion timestamps. Recovery replaces only the explicitly stopped workflow coordinator; row-specific sessions/launches are removed.

Runtime sequence → `mstar-iteration/references/phase-2-worktree-lease.md`; fields/lifecycle → `mstar-artifacts`; exact flags/JSON/exit codes → `mstar-use-cli/references/plan-and-workflow.md`.

## /iteration-loop

```text
/iteration-loop [direction] [scale]
```

**Purpose** — the whole lifecycle end to end with minimal human intervention: code-first research and an **autonomous** direction lock (no `grill-me`), then the same chain — execute with layered PRs (published and driven to merge-ready alongside it, then authorization and verified merge in stack order during execution or afterward) → iteration-close → any nonempty close-delta layer → whole-chain proof → Workflow Close Out. Done is Workflow Close Out complete (Terminal write → Unregister → Projection reconciliation → Cleanup handoff).

**When** — unattended or cloud runs that should not wait on a direction dialogue. `/iteration-start` locks interactively and `/iteration-drive` resumes an already locked iteration.

**Args** — `direction` is free text that constrains the lock; it may be empty. A trailing token of exactly `S` / `M` / `L` / `XL` (case-insensitive) is `scale`, and the remaining text joins into `direction`, so a lone scale token means an empty direction.

**Scale** — budgets the iteration's **business** plans: `S` 1, `M` 2–3, `L` 3–4, `XL` more than 4. The budget rules — including what the budget does not count — live in `mstar-iteration`.

**Defined in** — [`commands/iteration-loop.md`](../commands/iteration-loop.md); semantics → `mstar-iteration` (`references/phase-1-prepare.md` and `references/autonomous-direction-lock.md` for Phase 1; execute through Workflow Close Out are delegated to the `/iteration-drive` route) plus `references/command-shared-invariants.md`.

## /amazing-audit

```text
/amazing-audit [quick|deep] [category|prompt|harness|simplify|branch|next|roadmap]
```

**Purpose** — a read-only survey of a codebase as a senior advisor, producing a prioritized, evidence-backed review report under the review tree (`{REVIEW_DIR}/<date>-codebase-<level>-<round>/`). No source edits, no workflow or plan write, no commits: the audit is advisory and its only deliverable is the report. Findings stay in the report — nothing is captured to the issue store unless the user separately asks.

**When** — before `/iteration-start`, to discover what is worth doing; or standalone, to build a prioritized backlog. `/amazing-pr-review` reviews an existing change rather than surveying the codebase, `/amazing-test-audit` audits the test suite rather than the whole codebase, and `/amazing-e2e-check` verifies behaviour rather than reading code.

**Args** — `quick` / `deep` set the effort level; an optional scope keyword narrows the pass (a category focus such as `bug`, `security`, `perf`, `tech-debt`, or the `branch` / `next` / `roadmap` scopes); the `simplify` variant runs a debt-focused deep pass over dead, duplicated, speculative and over-built surfaces. The `prompt` and `harness` scopes audit agent-visible text and runtime structure for target-model fit: assumptions, provenance, dated patterns, keep/measure decisions and a proposed change list, with no source edits or model calls.

**Hosts** — on dsh, the large-repo fan-out runs through the native `workflow` tool rather than `subagent`; other hosts keep their own invoke tool.

**Defined in** — [`commands/amazing-audit.md`](../commands/amazing-audit.md); direct card → `mstar-audit/references/command-entries/amazing-audit.md`; triggered direct pages → `references/direct/codebase-audit.md` (`scope`), `references/direct/finding-format.md` (`report`), `references/direct/model-fit-audit.md` (`target-model`); lead-only detail, never the startup path → the `mstar-audit` skill body; dsh fan-out script → `mstar-host` (`skills/mstar-host/references/host-quirks.md` § `dsh`, `packages/dsh/workflows/`).

## /amazing-wish

```text
/amazing-wish [product|goal] [constraints]
```

**Purpose** — rewrite one product desire as a deliberately delusional, observable wish and hand back the cheapest way to prove it wrong. The report leads with a 10×/100× target on the measured baseline, compares it against an ambitious and a conservative baseline (mechanism, feasibility/cost/risk, validation each), and closes on a metric package — primary user-value metric, guardrails, baseline → target, cheapest falsifying experiment, and the kill and change-mind criteria — plus a rewritten prompt the user can reuse. When no measurement exists the baseline is labelled `unknown`, the first measurement (source, segment, window) is named, and the target stays a direction-aware formula against it, using the same selected factor — `target = measured baseline × factor` when higher is better, `target = measured baseline ÷ factor` when lower is better (a 100× factor on a duration gives p75 at or below baseline ÷ 100) — with its decision rule; no number is invented. Nothing is implemented, captured or written: no source edit, issue, plan or workflow row, and findings stay in the report.

**When** — the goal itself is the question rather than a defect in the code: "improve the product", "make this 10×", a new product direction, or a plan that feels incremental. `/amazing-audit` finds what is worth doing inside the existing code; this entry reimagines what the product should be before any of that work is planned.

**Args** — `product|goal` is the subject and `constraints` are fixed as hard constraints; with no argument the current repository's product is the subject. `delusional` is the default lead recommendation, not an opt-in flag.

**Method** — first-principles reframing → evidence pass → hard-constraint/assumption split → problem-existence challenge → delusional / ambitious / conservative approaches → metric and falsifying experiment → rewritten wish prompt. The method, its anti-gaming rules and the reusable prompt live in `mstar-wish`.

**Defined in** — [`commands/amazing-wish.md`](../commands/amazing-wish.md); procedure → `mstar-wish` (`SKILL.md`, reusable prompt and report contract in `references/wish-prompt.md`).

## /orche-with-wish

```text
/orche-with-wish [hc-agent] [product|goal|wish-prompt]
```

**Purpose** — bridge a product Wish into a running PM session. When no Wish Prompt exists yet, it runs the read-only Wish pass (`mstar-wish`) on the goal and returns the report plus reusable Wish Prompt. When a Wish Prompt exists, it saves the lead design as a project reference, launches the chosen HC Agent as a PM session through `herdr-core` (its `hc` CLI) and sends the Wish Prompt with the reference path via `orche`.

**When** — after `/amazing-wish` produced a Wish Prompt you want a PM session to pick up; or pass a product goal first to do the Wish pass inside this entry. The invocation argument names the HC Agent (for example `omp`); when it is missing, the entry asks instead of guessing, after discovering the project, reference path, cwd and channel from the workspace.

**Boundary** — writes only the lead-design reference under the project reference directory; no source edits, issues, plan rows, commits or merges. The launched PM owns the lifecycle.

**Defined in** — [`commands/orche-with-wish.md`](../commands/orche-with-wish.md); task card → `orche-with-wish` (`SKILL.md`, `references/wish.md`, `references/handoff.md`); communication and carrier rules stay with `orche` and `herdr-core`.

## /codebase-comment-cleanup

```text
/codebase-comment-cleanup [path|subsystem] [dry-run]
```

**Purpose** — triage every code comment into four outcomes: a tautology or a stale comment is deleted; an Excuse is a confirmed defect, so it is captured per `mstar-project-governance` § Issue capture whether or not the fix lands here; the code is then corrected in this change when the correction fits, otherwise the fix stays with the captured issue; the excusing comment is deleted after that, and a failed capture keeps it; a decision record moves into `{ADR_DIR}` and leaves at most one contract pointer, and anything else must take a declared shape or go. The pass closes on the measured `unclassified-comment net change`, never an estimate.

**When** — the comment corpus itself is the problem: a stale or noisy codebase, or a cleanup pass before the ratchet hardens. `/amazing-audit` surveys the code rather than its comments, and `/amazing-test-audit` audits the test surface.

**Args** — a `path|subsystem` token narrows the pass; `dry-run` is a read-only exit that reports the triage and, optionally, the measured baseline, and claims no net-change figure; no token means the whole codebase. Otherwise the pass is a direct writable unit: it publishes its AC list before the first edit and an `AC | Evidence | Result` table at the end, and writes no plan file, workflow row or Done.

**Gate** — no repo-wide comment ban ships: the per-PR `--diff-base` ratchet is the ban's equivalent. It reads only the comments a diff touches, so an untouched *unclassified* comment never trips it, and CI asserts no whole-corpus count — a lower bound cannot distinguish a detector regression from a genuine cleanup, so the detector itself is pinned by `packages/cli/test/lint-cli.test.ts`.

**Defined in** — [`commands/codebase-comment-cleanup.md`](../commands/codebase-comment-cleanup.md); direct card → `mstar-coding-behavior/references/command-entries/codebase-comment-cleanup.md`; triggered direct page → `references/direct/comment-cleanup.md` (`classify`); lead-only detail, never the startup path → `mstar-coding-behavior` (`references/comments.md`); Decision Record promotion → `mstar-doc-corpus` → `references/adr.md`.

## /codebase-arch-governance

```text
/codebase-arch-governance [path|subsystem] [dry-run] [rounds N]
```

**Purpose** — converge the codebase toward the shape its current requirements would have produced, one closed batch at a time, after a recon that reads the codebase — or the scope the invocation names — into six inventories — architecture map, dependency graph, state ownership, duplicate implementations, technology options, spec deviations — because every candidate comes from that recon rather than from memory. A batch takes the move with the lowest total complexity, migrates every caller, deletes the replaced path, proves behaviour preserved against a baseline, and lands the settled rule on the strongest available constraint. An abstraction added without migrating its callers is not a complete move and is never counted as progress.

**When** — the shape itself is the problem: one semantic implemented several ways, a concept scattered across callers, forwarding layers, or a convention held only by prose. `/amazing-audit` reports the same surfaces read-only; this entry executes the batches itself under the direct writable contract — AC list before the first edit, `AC | Evidence | Result` at the end, no plan file or workflow row. `/codebase-comment-cleanup` is the same idea for comments alone.

**Args** — a `path|subsystem` token narrows the round and the recon to that scope; `dry-run` is a read-only exit that performs the recon and returns its six inventories plus the ranked candidates and their already-observed baseline in the response — no audit run directory, report or evidence file, scout dispatch, issue capture, ADR write or edit — and claims no net-complexity figure; `rounds N` bounds consecutive batches inside one invocation — a positive integer, one by default, refused before the first batch when it is not; under an iteration each batch is one of its business plans, so the iteration's own plan budget can end the work earlier.

**Stop conditions** — a recon that cannot be completed selects no batch, names the missing evidence and the read that would close it, and reports that in the response with nothing written when `dry-run` was given; the budget (`rounds N`, one batch by default) is spent; no candidate survives the rejected-move list with a proven net reduction; or the next move needs a product or architecture decision or a destructive migration (captured as an issue, then the round ends, and a later run needs that decision plus the captured issue). A candidate with no behaviour baseline is skipped with its missing evidence named and stays in the pool; the round then ends under one of those conditions.

**Stop conditions** — the budget (`rounds N`, one batch by default) is spent; no candidate survives the rejected-move list with a proven net reduction; or the next move needs a product or architecture decision or a destructive migration (captured as an issue, then the round ends). A destructive migration is never authorized by this entry.

**Defined in** — [`commands/codebase-arch-governance.md`](../commands/codebase-arch-governance.md); direct card → `mstar-coding-behavior/references/command-entries/codebase-arch-governance.md`; triggered direct page → `references/direct/architecture-governance.md` (`batch`); lead-only detail, never the startup path → `mstar-coding-behavior`; structural decisions → `mstar-doc-corpus` → `references/adr.md`.

## /codebase-skills-improve

```text
/codebase-skills-improve [path|subsystem] [dry-run]
```

**Purpose** — audit and compress agent-facing text by climbing each requirement to its strongest carrier: an executable constraint, a validated canonical link, or concise judgment prose. The round inventories every claim with its citation, classifies the carrier it has today, and removes prose only after a stronger carrier or obligation-free no-op behavior is proven. The ladder, the link bar, the deletion proofs, the safety stops and the efficacy protocol are owned by **`mstar-skill-authoring` → `references/agent-text-ablation.md`**; the entry publishes its AC list and reuses that method rather than restating it.

**When** — the prompt corpus itself is the problem: a skill body at its ceiling, a reference that restates a check the repo already runs, or a rule whose only copy is prose. `/amazing-audit prompt` reports target-model fit and dated patterns without editing, `/codebase-comment-cleanup` is the same idea for code comments, and `/codebase-arch-governance` is the same idea for code shape.

**Args** — a `path|subsystem` token narrows the pass; `dry-run` is a read-only exit that publishes the claim inventory and the gaps it found, and claims no byte saving; no token means the working repository's agent-facing text. Otherwise the pass is a direct writable unit: AC list before the first edit, `AC | Evidence | Result` table at the end, no plan file, workflow row or Done.

**Defined in** — [`commands/codebase-skills-improve.md`](../commands/codebase-skills-improve.md); direct card → `mstar-skill-authoring/references/command-entries/codebase-skills-improve.md`; triggered direct page → `references/direct/agent-text-ablation.md` (`method`); lead-only detail, never the startup path → `mstar-skill-authoring`; HEAD-resolvability of surviving prose → `mstar-prose`.

## /amazing-test-audit

```text
/amazing-test-audit [scope|subsystem] [quick|deep] [campaign]
```

**Purpose** — a read-only audit of the existing test surface: sweep for junk patterns (assertion-free probes, source restatements, mock-tested mocks, test-only production seams), grade every candidate against the value/retention bar, and report prioritized findings to delete, repair, consolidate, or relocate tests. No test edits, no source edits, no workflow or plan write, no commits: the audit is advisory and its output is a review report under `{REVIEW_DIR}`. A baseline test failure is reported as a suspected product bug, never silently deleted.

**When** — when the suite itself is the question: pruning or repairing test debt before an iteration, after a test-heavy change, or as a standalone backlog pass. `/amazing-audit` surveys the whole codebase rather than the test surface, and `/amazing-pr-review` reviews an existing change rather than the suite.

**Args** — a `scope|subsystem` token narrows the sweep to that area; `quick` / `deep` set the effort level (the audit effort table shared with `/amazing-audit`) and default to a whole-repo sweep; the `campaign` token switches to a whole-subsystem campaign that marks every test declaration in an `R` / `F` / `C` / `D` ledger before the report findings are written. `quick` and `campaign` are mutually exclusive — campaign breadth is always the whole subsystem, so the combination hard-stops and asks the user to drop one token.

**Hosts** — the lane fan-out follows `/amazing-audit`: read-only `scout` / `explore` seats per lane under an explicit delegation grant; each host keeps its own invoke tool (no native dsh `workflow` script ships for this entry).

**Defined in** — [`commands/amazing-test-audit.md`](../commands/amazing-test-audit.md); direct card → `mstar-audit/references/command-entries/amazing-test-audit.md`; triggered direct pages → `references/direct/codebase-audit.md` (`scope`), `references/direct/finding-format.md` (`report`), `references/direct/test-audit.md` (`method`); lead-only detail, never the startup path → the `mstar-audit` skill body and lane fan-out routing → `mstar-audit/references/test-audit.md` §6 + `mstar-roles/references/code-reviewer.md` (Mode B).

## /amazing-pr-review

```text
/amazing-pr-review [pr|branch|scope] [quick]
```

**Purpose** — a read-only, evidence-first single-seat review of a PR / branch / diff. It returns findings, single-seat verdict evidence and an archived report; it never approves, requests changes, merges, edits source or posts a GitHub Review. State `single-seat direct review - not the tier's independent synthesis`; a request needing independent seats, synthesis or posting stops and names the lead route (`pm` or `/iteration-start`).

**When** — assessing a change you did not author. Do not use it to self-check your own work.

**Tiers** — `quick` is the direct single-seat path. `default` and `deep` require the lead pipeline; this direct entry stops and names `pm` or `/iteration-start` rather than claiming a tier verdict. Two tier tokens together hard-stop and ask the user. Lead-only tier contracts and wall-clock budgets live in `mstar-audit` → `references/pr-review.md`.

**Hosts** — the direct entry owns no seat dispatch. The lead-only `deep` tier uses dsh's native `workflow` tool; that pipeline is not the direct startup path.

**Batch** — one direct session reviews one PR; remaining PRs from a multi-PR input are reported in the response and the report, and each needs its own invocation. The direct session performs no synthesis or GitHub post and dispatches no seats; independent review and posting belong to the lead pipeline.

**Defined in** — [`commands/amazing-pr-review.md`](../commands/amazing-pr-review.md); direct card → `mstar-audit/references/command-entries/amazing-pr-review.md`; triggered direct pages → `references/direct/finding-format.md` (`report`), `references/direct/pr-review.md` (`method`); lead-only detail, never the startup path → `mstar-audit/references/pr-review.md` (tier resolution, pipeline, worktree isolation, same-target re-review, posting, and the report archive under `{REVIEW_DIR}/<date>-pr<N>/`).

## /amazing-e2e-check

```text
/amazing-e2e-check [environment/device] [scenarios]
```

**Purpose** — run explicitly requested E2E, browser, device or installed-deployment scenarios as an independent verification workflow. The owning skill covers registration, evidence, scope boundaries and closure.

**When** — explicit user request only, never a routine development/iteration acceptance gate.

**Execution** — the session is the `ops-engineer` view and runs the scenarios itself under the request's explicit authorization; routine development acceptance does not authorize E2E or insert it into an iteration. The deliverable is the evidence report naming each command, environment and result.

**Defined in** — [`commands/amazing-e2e-check.md`](../commands/amazing-e2e-check.md); direct card → `mstar-e2e/references/command-entries/amazing-e2e-check.md`; triggered direct pages → `references/direct/verification.md` (`method`), `references/report-template.md` (`report`); lead-only detail, never the startup path → the `mstar-e2e` skill body.
