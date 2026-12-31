# PR delivery: publish, merge-ready, authorize and verify

> Responsibility: publish a PR, drive it to merge-ready, authorize and verify the merge, then hand off to `mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out and `mstar run archive --run <id>`. **Read `mstar-harness-core` first.**

| Caller | Route inputs |
| --- | --- |
| Iteration | Run ledger `branch.target` (compass `target_branch`) and `delivery_worktree_path`; PR head = `iteration-stack/<run-id>/sNN`, base = target/predecessor (`mstar-iteration/references/pr-stack.md`); compass `pr_merge_policy` selects review, `PR stack` tracks the chain. |
| Direct Contract | Single delivery branch and owner-agreed target; no registration or compound disposition. |
| Standalone development (activated lifecycle) | Registered delivery branch and target. |
| Report-only | None (no PR; does not enter this file). |

**Authorization source.** Iteration uses compass `pr_merge_policy` (`reviewed-auto`, `reviewed-bot`, `owner-gated`), locked at Phase 1, never defaulted (`mstar-iteration/references/phase-1-prepare.md` §1.2); missing → STOP. Standalone needs project merge gates plus owner written approval or recorded opt-in Owner-delegated `orche` PR Merge Sign-Off (`orche/references/wish-handoff.md`) naming exact PR + head SHA; absent → STOP.

**Route entry.** Iteration publishes layers per `mstar-iteration/references/pr-stack.md`; only the final layer needs Phase 3 `[x]` and the close commit. Activated standalone lifecycles record knowledge-capture disposition and finalize the branch.

Direct Contract needs the implementer report, verifier packet, branch/target and finalized head; no registration (`skills/pm/references/operating-contract.md` § Direct Contract dispatch and publication). A hotfix draft neither starts delivery nor authorizes merge (`mstar-phase-gates/references/playbook-vs-hotfix.md` § Hotfix 例外（full）).

## Stacked PRs (iteration only)

`mstar-iteration/references/pr-stack.md` owns slicing, order, tracking, prefix approval, per-layer reconciliation and whole-chain proof; every section applies per PR. Single-PR predicates fully cover standalone PRs and the last layer.
## Publish the PR

1. Print `## PR delivery`.
2. Resolve base: iteration uses active run-ledger `branch.target` or the live predecessor; activated standalone uses its registered target; Direct Contract uses its owner-agreed target. Unverifiable base/predecessor → STOP and ask.
   - **Visual-evidence gate** (before `gh pr create`): `visual` + `final` plans need complete captures reconciled to this head (unchanged build inputs with kept capture head, before/after pair, recorded unavailability, or recapture). Missing, failed, blocked, stale, or unexplained evidence → STOP; never downgrade to `behavioral`.
   - **Pre-PR gate**: selected task review clean, verifier evidence complete, tamper-lock intact (`.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS`), `rollout_safety` satisfied, and `mstar worktree verify --delivery-check <json>` passing before `gh pr create`. Strict Review-Once: PR-bot repos run zero local static seats; `mstar-inspector` + CI own review. No-bot/offline: optional one `code-reviewer`; never re-review bot-fix deltas after PR open.
3. Create PR: iteration head = `iteration-stack/<run-id>/sNN` (including final close-delta); activated standalone = registered branch; Direct Contract = its single branch; each → its target.
4. **Iteration:** PR body includes residual disclosure (open `R#`: id + severity + tracker + blocker-defer, or `N/A — none open` → `mstar-artifacts`「Findings cleanup modes」) and compass `pr_merge_policy` (`reviewed-auto` / `reviewed-bot` / `owner-gated`).
5. Follow `mstar-delivery/references/pr-description.md`. Publish each scenario's evidence on the PR (`mstar-phase-gates/references/verification.md` § Phase 2): summary + key screenshots in `## Visual evidence`, long logs/videos in linked comments. Read body/comments back and verify links on this head before merge-ready; delete local artifacts last; surface-changing pushes invalidate affected rows until recaptured/re-verified. `behavioral`/`none` plans owe test/lint evidence only.
6. Record PR URL/number; activated lifecycles also link the PM Task Board task (`mstar-dispatch-gates` § PR feedback ownership (PM only)).
7. Proceed immediately to `## Merge-ready loop` (PR delivery exit ≠ delivery complete).
## Fix boundary

Where mounted, `hooks/git-guard.mjs` blocks default-branch commits, bare force pushes, irreversible destructive git, PR merges, and direct publishes; shared `evaluateHostWriteGate` (OMP/OpenCode/DSH/hooks) guards retired paths, tamper-lock (`.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS`), and `write.verification-state-protected` (direct ledger/manifest/memo writes). CI backstop `mstar lint --type locked-paths --diff-base <base>`; `verify lock-tests` locks, coordinator-only `verify unlock-tests --reason` unlocks (leaf `verify.leaf-seat-forbidden`).

- **Iteration:** push stacked-layer fixes onto the PR's layer ref; do not open replacement branches or close to open `sX-v2` without explicit human owner approval (review findings, bot latency, `pr-held`, `neutral`, base shifts, or conflicts do not authorize replacement — use in-place recovery under `## Merge authorization`).
- **Fix checkout (iteration):** edit and commit stacked-layer product fixes in a dedicated **fix feature worktree** cut from the PR's layer ref, never directly on the layer ref, delivery checkout, or primary checkout (`mstar-branch-worktree`). After review, the PR's **single pusher** fast-forwards or merges onto the layer ref and pushes under `## Push cadence`.
- **Commit identity:** use already-configured Git identity only; empty or failing identity is **Blocked** (`mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes)).
- **Coordinator delivery line:** serial checkpoint merges run in the detached delivery checkout (`delivery_worktree_path`), publish through the plan's layer ref into `delivery.head_ref`, and propagate upward (`mstar-iteration/references/pr-stack.md` Propagation). It is not a fix site or layer PR head.
- **Standalone development:** commit in the delivery worktree on its registered branch (Direct Contract: assigned single branch); push under `## Push cadence` (`mstar-pr-loop/SKILL.md`).
- **CI workflows:** leave CI workflows untouched when fixing PR failures unless the user explicitly authorizes workflow edits.

## Push cadence

When CI fails or review comments arrive, diagnose and commit fixes locally early, then **push once** after the current CI and AI review wave settles. Pushing mid-wave cancels or orphans in-flight runs and drops review coverage.

| Allowed | Avoid |
| --- | --- |
| Local diagnosis and commits while CI/review runs | Pushing while required CI is queued/in_progress or a review bot wave is active |
| Batching multiple local fixes for one push after settlement | Repeated pushes before the active wave settles |

**Push gate (verify before every push):**

1. Confirm required CI and attached review-bot check-runs on the current head and recent commits are all `completed` (no queued/in_progress/waiting/pending/requested):
   - Probe: `mstar pr checks --pr <n> [--provider <id>] [--bot-check <name>]... [--marker-prefix <text>] [--max-pages <n>]` (MCP `mstar_pr`; exit 0 ≠ settled): `pushIdle` + wave done; `settled: true` = merge-ready evidence, not authorization; `## Merge authorization` row + `## Unresolved conversation gate` required. Multi `--marker-prefix` refuses; read `requiredCi`, `bots`, `warnings`, `activeBlockers`; `requiredCi: none` ≠ green.
   - Supplement for multi-commit PR history: `mstar pr checks --pr <n>` scans `mstar-inspector*` check-runs across PR commits and refuses if any is incomplete.
2. Attached AI/bot review wave has finished (if job status is unobservable, wait until CI settles and review comments stop arriving for a short quiet window).
3. Push once only when steps 1–2 pass and local unpushed fixes exist; then wait for the new head's CI and reviews to finish.

Sequence: `observe → fix locally → wait idle → push batch → wait new wave → repeat`. History rewrite / `--force-with-lease` → `mstar-branch-worktree`「History rewrite 与推送安全」.

> **Engine check:** `mstar pr checks --pr <n>` (`evaluatePrChecks`, MCP `mstar_pr` `action: "checks"`) checks `pushIdle`, `requiredCi`, `bots`, `warnings`, `activeBlockers`; `pushCadenceProbe` scans `mstar-inspector*` check-runs on PR commits. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Review paths and surfaces
**Iteration** selects its review path via compass `pr_merge_policy` at Phase 1 (local loop or bot push/retrigger). **Standalone and Direct Contract** have no compass: attached bots settle at their bar, and local `mstar-pr-loop` runs only on explicit request (`mstar-pr-loop/SKILL.md`「Scope」). Strict Review-Once forbids local static re-review of bot-fix deltas after PR open.

| `pr_merge_policy` | Review path | Producer | Evidence read |
| --- | --- | --- | --- |
| `reviewed-auto` | Local loop | `mstar-pr-loop` | Settled, posted `ship it` on current head (plus any attached bot passing its own bar) |
| `reviewed-bot` | Bot-driven | Attached bot (detected by check-run name, never bot login) | Every artifact published by the bot bound to this head (§ Bot evidence): check conclusion; `publication:v1` overall comment (`sha=`) and line comments when published; marker-less bots bind via check `head_sha` + head-bound score artifact (e.g. Greptile 5/5) — no failing check, no unresolved blocking (P1/must-fix) finding |
| `owner-gated` | None | Human owner written approval, or recorded opt-in Owner-delegated `orche` PR Merge Sign-Off | Written approval / delegated sign-off naming exact PR + current head SHA (attached bot still applies as a surface) |

- **Iteration `reviewed-bot`:** never launches a local loop. Monitor the bot on the current head, triage findings through step 4, fix locally, and push per `## Push cadence` (or use the bot's documented manual retrigger — for `mstar-inspector`, an `@mention` comment from the PR author or repo owner). Missing bot is a configuration failure, not `N/A`: STOP and return to Phase 1 §1.2 to re-confirm policy or attach/enable the bot.
- **No bot attached (outside `reviewed-bot`):** record `External AI review: N/A — no bot attached` in merge-ready evidence and proceed on the internal surface.
- **Once attached, a bot is mandatory** under every policy (including iteration `reviewed-auto`, alongside local `ship it`): ignoring it to reach merge-ready is disallowed. A green check with a sub-threshold score (e.g. Greptile below 5/5) is unsettled, local `ship it` never waives a bot finding, bot silence is not evidence, and an infrastructure failure (quota/app error) is not green (retrigger or obtain written waiver naming surface + head).
- Review paths and bot surfaces settle independently: local `ship it` does not mask a red bot, and a green bot does not stop a running local loop.

### Goal-Contract-first review triage
Before acting on a review-bot finding (`mstar-inspector`, `Greptile` or another bot), check the locked Goal Contract, Non-goals and Clean Cut strategy; bot scores never outrank them. Fix reproducible bugs/regressions consistent with the Goal. Explicitly refuse and resolve threads demanding retired shims/aliases, execution-store fallback or Goal-conflicting changes, citing contract/Clean-Cut evidence. Never restore dead code to pass review.
#### Bot evidence (every attached bot)

Applies to every attached bot (bot-score waiver: iteration only). Identify bots by **check-run name** (plus publication marker when emitted), never by login (`<slug>[bot]` varies per installation). For `mstar-inspector`, the check name is `mstar-inspector review` and the comment marker prefix is `<!-- mstar-inspector:review:v1`:

```bash
mstar pr checks --pr <n> [--provider <id>] [--bot-check <name>]... [--marker-prefix <text>] [--max-pages <n>]
```

> **Engine check:** `mstar pr checks --pr <n>` (`evaluatePrChecks`, MCP `mstar_pr` `action: "checks"`) binds head CI, bot check-runs (explicit no-run blocks), marked comments (`publication:v1 … sha=`), comments and inheritance into `{ head, pushIdle, settled, requiredCi, bots, warnings, activeBlockers }`; `requiredCi: none` never settles; refuses `pr.checks.*` incl. `marker-prefix-multi-bot`. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

- **Comment format:** PR review layout (`mstar-audit/references/pr-review.md`): verdict (`ship it` / `needs fixes` / `blocked` / `incomplete`), merge-class tally (`must-fix` / `should-fix` / `may-fix` / `nit`), `## 📋 Review`, and `### Findings` blocks.
- **Read full comment, not threads alone:** when `bots[].omittedFindingsCount > 0` (`(+N more findings omitted)`) or `bots[].anchoredLineCommentsCount > 0`, fetch the overall comment and line comments so capped findings and thread bodies are triaged — omitted items are unresolved.
- **Bind every artifact to one head:** `head_sha` + conclusion, line comment `commit_id`, and `publication:v1 … sha=` (marker-publishing bots) must match `gh pr view --json headRefOid` (short `commit <sha7>` is a hint). Marker-less bots bind via check `head_sha` + head-bound score only.
- **Empty-increment inheritance (marker-publishing bots only):** when `base...head` is empty, `terminalizeCheck(…, "skipped", sinceSha)` publishes no new review while carrying the reviewed head's inherited `success`/`failure`.
  - Accept only when `mstar pr checks --pr <n>` reports `bots[].inherited === true` and `bots[].reviewedHead` (backed by compare showing `filesChanged === 0` and `status` `identical` or `ahead`), recording both `reviewed` and `current` heads.
  - Marker-less bots have no inheritance path (push new content or obtain a written waiver naming the finding/score — head-only waivers are escalations only).
- **Conclusion matrix (`mstar-inspector`):**
  - `success`: published and at/above gate (merge-ready).
  - `skipped`: internal empty-increment terminalization only; read the check's inherited `success`/`failure` under the binding rule above (inherited `failure` stays `failure`).
  - `failure`: gate missed, degraded, unpublished, superseded, or unknown; read `summary` for cause.
  - `neutral` / `queued` / `in_progress` / absent: `neutral` = empty increment, no inheritable verdict (wait for new content or one retrigger; if repeated, stop looping — iteration exits are written waiver naming surface + head, or Phase 1 `pr_merge_policy` re-record; standalone exits are owner waiver, new content head, or retrigger). `queued`/`in_progress`/absent run = unsettled (absence is not inheritance). Do not treat `failure`/`neutral`/absence as pass.

## Merge-ready loop

Precondition: PR is open on the route's head branch (iteration: layer ref). Repeat until `## Merge-ready checklist` items 1–5 are all `[x]`:

1. **Status** — check mergeable state, required CI, unresolved threads, and any active CI/review wave.
2. **Merge conflicts** — resolve locally (iteration: layer ref's fix worktree via single pusher; standalone: dedicated delivery worktree). Push only when `## Push cadence` passes. Under an active standalone `mstar-pr-loop`, commit locally so the loop's batch pushes once.
3. **Review dispatch**
   - Iteration `reviewed-auto`: `mstar-pr-loop` owns review → fix → re-review and PR-head pushes (pause steps 4 and 6 here; keep step 5 local CI fixes feeding the loop's single batch).
   - Iteration `reviewed-bot`: start no local loop; monitor bot settlement and triage via step 4. `owner-gated`: wait at merge-ready for human approval or opt-in `orche` PR Merge Sign-Off.
   - Standalone: monitor attached bots; run `mstar-pr-loop` only on explicit user request (it owns pushes and its own fixes; bot/CI fixes share the batch).
4. **Reviews** — `reviewed-auto`: fetch unresolved threads, triage, and fix locally. `reviewed-bot`: read all Bot evidence artifacts (full comment incl. omitted footer, line comments, check conclusion/summary), triage valid findings, and skip already-resolved threads.
5. **CI** — fix in-scope CI failures locally early; avoid pushing while CI runs.
6. **Push** — push the batched fixes once only when `## Push cadence` is idle.
7. **Review fix hygiene** — after each push (or retrigger), comment on the addressed thread (change + verification) and resolve it.
8. Return to step 1 (if new reviews land after CI finishes, fix locally and push after idle).

**Optional host helpers (command-layer discovery → `mstar-iteration/references/pr-helper-discovery.md`):**

| Priority | Helper | When |
| --- | --- | --- |
| 1 | `babysit` / `*-babysit` | Default prefer for CI green + reviews resolved loop |
| 2 | `greploop` | External bot driver for Greptile 5/5 (run after `babysit` if both apply; without it, meet the bar manually) |
| 3 | Neither | Manual CI + reviews loop above |

## Merge-ready checklist

Print `## Merge-ready checklist`. Items **1–5 `[x]` = merge-ready**; item **7** gates merge; item **8** is post-merge (`--close-check` is diagnostic/recovery → `mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out). This is not delivery completion:

- [ ] PR mergeable (no blocking conflicts)
- [ ] Required CI green on latest head; for `visual` + `final` plans, every visual row is reconciled and link-verified on this head (`mstar-phase-gates/references/verification.md`)
- [ ] **Review path + external AI review** settled on latest head — record `N/A — no bot attached` only when none is attached:
  - `reviewed-auto`: posted `ship it` + any attached bot passing its bar.
  - `reviewed-bot`: attached bot passing its bar (no `N/A`, no `failure`/`neutral`/in-progress; marker-publishing bots may inherit on empty increments, marker-less bots cannot).
  - `owner-gated`: human approval or opt-in `orche` PR Merge Sign-Off + any attached bot passing its bar.
  - Standalone: each attached bot settled (plus posted `ship it` if user requested local `mstar-pr-loop`).
- [ ] All review threads resolved (or named human-Owner written waiver); under `reviewed-bot`, every finding in the overall comment (incl. omitted set) is addressed or waived.
- [ ] Review comment + resolve hygiene applied to all addressed feedback this round
- [ ] **Iteration:** `delivery-chain` milestone records this layer merge-ready (`mstar-iteration/references/command-shared-invariants.md` § Progress tracking)
- [ ] **Merge authorization** satisfied per `## Merge authorization` and `## Unresolved conversation gate` passed
- [ ] Post-merge exit marker: standalone → `mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out; iteration → layer merge evidence, then `mstar run archive --run <id>` after whole-chain proof (`mstar-iteration/references/pr-stack.md`)

## Merge authorization

**Iteration route.** Merge is a separate authorization action: merge-ready, green CI, a local review verdict, or `ship it` alone do not authorize merge. Authorization holds only when the full row predicate below AND `## Unresolved conversation gate` pass.

**Standalone development route.** Authorization requires the owner's explicit merge instruction — or a recorded opt-in Owner-delegated `orche` PR Merge Sign-Off (`orche/references/wish-handoff.md`) — naming the exact PR and current head SHA, on top of items 1–5 and `## Unresolved conversation gate`. When absent, STOP and ask; do not invent a compass.

| `pr_merge_policy` | Authorization source |
| --- | --- |
| `reviewed-auto` | Both (a) settled, posted `ship it` bound to current PR head (`mstar-pr-loop`), and (b) when a bot is attached, its passing verdict on that same head (Greptile 5/5, `mstar-inspector review` `success`, no failing check, no unresolved blocking finding or written waiver naming that finding/score). |
| `reviewed-bot` | Attached bot's newest review on current head settled at its bar (by check name, e.g. `mstar-inspector review` `success`, Greptile 5/5) with every published artifact bound to that head (`publication:v1` `sha=` or empty-increment inherited pair; marker-less bots via check `head_sha` + head-bound score, no inheritance). `failure`, `neutral`, in-progress, absent run, or unresolved blocking/omitted findings block merge. No local `ship it`; missing bot is config failure. |
| `owner-gated` | **Human owner** (operator/user, not `pm`/`pm-iteration`) explicit written merge approval — or recorded opt-in Owner-delegated `orche` PR Merge Sign-Off (default denied; never silent → `orche/references/wish-handoff.md`) — naming the **exact PR and current head SHA**. Deterministic gates (required CI, attached bot bar, conversation gate) still apply unless the human owner waives that finding/score in writing. |

- **Bot-score waiver (iteration only):** names the exact bot score and exact head, replacing that threshold check only (never local `ship it`, non-failing check, blocking findings, or conversation gate). Standalone has no bot-score waiver — meeting the bar is mandatory; merge auth (explicit owner instruction or opt-in Owner-delegated `orche` PR Merge Sign-Off naming PR + head) cannot replace it.
- **`reviewed-auto` unmet → STOP:** wait for fresh `ship it` + passing bot verdict (if attached) on current head, or re-enter Phase 1 §1.2 (`mstar-iteration/references/phase-1-prepare.md`) to re-record `pr_merge_policy` (PM never rewrites it in place).
- **`reviewed-bot` unmet → STOP:** wait for new head verdict or documented retrigger (no local loop substitute). For repeated `neutral`, follow `## Review paths and surfaces` exits (waiver naming surface + exact head is escalation only; Phase 1 re-record changes gate owner only and still requires a real verdict while the bot stays attached). Missing/disabled bot → re-enter Phase 1 §1.2 or attach/enable bot.
  - **In-place recovery (3-step):** (1) verify recent commits have zero `IN_PROGRESS`, wait for active runs, stop pushing; (2) recover the same PR via documented retrigger (`@mention` App from PR author or repo owner) or 1 batched substantive commit after active runs finish; (3) if still failing/stalled `>20 minutes`, STOP and escalate `Blocked` to owner/orchestrator — keep the same PR number (20 minutes is an operational rule, not an auto-timer).
- **`owner-gated` unmet → STOP:** post PR link + merge-ready evidence and wait for human owner approval or recorded opt-in `orche` PR Merge Sign-Off naming exact PR + current head SHA, or re-enter Phase 1 §1.2 to re-record `pr_merge_policy`.
- **`pr_merge_policy` missing (iteration) → STOP:** never infer a default; re-enter Phase 1 §1.2 (`mstar-iteration/references/phase-1-prepare.md`), recording `source` in `## Decisions`.

## Unresolved conversation gate

Independent of `pr_merge_policy`, before head reconciliation:

- **Enumerate:** GitHub uses `mstar pr merge-gate --pr <n> [--run <id>]` (`--provider <id>`, default `github`; unregistered refuses), reading each thread's `author.login`, `path:line`, first comment (exhausted pagination fails). Other providers enumerate all current-head threads with the same 3 fields; human and bot count, unfiltered by merge class, `isResolved: false` counts, `isOutdated` does not exempt. Without an adapter or documented equivalent, STOP.
- **Review-posting parity:** `mstar pr review post --provider <id>` (default `github`; unregistered refuses `pr-review.post.unsupported-provider`) posts one head-pinned COMMENT (never approve/request-changes/merge), one attempt, no retry. Non-thread forges use body items `body:<ordinal>` + title, unresolved until evidenced. Without an adapter or documented equivalent, STOP.
- **Gate:** any unresolved item > 0 blocks merge — owner approval, delegated `orche` PR Merge Sign-Off, `ship it`, green CI, and `## Merge authorization` do not bypass this gate. Open Steering Memos (matching PR head branch or `--run <id>`) refuse `coordination.steering-unresolved`; unreadable ledgers refuse `pr.merge-gate.run-unreadable`.
- **List:** present every unresolved item with `author.login`, `path:line`, and first-comment summary (plus merge class when present) — avoid counts alone.
- **Two confirmations:** if unresolved items exist (clean scans need none), show the list and confirm merge; repeat the exact list and head. Any push, new/reopened thread or edited first comment voids the first. Write `--confirm` (`{head, confirmations: 2, threads: [<item id>...], digest}` — thread IDs or `body:<ordinal>` + title; `digest` from `mstar pr merge-gate --pr <n>` `details.digest`) and **re-verify after head reconciliation, before merge**.
- **Waiver granularity:** generic "merge it" is no waiver. Each waiver names the item (thread ID, `body:<ordinal>` + title, or `path:line` + author); head-only or surface-only waivers do not apply.
- **Recovery:** resolve items, or **人类 owner 本人** 逐条书面 waive + 两次确认（opt-in 委托的 `orche` **不得** waive thread、代替确认或 waive bot 达标线）— no third path.
- **`owner-gated` self-merge:** if the owner merges before confirmation, PM records unresolved items as resolved-in-fact / still-open (never confirmed/waived) for Run Close Out (standalone) or layer evidence pending chain proof (iteration).

## Head reconciliation before merge

Read live PR head (`gh pr view <n> --json headRefOid`, or provider equivalent) and compare verbatim with the authorization-bound head (standalone: owner instruction or opt-in `orche` PR Merge Sign-Off naming exact PR + head SHA; any push invalidates it):

- `reviewed-auto` → authorization report `head`.
- `reviewed-bot` → bot check `head_sha` + bound conclusion (by check name, e.g. `mstar-inspector review`); marker-publishing bots also match comment `sha=` or empty-increment inherited ancestor (`compare/<comment-sha>...<head>` → `files == 0`, `status` `identical|ahead`; record `reviewed`/`current`). Marker-less bots bind by check `head_sha` + conclusion only (no inheritance; head-only waiver is escalation only). Short `commit <sha7>` or line comments alone do not bind.
- `owner-gated` → human owner written approval or recorded opt-in `orche` PR Merge Sign-Off naming exact PR + exact head SHA.

- **Equal:** proceed to `mstar-iteration/references/pr-stack.md`「Landing」live base/head/candidate check and final thread-gate check before merge.
- **Unequal:** authorization is invalidated (even doc-only, changelog, allowlist, or comment pushes). `reviewed-auto`/`owner-gated` take a fresh verdict on the new head or a **narrow delta ack** (same seat, recording `reviewed_head`, new head, delta file scope, and verdict upheld — allowed only when delta touches no code/tests/config/generated artifacts). `reviewed-bot` has no delta ack: wait for a new bot review or documented retrigger.

## Who performs the merge

- **`reviewed-auto` / `reviewed-bot`:** PM executes merge once `## Merge authorization` and `## Unresolved conversation gate` pass.
- **`owner-gated` / standalone:** human owner merges directly, or PM executes after owner written approval or opt-in `orche` PR Merge Sign-Off (`orche` never runs `git merge` / `gh pr merge`) once deterministic and conversation gates pass.
- **Post-merge:** standalone → `mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out; iteration → layer merge evidence, then `mstar run archive --run <id>` after whole-chain proof (`mstar-iteration/references/pr-stack.md`). Merge is not lifecycle end.
