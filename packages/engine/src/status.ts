/**
 * Engine status module — status.json schema validation, residual severity
 * normalization, residual lifecycle (open → archived), and the root-file
 * v2 writers.
 *
 * `findingsCleanupGate`
 * moved to `project.ts` (it operates on the issue-store findings authority) —
 * this module no longer imports `./project.js`, breaking the former
 * `status.ts ↔ project.ts` module cycle. Public names remain exported via
 * the package index (`index.ts`).
 *
 * Spec sources (each export cites the skill/reference section it enforces):
 * - status.json schema + required fields + root-only `residual_findings`:
 * `mstar-artifacts/references/status-and-residuals.md` § General constraints
 * + `mstar-project-governance/references/migration-source-shapes.md` § "v2 root
 * `status.json`" and § "`workflows/<id>/snapshot.json`" (the retired root and
 * row shapes this validator still recognizes) + § "Plan-key compatibility"
 * (read: accept `id` or `plan_id`; write: one canonical key, prefer `id`).
 * - Severity enum + legacy `"warning"` → `low`: § "Residual findings:
 * `severity` (SSOT, machine field)" — allowed values
 * `critical|high|medium|low|nit`; `warning` is legacy and read/rolled up as
 * `low`, not an allowed new severity (legacy read mapping →
 * `migration-source-shapes.md` § "Document validation and severity history").
 * `null`/`""` → `medium` (rollup normalization).
 * - Residual required fields + lifecycle + archive shape:
 * `migration-source-shapes.md` § "`projects/<id>/residuals.json` register"
 * (entry fields) + § "Document validation and severity history" (the nine
 * required fields) + § "In-place closure shape of migrated records"
 * (`lifecycle` close values plus the in-place close/empty-key rules that
 * replaced the retired `archived/residuals/<plan-id>.json` transport).
 * - v2 root + migration detection: v1-shaped documents — root `plans[]` OR
 * root `residual_findings` (v1-disguise hole) — fail
 * closed with `status.migration-required` even when `version: 2`
 * (`migration-source-shapes.md` § "v2 root `status.json`" is the retired v2
 * root shape).
 * - Findings rollups: the register-walking `techDebtRollup` is deleted
 * (plan QC fix wave FW-5 — the register authority is retired); the CLI
 * `mstar status tech-debt` computes from the issue store (`readIssueRollup`).
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { readJson, SEVERITY_ORDER, type GateResult, type Severity, type ValidationResult } from "./core.js";
import { resolveIterationDir } from "./path.js";
import { isNonEmptyString, isPlainObject } from "./coordination-write.js";
import { extractFrontmatterAndBody, parseDocumentFrontmatterEntries } from "./document-frontmatter.js";
import { parseEnforcementFlagFromFrontmatter, type EnforcementFlag } from "./dispatch.js";
import { ISSUE_DISPOSITIONS } from "./issue.js";
import { loadMstarc } from "./mstarc.js";
// Call-time-only cycle with workflow.ts (workflow.ts imports validatePlanRow
// from this module): neither module dereferences the other's bindings during
// module evaluation, so the ESM live-binding cycle is safe.
import {
  WORKFLOW_LIFECYCLE_TYPES,
  WORKFLOW_SNAPSHOT_FILE,
  WORKFLOW_TERMINAL_STATUSES,
  type WorkflowLifecycleType,
} from "./workflow.js";

/**
 * Loose shape of a parsed status.json document. All fields are `unknown`
 * because documents come from JSON at runtime; validators narrow them.
 */
export type StatusDoc = {
  version?: unknown;
  updated_at?: unknown;
  plans?: unknown;
  residual_findings?: unknown;
  metadata?: unknown;
  [key: string]: unknown;
};

/**
 * v2 root status document (`{HARNESS_DIR}/status.json`( — hard
 * cutover): `version`, `updated_at`, `workflows[]` only. The list holds
 * ACTIVE (non-terminal) lifecycles; terminal writers unregister AFTER the
 * snapshot write (removal-at-terminal).
 */
export type StatusV2Doc = {
  version: 2;
  updated_at: string;
  workflows: WorkflowEntry[];
};

/** One active lifecycle entry of the v2 root `workflows[]` list. */
export type WorkflowEntry = {
  id: string;
  type: WorkflowLifecycleType;
  started_at: string;
 /** Harness-relative snapshot dir (e.g. `workflows/<id>`), never absolute. */
  dir: string;
};

/** Residual entry as parsed from status.json (loose — validated by `validateResidual`). */
export type ResidualEntry = {
  id?: unknown;
  title?: unknown;
  severity?: unknown;
  source?: unknown;
  scope?: unknown;
  decision?: unknown;
  owner?: unknown;
  target?: unknown;
  tracking?: unknown;
  detail_doc?: unknown;
  lifecycle?: unknown;
  closed_at?: unknown;
  closure_note?: unknown;
  closure_evidence?: unknown;
  superseded_by?: unknown;
  [key: string]: unknown;
};

/** Plan row as parsed from status.json (loose — validated by `validatePlanRow`). */
export type PlanRow = {
  id?: unknown;
  plan_id?: unknown;
  title?: unknown;
  file?: unknown;
  status?: unknown;
  /** Opaque plan metadata; metadata.track_branches retains active L2 Assignment working branches. */
  metadata?: unknown;
  [key: string]: unknown;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Every plan id a `plans[]` row can be addressed by
 * (`mstar-project-governance/references/migration-source-shapes.md` § "Plan-key
 * compatibility": read accepts `id` or the legacy `plan_id`; write prefers
 * `id`). Both non-empty keys are reported, in canonical-first order: a row
 * whose two keys disagree is ambiguous (`status.plan-row.dual-id`), and an
 * ownership guard keyed on one of them would let the other escape protection.
 * Empty strings never count; a non-object or a row carrying neither key has
 * no address.
 */
export function rowPlanIds(row: unknown): string[] {
  if (!isPlainObject(row)) return [];
  const ids: string[] = [];
  for (const value of [row.id, row.plan_id]) {
    if (isNonEmptyString(value)) ids.push(value);
  }
  return [...new Set(ids)];
}

/** The canonical single plan id of a row — `id`, else legacy `plan_id`. */
export function rowPlanId(row: unknown): string | undefined {
  return rowPlanIds(row)[0];
}

const PLAN_STATUSES = ["Todo", "InProgress", "InReview", "Blocked", "Done"] as const;
const RESIDUAL_DECISIONS = ["defer", "accept", "risk-accepted"] as const;
/**
 * A historical residual register row's `lifecycle` IS an issue disposition
 * written in the register era, so it is the one issue vocabulary — read at call
 * time, never at module evaluation, because this module is reached from
 * `issue.ts`'s own import graph.
 */
function residualLifecycles(): readonly string[] {
  return ISSUE_DISPOSITIONS;
}

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

/**
 * Normalize a residual `severity` value for reading/rolling up
 * (status-and-residuals.md § "Residual findings: `severity` (SSOT, machine
 * field)"; the legacy read mapping is archived in
 * `mstar-project-governance/references/migration-source-shapes.md` § "Document
 * validation and severity history"): legacy `"warning"` → `"low"`;
 * `null`/`""` → `"medium"`; anything else passes
 * through unchanged (unknown values match no enum bucket, same as jq).
 */
export function normalizeSeverity(value: unknown): unknown {
  if (value === "warning") return "low";
  if (value === null || value === "") return "medium";
  return value;
}

// The literal lives in the acyclic leaf `persist-payload-schemas.ts` (same
 // reason as WORKFLOW_SNAPSHOT_PAYLOAD_SCHEMA: coordination.ts reads it at
 // module evaluation time). Re-exported to keep every existing import working.
export { STATUS_V2_PAYLOAD_SCHEMA } from "./persist-payload-schemas.js";

/**
 * jq semantics: an entry is open when `.lifecycle // "open"` equals `"open"`
 * (`mstar-project-governance/references/migration-source-shapes.md` § "In-place
 * closure shape of migrated records" — `open` maps omitted/`false`/`null` to
 * open; live items stay open until an authorized issue disposition).
 * The jq alternative operator `//` yields the default for `false` AND
 * `null` (not just null) — `lifecycle: false` therefore counts as open.
 * Exported for consumers that need the shared open semantics (e.g. the
 * iteration phase-gate entry check) instead of a local re-implementation.
 */
export function isOpenResidual(entry: Record<string, unknown>): boolean {
  const lifecycle = entry.lifecycle;
  const effective = lifecycle === false || lifecycle === null || lifecycle === undefined ? "open" : lifecycle;
  return effective === "open";
}

function validateNonEmptyString(
  violations: ValidationResult[],
  value: unknown,
  field: string,
  missingCode: string,
  invalidCode: string,
): void {
  if (value === undefined) {
    violations.push(violation("high", missingCode, `missing required field: ${field}`));
  } else if (typeof value !== "string" || value.trim() === "") {
    violations.push(violation("medium", invalidCode, `${field} must be a non-empty string`));
  }
}

/**
 * Validate one `plans[]` row. The retired row shape lives in
 * `mstar-project-governance/references/migration-source-shapes.md`
 * § "`workflows/<id>/snapshot.json`"; read accepts `id` or `plan_id` and write
 * keeps one canonical key (§ "Plan-key compatibility" in the same reference).
 * Required: `id` (or legacy `plan_id`), `title`, `file`, `status` (one of
 * Todo|InProgress|InReview|Blocked|Done); `metadata` optional but must be an
 * object when present.
 */
export function validatePlanRow(row: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(row)) {
    return { ok: false, violations: [violation("high", "status.plan-row.invalid", "plan row must be an object")] };
  }
  const { id, plan_id: planId, title, file, status, metadata } = row;

  if (id === undefined && planId === undefined) {
    violations.push(violation("high", "status.plan-row.missing-id", "missing required field: id (or legacy plan_id)"));
  } else {
 // Non-empty check applies to whichever key(s) are present — the absent-key
 // case is the missing-id violation above (legacy plan_id-only rows pass).
    if (id !== undefined) {
      validateNonEmptyString(violations, id, "id", "status.plan-row.missing-id", "status.plan-row.invalid-id");
    }
    if (planId !== undefined) {
      validateNonEmptyString(
        violations,
        planId,
        "plan_id",
        "status.plan-row.missing-plan-id",
        "status.plan-row.invalid-plan-id",
      );
    }
    if (id !== undefined && planId !== undefined && id !== planId) {
      violations.push(
        violation(
          "medium",
          "status.plan-row.dual-id",
          "row has both id and plan_id with different values \u2014 write one canonical key (prefer id)",
        ),
      );
    }
  }

  validateNonEmptyString(violations, title, "title", "status.plan-row.missing-title", "status.plan-row.invalid-title");
  validateNonEmptyString(violations, file, "file", "status.plan-row.missing-file", "status.plan-row.invalid-file");

  if (status === undefined) {
    violations.push(violation("high", "status.plan-row.missing-status", "missing required field: status"));
  } else if (typeof status !== "string" || !(PLAN_STATUSES as readonly string[]).includes(status)) {
    violations.push(
      violation(
        "medium",
        "status.plan-row.invalid-status",
        `status must be one of ${PLAN_STATUSES.join(" | ")} \u2014 got ${JSON.stringify(status)}`,
      ),
    );
  }

  if (metadata !== undefined && !isPlainObject(metadata)) {
    violations.push(violation("medium", "status.plan-row.invalid-metadata", "metadata must be an object"));
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Validate one residual entry: `mstar-project-governance/references/migration-source-shapes.md`
 * § "`projects/<id>/residuals.json` register" (entry fields) +
 * § "Document validation and severity history" (the nine required fields).
 * Required `id`, `title`, `severity`, `source`, `scope`, `decision`, `owner`,
 * `target`, `tracking`; `severity` from the enum (legacy `"warning"` is read
 * but forbidden on new entries — flagged with fix); `decision` from
 * defer|accept|risk-accepted; `lifecycle` optional from the close enum.
 */
export function validateResidual(entry: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(entry)) {
    return { ok: false, violations: [violation("high", "status.residual.invalid", "residual entry must be an object")] };
  }
  const { id, title, severity, source, scope, decision, owner, target, tracking, detail_doc, lifecycle, closed_at } = entry;

  validateNonEmptyString(violations, id, "id", "status.residual.missing-id", "status.residual.invalid-id");
  validateNonEmptyString(violations, title, "title", "status.residual.missing-title", "status.residual.invalid-title");
  validateNonEmptyString(violations, source, "source", "status.residual.missing-source", "status.residual.invalid-source");
  validateNonEmptyString(violations, scope, "scope", "status.residual.missing-scope", "status.residual.invalid-scope");
  validateNonEmptyString(violations, owner, "owner", "status.residual.missing-owner", "status.residual.invalid-owner");

  if (severity === undefined) {
    violations.push(violation("high", "status.residual.missing-severity", "missing required field: severity"));
  } else if (typeof severity !== "string" || (!(SEVERITY_ORDER as readonly string[]).includes(severity) && severity !== "warning")) {
    violations.push(
      violation(
        "medium",
        "status.residual.invalid-severity",
        `severity must be one of ${SEVERITY_ORDER.join(" | ")} \u2014 got ${JSON.stringify(severity)}`,
      ),
    );
  } else if (severity === "warning") {
    violations.push(
      violation(
        "low",
        "status.residual.legacy-warning",
        `severity "warning" is legacy \u2014 forbidden on new entries; read paths normalize it to "low"`,
        "use \"low\" (normalizeSeverity maps 'warning' \u2192 'low')",
      ),
    );
  }

  if (decision === undefined) {
    violations.push(violation("high", "status.residual.missing-decision", "missing required field: decision"));
  } else if (typeof decision !== "string" || !(RESIDUAL_DECISIONS as readonly string[]).includes(decision)) {
    violations.push(
      violation(
        "medium",
        "status.residual.invalid-decision",
        `decision must be one of ${RESIDUAL_DECISIONS.join(" | ")} \u2014 got ${JSON.stringify(decision)}`,
      ),
    );
  }

  if (target === undefined) {
    violations.push(violation("high", "status.residual.missing-target", "missing required field: target"));
  } else if (typeof target !== "string" && target !== null) {
    violations.push(violation("medium", "status.residual.invalid-target", "target must be a string or null"));
  }

  if (tracking === undefined) {
    violations.push(violation("high", "status.residual.missing-tracking", "missing required field: tracking"));
  } else if (typeof tracking !== "string" && tracking !== null) {
    violations.push(violation("medium", "status.residual.invalid-tracking", "tracking must be a string or null"));
  }

  if (detail_doc !== undefined && typeof detail_doc !== "string" && detail_doc !== null) {
    violations.push(violation("medium", "status.residual.invalid-detail-doc", "detail_doc must be a string or null"));
  }

 // closed_at format is enforced whenever the field is present, regardless of
 // lifecycle (`mstar-project-governance/references/migration-source-shapes.md`
 // § "In-place closure shape of migrated records" — the close protocol sets
 // `closed_at` (YYYY-MM-DD) + `closure_note`).
  if (closed_at !== undefined && (typeof closed_at !== "string" || !DATE_RE.test(closed_at))) {
    violations.push(violation("medium", "status.residual.invalid-closed-at", "closed_at must be YYYY-MM-DD"));
  }

  if (lifecycle !== undefined) {
    if (typeof lifecycle !== "string" || !residualLifecycles().includes(lifecycle)) {
      violations.push(
        violation(
          "medium",
          "status.residual.invalid-lifecycle",
          `lifecycle must be one of ${residualLifecycles().join(" | ")} \u2014 got ${JSON.stringify(lifecycle)}`,
        ),
      );
    } else if (lifecycle !== "open") {
 // Closed-lifecycle completeness
 // (`mstar-project-governance/references/migration-source-shapes.md`
 // § "In-place closure shape of migrated records": "Closed records add
 // `lifecycle`, `closed_at` (YYYY-MM-DD) and non-empty `closure_note`").
      if (closed_at === undefined) {
        violations.push(
          violation(
            "high",
            "status.residual.closed-missing-closed-at",
            `lifecycle "${lifecycle}" requires closed_at (YYYY-MM-DD)`,
            'set closed_at (e.g. "2026-08-08")',
          ),
        );
      }
      if (entry.closure_note === undefined) {
        violations.push(
          violation(
            "medium",
            "status.residual.closed-missing-closure-note",
            `lifecycle "${lifecycle}" requires closure_note (what changed; how verified)`,
            "add closure_note explaining the close",
          ),
        );
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

/**
 * True when `dir` is a harness-relative path: not absolute (POSIX `/`,
 * Windows `C:\`), and no `..` segment can escape the harness dir. The v2
 * root `workflows[].dir` is resolved against `{HARNESS_DIR}` by
 * `validateStatusV2` and the root writers, so traversal must fail closed.
 */
function isHarnessRelativePath(dir: string): boolean {
  if (dir.startsWith("/") || dir.startsWith("\\")) return false;
  if (/^[A-Za-z]:[\\/]/.test(dir)) return false;
  return !dir.split(/[\\/]+/).includes("..");
}

/**
 * Validate one v2 root `workflows[]` entry (): required `id`,
 * `type` (plan | iteration), `started_at`, `dir` — harness-relative, never
 * absolute and never containing `..`. The removal-at-terminal invariant
 * (snapshot exists and is non-terminal) is checked at document level by
 * `validateStatusV2` when a harness dir is known.
 */
export function validateWorkflowEntry(entry: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(entry)) {
    return {
      ok: false,
      violations: [violation("high", "status.workflow.invalid", "workflow entry must be an object")],
    };
  }

  validateNonEmptyString(violations, entry.id, "id", "status.workflow.missing-id", "status.workflow.invalid-id");

  if (entry.type === undefined) {
    violations.push(violation("high", "status.workflow.missing-type", "missing required field: type"));
  } else if (typeof entry.type !== "string" || !(WORKFLOW_LIFECYCLE_TYPES as readonly string[]).includes(entry.type)) {
    violations.push(
      violation(
        "medium",
        "status.workflow.invalid-type",
        `type must be one of ${WORKFLOW_LIFECYCLE_TYPES.join(" | ")} \u2014 got ${JSON.stringify(entry.type)}`,
      ),
    );
  }

  validateNonEmptyString(
    violations,
    entry.started_at,
    "started_at",
    "status.workflow.missing-started-at",
    "status.workflow.invalid-started-at",
  );

  if (entry.dir === undefined) {
    violations.push(violation("high", "status.workflow.missing-dir", "missing required field: dir"));
  } else if (typeof entry.dir !== "string" || entry.dir.trim() === "") {
    violations.push(violation("medium", "status.workflow.invalid-dir", "dir must be a non-empty string"));
  } else if (!isHarnessRelativePath(entry.dir)) {
    violations.push(
      violation(
        "medium",
        "status.workflow.invalid-dir",
        `dir must be a harness-relative path (no absolute paths, no ".." segments) \u2014 got ${JSON.stringify(entry.dir)}`,
      ),
    );
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Validate a v2 status.json document ( — hard cutover). Accepts a
 * parsed document or a file path (malformed JSON yields a
 * `status.invalid-json` violation, never a throw). v1 or unknown-version
 * inputs — including v1-shaped documents carrying a root `plans[]` — fail
 * closed with an explicit `status.migration-required` violation carrying the
 * supported fresh-store recovery; there is no v1 read path anymore (v1
 * `validateStatus` was deleted in the same task).
 *
 * Required: `version: 2`, `updated_at` (YYYY-MM-DD, same convention as the
 * v1 root), `workflows[]` of active entries (each validated by
 * `validateWorkflowEntry`, duplicate ids rejected).
 *
 * Removal-at-terminal invariant: when a harness dir is known (path input, or
 * `opts.harnessDir` for doc input), every listed entry's snapshot at
 * `{HARNESS_DIR}/<dir>/snapshot.json` must exist and be non-terminal — the
 * root holds active lifecycles only, and terminal writers unregister AFTER
 * the snapshot write. The snapshot must also PHYSICALLY live under the
 * harness: a symlinked `workflows/<id>/` (or snapshot file) resolving
 * outside the harness dir is rejected fail-closed . Doc
 * input without a harness dir is structure-only.
 */
export function validateStatusV2(
  docOrPath: StatusV2Doc | string,
  opts: { harnessDir?: string } = {},
): GateResult {
  let doc: unknown;
  let harnessDir: string | undefined = opts.harnessDir;
  if (typeof docOrPath === "string") {
    try {
      doc = readJson(docOrPath);
      harnessDir = dirname(resolve(docOrPath));
    } catch (error) {
      return {
        ok: false,
        violations: [violation("high", "status.invalid-json", (error as Error).message)],
      };
    }
  } else {
    doc = docOrPath;
  }

  if (!isPlainObject(doc)) {
    return { ok: false, violations: [violation("high", "status.invalid-doc", "status document must be an object")] };
  }
  const harnessArg = harnessDir === undefined ? "<control-root>" : `'${harnessDir.replace(/'/g, "'\\''")}'`;
  const discardLegacy = `mstar store init --discard-legacy --harness ${harnessArg}`;
  const registerLadder =
    `the reviewed register migration (\`mstar store migrate --harness ${harnessArg} --out <path>\`, ` +
    `then \`mstar store migrate --harness ${harnessArg} --apply --manifest <path>\`, ` +
    `then \`mstar store activate --harness ${harnessArg} --manifest <path> --operator <name>\`), `;


 // Hard cutover (): a root file with `version !== 2` is the
 // migration-detection input — fail closed, never a silent pass or a dual
 // read. v1-shaped documents (root `plans[]`) are rejected the same way
 // even when the version field is missing or already says 2.
  if (doc.version !== 2) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "status.migration-required",
          `status.json schema version 2 required \u2014 got ${JSON.stringify(doc.version)} (v1 or unknown version); retire execution-only history directly with \`${discardLegacy}\` (it publishes a fresh collaboration lane); inputs that also hold a project register or an iterations README are collaboration-bearing and need the reviewed register migration first: ` + registerLadder + `, then \`${discardLegacy}\``,
          `run ` + registerLadder + `then \`${discardLegacy}\` when a project register or an iterations README is present; execution-only history is retired directly by \`${discardLegacy}\` and needs no migration`,
        ),
      ],
    };
  }
  if (Array.isArray(doc.plans)) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "status.migration-required",
          `v1-shaped status.json (root plans[]) is not a v2 document \u2014 retire execution-only history directly with \`${discardLegacy}\` (it publishes a fresh collaboration lane); inputs that also hold a project register or an iterations README are collaboration-bearing and need the reviewed register migration first: ` + registerLadder + `, then \`${discardLegacy}\``,
          `run ` + registerLadder + `then \`${discardLegacy}\` when a project register or an iterations README is present; execution-only history is retired directly by \`${discardLegacy}\` and needs no migration`,
        ),
      ],
    };
  }
 // the v1-disguise check covers `plans[]` AND the other v1
 // root surface — `residual_findings` (keyed by plan id, arrays of
 // entries). A `version: 2` doc carrying it is stale v1 data masquerading
 // as migrated (the v2 root holds `workflows[]` only); presence of the key
 // at all — even `{}` — is v1-shaped (v1 init template), so fail closed.
  if (doc.residual_findings !== undefined) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "status.migration-required",
          `v1-shaped status.json (root residual_findings) is not a v2 document \u2014 retire execution-only history directly with \`${discardLegacy}\` (it publishes a fresh collaboration lane); inputs that also hold a project register or an iterations README are collaboration-bearing and need the reviewed register migration first: ` + registerLadder + `, then \`${discardLegacy}\``,
          `run ` + registerLadder + `then \`${discardLegacy}\` when a project register or an iterations README is present; execution-only history is retired directly by \`${discardLegacy}\` and needs no migration`,
        ),
      ],
    };
  }

  const violations: ValidationResult[] = [];

  if (doc.updated_at === undefined) {
    violations.push(violation("high", "status.missing-updated-at", "missing required field: updated_at"));
  } else if (typeof doc.updated_at !== "string" || !DATE_RE.test(doc.updated_at)) {
    violations.push(violation("medium", "status.invalid-updated-at", "updated_at must be YYYY-MM-DD"));
  }

  if (doc.workflows === undefined) {
    violations.push(violation("high", "status.missing-workflows", "missing required field: workflows"));
  } else if (!Array.isArray(doc.workflows)) {
    violations.push(violation("high", "status.invalid-workflows", "workflows must be an array"));
  } else {
    const seen = new Set<string>();
    for (const entry of doc.workflows) {
      violations.push(...validateWorkflowEntry(entry).violations);
      if (isPlainObject(entry) && typeof entry.id === "string") {
        if (seen.has(entry.id)) {
          violations.push(
            violation("medium", "status.workflow.duplicate-id", `duplicate workflow id in workflows[]: ${JSON.stringify(entry.id)}`),
          );
        }
        seen.add(entry.id);
      }
    }
  }

 // Removal-at-terminal invariant (): the list holds active
 // lifecycles only — no listed id may resolve to a terminal or missing
 // snapshot. Skipped when no harness dir is known (structure-only input).
  if (harnessDir !== undefined && Array.isArray(doc.workflows)) {
 // Symlink hardening — the invariant must
 // read a snapshot that PHYSICALLY lives under the harness. The lexical
 // path is harness-relative, but a symlinked `workflows/<id>/` (or
 // snapshot file) can point outside; `realpathSync` resolves the chain
 // and the resolved path must stay under the resolved harness root.
 // Resolving the harness root once also normalizes the comparison when
 // the harness dir itself is reached through a symlink (e.g. /tmp).
    let realHarnessDir: string | null = null;
    try {
      realHarnessDir = realpathSync(harnessDir);
    } catch {
 // Harness dir missing — every snapshot check below reports missing;
 // the physical-location check is moot.
    }
    for (const entry of doc.workflows) {
      if (!isPlainObject(entry) || typeof entry.dir !== "string") continue;
      const relSnapshot = join(entry.dir, WORKFLOW_SNAPSHOT_FILE);
      const snapshotPath = join(harnessDir, relSnapshot);
      const label = typeof entry.id === "string" ? entry.id : relSnapshot;
 // realpathSync doubles as the existence probe (a missing file or a
 // dangling symlink throws) and the physical-location probe.
      let physical: string;
      try {
        physical = realpathSync(snapshotPath);
      } catch {
        violations.push(
          violation(
            "high",
            "status.workflow.snapshot-missing",
            `workflows[] lists ${JSON.stringify(label)} but its snapshot does not exist at ${JSON.stringify(relSnapshot)} \u2014 the root holds active lifecycles only; unregister the id when its snapshot is removed`,
          ),
        );
        continue;
      }
      if (realHarnessDir !== null && physical !== realHarnessDir && !physical.startsWith(`${realHarnessDir}${sep}`)) {
        violations.push(
          violation(
            "high",
            "status.workflow.snapshot-outside-harness",
            `workflows[] lists ${JSON.stringify(label)} but its snapshot resolves outside the harness dir (${JSON.stringify(physical)}) \u2014 symlinked snapshot paths are rejected; the snapshot must physically live under ${JSON.stringify(harnessDir)}`,
          ),
        );
        continue;
      }
      let snapshot: Record<string, unknown>;
      try {
        snapshot = readJson(snapshotPath);
      } catch (error) {
        violations.push(
          violation(
            "high",
            "status.workflow.snapshot-invalid",
            `snapshot at ${JSON.stringify(relSnapshot)} is not valid JSON: ${(error as Error).message}`,
          ),
        );
        continue;
      }
      if (typeof snapshot.status === "string" && (WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(snapshot.status)) {
        violations.push(
          violation(
            "high",
            "status.workflow.terminal-listed",
            `workflows[] lists ${JSON.stringify(label)} whose snapshot status is terminal (${snapshot.status}) \u2014 removal-at-terminal: terminal writers unregister AFTER the snapshot write`,
          ),
        );
      }
 // the root entry denormalizes `type`/`started_at` from
 // the snapshot — cross-check them when the harness dir is known so a
 // stale root copy cannot drift silently from its snapshot.
      if (typeof entry.type === "string" && typeof snapshot.type === "string" && entry.type !== snapshot.type) {
        violations.push(
          violation(
            "medium",
            "status.workflow.mismatched-type",
            `workflows[] entry ${JSON.stringify(label)} type ${JSON.stringify(entry.type)} does not match its snapshot type ${JSON.stringify(snapshot.type)} \u2014 the root entry mirrors the snapshot; align them`,
          ),
        );
      }
      if (typeof entry.started_at === "string" && typeof snapshot.started_at === "string" && entry.started_at !== snapshot.started_at) {
        violations.push(
          violation(
            "medium",
            "status.workflow.mismatched-started-at",
            `workflows[] entry ${JSON.stringify(label)} started_at ${JSON.stringify(entry.started_at)} does not match its snapshot started_at ${JSON.stringify(snapshot.started_at)} \u2014 workflow ${JSON.stringify(label)} collided with another writer (e.g. a concurrent/re-run \`mstar workflow register\` with the same workflow id rewrote the snapshot); the root entry mirrors the snapshot \u2014 align them or remove the colliding workflow`,
          ),
        );
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Relocated v2 root validator ( — hard cutover, no dual path):
 * the v1 `validateStatus` implementation was deleted in the same task that
 * introduced the v2 surface; the public export name survives so external
 * consumers (CLI, host hooks) keep compiling and now reject v1 input.
 */
export const validateStatus = validateStatusV2;

/**
 * Resolve the repo-level hard-enforcement flag from the iteration compass
 * (roadmap §8.5 C4/D2): `{ITERATION_DIR}/<id>/delivery-compass.md` files are
 * scanned; only compasses still steering the repo count — frontmatter
 * `status: active` or `status: locked` — and the FIRST such compass whose
 * frontmatter declares `enforcement: hard` hardens the gate in this repo.
 * A COMPLETED (or status-less/archived) iteration's compass NEVER hardens:
 * D2 rollback = unset the flag in the ACTIVE compass, and that must work
 * while older completed compasses still declare hard. * A counting compass declaring a non-hard value, or no compass at all,
 * leaves the flag unset (`source: none`) — hard gates are never the default
 * and the flag is inert when the engine is absent. Frontmatter is
 * `---`-fenced; hard declarations in the compass BODY do not count (the
 * frontmatter is the schema surface — see iteration.compassSchema).
 */
export function resolveCompassEnforcement(harnessDir: string): EnforcementFlag {
  const iterationsDir = resolveIterationDir(harnessDir);
  if (!existsSync(iterationsDir)) return { hard: false, source: "none" };
  let entries;
  try {
    entries = readdirSync(iterationsDir, { withFileTypes: true });
  } catch {
    return { hard: false, source: "none" };
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const compassPath = join(iterationsDir, entry.name, "delivery-compass.md");
    if (!existsSync(compassPath)) continue;
    let content: string;
    try {
      content = readFileSync(compassPath, "utf8");
    } catch {
      continue;
    }
    // Front matter only, read by the shared parser: the fence boundary comes
    // from the one extractor and both declarations from the one reader, so a
    // YAML comment or a quoted value never hides them.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const extraction = extractFrontmatterAndBody(content);
    if (!extraction.fenced) continue;
    let status: unknown;
    try {
      status = parseDocumentFrontmatterEntries(extraction.frontmatter, compassPath, "flat").get("status")?.value;
    } catch {
      // A front matter line outside the accepted subset steers nothing
      // (fail-soft: the compass is unreadable, not silently non-hard).
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      continue;
    }
    // Sticky-hard guard : only `status: active` /
    // `status: locked` compasses count toward hardening. Completed and
    // status-less compasses are skipped — fail-soft (an archive must never
    // keep the repo hardened).
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    if (status !== "active" && status !== "locked") continue;
    const flag = parseEnforcementFlagFromFrontmatter(extraction.frontmatter, "flat");
    if (flag.hard) return flag;
  }
  return { hard: false, source: "none" };
}

/**
 * Resolve the repo-declared hard-enforcement flag from `.mstarc`
 * `[config] enforcement` (plan-conventions § `.mstarc` 格式): the nearest
 * config at the harness dir or its parent (the repo root) wins —
 * `hard` → hard, `soft` → soft, absent/invalid value → `none`. Same
 * discovery scope as the sub-directory keys; a config above the repo
 * root is never adopted.
 */
export function resolveMstarcEnforcement(harnessDir: string): EnforcementFlag {
  const dir = resolve(harnessDir);
  const rc = loadMstarc(dir, dirname(dir));
  const value = rc?.config.enforcement;
  if (value === "hard") return { hard: true, source: "mstarc" };
  if (value === "soft") return { hard: false, source: "mstarc" };
  return { hard: false, source: "none" };
}

/**
 * Repo-level hard-enforcement flag: `.mstarc` `[config] enforcement` wins,
 * else the iteration compass frontmatter (`resolveCompassEnforcement`),
 * else warn-only. Hosts compose this BELOW their explicit Config override
 * and the per-dispatch Assignment flag (precedence: Config > Assignment
 * flag > repo `.mstarc` > compass > warn-only) — `.mstarc` `soft` is a
 * local rollback against a hard compass, `.mstarc` `hard` hardens
 * flag-less dispatches and gates.
 */
export function resolveRepoEnforcement(harnessDir: string): EnforcementFlag {
  const rc = resolveMstarcEnforcement(harnessDir);
  if (rc.source !== "none") return rc;
  return resolveCompassEnforcement(harnessDir);
}
