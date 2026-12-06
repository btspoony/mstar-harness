# `@mstar-harness/dsh` Read-Only Workflow Scripts

Plain JavaScript bodies passed verbatim as the `script` argument to the dsh `workflow` tool. All four scripts are **read-only fan-out only** (never writable tracks, never join the Agent Teams roster; children are fresh one-shot subagents whose prompts carry YAML front-matter `execute_as:` headers).

## Seat Front-Matter Contract

Every `workflow` child `agent(...)` prompt opens with YAML front matter declaring `execute_as:`, `delegation: forbidden`, `task_category:`, and for review/audit seats both `budget:` and `return_shape:`:

```markdown
---
execute_as: code-reviewer
delegation: forbidden
task_category: review
budget: /1 round — one pass over the task diff
return_shape: structured verdict/findings JSON matching the seat schema; stop when the assigned scope or budget bound is reached
---
```

## Shipped Scripts

### 1. Plan QC Tri-Review (`mstar-qc-tri`)

**File** `@mstar-harness/dsh/workflows/mstar-qc-tri.js`

**`meta`**
```json
{"name":"mstar-qc-tri","purpose":"Plan QC tri-review across three independent read-only QC seats","readOnly":true}
```

- **Required `args` (non-empty strings):** `planId`, `planPath`, `range`, `reviewCwd`, `branch`, `sddDir`.
- **Guards & behavior:** Throws `mstar-qc-tri missing args: ...` on missing/empty required strings. Runs 3 parallel read-only seats (`qc-specialist`, `qc-specialist-2`, `qc-specialist-3`) returning `VERDICT` envelopes (`seat`, `verdict`, `summary`, `findings`). A `null` slot means that child failed — re-dispatch that seat or report `Blocked`; never synthesize a missing verdict.

### 2. Codebase Audit Fan-Out (`mstar-audit-fanout`)

**File** `@mstar-harness/dsh/workflows/mstar-audit-fanout.js`

**`meta`**
```json
{"name":"mstar-audit-fanout","purpose":"Read-only codebase audit fan-out batched to the 8-seat subagent pool","readOnly":true}
```

- **Required `args` (non-empty strings):** `repo`, `auditRef`, `recon`. Optional: `categories` (non-empty array; defaults to all 9: `bug`, `security`, `perf`, `tests`, `tech-debt`, `migration`, `dx`, `docs`, `direction`).
- **Guards & behavior:** Throws `mstar-audit-fanout missing args: ...` on missing/empty required strings. Chunks `parallel()` batches to `<= 8` in-flight children (`maxActiveSubagents` pool cap) under `code-reviewer`, injects the `security` gate (`Must check:` / `Not evidence`) for the security seat, and returns `{ category, findings, notes }` payloads. A `null` slot is an uncollected category — report it as uncollected, never as "no findings".

### 3. PR Review Domain Seats (`mstar-pr-seats`)

**File** `@mstar-harness/dsh/workflows/mstar-pr-seats.js`

**`meta`**
```json
{"name":"mstar-pr-seats","purpose":"Read-only Stage 2 PR review domain seats plus optional cross-domain security seat","readOnly":true}
```

- **Required `args`:** Non-empty strings `worktree`, `target`, `diffBase`, `auditRef`, `budgetLine`; array `domains` with **2–3** labels. Optional: `security` (boolean, default `true`), `diffFile` (string).
- **Guards & behavior:** Throws `mstar-pr-seats missing args: ...` or `mstar-pr-seats: args.domains must hold 2-3 domain labels (deep tier)` on invalid input. Runs `code-reviewer` domain seats (plus `security (cross-domain)` unless `security === false`), returning findings-only payloads (`domain`, `findings`, `leads`, `notes`; no verdict). A `null` slot is an uncollected domain — declare it in report notes, never as "no findings".

### 4. Single SDD Task Review (`mstar-review-single`)

**File** `@mstar-harness/dsh/workflows/mstar-review-single.js`

**`meta`**
```json
{"name":"mstar-review-single","purpose":"Single fresh-context read-only L2 Mode A SDD task reviewer","readOnly":true}
```

- **Required `args` (non-empty strings):** `planId`, `taskId`, `reviewCwd`, `branch`, `briefPath`, `implementerReport`, `diffFile`, `diffBase`, `diffHead`, `globalConstraints`. Optional: `reviewerFocus` (string).
- **Guards & behavior:** Throws `mstar-review-single missing args: ...` on missing/empty required strings. Runs 1 fresh `code-reviewer` seat (`task-review-1`), throws if the seat returns `null`, and returns `{ task, seat }` containing `specCompliance`, `taskQuality`, and `reportMarkdown` (Mode A canonical report for the caller to persist).
