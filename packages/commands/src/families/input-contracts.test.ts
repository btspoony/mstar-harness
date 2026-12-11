/**
 * Input contracts for the support-family actions this plan owns. Each action
 * publishes exactly the fields its handler consumes: a sibling verb's field is
 * refused by the schema, a field the selected mode never reads is refused, and
 * a conditional field is stated instead of being dropped at execution.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { CommandDefinition, InvocationContext } from "../types.js";

const OWNED = [
  "sdd.workspace",
  "sdd.task-brief",
  "sdd.review-package",
  "sdd.check-context",
  "sdd.checkpoint",
  "sdd.resume",
  "sdd.exec",
  "run.origin",
  "dispatch.validate",
  "roles.direct",
] as const;

/** One minimal consumed-fields-only call per owned action. */
const CONSUMED = {
  "sdd.workspace": { planId: "plan-contract" },
  "sdd.task-brief": { planFile: join("/tmp", "plan.md"), taskNumber: "1" },
  "sdd.review-package": { base: "main", head: "HEAD" },
  "sdd.check-context": { context: join("/tmp", "context.json"), kind: "source" },
  "sdd.checkpoint": { context: join("/tmp", "context.json"), phase: "started" },
  "sdd.resume": { context: join("/tmp", "context.json") },
  "sdd.exec": { context: join("/tmp", "context.json"), argv: ["node"] },
  "run.origin": {},
  "dispatch.validate": { assignmentFile: join("/tmp", "assignment.md") },
  "roles.direct": { role: "code-reviewer" },
} satisfies Record<(typeof OWNED)[number], Record<string, unknown>>;

function definitionOf(id: (typeof OWNED)[number]): CommandDefinition {
  const definition = getCommandDefinitions().find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`missing command: ${id}`);
  return definition;
}

function syntaxKeys(definition: CommandDefinition): string[] {
  return [
    ...definition.cli.arguments.map(({ key }) => key),
    ...definition.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key),
  ].sort();
}

function schemaKeys(definition: CommandDefinition): string[] {
  const json = definition.input.toJSONSchema() as Record<string, unknown>;
  const properties = json.properties;
  return properties !== null && typeof properties === "object" ? Object.keys(properties).sort() : [];
}

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("input contracts must not spawn a process"); },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

describe("owned support-family input contracts", () => {
  test("each action publishes exactly the CLI syntax fields its schema declares", () => {
    for (const id of OWNED) {
      const definition = definitionOf(id);
      expect({ id, fields: schemaKeys(definition) }).toEqual({ id, fields: syntaxKeys(definition) });
    }
  });

  test("each action refuses a field outside its own schema instead of stripping it", () => {
    for (const id of OWNED) {
      const definition = definitionOf(id);
      const parsed = definition.input.safeParse({ ...CONSUMED[id], foreignField: true });
      expect(parsed.success).toBe(false);
      if (parsed.success) continue;
      expect(parsed.error.issues.some((issue) => issue.code === "unrecognized_keys")).toBe(true);
    }
  });

  test("a sibling verb's field is refused before the handler runs", async () => {
    const root = mkdtempSync(join(tmpdir(), "input-contract-"));
    try {
      const envelope = await executeCommand(
        "sdd.checkpoint",
        { context: join(root, "context.json"), phase: "started", reset: true },
        invocation(root),
      );
      expect(envelope.status).toBe("usage");
      expect(JSON.stringify(envelope.details)).toContain("reset");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("conditional fields are refused when their trigger is absent", async () => {
    const resume = definitionOf("sdd.resume");
    const strayReconciled = resume.input.safeParse({ context: join("/tmp", "context.json"), reconciled: true });
    expect(strayReconciled.success).toBe(false);
    if (!strayReconciled.success) expect(strayReconciled.error.issues.map((issue) => issue.path.join("."))).toContain("reconciled");
    expect(resume.input.safeParse({ context: join("/tmp", "context.json"), reset: true, reconciled: true }).success).toBe(true);

    const exec = definitionOf("sdd.exec");
    const strayPolicy = exec.input.safeParse({ context: join("/tmp", "context.json"), argv: ["node"], taskReview: "none" });
    expect(strayPolicy.success).toBe(false);
    if (!strayPolicy.success) expect(strayPolicy.error.issues.map((issue) => issue.path.join("."))).toContain("taskReview");
    expect(exec.input.safeParse({ context: join("/tmp", "context.json"), argv: ["node"], task: "1", operation: "op-1", taskReview: "none" }).success).toBe(true);

    const roles = definitionOf("roles.direct");
    const strayMode = roles.input.safeParse({ facts: true, role: "code-reviewer" });
    expect(strayMode.success).toBe(false);
    if (!strayMode.success) expect(strayMode.error.issues.map((issue) => issue.path.join("."))).toContain("role");
    expect(roles.input.safeParse({ facts: true }).success).toBe(true);
  });

  test("a consumed-fields-only call still runs", async () => {
    const envelope = await executeCommand("run.origin", {}, invocation(process.cwd()));
    expect(envelope).toMatchObject({ status: "ok", code: "run.origin.ok" });
  });
});
