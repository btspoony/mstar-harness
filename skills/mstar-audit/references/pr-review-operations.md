# PR Review Operations

Operational companion to `pr-review.md`. Load it for execution, re-review, posting, or archival; verdict, admissibility, merge classes, and scoring stay in `pr-review.md`.

## Strict Review-Once

Supported rounds are the authorized multi-seat PR pipeline, the optional no-bot unified `code-reviewer` round, and the explicitly requested `mstar-pr-loop`; these are one continuous local round, not separate rounds on the same head. `## Re-review` governs only a later head inside that round or an authorized fresh loop entry. `code-reviewer` never starts a second static round for the same scope.

In a PR-bot repository, writing ends with zero local static review seats. Push a Draft/Ready PR early and let `mstar-inspector` and CI review once. After the PR opens, local static re-review of bot-fix deltas is prohibited, including an explicitly requested `mstar-pr-loop` started after fixes; bot findings go back to their author and the attached bot. Without a PR bot or offline, the Owner may request one unified `code-reviewer` round using the Scoring V2 engine; it is not mandatory. High-risk or irreversible designs may receive one pre-implementation challenge in `mstar-prepare` Step 5.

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

## Comment triage

Validate bot/peer comments before acting. At Stage 3, the main agent folds valid minimal fixes into the finding envelope's `fix` field (rendered as `- **Fix**:`) and disagrees concisely on invalid ones; seats never reply or post.

## Batch sibling PRs

- **One session = one PR:** review only the **first** PR in caller mention order (never re-sorted) at its resolved tier; do not process the rest here.
- **Track deferred PRs before starting:** capture each remaining PR as an open issue (`mstar issue add`, optionally linked to the active plan/iteration/PR/report via `mstar issue link`; record run provenance in the evidence field, per `mstar-collaboration`「Issue capture」) with `<owner>/<repo>#<n>` or PR URL in `title`. Capture is idempotent; **capture failure halts the session (`Blocked`)** before reviewing PR #1.
- **Backlog close:** on completing review of a previously deferred PR, close its tracking issue via closure authority (`mstar issue close --id <issue-id> --expect <revision> --actor <role> --payload <json>`, reading the current revision with `mstar issue show --id <issue-id>` first; payload schema → `mstar schema ClosureEvidence`).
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

Gate Card V1: `renderReviewMarkdown(review, options?)` emits the body; consumers keep only channel framing outside it. Replace `<...>` slots.

**Emoji map:** `ship it` ✅ · `needs fixes` ⚠️ · `blocked` ⛔ · `incomplete` ⏸️ | 🔴 must-fix · 🟠 should-fix · 🟡 may-fix · ⚪ nit.

````markdown
## <verdict-emoji> Verdict: `<verdict>` · <score_pct> / 100[ (partial)]

Round <n> · `<head-sha7>` · Gate <floor>[ passed]

cause: <reason>
unscanned: <csv | none>

| 🔴 Must-fix | 🟠 Should-fix | 🟡 May-fix | ⚪ Nit |
| :---: | :---: | :---: | :---: |
| **<n>** | <n> | <n> | <n> |

<details><summary>Score breakdown</summary>
… 4-dimension table · Review confidence · Confidence limits · Delivery score cap (when capped) …
</details>

<summary_md — seat narrative, inline, no heading>

### Findings

#### <class-emoji> `<file:start-end>` — <finding title>

- **Why**: <free-text body> (`<category>`)
- **Fix**: <concrete fix, when carried>
````

- **Slot rules:** V1 meta needs `round`/`headSha`/`gateFloor` (optional `sinceSha`, `gatePassed`; ` passed` on Gate requires `verdict === "ship it"` with no `incomplete`, using `gatePassed` when boolean else `score_pct >= gateFloor`); head/meta show only the single `0–100` delivery score (never confidence); `(partial)`/`cause:`/`unscanned:` only for `incomplete`; score `<score_pct> / 100` only with tally.
- **V1.1 (readable `tally.confidence` or `tally.dimensions`):** collapsed `<details><summary>Score breakdown</summary>` (no `open`; `scoreBreakdown: false` suppresses) before `summary_md` when readable `tally.confidence` or `tally.dimensions` exists (legacy V1 byte-identical when neither); when `tally.caps` is non-empty on a delivery-capped `score_version` the breakdown adds `- Delivery score cap: <ceiling> (see confidence limits).`; `### Findings` last; no `## 📋 Review`.
- Tally cells bold when non-zero; `### Findings` always present (`No open findings — all prior items are resolved.` or `emptyFindingsText`); `- **Fix**:` only for non-empty `fix`; `- **Why**:` appends `` (`<category>`) `` when carried and keeps multi-line continuation.
- Agent-owned sections (`**What this PR does**`, revalidated findings, AC summary, verified checks, considered & rejected) and frontmatter / `- notes:` stay outside it.

> **Engine check:** `renderReviewMarkdown(review, options?)` renders Gate Card V1/V1.1 from `mstar.review/v1` verbatim; `renderVerdictHead`, `renderTallyTable`, `renderFindingBlock`, `renderScoreBreakdown` compose anchors. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Local report archive

Save at Stage 3 before worktree cleanup in every branch (even posting failure). Direct `/amazing-pr-review` uses separate minimal frontmatter (`type: direct-pr-review`, `generated_at`, optional `head`/`base` only; never submitted to `mstar review verify`).

- **Path & checkout:** `{REVIEW_DIR}/<run-dir>/` (`{HARNESS_DIR}/reviews/`, `.mstarc` `review_dir` overrides). Always write via the **primary checkout** recorded pre-worktree — never inside the review worktree.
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

- **Body:** YAML frontmatter + § Report template body (identical to posted when posted; chat display when `n/a-no-pr`/failed without renderer) + § Output shape bullets.
