/**
 * CLI `mstar catalog` -- subprocess tests against the built bundle (P2).
 *
 * Exercises the shipped entry point: the discovery proposal, the reviewed
 * import transport, its blocking rules, the export round trip through a second
 * clone, and the exit-code contract (0 success / 1 refusal / 2 usage). Does not
 * test field forwarding or source strings.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ensureCollaborationAuthority, initializeStore, readExecutionState } from "@mstar-harness/engine";
import { writeFixtureRepoId } from "./harness";

const CLI_ROOT = resolve(import.meta.dir, "..");
const BUNDLE = join(CLI_ROOT, "dist/mstar-harness.js");
const NODE_BIN = process.env.NODE_BIN ?? "node";

interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function cliEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === "MSTAR_HARNESS_DIR" || key === "MSTAR_CONTROL_ROOT" || key === "SDD_DIR") continue;
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/** Run the shipped bundle inside `cwd` (`bun` shebang launch, or explicit node). */
function runCli(args: string[], cwd: string, launcher: "bun" | "node" = "bun"): RunResult {
  const argv = launcher === "node" ? [NODE_BIN, BUNDLE, ...args] : [BUNDLE, ...args];
  const proc = spawnSync(argv[0]!, argv.slice(1), { cwd, env: cliEnv(), encoding: "utf8" });
  return { exitCode: proc.status, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

function jsonOf(result: RunResult): Record<string, unknown> {
  try {
    return JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`expected JSON stdout, got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
  }
}

function write(harness: string, relativePath: string, text: string): string {
  const absolute = join(harness, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, text.endsWith("\n") ? text : `${text}\n`);
  return absolute;
}

/** why: A temp workspace: a real Git main worktree whose `.mstar` harness root
 * holds an active store — the fixed-root resolver derives it from cwd. */
async function harnessFixture(name: string): Promise<{ workspace: string; harness: string }> {
  const root = mkdtempSync(join(tmpdir(), `mstar-catalog-cli-${name}`));
  roots.push(root);
  const workspace = join(root, "ws");
  mkdirSync(workspace, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: workspace });
  writeFixtureRepoId(workspace);
  execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: workspace });
  const harness = join(workspace, ".mstar");
  mkdirSync(harness, { recursive: true });
  const handle = await initializeStore({ harnessDir: harness });
  handle.close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { workspace, harness };
}

const ITERATIONS_README = [
  "# Iterations",
  "",
  "Human narrative about the iteration program stays here.",
  "",
  "| Iteration | Path | Description | Status |",
  "|-----------|------|-------------|--------|",
  "| `iter-alpha` | [`iter-alpha/`](iter-alpha/) | Alpha iteration package | `active` |",
].join("\n");

const KNOWLEDGE_BODY = ["---", "category: patterns", "---", "", "# Guard pattern notes", "", "Body text."].join("\n");

const PACKAGE_README = [
  "# iter-alpha",
  "",
  "Package narrative stays.",
  "",
  "## Documents",
  "",
  "| Document | Kind | Description | Status |",
  "|----------|------|-------------|--------|",
  "| [delivery-compass.md](delivery-compass.md) | compass | Delivery scope | active |",
  "| [guides/notes.md](guides/notes.md) | guide | Working notes | active |",
].join("\n");

async function populatedFixture(name: string): Promise<{ workspace: string; harness: string }> {
  const fixture = await harnessFixture(name);
  write(fixture.harness, "iterations/README.md", ITERATIONS_README);
  write(fixture.harness, "iterations/iter-alpha/README.md", PACKAGE_README);
  write(fixture.harness, "iterations/iter-alpha/delivery-compass.md", ["---", "iteration_id: iter-alpha", "---", "", "# iter-alpha Delivery Compass"].join("\n"));
  write(fixture.harness, "iterations/iter-alpha/guides/notes.md", "# Working notes");
  write(join(fixture.workspace, ".agents"), "knowledge/patterns/guard.md", KNOWLEDGE_BODY);
  write(fixture.harness, "specs/notes/README.md", "# Ordinary README inside a walked root");
  write(fixture.harness, "specs/INSTALL.md", "# Install notes");
  return fixture;
}

beforeAll(() => {
  if (existsSync(BUNDLE)) chmodSync(BUNDLE, 0o755);
});

const IMPORT_OPERATION = ["--actor", "project-manager", "--operation-id", "imp-cli-1"];

describe("mstar catalog discover", () => {
  test("prints the proposal with its unknowns and writes a reviewable plan file", async () => {
    const { workspace, harness } = await populatedFixture("discover-");
    const planPath = join(workspace, "plan.json");

    const result = runCli(["catalog", "discover", "--out", planPath], workspace);
    expect(result.exitCode).toBe(0);
    const envelope = jsonOf(result);
    expect(envelope).toMatchObject({ command: "catalog.discover", status: "ok", code: "catalog.discover.ok" });
    const plan = JSON.parse(readFileSync(planPath, "utf8")) as {
      version: number;
      entities: { relativePath: string; idAssigned: boolean }[];
      unknowns: { code: string }[];
      retirementSections: { rootKind: string; relativePath: string; startLine: number; endLine: number; preservedLines: number }[];
      conflicts: unknown[];
      links: unknown[];
    };
    expect(plan.version).toBe(1);
    expect(plan.conflicts).toEqual([]);
    expect(plan.entities.map((entity) => entity.relativePath)).toContain("patterns/guard.md");
    expect(plan.entities.some((entity) => entity.relativePath === "notes/README.md" || entity.relativePath === "INSTALL.md")).toBe(false);
    expect(plan.unknowns.map((unknown) => unknown.code)).toContain("identity");
    // Only the two recognized index tables are proposed for retirement; the
    // narrative above the iteration table stays outside the retired range.
    expect(plan.retirementSections.map((section) => `${section.rootKind}:${section.relativePath}`).sort()).toEqual([
      "iterations:README.md",
      "iterations:iter-alpha/README.md",
    ]);
    const iterationSection = plan.retirementSections.find((section) => section.relativePath === "README.md")!;
    expect(iterationSection.startLine).toBe(5);
    expect(iterationSection.endLine).toBe(7);
    expect(iterationSection.preservedLines).toBe(4);
    // `discover` is read-only: nothing was registered.
    const stored = jsonOf(runCli(["catalog", "list"], workspace));
    expect((stored.data as { total: number }).total).toBe(0);
  });

  test("help exits 0 and an unknown flag exits 2 with a usage payload", async () => {
    const { workspace } = await harnessFixture("usage-");
    const help = runCli(["catalog", "discover", "--help"], workspace);
    expect(help.exitCode).toBe(0);

    const usage = runCli(["catalog", "discover", "--nope"], workspace);
    expect(usage.exitCode).toBe(2);
    expect(jsonOf(usage)).toMatchObject({ command: "catalog.discover", status: "usage", code: "command.invalid-input" });

    const nodeUsage = runCli(["catalog", "discover", "--nope"], workspace, "node");
    expect(nodeUsage.exitCode).toBe(2);
  });
});

describe("mstar catalog import", () => {
  test("applies a reviewed plan, and its export round-trips into a second clone without an execution session", async () => {
    const { workspace } = await populatedFixture("import-");
    const planPath = join(workspace, "plan.json");
    expect(runCli(["catalog", "discover", "--out", planPath], workspace).exitCode).toBe(0);

    const imported = runCli(["catalog", "import", "--plan", planPath, ...IMPORT_OPERATION], workspace);
    expect(imported.exitCode).toBe(0);
    const receipt = jsonOf(imported).data as { operationId: string; entities: { id: string }[]; links: { relation: string }[] };
    expect(receipt.operationId).toBe("imp-cli-1");
    expect(receipt.entities.length).toBeGreaterThan(0);

    const listed = jsonOf(runCli(["catalog", "list"], workspace)).data as { total: number; items: { id: string }[] };
    expect(listed.total).toBe(receipt.entities.length);
    const shown = jsonOf(runCli(["catalog", "show", "document", listed.items.find((item) => item.id.startsWith("doc-"))!.id], workspace)).data as {
      entity: { present: boolean; documentKind: string };
    };
    expect(shown.entity.present).toBe(true);
    expect(shown.entity.documentKind).toBe("knowledge");

    // Export is versioned transport carrying ids, relations and revisions.
    const exportPath = join(workspace, "catalog-export.json");
    const exported = runCli(["catalog", "export", "--out", exportPath], workspace);
    expect(exported.exitCode).toBe(0);
    const payload = JSON.parse(readFileSync(exportPath, "utf8")) as {
      version: number;
      entities: { id: string; revision: number; rootKind: string; relativePath: string; kind: string; documentKind: string | null; title: string; description: string | null; lifecycle: string; registeredAt: string; updatedAt: string; sourceHash: string | null }[];
      links: { fromId: string; relation: string; toId: string }[];
    };
    expect(payload.version).toBe(1);
    expect(payload.entities.length).toBe(receipt.entities.length);
    // Relations bump the revision of their source row: export carries real
    // provenance, and the clone's import does not copy it as local state.
    expect(Math.max(...payload.entities.map((entity) => entity.revision))).toBeGreaterThan(1);

    // A second clone holding the same tracked bodies re-imports the payload by
    // its ids and relations.
    const clone = await populatedFixture("import-clone-");
    const clonePlan = join(clone.workspace, "plan.json");
    expect(runCli(["catalog", "discover", "--out", clonePlan], clone.workspace).exitCode).toBe(0);
    const dryRun = runCli(["catalog", "import", "--inputs", exportPath, ...IMPORT_OPERATION, "--dry-run"], clone.workspace);
    expect(dryRun.exitCode).toBe(0);
    expect((jsonOf(dryRun).data as { importable: boolean }).importable).toBe(true);

    const cloneImport = runCli(["catalog", "import", "--inputs", exportPath, ...IMPORT_OPERATION], clone.workspace);
    expect(cloneImport.exitCode).toBe(0);
    const cloneReceipt = jsonOf(cloneImport).data as { entities: { id: string; revision: number }[]; links: { fromId: string; relation: string; toId: string }[] };
    expect(cloneReceipt.entities.map((entity) => entity.id).sort()).toEqual(payload.entities.map((entity) => entity.id).sort());
    expect(cloneReceipt.entities.every((entity) => entity.revision === 1)).toBe(true);
    expect(cloneReceipt.links).toEqual(payload.links);
    expect(cloneReceipt.links.length).toBeGreaterThan(0);

    // No workflow session, no root registration: import is catalog-only. The
    // clone's ACTIVE authority stays empty — import never opens an execution
    // session or registers a workflow.
    expect(readdirSync(clone.harness)).not.toContain("workflows");
    expect(readdirSync(clone.harness)).not.toContain("status.json");
    const cloneState = await readExecutionState({ harnessDir: clone.harness });
    expect(cloneState.data.workflows).toEqual([]);
    expect(cloneState.data.root.workflows).toEqual([]);
  }, 30000);

  test("a conflicting plan is refused and writes nothing", async () => {
    const { workspace, harness } = await populatedFixture("conflict-");
    write(
      harness,
      "iterations/README.md",
      ITERATIONS_README.replace("[`iter-alpha/`](iter-alpha/)", "[`iter-alpha-old/`](iter-alpha-old/)"),
    );
    const planPath = join(workspace, "plan.json");
    expect(runCli(["catalog", "discover", "--out", planPath], workspace).exitCode).toBe(0);
    const plan = JSON.parse(readFileSync(planPath, "utf8")) as { conflicts: { field: string }[] };
    expect(plan.conflicts.map((conflict) => conflict.field)).toContain("path");

    const refused = runCli(["catalog", "import", "--plan", planPath, ...IMPORT_OPERATION], workspace);
    expect(refused.exitCode).toBe(1);
    expect(jsonOf(refused)).toMatchObject({ command: "catalog.import", status: "refused", code: "catalog.import-conflict" });
    expect((jsonOf(runCli(["catalog", "list"], workspace)).data as { total: number }).total).toBe(0);
  });

  test("edited source remains importable after review without a content seal", async () => {
    const { workspace, harness } = await populatedFixture("drift-");
    const planPath = join(workspace, "plan.json");
    expect(runCli(["catalog", "discover", "--out", planPath], workspace).exitCode).toBe(0);

    write(join(workspace, ".agents"), "knowledge/patterns/guard.md", ["# Guard pattern notes", "", "Edited after the review."].join("\n"));

    const dryRun = runCli(["catalog", "import", "--plan", planPath, ...IMPORT_OPERATION, "--dry-run"], workspace);
    expect(dryRun.exitCode).toBe(0);
    expect(jsonOf(dryRun)).toMatchObject({ command: "catalog.import", status: "ok" });
    const verification = jsonOf(dryRun).data as { importable: boolean; drift: { sourceKey: string; state: string }[] };
    expect(verification.importable).toBe(true);
    expect(verification.drift).toEqual([
      expect.objectContaining({ sourceKey: "knowledge:patterns/guard.md", state: "changed" }),
    ]);

    const imported = runCli(["catalog", "import", "--plan", planPath, ...IMPORT_OPERATION], workspace);
    expect(imported.exitCode).toBe(0);
    expect(jsonOf(imported)).toMatchObject({ command: "catalog.import", status: "ok" });
    const listed = jsonOf(runCli(["catalog", "list"], workspace)).data as {
      items: { rootKind: string; relativePath: string; documentKind: string | null }[];
    };
    expect(listed.items).toContainEqual(expect.objectContaining({
      rootKind: "knowledge", relativePath: "patterns/guard.md", documentKind: "knowledge",
    }));
    expect(readFileSync(join(workspace, ".agents", "knowledge/patterns/guard.md"), "utf8")).toContain("Edited after the review.");
  });
});

describe("mstar project identity verbs", () => {
  test("project register/update/show own identity while catalog names the retired route", async () => {
    const { workspace, harness } = await harnessFixture("project-verbs-");
    await ensureCollaborationAuthority({ harnessDir: harness });
    const refused = runCli(["catalog", "register", "--kind", "project", "--id", "proj-a", "--title", "Project Alpha",
      "--root-kind", "projects", "--path", "proj-a", "--actor", "project-manager", "--operation-id", "reg-project"], workspace);
    expect(refused.exitCode).toBe(1);
    const refusedEnvelope = jsonOf(refused);
    expect(refusedEnvelope).toMatchObject({ command: "catalog.register", code: "catalog.invalid-entity" });
    expect(JSON.stringify(refusedEnvelope.details)).toContain("mstar project register");

    const registered = runCli(["project", "register", "--project", "proj-a", "--title", "Project Alpha",
      "--operation", "project-register"], workspace);
    expect(registered.exitCode).toBe(0);
    expect(jsonOf(registered).data).toMatchObject({ projectId: "proj-a", revision: 1, changed: true });

    const shown = runCli(["project", "show", "--project", "proj-a"], workspace);
    expect(shown.exitCode).toBe(0);
    expect(jsonOf(shown).data).toMatchObject({ project: { projectId: "proj-a", title: "Project Alpha", revision: 1 } });

    const updated = runCli(["project", "update", "--project", "proj-a", "--title", "Project Beta", "--expect", "1",
      "--operation", "project-update"], workspace);
    expect(updated.exitCode).toBe(0);
    expect(jsonOf(updated).data).toMatchObject({ projectId: "proj-a", revision: 2, changed: true });
  });
});

describe("mstar catalog domain verbs", () => {
  test("register, link, show and update follow the catalog contract", async () => {
    const { workspace, harness } = await harnessFixture("verbs-");
    write(harness, "specs/contract.md", "# Contract");

    const registered = runCli(["catalog",
    "register",
    "--kind", "document",
    "--id", "doc-contract",
    "--title", "Contract",
    "--root-kind", "specs",
    "--path", "contract.md",
    "--document-kind", "spec",
    "--actor", "project-manager",
    "--operation-id", "reg-1", ], workspace,);
    expect(registered.exitCode).toBe(0);
    expect(jsonOf(registered).data).toEqual({ kind: "document", id: "doc-contract", revision: 1, catalogRevision: 1 });

    const other = runCli(["catalog",
    "register",
    "--kind", "document",
    "--id", "doc-other",
    "--title", "Other",
    "--root-kind", "specs",
    "--path", "other.md",
    "--document-kind", "spec",
    "--actor", "project-manager",
    "--operation-id", "reg-2", ], workspace,);
    expect(other.exitCode).toBe(0);

    const linked = runCli(["catalog",
    "link",
    "--from-kind", "document",
    "--from-id", "doc-contract",
    "--relation", "spec-ref",
    "--to-kind", "document",
    "--to-id", "doc-other",
    "--actor", "project-manager",
    "--operation-id", "lnk-1", ], workspace,);
    expect(linked.exitCode).toBe(0);

    const shown = jsonOf(runCli(["catalog", "show", "document", "doc-contract"], workspace)).data as {
      entity: { revision: number; lifecycle: string; title: string; absolutePath: string; sourceHash: string | null };
      links: { relation: string; toId: string }[];
    };
    expect(shown.entity).toMatchObject({ revision: 2, lifecycle: "active", title: "Contract" });
    // A one-row read keeps the resolved location and digest a page omits.
    expect(shown.entity.absolutePath.endsWith("/specs/contract.md")).toBe(true);
    expect(shown.entity).toHaveProperty("sourceHash");
    expect(shown.links).toEqual([{ fromKind: "document", fromId: "doc-contract", relation: "spec-ref", toKind: "document", toId: "doc-other", ordinal: null }]);

    // A stale revision is a domain refusal, not a usage error.
    const stale = runCli(["catalog",
    "update",
    "document",
    "doc-contract",
    "--expect", "1",
    "--title", "Renamed",
    "--actor", "project-manager",
    "--operation-id", "upd-1", ], workspace,);
    expect(stale.exitCode).toBe(1);
    expect(jsonOf(stale)).toMatchObject({ command: "catalog.update", status: "refused", code: "catalog.revision-conflict" });

    const renamed = runCli(["catalog",
    "update",
    "document",
    "doc-contract",
    "--expect", "2",
    "--title", "Renamed",
    "--actor", "project-manager",
    "--operation-id", "upd-2", ], workspace,);
    expect(renamed.exitCode).toBe(0);
    expect((jsonOf(renamed).data as { revision: number }).revision).toBe(3);

    const filtered = jsonOf(runCli(["catalog", "list", "--kind", "project"], workspace)).data as { total: number; items: Record<string, unknown>[]; authorityState: string };
    expect(filtered.total).toBe(0);
    expect(filtered.items).toEqual([]);
    expect(filtered.authorityState).toBe("active");

    const missing = runCli(["catalog", "show", "plan", "no-such-plan"], workspace);
    expect(missing.exitCode).toBe(1);
    expect(jsonOf(missing)).toMatchObject({ command: "catalog.show", status: "refused", code: "catalog.not-found" });
  }, 30000);
});
