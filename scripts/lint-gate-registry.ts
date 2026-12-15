#!/usr/bin/env bun
/**
 * The gate-registry checker.
 *
 * Task 1 makes the risk declaration executable at catalogue load. This checker
 * adds the two things a load-time assertion cannot do, and both are about the
 * registry's JOIN to the rest of the repository rather than its own shape:
 *
 * - every elevated `recovery.registrationId` must be a code the live #1049
 *   refusal-recovery registry registers. The registry stores an id and no argv,
 *   so a dangling id is a gate whose repair text and executable matrix row do not
 *   exist. The correction names the command, the id and the recovery plan that
 *   owns it; this checker never invents a registration.
 * - every elevated `testSelector` must name a test that the file actually
 *   declares. A gate whose proof does not run is not a gate.
 *
 * Registry-versus-catalogue bidirectionality is already the load-time
 * obligation of `packages/commands/src/gate-registry.ts`; re-checking it here
 * would be a second authority, so this checker reads the same tables and reports
 * the same ids without restating the rule.
 *
 * see .mstar/plans/20261214-risk-gate-registry.md (AC-4, AC-5)
 */
import { existsSync, readFileSync } from "node:fs";
import { GATE_RECORDS } from "../packages/commands/src/gate-registry";
import {
  REFUSAL_RECOVERIES,
  contextKey,
  validateRefusalRecoveryRegistry,
} from "@mstar-harness/engine/kernel";
import type { GateRecord, RecoveryStep, RefusalRecoveryRegistration } from "@mstar-harness/engine/kernel";
import { recoveryAction, recoveryArgv } from "../packages/commands/src/refusal-recovery";
import { argvFailure, extractCliGrammar } from "./lint-refusal-quality";

export type GateFinding = Readonly<{
  /** The command whose gate is broken. */
  commandId: string;
  /** The registry fact that failed: the recovery join or the test selector. */
  field: "recovery.registrationId" | "testSelector";
  /** What was found, quoted verbatim from the record. */
  found: string;
  /** What to do about it. */
  correction: string;
}>;

const RECOVERY_PLAN = "20261214-refusal-recovery-matrix";

/**
 * A recovery step whose repair is prose, or whose published argv the CLI would
 * reject. Keyed by the registration rather than a command: the defect belongs to
 * the recovery plan, and every gate that names the code inherits it.
 */
export type RecoveryShapeFinding = Readonly<{
  code: string;
  /** The step's context, so a multi-step registration names the broken one. */
  context: string;
  detail: string;
  correction: string;
}>;

/** How a step's repair resolves: executable argv, a typed action, or nothing. */
export type RecoveryResolver = Readonly<{
  argv: (code: string, details: Record<string, unknown>) => readonly string[][] | undefined;
  action: (code: string, details: Record<string, unknown>) => unknown;
}>;

/** The detail keys one step's producing refusal guarantees, plus its state. */
function stepDetails(registration: RefusalRecoveryRegistration, step: RecoveryStep): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  if (step.producingContext.kind === "lifecycle-state") details.status = step.producingContext.state;
  for (const key of step.requires ?? []) details[key] = "probe";
  return details;
}

/**
 * Every registered step must resolve to executable argv or a typed action, and
 * every `mstar` command it publishes must pass the live grammar. A step that
 * resolves to neither is a prose recovery: it tells the operator what to think,
 * not what to run.
 */
export function recoveryShapeFindings(
  registrations: readonly RefusalRecoveryRegistration[] = REFUSAL_RECOVERIES,
  resolve: RecoveryResolver = { argv: recoveryArgv, action: recoveryAction },
  grammar: readonly unknown[] = extractCliGrammar(),
): readonly RecoveryShapeFinding[] {
  const findings: RecoveryShapeFinding[] = [];
  for (const registration of registrations) {
    for (const step of registration.recoveries) {
      const details = stepDetails(registration, step);
      const context = contextKey(step.producingContext);
      const argv = resolve.argv(registration.code, details);
      if (argv === undefined || argv.length === 0) {
        if (resolve.action(registration.code, details) !== undefined) continue;
        findings.push({
          code: registration.code,
          context,
          detail: "publishes neither executable argv nor a typed action (prose-only recovery)",
          correction:
            `${registration.code}@${context}: register a recovery step whose intent maps to argv or a typed action in ` +
            `packages/commands/src/refusal-recovery.ts. Prose is not a recovery.`,
        });
        continue;
      }
      for (const command of argv) {
        // Only the programs the repair seam actually publishes (the CLI, git
        // for branch/worktree-remove repairs, and two file-mode/ copy steps)
        // are validated; anything else is a program nobody proved safe.
        const PUBLISHED_PROGRAMS = new Set(["mstar", "git", "chmod", "cp"]);
        if (!PUBLISHED_PROGRAMS.has(command[0] ?? "")) {
          findings.push({
            code: registration.code,
            context,
            detail: `invalid argv ${command.join(" ")}: unsupported program ${JSON.stringify(command[0])}`,
            correction: `${registration.code}@${context}: publish a repair through mstar or git, not ${JSON.stringify(command[0])}.`,
          });
          continue;
        }
        if (command[0] !== "mstar") continue;
        const failure = argvFailure(command, grammar as never);
        if (failure === undefined) continue;
        findings.push({
          code: registration.code,
          context,
          detail: `invalid argv ${command.join(" ")}: ${failure}`,
          correction:
            `${registration.code}@${context}: publish a command the live CLI grammar accepts; ` +
            `run \`mstar --help\` for the supported shape.`,
        });
      }
    }
  }
  return findings;
}

/** Every elevated record, in id order, so findings are stable across runs. */
export function elevatedRecords(
  records: Readonly<Record<string, GateRecord>> = GATE_RECORDS,
): readonly Extract<GateRecord, { risk: "destructive-or-privileged" }>[] {
  return Object.values(records)
    .filter((record): record is Extract<GateRecord, { risk: "destructive-or-privileged" }> =>
      record.risk === "destructive-or-privileged")
    .sort((left, right) => left.id.localeCompare(right.id));
}

/** Codes the live recovery registry registers. Derived, never pinned. */
export function registeredRecoveryCodes(
  registrations: readonly { code: string }[] = REFUSAL_RECOVERIES,
): ReadonlySet<string> {
  return new Set(registrations.map((registration) => registration.code));
}

/**
 * The problems with one elevated record, in declaration order. `readFile` and
 * `exists` are injected so the test can prove a missing file and a missing test
 * name without touching the tree.
 */
export function gateFindings(
  record: Extract<GateRecord, { risk: "destructive-or-privileged" }>,
  registered: ReadonlySet<string>,
  io: Readonly<{ exists: (path: string) => boolean; read: (path: string) => string }> = {
    exists: existsSync,
    read: (path) => readFileSync(path, "utf8"),
  },
): readonly GateFinding[] {
  const findings: GateFinding[] = [];
  const { registrationId } = record.recovery;
  if (!registered.has(registrationId)) {
    findings.push({
      commandId: record.id,
      field: "recovery.registrationId",
      found: registrationId,
      correction:
        `${record.id}: the gate names recovery "${registrationId}", which the live refusal-recovery registry does not ` +
        `register. Register that code in .mstar/plans/${RECOVERY_PLAN}.md's covered surface (its state policy and ` +
        `recovery intent) so the gate's repair text and matrix row exist, or point the gate at a code that is ` +
        `already registered. This checker invents no fallback.`,
    });
  }

  const selectorParts = record.testSelector.split("::");
  const [file, testName] = selectorParts;
  if (file === undefined || testName === undefined || selectorParts.length !== 2 || file.trim() === "" || testName.trim() === "") {
    findings.push({
      commandId: record.id,
      field: "testSelector",
      found: record.testSelector,
      correction: `${record.id}: testSelector must be "<test-file>::<test name>"; received ${JSON.stringify(record.testSelector)}.`,
    });
    return findings;
  }
  if (!io.exists(file)) {
    findings.push({
      commandId: record.id,
      field: "testSelector",
      found: record.testSelector,
      correction: `${record.id}: the gate's proof file ${file} does not exist. Name a test file that is committed, or move the proof beside the code it covers.`,
    });
    return findings;
  }
  const source = io.read(file);
  if (!declaredTestNames(source).has(testName)) {
    findings.push({
      commandId: record.id,
      field: "testSelector",
      found: record.testSelector,
      correction: `${record.id}: ${file} declares no test named ${JSON.stringify(testName)}. Rename the selector to the test that actually proves this gate.`,
    });
    return findings;
  }
  // The declared test must prove THIS gate: its bounded body carries the
  // recovery code (or a constant/fixture identifier declaring it).
  const body = declaredTestBody(source, testName) ?? "";
  if (!testBodyAssertsCode(source, body, registrationId)) {
    findings.push({
      commandId: record.id,
      field: "testSelector",
      found: record.testSelector,
      correction:
        `${record.id}: the selected test ${JSON.stringify(testName)} in ${file} does not assert the gate's recovery code ` +
        `"${registrationId}". Point testSelector at the refusal test that asserts that code.`,
    });
  }
  return findings;
}

const TEST_DECLARATION = /^(?:test|it)\s*\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`)\s*,/;

/**
 * The bounded body of one anchored test declaration: from its line to the next
 * declaration line (or EOF). Bound to the declaration, so a code literal that
 * appears in another test of the same file never satisfies this gate.
 */
export function declaredTestBody(source: string, name: string): string | undefined {
  const lines = source.split("\n");
  let inBlockComment = false;
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trimStart();
    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) inBlockComment = true;
      continue;
    }
    if (trimmed.startsWith("//")) continue;
    const match = TEST_DECLARATION.exec(trimmed);
    if (match === null) continue;
    if (start !== -1) return lines.slice(start, i).join("\n");
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    if (raw.replace(/\\(.)/g, "$1") === name) start = i;
  }
  return start === -1 ? undefined : lines.slice(start).join("\n");
}

/**
 * Does the bounded test body assert this gate's recovery code? The body must
 * carry the code literal, or a constant/fixture identifier the same source
 * declares with that literal.
 */
export function testBodyAssertsCode(source: string, body: string, code: string): boolean {
  const quoted = [`"${code}"`, `'${code}'`, `\`${code}\``];
  if (quoted.some((literal) => body.includes(literal))) return true;
  for (const literal of quoted) {
    const declaration = new RegExp(`(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*(?::[^=]+)?=\\s*${literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g");
    for (const match of source.matchAll(declaration)) {
      const identifier = match[1]!;
      if (new RegExp(`\\b${identifier.replace(/\$/g, "\\$")}\\b`).test(body)) return true;
    }
  }
  return false;
}

/**
 * The test names a source file declares as real test declarations.
 *
 * Anchored to a statement at the start of a line: `test("<name>", ...)` or
 * `it("<name>", ...)`. A name mentioned in a comment, wrapped by `test.skip` /
 * `test.todo` / `it.skip` / `it.todo`, or appearing only as the prefix of a
 * longer test name is NOT a declaration.
 */
export function declaredTestNames(source: string): ReadonlySet<string> {
  const names = new Set<string>();
  let inBlockComment = false;
  for (const line of source.split("\n")) {
    const trimmed = line.trimStart();
    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) inBlockComment = true;
      continue;
    }
    if (trimmed.startsWith("//")) continue;
    const match = TEST_DECLARATION.exec(trimmed);
    if (match === null) continue;
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    names.add(raw.replace(/\\(.)/g, "$1"));
  }
  return names;
}

/** Every problem across the registry, in command-id order. */
export function checkGateRegistry(
  records: Readonly<Record<string, GateRecord>> = GATE_RECORDS,
  registered: ReadonlySet<string> = registeredRecoveryCodes(),
): readonly GateFinding[] {
  return elevatedRecords(records).flatMap((record) => gateFindings(record, registered));
}

/** The failure text one finding prints; keeps the CI log one line per problem. */
export function describeFinding(finding: GateFinding): string {
  return `lint:gate-registry: ${finding.commandId} [${finding.field}] ${finding.found}`;
}

/**
 * The distinct recovery codes the elevated gates name that the live registry does
 * not register, each with the commands that name it. This is the recovery plan's
 * to-do list: one entry per registration to add, never one per command.
 * `--missing` prints it so the two plans share one derived inventory.
 */
export function missingRegistrations(
  records: Readonly<Record<string, GateRecord>> = GATE_RECORDS,
  registered: ReadonlySet<string> = registeredRecoveryCodes(),
): readonly Readonly<{ registrationId: string; commandIds: readonly string[] }>[] {
  const byCode = new Map<string, string[]>();
  for (const record of elevatedRecords(records)) {
    if (registered.has(record.recovery.registrationId)) continue;
    byCode.set(record.recovery.registrationId, [...(byCode.get(record.recovery.registrationId) ?? []), record.id]);
  }
  return [...byCode.entries()]
    .map(([registrationId, commandIds]) => ({ registrationId, commandIds }))
    .sort((left, right) => left.registrationId.localeCompare(right.registrationId));
}

function main(): number {
  if (process.argv.includes("--missing")) {
    const missing = missingRegistrations();
    console.log(JSON.stringify({ registered: [...registeredRecoveryCodes()].sort(), missing }, null, 2));
    return missing.length === 0 ? 0 : 1;
  }
  // The recovery registry is the join's authority, so its own contract runs first:
  // a malformed registration is the recovery plan's defect, reported here rather
  // than silently weakening every gate that names it.
  const registryProblems = validateRefusalRecoveryRegistry();
  if (registryProblems.length > 0) {
    for (const problem of registryProblems) {
      console.error(`lint:gate-registry: refusal recovery registry ${problem}`);
      console.error(`  fix:   correct that registration in .mstar/plans/${RECOVERY_PLAN}.md's registry; every elevated gate that names it depends on it.`);
    }
    console.error(`lint:gate-registry: ${registryProblems.length} problem(s) in the refusal recovery registry`);
    return 1;
  }
  // A repair that is prose, or argv the CLI rejects, is a defect in the recovery
  // registry itself; it is reported before the join so a green join cannot hide it.
  const shape = recoveryShapeFindings();
  for (const finding of shape) {
    console.error(`lint:gate-registry: ${finding.code} [${finding.context}] recovery shape`);
    console.error(`  found: ${finding.detail}`);
    console.error(`  fix:   ${finding.correction}`);
  }
  const findings = checkGateRegistry();
  if (findings.length === 0 && shape.length === 0) {
    console.log(`lint:gate-registry: OK - ${elevatedRecords().length} elevated gates joined to ${registeredRecoveryCodes().size} registered recoveries`);
    return 0;
  }
  for (const finding of findings) {
    console.error(describeFinding(finding));
    console.error(`  found: ${finding.found}`);
    console.error(`  fix:   ${finding.correction}`);
  }
  if (findings.length > 0) {
    console.error(`lint:gate-registry: ${findings.length} problem(s) across ${new Set(findings.map((one) => one.commandId)).size} gate(s)`);
  }
  if (shape.length > 0) {
    console.error(`lint:gate-registry: ${shape.length} malformed recovery step(s) across ${new Set(shape.map((one) => one.code)).size} registration(s)`);
  }
  return 1;
}

if (import.meta.main) process.exit(main());
