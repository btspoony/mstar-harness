import {
  ISSUE_DISPOSITIONS,
  ISSUE_KINDS,
  ISSUE_PROVENANCE_KINDS,
  ISSUE_RELATIONS,
  ISSUE_SEVERITIES,
  MILESTONE_STATUSES,
} from "../../kernel/contracts.js";
import { z } from "zod";
import {
  githubId,
  githubOwner,
  githubRepo,
  issueRef,
  moveHandoffDocumentSchema,
  sha256Digest,
  uuidId,
} from "../../kernel/move-handoff-document.js";
export { githubId, githubOwner, githubRepo, issueRef, moveHandoffDocumentSchema, sha256Digest, uuidId };

const gitObjectId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "a Git object id");
const rfc3339 = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, "a UTC RFC 3339 instant");
const audiencePolicy = z.enum(["private-required", "public-opt-in"]);

const linearProviderScope = z.object({
  provider: z.literal("linear"),
  workspaceId: uuidId,
  teamId: uuidId,
  projectId: uuidId,
}).strict();

const githubProviderScope = z.object({
  provider: z.literal("github"),
  owner: githubOwner,
  repo: githubRepo,
  repositoryId: githubId,
}).strict();

const providerScope = z.discriminatedUnion("provider", [linearProviderScope, githubProviderScope]);

const providerIssueIdentity = z.discriminatedUnion("provider", [
  linearProviderScope.extend({ issueId: uuidId }),
  githubProviderScope.extend({ issueId: githubId }),
]);

const scopeCapabilities = z.object({
  fullRead: z.boolean(),
  appendOnly: z.boolean(),
  exactLookup: z.boolean(),
  fieldFidelity: z.boolean(),
  privateAudience: z.boolean(),
}).strict();

const scopeOutcome = z.union([
  z.object({
    kind: z.literal("verified"),
    readerId: z.string(),
    capabilities: scopeCapabilities,
  }).strict(),
  z.object({ kind: z.enum(["unavailable", "scope-mismatch", "denied", "revoked", "unsafe-fidelity"]) }).strict(),
]);

const scopeCheck = z.object({
  scope: providerScope,
  audiencePolicy: audiencePolicy.optional(),
  checkedAt: rfc3339,
  outcome: scopeOutcome,
}).strict().superRefine((check, ctx) => {
  if (check.scope.provider === "linear" && check.audiencePolicy === "public-opt-in") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["audiencePolicy"],
      message: "audiencePolicy 'public-opt-in' applies only to GitHub bindings",
    });
  }
});

const mstarSubjectFields = z.object({
  title: z.string(),
  kind: z.enum(ISSUE_KINDS),
  severity: z.enum(ISSUE_SEVERITIES),
  disposition: z.enum(ISSUE_DISPOSITIONS),
  impact: z.string(),
  acceptance: z.string(),
  owner: z.string().nullish(),
  registeredAt: rfc3339.nullish(),
  closedAt: rfc3339.nullish(),
  closureNote: z.string().nullish(),
  createdAt: rfc3339,
  updatedAt: rfc3339,
  revision: z.number().int().positive(),
  milestoneId: z.string().nullish(),
}).strict();

const occurrenceRecord = z.object({
  eventId: uuidId.describe("the history row's stable event UUID"),
  occurrenceKey: z.string(),
  sourceKind: z.string(),
  sourceIdentity: z.string(),
  rootCauseKey: z.string(),
  acceptanceKey: z.string(),
  location: z.string(),
  observedBehavior: z.string(),
  evidence: z.array(z.string()),
  discoveredAt: rfc3339.nullish(),
  recordedAt: rfc3339,
  imported: z.boolean(),
}).strict();

const closureEvidence = z.object({
  reason: z.string().nullish(),
  scope: z.string().nullish(),
  references: z.array(z.string()).optional(),
  canonicalIssueId: z.string().nullish(),
  alignmentRef: z.string().nullish(),
}).strict();

const importedRecordSpellings = [
  "legacyId", "id",
  "title",
  "severity",
  "source",
  "scope",
  "decision",
  "owner",
  "target",
  "tracking",
  "detailDoc", "detail_doc",
  "lifecycle",
  "closedAt", "closed_at",
  "closureNote", "closure_note",
  "closureEvidence", "closure_evidence",
  "supersededBy", "superseded_by",
  "sourcePlan", "source_plan",
  "registeredAt", "registered_at",
] as const;

const importedRecord = z
  .object(Object.fromEntries(importedRecordSpellings.map((key) => [key, z.string().nullish()])))
  .strict()
  .refine((record) => Object.keys(record).length > 0, "must carry the imported record's business fields")
  .describe(
    "the reviewed portable legacy register row: one spelling per field, and at least one field",
  );

const transitionRecord = z
  .object({
    eventId: uuidId.describe("the history row's stable event UUID"),
    fromDisposition: z.enum(ISSUE_DISPOSITIONS),
    toDisposition: z.enum(ISSUE_DISPOSITIONS),
    actor: z.string().nullish(),
    occurredAt: rfc3339.nullish(),
    recordedAt: rfc3339,
    reason: z.string(),
    evidence: z
      .union([closureEvidence, importedRecord])
      .describe("the closure document normally; the reviewed legacy register row when imported is true"),
    issueRevision: z.number().int().nonnegative(),
    imported: z.boolean(),
  })
  .strict()
  .refine((row) => (row.imported ? importedRecord : closureEvidence).safeParse(row.evidence).success, {
    path: ["evidence"],
    message:
      "must be the closure document, or the reviewed legacy register row with at least one business field when imported is true",
  });

const relationRecord = z.object({
  relation: z.enum(ISSUE_RELATIONS),
  target: issueRef,
}).strict();

const provenanceKinds = [...ISSUE_PROVENANCE_KINDS, "capture", "migration"] as const;

const provenanceRecord = z.object({
  eventId: uuidId.describe("the history row's stable event UUID"),
  kind: z.enum(provenanceKinds),
  target: z.string(),
  sourceHash: sha256Digest,
  origin: z.enum(["scoped", "unscoped"]),
  legacyProject: z.string().nullish(),
  legacyBucket: z.string().nullish(),
  legacyEntryId: z.string().nullish(),
  legacyJson: z.string().nullish().describe("the legacy row's JSON text; mutually exclusive with legacyRecord"),
  legacyRecord: importedRecord.nullish(),
  importedAt: rfc3339.nullish(),
}).strict();

const subjectHistory = {
  occurrences: z.array(occurrenceRecord),
  transitions: z.array(transitionRecord),
  relations: z.array(relationRecord),
  provenance: z.array(provenanceRecord),
};

const portableSubject = z
  .object({ issueRef, fields: mstarSubjectFields, ...subjectHistory })
  .strict()
  .describe("the complete portable subject the snapshot carries");

const remoteIssue = z
  .object({
    identity: providerIssueIdentity,
    nativeTitle: z.string(),
    nativeStatus: z.string(),
    providerUpdatedAt: rfc3339,
    mstar: portableSubject.nullable(),
  })
  .strict();

const milestoneDocument = z.object({
  milestoneId: z.string(),
  name: z.string(),
  effortSessions: z.number().int().min(1).nullable().describe("null or an integer of at least 1 (a count of standard sessions)"),
  status: z.enum(MILESTONE_STATUSES),
  ordinal: z.number().int().nonnegative(),
  revision: z.number().int().positive(),
  createdAt: rfc3339,
  updatedAt: rfc3339,
}).strict();

const snapshotProjectDocument = z.object({
  milestones: z.array(milestoneDocument),
}).strict();

/** One repository observation snapshot: the shape every stored observation must still satisfy. */
export const remoteSnapshotSchema = z
  .object({
    asOf: rfc3339,
    coverage: z.union([
      z.object({ kind: z.literal("complete") }).strict(),
      z.object({
        kind: z.literal("partial"),
        stream: z.enum(["issues", "comments", "journal"]),
        nextCursor: z.string().nullable(),
        code: z.string(),
      }).strict(),
    ]),
    project: snapshotProjectDocument.extend({ binding: providerScope }).strict(),
    issues: z.array(remoteIssue),
  })
  .strict();

/** `remote bind --input`: one verification batch over the checked selector generation. */
export const remoteBindDocumentSchema = z
  .object({
    version: z.literal(1),
    selectorCommit: gitObjectId,
    generation: z.number().int().positive(),
    checks: z.array(scopeCheck),
  })
  .strict()
  .refine((batch) => batch.checks.length === 1, "exactly one check is required");

/** `remote observe --input`: one verification plus at most one whole-project snapshot. */
export const remoteObserveDocumentSchema = z
  .object({
    version: z.literal(1),
    selectorCommit: gitObjectId,
    generation: z.number().int().positive(),
    check: scopeCheck,
    expectRevision: z.number().int().nonnegative(),
    snapshot: remoteSnapshotSchema.nullable(),
  })
  .strict();
