---
module: Scoring V2 (prreview-scoring and review markdown renderer)
date: 2026-12-31
problem_type: tooling_decision
category: tooling-decisions
severity: high
applies_when:
  - "bumping the Scoring V2 score_version or changing confidence/sufficiency cap behavior"
  - "rendering PR review verdict headings with gate floor / gatePassed options"
  - "debugging why a delivery score or Gate label disagrees with verdict or confidence caps"
tags:
  - scoring-v2
  - beta4
  - sufficiency-caps
  - render-verdict-head
  - override-invariant
  - review-scoring
related_components:
  - packages/engine/src/domains/review-qc/prreview-scoring.ts
  - packages/engine/src/domains/review-qc/prreview.ts
  - skills/mstar-audit/references/pr-review.md
  - docs/adr/implemented/architecture/2026-12-28-pr-review-scoring-v2.md
sync_commit: 383d0e0de034aba1dd61affa5290587af78dd70b
last_updated: 2027-01-02
affected_paths:
  - packages/engine/src/domains/review-qc/prreview-scoring.ts
  - packages/engine/src/domains/review-qc/prreview.ts
  - packages/engine/test/prreview-scoring-v2-single-score.test.ts
  - packages/engine/src/domains/review-qc/prreview.test.ts
---

# Scoring V2 beta.4 delivery sufficiency caps and the renderVerdictHead Override Invariant

## Context

PR review Scoring V2 computes two related but distinct quantities: a **review confidence** score (capped by `CAP_CEILINGS`) and a single **delivery score** with soft review-sufficiency ceilings (`DELIVERY_SUFFICIENCY_CAP_CEILINGS`). Separately, the markdown renderer `renderVerdictHead` in `packages/engine/src/domains/review-qc/prreview.ts` formats the top `## <emoji> Verdict: ...` heading and its optional metadata line containing `Gate <floor>[ passed]`.

Two failure modes motivated `beta.4` (`SCORING_V2_SCORE_VERSION = "scoring-v2.0-beta.4"` in `packages/engine/src/domains/review-qc/prreview-scoring.ts`, calibrated in `56ba6c277` with follow-up Override Invariant enforcement):
1. Early sufficiency-cap calibration capped delivery scores too aggressively on non-defect review incompleteness (producing false caps across historical PR replays — `beta.4` added separate, higher delivery ceilings and landed a 50-PR replay check).
2. A review whose `verdict` was `"needs fixes"`, `"blocked"`, or that carried `incomplete` (or whose caller passed `gatePassed: true` anyway) could display `Gate 80 passed` in the verdict heading because the renderer trusted `scorePct >= gateFloor` or an unguarded `gatePassed` override.

## Guidance

### 1. `beta.4` score version and cumulative version sets

- `SCORING_V2_SCORE_VERSION` is `"scoring-v2.0-beta.4"` (`SCORING_V2_CALIBRATION_STATUS = "beta"`). Never pin this version literal in new tests (repo rule: tests derive version facts from the exported constant); reference `SCORING_V2_SCORE_VERSION` instead.
- `DELIVERY_CAPPED_SCORE_VERSIONS` is the **cumulative** list of released score versions that render the "Delivery score cap" line in the score breakdown (`scoring-v2.0-beta.3` and `scoring-v2.0-beta.4`). Comment in code explicitly says: append on future bumps. Do NOT remove `beta.3` from that array when bumping to a new version — older persisted review records with `score_version: "scoring-v2.0-beta.3"` still need their cap disclosure rendered, and gating on a single current-version equality would silently drop the disclosure on old records.
- Display prose (`record.calibration_status === "calibrated" ? "calibrated" : "beta"`) also derives from the record's calibration status, not hard-coded text.

### 2. Six sufficiency caps: two ceilings per cap code, strictest wins

`ScoringV2CapCode` / `SCORING_V2_CAP_CODES` is a closed 6-code vocabulary in canonical evaluation order. Each code has a **review confidence** ceiling (`CAP_CEILINGS`) and a **delivery score** soft ceiling (`DELIVERY_SUFFICIENCY_CAP_CEILINGS`) — do not mix them up:

| Cap code (`code` string) | Confidence cap (`CAP_CEILINGS`) | Delivery soft ceiling (`DELIVERY_SUFFICIENCY_CAP_CEILINGS`) | Trigger in `activeSufficiencyCaps` |
|--------------------------|--------------------------------:|------------------------------------------------------------:|------------------------------------|
| `incomplete-verdict` | 40 | 80 | `verdict === "incomplete"`, `incomplete !== undefined`, or `diffBasisReadable === false` (defaults to readable when omitted) |
| `partial-seat-coverage` | 65 | 85 | `coverage !== null` AND (`seatsCompleted < seatsTotal` OR `stoppedReason !== null` OR `unreviewed.length > 0`) |
| `truncated-scopes` | 65 | 85 | `filterTruncatedScopes(signals.truncatedScopes ?? [])` is non-empty |
| `context-incomplete` | 65 | 85 | `contextIncomplete === true` |
| `quick-depth` | 65 | 85 | `reviewLevel` depth === `"quick"` (validated via `assertValidDepth`) |
| `high-risk-unverified` | 79 | 80 | `resolveHighRiskUnverified(signals, sensitiveResolved, findings)` is true |

Key behaviors:
- **Strictest cap wins (minimum over active caps).** Both confidence and delivery paths reduce over active cap codes with `Math.min(min, ...)` starting from 100 (`ceiling = caps.reduce((min, code) => Math.min(min, DELIVERY_SUFFICIENCY_CAP_CEILINGS[code]), 100)` for delivery). A review with both `high-risk-unverified` (80) and `quick-depth` (85) has delivery ceiling 80, and its `caps` array lists both codes in canonical `SCORING_V2_CAP_CODES` order.
- **Delivery ceilings are soft caps reported alongside the score — check how scoring applies them vs how the breakdown displays them.** In `computeDeliveryScore` (line 912: delivery rawScorePct is already the dilution-guarded minimum of weighted-mean and lowest active dimension score, and scorePct is then min-capped with the delivery ceiling) and `computeReviewConfidence` (line 1132: pct is Math.min of rawPct and ceiling with confidence `CAP_CEILINGS`) the ceiling bounds the corresponding computed score directly. In `renderScoreBreakdown` (line 1371), the `Delivery score cap: <ceiling>` bullet is rendered **conditionally**:
  - only when `activeCaps.length > 0` AND `DELIVERY_CAPPED_SCORE_VERSIONS.includes(scoreVersion)` (the stored record's `score_version`, not necessarily the live constant);
  - and only when `typeof scorePct === "number" && scorePct <= ceiling`. So a record whose score is *above* its cap ceiling (for example an unadjusted/external score record) does not print a self-contradictory "score cap: 80" line next to a higher score without qualification — never "simplify" this guard to print the cap line unconditionally.
- **`filterTruncatedScopes` removes explicit negative disclaimers.** The exact keep/drop order in `filterTruncatedScopes` (in `packages/engine/src/domains/review-qc/prreview-scoring.ts`) is: trim; drop empty strings; drop bare n/a spellings matching `/^n\/a[.!]*$/i`; KEEP anything matching `TRUNCATED_SCOPE_PATH_OR_EXCEPT_RE` (contains `/`, `*`, the words `except`/`but`/`however`, or a TypeScript/JSON/Markdown source filename such as .ts/.json/.md suffixes); otherwise KEEP unless the entry matches the negative-declaration head `TRUNCATED_SCOPE_HEAD_RE` (e.g. `none`, `not applicable`, `not truncated`, `no truncated scopes`, `all changed files reviewed`, `full diff read`) AND the remaining tail matches `TRUNCATED_SCOPE_BENIGN_TAIL_RE` (empty or a benign full-diff/no-truncation tail plus trailing `.`/`!`). Do not treat raw `truncatedScopes.length > 0` as the cap condition — always call `filterTruncatedScopes`. This false-positive suppression plus the higher `beta.4` delivery ceilings is what brought historical replay false caps down.
- **Sensitive-surface resolution precedence:** `resolveSensitiveSurface(signals, findings)` resolves in strict order: explicit `sensitiveSurface` boolean if defined → else `hasSensitiveChangedPath(changedPaths)` if `changedPaths` is defined → else fallback to security/migration finding predicates only when both are omitted. `hasSensitiveChangedPath` splits camelCase and non-alpha tokens and also checks singular forms of plural tokens (`token.endsWith("s")` fallback) against `SENSITIVE_SURFACE_TOKENS`. `isSecurityContractFinding` matches `category === "security"` or `"migration"` OR a sensitive file path. When changing what counts as high-risk/sensitive, keep one shared predicate for delivery scoring and envelope synthesis.

### 3. `renderVerdictHead` Override Invariant — gate label cannot contradict verdict or incompleteness

`renderVerdictHead(review, options?)` in `packages/engine/src/domains/review-qc/prreview.ts` (around line 1632) renders:

1. Base line: `## ${emoji} Verdict: \`${token}\`` — emoji via `Object.hasOwn(VERDICT_EMOJI, review.verdict)` with fallback `•` (never prototype-key lookup on attacker-controlled `review.verdict`, and `token` passes through `singleLine` to strip newlines). Appends ` · <scorePct> / 100` from `readTally(review.tally)` when a usable tally exists, plus ` (partial)` whenever `review.incomplete !== undefined` (note: `(partial)` checks `review.incomplete !== undefined`, not truthiness — `incomplete: null` or an empty marker object still marks partial presence if non-undefined).
2. Optional metadata line (only when `options !== undefined` and at least one segment exists): `Round <round>`, `` `<headSha7>` `` (first 7 chars of `singleLine(options.headSha)`), `` since `<sinceSha7>` `` (first 7 chars of trimmed `sinceSha`), and the gate segment `Gate <gateFloor>` or `Gate <gateFloor> passed` when `typeof options.gateFloor === "number"`.

**The Override Invariant lives in the gate segment computation:**

```ts
const nonBlockingVerdict = review.verdict === "ship it" && review.incomplete === undefined;
const passed = typeof options.gatePassed === "boolean"
  ? nonBlockingVerdict && options.gatePassed
  : nonBlockingVerdict && tally !== null && tally.scorePct >= options.gateFloor;
segments.push(`Gate ${options.gateFloor}${passed ? " passed" : ""}`);
```

Two non-negotiable properties:
- **`passed` requires BOTH a non-blocking review AND a true pass condition.** `nonBlockingVerdict` is strictly `review.verdict === "ship it" && review.incomplete === undefined`. It is false for `"needs fixes"`, `"blocked"` (or any non-ship verdict string), and for ANY `incomplete !== undefined` review even when `scorePct >= gateFloor` (an incomplete run can still carry a high numeric tally from the portion that ran!).
- **An explicit `gatePassed: true` option can NEVER override `nonBlockingVerdict` to true.** It is an AND with `nonBlockingVerdict` (`nonBlockingVerdict && options.gatePassed`), not a replacement for the verdict check. This is why tests assert all four combinations (`gatePassed: true` AND `gatePassed: false` on a `ship it` review below floor, on an incomplete `ship it`, and on a blocking-verdict review — see `packages/engine/src/domains/review-qc/prreview.test.ts` around lines 454–520).
- **Without `gatePassed` (undefined), auto-evaluation still requires a readable tally.** `nonBlockingVerdict && tally !== null && tally.scorePct >= options.gateFloor` — when `review.tally` is missing/unparseable (`readTally` returns `null`), `gateFloor` renders `Gate <floor>` WITHOUT `passed` even for `"ship it"`, never treating a missing score as 0-fail or auto-pass. When `gatePassed` IS a boolean and `nonBlockingVerdict` is true, the caller's explicit `gatePassed` boolean decides (letting a caller whose gate rule differs from raw numeric floor pass its computed gate result explicitly — while still never allowing it to bypass the verdict/incompleteness invariant).

### 4. Extending or bumping Scoring V2 without breaking invariants

- **Bump procedure for `score_version`:** change `SCORING_V2_SCORE_VERSION` (and `DELIVERY_CAPPED_SCORE_VERSIONS` append — never replace) in `packages/engine/src/domains/review-qc/prreview-scoring.ts`, update any schema max-length expectations (`SCORE_VERSION_MAX_LENGTH = 32` — verify new version strings fit), update `skills/mstar-audit/references/pr-review.md` scoring reference and [2026-12-28-pr-review-scoring-v2.md](../../adr/implemented/architecture/2026-12-28-pr-review-scoring-v2.md) (that ADR explicitly requires recording version bumps in the ADR), and validate against calibration replays before claiming fewer false caps.
- **Changing cap codes or ceilings:** update `ScoringV2CapCode`/`SCORING_V2_CAP_CODES`, both ceiling tables, `activeSufficiencyCaps` and `CAP_LABELS` together so every emitted code has a label and both ceilings. Derive `ceiling` via min-reduce over canonical `SCORING_V2_CAP_CODES` filtering so `caps` order stays canonical regardless of insertion order in the `Set`. Shared scoring/renderer vocabularies and envelope types now live in `packages/engine/src/domains/review-qc/prreview-types.ts`; change the shared declaration rather than reintroducing local mirrors in `packages/engine/src/domains/review-qc/prreview-scoring.ts`.
- **Never render `Gate N passed` from a separate caller string template** bypassing `renderVerdictHead` — thread lifecycle candidate sets parse `## <emoji> Verdict: \`<token>\`` from `renderVerdictHead` (comment above the function documents this), so an ad-hoc heading format can also break thread-lifecycle recognition.

## Why This Matters

A review tool's credibility collapses when a page displays `Verdict: needs fixes` next to `Gate 80 passed`, or when `incomplete` runs are summarized as having passed a delivery gate. Likewise, mis-calibrated sufficiency caps teach users to ignore cap warnings. Separating delivery soft ceilings from confidence ceilings and enforcing the AND-form Override Invariant at the single heading renderer keeps numeric scores, caps and human-readable verdicts coherent by construction.

## When to Apply

Changing `packages/engine/src/domains/review-qc/prreview-scoring.ts` scoring/cap logic, `packages/engine/src/domains/review-qc/prreview.ts` heading/breakdown rendering, Gate Card prompts referencing `scoring-v2.0-beta.4`, or `pr.merge-gate` / review flows that consume `score_version` or `caps` from persisted review records.

## Examples

- Constants and cap logic: `SCORING_V2_SCORE_VERSION`, `CAP_CEILINGS`, `DELIVERY_SUFFICIENCY_CAP_CEILINGS`, `DELIVERY_CAPPED_SCORE_VERSIONS`, `activeSufficiencyCaps`, `filterTruncatedScopes`, `resolveSensitiveSurface` in `packages/engine/src/domains/review-qc/prreview-scoring.ts`.
- Renderer: `renderVerdictHead` in `packages/engine/src/domains/review-qc/prreview.ts` (tests in `packages/engine/src/domains/review-qc/prreview.test.ts` for `renderVerdictHead` Override Invariant and optional `gatePassed`).
- Display reference: `skills/mstar-audit/references/pr-review.md` and ADR [2026-12-28-pr-review-scoring-v2.md](../../adr/implemented/architecture/2026-12-28-pr-review-scoring-v2.md).
