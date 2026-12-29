# Audit variant dispatch and workflow

## When to Use

- **Full codebase audit** — user asks: "audit my codebase", "what should I improve", "find bugs/security/perf issues", "what tech debt do we have", "what should I build next"; PM routes a request with `Task category: audit`; before a major refactoring initiative. Process detail → **`references/codebase-audit.md`**.
- **Deep PR review** — user asks to deeply review a pull request / branch / diff before merge (verdict `ship it` / `needs fixes` / `blocked` / `incomplete`). Process detail → **`references/pr-review.md`**.

## Variant dispatch

| Entry | Load |
|-------|------|
| Full codebase audit — bare / `quick` / `deep` / category focus (`security`, `perf`, `tests`, ...) / `branch` / `next` / `roadmap` / `simplify` | **`references/codebase-audit.md`** (Phase 2 categories + effort table, scope variants, Phase 4 excerpt & reconcile rules, audit index output templates) — shared review report → **`## Output format`** |
| PR / branch / diff deep review (`pr`) | **`references/pr-review.md`**（三阶段流水线：领域收集 → 领域审查 → 主代理合成）；执行细节 → **`references/pr-review-operations.md`**（§ Re-review：同一目标 head 前进后复核既有 findings，上一轮 settled 且祖先成立时只审增量，否则完整审 `base...<new-head>`；§ Batch sibling PRs：多 PR 单会话语义） |
| Skill-corpus audit — `skills` / stocktake the `skills/` tree (concept overlap, stale references, promotion candidates, resident-description cost) / quick scan or full | **`references/skill-corpus-audit.md`**（four judgements + evidence each requires, verdict vocabulary `Keep` / `Improve` / `Retire` / `Merge into <skill>` / `Promote to <owner>`, reason-quality rule, report shape, approval gate; judging vocabulary → `mstar-skill-authoring`） |
| Test-suite audit — category focus `tests` depth / prune, repair, consolidate the test surface / `campaign` (one subsystem's whole test surface) / `/amazing-test-audit` | **`references/test-audit.md`**（value bar, authoring gate, junk-pattern sweep, retention bar, per-candidate evidence, discovery lanes, campaign R/F/C/D ledger; the report carries the edit shape + verification gates） |
| Prompt / harness model-fit audit — `prompt` / `harness` / target-model cleanup / dated instructions or tool descriptions / loop, context, delegation or resource-limit review | **`references/model-fit-audit.md`** then **`references/prompt-audit.md`** or **`references/harness-audit.md`**; shared assumptions, provenance, actions, keep list and proposed-diff contract; variant-specific inventory and pattern groups |

## Workflow

### Phase 1 — Recon (always)

For an explicitly scoped early codebase survey, map the territory before judging it. For PR/diff review, use its supplied scope/pack and inspect only changed contracts and missing direct context; do not restart a full repository survey:

- Read `README`, `AGENTS.md` / `CLAUDE.md`, `CONTRIBUTING`, root config (`package.json`, `pyproject.toml`, `go.mod`, etc.), CI config, directory structure.
- Identify: language(s), framework(s), package manager, **available build / test / lint / typecheck commands** (capability inventory only; a recommended change names only the checks mapped to it, with exact paths/selectors), test coverage shape, deployment target.
- Establish expected load from the scoped README, deployment config, and entry points: users/processes, input size, and operation lifetime. Cite the source in the existing coverage/notes surface; when missing, declare the load assumption and uncertainty. Judge reliability and cost against that context, not imaginary internet-scale traffic.
- Note repo conventions: code style, naming, folder layout, error-handling and state-management patterns. Findings must tell the executor to *match* these, with examples.
- Trace the relevant real input → validation → state/write → output flow. For changed signatures, return values, or behavior, follow directly affected consumers beyond the diff and confirm how they use the result; a fix in one caller can leave the shared owner broken. Stay within the variant's scope and budget; disclose missing direct context rather than restarting a whole-tree search.
- Ingest intent and design docs where present — ADRs (`docs/adr/`, `docs/decisions/`), specs, `CONTEXT.md`, `DESIGN.md`, `.agents/skills/{design-principles,project-goals}/SKILL.md`, `PRODUCT.md`. Apply the documented-decision bar in **`references/finding-format.md`** § What disqualifies a finding.
- Check git signal (`git log --oneline -30`, churn hotspots) for what is actively evolving vs. frozen.
- Read `{KNOWLEDGE_DIR}/README.md` if present and follow only relevant Active entries — crystallized decisions inform what is settled; do not load the entire knowledge corpus.

If a relevant verification entry is missing or has a known failure, record that concrete gap and its evidence. Do not run every repository command to establish a baseline or insert unrelated verification work into every finding.

### Phase 2 — Audit (per variant)

Full codebase audit: nine-category fan-out across **`references/audit-playbook.md`** with the effort table (`quick` / `standard` / `deep`) and "state what was not audited" → **`references/codebase-audit.md`** § Phase 2. PR review: scoping → **`references/pr-review-operations.md`** § Scoping; concern lenses → **`references/pr-review.md`** § Concern lenses.

Investigate correctness, security, and data-loss paths before reliability at expected load, risky untested behavior, performance, and leanness. This is an investigation order, not a replacement for the existing leverage rubric, severity, merge classes, or verdict derivation.

**Test assertions (all variants, including `pr`; judging seats only — the audit executor, a `pr`-variant domain review seat and the independent cross-domain security seat, never a Stage 1 collect seat):** apply `mstar-coding-behavior` § Evidence keep/delete rule. On finding a non-product assertion, the auditor must report its non-product-assertion class and conclude **"delete, or replace with a product-behaviour assertion"**. Detailed candidate evidence and retention safeguards → **`references/test-audit.md`** §§ 2–7.

### Phase 3 — Vet, prioritize, confirm

**Attack before vet — claims must survive an adversarial pass first.** Take the top candidate findings (by leverage; scale the count to finding volume — attack the whole table when small, the head when large) and run a three-way attack on each:

1. **Counter-example** — find a boundary case that makes the claim not hold.
2. **Simpler explanation** — does a simpler explanation cover the same evidence?
3. **Evidence verifiability** — open the cited `file:line` and check it actually supports the claim.

Dispose each attacked finding into exactly one of the four dispositions below:

- **Survived** — passes to vet unchanged.
- **Refuted** — drop, and record in the index's "considered and rejected" section: `- <finding>: not worth doing because <one line>`.
- **Hallucinated** — the attack surfaced a claim never in the original finding set: discard it and log a red-team record line in the index (never into the findings table; it does not occupy a "considered and rejected" slot — it was never a finding). Disambiguation: hallucinated = a claim the attack itself produced; fabricated/unsupported evidence inside the original finding goes to **Refuted** via the evidence-verifiability axis, not to Hallucinated.
- **Uncovered** — the attack did not reach a finding: treat as unreviewed and keep for vet. Never drop a finding just because the attack missed it.

Where the attack step decides whether a claim stands on its face, vet below confirms the code itself — opening cited files and disposing by-design / mis-attribution / duplicate cases; survived findings hand to vet below.

**Vet before presenting — subagents over-report.** For every finding that will make the table, open the cited code yourself and confirm it. Three failure classes to expect:

1. **By-design behavior** reported as a bug or vulnerability (e.g. honoring `https_proxy` flagged as SSRF — standard proxy convention; or a tradeoff explicitly recorded in an ADR).
2. **Mis-attributed evidence** — real finding, wrong file or line.
3. **Duplicates** across subagents.

Downgrade, correct, or reject accordingly. Record rejections in the index's "considered and rejected" section so they are not re-audited next run.

Present the vetted findings table to the user, ordered by leverage (impact ÷ effort, weighted by confidence and fix-risk). Finding format fields: Category, Impact, Effort, Risk, Confidence, Evidence.

Present **direction findings separately** — they are options for the maintainer to weigh, not problems ranked against bugs. 2–4 grounded suggestions max, each with evidence and trade-offs in two or three sentences.

Write the vetted table into this run's report — the report is the deliverable. Where one finding is a prerequisite for another, say so in the finding's own text (e.g. "characterization tests for module X must land before the refactor of X").

Do not pad the report with speculative findings: a short list of high-confidence, high-leverage findings beats a long one.
