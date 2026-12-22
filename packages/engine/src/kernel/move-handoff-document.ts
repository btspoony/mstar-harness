import { z } from "zod";

/**
 * `issue move --input` (and the `--out` handoff): the exchange document one
 * checkout hands the other. The published shape lives in the kernel because
 * the command catalogue must build this descriptor without initializing the
 * collaboration domain; the runtime parser stays the authority (it also proves
 * the digest), so this publishes the shape, not a second gate.
 *
 * `payloadJson`/`stagedCounts` travel as the frozen serialized strings the
 * receiving side re-hashes and re-parses, exactly as the runtime
 * `moveDocumentOf` proves them; `route` is the recorded topology that decides
 * which half a discard may release.
 *
 * The identifier shapes below are shared with the collaboration record family:
 * `domains/collaboration/remote-documents.ts` imports them from here, so each
 * still has exactly one definition.
 */
export const uuidId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "a lowercase UUID");
export const githubId = z.string().regex(/^[1-9][0-9]{0,19}$/, "a canonical base-10 GitHub numeric id");
export const remoteProviderRecordId = z.union([uuidId, githubId]);
export const githubOwner = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/, "a normalized lowercase GitHub owner login");
export const githubRepo = z
  .string()
  .regex(/^[a-z0-9._-]{1,100}$/, "a normalized lowercase GitHub repository name")
  .refine((value) => value !== "." && value !== ".." && !value.endsWith(".git"), "must not be '.', '..', or end with '.git'");
export const sha256Digest = z.string().regex(/^[0-9a-f]{64}$/, "a canonical lowercase SHA-256 digest");
export const issueRef = z.string().regex(/^mstar:issue:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "a portable mstar:issue:<uuid> reference");

export const moveHandoffDocumentSchema = z
  .object({
    version: z.literal(1),
    phase: z.enum(["request", "staged", "switch", "admission"]),
    route: z.enum(["local-remote", "remote-local", "remote-unknown"]),
    operationId: uuidId,
    issueRef,
    sourceAuthority: z.string(),
    destinationAuthority: z.string(),
    actor: z.string(),
    reason: z.string(),
    payloadJson: z.string(),
    payloadDigest: sha256Digest,
    stagedCounts: z.string(),
    sourceStoreId: z.string(),
    sourceEpoch: z.number().int().positive(),
    sourceIssueId: z.string().nullable(),
    destinationIssueId: remoteProviderRecordId.nullable(),
    confirmation: z
      .object({
        operationId: uuidId,
        providerIssueId: remoteProviderRecordId,
        counts: z
          .object({
            occurrences: z.number().int().nonnegative(),
            issueTransitions: z.number().int().nonnegative(),
            provenance: z.number().int().nonnegative(),
            relations: z.number().int().nonnegative(),
          })
          .strict(),
      })
      .strict()
      .nullable(),
  })
  .strict();
