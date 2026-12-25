// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md §1 — support-family actions admit only the fields their handler consumes; a sibling verb's field is refused, and a conditional field is stated instead of dropped at execution.
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { getCommandSchemas } from "../src/families/schema.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";

const OWNED = [
  "sdd.workspace",
  "sdd.task-brief",
  "sdd.review-package",
  "sdd.check-context",
  "sdd.checkpoint",
  "sdd.resume",
  "sdd.exec",
  "session.origin",
  "roles.dispatch",
  "roles.direct",
  "audit.validate",
] as const;

const CONSUMED = {
  "sdd.workspace": { planId: "plan-contract" },
  "sdd.task-brief": { planFile: join("/tmp", "plan.md"), taskNumber: "1" },
  "sdd.review-package": { base: "main", head: "HEAD" },
  "sdd.check-context": { context: join("/tmp", "context.json"), kind: "source" },
  "sdd.checkpoint": { context: join("/tmp", "context.json"), phase: "started" },
  "sdd.resume": { context: join("/tmp", "context.json") },
  "sdd.exec": { context: join("/tmp", "context.json"), argv: ["node"] },
  "session.origin": {},
  "roles.dispatch": { assignmentFile: join("/tmp", "assignment.md") },
  "roles.direct": { role: "code-reviewer" },
  "audit.validate": { report: "report.md" },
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
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

function diagnosticsOf(envelope: CommandEnvelope): readonly Record<string, unknown>[] {
  const diagnostics = envelope.status === "usage" ? envelope.details?.diagnostics : undefined;
  return Array.isArray(diagnostics)
    ? diagnostics.filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry === "object" && !Array.isArray(entry))
    : [];
}

function diagnosticPaths(envelope: CommandEnvelope): string[] {
  return diagnosticsOf(envelope).flatMap((entry) => typeof entry.path === "string" ? [entry.path] : []);
}

function diagnosticCodes(envelope: CommandEnvelope, path: string): string[] {
  return diagnosticsOf(envelope).flatMap((entry) => entry.path === path && typeof entry.code === "string" ? [entry.code] : []);
}

function conditionalRequirementsOf(envelope: CommandEnvelope): readonly Record<string, unknown>[] {
  const value = envelope.details?.conditionalRequirements;
  return Array.isArray(value)
    ? value.filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry === "object" && !Array.isArray(entry))
    : [];
}

describe("owned support-family input contracts", () => {
  test("every definition whose input is not a ZodObject is an explicit exemption", () => {
    // see packages/commands/src/admission.ts (admitCommandInput) — the generic
    // unknown-key guard covers ZodObject inputs; this is the exhaustive list of
    // the composed schemas outside it, so none is skipped silently.
    const exempt = getCommandDefinitions()
      .filter((definition) => !(definition.input instanceof z.ZodObject))
      .map((definition) => definition.id);
    expect(exempt).toEqual(["schema"]);
  });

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

  test("conditional fields refuse at admission and name the peer each one needs", async () => {
    const root = mkdtempSync(join(tmpdir(), "input-contract-conditional-"));
    try {
      const context = join(root, "missing-context.json");
      // see packages/commands/src/families/sdd.ts (requirementsByVerb) - reconciled is refused on presence, not only when true.
      for (const reconciled of [true, false]) {
        const envelope = await executeCommand("sdd.resume", { context, reconciled }, invocation(root));
        expect(envelope.status).toBe("usage");
        expect(diagnosticPaths(envelope)).toContain("reconciled");
      }
      const reset = await executeCommand("sdd.resume", { context, reset: true, reconciled: true }, invocation(root));
      expect(reset.code).not.toBe("command.invalid-input");
      const nonReset = await executeCommand("sdd.resume", { context, reset: false, reconciled: true }, invocation(root));
      expect(nonReset.status).toBe("usage");
      expect(diagnosticPaths(nonReset)).toContain("reconciled");

      // see packages/commands/src/admission.ts (admitCommandInput) - missing context and operation aggregate, and the absent peer is operation.
      const exec = await executeCommand("sdd.exec", { argv: ["node"], task: "1", taskReview: "none" }, invocation(root));
      expect(exec.status).toBe("usage");
      expect(diagnosticPaths(exec)).toEqual(expect.arrayContaining(["context", "operation"]));
      expect(diagnosticPaths(exec)).not.toContain("task");

      const settled = await executeCommand("sdd.checkpoint", { context, phase: "settled" }, invocation(root));
      expect(settled.status).toBe("usage");
      expect(diagnosticPaths(settled)).toEqual(expect.arrayContaining(["task", "operation", "outcome"]));

      const started = await executeCommand("sdd.checkpoint", { context, phase: "started", outcome: "completed" }, invocation(root));
      expect(started.status).toBe("usage");
      expect(diagnosticPaths(started)).toContain("outcome");

      const artifact = await executeCommand("sdd.check-context", { context, kind: "artifact" }, invocation(root));
      expect(artifact.status).toBe("usage");
      expect(diagnosticPaths(artifact)).toContain("target");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a settled checkpoint without its inputs writes no lock or checkpoint", async () => {
    const root = mkdtempSync(join(tmpdir(), "input-contract-lock-"));
    try {
      const sddDir = join(root, "sdd");
      const contextFile = join(root, "context.json");
      writeFileSync(contextFile, JSON.stringify({
        planId: "input-contract",
        controlHarnessRoot: root,
        featureCwd: root,
        workingBranch: "main",
        planFile: join(root, "plan.md"),
        sddDir,
      }));
      const envelope = await executeCommand("sdd.checkpoint", { context: contextFile, phase: "settled" }, invocation(root));
      expect(envelope.status).toBe("usage");
      expect(diagnosticPaths(envelope)).toEqual(expect.arrayContaining(["task", "operation", "outcome"]));
      expect(existsSync(sddDir)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("roles direct rejects fields outside the selected mode before execution", async () => {
    const root = mkdtempSync(join(tmpdir(), "input-contract-roles-"));
    try {
      const cwd = join(import.meta.dir, "../../..");
      const facts = await executeCommand("roles.direct", { facts: true, role: "code-reviewer" }, invocation(cwd));
      expect(facts.status).toBe("usage");
      expect(diagnosticPaths(facts)).toContain("role");

      const malformed = await executeCommand("roles.direct", { facts: true, role: 42 }, invocation(cwd));
      expect(malformed.status).toBe("usage");
      expect(diagnosticCodes(malformed, "role")).toEqual(expect.arrayContaining(["invalid_type", "not_allowed"]));

      const pair = await executeCommand("roles.direct", { assignment: join(root, "assignment.md"), requestKind: ["review"] }, invocation(cwd));
      expect(pair.status).toBe("usage");
      expect(diagnosticPaths(pair)).toContain("assignment|requestKind");

      const none = await executeCommand("roles.direct", {}, invocation(cwd));
      expect(none.status).toBe("usage");
      expect(diagnosticPaths(none)).toContain("facts=true|assignment|role|requestKind");

      const emptyKind = await executeCommand("roles.direct", { requestKind: [] }, invocation(cwd));
      expect(emptyKind.status).toBe("usage");
      expect(diagnosticPaths(emptyKind)).toContain("facts=true|assignment|role|requestKind");

      const assignmentWithEmptyKind = await executeCommand("roles.direct", { assignment: join(root, "assignment.md"), requestKind: [] }, invocation(cwd));
      expect(assignmentWithEmptyKind.status).toBe("usage");
      expect(diagnosticPaths(assignmentWithEmptyKind)).toContain("assignment|requestKind");

      // see packages/commands/src/families/validation.impl.ts (roles.direct) - explicit role keeps its precedence beside a request kind.
      const explicit = await executeCommand("roles.direct", { role: "code-reviewer", requestKind: ["review"] }, invocation(cwd));
      expect(explicit.code).not.toBe("command.invalid-input");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("audit.validate publishes report as caller-required on both routes and list/offset optional", () => {
    const descriptor = getCommandSchemas([definitionOf("audit.validate")])[0]!;
    for (const route of ["cli", "mcp"] as const) {
      expect(descriptor.requirements).toContainEqual(expect.objectContaining({ name: "report", route, ownership: "caller", required: true }));
      expect(descriptor.requirements).toContainEqual(expect.objectContaining({ name: "list", route, ownership: "caller", required: false }));
      expect(descriptor.requirements).toContainEqual(expect.objectContaining({ name: "offset", route, ownership: "caller", required: false }));
    }
  });

  test("iteration.push-check publishes pr as optional on cli and mcp and admits only a positive integer", () => {
    const definition = getCommandDefinitions().find((candidate) => candidate.id === "iteration.push-check");
    if (definition === undefined) throw new Error("missing definition: iteration.push-check");
    const descriptor = getCommandSchemas([definition])[0]!;
    for (const route of ["cli", "mcp"] as const) {
      expect(descriptor.requirements).toContainEqual(expect.objectContaining({ name: "pr", route, ownership: "caller", required: false }));
    }
    expect(descriptor.cli.options).toContainEqual(expect.objectContaining({ key: "pr", flags: "--pr <n>", required: false }));
    expect(definition.input.safeParse({ iteration: "iter-a", pr: 7 }).success).toBe(true);
    expect(definition.input.safeParse({ iteration: "iter-a", pr: 0 }).success).toBe(false);
  });

  test("discovery publishes the conditional and mode rules admission enforces", () => {
    const roles = getCommandSchemas([definitionOf("roles.direct")])[0]!;
    expect(roles.requirements).toContainEqual(expect.objectContaining({
      alternatives: expect.objectContaining({ cardinality: "at-most-one" }),
    }));
    expect(roles.requirements).toContainEqual(expect.objectContaining({
      alternatives: expect.objectContaining({ cardinality: "at-least-one" }),
    }));
    expect(roles.requirements).toContainEqual(expect.objectContaining({ forbiddenWhen: { field: "facts", equals: true } }));
    expect(roles.requirements.filter((entry) => entry.route === "cli" && entry.name === "assignment")).toHaveLength(1);
    const resume = getCommandSchemas([definitionOf("sdd.resume")])[0]!;
    expect(resume.requirements).toContainEqual(expect.objectContaining({
      name: "reconciled",
      forbiddenWhen: { field: "reset", present: false },
    }));
    const checkpoint = getCommandSchemas([definitionOf("sdd.checkpoint")])[0]!;
    expect(checkpoint.requirements).toContainEqual(expect.objectContaining({
      name: "task",
      required: true,
      condition: { field: "phase", equals: "settled" },
    }));
    const checkpointOutcomes = checkpoint.requirements.filter((entry) => entry.route === "cli" && entry.name === "outcome");
    expect(checkpointOutcomes).toHaveLength(1);
    expect(checkpointOutcomes[0]).toMatchObject({
      required: true,
      condition: { field: "phase", equals: "settled" },
      forbiddenWhen: { field: "phase", equals: "started" },
    });
    const seatPromptDef = getCommandDefinitions().find((entry) => entry.id === "review.seat-prompt");
    expect(seatPromptDef).toBeDefined();
    const seatPrompt = getCommandSchemas([seatPromptDef!])[0]!;
    const stageEntries = seatPrompt.requirements.filter((entry) => entry.route === "cli" && entry.name === "stage");
    expect(stageEntries.every((entry) => Array.isArray(entry.allowedValues) && entry.allowedValues.length > 0)).toBe(true);
    expect(stageEntries).toContainEqual(expect.objectContaining({ required: true, allowedValues: ["1", "2"] }));
    expect(stageEntries).toContainEqual(expect.objectContaining({ required: true, condition: { field: "collectFolded", equals: true }, allowedValues: ["2"] }));
  });

  test("a forbidden field publishes one diagnostic and reaches handler envelopes", async () => {
    const root = mkdtempSync(join(tmpdir(), "input-contract-publish-"));
    try {
      const context = join(root, "missing-context.json");
      const resume = await executeCommand("sdd.resume", { context, reconciled: true }, invocation(root));
      expect(resume.status).toBe("usage");
      expect(diagnosticsOf(resume).filter((entry) => entry.path === "reconciled" && entry.code === "not_allowed")).toHaveLength(1);
      expect(conditionalRequirementsOf(resume)).toContainEqual(expect.objectContaining({
        name: "reconciled",
        forbiddenWhen: { field: "reset", present: false },
      }));

      // see packages/commands/src/admission.ts (runAdmitted) - the handler-selected envelope publishes the same conditional contract as the admission refusal; only the context resolution fails here.
      const reached = await executeCommand("sdd.resume", { context }, invocation(root));
      expect(reached.status).not.toBe("ok");
      expect(conditionalRequirementsOf(reached)).toContainEqual(expect.objectContaining({
        name: "reconciled",
        forbiddenWhen: { field: "reset", present: false },
      }));

      const facts = await executeCommand("roles.direct", { facts: true, role: "code-reviewer" }, invocation(join(import.meta.dir, "../../..")));
      expect(diagnosticsOf(facts).filter((entry) => entry.path === "role" && entry.code === "not_allowed")).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
      writeFileSync(globalConfig, `[commit]\n\tgpgsign = true\n[core]\n\thooksPath = ${JSON.stringify(hooks)}\n`);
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
      writeFileSync(planFile, "---\nplan_id: input-contract\ngoal_contract_revision: r1\n---\n\n# Contract plan\n\n## Task 1: one\n\nSatisfies: AC-1\n\n- item\n");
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
        { id: "session.origin", input: {}, cwd: root, ok: true },
        { id: "roles.dispatch", input: { assignmentFile: join(root, "missing-assignment.md") }, cwd: root, ok: false },
        { id: "roles.direct", input: { role: "code-reviewer" }, cwd: join(import.meta.dir, "../../.."), ok: true },
        { id: "audit.validate", input: { report: join(root, "missing-report.md") }, cwd: root, ok: false },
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
