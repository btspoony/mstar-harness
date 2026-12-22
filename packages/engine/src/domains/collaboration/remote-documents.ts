import {
  ISSUE_DISPOSITIONS,
  ISSUE_KINDS,
  ISSUE_PROVENANCE_KINDS,
  ISSUE_RELATIONS,
  ISSUE_SEVERITIES,
} from "../../kernel/contracts.js";
import { z } from "zod";
import {
  githubId,
  githubOwner,
  githubRepo,
  issueRef,
  moveHandoffDocumentSchema,
  remoteProviderRecordId,
  sha256Digest,
  uuidId,
} from "../../kernel/move-handoff-document.js";
export { moveHandoffDocumentSchema };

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

function checkMatchesProviderId(
  provider: "linear" | "github",
  value: string,
  field: string,
  ctx: z.RefinementCtx,
  path: (string | number)[],
): void {
  const schema = provider === "github" ? githubId : uuidId;
  if (!schema.safeParse(value).success) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: provider === "github"
        ? `a GitHub ${field} must be a canonical base-10 numeric id`
        : `a Linear ${field} must be a lowercase UUID`,
    });
  }
}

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
    writerId: z.string().nullable(),
    capabilities: scopeCapabilities,
  }).strict(),
  z.object({ kind: z.enum(["unavailable", "scope-mismatch", "denied", "revoked", "unsafe-fidelity"]) }).strict(),
]);

const scopeCheck = z.object({
  scope: providerScope,
  journalIssueId: remoteProviderRecordId,
  audiencePolicy: audiencePolicy.optional(),
  checkedAt: rfc3339,
  outcome: scopeOutcome,
}).strict().superRefine((check, ctx) => {
  checkMatchesProviderId(check.scope.provider, check.journalIssueId, "journalIssueId", ctx, ["journalIssueId"]);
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

const issueSubject = z.object({ fields: mstarSubjectFields, ...subjectHistory }).strict();

const portableSubject = z
  .object({ issueRef, head: z.array(sha256Digest), fields: mstarSubjectFields, ...subjectHistory })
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
  status: z.enum(["planned", "active", "delivered", "dropped"]),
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
    project: snapshotProjectDocument.extend({ head: z.array(sha256Digest).nullable(), binding: providerScope }).strict(),
    issues: z.array(remoteIssue),
  })
  .strict();

const frozenEvent = z
  .object({
    version: z.literal(1),
    repoKey: z.string(),
    operationId: uuidId,
    parents: z.array(sha256Digest).describe("sorted unique content digests of the heads this event replaces"),
    change: z.union([
      z.object({ kind: z.literal("repository-replace"), milestones: z.array(milestoneDocument) }).strict(),
      z
        .object({
          kind: z.enum(["issue-create", "issue-adopt", "issue-replace"]),
          issueRef,
          mstar: issueSubject,
        })
        .strict(),
    ]),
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

/** `remote adopt-issue --input`: a `new` capture (title/project come from the provider) or a `retain` subject. */
export const remoteAdoptionDocumentSchema = z
  .union([
    z
      .object({
        version: z.literal(1),
        kind: z.literal("new"),
        capture: z
          .object({
            kind: z.enum(ISSUE_KINDS),
            severity: z.enum(ISSUE_SEVERITIES),
            impact: z.string(),
            acceptance: z.string(),
            owner: z.string().optional(),
            sourceIdentity: z.string(),
            rootCauseKey: z.string(),
            acceptanceKey: z.string(),
            occurrenceKey: z.string(),
            sourceKind: z.string(),
            location: z.string(),
            observedBehavior: z.string(),
            evidence: z.array(z.string()),
            discoveredAt: z.string(),
          })
          .strict(),
      })
      .strict(),
    z
      .object({
        version: z.literal(1),
        kind: z.literal("retain"),
        sourceIssue: z
          .object({ issueRef, fields: mstarSubjectFields, ...subjectHistory })
          .strict()
          .describe("the reviewed complete MStar subject (no head: that is an event-chain fact)"),
      })
      .strict(),
  ]);

const confirmedOutcome = z
  .object({ kind: z.literal("confirmed"), identity: providerIssueIdentity, recordId: remoteProviderRecordId, event: frozenEvent })
  .strict()
  .superRefine((value, ctx) => checkMatchesProviderId(value.identity.provider, value.recordId, "recordId", ctx, ["recordId"]));

const unconfirmedOutcome = z
  .object({ kind: z.literal("unconfirmed"), reason: z.enum(["no-response", "not-found", "ambiguous", "provider-unavailable"]) })
  .strict();

const observedConflictRecord = z
  .object({ identity: providerIssueIdentity, recordId: remoteProviderRecordId, event: frozenEvent })
  .strict()
  .superRefine((value, ctx) => checkMatchesProviderId(value.identity.provider, value.recordId, "recordId", ctx, ["recordId"]));

const conflictOutcome = z
  .object({
    kind: z.literal("conflict"),
    expectedHeads: z.array(sha256Digest),
    observedHeads: z.array(sha256Digest),
    observedRecords: z.array(observedConflictRecord),
  })
  .strict();

const notSentOutcome = z.object({ kind: z.literal("not-sent"), code: z.string() }).strict();

const receiptEnvelopeFields = {
  version: z.literal(1),
  selectorCommit: gitObjectId,
  generation: z.number().int().positive(),
  operationId: uuidId,
  attemptId: uuidId,
  requestHash: sha256Digest,
  observedAt: rfc3339,
};

/** `outbox-receipt --input`: the envelope plus one outcome arm, `not-sent` included. */
export const remoteReceiptDocumentSchema = z
  .object({
    ...receiptEnvelopeFields,
    outcome: z.union([confirmedOutcome, unconfirmedOutcome, conflictOutcome, notSentOutcome]),
  })
  .strict();

/**
 * `outbox-reconcile --input`: read-only recovery evidence under the attempt's original binding.
 * A reconciliation reports what a lookup SAW, so its document has no `not-sent` arm at all:
 * only the original host's own receipt can prove an attempt was never sent.
 */
export const remoteReconcileDocumentSchema = z
  .object({
    ...receiptEnvelopeFields,
    outcome: z.union([confirmedOutcome, unconfirmedOutcome, conflictOutcome]),
  })
  .strict();

const migrationIssueDocument = z
  .object({ issueRef, fields: mstarSubjectFields, ...subjectHistory })
  .strict()
  .describe("one issue as the provider journal carries it: identity, preserved fields and all five history members");

/**
 * `remote migrate-admit --input`: one migration manifest. Identity, timestamps, revision and history
 * are preserved; no operation ids travel in it (each item's id derives from migrationId + issueRef).
 */
export const remoteMigrationManifestSchema = z
  .object({
    version: z.literal(1),
    migrationId: uuidId,
    source: z
      .object({
        repoKey: z.string(),
        storeId: z.string(),
        epoch: z.number().int().positive(),
        revision: z.number().int().nonnegative().describe("the lane revision this one snapshot read"),
      })
      .strict(),
    milestones: z.array(milestoneDocument),
    issues: z.array(migrationIssueDocument),
  })
  .strict();

/** `remote migrate-receipt --input`: one batch attempt and its per-item receipts. */
export const remoteBatchReceiptDocumentSchema = z
  .object({
    version: z.literal(1),
    batchId: uuidId,
    attemptId: uuidId,
    receipts: z.array(remoteReceiptDocumentSchema).min(1),
  })
  .strict();

/** `outbox-resolve --input`: the reviewed replacement of one conflicted intent. */
export const remoteResolutionDocumentSchema = z
  .object({
    operationId: uuidId,
    operator: z.string(),
    reason: z.string(),
    event: frozenEvent.describe(
      "the replacement event in the frozen event's own shape, with a NEW operation id and parents citing every fork head",
    ),
  })
  .strict();

/** `outbox-dispatch --input`: the host-attested fork traversal a reviewed resolution's dispatch must carry. */
export const remoteForkObservationDocumentSchema = z
  .object({
    version: z.literal(1),
    selectorCommit: gitObjectId,
    generation: z.number().int().positive(),
    conflictOperationId: uuidId,
    asOf: rfc3339,
    coverage: z.literal("complete"),
    heads: z
      .array(z.object({ recordId: remoteProviderRecordId, issueRef, head: sha256Digest }).strict())
      .min(1),
  })
  .strict();

