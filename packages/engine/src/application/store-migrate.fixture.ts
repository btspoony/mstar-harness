import { MIGRATION_MANIFEST_VERSION, MIGRATION_VOCABULARY, type MigrationEntryMapping, type MigrationManifest } from "./store-migrate.js";

/** Test-only reviewed-manifest builder matching the shape a 6.0.0-rc.1 preview produced. */
export function reviewedManifestFixture(
  controlRoot: string,
  register: { project: string; relativePath: string; buckets: Record<string, Array<Record<string, unknown>>> },
): MigrationManifest {
  const mappings: MigrationEntryMapping[] = [];
  let openCount = 0;
  let closedCount = 0;
  for (const bucket of Object.keys(register.buckets).sort()) {
    for (const row of register.buckets[bucket] ?? []) {
      const entryId = typeof row.id === "string" ? row.id : "";
      const lifecycle = typeof row.lifecycle === "string" ? row.lifecycle : "open";
      const disposition = MIGRATION_VOCABULARY.lifecycle[lifecycle] ?? "open";
      if (disposition === "open") openCount += 1;
      else closedCount += 1;
      mappings.push({
        source: { registerPath: register.relativePath, project: register.project, bucket, entryId },
        classification: "issue",
        rationale: null,
        disposition,
        severity: MIGRATION_VOCABULARY.severity[String(row.severity)] ?? "medium",
        kind: MIGRATION_VOCABULARY.kind,
        proposedIssueId: `I-${String(mappings.length + 1).padStart(6, "0")}`,
        legacy: {
          lifecycle: typeof row.lifecycle === "string" ? row.lifecycle : null,
          decision: typeof row.decision === "string" ? row.decision : null,
          severity: typeof row.severity === "string" ? row.severity : null,
          closedAt: typeof row.closed_at === "string" ? row.closed_at : null,
        },
        legacyJson: JSON.stringify(row),
      });
    }
  }
  return {
    version: MIGRATION_MANIFEST_VERSION,
    controlRoot,
    sources: [
      {
        project: register.project,
        relativePath: register.relativePath,
        sha256: "synthetic-source-input",
        bytes: Buffer.byteLength(JSON.stringify({ entries: register.buckets }), "utf8"),
        entryCount: mappings.length,
        openCount,
        closedCount,
      },
    ],
    sourceSetDigest: "synthetic-source-set-input",
    mappings,
    unresolved: [],
    vocabulary: MIGRATION_VOCABULARY,
    retirement: {
      registers: [
        { project: register.project, relativePath: register.relativePath, sha256: "synthetic-source-input" },
      ],
    },
    blocksApply: false,
  };
}
