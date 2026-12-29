# Deep PR Review Process

Read-only, evidence-first review of a PR, branch, or diff producing exactly one verdict: `ship it` / `needs fixes` / `blocked` / `incomplete`. Runs under `mstar-audit` § `pr` variant (Recon → Audit → Vet). Reviewers never edit the worktree, merge, or approve-as-merge. **Strict Review-Once:** a PR-bot repository has zero local static seats after writing and no local static re-review of bot-fix deltas after PR open; without a PR bot/offline, one unified `code-reviewer` round is optional (`pr-review-operations.md` § Strict Review-Once).

**Test review (judging seats only, not Stage 1 collect seats):** where a repo adopts `mstar-coding-behavior` § Evidence keep/delete, apply it within the diff and affected contracts; never demand deletion of intentional contract/doc tests in generic external repos. For a confirmed non-product assertion, name its class and conclude **"delete, or replace with a product-behaviour assertion"**. Retention bars → `references/test-audit.md` §§ 2–7.

## Review pipeline (three-stage)

Three stages: collect → domain review → synthesis. An authorized local round produces **one verdict and one GitHub Review**, posted only by the owning identity (`mgr`/`pm`, per `mstar-dispatch-gates`) with Owner authorization. Strict Review-Once permits this only without a PR bot/offline; direct `/amazing-pr-review` runs one read-only seat. Execution → `pr-review-operations.md` §§ Strict Review-Once through Local report archive.

With a pinned diff pack (`worktree-setup` `diffFile`), `deep` runs **two waves by default**: Stage 1 folds into Stage 2 (`collectFolded` — each domain seat collects then reviews its own domain). Stage 1 runs separately only when kept (no snapshot, as in `--diff`/`--working-tree`, or unfamiliar sprawling surface). Declare either under `- notes:` (`collect wave folded (pack)` / `collect wave kept (<reason>)`).

- **Stage 1 — Collect (kept-wave only):** dispatch lightweight read-only seats by domain (business/surface/stack) in one batch. Seats return **leads** (`file:line` observations, defect surfaces, security-surface observations under `security-review.md` §2/§3 — MEDIUM static candidates allowed; HIGH-only for formal security findings). No findings table, verdict, or posting.
- **Stage 2 — Domain review:** `code-reviewer`/`fullstack-dev`/`frontend-dev` seats split by domain, apply `security-review.md`, and return findings passing § Finding admissibility with **Merge class**. With a pack, pass `--collect-folded`. Large (>~300 lines or multi-domain) or sensitive-surface (`security-review.md` §9) PRs add an **independent cross-domain security seat** (never folded).
- **Stage 3 — Synthesis (main agent):** collect payloads → dedupe → vet (§ Attack and vet) → tally (§ Tally and derived score) → verdict (§ Verdict synthesis) → archive (§ Local report archive) → publish if authorized (§ Comment posting). Never backfill uncollected domains; missing seats derive `incomplete`.
- **Write-blocked seats & payload return:** seats may be read-only/EPERM; always return evidence/findings in the payload, and the main agent writes evidence files (§ Local report archive / `references/pr-review-seat-evidence.md`). Writable seats may write directly.
- **Mandatory envelope:** fold accepted findings into `mstar.review/v1` (`synthesizeReview`) and persist; Markdown is a human copy. Put non-truncation notes in `coverage_notes`, and **only unread changed paths/globs/scope ids** in `truncated_scopes` (no prose disclaimers or `"No truncated scopes"`; engine strips negative disclaimers; never inside `findings[]`). Code/doc/test findings require `file_path` (fallback: first backticked `path:line` in `Evidence`) and lowercase `category` (`bug | security | perf | tests | tech-debt | migration | dx | docs`).

> **Engine check:** run `mstar verify record --run <id> --cp <CPk> --verdict on-track --summary <text>` (engine `synthesizeReview`, `validateMstarReviewV1`) to persist review verification evidence; invalid envelopes exit 1 with nothing written. On `fail`, fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

- **Capture duty (Stage 3, owning orchestration identity only):** seats never write the store. `mgr`/`pm` captures confirmed findings via `mstar-collaboration`「Issue capture」 (`mstar issue add` / `mstar issue add`; recurrences append an occurrence). Evidence only; disposition is separate. Direct `/amazing-pr-review` never captures.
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

## Concern lenses

Apply `mstar-audit` SKILL.md § Phase 2 and `references/audit-playbook.md` §§ 1, 4, 5. Structured deep checks → `deep-review-lenses.md`; engine/store/workflow and CLI/command changes also load `overdesign-judge.md` under the declared operating-model premise. Lenses propose candidates; § Finding admissibility decides.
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

- **Class ↔ issue severity:** mapping lives in `mstar-artifacts/references/severity-and-findings.md` §5. Surface caps the class, never captured severity (a `critical` doc finding stays `critical`). Translate by band; never re-grade.
- **Class floors:**
  - Only wrong executable instructions or broken contracts changing reader action are doc findings (capped at `may-fix`; no prose polish, changelog phrasing, or cross-doc enumeration nits).
  - Only the four wrong-artifact test classes are test findings (capped at `may-fix`).
- **Presumptive-structural classes** (relocated complexity, file growth, feature logic in shared module, near-duplicate helper, silent fallback): default `should-fix` only with concrete defect/maintenance cost; otherwise downgrade to `may-fix` or `nit` with reason. Never `must-fix` without reachable correctness/security evidence.
- **Field placement:** `- **Merge class**: must-fix | should-fix | may-fix | nit` follows `Confidence`. `validateFindingDoc({ prVariant: true })` enforces this on **Stage-2 finding drafts** (`prreview.finding.merge-class-placement`); rendered Gate Card V1 bodies carry `Why`/`Fix` blocks without that bullet.
- **Body slot:** in `mstar.review/v1` JSON seat output, `finding.body` holds **only** compact `Why` (1–3 sentences: concrete evidence + impact); forbid nesting `**Fix sketch**`, `- **Confidence**`, or `- **Evidence tier**` inside `body` (use first-class `fix`, `confidence`, and `evidence_tier` fields). Rendered `- **Why**:` holds `body` and optional `fix` renders as `- **Fix**:`; Stage-2 Markdown drafts keep the `finding-format.md` template (`validateFindingDoc({ prVariant: true })`).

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

- **Scoring V2 (envelope only):** `synthesizeReview({ ..., scoring })` adds `tally` fields:
  - Delivery Score (`scorePct`): D2 `security_contracts` resolves `sensitiveSurface` > `changedPaths` dictionary > findings fallback (when both omitted); D3 `spec_alignment` activates only with linked spec/`unmetAc` (`no linked issue` when N/A); D4 `verification_hygiene` penalizes only `ci-failing` (`ci-pending`/`ci-missing` penalty `0` with Notes).
  - Applies `min(weightedMean, minActiveDimScore)` then soft sufficiency caps `85`/`80` (`DELIVERY_SUFFICIENCY_CAP_CEILINGS`); `high-risk-unverified` fires on unverified sensitive surface only with `ci-failing`, unresolved security findings, or explicit flag.
  - `confidence: { pct, tier }` (`high|medium|low` + caps; dynamic weight renormalization excludes `spec` when `!hasSpec`; envelope-only, not on Gate Card head/meta), `dimensions`, `calibration_status`, `score_version`, optional `caps` (delivery + confidence union).
- **Gate Card head/meta:** show only the single `0–100` delivery score; `computePrTally` and frontmatter `score_pct` keep V1; absent V2 fields stay byte-identical.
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

- Check PR body / commit issue refs (`#123`, `Closes`, `Fixes`), caller-supplied spec path, `{SPECS_DIR}`, `docs/specs`, ADRs, `.agents/skills/{design-principles,project-goals}/SKILL.md` / `PRODUCT.md`, roadmap.
- None → ask once; still none → note "no spec available", score nothing, never invent requirements.

## Linked-issue hygiene

When an originating spec exists, score every AC as `met` / `unmet` / `cut`:

- Leftover `unmet` ACs are **tally increments**, never duplicate Merge-class findings.
- `surface` (`implementation` default, `tests`, `docs`) picks the bucket: `tests`/`docs` → `may_fix` (+1, surface-capped, never blocks); `implementation` → `must_fix` (+1) if unsafe-to-ship/broken contract, else `should_fix` (+1).
- Apply Verdict-from-tally after incrementing. Do not invent follow-ups when all ACs landed.

## CI attribution

Check base-vs-branch before blaming the diff for red CI; pre-existing failures are not PR findings.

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

## Operational references

Execution, re-review, worktree isolation, sizing, budget, posting, and archival → `pr-review-operations.md` §§ Strict Review-Once through Local report archive. Structured concern checks → `deep-review-lenses.md` and `overdesign-judge.md`. Loading them never adds scope or a review seat.
