---
module: engine + skills/mstar-audit (PR review envelope and body rendering)
date: 2026-11-03
problem_type: architecture_pattern
category: architecture-patterns
severity: medium
applies_when:
  - adding or changing a consumer of the PR review body (GitHub Review comment, local report archive, host hook)
  - a consumer needs a fact the rendered review Markdown states in prose
  - deciding whether a new review publication channel justifies a renderer variant
tags:
  - review-envelope
  - renderer-ownership
  - markdown-artifact
  - parseable-contract
  - pr-review
related_components:
  - packages/engine/src/domains/review-qc/prreview.ts
  - packages/engine/src/kernel/qcreview-schema.ts
  - skills/mstar-audit/references/pr-review.md
---

# A rendered Markdown artifact is a terminal output, not an input

The PR review flow has two representations of one review: the structured mstar.review/v1
envelope (`MstarReviewV1` in `packages/engine/src/domains/review-qc/prreview.ts`, payload schema
`MSTAR_REVIEW_V1_PAYLOAD_SCHEMA` in `packages/engine/src/kernel/qcreview-schema.ts`) and the Markdown body
published to a channel. The envelope is the machine contract; the Markdown body is what a human
reads. Confusing the second for the first is the recurring defect.

## Context

`renderReviewMarkdown(review, options?)` in `packages/engine/src/domains/review-qc/prreview.ts` returns the engine-owned
core review body: the verdict head (the level-2 Verdict heading with emoji and token, rendered by `renderVerdictHead` in `packages/engine/src/domains/review-qc/prreview.ts`, no band name) with its optional
metadata line (`round`, `headSha`, `gateFloor`), the `incomplete` fact pair, the centered one-row severity tally with `⚪ Nit`,
the inline `summary_md`, and the always-present `### Findings` section with one `####` Why/Fix block per finding.
The Gate Card head/meta always show only the single `0–100` delivery score (Scoring V2 never prints confidence on the head or metadata line; `passed` renders on `Gate <floor>` only when `verdict === "ship it"` and `incomplete === undefined`, using caller-supplied boolean `gatePassed` or else `score_pct >= gateFloor`). A default-collapsed {details}{summary}Score breakdown{/summary} block sits between the tally table and `summary_md` whenever readable tally.confidence OR readable tally.dimensions is present (suppressible with `scoreBreakdown: false`); it carries the four-dimension table, confidence/calibration notes, and a delivery-score cap line when tally.caps is non-empty on a delivery-capped `score_version`; legacy V1 tallies render byte-identically when neither is readable. `RenderReviewMarkdownOptions` only carries publication metadata (including optional `gatePassed?: boolean`), `scoreBreakdown?: boolean`, or empty-findings text, never a channel layout variant, and the renderer never emits `## 📋 Review`, keeping `### Findings` last.
A report composer (`mstar-inspector` or the local main agent) assembles surrounding agent/channel sections around this body
without regex-editing rendered output. `renderReviewMarkdown(review, options?)` always ends with `### Findings`, so
composer-owned sections (revalidated findings, AC summary, verified checks, considered & rejected, or a fix plan) are
appended after it. The exported `renderVerdictHead` / `renderTallyTable` / `renderFindingBlock` helpers let a composer
assemble surrounding sections without regex-editing rendered sections, but they do not expose the private incomplete-fact
pair or `summary_md` trimming / empty-findings default; a composer that needs those renderer-owned sections should use
`renderReviewMarkdown` (or explicitly own those pieces when building a custom layout). `renderReviewMarkdown` has no
insertion option. Channel framing, upsert markers, byte-budget clamping, and marker stripping stay outside the core body.

Because both bodies are Markdown that demonstrably contains the verdict, the tally, the
`cause:` / `unscanned:` pair and every finding, a consumer is tempted to regex them back out. That
temptation is the failure this pattern forbids: the body's shape belongs to its producer, so a
consumer that parses it has adopted the producer's layout as its own interface.

## Guidance

### A rendered Markdown artifact is a terminal output, not an input

`renderReviewMarkdown` is the last step of the publication path; nothing downstream may treat its
string as structured data. Recovering facts by pattern-matching a summary line, a header, a table row
or a fenced block is *reconstruction*, not consumption: it silently depends on wording, ordering and
emphasis markers that the renderer is free to change, and it fails open when a slot is missing
(`incomplete` bodies legitimately drop the `cause:` / `unscanned:` lines; a settled body has none).

If a consumer needs a fact, it reads the envelope field that carries that fact — never the body's
rendering of it.

### The engine owns the core body; composers add surrounding sections and consumers own only channel mechanics

The posted comment and the archived report are both the engine's one rendered core body, from the same
envelope, so the two can never drift apart in the facts they state. The verdict head and its optional
metadata line (`round`, `headSha`, `sinceSha`, `gateFloor`, optional `gatePassed` → `Round N · \`<sha7>\` · Gate <floor>[ passed]` only for non-blocking complete `ship it` reviews, plus the collapsed `Score breakdown` block between tally and `summary_md`) are
renderer-owned: `renderVerdictHead` and `renderReviewMarkdown` accept those values as options and format
them, so round framing is not a channel-side rewrite of the rendered head.

A report composer (`mstar-inspector` or the local main agent) may assemble agent-owned sections around
the whole-body `renderReviewMarkdown` output, which always ends with `### Findings`: revalidated
findings, AC summary, verified checks, considered & rejected, or a fix plan are appended after
`### Findings`. The exported `renderVerdictHead` / `renderTallyTable` / `renderFindingBlock` helpers
let a composer compose surrounding sections without regex-editing rendered sections, but they do not
expose the private incomplete-fact pair or `summary_md` trimming / empty-findings default. A composer
that needs those renderer-owned sections should use `renderReviewMarkdown`, or explicitly own those
pieces when building a custom layout; `renderReviewMarkdown` has no insertion option. The renderer
still owns the core body's sections (verdict head/meta, incomplete pair, tally, collapsed score breakdown, inline summary,
`### Findings`), and the composer must not regex-edit them. What remains outside the renderer and
composer core is exactly what is *around* the body and belongs to the channel:

- **Upsert markers** — the consumer's identity convention for finding and replacing its own previous
  comment; the engine has no notion of a comment id.
- **External framing** — publication markers or link lines that name the channel or comment identity
  rather than review content (round metadata is renderer-owned, as above).
- **Byte-budget clamping** — the channel's size limit, applied to the assembled payload after the
  body is rendered.
- **Marker stripping** — removing the consumer's own markers when handing the body to a channel that
  must not see them (for example the local report copy).

None of these channel mechanics may reach into the core body's sections, and the renderer must not
learn about them. `skills/mstar-audit/references/pr-review.md` (§ Report template, § Local report
archive) states the same split from the consumer side.

### `summary_md` is an optional seat narrative, never an engine-authored header copy

`summary_md` is present only when a seat actually produced that prose; `validateMstarReviewV1`
accepts its absence and rejects an empty or whitespace-only string when the key is present, and
`synthesizeReview` omits the key entirely for a blank narrative. The renderer prints it as the seat's
own inline narrative (no heading) and never reads it for facts.

A fabricated header summary — one built from the verdict and tally to fill the slot — republishes
facts the body already states structured, so the artifact says everything twice and the two copies
can disagree. When no seat produced a narrative, the section is absent; that is a correct body, not a
gap to be filled.

### The envelope carries verdict, findings, tally and incomplete — nothing else

`MstarReviewV1` is a closed contract: `ENVELOPE_KEYS` in `packages/engine/src/domains/review-qc/prreview.ts` fixes its
key set and `validateMstarReviewV1` refuses a document with a stray key rather than carrying it. A
consumer that needs a fact the envelope does not carry — a stored score, an unscanned scope for a
settled run, a per-seat attribution — has a data gap, not a rendering gap. Adding a renderer variant,
a channel-specific prop or a second pass over the body does not create data the envelope lacks; the
fact must enter through the envelope's own contract (a validated field) or the consumer must derive
it from the durable report rather than from the rendered prose.

Note where the boundary already sits correctly: the verdict head displays {scorePct} / 100 (no band name), but
`scorePct` is an envelope/tally fact; the renderer formats it, and the report frontmatter stores `score_pct`
with the band explicitly *derived, never stored*.

### The failure mode this prevents

Without the ownership split, a consumer that mis-reads the body "fixes" it locally, and each fix moves
the defect one level rather than removing it:

1. **Strip by shape** — a consumer removes lines it believes are renderer decoration (a header it
   already displays elsewhere, a duplicated tally) by matching their shape.
2. **Caller-authored string** — the next consumer needs the same body without those lines, so the
   caller starts composing its own header or wrapper text instead of using the rendered one.
3. **Duplicated cause line** — the wrapper and the body each carry the `cause:` / `unscanned:` pair,
   so an `incomplete` review states its scope gap twice and the copies diverge on edit.

Each step is a local patch over a structural error: the consumer was consuming an artifact it does
not own. The repair is always the same — hand the envelope to `renderReviewMarkdown` and keep the
consumer's work outside the returned body.

## Why This Matters

- **One layout owner means one place to change.** Fixing a wording or ordering defect in the review
  body is a renderer change with semantic unit tests behind it, not a search across consumers.
- **The posted and archived bodies cannot disagree.** Both are the one renderer's output for the same
  validated envelope; a consumer that composes its own body breaks that guarantee.
- **Facts stay checkable.** A reviewer of an `incomplete` review compares the envelope's `incomplete`
  object against the stated scope gap; a consumer-side parse of the prose has no equivalent check and
  degrades quietly.
- **The closed envelope surfaces data gaps early.** A missing field is a contract change with a
  validator behind it; a missing regex match is a silent empty value.

## When to Apply

- Adding any new consumer of a review body: a host hook, a dashboard panel, a second archive format.
- A consumer wants a value the review body shows in prose (verdict, score, tally, a finding's
  location) — read the envelope field instead.
- A proposed "small" renderer variant or post-processing pass over the returned Markdown.
- Reviewing a change that touches `renderReviewMarkdown`, `MstarReviewV1`,
  `validateMstarReviewV1` or `synthesizeReview`.
- Deciding where a new publication channel's marker / header / truncation logic lives.

## Examples

### Before — the consumer parses the body it just rendered

```ts
const body = renderReviewMarkdown(review);

// Recovering facts by shape: depends on wording, ordering and emphasis the renderer owns.
const verdict = body.match(/\*\*Verdict: (.+?)\*\*/)?.[1];
const mustFix = body.match(/must-fix (\d+)/)?.[1];
const cause = body.match(/^cause: (.+)$/m)?.[1]; // absent on a settled body
```

### After — the consumer takes facts from the envelope and owns only channel mechanics

```ts
const { verdict, tally, incomplete } = review; // validated by validateMstarReviewV1
const body = renderReviewMarkdown(review);

// Channel mechanics stay outside the returned body: framing first, then the limit.
const framed = [roundHeader, body, upsertMarker].join("\n\n");
const payload = framed.length > channelLimit ? clamp(framed, channelLimit) : framed;
```

A consumer that needs a fact missing from `review` is a contract question, not a parsing question:
add it to `MstarReviewV1` with validator coverage, or read it from the durable local report.
