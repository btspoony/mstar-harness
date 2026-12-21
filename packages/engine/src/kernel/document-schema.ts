import { classifyReviewOrAuditRound, isReadOnlyAssignmentRole, WORKFLOW_DELIVERY_KINDS } from "./contracts.js";
import type { GateResult, ValidationResult } from "./core.js";
import {
  DocumentFrontmatterError,
  extractFrontmatterAndBody,
  parseDocumentFrontmatterEntries,
  type FrontmatterAndBody,
  type FrontmatterEntry,
} from "./document-frontmatter.js";

export type DocumentKind = "plan" | "assignment" | "sdd-brief" | "pm-acceptance";

export type DocumentFieldType = "string" | "integer" | "list" | "iso-datetime" | "iso-date";

/** One schema field row. */
export type DocumentField = {
  name: string;
  type?: DocumentFieldType;
  enum?: readonly string[];
  requiredWhen?: (values: Record<string, unknown>) => boolean;
};

export type DocumentSchema = {
  kind: DocumentKind;
  required: readonly DocumentField[];
  optional: readonly DocumentField[];
};

const VERIFICATION_SURFACES = ["visual", "behavioral", "none"] as const;
const VERIFICATION_CADENCES = ["final", "sync-checkpoint", "async-sidecar", "external-e2e"] as const;

/** see docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md - A plan declaring visual or behavioral
 * surface owes the owner's confirmation; only a visual deliverable owes the confirmed prototype baseline. */
function isVisualOrBehavioralPlan(values: Record<string, unknown>): boolean {
  return values.verification_surface === "visual" || values.verification_surface === "behavioral";
}

/** see skills/mstar-phase-gates/references/verification.md - A visual deliverable owes a confirmed prototype
 * baseline; a behavioral plan needs none unless it explicitly declares one. */
function isVisualPlan(values: Record<string, unknown>): boolean {
  return values.verification_surface === "visual";
}

function planSchema(): DocumentSchema {
  return {
    kind: "plan",
    required: [
      { name: "plan_id" },
      { name: "execution", enum: ["sdd", "inline"] },
      { name: "working_branch" },
      { name: "main_worktree_branch" },
      { name: "delivery_kind", enum: WORKFLOW_DELIVERY_KINDS },
      { name: "verification_surface", enum: VERIFICATION_SURFACES },
      { name: "verification_cadence", enum: VERIFICATION_CADENCES },
      {
        name: "verification_confirmation",
        enum: ["owner-confirmed"],
        requiredWhen: isVisualOrBehavioralPlan,
      },
      // see skills/mstar-phase-gates/references/verification.md - the confirmed prototype revision is the visual
      // acceptance baseline; a screenshot criteria set also owes it in `planQualityBar`, because a plan may declare
      // no visual surface and still judge a capture. A revision declared under any surface owes its confirmation.
      { name: "prototype_revision", type: "string", requiredWhen: isVisualPlan },
      {
        name: "prototype_confirmation",
        enum: ["owner-confirmed"],
        requiredWhen: (values) =>
          isVisualPlan(values) ||
          (typeof values.prototype_revision === "string" && values.prototype_revision.trim() !== ""),
      },
      { name: "status", enum: ["Todo", "InProgress", "InReview", "Done", "Blocked"] },
      // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - the plan's
      // own contract revision, the revision the owner confirmed, and that confirmation.
      // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A revision id is TEXT: an
      // unquoted numeric-looking id would decode as a number and could collapse with another id.
      { name: "goal_contract_revision", type: "string" },
      { name: "goal_contract_confirmed_revision", type: "string" },
      { name: "goal_contract_confirmation", enum: ["owner-confirmed"] },
      { name: "goal_contract_confirmed_at", type: "iso-date" },
    ],
    optional: [{ name: "title" }, { name: "completion_policy" }],
  };
}

function isReviewOrAuditRound(values: Record<string, unknown>): boolean {
  return classifyReviewOrAuditRound(
    typeof values.execute_as === "string" ? values.execute_as : "",
    typeof values.task_category === "string" ? values.task_category : "",
  ).roundBounded;
}

const ROUND_TEXT_FIELDS: Record<string, true> = { task_budget: true, budget: true, return_shape: true };
const SCALAR_NONE_LIST_FIELDS: Record<string, true> = { review_risks: true, review_handoffs: true };

const ASSIGNMENT_SCHEMA: DocumentSchema = {
  kind: "assignment",
  required: [
    { name: "execute_as" },
    { name: "task_category" },
    { name: "budget", requiredWhen: isReviewOrAuditRound },
    { name: "return_shape", requiredWhen: isReviewOrAuditRound },
    { name: "task_budget", requiredWhen: (values) => !isReviewOrAuditRound(values) },
  ],
  optional: [
    { name: "delegation" },
    { name: "delegation_reasons", type: "list" },
    { name: "delegation_reason" },
    { name: "delegation_isolated" },
    { name: "delegation_unit" },
    { name: "review_risks", type: "list" },
    { name: "review_handoffs", type: "list" },
    { name: "execution_mode" },
    { name: "sdd_dir" },
    { name: "skill_presets" },
    { name: "qc_mode" },
    { name: "review_package_path" },
    { name: "review_report_path" },
    { name: "qc_report_path" },
    { name: "working_branch" },
    { name: "branch_policy" },
    { name: "review_range" },
    { name: "diff_basis" },
    { name: "worktree_path" },
    { name: "write_domain", enum: ["control", "work"] },
    { name: "control_write_paths", type: "list" },
    { name: "main_worktree_branch" },
    { name: "plan_path" },
    { name: "enforcement", enum: ["hard"] },
    { name: "plan_id" },
  ],
};

const BRIEF_SCHEMA: DocumentSchema = {
  kind: "sdd-brief",
  required: [
    { name: "plan_id" },
    { name: "task", type: "integer" },
    // see skills/mstar-sdd/references/file-handoffs.md - a brief inherits the plan's confirmed contract revision and the criterion ids its task satisfies, so the trace survives the handoff.
    { name: "goal_contract_revision", type: "string" },
    { name: "satisfies", type: "list" },
  ],
  optional: [{ name: "files", type: "list" }],
};

const ACCEPTANCE_SCHEMA: DocumentSchema = {
  kind: "pm-acceptance",
  required: [
    { name: "plan_id" },
    { name: "gate", enum: ["pm-acceptance"] },
    { name: "verdict", enum: ["Approve", "Approve with residuals", "Request Changes", "Needs Discussion"] },
    { name: "generated_at", type: "iso-datetime" },
  ],
  optional: [],
};

let schemas: Record<DocumentKind, DocumentSchema> | undefined;

/** The field table for one document kind: required and optional rows with their enum/type declarations. */
export function documentSchema(kind: DocumentKind): DocumentSchema {
  schemas ??= {
    plan: planSchema(),
    assignment: ASSIGNMENT_SCHEMA,
    "sdd-brief": BRIEF_SCHEMA,
    "pm-acceptance": ACCEPTANCE_SCHEMA,
  };
  return schemas[kind];
}

function violation(severity: ValidationResult["severity"], code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, ...(fix !== undefined ? { fix } : {}) };
}

const ISO_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12) return false;
  const monthLength = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  return day >= 1 && day <= monthLength;
}

function isIsoDate(value: string): boolean {
  const match = value.match(ISO_DATE_RE);
  return match !== null && isCalendarDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function isIsoDateTime(value: string): boolean {
  const match = value.match(ISO_DATETIME_RE);
  if (match === null) return false;
  if (!isCalendarDay(Number(match[1]), Number(match[2]), Number(match[3]))) return false;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const zone = match[7]!;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (zone !== "Z") {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute > 0)) return false;
  }
  return true;
}

/**
 * Validate one document's front matter against its kind schema.
 */
export function validateDocumentFrontmatter(kind: DocumentKind, content: string, source: string): GateResult {
  return validateDocumentFrontmatterExtraction(kind, extractFrontmatterAndBody(content), source);
}

/**
 * The same schema validation over an already-extracted front-matter block.
 */
export function validateDocumentFrontmatterExtraction(
  kind: DocumentKind,
  extraction: FrontmatterAndBody,
  source: string,
  opts: { entries?: Map<string, FrontmatterEntry> | null; parseError?: DocumentFrontmatterError | null } = {},
): GateResult {
  const { frontmatter, fenced } = extraction;
  const schema = documentSchema(kind);
  const violations: ValidationResult[] = [];
  if (!fenced) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "document.frontmatter.absent",
          `${source}:1: no front matter fence \u2014 the document must open with a "---" line closed by a second "---" line`,
        ),
      ],
    };
  }

  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  let entries: Map<string, FrontmatterEntry>;
  try {
    if (opts.parseError !== undefined && opts.parseError !== null) throw opts.parseError;
    entries = opts.entries ?? parseDocumentFrontmatterEntries(frontmatter, source);
  } catch (error) {
    if (error instanceof DocumentFrontmatterError) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${error.line}: invalid front matter at line ${error.line}: ${error.message}`,
          error.fix,
        ),
      );
    } else {
      violations.push(
        violation("high", "document.frontmatter.invalid", `${source}: invalid front matter: ${(error as Error).message}`),
      );
    }
    return { ok: false, violations };
  }

  const values: Record<string, unknown> = {};
  for (const [key, entry] of entries) values[key] = entry.value;

  const known = new Set([...schema.required, ...schema.optional].map((f) => f.name));

  for (const [key, entry] of entries) {
    if (!known.has(key)) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.unknown",
          `${source}:${entry.line}: unknown field ${key} \u2014 not a field of the ${kind} schema`,
          `remove ${key} or use a known ${kind} field`,
        ),
      );
    }
  }

  for (const field of schema.required) {
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const required = field.requiredWhen !== undefined ? field.requiredWhen(values) : true;
    // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A declared prototype baseline is checked
    // even when it is optional: an explicit blank line declares nothing, so it is refused under every mode instead
    // of reading as the omission a nonvisual plan may keep.
    const declaredPrototypeRevision = field.name === "prototype_revision" && entries.has(field.name);
    if (!required && !declaredPrototypeRevision) continue;
    if (!entries.has(field.name)) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.missing",
          `${source}:1: missing required field ${field.name}`,
          `add a ${field.name}: line to the front matter`,
        ),
      );
      continue;
    }
    const requiredEntry = entries.get(field.name)!;
    const value = requiredEntry.value;
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    if (field.enum === undefined && field.type !== "list" && Array.isArray(value) && value.length > 0) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${requiredEntry.line}: invalid ${field.name} \u2014 accepted values: a non-blank scalar, not a list`,
          `write ${field.name} as a single scalar value`,
        ),
      );
      continue;
    }
    if (
      field.enum === undefined &&
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value as object).length > 0
    ) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${requiredEntry.line}: invalid ${field.name} \u2014 accepted values: a non-blank scalar, not a nested map`,
          `write ${field.name} as a single scalar value`,
        ),
      );
      continue;
    }
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md
    if (field.enum === undefined && requiredEntry.kind === "block-scalar" && !ROUND_TEXT_FIELDS[field.name]) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${requiredEntry.line}: invalid ${field.name} \u2014 accepted values: a scalar on the key line, not a block scalar`,
          `write ${field.name}: <value> on one line`,
        ),
      );
      continue;
    }
    let blankOrEmpty: boolean;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      blankOrEmpty = String(value).trim() === "";
    } else if (Array.isArray(value)) {
      blankOrEmpty = value.length === 0;
    } else {
      blankOrEmpty = value === null || Object.keys(value as object).length === 0;
    }
    if (
      !blankOrEmpty &&
      (field.name === "task_budget" || field.name === "budget" || field.name === "return_shape") &&
      typeof value === "string" &&
      value.trim().toLowerCase() === "n/a"
    ) {
      blankOrEmpty = true;
    }
    if (blankOrEmpty) {
      violations.push(
        field.name === "prototype_revision"
          ? violation(
              "high",
              "document.frontmatter.invalid",
              `${source}:${requiredEntry.line}: invalid prototype_revision \u2014 a declared prototype baseline must name a revision; an empty, whitespace-only or quoted-empty value declares no baseline`,
              `set prototype_revision: <revision-id>, or remove the prototype_revision line for a plan that judges no capture`,
            )
          : violation(
              "high",
              "document.frontmatter.missing",
              `${source}:${requiredEntry.line}: missing required field ${field.name}`,
              `replace the ${field.name}: line with usable content \u2014 adding a second ${field.name} key is refused as a duplicate`,
            ),
      );
    }
  }

  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  const alreadyReported = new Set(
    violations.map((v) => v.message.match(/(?:missing required field|invalid) ([A-Za-z_]+)/)?.[1]).filter(Boolean),
  );
  for (const field of [...schema.required, ...schema.optional]) {
    const entry = entries.get(field.name);
    if (entry === undefined || alreadyReported.has(field.name)) continue;
    if (field.enum !== undefined && (typeof entry.value !== "string" || !field.enum.includes(entry.value))) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${entry.line}: invalid ${field.name} ${JSON.stringify(entry.value)} \u2014 accepted values: ${field.enum.join(" | ")}`,
          `set ${field.name} to one of: ${field.enum.join(", ")}`,
        ),
      );
      continue;
    }
    if (field.type === "integer" && !(typeof entry.value === "number" && Number.isInteger(entry.value))) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${entry.line}: invalid ${field.name} ${JSON.stringify(entry.value)} \u2014 accepted values: integer`,
          `set ${field.name} to an integer`,
        ),
      );
    } else if (
      field.type === "list" &&
      !Array.isArray(entry.value) &&
      !(
        SCALAR_NONE_LIST_FIELDS[field.name] === true &&
        typeof entry.value === "string" &&
        entry.value.trim().toLowerCase() === "none"
      )
    ) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${entry.line}: invalid ${field.name} \u2014 accepted values: a list of items`,
          `write ${field.name} as a "- item" block list or a [a, b] flow array`,
        ),
      );
    } else if (field.type === "iso-datetime") {
      const valid = typeof entry.value === "string" && isIsoDateTime(entry.value);
      if (!valid) {
        violations.push(
          violation(
            "high",
            "document.frontmatter.invalid",
            `${source}:${entry.line}: invalid ${field.name} ${JSON.stringify(entry.value)} \u2014 accepted values: ISO-8601 date-time YYYY-MM-DDTHH:mm:ssZ, optionally with a fractional-seconds part, or with a +HH:mm / -HH:mm offset between -14:00 and +14:00`,
            `set ${field.name} to an ISO-8601 date-time such as 2026-11-26T08:00:00Z`,
          ),
        );
      }
    } else if (field.type === "iso-date") {
      const valid = typeof entry.value === "string" && (isIsoDate(entry.value) || isIsoDateTime(entry.value));
      if (!valid) {
        violations.push(
          violation(
            "high",
            "document.frontmatter.invalid",
            `${source}:${entry.line}: invalid ${field.name} ${JSON.stringify(entry.value)} \u2014 accepted values: an ISO-8601 date YYYY-MM-DD, optionally with a time part`,
            `set ${field.name} to a calendar date such as 2026-11-26`,
          ),
        );
      }
    } else if (field.type === "string" && typeof entry.value !== "string") {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${entry.line}: invalid ${field.name} ${JSON.stringify(entry.value)} \u2014 accepted values: a string; quote a numeric-looking id so it stays text`,
          `quote the ${field.name} value \u2014 write ${field.name}: "1.10" so a numeric-looking id is never decoded as a number`,
        ),
      );
    }
  }

  if (kind === "plan") {
    const surfaceEntry = entries.get("verification_surface");
    const cadenceEntry = entries.get("verification_cadence");
    const surfaceValue = typeof surfaceEntry?.value === "string" ? surfaceEntry.value : "";
    const cadenceValue = typeof cadenceEntry?.value === "string" ? cadenceEntry.value : "";
    // see skills/mstar-phase-gates/references/verification.md - development plans never declare the external-e2e
    // cadence; only a separately Owner-authorized mstar-e2e workflow runs it. `none` allows only `final`.
    if (cadenceValue === "external-e2e") {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${cadenceEntry!.line}: invalid verification_cadence "external-e2e" \u2014 a development plan never declares external-e2e; only a separately Owner-authorized mstar-e2e workflow runs that cadence`,
          "set verification_cadence to final, sync-checkpoint or async-sidecar, and run mstar-e2e as its own authorized workflow",
        ),
      );
    } else if (
      surfaceValue === "none" &&
      (VERIFICATION_CADENCES as readonly string[]).includes(cadenceValue) &&
      cadenceValue !== "final"
    ) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${cadenceEntry!.line}: invalid verification combination \u2014 verification_surface: none permits only verification_cadence: final`,
          "set verification_cadence: final, or choose verification_surface: visual | behavioral",
        ),
      );
    }
  }

  if (kind === "assignment") {
    const branchEntry = entries.get("working_branch");
    const policyEntry = entries.get("branch_policy");
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const branchList = Array.isArray(branchEntry?.value) ? (branchEntry!.value as unknown[]) : null;
    const hasBranchList =
      branchList !== null && branchList.length > 0 && branchList.every((item) => typeof item === "string" && item.trim() !== "");
    const hasBranch =
      branchEntry !== undefined && (typeof branchEntry.value === "string" ? branchEntry.value.trim() !== "" : branchList !== null);
    const hasPolicy = policyEntry !== undefined && typeof policyEntry.value === "string" && policyEntry.value.trim() !== "";
    if (branchList !== null && !hasBranchList) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${branchEntry!.line}: invalid working_branch \u2014 accepted values: a non-blank scalar or a flat list of non-blank strings`,
          "write working_branch as a single scalar or a string list (parallel tracks)",
        ),
      );
    }
    const worktreeEntry = entries.get("worktree_path");
    if (Array.isArray(worktreeEntry?.value)) {
      const worktreeList = worktreeEntry!.value as unknown[];
      if (!(worktreeList.length > 0 && worktreeList.every((item) => typeof item === "string" && item.trim() !== ""))) {
        violations.push(
          violation(
            "high",
            "document.frontmatter.invalid",
            `${source}:${worktreeEntry!.line}: invalid worktree_path \u2014 accepted values: a non-blank scalar or a flat list of non-blank strings`,
            "write worktree_path as a single scalar or a string list (parallel tracks)",
          ),
        );
      }
    }
    if (hasBranch && hasPolicy) {
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${policyEntry!.line}: invalid branch declaration \u2014 accepted values: exactly one of working_branch or branch_policy, not both`,
          "remove one of working_branch / branch_policy",
        ),
      );
    }
    const controlWritePaths = entries.get("control_write_paths");
    const roleValue = entries.get("execute_as")?.value;
    const role = typeof roleValue === "string" ? roleValue.trim().replace(/^@/, "").split(/\s+/)[0] ?? "" : "";
    const writable = !isReadOnlyAssignmentRole(role);
    if (writable && !hasBranch && !hasPolicy) {
      const line = branchEntry?.line ?? policyEntry?.line ?? 1;
      violations.push(
        violation(
          "high",
          "document.frontmatter.invalid",
          `${source}:${line}: invalid branch declaration \u2014 accepted values: exactly one of working_branch or branch_policy; a writable assignment carries one non-empty declaration`,
          "add exactly one of working_branch or branch_policy with a non-empty value",
        ),
      );
    }
    if (Array.isArray(controlWritePaths?.value)) {
      for (const target of controlWritePaths.value) {
        if (typeof target === "string" && /[*?[\]{}]/.test(target)) {
          violations.push(
            violation(
              "high",
              "document.frontmatter.invalid",
              `${source}:${controlWritePaths.line}: invalid control_write_paths entry ${JSON.stringify(target)} \u2014 accepted values: concrete paths, no globs`,
              "list concrete paths in control_write_paths",
            ),
          );
        }
      }
    }
    const delegationEntry = entries.get("delegation");
    if (delegationEntry !== undefined) {
      const value = delegationEntry.value;
      const isList = Array.isArray(value);
      const isPlainObject = typeof value === "object" && value !== null && !isList;
      const isMap = isPlainObject && Object.keys(value as object).length > 0;
      const isEmptyMap = isPlainObject && Object.keys(value as object).length === 0;
      const isBlockScalar = delegationEntry.kind === "block-scalar";
      const isBlankScalar =
        value === null ||
        ((typeof value === "string" || typeof value === "number" || typeof value === "boolean") &&
          String(value).trim() === "");
      if (isList || isMap || isBlockScalar) {
        const shape = isList ? "a list" : isMap ? "a nested map" : "a block scalar";
        violations.push(
          violation(
            "high",
            "document.frontmatter.invalid",
            `${source}:${delegationEntry.line}: invalid delegation \u2014 accepted values: a non-blank scalar, not ${shape}`,
            "omit delegation (defaults to forbidden for leaf roles) or set delegation: forbidden",
          ),
        );
      } else if (isBlankScalar || isEmptyMap) {
        violations.push(
          violation(
            "high",
            "document.frontmatter.missing",
            `${source}:${delegationEntry.line}: missing required field delegation`,
            "omit delegation (defaults to forbidden for leaf roles) or set delegation: forbidden",
          ),
        );
      }
    }
  }

  return { ok: violations.length === 0, violations };
}
