import type { GateResult, ValidationResult } from "./core.js";
import { redactSecrets, type SecretFinding } from "./redaction.js";

/** Max rows per list per call; `page.nextOffset` is the retrieval handle. see docs/specs/tooling/tool-admission.md */
export const AUDIT_VALIDATE_PAGE_SIZE = 25;

/** One audit secret finding mapped to a gate violation (mstar-audit Hard Rule 4: never reproduce secret values). */
function auditSecretsViolations(findings: readonly SecretFinding[], file: string): ValidationResult[] {
  return findings.map((finding) => ({
    ok: false,
    severity: "high" as const,
    code: "audit.secrets.found",
    message: `credential pattern "${finding.type}" found on line ${finding.line} in ${file} \u2014 review reports must never reproduce secret values (mstar-audit Hard Rule 4)`,
    fix: "redact the value; reference the file:line and credential type only",
  }));
}

/**
 * Validate a review report document: the credential scan (mstar-audit Hard
 * Rule 4) — a review report carries no plan Status block, so the scan is the
 * seam's whole contract. The findings summary (line + type only — secret
 * values are never reproduced) rides along for the validate command's
 * `secrets` output field; the gate path reads only `ok`/`violations`.
 */
export function validateAuditDoc(doc: string, path: string): GateResult & { findings: SecretFinding[] } {
  const redacted = redactSecrets(doc, path);
  const violations = auditSecretsViolations(redacted.findings, path);
  return { ok: violations.length === 0, violations, findings: redacted.findings };
}

export type AuditValidatePage = Readonly<{
  list: "violations" | "secrets" | null;
  offset: number;
  nextOffset: number | null;
}>;

export type AuditValidateResult = Readonly<{
  ok: boolean;
  violations: readonly ValidationResult[];
  secrets: readonly SecretFinding[];
  counts: Readonly<{ violations: number; secrets: number }>;
  page: AuditValidatePage;
}>;

/**
 * Bound one validation result to a page per list. Both lists page together
 * unless `list` names one; `page.nextOffset` is the retrieval handle.
 */
export function pageAuditValidate(
  result: GateResult & { findings: readonly SecretFinding[] },
  options: { list?: "violations" | "secrets"; offset?: number } = {},
): AuditValidateResult {
  const violations = result.violations;
  const secrets = result.findings;
  const offset = options.offset ?? 0;
  const pageOf = <T>(rows: readonly T[]): { rows: T[]; nextOffset: number | null } => {
    const end = offset + AUDIT_VALIDATE_PAGE_SIZE;
    return { rows: rows.slice(offset, end), nextOffset: end < rows.length ? end : null };
  };
  const requested = options.list ?? null;
  const violationsPage = requested === "secrets" ? { rows: [], nextOffset: null } : pageOf(violations);
  const secretsPage = requested === "violations" ? { rows: [], nextOffset: null } : pageOf(secrets);
  const nextOffset = requested === "violations"
    ? violationsPage.nextOffset
    : requested === "secrets"
      ? secretsPage.nextOffset
      : violationsPage.nextOffset ?? secretsPage.nextOffset;
  return {
    ok: result.ok,
    violations: violationsPage.rows,
    secrets: secretsPage.rows,
    counts: { violations: violations.length, secrets: secrets.length },
    page: { list: requested, offset, nextOffset },
  };
}
