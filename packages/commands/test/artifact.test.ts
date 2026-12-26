import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ARTIFACT_SCHEMA_VERSION } from "@mstar-harness/engine/artifact";
import { executeCommand, getCommandDefinitions, getCommandSchemas, owningSkillFor } from "../src/index.js";
import { getArtifactCommandDefinitions } from "../src/families/artifact.js";
import { isCliOnlyCommand } from "../src/cli-only.js";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE, selectToolProfile, toolProfileOf } from "../src/tool-profiles.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";
import { foldFamilyTools, publishedTriple } from "../../cli/src/mcp/fold.js";

const tempDirs: string[] = [];
let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-artifact-commands-")));
  tempDirs.push(tempRoot);
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("artifact commands must not spawn a process"); },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function okData<T>(envelope: CommandEnvelope): T {
  if (envelope.status !== "ok") throw new Error(`expected ok, got ${envelope.status} ${envelope.code}: ${envelope.message ?? ""}`);
  return envelope.data as T;
}

function writeText(filePath: string, content: string): string {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

describe("artifact command surface", () => {
  test("publishes artifact pack, verify and unpack with their CLI paths and effects", () => {
    const definitions = getArtifactCommandDefinitions();
    expect(definitions.map((entry) => entry.id)).toEqual(["artifact.pack", "artifact.verify", "artifact.unpack"]);
    const byId = new Map(definitions.map((entry) => [entry.id, entry]));
    expect(byId.get("artifact.pack")?.cli.path).toEqual(["artifact", "pack"]);
    expect(byId.get("artifact.pack")?.effects).toEqual(["write"]);
    expect(byId.get("artifact.verify")?.cli.path).toEqual(["artifact", "verify"]);
    expect(byId.get("artifact.verify")?.effects).toEqual(["read"]);
    expect(byId.get("artifact.unpack")?.cli.path).toEqual(["artifact", "unpack"]);
    expect(byId.get("artifact.unpack")?.effects).toEqual(["write"]);
    const liveIds = new Set(getCommandDefinitions().map((entry) => entry.id));
    for (const entry of definitions) expect(liveIds.has(entry.id)).toBe(true);
  });

  test("artifact ids are maintenance-only full profile commands owned by mstar-artifacts", () => {
    for (const id of ["artifact.pack", "artifact.unpack", "artifact.verify"]) {
      expect(toolProfileOf(id)).toBe("full");
      expect(RUNTIME_TOOL_PROFILE).not.toContain(id);
      expect(MAINTENANCE_TOOL_PROFILE).toContain(id);
      expect(owningSkillFor(id)).toBe("mstar-artifacts");
    }
  });

  test("schema --family artifact lists the three artifact commands as full-profile", async () => {
    const envelope = await executeCommand("schema", { family: "artifact" }, invocation(tempRoot));
    const data = okData<{ kind: string; family: string; members: Array<{ id: string; profile?: string }> }>(envelope);
    expect(data.kind).toBe("family");
    expect(data.family).toBe("artifact");
    expect(data.members.map((member) => member.id).sort()).toEqual(["artifact.pack", "artifact.unpack", "artifact.verify"]);
    for (const member of data.members) expect(member.profile).toBe("full");
  });

  test("pack verify and unpack round-trip through the command handlers", async () => {
    const anchor = path.join(tempRoot, "anchor");
    writeText(path.join(anchor, "goal-contract.md"), "# Goal contract\n\nShip the portable bundle.\n");
    const decisions = writeText(path.join(tempRoot, "owner-decisions.md"), "## OD-1\nShip it.\n");
    const evidence = path.join(tempRoot, "evidence");
    writeText(path.join(evidence, "probe.log"), "probe ok\n");
    const bundle = path.join(tempRoot, "bundle");
    const context = invocation(tempRoot);

    const packed = await executeCommand("artifact.pack", {
      out: bundle,
      role: "owner-full",
      anchor,
      evidence: [evidence],
      decisions: [decisions],
      sourceRepo: "example/repo",
      sourceRef: "abc123",
    }, context);
    const packedData = okData<{
      bundlePath: string;
      manifestPath: string;
      archive: boolean;
      manifest: {
        schemaVersion: string;
        bundleId: string;
        role: string;
        redacted: boolean;
        sourceRepo: string;
        sourceRef: string;
        sections: Record<string, string[]>;
        entries: Array<{ path: string }>;
      };
    }>(packed);
    expect(packedData.archive).toBe(false);
    expect(existsSync(packedData.manifestPath)).toBe(true);
    expect(packedData.manifest.schemaVersion).toBe(ARTIFACT_SCHEMA_VERSION);
    expect(packedData.manifest.role).toBe("owner-full");
    expect(packedData.manifest.redacted).toBe(true);
    expect(packedData.manifest.sourceRepo).toBe("example/repo");
    expect(packedData.manifest.sourceRef).toBe("abc123");
    expect(packedData.manifest.bundleId.length).toBeGreaterThan(0);
    expect(packedData.manifest.sections.anchor).toEqual(["anchor/goal-contract.md"]);
    expect(packedData.manifest.sections.evidence).toEqual(["evidence/evidence/probe.log"]);
    expect(packedData.manifest.sections.decisions).toEqual(["decisions/owner-decisions.md"]);

    const verified = await executeCommand("artifact.verify", { bundle }, context);
    const verifiedData = okData<{ bundlePath: string; manifest: { bundleId: string; schemaVersion: string } }>(verified);
    expect(verifiedData.bundlePath).toBe(bundle);
    expect(verifiedData.manifest.bundleId).toBe(packedData.manifest.bundleId);
    expect(verifiedData.manifest.schemaVersion).toBe(ARTIFACT_SCHEMA_VERSION);

    const unpackDir = path.join(tempRoot, "unpacked");
    const unpacked = await executeCommand("artifact.unpack", { bundle, out: unpackDir }, context);
    const unpackedData = okData<{ root: string; manifestPath: string; sections: Record<string, string[]>; files: string[] }>(unpacked);
    expect(unpackedData.root).toBe(unpackDir);
    expect(existsSync(unpackedData.manifestPath)).toBe(true);
    expect(unpackedData.sections.anchor).toEqual(["anchor/goal-contract.md"]);
    expect(unpackedData.files).toContain(path.join(unpackDir, "anchor", "goal-contract.md"));
    expect(readFileSync(path.join(unpackDir, "anchor", "goal-contract.md"), "utf8")).toContain("Ship the portable bundle.");
  });

  test("pack and unpack refuse existing output with artifact.bundle-refused and recovery", async () => {
    const anchor = path.join(tempRoot, "anchor");
    writeText(path.join(anchor, "goal-contract.md"), "# Goal contract\n");
    const occupied = path.join(tempRoot, "occupied");
    const sentinelPath = writeText(path.join(occupied, "sentinel.txt"), "keep\n");
    const sentinelBefore = readFileSync(sentinelPath);
    const context = invocation(tempRoot);

    const refused = await executeCommand("artifact.pack", { out: occupied, anchor }, context);
    if (refused.status === "ok") throw new Error("expected artifact.pack to refuse an occupied output");
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("artifact.bundle-refused");
    expect(refused.details?.causeCode).toBe("out-exists");
    expect(typeof refused.recovery).toBe("string");
    expect(String(refused.recovery)).toContain("output");
    expect(refused.details?.recovery).toBe(refused.recovery);
    expect(refused.message).toContain("refusing to overwrite");
    expect(refused.message).toContain(String(refused.recovery));
    expect(refused.next).toBeUndefined();
    expect(refused.message).not.toContain("Next:");
    expect(refused.message).not.toContain("mstar status validate");
    expect(readFileSync(sentinelPath).equals(sentinelBefore)).toBe(true);

    const bundle = path.join(tempRoot, "bundle");
    const packed = await executeCommand("artifact.pack", { out: bundle, anchor }, context);
    expect(okData<{ bundlePath: string }>(packed).bundlePath).toBe(bundle);

    const unpackRefused = await executeCommand("artifact.unpack", { bundle, out: occupied }, context);
    if (unpackRefused.status === "ok") throw new Error("expected artifact.unpack to refuse an occupied output");
    expect(unpackRefused.status).toBe("refused");
    expect(unpackRefused.code).toBe("artifact.bundle-refused");
    expect(unpackRefused.details?.causeCode).toBe("out-exists");
    expect(typeof unpackRefused.recovery).toBe("string");
    expect(unpackRefused.details?.recovery).toBe(unpackRefused.recovery);
    expect(unpackRefused.message).toContain(String(unpackRefused.recovery));
    expect(unpackRefused.next).toBeUndefined();
    expect(unpackRefused.message).not.toContain("Next:");
    expect(unpackRefused.message).not.toContain("mstar status validate");
  });

  test("verify maps a tampered bundle to its refusal code and details.refusals", async () => {
    const anchor = path.join(tempRoot, "anchor");
    writeText(path.join(anchor, "goal-contract.md"), "# Goal contract\n");
    const bundle = path.join(tempRoot, "bundle");
    const context = invocation(tempRoot);
    expect((await executeCommand("artifact.pack", { out: bundle, anchor }, context)).status).toBe("ok");

    writeFileSync(path.join(bundle, "anchor", "goal-contract.md"), "# tampered\n");
    writeFileSync(path.join(bundle, "anchor", "unlisted.md"), "extra\n");

    const refused = await executeCommand("artifact.verify", { bundle }, context);
    if (refused.status === "ok") throw new Error("expected artifact.verify to refuse a tampered bundle");
    expect(refused.status).toBe("refused");
    const refusals = refused.details?.refusals as Array<{ code: string; message: string; recovery: string }>;
    expect(Array.isArray(refusals)).toBe(true);
    expect(refusals.length).toBeGreaterThanOrEqual(2);
    expect(refusals.some((one) => one.code === "artifact.hash-mismatch")).toBe(true);
    expect(refusals.some((one) => one.code === "artifact.unlisted-file")).toBe(true);
    expect(refused.code).toBe(refusals[0]!.code);
    expect(refused.recovery).toBe(refusals[0]!.recovery);
    expect(refused.details?.recovery).toBe(refusals[0]!.recovery);
    for (const one of refusals) {
      expect(one.message.length).toBeGreaterThan(0);
      expect(one.recovery.length).toBeGreaterThan(0);
    }
    expect(refused.message).toContain(refusals[0]!.message);
    expect(refused.next).toBeUndefined();
    expect(refused.message).not.toContain("Next:");
    expect(refused.message).not.toContain("mstar status validate");
  });

  test("admission refuses unknown artifact input fields", async () => {
    const context = invocation(tempRoot);
    const refused = await executeCommand("artifact.pack", {
      out: path.join(tempRoot, "bundle"),
      anchor: tempRoot,
      unexpected: true,
    }, context);
    if (refused.status === "ok") throw new Error("expected admission to refuse an unknown field");
    expect(refused.status).toBe("usage");
    expect(refused.code).toBe("command.invalid-input");
    const diagnostics = refused.details?.diagnostics as Array<{ path: string; code: string; message: string }>;
    expect(diagnostics.some((entry) => entry.code === "unrecognized_keys" && entry.path === "")).toBe(true);
    expect(refused.message).toContain("unexpected");
  });

  test("runtime MCP publication stays byte-identical with artifact commands withheld", () => {
    const all = getCommandDefinitions();
    const withoutArtifact = all.filter((definition) => !definition.id.startsWith("artifact."));
    const project = (definitions: readonly CommandDefinition[]) => {
      const published = selectToolProfile(definitions, "runtime").published;
      const members = published
        .filter((definition) => !isCliOnlyCommand(definition.id))
        .map((definition) => ({
          definition,
          input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
        }));
      return foldFamilyTools(members).map(publishedTriple);
    };

    const withArtifact = project(all);
    const filtered = project(withoutArtifact);
    expect(JSON.stringify(withArtifact)).toBe(JSON.stringify(filtered));
    expect(withArtifact.some((tool) => tool.toolName === "mstar_artifact")).toBe(false);
    expect(selectToolProfile(all, "runtime").published.some((definition) => definition.id.startsWith("artifact."))).toBe(false);

    const fullPublished = selectToolProfile(all, "full").published;
    expect(fullPublished.some((definition) => definition.id === "artifact.pack")).toBe(true);
    const fullTools = foldFamilyTools(fullPublished
      .filter((definition) => !isCliOnlyCommand(definition.id))
      .map((definition) => ({
        definition,
        input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
      })))
      .map(publishedTriple);
    const artifactTool = fullTools.find((tool) => tool.toolName === "mstar_artifact");
    expect(artifactTool).toBeDefined();
    expect(artifactTool?.description).toContain("artifact");
  });
});
