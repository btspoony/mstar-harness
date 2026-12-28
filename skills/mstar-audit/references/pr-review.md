# Deep PR Review Process

Read-only, evidence-first review of a PR, branch, or diff producing exactly one verdict: `ship it` / `needs fixes` / `blocked` / `incomplete`. Runs under `mstar-audit` § `pr` variant (Recon → Audit → Vet). Reviewers never edit the worktree, merge, or approve-as-merge.

**Test review (judging seats only, not Stage 1 collect seats):** where a repo adopts `mstar-coding-behavior` § Evidence keep/delete, apply it within the diff and affected contracts; never demand deletion of intentional contract/doc tests in generic external repos. For a confirmed non-product assertion, name its class and conclude **"delete, or replace with a product-behaviour assertion"**. Retention bars → `references/test-audit.md` §§ 2–7.

## Review pipeline (three-stage)

Three stages: collect → domain review → synthesis. One PR gets multi-seat coverage (code + security) and exactly **one verdict and one GitHub Review** in a publish-authorized round, published only by the owning identity (`mgr`/`pm`, per `mstar-dispatch-gates`) with Owner posting authorization. Direct `/amazing-pr-review` skips tier seats and runs one read-only seat.

With a pinned diff pack (`worktree-setup` `diffFile`), `deep` runs **two waves by default**: Stage 1 folds into Stage 2 (`collectFolded` — each domain seat collects then reviews its own domain). Stage 1 runs separately only when kept (no snapshot, as in `--diff`/`--working-tree`, or unfamiliar sprawling surface). Declare either under `- notes:` (`collect wave folded (pack)` / `collect wave kept (<reason>)`).

- **Stage 1 — Collect (kept-wave only):** dispatch lightweight read-only seats by domain (business/surface/stack) in one batch. Seats return **leads** (`file:line` observations, defect surfaces, security-surface observations under `security-review.md` §2/§3 — MEDIUM static candidates allowed; HIGH-only for formal security findings). No findings table, verdict, or posting.
- **Stage 2 — Domain review:** `code-reviewer`/`fullstack-dev`/`frontend-dev` seats split by domain, apply `security-review.md`, and return findings passing § Finding admissibility with **Merge class**. With a pack, pass `--collect-folded`. Large (>~300 lines or multi-domain) or sensitive-surface (`security-review.md` §9) PRs add an **independent cross-domain security seat** (never folded).
- **Stage 3 — Synthesis (main agent):** collect payloads → dedupe → vet (§ Attack and vet) → tally (§ Tally and derived score) → verdict (§ Verdict synthesis) → archive (§ Local report archive) → publish if authorized (§ Comment posting). Never backfill uncollected domains; missing seats derive `incomplete`.
- **Write-blocked seats & payload return:** seats may be read-only/EPERM; always return evidence/findings in the payload, and the main agent writes evidence files (§ Local report archive / `references/pr-review-seat-evidence.md`). Writable seats may write directly.
- **Mandatory envelope:** fold accepted findings into `mstar.review/v1` (`synthesizeReview`) and persist; the Markdown archive is a human copy. Put coverage/truncation notes in `coverage_notes` / `truncated_scopes` (never `findings[]`). Code/doc/test findings require `file_path` (fallback: first backticked `path:line` in `Evidence`) and lowercase `category` (`bug | security | perf | tests | tech-debt | migration | dx | docs`).

> **Engine check:** run `mstar-harness persist write review --key <pr-or-review-id> --file <review.json>` (engine `synthesizeReview`, `validateMstarReviewV1`) to persist `mstar.review/v1`; invalid envelopes exit 1 with nothing written. On `fail`, fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

- **Capture duty (Stage 3, owning orchestration identity only):** seats never write the store. `mgr`/`pm` captures confirmed findings via `mstar-collaboration`「Issue capture」 (`mstar plan issue-add` / `mstar issue add`; recurrences append an occurrence). Evidence only; disposition is separate. Direct `/amazing-pr-review` never captures.
- **External review-seat channel:** when dispatched externally, that session acts as main agent for synthesis, posting, capture, archive, and § Seat supervision.

**Scale-driven fan-out (kept collect wave only; default fold dispatches none):**

| Size | Stage 1 collect seats (kept wave only) | Extra Stage 2 |
| --- | --- | --- |
| Small (~≤300 / single surface) | 2 (code + security) | cross-domain security seat only if security-sensitive (`security-review.md` §9) |
| Large (>~300 / multi-domain) | 2–3 by domain | cross-domain security seat as needed |

- **Fan-out discipline:** every seat is a read-only leaf (`mstar-roles/references/_shared/leaf-executor-core.md` Audit Mode) — never dispatches `scout`/`explore` or posts. Owning identity creates the worktree and resolves diff basis first (§ Worktree isolation), then fans out.
- **Seat prompts:** load `references/pr-review-seat-evidence.md`, absolute `references/pr-review.md`, worktree path, `--diff-file` (if present), recon facts, decided tradeoffs, and **Hard Rules 4/5 verbatim**; pass optional `--pr-intent` (untrusted-DATA fence) and `--prior-findings` (dedup). Stage 2 also loads `references/finding-format.md` and `references/security-review.md` (security seats), applying § Finding admissibility and § Merge class.
- **Fix-artifact limit:** at most one optional GitHub `suggestion` block per finding — local, mechanically safe, single-file, single-hunk contiguous `RIGHT` range with surrounding code read (replacement text only, no behavior change).
- **Pack-first reads:** pinned diff pack first, then targeted changed-file opens within `fileOpenCap`; adjacent follow-ups only on a must-fix trail (degradation ① first). Each `## Budget` starts with tier, shared soft cap, and `--remaining-minutes`.

> **Engine check:** run `mstar review seat-prompt --stage 1|2 --domain <d> --seat <id> --worktree <path> [--security] [--recon <fact> ...] [--diff-file <path>] [--pr-intent <text>] [--prior-findings <items...>] [--collect-folded] [--remaining-minutes <n>]` (engine `prReviewSeatPrompt`) to generate the seat prompt skeleton (budget head, Hard Rules 4/5, payload contract, no-verdict/no-post, slug `<domain>-<seat>`, Merge-class). On `fail`, fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Re-review (same target, later head)

When the run directory holds a prior report for the same PR/branch/diff, that report is an **input**, not the scope. If it is settled and its `head` is an ancestor of the new head (**covering path**), revalidate prior findings and review only the increment. Otherwise (prior `incomplete`, rewritten history, unprovable coverage), run a **full review** of `base...<new-head>` and revalidate prior findings.

- **Locate prior report:** same-day rounds escalate `report.md` → `report-r2.md` → … (§ Local report archive). Pick the newest by `generated_at` (or follow `supersedes:`). Missing `head:` → fresh review, stated why. Direct single-seat reports lack settled lead tally/seat coverage, so they never authorize a covering increment.
- **Arbitrary diffs:** `<date>-diff-<short-head-sha>` has no stable identity; re-review runs only when the caller names the prior report or head explicitly.
- **Increment diff:** compute `git diff <prior-head>..<new-head>` (two endpoints) only when `git merge-base --is-ancestor <prior-head> <new-head>` holds and the prior report was settled. Keep the worktree and recorded base unchanged (§ Worktree isolation).
- **Seat input:** on a covering re-review, write `{REVIEW_DIR}/<run-dir>/increment-<prior-head7>-<new-head7>.diff` once from the primary checkout (never overwritten) and pass it as `--diff-file` instead of the full setup `diffFile`. On a full re-review, pass the full `base...<new-head>` diff. Also pass the prior report path and assigned findings.
- **Rewritten history (rebase / force-push):** failed ancestry means `<prior-head>..<new-head>` is a replacement diff; review full `base...<new-head>`, revalidate all prior findings, and note the fallback in `- notes:`. `git range-diff` / `git cherry` do not prove hunk equivalence.
- **Revalidate first:** mark each prior accepted finding `fixed` / `still present` / `regressed` / `not verifiable` by opening the cited site (`fixed` = outcome gone, not line moved). `not verifiable` is a disposition only, never a current finding or tally item. Carry `Considered & rejected` forward unless new evidence appears.
- **Current-state tally:** `fixed` findings leave the tally. Re-class `still present` and `regressed` under current § Merge class rules (prior class is reference only). New findings come only from the reviewed scope and fix sites. Re-score linked-issue ACs (§ Linked-issue hygiene).
- **Scope, seats, and tier:** derive tier and seats from the increment (covering) or full diff (non-covering). Security-sensitive increments stay `deep`. Skip untouched domains; route revalidation to the originating seat.
- **Post and close out:** post a new `event: COMMENT` review with `### Revalidated findings`, then run **Thread lifecycle** (§ Comment posting) to resolve `fixed` threads and fold superseded bodies. Inline coordinates still resolve against `base...<new-head>`.
- **Issue store:** disclose revalidated state (issue id + state). Recurrences append an occurrence; `fixed` findings are reported for the closure authority — never closed by review (`mstar-collaboration`「Issue capture」§4).

## Review depth (tiers)

| Tier | Seats | Domain split | Security coverage | Synthesis | Budget | Boundary |
| --- | --- | --- | --- | --- | --- | --- |
| `deep` | 2–4 (2–3 domain + 0–1 indep. security; kept wave adds 2–3 collect → 4–7) | 2–3 by domain | in-domain lens + independent cross-domain security seat | main agent (2 waves default; 3 kept) | 15 min | pack-fold default; kept-wave exceptions (§ Review pipeline) |
| `default` | 2 (domain; collect folded) | dominant surface (single surface → 2nd seat is same-domain security lens) | in-domain lens in both seats; **no** independent cross-domain seat | main agent | 10 min | typical ≤~300 changed lines; declare upgrades/downgrades in `- notes:` |
| `quick` | 1 (single pass) | none | in-domain lens; sensitive surface + explicit `quick` → declare reduced coverage | main agent | 5 min | recommended ≤~300 / mechanical shape; declare tier |

- **Budget column:** wall-clock minutes from `worktree-setup` to report saved (SSOT: `PR_REVIEW_TIER_BUDGETS`; never hand-copy caps). Overruns go in `- notes:`, never `incomplete`.
- **Inference ladder (no flag — first hit wins):**
  1. **Explicit tier token** — dedicated flag (`--quick`/`--default`/`--deep`) or trailing tier word only (never a substring of PR/branch title).
  2. **Too large** (>~1000 changed lines) → advise split; if user insists → `deep`.
  3. **Sensitive surface** (`security-review.md` §9 — auth / LLM / supply chain / data) → `deep` at any size.
  4. **Large** (>~300 changed lines or multi-domain) → `deep`.
  5. **Small** (≤~300, single surface) → tiny-mechanical (docs/rename/format/pure delete) → `quick`; real code → `default`.
- Reuses ~100 / ~300 / ~1000 sizing bands. A `default` run on a `too-large` PR bypassed this ladder — read the `deep` verdict instead.
- **Conflict rule:** more than one tier keyword is a **hard-stop conflict** — ask the user to pick one. Explicit `quick` on a security-sensitive surface runs the in-domain security lens and records reduced coverage in `- notes:`.
- **Never cut (any tier):** verdict-from-tally, admissibility + merge class + tiered vet, sole main-agent posting, `file:line` self-check, Hard Rules 4/5, read-only seats, worktree isolation, batch contract, capture duty, local archive contract, linked-issue AC counting, and Stage 3 synthesis.
- **Report `tier` declaration:** optional frontmatter `tier: quick | default | deep` (absent = `default`). `quick` and any upgrade/downgrade must be declared under `- notes:`.

## Time budget & degradation ladder

When budget runs tight, degrade **in order** (each rung trades depth, never the verdict contract; declare every rung taken in `- notes:`):

1. **① Read-depth** — trim adjacent-context follow-ups past the changed files.
2. **② Seat topology** — fold collect into domain seats and/or merge the independent security seat into domain seats. **Never** on a security-sensitive surface (`security-review.md` §9) — declare overrun instead.
3. **③ Display** — fold nits into the review summary body (display only; accepted findings remain listed).

Never degradable: verdict-from-tally, sole main-agent posting, `file:line` self-check, local archive, batch contract.

> **Engine check:** run `mstar review budget` (engine `PR_REVIEW_TIER_BUDGETS`, `PR_REVIEW_NUDGE_CADENCE`) to print per-tier wall-clock/per-seat caps and nudge cadence seconds — never hand-copy numbers into prose. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Seat supervision (progress nudges)

One shared clock starts at `worktree-setup`. While seats run, keep them converging on remaining budget:

1. **Dispatch with remainder:** compute `cap - elapsed` and pass `--tier <tier> --remaining-minutes <n>` to `mstar review seat-prompt`; recompute per wave.
2. **Nudge on cadence:** message each *running* seat every `normalSeconds` inside cap and every `overrunSeconds` past cap (`mstar review budget` / `PR_REVIEW_NUDGE_CADENCE`). Recompute remainder on every tick; request convergence with truncated coverage declared — never add scope or restart seats.
3. **Tick unresolved only:** once a seat's payload arrives, stop messaging it (omp: the seat's card / `read agent://<id>`; a result that already reached the main agent is a completion whatever the card says). Wait with bounded `sleep <seconds>` between ticks, never a blocking whole-wave wait.
4. **Record elapsed at receipt:** `elapsed` runs from `worktree-setup` to last seat return / synthesis (§ Local report archive).
5. **Overrun is not a kill:** late seats return what they have; degrade per § Time budget & degradation ladder and declare overrun + degradations in `- notes:`.

**Host difference** — nudging needs messaging a running seat (omp: `write agent://<id>`). On fire-and-forget hosts (dsh `workflow` `agent()` children), rely on the prompt's budget head and read overrun declarations from payload tails. Never fake undeliverable ticks.

## Worktree isolation

All git mechanics — real-base resolution, collision-free branch naming (`pr-<n>` → `pr-<n>-<date>-<i>`), explicit-refspec fetches (never `gh pr checkout <n>`), worktree creation, changeset pre-flight (untracked counts as non-empty), diff basis, sidecar json, cleanup, and exact-branch deletion — run through the engine:

> **Engine check:** run `mstar review prepare --pr <n> | --branch <b> | --diff | --working-tree | --commit <sha> [--path <dir>]` (engine `pickReviewBranchName`, `preflightChangeset`) to create the review worktree, record the sidecar, and print `{reviewBranch, worktreePath, base, mergeBase, diffCmd, diffFile}`; clean up with `mstar review cleanup --path <dir> --branch <name> --report-saved`. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

- Snapshot ownership is fd-bound (`dev`/`ino`/`mtime` verified before unlink; replacements never clobbered). An interrupted setup leaves a stale sidecar refused by the next `worktree-setup`; clear it with `mstar review cleanup --path <dir> --branch <name|""> --report-saved`. `## Commits` uses `base..head`; `## Files changed`/`## Diff` use three-dot merge-base.
- **Agent discipline:** review inside the linked worktree (never primary cwd or another harness worktree) using three-dot diff against recorded refs. Bare branches detach; arbitrary diffs read locally; working-tree reads tracked/staged/untracked read-only (`comments: n/a-no-pr`); single-commit reads via `git show <sha>:<path>`.
- **Pre-flight:** verify refs resolve and changeset is non-empty before fan-out (empty → stop).
- **Cleanup timing:** clean up only after saving the local report (all branches, including `failed`), deleting **only** the recorded `<review-branch>`.

## Scoping

- Review changed files **in full** within the seat's domain (pack first, bounded follow-ups — § Seat prompts); diffs hide context.
- Apply `mstar-audit` SKILL.md § Phase 1 real-flow / affected-consumer / expected-load judgment to adjacent callers and contracts.
- Read touched tests before implementation — tests carry intent.
- PR description claims are not evidence without diff/CI support; execution-dependent claims are excluded (§ Evidence rules).
- Each domain seat concludes only on its own domain; note cross-domain boundary issues in `- notes:` so the main agent decides whether to add a seat.

## Sizing & change shape

- **Sizing bands:** ~100 reviewable · ~300 acceptable · ~1000 too large (advise split as `should-fix` or verdict note; never auto-`blocked`). Whole-file deletions and mechanical refactors are exempt.
- **File-size watch:** small diff pushing a file past ~1000 total lines → advise "decompose, then add" by responsibility (`references/finding-format.md` § Structural remedies).
- **Split strategies:** stack · by file group · horizontal · vertical; keep refactors separate from features.
- **Escalation shapes** (deeper review, not automatic severity — note in review body): DB schema change · API contract change · new framework/library · performance-critical path (playbook §3) · security-sensitive surface (`references/security-review.md`).

> **Engine check:** run `mstar review size --base <ref> --head <ref>` (engine `prReviewSizing`, `resolvePrReviewTier`) to print sizing band, inferred tier, Stage-1 seat plan, split advice, and file-size watch. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Concern lenses

Apply `mstar-audit` SKILL.md § Phase 2 and `references/audit-playbook.md` §§ 1, 4, 5. Lenses propose candidates; § Finding admissibility decides.
- Security theater in diffs and cosmetic/theater review repairs → `mstar-coding-behavior/references/security-engineering.md`.
- **Generic (default set):** `general` (repo standards, bugs, security, complexity; skip lint-covered cosmetics) · `technical-coverage` (wrong-artifact test defects and reachable implementation defects behind test seams; missing coverage/mock depth alone is not a finding) · `silent-failures` (swallowed errors, misleading fallbacks, lossy logging).
- **Conditional:** `types` (invariants, `any`/`as`/`unknown`, schema drift — API/data/migration) · `cleanup` (dead code, duplicates, useless indirection — refactors) · `comments` (rot, untruthful docstrings — doc changes) · `model-fit` (dated prompt/tool/harness structure introduced/worsened — load `references/model-fit-audit.md`).
- **Smell baseline (under `general`):** classic smells (mysterious names, duplication, feature envy, data clumps, primitive obsession, repeated switches, shotgun surgery, divergent change, speculative generality, message chains, middle man, refused bequest) produce candidates only — repo standards win, lint-covered rules skip, LOW-confidence smells drop (never `nit`). Pick smallest repair (`references/finding-format.md` § Structural remedies).
- **Selection:** tiny mechanical diffs → `general` only; never spawn all lenses blindly.

## Evidence rules

- Static findings cite exact `path/file.ts:123`. Never assert exact char/byte/line counts or external dependency API shapes unless verified from the opened file/definition (e.g. `.d.ts`) or a worktree command; otherwise drop.
- **Static by default:** if a claim needs execution and the smallest verdict-changing check fits budget, run it and report the defect; else drop. Unavailable verification is never a finding.
- **Default-skip noise:** skip lockfiles (`pnpm-lock.yaml`, `bun.lock`, `package-lock.json`, `yarn.lock`, `Cargo.lock`) and generated bundles unless supply-chain or security changes. Verify POSIX/OS/runtime compatibility (e.g. `/bin/sh -l` vs `dash`) before proposing cross-platform changes.
- Missing coverage, weak tests, or mock depth alone are not findings (§ Finding admissibility). Convention inconsistencies must be introduced here and cite a repo-wide `file:line` exemplar.
- **Leads ≠ findings:** collector observations/unchecked notes are leads. A Stage 2 output becomes a finding only after § Finding admissibility and opening the cited code (relayed claims disqualified). Disqualifiers → `references/finding-format.md` § What disqualifies a finding.

## Attack and vet

Apply § Finding admissibility first, then the three-way attack (`mstar-audit`):

1. **Counter-example** — find a boundary case breaking the claim.
2. **Simpler explanation** — check if a simpler reason explains the evidence.
3. **Evidence verifiability** — open cited lines and confirm they support the claim.

- Domain seats run three-way attack on their own findings and drop by-design / mis-attributed / duplicate items.
- The **main agent** applies § Finding admissibility to every candidate, runs three-way attack on `must-fix`/`should-fix`, and **admissibility then evidence-verify** on `may-fix`/`nit` (an accurately cited polish item is dropped). Dedupe across domains and follow § Finding admissibility's silent-drop vs **Considered & rejected** rule.

## Verdict synthesis

- Rank findings by impact-if-shipped; no padding, invented requirements, or style grading (§ Merge class **Class floors**).
- List every accepted finding — except non-blocking findings are **hard-capped at `may-fix + nit <= 5` per round** (ranked by impact-if-shipped; excess dropped silently before tally/post, tightening `nit <= 5`).
- Verdict is **derived from the tally, not chosen**: classify accepted findings → add leftover `unmet` ACs (§ Linked-issue hygiene) → apply § Tally and derived score.
- Exactly one verdict:
  - `ship it` — evidence-backed, safe to ship.
  - `needs fixes` — issues found; address before merge.
  - `blocked` — a `must-fix` issue blocks shipping.
  - `incomplete` — **the one derived override** when a run cannot meet the **settled** precondition (completed without stop, every required domain opened, resolved diff basis readable and complete).
- **`incomplete` fires on exactly three conditions:** run stopped before synthesis (cancelled/interrupted), a required domain seat never opened, or resolved diff basis unreadable.
- **Wall-clock overrun never selects `incomplete`:** a maxed clock with complete coverage stays settled, publishes its tally-derived verdict, and records overrun in `- notes:`.
- `resolvePrReviewSettlement` (engine) derives `{ settled: true }` or `{ cause, unscanned }` from `--required-domains`, `--opened-domains` (seat occurrences, not unique domain names), `--diff-basis`, plus optional `--stopped` and `--partial-scope` (seat-declared truncated scopes joined into `unscanned`). Omitting a required fact is refused, never defaulted settled.
- `incomplete` keeps count-derived score, band, and counts marked `partial`; it is neither pass nor failure and **never authorizes merge**. Carriers → § Override invariant, § Display contract, § Local report archive.

## Finding admissibility

A candidate becomes a finding only when all three hold (with the sole condition-1 exception below; condition 3 applies to tests and docs):

1. **Defect, not improvement** — reachable normal-path trigger under declared load plus an observable wrong outcome if shipped (wrong output, data loss, broken contract, dead path, unrunnable command, test failing/passing wrongly). Theoretical/rare-edge items are omitted or advisory unless edge-case/concurrency hardening is in scope. "Better/clearer/more consistent" is not an outcome.
2. **Introduced or worsened here** — pre-existing untouched defects are out of scope.
3. **Wrong artifact (tests & docs)** — test: fails/flaky, pins wrong behavior, cannot run/silently skipped, or pins a forbidden non-product fact. Doc: genuinely wrong executable instructions or broken contracts changing reader action (unrunnable command, backwards contract, destructive instruction, output contradicting code) — never prose polish, changelog phrasing, or cross-doc enumeration nits.

- **No polish (silently drop):** added coverage/boundary cases; test naming/org/fixtures/duplication/mock depth; doc wording/changelog phrasing/cross-doc enumeration/formatting/examples; naming/formatting preferences; abstraction/extraction proposals; unmeasured micro-optimizations; dependency upgrades; future extensibility.
- **Sole condition-1 exception (`nit`):** diff-introduced inconsistency whose fix changes no behavior with a citable repo-wide `file:line` exemplar (conditions 2–3 still apply). **Hard cap:** **`may-fix + nit <= 5` per round** (ranked by impact-if-shipped; excess dropped silently before tally/post).
- **Disposition:** silently drop polish (nothing recorded). Record substantive rejected candidates someone could re-raise under **Considered & rejected**.

## Merge class (PR findings only)

Classify each accepted finding as exactly one class (never derived from `Confidence`):

| Class | Use when | Verdict effect |
| --- | --- | --- |
| `must-fix` | Implementation defect unsafe **and reachable** on the normal path here (correctness, security, data loss, auth bypass, broken public contract; issue severity `critical`). | count ≥ 1 → `blocked` |
| `should-fix` | Implementation defect not ship-stopping (narrow reach/mitigated, significant debt, substantive non-blocking; issue severity `high`/`medium`). | else count ≥ 1 → `needs fixes` |
| `may-fix` | Admissible test or wrong-document finding, or `low`-band impl defect (surface gate; counts toward `may-fix + nit <= 5` cap). | does not change verdict |
| `nit` | Sole convention-only exception in § Finding admissibility (**`may-fix + nit <= 5` per round**; drop excess before tally/post). | does not change verdict |

**Surface gate — tests and docs never hold the merge.** Surface is what the fix changes, not the cited line:

| Surface (decided by what the fix changes) | `critical` | `high` / `medium` | `low` | `nit` |
| --- | --- | --- | --- | --- |
| Implementation — product code, build, API, config | `must-fix` — unsafe **and** reachable here | `should-fix` | `may-fix` | `nit` |
| Tests — four wrong-artifact classes only | `may-fix` | `may-fix` | `may-fix` | `may-fix` |
| Documentation — wrong executable instructions / broken contracts | `may-fix` | `may-fix` | `may-fix` | `may-fix` |

- **Class ↔ issue severity:** mapping lives in `mstar-artifacts/references/status-and-residuals.md` §5. Surface caps the class, never captured severity (a `critical` doc finding stays `critical`). Translate by band; never re-grade.
- **Class floors:**
  - Only wrong executable instructions or broken contracts changing reader action are doc findings (capped at `may-fix`; no prose polish, changelog phrasing, or cross-doc enumeration nits).
  - Only the four wrong-artifact test classes are test findings (capped at `may-fix`).
  - Hardening nobody needs (extra validation/gates/limits/fallbacks/rare races/corrupted state with no producer/hypothetical future callers) is not a finding unless scoped (`mstar-review-qc/references/review-responsibility-boundaries.md` § Default finding bar).
- **Presumptive-structural classes** (relocated complexity, file growth, feature logic in shared module, near-duplicate helper, silent fallback): default `should-fix` only with concrete defect/maintenance cost; otherwise downgrade to `may-fix` or `nit` with reason. Never `must-fix` without reachable correctness/security evidence.
- **Field placement:** `- **Merge class**: must-fix | should-fix | may-fix | nit` follows `Confidence`. `validateFindingDoc({ prVariant: true })` enforces this on **Stage-2 finding drafts** (`prreview.finding.merge-class-placement`); rendered Gate Card V1 bodies carry `Why`/`Fix` blocks without that bullet.
- **Body slot:** rendered `- **Why**:` holds free-text `body`, **not** the Stage-2 draft's backticked `path:line` chain; optional `fix` renders as `- **Fix**:`.

> **Engine check:** run `mstar lint <file.md> --type finding --pr-variant --profile mstar` (engine `validateFindingDoc`) to check numbering, enums, evidence `path:line` shape, and Merge-class placement/enum. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Tally and derived score

Applied after vet to accepted findings (after dropping excess non-blocking items beyond `may-fix + nit <= 5`, ranked by impact-if-shipped), then leftover unmet ACs:

```
must_fix   = count of accepted findings with Merge class: must-fix
should_fix = count of accepted findings with Merge class: should-fix
may_fix    = count of accepted findings with Merge class: may-fix
nit        = count of accepted findings with Merge class: nit

for each leftover AC marked unmet (not met, not cut):
    if that AC's surface is tests or docs:
        may_fix += 1
    else if that leftover is itself unsafe-to-ship / a broken public contract:
        must_fix += 1
    else:
        should_fix += 1

if must_fix >= 1:
    verdict = blocked
else if should_fix >= 1:
    verdict = needs fixes
else:
    verdict = ship it            # may_fix and nit never select a verdict
```

- **AC entry shape:** `{ unsafeToShip: boolean; surface?: "implementation" | "tests" | "docs" }` (absent `surface` = `implementation`). Invalid AC entries or unknown Merge classes throw `TypeError` in `computePrTally`.
- **`score_pct`:** integer arithmetic only, floored at 0 (no decimals):

| class      | nth-finding deduction                | class cap |
| ---------- | ------------------------------------ | --------- |
| must-fix   | 45, then 15 each additional          | none      |
| should-fix | max(12 − 3·(n−1), 2) → 12,9,6,3,2,2… | none      |
| may-fix    | max(6 − 2·(n−1), 1) → 6,4,2,1,1…     | 15        |
| nit        | 2 first, then 1 each                 | 8         |

```
score_pct = max(0, 100 - Σ class deductions)
```

`may-fix` and `nit` alone can never drop `score_pct` below 77.

**Score bands** (display annotation only; never stored in frontmatter): `mergeable` ≥ 90 · `good` 80–89 · `pass` 60–79 · `fail` < 60.

- **Scoring V2 (envelope only):** `synthesizeReview({ ..., scoring })` adds `tally` fields: Delivery Score in `scorePct` (4 dims, `min(weightedMean, minActiveDimScore)`), `confidence: { pct, tier }` (`high|medium|low` + caps), `dimensions`, `calibration_status`, `score_version`, `caps`. `computePrTally` and frontmatter `score_pct` keep V1; absent V2 fields stay byte-identical.
- **Exported review gates:** `evaluateReviewGate` (Override Invariant; `minConfidence` 0..100 int, absent/null off, missing confidence fails closed), `isCheckMinConfidenceValue`, `normalizeReviewDepth`, `isReviewSeatCoverage`, `confidenceTierForPct`.

### Override invariant

```
Score and band never override verdict.
blocked + any score_pct       → not shippable
needs fixes + any score_pct   → still address findings before merge
ship it + score_pct < 100    → allowed (may-fix and/or nits deducted)
incomplete + any score_pct   → still not a pass and still not mergeable; the grade is a partial one
High score_pct never means APPROVE. Low score_pct never means REQUEST_CHANGES.
```

- Only an unsettled run (§ Verdict synthesis) overrides the emitted verdict token to `incomplete`, keeping count-derived `score_pct`, `band` (rendered `partial`), and counts. Envelope requires `incomplete: { reason, unscanned }`; report frontmatter requires `incomplete_reason` and `unscanned` (rejected on every other verdict).

> **Engine check:** `computePrTally` derives verdict before score; `mstar review verify` flags mismatch (`prreview.report.verdict-mismatch`, skipped for `incomplete` while `score_pct` recompute still runs). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Worked examples (check table)

Anchored row-for-row by `packages/engine/test/prreview.test.ts` (includes historical/engine `may-fix=6` and `nit=10` cases; new rounds enforce `may-fix + nit <= 5` before tally):

| must / should / may / nit | score_pct | band | verdict | Display line |
| --- | --- | --- | --- | --- |
| 0 / 0 / 0 / 0 (clean) | 100 | `mergeable` | `ship it` | `ship it · 100% (mergeable)` |
| 0 / 0 / 0 / 0 + 1 leftover unmet AC (safe) | 88 | `good` | `needs fixes` | `needs fixes · 88% (good)` |
| 0 / 0 / 0 / 0 + 1 leftover unmet AC (unsafe-to-ship) | 55 | `fail` | `blocked` | `blocked · 55% (fail)` |
| 0 / 0 / 0 / 2 | 97 | `mergeable` | `ship it` | `ship it · 97% (mergeable)` |
| 0 / 1 / 0 / 0 | 88 | `good` | `needs fixes` | `needs fixes · 88% (good)` |
| 0 / 1 / 0 / 1 | 86 | `good` | `needs fixes` | `needs fixes · 86% (good)` |
| 0 / 0 / 2 / 0 | 90 | `mergeable` | `ship it` | `ship it · 90% (mergeable)` |
| 0 / 0 / 6 / 0 | 85 | `good` | `ship it` | `ship it · 85% (good)` |
| 1 / 0 / 0 / 0 | 55 | `fail` | `blocked` | `blocked · 55% (fail)` |
| 1 / 2 / 0 / 1 | 32 | `fail` | `blocked` | `blocked · 32% (fail)` |
| 3 / 0 / 0 / 0 | 25 | `fail` | `blocked` | `blocked · 25% (fail)` |
| 0 / 0 / 0 / 10 | 92 | `mergeable` | `ship it` | `ship it · 92% (mergeable)` |
| 7 / 0 / 0 / 0 (floor) | 0 | `fail` | `blocked` | `blocked · 0% (fail)` |
| 1 / 0 / 0 / 1 + derived `incomplete` | 53 | `fail` | `incomplete` | `incomplete · 53% (fail, partial)` |

> **Engine check:** run `mstar review tally --findings <file.json> [--unmet-ac-unsafe <n>] [--unmet-ac-safe <n>] [--unmet-ac-tests <n>] [--unmet-ac-docs <n>] [--stopped <text>] --required-domains <d,d,...> --opened-domains <d,d,...> --diff-basis <readable|unreadable> [--partial-scope <scope...>]` (engine `computePrTally`, `resolvePrReviewSettlement`). Domain lists are seat occurrences; `declaredScopes` is tally-output only (never copied into envelope/frontmatter). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Originating spec discovery

- Check PR body / commit issue refs (`#123`, `Closes`, `Fixes`), caller-supplied spec path, `{SPECS_DIR}`, `docs/specs`, ADRs, `STRATEGY.md` / `PRODUCT.md`, roadmap.
- None → ask once; still none → note "no spec available", score nothing, never invent requirements.

## Linked-issue hygiene

When an originating spec exists, score every AC as `met` / `unmet` / `cut`:

- Leftover `unmet` ACs are **tally increments**, never duplicate Merge-class findings.
- `surface` (`implementation` default, `tests`, `docs`) picks the bucket: `tests`/`docs` → `may_fix` (+1, surface-capped, never blocks); `implementation` → `must_fix` (+1) if unsafe-to-ship/broken contract, else `should_fix` (+1).
- Apply Verdict-from-tally after incrementing. Do not invent follow-ups when all ACs landed.

## CI attribution

Check base-vs-branch before blaming the diff for red CI; pre-existing failures are not PR findings.

## Comment triage

Validate bot/peer comments before acting. At Stage 3, the main agent folds valid minimal fixes into the finding envelope's `fix` field (rendered as `- **Fix**:`) and disagrees concisely on invalid ones; seats never reply or post.

## Batch sibling PRs

- **One session = one PR:** review only the **first** PR in caller mention order (never re-sorted) at its resolved tier; do not process the rest here.
- **Track deferred PRs before starting:** capture each remaining PR as an open issue (`mstar issue add` / `mstar plan issue-add`, per `mstar-collaboration`「Issue capture」) with `<owner>/<repo>#<n>` or PR URL in `title`. Capture is idempotent; **capture failure halts the session (`Blocked`)** before reviewing PR #1.
- **Backlog close:** on completing review of a previously deferred PR, close its tracking issue via closure authority (`mstar issue close` / `mstar plan issue-close`).
- Note in `- notes:` that each deferred PR gets its own session and issue; note sibling interactions without fixing them. No worktree, seats, or capture seats for deferred PRs.

## Comment posting

Posting a GitHub Review is required **only in a publish-authorized round** (explicit Owner authorization, or a recorded `reviewed-auto` loop) run by the owning orchestration identity (`mgr`/`pm`). Otherwise run a **local-report round** (`comments: n/a-not-authorized`, `review_url: n/a`, no GitHub API calls). Direct `/amazing-pr-review` never posts.

- Synthesize first, post **before** worktree cleanup.
- No PR number (bare branch/diff) → `comments: n/a-no-pr`, skip API, still save local report.
- Auth/API failure in a publish-authorized round → deliver chat verdict, report `Partial`/`Blocked` with the `gh` error, record `comments: failed`, and **still save the local report**.

### Procedure

1. **Target resolution:** parse `owner/repo` from PR `url` (never `headRepository`); `commit_id` = `headRefOid`. `planReviewPost` validates any forge host; the shipped `github` adapter pins it via `GH_HOST` (`packages/commands/src/families/pr.ts`).
2. **Payload:** `event` = fixed literal `COMMENT` (never `APPROVE`/`REQUEST_CHANGES`/merge). `body` follows § Report template. `comments[]` anchors single-line `RIGHT` or contiguous `RIGHT` `start_line`…`line` entries (optional `suggestion` block). Cross-hunk, unknown-path, or unverified multi-line ranges are folded into `## Inline comments folded into this summary` before the first POST; single-line comments stay inline.
3. **Line fallback (at most once):** retry once with `comments: []` (folded into summary, trailing `suggestion` stripped; empty after strip → `(inline suggestion omitted: no line anchor in the summary)`) **only** on a non-signalled definite 4xx rejection at stderr line start with `status: 422` (`gh: HTTP 422: …` or bare `HTTP 422`). 5xx, signalled, parenthesized `gh: Validation Failed (HTTP 422)`, or unclassified errors are `unknown-outcome` and never retried; other 4xx emit `pr-review.post.rejected`.
4. **Thread lifecycle:** on `comments: posted` for a PR, run § Thread lifecycle (below).
5. **Save local report (§ Local report archive)** in every branch, then clean up the worktree.

> **Engine check:** run `mstar pr review post --pr <n> --body-file <path> [--findings <file.json>] [--provider <id>]` (default `github`; engine `planReviewPost`) to execute target resolution, `COMMENT` literal, stdin POST, and at-most-once 422 fallback. Auth/API failure exits 1 (`comments: failed`). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Thread lifecycle

Runs only at Stage 3 after a successful PR POST (`comments: posted`), before local report save. Pass order: resolve, then fold. Never edit/delete inline comments, reopen threads, or touch human/third-party reviews. Prefix **every** `gh api` call inline with `GH_HOST=<host>`.

- **Shared candidate set:** paginate `GH_HOST=<host> gh api --paginate repos/<owner>/<repo>/pulls/<n>/reviews` (`id`, `user.login`, `body`), match `user.login` against `GH_HOST=<host> gh api user --jq .login`, keep reviews starting with `## <emoji> Verdict: \`<token>\`` or `> **Superseded** — latest review:`.
- **Resolve (`fixed` only):** query GraphQL `repository.pullRequest.reviewThreads(first: 100, after: $cursor)` (`id`, `isResolved`, `isOutdated`, `path`, `line`, `comments(first: 20) { nodes { databaseId body pullRequestReview { databaseId } } }`). Match opening `pullRequestReview.databaseId` in candidate set with equal `path` and trimmed first line equal to prior title (ignore `line`/`isOutdated`). Skip resolved; leave ambiguous multi-matches open (note in `- notes:`).
- **Fold (earlier members only):** replace earlier bodies with the pointer line + original in `<details>` (idempotently replacing the pointer line if folded), via `-F body=@-`:

```bash
GH_HOST=<host> gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "<thread-id>"}) { thread { id } } }'

GH_HOST=<host> gh api --method PUT repos/example-owner/example-repo/pulls/42/reviews/1234567 -F body=@- <<'EOF'
> **Superseded** — latest review: https://github.com/example-owner/example-repo/pull/42#pullrequestreview-7654321

<details><summary>Original review (superseded)</summary>

<original body>

</details>
EOF
```

- **Failures:** resolve/fold errors never downgrade `comments: posted`; log API error + unattempted scope under `- notes:` and report actual counters (`0/<n>` if all failed, never `n/a` when the pass ran).

### Report template (GitHub Review `body`)

Gate Card V1: `renderReviewMarkdown(review, options?)` emits the body; consumers keep only channel framing outside it. Replace `<...>` descriptive slots.

**Emoji map:** `ship it` ✅ · `needs fixes` ⚠️ · `blocked` ⛔ · `incomplete` ⏸️ | 🔴 must-fix · 🟠 should-fix · 🟡 may-fix · ⚪ nit.

````markdown
## <verdict-emoji> Verdict: `<verdict>` · <score_pct> / 100[ (partial)][ · <High|Medium|Low> confidence (<pct>%)]

Round <n> · `<head-sha7>` · Gate <floor>[ passed (V1)][ · Confidence <pct>% (<High|Medium|Low>) (V1.1)]

cause: <reason>
unscanned: <csv | none>

| 🔴 Must-fix | 🟠 Should-fix | 🟡 May-fix | ⚪ Nit |
| :---: | :---: | :---: | :---: |
| **<n>** | <n> | <n> | <n> |

<details><summary>Score breakdown</summary>
… 4-dimension table · Review confidence · Confidence limits …
</details>

<summary_md — seat narrative, inline, no heading>

### Findings

#### <class-emoji> `<file:start-end>` — <finding title>

- **Why**: <free-text body> (`<category>`)
- **Fix**: <concrete fix, when carried>
````

- **Slot rules:** meta line only when options carry `round` / `headSha` / `gateFloor` (` passed` on Gate is V1-only: tally and `score_pct >= gateFloor`); `(partial)`, `cause:`, `unscanned:` only for `incomplete`; score `<score_pct> / 100` only with tally.
- **Gate Card V1.1 (readable `tally.confidence`):** confidence on head/meta, meta `Confidence <pct>% (<High|Medium|Low>)` omits ` passed`; collapsed `<details><summary>Score breakdown</summary>` (no `open`; `scoreBreakdown: false` suppresses) before `summary_md`; `### Findings` last; no `## 📋 Review`.
- Tally cells bold when non-zero; `### Findings` is always present (`No open findings — all prior items are resolved.` or `emptyFindingsText` when empty); `- **Fix**:` renders only for non-empty `fix`; `- **Why**:` appends `` (`<category>`) `` when carried and keeps multi-line continuation.
- Agent-owned sections (`**What this PR does**`, revalidated findings, AC summary, verified checks, considered & rejected) and frontmatter / `- notes:` stay outside it.

> **Engine check:** `renderReviewMarkdown(review, options?)` renders Gate Card V1 (or V1.1 with readable `tally.confidence`) from `mstar.review/v1` verbatim; `renderVerdictHead`, `renderTallyTable`, `renderFindingBlock`, `renderScoreBreakdown` compose anchors. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Local report archive

Save at Stage 3 before worktree cleanup in every branch (including posting failure). Direct `/amazing-pr-review` uses a separate minimal frontmatter (`type: direct-pr-review`, `generated_at`, optional `head`/`base` only; never submitted to `mstar review verify`).

- **Path & checkout:** `{REVIEW_DIR}/<run-dir>/` (`{HARNESS_DIR}/reviews/`, `.mstarc` `review_dir` overrides). Always write via the **primary checkout** recorded before worktree creation — never inside the review worktree.
- **Run directory & report file:** `<YYYY-MM-DD>-pr<N>`, `<YYYY-MM-DD>-branch-<slug>`, or `<YYYY-MM-DD>-diff-<short-head-sha>` (or `<YYYY-MM-DD>-diff`). Same-day revisions escalate `report.md` → `report-r2.md` → … (never overwrite).
- **Evidence files:** main agent writes `stage1-<slug>.md`, `stage2-<slug>.md` (unique `<domain>-<seat>` slug), and re-review `increment-<prior-head7>-<new-head7>.diff` in the same run directory.
- **Frontmatter:**

  ```yaml
  ---
  type: pr-review
  tier: quick | default | deep   # optional — absent = default semantics
  elapsed: <minutes>             # optional — integer minutes, worktree-setup → report saved
  pr: <n>                        # omit for bare branch / diff
  url: <pr url>                  # omit for bare branch / diff
  head: <head sha>               # omit if genuinely unknown
  base: <base ref>               # omit if genuinely unknown
  verdict: ship it | needs fixes | blocked | incomplete
  score_pct: <n>                 # band is derived, never stored
  tally: { must-fix: <n>, should-fix: <n>, may-fix: <n>, nit: <n> }
  incomplete_reason: <why stopped>   # required iff verdict: incomplete
  unscanned: <csv>                   # required iff verdict: incomplete (or none)
  comments: posted | n/a-no-pr | n/a-not-authorized | failed
  review_url: <posted review html_url>   # n/a or failed: <gh error summary>
  generated_at: <YYYY-MM-DD>
  pipeline: {stages: 3, seats: [<seat ids>]}   # optional; folded deep keeps stages: 3
  supersedes: <prior report path>              # optional
  ---
  ```

> **Engine check:** run `mstar review report-path [--reviews-dir <dir>] --target pr:<n>|branch:<slug>|diff:<sha>|diff [--stage 1|2 --slug <domain-seat>] [--date <YYYY-MM-DD>]` (engine `prReviewReportPath`) to resolve run directory, `report-rN.md` escalation, and evidence paths without writing. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

- **Body:** YAML frontmatter + rendered § Report template body (identical to posted body when posted; chat display when `n/a-no-pr` or failed without renderer) + § Output shape bullets.

## Output shape

- `- findings:` — accepted findings (`none` when empty) with **Merge class**; re-reviews list revalidated states first and omit `fixed` from findings.
- `- verdict:` — `ship it` / `needs fixes` / `blocked` / `incomplete` (no `score_pct%` on this line).
- `- score_pct:` — integer 0–100.
- `- tally:` — `- must-fix: <n>`, `- should-fix: <n>`, `- may-fix: <n>`, `- nit: <n>`.
- `- evidence:` — concise check summary.
- `- elapsed:` — integer minutes (mirrors frontmatter).
- `- next:` — `implementation` / `verify` / `docs`.
- `- notes:` — only out-of-scope state the user must act on (plus tier/degradation/overrun/lifecycle notes).
- `- comments:` — `posted: yes | n/a-no-pr | n/a-not-authorized | failed`, `review_url:`, `inline: <N> posted / <M> attempted (<K> summary-only fallback)`, `threads: <resolved>/<matched> resolved` (`n/a` only if not run: no PR target or eligible prior finding), `superseded: <n> review(s) folded` (`n/a` only if not run: no PR target or earlier review from this flow); a pass that ran reports actual counts (`0/<n>` if all failed).
- `- report:` — local archive path (`n/a` only if harness dir undiscoverable).

> **Engine check:** run `mstar review verify <file.md>` (engine `validatePrReviewReport`) before worktree cleanup to check frontmatter required fields, `verdict` consistency (skipped for `incomplete`; `score_pct` recompute still runs), `comments` state, `incomplete_reason`/`unscanned` presence/absence, and `generated_at` format. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Display contract (chat output)

Tone: matter-of-fact, no praise-padding. Settled run (two lines verbatim):

```
{verdict} · {score_pct}% ({band})
must-fix=<n> should-fix=<n> may-fix=<n> nit=<n>
```

Unsettled run (four lines verbatim):

```
incomplete · {score_pct}% ({band}, partial)
must-fix=<n> should-fix=<n> may-fix=<n> nit=<n>
cause: {reason}
unscanned: {csv | none}
```

Follow with ranked findings and leftover AC summary. Never put `score_pct%` on the `- verdict:` token line.
