import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { assertIssueRef, initializeCollaborationStore, readCollaborationStage, writeCollaborationStage } from "../kernel/collaboration-store.js";
import { computeIdentityKey } from "../kernel/contracts.js";
import { MIGRATION_MANIFEST_VERSION, MIGRATION_VOCABULARY, applyStoreMigration, planStoreMigration, StoreMigrationError, type MigrationEntryMapping, type MigrationManifest } from "./store-migrate.js";
import { initializeStore } from "../kernel/store-db.js";
import type { StoreContext } from "../kernel/store-db.js";
import { captureIssue } from "./issue-use-cases.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-store-migrate-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const LANE_HOME = join(ROOT, "lane-home");
mkdirSync(LANE_HOME, { recursive: true });
let laneHomeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  laneHomeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => LANE_HOME);
});
afterAll(() => {
  laneHomeSpy?.mockRestore();
});

type Fixture = { context: StoreContext; harness: string; checkout: string };

let repoSequence = 0;

function freshWorkspace(name: string): Fixture {
  const checkout = mkdtempSync(join(ROOT, name));
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${repoSequence++}\n`);
  const harness = join(checkout, ".mstar");
  mkdirSync(harness, { recursive: true });
  return { context: { harnessDir: harness, checkoutRoot: checkout }, harness, checkout };
}

function laneLocation(context: StoreContext) {
  return resolveCollaborationLocation(context);
}

function write(harness: string, relativePath: string, text: string): void {
  const absolute = join(harness, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, text.endsWith("\n") ? text : `${text}\n`);
}

function writeRegister(harness: string, project: string, doc: unknown): void {
  write(harness, join("projects", project, "residuals.json"), JSON.stringify(doc, null, 2));
}

/** One valid register entry; individual fields are dropped by the callers that need a missing-field row. */
function entry(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "R1",
    title: "Fix the flaky gate",
    severity: "high",
    source: "qc1.md",
    scope: "plan-scope",
    decision: "defer",
    owner: "pm",
    target: "next-iteration",
    tracking: "issue",
    source_plan: "plan-2026-09-01",
    registered_at: "2026-09-01",
    ...overrides,
  };
}

/**
 * Test-only reviewed-manifest builder: builds an explicit manifest from the
 * fixture's register files, matching the reviewed shape a 6.0.0-rc.1 preview
 * would have produced. Production discovery is retired and reads nothing.
 * see docs/migration-6.0.md
 */
function reviewedManifest(fixture: Fixture): MigrationManifest {
  const projectsRoot = join(fixture.harness, "projects");
  const projects = existsSync(projectsRoot)
    ? readdirSync(projectsRoot, { withFileTypes: true })
        .filter((dirent) => dirent.isDirectory() && !dirent.isSymbolicLink())
        .map((dirent) => dirent.name)
        .sort()
    : [];
  const sources: MigrationManifest["sources"] = [];
  const mappings: MigrationEntryMapping[] = [];
  const unresolved: MigrationManifest["unresolved"] = [];
  const rawRows: { source: MigrationEntryMapping["source"]; entry: Record<string, unknown> }[] = [];
  let issueIndex = 0;
  for (const project of projects) {
    const relativePath = `${project}/residuals.json`;
    const file = join(projectsRoot, relativePath);
    const text = readFileSync(file, "utf8");
    const doc = JSON.parse(text) as { entries?: Record<string, unknown[]> };
    let openCount = 0;
    let closedCount = 0;
    for (const bucket of Object.keys(doc.entries ?? {}).sort()) {
      for (const raw of doc.entries?.[bucket] ?? []) {
        const row = raw as Record<string, unknown>;
        const entryId = typeof row.id === "string" ? row.id : "";
        rawRows.push({
          source: { registerPath: relativePath, project, bucket, entryId },
          entry: row,
        });
        const lifecycle = typeof row.lifecycle === "string" ? row.lifecycle : "open";
        if (lifecycle === "open" || lifecycle === "resolved" || lifecycle === "wont-fix") {
          if (lifecycle === "open") openCount += 1;
          else closedCount += 1;
        }
      }
    }
    sources.push({
      project,
      relativePath,
      sha256: "synthetic-source-input",
      bytes: Buffer.byteLength(text, "utf8"),
      entryCount: openCount + closedCount,
      openCount,
      closedCount,
    });
  }
  rawRows.sort(
    (a, b) =>
      a.source.project.localeCompare(b.source.project) ||
      a.source.registerPath.localeCompare(b.source.registerPath) ||
      a.source.bucket.localeCompare(b.source.bucket) ||
      a.source.entryId.localeCompare(b.source.entryId),
  );
  for (const { source, entry: row } of rawRows) {
    const required = ["id", "title", "severity", "source", "scope", "decision", "owner", "target", "tracking"];
    const missing = required.filter((field) => typeof row[field] !== "string" || (row[field] as string).trim() === "");
    const historyOnly = missing.length > 0 && missing.every((field) => field === "tracking" || field === "target");
    if (missing.length > 0 && !historyOnly) {
      unresolved.push({ code: "missing-field", source, detail: `missing: ${missing.join(", ")}` });
      continue;
    }
    const lifecycle = typeof row.lifecycle === "string" ? row.lifecycle : "open";
    const disposition = MIGRATION_VOCABULARY.lifecycle[lifecycle] ?? "open";
    const severity = MIGRATION_VOCABULARY.severity[String(row.severity)] ?? "medium";
    const classification = historyOnly ? "history" : "issue";
    if (classification === "issue") issueIndex += 1;
    mappings.push({
      source,
      classification,
      rationale: historyOnly ? "entry is missing tracking/target \u2014 history only" : null,
      disposition,
      severity,
      kind: MIGRATION_VOCABULARY.kind,
      proposedIssueId: classification === "issue" ? `I-${String(issueIndex).padStart(6, "0")}` : "",
      legacy: {
        lifecycle: typeof row.lifecycle === "string" ? row.lifecycle : null,
        decision: typeof row.decision === "string" ? row.decision : null,
        severity: typeof row.severity === "string" ? row.severity : null,
        closedAt: typeof row.closed_at === "string" ? row.closed_at : null,
      },
      legacyJson: JSON.stringify(row),
    });
  }
  return {
    version: MIGRATION_MANIFEST_VERSION,
    controlRoot: fixture.harness,
    sources,
    sourceSetDigest: "synthetic-source-set-input",
    mappings,
    unresolved,
    vocabulary: MIGRATION_VOCABULARY,
    retirement: {
      registers: sources.map((source) => ({ project: source.project, relativePath: source.relativePath, sha256: source.sha256 })),
    },
    blocksApply: unresolved.length > 0,
  };
}

function dbFilesUnder(dir: string): string[] {
  const found: string[] = [];
  if (!existsSync(dir)) return found;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (/\.(db|db-wal|db-shm)$/.test(name)) found.push(full);
  }
  return found;
}

async function laneRows(context: StoreContext, sql: string, ...params: Array<string | number>): Promise<Record<string, unknown>[]> {
  return readCollaborationStage(laneLocation(context), ({ db }) => db.prepare(sql).all(...params) as Record<string, unknown>[]);
}

async function laneRow(context: StoreContext, sql: string, ...params: Array<string | number>): Promise<Record<string, unknown> | undefined> {
  return readCollaborationStage(laneLocation(context), ({ db }) => db.prepare(sql).get(...params) as Record<string, unknown> | undefined);
}

async function stageTwoAuthority(context: StoreContext): Promise<void> {
  (await initializeStore(context)).close();
  const location = laneLocation(context);
  if (!existsSync(location.dbPath)) await initializeCollaborationStore(location);
}

async function createStagedApplyFixture(name: string): Promise<Fixture & { manifest: MigrationManifest }> {
  const fixture = freshWorkspace(name);
  writeRegister(fixture.harness, "_default", {
    entries: {
      "plan-alpha": [
        entry({ id: "R1", severity: "critical", decision: "defer" }),
        entry({ id: "R2", lifecycle: "resolved", decision: "accept", closed_at: "2026-09-02", closure_note: "fixed" }),
      ],
    },
  });
  writeRegister(fixture.harness, "engine", {
    entries: { "plan-alpha": [entry({ id: "R1", severity: "medium" })] },
  });
  await stageTwoAuthority(fixture.context);
  const manifest = reviewedManifest(fixture);
  return { ...fixture, manifest };
}

describe("store-migrate retirement", () => {
  test("planStoreMigration refuses named retirement with the rc.1 bridge recovery and reads no register", async () => {
    const { context, harness } = freshWorkspace("retired-");
    writeRegister(harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1" })] } });
    const before = readFileSync(join(harness, "projects", "_default", "residuals.json"), "utf8");

    try {
      await planStoreMigration(context);
      throw new Error("expected planStoreMigration to refuse the retired discovery");
    } catch (error) {
      expect(error).toBeInstanceOf(StoreMigrationError);
      const failure = error as StoreMigrationError;
      expect(failure.code).toBe("store.migration-retired");
      expect(failure.message).toContain("no legacy register was read or changed");
      expect(failure.recovery).toContain("5.x or 6.0.0-rc.1");
      expect(failure.recovery).toContain("mstar store migrate");
      expect(failure.recovery).toContain("6.0.0-rc.2");
    }
    expect(readFileSync(join(harness, "projects", "_default", "residuals.json"), "utf8")).toBe(before);
    expect(dbFilesUnder(harness)).toEqual([]);
  });
});

describe("store-migrate apply", () => {
  test("apply stages the reviewed manifest in the v12 lane and an identical rerun replays the same IDs", async () => {
    const { context, manifest } = await createStagedApplyFixture("apply-replay-");

    const receipt = await applyStoreMigration(context, manifest);
    expect(receipt.replayed).toBe(false);
    expect(receipt.phase).toBe("applied");
    expect(receipt.counts.issues).toBe(3);
    expect(receipt.counts.created).toBe(3);
    expect(receipt.counts.updated).toBe(0);
    expect(receipt.counts.open).toBe(2);
    expect(receipt.counts.closed).toBe(1);

    const issueColumns = await laneRows(context, "pragma table_info(issues)");
    expect(issueColumns.map((row) => row.name)).not.toContain("project_id");
    const issues = await laneRows(context, "select id, disposition, severity, identity_key from issues order by id");
    expect(issues.map((row) => row.id)).toEqual(receipt.issueIds.map((entry) => entry.issueId).sort());
    const defaultR1 = issues.find((row) => row.id === receipt.issueIds.find((item) => item.source.project === "_default" && item.source.entryId === "R1")!.issueId)!;
    expect(defaultR1.identity_key).toBe(
      computeIdentityKey(
        "legacy|_default|plan-alpha|R1",
        "legacy-register",
        "defer",
      ),
    );
    expect(await laneRows(context, "select id from occurrences where imported = 1")).toHaveLength(3);
    expect(await laneRows(context, "select distinct origin from provenance where kind='migration'")).toEqual([{ origin: "unscoped" }]);
    expect(await laneRows(context, "select legacy_project from provenance where kind='migration' order by legacy_project")).toEqual([
      { legacy_project: "_default" },
      { legacy_project: "_default" },
      { legacy_project: "engine" },
    ]);
    const transitions = await laneRows(context, "select to_disposition, occurred_at from issue_transitions where imported = 1");
    expect(transitions).toHaveLength(1);
    expect(transitions[0]!.to_disposition).toBe("resolved");
    expect(transitions[0]!.occurred_at).toBe("2026-09-02");

    const refs = await laneRows(context, "select issue_ref from issues order by id");
    for (const row of refs) {
      if (typeof row.issue_ref !== "string") throw new Error("an imported issue has no issue_ref");
      assertIssueRef(row.issue_ref);
    }
    expect(new Set(refs.map((row) => row.issue_ref)).size).toBe(refs.length);

    const replay = await applyStoreMigration(context, manifest);
    expect(replay.replayed).toBe(true);
    expect(replay.issueIds).toEqual(receipt.issueIds);
    expect(replay.counts.issues).toBe(receipt.counts.issues);
    expect(replay.counts.created).toBe(0);
    expect(replay.storeRevision).toBe(receipt.storeRevision);
  });

  test("apply refuses a manifest whose source and retirement sets disagree", async () => {
    const { context, manifest } = await createStagedApplyFixture("source-set-");
    const mismatched: MigrationManifest = {
      ...manifest,
      retirement: { ...manifest.retirement, registers: manifest.retirement.registers.slice(1) },
    };
    await expect(applyStoreMigration(context, mismatched)).rejects.toMatchObject({ code: "store.migration-source-changed" });
  });

  test("reconciliation to closed inserts the imported terminal transition and back to open removes it", async () => {
    const fixture = freshWorkspace("reconcile-");
    await stageTwoAuthority(fixture.context);
    writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1" })] } });
    const manifest = reviewedManifest(fixture);
    const first = await applyStoreMigration(fixture.context, manifest);
    const issueId = first.issueIds[0]!.issueId;

    writeRegister(fixture.harness, "_default", {
      entries: { "plan-alpha": [entry({ id: "R1", lifecycle: "resolved", decision: "accept", closed_at: "2026-09-05", closure_note: "done" })] },
    });
    const revised = reviewedManifest(fixture);
    const second = await applyStoreMigration(fixture.context, revised);
    expect(second.counts.updated).toBe(1);
    expect(second.issueIds[0]!.issueId).toBe(issueId);
    let rows = await laneRows(fixture.context, "select to_disposition, occurred_at from issue_transitions where issue_id = ? and imported = 1", issueId);
    expect(rows).toEqual([{ to_disposition: "resolved", occurred_at: "2026-09-05" }]);

    writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1", decision: "reopen" })] } });
    const reopened = reviewedManifest(fixture);
    await applyStoreMigration(fixture.context, reopened);
    const issue = await laneRow(fixture.context, "select disposition, closed_at from issues where id = ?", issueId);
    expect(issue).toMatchObject({ disposition: "open", closed_at: null });
    rows = await laneRows(fixture.context, "select id from issue_transitions where issue_id = ? and imported = 1", issueId);
    expect(rows).toEqual([]);
  });

  test("a removed source row refuses reconciliation instead of blind deletion", async () => {
    const { context, manifest } = await createStagedApplyFixture("removed-row-");
    await applyStoreMigration(context, manifest);
    const reduced = { ...manifest, mappings: manifest.mappings.slice(1) };
    await expect(applyStoreMigration(context, reduced)).rejects.toMatchObject({ code: "store.migration-row-removed" });
  });

  test("history rows persist on the receipt without allocating issues; replay and history\u2192issue re-review stay stable", async () => {
    const fixture = freshWorkspace("history-apply-");
    await stageTwoAuthority(fixture.context);
    writeRegister(fixture.harness, "_default", {
      entries: {
        "plan-alpha": [
          entry({ id: "R1", severity: "critical", decision: "defer" }),
          entry({ id: "H1", tracking: undefined, lifecycle: "wont-fix", decision: "risk-accepted" }),
        ],
      },
    });
    const manifest = reviewedManifest(fixture);
    expect(manifest.blocksApply).toBe(false);
    const first = await applyStoreMigration(fixture.context, manifest);
    expect(first.counts.issues).toBe(1);
    expect(first.counts.history).toBe(1);
    expect(first.issueIds).toHaveLength(1);
    expect(first.historyRows).toHaveLength(1);
    expect(first.historyRows[0]!.classification).toBe("history");
    expect(first.historyRows[0]!.rationale).toContain("history only");
    expect(JSON.parse(first.historyRows[0]!.legacyJson).id).toBe("H1");

    const replay = await applyStoreMigration(fixture.context, manifest);
    expect(replay.replayed).toBe(true);
    expect(replay.historyRows).toEqual(first.historyRows);

    writeRegister(fixture.harness, "_default", {
      entries: { "plan-alpha": [entry({ id: "R1", severity: "critical", decision: "defer" }), entry({ id: "H1" })] },
    });
    const revised = reviewedManifest(fixture);
    const second = await applyStoreMigration(fixture.context, revised);
    expect(second.counts.issues).toBe(2);
    expect(second.counts.history).toBe(0);
    expect(second.issueIds.find((row) => row.source.entryId === "R1")!.issueId).toBe(first.issueIds[0]!.issueId);
    expect(second.issueIds.find((row) => row.source.entryId === "H1")).toBeDefined();
  });

  test("re-classifying an imported issue as history refuses instead of demoting it", async () => {
    const fixture = freshWorkspace("history-demote-");
    await stageTwoAuthority(fixture.context);
    writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1", severity: "critical", decision: "defer" })] } });
    await applyStoreMigration(fixture.context, reviewedManifest(fixture));

    writeRegister(fixture.harness, "_default", {
      entries: { "plan-alpha": [entry({ id: "R1", severity: "critical", decision: "defer", tracking: undefined })] },
    });
    await expect(applyStoreMigration(fixture.context, reviewedManifest(fixture))).rejects.toMatchObject({
      code: "store.migration-manifest-invalid",
    });
  });

  test("a history mapping without a reviewed rationale refuses apply", async () => {
    const fixture = freshWorkspace("history-rationale-");
    writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "H1", tracking: undefined })] } });
    const manifest = reviewedManifest(fixture);
    const unrationalized = {
      ...manifest,
      mappings: manifest.mappings.map((mapping) => ({ ...mapping, rationale: null })),
    };
    await expect(applyStoreMigration(fixture.context, unrationalized)).rejects.toMatchObject({
      code: "store.migration-manifest-invalid",
    });
  });

  test("an injected mid-import failure rolls back the whole apply", async () => {
    const { context, manifest } = await createStagedApplyFixture("rollback-");
    await expect(
      applyStoreMigration(context, manifest, {
        beforeRow: (index) => {
          if (index === 1) throw new Error("induced migration failure after 1 imported row(s)");
        },
      }),
    ).rejects.toThrow(/induced migration failure/);
    expect(await laneRows(context, "select id from issues")).toEqual([]);
    expect(await laneRows(context, "select id from occurrences")).toEqual([]);
    const receipt = await applyStoreMigration(context, manifest);
    expect(receipt.replayed).toBe(false);
    expect(receipt.counts.issues).toBe(3);
  });

  test("a staged apply blocks ordinary issue mutations", async () => {
    const { context, manifest } = await createStagedApplyFixture("staged-block-");
    await applyStoreMigration(context, manifest);
    await expect(
      captureIssue(context, {
        title: "New finding after migration",
        kind: "bug",
        severity: "high",
        impact: "blocks activation",
        acceptance: "no longer reproduces",
        sourceIdentity: "qc/late.md",
        rootCauseKey: "late-root-cause",
        acceptanceKey: "fixed",
        occurrenceKey: "run-late-1",
        sourceKind: "qc",
        location: "packages/engine/src/application/store-migrate.ts:1",
        observedBehavior: "would bypass the staged barrier",
        evidence: ["proof"],
        discoveredAt: "2026-09-18T00:00:00.000Z",
      } as never, { operationId: "op-late-1", actor: "project-manager" }),
    ).rejects.toMatchObject({ code: "collaboration.not-active" });
  });

  test("apply refuses an active lane and a lane staged by the reviewed cutover", async () => {
    const published = await createStagedApplyFixture("lane-published-");
    await applyStoreMigration(published.context, published.manifest);
    const target = laneLocation(published.context);
    await writeCollaborationStage(target, ({ db }) => {
      db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run("2026-11-21T00:00:00.000Z");
    });
    await expect(applyStoreMigration(published.context, published.manifest)).rejects.toMatchObject({
      code: "store.migration-active-store",
    });

    const cutover = await createStagedApplyFixture("lane-cutover-staged-");
    const location = laneLocation(cutover.context);
    await initializeCollaborationStore(location);
    await writeCollaborationStage(location, ({ db }) => {
      db.prepare(
        "insert into cutover_publications(manifest_id, phase, source_store_id, source_epoch, source_schema_version, " +
          "source_revision, manifest_digest, target_store_id, target_epoch, verified_at) " +
          "values ('cutover-manifest', 'verified', 'source-store', 1, 21, 3, 'digest', 'target-store', 1, ?)",
      ).run("2026-11-21T00:00:00.000Z");
    });
    await expect(applyStoreMigration(cutover.context, cutover.manifest)).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
  });
});
