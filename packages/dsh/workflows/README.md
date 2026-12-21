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

Each script's `meta` object declares the dsh `workflow` call metadata: `name` (short kebab-case), `description` (required string), optional `whenToUse` (string), and optional `phases[] = { title, detail? }` matching literal `phase()` / `agent({ phase })` strings.

### 1. Plan QC Dual-Review (`mstar-qc-dual`)

**File** `@mstar-harness/dsh/workflows/mstar-qc-dual.js`

**`meta`**
```json
{"name":"mstar-qc-dual","description":"Plan QC dual-review: two independent read-only QC seats over one review range, each returning a verdict envelope.","whenToUse":"dsh host, execution_mode: sdd — the changed-scope plan QC dual instead of two subagent dispatches.","phases":[{"title":"qc-dual","detail":"Two concurrent read-only QC seats over the same review range."}]}
```

- **Required `args` (non-empty strings):** `planId`, `planPath`, `range`, `reviewCwd`, `branch`, `sddDir`.
- **Guards & behavior:** Throws `mstar-qc-dual missing args: ...` on missing/empty required strings. Runs 2 parallel read-only seats (`qc-specialist`, `qc-specialist-2`) writing `qc1.md` / `qc2.md` and returning `VERDICT` envelopes (`seat`, `verdict`, `summary`, `findings`). A `null` slot means that child failed — re-dispatch that seat or report `Blocked`; never synthesize a missing verdict.

### 2. Codebase Audit Fan-Out (`mstar-audit-fanout`)

**File** `@mstar-harness/dsh/workflows/mstar-audit-fanout.js`

**`meta`**
```json
{"name":"mstar-audit-fanout","description":"Large-repo codebase audit: one read-only audit seat per category, each returning findings in the audit finding format.","whenToUse":"dsh host, /amazing-audit on a repo large enough to need per-category parallel read-only fan-out (N >= 3).","phases":[{"title":"bug"},{"title":"security"},{"title":"perf"},{"title":"tests"},{"title":"tech-debt"},{"title":"migration"},{"title":"dx"},{"title":"docs"},{"title":"direction"}]}
```

- **Required `args` (non-empty strings):** `repo`, `auditRef`, `recon`. Optional: `categories` (non-empty array; defaults to all 9: `bug`, `security`, `perf`, `tests`, `tech-debt`, `migration`, `dx`, `docs`, `direction`).
- **Guards & behavior:** Throws `mstar-audit-fanout missing args: ...` on missing/empty required strings. Chunks `parallel()` batches to `<= 8` in-flight children (`maxActiveSubagents` pool cap) under `code-reviewer`, injects the `security` gate (`Must check:` / `Not evidence`) for the security seat, and returns `{ category, findings, notes }` payloads. A `null` slot is an uncollected category — report it as uncollected, never as "no findings".

### 3. PR Review Domain Seats (`mstar-pr-seats`)

**File** `@mstar-harness/dsh/workflows/mstar-pr-seats.js`

**`meta`**
```json
{"name":"mstar-pr-seats","description":"Deep PR review: read-only domain review seats (2-3) plus an optional independent cross-domain security seat, each returning findings with a merge class and no verdict.","whenToUse":"dsh host, /amazing-pr-review deep (3-4 seats) after the review worktree and diff basis are resolved.","phases":[{"title":"pr-seats","detail":"Domain review seats plus the cross-domain security seat."}]}
```

- **Required `args`:** Non-empty strings `worktree`, `target`, `diffBase`, `auditRef`, `budgetLine`; array `domains` with **2–3** labels. Optional: `security` (boolean, default `true`), `diffFile` (string).
- **Guards & behavior:** Throws `mstar-pr-seats missing args: ...` or `mstar-pr-seats: args.domains must hold 2-3 domain labels (deep tier)` on invalid input. Runs `code-reviewer` domain seats (plus `security (cross-domain)` unless `security === false`), returning findings-only payloads (`domain`, `findings`, `leads`, `notes`; no verdict). A `null` slot is an uncollected domain — declare it in report notes, never as "no findings".

### 4. Single SDD Task Review (`mstar-review-single`)

**File** `@mstar-harness/dsh/workflows/mstar-review-single.js`

**`meta`**
```json
{"name":"mstar-review-single","description":"One read-only SDD task-review seat (code-reviewer Mode A, fresh context, no durable teammate seat), returning the complete canonical task-review report.","whenToUse":"dsh host: a mandatory SDD task review that must not consume a durable teammate seat.","phases":[{"title":"task-review","detail":"One fresh-context Mode A task reviewer."}]}
```

- **Required `args` (non-empty strings):** `planId`, `taskId`, `reviewCwd`, `branch`, `briefPath`, `implementerReport`, `diffFile`, `diffBase`, `diffHead`, `globalConstraints`. Optional: `reviewerFocus` (string).
- **Guards & behavior:** Throws `mstar-review-single missing args: ...` on missing/empty required strings. Runs 1 fresh `code-reviewer` seat (`task-review-1`), throws if the seat returns `null`, and returns `{ task, seat }` containing `specCompliance`, `taskQuality`, and `reportMarkdown` (Mode A canonical report for the caller to persist).
