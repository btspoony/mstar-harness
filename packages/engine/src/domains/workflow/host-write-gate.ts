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
import { resolveRepoEnforcement } from "./status.js";

export const STORE_DIRECT_WRITE_CODE = "store.direct-write-refused";
export const STORE_AUTHORITY_UNAVAILABLE_CODE = "store.authority-unavailable";
export const EXECUTION_DIRECT_WRITE_CODE = "execution.direct-write-refused";
export const PRE_ACTIVATION_CODES: readonly string[] = ["store.not-initialized", "store.not-active"];

export type ExecutionWriteRoute =
  | Readonly<{ kind: "active" }>
  | Readonly<{ kind: "pre-activation" }>
  | Readonly<{ kind: "unavailable"; code: string; message: string }>;

export type HostWriteGateDependencies = Readonly<{
  resolveExecutionWriteRoute(harnessDir: string): Promise<ExecutionWriteRoute>;
}>;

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
    `mstar store init|upgrade|migrate, workflow/plan state through the public mstar verbs`
  );
}

function executionDirectWriteMessage(targetPath: string): string {
  return (
    `${targetPath} is retired as a persistence route while the control harness's execution authority is ACTIVE \u2014 ` +
    `the root status and the workflow snapshots live in the execution store ({HARNESS_DIR}/store.db, owned by ` +
    `the runtime). Nothing was written: use the execution DB route (the coordination verbs), not a file writer. ` +
    `This write is refused`
  );
}

function authorityUnavailableMessage(route: { code: string; message: string }): string {
  return (
    `the harness's execution authority could not be read ([${route.code}] ${route.message}) \u2014 the ` +
    `coordination-document write is refused rather than applied against an unreadable authority; no ` +
    `older-runtime or JSON fallback exists`
  );
}

function codeOf(error: unknown): string {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : "";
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
  deps: HostWriteGateDependencies,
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

    const storeTarget = isStoreAuthorityTarget(requested)
      ? requested
      : isStoreAuthorityTarget(landed)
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

    for (const doc of documents) {
      let route: ExecutionWriteRoute;
      try {
        route = await deps.resolveExecutionWriteRoute(doc.harnessDir);
      } catch (error) {
        const code = codeOf(error) || "store.authority-unreadable";
        route = PRE_ACTIVATION_CODES.includes(code)
          ? { kind: "pre-activation" }
          : { kind: "unavailable", code, message: error instanceof Error ? error.message : String(error) };
      }
      if (route.kind === "active") {
        const message = executionDirectWriteMessage(requested);
        return block(EXECUTION_DIRECT_WRITE_CODE, message, [refusal(EXECUTION_DIRECT_WRITE_CODE, message)], logs);
      }
      if (route.kind === "unavailable") {
        const message = authorityUnavailableMessage(route);
        return block(STORE_AUTHORITY_UNAVAILABLE_CODE, message, [refusal(STORE_AUTHORITY_UNAVAILABLE_CODE, message)], logs);
      }
    }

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
