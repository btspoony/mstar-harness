/** see scripts/rule-duplication.ts */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  RULE_DUPLICATION_ALLOWLIST,
  checkRuleDuplication,
  normalizeRuleLine,
  readRuleDuplicationAllowlist,
  ruleFingerprintHash,
} from "./rule-duplication.ts";

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

function withTempDir<T>(run: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "rule-duplication-"));
  try {
    const result = run(dir);
    if (result !== null && typeof result === "object" && "then" in result && typeof result.then === "function") {
      throw new Error("withTempDir callback must be synchronous");
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PAIR = ["skills/a/SKILL.md", "skills/b/SKILL.md"];
const pair = (a: string, b: string) => ({ [PAIR[0]!]: a, [PAIR[1]!]: b });

function withRepo<T>(files: Record<string, string>, allowlist: unknown, run: (root: string) => T): T {
  return withTempDir((root) => {
    writeTree(root, { [RULE_DUPLICATION_ALLOWLIST]: `${JSON.stringify(allowlist, null, 2)}\n`, ...files });
    return run(root);
  });
}

const check = (files: Record<string, string>, allowlist: unknown = []) =>
  withRepo(files, allowlist, (root) => checkRuleDuplication(root, PAIR));

/** Three consecutive rule lines; every line stays under the 8-word single-line threshold. */
const BLOCK = [
  "- NEVER dispatch subagents from a leaf session.",
  "- MUST keep the assignment identity lock.",
  "- NEVER widen scope without PM approval.",
];

/** One rule sentence: a `NEVER` token and exactly 8 words. */
const RULE = "- NEVER dispatch subagents from a leaf session, ever.";

describe("rule duplication", () => {
  test("the same >=3-line rule block in two files fails with both file:line hits", () => {
    const result = check(pair(`${BLOCK.join("\n")}\n`, `# Other\n\n${BLOCK.join("\n")}\n`));
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].hits).toEqual([
      { file: "skills/a/SKILL.md", line: 1 },
      { file: "skills/b/SKILL.md", line: 3 },
    ]);
  });

  test("only a line that is the pointer is exempt", () => {
    const pointerOnly = check(pair(`# Rules\n\n${RULE}\n`, "# Rules\n\n→ `other-skill` § Section\n"));
    expect(pointerOnly.duplicates).toEqual([]);

    const appended = check(pair(`# Rules\n\n${RULE}\n`, `# Rules\n\n${RULE} → \`other-skill\` § Section\n`));
    expect(appended.duplicates).toHaveLength(1);
    expect(appended.duplicates[0].hits).toEqual([
      { file: "skills/a/SKILL.md", line: 3 },
      { file: "skills/b/SKILL.md", line: 3 },
    ]);

    const ruleAfterArrow = "→ `other-skill` § Section — NEVER widen scope without an approved plan.";
    expect(check(pair(`${ruleAfterArrow}\n`, `${ruleAfterArrow}\n`)).duplicates).toHaveLength(1);
  });

  test("a leading BOM does not change line 1's fingerprint", () => {
    const result = check(pair(`\uFEFF${RULE}\n`, `${RULE}\n`));
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].hits).toEqual([
      { file: "skills/a/SKILL.md", line: 1 },
      { file: "skills/b/SKILL.md", line: 1 },
    ]);
  });

  test("markers, indentation and backticks do not defeat normalization", () => {
    const result = check(
      pair(
        `${BLOCK.join("\n")}\n`,
        [
          "  *   NEVER   dispatch subagents from a leaf session.",
          "> * MUST keep the assignment identity lock.",
          "\t* NEVER widen scope without `PM` approval.",
          "",
        ].join("\n"),
      ),
    );
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].hits).toHaveLength(2);
  });

  test("an allowlisted hit passes and is reported as exempt", () => {
    const hash = ruleFingerprintHash(normalizeRuleLine(RULE));
    const files = pair(`${RULE}\n`, `${RULE}\n`);
    const exempt = check(files, [
      {
        file: "skills/b/SKILL.md",
        normalizedHash: hash,
        reason: "skills/a/SKILL.md owns the canonical wording; this copy is frozen history",
      },
    ]);
    expect(exempt.allowlistFailures).toEqual([]);
    expect(exempt.duplicates).toEqual([]);
    expect(exempt.exemptGroups).toHaveLength(1);
    expect(exempt.exemptGroups[0].exempt).toEqual([{ file: "skills/b/SKILL.md", line: 1 }]);

    const unreasoned = check(files, [{ file: "skills/a/SKILL.md", normalizedHash: hash, reason: "frozen history" }]);
    expect(unreasoned.allowlistFailures).toHaveLength(1);
    expect(unreasoned.duplicates).toHaveLength(1);
  });

  test("an allowlist reason names the owner, never just the entry's own file", () => {
    const hash = ruleFingerprintHash(normalizeRuleLine(RULE));
    const read = (reason: string) =>
      withRepo(
        pair(`${RULE}\n`, `${RULE}\n`),
        [{ file: "skills/b/SKILL.md", normalizedHash: hash, reason }],
        readRuleDuplicationAllowlist,
      );

    const ownerPath = read("skills/a/SKILL.md owns the canonical wording; this copy is frozen history");
    expect(ownerPath.failures).toEqual([]);
    expect(ownerPath.entries).toHaveLength(1);

    const selfOwned = read("skills/b/SKILL.md is the owner; the duplicate site was retired");
    expect(selfOwned.failures).toEqual([]);
    expect(selfOwned.entries).toHaveLength(1);

    const selfNamed = read("skills/b/SKILL.md keeps a frozen copy");
    expect(selfNamed.entries).toEqual([]);
    expect(selfNamed.failures).toHaveLength(1);
    expect(selfNamed.failures[0]).toContain("skills/b/SKILL.md");
  });

  test("an allowlist entry whose site is gone is reported by name", () => {
    const hash = ruleFingerprintHash(normalizeRuleLine(RULE));
    const staleHash = ruleFingerprintHash("- NEVER retire a rule site.");
    const result = check(pair(`${RULE}\n`, `${RULE}\n`), [
      { file: "skills/b/SKILL.md", normalizedHash: hash, reason: "skills/a/SKILL.md owns the canonical wording" },
      { file: "skills/a/SKILL.md", normalizedHash: staleHash, reason: "skills/b/SKILL.md owns the retired wording" },
    ]);
    expect(result.allowlistFailures).toHaveLength(1);
    expect(result.allowlistFailures[0]).toContain("skills/a/SKILL.md");
    expect(result.allowlistFailures[0]).toContain("matches no scanned rule site");
    expect(result.duplicates).toEqual([]);
    expect(result.exemptGroups).toHaveLength(1);
  });

  test("ordinary repeated prose never matches — no rule signal, no fingerprint", () => {
    const prose = [
      "The plan keeps the branch in sync with the remote.",
      "The review bundle lands in the harness directory.",
      "The ledger records the task completion.",
    ].join("\n");
    const result = check(pair(`${prose}\n`, `${prose}\n`));
    expect(result.duplicates).toEqual([]);
    expect(result.exemptGroups).toEqual([]);
  });

  test("plain-case English obligations duplicate across files and fold case with uppercase copies", () => {
    const obligations = [
      "- NEVER dispatch subagents from a leaf session, ever.",
      "- You must verify the checkout path before writing files.",
      "- Leaf seats must not alter workflow rows in store.",
      "- Do not push feature branches without explicit owner approval.",
      "- Modifying user credentials is forbidden during automated plan execution.",
      "- Direct commits on main are prohibited for feature delivery.",
      "- Keep HARD boundaries between control and delivery worktrees always.",
    ];
    const folded = obligations.map((line, index) => (index === obligations.length - 1 ? line : line.toLowerCase()));
    const result = check(pair(`${obligations.join("\n\n")}\n`, `${folded.join("\n\n")}\n`));
    expect(result.duplicates).toHaveLength(7);
    for (const group of result.duplicates) {
      expect(group.hits.map((h) => h.file).sort()).toEqual(PAIR);
    }
  });

  test("Chinese obligation clauses at >=14 CJK ideographs duplicate across files", () => {
    const zhLines = [
      "- 不得在没有明确授权的情况下修改主分支提交历史记录。",
      "- 禁止在叶节点会话中再次派发任何同级或子代理任务。",
      "- 必须在提交代码之前运行所有受影响的单元测试与检查。",
    ];
    const result = check(pair(`${zhLines.join("\n")}\n`, `${zhLines.join("\n")}\n`));
    expect(result.duplicates.length).toBeGreaterThanOrEqual(3);
    for (const line of zhLines) {
      const expected = normalizeRuleLine(line).toLowerCase();
      const found = result.duplicates.find((g) => g.normalized === expected);
      expect(found).toBeDefined();
      expect(found?.hits.map((h) => h.file).sort()).toEqual(PAIR);
    }
  });

  test("fenced code blocks using backticks or tildes are skipped", () => {
    const fenced = [
      "```markdown",
      "- NEVER dispatch subagents from a leaf session, ever.",
      "- Do not push feature branches without explicit owner approval.",
      "- 不得在没有明确授权的情况下修改主分支提交历史记录。",
      "```",
      "",
      "~~~text",
      "- You must verify the checkout path before writing files.",
      "- Direct commits on main are prohibited for feature delivery.",
      "- 禁止在叶节点会话中再次派发任何同级或子代理任务。",
      "~~~",
      "",
    ].join("\n");
    expect(check(pair(fenced, fenced)).duplicates).toEqual([]);
  });

  test("blockquoted fences normalize quote depth across spacing and nesting", () => {
    const afterRule = "- MUST verify the normalized blockquote fence closing rule always.";
    const quotedFenced = [
      "> > ```markdown",
      ">> - NEVER dispatch subagents from a leaf session, ever.",
      ">> ```",
      `> > ${afterRule}`,
      "",
      "> ```text",
      ">> ```",
      ">> - Do not push feature branches without explicit owner approval.",
      ">```",
      "",
    ].join("\n");
    const quotedResult = check(pair(quotedFenced, quotedFenced));
    expect(quotedResult.duplicates).toHaveLength(1);
    expect(quotedResult.duplicates[0].normalized).toBe(normalizeRuleLine(afterRule).toLowerCase());

    const exited = ["> > ```text", "> > - NEVER dispatch subagents from a leaf session, ever.", `> ${afterRule}`, ""].join(
      "\n",
    );
    const exitedResult = check(pair(exited, exited));
    expect(exitedResult.duplicates).toHaveLength(1);
    expect(exitedResult.duplicates[0].normalized).toBe(normalizeRuleLine(afterRule).toLowerCase());
  });

  test("negative controls: must-fix labels, lowercase hard, and short lines do not false-trigger", () => {
    const lines = [
      "- Merge class labels use must-fix for blocking defects across review stages.",
      "- Running git reset --hard removes local uncommitted changes from the tree.",
      "- Keep hard enforcement in the deterministic engine rather than prose notes.",
      "- Never skip checkout.",
      "- 禁止直接推送主分支。",
    ].join("\n\n");
    expect(check(pair(`${lines}\n`, `${lines}\n`)).duplicates).toEqual([]);
  });
});

describe("Guard 10 blocking (drift-lint executable)", () => {
  const REPO_ROOT = join(import.meta.dir, "..");
  const SCRIPT = join(REPO_ROOT, "scripts/drift-lint.ts");
  const REQUIRED_INPUTS = [
    "packages/engine/src/kernel/index.ts",
    "packages/engine/src/domains/workflow/index.ts",
    "packages/engine/src/domains/issue/index.ts",
    "packages/engine/src/domains/collaboration/index.ts",
    "packages/engine/src/domains/review-qc/index.ts",
    "packages/engine/src/domains/lint/index.ts",
    "packages/engine/src/application/index.ts",
    "packages/engine/src/application/issue.ts",
    "packages/cli/package.json",
    "packages/cli/src/command-adapter.ts",
    "README.md",
    "README_CN.md",
  ];

  function runGuard10(allowlist: unknown[], populate: (dir: string) => void): { status: number; stderr: string } {
    return withTempDir((dir) => {
      writeTree(
        dir,
        Object.fromEntries(
          [...REQUIRED_INPUTS, RULE_DUPLICATION_ALLOWLIST].map((rel) => [
            rel,
            rel === RULE_DUPLICATION_ALLOWLIST
              ? `${JSON.stringify(allowlist, null, 2)}\n`
              : readFileSync(join(REPO_ROOT, rel), "utf8"),
          ]),
        ),
      );
      populate(dir);
      try {
        execFileSync("bun", [SCRIPT], { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
        return { status: 0, stderr: "" };
      } catch (error) {
        const err = error as { status?: number; stderr?: string };
        return { status: err.status ?? 0, stderr: String(err.stderr ?? "") };
      }
    });
  }

  const writeSkill = (dir: string, skill: string, content: string): void =>
    writeTree(dir, { [`skills/${skill}/SKILL.md`]: content });

  test("a duplicated rule group exits non-zero and names both sites", () => {
    const { status, stderr } = runGuard10([], (dir) => {
      for (const skill of ["mstar-alpha", "mstar-beta"]) writeSkill(dir, skill, `${RULE}\n`);
    });
    expect(status).toBe(1);
    expect(stderr).toMatch(/✗ Guard 10 duplicate HARD rules/);
    expect(stderr).toContain("skills/mstar-alpha/SKILL.md:1");
    expect(stderr).toContain("skills/mstar-beta/SKILL.md:1");
  });

  test("a partially allowlisted group names its exempt sites on the failure row", () => {
    const { status, stderr } = runGuard10(
      [
        {
          file: "skills/mstar-gamma/SKILL.md",
          normalizedHash: ruleFingerprintHash(normalizeRuleLine(RULE)),
          reason: "skills/mstar-gamma/SKILL.md keeps a frozen copy; skills/mstar-alpha/SKILL.md owns the rule",
        },
      ],
      (dir) => {
        for (const skill of ["mstar-alpha", "mstar-beta", "mstar-gamma"]) writeSkill(dir, skill, `${RULE}\n`);
      },
    );
    expect(status).toBe(1);
    const row = stderr.split("\n").find((line) => line.includes("Guard 10 duplicate HARD rules")) ?? "";
    expect(row).toContain("skills/mstar-alpha/SKILL.md:1");
    expect(row).toContain("skills/mstar-beta/SKILL.md:1");
    expect(row).toContain("1 exempt: skills/mstar-gamma/SKILL.md:1");
  });

  test("a symlinked skill file is skipped, not read into the guards", () => {
    withTempDir((outside) => {
      const target = join(outside, "SKILL.md");
      writeFileSync(target, `${RULE}\n`);
      const { stderr } = runGuard10([], (dir) => {
        writeSkill(dir, "mstar-alpha", `${RULE}\n`);
        const link = join(dir, "skills", "mstar-beta", "SKILL.md");
        mkdirSync(dirname(link), { recursive: true });
        symlinkSync(target, link);
      });
      expect(stderr).not.toMatch(/✗ Guard 10 duplicate HARD rules/);
    });
  });
});
