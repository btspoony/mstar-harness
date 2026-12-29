// see skills/mstar-doc-corpus/references/schema.yaml
// see skills/mstar-doc-corpus/references/category-mapping.md
// see skills/mstar-knowledge/SKILL.md
import * as fs from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, spyOn, test } from "bun:test";
import {
  assertKnowledgeDocumentCompleteness,
  compoundRefreshScope,
  referenceExists,
  scopeGuard,
  validateSchemaYaml,
} from "../src/domains/lint/compound.js";
import { resolveKnowledgeDir } from "../src/kernel/path.js";
import { createFsStore } from "../src/domains/run/store.js";
import { initializeStore, type StoreContext } from "../src/kernel/sqlite-runtime.js";

const codesOf = (g: { violations: { code: string }[] }) => g.violations.map((v) => v.code);

function withRoot<T>(prefix: string, fn: (root: string) => T | Promise<T>): T | Promise<T> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const finish = () => rmSync(root, { recursive: true, force: true });
  try {
    const out = fn(root);
    if (out instanceof Promise) return out.finally(finish);
    finish();
    return out;
  } catch (err) {
    finish();
    throw err;
  }
}

const frontmatter = (lines: string[]) => ["---", ...lines, "---", ""].join("\n");

const DOC_BUG_GOOD = frontmatter([
  "module: dispatch",
  "date: 2026-08-08",
  "problem_type: logic_error",
  "category: logic-errors",
  "severity: high",
  "symptoms:",
  '  - "Assignment parser returned null for a valid header"',
  '  - "dispatch tests flaked on parse"',
  'root_cause: "The grammar regex required a trailing colon."',
  "resolution_type: code_fix",
  "tags:",
  "  - sdd",
  "  - dispatch",
  "last_updated: 2026-08-09",
]);

const DOC_KNOWLEDGE_GOOD = frontmatter([
  "module: engine",
  "date: 2026-08-01",
  "problem_type: best_practice",
  "category: best-practices",
  "severity: medium",
  "applies_when:",
  '  - "When adding a new engine module"',
  "related_components:",
  "  - path",
  "  - status",
  'plan_id: "20260808-slice4-lints-scaffolds"',
]);

describe("validateSchemaYaml", () => {
  test.each([
    ["complete bug-track doc", DOC_BUG_GOOD],
    ["complete knowledge-track doc with optionals", DOC_KNOWLEDGE_GOOD],
  ])("passes %s", (_label, doc) => {
    const result = validateSchemaYaml(doc);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test.each([
    [
      "missing required fields",
      frontmatter(["date: 2026-08-08"]),
      ["compound.schema.missing-field"],
      ["module", "problem_type"],
    ],
    [
      "non-string YAML-lite numbers for date/problem_type/severity",
      frontmatter([
        "module: dispatch", "date: 20260808", "problem_type: 42", "severity: 123",
        "category: build-error", "symptoms:", '  - "crash"', 'root_cause: "numeric values"', "resolution_type: code_fix",
      ]),
      ["compound.schema.invalid-date", "compound.schema.invalid-problem-type", "compound.schema.invalid-severity"],
      [],
    ],
    [
      "invalid date, problem_type, and severity",
      frontmatter(["module: dispatch", "date: 08/08/2026", "problem_type: not_a_type", "category: best-practices", "severity: extreme"]),
      ["compound.schema.invalid-date", "compound.schema.invalid-problem-type", "compound.schema.invalid-severity"],
      [],
    ],
    [
      "bug track missing symptoms/root_cause/resolution_type",
      frontmatter(["module: dispatch", "date: 2026-08-08", "problem_type: runtime_error", "category: runtime-errors", "severity: low"]),
      ["compound.schema.missing-track-field"],
      ["symptoms", "root_cause", "resolution_type"],
    ],
    [
      "invalid resolution_type",
      frontmatter([
        "module: dispatch", "date: 2026-08-08", "problem_type: build_error", "category: build-errors",
        "severity: medium", "symptoms:", '  - "bun build failed"', 'root_cause: "Missing export"', "resolution_type: delete_everything",
      ]),
      ["compound.schema.invalid-resolution-type"],
      [],
    ],
    [
      "category mismatch against category-mapping",
      frontmatter(["module: engine", "date: 2026-08-01", "problem_type: best_practice", "category: runtime-errors", "severity: low"]),
      ["compound.schema.category-mismatch"],
      ["best-practices"],
    ],
    [
      ">8 tags and malformed last_updated",
      frontmatter([
        "module: engine", "date: 2026-08-01", "problem_type: convention", "category: conventions", "severity: low",
        "tags:", ...["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((t) => `  - ${t}`), 'last_updated: "yesterday"',
      ]),
      ["compound.schema.tags-too-many", "compound.schema.invalid-last-updated"],
      [],
    ],
    [
      "missing frontmatter block",
      "# Knowledge\n\nBody only.\n",
      ["compound.schema.missing-frontmatter"],
      [],
    ],
  ])("reports %s", (_label, doc, expectedCodes, expectedMessages) => {
    const result = validateSchemaYaml(doc);
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toEqual(expect.arrayContaining(expectedCodes));
    const joined = result.violations.map((v) => v.message).join("\n");
    for (const needle of expectedMessages) expect(joined).toContain(needle);
  });
});

describe("referenceExists", () => {
  function seedRepo(root: string, files: Record<string, string>): string {
    const repo = join(root, "repo");
    for (const [rel, body] of Object.entries(files)) {
      const target = join(repo, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body);
    }
    return repo;
  }

  test("resolves existing paths, line suffixes, module.symbol refs, and skips URLs/placeholders/globs", () => {
    withRoot("engine-compound-ref-", (tmp) => {
      const repo = seedRepo(tmp, { "src/core.ts": "export function validateStatus() {}\n", "README.md": "# Repo\n" });
      expect(referenceExists(repo, "See `src/core.ts` and `README.md` for details.")).toMatchObject({ ok: true, checked: 2 });
      expect(referenceExists(repo, "See https://example.com/x.md, `{KNOWLEDGE_DIR}/x.md`, and `src/*.ts`.")).toMatchObject({ ok: true, checked: 0 });
      expect(referenceExists(repo, "Call `core.validateStatus` to check the gate.")).toMatchObject({ ok: true, checked: 1 });
      expect(referenceExists(repo, "See `src/core.ts:42-58` for the implementation.")).toMatchObject({ ok: true, checked: 1 });

      const missingFile = referenceExists(repo, "See `src/missing.ts` and `status.json`.");
      expect(missingFile.ok).toBe(false);
      expect(codesOf(missingFile)).toContain("compound.reference.missing-file");
      const fileMsgs = missingFile.violations.map((v) => v.message).join("\n");
      expect(fileMsgs).toContain("src/missing.ts");
      expect(fileMsgs).toContain("status.json");

      const missingMod = referenceExists(repo, "Call `nope.validateThing` in the hook.");
      expect(missingMod.ok).toBe(false);
      expect(missingMod.violations.find((x) => x.code === "compound.reference.module-missing")?.severity).toBe("low");
    });
  });

  test("resolves N module refs with a single repo walk", () => {
    withRoot("engine-compound-ref-", (tmp) => {
      const repo = seedRepo(tmp, { "src/core.ts": "// core\n", "src/path.ts": "// path\n", "src/lease.ts": "// lease\n" });
      const readdirSpy = spyOn(fs, "readdirSync");
      try {
        const result = referenceExists(repo, "Refs: `core.validateStatus`, `path.resolvePlan`, `lease.verifyPlanExecutionLease`.");
        expect(result).toMatchObject({ ok: true, checked: 3 });
        expect(readdirSpy.mock.calls.length).toBeLessThanOrEqual(2);
      } finally {
        readdirSpy.mockRestore();
      }
    });
  });
});

describe("knowledge corpus completeness", () => {
  function seedKnowledge(root: string, bodies: string[]): StoreContext {
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
    mkdirSync(join(root, ".mstar", "plans"), { recursive: true });
    const knowledge = join(root, ".agents", "knowledge");
    for (const relative of bodies) {
      const target = join(knowledge, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, relative === "README.md" || relative === "index.md" ? "# Index\n" : DOC_BUG_GOOD);
    }
    return { harnessDir: join(root, ".mstar") };
  }

  test("every knowledge body validates without README index or registration", async () => {
    await withRoot("engine-compound-corpus-", async (root) => {
      const context = seedKnowledge(root, ["logic-errors/parser-null.md", "logic-errors/engine-modules.md", "README.md", "index.md"]);
      expect(await assertKnowledgeDocumentCompleteness(context)).toEqual({ ok: true, violations: [] });
    });
  });

  test("symlink cycles inside knowledge dir are refused without hanging", async () => {
    await withRoot("engine-compound-corpus-", async (root) => {
      const context = seedKnowledge(root, ["logic-errors/cycle-a.md"]);
      const knowledgeDir = join(root, ".agents", "knowledge");
      symlinkSync(knowledgeDir, join(knowledgeDir, "logic-errors", "back-to-root"));
      symlinkSync(knowledgeDir, join(knowledgeDir, "self-loop"));
      const result = await assertKnowledgeDocumentCompleteness(context);
      expect(result.ok).toBe(false);
      const symlinkViolations = result.violations.filter((entry) => entry.code === "document.symlink-refused");
      expect(symlinkViolations).toHaveLength(2);
      const messages = symlinkViolations.map((entry) => entry.message).join("\n");
      expect(messages).toContain("self-loop");
      expect(messages).toContain("back-to-root");
    });
  });
});

describe("scopeGuard", () => {
  test("refresh scope binds to resolved knowledge root, excludes status.json, docs/plans/iterations/specs, and blocks traversal", async () => {
    await withRoot("engine-compound-scope-", async (tmp) => {
      const harness = join(tmp, ".mstar");
      const knowledge = join(tmp, ".agents", "knowledge");
      const resolved = resolveKnowledgeDir(harness, { create: false });
      const roots = compoundRefreshScope(resolved, tmp);
      expect(resolved).toBe(knowledge);
      expect(roots).toEqual([knowledge, join(knowledge, "README.md"), join(tmp, "CONCEPTS.md")]);
      expect(scopeGuard(knowledge, roots).ok).toBe(true);
      expect(scopeGuard(join(harness, "knowledge"), roots).ok).toBe(false);
      expect(scopeGuard(join(harness, "status.json"), roots).ok).toBe(false);

      for (const p of [
        join(tmp, "docs", "guide.md"),
        join(harness, "plans", "2026-x.md"),
        join(harness, "iterations", "2026-x", "compass.md"),
        join(harness, "specs", "x.md"),
        join(tmp, "package.json"),
      ]) {
        const result = scopeGuard(p, roots);
        expect(result.ok).toBe(false);
        expect(codesOf(result)).toContain("compound.scope.outside");
      }

      const fileRoots = [join(tmp, "CONCEPTS.md")];
      expect(scopeGuard(join(tmp, "CONCEPTS.md"), fileRoots).ok).toBe(true);
      expect(scopeGuard(join(tmp, "CONCEPTS.draft.md"), fileRoots).ok).toBe(false);

      const dirRoots = [join(harness, "knowledge")];
      expect(scopeGuard(join(harness, "knowledge", "sub", "..", "..", "status.json"), dirRoots).ok).toBe(false);
      expect(scopeGuard(join(harness, "knowledge", "..", "plans", "x.md"), dirRoots).ok).toBe(false);
      expect(scopeGuard(join(harness, "knowledge", "sub", "..", "README.md"), dirRoots).ok).toBe(true);

      const initialized = await initializeStore({ harnessDir: tmp });
      initialized.close();
      await expect(createFsStore(tmp).put({ kind: "status", key: "root", payload: {} })).rejects.toMatchObject({
        code: "coordination.direct-write-refused",
      });
    });
  });
});
