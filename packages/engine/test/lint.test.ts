/**
 * Engine lint module — simplify:/temporary markers, SDD TDD triple, plan
 * quality bar, skill frontmatter contract, STRATEGY required sections.
 *
 * Spec sources (each test cites the skill/reference section it enforces;
 * roadmap §8.5 C2 — engine unit tests cite the source section as spec):
 * - simplify:/temporary markers: `mstar-coding-behavior` SKILL.md § Decision
 * Rules: a deliberate shortcut with a known
 * ceiling is marked with a `simplify:` comment naming the ceiling and the
 * upgrade path; a workaround is labeled `simplify:` / `temporary` and the
 * removal path is recorded in the plan/status artifact before the task is
 * claimed complete.
 * - SDD verification evidence: `mstar-sdd/references/file-handoffs.md`
 * § Verification evidence — completion and fix reports retain the affected
 * test file(s), command and actual output, or applicable scoped-check evidence.
 * - Plan quality bar: `mstar-artifacts/references/plan-quality-bar.md`
 * § Quality checklist + `templates/plan.main.md` self-review
 * ("Placeholder scan: no TBD").
 * - Skill frontmatter contract: `mstar-skill-authoring` SKILL.md § Frontmatter
 * Contract — `name` stable lowercase-hyphen; `description` is the trigger
 * contract (not a workflow summary), third person.
 * - STRATEGY.md structure: `mstar-knowledge/references/strategy-document.md`
 * § Shape — six required sections (Vision, What we build, What we don't
 * build, Guiding Principles, Technology Direction, Decision Log).
 * - Ephemeral citations: knowledge `conventions/skill-content-porting-discipline.md`
 * §3 ("No ephemeral citations in durable skill text") + session evaluation
 * 2026-08-16 discrimination contract — placeholder artifact refs
 * (`task-N-*`, `<plan-id>`, `{SDD_DIR}`, `.mstar/sdd/<plan-id>/`) pass;
 * concrete instances (`task-2-report`, `task-1.diff`,
 * `.mstar/sdd/20260815-x/`) are flagged.
 * - Provenance citations: repo AGENTS.md "Git and local artifacts" — tracked
 * code and docs must not disclose provenance with real plan/iteration ids or
 * dated local-harness deeplinks; example slugs, version tokens, placeholder
 * shapes, plain dates and undated layout lines pass.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  assertSddTddTriple,
  findCommentedCode,
  findEphemeralCitations,
  findProvenanceCitations,
  findSimplifyMarkers,
  findTemporaryMarkers,
  findUnclassifiedComments,
  findUntrackedTodos,
  lintAdrTree,
  lintSkillFrontmatter,
  parseFrontmatter,
  lintSpecsDoc,
  lintSpecsTree,
  lintStrategySections,
  planEvidenceBaselines,
  planQualityBar,
  sourceDialect,
} from "../src/domains/lint/lint.js";
import { DocumentFrontmatterError } from "../src/kernel/document-frontmatter.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

/**
 * Locate the read-only skill corpus: `MSTAR_CONTROL_SKILLS` env override →
 * this checkout's own `skills/`. Returns `null` when no corpus is available
 * so the corpus regression test skips instead of failing on machines
 * without the harness checkout (same pattern as roles.test.ts).
 */
function resolveCorpusRoot(): string | null {
  const fromEnv = process.env.MSTAR_CONTROL_SKILLS;
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  let dir = import.meta.dir;
  for (;;) {
    const candidate = join(dir, "skills");
    if (existsSync(join(candidate, "mstar-roles", "SKILL.md"))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const CORPUS = resolveCorpusRoot();

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Marker samples — comment forms (`//`, `/* * /`, `#`) naming ceilings and
 * upgrade paths, plus a prose line that must NOT be reported. */
const SIMPLIFY_FIXTURE = `
// simplify: global lock on cache misses. Replace with per-key lock if throughput matters.
export const cache = new Map();

/*
 * simplify: O(n^2) dedupe scan. Upgrade path: index by id first.
 */
export function dedupe(xs: string[]) { ... }

# simplify: single-threaded runner; move to worker pool when >10 jobs.

const tmp = 1; // simplify: hardcoded 10s timeout; make it configurable when real users appear.

This paragraph says we simplify: the interface — not a marker (no comment prefix).
`;

const SIMPLIFY_UPPERCASE = `
// SIMPLIFY: global lock on cache misses. Replace with per-key lock if throughput matters.
`;

/** Temporary markers: one with a status.json removal path, one with a dated
 * plan reference, one WITHOUT any removal path, and a prose line that must
 * not be flagged. */
const TEMPORARY_FIXTURE = `
// temporary: fallback mirror while the primary is down. Removal tracked in status.json (R12).
export const mirror = ...;

// TEMPORARY — offline path; plan 20991231-example-plan removes this.
const offline = true;

// temporary: hot-path cache while cold starts hurt.
const fast = true;

The deployment is a temporary measure until the rollout completes.
`;

const TEMPORARY_PLAN_PATH = `
// temporary: offline fallback. See plans/20991231-example.md for removal.
`;

const TEMPORARY_REMOVAL_PATH_LABEL = `
// temporary: fast path. removal path: status.json residual R7.
`;

/** Concrete ephemeral citations — every line must be flagged: concrete task
 * artifacts (report / dot-diff / fix-report) and a concrete sdd-deeplink. */
const EPHEMERAL_CONCRETE = `- write report to task-2-report.md
- review diff at task-1.diff
- fix report at task-3-fix-report.md
- deeplink .mstar/sdd/20260815-x/
`;

/** Placeholder-shaped references that must NOT be flagged (discrimination
 * contract: letter `N`, `<...>`, `{...}` are template forms, not citations). */
const EPHEMERAL_PLACEHOLDERS = `- placeholder brief task-N-brief.md
- placeholder report task-N-report
- template <plan-id>
- report path {SDD_DIR}/task-N-report.md
- deeplink .mstar/sdd/<plan-id>/review/
- deeplink .mstar/sdd/{SDD_DIR}/
`;

/** Real corpus line — `skills/mstar-sdd/references/file-handoffs.md` line 26
 * ("Implementer writes full report to `task-N-report.md`."). The mstar-sdd
 * SKILL.md itself carries no `task-N-*` literal, so the corpus regression
 * uses the same skill's reference file. Placeholder `N` → must pass. */
const EPHEMERAL_REAL_CORPUS = `Implementer writes full report to \`task-N-report.md\`. Return to PM only:
`;

/** Real corpus regression — `skills/mstar-artifacts/references/
 * plan-files-and-reports.md` line 80: a global path-allowlist glob
 * (`.mstar/sdd/**`) is a pattern, not a concrete deeplink → must pass. */
const EPHEMERAL_REAL_GLOB = `全局 agent 提示词应允许 \`.mstar/sdd/**\`、\`.agents/sdd/**\` 及 worktree 下对应路径。
`;

/** One line carrying both citation kinds — source order must be preserved. */
const EPHEMERAL_MULTI = `both on one line: .mstar/sdd/20260815-x/ contains task-3-report.md
`;

/** Provenance hits — sanitized isomorphic samples (synthetic dated slugs in
 * real shapes, never real artifact ids): a standalone plan id, an
 * `iter-`-prefixed iteration token, and dated deeplinks under both harness
 * roots. Every line must be flagged exactly once. */
const PROVENANCE_HITS = `removal tracked in plan 20991231-sample-plan
gate notes for iter-20990101-sample-iteration
deeplink .mstar/plans/20991231-sample-plan/tasks.md
mirror layout .agents/plans/20990102-sample-agent/report.md
`;

/** Zero-false-positive fixture — every excluded shape from the finder's
 * discrimination contract: synthetic example slugs, `.digits` version
 * tokens, placeholder forms, plain dates, generic layout lines without a
 * dated instance segment, and sdd deeplinks (owned by the ephemeral check). */
const PROVENANCE_FALSE_POSITIVES = `removal tracked in plan 20991231-example-plan
see 20260717-example for the template form
version token 20260908-v3.9.0 stays out
placeholder shapes: task-N-plan, <plan-id>, {plan-id}
plain dates 2026-08-16 and 20260816 are not id tokens
layout lines: .mstar/plans/, .mstar/status.json, .mstar/knowledge/<category>/
sdd surface: .mstar/sdd/20991231-sample-plan/task-1-report.md
sdd mirror: .agents/sdd/20991231-sample-plan/
`;

/** Complete TDD triple per mstar-sdd/references/file-handoffs.md:
 * covering test file(s) + command run + output. */
const TRIPLE_COMPLETE = `
## Task 1 report
Implemented the linter module.

Covering test file(s): packages/engine/test/lint.test.ts
Command run: \`bun test packages/engine/test/lint.test.ts\`
Output:
\`\`\`
 12 pass
 0 fail
\`\`\`
`;

/** Prose that mentions running tests and output but carries no evidence shape. */
const TRIPLE_PROSE_ONLY = `
## Task 1 report
Implemented the linter module. I ran the tests and the output looked good.
`;

/** Plan with placeholder tokens: TBD, TODO, TBA, prose ellipsis. */
const PLAN_WITH_PLACEHOLDERS = `# Sample plan
- [ ] Task 1: figure out TBD details
- [ ] Task 2: TODO list
The API version is TBA.
Files: a.ts, b.ts, ...
`;

const PLAN_CLEAN = `# Sample plan
- [ ] Task 1: implement findSimplifyMarkers
- [ ] Task 2: run \`bun test packages/engine/test/lint.test.ts\` — expect PASS
- [ ] Task 3: commit
`;

/** Ellipsis inside a fenced code block and an inline code span is a
 * legitimate file-list / example form — must NOT be flagged. */
const PLAN_ELLIPSIS_IN_CODE = `# Plan
\`\`\`
src/{core,path,status,...}.ts
\`\`\`
Inline: \`...\` stays exempt.
`;

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A complete admitted plan body: one `## Goal
 * Contract` with the six parts, one enumerated goal item, and the six-column criterion row tracing it. Every
 * admitted-plan fixture below carries it, so the cases stay about the check under test. */
const GOAL_CONTRACT_COMPLETE = `## Goal Contract

### Goal

Keep the plan's confirmed intent binding at admission.

### Target users

Owners who confirm a contract, plan authors and the registration producers.

### Expected behavior change

An incomplete, unconfirmed or stale contract refuses admission.

### Non-goals

Trace fields, prototype evidence and review scoring.

### Success signals

- G1: admission refuses a missing part and a stale revision.

### Assumptions

The frontmatter reader stays the admission seam.

## Acceptance Criteria

| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |
|---|---|---|---|---|---|
| AC-1 | r1 | G1 | contract-integration | N/A | Contract and trace refusals name the affected part or criterion. |
`;

const GOAL_CONTRACT_DECLARATIONS = [
  "goal_contract_revision: r1",
  "goal_contract_confirmed_revision: r1",
  "goal_contract_confirmation: owner-confirmed",
  "goal_contract_confirmed_at: 2026-12-11",
].join("\n");

/** Valid plan-schema frontmatter fence plus an admitted Goal Contract —
 * rendered by the one shared fixture renderer, and prepended to inputs whose
 * assertions expect zero violations or violation-only shape so the schema check
 * does not add `lint.plan.frontmatter.absent` to their result. Each case's own
 * contract section and declaration set replace the renderer's defaults.
 * see docs/knowledge/conventions/plan-frontmatter-declarations.md
 */
const VALID_PLAN_FENCE = planFrontMatter("20991231-example-plan", GOAL_CONTRACT_COMPLETE, { execution: "inline", goal_contract: "" })
  .replace(/^goal_contract_.*$\n?/gm, "")
  .replace("status: InProgress", `status: InProgress\n${GOAL_CONTRACT_DECLARATIONS}`);

const PLAN_PLACEHOLDER_MIXED_CASE = `# Plan
- [ ] tbd lower-case
- [ ] tOdo mixed case
`;

/** Contract-compliant frontmatter (mstar-skill-authoring § Frontmatter
 * Contract good example). */
const FRONTMATTER_GOOD = `---
name: example-skill
description: Use when a non-trivial task has a spec or requirements and needs a written implementation plan before code changes.
---`;

const FRONTMATTER_NO_BLOCK = `# Skill Title
Some body without frontmatter.
`;

const FRONTMATTER_NO_NAME = `---
description: Use when building X.
---`;

const FRONTMATTER_BAD_NAME = `---
name: Example_Skill
description: Use when building X.
---`;

const FRONTMATTER_NO_DESCRIPTION = `---
name: example-skill
---`;

const FRONTMATTER_SECOND_PERSON = `---
name: example-skill
description: Use when you need to write a plan before making code changes.
---`;

/** Quoted user utterances are exempt from the pronoun check (regression for
 * the real mstar-audit description, which quotes "what should I improve"). */
const FRONTMATTER_QUOTED_SPEECH = `---
name: mstar-audit
description: Use when the user says 'what should I improve' or asks "should we fix this now".
---`;

/** Workflow-summary description — the mstar-skill-authoring bad example. */
const FRONTMATTER_WORKFLOW_SUMMARY = `---
name: example-skill
description: Explains how to write plans with steps, tests, commits, and review gates.
---`;

/** Paragraph-length description — exceeds the documented 120-word threshold
 * (corpus max 114 words, mstar-design-md, measured 2026-08-08). */
const FRONTMATTER_LONG_DESCRIPTION = `---
name: example-skill
description: ${Array.from({ length: 121 }, (_, i) => `word${i}`).join(" ")}
---`;

/** Real corpus regression — current skill frontmatter must pass the lints
 * (no false-positive storms on the 20-skill corpus, 2026-08-08). */
const FRONTMATTER_REAL_ZH_DESCRIPTION = `---
name: real-zh-description-sample
description: Morning Star 全局战略方向 —— 创建并维护 \`STRATEGY.md\`（项目级战略文档），作为 brainstorm/plan 的上游锚点。定义产品愿景、技术方向、不做事项、决策原则。触发：项目初始化、方向性决策变更、或 PM 要求战略对齐时。
---`;

const FRONTMATTER_REAL_DESIGN_MD = `---
name: mstar-design-md
description: DESIGN.md design system specification for Morning Star projects. Create, audit, and maintain project-level design tokens (Colors, Typography, Spacing, Elevation, Motion, Shapes, Components, Voice & Content) using Vercel Geist as reference template. Three-level completeness checklist (MVP/Standard/Production) with built-in upgrade placeholders. Supports light/dark dual-theme via DESIGN.md + DESIGN.dark.md sharing same token names with different values. Prepare 阶段由 @architect 主责创建，@product-manager 提供设计需求；@frontend-dev / @fullstack-dev 实现 UI 时消费；@qc-specialist / @qa-engineer 审查 UI 对齐 DESIGN.md。Read when PM assigns DESIGN.md creation in Prepare, initiating a new UI project, @architect defining a design system, implementing styled components, adding dark theme, or user mentions "DESIGN.md" / "design tokens" / "design system".
---`;

const FRONTMATTER_US_ACRONYM = `---
name: example-skill
description: Use when auditing US-based repositories.
---`;

const FRONTMATTER_IO = `---
name: example-skill
description: Use when handling I/O errors in file readers.
---`;

/** STRATEGY.md with all six required sections (mstar-knowledge/references/
 * strategy-document.md § Shape). */
const STRATEGY_COMPLETE = `# Strategy
## Vision
Become the default harness.
## What we build
Deterministic tooling for agents.
## What we don't build
UIs.
## Guiding Principles
- Simple over clever.
## Technology Direction
TypeScript, bun.
## Decision Log
- 2026-08: chose the engine split.
`;

const STRATEGY_MISSING = `# Strategy
## Vision
Become the default harness.
## Guiding Principles
- Simple over clever.
## Decision Log
- 2026-08: chose the engine split.
`;

const STRATEGY_MIXED_CASE = `# Strategy
## VISION
Become the default harness.
### WHAT WE BUILD
Deterministic tooling.
## What We Don't Build
UIs.
## GUIDING PRINCIPLES
- Simple.
## Technology Direction
TypeScript.
## DECISION LOG
- 2026-08: engine split.
`;

const STRATEGY_WITH_OPTIONALS = `${STRATEGY_COMPLETE}
## Current Focus
Slice 4.
`;

// ---------------------------------------------------------------------------
// findSimplifyMarkers — mstar-coding-behavior § Decision Rules
// ---------------------------------------------------------------------------

describe("findSimplifyMarkers", () => {
  test("reports comment markers (//, block, #) with 1-based line numbers and full text", () => {
    const markers = findSimplifyMarkers(SIMPLIFY_FIXTURE);
    expect(markers.map((m) => m.line)).toEqual([2, 6, 10, 12]);
    expect(markers[0].text).toContain("global lock on cache misses");
    expect(markers[1].text).toContain("O(n^2) dedupe scan");
    expect(markers[2].text).toContain("single-threaded runner");
    expect(markers[3].text).toContain("hardcoded 10s timeout");
  });

  test("detects inline trailing markers after code (const x = 1; // simplify: …)", () => {
    const markers = findSimplifyMarkers("const tmp = 1; // simplify: hardcoded timeout; make configurable later.");
    expect(markers).toHaveLength(1);
    expect(markers[0].line).toBe(1);
  });

  test("keeps a same-line bound on a trailing marker for every introducer form", () => {
    const cases = [
      "const x = 1; // simplify: naive scan; upgrade: index the map\n",
      "x = 1  # simplify: naive scan; upgrade: index the map\n",
      "SELECT 1 -- simplify: naive scan; upgrade: index the map\n",
      "x = 1; /* simplify: naive scan; upgrade: index the map */\n",
    ];
    for (const text of cases) {
      const markers = findSimplifyMarkers(text);
      expect(markers).toHaveLength(1);
      expect(markers[0]!.bound ?? "").toContain("upgrade: index the map");
    }
  });

  test("a statement terminator opens no marker in either dialect", () => {
    // why: a C-family `;` ends a statement, so nothing after it is comment content,
    // the line-leading form included.
    expect(findSimplifyMarkers("(define x 1) ; simplify: naive scan\n")).toEqual([]);
    expect(findSimplifyMarkers("let a = 1 ; simplify: naive scan\n")).toEqual([]);
    expect(findSimplifyMarkers("; simplify: naive scan\n")).toEqual([]);
    // why: the non-C dialect reads the same bytes as a Lisp/INI comment.
    expect(findSimplifyMarkers("; simplify: naive scan\n", "hash")).toHaveLength(1);
    // why: the same-line bound survives on the introducer forms that do open a comment.
    const semi = findSimplifyMarkers("; simplify: naive scan; upgrade: index the map\n", "hash");
    expect(semi[0]?.bound ?? "").toContain("upgrade: index the map");
  });

  test("a trailing marker whose line states no bound keeps none (the exit-1 case)", () => {
    const markers = findSimplifyMarkers("x = 1  # simplify: naive scan\n");
    expect(markers).toHaveLength(1);
    expect(markers[0]!.bound).toBeNull();
  });

  test("matches SIMPLIFY: case-insensitively", () => {
    const markers = findSimplifyMarkers(SIMPLIFY_UPPERCASE);
    expect(markers).toHaveLength(1);
    expect(markers[0].line).toBe(2);
  });

  test("ignores prose containing simplify: outside comments (false-positive guard)", () => {
    const markers = findSimplifyMarkers(SIMPLIFY_FIXTURE);
    expect(markers.some((m) => m.text.includes("This paragraph says"))).toBe(false);
  });

  test("returns [] for empty input", () => {
    expect(findSimplifyMarkers("")).toEqual([]);
  });

  test("detects a marker opened mid-sentence inside a comment", () => {
    const midSentence = findSimplifyMarkers("// refused. simplify: FIFO chain - one queue.\n");
    expect(midSentence).toHaveLength(1);
    expect(midSentence[0].line).toBe(1);
    const continuation = findSimplifyMarkers(
      "// Serialized request execution: new work after close is refused.\n// simplify: FIFO chain - the store's read transactions are the bottleneck.\n",
    );
    expect(continuation.map((marker) => marker.line)).toEqual([2]);
  });

  test("ignores a quoted or backticked token that names the label", () => {
    expect(findSimplifyMarkers("// A `simplify:` marker records a ceiling.\n")).toEqual([]);
    expect(findSimplifyMarkers('// the "simplify:" label is defined in comments.md\n')).toEqual([]);
  });

  test("ignores marker text inside a string literal (a fixture asserting this check)", () => {
    expect(findSimplifyMarkers('const s = "// simplify: naive scan";\n')).toEqual([]);
    expect(findSimplifyMarkers("const t = `\n// simplify: naive scan\n`;\n")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// findTemporaryMarkers — mstar-coding-behavior § Decision Rules
// ("record the removal path in the plan/status artifact")
// ---------------------------------------------------------------------------

describe("findTemporaryMarkers", () => {
  test("flags temporary markers lacking a removal path as lint.temporary.no-removal-path", () => {
    const result = findTemporaryMarkers(TEMPORARY_FIXTURE);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].code).toBe("lint.temporary.no-removal-path");
    expect(result.violations[0].message).toContain("line 8");
    expect(result.markers).toHaveLength(3);
    expect(result.markers[2].removalPath).toBeNull();
  });

  test("accepts status.json as the removal path", () => {
    const result = findTemporaryMarkers(TEMPORARY_FIXTURE);
    expect(result.markers[0].removalPath).toBe("status.json");
    expect(result.violations.some((v) => v.code === "lint.temporary.no-removal-path")).toBe(true); // only the path-less one
  });

  test("accepts dated plan references and plan paths as removal paths", () => {
    const result = findTemporaryMarkers(TEMPORARY_FIXTURE);
    expect(result.markers[1].removalPath).toBe("plan 20991231-example-plan");

    const byPath = findTemporaryMarkers(TEMPORARY_PLAN_PATH);
    expect(byPath.ok).toBe(true);
    expect(byPath.markers[0].removalPath).toBe("plans/20991231-example.md");
  });

  test("accepts an explicit 'removal path:' label", () => {
    const result = findTemporaryMarkers(TEMPORARY_REMOVAL_PATH_LABEL);
    expect(result.ok).toBe(true);
    expect(result.markers[0].removalPath).toContain("status.json");
  });

  test("matches TEMPORARY case-insensitively and ignores prose uses outside comments", () => {
    const result = findTemporaryMarkers(TEMPORARY_FIXTURE);
    expect(result.markers.some((m) => m.text.includes("The deployment"))).toBe(false);
    expect(result.markers[1].text).toContain("TEMPORARY");
  });

  test("regex quantifiers are not markers (regression: `\\s*temporary` in code)", () => {
    // The `*` before "temporary" here is a quantifier, not a block-comment
    // continuation — a bare `*` introducer would false-positive on it.
    const result = findTemporaryMarkers('const re = /\\s*temporary\\b/;');
    expect(result.ok).toBe(true);
    expect(result.markers).toEqual([]);
  });

  test("ignores marker text inside a string literal (a fixture asserting this check)", () => {
    expect(findTemporaryMarkers("const t = `\n// temporary: hack\n`;\n").markers).toEqual([]);
    expect(findTemporaryMarkers('writeFileSync(file, "// temporary: hack\\n");\n').markers).toEqual([]);
  });

  test("requires the label shape: the ordinary adjective is not a marker", () => {
    const result = findTemporaryMarkers(
      "/**\n * Writes a temporary file beside the ledger.\n * The TEMPORARY table is dropped after the read.\n * temporary harness roots keep each case isolated.\n */\n",
    );
    expect(result.markers).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("accepts the colon and spaced-dash label forms", () => {
    expect(findTemporaryMarkers("// temporary: hack\n").markers).toHaveLength(1);
    expect(findTemporaryMarkers("// TEMPORARY \u2014 offline path\n").markers).toHaveLength(1);
    expect(findTemporaryMarkers("// temporary - offline path\n").markers).toHaveLength(1);
  });

  test("a statement terminator never opens a trailing temporary marker", () => {
    expect(findTemporaryMarkers("let a = 1 ; temporary: hack\n").markers).toEqual([]);
    // why: these are the forms that do open a comment in the C-family dialect.
    for (const text of [
      "x = 1  # temporary: hack\n",
      "SELECT 1 -- temporary: hack\n",
      "// temporary: hack\n",
    ]) {
      expect(findTemporaryMarkers(text).markers).toHaveLength(1);
    }
    // why: `;` opens a comment only where the dialect reads it as an introducer.
    expect(findTemporaryMarkers("; temporary: hack\n").markers).toEqual([]);
    expect(findTemporaryMarkers("; temporary: hack\n", "hash").markers).toHaveLength(1);
  });

  test("a stray residual word is not a removal path", () => {
    const result = findTemporaryMarkers("// temporary: hack. some residual note\n");
    expect(result.markers[0].removalPath).toBeNull();
    expect(findTemporaryMarkers("// temporary: hack; removal tracked in status.json\n").markers[0].removalPath).toBe(
      "status.json",
    );
  });
});

// ---------------------------------------------------------------------------
// findCommentedCode — skills/mstar-coding-behavior/references/comments.md
// § MUST NOT ("commented-out code: the file's history is the archive")
// ---------------------------------------------------------------------------

describe("findCommentedCode", () => {
  test("reports a complete statement on a comment line", () => {
    const findings = findCommentedCode("const y = 2;\n// const x = 1;\n");
    expect(findings).toHaveLength(1);
    expect(findings[0].line).toBe(2);
    expect(findings[0].text).toContain("const x = 1;");
  });

  test("reports one finding per comment run, at the run's first line", () => {
    const findings = findCommentedCode("// const cache = new Map();\n// cache.set(key, value);\nconst live = 1;\n");
    expect(findings).toHaveLength(1);
    expect(findings[0].line).toBe(1);
  });

  test("does not report a wrapped prose continuation that ends in a terminator", () => {
    const source =
      "// The scanner joins every comment line in the run and\n// parses the result as one program;\nconst live = 1;\n";
    expect(findCommentedCode(source)).toEqual([]);
  });

  test("does not report a section heading such as `// Vocabulary (contract §3)`", () => {
    expect(findCommentedCode("// Vocabulary (contract \u00a73)\nconst live = 1;\n")).toEqual([]);
  });

  test("does not report a label-only comment (`// TODO: later` is a TODO, not code)", () => {
    expect(findCommentedCode("// TODO: later\nconst live = 1;\n")).toEqual([]);
  });

  test("does not report prose that parses as a labeled statement", () => {
    expect(findCommentedCode("// fallback: cache;\nconst live = 1;\n")).toEqual([]);
    expect(findCommentedCode("// note: retry once;\nconst live = 1;\n")).toEqual([]);
  });

  test("still reports a labeled statement that carries a call", () => {
    expect(findCommentedCode("// retry: doWork();\nconst live = 1;\n")).toHaveLength(1);
  });

  test("does not report a trailing comment after live code", () => {
    expect(findCommentedCode("const x = 1; // const y = 2;\n")).toEqual([]);
  });

  test("ignores triple-slash directives", () => {
    expect(findCommentedCode("/// <reference path=\"./types.d.ts\" />\nconst live = 1;\n")).toEqual([]);
  });

  test("does not report commented-out code inside a string or template literal", () => {
    expect(findCommentedCode("const t = `\n// const x = 1;\n`;\n")).toEqual([]);
    expect(findCommentedCode('const t = "// const x = 1;";\n')).toEqual([]);
  });

  test("returns [] for empty input", () => {
    expect(findCommentedCode("")).toEqual([]);
  });

  test("a hash-dialect file is out of scope, not silently missed", () => {
    // see skills/mstar-coding-behavior/references/comments.md § Checkable vs judgement — C-family comment runs only.
    const cStyledInShell = "#!/bin/sh\n// const x = 1;\necho hi\n";
    expect(findCommentedCode(cStyledInShell)).toHaveLength(1);
    expect(findCommentedCode(cStyledInShell, "hash")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// findUntrackedTodos — comments.md § MUST NOT ("an ownerless TODO: no name,
// issue reference or removal path means nobody removes it")
// ---------------------------------------------------------------------------

describe("findUntrackedTodos", () => {
  test("reports a TODO comment with no tracking reference", () => {
    const findings = findUntrackedTodos("// TODO: later\nconst x = 1;\n");
    expect(findings).toHaveLength(1);
    expect(findings[0].line).toBe(1);
    expect(findings[0].marker).toBe("TODO");
    expect(findings[0].text).toContain("later");
  });

  test("reports FIXME the same way", () => {
    expect(findUntrackedTodos("// FIXME: reset the cache\n").map((finding) => finding.marker)).toEqual(["FIXME"]);
  });

  test("accepts an issue reference in any of the supported forms", () => {
    expect(findUntrackedTodos("// TODO(#123): later\n")).toEqual([]);
    expect(findUntrackedTodos("// TODO: later - tracked in #123\n")).toEqual([]);
    expect(findUntrackedTodos("// TODO(MSTAR-77): later\n")).toEqual([]);
  });

  test("accepts a removal path from the temporary-marker vocabulary", () => {
    expect(findUntrackedTodos("// TODO: drop the shim - removal tracked in status.json\n")).toEqual([]);
  });

  test("a technical standard or encoding name is not a tracking reference", () => {
    expect(findUntrackedTodos("// TODO: handle UTF-8 names\n")).toHaveLength(1);
    expect(findUntrackedTodos("// TODO: SHA-256 the digest\n")).toHaveLength(1);
    expect(findUntrackedTodos("// TODO: ISO-8601 dates\n")).toHaveLength(1);
    expect(findUntrackedTodos("// FIXME: HTTP-2 upgrade\n")).toHaveLength(1);
  });

  test("ignores lowercase prose and marker text outside a comment", () => {
    expect(findUntrackedTodos("// the todo list lives in the plan\n")).toEqual([]);
    expect(findUntrackedTodos('const message = "TODO: later";\n')).toEqual([]);
    expect(findUntrackedTodos('expect(find("// TODO: later")).toBe(1);\n')).toEqual([]);
  });

  test("prose that names the marker is not a task", () => {
    expect(findUntrackedTodos("// The untracked-TODO and commented-out-code findings stay advisory.\n")).toEqual([]);
    expect(findUntrackedTodos("// a label (`TODO: later`) or a bare word is not code\n")).toEqual([]);
    expect(findUntrackedTodos("// findUntrackedTodos — comments.md § MUST NOT (an ownerless TODO)\n")).toEqual([]);
  });

  test("a code identifier named TODO or FIXME is not a marker", () => {
    expect(findUntrackedTodos("const TODO = 1;\n")).toEqual([]);
    expect(findUntrackedTodos("type FIXME = string;\n")).toEqual([]);
    expect(findUntrackedTodos("const map = new Map<string, TODO>();\n")).toEqual([]);
    expect(findUntrackedTodos("const o = { TODO: 1 };\n")).toEqual([]);
    expect(findUntrackedTodos("x = 1; TODO\n")).toEqual([]);
    expect(findUntrackedTodos("class A { #TODO = 1; }\n")).toEqual([]);
  });

  test("a C statement terminator never opens a trailing comment", () => {
    expect(findUntrackedTodos("class A { #TODO = 1 ; } export function TODO() {}\n")).toEqual([]);
    expect(findUntrackedTodos("const a = f() ; const TODO = 1;\n")).toEqual([]);
    expect(findUntrackedTodos("# TODO: fix\n")).toHaveLength(1);
  });

  test("a marker opens the comment content even after code on the line", () => {
    expect(findUntrackedTodos("class A { #TODO = 1; } // TODO: remove the shim\n")).toHaveLength(1);
    expect(findUntrackedTodos("const x = 1; // TODO: remove the shim\n")).toHaveLength(1);
    expect(findUntrackedTodos("/// TODO: remove the shim\n")).toHaveLength(1);
    expect(findUntrackedTodos("/** TODO: remove the shim */\n")).toHaveLength(1);
    expect(findUntrackedTodos("/* TODO: remove the shim */\n")).toHaveLength(1);
    expect(findUntrackedTodos("/*\n * TODO: remove the shim\n */\n")).toHaveLength(1);
  });

  test("a hash-dialect marker opens its own content", () => {
    expect(findUntrackedTodos("# TODO: fix the retry\n", "hash")).toHaveLength(1);
    expect(findUntrackedTodos("x = 1 # TODO: fix the retry\n", "hash")).toHaveLength(1);
    expect(findUntrackedTodos("# see TODO: not a marker\n", "hash")).toEqual([]);
  });

  test("a named owner satisfies the rule (`TODO(alice):`)", () => {
    expect(findUntrackedTodos("// TODO(alice): rewrite the retry loop\n")).toEqual([]);
    expect(findUntrackedTodos("// FIXME(bob): drop the shim\n")).toEqual([]);
  });

  test("an `@name` owner satisfies the rule (`TODO @alice:`)", () => {
    expect(findUntrackedTodos("// TODO @alice: rewrite the retry loop\n")).toEqual([]);
    expect(findUntrackedTodos("// FIXME @bob: drop the shim\n")).toEqual([]);
  });

  test("a trailing non-C comment opens its own content (`#`, `--`)", () => {
    const cases = [
      "echo hi # TODO: fix the retry\n",
      "key: v # FIXME: drop the shim\n",
      "select 1; -- TODO: reindex\n",
      "x = 1 # TODO: fix the retry\n",
    ];
    for (const text of cases) {
      expect(findUntrackedTodos(text)).toHaveLength(1);
    }
  });

  test("a filler word in the parens is not an owner (`TODO(later)` and friends)", () => {
    for (const word of ["later", "see", "note", "none", "fix", "todo", "tbd", "soon"]) {
      expect(findUntrackedTodos(`// TODO(${word}): rewrite the retry loop\n`)).toHaveLength(1);
      expect(findUntrackedTodos(`// FIXME(${word}): rewrite the retry loop\n`)).toHaveLength(1);
    }
  });

  test("a marker that follows prose on its comment line is not a task", () => {
    expect(findUntrackedTodos("# see TODO: fix the retry\n")).toEqual([]);
    expect(findUntrackedTodos("; note: TODO: rewrite the retry loop\n")).toEqual([]);
    expect(findUntrackedTodos("-- see TODO: reindex after the migration\n")).toEqual([]);
    expect(findUntrackedTodos("# TODO: reindex after the migration\n")).toHaveLength(1);
  });

  test("every parenthesised marker on the line is inspected for an owner", () => {
    expect(findUntrackedTodos("// TODO(later) then TODO(alice): rewrite the retry loop\n")).toEqual([]);
    expect(findUntrackedTodos("// TODO(later) then TODO(soon): rewrite the retry loop\n")).toHaveLength(1);
  });
});

// see skills/mstar-coding-behavior/references/comments.md § MUST — a comment
// needs a resolvable shape; the documentation block is its one carve-out.

describe("findUnclassifiedComments", () => {
  test("reports a comment that restates the code", () => {
    const findings = findUnclassifiedComments("// returns the value\nconst x = f();\n");
    expect(findings).toHaveLength(1);
    expect(findings[0].line).toBe(1);
    expect(findings[0].text).toBe("// returns the value");
  });

  test("a declared prefix is not a shape", () => {
    for (const prefix of ["why", "invariant", "safety", "note"]) {
      expect(findUnclassifiedComments(`// ${prefix}: the upstream returns 200 on 429\n`)).toHaveLength(1);
    }
  });

  test("accepts a machine-resolvable contract pointer", () => {
    expect(findUnclassifiedComments("// see docs/adr/0007\n")).toEqual([]);
    expect(findUnclassifiedComments("// see https://example.com/archive\n")).toEqual([]);
    expect(findUnclassifiedComments("// docs/lock.md owns the lock\n")).toEqual([]);
    expect(findUnclassifiedComments("// skills/mstar-coding-behavior/references/comments.md\n")).toEqual([]);
    expect(findUnclassifiedComments("// packages/engine/src/lint.ts\n")).toEqual([]);
    expect(findUnclassifiedComments("// scripts/comment-gate-select.sh\n")).toEqual([]);
  });

  test("the hash-gate and reachability markers are shapes only under their owner's roots", () => {
    const engine = "packages/engine/src/x.ts";
    const commands = "packages/commands/src/x.ts";
    const cli = "packages/cli/src/x.ts";
    expect(findUnclassifiedComments("// hash-gate: authorized \u2014 a staged digest proves the reviewed rows\n", "c", engine)).toEqual([]);
    expect(findUnclassifiedComments("// hash-gate: authorized - a staged digest proves the reviewed rows\n", "c", engine)).toHaveLength(1);
    expect(findUnclassifiedComments("// hash-gate: authorized \u2014   \n", "c", engine)).toHaveLength(1);
    expect(findUnclassifiedComments("// hash-gate: authorized\n", "c", engine)).toHaveLength(1);
    expect(findUnclassifiedComments("// note: hash-gate: authorized \u2014 a mention, not the marker\n", "c", engine)).toHaveLength(1);
    expect(findUnclassifiedComments("/**\n * hash-gate: authorized \u2014 a block form the owner never reads\n */\n", "c", engine)).toHaveLength(1);
    expect(findUnclassifiedComments("// hash-gate: authorized \u2014 outside the hash-gate root\n", "c", commands)).toHaveLength(1);
    expect(findUnclassifiedComments("// reachability: manual \u2014 runtime-selected verbs cover these branches\n", "c", commands)).toEqual([]);
    expect(findUnclassifiedComments("// reachability: manual \u2014\n", "c", commands)).toHaveLength(1);
    expect(findUnclassifiedComments("// reachability: manual \u2014 outside the reachability root\n", "c", cli)).toHaveLength(1);
    expect(findUnclassifiedComments("// hash-gate: authorized \u2014 no path is unanchored\n")).toHaveLength(1);
  });

  test("rejects pointer forms the linter cannot resolve", () => {
    expect(findUnclassifiedComments("// ADR-0007 owns this ordering\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// see ADR-0007\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// see plans/20991231-example.md\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// see #123\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// see issue 5\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// see contract \u00a74\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// tracked in #123\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// issue 123 records the tradeoff\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// plans/20991231-example.md owns the removal\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// contract \u00a74.2\n")).toHaveLength(1);
  });

  test("accepts a standalone URL as the pointer target", () => {
    expect(findUnclassifiedComments("// https://example.com/wire-format\n")).toEqual([]);
    expect(findUnclassifiedComments("// https://example.com/wire-format fixes the field order\n")).toEqual([]);
  });

  test("requires a target after see, so the verb alone is not a pointer", () => {
    expect(findUnclassifiedComments("// the only way to see a fold is to open it\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// see the pairing this run leaves behind\n")).toHaveLength(1);
  });

  test("carries the span of a block comment", () => {
    expect(findUnclassifiedComments("/*\n * returns the value\n */\nconst a = 1;\n")[0]).toMatchObject({ line: 1, endLine: 3 });
  });

  test("accepts every marker label", () => {
    expect(findUnclassifiedComments("// simplify: x; upgrade: y\n")).toEqual([]);
    expect(findUnclassifiedComments("// temporary: shim - removal tracked in status.json\n")).toEqual([]);
    expect(findUnclassifiedComments("// shortcut: one queue; upgrade: split per route\n")).toEqual([]);
  });

  test("accepts the generated marker", () => {
    expect(findUnclassifiedComments("// @generated by scripts/build.ts\n")).toEqual([]);
  });

  test("accepts a tracked TODO and reports the ownerless one", () => {
    expect(findUnclassifiedComments("// TODO(#123): drop the shim\n")).toEqual([]);
    expect(findUnclassifiedComments("// TODO(alice): drop the shim\n")).toEqual([]);
    expect(findUnclassifiedComments("// TODO: later\n")).toHaveLength(1);
  });

  test("a tracked TODO mid-sentence is prose, not a shape", () => {
    expect(findUnclassifiedComments("// Discuss TODO(alice) as the label spelling.\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// the word TODO(alice) is not a task here\n")).toHaveLength(1);
  });

  test("matches the shapes in every comment form", () => {
    expect(findUnclassifiedComments("/* returns the value */\nconst a = 1;\n")).toHaveLength(1);
    expect(findUnclassifiedComments("/* see docs/lock.md */\n")).toEqual([]);
    expect(findUnclassifiedComments("# see docs/lock.md\n")).toEqual([]);
    expect(findUnclassifiedComments("; see docs/ini-reader.md\n")).toEqual([]);
    expect(findUnclassifiedComments("-- see docs/migration.md\n")).toEqual([]);
  });

  test("an adjacent run of line comments is one unit, like a block", () => {
    const wrapped = "// returns the value\n// and does it again\nconst a = 1;\n";
    const findings = findUnclassifiedComments(wrapped);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ line: 1, endLine: 2 });
    expect(findUnclassifiedComments("// returns the value\n// see docs/lock.md\nconst a = 1;\n")).toEqual([]);
    expect(findUnclassifiedComments("// returns the value\n\n// and again\nconst a = 1;\n")).toHaveLength(2);
  });

  test("a trailing comment on the next line does not join the run above it", () => {
    const findings = findUnclassifiedComments('// returns the value\nconst d = load("docs/spec.md"); // and again\n');
    expect(findings.map(({ line, endLine }) => [line, endLine])).toEqual([[1, 1], [2, 2]]);
    expect(findings[0]?.text).toBe("// returns the value");
  });

  test("reads a block comment's shapes past the continuation stars", () => {
    const block = "/*\n * returns the value\n */\nconst a = 1;\n";
    expect(findUnclassifiedComments(block)).toHaveLength(1);
    const classified = "/*\n * see docs/lock.md\n */\nconst a = 1;\n";
    expect(findUnclassifiedComments(classified)).toEqual([]);
  });

  test("exempts a documentation block whose next line exports", () => {
    expect(findUnclassifiedComments("/** Public API doc. */\nexport function f() {}\n")).toEqual([]);
    expect(findUnclassifiedComments("/**\n * Public API doc.\n */\nexport const x = 1;\n")).toEqual([]);
    const spaced = "/** Public API doc. */\n\nexport type T = string;\n";
    expect(findUnclassifiedComments(spaced)).toEqual([]);
  });

  test("reports a documentation block whose next line is not an export", () => {
    const findings = findUnclassifiedComments("/** Public API doc. */\nconst x = 1;\n");
    expect(findings).toHaveLength(1);
    expect(findings[0].line).toBe(1);
    expect(findUnclassifiedComments("/** Public API doc. */\nfunction f() {}\n")).toHaveLength(1);
    expect(findUnclassifiedComments("/** Public API doc. */\n// helper below\nexport function f() {}\n")).toHaveLength(2);
  });

  test("a private field and a shebang are code, not comments", () => {
    expect(findUnclassifiedComments("class A { #count = 0; }\n")).toEqual([]);
    expect(findUnclassifiedComments("#!/usr/bin/env bun\nconst a = 1;\n")).toEqual([]);
  });

  test("does not report a `//` inside a string or template literal", () => {
    expect(findUnclassifiedComments('const s = "// returns the value";\n')).toEqual([]);
    expect(findUnclassifiedComments("const t = `\n// returns the value\n`;\n")).toEqual([]);
  });

  test("returns [] for empty input", () => {
    expect(findUnclassifiedComments("")).toEqual([]);
  });
});

describe("findUnclassifiedComments — comment dialect follows the language", () => {
  test("Python floor division is code, not a comment", () => {
    expect(findUnclassifiedComments("return numerator // denominator\n", "hash")).toEqual([]);
    // why: the C default keeps its existing reading, so callers that pass no dialect
    // are unchanged
    expect(findUnclassifiedComments("return numerator // denominator\n")).toHaveLength(1);
  });

  test("a hash comment is one unit, so a URL inside it classifies", () => {
    expect(findUnclassifiedComments("# https://example.com/wire-format\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("# see docs/adr/0007\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("# see docs/wire-format.md\n", "hash")).toEqual([]);
  });

  test("a shebang is an execution directive, not a comment", () => {
    expect(findUnclassifiedComments("#!/usr/bin/env bash\nset -e\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("#!/usr/bin/env python3\nimport sys\n", "hash")).toEqual([]);
    // why: only the first line is a shebang, so a `#` comment below it still
    // faces the gate.
    const findings = findUnclassifiedComments("#!/usr/bin/env bash\n# prints the value\n", "hash");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ line: 2, text: "# prints the value" });
  });

  test("a hash comment that restates the code still fails in a hash language", () => {
    const findings = findUnclassifiedComments("# returns the value\n", "hash");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ line: 1, text: "# returns the value" });
  });

  test("a slash in a shell path opens no comment", () => {
    expect(findUnclassifiedComments("src=/usr/local//bin/run\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("echo ${#SCREENS[@]}\n", "hash")).toEqual([]);
  });

  test("code and literals before a hash keep their own reading", () => {
    expect(findUnclassifiedComments('x = "a # b"\n', "hash")).toEqual([]);
    expect(findUnclassifiedComments("def f():  # returns the value\n", "hash")).toHaveLength(1);
  });

  test("the dialect is derived from the extension", () => {
    for (const file of ["a/b/scan.py", "run.sh", "x.BASH", "lib.zsh", "task.rb"]) {
      expect(sourceDialect(file)).toBe("hash");
    }
    for (const file of ["scan.ts", "scan.tsx", "main.go", "lib.rs", "README.md", "noext"]) {
      expect(sourceDialect(file)).toBe("c");
    }
  });
});

describe("findSimplifyMarkers completeness", () => {
  test("the shortcut label carries a bound exactly like simplify", () => {
    const unbounded = findSimplifyMarkers("// shortcut: one queue\n");
    expect(unbounded).toHaveLength(1);
    expect(unbounded[0]).toMatchObject({ line: 1, label: "shortcut", bound: null });
    const bounded = findSimplifyMarkers("// shortcut: one queue; upgrade: split per route\n");
    expect(bounded[0]).toMatchObject({ line: 1, label: "shortcut" });
    expect(bounded[0]!.bound).toContain("upgrade: split per route");
    expect(findSimplifyMarkers("// simplify: naive scan\n")[0]).toMatchObject({ label: "simplify", bound: null });
  });

  test("records a missing bound as null", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan\n");
    expect(markers).toHaveLength(1);
    expect(markers[0].bound).toBeNull();
  });

  test("records the upgrade clause when the marker carries one", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan; upgrade: index the map\n");
    expect(markers[0].bound).toContain("upgrade: index the map");
  });

  test("accepts an upgrade clause on a continuation line of the same comment block", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan\n// upgrade: index the map\n");
    expect(markers[0].bound).toContain("upgrade: index the map");
  });

  test("accepts a removal/tracking reference as the bound", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan\n// removal tracked in status.json\n");
    expect(markers[0].bound).toContain("status.json");
  });

  test("a comment block with neither bound form records null", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan\n// the scan is quadratic\n");
    expect(markers[0].bound).toBeNull();
  });

  test("accepts the #123 tracking reference comments.md lists", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan; removal tracked in #123\n");
    expect(markers[0].bound).toBe("#123");
  });

  test("a bare upgrade word is not the bound clause (only upgrade: is)", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan; upgrade later maybe\n");
    expect(markers[0].bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan; upgrade: index the map\n")[0].bound).toBe(
      "upgrade: index the map",
    );
  });

  test("reads the bound across a shell/YAML comment block (# and ; introducers)", () => {
    for (const introducer of ["#", "--"]) {
      const block = `${introducer} simplify: naive scan\n${introducer} upgrade: index the map\n`;
      expect(findSimplifyMarkers(block)[0].bound).toBe("upgrade: index the map");
    }
    // why: `;` is an introducer in the non-C dialect only.
    const semiBlock = "; simplify: naive scan\n; upgrade: index the map\n";
    expect(findSimplifyMarkers(semiBlock, "hash")[0]?.bound).toBe("upgrade: index the map");
    expect(findSimplifyMarkers(semiBlock)).toEqual([]);
  });

  test("a `--x` decrement line is code, so a bound on it is invisible", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan\n--x; upgrade: index the map\n");
    expect(markers).toHaveLength(1);
    expect(markers[0].bound).toBeNull();
  });

  test("an apostrophe in a comment does not hide the rest of the block", () => {
    const markers = findSimplifyMarkers(
      "# don't retry the batch on a partial write\n# simplify: naive scan\n# upgrade: index the map\n",
    );
    expect(markers).toHaveLength(1);
    expect(markers[0].bound).toBe("upgrade: index the map");
  });

  test("a code line in the block does not satisfy the bound", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan\nconst residual = computeResidual();\n");
    expect(markers[0].bound).toBeNull();
  });

  test("a stray residual word is not a tracking reference", () => {
    expect(findSimplifyMarkers("// simplify: naive scan\n// some residual note\n")[0].bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan; upgrade later\n")[0].bound).toBeNull();
  });

  test("an `upgrade:` clause with no value after the colon states no plan", () => {
    expect(findSimplifyMarkers("// simplify: naive scan; upgrade:\n")[0].bound).toBeNull();
    expect(findSimplifyMarkers("x = 1; // simplify: naive scan upgrade:\n")[0].bound).toBeNull();
  });

  test("an `upgrade:` clause whose value wraps to the next comment line still bounds", () => {
    const markers = findSimplifyMarkers("// simplify: naive scan; upgrade:\n// index the map when the scan shows up\n");
    expect(markers[0].bound).toBe("upgrade: index the map when the scan shows up");
  });

  test("code after a closed block comment is not the marker's bound", () => {
    const markers = findSimplifyMarkers('/* simplify: naive scan */ const p = "plans/y.md";\n');
    expect(markers).toHaveLength(1);
    expect(markers[0].bound).toBeNull();
    expect(findSimplifyMarkers("/* simplify: naive scan; upgrade: index */ const p = 1;\n")[0].bound).toBe(
      "upgrade: index",
    );
  });

  test("a division after a closed string or template still opens the trailing comment", () => {
    for (const literal of ['"4"', "'4'", "`4`"]) {
      const markers = findSimplifyMarkers(`const n = ${literal} / 2 // simplify: naive scan\n`);
      expect(markers).toHaveLength(1);
      expect(markers[0].line).toBe(1);
      expect(markers[0].bound).toBeNull();
    }
  });

  test("a `//` comment whose bound ends in `*/` keeps that text", () => {
    expect(findSimplifyMarkers("x = 1; // simplify: naive scan; upgrade: wrap in /* */\n")[0].bound).toBe(
      "upgrade: wrap in /* */",
    );
    expect(findSimplifyMarkers("x = 1; // simplify: naive scan; upgrade: */\n")[0].bound).toBe("upgrade: */");
  });

  test("a block-comment close is stripped when the comment body carries an introducer character", () => {
    // The `;` after `#12` is comment text, not an opener: the run still
    // belongs to the `/*` block, so its close is delimiter, never the bound.
    const markers = findSimplifyMarkers("doIt(); /* fix #12; simplify: naive scan, upgrade: v2 */\n");
    expect(markers).toHaveLength(1);
    expect(markers[0].bound).toBe("upgrade: v2");
  });

  test("a trailing non-C comment keeps its whole tail past a block-comment close", () => {
    const markers = findSimplifyMarkers(
      "x=1 # simplify: strip /* old */; upgrade: use a parser when nesting is needed\n",
    );
    expect(markers).toHaveLength(1);
    expect(markers[0].bound).toBe("upgrade: use a parser when nesting is needed");
  });
});

// ---------------------------------------------------------------------------
// findEphemeralCitations — knowledge conventions/
// skill-content-porting-discipline.md §3 ("no ephemeral citations in durable
// skill text") + session evaluation 2026-08-16 discrimination contract:
// placeholders pass, concrete instances fail.
// ---------------------------------------------------------------------------

describe("findEphemeralCitations", () => {
  test("flags concrete task artifacts with kind task-artifact and 1-based lines", () => {
    const citations = findEphemeralCitations(EPHEMERAL_CONCRETE);
    expect(citations).toHaveLength(4);
    expect(citations.map((c) => c.line)).toEqual([1, 2, 3, 4]);
    expect(citations.map((c) => c.kind)).toEqual([
      "task-artifact",
      "task-artifact",
      "task-artifact",
      "sdd-deeplink",
    ]);
    expect(citations.map((c) => c.match)).toEqual([
      "task-2-report",
      "task-1.diff",
      "task-3-fix-report",
      ".mstar/sdd/20260815-x",
    ]);
  });

  test("matches multi-digit task numbers and the bare (extension-less) forms", () => {
    const citations = findEphemeralCitations(
      "- task-12-report\n- task-1-brief\n- task-2-diff\n",
    );
    expect(citations.map((c) => c.match)).toEqual([
      "task-12-report",
      "task-1-brief",
      "task-2-diff",
    ]);
  });

  test("does not treat task-N-* / <...> placeholder references as citations", () => {
    expect(findEphemeralCitations(EPHEMERAL_PLACEHOLDERS)).toEqual([]);
  });

  test("word boundary keeps task-2-reporting out of the artifact set", () => {
    expect(findEphemeralCitations("mentions task-2-reporting")).toEqual([]);
  });

  test("flags concrete sdd-deeplinks under both .mstar/sdd/ and .agents/sdd/", () => {
    const citations = findEphemeralCitations(
      "- .agents/sdd/20260815-x/\n- .mstar/sdd/20260816-example/task-3-report.md\n",
    );
    expect(citations).toHaveLength(3);
    expect(citations[0].kind).toBe("sdd-deeplink");
    expect(citations[0].match).toBe(".agents/sdd/20260815-x");
 // concrete first segment → deeplink, plus the concrete task artifact inside
    expect(citations[1]).toEqual({
      line: 2,
      match: ".mstar/sdd/20260816-example",
      kind: "sdd-deeplink",
    });
    expect(citations[2]).toEqual({
      line: 2,
      match: "task-3-report",
      kind: "task-artifact",
    });
  });

  test("passes the real mstar-sdd corpus line (placeholder task-N-report.md)", () => {
    expect(findEphemeralCitations(EPHEMERAL_REAL_CORPUS)).toEqual([]);
  });

  test("passes the real corpus path-allowlist glob (.mstar/sdd/**)", () => {
    expect(findEphemeralCitations(EPHEMERAL_REAL_GLOB)).toEqual([]);
  });

  test("reports all citations on one line in source order", () => {
    const citations = findEphemeralCitations(EPHEMERAL_MULTI);
    expect(citations).toHaveLength(2);
    expect(citations[0].kind).toBe("sdd-deeplink");
    expect(citations[1].kind).toBe("task-artifact");
    expect(citations[0].line).toBe(1);
    expect(citations[1].line).toBe(1);
  });

  test("returns [] for empty input", () => {
    expect(findEphemeralCitations("")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// findProvenanceCitations — repo AGENTS.md provenance rule ("tracked code
// and docs must not depend on local harness artifacts or disclose their
// provenance") + the attribution contract shared with findEphemeralCitations:
// sdd deeplinks are the ephemeral check's exclusive surface.
// ---------------------------------------------------------------------------

describe("findProvenanceCitations", () => {
  test("flags dated plan ids, iteration tokens, and dated harness paths with 1-based lines", () => {
    const citations = findProvenanceCitations(PROVENANCE_HITS);
    expect(citations).toHaveLength(4);
    expect(citations.map((c) => c.kind)).toEqual(["plan-id", "plan-id", "harness-path", "harness-path"]);
    expect(citations.map((c) => c.match)).toEqual([
      "20991231-sample-plan",
      "20990101-sample-iteration",
      ".mstar/plans/20991231-sample-plan/tasks.md",
      ".agents/plans/20990102-sample-agent/report.md",
    ]);
    expect(citations.map((c) => c.line)).toEqual([1, 2, 3, 4]);
  });

  test("reports a dated token once as harness-path inside a path, and standalone occurrences as plan-id", () => {
    const citations = findProvenanceCitations(
      ".mstar/plans/20991231-sample-plan.md ships with 20991231-sample-plan mentioned",
    );
    expect(citations).toEqual([
      { line: 1, match: ".mstar/plans/20991231-sample-plan.md", kind: "harness-path" },
      { line: 1, match: "20991231-sample-plan", kind: "plan-id" },
    ]);
  });

  test("trims trailing sentence punctuation from the reported match (finding kept, match clean)", () => {
    const citations = findProvenanceCitations("tracked in .mstar/plans/20991231-sample-plan/tasks.md.");
    expect(citations).toEqual([
      { line: 1, match: ".mstar/plans/20991231-sample-plan/tasks.md", kind: "harness-path" },
    ]);
  });

  test("keeps sdd deeplinks unreported — the ephemeral check owns that surface", () => {
    expect(findProvenanceCitations("report at .mstar/sdd/20991231-sample-plan/task-1-report.md")).toEqual([]);
    expect(findProvenanceCitations("mirror at .agents/sdd/20991231-sample-plan/")).toEqual([]);
  });

  test("zero false positives on every excluded shape (example slugs, versions, placeholders, dates, layout, sdd)", () => {
    expect(findProvenanceCitations(PROVENANCE_FALSE_POSITIVES)).toEqual([]);
  });

  test("globs and template path tails never carry a dated instance segment", () => {
    expect(findProvenanceCitations("allow `.mstar/sdd/**` and `.agents/sdd/**` globs")).toEqual([]);
    expect(findProvenanceCitations("template .mstar/plans/<plan-id>/tasks.md")).toEqual([]);
  });

  test("returns [] for empty input", () => {
    expect(findProvenanceCitations("")).toEqual([]);
  });

  test.skipIf(CORPUS === null)(
    "real corpus: zero provenance citations across the whole skills corpus",
    () => {
      const corpus = CORPUS as string;
      const stack = [corpus];
      const hits: string[] = [];
      let checked = 0;
      while (stack.length > 0) {
        const dir = stack.pop() as string;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) stack.push(path);
          else if (entry.isFile()) {
            checked++;
            const found = findProvenanceCitations(readFileSync(path, "utf8"));
            if (found.length > 0) hits.push(`${path}: ${found.map((c) => `${c.kind}:${c.match}`).join(", ")}`);
          }
        }
      }
      expect(checked).toBeGreaterThan(100);
      expect(hits).toEqual([]);
    },
  );
});

// ---------------------------------------------------------------------------
// assertSddTddTriple — mstar-sdd/references/file-handoffs.md
// § Verification evidence (declared structure only; execution is PM/QC's)
// ---------------------------------------------------------------------------

describe("assertSddTddTriple", () => {
  const scopedReport = `Verification mode: scoped-check
Changed files: skills/example/SKILL.md
Tests: N/A
Reason: Policy text changed; the affected trigger and scope contract are checked.
Check command: rg -n 'scoped rule' skills/example/SKILL.md
Check result: exit 0; the changed rule and referenced boundary are present.
`;

  test("accepts actual static output without unit-test status tokens", () => {
    for (const output of ["skills/example/SKILL.md:12: scoped rule", "README.md -> README_CN.md", '{"valid":true}']) {
      expect(assertSddTddTriple(scopedReport.replace("exit 0; the changed rule and referenced boundary are present.", output)).ok).toBe(true);
    }
  });

  test("append-only verification rounds validate the active round", () => {
    const report = `## Verification round: initial\n${scopedReport}\n## Verification round: fix 1\n${scopedReport}`;
    expect(assertSddTddTriple(report).ok).toBe(true);
  });

  test("active duplicate declarations remain invalid after a valid historical round", () => {
    const report = `${scopedReport}\n## Verification round: fix 1\nVerification mode: scoped-check\n${scopedReport}`;
    expect(assertSddTddTriple(report).ok).toBe(false);
  });

  test("active round validates only its own declared fields", () => {
    for (const active of [scopedReport.replace("Check command: rg -n 'scoped rule' skills/example/SKILL.md\n", ""), scopedReport.replace("Verification mode: scoped-check\n", "")]) {
      expect(assertSddTddTriple(`${TRIPLE_COMPLETE}\n${scopedReport}\n## Verification round: fix 1\n${active}`).ok).toBe(false);
    }
    expect(assertSddTddTriple(`${scopedReport}\n## Verification round: fix 1\n`).ok).toBe(true);
  });

  test("malformed active round label cannot reuse a completed historical report", () => {
    for (const label of ["", "TBD"]) {
      expect(assertSddTddTriple(`${scopedReport}\n## Verification round: ${label}\n`).ok).toBe(false);
    }
  });

  test("active executable test triple remains valid after historical scoped evidence", () => {
    expect(assertSddTddTriple(`${scopedReport}\n## Verification round: code fix\n${TRIPLE_COMPLETE}`).ok).toBe(true);
  });

  test("accepts scoped-check policy evidence without invented tests", () => {
    expect(assertSddTddTriple(scopedReport)).toEqual({ ok: true, violations: [] });
  });

  for (const field of ["Changed files", "Tests", "Reason", "Check command", "Check result"]) {
    for (const value of ["", "TBD", "..."]) {
      test(`rejects scoped-check ${field} with placeholder ${JSON.stringify(value)}`, () => {
        const report = scopedReport.split("\n").map((line) => line.startsWith(`${field}:`) ? `${field}: ${value}` : line).join("\n");
        expect(assertSddTddTriple(report).ok).toBe(false);
      });
    }
    test(`rejects scoped-check missing ${field}`, () => {
      expect(assertSddTddTriple(scopedReport.split("\n").filter((line) => !line.startsWith(`${field}:`)).join("\n")).ok).toBe(false);
    });
  }

  test("rejects unknown or empty verification modes even with a valid triple", () => {
    for (const mode of ["docs-only", "full", ""]) {
      expect(assertSddTddTriple(`Verification mode: ${mode}\n${TRIPLE_COMPLETE}`).ok).toBe(false);
    }
  });

  test("rejects duplicate modes and duplicate evidence fields", () => {
    expect(assertSddTddTriple(`Verification mode: scoped-check\n${scopedReport}`).ok).toBe(false);
    expect(assertSddTddTriple(`${scopedReport}Reason: another claim\n`).ok).toBe(false);
  });

  test("rejects placeholder scoped-check result and non-N/A tests", () => {
    expect(assertSddTddTriple(scopedReport.replace("exit 0; the changed rule and referenced boundary are present.", "N/A")).ok).toBe(false);
    expect(assertSddTddTriple(scopedReport.replace("Tests: N/A", "Tests: skipped")).ok).toBe(false);
  });

  test("rejects bare N/A test-file claim outside scoped-check", () => {
    expect(assertSddTddTriple("Covering test file(s): N/A\nCommand run: bun test\n12 pass / 0 fail").ok).toBe(false);
  });

  test("accepts a report carrying no mode declaration", () => {
    const result = assertSddTddTriple(TRIPLE_COMPLETE);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("prose without any evidence shape passes — the lint no longer certifies execution", () => {
    expect(assertSddTddTriple(TRIPLE_PROSE_ONLY)).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple("")).toEqual({ ok: true, violations: [] });
  });

  test("rejects a bare Tests: N/A claim outside scoped-check", () => {
    const result = assertSddTddTriple("## Task 1 report\nTests: N/A\nDid the work.\n");
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.bare-tests-na"]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A capture is compared with the contract and
  // the prototype separately, so each scenario names both revisions and reports a result against each.
  const scenarioBlock = [
    "Scenario: first paint",
    "Criterion: PB-1",
    "Contract revision: r1",
    "Prototype revision: p1",
    "Contract result: match",
    "Prototype result: match",
    "Capture head: 0f0f0f0f; build: bun run build; serve: http://127.0.0.1:3000",
    "Artifact: .mstar/sdd/example/evidence/task-9/home.png",
  ].join("\n");

  test("accepts a complete dual-baseline scenario block", () => {
    expect(assertSddTddTriple(scenarioBlock)).toEqual({ ok: true, violations: [] });
  });

  const invalidScenario = scenarioBlock.replace("Contract result: match", "Contract result: passed");

  test("a bare Tests: N/A still reports an invalid scenario in the same round", () => {
    const result = assertSddTddTriple(`## Task 1 report\nTests: N/A\n${invalidScenario}\n`);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.bare-tests-na", "lint.sdd-evidence.scenario-contract-result"]);
  });

  test("an invalid Verification mode still reports an invalid scenario in the same round", () => {
    const result = assertSddTddTriple(`Verification mode: docs-only\n${invalidScenario}\n`);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.invalid-mode", "lint.sdd-evidence.scenario-contract-result"]);
  });

  test("an invalid Verification round label still reports an invalid scenario in the same round", () => {
    const result = assertSddTddTriple(`## Verification round: \n${invalidScenario}\n`);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.invalid-round", "lint.sdd-evidence.scenario-contract-result"]);
  });

  for (const field of ["Criterion", "Contract revision", "Prototype revision", "Contract result", "Prototype result"]) {
    const code = `lint.sdd-evidence.scenario-${field.toLowerCase().replaceAll(" ", "-")}`;
    test(`rejects a scenario block missing ${field}`, () => {
      const report = scenarioBlock.split("\n").filter((line) => !line.startsWith(`${field}:`)).join("\n");
      const result = assertSddTddTriple(report);
      expect(result.ok).toBe(false);
      expect(result.violations.map((v) => v.code)).toEqual([code]);
      expect(result.violations[0]!.message).toContain("first paint");
    });
    for (const value of ["", "TBD", "..."]) {
      test(`rejects scenario ${field} with placeholder ${JSON.stringify(value)}`, () => {
        const report = scenarioBlock.split("\n").map((line) => (line.startsWith(`${field}:`) ? `${field}: ${value}` : line)).join("\n");
        expect(assertSddTddTriple(report).violations.map((v) => v.code)).toEqual([code]);
      });
    }
    test(`rejects duplicate scenario ${field} fields`, () => {
      expect(assertSddTddTriple(`${scenarioBlock}\n${field}: again`).ok).toBe(false);
    });
  }

  test("rejects a scenario block whose Artifact field is absent, blank, placeholder or duplicated", () => {
    const absent = scenarioBlock.split("\n").filter((line) => !line.startsWith("Artifact:")).join("\n");
    const reports = [
      absent,
      scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact:"),
      scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: TBD"),
      `${scenarioBlock}\nArtifact: another.png`,
    ];
    for (const report of reports) {
      const result = assertSddTddTriple(report);
      expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-artifact"]);
      expect(result.violations[0]!.message).not.toContain("missing");
    }
  });

  test("rejects an off-enum scenario result naming the accepted values", () => {
    for (const field of ["Contract result", "Prototype result"]) {
      const report = scenarioBlock.split("\n").map((line) => (line.startsWith(`${field}:`) ? `${field}: passed` : line)).join("\n");
      const result = assertSddTddTriple(report);
      expect(result.violations.map((v) => v.code)).toEqual([`lint.sdd-evidence.scenario-${field.toLowerCase().replaceAll(" ", "-")}`]);
      expect(result.violations[0]!.message).toContain("match | mismatch | missing");
    }
  });

  test("a one-sided match is a finding for acceptance, not a record defect", () => {
    expect(assertSddTddTriple(scenarioBlock.replace("Prototype result: match", "Prototype result: mismatch")).ok).toBe(true);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A prototype change resets both results to
  // missing rather than leaving a stale match, so an absent artifact refuses a remaining result.
  test("a stale match beside Artifact: missing refuses, and both missing results pass", () => {
    const missing = scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: missing");
    const result = assertSddTddTriple(missing);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-contract-result", "lint.sdd-evidence.scenario-prototype-result"]);
    expect(assertSddTddTriple(missing.replaceAll(": match", ": missing"))).toEqual({ ok: true, violations: [] });
  });

  const missingArtifact = (report: string): string =>
    report
      .replace("Prototype result: match", "Prototype result: missing")
      .replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: missing");

  test("an off-enum result beside Artifact: missing reports the invalid value once", () => {
    const report = missingArtifact(scenarioBlock.replace("Contract result: match", "Contract result: passed"));
    const result = assertSddTddTriple(report);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(result.violations[0]!.message).toContain("match | mismatch | missing");
    expect(result.violations[0]!.message).not.toContain("Artifact: missing");
  });

  test("a duplicate result beside Artifact: missing reports the duplicate once", () => {
    const report = `${missingArtifact(scenarioBlock)}\nContract result: match`;
    const result = assertSddTddTriple(report);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
  });

  test("a missing result beside Artifact: missing reports the absent field once", () => {
    const report = missingArtifact(scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n"));
    const result = assertSddTddTriple(report);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
  });

  test("a completed earlier round cannot satisfy an incomplete active round", () => {
    expect(assertSddTddTriple(`${scenarioBlock}\n## Verification round: fix 1\n`)).toEqual({ ok: true, violations: [] });
    const active = scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n");
    expect(assertSddTddTriple(`${scenarioBlock}\n## Verification round: fix 1\n${active}`).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The plan declares the baselines, so a record naming
  // another revision is stale evidence rather than a current comparison.
  test("a scenario naming the plan's declared baselines passes", () => {
    expect(assertSddTddTriple(scenarioBlock, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true })).toEqual({ ok: true, violations: [] });
  });

  for (const [field, baselines, code, actual, declared] of [
    ["Contract revision", { contractRevision: "r2", prototypeRevision: "p1", prototypeConfirmed: true }, "lint.sdd-evidence.scenario-contract-revision-stale", "r1", "r2"],
    ["Prototype revision", { contractRevision: "r1", prototypeRevision: "p2", prototypeConfirmed: true }, "lint.sdd-evidence.scenario-prototype-revision-stale", "p1", "p2"],
  ] as const) {
    test(`a stale ${field} refuses with the actual and the declared value`, () => {
      const result = assertSddTddTriple(scenarioBlock, baselines);
      expect(result.violations.map((v) => v.code)).toEqual([code]);
      expect(result.violations[0]!.message).toContain(`"${actual}"`);
      expect(result.violations[0]!.message).toContain(`"${declared}"`);
      expect(result.violations[0]!.message).toContain("first paint");
      expect(result.violations[0]!.message).toContain('both results "missing"');
      expect(result.violations[0]!.message).toContain("recapture");
    });
  }

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A plan-bound record is compared with the plan's declared
  // baselines; a plan that omits the prototype baseline cannot certify the prototype arm by comparing nothing.
  test("a plan declaring no prototype revision refuses the scenario instead of skipping the comparison", () => {
    const result = assertSddTddTriple(scenarioBlock, { contractRevision: "r1", prototypeRevision: "", prototypeConfirmed: false });
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-prototype-revision-undeclared"]);
    expect(result.violations[0]!.message).toContain("first paint");
    expect(result.violations[0]!.message).toContain("prototype_revision");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Only a confirmed revision is a baseline, so a
  // concrete record compared with an unconfirmed declaration is refused instead of certified.
  test("a record compared with an unconfirmed prototype baseline refuses naming the confirmation", () => {
    const result = assertSddTddTriple(scenarioBlock, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: false });
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-prototype-revision-unconfirmed"]);
    expect(result.violations[0]!.message).toContain("p1");
    expect(result.violations[0]!.fix).toContain("prototype_confirmation: owner-confirmed");
  });

  test("no plan supplied stays a structural check over the same complete scenario", () => {
    expect(assertSddTddTriple(scenarioBlock)).toEqual({ ok: true, violations: [] });
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Only visual-e2e owes capture records, so a
  // nonvisual plan (even one carrying a prototype design baseline) leaves its report's incidental Scenario prose
  // alone; the same text still refuses without a plan.
  test.each(["behavioral", "none"])("a %s plan scopes the scenario record check away", (verificationSurface) => {
    const prose = "## Task 1 report\nScenario: first paint looked right.\n";
    expect(
      assertSddTddTriple(prose, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true, verificationSurface }),
    ).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(prose).violations.map((v) => v.code)).toContain("lint.sdd-evidence.scenario-criterion");
  });

  test("a visual plan still validates every scenario block", () => {
    const incomplete = scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n");
    const result = assertSddTddTriple(incomplete, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true, verificationSurface: "visual", verificationCadence: "final" });
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
  });

  test.each(["sync-checkpoint", "async-sidecar"])("a visual + %s plan scopes final scenario records away", (verificationCadence) => {
    const prose = "## Task 1 report\nScenario: first paint looked right.\n";
    expect(
      assertSddTddTriple(prose, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true, verificationSurface: "visual", verificationCadence }),
    ).toEqual({ ok: true, violations: [] });
  });

  test("planEvidenceBaselines carries the declared verification surface and cadence", () => {
    const plan = planFrontMatter("20991231-example-plan", "# Plan\n", {
      verification_surface: "behavioral",
      verification_confirmation: "owner-confirmed",
      verification_cadence: "async-sidecar",
      prototype_revision: "p1",
      prototype_confirmation: "owner-confirmed",
    });
    expect(planEvidenceBaselines(plan)?.verificationSurface).toBe("behavioral");
    expect(planEvidenceBaselines(plan)?.verificationCadence).toBe("async-sidecar");
  });

  test("`missing` is not a named baseline in any of the three baseline fields", () => {
    for (const field of ["Criterion", "Contract revision", "Prototype revision"]) {
      const report = scenarioBlock.split("\n").map((line) => (line.startsWith(`${field}:`) ? `${field}: missing` : line)).join("\n");
      expect(assertSddTddTriple(report).violations.map((v) => v.code)).toEqual([`lint.sdd-evidence.scenario-${field.toLowerCase().replaceAll(" ", "-")}`]);
    }
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A scenario record ends at the next Markdown section,
  // so a field under another heading neither completes nor duplicates it.
  test("a field under another section cannot complete a scenario record", () => {
    const record = scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n");
    expect(assertSddTddTriple(`${record}\n## Capture notes\nContract result: match\n`).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
  });

  test("a field under another section cannot duplicate a complete scenario record", () => {
    expect(assertSddTddTriple(`${scenarioBlock}\n## Capture notes\nCriterion: PB-9\nContract result: mismatch\n`)).toEqual({ ok: true, violations: [] });
  });

  test("a heading inside a fenced block does not end the scenario record", () => {
    const fenced = scenarioBlock.replace("Artifact:", "```text\n# not a section\n```\nArtifact:");
    expect(assertSddTddTriple(fenced)).toEqual({ ok: true, violations: [] });
  });

  test("a field under a Setext heading cannot complete a scenario record", () => {
    const record = scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n");
    expect(assertSddTddTriple(`${record}\nCapture notes\n---\nContract result: match\n`).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
  });

  test("a field under a Setext heading cannot duplicate a complete scenario record", () => {
    expect(assertSddTddTriple(`${scenarioBlock}\nCapture notes\n===\nCriterion: PB-9\nContract result: mismatch\n`)).toEqual({ ok: true, violations: [] });
  });

  test("field-shaped Setext heading text cannot supply a missing scenario field", () => {
    const record = scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n");
    expect(assertSddTddTriple(`${record}\n\nContract result: match\n---\n`).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
  });

  test("field-shaped Setext heading text cannot duplicate a complete scenario record", () => {
    expect(assertSddTddTriple(`${scenarioBlock}\n\nContract result: match\n---\n`)).toEqual({ ok: true, violations: [] });
  });

  test("a shorter or differently marked fence line inside a fence is content, not a close", () => {
    const content = ["````text", "# not a section", "```", "Contract result: mismatch", "~~~", "````"];
    const fenced = scenarioBlock.replace("Artifact:", `${content.join("\n")}\nArtifact:`);
    expect(assertSddTddTriple(fenced)).toEqual({ ok: true, violations: [] });
  });

  test("a fence at least as long with a whitespace-only suffix closes the block", () => {
    const fenced = scenarioBlock.replace("Artifact:", "```text\n# not a section\n```` \nCriterion: PB-9\nArtifact:");
    expect(assertSddTddTriple(fenced).violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-criterion"]);
  });

  // see https://spec.commonmark.org/0.31.2/#fenced-code-blocks - A fence marker four columns or a tab in is indented code,
  // so it neither opens nor closes a fence and the example after it stays literal.
  test("a four-column or tab indented fence marker does not close the fence around it", () => {
    for (const marker of ["    ```", "\t```"]) {
      const example = ["```text", marker, "Scenario: leaked capture", "Criterion: PB-9", "```"].join("\n");
      const fenced = scenarioBlock.replace("Artifact:", `${example}\nArtifact:`);
      expect(assertSddTddTriple(fenced)).toEqual({ ok: true, violations: [] });
    }
  });

  // see https://spec.commonmark.org/0.31.2/#fenced-code-blocks - The indented marker leaves the fence open, so a comment
  // marker inside the example stays literal and the live record after the real close is still read.
  test("an indented marker inside a fence keeps a comment marker literal instead of hiding the tail", () => {
    const example = ["```html", "    ```", "<!-- example note", "```"].join("\n");
    const live = scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n");
    expect(assertSddTddTriple(`## Task 1 report\n\n${example}\n\n${live}\n`).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
  });

  // see https://spec.commonmark.org/0.31.2/#html-blocks - An HTML comment is not rendered, so it neither supplies,
  // completes nor duplicates a record; a marker inside a fenced example stays literal text.
  test("a fully commented scenario block records nothing, even when it is not a valid record", () => {
    const incomplete = scenarioBlock.split("\n").filter((line) => !line.startsWith("Contract result:")).join("\n");
    expect(assertSddTddTriple(`## Task 1 report\n\n<!--\n${incomplete}\n-->\n`)).toEqual({ ok: true, violations: [] });
  });

  test("a commented field neither completes nor duplicates a live scenario", () => {
    const incomplete = scenarioBlock.split("\n").filter((line) => !line.startsWith("Prototype result:")).join("\n");
    expect(assertSddTddTriple(`${incomplete}\n<!--\nPrototype result: match\n-->\n`).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-prototype-result",
    ]);
    expect(assertSddTddTriple(`${scenarioBlock}\n<!--\nCriterion: PB-9\n-->\n`)).toEqual({ ok: true, violations: [] });
  });

  test("a commented Scenario opens no block for following live fields", () => {
    const report = `## Task 1 report\n\n<!--\nScenario: retired capture\nCriterion: PB-9\n-->\n\n${scenarioBlock}\n`;
    expect(assertSddTddTriple(report)).toEqual({ ok: true, violations: [] });
  });

  test("an inline comment after a field value leaves the value it follows", () => {
    const report = scenarioBlock
      .replace("Contract result: match", "Contract result: match <!-- judged before the prototype changed -->")
      .replace("Artifact: ", "Artifact: <!-- moved from evidence/task-9 -->");
    expect(assertSddTddTriple(report)).toEqual({ ok: true, violations: [] });
  });

  test("a comment opened after a field covers the following lines", () => {
    const report = scenarioBlock.replace("Criterion: PB-1", "Criterion: PB-1 <!--\nPrototype revision: p2\nPrototype result: mismatch\n-->");
    expect(assertSddTddTriple(report, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true })).toEqual({ ok: true, violations: [] });
  });

  test("comment markers inside a fenced example stay literal", () => {
    const fenced = scenarioBlock.replace("Artifact:", "```html\n<!--\n<!-- still example text\n```\nArtifact:");
    expect(assertSddTddTriple(fenced)).toEqual({ ok: true, violations: [] });
  });

  test("a fence marker inside a comment opens no fence", () => {
    const commented = scenarioBlock.replace("Artifact:", "<!--\n```text\n-->\nArtifact:");
    expect(assertSddTddTriple(commented)).toEqual({ ok: true, violations: [] });
  });

  // see docs/knowledge/conventions/plan-frontmatter-declarations.md - A four-space or tab indented sample is code, so
  // neither its Scenario line nor its fields create, complete or duplicate a record.
  test("an indented scenario sample satisfies nothing", () => {
    const sample = scenarioBlock
      .split("\n")
      .filter((line) => !line.startsWith("Contract result:"))
      .map((line) => `    ${line}`)
      .join("\n");
    expect(assertSddTddTriple(`## Task 1 report\n\n${sample}\n`)).toEqual({ ok: true, violations: [] });
  });

  test("a visible block plus an indented duplicate stays valid", () => {
    const duplicate = ["Criterion: PB-9", "Contract result: mismatch"].map((line) => `    ${line}`).join("\n");
    expect(assertSddTddTriple(`${scenarioBlock}\n\n${duplicate}\n`)).toEqual({ ok: true, violations: [] });
  });

  test("an indented sample does not hide a later visible block", () => {
    const sample = scenarioBlock
      .split("\n")
      .filter((line) => !line.startsWith("Contract result:"))
      .map((line) => `    ${line}`)
      .join("\n");
    const invalid = scenarioBlock.replace("Contract result: match", "Contract result: passed");
    expect(assertSddTddTriple(`## Task 1 report\n\n${sample}\n\n${invalid}\n`).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Markdown formatting is presentation, so an inline-code
  // revision names the same baseline the plan declares.
  test("an inline-code revision names the declared baseline rather than a stale one", () => {
    for (const field of ["Contract revision", "Prototype revision"] as const) {
      const report = scenarioBlock
        .split("\n")
        .map((line) => (line.startsWith(`${field}:`) ? `${field}: \`${line.slice(field.length + 2)}\`` : line))
        .join("\n");
      expect(assertSddTddTriple(report, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true })).toEqual({ ok: true, violations: [] });
    }
  });

  test("an inline-code Artifact: missing refuses a remaining match", () => {
    const missing = scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: `missing`");
    expect(assertSddTddTriple(missing).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
      "lint.sdd-evidence.scenario-prototype-result",
    ]);
    expect(assertSddTddTriple(missing.replaceAll(": match", ": `missing`"))).toEqual({ ok: true, violations: [] });
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The absent-artifact sentinel is a value, so its case
  // names the same absence, while a path is a path and keeps its own casing.
  test("a capitalized Artifact: Missing refuses a remaining match, and both missing results pass", () => {
    const missing = scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: Missing");
    expect(assertSddTddTriple(missing).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
      "lint.sdd-evidence.scenario-prototype-result",
    ]);
    expect(assertSddTddTriple(missing.replaceAll(": match", ": missing"))).toEqual({ ok: true, violations: [] });
  });

  test("a capitalized inline-code Artifact: `Missing` refuses a remaining match", () => {
    const missing = scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: `Missing`");
    expect(assertSddTddTriple(missing).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
      "lint.sdd-evidence.scenario-prototype-result",
    ]);
    expect(assertSddTddTriple(missing.replaceAll(": match", ": `missing`"))).toEqual({ ok: true, violations: [] });
  });

  test("a path-like Artifact keeps its casing and is not the missing sentinel", () => {
    const capitalPath = scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: .mstar/sdd/example/evidence/task-9/Missing.png");
    expect(assertSddTddTriple(capitalPath)).toEqual({ ok: true, violations: [] });
  });

  test("inline-code results name the same accepted values as bare ones", () => {
    for (const field of ["Contract result", "Prototype result"] as const) {
      for (const value of ["match", "mismatch", "missing"]) {
        const report = scenarioBlock.split("\n").map((line) => (line.startsWith(`${field}:`) ? `${field}: \`${value}\`` : line)).join("\n");
        expect(assertSddTddTriple(report)).toEqual({ ok: true, violations: [] });
      }
    }
  });

  test("marking the results missing does not resolve a stale revision", () => {
    const missing = scenarioBlock.replaceAll(": match", ": missing");
    expect(assertSddTddTriple(missing, { contractRevision: "r2", prototypeRevision: "p1", prototypeConfirmed: true }).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-revision-stale",
    ]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The labels are presentation, so a lowercased
  // record is read as the same record rather than ignored as prose.
  const lowercaseLabels = (report: string): string =>
    report.split("\n").map((line) => {
      const label = /^(Scenario|Criterion|Contract revision|Prototype revision|Contract result|Prototype result|Artifact):/.exec(line);
      return label === null ? line : `${label[1]!.toLowerCase()}:${line.slice(label[1]!.length + 1)}`;
    }).join("\n");

  test("a scenario block whose labels are all lowercase is validated, not ignored", () => {
    const lower = lowercaseLabels(scenarioBlock);
    expect(assertSddTddTriple(lower)).toEqual({ ok: true, violations: [] });
    const absent = lower.replace("artifact: .mstar/sdd/example/evidence/task-9/home.png", "artifact: missing");
    expect(assertSddTddTriple(absent).violations.map((v) => v.code)).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
      "lint.sdd-evidence.scenario-prototype-result",
    ]);
  });

  test("a lowercase scenario block missing a field refuses under the canonical code", () => {
    const report = lowercaseLabels(scenarioBlock).split("\n").filter((line) => !line.startsWith("contract result:")).join("\n");
    const result = assertSddTddTriple(report);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(result.violations[0]!.message).toContain("first paint");
  });

  test("a duplicate field written in another case still refuses", () => {
    for (const [spelling, code] of [
      ["CONTRACT RESULT: mismatch", "lint.sdd-evidence.scenario-contract-result"],
      ["prototype REVISION: p2", "lint.sdd-evidence.scenario-prototype-revision"],
    ] as const) {
      expect(assertSddTddTriple(`${scenarioBlock}\n${spelling}`).violations.map((v) => v.code)).toEqual([code]);
    }
  });
});

// ---------------------------------------------------------------------------
// planQualityBar — mstar-artifacts plan-quality-bar.md + plan.main.md
// placeholder scan (no TBD / TODO / placeholders)
// ---------------------------------------------------------------------------

describe("planQualityBar", () => {
  test("flags TBD/TODO/TBA and prose ellipsis, one violation per token with location", () => {
    const result = planQualityBar(VALID_PLAN_FENCE + PLAN_WITH_PLACEHOLDERS);
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([
      { token: "TBD", line: 48, text: "- [ ] Task 1: figure out TBD details" },
      { token: "TODO", line: 49, text: "- [ ] Task 2: TODO list" },
      { token: "TBA", line: 50, text: "The API version is TBA." },
      { token: "...", line: 51, text: "Files: a.ts, b.ts, ..." },
    ]);
    expect(result.violations).toHaveLength(4);
    expect(result.violations.every((v) => v.code === "lint.plan-quality.placeholder")).toBe(true);
    expect(result.violations[0].message).toContain('"TBD"');
    expect(result.violations[0].message).toContain("line 48");
  });

  test("matches tbd/todo case-insensitively", () => {
    const result = planQualityBar(PLAN_PLACEHOLDER_MIXED_CASE);
    expect(result.findings.map((f) => f.token)).toEqual(["TBD", "TODO"]);
  });

  test("ignores ellipsis inside fenced code blocks and inline code spans (false-positive guard)", () => {
    const result = planQualityBar(VALID_PLAN_FENCE + PLAN_ELLIPSIS_IN_CODE);
    expect(result.ok).toBe(true);
    expect(result.findings).toEqual([]);
  });

  test("negation guard: 'no TBD/placeholder/TODO' asserts the rule, not a placeholder", () => {
    const result = planQualityBar(`# Plan
- Produces: \`planQualityBar\` (no TBD/placeholder/TODO), per the quality bar.
- [ ] Version: TBD
`);
    expect(result.findings).toEqual([{ token: "TBD", line: 3, text: "- [ ] Version: TBD" }]);
  });

  test("plural placeholder forms (TODOs:) are still flagged, normalized to the singular token", () => {
    const result = planQualityBar("# Plan\n- [ ] TODOs: wire the gate\n");
    expect(result.findings).toEqual([{ token: "TODO", line: 2, text: "- [ ] TODOs: wire the gate" }]);
  });

  test("negation does not leak across a comma: 'no TBD yet, and TODO...' still flags TODO", () => {
    const result = planQualityBar("This plan has no TBD yet, and TODO items remain.");
    expect(result.ok).toBe(false);
    expect(result.findings.map((f) => f.token)).toEqual(["TODO"]);
    expect(result.findings[0].line).toBe(1);
  });

  test("clean plan passes", () => {
    const result = planQualityBar(VALID_PLAN_FENCE + PLAN_CLEAN);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("skips a leading frontmatter block: `status: Todo` is not a placeholder, a body TBD still is", () => {
    const result = planQualityBar("---\nplan_id: example\nstatus: Todo\n---\n\n# Plan\n\n- [ ] Version: TBD\n");
    expect(result.findings).toEqual([{ token: "TBD", line: 8, text: "- [ ] Version: TBD" }]);
  });

  test("an unclosed leading `---` stays body: a frontmatter-shaped file without a closing fence is still scanned", () => {
    const result = planQualityBar("---\n- [ ] Version: TBD\n");
    expect(result.findings).toEqual([{ token: "TBD", line: 2, text: "- [ ] Version: TBD" }]);
  });

  test("lifecycle Todo is domain state, an unowned TODO still fails", () => {
    const lifecycle = planQualityBar("# Plan\n\nstatus: open maps to Todo\n\n- [ ] Phase: Todo\n");
    expect(lifecycle.findings).toEqual([]);
    const unowned = planQualityBar("# Plan\n- [ ] Status: Todo\n- [ ] TODO: wire the gate\n");
    expect(unowned.findings).toEqual([{ token: "TODO", line: 3, text: "- [ ] TODO: wire the gate" }]);
  });
});

// ---------------------------------------------------------------------------
// planQualityBar — verification set (plan-quality-bar.md § Verification gates
// surface map): a Files entry on a code surface names its mapped check.
// ---------------------------------------------------------------------------

describe("planQualityBar verification-set", () => {
  const ENGINE_PLAN = `${VALID_PLAN_FENCE}# Plan

**Files:**
- Modify: \`packages/engine/src/lint.ts\`

- [ ] Run: \`bun test packages/engine/test/lint.test.ts\`
`;

  test("a code surface without its mapped check is flagged", () => {
    const result = planQualityBar(ENGINE_PLAN);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan-quality.verification-set"]);
    expect(result.violations[0]!.message).toContain("bun run lint:ascii-literals");
  });

  test("the same plan passes once it names the mapped check", () => {
    const covered = ENGINE_PLAN.replace("- [ ] Run: ", "- [ ] Run: `bun run lint:ascii-literals`; ");
    expect(planQualityBar(covered).violations).toEqual([]);
  });

  test("skills and scripts surfaces map to the drift check and the script's own test", () => {
    const plan = `${VALID_PLAN_FENCE}# Plan\n\n**Files:**\n- Modify: \`skills/mstar-artifacts/SKILL.md\`\n- Modify: \`scripts/rule-duplication.ts\`\n`;
    const codes = planQualityBar(plan).violations;
    expect(codes).toHaveLength(2);
    expect(codes.every((v) => v.code === "lint.plan-quality.verification-set")).toBe(true);
    expect(codes.map((v) => v.message).join("\n")).toContain("bun run validation:drift");
    expect(codes.map((v) => v.message).join("\n")).toContain("bun test scripts/rule-duplication.test.ts");
  });

  test("a prose-only plan names no code surface and is not flagged", () => {
    expect(planQualityBar(`${VALID_PLAN_FENCE}# Plan\n\n- [ ] Rewrite the rationale paragraph.\n- [ ] Read the referenced contract.\n`).violations).toEqual([]);
  });

  test("a script's own run counts as its check; a mention outside a verification line does not", () => {
    const run = `${VALID_PLAN_FENCE}**Files:**\n- Modify: \`scripts/lint-refusal-quality.ts\`\n\n- [ ] Scoped-check: \`bun run lint:refusal-quality\` exits 0.\n`;
    expect(planQualityBar(run).violations).toEqual([]);
    const mention = `${VALID_PLAN_FENCE}**Files:**\n- Modify: \`scripts/rule-duplication.ts\`\n\nGlobal constraint: \`bun test scripts/rule-duplication.test.ts\` exists.\n`;
    expect(planQualityBar(mention).violations.map((v) => v.code)).toEqual(["lint.plan-quality.verification-set"]);
  });

  test("a package-local scripts path is not the root surface (no invented root command)", () => {
    const plan = `${VALID_PLAN_FENCE}**Files:**\n- Modify: \`packages/ui/scripts/declaration-diff.ts\`, \`packages/judgment/scripts/evaluate.ts\`\n\n- [ ] Run: \`bun test packages/ui/test/declaration-diff.test.ts\`\n`;
    expect(planQualityBar(plan).violations).toEqual([]);
  });

  test("a Files entry quoting a command names no surface", () => {
    const plan = `${VALID_PLAN_FENCE}**Files:**\n- Modify: only the paths \`bun run release:prepare -- --minor\` rewrites under \`.changes/archive/\`\n\n- [ ] Run: \`bun run release:validate\` once after the fragment moves.\n`;
    expect(planQualityBar(plan).violations).toEqual([]);
  });

  test("a root script path with no check, no test and no run entry is still flagged", () => {
    const plan = `${VALID_PLAN_FENCE}**Files:**\n- Modify: \`scripts/adr-check.ts\`\n\n- [ ] Run: \`bun test packages/engine/test/lint.test.ts\`\n`;
    const violations = planQualityBar(plan).violations;
    expect(violations.map((v) => v.code)).toEqual(["lint.plan-quality.verification-set"]);
    expect(violations[0]!.message).toContain("bun test scripts/adr-check.test.ts");
  });

  test("a fenced Files example names no surface", () => {
    const plan = `${VALID_PLAN_FENCE}# Plan\n\n- [ ] Rewrite the rationale paragraph.\n\n\`\`\`markdown\n- Modify: \`skills/example/SKILL.md\`\n\`\`\`\n`;
    expect(planQualityBar(plan).violations).toEqual([]);
  });

  test("a fenced command satisfies no missing check", () => {
    const plan = `${VALID_PLAN_FENCE}# Plan\n\n**Files:**\n- Modify: \`skills/mstar-artifacts/SKILL.md\`\n\n\`\`\`\n- [ ] Run: \`bun run validation:drift\`\n\`\`\`\n`;
    expect(planQualityBar(plan).violations.map((v) => v.code)).toEqual(["lint.plan-quality.verification-set"]);
  });
});

// ---------------------------------------------------------------------------
// planQualityBar — plan front-matter schema check (document-schema.ts
// PLAN_SCHEMA, reported under the lint.plan.frontmatter.* namespace)
// ---------------------------------------------------------------------------
// see docs/knowledge/conventions/plan-frontmatter-declarations.md

describe("planQualityBar plan front-matter schema", () => {
  test("a plan with complete front matter carries no schema violation", () => {
    const result = planQualityBar(`${VALID_PLAN_FENCE}# Plan\n`);
    expect(result.violations).toEqual([]);
  });

  test("a missing required working_branch field reports lint.plan.frontmatter.missing", () => {
    const plan = VALID_PLAN_FENCE.replace("working_branch: main\n", "") + "# Plan\n";
    const result = planQualityBar(plan);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.missing"]);
    expect(result.violations[0]!.message).toContain("working_branch");
    // Diagnostic detail at the consumer boundary: the field is named and the
    // violation carries the document location line the schema reported.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    expect(result.violations[0]!.message).toMatch(/^plan:1: missing required field working_branch/);
  });

  test("an enum value outside the schema reports lint.plan.frontmatter.invalid", () => {
    const plan = VALID_PLAN_FENCE.replace("execution: inline", "execution: fast") + "# Plan\n";
    const result = planQualityBar(plan);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.invalid"]);
    expect(result.violations[0]!.message).toContain("execution");
    expect(result.violations[0]!.message).toContain("plan:3: invalid execution");
  });

  test("a plan without a fence reports lint.plan.frontmatter.absent", () => {
    const result = planQualityBar("# Plan\n- [ ] implement the gate\n");
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.absent"]);
    expect(result.violations[0]!.message).toContain("no front matter fence");
    expect(result.violations[0]!.message).toMatch(/^plan:1: no front matter fence/);
  });

  test("an unknown front-matter field reports lint.plan.frontmatter.unknown", () => {
    const plan = VALID_PLAN_FENCE.replace("status: InProgress", "status: InProgress\nflavor: spicy") + "# Plan\n";
    const result = planQualityBar(plan);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.unknown"]);
    expect(result.violations[0]!.message).toContain("plan:10: unknown field flavor");
  });
});

// ---------------------------------------------------------------------------
// planQualityBar — Goal Contract admission
// see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
// ---------------------------------------------------------------------------

describe("planQualityBar Goal Contract", () => {
  /** see packages/engine/src/plan-frontmatter.test-support.ts - Each case's own contract section and declaration set replace the renderer's defaults. */
  function contractPlan(section: string, declarations = GOAL_CONTRACT_DECLARATIONS): string {
    const body = section.replace(
      /(\| AC-1 \| )[^|]*(\|)/,
      (_match: string, lead: string, trail: string) => `${lead}${revisionCell(declarations)}${trail}`,
    );
    return planFrontMatter("20991231-example-plan", body, { execution: "inline", goal_contract: "" })
      .replace(/^goal_contract_.*$\n?/gm, "")
      .replace("status: InProgress", `status: InProgress\n${declarations}`);
  }

  function declarationsWith(declared: string, confirmed: string): string {
    return GOAL_CONTRACT_DECLARATIONS.replace("goal_contract_revision: r1", `goal_contract_revision: ${declared}`).replace(
      "goal_contract_confirmed_revision: r1",
      `goal_contract_confirmed_revision: ${confirmed}`,
    );
  }

  /** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The criterion row states the plan's own
   * declared revision, so a case varying the declaration keeps the trace gate honest instead of tripping it. A value
   * trimming would change rides in a code span, which the reader returns verbatim. */
  function revisionCell(declarations: string): string {
    const token = /^goal_contract_revision:[ \t]*(.*)$/m.exec(declarations)?.[1] ?? "r1";
    const quoted = /^"(.*)"$/s.exec(token) ?? /^'(.*)'$/s.exec(token);
    const value = (quoted?.[1] ?? token).replace(/\\(["\\])/g, "$1");
    return value.trim() === value ? value : `\`${value}\``;
  }

  test("a plan with the six parts and a matching revision admits", () => {
    const result = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE));
    expect(result.violations).toEqual([]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The six parts alone are not admission: the
  // same contract without a goal enumeration and criterion row refuses on the trace gate.
  test("the six parts without an enumerated goal item and a criterion row refuse on the trace gate", () => {
    const section = GOAL_CONTRACT_COMPLETE.slice(0, GOAL_CONTRACT_COMPLETE.indexOf("\n## Acceptance Criteria")).replace(
      "- G1: admission refuses a missing part and a stale revision.",
      "Admission refuses a missing part and a stale revision.",
    );
    const result = planQualityBar(contractPlan(section));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.enumeration", "lint.plan.trace.table"]);
  });

  test("a plan without the Goal Contract section refuses naming the six parts", () => {
    const result = planQualityBar(contractPlan("# Plan\n\n- [ ] Implement the gate.\n"));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
    expect(result.violations[0]!.message).toContain("## Goal Contract");
    expect(result.violations[0]!.message).toContain("### Non-goals");
    expect(result.violations[0]!.fix).toContain("## Goal Contract section");
  });

  /** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Removing the part that carries the goal
   * enumeration leaves the trace no goal universe, so that case reports both refusals. */
  test.each([
    ["Goal", ["lint.plan.goal-contract.part"]],
    ["Target users", ["lint.plan.goal-contract.part"]],
    ["Expected behavior change", ["lint.plan.goal-contract.part"]],
    ["Non-goals", ["lint.plan.goal-contract.part"]],
    ["Success signals", ["lint.plan.goal-contract.part", "lint.plan.trace.enumeration"]],
    ["Assumptions", ["lint.plan.goal-contract.part"]],
  ] satisfies Array<[string, string[]]>)("a contract without the %s part refuses naming it", (part, codes) => {
    const section = GOAL_CONTRACT_COMPLETE.split("\n")
      .filter((line) => line !== `### ${part}`)
      .join("\n");
    const result = planQualityBar(contractPlan(section));
    expect(result.violations.map((v) => v.code)).toEqual(codes);
    expect(result.violations[0]!.message).toContain(`### ${part}`);
    expect(result.violations[0]!.fix).toContain(`### ${part}`);
  });

  test("a part with no content refuses as empty", () => {
    const section = GOAL_CONTRACT_COMPLETE.replace("Keep the plan's confirmed intent binding at admission.\n", "");
    const result = planQualityBar(contractPlan(section));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.part"]);
    expect(result.violations[0]!.message).toContain('"### Goal" is empty');
  });

  // see skills/mstar-artifacts/templates/plan.main.md - Architecture and Tech Stack sit under their own level-2
  // heading, so a plan that makes no inference leaves Assumptions empty rather than filling it with that prose.
  test("a template-shaped contract with an empty Assumptions part refuses naming Assumptions", () => {
    const section = `${GOAL_CONTRACT_COMPLETE.replace("The frontmatter reader stays the admission seam.\n", "")}## Architecture\n\nAdmission reads one contract section and refuses an incomplete part.\n\n**Tech Stack:** TypeScript and Bun.\n`;
    const result = planQualityBar(contractPlan(section));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.part"]);
    expect(result.violations[0]!.message).toContain('"### Assumptions" is empty');
  });

  test("the same template shape admits once Assumptions carries its inference", () => {
    const section = `${GOAL_CONTRACT_COMPLETE}## Architecture\n\nAdmission reads one contract section and refuses an incomplete part.\n\n**Tech Stack:** TypeScript and Bun.\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  test.each([
    ["a single-line HTML comment", "<!-- awaiting owner input -->"],
    ["a multi-line HTML comment", "<!-- awaiting owner input\nand more context -->"],
    ["a nested heading", "#### Details"],
    ["nested headings only", "#### Details\n\n##### More details"],
  ])("a Goal part carrying only %s refuses as empty", (_label, content) => {
    const section = GOAL_CONTRACT_COMPLETE.replace("Keep the plan's confirmed intent binding at admission.", content);
    const result = planQualityBar(contractPlan(section));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.part"]);
    expect(result.violations[0]!.message).toContain('"### Goal" is empty');
  });

  test.each([
    ["a nested heading followed by prose", "#### Why\n\nKeep the plan's confirmed intent binding at admission."],
    ["an inline HTML comment followed by prose", "<!-- rationale --> Keep the plan's confirmed intent binding at admission."],
  ])("a Goal part with %s admits", (_label, content) => {
    const section = GOAL_CONTRACT_COMPLETE.replace("Keep the plan's confirmed intent binding at admission.", content);
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  test("a fenced Goal Contract example satisfies nothing", () => {
    const section = `\`\`\`markdown\n${GOAL_CONTRACT_COMPLETE}\`\`\`\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
  });

  test("a Goal Contract wholly inside an HTML comment satisfies nothing", () => {
    const section = `<!-- hidden contract\n${GOAL_CONTRACT_COMPLETE}-->\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
  });

  /** see skills/mstar-coding-behavior/references/comments.md - Four-space indentation is a Markdown code block, so a
   * contract shown that way is a sample the plan does not state. */
  const indented = (text: string): string => text.replace(/^(?=.)/gm, "    ");

  test("an indented Goal Contract example satisfies nothing", () => {
    const section = indented(GOAL_CONTRACT_COMPLETE);
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
  });

  test("an indented code copy of the contract leaves the visible one admitting", () => {
    expect(planQualityBar(contractPlan(`${GOAL_CONTRACT_COMPLETE}\n${indented(GOAL_CONTRACT_COMPLETE)}`)).violations).toEqual([]);
  });

  test("an indented nested list stays prose and fills its part", () => {
    const section = GOAL_CONTRACT_COMPLETE.replace(
      "Keep the plan's confirmed intent binding at admission.",
      "    - Keep the plan's confirmed intent binding at admission.",
    );
    expect(planQualityBar(contractPlan(section)).violations).toEqual([]);
  });

  test("an indented line inside an HTML comment opens no code block", () => {
    const section = `<!-- author note\n    indented note continuation\n-->\n${GOAL_CONTRACT_COMPLETE}`;
    expect(planQualityBar(contractPlan(section)).violations).toEqual([]);
  });

  test("a visible Goal Contract surrounded by HTML comments admits", () => {
    const section = `<!-- author note: the owner confirmed this contract -->\n${GOAL_CONTRACT_COMPLETE}<!-- end of contract -->\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Fence and comment visibility resolve in one
  // source-order pass, so a marker in one state cannot hide content in the other.
  test.each([
    ["a backtick fence marker", "```"],
    ["a tilde fence marker", "~~~"],
  ])("%s inside a preceding HTML comment leaves the visible contract admitting", (_label, marker) => {
    const section = `<!-- author note\n${marker}\n-->\n${GOAL_CONTRACT_COMPLETE}`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  test("comment delimiters inside a fenced example leave the later visible contract admitting", () => {
    const section = `\`\`\`markdown\n<!-- a note that opens no comment -->\n${GOAL_CONTRACT_COMPLETE}\`\`\`\n${GOAL_CONTRACT_COMPLETE}`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  test("an unmatched comment opener inside a fenced example leaves the later visible contract admitting", () => {
    const section = `\`\`\`markdown\n<!-- a note that opens no comment\n${GOAL_CONTRACT_COMPLETE}\`\`\`\n${GOAL_CONTRACT_COMPLETE}`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A fence keeps the full opening run, so a nested
  // example can only close a fence whose marker matches it at least as long.
  test("a shorter nested fence inside a four-backtick example satisfies nothing", () => {
    const section = `\`\`\`\`markdown\n\`\`\`markdown\n${GOAL_CONTRACT_COMPLETE}\`\`\`\n\`\`\`\`\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
  });

  test.each([
    ["a shorter backtick run", "```"],
    ["the other marker type", "~~~"],
  ])("%s inside a four-backtick example satisfies nothing", (_label, inner) => {
    const section = `\`\`\`\`markdown\n${inner}\n${GOAL_CONTRACT_COMPLETE}\`\`\`\`\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
  });

  test("a marker run followed by text does not close the fence", () => {
    const section = `\`\`\`\`markdown\n\`\`\`\`\`more\n${GOAL_CONTRACT_COMPLETE}\`\`\`\`\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
  });

  test.each([
    ["a backtick", "`"],
    ["a tilde", "~"],
  ])("%s fence closes on a longer matching run and the later visible contract admits", (_label, marker) => {
    const section = `${marker.repeat(4)}markdown\nhidden example\n${marker.repeat(6)}\n${GOAL_CONTRACT_COMPLETE}`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  test("a visible Goal Contract between multiline HTML comments admits", () => {
    const section = `<!-- owner note:\nthe contract below is confirmed\n-->\n${GOAL_CONTRACT_COMPLETE}<!-- review trail\nno further change\n-->\n`;
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  test("a revision the owner has not confirmed refuses and names the renewal", () => {
    const result = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith("r2", "r1")));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.stale"]);
    expect(result.violations[0]!.message).toContain("r2");
    expect(result.violations[0]!.message).toContain("r1");
    expect(result.violations[0]!.fix).toContain("goal_contract_confirmed_revision: r2");
    expect(result.violations[0]!.fix).toContain("goal_contract_confirmed_at");
  });

  test("renewal writes both revisions and admits", () => {
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith("r2", "r2"))).violations.map((v) => v.code)).toEqual([]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Revision ids are TEXT. An unquoted
  // numeric-looking id decodes as a number, so `1.10` and `1.1` would collapse into one value and admit a
  // revision the owner never confirmed.
  test("differing numeric-looking revisions refuse with quote guidance", () => {
    const result = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith("1.10", "1.1")));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.invalid", "lint.plan.frontmatter.invalid"]);
    expect(result.violations.every((v) => v.message.includes("quote"))).toBe(true);
    expect(result.violations.map((v) => v.code)).not.toContain("lint.plan.goal-contract.stale");
  });

  test("matching quoted numeric-looking revisions admit", () => {
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith('"1.10"', '"1.10"'))).violations.map((v) => v.code)).toEqual([]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A quoted revision keeps its text
  // exactly, so trimming before the comparison would admit a revision the owner never confirmed.
  test("a quoted revision differing only by trailing whitespace refuses", () => {
    const result = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith('"r2 "', '"r2"')));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.stale"]);
  });

  test("a quoted revision with trailing whitespace matched verbatim admits", () => {
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith('"r2 "', '"r2 "'))).violations.map((v) => v.code)).toEqual([]);
  });

  test("a stale revision renders the confirmed id as a scalar that decodes back to it", () => {
    const result = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith('"1.10 "', '"1.1"')));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.stale"]);
    expect(result.violations[0]!.fix).toContain('goal_contract_confirmed_revision: "1.10 "');
  });

  // see packages/engine/src/kernel/document-frontmatter.ts (quoteFrontmatterScalar) - The suggested declaration is
  // rendered by the same reader that will parse it, so the recovery round-trips: a reserved literal stays text
  // and a backslash-bearing id keeps exactly one backslash.
  test.each([
    ["a boolean-looking id", '"true"'],
    ["a false-looking id", '"false"'],
    ["a null-looking id", '"null"'],
    ["a backslash-bearing id", "'rev\\2'"],
  ])("the stale recovery's suggested declaration parses back to the admitted id for %s", (_label, declaration) => {
    const stale = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith(declaration, "r1")));
    expect(stale.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.stale"]);
    const rendered = /goal_contract_confirmed_revision: (.*?) and goal_contract_confirmed_at/.exec(stale.violations[0]!.fix ?? "")?.[1];
    expect(rendered).toBeTruthy();
    const repaired = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declarationsWith(declaration, rendered!)));
    expect(repaired.violations).toEqual([]);
  });

  // see skills/mstar-artifacts/templates/plan.main.md - Each Goal Contract slot is an author prompt carrying
  // the existing TODO placeholder token, so an untouched slot can never be read as stated content.
  test.skipIf(CORPUS === null)("every untouched template Goal Contract slot refuses as a placeholder", () => {
    const template = readFileSync(join(CORPUS as string, "mstar-artifacts/templates/plan.main.md"), "utf8");
    const section = template.slice(template.indexOf("## Goal Contract"), template.indexOf("## Architecture"));
    const filled = (untouched: string): string => {
      let part = "";
      return section.split("\n").map((line) => {
        const heading = /^### (.+)$/.exec(line);
        if (heading !== null) part = heading[1]!;
        if (!line.startsWith("[") || part === "") return line;
        return part === untouched ? line : `Stated ${part.toLowerCase()} content.`;
      }).join("\n");
    };
    for (const part of ["Goal", "Target users", "Expected behavior change", "Non-goals", "Success signals", "Assumptions"]) {
      const result = planQualityBar(contractPlan(filled(part)));
      const placeholder = result.violations.filter((v) => v.code === "lint.plan-quality.placeholder");
      expect(placeholder.length, part).toBe(1);
      expect(placeholder[0]!.message, part).toContain('placeholder token "TODO"');
    }
    // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The filled template still owes the trace
    // every admitted plan carries: one enumerated goal item and the criterion row tracing it.
    const admitted = `${filled("").replace(
      "Stated success signals content.",
      "Stated success signals content.\n\n- G1: the filled template admits.",
    )}
## Acceptance Criteria

| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |
|---|---|---|---|---|---|
| AC-1 | r1 | G1 | contract-integration | N/A | The filled template admits. |
`;
    expect(planQualityBar(contractPlan(admitted)).violations.map((v) => v.code)).toEqual([]);
  });

  test("a second visible Goal Contract section refuses naming the duplicate", () => {
    const result = planQualityBar(contractPlan(`${GOAL_CONTRACT_COMPLETE}\n${GOAL_CONTRACT_COMPLETE}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.duplicate"]);
    expect(result.violations[0]!.message).toContain("duplicate ## Goal Contract section");
    expect(result.violations[0]!.fix).toContain("remove the second ## Goal Contract section");
  });

  test("a duplicate Goal Contract part refuses naming the part", () => {
    const section = GOAL_CONTRACT_COMPLETE.replace("### Target users", "### Goal\n\nA second, conflicting goal statement.\n\n### Target users");
    const result = planQualityBar(contractPlan(section));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.duplicate"]);
    expect(result.violations[0]!.message).toContain('duplicate Goal Contract part "### Goal"');
    expect(result.violations[0]!.fix).toContain("consolidate");
  });

  test("an unexpected level-three heading inside the section refuses naming it", () => {
    const section = GOAL_CONTRACT_COMPLETE.replace("### Non-goals", "### Priorities\n\nShip the gate.\n\n### Non-goals");
    const result = planQualityBar(contractPlan(section));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.heading"]);
    expect(result.violations[0]!.message).toContain('unexpected heading "### Priorities"');
    expect(result.violations[0]!.fix).toContain("remove");
  });

  // see skills/mstar-coding-behavior/references/comments.md - A Markdown ATX closing sequence is syntax,
  // not heading text, so a closed spelling names the same section and part.
  test("a duplicate Goal Contract section written with closing markers refuses naming the duplicate", () => {
    const result = planQualityBar(contractPlan(`${GOAL_CONTRACT_COMPLETE}\n## Goal Contract ##\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.duplicate"]);
    expect(result.violations[0]!.message).toContain("duplicate ## Goal Contract section");
  });

  test("a part heading written with closing markers fills the same part", () => {
    const section = GOAL_CONTRACT_COMPLETE.replace("### Non-goals", "### Non-goals ##");
    expect(planQualityBar(contractPlan(section)).violations.map((v) => v.code)).toEqual([]);
  });

  test.each([
    ["a fenced copy", "```markdown\n## Goal Contract\n\n### Goal\n\nA competing goal.\n```"],
    ["a commented copy", "<!--\n## Goal Contract\n\n### Goal\n\nA competing goal.\n-->"],
  ])("%s leaves the one visible contract admitting", (_label, copy) => {
    expect(planQualityBar(contractPlan(`${GOAL_CONTRACT_COMPLETE}\n${copy}\n`)).violations.map((v) => v.code)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// planQualityBar — criterion and task trace
// see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
// ---------------------------------------------------------------------------

describe("planQualityBar criterion trace", () => {
  const TRACE_HEADER = "| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|";

  /** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A six-part contract enumerating the goal items the trace maps. */
  function contract(behavior: string, signals: string): string {
    return `## Goal Contract

### Goal

Trace the plan.

### Target users

Plan authors.

### Expected behavior change

${behavior}

### Non-goals

Nothing past the trace.

### Success signals

${signals}

### Assumptions

The frontmatter reader stays the admission seam.
`;
  }

  const TWO_GOALS = contract("G1 changes the outcome and G2 carries the handoff.", "- G1: it works.\n- G2: it hands off.");
  const ONE_GOAL = contract("G1 changes the outcome.", "- G1: it works.");

  function tracePlan(body: string, declarations = TRACE_DECLARATIONS, surface = "none", cadence = "final"): string {
    return planFrontMatter("20991231-example-plan", body, { execution: "inline", goal_contract: "" })
      .replace(/^verification_surface: none$/m, `verification_surface: ${surface}`)
      .replace(/^verification_cadence: final$/m, `verification_cadence: ${cadence}`)
      .replace(/^goal_contract_.*$\n?/gm, "")
      .replace("status: InProgress", `status: InProgress\n${declarations}`);
  }

  function table(rows: readonly string[]): string {
    return `## Acceptance Criteria\n\n${TRACE_HEADER}\n${rows.join("\n")}\n`;
  }

  function task(number: number, satisfies: string | null): string {
    return `### Task ${number}: Trace the gate\n\n**Effort:** XS\n\n${satisfies === null ? "" : `Satisfies: ${satisfies}\n`}\n`;
  }

  const VALID_ROWS = [
    "| AC-1 | r1 | G1 | contract-integration | N/A | Parses the table. |",
    "| AC-2 | r1 | G1 | trace | N/A | Refuses a gap. |",
    "| AC-3 | r1 | G2 | screenshot/video | p1 | Shows the handoff. |",
    "| AC-4 | r1 | G2 | manual checklist | N/A | Checks the trace. |",
  ];

  /** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A plan whose criterion declares
   * `screenshot/video` declares the confirmed prototype revision that criterion names. */
  const TRACE_DECLARATIONS = [GOAL_CONTRACT_DECLARATIONS, "prototype_revision: p1", "prototype_confirmation: owner-confirmed"].join("\n");
  /** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Only visual-e2e owes a capture, so it is the one
   * mode that also declares the owner's mode confirmation. */
  const VISUAL_DECLARATIONS = [TRACE_DECLARATIONS, "verification_confirmation: owner-confirmed"].join("\n");

  function visualTracePlan(body: string): string {
    return tracePlan(body, VISUAL_DECLARATIONS, "visual");
  }

  test("a six-column table with valid evidence types and traced tasks admits", () => {
    const body = `${TWO_GOALS}\n${table(VALID_ROWS)}\n## Tasks\n\n${task(1, "AC-1, AC-2")}\n${task(2, "AC-3, AC-4")}`;
    expect(planQualityBar(visualTracePlan(body)).violations).toEqual([]);
  });

  test("a fenced criterion table satisfies nothing", () => {
    const body = `${TWO_GOALS}\n\`\`\`markdown\n${table(VALID_ROWS)}\`\`\`\n## Tasks\n\n${task(1, "AC-1")}`;
    expect(planQualityBar(tracePlan(body)).violations.map((v) => v.code)).toEqual(["lint.plan.trace.table"]);
  });

  test("a commented criterion table satisfies nothing", () => {
    const body = `${TWO_GOALS}\n<!--\n${table(VALID_ROWS)}-->\n`;
    expect(planQualityBar(tracePlan(body)).violations.map((v) => v.code)).toEqual(["lint.plan.trace.table"]);
  });

  test("a fenced malformed example neither adds a criterion nor violates", () => {
    const example = "\n```markdown\n| AC-9 | r9 | G9 | bogus | N/A | ignored |\n```\n";
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}${example}`)).violations).toEqual([]);
  });

  test("a commented malformed row neither adds a row nor violates", () => {
    const rows = [...VALID_ROWS, "<!-- | AC-9 | r9 | G9 | bogus | N/A | ignored | -->"];
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`)).violations).toEqual([]);
  });

  test("a commented Satisfies line does not trace the task", () => {
    const taskBlock = `### Task 1: Trace the gate\n\n**Effort:** XS\n\n<!--\nSatisfies: AC-1\n-->\n`;
    const body = `${TWO_GOALS}\n${table(VALID_ROWS)}\n## Tasks\n\n${taskBlock}`;
    const result = planQualityBar(visualTracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.task"]);
    expect(result.violations[0]!.message).toContain("Task 1");
  });

  test("a plan enumerating goal items without a criterion table refuses", () => {
    const body = `${TWO_GOALS}\n## Tasks\n\n${task(1, "AC-1")}`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.table"]);
    expect(result.violations[0]!.fix).toContain("## Acceptance Criteria");
  });

  test("a reordered or incomplete header refuses naming the six columns", () => {
    const body = `${TWO_GOALS}\n## Acceptance Criteria\n\n| ID | Goal items | Contract revision | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|\n| AC-1 | G1 | r1 | contract-integration | N/A | Fine. |\n`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.table"]);
    expect(result.violations[0]!.message).toContain("Contract revision");
    expect(result.violations[0]!.message).toContain("Goal items");
  });

  // see https://spec.commonmark.org/0.31.2/#tables - The delimiter row is what makes pipe-delimited rows a table; a
  // header alone is a paragraph.
  test.each([
    ["no separator row", "| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |", "no separator row"],
    ["a two-dash separator row", "|--|--|--|--|--|--|\n| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |", "malformed"],
    ["a five-cell separator row", "|---|---|---|---|---|\n| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |", "different cell count"],
  ])("a criterion table with %s refuses", (_label, block, detail) => {
    const body = `${TWO_GOALS}\n## Acceptance Criteria\n\n${TRACE_HEADER.split("\n")[0]}\n${block}\n`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.table"]);
    expect(result.violations[0]!.message).toContain(detail);
  });

  // see https://spec.commonmark.org/0.31.2/#tables - Trailing content after the closing pipe is another cell, so the raw
  // row has seven cells even though the visible comment-stripped text reads as six dash cells.
  test("an HTML comment after the separator row refuses, and the bare row admits", () => {
    const row = "| AC-1 | r1 | G1 | contract-integration | N/A | Parses the table. |";
    const body = `${ONE_GOAL}\n## Acceptance Criteria\n\n${TRACE_HEADER.split("\n")[0]}\n|---|---|---|---|---|---| <!-- generated -->\n${row}\n`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.table"]);
    expect(result.violations[0]!.message).toContain("different cell count");
    expect(planQualityBar(tracePlan(`${ONE_GOAL}\n## Acceptance Criteria\n\n${TRACE_HEADER}\n${row}\n`)).violations).toEqual([]);
  });

  // see https://spec.commonmark.org/0.31.2/#tables - `\|` is cell content, so a five-cell header cannot borrow the sixth
  // column by spelling the pipe inside one cell.
  test("an escaped pipe inside a header cell cannot stand in for the sixth column", () => {
    const header = "| ID\\|Contract revision | Goal items | Evidence type | Prototype revision | Definition |";
    const row = "| AC-1 | r1 | G1 | contract-integration | N/A | Parses the table. |";
    const body = `${ONE_GOAL}\n## Acceptance Criteria\n\n${header}\n|---|---|---|---|---|\n${row}\n`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.table"]);
    expect(result.violations[0]!.message).toContain("six columns");
    expect(planQualityBar(tracePlan(`${ONE_GOAL}\n## Acceptance Criteria\n\n${TRACE_HEADER}\n${row}\n`)).violations).toEqual([]);
  });

  // see packages/engine/src/domains/workflow/sdd.ts (taskBrief) - Every admitted task is addressable by its number.
  test("two task blocks declaring one number refuse naming both headings", () => {
    const blocks = `### Task 1: first\n\nSatisfies: AC-1\n\n### Task 2: second\n\nSatisfies: AC-2\n\n### Task 1: again\n\nSatisfies: AC-3\n`;
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n${blocks}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.task"]);
    expect(result.violations[0]!.message).toContain('"Task 1: first"');
    expect(result.violations[0]!.message).toContain('"Task 1: again"');
    expect(result.violations[0]!.fix).toContain("renumber");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The fixture's default criterion row repeats the
  // declared revision, so a renewed fixture admits without overriding the contract body.
  test("the default fixture row follows a renewed contract revision", () => {
    const plan = planFrontMatter("20991231-example-plan", "# Plan\n", {
      goal_contract_revision: "r2",
      goal_contract_confirmed_revision: "r2",
    });
    expect(planQualityBar(plan).violations).toEqual([]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A fixture override is declared verbatim, so an
  // empty or invalid prototype declaration reaches the gate as the invalid variant instead of defaulting to confirmed.
  test("an explicit empty or invalid prototype declaration stays declared and is refused", () => {
    for (const surface of ["visual", "behavioral"]) {
      const emptyRevision = planFrontMatter("20991231-example-plan", "# Plan\n", {
        verification_surface: surface,
        verification_confirmation: "owner-confirmed",
        prototype_revision: "",
        prototype_confirmation: "owner-confirmed",
      });
      expect(emptyRevision).toMatch(/^prototype_revision: *$/m);
      expect(planQualityBar(emptyRevision).violations.map((v) => v.code)).toContain("lint.plan.frontmatter.invalid");

      const invalidConfirmation = planFrontMatter("20991231-example-plan", "# Plan\n", {
        verification_surface: surface,
        verification_confirmation: "owner-confirmed",
        prototype_revision: "p2",
        prototype_confirmation: "draft",
      });
      expect(invalidConfirmation).toContain("prototype_confirmation: draft");
      expect(planQualityBar(invalidConfirmation).violations.map((v) => v.code)).toContain("lint.plan.frontmatter.invalid");

      const emptyConfirmation = planFrontMatter("20991231-example-plan", "# Plan\n", {
        verification_surface: surface,
        verification_confirmation: "owner-confirmed",
        prototype_revision: "p2",
        prototype_confirmation: "",
      });
      expect(emptyConfirmation).toMatch(/^prototype_confirmation: *$/m);
      expect(planQualityBar(emptyConfirmation).violations.map((v) => v.code)).toContain("lint.plan.frontmatter.missing");
    }
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The nonblank rule reaches direct
  // planQualityBar callers through the shared schema pass: omission stays optional, a declared blank line refuses.
  test.each(["none", "behavioral"])("%s refuses an explicitly blank prototype revision", (surface) => {
    for (const revision of ["", "   ", '""', '"   "']) {
      const plan = planFrontMatter("20991231-example-plan", "# Plan\n", {
        verification_surface: surface,
        ...(surface === "none" ? {} : { verification_confirmation: "owner-confirmed" }),
        prototype_revision: revision,
        prototype_confirmation: "owner-confirmed",
      });
      const violation = planQualityBar(plan).violations.find((v) => v.code === "lint.plan.frontmatter.invalid");
      expect(violation?.message).toContain("prototype_revision");
    }
  });

  test("a none plan without a prototype declaration stays admitted", () => {
    expect(planQualityBar(planFrontMatter("20991231-example-plan", "# Plan\n", { verification_surface: "none" })).violations).toEqual([]);
  });

  test.each(["none", "behavioral"])("%s admits a quoted prototype revision id", (surface) => {
    const plan = planFrontMatter("20991231-example-plan", "# Plan\n", {
      verification_surface: surface,
      ...(surface === "none" ? {} : { verification_confirmation: "owner-confirmed" }),
      prototype_revision: '"1.10"',
      prototype_confirmation: "owner-confirmed",
    });
    expect(planQualityBar(plan).violations).toEqual([]);
  });

  test("a nonvisual fixture emits the prototype overrides it is given and the gate judges them", () => {
    const declared = planFrontMatter("20991231-example-plan", "# Plan\n", {
      verification_surface: "none",
      prototype_revision: "p7",
      prototype_confirmation: "owner-confirmed",
    });
    expect(declared).toContain("prototype_revision: p7");
    expect(planQualityBar(declared).violations).toEqual([]);

    const emptyRevision = planFrontMatter("20991231-example-plan", "# Plan\n", {
      verification_surface: "none",
      prototype_revision: "",
      prototype_confirmation: "owner-confirmed",
    });
    expect(emptyRevision).toMatch(/^prototype_revision: *$/m);
    expect(planQualityBar(emptyRevision).violations.map((v) => v.code)).toContain("lint.plan.frontmatter.invalid");
  });

  test("a duplicate criterion id refuses naming it", () => {
    const rows = VALID_ROWS.slice(0, 3).concat("| AC-1 | r1 | G2 | contract-integration | N/A | Repeated. |");
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.criterion"]);
    expect(result.violations[0]!.message).toContain("AC-1");
  });

  test("a criterion repeating a different contract revision refuses naming it", () => {
    const rows = VALID_ROWS.slice(1).concat("| AC-5 | r2 | G1 | contract-integration | N/A | Stale. |");
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.revision"]);
    expect(result.violations[0]!.message).toContain("AC-5");
    expect(result.violations[0]!.message).toContain("r2");
  });

  test("a criterion with no goal item refuses naming it", () => {
    const rows = ["| AC-1 | r1 | G1 | contract-integration | N/A | Traced. |", "| AC-2 | r1 |  | contract-integration | N/A | Untraced. |"];
    const result = planQualityBar(tracePlan(`${ONE_GOAL}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.goal"]);
    expect(result.violations[0]!.message).toContain("AC-2");
  });

  test("a criterion naming an unknown goal item refuses naming it and the goal", () => {
    const rows = VALID_ROWS.concat("| AC-5 | r1 | G9 | contract-integration | N/A | Unknown. |");
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.goal"]);
    expect(result.violations[0]!.message).toContain("AC-5");
    expect(result.violations[0]!.message).toContain("G9");
  });

  test.each([
    ["missing", "  ", "has no evidence type"],
    ["invalid", "unit test", "invalid evidence type"],
  ])("a criterion with a %s evidence type refuses naming it", (_label, evidence, detail) => {
    const rows = VALID_ROWS.slice(1).concat(`| AC-5 | r1 | G1 | ${evidence} | N/A | Evidence. |`);
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.evidence"]);
    expect(result.violations[0]!.message).toContain("AC-5");
    expect(result.violations[0]!.message).toContain(detail);
  });

  test("an enumerated goal item without a criterion refuses naming it", () => {
    const rows = ["| AC-1 | r1 | G1 | contract-integration | N/A | Cover G1 only. |"];
    const result = planQualityBar(tracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.uncovered"]);
    expect(result.violations[0]!.message).toContain("G2");
  });

  test("a task with no Satisfies line refuses naming the task", () => {
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n## Tasks\n\n${task(1, null)}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.task"]);
    expect(result.violations[0]!.message).toContain("Task 1");
    expect(result.violations[0]!.fix).toContain("Satisfies:");
  });

  test("a task naming an unknown criterion refuses naming the task and the id", () => {
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n## Tasks\n\n${task(1, "AC-1, AC-9")}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.satisfies"]);
    expect(result.violations[0]!.message).toContain("Task 1");
    expect(result.violations[0]!.message).toContain("AC-9");
  });

  // see packages/engine/src/domains/workflow/sdd.ts (taskBrief, planTaskNumbers) - SDD slices a task from any heading
  // level, so `## Task 1` and `#### Task 1` owe the same Satisfies declaration a `###` task owes.
  test("a level-two task heading with no Satisfies line refuses naming the task", () => {
    const block = "## Task 1: Trace the gate\n\n**Effort:** XS\n";
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n${block}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.task"]);
    expect(result.violations[0]!.message).toContain("Task 1");
  });

  test("a level-four task heading naming an unknown criterion refuses", () => {
    const block = "#### Task 1: Trace the gate\n\n**Effort:** XS\n\nSatisfies: AC-9\n";
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n${block}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.satisfies"]);
    expect(result.violations[0]!.message).toContain("Task 1");
    expect(result.violations[0]!.message).toContain("AC-9");
  });

  test("a nested heading inside a task keeps the Satisfies line that follows it", () => {
    const block = "### Task 1: Trace the gate\n\n#### Notes\n\nSatisfies: AC-1\n";
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n${block}`)).violations).toEqual([]);
  });

  test("a level-four task heading closes the previous task block", () => {
    const block = `### Task 1: Trace the gate\n\nSatisfies: AC-9\n\n#### Task 2: Second\n\nSatisfies: AC-1\n`;
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n${block}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.satisfies"]);
    expect(result.violations[0]!.message).toContain("Task 1");
    expect(result.violations[0]!.message).toContain("AC-9");
  });

  // see packages/engine/src/domains/workflow/sdd.ts (planTaskNumbers, taskBrief) - The SDD number run ends at the first
  // non-digit, so `Task 1_setup` is task 1 there and its heading closes the previous task block.
  test("an underscore-suffixed task heading is a task 1 block and closes the previous task", () => {
    const block = `### Task 1: Trace the gate\n\n**Effort:** XS\n\n## Task 2_setup: Bootstrap\n\nSatisfies: AC-1\n`;
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n${block}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.task"]);
    expect(result.violations[0]!.message).toContain("Task 1");
  });

  // see packages/engine/src/domains/workflow/sdd.ts (planTaskNumbers, taskBrief) - SDD accepts more than six leading
  // `#` characters, so a deeper heading is the same task block.
  test("a task heading with more than six leading hashes refuses without a Satisfies line", () => {
    const block = "####### Task 1: Trace the gate\n\n**Effort:** XS\n";
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n${block}`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.task"]);
    expect(result.violations[0]!.message).toContain("Task 1");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A code span's contents are literal, so a
  // backtick-delimited space states no criterion prose.
  test("a whitespace-only code-span definition refuses naming the criterion", () => {
    const rows = VALID_ROWS.slice(1).concat("| AC-5 | r1 | G1 | contract-integration | N/A | ` ` |");
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.definition"]);
    expect(result.violations[0]!.message).toContain("AC-5");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A prose-only contract enumerates no goal, so
  // neither the criterion map nor a task trace can exist; the plan refuses instead of admitting an untraced lock.
  test("a complete contract with no goal enumeration and no criterion table refuses", () => {
    const body = `${contract("An incomplete contract refuses admission.", "Admission refuses a missing part.")}\n## Tasks\n\n${task(1, "AC-1")}`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.enumeration", "lint.plan.trace.table"]);
    expect(result.violations[0]!.fix).toContain("G1");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Only a goal item's own list item declares it;
  // a mention inside another item's prose neither adds a goal nor makes a criterion that names it known.
  test("a prose goal mention declares nothing and cannot be claimed by a criterion", () => {
    const body = `${contract("- **G2:** supersedes the old G1 behavior.", "- **G2:** it hands off.")}\n${table([
      "| AC-1 | r1 | G2 | contract-integration | N/A | Traces G2 only. |",
      "| AC-2 | r1 | G1 | contract-integration | N/A | Claims the mentioned G1. |",
    ])}`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.goal"]);
    expect(result.violations[0]!.message).toContain("AC-2");
    expect(result.violations[0]!.message).toContain("G1");
    expect(result.violations[0]!.message).not.toContain('"G2"');
  });

  test("a criterion with a blank definition refuses naming the criterion", () => {
    const rows = VALID_ROWS.slice(1).concat("| AC-5 | r1 | G1 | contract-integration | N/A |  |");
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.definition"]);
    expect(result.violations[0]!.message).toContain("AC-5");
    expect(result.violations[0]!.fix).toContain("Definition column");
  });

  test("a fenced Goal Contract example adds no trace violation beyond the contract refusal", () => {
    const body = `\`\`\`markdown\n${TWO_GOALS}${table(VALID_ROWS)}\`\`\`\n`;
    const result = planQualityBar(tracePlan(body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.goal-contract.missing"]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A capture belongs to the owner-confirmed
  // visual-e2e mode alone: another declared mode owes no capture task, so its screenshot/video row refuses instead.
  test.each(["behavioral", "none"])("a %s plan declaring a screenshot/video criterion refuses the surface", (surface) => {
    const declarations = surface === "behavioral" ? VISUAL_DECLARATIONS : TRACE_DECLARATIONS;
    const result = planQualityBar(tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, declarations, surface));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.prototype.mode"]);
    expect(result.violations[0]!.message).toContain(`"${surface}"`);
    expect(result.violations[0]!.message).toContain("visual surface");
    expect(result.violations[0]!.fix).toContain("verification_surface: visual");
  });

  test("a visual plan with a confirmed prototype admits its screenshot/video criterion", () => {
    expect(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, VISUAL_DECLARATIONS, "visual")).violations).toEqual([]);
  });

  test.each(["behavioral", "none"])("a %s plan declaring only nonvisual criteria admits its confirmed prototype baseline", (surface) => {
    const rows = VALID_ROWS.filter((row) => !row.includes("screenshot/video"));
    const declarations = surface === "behavioral" ? VISUAL_DECLARATIONS : TRACE_DECLARATIONS;
    expect(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(rows)}\n`, declarations, surface)).violations).toEqual([]);
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A visual plan owes the prototype revision
  // its capture is judged against; the schema and the baseline check name the same missing declaration.
  test("a visual criterion under the visual surface without a declared prototype revision refuses naming the declaration", () => {
    const declarations = [GOAL_CONTRACT_DECLARATIONS, "verification_confirmation: owner-confirmed"].join("\n");
    const result = planQualityBar(tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, declarations, "visual"));
    // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - visual-e2e owes both the revision and its
    // confirmation, so the schema names both before the baseline check names the same declaration.
    expect(result.violations.map((v) => v.code)).toEqual([
      "lint.plan.frontmatter.missing",
      "lint.plan.frontmatter.missing",
      "lint.plan.prototype.declaration",
    ]);
    expect(result.violations[0]!.message).toContain("prototype_revision");
    expect(result.violations[2]!.fix).toContain("prototype_confirmation: owner-confirmed");
  });

  test("a declared prototype revision without owner confirmation refuses naming it", () => {
    const declarations = [GOAL_CONTRACT_DECLARATIONS, "verification_confirmation: owner-confirmed", "prototype_revision: p1"].join("\n");
    const result = planQualityBar(tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, declarations, "visual"));
    // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The declared revision owes its confirmation in the
    // front matter itself, so the schema refusal and the baseline refusal name the same missing declaration.
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.missing", "lint.plan.prototype.confirmation"]);
    expect(result.violations[1]!.message).toContain("p1");
    expect(result.violations[1]!.fix).toContain("prototype_confirmation: owner-confirmed");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A declared revision is the acceptance baseline
  // whatever frontend mode the plan declares, so a plan judging no capture still owes its owner confirmation.
  test("an N/A plan declaring an unconfirmed prototype revision refuses it", () => {
    const rows = VALID_ROWS.filter((row) => !row.includes("screenshot/video"));
    const result = planQualityBar(tracePlan(`${TWO_GOALS}\n${table(rows)}\n`, [GOAL_CONTRACT_DECLARATIONS, "prototype_revision: p1"].join("\n")));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.missing", "lint.plan.prototype.confirmation"]);
    expect(result.violations[1]!.message).toContain("p1");
  });

  test.each([
    ["another revision", "p2", "p2"],
    ["no revision", " ", "(none)"],
  ])("a visual criterion naming %s refuses naming the criterion", (_label, cell, detail) => {
    const rows = VALID_ROWS.map((row) => (row === VALID_ROWS[2] ? `| AC-3 | r1 | G2 | screenshot/video | ${cell} | Shows the handoff. |` : row));
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.prototype.criterion"]);
    expect(result.violations[0]!.message).toContain("AC-3");
    expect(result.violations[0]!.message).toContain(detail);
    expect(result.violations[0]!.fix).toContain('"p1"');
  });

  test.each(["hermetic-e2e", "contract-integration", "invariant-unit"])("a criterion with evidence type %s admits", (evidence) => {
    const rows = VALID_ROWS.map((row) => (row === VALID_ROWS[0] ? `| AC-1 | r1 | G1 | ${evidence} | N/A | Parses the table. |` : row));
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`)).violations).toEqual([]);
  });

  test("a criterion with retired evidence type test refuses naming the replacement values", () => {
    const rows = VALID_ROWS.slice(1).concat("| AC-5 | r1 | G1 | test | N/A | Legacy row. |");
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.trace.evidence"]);
    expect(result.violations[0]!.message).toContain("AC-5");
    expect(result.violations[0]!.message).toContain("test");
    for (const replacement of ["hermetic-e2e", "contract-integration", "invariant-unit"]) {
      expect(result.violations[0]!.message).toContain(replacement);
      expect(result.violations[0]!.fix).toContain(replacement);
    }
  });

  test.each(["hermetic-e2e", "contract-integration", "invariant-unit", "trace", "manual checklist"])("a %s criterion naming a prototype revision refuses", (evidence) => {
    const rows = VALID_ROWS.map((row) => (row === VALID_ROWS[0] ? `| AC-1 | r1 | G1 | ${evidence} | p1 | Parses the table. |` : row));
    const result = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(rows)}\n`));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.prototype.nonvisual"]);
    expect(result.violations[0]!.message).toContain("AC-1");
    expect(result.violations[0]!.fix).toContain("N/A");
  });

  test("rollout_safety feature-flagged requires hermetic-e2e and refuses contract-integration alone", () => {
    const validRows = VALID_ROWS.map((row) => (row === VALID_ROWS[0] ? "| AC-1 | r1 | G1 | hermetic-e2e | N/A | Flagged path. |" : row));
    const valid = tracePlan(`${TWO_GOALS}\n${table(validRows)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: feature-flagged`, "visual");
    expect(planQualityBar(valid).violations).toEqual([]);

    const contractOnly = [
      "| AC-1 | r1 | G1 | contract-integration | N/A | Contract only. |",
      "| AC-2 | r1 | G2 | manual checklist | N/A | Manual check. |",
    ];
    const invalid = tracePlan(`${TWO_GOALS}\n${table(contractOnly)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: feature-flagged`, "visual");
    const result = planQualityBar(invalid);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);
    expect(result.violations[0]!.message).toContain("hermetic-e2e");
    expect(result.violations[0]!.fix).toContain("hermetic-e2e");
  });

  test("rollout_safety reversible-migration requires contract-integration and a rollback probe", () => {
    const validRows = VALID_ROWS.map((row) =>
      row === VALID_ROWS[0] ? "| AC-1 | r1 | G1 | contract-integration | N/A | Migrates schema and runs rollback probe. |" : row,
    );
    const valid = tracePlan(`${TWO_GOALS}\n${table(validRows)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual");
    expect(planQualityBar(valid).violations).toEqual([]);

    const missingBoth = [
      "| AC-1 | r1 | G1 | trace | N/A | Trace only. |",
      "| AC-2 | r1 | G2 | manual checklist | N/A | Manual check. |",
    ];
    const invalid = tracePlan(`${TWO_GOALS}\n${table(missingBoth)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual");
    const result = planQualityBar(invalid);
    expect(result.violations.map((v) => v.code)).toEqual([
      "lint.plan.rollout-safety.evidence",
      "lint.plan.rollout-safety.evidence",
    ]);
    expect(result.violations.map((v) => v.message).join(" ")).toContain("contract-integration");
    expect(result.violations.map((v) => v.message).join(" ")).toContain("rollback");
  });

  test("rollout_safety irreversible-contract requires contract-integration, hermetic-e2e, and Ability-to-Fail proof", () => {
    const validRows = [
      "| AC-1 | r1 | G1 | contract-integration | N/A | Contract with Ability-to-Fail proof. |",
      "| AC-2 | r1 | G2 | hermetic-e2e | N/A | Isolated end-to-end journey. |",
    ];
    const valid = tracePlan(`${TWO_GOALS}\n${table(validRows)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual");
    expect(planQualityBar(valid).violations).toEqual([]);

    const missingAll = [
      "| AC-1 | r1 | G1 | trace | N/A | Trace only. |",
      "| AC-2 | r1 | G2 | manual checklist | N/A | Manual check. |",
    ];
    const invalid = tracePlan(`${TWO_GOALS}\n${table(missingAll)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual");
    const result = planQualityBar(invalid);
    expect(result.violations.map((v) => v.code)).toEqual([
      "lint.plan.rollout-safety.evidence",
      "lint.plan.rollout-safety.evidence",
    ]);
    expect(result.violations[0]!.message).toContain("contract-integration");
    expect(result.violations[0]!.message).toContain("hermetic-e2e");
    expect(result.violations[1]!.message).toContain("Ability-to-Fail");
  });

  test("rollout_safety rejects Non-goals disclaimers, empty headings, and bare labels", () => {
    const revRows = VALID_ROWS.map((row) =>
      row === VALID_ROWS[0] ? "| AC-1 | r1 | G1 | contract-integration | N/A | Migrates schema cleanly. |" : row,
    );
    const nonGoalsRollback = `${TWO_GOALS}\n\n## Non-goals\n\n- Rollback is out of scope.\n\n${table(revRows)}\n`;
    const r1 = planQualityBar(tracePlan(nonGoalsRollback, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual"));
    expect(r1.violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);
    expect(r1.violations[0]!.message).toContain("rollback");

    const emptyHeadingRollback = `${TWO_GOALS}\n\n## Rollback probe\n\n${table(revRows)}\n`;
    const r2 = planQualityBar(tracePlan(emptyHeadingRollback, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual"));
    expect(r2.violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);

    const naRollback = `${TWO_GOALS}\n\n## Architecture\n\n- Rollback probe: N/A\n\n${table(revRows)}\n`;
    const r3 = planQualityBar(tracePlan(naRollback, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual"));
    expect(r3.violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);

    const irrRows = [
      "| AC-1 | r1 | G1 | contract-integration | N/A | Cross-module contract. |",
      "| AC-2 | r1 | G2 | hermetic-e2e | N/A | Isolated end-to-end journey. |",
    ];
    const emptyAtfHeading = `${TWO_GOALS}\n\n## Ability-to-Fail\n\n${table(irrRows)}\n`;
    const r4 = planQualityBar(tracePlan(emptyAtfHeading, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual"));
    expect(r4.violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);
    expect(r4.violations[0]!.message).toContain("Ability-to-Fail");

    const bareAtfLabel = `${TWO_GOALS}\n\n## Architecture\n\n- Ability-to-Fail:\n\n${table(irrRows)}\n`;
    const r5 = planQualityBar(tracePlan(bareAtfLabel, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual"));
    expect(r5.violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);

    const deferredAtf = `${TWO_GOALS}\n\n## Architecture\n\n- Ability-to-Fail proof is deferred.\n\n${table(irrRows)}\n`;
    const r6 = planQualityBar(tracePlan(deferredAtf, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual"));
    expect(r6.violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);

    for (const line of [
      "- Rollback probe (N/A)",
      "- Rollback probe will be deferred.",
      "- Without a rollback plan",
      "We are shipping without a rollback plan.",
      "shipping without a rollback plan",
    ]) {
      const res = planQualityBar(tracePlan(`${TWO_GOALS}\n\n## Architecture\n\n${line}\n\n${table(revRows)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual"));
      expect(res.violations.map((v) => v.code), line).toEqual(["lint.plan.rollout-safety.evidence"]);
    }

    const midSentenceNoAtf = `${TWO_GOALS}\n\n## Architecture\n\nDeploying with no Ability-to-Fail proof.\n\n${table(irrRows)}\n`;
    expect(planQualityBar(tracePlan(midSentenceNoAtf, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual")).violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);

    const omittedAtf = `${TWO_GOALS}\n\n## Architecture\n\n- Ability-to-Fail proof is intentionally omitted.\n\n${table(irrRows)}\n`;
    expect(planQualityBar(tracePlan(omittedAtf, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual")).violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);

    const negatedRev = `${TWO_GOALS}\n\n## Architecture\n\n- Rollback is never deferred.\n\n${table(revRows)}\n`;
    expect(planQualityBar(tracePlan(negatedRev, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual")).violations).toEqual([]);

    const negatedAtf = `${TWO_GOALS}\n\n## Architecture\n\n- Ability-to-Fail proof is not omitted.\n\n${table(irrRows)}\n`;
    expect(planQualityBar(tracePlan(negatedAtf, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual")).violations).toEqual([]);

    const concreteNoneWithoutRev = `${TWO_GOALS}\n\n## Architecture\n\n- Rollback migration without data loss; none of the existing rows are dropped.\n\n${table(revRows)}\n`;
    expect(planQualityBar(tracePlan(concreteNoneWithoutRev, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual")).violations).toEqual([]);

    const noRollbackErrors = `${TWO_GOALS}\n\n## Architecture\n\n- Rollback probe: restore the snapshot, restart v1, and verify no rollback errors are logged.\n\n${table(revRows)}\n`;
    expect(planQualityBar(tracePlan(noRollbackErrors, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual")).violations).toEqual([]);

    const noRollbackResidue = `${TWO_GOALS}\n\n## Rollback probe\n\nMigrate back with no rollback residue: restore the v1 snapshot and verify row counts.\n\n${table(revRows)}\n`;
    expect(planQualityBar(tracePlan(noRollbackResidue, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual")).violations).toEqual([]);

    const noAtfBypass = `${TWO_GOALS}\n\n## Ability-to-Fail\n\nBreak the guard with no Ability-to-Fail bypass and confirm the contract fails.\n\n${table(irrRows)}\n`;
    expect(planQualityBar(tracePlan(noAtfBypass, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual")).violations).toEqual([]);
  });

  test("rollout_safety accepts filled Rollback probe and Ability-to-Fail sections without repeating the keyword", () => {
    const revRows = VALID_ROWS.map((row) =>
      row === VALID_ROWS[0] ? "| AC-1 | r1 | G1 | contract-integration | N/A | Migrates schema cleanly. |" : row,
    );
    const filledRollback = `${TWO_GOALS}\n\n## Rollback probe\n\nRestore the snapshot, restart v1, and check that old clients can read their rows.\n\n${table(revRows)}\n`;
    expect(planQualityBar(tracePlan(filledRollback, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual")).violations).toEqual([]);

    const irrRows = [
      "| AC-1 | r1 | G1 | contract-integration | N/A | Cross-module contract. |",
      "| AC-2 | r1 | G2 | hermetic-e2e | N/A | Isolated end-to-end journey. |",
    ];
    const filledAtf = `${TWO_GOALS}\n\n## Ability-to-Fail\n\nBreak the guard condition, confirm the contract turns red, then restore it.\n\n${table(irrRows)}\n`;
    expect(planQualityBar(tracePlan(filledAtf, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual")).violations).toEqual([]);

    const naInsideSection = `${TWO_GOALS}\n\n## Rollback probe\n\n- N/A\n\n${table(revRows)}\n`;
    expect(planQualityBar(tracePlan(naInsideSection, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual")).violations.map((v) => v.code)).toEqual(["lint.plan.rollout-safety.evidence"]);
  });

  test("rollout_safety accepts concrete probes containing none/without and table rows without trailing pipes", () => {
    const revNoTrailingPipe = [
      "| AC-1 | r1 | G1 | contract-integration | N/A | Rollback restores v1 leaving none of the new columns",
      "| AC-2 | r1 | G2 | manual checklist | N/A | Checks docs.",
    ];
    expect(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(revNoTrailingPipe)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: reversible-migration`, "visual")).violations).toEqual([]);

    const irrWithWithout = [
      "| AC-1 | r1 | G1 | contract-integration | N/A | Ability-to-Fail turns red on broken variant without editing prod",
      "| AC-2 | r1 | G2 | hermetic-e2e | N/A | Isolated end-to-end journey.",
    ];
    expect(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(irrWithWithout)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: irreversible-contract`, "visual")).violations).toEqual([]);
  });

  test("an invalid rollout_safety value refuses with lint.plan.frontmatter.invalid naming valid enum values", () => {
    const plan = tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, `${VISUAL_DECLARATIONS}\nrollout_safety: yolo`, "visual");
    const result = planQualityBar(plan);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.invalid"]);
    for (const mode of ["feature-flagged", "reversible-migration", "irreversible-contract"]) {
      expect(result.violations[0]!.message).toContain(mode);
      expect(result.violations[0]!.fix).toContain(mode);
    }
  });

  test("omitting rollout_safety admits", () => {
    const plan = visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`);
    expect(plan).not.toContain("rollout_safety:");
    expect(planQualityBar(plan).violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// planQualityBar — orthogonal verification cadence sections
// see skills/mstar-phase-gates/references/verification.md
// ---------------------------------------------------------------------------

describe("planQualityBar verification cadence", () => {
  const ASYNC_SECTION = [
    "## Async Verification",
    "",
    "- base_sha: base-sha-1",
    "- bootstrap: bun run build",
    "- probe: bun test",
    "- scenarios: S1",
    "- redaction: none",
  ].join("\n");

  function cadencePlan(surface: string, cadence: string, body: string, extra: Record<string, string> = {}): string {
    return planFrontMatter("20991231-cadence-plan", body, {
      verification_surface: surface,
      verification_confirmation: "owner-confirmed",
      verification_cadence: cadence,
      ...extra,
    });
  }

  test("sync-checkpoint requires ## Verification Checkpoints", () => {
    const result = planQualityBar(cadencePlan("behavioral", "sync-checkpoint", "# Plan\n"));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.verification.section"]);
    expect(result.violations[0]!.message).toContain("## Verification Checkpoints");
  });

  const TEMPLATE = readFileSync(join(import.meta.dir, "../../../skills/mstar-artifacts/templates/plan.main.md"), "utf8");
  function templateSection(name: string): string {
    const start = TEMPLATE.indexOf(`## ${name}\n`);
    const next = TEMPLATE.indexOf("\n## ", start + 1);
    return TEMPLATE.slice(start, next === -1 ? undefined : next);
  }

  test("the unfilled plan-template cadence sections do not satisfy validation", () => {
    const sync = planQualityBar(cadencePlan("behavioral", "sync-checkpoint", `${templateSection("Verification Checkpoints")}\n`));
    expect(sync.violations.map((v) => v.code)).toEqual(["lint.plan.verification.section"]);
    expect(sync.violations[0]!.message).toContain("no complete Verification Checkpoint record");

    const async = planQualityBar(cadencePlan("behavioral", "async-sidecar", `${templateSection("Async Verification")}\n`));
    expect(async.violations.map((v) => v.code)).toEqual(Array.from({ length: 5 }, () => "lint.plan.verification.field"));
    expect(async.violations.map((v) => v.message).join(" ")).toContain("base_sha");
  });

  test("empty or placeholder async-sidecar field values refuse", () => {
    const body = ASYNC_SECTION.replace("- base_sha: base-sha-1", "- base_sha: ").replace("- bootstrap: bun run build", "- bootstrap: <value>");
    const result = planQualityBar(cadencePlan("behavioral", "async-sidecar", body));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.verification.field", "lint.plan.verification.field"]);
    expect(result.violations.map((v) => v.message).join(" ")).toContain("base_sha");
    expect(result.violations.map((v) => v.message).join(" ")).toContain("bootstrap");
  });

  test("sync-checkpoint with a filled ## Verification Checkpoints admits", () => {
    const result = planQualityBar(cadencePlan("behavioral", "sync-checkpoint", "## Verification Checkpoints\n\n- CP1: goals=G1; probe=expected vs observed replay.\n"));
    expect(result.violations).toEqual([]);
  });

  test.each(["- CP1:", "- unrelated list item", "- CP1: goals=G1; probe=", "- CP1: goals=G1; probe=<value>"])(
    "a sync-checkpoint record %s refuses",
    (record) => {
      const result = planQualityBar(cadencePlan("behavioral", "sync-checkpoint", `## Verification Checkpoints\n\n${record}\n`));
      expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.verification.section"]);
    },
  );

  test("async-sidecar requires ## Async Verification and its five fields", () => {
    const missing = planQualityBar(cadencePlan("behavioral", "async-sidecar", "# Plan\n"));
    expect(missing.violations.map((v) => v.code)).toEqual(["lint.plan.verification.section"]);

    const incomplete = planQualityBar(cadencePlan("behavioral", "async-sidecar", ASYNC_SECTION.replace("- redaction: none", "")));
    expect(incomplete.violations.map((v) => v.code)).toEqual(["lint.plan.verification.field"]);
    expect(incomplete.violations[0]!.message).toContain("redaction");
  });

  test("async-sidecar with all five fields admits", () => {
    const result = planQualityBar(cadencePlan("behavioral", "async-sidecar", ASYNC_SECTION));
    expect(result.violations).toEqual([]);
  });

  test("behavioral can pair with async-sidecar without a prototype baseline", () => {
    const plan = cadencePlan("behavioral", "async-sidecar", ASYNC_SECTION);
    expect(plan).not.toContain("prototype_revision");
    expect(planQualityBar(plan).violations).toEqual([]);
  });

  test.each([
    ["sync-checkpoint", "## Verification Checkpoints\n\n- CP1: goals=G1; probe=expected vs observed replay.\n"],
    ["async-sidecar", ASYNC_SECTION],
  ])("visual can pair with %s when its prototype baseline is confirmed", (cadence, body) => {
    const result = planQualityBar(cadencePlan("visual", cadence, body));
    expect(result.violations).toEqual([]);
  });

  test("none with a non-final cadence refuses as an invalid combination", () => {
    const result = planQualityBar(planFrontMatter("20991231-cadence-plan", "# Plan\n", { verification_cadence: "async-sidecar" }));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.invalid"]);
    expect(result.violations[0]!.message).toContain("none permits only verification_cadence: final");
  });

  test("a development plan declaring external-e2e refuses", () => {
    const result = planQualityBar(cadencePlan("visual", "external-e2e", "# Plan\n"));
    expect(result.violations.map((v) => v.code)).toEqual(["lint.plan.frontmatter.invalid"]);
    expect(result.violations[0]!.message).toContain("external-e2e");
  });
});

// ---------------------------------------------------------------------------
// parseFrontmatter — delegated to the shared document-frontmatter reader:
// no continuation join, no bare unfenced body, BOM still stripped
// ---------------------------------------------------------------------------
// see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md

describe("parseFrontmatter (delegated reader)", () => {
  test("a skill front matter with the same shape parses through the delegated reader", () => {
    const fm = parseFrontmatter(FRONTMATTER_GOOD);
    expect(fm).not.toBeNull();
    expect(fm!.name).toBe("example-skill");
    expect(typeof fm!.description).toBe("string");
  });

  test("an indented description continuation refuses naming the document line", () => {
    const text = "---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n";
    try {
      parseFrontmatter(text);
      expect.unreachable("the continuation line must be refused");
    } catch (error) {
      expect(error).toBeInstanceOf(DocumentFrontmatterError);
      const failure = error as DocumentFrontmatterError;
      expect(failure.line).toBe(4);
      expect(failure.lineText).toBe("  continuation text joins nothing");
    }
  });
  test("leading blank lines do not shift the refusal line (T2-02 regression)", () => {
    const text = "\n\n---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n";
    try {
      parseFrontmatter(text);
      expect.unreachable("the continuation line must be refused");
    } catch (error) {
      expect(error).toBeInstanceOf(DocumentFrontmatterError);
      const failure = error as DocumentFrontmatterError;
      // The continuation sits on document line 6; the two stripped blank
      // lines must not leave the reader-relative line 4 reported.
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      expect(failure.line).toBe(6);
      expect(failure.lineText).toBe("  continuation text joins nothing");
      expect(failure.message).toContain("SKILL.md:6");
    }
  });


  test("a skill file with a BOM still parses", () => {
    const fm = parseFrontmatter("\uFEFF" + FRONTMATTER_GOOD);
    expect(fm).not.toBeNull();
    expect(fm!.name).toBe("example-skill");
  });

  test("a bare unfenced body no longer parses — null, as no fence is present", () => {
    expect(parseFrontmatter("name: example-skill\ndescription: Use when building X.\n")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// lintSkillFrontmatter — mstar-skill-authoring § Frontmatter Contract
// ---------------------------------------------------------------------------

describe("lintSkillFrontmatter", () => {
  test("ok for contract-compliant frontmatter (lowercase-hyphen name, third-person trigger description)", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_GOOD);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("missing frontmatter block → lint.frontmatter.missing", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_NO_BLOCK);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.missing"]);
  });

  test("missing name → lint.frontmatter.name.missing", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_NO_NAME);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.name.missing"]);
  });

  test("name not lowercase-hyphen → lint.frontmatter.name.format", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_BAD_NAME);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.name.format"]);
    expect(result.violations[0].message).toContain("Example_Skill");
  });

  test("missing description → lint.frontmatter.description.missing", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_NO_DESCRIPTION);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.description.missing"]);
  });

  test("first/second-person pronouns → lint.frontmatter.description.person", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_SECOND_PERSON);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.description.person"]);
    expect(result.violations[0].message).toContain("you");
  });

  test("quoted user utterances are exempt from the pronoun check (mstar-audit regression)", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_QUOTED_SPEECH);
    expect(result.ok).toBe(true);
  });

  test("workflow-summary verb start → lint.frontmatter.description.workflow", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_WORKFLOW_SUMMARY);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.description.workflow"]);
  });

  test("paragraph-length description → lint.frontmatter.description.workflow (length heuristic)", () => {
    const result = lintSkillFrontmatter(FRONTMATTER_LONG_DESCRIPTION);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.description.workflow"]);
  });

  test("current corpus regression: real-corpus Chinese description and mstar-design-md frontmatter pass", () => {
    expect(lintSkillFrontmatter(FRONTMATTER_REAL_ZH_DESCRIPTION).ok).toBe(true);
    expect(lintSkillFrontmatter(FRONTMATTER_REAL_DESIGN_MD).ok).toBe(true);
  });

  test.skipIf(CORPUS === null)(
    "real corpus: every skills/*/SKILL.md frontmatter passes (20-skill smoke, durable)",
    () => {
      const corpus = CORPUS as string;
      const failed: string[] = [];
      let checked = 0;
      for (const entry of readdirSync(corpus)) {
        const dir = join(corpus, entry);
        if (!statSync(dir).isDirectory()) continue;
        const skillMd = join(dir, "SKILL.md");
        if (!existsSync(skillMd)) continue;
        const frontmatter = /^---\r?\n[\s\S]*?\r?\n---/.exec(readFileSync(skillMd, "utf8"));
        if (frontmatter === null) continue;
        checked++;
        const result = lintSkillFrontmatter(frontmatter[0]);
        if (!result.ok) failed.push(`${entry}: ${result.violations.map((v) => v.code).join(", ")}`);
      }
      expect(checked).toBeGreaterThan(10);
      expect(failed).toEqual([]);
    },
  );

  test("all-caps US acronym and I/O are not pronoun false positives", () => {
    expect(lintSkillFrontmatter(FRONTMATTER_US_ACRONYM).ok).toBe(true);
    expect(lintSkillFrontmatter(FRONTMATTER_IO).ok).toBe(true);
  });
  test("T2-01: a list-valued name is a missing-field violation, never coerced or thrown", () => {
    const text = "---\nname:\n  - example-skill\ndescription: Use when building X.\n---\n";
    const result = lintSkillFrontmatter(text);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toContain("lint.frontmatter.name.missing");
    expect(result.violations.map((v) => v.code)).not.toContain("lint.frontmatter.name.format");
  });

  test("T2-01: a flow-list-valued description counts as missing", () => {
    const text = "---\nname: example-skill\ndescription: [Use when needed]\n---\n";
    const result = lintSkillFrontmatter(text);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toContain("lint.frontmatter.description.missing");
  });

  test("T2-01: a nested-map-valued name counts as missing instead of throwing", () => {
    const text = "---\nname:\n  nested: example-skill\ndescription: Use when building X.\n---\n";
    const result = lintSkillFrontmatter(text);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toContain("lint.frontmatter.name.missing");
  });

  test("T2-03: an unfenced skill input reports lint.frontmatter.missing with the violation detail", () => {
    const result = lintSkillFrontmatter("name: example-skill\ndescription: Use when building X.\n");
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.missing"]);
    expect(result.violations[0]!.message).toContain("no YAML frontmatter block found");
  });

  test("T2-03: a continuation refusal reaches lintSkillFrontmatter naming the document line", () => {
    const text = "---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n";
    const result = lintSkillFrontmatter(text);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.missing"]);
    expect(result.violations[0]!.message).toContain("SKILL.md:4");
  });

  test("T2-02/T2-03: leading blank lines shift the lint refusal to the document's real line", () => {
    const text = "\n\n---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n";
    const result = lintSkillFrontmatter(text);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["lint.frontmatter.missing"]);
    expect(result.violations[0]!.message).toContain("SKILL.md:6");
    expect(result.violations[0]!.message).not.toContain("SKILL.md:4");
  });

});

// ---------------------------------------------------------------------------
// lintStrategySections — mstar-knowledge/references/strategy-document.md § Shape
// ---------------------------------------------------------------------------

describe("lintStrategySections", () => {
  test("ok when all six required sections are present", () => {
    const result = lintStrategySections(STRATEGY_COMPLETE);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("missing sections → one lint.strategy.missing-section per missing heading", () => {
    const result = lintStrategySections(STRATEGY_MISSING);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(3);
    expect(result.violations.every((v) => v.code === "lint.strategy.missing-section")).toBe(true);
    const names = result.violations.map((v) => v.message);
    expect(names.some((m) => m.includes("What we build"))).toBe(true);
    expect(names.some((m) => m.includes("What we don't build"))).toBe(true);
    expect(names.some((m) => m.includes("Technology Direction"))).toBe(true);
  });

  test("matches headings case-insensitively at any level (## VISION, ### WHAT WE BUILD)", () => {
    const result = lintStrategySections(STRATEGY_MIXED_CASE);
    expect(result.ok).toBe(true);
  });

  test("optional sections are not required", () => {
    const result = lintStrategySections(STRATEGY_WITH_OPTIONALS);
    expect(result.ok).toBe(true);
  });

  test("empty doc → six violations", () => {
    const result = lintStrategySections("");
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(6);
  });
});

// ---------------------------------------------------------------------------
// lintSpecsDoc / lintSpecsTree — knowledge-and-designs.md § `{SPECS_DIR}`
// ---------------------------------------------------------------------------

/** A spec skeleton in the required shape, one section each. */
const SPEC_COMPLETE = `# Architecture: store authority

## Scope

The control-root store and its lifecycle.

## Current state

One SQLite file holds the catalog and execution rows.

## Invariants

Writes go through the domain verbs.

## Where it lives

\`packages/engine/src/store.ts\`

## Change obligations

Update this page in the same PR as any schema change.
`;

/** Write `files` (path under the temp root -> text) and hand the root to `run`. */
function withTree<T>(files: Record<string, string>, run: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "lint-tree-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      const target = join(dir, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function codes(result: { violations: Array<{ code: string }> }): string[] {
  return result.violations.map((item) => item.code);
}

describe("lintSpecsDoc", () => {
  test("a valid skeleton passes", () => {
    const result = lintSpecsDoc(SPEC_COMPLETE, "architecture/store-authority.md");
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("a -v<N> filename fails as name-shape", () => {
    const result = lintSpecsDoc(SPEC_COMPLETE, "architecture/store-authority-v2.md");
    expect(codes(result)).toEqual(["lint.specs.name-shape"]);
    expect(result.violations[0]!.message).toContain("-v<N>");
  });

  test("a date-prefixed filename fails as name-shape", () => {
    expect(codes(lintSpecsDoc(SPEC_COMPLETE, "architecture/2026-11-09-store.md"))).toEqual(["lint.specs.name-shape"]);
    expect(codes(lintSpecsDoc(SPEC_COMPLETE, "architecture/20261109-store.md"))).toEqual(["lint.specs.name-shape"]);
  });

  test("a missing ## Scope fails and names every required section", () => {
    const result = lintSpecsDoc(SPEC_COMPLETE.replace("## Scope", "## Overview"), "architecture/x.md");
    expect(codes(result)).toEqual(["lint.specs.section-missing"]);
    expect(result.violations[0]!.message).toContain("## Scope");
    expect(result.violations[0]!.fix).toContain("Current state");
  });

  test("a banned ## Decision section fails (the decision belongs in an ADR)", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\n## Decision\n\nWe chose SQLite.\n`, "architecture/x.md");
    expect(codes(result)).toEqual(["lint.specs.section-banned"]);
    expect(result.violations[0]!.fix).toContain("ADR");
  });

  test("a .mstar/ mention fails as local-path disclosure", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\nSee \`.mstar/plans/x.md\`.\n`, "architecture/x.md");
    expect(codes(result)).toEqual(["lint.specs.local-path"]);
  });

  test("a resolution-chain candidate is product convention, not local state", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\nResolution: \`.mstarc\` → \`.mstar\` → \`.agents/specs/\` → \`docs/specs/\`.\n`, "architecture/x.md");
    expect(codes(result)).toEqual([]);
  });

  test("a plan_id: field fails as local-path disclosure", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\nplan_id: 20261109-x\n`, "architecture/x.md");
    expect(codes(result)).toEqual(["lint.specs.local-path"]);
  });

  test("a placeholder id example is documentation, not local state", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\nInput shape: \`plan_id: <plan-id>\`, \`iteration_id: \${ITERATION_ID}\`.\n`, "architecture/x.md");
    expect(codes(result)).toEqual([]);
  });

  test("a four-space indented fence is an indented block, not a toggle", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\n    \`\`\`\n    example\n    \`\`\`\n`, "architecture/x.md");
    expect(codes(result)).toEqual([]);
  });

  test("an unclosed fence fails and stops the section scan", () => {
    const result = lintSpecsDoc(`# Spec\n\n\`\`\`md\n## Scope\n`, "architecture/x.md");
    expect(codes(result)).toEqual(["lint.specs.fence-unclosed"]);
  });

  test("a heading quoted inside a fence is not a section, in either direction", () => {
    const quotedBanned = SPEC_COMPLETE.replace("## Current state", "```md\n## Decision\n```\n\n## Current state");
    expect(lintSpecsDoc(quotedBanned, "architecture/x.md").violations).toEqual([]);
  });

  // see packages/engine/src/domains/lint/version-pin.ts — a copied version is a
  // second authority; naming the manifest that owns it is the repair.
  test("a copied version fails with document, line, claim and preferred source", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\nRuntime needs Node >=24.18.0.\n`, "architecture/x.md");
    expect(result.violations.map(({ code, line }) => ({ code, line }))).toEqual([{ code: "lint.specs.version-pin", line: 23 }]);
    expect(result.violations[0]!.message).toContain("Node >=24.18.0");
    expect(result.violations[0]!.fix).toContain("package.json#engines");
  });

  test("naming the machine source instead of the value passes", () => {
    const result = lintSpecsDoc(`${SPEC_COMPLETE}\nRuntime floors live in \`package.json#engines\`; \`bun.lock\` resolves them.\n`, "architecture/x.md");
    expect(result.violations).toEqual([]);
  });

  test("an observed-environment record is exempt and left readable", () => {
    const marked = `${SPEC_COMPLETE}\n<!-- version-pin-exempt: observed-environment -->\n\nHost ran codex-cli 0.172.0.\n`;
    expect(lintSpecsDoc(marked, "tooling/model-cohort-evidence.md").violations).toEqual([]);
  });

  // see scripts/version-pin-baseline.json — a baseline row is reported as a
  // migration notice and passes; a claim the row does not cover still fails.
  test("a baselined claim is a migration notice, and an uncovered claim still fails", () => {
    const pinned = `${SPEC_COMPLETE}\nRuntime needs Node >=24.18.0.\n`;
    const baseline = [{ file: "docs/specs/architecture/x.md", line: 23, claim: "Node >=24.18.0", category: "toolchain-floor" as const }];
    const migrated = lintSpecsDoc(pinned, "docs/specs/architecture/x.md", { baseline });
    expect(migrated.violations).toEqual([]);
    expect(migrated.exemptions).toEqual([
      expect.objectContaining({ line: 23, message: expect.stringContaining("version-pin-migration") }),
    ]);

    const uncovered = lintSpecsDoc(`${pinned}Then bun@1.9.0 served it.\n`, "docs/specs/architecture/x.md", { baseline });
    expect(codes(uncovered)).toEqual(["lint.specs.version-pin"]);
    expect(uncovered.exemptions).toHaveLength(1);
  });

  // see packages/engine/src/kernel/core.ts `GateResult.exemptions` — a tree-level
  // finding (a missing index) must not swallow the notices the walk collected.
  test("a missing index keeps the exemption notices the walk already found", () => {
    const marked = `${SPEC_COMPLETE}\n<!-- version-pin-exempt: observed-environment -->\n\nHost ran codex-cli 0.172.0.\n`;
    const result = withTree({ "architecture/marked.md": marked }, lintSpecsTree);
    expect(codes(result)).toEqual(["lint.specs.index-missing"]);
    expect(result.exemptions).toEqual([expect.objectContaining({ file: "architecture/marked.md", message: expect.stringContaining("observed-environment") })]);
  });

  // see packages/engine/src/domains/lint/version-pin.ts `staleVersionPinRows` — a
  // row this document no longer backs is dead, so a migrated-then-reintroduced
  // claim cannot ride it; rows for OTHER documents are another target's business.
  test("a stale row fails for the document it names and never for a sibling", () => {
    const clean = SPEC_COMPLETE;
    const baseline = [
      { file: "docs/specs/architecture/x.md", line: 23, claim: "Node >=24.18.0", category: "toolchain-floor" as const },
      { file: "docs/specs/architecture/other.md", line: 5, claim: "4.x", category: "cohort" as const },
    ];
    const stale = lintSpecsDoc(clean, "docs/specs/architecture/x.md", { baseline });
    expect(codes(stale)).toEqual(["lint.version-pin-baseline-stale"]);
    expect(stale.violations[0]!.message).toContain("Node >=24.18.0");
    expect(stale.violations[0]!.fix).toContain("delete that row");

    // see scripts/version-pin-baseline.json - only rows naming THIS file are judged.
    expect(JSON.stringify(stale.violations)).not.toContain("other.md");
  });
});

describe("lintSpecsTree", () => {
  const README = `# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store authority |\n`;

  test("a classed, indexed tree passes", () => {
    const result = withTree(
      { "README.md": README, "architecture/store.md": SPEC_COMPLETE },
      lintSpecsTree,
    );
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("a reference-style index link counts as an index link", () => {
    const result = withTree(
      {
        "README.md": `# Specs\n\nSee [store][store].\n\n[store]: architecture/store.md\n`,
        "architecture/store.md": SPEC_COMPLETE,
      },
      lintSpecsTree,
    );
    expect(result.violations).toEqual([]);
  });

  test("a link quoted inside a fence is not a dead link", () => {
    const result = withTree(
      {
        "README.md": `${README}\n\`\`\`md\n[example](architecture/missing.md)\n\`\`\`\n`,
        "architecture/store.md": SPEC_COMPLETE,
      },
      lintSpecsTree,
    );
    expect(result.violations).toEqual([]);
  });

  test("a missing tree passes (empty corpus)", () => {
    const result = withTree({}, (dir) => lintSpecsTree(join(dir, "absent")));
    expect(result.ok).toBe(true);
  });

  test("a spec at the tree root fails as location-invalid", () => {
    const result = withTree({ "README.md": README, "store.md": SPEC_COMPLETE }, lintSpecsTree);
    expect(codes(result)).toContain("lint.specs.location-invalid");
  });

  test("a history directory fails as location-invalid", () => {
    const result = withTree(
      { "README.md": README, "architecture/history/store.md": SPEC_COMPLETE },
      lintSpecsTree,
    );
    expect(codes(result)).toContain("lint.specs.location-invalid");
  });

  test("an unindexed spec and a dead index link each fail as link-missing", () => {
    const result = withTree(
      {
        "README.md": `${README}| [gone](architecture/gone.md) | removed |\n`,
        "architecture/store.md": SPEC_COMPLETE,
        "architecture/other.md": SPEC_COMPLETE,
      },
      lintSpecsTree,
    );
    expect(codes(result).filter((code) => code === "lint.specs.link-missing")).toHaveLength(2);
  });

  test("a tree with specs but no README fails as index-missing", () => {
    const result = withTree({ "architecture/store.md": SPEC_COMPLETE }, lintSpecsTree);
    expect(codes(result)).toEqual(["lint.specs.index-missing"]);
  });

  test("per-file violations carry the tree-relative path", () => {
    const result = withTree(
      { "README.md": README, "architecture/store.md": "# Spec\n" },
      lintSpecsTree,
    );
    expect(result.violations.every((item) => item.message.startsWith("architecture/store.md:"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// lintAdrTree — docs/adr/README.md contract, four buckets (archived included)
// ---------------------------------------------------------------------------

/** A record body with `sections`, a Status line, and an optional Archived line. */
function adrRecord(status: string, sections: string[], archivedLine?: string): string {
  const body = sections.flatMap((name) => [`## ${name}`, "", "Body text.", ""]);
  const header = [`# ADR: Example record`, "", `Status: ${status} \u2014 because`];
  if (archivedLine !== undefined) header.push(archivedLine);
  return [...header, "", ...body].join("\n");
}

const ADR_IMPLEMENTED = ["Problem", "Decision", "Alternatives considered", "Consequences"];
const ADR_PROPOSED = ["Problem", "Proposal", "Alternatives considered", "Acceptance criteria", "Risks"];

describe("lintAdrTree", () => {
  test("an archived implemented record with a Status and Archived line passes", () => {
    const result = withTree(
      {
        "archived/architecture/2026-01-01-example.md": adrRecord(
          "implemented",
          ADR_IMPLEMENTED,
          "Archived: 2026-02-01 \u2014 the mechanism was removed",
        ),
      },
      lintAdrTree,
    );
    expect(result.records).toBe(1);
    expect(result.failures).toEqual([]);
  });

  test("an archived record without an Archived: line fails as archive-line-missing", () => {
    const result = withTree(
      { "archived/architecture/2026-01-02-old.md": adrRecord("implemented", ADR_IMPLEMENTED) },
      lintAdrTree,
    );
    expect(result.failures.map((failure) => failure.code)).toEqual(["lint.adr.archive-line-missing"]);
    expect(result.failures[0]!.recovery).toContain("Archived:");
  });

  test("an archived record with a malformed Archived line fails", () => {
    const result = withTree(
      {
        "archived/architecture/2026-01-03-old.md": adrRecord(
          "implemented",
          ADR_IMPLEMENTED,
          "Archived: 2026-02-01 - the mechanism was removed",
        ),
      },
      lintAdrTree,
    );
    expect(result.failures.map((failure) => failure.code)).toEqual(["lint.adr.archive-line-missing"]);
    expect(result.failures[0]!.recovery).toContain("U+2014");
  });

  test("a proposed record inside archived/ fails (only implemented records may be archived)", () => {
    const result = withTree(
      {
        "archived/architecture/2026-01-04-proposed.md": adrRecord(
          "proposed",
          ADR_PROPOSED,
          "Archived: 2026-02-01 \u2014 should never have been archived",
        ),
      },
      lintAdrTree,
    );
    const failureCodes = result.failures.map((failure) => failure.code);
    expect(failureCodes).toContain("lint.adr.status-mismatch");
    expect(failureCodes).toContain("lint.adr.section-missing");
  });

  test("an archived record keeping a banned ## Proposal section fails", () => {
    const result = withTree(
      {
        "archived/architecture/2026-01-05-half.md": adrRecord(
          "implemented",
          [...ADR_IMPLEMENTED, "Proposal"],
          "Archived: 2026-02-01 \u2014 retired",
        ),
      },
      lintAdrTree,
    );
    expect(result.failures.map((failure) => failure.code)).toEqual(["lint.adr.section-banned"]);
  });

  test("Status disagreeing with the directory fails as status-mismatch naming the move", () => {
    const result = withTree(
      { "rejected/architecture/2026-01-06-moved.md": adrRecord("implemented", ADR_PROPOSED) },
      lintAdrTree,
    );
    expect(result.failures.map((failure) => failure.code)).toEqual(["lint.adr.status-mismatch"]);
    expect(result.failures[0]!.recovery).toContain("implemented/architecture");
  });

  test("an unknown bucket and an unknown class each fail, naming the legal names", () => {
    const result = withTree(
      {
        "archive/architecture/2026-01-07-old.md": adrRecord("implemented", ADR_IMPLEMENTED),
        "proposed/refactor/2026-01-08-refactor.md": adrRecord("proposed", ADR_PROPOSED),
      },
      lintAdrTree,
    );
    expect(result.failures.map((failure) => failure.code).sort()).toEqual([
      "lint.adr.bucket-unknown",
      "lint.adr.class-unknown",
    ]);
    const bucketFailure = result.failures.find((failure) => failure.code === "lint.adr.bucket-unknown")!;
    for (const bucket of ["proposed", "implemented", "rejected", "archived"]) {
      expect(bucketFailure.recovery).toContain(`${bucket}/`);
    }
  });

  test("a stray non-record file in a class directory is ignored", () => {
    const result = withTree(
      {
        "implemented/architecture/2026-01-09-record.md": adrRecord("implemented", ADR_IMPLEMENTED),
        "implemented/architecture/README.md": "# Notes\n",
        "implemented/architecture/.DS_Store": "junk",
      },
      lintAdrTree,
    );
    expect(result.records).toBe(1);
    expect(result.failures).toEqual([]);
  });

  test("an INDEX.md fails as index-forbidden and a wrong filename as name-shape", () => {
    const result = withTree(
      {
        "INDEX.md": "# Index\n",
        "implemented/architecture/example.md": adrRecord("implemented", ADR_IMPLEMENTED),
      },
      lintAdrTree,
    );
    expect(result.failures.map((failure) => failure.code)).toContain("lint.adr.index-forbidden");
    expect(result.failures.map((failure) => failure.code)).toContain("lint.adr.name-shape");
  });

  test("an unterminated fence fails the record instead of hiding its tail", () => {
    const body = adrRecord("implemented", ADR_IMPLEMENTED).replace("## Decision\n", "```md\n## Decision\n");
    const result = withTree({ "implemented/architecture/2026-01-09-unclosed.md": body }, lintAdrTree);
    expect(result.failures.map((failure) => failure.code)).toEqual(["lint.adr.fence-unclosed"]);
  });

  // see docs/adr/README.md - the demoted marker is one bare header line, and the
  // gate reads it behind one list marker and one `*`/`_` emphasis pair in any
  // case; every spelling is refused the same way.
  const demotedRecord = (line: string): string =>
    adrRecord("implemented", ADR_IMPLEMENTED).replace(
      "Status: implemented \u2014 because",
      `Status: implemented \u2014 because\n${line}`,
    );

  test.each([
    "Superseded-by: 2026-02-01-replacement.md",
    "- **Superseded-by:** 2026-02-01-replacement.md",
    "superseded-by: 2026-02-01-replacement.md",
    "__Superseded-by:__ 2026-02-01-replacement.md",
    "*Superseded-by:* 2026-02-01-replacement.md",
    "+ **Superseded-by: 2026-02-01-replacement.md**",
    "SUPERSEDED-BY: 2026-02-01-replacement.md",
    "**Superseded-by**: 2026-02-01-replacement.md",
    "- **Superseded-by:** **2026-02-01-replacement.md**",
    "1. **Superseded-by:** 2026-02-01-replacement.md",
    "2) __Superseded-by__: 2026-02-01-replacement.md",
  ])('a record carrying "%s" under implemented/ fails as implemented-superseded', (line) => {
    const result = withTree(
      { "implemented/architecture/2026-01-14-demoted.md": demotedRecord(line) },
      lintAdrTree,
    );
    expect(result.failures.map((failure) => failure.code)).toEqual(["lint.adr.implemented-superseded"]);
    expect(result.failures[0]!.file).toBe("implemented/architecture/2026-01-14-demoted.md");
    expect(result.failures[0]!.message).toContain('"Superseded-by: 2026-02-01-replacement.md"');
    expect(result.failures[0]!.recovery).toContain("superseded by 2026-02-01-replacement.md");
    // see packages/engine/src/domains/lint/lint.ts - the emphasis strip covers the value too, so a wrapped replacement name reaches the recovery bare.
    expect(result.failures[0]!.recovery).toContain('superseded by 2026-02-01-replacement.md" right after');
    expect(result.failures[0]!.recovery).toContain("remove the Superseded-by: line");
  });

  test("a live replacement carrying Supersedes: passes", () => {
    const result = withTree(
      { "implemented/architecture/2026-01-16-replacement.md": demotedRecord("Supersedes: 2026-01-01-older.md") },
      lintAdrTree,
    );
    expect(result.failures).toEqual([]);
  });

  test("an archived record with Archived: and the canonical Superseded-by: passes", () => {
    const result = withTree(
      {
        "archived/architecture/2026-01-15-demoted.md": adrRecord("implemented", ADR_IMPLEMENTED).replace(
          "Status: implemented \u2014 because",
          "Status: implemented \u2014 because\nArchived: 2026-02-01 \u2014 superseded by 2026-02-01-replacement.md\nSuperseded-by: 2026-02-01-replacement.md",
        ),
      },
      lintAdrTree,
    );
    expect(result.failures).toEqual([]);
  });

  test("a missing tree passes with zero records", () => {
    const result = withTree({}, (dir) => lintAdrTree(join(dir, "absent")));
    expect(result).toEqual({ records: 0, failures: [], exemptions: [] });
  });

  // see packages/engine/src/domains/lint/version-pin.ts — a live pin in a record
  // fails with its line; an archived record reports the exemption instead, so
  // history stays readable without becoming a live pin.
  // see scripts/version-pin-baseline.json — a record's claim resolves to its
  // repo-relative row, so a tree walk leaves the legacy claim as a migration.
  test("a tree-relative record resolves to its repo-relative baseline row", () => {
    const baseline = [{ file: "docs/adr/implemented/architecture/2026-01-01-pinned.md", line: 21, claim: 'nsh-core = "0.8"', category: "exact-pin" as const }];
    const migrated = withTree(
      { "docs/adr/implemented/architecture/2026-01-01-pinned.md": `${adrRecord("implemented", ADR_IMPLEMENTED)}\nHeld at \`nsh-core = "0.8"\`.\n` },
      (dir) => lintAdrTree(join(dir, "docs/adr"), { baseline, checkoutRoot: dir }),
    );
    expect(migrated.failures).toEqual([]);
    expect(migrated.exemptions).toEqual([
      expect.objectContaining({ file: "implemented/architecture/2026-01-01-pinned.md", line: 21, message: expect.stringContaining("version-pin-migration") }),
    ]);
  });

  test("a live pin fails with its line and an archived record reports the exemption", () => {
    const live = withTree(
      { "implemented/architecture/2026-01-01-pinned.md": `${adrRecord("implemented", ADR_IMPLEMENTED)}\nHeld at \`nsh-core = "0.8"\`.\n` },
      lintAdrTree,
    );
    expect(live.failures.map(({ code, line }) => ({ code, line }))).toEqual([{ code: "lint.adr.version-pin", line: 21 }]);
    expect(live.failures[0]!.recovery).toContain("bun.lock");

    const archived = withTree(
      {
        "archived/architecture/2026-01-02-pinned.md": `${adrRecord("implemented", ADR_IMPLEMENTED, "Archived: 2026-02-01 \u2014 replaced")}\nHeld at \`nsh-core = "0.8"\`.\n`,
      },
      lintAdrTree,
    );
    expect(archived.failures).toEqual([]);
    expect(archived.exemptions).toEqual([
      expect.objectContaining({ file: "archived/architecture/2026-01-02-pinned.md", line: 22, message: expect.stringContaining("archived-adr") }),
    ]);
  });

  test("generic ignores the sanctioned non-record files instead of fence-checking them", () => {
    // see packages/engine/src/domains/lint/lint.ts `lintAdrTree` (generic branch) - the tree
    // index, any README.md and the bucket-root template are sanctioned and carry
    // no fence obligation, so an unclosed fence in one of them reports nothing.
    const sanctioned = withTree(
      {
        "README.md": "# ADR\n\n```\nunclosed\n",
        "implemented/TEMPLATE.md": "# Template\n\n```\nunclosed\n",
        "implemented/architecture/README.md": "# Class readme\n\n```\nunclosed\n",
        "implemented/architecture/2026-01-01-kept.md": adrRecord("implemented", ADR_IMPLEMENTED),
      },
      (dir) => lintAdrTree(dir, { profile: "generic" }),
    );
    expect(sanctioned.failures).toEqual([]);
    expect(sanctioned.records).toBe(1);
    // see packages/engine/src/domains/lint/lint.ts `isAdrRecordPath` — a deep template IS a
    // record (the mstar walk has always judged it with the record contract), so
    // it counts and keeps its fence check.
    const deepTemplate = withTree(
      { "implemented/architecture/TEMPLATE.md": "# Template\n\n```\nunclosed\n" },
      (dir) => lintAdrTree(dir, { profile: "generic" }),
    );
    expect(deepTemplate.records).toBe(1);
    expect(deepTemplate.failures.map((failure) => failure.code)).toEqual(["lint.adr.fence-unclosed"]);
  });

  test("both profiles count the same records across index, deep template and strays", () => {
    // see packages/engine/src/domains/lint/lint.ts `isAdrRecordPath` — ONE predicate answers
    // the count for both branches, so records, a deep TEMPLATE.md, an INDEX.md,
    // a bucket-root TEMPLATE.md and a file under a non-class directory all land
    // on the same number under `generic` and `mstar`.
    const tree = {
      "README.md": "# ADR\n",
      "implemented/architecture/2026-01-01-kept.md": adrRecord("implemented", ADR_IMPLEMENTED),
      "implemented/architecture/2026-01-02-second.md": adrRecord("implemented", ADR_IMPLEMENTED),
      "implemented/architecture/INDEX.md": "# Index\n",
      "implemented/architecture/TEMPLATE.md": "# Template\n",
      "implemented/TEMPLATE.md": "# Bucket template\n",
      "implemented/history/2026-01-03-deep.md": adrRecord("implemented", ADR_IMPLEMENTED),
      "implemented/architecture/2026-01-04-broken.md": `${adrRecord("implemented", ADR_IMPLEMENTED)}\n\`\`\`\nunclosed\n`,
    };
    const generic = withTree(tree, (dir) => lintAdrTree(dir, { profile: "generic" }));
    const mstar = withTree(tree, (dir) => lintAdrTree(dir));
    // see packages/engine/src/domains/lint/lint.ts `isAdrRecordPath` - two records, INDEX.md,
    // the deep TEMPLATE.md and the broken record all count.
    expect(generic.records).toBe(5);
    expect(mstar.records).toBe(generic.records);
    // see packages/engine/src/domains/lint/lint.ts `lintAdrTree` (generic branch) - the fence
    // check runs over every file the walk sees, sanctioned ones aside.
    expect(generic.failures.map((failure) => failure.code)).toEqual(["lint.adr.fence-unclosed"]);
  });
});

/**
 * why: one file runs five finders over the same literal-masked view, and the
 * shared view is a single-entry cache - a stale or dialect-blind hit would make
 * a finding depend on which file the process linted before.
 */
describe("shared masked view - findings match an uncached pass", () => {
  const source = [
    "const a = 1; // simplify: one branch, upgrade: a second caller",
    "const b = '// not a comment';",
    "// TODO track this",
    "// const removed = 1;",
    "// bare prose that carries no shape",
  ].join(String.fromCharCode(10));
  const other = "// plain prose from another file";

  test("repeated and interleaved calls return the same findings", () => {
    const first = {
      markers: findSimplifyMarkers(source),
      temporary: findTemporaryMarkers(source),
      todos: findUntrackedTodos(source),
      commented: findCommentedCode(source),
      unclassified: findUnclassifiedComments(source),
    };
    // why: a different text between the calls is the cache-invalidation case.
    findUnclassifiedComments(other);
    expect(findSimplifyMarkers(source)).toEqual(first.markers);
    expect(findTemporaryMarkers(source)).toEqual(first.temporary);
    expect(findUntrackedTodos(source)).toEqual(first.todos);
    expect(findCommentedCode(source)).toEqual(first.commented);
    expect(findUnclassifiedComments(source)).toEqual(first.unclassified);
    // why: the dialect is part of the cache key, so a hash-dialect read of the
    // same bytes must not reuse the C view - `//` opens a comment in C and is
    // arithmetic or a path in a hash language.
    expect(findUnclassifiedComments("// plain prose\n", "c").length).toBe(1);
    expect(findUnclassifiedComments("// plain prose\n", "hash")).toEqual([]);
  });
});

/**
 * why: a C-family statement terminator is not a comment introducer, so a marker
 * after it is a code identifier (a private field, a declaration) and never an
 * ownerless TODO; the trailing `//` case must keep being reported.
 */
describe("findUntrackedTodos - a semicolon introduces no comment", () => {
  test("a declaration line after a statement terminator yields no TODO", () => {
    expect(findUntrackedTodos("class A { #TODO = 1; } export function TODO() {}")).toEqual([]);
    expect(findUntrackedTodos("let a = 1 ; TODO later")).toEqual([]);
  });

  test("a real trailing line comment is still reported", () => {
    const findings = findUntrackedTodos("let a = 1; // TODO fix later");
    expect(findings.map((finding) => finding.marker)).toEqual(["TODO"]);
  });

  test("a standalone semicolon opens a TODO only in the non-C dialect", () => {
    // why: in C-family code `;` ends a statement, so a marker after it is code;
    // the non-C dialect reads the same line as an asm/Lisp comment.
    expect(findUntrackedTodos("; TODO later")).toEqual([]);
    expect(findUntrackedTodos("; TODO later", "hash").map((finding) => finding.marker)).toEqual(["TODO"]);
  });
});

