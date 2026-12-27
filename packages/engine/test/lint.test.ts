// see skills/mstar-coding-behavior/references/comments.md
// see skills/mstar-sdd/references/file-handoffs.md
// see skills/mstar-artifacts/references/plan-quality-bar.md
// see skills/mstar-skill-authoring/SKILL.md
// see skills/mstar-knowledge/references/strategy-document.md
// see docs/adr/README.md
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
  lintSpecsDoc,
  lintSpecsTree,
  lintStrategySections,
  parseFrontmatter,
  planEvidenceBaselines,
  planQualityBar,
  sourceDialect,
} from "../src/domains/lint/lint.js";
import { DocumentFrontmatterError } from "../src/kernel/document-frontmatter.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

function resolveCorpusRoot(): string | null {
  const fromEnv = process.env.MSTAR_CONTROL_SKILLS;
  if (fromEnv) return fromEnv;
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
const codes = (result: { violations: Array<{ code: string }> }): string[] => result.violations.map((v) => v.code);
const failCodes = (result: { failures: Array<{ code: string }> }): string[] => result.failures.map((f) => f.code);
const withoutPrefix = (text: string, prefix: string): string => text.split("\n").filter((l) => !l.startsWith(prefix)).join("\n");
const replacePrefix = (text: string, prefix: string, replacement: string): string =>
  text.split("\n").map((l) => (l.startsWith(prefix) ? replacement : l)).join("\n");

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

const VALID_PLAN_FENCE = planFrontMatter("20991231-example-plan", GOAL_CONTRACT_COMPLETE, { execution: "inline", goal_contract: "" })
  .replace(/^goal_contract_.*$\n?/gm, "")
  .replace("status: InProgress", `status: InProgress\n${GOAL_CONTRACT_DECLARATIONS}`);

const FRONTMATTER_GOOD = `---
name: example-skill
description: Use when a non-trivial task has a spec or requirements and needs a written implementation plan before code changes.
---`;

const STRATEGY_COMPLETE = [
  "# Strategy", "## Vision", "Become the default harness.", "## What we build", "Deterministic tooling for agents.",
  "## What we don't build", "UIs.", "## Guiding Principles", "- Simple over clever.",
  "## Technology Direction", "TypeScript, bun.", "## Decision Log", "- 2026-08: chose the engine split.", "",
].join("\n");

describe("findSimplifyMarkers", () => {
  test("reports //, /* */, #, and inline trailing markers with 1-based lines while ignoring prose/literals/quoted labels", () => {
    const fixture = `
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
    const markers = findSimplifyMarkers(fixture);
    expect(markers.map((m) => m.line)).toEqual([2, 6, 10, 12]);
    expect(markers[0]!.text).toContain("global lock on cache misses");
    expect(markers[1]!.text).toContain("O(n^2) dedupe scan");
    expect(markers[2]!.text).toContain("single-threaded runner");
    expect(markers[3]!.text).toContain("hardcoded 10s timeout");
    expect(markers.some((m) => m.text.includes("This paragraph says"))).toBe(false);

    expect(findSimplifyMarkers("\n// SIMPLIFY: global lock.\n").map((m) => m.line)).toEqual([2]);
    expect(findSimplifyMarkers("")).toEqual([]);
    expect(findSimplifyMarkers("// refused. simplify: FIFO chain - one queue.\n")[0]!.line).toBe(1);
    expect(findSimplifyMarkers("// Serialized.\n// simplify: FIFO chain.\n").map((m) => m.line)).toEqual([2]);
    expect(findSimplifyMarkers("// A `simplify:` marker records a ceiling.\n")).toEqual([]);
    expect(findSimplifyMarkers('// the "simplify:" label is defined in comments.md\n')).toEqual([]);
    expect(findSimplifyMarkers('const s = "// simplify: naive scan";\n')).toEqual([]);
    expect(findSimplifyMarkers("const t = `\n// simplify: naive scan\n`;\n")).toEqual([]);
  });

  test("same-line, continuation, tracking-ref, and shortcut bounds across introducers and dialects", () => {
    for (const text of [
      "const x = 1; // simplify: naive scan; upgrade: index the map\n",
      "x = 1  # simplify: naive scan; upgrade: index the map\n",
      "SELECT 1 -- simplify: naive scan; upgrade: index the map\n",
      "x = 1; /* simplify: naive scan; upgrade: index the map */\n",
    ]) {
      const m = findSimplifyMarkers(text);
      expect(m).toHaveLength(1);
      expect(m[0]!.bound ?? "").toContain("upgrade: index the map");
    }

    expect(findSimplifyMarkers("// shortcut: one queue\n")[0]).toMatchObject({ line: 1, label: "shortcut", bound: null });
    expect(findSimplifyMarkers("// shortcut: one queue; upgrade: split per route\n")[0]!.bound).toContain("upgrade: split per route");
    expect(findSimplifyMarkers("// simplify: naive scan\n")[0]).toMatchObject({ label: "simplify", bound: null });

    expect(findSimplifyMarkers("x = 1  # simplify: naive scan\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan\n// upgrade: index the map\n")[0]!.bound).toContain("upgrade: index the map");
    expect(findSimplifyMarkers("// simplify: naive scan\n// removal tracked in status.json\n")[0]!.bound).toContain("status.json");
    expect(findSimplifyMarkers("// simplify: naive scan; removal tracked in #123\n")[0]!.bound).toBe("#123");
    expect(findSimplifyMarkers("// simplify: naive scan\n// the scan is quadratic\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan; upgrade later maybe\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan\nconst residual = computeResidual();\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan\n// some residual note\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan; upgrade:\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("x = 1; // simplify: naive scan upgrade:\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("// simplify: naive scan; upgrade:\n// index the map when the scan shows up\n")[0]!.bound).toBe(
      "upgrade: index the map when the scan shows up",
    );
    expect(findSimplifyMarkers('/* simplify: naive scan */ const p = "plans/y.md";\n')[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("/* simplify: naive scan; upgrade: index */ const p = 1;\n")[0]!.bound).toBe("upgrade: index");
    expect(findSimplifyMarkers("// simplify: naive scan\n--x; upgrade: index the map\n")[0]!.bound).toBeNull();
    expect(findSimplifyMarkers("# don't retry\n# simplify: naive scan\n# upgrade: index the map\n")[0]!.bound).toBe("upgrade: index the map");
    expect(findSimplifyMarkers("x = 1; // simplify: naive scan; upgrade: wrap in /* */\n")[0]!.bound).toBe("upgrade: wrap in /* */");
    expect(findSimplifyMarkers("x = 1; // simplify: naive scan; upgrade: */\n")[0]!.bound).toBe("upgrade: */");
    expect(findSimplifyMarkers("doIt(); /* fix #12; simplify: naive scan, upgrade: v2 */\n")[0]!.bound).toBe("upgrade: v2");
    expect(findSimplifyMarkers("x=1 # simplify: strip /* old */; upgrade: use a parser when nesting is needed\n")[0]!.bound).toBe(
      "upgrade: use a parser when nesting is needed",
    );

    for (const introducer of ["#", "--"]) {
      expect(findSimplifyMarkers(`${introducer} simplify: naive scan\n${introducer} upgrade: index the map\n`)[0]!.bound).toBe("upgrade: index the map");
    }
    expect(findSimplifyMarkers("; simplify: naive scan\n; upgrade: index the map\n", "hash")[0]?.bound).toBe("upgrade: index the map");
    expect(findSimplifyMarkers("(define x 1) ; simplify: naive scan\n")).toEqual([]);
    expect(findSimplifyMarkers("let a = 1 ; simplify: naive scan\n")).toEqual([]);
    expect(findSimplifyMarkers("; simplify: naive scan\n")).toEqual([]);
    for (const lit of ['"4"', "'4'", "`4`"]) {
      const m = findSimplifyMarkers(`const n = ${lit} / 2 // simplify: naive scan\n`);
      expect(m).toHaveLength(1);
      expect(m[0]!.bound).toBeNull();
    }
  });
});

describe("findTemporaryMarkers", () => {
  test("validates removal paths, label shapes, prose/literal exclusions, and statement terminators", () => {
    const fixture = `
// temporary: fallback mirror while the primary is down. Removal tracked in status.json (R12).
export const mirror = ...;

// TEMPORARY — offline path; plan 20991231-example-plan removes this.
const offline = true;

// temporary: hot-path cache while cold starts hurt.
const fast = true;

The deployment is a temporary measure until the rollout completes.
`;
    const res = findTemporaryMarkers(fixture);
    expect(res.ok).toBe(false);
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0]!.code).toBe("lint.temporary.no-removal-path");
    expect(res.violations[0]!.message).toContain("line 8");
    expect(res.markers.map((m) => m.removalPath)).toEqual(["status.json", "plan 20991231-example-plan", null]);
    expect(res.markers[1]!.text).toContain("TEMPORARY");
    expect(res.markers.some((m) => m.text.includes("The deployment"))).toBe(false);

    expect(findTemporaryMarkers("\n// temporary: offline. See plans/20991231-example.md for removal.\n").markers[0]!.removalPath).toBe(
      "plans/20991231-example.md",
    );
    expect(findTemporaryMarkers("\n// temporary: fast. removal path: status.json residual R7.\n").markers[0]!.removalPath).toContain("status.json");
    expect(findTemporaryMarkers('const re = /\\s*temporary\\b/;')).toEqual({ ok: true, markers: [], violations: [] });
    expect(findTemporaryMarkers("const t = `\n// temporary: hack\n`;\n").markers).toEqual([]);
    expect(findTemporaryMarkers('writeFileSync(file, "// temporary: hack\\n");\n').markers).toEqual([]);
    expect(findTemporaryMarkers("/**\n * Writes a temporary file.\n * The TEMPORARY table.\n * temporary harness roots.\n */\n").markers).toEqual([]);
    expect(findTemporaryMarkers("// temporary: hack\n").markers).toHaveLength(1);
    expect(findTemporaryMarkers("// TEMPORARY \u2014 offline path\n").markers).toHaveLength(1);
    expect(findTemporaryMarkers("// temporary - offline path\n").markers).toHaveLength(1);
    expect(findTemporaryMarkers("// temporary: hack. some residual note\n").markers[0]!.removalPath).toBeNull();
    expect(findTemporaryMarkers("// temporary: hack; removal tracked in status.json\n").markers[0]!.removalPath).toBe("status.json");
    expect(findTemporaryMarkers("let a = 1 ; temporary: hack\n").markers).toEqual([]);
    expect(findTemporaryMarkers("; temporary: hack\n").markers).toEqual([]);
    expect(findTemporaryMarkers("; temporary: hack\n", "hash").markers).toHaveLength(1);
    for (const t of ["x = 1  # temporary: hack\n", "SELECT 1 -- temporary: hack\n", "// temporary: hack\n"]) {
      expect(findTemporaryMarkers(t).markers).toHaveLength(1);
    }
  });
});

describe("findCommentedCode", () => {
  test("reports real commented statements once per run and skips prose, labels, trailing, directives, literals, and hash dialect", () => {
    const hit = findCommentedCode("const y = 2;\n// const x = 1;\n");
    expect(hit).toHaveLength(1);
    expect(hit[0]!.line).toBe(2);
    expect(hit[0]!.text).toContain("const x = 1;");

    const run = findCommentedCode("// const cache = new Map();\n// cache.set(key, value);\nconst live = 1;\n");
    expect(run).toHaveLength(1);
    expect(run[0]!.line).toBe(1);
    expect(findCommentedCode("// retry: doWork();\nconst live = 1;\n")).toHaveLength(1);

    for (const clean of [
      "",
      "// The scanner joins every comment line in the run and\n// parses the result as one program;\nconst live = 1;\n",
      "// Vocabulary (contract \u00a73)\nconst live = 1;\n",
      "// TODO: later\nconst live = 1;\n",
      "// fallback: cache;\nconst live = 1;\n",
      "// note: retry once;\nconst live = 1;\n",
      "const x = 1; // const y = 2;\n",
      '/// <reference path="./types.d.ts" />\nconst live = 1;\n',
      "const t = `\n// const x = 1;\n`;\n",
      'const t = "// const x = 1;";\n',
    ]) {
      expect(findCommentedCode(clean), clean).toEqual([]);
    }

    const cStyledInShell = "#!/bin/sh\n// const x = 1;\necho hi\n";
    expect(findCommentedCode(cStyledInShell)).toHaveLength(1);
    expect(findCommentedCode(cStyledInShell, "hash")).toEqual([]);
  });
});

describe("findUntrackedTodos", () => {
  test("flags ownerless TODO/FIXME across comment forms and rejects filler/standards; accepts tracked owners and ignores code/prose", () => {
    const todo = findUntrackedTodos("// TODO: later\nconst x = 1;\n");
    expect(todo).toHaveLength(1);
    expect(todo[0]).toMatchObject({ line: 1, marker: "TODO" });
    expect(todo[0]!.text).toContain("later");
    expect(findUntrackedTodos("// FIXME: reset the cache\n").map((f) => f.marker)).toEqual(["FIXME"]);

    for (const tracked of [
      "// TODO(#123): later\n",
      "// TODO: later - tracked in #123\n",
      "// TODO(MSTAR-77): later\n",
      "// TODO: drop the shim - removal tracked in status.json\n",
      "// TODO(alice): rewrite the retry loop\n",
      "// FIXME(bob): drop the shim\n",
      "// TODO @alice: rewrite the retry loop\n",
      "// FIXME @bob: drop the shim\n",
      "// TODO(later) then TODO(alice): rewrite the retry loop\n",
    ]) {
      expect(findUntrackedTodos(tracked), tracked).toEqual([]);
    }

    for (const untracked of [
      "// TODO: handle UTF-8 names\n",
      "// TODO: SHA-256 the digest\n",
      "// TODO: ISO-8601 dates\n",
      "// FIXME: HTTP-2 upgrade\n",
      "// TODO(later) then TODO(soon): rewrite the retry loop\n",
      "class A { #TODO = 1; } // TODO: remove the shim\n",
      "const x = 1; // TODO: remove the shim\n",
      "/// TODO: remove the shim\n",
      "/** TODO: remove the shim */\n",
      "/* TODO: remove the shim */\n",
      "/*\n * TODO: remove the shim\n */\n",
      "echo hi # TODO: fix the retry\n",
      "key: v # FIXME: drop the shim\n",
      "select 1; -- TODO: reindex\n",
      "x = 1 # TODO: fix the retry\n",
      "# TODO: fix\n",
    ]) {
      expect(findUntrackedTodos(untracked), untracked).toHaveLength(1);
    }

    for (const word of ["later", "see", "note", "none", "fix", "todo", "tbd", "soon"]) {
      expect(findUntrackedTodos(`// TODO(${word}): rewrite\n`)).toHaveLength(1);
      expect(findUntrackedTodos(`// FIXME(${word}): rewrite\n`)).toHaveLength(1);
    }

    for (const clean of [
      "// the todo list lives in the plan\n",
      'const message = "TODO: later";\n',
      'expect(find("// TODO: later")).toBe(1);\n',
      "// The untracked-TODO and commented-out-code findings stay advisory.\n",
      "// a label (`TODO: later`) or a bare word is not code\n",
      "// findUntrackedTodos — comments.md § MUST NOT (an ownerless TODO)\n",
      "const TODO = 1;\n",
      "type FIXME = string;\n",
      "const map = new Map<string, TODO>();\n",
      "const o = { TODO: 1 };\n",
      "x = 1; TODO\n",
      "class A { #TODO = 1; }\n",
      "class A { #TODO = 1 ; } export function TODO() {}\n",
      "const a = f() ; const TODO = 1;\n",
      "let a = 1 ; TODO later\n",
      "; TODO later\n",
      "# see TODO: fix the retry\n",
      "; note: TODO: rewrite the retry loop\n",
      "-- see TODO: reindex after the migration\n",
    ]) {
      expect(findUntrackedTodos(clean), clean).toEqual([]);
    }

    expect(findUntrackedTodos("# TODO: fix the retry\n", "hash")).toHaveLength(1);
    expect(findUntrackedTodos("x = 1 # TODO: fix the retry\n", "hash")).toHaveLength(1);
    expect(findUntrackedTodos("; TODO later", "hash").map((f) => f.marker)).toEqual(["TODO"]);
    expect(findUntrackedTodos("# see TODO: not a marker\n", "hash")).toEqual([]);
  });
});

describe("findUnclassifiedComments", () => {
  test("validates comment shapes, prefixes, root-scoped lint markers, spans, runs, doc blocks, and literals", () => {
    expect(findUnclassifiedComments("// returns the value\nconst x = f();\n")).toMatchObject([{ line: 1, text: "// returns the value" }]);
    expect(findUnclassifiedComments("")).toEqual([]);
    for (const prefix of ["why", "invariant", "safety", "note"]) {
      expect(findUnclassifiedComments(`// ${prefix}: the upstream returns 200 on 429\n`)).toHaveLength(1);
    }

    for (const ok of [
      "// see docs/adr/0007\n",
      "// see https://example.com/archive\n",
      "// docs/lock.md owns the lock\n",
      "// skills/mstar-coding-behavior/references/comments.md\n",
      "// packages/engine/src/lint.ts\n",
      "// scripts/comment-gate-select.sh\n",
      "// https://example.com/wire-format\n",
      "// https://example.com/wire-format fixes the field order\n",
      "// simplify: x; upgrade: y\n",
      "// temporary: shim - removal tracked in status.json\n",
      "// shortcut: one queue; upgrade: split per route\n",
      "// @generated by scripts/build.ts\n",
      "// TODO(#123): drop the shim\n",
      "// TODO(alice): drop the shim\n",
      "/* see docs/lock.md */\n",
      "/*\n * see docs/lock.md\n */\n",
      "# see docs/lock.md\n",
      "; see docs/ini-reader.md\n",
      "-- see docs/migration.md\n",
      "// returns the value\n// see docs/lock.md\nconst a = 1;\n",
      "/** Public API doc. */\nexport function f() {}\n",
      "/**\n * Public API doc.\n */\nexport const x = 1;\n",
      "/** Public API doc. */\n\nexport type T = string;\n",
      "class A { #count = 0; }\n",
      "#!/usr/bin/env bun\nconst a = 1;\n",
      'const s = "// returns the value";\n',
      "const t = `\n// returns the value\n`;\n",
    ]) {
      expect(findUnclassifiedComments(ok), ok).toEqual([]);
    }

    for (const bad of [
      "// ADR-0007 owns this ordering\n",
      "// see ADR-0007\n",
      "// see plans/20991231-example.md\n",
      "// see #123\n",
      "// see issue 5\n",
      "// see contract \u00a74\n",
      "// tracked in #123\n",
      "// issue 123 records the tradeoff\n",
      "// plans/20991231-example.md owns the removal\n",
      "// contract \u00a74.2\n",
      "// the only way to see a fold is to open it\n",
      "// see the pairing this run leaves behind\n",
      "// TODO: later\n",
      "// Discuss TODO(alice) as the label spelling.\n",
      "// the word TODO(alice) is not a task here\n",
      "/* returns the value */\nconst a = 1;\n",
      "/*\n * returns the value\n */\nconst a = 1;\n",
      "/** Public API doc. */\nconst x = 1;\n",
      "/** Public API doc. */\nfunction f() {}\n",
    ]) {
      expect(findUnclassifiedComments(bad), bad).toHaveLength(1);
    }

    expect(findUnclassifiedComments("/*\n * returns the value\n */\nconst a = 1;\n")[0]).toMatchObject({ line: 1, endLine: 3 });
    expect(findUnclassifiedComments("// returns the value\n// and does it again\nconst a = 1;\n")[0]).toMatchObject({ line: 1, endLine: 2 });
    expect(findUnclassifiedComments("// returns the value\n\n// and again\nconst a = 1;\n")).toHaveLength(2);
    expect(findUnclassifiedComments('// returns the value\nconst d = load("docs/spec.md"); // and again\n').map(({ line, endLine }) => [line, endLine])).toEqual([[1, 1], [2, 2]]);
    expect(findUnclassifiedComments("/** Public API doc. */\n// helper below\nexport function f() {}\n")).toHaveLength(2);

    const engine = "packages/engine/src/x.ts";
    const commands = "packages/commands/src/x.ts";
    const cli = "packages/cli/src/x.ts";
    expect(findUnclassifiedComments("// hash-gate: authorized \u2014 a staged digest proves the reviewed rows\n", "c", engine)).toEqual([]);
    expect(findUnclassifiedComments("// reachability: manual \u2014 runtime-selected verbs cover these branches\n", "c", commands)).toEqual([]);
    for (const [text, path] of [
      ["// hash-gate: authorized - wrong dash\n", engine],
      ["// hash-gate: authorized \u2014   \n", engine],
      ["// hash-gate: authorized\n", engine],
      ["// note: hash-gate: authorized \u2014 a mention\n", engine],
      ["/**\n * hash-gate: authorized \u2014 block form\n */\n", engine],
      ["// hash-gate: authorized \u2014 wrong root\n", commands],
      ["// reachability: manual \u2014\n", commands],
      ["// reachability: manual \u2014 wrong root\n", cli],
      ["// hash-gate: authorized \u2014 unanchored\n", undefined],
    ] as const) {
      expect(findUnclassifiedComments(text, "c", path), `${path}: ${text}`).toHaveLength(1);
    }
  });

  test("dialect follows extension and governs floor division, shebang, shell paths, and hash comments", () => {
    expect(findUnclassifiedComments("return numerator // denominator\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("return numerator // denominator\n")).toHaveLength(1);
    expect(findUnclassifiedComments("# https://example.com/wire-format\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("# see docs/adr/0007\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("# see docs/wire-format.md\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("#!/usr/bin/env bash\nset -e\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("#!/usr/bin/env python3\nimport sys\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("#!/usr/bin/env bash\n# prints the value\n", "hash")).toMatchObject([{ line: 2, text: "# prints the value" }]);
    expect(findUnclassifiedComments("# returns the value\n", "hash")).toMatchObject([{ line: 1, text: "# returns the value" }]);
    expect(findUnclassifiedComments("src=/usr/local//bin/run\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments("echo ${#SCREENS[@]}\n", "hash")).toEqual([]);
    expect(findUnclassifiedComments('x = "a # b"\n', "hash")).toEqual([]);
    expect(findUnclassifiedComments("def f():  # returns the value\n", "hash")).toHaveLength(1);
    for (const f of ["a/b/scan.py", "run.sh", "x.BASH", "lib.zsh", "task.rb"]) expect(sourceDialect(f)).toBe("hash");
    for (const f of ["scan.ts", "scan.tsx", "main.go", "lib.rs", "README.md", "noext"]) expect(sourceDialect(f)).toBe("c");
  });
});

describe("findEphemeralCitations", () => {
  test("flags concrete task artifacts and sdd deeplinks in source order; skips placeholders and globs", () => {
    const concrete = findEphemeralCitations("- write report to task-2-report.md\n- review diff at task-1.diff\n- fix report at task-3-fix-report.md\n- deeplink .mstar/sdd/20260815-x/\n");
    expect(concrete).toEqual([
      { line: 1, kind: "task-artifact", match: "task-2-report" },
      { line: 2, kind: "task-artifact", match: "task-1.diff" },
      { line: 3, kind: "task-artifact", match: "task-3-fix-report" },
      { line: 4, kind: "sdd-deeplink", match: ".mstar/sdd/20260815-x" },
    ]);
    expect(findEphemeralCitations("- task-12-report\n- task-1-brief\n- task-2-diff\n").map((c) => c.match)).toEqual([
      "task-12-report", "task-1-brief", "task-2-diff",
    ]);
    expect(findEphemeralCitations("- .agents/sdd/20260815-x/\n- .mstar/sdd/20260816-example/task-3-report.md\n")).toEqual([
      { line: 1, match: ".agents/sdd/20260815-x", kind: "sdd-deeplink" },
      { line: 2, match: ".mstar/sdd/20260816-example", kind: "sdd-deeplink" },
      { line: 2, match: "task-3-report", kind: "task-artifact" },
    ]);
    expect(findEphemeralCitations("both on one line: .mstar/sdd/20260815-x/ contains task-3-report.md\n").map((c) => [c.line, c.kind])).toEqual([
      [1, "sdd-deeplink"], [1, "task-artifact"],
    ]);
    for (const clean of [
      "",
      "mentions task-2-reporting",
      "- task-N-brief.md\n- task-N-report\n- <plan-id>\n- {SDD_DIR}/task-N-report.md\n- .mstar/sdd/<plan-id>/review/\n- .mstar/sdd/{SDD_DIR}/\n",
      "Implementer writes full report to `task-N-report.md`. Return to PM only:\n",
      "Allow `.mstar/sdd/**` and `.agents/sdd/**` globs.\n",
    ]) {
      expect(findEphemeralCitations(clean), clean).toEqual([]);
    }
  });
});

describe("findProvenanceCitations", () => {
  test("flags dated plan/iteration ids and harness paths; skips examples, placeholders, versions, layout, and sdd", () => {
    expect(
      findProvenanceCitations(
        "removal tracked in plan 20991231-sample-plan\n" +
          "gate notes for iter-20990101-sample-iteration\n" +
          "deeplink .mstar/plans/20991231-sample-plan/tasks.md\n" +
          "mirror layout .agents/plans/20990102-sample-agent/report.md\n",
      ),
    ).toEqual([
      { line: 1, kind: "plan-id", match: "20991231-sample-plan" },
      { line: 2, kind: "plan-id", match: "20990101-sample-iteration" },
      { line: 3, kind: "harness-path", match: ".mstar/plans/20991231-sample-plan/tasks.md" },
      { line: 4, kind: "harness-path", match: ".agents/plans/20990102-sample-agent/report.md" },
    ]);
    expect(findProvenanceCitations(".mstar/plans/20991231-sample-plan.md ships with 20991231-sample-plan mentioned")).toEqual([
      { line: 1, match: ".mstar/plans/20991231-sample-plan.md", kind: "harness-path" },
      { line: 1, match: "20991231-sample-plan", kind: "plan-id" },
    ]);
    expect(findProvenanceCitations("tracked in .mstar/plans/20991231-sample-plan/tasks.md.")).toEqual([
      { line: 1, match: ".mstar/plans/20991231-sample-plan/tasks.md", kind: "harness-path" },
    ]);
    for (const clean of [
      "",
      "removal tracked in plan 20991231-example-plan",
      "see 20260717-example for the template form",
      "version token 20260908-v3.9.0 stays out",
      "placeholder shapes: task-N-plan, <plan-id>, {plan-id}",
      "plain dates 2026-08-16 and 20260816 are not id tokens",
      "layout lines: .mstar/plans/, .mstar/status.json, .mstar/knowledge/<category>/",
      "sdd surface: .mstar/sdd/20991231-sample-plan/task-1-report.md",
      "sdd mirror: .agents/sdd/20991231-sample-plan/",
      "allow `.mstar/sdd/**` and `.agents/sdd/**` globs",
      "template .mstar/plans/<plan-id>/tasks.md",
    ]) {
      expect(findProvenanceCitations(clean), clean).toEqual([]);
    }
  });

  test.skipIf(CORPUS === null)("real corpus: zero provenance citations across skills/", () => {
    const stack = [CORPUS as string];
    const hits: string[] = [];
    let checked = 0;
    while (stack.length > 0) {
      const dir = stack.pop()!;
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
  });
});

describe("assertSddTddTriple", () => {
  const tripleComplete = "## Task 1 report\nCovering test file(s): packages/engine/test/lint.test.ts\nCommand run: `bun test packages/engine/test/lint.test.ts`\nOutput:\n```\n 12 pass\n 0 fail\n```\n";
  const scopedReport = [
    "Verification mode: scoped-check",
    "Changed files: skills/example/SKILL.md",
    "Tests: N/A",
    "Reason: Policy text changed; the affected trigger and scope contract are checked.",
    "Check command: rg -n 'scoped rule' skills/example/SKILL.md",
    "Check result: exit 0; the changed rule and referenced boundary are present.",
    "",
  ].join("\n");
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
  const lowercaseLabels = (report: string) =>
    report.split("\n").map((line) => {
      const m = /^(Scenario|Criterion|Contract revision|Prototype revision|Contract result|Prototype result|Artifact):/.exec(line);
      return m ? `${m[1]!.toLowerCase()}:${line.slice(m[1]!.length + 1)}` : line;
    }).join("\n");
  const missingArtifact = (report: string) =>
    report.replace("Prototype result: match", "Prototype result: missing").replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: missing");

  test("TDD triple, prose-only, scoped-check, and verification round rules", () => {
    expect(assertSddTddTriple(tripleComplete)).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple("## Task 1 report\nImplemented it. Tests looked good.\n")).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple("")).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(scopedReport)).toEqual({ ok: true, violations: [] });
    for (const output of ["skills/example/SKILL.md:12: scoped rule", "README.md -> README_CN.md", '{"valid":true}']) {
      expect(assertSddTddTriple(scopedReport.replace("exit 0; the changed rule and referenced boundary are present.", output)).ok).toBe(true);
    }
    expect(assertSddTddTriple(`## Verification round: initial\n${scopedReport}\n## Verification round: fix 1\n${scopedReport}`).ok).toBe(true);
    expect(assertSddTddTriple(`${scopedReport}\n## Verification round: fix 1\n`).ok).toBe(true);
    expect(assertSddTddTriple(`${scopedReport}\n## Verification round: code fix\n${tripleComplete}`).ok).toBe(true);

    expect(assertSddTddTriple(`${scopedReport}\n## Verification round: fix 1\nVerification mode: scoped-check\n${scopedReport}`).ok).toBe(false);
    expect(assertSddTddTriple(`${tripleComplete}\n${scopedReport}\n## Verification round: fix 1\n${withoutPrefix(scopedReport, "Check command:")}`).ok).toBe(false);
    expect(assertSddTddTriple(`${tripleComplete}\n${scopedReport}\n## Verification round: fix 1\n${withoutPrefix(scopedReport, "Verification mode:")}`).ok).toBe(false);
    for (const label of ["", "TBD"]) expect(assertSddTddTriple(`${scopedReport}\n## Verification round: ${label}\n`).ok).toBe(false);
    for (const mode of ["docs-only", "full", ""]) expect(assertSddTddTriple(`Verification mode: ${mode}\n${tripleComplete}`).ok).toBe(false);
    expect(assertSddTddTriple(`Verification mode: scoped-check\n${scopedReport}`).ok).toBe(false);
    expect(assertSddTddTriple(`${scopedReport}Reason: another claim\n`).ok).toBe(false);
    expect(assertSddTddTriple(scopedReport.replace("exit 0; the changed rule and referenced boundary are present.", "N/A")).ok).toBe(false);
    expect(assertSddTddTriple(scopedReport.replace("Tests: N/A", "Tests: skipped")).ok).toBe(false);
    expect(assertSddTddTriple("Covering test file(s): N/A\nCommand run: bun test\n12 pass / 0 fail").ok).toBe(false);
    expect(codes(assertSddTddTriple("## Task 1 report\nTests: N/A\nDid the work.\n"))).toEqual(["lint.sdd-evidence.bare-tests-na"]);
  });

  test.each(["Changed files", "Tests", "Reason", "Check command", "Check result"])(
    "scoped-check rejects missing or placeholder %s",
    (field) => {
      expect(assertSddTddTriple(withoutPrefix(scopedReport, `${field}:`)).ok).toBe(false);
      for (const value of ["", "TBD", "..."]) {
        expect(assertSddTddTriple(replacePrefix(scopedReport, `${field}:`, `${field}: ${value}`)).ok).toBe(false);
      }
    },
  );

  test.each(["Criterion", "Contract revision", "Prototype revision", "Contract result", "Prototype result"])(
    "scenario rejects missing, placeholder, and duplicate %s",
    (field) => {
      const code = `lint.sdd-evidence.scenario-${field.toLowerCase().replaceAll(" ", "-")}`;
      const missing = assertSddTddTriple(withoutPrefix(scenarioBlock, `${field}:`));
      expect(codes(missing)).toEqual([code]);
      expect(missing.violations[0]!.message).toContain("first paint");
      for (const value of ["", "TBD", "..."]) {
        expect(codes(assertSddTddTriple(replacePrefix(scenarioBlock, `${field}:`, `${field}: ${value}`)))).toEqual([code]);
      }
      expect(assertSddTddTriple(`${scenarioBlock}\n${field}: again`).ok).toBe(false);
    },
  );

  test("scenario Artifact, enum, stale baseline, and plan-scoping rules", () => {
    expect(assertSddTddTriple(scenarioBlock)).toEqual({ ok: true, violations: [] });
    const invalidScenario = scenarioBlock.replace("Contract result: match", "Contract result: passed");
    expect(codes(assertSddTddTriple(`## Task 1 report\nTests: N/A\n${invalidScenario}\n`))).toEqual([
      "lint.sdd-evidence.bare-tests-na", "lint.sdd-evidence.scenario-contract-result",
    ]);
    expect(codes(assertSddTddTriple(`Verification mode: docs-only\n${invalidScenario}\n`))).toEqual([
      "lint.sdd-evidence.invalid-mode", "lint.sdd-evidence.scenario-contract-result",
    ]);
    expect(codes(assertSddTddTriple(`## Verification round: \n${invalidScenario}\n`))).toEqual([
      "lint.sdd-evidence.invalid-round", "lint.sdd-evidence.scenario-contract-result",
    ]);

    for (const bad of [
      withoutPrefix(scenarioBlock, "Artifact:"),
      replacePrefix(scenarioBlock, "Artifact:", "Artifact:"),
      replacePrefix(scenarioBlock, "Artifact:", "Artifact: TBD"),
      `${scenarioBlock}\nArtifact: another.png`,
    ]) {
      const r = assertSddTddTriple(bad);
      expect(codes(r)).toEqual(["lint.sdd-evidence.scenario-artifact"]);
      expect(r.violations[0]!.message).not.toContain("missing");
    }

    for (const field of ["Contract result", "Prototype result"]) {
      const r = assertSddTddTriple(replacePrefix(scenarioBlock, `${field}:`, `${field}: passed`));
      expect(codes(r)).toEqual([`lint.sdd-evidence.scenario-${field.toLowerCase().replaceAll(" ", "-")}`]);
      expect(r.violations[0]!.message).toContain("match | mismatch | missing");
    }
    expect(assertSddTddTriple(scenarioBlock.replace("Prototype result: match", "Prototype result: mismatch")).ok).toBe(true);

    for (const missingSpelling of ["missing", "`missing`", "Missing", "`Missing`"]) {
      const res = assertSddTddTriple(scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", `Artifact: ${missingSpelling}`));
      expect(codes(res)).toEqual(["lint.sdd-evidence.scenario-contract-result", "lint.sdd-evidence.scenario-prototype-result"]);
      const expectedReset = missingSpelling.startsWith("`") ? ": `missing`" : ": missing";
      expect(assertSddTddTriple(scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", `Artifact: ${missingSpelling}`).replaceAll(": match", expectedReset))).toEqual({ ok: true, violations: [] });
    }
    expect(assertSddTddTriple(scenarioBlock.replace("Artifact: .mstar/sdd/example/evidence/task-9/home.png", "Artifact: .mstar/sdd/example/evidence/task-9/Missing.png"))).toEqual({ ok: true, violations: [] });

    const offEnumMissing = assertSddTddTriple(missingArtifact(scenarioBlock.replace("Contract result: match", "Contract result: passed")));
    expect(codes(offEnumMissing)).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(offEnumMissing.violations[0]!.message).toContain("match | mismatch | missing");
    expect(offEnumMissing.violations[0]!.message).not.toContain("Artifact: missing");
    expect(codes(assertSddTddTriple(`${missingArtifact(scenarioBlock)}\nContract result: match`))).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(codes(assertSddTddTriple(missingArtifact(withoutPrefix(scenarioBlock, "Contract result:"))))).toEqual(["lint.sdd-evidence.scenario-contract-result"]);

    expect(assertSddTddTriple(`${scenarioBlock}\n## Verification round: fix 1\n`)).toEqual({ ok: true, violations: [] });
    expect(codes(assertSddTddTriple(`${scenarioBlock}\n## Verification round: fix 1\n${withoutPrefix(scenarioBlock, "Contract result:")}`))).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);

    expect(assertSddTddTriple(scenarioBlock, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true })).toEqual({ ok: true, violations: [] });
    for (const [baselines, code, actual, declared] of [
      [{ contractRevision: "r2", prototypeRevision: "p1", prototypeConfirmed: true }, "lint.sdd-evidence.scenario-contract-revision-stale", "r1", "r2"],
      [{ contractRevision: "r1", prototypeRevision: "p2", prototypeConfirmed: true }, "lint.sdd-evidence.scenario-prototype-revision-stale", "p1", "p2"],
    ] as const) {
      const r = assertSddTddTriple(scenarioBlock, baselines);
      expect(codes(r)).toEqual([code]);
      expect(r.violations[0]!.message).toContain(`"${actual}"`);
      expect(r.violations[0]!.message).toContain(`"${declared}"`);
      expect(r.violations[0]!.message).toContain("first paint");
      expect(r.violations[0]!.message).toContain('both results "missing"');
      expect(r.violations[0]!.message).toContain("recapture");
    }
    expect(codes(assertSddTddTriple(scenarioBlock.replaceAll(": match", ": missing"), { contractRevision: "r2", prototypeRevision: "p1", prototypeConfirmed: true }))).toEqual([
      "lint.sdd-evidence.scenario-contract-revision-stale",
    ]);

    const undeclared = assertSddTddTriple(scenarioBlock, { contractRevision: "r1", prototypeRevision: "", prototypeConfirmed: false });
    expect(codes(undeclared)).toEqual(["lint.sdd-evidence.scenario-prototype-revision-undeclared"]);
    expect(undeclared.violations[0]!.message).toContain("prototype_revision");

    const unconfirmed = assertSddTddTriple(scenarioBlock, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: false });
    expect(codes(unconfirmed)).toEqual(["lint.sdd-evidence.scenario-prototype-revision-unconfirmed"]);
    expect(unconfirmed.violations[0]!.fix).toContain("prototype_confirmation: owner-confirmed");

    const prose = "## Task 1 report\nScenario: first paint looked right.\n";
    for (const surface of ["behavioral", "none"]) {
      expect(assertSddTddTriple(prose, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true, verificationSurface: surface })).toEqual({ ok: true, violations: [] });
    }
    expect(codes(assertSddTddTriple(prose))).toContain("lint.sdd-evidence.scenario-criterion");
    expect(codes(assertSddTddTriple(withoutPrefix(scenarioBlock, "Contract result:"), { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true, verificationSurface: "visual", verificationCadence: "final" }))).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
    for (const cadence of ["sync-checkpoint", "async-sidecar"]) {
      expect(assertSddTddTriple(prose, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true, verificationSurface: "visual", verificationCadence: cadence })).toEqual({ ok: true, violations: [] });
    }
    const plan = planFrontMatter("20991231-example-plan", "# Plan\n", {
      verification_surface: "behavioral", verification_confirmation: "owner-confirmed",
      verification_cadence: "async-sidecar", prototype_revision: "p1", prototype_confirmation: "owner-confirmed",
    });
    expect(planEvidenceBaselines(plan)).toMatchObject({ verificationSurface: "behavioral", verificationCadence: "async-sidecar" });
    for (const field of ["Criterion", "Contract revision", "Prototype revision"]) {
      expect(codes(assertSddTddTriple(replacePrefix(scenarioBlock, `${field}:`, `${field}: missing`)))).toEqual([
        `lint.sdd-evidence.scenario-${field.toLowerCase().replaceAll(" ", "-")}`,
      ]);
    }
  });

  test("scenario boundary parsing: headings, fences, HTML comments, indentation, inline code, and case folding", () => {
    const noContractResult = withoutPrefix(scenarioBlock, "Contract result:");
    const noProtoResult = withoutPrefix(scenarioBlock, "Prototype result:");
    const indentedSample = noContractResult.split("\n").map((l) => `    ${l}`).join("\n");

    expect(codes(assertSddTddTriple(`${noContractResult}\n## Capture notes\nContract result: match\n`))).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(assertSddTddTriple(`${scenarioBlock}\n## Capture notes\nCriterion: PB-9\nContract result: mismatch\n`)).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(scenarioBlock.replace("Artifact:", "```text\n# not a section\n```\nArtifact:"))).toEqual({ ok: true, violations: [] });
    expect(codes(assertSddTddTriple(`${noContractResult}\nCapture notes\n---\nContract result: match\n`))).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(assertSddTddTriple(`${scenarioBlock}\nCapture notes\n===\nCriterion: PB-9\nContract result: mismatch\n`)).toEqual({ ok: true, violations: [] });
    expect(codes(assertSddTddTriple(`${noContractResult}\n\nContract result: match\n---\n`))).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(assertSddTddTriple(`${scenarioBlock}\n\nContract result: match\n---\n`)).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(scenarioBlock.replace("Artifact:", "````text\n# not a section\n```\nContract result: mismatch\n~~~\n````\nArtifact:"))).toEqual({ ok: true, violations: [] });
    expect(codes(assertSddTddTriple(scenarioBlock.replace("Artifact:", "```text\n# not a section\n```` \nCriterion: PB-9\nArtifact:")))).toEqual(["lint.sdd-evidence.scenario-criterion"]);

    for (const marker of ["    ```", "\t```"]) {
      const ex = ["```text", marker, "Scenario: leaked capture", "Criterion: PB-9", "```"].join("\n");
      expect(assertSddTddTriple(scenarioBlock.replace("Artifact:", `${ex}\nArtifact:`))).toEqual({ ok: true, violations: [] });
    }
    expect(codes(assertSddTddTriple(`## Task 1 report\n\n\`\`\`html\n    \`\`\`\n<!-- example note\n\`\`\`\n\n${noContractResult}\n`))).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);
    expect(assertSddTddTriple(`## Task 1 report\n\n<!--\n${noContractResult}\n-->\n`)).toEqual({ ok: true, violations: [] });
    expect(codes(assertSddTddTriple(`${noProtoResult}\n<!--\nPrototype result: match\n-->\n`))).toEqual(["lint.sdd-evidence.scenario-prototype-result"]);
    expect(assertSddTddTriple(`${scenarioBlock}\n<!--\nCriterion: PB-9\n-->\n`)).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(`## Task 1 report\n\n<!--\nScenario: retired capture\nCriterion: PB-9\n-->\n\n${scenarioBlock}\n`)).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(scenarioBlock.replace("Contract result: match", "Contract result: match <!-- note -->").replace("Artifact: ", "Artifact: <!-- note -->"))).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(scenarioBlock.replace("Criterion: PB-1", "Criterion: PB-1 <!--\nPrototype revision: p2\nPrototype result: mismatch\n-->"), { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true })).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(scenarioBlock.replace("Artifact:", "```html\n<!--\n<!-- still example text\n```\nArtifact:"))).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(scenarioBlock.replace("Artifact:", "<!--\n```text\n-->\nArtifact:"))).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(`## Task 1 report\n\n${indentedSample}\n`)).toEqual({ ok: true, violations: [] });
    expect(assertSddTddTriple(`${scenarioBlock}\n\n    Criterion: PB-9\n    Contract result: mismatch\n`)).toEqual({ ok: true, violations: [] });
    expect(codes(assertSddTddTriple(`## Task 1 report\n\n${indentedSample}\n\n${scenarioBlock.replace("Contract result: match", "Contract result: passed")}\n`))).toEqual([
      "lint.sdd-evidence.scenario-contract-result",
    ]);

    for (const field of ["Contract revision", "Prototype revision"] as const) {
      const wrapped = scenarioBlock.split("\n").map((l) => (l.startsWith(`${field}:`) ? `${field}: \`${l.slice(field.length + 2)}\`` : l)).join("\n");
      expect(assertSddTddTriple(wrapped, { contractRevision: "r1", prototypeRevision: "p1", prototypeConfirmed: true })).toEqual({ ok: true, violations: [] });
    }
    for (const field of ["Contract result", "Prototype result"] as const) {
      for (const value of ["match", "mismatch", "missing"]) {
        expect(assertSddTddTriple(replacePrefix(scenarioBlock, `${field}:`, `${field}: \`${value}\``))).toEqual({ ok: true, violations: [] });
      }
    }

    const lower = lowercaseLabels(scenarioBlock);
    expect(assertSddTddTriple(lower)).toEqual({ ok: true, violations: [] });
    expect(codes(assertSddTddTriple(lower.replace("artifact: .mstar/sdd/example/evidence/task-9/home.png", "artifact: missing")))).toEqual([
      "lint.sdd-evidence.scenario-contract-result", "lint.sdd-evidence.scenario-prototype-result",
    ]);
    const lowerMissing = assertSddTddTriple(withoutPrefix(lower, "contract result:"));
    expect(codes(lowerMissing)).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(lowerMissing.violations[0]!.message).toContain("first paint");
    expect(codes(assertSddTddTriple(`${scenarioBlock}\nCONTRACT RESULT: mismatch`))).toEqual(["lint.sdd-evidence.scenario-contract-result"]);
    expect(codes(assertSddTddTriple(`${scenarioBlock}\nprototype REVISION: p2`))).toEqual(["lint.sdd-evidence.scenario-prototype-revision"]);
  });
});

describe("planQualityBar", () => {
  test("placeholder scan flags TBD/TODO/TBA/ellipsis and ignores code, frontmatter, negation, and lifecycle Todo", () => {
    const body = "# Sample plan\n- [ ] Task 1: figure out TBD details\n- [ ] Task 2: TODO list\nThe API version is TBA.\nFiles: a.ts, b.ts, ...\n";
    const startLine = VALID_PLAN_FENCE.split("\n").length + 1;
    const res = planQualityBar(VALID_PLAN_FENCE + body);
    expect(res.ok).toBe(false);
    expect(res.findings).toEqual([
      { token: "TBD", line: startLine, text: "- [ ] Task 1: figure out TBD details" },
      { token: "TODO", line: startLine + 1, text: "- [ ] Task 2: TODO list" },
      { token: "TBA", line: startLine + 2, text: "The API version is TBA." },
      { token: "...", line: startLine + 3, text: "Files: a.ts, b.ts, ..." },
    ]);
    expect(res.violations.every((v) => v.code === "lint.plan-quality.placeholder")).toBe(true);
    expect(res.violations[0]!.message).toContain('"TBD"');
    expect(res.violations[0]!.message).toContain(`line ${startLine}`);

    expect(planQualityBar("# Plan\n- [ ] tbd lower-case\n- [ ] tOdo mixed case\n").findings.map((f) => f.token)).toEqual(["TBD", "TODO"]);
    expect(planQualityBar(`${VALID_PLAN_FENCE}# Plan\n\`\`\`\nsrc/{core,path,status,...}.ts\n\`\`\`\nInline: \`...\` stays exempt.\n`)).toMatchObject({ ok: true, findings: [] });
    expect(planQualityBar("# Plan\n- Produces: `planQualityBar` (no TBD/placeholder/TODO), per the quality bar.\n- [ ] Version: TBD\n").findings).toEqual([
      { token: "TBD", line: 3, text: "- [ ] Version: TBD" },
    ]);
    expect(planQualityBar("# Plan\n- [ ] TODOs: wire the gate\n").findings).toEqual([{ token: "TODO", line: 2, text: "- [ ] TODOs: wire the gate" }]);
    expect(planQualityBar("This plan has no TBD yet, and TODO items remain.").findings.map((f) => [f.token, f.line])).toEqual([["TODO", 1]]);
    expect(planQualityBar(`${VALID_PLAN_FENCE}# Sample plan\n- [ ] Task 1: implement findSimplifyMarkers\n`)).toMatchObject({ ok: true, violations: [] });
    expect(planQualityBar("---\nplan_id: example\nstatus: Todo\n---\n\n# Plan\n\n- [ ] Version: TBD\n").findings).toEqual([{ token: "TBD", line: 8, text: "- [ ] Version: TBD" }]);
    expect(planQualityBar("---\n- [ ] Version: TBD\n").findings).toEqual([{ token: "TBD", line: 2, text: "- [ ] Version: TBD" }]);
    expect(planQualityBar("# Plan\n\nstatus: open maps to Todo\n\n- [ ] Phase: Todo\n").findings).toEqual([]);
    expect(planQualityBar("# Plan\n- [ ] Status: Todo\n- [ ] TODO: wire the gate\n").findings).toEqual([{ token: "TODO", line: 3, text: "- [ ] TODO: wire the gate" }]);
  });

  test("verification-set maps Files entries on code/skills/scripts surfaces to required gates", () => {
    const enginePlan = `${VALID_PLAN_FENCE}# Plan\n\n**Files:**\n- Modify: \`packages/engine/src/lint.ts\`\n\n- [ ] Run: \`bun test packages/engine/test/lint.test.ts\`\n`;
    const missingEngine = planQualityBar(enginePlan);
    expect(codes(missingEngine)).toEqual(["lint.plan-quality.verification-set"]);
    expect(missingEngine.violations[0]!.message).toContain("bun run lint:ascii-literals");
    expect(planQualityBar(enginePlan.replace("- [ ] Run: ", "- [ ] Run: `bun run lint:ascii-literals`; ")).violations).toEqual([]);

    const multi = planQualityBar(`${VALID_PLAN_FENCE}# Plan\n\n**Files:**\n- Modify: \`skills/mstar-artifacts/SKILL.md\`\n- Modify: \`scripts/rule-duplication.ts\`\n`);
    expect(multi.violations.every((v) => v.code === "lint.plan-quality.verification-set")).toBe(true);
    expect(multi.violations.map((v) => v.message).join("\n")).toContain("bun run validation:drift");
    expect(multi.violations.map((v) => v.message).join("\n")).toContain("bun test scripts/rule-duplication.test.ts");

    expect(planQualityBar(`${VALID_PLAN_FENCE}# Plan\n\n- [ ] Rewrite prose.\n`).violations).toEqual([]);
    expect(planQualityBar(`${VALID_PLAN_FENCE}**Files:**\n- Modify: \`scripts/lint-refusal-quality.ts\`\n\n- [ ] Scoped-check: \`bun run lint:refusal-quality\` exits 0.\n`).violations).toEqual([]);
    expect(codes(planQualityBar(`${VALID_PLAN_FENCE}**Files:**\n- Modify: \`scripts/rule-duplication.ts\`\n\nGlobal constraint: \`bun test scripts/rule-duplication.test.ts\` exists.\n`))).toEqual(["lint.plan-quality.verification-set"]);
    expect(planQualityBar(`${VALID_PLAN_FENCE}**Files:**\n- Modify: \`packages/omp/scripts/declaration-diff.ts\`, \`packages/judgment/scripts/evaluate.ts\`\n\n- [ ] Run: \`bun test packages/omp/test/declaration-diff.test.ts\`\n`).violations).toEqual([]);
    expect(planQualityBar(`${VALID_PLAN_FENCE}**Files:**\n- Modify: only the paths \`bun run release:prepare -- --minor\` rewrites under \`.changes/archive/\`\n\n- [ ] Run: \`bun run release:validate\` once.\n`).violations).toEqual([]);
    expect(planQualityBar(`${VALID_PLAN_FENCE}**Files:**\n- Modify: \`scripts/adr-check.ts\`\n\n- [ ] Run: \`bun test packages/engine/test/lint.test.ts\`\n`).violations[0]!.message).toContain("bun test scripts/adr-check.test.ts");
    expect(planQualityBar(`${VALID_PLAN_FENCE}# Plan\n\n\`\`\`markdown\n- Modify: \`skills/example/SKILL.md\`\n\`\`\`\n`).violations).toEqual([]);
    expect(codes(planQualityBar(`${VALID_PLAN_FENCE}# Plan\n\n**Files:**\n- Modify: \`skills/mstar-artifacts/SKILL.md\`\n\n\`\`\`\n- [ ] Run: \`bun run validation:drift\`\n\`\`\`\n`))).toEqual(["lint.plan-quality.verification-set"]);
  });

  test("plan front-matter schema namespace mapping", () => {
    expect(planQualityBar(`${VALID_PLAN_FENCE}# Plan\n`).violations).toEqual([]);
    const missing = planQualityBar(VALID_PLAN_FENCE.replace("working_branch: main\n", "") + "# Plan\n");
    expect(codes(missing)).toEqual(["lint.plan.frontmatter.missing"]);
    expect(missing.violations[0]!.message).toMatch(/^plan:1: missing required field working_branch/);
    const invalid = planQualityBar(VALID_PLAN_FENCE.replace("execution: inline", "execution: fast") + "# Plan\n");
    expect(codes(invalid)).toEqual(["lint.plan.frontmatter.invalid"]);
    expect(invalid.violations[0]!.message).toContain("plan:3: invalid execution");
    const absent = planQualityBar("# Plan\n- [ ] implement the gate\n");
    expect(codes(absent)).toEqual(["lint.plan.frontmatter.absent"]);
    expect(absent.violations[0]!.message).toMatch(/^plan:1: no front matter fence/);
    const unknown = planQualityBar(VALID_PLAN_FENCE.replace("status: InProgress", "status: InProgress\nflavor: spicy") + "# Plan\n");
    expect(codes(unknown)).toEqual(["lint.plan.frontmatter.unknown"]);
    expect(unknown.violations[0]!.message).toContain("plan:10: unknown field flavor");
  });
});

describe("planQualityBar Goal Contract", () => {
  function revisionCell(declarations: string): string {
    const token = /^goal_contract_revision:[ \t]*(.*)$/m.exec(declarations)?.[1] ?? "r1";
    const quoted = /^"(.*)"$/s.exec(token) ?? /^'(.*)'$/s.exec(token);
    const value = (quoted?.[1] ?? token).replace(/\\(["\\])/g, "$1");
    return value.trim() === value ? value : `\`${value}\``;
  }
  function contractPlan(section: string, declarations = GOAL_CONTRACT_DECLARATIONS): string {
    const body = section.replace(/(\| AC-1 \| )[^|]*(\|)/, (_m, lead, trail) => `${lead}${revisionCell(declarations)}${trail}`);
    return planFrontMatter("20991231-example-plan", body, { execution: "inline", goal_contract: "" })
      .replace(/^goal_contract_.*$\n?/gm, "")
      .replace("status: InProgress", `status: InProgress\n${declarations}`);
  }
  const declWith = (declared: string, confirmed: string) =>
    GOAL_CONTRACT_DECLARATIONS.replace("goal_contract_revision: r1", `goal_contract_revision: ${declared}`).replace(
      "goal_contract_confirmed_revision: r1",
      `goal_contract_confirmed_revision: ${confirmed}`,
    );
  const indented = (text: string) => text.replace(/^(?=.)/gm, "    ");

  test("complete contract admits; missing section/trace refuse", () => {
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE)).violations).toEqual([]);
    const noTrace = GOAL_CONTRACT_COMPLETE.slice(0, GOAL_CONTRACT_COMPLETE.indexOf("\n## Acceptance Criteria")).replace("- G1: ", "");
    expect(codes(planQualityBar(contractPlan(noTrace)))).toEqual(["lint.plan.trace.enumeration", "lint.plan.trace.table"]);
    const missing = planQualityBar(contractPlan("# Plan\n\n- [ ] Implement.\n"));
    expect(codes(missing)).toEqual(["lint.plan.goal-contract.missing"]);
    expect(missing.violations[0]!.message).toContain("### Non-goals");
    expect(missing.violations[0]!.fix).toContain("## Goal Contract section");
  });

  test.each([
    ["Goal", ["lint.plan.goal-contract.part"]],
    ["Target users", ["lint.plan.goal-contract.part"]],
    ["Expected behavior change", ["lint.plan.goal-contract.part"]],
    ["Non-goals", ["lint.plan.goal-contract.part"]],
    ["Success signals", ["lint.plan.goal-contract.part", "lint.plan.trace.enumeration"]],
    ["Assumptions", ["lint.plan.goal-contract.part"]],
  ] satisfies Array<[string, string[]]>)("missing ### %s refuses", (part, expected) => {
    const r = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE.split("\n").filter((l) => l !== `### ${part}`).join("\n")));
    expect(codes(r)).toEqual(expected);
    expect(r.violations[0]!.message).toContain(`### ${part}`);
    expect(r.violations[0]!.fix).toContain(`### ${part}`);
  });

  test("empty parts, comments, fences, indentation, duplicates, and ATX closing markers", () => {
    const emptyGoal = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE.replace("Keep the plan's confirmed intent binding at admission.\n", "")));
    expect(codes(emptyGoal)).toEqual(["lint.plan.goal-contract.part"]);
    expect(emptyGoal.violations[0]!.message).toContain('"### Goal" is empty');

    const emptyAssumptions = `${GOAL_CONTRACT_COMPLETE.replace("The frontmatter reader stays the admission seam.\n", "")}## Architecture\n\nAdmission.\n\n**Tech Stack:** Bun.\n`;
    expect(planQualityBar(contractPlan(emptyAssumptions)).violations[0]!.message).toContain('"### Assumptions" is empty');
    expect(planQualityBar(contractPlan(`${GOAL_CONTRACT_COMPLETE}## Architecture\n\nAdmission.\n`)).violations).toEqual([]);

    for (const content of ["<!-- awaiting -->", "<!-- awaiting\nmore -->", "#### Details", "#### Details\n\n##### More"]) {
      expect(codes(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE.replace("Keep the plan's confirmed intent binding at admission.", content))))).toEqual([
        "lint.plan.goal-contract.part",
      ]);
    }
    for (const content of ["#### Why\n\nKeep the plan's confirmed intent binding at admission.", "<!-- note --> Keep the plan's confirmed intent binding at admission."]) {
      expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE.replace("Keep the plan's confirmed intent binding at admission.", content))).violations).toEqual([]);
    }

    for (const hidden of [
      `\`\`\`markdown\n${GOAL_CONTRACT_COMPLETE}\`\`\`\n`,
      `<!-- hidden\n${GOAL_CONTRACT_COMPLETE}-->\n`,
      indented(GOAL_CONTRACT_COMPLETE),
      `\`\`\`\`markdown\n\`\`\`markdown\n${GOAL_CONTRACT_COMPLETE}\`\`\`\n\`\`\`\`\n`,
      `\`\`\`\`markdown\n~~~\n${GOAL_CONTRACT_COMPLETE}\`\`\`\`\n`,
      `\`\`\`\`markdown\n\`\`\`\`\`more\n${GOAL_CONTRACT_COMPLETE}\`\`\`\`\n`,
    ]) {
      expect(codes(planQualityBar(contractPlan(hidden)))).toEqual(["lint.plan.goal-contract.missing"]);
    }

    for (const visible of [
      `${GOAL_CONTRACT_COMPLETE}\n${indented(GOAL_CONTRACT_COMPLETE)}`,
      GOAL_CONTRACT_COMPLETE.replace("Keep the plan's confirmed intent binding at admission.", "    - Keep the plan's confirmed intent binding at admission."),
      `<!-- note\n    indented\n-->\n${GOAL_CONTRACT_COMPLETE}`,
      `<!-- note -->\n${GOAL_CONTRACT_COMPLETE}<!-- end -->\n`,
      `<!-- note\n\`\`\`\n-->\n${GOAL_CONTRACT_COMPLETE}`,
      `<!-- note\n~~~\n-->\n${GOAL_CONTRACT_COMPLETE}`,
      `\`\`\`markdown\n<!-- unmatched\n${GOAL_CONTRACT_COMPLETE}\`\`\`\n${GOAL_CONTRACT_COMPLETE}`,
      `\`\`\`\`markdown\nhidden\n\`\`\`\`\`\`\n${GOAL_CONTRACT_COMPLETE}`,
      `~~~~markdown\nhidden\n~~~~~~\n${GOAL_CONTRACT_COMPLETE}`,
      `<!-- owner\nnote\n-->\n${GOAL_CONTRACT_COMPLETE}<!-- trail\ndone\n-->\n`,
      GOAL_CONTRACT_COMPLETE.replace("### Non-goals", "### Non-goals ##"),
      `${GOAL_CONTRACT_COMPLETE}\n\`\`\`markdown\n## Goal Contract\n\n### Goal\n\nCompeting.\n\`\`\`\n`,
      `${GOAL_CONTRACT_COMPLETE}\n<!--\n## Goal Contract\n\n### Goal\n\nCompeting.\n-->\n`,
    ]) {
      expect(planQualityBar(contractPlan(visible)).violations).toEqual([]);
    }

    expect(codes(planQualityBar(contractPlan(`${GOAL_CONTRACT_COMPLETE}\n${GOAL_CONTRACT_COMPLETE}`)))).toEqual(["lint.plan.goal-contract.duplicate"]);
    expect(codes(planQualityBar(contractPlan(`${GOAL_CONTRACT_COMPLETE}\n## Goal Contract ##\n`)))).toEqual(["lint.plan.goal-contract.duplicate"]);
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE.replace("### Target users", "### Goal\n\nDup.\n\n### Target users"))).violations[0]!.message).toContain('duplicate Goal Contract part "### Goal"');
    expect(codes(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE.replace("### Non-goals", "### Priorities\n\nShip.\n\n### Non-goals"))))).toEqual(["lint.plan.goal-contract.heading"]);
  });

  test("revision renewal, quoting, whitespace sensitivity, and recovery round-trip", () => {
    const stale = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith("r2", "r1")));
    expect(codes(stale)).toEqual(["lint.plan.goal-contract.stale"]);
    expect(stale.violations[0]!.fix).toContain("goal_contract_confirmed_revision: r2");
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith("r2", "r2"))).violations).toEqual([]);
    expect(codes(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith("1.10", "1.1"))))).toEqual([
      "lint.plan.frontmatter.invalid", "lint.plan.frontmatter.invalid",
    ]);
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith('"1.10"', '"1.10"'))).violations).toEqual([]);
    expect(codes(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith('"r2 "', '"r2"'))))).toEqual(["lint.plan.goal-contract.stale"]);
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith('"r2 "', '"r2 "'))).violations).toEqual([]);
    expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith('"1.10 "', '"1.1"'))).violations[0]!.fix).toContain('goal_contract_confirmed_revision: "1.10 "');

    for (const declaration of ['"true"', '"false"', '"null"', "'rev\\2'"]) {
      const res = planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith(declaration, "r1")));
      expect(codes(res)).toEqual(["lint.plan.goal-contract.stale"]);
      const rendered = /goal_contract_confirmed_revision: (.*?) and goal_contract_confirmed_at/.exec(res.violations[0]!.fix ?? "")?.[1];
      expect(rendered).toBeTruthy();
      expect(planQualityBar(contractPlan(GOAL_CONTRACT_COMPLETE, declWith(declaration, rendered!))).violations).toEqual([]);
    }
  });

  test.skipIf(CORPUS === null)("every untouched template Goal Contract slot refuses as TODO placeholder", () => {
    const template = readFileSync(join(CORPUS as string, "mstar-artifacts/templates/plan.main.md"), "utf8");
    const section = template.slice(template.indexOf("## Goal Contract"), template.indexOf("## Architecture"));
    const filled = (untouched: string) => {
      let part = "";
      return section.split("\n").map((line) => {
        const heading = /^### (.+)$/.exec(line);
        if (heading) part = heading[1]!;
        return !line.startsWith("[") || part === "" ? line : part === untouched ? line : `Stated ${part.toLowerCase()} content.`;
      }).join("\n");
    };
    for (const part of ["Goal", "Target users", "Expected behavior change", "Non-goals", "Success signals", "Assumptions"]) {
      const ph = planQualityBar(contractPlan(filled(part))).violations.filter((v) => v.code === "lint.plan-quality.placeholder");
      expect(ph, part).toHaveLength(1);
      expect(ph[0]!.message, part).toContain('placeholder token "TODO"');
    }
    const admitted = `${filled("").replace("Stated success signals content.", "Stated success signals content.\n\n- G1: admits.")}\n## Acceptance Criteria\n\n| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|\n| AC-1 | r1 | G1 | contract-integration | N/A | Admits. |\n`;
    expect(planQualityBar(contractPlan(admitted)).violations).toEqual([]);
  });
});

describe("planQualityBar criterion trace & rollout_safety", () => {
  const TRACE_HEADER = "| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|";
  const contract = (behavior: string, signals: string) =>
    `## Goal Contract\n\n### Goal\n\nTrace.\n\n### Target users\n\nAuthors.\n\n### Expected behavior change\n\n${behavior}\n\n### Non-goals\n\nNone.\n\n### Success signals\n\n${signals}\n\n### Assumptions\n\nSeam.\n`;
  const TWO_GOALS = contract("G1 and G2.", "- G1: it works.\n- G2: it hands off.");
  const ONE_GOAL = contract("G1.", "- G1: it works.");
  const TRACE_DECL = [GOAL_CONTRACT_DECLARATIONS, "prototype_revision: p1", "prototype_confirmation: owner-confirmed"].join("\n");
  const VISUAL_DECL = [TRACE_DECL, "verification_confirmation: owner-confirmed"].join("\n");
  const tracePlan = (body: string, declarations = TRACE_DECL, surface = "none", cadence = "final") =>
    planFrontMatter("20991231-example-plan", body, { execution: "inline", goal_contract: "" })
      .replace(/^verification_surface: none$/m, `verification_surface: ${surface}`)
      .replace(/^verification_cadence: final$/m, `verification_cadence: ${cadence}`)
      .replace(/^goal_contract_.*$\n?/gm, "")
      .replace("status: InProgress", `status: InProgress\n${declarations}`);
  const visualTracePlan = (body: string) => tracePlan(body, VISUAL_DECL, "visual");
  const table = (rows: readonly string[]) => `## Acceptance Criteria\n\n${TRACE_HEADER}\n${rows.join("\n")}\n`;
  const task = (n: number, satisfies: string | null) => `### Task ${n}: Trace\n\n**Effort:** XS\n\n${satisfies === null ? "" : `Satisfies: ${satisfies}\n`}\n`;
  const VALID_ROWS = [
    "| AC-1 | r1 | G1 | contract-integration | N/A | Parses. |",
    "| AC-2 | r1 | G1 | trace | N/A | Refuses. |",
    "| AC-3 | r1 | G2 | screenshot/video | p1 | Shows. |",
    "| AC-4 | r1 | G2 | manual checklist | N/A | Checks. |",
  ];

  test("table parsing, fences, comments, escaped pipes, header order, and delimiter rows", () => {
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n## Tasks\n\n${task(1, "AC-1, AC-2")}\n${task(2, "AC-3, AC-4")}`)).violations).toEqual([]);
    expect(codes(planQualityBar(tracePlan(`${TWO_GOALS}\n\`\`\`markdown\n${table(VALID_ROWS)}\`\`\`\n`)))).toEqual(["lint.plan.trace.table"]);
    expect(codes(planQualityBar(tracePlan(`${TWO_GOALS}\n<!--\n${table(VALID_ROWS)}-->\n`)))).toEqual(["lint.plan.trace.table"]);
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n\`\`\`markdown\n| AC-9 | r9 | G9 | bogus | N/A | ignored |\n\`\`\`\n`)).violations).toEqual([]);
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS, "<!-- | AC-9 | r9 | G9 | bogus | N/A | ignored | -->"])}\n`)).violations).toEqual([]);

    const reordered = `${TWO_GOALS}\n## Acceptance Criteria\n\n| ID | Goal items | Contract revision | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|\n| AC-1 | G1 | r1 | contract-integration | N/A | Fine. |\n`;
    expect(codes(planQualityBar(tracePlan(reordered)))).toEqual(["lint.plan.trace.table"]);

    for (const [block, detail] of [
      ["| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |", "no separator row"],
      ["|--|--|--|--|--|--|\n| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |", "malformed"],
      ["|---|---|---|---|---|\n| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |", "different cell count"],
      ["|---|---|---|---|---|---| <!-- generated -->\n| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |", "different cell count"],
    ] as const) {
      const r = planQualityBar(tracePlan(`${ONE_GOAL}\n## Acceptance Criteria\n\n${TRACE_HEADER.split("\n")[0]}\n${block}\n`));
      expect(codes(r)).toEqual(["lint.plan.trace.table"]);
      expect(r.violations[0]!.message).toContain(detail);
    }

    const escaped = planQualityBar(tracePlan(`${ONE_GOAL}\n## Acceptance Criteria\n\n| ID\\|Contract revision | Goal items | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|\n| AC-1 | r1 | G1 | contract-integration | N/A | Fine. |\n`));
    expect(codes(escaped)).toEqual(["lint.plan.trace.table"]);
    expect(escaped.violations[0]!.message).toContain("six columns");
  });

  test("criterion ids, revisions, goals, evidence types, definitions, and task Satisfies traces", () => {
    expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS.slice(0, 3), "| AC-1 | r1 | G2 | contract-integration | N/A | Dup. |"])}\n`)))).toEqual(["lint.plan.trace.criterion"]);
    expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS.slice(1), "| AC-5 | r2 | G1 | contract-integration | N/A | Stale. |"])}\n`)))).toEqual(["lint.plan.trace.revision"]);
    expect(codes(planQualityBar(tracePlan(`${ONE_GOAL}\n${table(["| AC-1 | r1 | G1 | contract-integration | N/A | OK. |", "| AC-2 | r1 |  | contract-integration | N/A | No goal. |"])}\n`)))).toEqual(["lint.plan.trace.goal"]);
    expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS, "| AC-5 | r1 | G9 | contract-integration | N/A | Unknown. |"])}\n`)))).toEqual(["lint.plan.trace.goal"]);
    expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS.slice(1), "| AC-5 | r1 | G1 |   | N/A | E. |"])}\n`)))).toEqual(["lint.plan.trace.evidence"]);
    expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS.slice(1), "| AC-5 | r1 | G1 | unit test | N/A | E. |"])}\n`)))).toEqual(["lint.plan.trace.evidence"]);
    const retired = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS.slice(1), "| AC-5 | r1 | G1 | test | N/A | Legacy. |"])}\n`));
    expect(codes(retired)).toEqual(["lint.plan.trace.evidence"]);
    for (const rep of ["hermetic-e2e", "contract-integration", "invariant-unit"]) {
      expect(retired.violations[0]!.fix).toContain(rep);
      expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS.map((r, i) => (i === 0 ? `| AC-1 | r1 | G1 | ${rep} | N/A | OK. |` : r)))}\n`)).violations).toEqual([]);
    }
    expect(codes(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(["| AC-1 | r1 | G1 | contract-integration | N/A | G1 only. |"])}\n`)))).toEqual(["lint.plan.trace.uncovered"]);
    expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS.slice(1), "| AC-5 | r1 | G1 | contract-integration | N/A | ` ` |"])}\n`)))).toEqual(["lint.plan.trace.definition"]);
    expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table([...VALID_ROWS.slice(1), "| AC-5 | r1 | G1 | contract-integration | N/A |  |"])}\n`)))).toEqual(["lint.plan.trace.definition"]);
    expect(codes(planQualityBar(tracePlan(`${contract("Prose.", "Prose.")}\n## Tasks\n\n${task(1, "AC-1")}`)))).toEqual(["lint.plan.trace.enumeration", "lint.plan.trace.table"]);
    expect(codes(planQualityBar(tracePlan(`${contract("- **G2:** replaces G1.", "- **G2:** ok.")}\n${table(["| AC-1 | r1 | G2 | contract-integration | N/A | OK. |", "| AC-2 | r1 | G1 | contract-integration | N/A | Bad. |"])}`)))).toEqual(["lint.plan.trace.goal"]);
    expect(codes(planQualityBar(tracePlan(`\`\`\`markdown\n${TWO_GOALS}${table(VALID_ROWS)}\`\`\`\n`)))).toEqual(["lint.plan.goal-contract.missing"]);

    for (const block of [
      task(1, null),
      "### Task 1: Trace\n\n<!--\nSatisfies: AC-1\n-->\n",
      "## Task 1: Trace\n\n**Effort:** XS\n",
      "####### Task 1: Trace\n\n**Effort:** XS\n",
      "### Task 1: Trace\n\n## Task 2_setup: Boot\n\nSatisfies: AC-1\n",
      "### Task 1: first\n\nSatisfies: AC-1\n\n### Task 2: second\n\nSatisfies: AC-2\n\n### Task 1: again\n\nSatisfies: AC-3\n",
    ]) {
      expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n## Tasks\n\n${block}`)))).toEqual(["lint.plan.trace.task"]);
    }
    for (const block of [
      task(1, "AC-1, AC-9"),
      "#### Task 1: Trace\n\nSatisfies: AC-9\n",
      "### Task 1: Trace\n\nSatisfies: AC-9\n\n#### Task 2: Second\n\nSatisfies: AC-1\n",
    ]) {
      expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n## Tasks\n\n${block}`)))).toEqual(["lint.plan.trace.satisfies"]);
    }
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n### Task 1: Trace\n\n#### Notes\n\nSatisfies: AC-1\n`)).violations).toEqual([]);
  });

  test("prototype baseline coupling across verification surfaces and fixture overrides", () => {
    const nonVisualRows = VALID_ROWS.filter((r) => !r.includes("screenshot/video"));
    for (const surface of ["behavioral", "none"]) {
      const decl = surface === "behavioral" ? VISUAL_DECL : TRACE_DECL;
      expect(codes(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, decl, surface)))).toEqual(["lint.plan.prototype.mode"]);
      expect(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(nonVisualRows)}\n`, decl, surface)).violations).toEqual([]);
      for (const blank of ["", "   ", '""', '"   "']) {
        const p = planFrontMatter("20991231-example-plan", "# Plan\n", {
          verification_surface: surface,
          ...(surface === "none" ? {} : { verification_confirmation: "owner-confirmed" }),
          prototype_revision: blank,
          prototype_confirmation: "owner-confirmed",
        });
        expect(planQualityBar(p).violations.some((v) => v.code === "lint.plan.frontmatter.invalid" && v.message.includes("prototype_revision"))).toBe(true);
      }
      expect(planQualityBar(planFrontMatter("20991231-example-plan", "# Plan\n", {
        verification_surface: surface, ...(surface === "none" ? {} : { verification_confirmation: "owner-confirmed" }),
        prototype_revision: '"1.10"', prototype_confirmation: "owner-confirmed",
      })).violations).toEqual([]);
    }
    expect(planQualityBar(planFrontMatter("20991231-example-plan", "# Plan\n", { goal_contract_revision: "r2", goal_contract_confirmed_revision: "r2" })).violations).toEqual([]);
    expect(planQualityBar(planFrontMatter("20991231-example-plan", "# Plan\n", { verification_surface: "none" })).violations).toEqual([]);
    expect(planQualityBar(planFrontMatter("20991231-example-plan", "# Plan\n", { verification_surface: "none", prototype_revision: "p7", prototype_confirmation: "owner-confirmed" })).violations).toEqual([]);

    expect(codes(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, [GOAL_CONTRACT_DECLARATIONS, "verification_confirmation: owner-confirmed"].join("\n"), "visual")))).toEqual([
      "lint.plan.frontmatter.missing", "lint.plan.frontmatter.missing", "lint.plan.prototype.declaration",
    ]);
    expect(codes(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`, [GOAL_CONTRACT_DECLARATIONS, "verification_confirmation: owner-confirmed", "prototype_revision: p1"].join("\n"), "visual")))).toEqual([
      "lint.plan.frontmatter.missing", "lint.plan.prototype.confirmation",
    ]);
    expect(codes(planQualityBar(tracePlan(`${TWO_GOALS}\n${table(nonVisualRows)}\n`, [GOAL_CONTRACT_DECLARATIONS, "prototype_revision: p1"].join("\n"))))).toEqual([
      "lint.plan.frontmatter.missing", "lint.plan.prototype.confirmation",
    ]);
    for (const cell of ["p2", " "]) {
      const r = planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS.map((row, i) => (i === 2 ? `| AC-3 | r1 | G2 | screenshot/video | ${cell} | Shows. |` : row)))}\n`));
      expect(codes(r)).toEqual(["lint.plan.prototype.criterion"]);
    }
    for (const evidence of ["hermetic-e2e", "contract-integration", "invariant-unit", "trace", "manual checklist"]) {
      expect(codes(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS.map((row, i) => (i === 0 ? `| AC-1 | r1 | G1 | ${evidence} | p1 | Parses. |` : row)))}\n`)))).toEqual([
        "lint.plan.prototype.nonvisual",
      ]);
    }
  });

  test("rollout_safety modes enforce evidence types and structural rollback/A2F proof", () => {
    const revRows = VALID_ROWS.map((r, i) => (i === 0 ? "| AC-1 | r1 | G1 | contract-integration | N/A | Migrates schema cleanly. |" : r));
    const irrRows = [
      "| AC-1 | r1 | G1 | contract-integration | N/A | Cross-module contract. |",
      "| AC-2 | r1 | G2 | hermetic-e2e | N/A | Isolated journey. |",
    ];
    const check = (safety: string, body: string) => planQualityBar(tracePlan(body, `${VISUAL_DECL}\nrollout_safety: ${safety}`, "visual"));

    expect(check("feature-flagged", `${TWO_GOALS}\n${table(VALID_ROWS.map((r, i) => (i === 0 ? "| AC-1 | r1 | G1 | hermetic-e2e | N/A | Flagged. |" : r)))}\n`).violations).toEqual([]);
    expect(codes(check("feature-flagged", `${TWO_GOALS}\n${table(["| AC-1 | r1 | G1 | contract-integration | N/A | Only. |", "| AC-2 | r1 | G2 | manual checklist | N/A | M. |"])}\n`))).toEqual(["lint.plan.rollout-safety.evidence"]);
    expect(codes(check("reversible-migration", `${TWO_GOALS}\n${table(["| AC-1 | r1 | G1 | trace | N/A | T. |", "| AC-2 | r1 | G2 | manual checklist | N/A | M. |"])}\n`))).toEqual(["lint.plan.rollout-safety.evidence", "lint.plan.rollout-safety.evidence"]);
    expect(codes(check("irreversible-contract", `${TWO_GOALS}\n${table(["| AC-1 | r1 | G1 | trace | N/A | T. |", "| AC-2 | r1 | G2 | manual checklist | N/A | M. |"])}\n`))).toEqual(["lint.plan.rollout-safety.evidence", "lint.plan.rollout-safety.evidence"]);

    for (const invalidRev of [
      "## Non-goals\n\n- Rollback probe: out of scope",
      "## Rollback probe",
      "## Architecture\n\n- Rollback probe: N/A",
      "## Architecture\n\n- Rollback probe: (N/A)",
      "## Architecture\n\n- Rollback probe: deferred",
      "## Architecture\n\n- Rollback probe: out of scope",
      "## Architecture\n\n- Rollback probe: none",
      "## Architecture\n\nWe are shipping without a rollback plan.",
      "## Architecture\n\nNo rollback strategy exists.",
      "## Architecture\n\nNo rollback migration is planned.",
      "## Rollback probe\n\n- N/A",
      "## Rollback probe\n\n- **Rollback probe:** N/A",
      "## Rollback probe\n\n- **Rollback probe**: N/A",
      "## Rollback probe\n\nRollback is out of scope.",
      "## Rollback probe\n\nRollback probe (N/A)",
      "## Rollback probe\n\nAbility-to-Fail: broken variant turns red.",
    ]) {
      expect(codes(check("reversible-migration", `${TWO_GOALS}\n\n${invalidRev}\n\n${table(revRows)}\n`)), invalidRev).toEqual(["lint.plan.rollout-safety.evidence"]);
    }
    for (const validRev of [
      "## Rollback probe\n\n- Probe: Restore snapshot, restart v1, check clients.",
      "## Rollback probe\n\nRun: `bun test test/rollback.test.ts`",
      "## Architecture\n\n- **Rollback probe:** restore snapshot, restart v1, verify no rollback errors.",
      "## Architecture\n\n- **Rollback probe: restore snapshot and verify old clients**",
    ]) {
      expect(check("reversible-migration", `${TWO_GOALS}\n\n${validRev}\n\n${table(revRows)}\n`).violations, validRev).toEqual([]);
    }
    expect(check("reversible-migration", `${TWO_GOALS}\n\n${table(revRows.map((r, i) => (i === 0 ? "| AC-1 | r1 | G1 | contract-integration | N/A | Rollback probe: restores v1 leaving none of the new columns |" : r)))}\n`).violations).toEqual([]);

    for (const invalidIrr of [
      "## Ability-to-Fail",
      "## Ability-to-Fail\n\nAbility-to-Fail proof is deferred.",
      "## Ability-to-Fail\n\nNo Ability-to-Fail proof exists.",
      "## Ability-to-Fail\n\nRollback probe: restore snapshot.",
      "## Architecture\n\n- Ability-to-Fail:",
      "## Architecture\n\n- **Ability-to-Fail:** N/A",
      "## Architecture\n\n- Ability-to-Fail: skipped",
      "## Architecture\n\n- Ability-to-Fail: omitted",
      "## Architecture\n\nDeploying with no Ability-to-Fail proof.",
    ]) {
      expect(codes(check("irreversible-contract", `${TWO_GOALS}\n\n${invalidIrr}\n\n${table(irrRows)}\n`)), invalidIrr).toEqual(["lint.plan.rollout-safety.evidence"]);
    }
    for (const validIrr of [
      "## Ability-to-Fail\n\n- Expected: broken variant turns contract red before restoring.",
      "## Ability-to-Fail\n\nVerify: `bun test test/contract.test.ts`",
      "## Architecture\n\n- Ability-to-Fail: turns red on broken variant without editing prod.",
      "## Architecture\n\n- **Ability-to-Fail: turns red on broken variant before restoring**",
    ]) {
      expect(check("irreversible-contract", `${TWO_GOALS}\n\n${validIrr}\n\n${table(irrRows)}\n`).violations, validIrr).toEqual([]);
    }

    const bad = check("yolo", `${TWO_GOALS}\n${table(VALID_ROWS)}\n`);
    expect(codes(bad)).toEqual(["lint.plan.frontmatter.invalid"]);
    for (const mode of ["feature-flagged", "reversible-migration", "irreversible-contract"]) {
      expect(bad.violations[0]!.message).toContain(mode);
      expect(bad.violations[0]!.fix).toContain(mode);
    }
    expect(planQualityBar(visualTracePlan(`${TWO_GOALS}\n${table(VALID_ROWS)}\n`)).violations).toEqual([]);
  });
});

describe("planQualityBar verification cadence", () => {
  const ASYNC_SECTION = "## Async Verification\n\n- base_sha: base-sha-1\n- bootstrap: bun run build\n- probe: bun test\n- scenarios: S1\n- redaction: none";
  const cadencePlan = (surface: string, cadence: string, body: string) =>
    planFrontMatter("20991231-cadence-plan", body, {
      verification_surface: surface, verification_confirmation: "owner-confirmed", verification_cadence: cadence,
    });
  const TEMPLATE = readFileSync(join(import.meta.dir, "../../../skills/mstar-artifacts/templates/plan.main.md"), "utf8");
  const templateSection = (name: string) => {
    const start = TEMPLATE.indexOf(`## ${name}\n`);
    const next = TEMPLATE.indexOf("\n## ", start + 1);
    return TEMPLATE.slice(start, next === -1 ? undefined : next);
  };

  test("validates sync-checkpoint, async-sidecar, template stubs, and surface combinations", () => {
    expect(planQualityBar(cadencePlan("behavioral", "sync-checkpoint", "# Plan\n")).violations[0]!.message).toContain("## Verification Checkpoints");
    expect(planQualityBar(cadencePlan("behavioral", "sync-checkpoint", `${templateSection("Verification Checkpoints")}\n`)).violations[0]!.message).toContain("no complete Verification Checkpoint record");
    expect(codes(planQualityBar(cadencePlan("behavioral", "async-sidecar", `${templateSection("Async Verification")}\n`)))).toEqual(Array.from({ length: 5 }, () => "lint.plan.verification.field"));
    expect(codes(planQualityBar(cadencePlan("behavioral", "async-sidecar", ASYNC_SECTION.replace("- base_sha: base-sha-1", "- base_sha: ").replace("- bootstrap: bun run build", "- bootstrap: <value>"))))).toEqual([
      "lint.plan.verification.field", "lint.plan.verification.field",
    ]);
    expect(planQualityBar(cadencePlan("behavioral", "sync-checkpoint", "## Verification Checkpoints\n\n- CP1: goals=G1; probe=expected vs observed replay.\n")).violations).toEqual([]);
    for (const rec of ["- CP1:", "- unrelated list item", "- CP1: goals=G1; probe=", "- CP1: goals=G1; probe=<value>"]) {
      expect(codes(planQualityBar(cadencePlan("behavioral", "sync-checkpoint", `## Verification Checkpoints\n\n${rec}\n`)))).toEqual(["lint.plan.verification.section"]);
    }
    expect(codes(planQualityBar(cadencePlan("behavioral", "async-sidecar", "# Plan\n")))).toEqual(["lint.plan.verification.section"]);
    expect(planQualityBar(cadencePlan("behavioral", "async-sidecar", ASYNC_SECTION.replace("- redaction: none", ""))).violations[0]!.message).toContain("redaction");
    expect(planQualityBar(cadencePlan("behavioral", "async-sidecar", ASYNC_SECTION)).violations).toEqual([]);
    expect(planQualityBar(cadencePlan("visual", "sync-checkpoint", "## Verification Checkpoints\n\n- CP1: goals=G1; probe=replay.\n")).violations).toEqual([]);
    expect(planQualityBar(cadencePlan("visual", "async-sidecar", ASYNC_SECTION)).violations).toEqual([]);
    expect(planQualityBar(planFrontMatter("20991231-cadence-plan", "# Plan\n", { verification_cadence: "async-sidecar" })).violations[0]!.message).toContain("none permits only verification_cadence: final");
    expect(planQualityBar(cadencePlan("visual", "external-e2e", "# Plan\n")).violations[0]!.message).toContain("external-e2e");
  });
});

describe("parseFrontmatter & lintSkillFrontmatter", () => {
  test("delegated reader parses valid/BOM input, refuses unfenced/continuation, and tracks line numbers past leading blanks", () => {
    expect(parseFrontmatter(FRONTMATTER_GOOD)).toMatchObject({ name: "example-skill" });
    expect(parseFrontmatter("\uFEFF" + FRONTMATTER_GOOD)).toMatchObject({ name: "example-skill" });
    expect(parseFrontmatter("name: example-skill\ndescription: Use when building X.\n")).toBeNull();
    for (const [text, expectedLine] of [
      ["---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n", 4],
      ["\n\n---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n", 6],
    ] as const) {
      let caught: DocumentFrontmatterError | null = null;
      try { parseFrontmatter(text); } catch (e) { caught = e as DocumentFrontmatterError; }
      expect(caught).toBeInstanceOf(DocumentFrontmatterError);
      expect(caught!.line).toBe(expectedLine);
      expect(caught!.lineText).toBe("  continuation text joins nothing");
      expect(caught!.message).toContain(`SKILL.md:${expectedLine}`);
    }
  });

  test.each([
    ["compliant frontmatter", FRONTMATTER_GOOD, []],
    ["quoted user speech", "---\nname: mstar-audit\ndescription: Use when the user says 'what should I improve' or asks \"should we fix this now\".\n---", []],
    ["all-caps US acronym", "---\nname: example-skill\ndescription: Use when auditing US-based repositories.\n---", []],
    ["I/O acronym", "---\nname: example-skill\ndescription: Use when handling I/O errors in file readers.\n---", []],
    ["Chinese description", "---\nname: real-zh-description-sample\ndescription: Morning Star 全局战略方向 —— 创建并维护 `STRATEGY.md`。触发：项目初始化时。\n---", []],
    ["missing block", "# Skill Title\nSome body.\n", ["lint.frontmatter.missing"]],
    ["unfenced input", "name: example-skill\ndescription: Use when building X.\n", ["lint.frontmatter.missing"]],
    ["missing name", "---\ndescription: Use when building X.\n---", ["lint.frontmatter.name.missing"]],
    ["bad name format", "---\nname: Example_Skill\ndescription: Use when building X.\n---", ["lint.frontmatter.name.format"]],
    ["missing description", "---\nname: example-skill\n---", ["lint.frontmatter.description.missing"]],
    ["second-person description", "---\nname: example-skill\ndescription: Use when you need to write a plan before making code changes.\n---", ["lint.frontmatter.description.person"]],
    ["workflow summary description", "---\nname: example-skill\ndescription: Explains how to write plans with steps, tests, commits, and review gates.\n---", ["lint.frontmatter.description.workflow"]],
    ["paragraph-length description (>120 words)", `---\nname: example-skill\ndescription: ${Array.from({ length: 121 }, (_, i) => `word${i}`).join(" ")}\n---`, ["lint.frontmatter.description.workflow"]],
    ["list-valued name", "---\nname:\n  - example-skill\ndescription: Use when building X.\n---\n", ["lint.frontmatter.name.missing"]],
    ["flow-list description", "---\nname: example-skill\ndescription: [Use when needed]\n---\n", ["lint.frontmatter.description.missing"]],
    ["nested-map name", "---\nname:\n  nested: example-skill\ndescription: Use when building X.\n---\n", ["lint.frontmatter.name.missing"]],
    ["continuation refusal at line 4", "---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n", ["lint.frontmatter.missing"]],
    ["leading blanks shift continuation refusal to line 6", "\n\n---\nname: example-skill\ndescription: Use when building X.\n  continuation text joins nothing\n---\n", ["lint.frontmatter.missing"]],
  ])("lintSkillFrontmatter: %s", (_label, input, expected) => {
    const res = lintSkillFrontmatter(input);
    expect(res.ok).toBe(expected.length === 0);
    expect(codes(res)).toEqual(expected);
  });

  test.skipIf(CORPUS === null)("real corpus: every skills/*/SKILL.md frontmatter passes", () => {
    const failed: string[] = [];
    let checked = 0;
    for (const entry of readdirSync(CORPUS as string)) {
      const dir = join(CORPUS as string, entry);
      if (!statSync(dir).isDirectory()) continue;
      const skillMd = join(dir, "SKILL.md");
      if (!existsSync(skillMd)) continue;
      const fm = /^---\r?\n[\s\S]*?\r?\n---/.exec(readFileSync(skillMd, "utf8"));
      if (!fm) continue;
      checked++;
      const res = lintSkillFrontmatter(fm[0]);
      if (!res.ok) failed.push(`${entry}: ${codes(res).join(", ")}`);
    }
    expect(checked).toBeGreaterThan(10);
    expect(failed).toEqual([]);
  });
});

describe("lintStrategySections", () => {
  test("validates complete, mixed-case, optional-bearing, partial, and empty STRATEGY docs", () => {
    expect(lintStrategySections(STRATEGY_COMPLETE)).toEqual({ ok: true, violations: [] });
    expect(lintStrategySections(`${STRATEGY_COMPLETE}\n## Current Focus\nSlice 4.\n`).ok).toBe(true);
    expect(lintStrategySections(STRATEGY_COMPLETE.replace("## Vision", "## VISION").replace("## What we build", "### WHAT WE BUILD")).ok).toBe(true);
    const partial = lintStrategySections("# Strategy\n## Vision\nv\n## Guiding Principles\ng\n## Decision Log\nd\n");
    expect(partial.ok).toBe(false);
    expect(partial.violations).toHaveLength(3);
    expect(partial.violations.every((v) => v.code === "lint.strategy.missing-section")).toBe(true);
    expect(lintStrategySections("").violations).toHaveLength(6);
  });
});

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

describe("lintSpecsDoc & lintSpecsTree", () => {
  test.each([
    ["valid skeleton", SPEC_COMPLETE, "architecture/store-authority.md", []],
    ["-v<N> filename", SPEC_COMPLETE, "architecture/store-authority-v2.md", ["lint.specs.name-shape"]],
    ["date-prefixed filename (dashed)", SPEC_COMPLETE, "architecture/2026-11-09-store.md", ["lint.specs.name-shape"]],
    ["date-prefixed filename (compact)", SPEC_COMPLETE, "architecture/20261109-store.md", ["lint.specs.name-shape"]],
    ["missing ## Scope", SPEC_COMPLETE.replace("## Scope", "## Overview"), "architecture/x.md", ["lint.specs.section-missing"]],
    ["banned ## Decision", `${SPEC_COMPLETE}\n## Decision\n\nSQLite.\n`, "architecture/x.md", ["lint.specs.section-banned"]],
    [".mstar/ local path", `${SPEC_COMPLETE}\nSee \`.mstar/plans/x.md\`.\n`, "architecture/x.md", ["lint.specs.local-path"]],
    ["plan_id field", `${SPEC_COMPLETE}\nplan_id: 20261109-x\n`, "architecture/x.md", ["lint.specs.local-path"]],
    ["resolution chain ok", `${SPEC_COMPLETE}\nResolution: \`.mstarc\` → \`.mstar\` → \`.agents/specs/\` → \`docs/specs/\`.\n`, "architecture/x.md", []],
    ["placeholder id ok", `${SPEC_COMPLETE}\nInput: \`plan_id: <plan-id>\`, \`iteration_id: \${ITERATION_ID}\`.\n`, "architecture/x.md", []],
    ["indented fence ok", `${SPEC_COMPLETE}\n    \`\`\`\n    example\n    \`\`\`\n`, "architecture/x.md", []],
    ["unclosed fence", "# Spec\n\n```md\n## Scope\n", "architecture/x.md", ["lint.specs.fence-unclosed"]],
    ["quoted ## Decision in fence ok", SPEC_COMPLETE.replace("## Current state", "```md\n## Decision\n```\n\n## Current state"), "architecture/x.md", []],
    ["machine source reference ok", `${SPEC_COMPLETE}\nFloors live in \`package.json#engines\`.\n`, "architecture/x.md", []],
    ["observed-environment exempt", `${SPEC_COMPLETE}\n<!-- version-pin-exempt: observed-environment -->\n\nHost ran codex-cli 0.172.0.\n`, "tooling/model-cohort-evidence.md", []],
  ])("lintSpecsDoc: %s", (_label, body, path, expected) => {
    expect(codes(lintSpecsDoc(body, path))).toEqual(expected);
  });

  test("lintSpecsDoc & lintSpecsTree handle version-pin baseline, stale rows, index, and locations", () => {
    const pinned = lintSpecsDoc(`${SPEC_COMPLETE}\nRuntime needs Node >=24.18.0.\n`, "architecture/x.md");
    expect(pinned.violations.map(({ code, line }) => ({ code, line }))).toEqual([{ code: "lint.specs.version-pin", line: 23 }]);
    expect(pinned.violations[0]!.fix).toContain("package.json#engines");

    const baseline = [
      { file: "docs/specs/architecture/x.md", line: 23, claim: "Node >=24.18.0", category: "toolchain-floor" as const },
      { file: "docs/specs/architecture/other.md", line: 5, claim: "4.x", category: "cohort" as const },
    ];
    const migrated = lintSpecsDoc(`${SPEC_COMPLETE}\nRuntime needs Node >=24.18.0.\n`, "docs/specs/architecture/x.md", { baseline });
    expect(migrated.violations).toEqual([]);
    expect(migrated.exemptions[0]!.message).toContain("version-pin-migration");
    const uncovered = lintSpecsDoc(`${SPEC_COMPLETE}\nRuntime needs Node >=24.18.0.\nThen bun@1.9.0 served it.\n`, "docs/specs/architecture/x.md", { baseline });
    expect(codes(uncovered)).toEqual(["lint.specs.version-pin"]);
    expect(uncovered.exemptions).toHaveLength(1);
    const stale = lintSpecsDoc(SPEC_COMPLETE, "docs/specs/architecture/x.md", { baseline });
    expect(codes(stale)).toEqual(["lint.version-pin-baseline-stale"]);
    expect(JSON.stringify(stale.violations)).not.toContain("other.md");

    const readme = "# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n";
    expect(withTree({ "README.md": readme, "architecture/store.md": SPEC_COMPLETE }, lintSpecsTree)).toMatchObject({ ok: true, violations: [] });
    expect(withTree({ "README.md": "# Specs\n\nSee [store][store].\n\n[store]: architecture/store.md\n", "architecture/store.md": SPEC_COMPLETE }, lintSpecsTree).violations).toEqual([]);
    expect(withTree({ "README.md": `${readme}\n\`\`\`md\n[ex](architecture/missing.md)\n\`\`\`\n`, "architecture/store.md": SPEC_COMPLETE }, lintSpecsTree).violations).toEqual([]);
    expect(withTree({}, (dir) => lintSpecsTree(join(dir, "absent"))).ok).toBe(true);
    expect(codes(withTree({ "README.md": readme, "store.md": SPEC_COMPLETE }, lintSpecsTree))).toContain("lint.specs.location-invalid");
    expect(codes(withTree({ "README.md": readme, "architecture/history/store.md": SPEC_COMPLETE }, lintSpecsTree))).toContain("lint.specs.location-invalid");
    expect(codes(withTree({ "README.md": `${readme}| [gone](architecture/gone.md) | rm |\n`, "architecture/store.md": SPEC_COMPLETE, "architecture/other.md": SPEC_COMPLETE }, lintSpecsTree)).filter((c) => c === "lint.specs.link-missing")).toHaveLength(2);
    const noIndex = withTree({ "architecture/marked.md": `${SPEC_COMPLETE}\n<!-- version-pin-exempt: observed-environment -->\n\nHost ran codex-cli 0.172.0.\n` }, lintSpecsTree);
    expect(codes(noIndex)).toEqual(["lint.specs.index-missing"]);
    expect(noIndex.exemptions[0]!.message).toContain("observed-environment");
    expect(withTree({ "README.md": readme, "architecture/store.md": "# Spec\n" }, lintSpecsTree).violations.every((i) => i.message.startsWith("architecture/store.md:"))).toBe(true);
  });
});

function adrRecord(status: string, sections: string[], archivedLine?: string): string {
  const header = [`# ADR: Example record`, "", `Status: ${status} \u2014 because`];
  if (archivedLine !== undefined) header.push(archivedLine);
  return [...header, "", ...sections.flatMap((n) => [`## ${n}`, "", "Body text.", ""])].join("\n");
}

const ADR_IMPLEMENTED = ["Problem", "Decision", "Alternatives considered", "Consequences"];
const ADR_PROPOSED = ["Problem", "Proposal", "Alternatives considered", "Acceptance criteria", "Risks"];

describe("lintAdrTree", () => {
  test("validates archive lines, buckets, classes, status mismatches, strays, INDEX, name shape, fences, and profiles", () => {
    expect(withTree({ "archived/architecture/2026-01-01-example.md": adrRecord("implemented", ADR_IMPLEMENTED, "Archived: 2026-02-01 \u2014 removed") }, lintAdrTree)).toMatchObject({ records: 1, failures: [] });
    expect(failCodes(withTree({ "archived/architecture/2026-01-02-old.md": adrRecord("implemented", ADR_IMPLEMENTED) }, lintAdrTree))).toEqual(["lint.adr.archive-line-missing"]);
    expect(withTree({ "archived/architecture/2026-01-03-old.md": adrRecord("implemented", ADR_IMPLEMENTED, "Archived: 2026-02-01 - removed") }, lintAdrTree).failures[0]!.recovery).toContain("U+2014");
    expect(failCodes(withTree({ "archived/architecture/2026-01-04-proposed.md": adrRecord("proposed", ADR_PROPOSED, "Archived: 2026-02-01 \u2014 bad") }, lintAdrTree))).toEqual(expect.arrayContaining(["lint.adr.status-mismatch", "lint.adr.section-missing"]));
    expect(failCodes(withTree({ "archived/architecture/2026-01-05-half.md": adrRecord("implemented", [...ADR_IMPLEMENTED, "Proposal"], "Archived: 2026-02-01 \u2014 retired") }, lintAdrTree))).toEqual(["lint.adr.section-banned"]);
    expect(withTree({ "rejected/architecture/2026-01-06-moved.md": adrRecord("implemented", ADR_PROPOSED) }, lintAdrTree).failures[0]!.recovery).toContain("implemented/architecture");
    const badNames = withTree({ "archive/architecture/2026-01-07-old.md": adrRecord("implemented", ADR_IMPLEMENTED), "proposed/refactor/2026-01-08-r.md": adrRecord("proposed", ADR_PROPOSED) }, lintAdrTree);
    expect(failCodes(badNames).sort()).toEqual(["lint.adr.bucket-unknown", "lint.adr.class-unknown"]);
    expect(withTree({ "implemented/architecture/2026-01-09-record.md": adrRecord("implemented", ADR_IMPLEMENTED), "implemented/architecture/README.md": "# Notes\n", "implemented/architecture/.DS_Store": "junk" }, lintAdrTree)).toMatchObject({ records: 1, failures: [] });
    expect(failCodes(withTree({ "INDEX.md": "# Index\n", "implemented/architecture/example.md": adrRecord("implemented", ADR_IMPLEMENTED) }, lintAdrTree))).toEqual(expect.arrayContaining(["lint.adr.index-forbidden", "lint.adr.name-shape"]));
    expect(failCodes(withTree({ "implemented/architecture/2026-01-09-unclosed.md": adrRecord("implemented", ADR_IMPLEMENTED).replace("## Decision\n", "```md\n## Decision\n") }, lintAdrTree))).toEqual(["lint.adr.fence-unclosed"]);
    expect(withTree({}, (dir) => lintAdrTree(join(dir, "absent")))).toEqual({ records: 0, failures: [], exemptions: [] });

    const baseline = [{ file: "docs/adr/implemented/architecture/2026-01-01-pinned.md", line: 21, claim: 'nsh-core = "0.8"', category: "exact-pin" as const }];
    const migrated = withTree({ "docs/adr/implemented/architecture/2026-01-01-pinned.md": `${adrRecord("implemented", ADR_IMPLEMENTED)}\nHeld at \`nsh-core = "0.8"\`.\n` }, (dir) => lintAdrTree(join(dir, "docs/adr"), { baseline, checkoutRoot: dir }));
    expect(migrated.failures).toEqual([]);
    expect(migrated.exemptions[0]!.message).toContain("version-pin-migration");
    expect(failCodes(withTree({ "implemented/architecture/2026-01-01-pinned.md": `${adrRecord("implemented", ADR_IMPLEMENTED)}\nHeld at \`nsh-core = "0.8"\`.\n` }, lintAdrTree))).toEqual(["lint.adr.version-pin"]);
    expect(withTree({ "archived/architecture/2026-01-02-pinned.md": `${adrRecord("implemented", ADR_IMPLEMENTED, "Archived: 2026-02-01 \u2014 replaced")}\nHeld at \`nsh-core = "0.8"\`.\n` }, lintAdrTree).exemptions[0]!.message).toContain("archived-adr");

    expect(withTree({ "README.md": "# ADR\n\n```\nunclosed\n", "implemented/TEMPLATE.md": "# T\n\n```\nunclosed\n", "implemented/architecture/README.md": "# R\n\n```\nunclosed\n", "implemented/architecture/2026-01-01-kept.md": adrRecord("implemented", ADR_IMPLEMENTED) }, (dir) => lintAdrTree(dir, { profile: "generic" }))).toMatchObject({ records: 1, failures: [] });
    expect(withTree({ "implemented/architecture/TEMPLATE.md": "# T\n\n```\nunclosed\n" }, (dir) => lintAdrTree(dir, { profile: "generic" })).failures.map((f) => f.code)).toEqual(["lint.adr.fence-unclosed"]);

    const countTree = {
      "README.md": "# ADR\n",
      "implemented/architecture/2026-01-01-kept.md": adrRecord("implemented", ADR_IMPLEMENTED),
      "implemented/architecture/2026-01-02-second.md": adrRecord("implemented", ADR_IMPLEMENTED),
      "implemented/architecture/INDEX.md": "# Index\n",
      "implemented/architecture/TEMPLATE.md": "# Template\n",
      "implemented/TEMPLATE.md": "# Bucket template\n",
      "implemented/history/2026-01-03-deep.md": adrRecord("implemented", ADR_IMPLEMENTED),
      "implemented/architecture/2026-01-04-broken.md": `${adrRecord("implemented", ADR_IMPLEMENTED)}\n\`\`\`\nunclosed\n`,
    };
    const generic = withTree(countTree, (dir) => lintAdrTree(dir, { profile: "generic" }));
    expect(generic.records).toBe(5);
    expect(withTree(countTree, (dir) => lintAdrTree(dir)).records).toBe(generic.records);
    expect(failCodes(generic)).toEqual(["lint.adr.fence-unclosed"]);
  });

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
  ])("implemented record carrying %j fails as implemented-superseded", (line) => {
    const rec = adrRecord("implemented", ADR_IMPLEMENTED).replace("Status: implemented \u2014 because", `Status: implemented \u2014 because\n${line}`);
    const res = withTree({ "implemented/architecture/2026-01-14-demoted.md": rec }, lintAdrTree);
    expect(failCodes(res)).toEqual(["lint.adr.implemented-superseded"]);
    expect(res.failures[0]!.recovery).toContain('superseded by 2026-02-01-replacement.md" right after');
    expect(res.failures[0]!.recovery).toContain("remove the Superseded-by: line");
  });

  test("Supersedes: in implemented/ and Superseded-by: in archived/ pass", () => {
    expect(withTree({ "implemented/architecture/2026-01-16-replacement.md": adrRecord("implemented", ADR_IMPLEMENTED).replace("Status: implemented \u2014 because", "Status: implemented \u2014 because\nSupersedes: 2026-01-01-older.md") }, lintAdrTree).failures).toEqual([]);
    expect(withTree({ "archived/architecture/2026-01-15-demoted.md": adrRecord("implemented", ADR_IMPLEMENTED).replace("Status: implemented \u2014 because", "Status: implemented \u2014 because\nArchived: 2026-02-01 \u2014 superseded by 2026-02-01-replacement.md\nSuperseded-by: 2026-02-01-replacement.md") }, lintAdrTree).failures).toEqual([]);
  });
});

describe("shared masked view", () => {
  test("interleaved calls and dialect switches return identical findings", () => {
    const source = [
      "const a = 1; // simplify: one branch, upgrade: a second caller",
      "const b = '// not a comment';",
      "// TODO track this",
      "// const removed = 1;",
      "// bare prose that carries no shape",
    ].join("\n");
    const first = {
      markers: findSimplifyMarkers(source),
      temporary: findTemporaryMarkers(source),
      todos: findUntrackedTodos(source),
      commented: findCommentedCode(source),
      unclassified: findUnclassifiedComments(source),
    };
    findUnclassifiedComments("// plain prose from another file");
    expect(findSimplifyMarkers(source)).toEqual(first.markers);
    expect(findTemporaryMarkers(source)).toEqual(first.temporary);
    expect(findUntrackedTodos(source)).toEqual(first.todos);
    expect(findCommentedCode(source)).toEqual(first.commented);
    expect(findUnclassifiedComments(source)).toEqual(first.unclassified);
    expect(findUnclassifiedComments("// plain prose\n", "c")).toHaveLength(1);
    expect(findUnclassifiedComments("// plain prose\n", "hash")).toEqual([]);
  });
});
