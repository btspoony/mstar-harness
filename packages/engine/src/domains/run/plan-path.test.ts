import { describe, expect, test } from "bun:test";
import { DocumentFrontmatterError } from "../../kernel/document-frontmatter.js";
import { planFrontMatter } from "../../plan-frontmatter.test-support.js";
import { PlanPathError, planDeclaredHeadersFromContent } from "./plan-path.js";

const PLAN_ID = "20261125-plan-alpha";

// see docs/knowledge/conventions/plan-frontmatter-declarations.md
function frontMatterPlan(bodyLines: string[] = []): string {
  return planFrontMatter(PLAN_ID, bodyLines.join("\n"), {
    main_worktree_branch: "feature/main-wt",
    working_branch: "feature/work",
  });
}

function refusalOf(run: () => unknown): PlanPathError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PlanPathError);
    return error as PlanPathError;
  }
  throw new Error("expected a PlanPathError refusal, none was thrown");
}

describe("planDeclaredHeadersFromContent", () => {
  test.each([
    {
      name: "resolves all three consulted values from front matter",
      content: frontMatterPlan(),
      expected: { plan_id: PLAN_ID, "main worktree branch": "feature/main-wt", "working branch": "feature/work" },
    },
    {
      name: "preserves raw numeric-looking branch lexemes (5.0 / 2.0)",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: 5.0", "working_branch: 2.0", "---", ""].join("\n"),
      expected: { "main worktree branch": "5.0", "working branch": "2.0" },
    },
    {
      name: "treats null, ~, and bare scalar declarations as absent",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: null", "working_branch: ~", "---", ""].join("\n"),
      expected: { "main worktree branch": undefined, "working branch": undefined },
    },
    {
      name: "treats bare key with no indented children as absent",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch:", "---", ""].join("\n"),
      expected: { "main worktree branch": undefined },
    },
    {
      name: "ignores **plan_id:** in body when there is no front matter",
      content: `# Plan\n\n**plan_id:** ${PLAN_ID}\n`,
      expected: { plan_id: undefined },
      size: 0,
    },
    {
      name: "ignores conflicting **plan_id:** labels and fenced examples in body",
      content: frontMatterPlan([`**plan_id:** ${PLAN_ID}`, "", "**plan_id:** some-other-plan", "```", "**plan_id:** quoted-example", "```"]),
      expected: { plan_id: PLAN_ID },
    },
  ])("$name", ({ content, expected, size }) => {
    const headers = planDeclaredHeadersFromContent(content, "diagnostic-label");
    for (const [key, value] of Object.entries(expected)) expect(headers.get(key)).toBe(value);
    if (size !== undefined) expect(headers.size).toBe(size);
  });

  test.each([
    {
      name: "non-scalar flow list declaration",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: [other]", "---", ""].join("\n"),
      contains: "main_worktree_branch",
    },
    {
      name: "explicit empty flow array",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: []", "---", ""].join("\n"),
      contains: "main_worktree_branch",
    },
    {
      name: "explicit empty flow map",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: {}", "---", ""].join("\n"),
      contains: "main_worktree_branch",
    },
    {
      name: "bare key with indented map child",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch:", "  child: x", "---", ""].join("\n"),
      contains: "main_worktree_branch",
    },
    {
      name: "bare key with indented list child",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch:", "  - x", "---", ""].join("\n"),
      contains: "main_worktree_branch",
    },
    {
      name: "unterminated front matter fence",
      content: ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: main", "# no closing fence"].join("\n"),
      contains: "never closed",
    },
  ])("refuses identity-mismatch for $name", ({ content, contains }) => {
    const error = refusalOf(() => planDeclaredHeadersFromContent(content, "my-plan.md"));
    expect(error.code).toBe("plan-path.identity-mismatch");
    expect(error.message).toContain(contains);
  });

  test.each([
    {
      name: "BOM-prefixed front matter fence",
      label: "bom-plan.md",
      content: "\uFEFF" + frontMatterPlan([`plan_id: ${PLAN_ID}`, "main_worktree_branch: main"]),
      reason: "leading-bom",
      contains: ["byte-order mark", "without a BOM"],
    },
    {
      name: "leading blank lines before front matter fence",
      label: "blank-leading-plan.md",
      content: "\n  \r\n" + frontMatterPlan([`plan_id: ${PLAN_ID}`, "main_worktree_branch: main"]),
      reason: "leading-blank-lines",
      contains: ["leading blank line(s)"],
    },
    {
      name: "BOM followed by a blank line emits BOM recovery",
      label: "bom-blank-plan.md",
      content: "\uFEFF\n" + frontMatterPlan([`plan_id: ${PLAN_ID}`]),
      reason: "leading-bom",
      contains: ["without a BOM"],
    },
  ])("$name emits its own named recovery instead of missing plan_id", ({ label, content, reason, contains }) => {
    const error = refusalOf(() => planDeclaredHeadersFromContent(content, label));
    expect(error.code).toBe("plan-path.identity-mismatch");
    expect(error.details).toMatchObject({ reason });
    for (const needle of contains) expect(error.message).toContain(needle);
    expect(error.message).not.toContain("add a plan_id");
  });

  test.each([
    {
      name: "duplicate plan_id in front matter",
      content: ["---", `plan_id: ${PLAN_ID}`, `plan_id: ${PLAN_ID}`, "---", ""].join("\n"),
      label: "diagnostic-label",
      contains: "diagnostic-label",
      minLine: undefined,
    },
    {
      name: "unsupported front matter line naming file:line",
      content: ["---", `plan_id: ${PLAN_ID}`, "*bad-alias-line", "---", ""].join("\n"),
      label: "my-plan.md",
      contains: "my-plan.md:",
      minLine: 2,
    },
  ])("propagates DocumentFrontmatterError for $name", ({ content, label, contains, minLine }) => {
    let error: unknown;
    try {
      planDeclaredHeadersFromContent(content, label);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DocumentFrontmatterError);
    expect((error as Error).message).toContain(contains);
    if (minLine !== undefined) {
      expect((error as DocumentFrontmatterError).source).toBe(label);
      expect((error as DocumentFrontmatterError).line).toBeGreaterThanOrEqual(minLine);
    }
  });
});
