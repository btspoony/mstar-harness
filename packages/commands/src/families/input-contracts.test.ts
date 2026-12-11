// see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md §1 — support-family actions admit only the fields their handler consumes; a sibling verb's field is refused, and a conditional field is stated instead of dropped at execution.
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

  test("every owned action admits a consumed-fields-only call", async () => {
    const root = mkdtempSync(join(tmpdir(), "input-contract-exec-"));
    try {
      const repo = join(root, "repo");
      const hooks = join(root, "empty-hooks");
      mkdirSync(repo);
      mkdirSync(hooks);
      // see packages/cli/test/lint-cli.test.ts - the identity and signing
      // decision are per command, so an ambient signing-enabled config and
      // any installed hooks cannot change the fixture.
      const globalConfig = join(root, "global.gitconfig");
      writeFileSync(globalConfig, `[commit]\n\tgpgsign = true\n[core]\n\thooksPath = ${hooks}\n`);
      const gitEnv = {
        ...process.env,
        GIT_CONFIG_GLOBAL: globalConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
      };
      const git = (...args: string[]) => execFileSync("git", [
        "-c", "user.name=Input Contract",
        "-c", "user.email=input-contract@example.com",
        "-c", "commit.gpgsign=false",
        ...args,
      ], { cwd: repo, env: gitEnv, stdio: "pipe" });
      git("init", "-q");
      writeFileSync(join(repo, "one.txt"), "one\n");
      git("add", "-A");
      git("commit", "-q", "-m", "one");
      const base = git("rev-parse", "HEAD").toString().trim();
      writeFileSync(join(repo, "two.txt"), "two\n");
      git("add", "-A");
      git("commit", "-q", "-m", "two");

      const planFile = join(root, "plan.md");
      writeFileSync(planFile, "---\nplan_id: input-contract\n---\n\n# Contract plan\n\n## Task 1: one\n\n- item\n");
      const control = join(root, "control");
      mkdirSync(control);
      const missingContext = join(root, "missing-context.json");

      // see packages/cli/test/sdd-cli.test.ts, packages/cli/test/roles-cli.test.ts and
      // packages/cli/test/dispatch-cli.test.ts - the successful behavior of each
      // verb; this table proves admission accepts the same consumed-only shape.
      const cases: ReadonlyArray<{ id: (typeof OWNED)[number]; input: Record<string, unknown>; cwd: string; ok: boolean }> = [
        { id: "sdd.workspace", input: { planId: "input-contract", controlRoot: control }, cwd: root, ok: true },
        { id: "sdd.task-brief", input: { planFile, taskNumber: "1", outfile: join(root, "brief.md") }, cwd: root, ok: true },
        { id: "sdd.review-package", input: { base, head: "HEAD", outfile: join(root, "review.md") }, cwd: repo, ok: true },
        { id: "sdd.check-context", input: { context: missingContext, kind: "source" }, cwd: root, ok: false },
        { id: "sdd.checkpoint", input: { context: missingContext, phase: "started" }, cwd: root, ok: false },
        { id: "sdd.resume", input: { context: missingContext }, cwd: root, ok: false },
        { id: "sdd.exec", input: { context: missingContext, argv: ["node", "--version"] }, cwd: root, ok: false },
        { id: "run.origin", input: {}, cwd: root, ok: true },
        { id: "dispatch.validate", input: { assignmentFile: join(root, "missing-assignment.md") }, cwd: root, ok: false },
        { id: "roles.direct", input: { role: "code-reviewer" }, cwd: join(import.meta.dir, "../../../.."), ok: true },
      ];
      for (const entry of cases) {
        const envelope = await executeCommand(entry.id, entry.input, invocation(entry.cwd));
        if (entry.ok) expect({ id: entry.id, status: envelope.status }).toEqual({ id: entry.id, status: "ok" });
        // see packages/commands/src/admission.ts (admitCommandInput) — a consumed-only call may still refuse on its own environment (a missing fixture); what it must never do is fail admission.
        else expect({ id: entry.id, code: envelope.code }).not.toEqual({ id: entry.id, code: "command.invalid-input" });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
