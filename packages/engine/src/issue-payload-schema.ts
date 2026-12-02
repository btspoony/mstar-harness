import { z } from "zod";
import { IssueError, type IssueErrorCode } from "./issue-error.js";
import type {
  CaptureInput,
  ClosureEvidence,
  IssueLink,
  IssueTriage,
  MilestoneAssignment,
  OccurrenceInput,
} from "./issue.js";

/**
 * The one authored kind and severity vocabularies. Every validation map, SQL
 * predicate and browser filter derives from these tuples; adding a member is one
 * edit here, never a second copy in a consumer.
 */
export const ISSUE_KINDS = ["bug", "risk", "improvement", "request", "decision", "review-obligation"] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];
export const ISSUE_SEVERITIES = ["critical", "high", "medium", "low", "nit"] as const;
export type Severity = (typeof ISSUE_SEVERITIES)[number];

/**
 * The one authored disposition vocabulary. Every union, validation map, SQL
 * `in (...)` list and browser projection derives from these tuples; adding a
 * disposition is one edit here, never a second copy in a consumer.
 *
 * `obsolete` is the honest terminal state for a confirmed issue whose subject
 * (code, document, test) was removed: `resolved` would claim a fix that never
 * happened and `waived` a risk acceptance nobody made.
 */
export const TERMINAL_DISPOSITIONS = ["resolved", "waived", "duplicate", "superseded", "obsolete"] as const;
export type TerminalDisposition = (typeof TERMINAL_DISPOSITIONS)[number];
export const ISSUE_DISPOSITIONS = ["open", ...TERMINAL_DISPOSITIONS] as const;
export type Disposition = (typeof ISSUE_DISPOSITIONS)[number];

/** note: The one relation vocabulary; a remote snapshot validates against it instead of a copy. */
export const ISSUE_RELATIONS = ["related", "blocks", "duplicate-of", "superseded-by"] as const;
export type IssueRelationKind = (typeof ISSUE_RELATIONS)[number];

/** note: The one provenance-kind vocabulary; a remote snapshot validates against it instead of a copy. */
export const ISSUE_PROVENANCE_KINDS = ["plan", "iteration", "pr", "report"] as const;
export type IssueProvenanceKind = (typeof ISSUE_PROVENANCE_KINDS)[number];

/** One object form of a payload (a field map) or of a polymorphic field. */
export type PayloadForm = Record<string, PayloadFieldSchema>;

export type PayloadFieldSchema = {
  required: boolean;
  /** The admission under which an otherwise optional field becomes required. */
  requiredWhen?: readonly string[];
  /** The admission under which the field must be absent (JSON Schema `not: {}`). */
  forbiddenWhen?: readonly string[];
  type: string;
  description: string;
  values?: readonly string[];
  nullable?: boolean;
  nonblankWhenPresent?: boolean;
  /** `.trim()` the string before any other constraint, lookup, hash or storage. */
  trim?: boolean;
  minItems?: number;
  /** Every item must match `/\S/` (e.g. path lists). */
  itemsNonblank?: boolean;
  /** At least one item must match `/\S/`; all items stay strings (references). */
  atLeastOneNonblank?: boolean;
  properties?: Record<string, PayloadFieldSchema>;
  /** The one-of forms of a polymorphic field (never a discriminator-less object). */
  oneOf?: readonly PayloadForm[];
};

/** A payload is either one field map or a closed union of field maps. */
export type IssuePayloadSpec = PayloadForm | Readonly<{ oneOf: readonly PayloadForm[] }>;

function isPayloadUnion(spec: IssuePayloadSpec): spec is Readonly<{ oneOf: readonly PayloadForm[] }> {
  return "oneOf" in spec && Array.isArray((spec as { oneOf?: unknown }).oneOf);
}

export function payloadForms(spec: IssuePayloadSpec): readonly PayloadForm[] {
  return isPayloadUnion(spec) ? spec.oneOf : [spec as PayloadForm];
}

/**
 * Runtime payload contract; CLI help, `mstar-harness schema` and every engine
 * entry derive from this registry. `requiredWhen` names the admission (a
 * disposition) under which an otherwise optional field is required; the
 * condition-scoped constraints (`minItems`, `itemsNonblank`,
 * `nonblankWhenPresent`) apply only when that admission selects the field, so a
 * supplied optional field is type-checked only — never stricter than the
 * engine's own rules.
 */
export const ISSUE_PAYLOAD_SCHEMAS = {
  CaptureInput: {
    projectId: { required: true, type: "string", description: "Project identifier", nonblankWhenPresent: true },
    title: { required: true, type: "string", description: "Finding title", nonblankWhenPresent: true },
    kind: { required: true, type: "string", description: "Issue kind", values: ISSUE_KINDS },
    severity: { required: true, type: "string", description: "Severity", values: ISSUE_SEVERITIES },
    impact: { required: true, type: "string", description: "User or system impact", nonblankWhenPresent: true },
    acceptance: { required: true, type: "string", description: "Acceptance condition", nonblankWhenPresent: true },
    owner: { required: false, type: "string", description: "Optional owner" },
    sourceIdentity: { required: true, type: "string", description: "Stable source identity", nonblankWhenPresent: true },
    rootCauseKey: { required: true, type: "string", description: "Semantic root-cause key; not unknown or ?", nonblankWhenPresent: true },
    acceptanceKey: { required: true, type: "string", description: "Semantic acceptance key; not unknown or ?", nonblankWhenPresent: true },
    occurrenceKey: { required: true, type: "string", description: "Unique observation key", nonblankWhenPresent: true },
    sourceKind: { required: true, type: "string", description: "Source category", nonblankWhenPresent: true },
    location: { required: true, type: "string", description: "Source location", nonblankWhenPresent: true },
    observedBehavior: { required: true, type: "string", description: "Observed behavior", nonblankWhenPresent: true },
    evidence: { required: true, type: "string[]", description: "Evidence strings" },
    discoveredAt: { required: true, type: "string", description: "Observation timestamp", nonblankWhenPresent: true },
  },
  OccurrenceInput: {
    sourceIdentity: { required: true, type: "string", description: "Stable source identity", nonblankWhenPresent: true },
    rootCauseKey: { required: true, type: "string", description: "Semantic root-cause key; not unknown or ?", nonblankWhenPresent: true },
    acceptanceKey: { required: true, type: "string", description: "Semantic acceptance key; not unknown or ?", nonblankWhenPresent: true },
    occurrenceKey: { required: true, type: "string", description: "Unique observation key", nonblankWhenPresent: true },
    sourceKind: { required: true, type: "string", description: "Source category", nonblankWhenPresent: true },
    location: { required: true, type: "string", description: "Source location", nonblankWhenPresent: true },
    observedBehavior: { required: true, type: "string", description: "Observed behavior", nonblankWhenPresent: true },
    evidence: { required: true, type: "string[]", description: "Evidence strings" },
    discoveredAt: { required: true, type: "string", description: "Observation timestamp", nonblankWhenPresent: true },
  },
  IssueTriage: {
    reason: { required: true, type: "string", description: "Reason for triage change", nonblankWhenPresent: true },
    kind: { required: false, type: "string", description: "Replacement issue kind", values: ISSUE_KINDS },
    severity: { required: false, type: "string", description: "Replacement severity", values: ISSUE_SEVERITIES },
    title: { required: false, type: "string", description: "Corrected finding title; nonblank when supplied", nonblankWhenPresent: true },
    impact: { required: false, type: "string", description: "Updated impact; nonblank when supplied", nonblankWhenPresent: true },
    acceptance: { required: false, type: "string", description: "Updated acceptance condition; nonblank when supplied", nonblankWhenPresent: true },
    owner: { required: false, type: "string | null", description: "Updated owner, or null to clear", nullable: true },
  },
  ClosureEvidence: {
    reason: { required: true, type: "string", description: "Reason for closure", nonblankWhenPresent: true },
    references: {
      required: false,
      requiredWhen: ["resolved", "obsolete"],
      type: "string[]",
      description: "Acceptance (resolved) or removal (obsolete) evidence references; at least one nonblank when required",
      minItems: 1,
      atLeastOneNonblank: true,
    },
    scope: { required: false, requiredWhen: ["waived"], type: "string", description: "Named closure scope; required for waived closure", nonblankWhenPresent: true },
    canonicalIssueId: {
      required: false,
      requiredWhen: ["duplicate", "superseded"],
      forbiddenWhen: ["obsolete"],
      type: "string",
      description: "Canonical issue for duplicate/superseded; required and nonblank there, refused for obsolete",
      nonblankWhenPresent: true,
      // Nullable for the type layer, so a disposition-rule refusal (obsolete's
      // `never`, duplicate's non-null requirement) reaches the engine's mapping
      // instead of being shadowed by an admission-time type error.
      nullable: true,
    },
    alignmentRef: {
      required: false,
      requiredWhen: ["resolved", "waived"],
      type: "string",
      description: "Authority alignment reference; required for resolved/waived closure",
      nonblankWhenPresent: true,
    },
  },
  IssueReopen: {
    reason: { required: true, type: "string", description: "Reason for reopening; nonblank", nonblankWhenPresent: true },
  },
  IssueMove: {
    projectId: {
      required: true,
      type: "string",
      description: "Target project; must be a registered catalog project",
      nonblankWhenPresent: true,
    },
    reason: { required: true, type: "string", description: "Reason for moving the issue; nonblank", nonblankWhenPresent: true },
  },
  MilestoneAssignment: {
    projectId: { required: true, type: "string", description: "Project that holds the issue", nonblankWhenPresent: true },
    milestoneId: { required: true, type: "string | null", description: "Milestone to assign, or null to clear", nullable: true, nonblankWhenPresent: true },
    reason: { required: true, type: "string", description: "Reason for the assignment or clearing", nonblankWhenPresent: true },
  },
  IssueLink: {
    oneOf: [
      {
        relation: { required: true, type: "string", description: "Issue relation", values: ISSUE_RELATIONS },
        issueId: { required: true, type: "string", description: "Target issue id", nonblankWhenPresent: true, trim: true },
      },
      {
        kind: { required: true, type: "string", description: "Provenance kind", values: ISSUE_PROVENANCE_KINDS },
        target: { required: true, type: "string", description: "Provenance target", nonblankWhenPresent: true, trim: true },
      },
    ],
  },
  PlanProgress: {
    status: { required: true, type: "string", description: "Progress state", values: ["InProgress", "InReview", "Blocked"] },
    summary: { required: true, type: "string", description: "Current progress or blocker summary" },
    evidence_paths: {
      required: true,
      type: "string[]",
      description: "Canonical absolute artifact paths for this plan",
      itemsNonblank: true,
    },
    track_branches: {
      required: false,
      type: "string[]",
      description: "Reported L2 track branches",
      itemsNonblank: true,
    },
  },
} as const satisfies Record<string, IssuePayloadSpec>;

export type IssuePayloadName = keyof typeof ISSUE_PAYLOAD_SCHEMAS;

/**
 * One declared field as its admission schema. Constraints are condition-scoped:
 * `minItems`/`itemsNonblank`/`nonblankWhenPresent` decide a `requiredWhen`
 * field only when the admission selects it; otherwise a supplied value is
 * type-checked alone. Everything emitted here is JSON-Schema-representable
 * (`minLength`, `pattern`, `minItems`, `not: {}`) — never a refinement.
 */
function fieldSchema(field: PayloadFieldSchema, admission?: string): z.ZodType {
  const selected = field.requiredWhen !== undefined && admission !== undefined && field.requiredWhen.includes(admission);
  const forbidden = field.forbiddenWhen !== undefined && admission !== undefined && field.forbiddenWhen.includes(admission);
  if (forbidden) return z.never().optional();
  const applies = field.requiredWhen === undefined || selected;
  let schema: z.ZodType;
  if (field.oneOf !== undefined) {
    schema = z.union(
      field.oneOf.map((form) => z.strictObject(buildFields(form, admission))) as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]],
    );
  } else if (field.type === "object") {
    schema = z.object(buildFields(field.properties ?? {}, admission));
  } else if (field.type === "string[]") {
    const item = applies && field.itemsNonblank === true ? z.string().regex(/\S/) : z.string();
    let array = applies && field.minItems !== undefined ? z.array(item).min(field.minItems) : z.array(item);
    if (applies && field.atLeastOneNonblank === true) {
      array = array.refine((items) => items.some((entry) => entry.trim() !== ""), "at least one item must be nonblank");
    }
    schema = array;
  } else if (field.type === "string" || field.type === "string | null") {
    if (field.values !== undefined) {
      schema = z.enum(field.values as [string, ...string[]]);
    } else {
      let text = z.string();
      if (field.trim === true) text = text.trim();
      if (applies && field.nonblankWhenPresent === true) text = text.min(1).regex(/\S/);
      schema = text;
    }
  } else {
    schema = z.unknown();
  }
  if (field.nullable === true && !selected) schema = schema.nullable();
  return field.required || selected ? schema : schema.optional();
}

function buildFields(form: PayloadForm, admission?: string): Record<string, z.ZodType> {
  return Object.fromEntries(Object.entries(form).map(([name, field]) => [name, fieldSchema(field, admission)]));
}

/**
 * One registry type as its admission schema. `admission` names the condition
 * (a disposition) whose `requiredWhen`/`forbiddenWhen` rules apply. A payload
 * declared as `oneOf` is a closed union of strict objects — no
 * discriminator-less or mixed form passes.
 */
export function issuePayloadSchema(name: "IssueLink", admission?: string): z.ZodType;
export function issuePayloadSchema(
  name: Exclude<IssuePayloadName, "IssueLink">,
  admission?: string,
): z.ZodObject<Record<string, z.core.$ZodType>>;
export function issuePayloadSchema(name: IssuePayloadName, admission?: string): z.ZodType;
export function issuePayloadSchema(name: IssuePayloadName, admission?: string): z.ZodType {
  const spec = ISSUE_PAYLOAD_SCHEMAS[name] as IssuePayloadSpec;
  if (isPayloadUnion(spec)) {
    const forms = spec.oneOf.map((form) => z.strictObject(buildFields(form, admission)));
    return forms.length === 1 ? forms[0]! : z.union(forms as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]]);
  }
  return z.object(buildFields(spec, admission));
}

export type IssuePayloadError = { path: string; code: IssueErrorCode; message: string };

function issuePath(path: readonly (string | number)[]): string {
  return path.reduce<string>((rendered, segment) => {
    if (typeof segment === "number") return `${rendered}[${segment}]`;
    return rendered === "" ? segment : `${rendered}.${segment}`;
  }, "");
}

function normalizedPath(path: readonly PropertyKey[]): (string | number)[] {
  return path.map((segment) => (typeof segment === "number" ? segment : String(segment)));
}

type FlatIssue = { path: (string | number)[]; code: string; message: string; present: boolean; isNull: boolean };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function valueAt(root: unknown, path: readonly (string | number)[]): unknown {
  let current: unknown = root;
  for (const segment of path) {
    if (typeof segment === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[segment];
    } else {
      if (!isObject(current)) return undefined;
      current = current[segment];
    }
  }
  return current;
}

const SIMPLE_OP_NAMES = ["add", "occurrence", "triage", "reopen", "move", "link", "assign-milestone"] as const;

function fewestBranch(branches: readonly (readonly z.core.$ZodIssue[])[]): readonly z.core.$ZodIssue[] {
  return branches.reduce((best, branch) => (branch.length < best.length ? branch : best), branches[0] ?? []);
}

/**
 * Pick the union branch an invalid payload belongs to, so the refusal names the
 * variant the caller meant instead of interleaving every branch's issues.
 * `undefined` means the caller's discriminator is unknown.
 */
function chooseBranch(
  path: readonly (string | number)[],
  raw: unknown,
  branches: readonly (readonly z.core.$ZodIssue[])[],
): number | undefined {
  if (path.length === 0 || path[path.length - 1] === "link") {
    if (isObject(raw)) {
      if ("relation" in raw) return 0;
      if ("kind" in raw) return 1;
    }
    return undefined;
  }
  if (path.length >= 2 && path[path.length - 2] === "operations") {
    const op = isObject(raw) ? raw.op : undefined;
    if (typeof op !== "string") return undefined;
    const simple = SIMPLE_OP_NAMES.findIndex((name) => name === op);
    if (simple >= 0) return simple;
    if (op !== "close") return undefined;
    const disposition = isObject(raw) ? raw.disposition : undefined;
    const index = TERMINAL_DISPOSITIONS.findIndex((value) => value === disposition);
    if (index < 0) return undefined;
    return SIMPLE_OP_NAMES.length + index;
  }
  return undefined;
}

function flattenIssues(
  issues: readonly z.core.$ZodIssue[],
  base: readonly (string | number)[],
  root: unknown,
): FlatIssue[] {
  const flat: FlatIssue[] = [];
  for (const issue of issues) {
    const path = [...base, ...normalizedPath(issue.path)];
    if (issue.code === "invalid_union") {
      const branches = Array.isArray(issue.errors) ? (issue.errors as readonly (readonly z.core.$ZodIssue[])[]) : [];
      const choice = chooseBranch(path, valueAt(root, path), branches);
      if (choice === undefined) {
        const raw = valueAt(root, path);
        const op = isObject(raw) ? raw.op : undefined;
        if (path.length >= 2 && path[path.length - 2] === "operations") {
          if (typeof op !== "string" || (op !== "close" && !SIMPLE_OP_NAMES.includes(op as never))) {
            flat.push({
              path: [...path, "op"],
              code: "invalid_value",
              message: `Invalid op: expected one of ${[...SIMPLE_OP_NAMES, "close"].join(", ")}`,
              present: true,
              isNull: false,
            });
            continue;
          }
          flat.push({
            path: [...path, "disposition"],
            code: "invalid_value",
            message: `Invalid disposition: expected one of ${TERMINAL_DISPOSITIONS.join(", ")}`,
            present: true,
            isNull: false,
          });
          continue;
        }
      }
      const branch = choice === undefined ? fewestBranch(branches) : branches[choice] ?? fewestBranch(branches);
      flat.push(...flattenIssues(branch, path, root));
      continue;
    }
    const value = valueAt(root, path);
    flat.push({ path, code: issue.code, message: issue.message, present: value !== undefined, isNull: value === null });
  }
  return flat;
}

const CLOSURE_FIELDS: Record<string, true> = { references: true, alignmentRef: true, scope: true, canonicalIssueId: true };

function closureFieldOf(path: readonly (string | number)[]): string | undefined {
  for (const segment of path) {
    if (typeof segment !== "string") continue;
    const name = segment.replace(/\[\d+\]$/, "");
    if (CLOSURE_FIELDS[name] === true) return name;
  }
  return undefined;
}

function closureRuleSelected(disposition: string, field: string): boolean {
  switch (field) {
    case "references":
      return disposition === "resolved" || disposition === "obsolete";
    case "alignmentRef":
      return disposition === "resolved" || disposition === "waived";
    case "scope":
      return disposition === "waived";
    case "canonicalIssueId":
      return disposition === "duplicate" || disposition === "superseded" || disposition === "obsolete";
    default:
      return false;
  }
}

const OBSOLETE_RECOVERY =
  "Run `mstar issue close --id <id> --disposition obsolete --file <closure-evidence.json> --actor project-manager " +
  "--expect <revision>` with a nonblank reason and at least one removal reference in references: the traceable " +
  "removal commit for the named subject plus the check that its symbol/path has no replacement caller at the " +
  "execution HEAD.";

function closureMessage(disposition: string, field: string | undefined): string {
  if (disposition === "resolved") {
    return field === "alignmentRef"
      ? "resolved requires the PM acceptance record in alignmentRef under which the references were verified"
      : "resolved requires acceptance evidence in references";
  }
  if (disposition === "waived") {
    return "waived requires rationale, named scope, and a recorded user/architect alignmentRef";
  }
  if (disposition === "obsolete") {
    return field === "canonicalIssueId"
      ? "An obsolete closure takes no canonicalIssueId: the subject was removed, not replaced by a tracked issue. Omit the field."
      : "obsolete requires removal evidence in references";
  }
  return `${disposition} requires an existing canonical/replacement issue`;
}

/**
 * Only a *rule* failure at a field the disposition selects maps to
 * `issue.invalid-disposition`: the field is missing, its value is blank, or
 * (for obsolete) the canonical id is present at all. A wrong-typed value stays
 * `issue.invalid-payload`, exactly as the design's V18b list states.
 */
function mappedCode(name: IssuePayloadName, admission: string | undefined, issue: FlatIssue): IssueErrorCode {
  if (name !== "ClosureEvidence" || admission === undefined) return "issue.invalid-payload";
  const field = closureFieldOf(issue.path);
  if (field === undefined || !closureRuleSelected(admission, field)) return "issue.invalid-payload";
  if (field === "canonicalIssueId" && admission === "obsolete") return "issue.invalid-disposition";
  if (field === "canonicalIssueId" && issue.isNull) return "issue.invalid-disposition";
  if (!issue.present) return "issue.invalid-disposition";
  if (issue.code === "too_small" || issue.code === "invalid_format" || issue.code === "invalid_value" || issue.code === "custom") {
    // `custom` is the at-least-one-nonblank reference rule: a rule, not a type.
    return "issue.invalid-disposition";
  }
  return "issue.invalid-payload";
}

function dispositionRefusal(disposition: string, errors: readonly IssuePayloadError[]): IssueError {
  const first = errors.find((entry) => entry.code === "issue.invalid-disposition");
  const error = new IssueError("issue.invalid-disposition", `${first?.message ?? "invalid closure evidence"}; nothing was changed.`);
  error.details = {
    errors,
    ...(disposition === "obsolete"
      ? { disposition: "obsolete", required: ["reason", "references"], recovery: OBSOLETE_RECOVERY }
      : {}),
  };
  return error;
}

function invalidPayloadRefusal(errors: readonly IssuePayloadError[]): IssueError {
  const error = new IssueError(
    "issue.invalid-payload",
    `${errors.length} invalid payload field${errors.length === 1 ? "" : "s"}: ${errors.map((entry) => entry.path).join(", ")}`,
  );
  error.details = { errors };
  return error;
}

/**
 * Validate one registry payload at the engine trust boundary. Every public issue
 * entry calls it before it opens a store. A type/vocabulary failure is
 * `issue.invalid-payload`; a closure-evidence rule the disposition selects is
 * `issue.invalid-disposition` with the actionable text the engine always
 * produced. Nothing is written on either.
 */
export function parseIssuePayload<T = unknown>(name: IssuePayloadName, input: unknown, admission?: string): T {
  const schema =
    name === "IssueLink" ? issuePayloadSchema("IssueLink", admission) : issuePayloadSchema(name, admission);
  const result = schema.safeParse(input);
  if (result.success) return result.data as T;
  const flat = flattenIssues(result.error.issues, [], input);
  const errors: IssuePayloadError[] = flat.map((issue) => {
    const code = mappedCode(name, admission, issue);
    const field = closureFieldOf(issue.path);
    return {
      path: issuePath(issue.path),
      code,
      message: code === "issue.invalid-disposition" ? closureMessage(admission!, field) : issue.message,
    };
  });
  if (admission !== undefined && errors.some((entry) => entry.code === "issue.invalid-disposition")) {
    throw dispositionRefusal(admission, errors);
  }
  throw invalidPayloadRefusal(errors);
}

/** One batch manifest carries at most this many operations (see `batchIssues`). */
export const ISSUE_BATCH_LIMIT = 100;

/** The operation vocabulary of one batch; `delete` is deliberately absent (obsolescence closes). */
export const ISSUE_BATCH_OPS = [
  "add",
  "occurrence",
  "triage",
  "close",
  "reopen",
  "move",
  "link",
  "assign-milestone",
] as const;
export type IssueBatchOpName = (typeof ISSUE_BATCH_OPS)[number];

export type IssueBatchOperation =
  | { op: "add"; capture: CaptureInput }
  | { op: "occurrence"; id: string; occurrence: OccurrenceInput; expect?: number }
  | { op: "triage"; id: string; triage: IssueTriage; expect: number }
  | { op: "close"; id: string; disposition: TerminalDisposition; evidence: ClosureEvidence; expect: number }
  | { op: "reopen"; id: string; reason: string; expect: number }
  | { op: "move"; id: string; projectId: string; reason: string; expect: number }
  | { op: "link"; id: string; link: IssueLink; expect: number }
  | {
      op: "assign-milestone";
      id: string;
      projectId: string;
      milestoneId: string | null;
      reason: string;
      expect: number;
    };

export type IssueBatchManifest = { version: 1; expectStore?: number; operations: IssueBatchOperation[] };

const revisionSchema = z.number().int().nonnegative();
const batchIdSchema = z.string().min(1);
const expectStoreSchema = revisionSchema
  .optional()
  .describe(
    "The collaboration store revision the batch was planned against. Required when the manifest contains a move or assign-milestone operation, and CAS-checked whenever supplied. Adding, changing or dropping it under one operation id is a different request, never a replay.",
  );

const addOperation = z.object({ op: z.literal("add"), capture: issuePayloadSchema("CaptureInput") });

const occurrenceOperation = z.object({
  op: z.literal("occurrence"),
  id: batchIdSchema,
  occurrence: issuePayloadSchema("OccurrenceInput"),
  expect: revisionSchema.optional(),
});

const triageOperation = z.object({
  op: z.literal("triage"),
  id: batchIdSchema,
  triage: issuePayloadSchema("IssueTriage"),
  expect: revisionSchema,
});

const reopenOperation = issuePayloadSchema("IssueReopen").extend({
  op: z.literal("reopen"),
  id: batchIdSchema,
  expect: revisionSchema,
});

const moveOperation = issuePayloadSchema("IssueMove").extend({
  op: z.literal("move"),
  id: batchIdSchema,
  expect: revisionSchema,
});

const linkOperation = z.object({
  op: z.literal("link"),
  id: batchIdSchema,
  link: issuePayloadSchema("IssueLink"),
  expect: revisionSchema,
});

const assignMilestoneOperation = issuePayloadSchema("MilestoneAssignment").extend({
  op: z.literal("assign-milestone"),
  id: batchIdSchema,
  expect: revisionSchema,
});

/**
 * One strict variant per disposition: each carries the evidence schema its own
 * admission selects, so the published document states the exact required fields
 * (`references` for resolved/obsolete, `alignmentRef`/`scope`, the canonical id
 * for duplicate/superseded) and `canonicalIssueId: not {}` for obsolete.
 */
const closeOperations = TERMINAL_DISPOSITIONS.map((disposition) =>
  z.strictObject({
    op: z.literal("close"),
    id: batchIdSchema,
    disposition: z.literal(disposition),
    evidence: issuePayloadSchema("ClosureEvidence", disposition),
    expect: revisionSchema,
  }),
);

const operationSchemas = [
  addOperation,
  occurrenceOperation,
  triageOperation,
  reopenOperation,
  moveOperation,
  linkOperation,
  assignMilestoneOperation,
  ...closeOperations,
] as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]];

/**
 * The one batch manifest document. Payload members are the same registry-derived
 * objects the single-item verbs use; `close` is a union of five strict
 * disposition variants and `link` the two-form union. `expectStore` is required
 * beside every store-pinned operation.
 */
export const ISSUE_BATCH_SCHEMA = z
  .object({
    version: z.literal(1),
    expectStore: expectStoreSchema,
    operations: z.array(z.union(operationSchemas)).min(1).max(ISSUE_BATCH_LIMIT),
  })
  .superRefine((manifest, ctx) => {
    if (manifest.expectStore !== undefined) return;
    (manifest.operations as Array<{ op: string }>).forEach((operation, index) => {
      if (operation.op === "move" || operation.op === "assign-milestone") {
        ctx.addIssue({
          code: "custom",
          path: ["operations", index, "expectStore"],
          message: "expectStore is required when the manifest moves an issue or assigns a milestone",
        });
      }
    });
  });

/**
 * The published JSON Schema: zod's projection (each variant's own `required`,
 * `additionalProperties: false`, `minLength`/`pattern`/`minItems`, `not: {}`)
 * plus the machine-readable store-pin conditional the superRefine enforces.
 */
/**
 * The published close variants state `references`' at-least-one rule as JSON
 * Schema `contains`. The runtime schema uses a zod refinement (there is no
 * `contains` builder), so the projection is patched here; everything else in
 * the document is what admission enforces.
 */
function publishReferenceContains(json: Record<string, unknown>): void {
  const operations = (json.properties as Record<string, unknown> | undefined)?.operations as Record<string, unknown> | undefined; // published keyword bag
  const items = operations?.items as Record<string, unknown> | undefined;
  const variants = Array.isArray(items?.anyOf) ? (items.anyOf as Array<Record<string, unknown>>) : [];
  for (const variant of variants) {
    const properties = variant.properties as Record<string, unknown> | undefined;
    const disposition = (properties?.disposition as Record<string, unknown> | undefined)?.const;
    if (disposition !== "resolved" && disposition !== "obsolete") continue;
    const evidence = properties?.evidence as Record<string, unknown> | undefined;
    const evidenceProperties = evidence?.properties as Record<string, unknown> | undefined;
    const references = evidenceProperties?.references as Record<string, unknown> | undefined;
    if (references !== undefined) references.contains = { type: "string", pattern: "\\S" };
  }
}

const publishedBatchDocument = ISSUE_BATCH_SCHEMA.toJSONSchema() as Record<string, unknown>;
publishReferenceContains(publishedBatchDocument);

export const ISSUE_BATCH_JSON_SCHEMA: Record<string, unknown> = {
  ...publishedBatchDocument,
  allOf: [
    {
      if: {
        required: ["operations"],
        properties: {
          operations: {
            type: "array",
            contains: {
              type: "object",
              required: ["op"],
              properties: { op: { enum: ["move", "assign-milestone"] } },
            },
          },
        },
      },
      then: { required: ["expectStore"] },
    },
  ],
};

export type IssueBatchPayloadError = {
  index: number | null;
  op: string | null;
  path: string;
  code: IssueErrorCode;
  message: string;
};

function operationName(value: unknown): string | null {
  if (value === null || typeof value !== "object" || !("op" in value)) return null;
  const { op } = value;
  return typeof op === "string" ? op : null;
}

/**
 * Validate the whole manifest before the batch opens a lane and report every
 * structural failure in one pass with the operation position it belongs to.
 * The envelope's code is the first entry's, exactly as one single-item refusal
 * would be.
 */
export function parseIssueBatch(manifest: unknown): IssueBatchManifest {
  const result = ISSUE_BATCH_SCHEMA.safeParse(manifest);
  if (result.success) return result.data as IssueBatchManifest;
  const record = manifest !== null && typeof manifest === "object" ? (manifest as Record<string, unknown>) : undefined; // caller-supplied JSON
  const operations = Array.isArray(record?.operations) ? record.operations : [];
  const flat = flattenIssues(result.error.issues, [], manifest);
  const errors: IssueBatchPayloadError[] = flat.map((issue) => {
    const [head, rawIndex] = issue.path;
    const index = head === "operations" && typeof rawIndex === "number" ? rawIndex : null;
    const raw = index === null ? undefined : operations[index];
    const op = operationName(raw);
    const disposition = isObject(raw) && typeof raw.disposition === "string" ? raw.disposition : undefined;
    const admission = op === "close" ? disposition : undefined;
    const code = mappedCode("ClosureEvidence", admission, issue);
    const field = closureFieldOf(issue.path);
    return {
      index,
      op,
      path: issuePath(issue.path),
      code,
      message: code === "issue.invalid-disposition" ? closureMessage(admission!, field) : issue.message,
    };
  });
  const first = errors[0];
  const error = new IssueError(
    first?.code ?? "issue.invalid-payload",
    first?.code === "issue.invalid-disposition"
      ? `${first.message}; nothing was changed.`
      : `${errors.length} invalid batch field${errors.length === 1 ? "" : "s"}: ${errors.map((entry) => entry.path).join(", ")}`,
  );
  error.details = {
    errors,
    ...(first?.code === "issue.invalid-disposition" && first.op === "close"
      ? { recovery: OBSOLETE_RECOVERY }
      : {}),
  };
  throw error;
}
