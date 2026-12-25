// see skills/mstar-skill-authoring/SKILL.md
// see skills/mstar-host/SKILL.md
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { lintSkillFrontmatter } from "../src/domains/lint/lint.js";
import {
  classifySkillLint,
  lintFiveQuestion,
  lintFrontmatter,
  resolveAssetPath,
  RUNTIME_HEADING_ALIASES,
  stripFrontmatter,
} from "../src/domains/lint/skill-authoring.js";

const BODY_COMPLETE = `# Skill Title

## Load Order

Read mstar-harness-core first.

## Scope

Covers skill authoring lint checks.

## Workflow

1. Parse the frontmatter.
2. Check the body sections.

## Decision Rules

Never flag prose-only skills; keep heuristics conservative.

## Evidence

A passing lint gate with zero violations.

## References

Open references/skillsbench-authoring.md when a full authoring loop is needed.
`;

const BODY_PARENTHESIZED_HEADINGS = `# Skill Title

## Load Order (Required)

Read mstar-harness-core first.

### Workflow — main path

1. Parse the frontmatter.

## Decision Rules (SSOT)

Keep heuristics conservative.

## Evidence: success criteria

Zero violations.

## References and further reading

Open references/skillsbench-authoring.md when needed.
`;

const BODY_RUNTIME_ALIASES = `# Skill Title

## Load Order

Read mstar-harness-core first.

## Process

1. Parse the frontmatter.
2. Check the body sections.

## Hard Rules

Never flag prose-only skills; keep heuristics conservative.

## Output format

A passing lint gate with zero violations.

## Dependencies

Open references/skillsbench-authoring.md when a full loop is needed.
`;

function withoutSection(body: string, heading: string): string {
  return body.replace(new RegExp(`## ${heading}[\\s\\S]*?(?=\\n## |$)`), "");
}

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const SKILLS_ROOT = join(REPO_ROOT, "skills");
const CORPUS_EXCLUDED = new Set(["mstar-harness-core", "mstar-skill-authoring"]);

function runtimeCorpus(): Array<{ name: string; body: string }> {
  if (!existsSync(SKILLS_ROOT)) {
    throw new Error(`corpus test requires the repo skills/ tree (missing: ${SKILLS_ROOT})`);
  }
  return readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("mstar-") && !CORPUS_EXCLUDED.has(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => ({
      name: entry.name,
      body: stripFrontmatter(readFileSync(join(SKILLS_ROOT, entry.name, "SKILL.md"), "utf8")),
    }));
}

describe("lintFrontmatter delegation", () => {
  // see packages/engine/src/domains/lint/skill-authoring.ts — single parser re-export.
  test("re-exports lintSkillFrontmatter verbatim", () => {
    expect(lintFrontmatter).toBe(lintSkillFrontmatter);
    expect(
      lintFrontmatter("---\nname: example-skill\ndescription: Use when linting a skill document.\n---").ok,
    ).toBe(true);
    const bad = lintFrontmatter("---\nname: Example-Skill\n---");
    expect(bad.ok).toBe(false);
    expect(bad.violations.map((v) => v.code)).toEqual(
      expect.arrayContaining(["lint.frontmatter.name.format", "lint.frontmatter.description.missing"]),
    );
  });
});

describe("lintFiveQuestion", () => {
  test.each([
    ["complete default body", BODY_COMPLETE],
    ["parenthesized/suffixed/deeper headings", BODY_PARENTHESIZED_HEADINGS],
    ["case-insensitive heading", BODY_COMPLETE.replace(/## Load Order/, "## load order")],
  ])("passes %s", (_label, body) => {
    expect(lintFiveQuestion(body).ok).toBe(true);
  });

  test.each([
    ["Load Order", "skill-authoring.five-question.load-order"],
    ["Workflow", "skill-authoring.five-question.workflow"],
    ["Decision Rules", "skill-authoring.five-question.decision-rules"],
    ["Evidence", "skill-authoring.five-question.evidence"],
    ["References", "skill-authoring.five-question.references"],
  ])("missing %s -> %s", (heading, code) => {
    const result = lintFiveQuestion(withoutSection(BODY_COMPLETE, heading));
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toContain(code);
  });

  test.each(["mstar-coding-behavior", "mstar-coding-behavior-extra", "mstar-other-topic", "third-party-tool"])(
    "identity %s keeps Load Order required in its profile mode",
    (name) => {
      const profile = classifySkillLint(name);
      const result = lintFiveQuestion(withoutSection(BODY_COMPLETE, "Load Order"), profile.mode!);
      expect(result.ok).toBe(false);
      expect(result.violations.map((v) => v.code)).toContain("skill-authoring.five-question.load-order");
    },
  );

  test("fenced fake headings never count; real headings after tilde/backtick fences still count", () => {
    const fakeWorkflow = `${withoutSection(BODY_COMPLETE, "Workflow")}\n\`\`\`gitignore\n# Workflow: run pipeline.\n\`\`\`\n`;
    expect(lintFiveQuestion(fakeWorkflow, "authoring").ok).toBe(false);
    const runtimeFake = lintFiveQuestion(fakeWorkflow, "runtime");
    expect(runtimeFake.ok).toBe(false);
    expect(runtimeFake.violations.map((v) => v.code)).toContain("skill-authoring.five-question.workflow");

    const realAfterFences = [
      "# Skill Title",
      "## Load Order",
      "```",
      "# Workflow inside backtick fence",
      "```",
      "## Hard Rules",
      "Never X.",
      "## Output format",
      "A report.",
      "## Dependencies",
      "Open refs.",
      "~~~text",
      "# Evidence inside tilde fence",
      "~~~",
      "## Workflow",
      "1. Go.",
    ].join("\n");
    expect(lintFiveQuestion(realAfterFences, "runtime").ok).toBe(true);
  });

  test("empty and bare bodies fail all five questions in both modes", () => {
    const allCodes = [
      "skill-authoring.five-question.load-order",
      "skill-authoring.five-question.workflow",
      "skill-authoring.five-question.decision-rules",
      "skill-authoring.five-question.evidence",
      "skill-authoring.five-question.references",
    ];
    expect(lintFiveQuestion("").violations.map((v) => v.code)).toEqual(allCodes);
    expect(lintFiveQuestion("# Skill Title\n\n## Scope\n\nCovers lint checks.\n", "runtime").violations.map((v) => v.code)).toEqual(allCodes);
  });

  test("default mode is authoring; runtime accepts case-insensitive aliases but still requires Load Order", () => {
    expect(lintFiveQuestion(BODY_RUNTIME_ALIASES).ok).toBe(false);
    expect(lintFiveQuestion(BODY_RUNTIME_ALIASES, "authoring").ok).toBe(false);
    expect(lintFiveQuestion(BODY_COMPLETE, "authoring").ok).toBe(true);
    expect(lintFiveQuestion(BODY_COMPLETE, "runtime").ok).toBe(true);
    expect(lintFiveQuestion(BODY_RUNTIME_ALIASES, "runtime").ok).toBe(true);
    const mixedCaseAliases = BODY_RUNTIME_ALIASES
      .replace(/## Output format/, "### output FORMAT")
      .replace(/## Hard Rules/, "## hard rules — locked")
      .replace(/## Dependencies/, "#### DEPENDENCIES");
    expect(lintFiveQuestion(mixedCaseAliases, "runtime").ok).toBe(true);

    const noEvidence = withoutSection(BODY_COMPLETE, "Evidence");
    expect(lintFiveQuestion(noEvidence, "authoring").ok).toBe(false);
    expect(lintFiveQuestion(noEvidence, "runtime").violations.map((v) => v.code)).toContain("skill-authoring.five-question.evidence");

    const noLoadOrderAlias = withoutSection(BODY_RUNTIME_ALIASES, "Load Order");
    expect(lintFiveQuestion(noLoadOrderAlias, "runtime").violations.map((v) => v.code)).toEqual(["skill-authoring.five-question.load-order"]);
  });

  test("alias table shape is locked", () => {
    expect(RUNTIME_HEADING_ALIASES).toEqual({
      workflow: ["process", "playbook"],
      "decision-rules": ["hard rules", "core rules", "rule", "gate", "not to do", "red flags", "反模式", "红线", "规则", "门禁"],
      evidence: ["output format", "证据"],
      references: ["dependencies", "关系"],
    });
  });

  test("corpus: every shipped mstar-* runtime skill passes runtime-mode lint", () => {
    const corpus = runtimeCorpus();
    expect(corpus.length).toBeGreaterThan(0);
    const failures = corpus
      .map(({ name, body }) => ({ name, result: lintFiveQuestion(body, classifySkillLint(name).mode!) }))
      .filter(({ result }) => !result.ok)
      .map(({ name, result }) => `${name}: ${result.violations.map((v) => v.code).join(", ")}`);
    expect(failures).toEqual([]);
  });
});

describe("classifySkillLint", () => {
  test.each([
    ["mstar-harness-core", { kind: "core", mode: null }],
    ["mstar-skill-authoring", { kind: "authoring", mode: "authoring" }],
    ["mstar-coding-behavior", { kind: "runtime", mode: "runtime" }],
    ["mstar-dispatch-gates", { kind: "runtime", mode: "runtime" }],
    ["mstar-x", { kind: "runtime", mode: "runtime" }],
    ["mstar-harness-core-extra", { kind: "runtime", mode: "runtime" }],
    ["third-party-tool", { kind: "authoring", mode: "authoring" }],
    ["", { kind: "authoring", mode: "authoring" }],
    [undefined, { kind: "authoring", mode: "authoring" }],
  ] as const)("classifySkillLint(%s) -> %j", (id, expected) => {
    expect(classifySkillLint(id)).toEqual(expected);
  });
});

type ProfileFixtureRow = {
  id: string;
  note: string;
  skillId: string | null;
  doc: string;
  expectedKind: "core" | "runtime" | "authoring";
  expectedMode: "runtime" | "authoring" | null;
  expectedFiveQuestionCodes: string[] | null;
  expectedFrontmatterCodes: string[];
};

const PROFILE_FIXTURES: { schemaVersion: number; description: string; rows: ProfileFixtureRow[] } = JSON.parse(
  readFileSync(join(import.meta.dir, "fixtures", "skill-lint-profiles.json"), "utf8"),
);

describe("canonical fixture corpus (skill-lint-profiles.json)", () => {
  test("fixture table loads at schema v1 with misleading-YAML row intact", () => {
    expect(PROFILE_FIXTURES.schemaVersion).toBe(1);
    expect(PROFILE_FIXTURES.rows.length).toBeGreaterThan(0);
    const row = PROFILE_FIXTURES.rows.find((r) => r.id === "misleading-yaml-core-third-party");
    expect(row).toBeDefined();
    expect(row?.doc).toContain("name: mstar-harness-core");
    expect(row?.skillId?.startsWith("mstar-")).toBe(false);
    expect(row?.expectedKind).toBe("authoring");
  });

  test.each(PROFILE_FIXTURES.rows)("row $id matches classification and violation codes", (row) => {
    const profile = classifySkillLint(row.skillId ?? undefined);
    expect(profile.kind).toBe(row.expectedKind);
    expect(profile.mode).toBe(row.expectedMode);
    if (row.expectedMode === null) {
      expect(row.expectedFiveQuestionCodes).toBeNull();
      expect(lintFiveQuestion(stripFrontmatter(row.doc), "authoring").ok).toBe(false);
    } else {
      expect(lintFiveQuestion(stripFrontmatter(row.doc), row.expectedMode).violations.map((v) => v.code)).toEqual(row.expectedFiveQuestionCodes);
    }
    expect(lintFrontmatter(row.doc).violations.map((v) => v.code)).toEqual(row.expectedFrontmatterCodes);
  });
});

describe("real corpus parity — before/after lint decisions", () => {
  test("authoring fails real runtime bodies while runtime passes them and mismatched identity fails", () => {
    const corpus = runtimeCorpus();
    const beforeFails = corpus.filter(({ body }) => !lintFiveQuestion(body, "authoring").ok).map(({ name }) => name);
    expect(beforeFails).toEqual(expect.arrayContaining(["mstar-branch-worktree", "mstar-audit"]));
    for (const { name, body } of corpus) {
      const profile = classifySkillLint(name);
      expect(profile.kind).toBe("runtime");
      expect(lintFiveQuestion(body, profile.mode!).ok).toBe(true);
    }
    const sample = corpus.find((s) => s.name === "mstar-branch-worktree")!;
    expect(classifySkillLint("mstar-skill-authoring")).toEqual({ kind: "authoring", mode: "authoring" });
    expect(lintFiveQuestion(sample.body, "authoring").ok).toBe(false);
    expect(lintFiveQuestion(sample.body, "runtime").ok).toBe(true);
  });
});

describe("resolveAssetPath", () => {
  test.each([
    ["omp", "scripts/do-thing", "skill `my-skill` → scripts/do-thing (skill://my-skill/scripts/do-thing)"],
    ["cursor", "scripts/do-thing", "skill `my-skill` → scripts/do-thing (~/.cursor/plugins/local/morning-star-harness/skills/my-skill/scripts/do-thing)"],
    ["opencode", "scripts/do-thing", "skill `my-skill` → scripts/do-thing (harness-skills/my-skill/scripts/do-thing)"],
    ["codex", "scripts/do-thing", "skill `my-skill` → scripts/do-thing (skills/my-skill/scripts/do-thing)"],
    ["kimi", "scripts/do-thing", "skill `my-skill` → scripts/do-thing (./skills/my-skill/scripts/do-thing)"],
    ["zcode", "scripts/do-thing", "skill `my-skill` → scripts/do-thing (./skills/my-skill/scripts/do-thing)"],
    ["dsh", "scripts/do-thing", "skill `my-skill` → scripts/do-thing ($DSH_BUNDLED_SKILL_DIR/my-skill/scripts/do-thing)"],
  ] as const)("host %s resolves scripts asset path", (host, rel, expected) => {
    expect(resolveAssetPath("my-skill", rel, host)).toBe(expected);
  });

  test("pi stays deferred and references/ resolves the same way", () => {
    expect(resolveAssetPath("my-skill", "scripts/do-thing", "pi")).toMatch(/deferred/);
    expect(resolveAssetPath("mstar-skill-authoring", "references/skillsbench-authoring.md", "omp")).toBe(
      "skill `mstar-skill-authoring` → references/skillsbench-authoring.md (skill://mstar-skill-authoring/references/skillsbench-authoring.md)",
    );
  });
});
