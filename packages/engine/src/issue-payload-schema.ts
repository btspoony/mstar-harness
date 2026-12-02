import { z } from "zod";
import { IssueError } from "./issue-error.js";
import type {
  CaptureInput,
  ClosureEvidence,
  IssueLink,
  IssueMove,
  IssueReopen,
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

export type PayloadFieldSchema = {
  required: boolean;
  requiredWhen?: readonly string[];
  type: string;
  description: string;
  values?: readonly string[];
  nullable?: boolean;
  nonblankWhenPresent?: boolean;
  minItems?: number;
  itemsNonblank?: boolean;
  properties?: Record<string, PayloadFieldSchema>;
};

/**
 * Runtime payload contract; CLI help, `mstar-harness schema` and every engine
 * entry derive from this registry. `requiredWhen` names the admission (a
 * disposition, or an `IssueLink` form) under which an otherwise optional field
 * is required; the batch applies the same admission per operation, because it
 * chooses the condition dynamically.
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
      description: "Acceptance (resolved) or removal (obsolete) evidence references; at least one nonblank",
      minItems: 1,
      itemsNonblank: true,
    },
    scope: { required: false, requiredWhen: ["waived"], type: "string", description: "Named closure scope; required for waived closure", nonblankWhenPresent: true },
    canonicalIssueId: {
      required: false,
      requiredWhen: ["duplicate", "superseded"],
      type: "string | null",
      // The disposition rule for a supplied id is the ENGINE's (obsolete refuses
      // any of them), so the transport must not shadow it with a generic
      // `issue.invalid-payload` on null. Declaring null admissible is what lets
      // `null` reach `assertClosureAuthority` and its named recovery; duplicate
      // and superseded still refuse a blank id there.
      nullable: true,
      description: "Canonical issue for duplicate/superseded; required for those dispositions and refused for obsolete",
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
    relation: { required: false, type: "string", description: "Issue relation; pair with issueId", values: ISSUE_RELATIONS },
    issueId: { required: false, requiredWhen: ["relation"], type: "string", description: "Target issue id; required with relation", nonblankWhenPresent: true },
    kind: { required: false, type: "string", description: "Provenance kind; pair with target", values: ISSUE_PROVENANCE_KINDS },
    target: { required: false, requiredWhen: ["kind"], type: "string", description: "Provenance target; required with kind", nonblankWhenPresent: true },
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
} as const satisfies Record<string, Record<string, PayloadFieldSchema>>;

export type IssuePayloadName = keyof typeof ISSUE_PAYLOAD_SCHEMAS;

/**
 * The one projection from a declared field rule to its admission schema. Field
 * rules, requiredness and vocabulary stay in the registry; this module only
 * decides how one declared field is enforced.
 */
function fieldSchema(field: PayloadFieldSchema, admission?: string): z.ZodType {
  let schema: z.ZodType;
  if (field.type === "object") {
    schema = z.object(Object.fromEntries(Object.entries(field.properties ?? {}).map(([name, child]) => [name, fieldSchema(child, admission)])));
  } else if (field.type === "string[]") {
    let array = z.array(z.string());
    if (field.minItems !== undefined) array = array.min(field.minItems);
    if (field.itemsNonblank) array = array.refine((items) => items.every((item) => item.trim() !== ""));
    schema = array;
  } else if (field.type === "string" || field.type === "string | null") {
    if (field.values !== undefined) {
      // An enum is its own constraint: every member is a non-empty string by
      // construction, so `nonblankWhenPresent` has nothing to constrain.
      schema = z.enum(field.values as [string, ...string[]]);
    } else {
      let text = z.string();
      if (field.nonblankWhenPresent) text = text.refine((value) => value.trim() !== "", `${field.description ?? "field"} must be nonblank when present`);
      schema = text;
    }
  } else {
    schema = z.unknown();
  }
  if (field.nullable) schema = schema.nullable();
  return field.required || (admission !== undefined && field.requiredWhen?.includes(admission) === true) ? schema : schema.optional();
}

/**
 * One registry type as its admission schema. `admission` names the condition
 * (a disposition, or an `IssueLink` form) whose `requiredWhen` fields become
 * required, exactly as the registry declares them.
 */
export function issuePayloadSchema(
  name: IssuePayloadName,
  admission?: string,
): z.ZodObject<Record<string, z.core.$ZodType>> {
  const fields = ISSUE_PAYLOAD_SCHEMAS[name] as Record<string, PayloadFieldSchema>;
  return z.object(Object.fromEntries(Object.entries(fields).map(([field, spec]) => [field, fieldSchema(spec, admission)])));
}

export type IssuePayloadError = { path: string; message: string };

function issuePath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((rendered, segment) => {
    if (typeof segment === "number") return `${rendered}[${segment}]`;
    const key = String(segment);
    return rendered === "" ? key : `${rendered}.${key}`;
  }, "");
}

function payloadErrors(error: z.ZodError): IssuePayloadError[] {
  return error.issues.map((issue) => ({ path: issuePath(issue.path), message: issue.message }));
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
 * entry calls it before it opens a store; a failure is `issue.invalid-payload`
 * with `details.errors: [{path, message}]` and nothing is written.
 */
export function parseIssuePayload<T = unknown>(name: IssuePayloadName, input: unknown, admission?: string): T {
  const result = issuePayloadSchema(name, admission).safeParse(input);
  if (!result.success) throw invalidPayloadRefusal(payloadErrors(result.error));
  return result.data as T;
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

/**
 * Apply the registry's `requiredWhen` admission for a condition the batch picks
 * per operation (a close disposition, a link form). Same registry facts the
 * single-item entries get from `issuePayloadSchema(name, admission)`.
 */
function admissionMissing(
  payload: unknown,
  name: IssuePayloadName,
  condition: string,
  path: (string | number)[],
  ctx: z.RefinementCtx,
): void {
  if (payload === null || typeof payload !== "object") return;
  const record = payload as Record<string, unknown>; // guarded above
  for (const [field, spec] of Object.entries(ISSUE_PAYLOAD_SCHEMAS[name] as Record<string, PayloadFieldSchema>)) {
    if (spec.requiredWhen?.includes(condition) === true && record[field] === undefined) {
      ctx.addIssue({ code: "custom", path: [...path, field], message: `${field} is required for ${condition}` });
    }
  }
}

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

const closeOperation = z
  .object({
    op: z.literal("close"),
    id: batchIdSchema,
    disposition: z.enum(TERMINAL_DISPOSITIONS),
    evidence: issuePayloadSchema("ClosureEvidence"),
    expect: revisionSchema,
  })
  .superRefine((operation, ctx) => {
    admissionMissing(operation.evidence, "ClosureEvidence", operation.disposition, ["evidence"], ctx);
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

const linkOperation = z
  .object({
    op: z.literal("link"),
    id: batchIdSchema,
    link: issuePayloadSchema("IssueLink"),
    expect: revisionSchema,
  })
  .superRefine((operation, ctx) => {
    admissionMissing(operation.link, "IssueLink", "relation" in operation.link ? "relation" : "kind", ["link"], ctx);
  });

const assignMilestoneOperation = issuePayloadSchema("MilestoneAssignment").extend({
  op: z.literal("assign-milestone"),
  id: batchIdSchema,
  expect: revisionSchema,
});

/**
 * The one batch manifest document. Payload members are the same registry-derived
 * objects the single-item verbs use; `expectStore` is required beside every
 * store-pinned operation, and the whole manifest is refused in one pass before
 * any lane is opened.
 */
export const ISSUE_BATCH_SCHEMA = z
  .object({
    version: z.literal(1),
    expectStore: expectStoreSchema,
    operations: z
      .array(
        z.discriminatedUnion("op", [
          addOperation,
          occurrenceOperation,
          triageOperation,
          closeOperation,
          reopenOperation,
          moveOperation,
          linkOperation,
          assignMilestoneOperation,
        ]),
      )
      .min(1)
      .max(ISSUE_BATCH_LIMIT),
  })
  .superRefine((manifest, ctx) => {
    if (manifest.expectStore !== undefined) return;
    manifest.operations.forEach((operation, index) => {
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
 * The published JSON Schema: zod's projection plus the machine-readable
 * conditional its cross-field refinement enforces. `toJSONSchema` cannot emit
 * that refinement, so the published document states it as `if/then`.
 */
export const ISSUE_BATCH_JSON_SCHEMA: Record<string, unknown> = {
  ...ISSUE_BATCH_SCHEMA.toJSONSchema(),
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

export type IssueBatchPayloadError = { index: number | null; op: string | null; path: string; message: string };

function operationName(value: unknown): string | null {
  if (value === null || typeof value !== "object" || !("op" in value)) return null;
  const { op } = value;
  return typeof op === "string" ? op : null;
}

/**
 * Validate the whole manifest before the batch opens a lane, reporting every
 * structural failure in one pass with the operation position it belongs to.
 */
export function parseIssueBatch(manifest: unknown): IssueBatchManifest {
  const result = ISSUE_BATCH_SCHEMA.safeParse(manifest);
  if (result.success) return result.data as IssueBatchManifest;
  const record = manifest !== null && typeof manifest === "object" ? (manifest as Record<string, unknown>) : undefined; // caller-supplied JSON
  const operations = Array.isArray(record?.operations) ? record.operations : [];
  const errors: IssueBatchPayloadError[] = result.error.issues.map((issue) => {
    const [head, rawIndex] = issue.path;
    const index = head === "operations" && typeof rawIndex === "number" ? rawIndex : null;
    return {
      index,
      op: index === null ? null : operationName(operations[index]),
      path: issuePath(issue.path),
      message: issue.message,
    };
  });
  const error = new IssueError(
    "issue.invalid-payload",
    `${errors.length} invalid batch field${errors.length === 1 ? "" : "s"}: ${errors.map((entry) => entry.path).join(", ")}`,
  );
  error.details = { errors };
  throw error;
}
