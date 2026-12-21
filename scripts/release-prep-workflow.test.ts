/**
 * Release prep workflow contract: optional RELEASE_PREP_TOKEN with GITHUB_TOKEN
 * fallback, unchanged permissions/PR flow, and canonical docs with action_required recovery.
 * see https://github.com/btspoony/mstar-harness/blob/main/.github/workflows/release-prep.yml
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { parse } from "yaml";

const root = resolve(import.meta.dir, "..");
const workflowText = readFileSync(join(root, ".github/workflows/release-prep.yml"), "utf8");
const workflow = parse(workflowText) as {
  on?: { workflow_dispatch?: { inputs?: Record<string, unknown> } };
  permissions?: Record<string, string>;
  jobs?: { prepare?: { steps?: Array<Record<string, any>> } };
};
const steps = workflow.jobs?.prepare?.steps ?? [];
const tokenExpression = "${{ secrets.RELEASE_PREP_TOKEN || secrets.GITHUB_TOKEN }}";

function releaseProcessItems(): string[] {
  const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
  const start = agents.indexOf("## Release Process");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = agents.slice(start + "## Release Process".length);
  const next = rest.search(/^## /m);
  const section = next === -1 ? rest : rest.slice(0, next);
  return section
    .split(/\n(?=- )|\n\n+/)
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}


describe("release-prep workflow token flexibility", () => {
  test("checkout and both gh steps use optional RELEASE_PREP_TOKEN with GITHUB_TOKEN fallback", () => {
    const checkout = steps.find((step) => String(step.uses ?? "").startsWith("actions/checkout"));
    expect(checkout).toBeDefined();
    expect(checkout?.with?.token).toBe(tokenExpression);

    const ghSteps = steps.filter((step) => typeof step.run === "string" && /\bgh\s/.test(step.run));
    expect(ghSteps.length).toBeGreaterThanOrEqual(2);
    for (const step of ghSteps) {
      expect(step.env?.GH_TOKEN).toBe(tokenExpression);
    }
  });

  test("existing permissions, version input, and release script step remain unchanged", () => {
    expect(workflow.permissions?.contents).toBe("write");
    expect(workflow.permissions?.["pull-requests"]).toBe("write");
    expect(workflow.permissions?.issues).toBe("write");
    expect(workflow.on?.workflow_dispatch?.inputs?.version).toBeDefined();
    expect(steps.some((step) => typeof step.run === "string" && step.run.includes("release:prepare"))).toBe(true);
  });
});

describe("release-prep canonical documentation", () => {
  test("AGENTS.md names the workflow command canonical and local release:prepare a fallback", () => {
    const items = releaseProcessItems();
    expect(items.some((item) => /gh workflow run release-prep\.yml/.test(item) && /canonical/i.test(item))).toBe(true);
    expect(items.some((item) => item.includes("release:prepare") && /fallback/i.test(item))).toBe(true);
  });

  test("AGENTS.md documents action_required approval and re-run recovery", () => {
    const items = releaseProcessItems();
    expect(
      items.some(
        (item) =>
          item.includes("action_required") && /approv/i.test(item) && /re-?run/i.test(item),
      ),
    ).toBe(true);
  });
});
