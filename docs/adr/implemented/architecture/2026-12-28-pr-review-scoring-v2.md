# ADR: PR review Scoring V2 — additive dual-axis delivery score and review confidence on `mstar.review/v1`

Status: implemented — review envelopes now carry an optional deterministic dual-axis score (Delivery Score plus Review Confidence) alongside the V1 tally, with the Override Invariant and a fail-closed optional confidence gate floor as the standing contract.
Date: 2026-12-28
Scope: `@mstar-harness/engine/review-qc` scoring, validator, `synthesizeReview` input, Gate Card rendering, and the `ReviewGate.minConfidence` contract consumed by `mstar-inspector`

## Problem

The V1 PR review contract derives one axis — a deduction `score_pct` from merge-class counts — and shows it next to the verdict. That single number cannot tell a maintainer how much of the review was actually performed: a quick pass over a truncated diff and a deep review with revalidated findings over full coverage both printed `98 / 100` when nothing was found, and a clean review with failing CI printed `100 / 100`. The pre-flight replay confirmed the failure mode: 26 of 49 historical review samples with truncated or partial coverage scored at or above 90 with no counter-signal, and the upstream `Greptile APPROVED` / `100` pattern was indistinguishable from a genuinely verified run.

Two changes in the same direction made the gap concrete:

1. Downstream consumers (`mstar-inspector` Worker, sandbox runner, Dashboard, SPA) store the `mstar.review/v1` envelope in D1 and read it with `json_extract`. A schema bump would force a D1 migration and a lockstep release across two repositories, and every historical envelope would need backfill or a second read path.
2. The Inspector check gate reads only `verdict` and `tally.scorePct` to decide pass/fail. There was no way to express "pass only when the review itself is confident", and any score- or confidence-based gate could accidentally let a `blocked`, `needs fixes`, or `incomplete` run pass when a workspace configured a broad `passVerdicts` list.

Without a recorded decision, a future contributor could reintroduce the shortcuts that look cheaper now: bump the schema to `v2`, parse free-form LLM scores, let confidence override the verdict, or recompute historical envelopes under new weights.

## Decision

### Compatibility: stay on `"mstar.review/v1"`, strictly additive optional

The schema literal stays `"mstar.review/v1"` and the top-level closed key set stays at nine keys; no key is renamed or removed. All Scoring V2 aggregate fields live inside `tally` as optional properties, and all Scoring V2 finding fields live inside `findings[]` entries as optional properties:

- `tally.confidence` — closed two-key object `{ pct, tier }`, integer `0..100`, tier one of `high | medium | low` with coherence `tier === confidenceTierForPct(pct)` (`80..100` high, `60..79` medium, below `60` low).
- `tally.dimensions` — closed four-key object (`correctness`, `security_contracts`, `spec_alignment`, `verification_hygiene`), each `{ applicable, weight, score, factors }`, where `score` is an integer `0..100` when `applicable === true` and JSON `null` only when `applicable === false`.
- `tally.calibration_status` (`beta | calibrated`), `tally.score_version`, and optional `tally.caps`.
- `findings[].confidence` (`high | medium | low`) and `findings[].evidence_tier` (`executed | cross-file-trace | single-file-static`).

Closed key arrays (`ENVELOPE_KEYS`, `ENVELOPE_TALLY_KEYS`, `ENVELOPE_FINDING_KEYS`, `ENVELOPE_CONFIDENCE_KEYS`, `DIMENSION_DETAIL_KEYS`) are exported from the engine so consumers can assert parity instead of hand-typing a second list. JSON `null` is rejected for every optional field except an N/A dimension's `score`. `scorePct: 0` and `confidence.pct: 0` are valid non-null values. Historical envelopes without V2 keys remain valid and are never rewritten or backfilled. `computePrTally`, `validatePrReviewReport`, `validateFindingDoc`, and `renderReviewMarkdown` on a V1 tally are byte-identical to before; `synthesizeReview` without `scoring` emits zero new keys.

### Axis 1: deterministic Delivery Score with beta.3 single score and soft sufficiency caps

Delivery Score is `tally.scorePct` (integer `0..100`). It is computed by pure integer and permille arithmetic over closed vocabularies — no clock, randomness, network, store, or LLM — from four dimensions:

| Dimension | Base weight | Inputs |
| --- | ---: | --- |
| `correctness` | 45 | merge-class findings weighted by evidence and confidence multipliers, plus revalidation leftovers (6 each, cap 18) |
| `security_contracts` | 25 | active on sensitive surfaces or security/contract findings; weighted deductions over matching findings |
| `spec_alignment` | 15 | active only with a linked spec; unmet AC deductions (`15` safe, `25` unsafe, `6` non-code) |
| `verification_hygiene` | 15 | active on executable changes: CI (`green` 0, `pending`/`none` 5, `failing` 15), sizing (`>300` lines 3, `>1000` lines 10 unless mechanical/docs), test-category defects (8 each, cap 16) |

Evidence multipliers are `1.0` (`executed`), `0.95` (`cross-file-trace`), `0.90` (`single-file-static`); confidence multipliers are `1.0` (`high`), `0.85` (`medium`), `0.65` (`low`); a missing field falls back to `single-file-static × medium` (`0.765`). Applicable dimensions normalize the weighted mean with round-half-up, and the aggregation is anti-dilution:

```
weightedMean     = round(Σ(w_i × dim_i) / Σ(w_i applicable))
minActiveDimScore = min(applicable dim scores)
rawScorePct      = Math.min(weightedMean, minActiveDimScore)
scorePct         = Math.min(rawScorePct, sufficiencyCeiling)
```

Full-score dimensions never subsidize a failed dimension. Review sufficiency signals are folded in as soft high-score ceilings (`DELIVERY_SUFFICIENCY_CAP_CEILINGS`): `quick-depth`, `truncated-scopes`, `context-incomplete`, and `partial-seat-coverage` cap the delivery score at `85`; `high-risk-unverified` and `incomplete-verdict` cap it at `80`. `DeliveryScoreResult.caps` carries the active canonical `SCORING_V2_CAP_CODES` (never `score × confidence`), the lowest ceiling wins when several fire, and `band` is recomputed from the capped `scorePct`. No test-line, comment-line, or test-file count is a positive or negative scoring input (Anti-Goodhart invariant): adding 200 lines of useless tests leaves both axes unchanged.

### Axis 2: deterministic Review Confidence with independent caps

Review Confidence is `tally.confidence.{pct, tier}`. Factor weights are fixed at `coverage 40 / depth 30 / verification 20 / spec 10` over a 0–100 integer sub-score each: coverage is the minimum of the active signals (full `100`, partial seats `50`, truncated context `40`, incomplete `10`, unknown default `80`); depth is `quick 40`, `default 75`, `deep 100` (or `90` without the independent security seat), with `"standard"` accepted only as an input alias for `default`; verification starts at `40`, `+30` for green CI, `+30` for a closed revalidation loop; spec is `100` with a linked spec or unmet ACs, else `40`.

Six independent cap predicates, evaluated in canonical `SCORING_V2_CAP_CODES` order, combine by `Math.min` and can only lower the percentage: `incomplete-verdict` 40, `partial-seat-coverage` 65, `truncated-scopes` 65, `context-incomplete` 65, `quick-depth` 65, `high-risk-unverified` 79. The tier is always recomputed from the final percentage so `tier === confidenceTierForPct(pct)` holds across all 64 cap combinations. A missing or malformed `ReviewCoverage` (exact four keys with `scope: readonly string[]`) is validated by `isReviewSeatCoverage`.

### Override Invariant

`verdict` is always derived from merge-class counts by `computePrTally`; no score, band, or confidence can change it. `blocked`, `needs fixes`, and `incomplete` never pass `evaluateReviewGate`, regardless of `passVerdicts`, `scorePct`, or `confidence`. `scorePct` and `band` are annotation, not authority; high confidence never means approval, and low confidence never means request-changes.

### Gate `minConfidence`: optional numeric floor, fail-closed

The pure gate contract exported from `@mstar-harness/engine/review-qc` is `evaluateReviewGate(gate, review)` with `ReviewGateLike { minScore: number; passVerdicts: readonly string[]; minConfidence?: number | null }`, `PublishedReviewLike { verdict, scorePct, confidence? }`, and `ReviewGateDecision { pass, reasons, confidenceNote }`; `isCheckMinConfidenceValue` guards integer `0..100` for every write face. Absent or `null` `minConfidence` is disabled; `0` is enabled and non-null. When enabled, a missing or malformed envelope confidence fails closed with a readable `confidenceNote` such as `, confidence missing (min 70)`; the boundary is inclusive (`pct >= minConfidence`). `confidenceNote` is ASCII, starts with `, `, and stays within 45 characters. The 22-row truth table over `passVerdicts × minScore × minConfidence` also keeps the legacy `scorePct === null` early unreadable-tally failure and treats out-of-range or non-integer runtime `minConfidence` as a failure.

### Calibration lifecycle: `beta` to `calibrated`

Every V2 envelope records `tally.calibration_status` (`beta | calibrated`) and `tally.score_version`. The engine ships the locked beta.3 single-score configuration (beta.2 anti-dilution plus soft sufficiency caps) with `calibration_status: "beta"` and `score_version: "scoring-v2.0-beta.3"`; beta.2 records keep their stored `score_version` and never receive a delivery-cap breakdown line. Promotion to `"calibrated"` is one atomic engine change backed by a larger replay: update the weights/caps constants, flip `SCORING_V2_CALIBRATION_STATUS`, bump `SCORING_V2_SCORE_VERSION`, and record it here and in the changelog. Stored envelopes are immutable facts of the calibration that produced them; readers distinguish legacy (unversioned), beta, and calibrated cohorts rather than averaging incompatible calibrations together.

### Gate Card V1.1 rendering

`renderReviewMarkdown` prints only the single `0–100` delivery score on the Gate Card head and meta line, and stays byte-identical V1 when no V2 tally is readable. The verdict head keeps the `## <emoji> Verdict: \`<token>\`` prefix and appends ` · <scorePct> / 100` when a tally is present (plus ` (partial)` for `incomplete`); the meta line renders `Round N · \`<sha7>\` · Gate <floor>[ passed]` (with optional `since \`<since7>\``), emitting ` passed` only when `verdict === "ship it"` and `incomplete === undefined` (honoring optional boolean `gatePassed`, else `scorePct >= gateFloor`). Confidence is never printed on the head or meta line (it stays in the envelope, and `confidenceTitleTier` remains exported for compatibility). Between the tally table and `summary_md`, the renderer inserts a default-collapsed `<details><summary>Score breakdown</summary>` block from `renderScoreBreakdown` when readable `tally.confidence` OR readable `tally.dimensions` is present (legacy V1 byte-identity holds when neither is readable; no `open` attribute, four-dimension table, confidence bullet, confidence-limits bullet, plus a `- Delivery score cap: <ceiling> (see confidence limits).` line when `tally.caps` is non-empty and `tally.score_version` is a delivery-capped version), suppressible with `scoreBreakdown: false`. The breakdown is English GFM plus safe HTML, under 800 characters at the reachable maximum, contains no inline `style=`, `<svg>`, `<script>`, external URL, or internal jargon, and interpolates only fixed labels and validated integers. `### Findings` stays the last section and the renderer never emits `## 📋 Review`.

## Alternatives considered

- **Bump the schema to `mstar.review/v2`.** Lost: a new literal forces a D1 column migration, dual-validator read paths, and a lockstep release of the engine and every consumer; historical envelopes would need backfill or a second projection. The additive optional fields keep old envelopes valid and old readers accept untouched V1 payloads.
- **Ask a model to score quality in free text.** Lost: non-deterministic across runs and model versions, unauditable, uncalibratable, and vulnerable to prompt injection from PR content. Pure integer arithmetic over closed signal vocabularies is reproducible, testable, and calibrated against a recorded replay.
- **Multiply the delivery score by review confidence.** Lost: a clean PR reviewed at quick depth collapsed to roughly 43 and read as a failing change; soft high-score ceilings (`85`/`80`) keep sufficiency visible without turning a clean shallow pass into a double-digit score.
- **Let high confidence or a high score override the verdict (or gate pass).** Lost: a polished-looking review of a `blocked` or `incomplete` change would become mergeable; the verdict stays a count-derived fact and the gate applies the Override Invariant as a hard veto.
- **Pure weighted mean without the min-active-dimension guard.** Lost: beta.1 replay showed full-score dimensions diluting a single real defect by roughly three quarters, and Hero Round 1 fixtures scored above the fail band; tightening multipliers and taking `min(weightedMean, minActiveDimScore)` restored the severity anchors while keeping clean PRs at 100 and CI-failing clean PRs at 85.
- **Make `minConfidence` a tier enum (`low | medium | high`) or a required field.** Lost: a tier threshold still needs an exact boundary and cannot express "0 is enabled"; a required field breaks existing gates. A nullable integer `0..100` is additive, matches `minScore`, preserves legacy gates when absent, and fails closed when configured against a V1 envelope.
- **Gate Card with inline styles, SVG, or external badges.** Lost: GitHub strips or rewrites them, external URLs break offline archives, and visual badges duplicate numbers the table already states; plain GFM plus a single collapsed `<details>` block stays portable and safe.
- **Fold the score breakdown into the always-open body.** Lost: a 5-line scorecard on every comment adds noise for readers who only need verdict and findings, and the body budget matters on large PRs; collapsed by default keeps the head and tally scannable.

## Consequences

- Consumers can read the second axis and delivery breakdown from the existing envelope with zero D1 migration and zero extra queries; `scorePct: 0` and `confidence.pct: 0` stay non-null values that consumers must test with integer range checks rather than truthiness.
- The engine exposes new public symbols from `@mstar-harness/engine/review-qc` (closed tuples and key sets, `computeDeliveryScore`, `computeReviewConfidence`, `DELIVERY_SUFFICIENCY_CAP_CEILINGS`, `confidenceTierForPct`, `confidenceTitleTier`, `normalizeReviewDepth`, `isReviewSeatCoverage`, `readTallyConfidence`, `renderScoreBreakdown`, `evaluateReviewGate`, `isCheckMinConfidenceValue`, and their types). Any downstream schema copy (for example `mstar-inspector`'s zod shapes) must stay in parity with the exported key arrays or it will strip or reject the new optional fields.
- The check gate's Override Invariant is stricter than literal `passVerdicts.includes(verdict)` for workspaces that configured a non-`ship it` pass verdict. Default workspaces (`["ship it"]`) see no change; write faces should reject non-`ship it` pass verdicts so stored config cannot imply otherwise.
- Markdown report frontmatter `score_pct` remains on the locked V1 schedule validated by `validatePrReviewReport`; the V2 Delivery Score is an envelope and Inspector contract. Writing a V2 score into frontmatter requires a separately specified optional validation path.
- `calibration_status` starts as `beta`: weights are replay-recommended, not final. Promotion to `calibrated` is atomic and evidence-backed, and historical rows keep the version they were scored under. The replay sample had few real defects, so larger-sample recalibration remains open work.
- The renderer now has two head/meta layouts (V1 and V1.1) selected by readable `tally.confidence`; the collapsed breakdown renders when readable `tally.confidence` or readable `tally.dimensions` is present, legacy V1 rendering stays byte-identical when neither is readable, and any wording/order change to the breakdown belongs in `renderScoreBreakdown` with tests, never in a consumer regex.
- The breakdown and head consume only validated envelope fields; channel mechanics (upsert markers, byte-budget clamping, external framing) remain outside the engine, and `pr-review.md` stays within its existing line and character budget.

## Addendum (2026-12-31)

`SCORING_V2_SCORE_VERSION` in `packages/engine/src/domains/review-qc/prreview-scoring.ts` is now `"scoring-v2.0-beta.4"` (with `SCORING_V2_CALIBRATION_STATUS` still `"beta"`), superseding the `"scoring-v2.0-beta.3"` pin stated in the Axis 1 and Calibration lifecycle sections above. Envelopes already recorded keep the `score_version` they were computed with.

- Axis 1 (`computeDeliveryScore`) uses beta.4 weighted diminishing deductions with D1–D4 applicability rules (CI-failing applicability and `changedPaths`-derived sensitive surface) and the anti-dilution guard; the `score_version` string is recorded on the tally.
- `DELIVERY_CAPPED_SCORE_VERSIONS` now lists both `"scoring-v2.0-beta.3"` and `"scoring-v2.0-beta.4"`, so envelopes scored under either version emit their active sufficiency caps rather than dropping the cap breakdown.
- The Override Invariant and optional `minConfidence` gate semantics are unchanged: `evaluateReviewGate` keeps verdict membership plus the Override Invariant hard veto, score floor, and fail-closed confidence floor, and `verdict` remains derived from merge-class counts.
