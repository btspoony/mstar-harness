import { existsSync, readFileSync } from "node:fs";
import { applyEnforcement, type ValidationResult } from "../../kernel/core.js";
import {
  harnessDocKindOfTarget,
  validateStatusWriteDoc,
  type HarnessDocKind,
} from "./gates.js";
import {
  caseFoldedDocKind,
  isStoreAuthorityTarget,
  landedPathOf,
  SymlinkResolutionError,
} from "./host-gate-paths.js";
import { resolveRepoEnforcement } from "./harness-status.js";

export const STORE_DIRECT_WRITE_CODE = "store.direct-write-refused";
export type HostWriteGateDependencies = Readonly<Record<string, never>>;

export type HostWriteGateTarget = Readonly<{
  path: string;
  content?: unknown;
}>;

export type HostWriteGateEdit = Readonly<{
  oldString?: unknown;
  newString?: unknown;
  replaceAll?: unknown;
}>;

export type HostWriteGateInput = Readonly<{
  tool: string;
  targets: readonly HostWriteGateTarget[];
  edit?: HostWriteGateEdit;
  harnessDir?: string;
}>;

export type HostWriteGateLog = Readonly<{ level: "warn" | "error"; message: string }>;

export type HostWriteGateDecision =
  | Readonly<{
      blocked: true;
      code: string;
      message: string;
      violations: readonly ValidationResult[];
      logs: readonly HostWriteGateLog[];
    }>
  | Readonly<{ blocked: false; logs: readonly HostWriteGateLog[] }>;

type GatedDocument = { harnessDir: string; kind: HarnessDocKind };

function refusal(code: string, message: string): ValidationResult {
  return { ok: false, severity: "high", code, message };
}

function classify(path: string): GatedDocument | null {
  return harnessDocKindOfTarget(path) ?? caseFoldedDocKind(path);
}

function storeDirectWriteMessage(targetPath: string): string {
  return (
    `${targetPath} is the execution/collaboration store database and is owned by the runtime \u2014 a direct ` +
    `hand write is refused (the schema and its WAL are managed in-process). Schema changes go through ` +
    `mstar store upgrade or mstar store backup`
  );
}

function provisionalEdit(current: string, edit: HostWriteGateEdit | undefined): string | undefined {
  if (edit === undefined) return undefined;
  const { oldString, newString, replaceAll } = edit;
  if (
    typeof oldString !== "string" ||
    oldString === "" ||
    typeof newString !== "string" ||
    (replaceAll !== undefined && typeof replaceAll !== "boolean")
  ) {
    return undefined;
  }
  const hits = current.split(oldString).length - 1;
  if (hits === 0 || (hits !== 1 && replaceAll !== true)) return undefined;
  return current.split(oldString).join(newString);
}

function block(
  code: string,
  message: string,
  violating: readonly ValidationResult[],
  logs: readonly HostWriteGateLog[],
): HostWriteGateDecision {
  return { blocked: true, code, message, violations: violating, logs };
}

/**
 * Decide one write/edit request. Never throws for a refused target: a block is
 * returned as data and the host maps it to its own refusal channel.
 */
export async function evaluateHostWriteGate(
  input: HostWriteGateInput,
  _deps?: HostWriteGateDependencies,
): Promise<HostWriteGateDecision> {
  const logs: HostWriteGateLog[] = [];
  if (input.tool !== "write" && input.tool !== "edit") return { blocked: false, logs };

  for (const target of input.targets) {
    const requested = target.path;
    let landed: string;
    try {
      landed = landedPathOf(requested);
    } catch (error) {
      if (error instanceof SymlinkResolutionError) {
        return block(
          error.code,
          error.message,
          [refusal(error.code, error.message)],
          logs,
        );
      }
      throw error;
    }

    const storeTarget = isStoreAuthorityTarget(requested, input.harnessDir)
      ? requested
      : isStoreAuthorityTarget(landed, input.harnessDir)
        ? landed
        : null;
    if (storeTarget !== null) {
      const message = storeDirectWriteMessage(storeTarget);
      return block(STORE_DIRECT_WRITE_CODE, message, [refusal(STORE_DIRECT_WRITE_CODE, message)], logs);
    }

    const requestedDoc = classify(requested);
    const landedDoc = landed === requested ? null : classify(landed);
    const documents: GatedDocument[] = [];
    for (const doc of [landedDoc, requestedDoc]) {
      if (doc === null) continue;
      if (documents.some((seen) => seen.harnessDir === doc.harnessDir && seen.kind === doc.kind)) continue;
      documents.push(doc);
    }
    if (documents.length === 0) continue;

    const validationTarget = requestedDoc ?? landedDoc;
    if (validationTarget === null) continue;

    let content: unknown = target.content;
    if (input.tool === "edit" && content === undefined) {
      try {
        if (existsSync(requested)) {
          const current = readFileSync(requested, "utf8");
          content = provisionalEdit(current, input.edit);
        }
      } catch (error) {
        logs.push({
          level: "warn",
          message: `Could not synthesize edit post-state for ${requested}; validating pre-edit disk state instead (${error instanceof Error ? error.message : String(error)}).`,
        });
        content = undefined;
      }
    }

    const violations = validateStatusWriteDoc(content, requested, validationTarget.kind);
    if (violations.length === 0) continue;
    const enforcement = resolveRepoEnforcement(validationTarget.harnessDir);
    const result = applyEnforcement({ ok: false, violations }, { hard: enforcement.hard });
    for (const violation of result.violations as readonly ValidationResult[]) {
      logs.push({
        level: enforcement.hard ? "error" : "warn",
        message: `[${violation.severity}] ${violation.code}: ${violation.message}${violation.fix ? ` (fix: ${violation.fix})` : ""}`,
      });
    }
    if (result.hardBlocked) {
      const first = result.violations[0]!;
      const message = result.violations
        .map((violation) => `[${violation.code}] ${violation.message}${violation.fix ? ` Recovery: ${violation.fix}` : ""}`)
        .join("\n");
      return block(first.code, message, result.violations, logs);
    }
  }

  return { blocked: false, logs };
}
