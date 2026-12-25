/**
 * Shared fixture builders and envelope readers for `lint` command tests.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CommandEffects, CommandEnvelope, InvocationContext } from "../src/types.js";
import { getCommandDefinitions } from "../src/definitions.js";

export const SPEC = `# Store authority

## Scope

The control-root store.

## Current state

One SQLite file.

## Invariants

Writes go through the domain verbs.

## Where it lives

\`packages/engine/src/store.ts\`

## Change obligations

Update in the same PR as a schema change.
`;

export const ADR = `# ADR: Example

Status: implemented \u2014 because

## Problem

Text.

## Decision

Text.

## Alternatives considered

Text.

## Consequences

Text.
`;

export const SPECS_README = `# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n`;

export const ACCEPTANCE_REPORT = `---
plan_id: 20261125-demo
gate: pm-acceptance
verdict: Approve
generated_at: 2026-11-26T08:00:00Z
---

# PM Acceptance Report

## Scope
`;

export const KNOWLEDGE_DOC = "---\nmodule: lint\ndate: 2026-01-01\nproblem_type: convention\ncategory: conventions\nseverity: low\n---\n\n# Doc\n";
export const PLAN_OK = "# Plan\n\n## Goal\nShip the module.\n";
export const PLAN_BAD = "# Plan\n\n## Goal\nShip TBD module.\n";
export const PLAN_DIR = "plans";

export function invocation(cwd: string, spawn?: CommandEffects["spawn"]): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(request) {
        if (spawn !== undefined) return spawn(request);
        throw new Error("unused");
      },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
      writeStderr() {},
    },
  };
}

export function lintDefinition() {
  const definition = getCommandDefinitions().find(({ id }) => id === "lint");
  if (definition === undefined) throw new Error("missing lint definition");
  return definition;
}

export async function runLint(cwd: string, input: Record<string, unknown>) {
  const definition = lintDefinition();
  return definition.execute(definition.input.parse({ profile: "mstar", ...input }), invocation(cwd));
}

export function withTree<T>(files: Record<string, string>, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "lint-command-"));
  const done = async (): Promise<T> => {
    try {
      for (const [rel, text] of Object.entries(files)) {
        const target = join(dir, rel);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
      }
      return await run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return done();
}

export async function withRepo(files: Record<string, string>, run: (dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lint-corpus-")));
  const git = (...args: string[]): void => {
    execFileSync("git", ["-c", "user.email=lint-test@example.com", "-c", "user.name=Lint Test", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
  };
  try {
    for (const [rel, text] of Object.entries(files)) {
      const target = join(dir, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const realSpawn: CommandEffects["spawn"] = async ({ argv, cwd }) => {
  try {
    const stdout = execFileSync(argv[0]!, argv.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { exitCode: 0, signal: null, stdout, stderr: "" };
  } catch (error) {
    const failure: { status?: number | null; stdout?: string; stderr?: string } = error as never;
    return { exitCode: failure.status ?? 1, signal: null, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" };
  }
};

export function runLintInRepo(dir: string, input: Record<string, unknown>) {
  const definition = lintDefinition();
  const base = invocation(dir, realSpawn);
  return definition.execute(definition.input.parse({ profile: "mstar", ...input }), base);
}

export function captureAnnotations(dir: string, input: Record<string, unknown>) {
  const stderr: string[] = [];
  const definition = lintDefinition();
  const base = invocation(dir, realSpawn);
  return definition.execute(definition.input.parse({ profile: "mstar", ...input }), {
    ...base,
    effects: { ...base.effects, writeStderr: (line: string) => stderr.push(line) },
  }).then((envelope) => ({ envelope, stderr }));
}

function envelopeRows(envelope: CommandEnvelope): unknown[] {
  const rows: unknown = envelope.details?.results ?? (
    envelope.status === "ok" && envelope.data !== null && typeof envelope.data === "object" && "results" in envelope.data
      ? envelope.data.results
      : undefined
  );
  return Array.isArray(rows) ? rows : [];
}

export function lintFiles(envelope: CommandEnvelope): string[] {
  return envelopeRows(envelope).flatMap((row: unknown) =>
    row !== null && typeof row === "object" && "file" in row && typeof row.file === "string" ? [row.file] : []);
}

export function lintCodes(envelope: CommandEnvelope): string[] {
  return envelopeRows(envelope).flatMap((row: unknown) => {
    if (row === null || typeof row !== "object" || !("violations" in row) || !Array.isArray(row.violations)) return [];
    return row.violations.flatMap((violation: unknown) =>
      violation !== null && typeof violation === "object" && "code" in violation && typeof violation.code === "string" ? [violation.code] : []);
  });
}

export function lintFilesWithCode(envelope: CommandEnvelope, code: string): string[] {
  return envelopeRows(envelope).flatMap((row: unknown) => {
    if (row === null || typeof row !== "object" || !("file" in row) || typeof row.file !== "string") return [];
    if (!("violations" in row) || !Array.isArray(row.violations)) return [];
    const hit = row.violations.some((violation: unknown) =>
      violation !== null && typeof violation === "object" && "code" in violation && violation.code === code);
    return hit ? [row.file] : [];
  });
}
