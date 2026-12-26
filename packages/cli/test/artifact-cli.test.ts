import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { getCommandDefinitions, getCommandSchemas, isCliOnlyCommand, type CommandEnvelope } from "@mstar-harness/commands";
import { ARTIFACT_SCHEMA_VERSION } from "@mstar-harness/engine/artifact";
import { selectToolProfile } from "@mstar-harness/commands/lazy";
import { foldFamilyTools, publishedTriple } from "../src/mcp/fold";
import { cliEnv } from "./harness";
import { cliEnvelope } from "./support/cli-assertions";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CLI_BUNDLE = join(REPO_ROOT, "packages/cli/dist/mstar-harness.js");
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";
const MANIFEST_FILE = "bundle-manifest.json";

const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

type Sandbox = Readonly<{ base: string; repo: string; home: string }>;

type Manifest = {
  schemaVersion: string;
  bundleId: string;
  role: string;
  redacted: boolean;
  sourceRepo: string;
  sourceRef: string;
  sections: Record<string, string[]>;
  entries: Array<{ path: string; section: string; size: number; sha256: string }>;
  strippedEntries: Array<{ path: string; section: string; reason: string }>;
};

function createSandbox(prefix: string): Sandbox {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempRoots.push(base);
  const repo = join(base, "repo");
  const home = join(base, "home");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  return { base, repo, home };
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

function runCli(sandbox: Sandbox, args: string[]): { exitCode: number; stdout: string; stderr: string } {
  const proc = spawnSync(NODE_BIN, [CLI_BUNDLE, ...args], {
    cwd: sandbox.repo,
    env: cliEnv({ HOME: sandbox.home, USERPROFILE: sandbox.home }),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 20_000,
  });
  return { exitCode: proc.status ?? 1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

function makeAnchor(sandbox: Sandbox): string {
  const anchor = join(sandbox.base, "anchor");
  writeFiles(anchor, {
    "goal-contract.md": "# Goal\nShip the portable bundle.\n",
    "prototypes/p.html": "<!doctype html><html><body>prototype</body></html>\n",
  });
  return anchor;
}

function findStoreDb(root: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const abs = join(root, entry.name);
    if (entry.name === "store.db") found.push(abs);
    if (entry.isDirectory()) found.push(...findStoreDb(abs));
  }
  return found;
}

function readManifest(bundleDir: string): Manifest {
  return JSON.parse(readFileSync(join(bundleDir, MANIFEST_FILE), "utf8")) as Manifest;
}

function writeManifest(bundleDir: string, manifest: Manifest): void {
  writeFileSync(join(bundleDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

async function withMcpClient<T>(
  sandbox: Sandbox,
  extraArgs: readonly string[],
  run: (client: Client) => Promise<T>,
  workspace = sandbox.repo,
): Promise<T> {
  const transport = new StdioClientTransport({
    command: NODE_BIN,
    args: [CLI_BUNDLE, "mcp", "--workspace", workspace, ...extraArgs],
    cwd: sandbox.repo,
    env: cliEnv({ HOME: sandbox.home, USERPROFILE: sandbox.home }),
    stderr: "pipe",
  });
  const client = new Client({ name: "artifact-cli-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    return await run(client);
  } finally {
    await client.close();
  }
}

async function listMcpTools(sandbox: Sandbox, extraArgs: readonly string[] = []) {
  return withMcpClient(sandbox, extraArgs, async (client) => (await client.listTools()).tools);
}

function mcpEnvelope(result: { structuredContent?: unknown; content?: Array<{ type: string; text?: string }> }): CommandEnvelope {
  if (result.structuredContent !== undefined) return result.structuredContent as CommandEnvelope;
  const text = (result.content ?? []).filter((block) => block.type === "text").map((block) => block.text ?? "").join("\n");
  const start = text.indexOf('{"version":1,');
  if (start < 0) throw new Error(`MCP result carries no command envelope: ${text}`);
  return JSON.parse(text.slice(start)) as CommandEnvelope;
}

describe("artifact CLI end to end", () => {
  test("packs, verifies, and unpacks directory and .tar.gz bundles without store.db", { timeout: 30_000 }, () => {
    const sandbox = createSandbox("mstar-artifact-cli-flow-");
    const anchor = makeAnchor(sandbox);
    const scenarios = [
      { out: join(sandbox.base, "bundle-dir"), unpack: join(sandbox.base, "unpacked-dir"), archive: false },
      { out: join(sandbox.base, "bundle.tar.gz"), unpack: join(sandbox.base, "unpacked-archive"), archive: true },
    ];
    for (const scenario of scenarios) {
      const packResult = runCli(sandbox, [
        "artifact",
        "pack",
        "--out",
        scenario.out,
        "--role",
        "owner-full",
        "--anchor",
        anchor,
        "--source-repo",
        "acme/demo",
        "--source-ref",
        "abc123",
      ]);
      const packed = cliEnvelope(packResult, "ok", "artifact.pack.ok");
      const packData = packed.data as {
        bundlePath: string;
        manifestPath: string;
        archive: boolean;
        manifest: Manifest;
      };
      expect(packData.bundlePath).toBe(scenario.out);
      expect(packData.archive).toBe(scenario.archive);
      expect(packData.manifest).toMatchObject({
        schemaVersion: ARTIFACT_SCHEMA_VERSION,
        role: "owner-full",
        redacted: true,
        sourceRepo: "acme/demo",
        sourceRef: "abc123",
      });
      expect(packData.manifest.bundleId.length).toBeGreaterThan(0);
      expect(packData.manifest.sections.anchor).toEqual([
        "anchor/goal-contract.md",
        "anchor/prototypes/p.html",
      ]);
      expect(packData.manifest.strippedEntries).toEqual([]);
      if (scenario.archive) {
        expect(existsSync(scenario.out)).toBe(true);
        expect(packData.manifestPath).toBe(`${scenario.out}#${MANIFEST_FILE}`);
      } else {
        expect(existsSync(packData.manifestPath)).toBe(true);
        expect(readFileSync(join(scenario.out, "anchor", "goal-contract.md"), "utf8")).toContain("Ship the portable bundle.");
      }

      const verified = cliEnvelope(runCli(sandbox, ["artifact", "verify", scenario.out]), "ok", "artifact.verify.ok");
      const verifyData = verified.data as { bundlePath: string; manifest: Manifest };
      expect(verifyData.bundlePath).toBe(scenario.out);
      expect(verifyData.manifest.bundleId).toBe(packData.manifest.bundleId);
      expect(verifyData.manifest.schemaVersion).toBe(packData.manifest.schemaVersion);

      const unpacked = cliEnvelope(
        runCli(sandbox, ["artifact", "unpack", scenario.out, "--out", scenario.unpack]),
        "ok",
        "artifact.unpack.ok",
      );
      const unpackData = unpacked.data as {
        root: string;
        manifestPath: string;
        sections: Record<string, string[]>;
        files: string[];
      };
      expect(unpackData.root).toBe(scenario.unpack);
      expect(unpackData.manifestPath).toBe(join(scenario.unpack, MANIFEST_FILE));
      expect(unpackData.sections.anchor).toEqual(packData.manifest.sections.anchor);
      expect(unpackData.files).toContain(join(scenario.unpack, "anchor", "goal-contract.md"));
      expect(
        readFileSync(join(scenario.unpack, "anchor", "goal-contract.md")).equals(
          readFileSync(join(anchor, "goal-contract.md")),
        ),
      ).toBe(true);
      expect(readFileSync(join(scenario.unpack, "anchor", "prototypes", "p.html"), "utf8")).toContain("prototype");
    }
    expect(findStoreDb(sandbox.base)).toEqual([]);
    expect(existsSync(join(sandbox.repo, ".mstar", "store.db"))).toBe(false);
  });

  test("verify refuses tampered, unlisted, symlinked, escaping, and blind-contaminated bundles", { timeout: 30_000 }, () => {
    const sandbox = createSandbox("mstar-artifact-cli-refuse-");
    const anchor = makeAnchor(sandbox);
    const bundle = join(sandbox.base, "bundle");
    cliEnvelope(runCli(sandbox, ["artifact", "pack", "--out", bundle, "--anchor", anchor]), "ok", "artifact.pack.ok");

    const expectRefused = (args: string[], code: string) => {
      const result = runCli(sandbox, args);
      expect(result.exitCode).toBeGreaterThan(0);
      const refused = cliEnvelope(result, "refused", code);
      expect(refused.message?.length ?? 0).toBeGreaterThan(0);
      expect(refused.recovery?.length ?? 0).toBeGreaterThan(0);
      return refused;
    };

    const tampered = join(sandbox.base, "tampered");
    cpSync(bundle, tampered, { recursive: true });
    const tamperedFile = join(tampered, "anchor", "goal-contract.md");
    writeFileSync(tamperedFile, readFileSync(tamperedFile, "utf8").replace("portable", "PORTABLE"), "utf8");
    expectRefused(["artifact", "verify", tampered], "artifact.hash-mismatch");

    const unlisted = join(sandbox.base, "unlisted");
    cpSync(bundle, unlisted, { recursive: true });
    writeFileSync(join(unlisted, "anchor", "extra.md"), "extra\n", "utf8");
    const unlistedRefusal = expectRefused(["artifact", "verify", unlisted], "artifact.unlisted-file");
    expect(unlistedRefusal.message).toContain("anchor/extra.md");

    const outside = join(sandbox.base, "outside.md");
    writeFileSync(outside, "outside\n", "utf8");
    const symlinked = join(sandbox.base, "symlinked");
    cpSync(bundle, symlinked, { recursive: true });
    symlinkSync(outside, join(symlinked, "anchor", "link.md"));
    expectRefused(["artifact", "verify", symlinked], "artifact.symlink-refused");

    const escaped = join(sandbox.base, "escaped");
    cpSync(bundle, escaped, { recursive: true });
    const escapedManifest = readManifest(escaped);
    const firstEntry = escapedManifest.entries[0]!;
    escapedManifest.entries = [{ ...firstEntry, path: "../x" }, ...escapedManifest.entries.slice(1)];
    escapedManifest.sections[firstEntry.section] = escapedManifest.sections[firstEntry.section]!.map((path) =>
      path === firstEntry.path ? "../x" : path,
    );
    writeManifest(escaped, escapedManifest);
    expectRefused(["artifact", "verify", escaped], "artifact.path-escape");

    const collided = join(sandbox.base, "collided");
    cpSync(bundle, collided, { recursive: true });
    const collidedManifest = readManifest(collided);
    const placeholderBytes = Buffer.from("directory placeholder\n", "utf8");
    collidedManifest.entries = [
      {
        path: "anchor",
        section: "anchor",
        size: placeholderBytes.length,
        sha256: createHash("sha256").update(placeholderBytes).digest("hex"),
      },
      ...collidedManifest.entries,
    ].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    collidedManifest.sections.anchor = [...(collidedManifest.sections.anchor ?? []), "anchor"].sort();
    writeManifest(collided, collidedManifest);
    const collidedRefused = expectRefused(["artifact", "verify", collided], "artifact.manifest-invalid");
    expect(collidedRefused.message).toContain("anchor");
    const collidedOut = join(sandbox.base, "collided-unpack");
    const collidedUnpack = expectRefused(["artifact", "unpack", collided, "--out", collidedOut], "artifact.bundle-refused");
    expect(collidedUnpack.details?.causeCode).toBe("manifest-invalid");
    expect(existsSync(collidedOut)).toBe(false);

    const blindAnchor = join(sandbox.base, "blind-anchor");
    writeFiles(blindAnchor, {
      "goal-contract.md": "# Goal\nBlind input.\n",
      "prototypes/p.html": "<!doctype html><html><body>blind prototype</body></html>\n",
      "src/a.ts": "export const answer = 42;\n",
      "x.diff": "diff --git a/x b/x\n",
      "qc-1.md": "QC PASS\n",
    });
    const blindBundle = join(sandbox.base, "blind-bundle");
    const blindPacked = cliEnvelope(
      runCli(sandbox, [
        "artifact",
        "pack",
        "--out",
        blindBundle,
        "--role",
        "blind-verifier",
        "--anchor",
        blindAnchor,
      ]),
      "ok",
      "artifact.pack.ok",
    );
    const blindManifest = (blindPacked.data as { manifest: Manifest }).manifest;
    expect(blindManifest.strippedEntries.map((entry) => entry.path)).toEqual(
      expect.arrayContaining(["anchor/src/a.ts", "anchor/x.diff", "anchor/qc-1.md"]),
    );
    expect(blindManifest.entries.map((entry) => entry.path)).toEqual([
      "anchor/goal-contract.md",
      "anchor/prototypes/p.html",
    ]);
    for (const stripped of blindManifest.strippedEntries) {
      expect(stripped.reason.length).toBeGreaterThan(0);
    }
    cliEnvelope(runCli(sandbox, ["artifact", "verify", blindBundle]), "ok", "artifact.verify.ok");

    const contaminated = join(sandbox.base, "contaminated");
    cpSync(blindBundle, contaminated, { recursive: true });
    const injectedPath = "anchor/injected.diff";
    const injected = "diff --git a/y b/y\n";
    writeFileSync(join(contaminated, "anchor", "injected.diff"), injected, "utf8");
    const contaminatedManifest = readManifest(contaminated);
    const injectedBytes = Buffer.from(injected, "utf8");
    contaminatedManifest.entries = [
      ...contaminatedManifest.entries,
      {
        path: injectedPath,
        section: "anchor",
        size: injectedBytes.length,
        sha256: createHash("sha256").update(injectedBytes).digest("hex"),
      },
    ].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    contaminatedManifest.sections.anchor = [...(contaminatedManifest.sections.anchor ?? []), injectedPath].sort();
    writeManifest(contaminated, contaminatedManifest);
    expectRefused(["artifact", "verify", contaminated], "artifact.blind-contaminated");

    expect(findStoreDb(sandbox.base)).toEqual([]);
  });

  test("schema and MCP profiles expose artifact only on the full profile", { timeout: 30_000 }, async () => {
    const sandbox = createSandbox("mstar-artifact-cli-surface-");
    const schema = cliEnvelope(runCli(sandbox, ["schema", "--family", "artifact"]), "ok", "schema.ok");
    expect(schema.data).toMatchObject({ kind: "family", family: "artifact" });
    const members = (schema.data as { members: Array<{ id: string; profile?: string }> }).members;
    expect(members.map((member) => member.id)).toEqual(["artifact.pack", "artifact.verify", "artifact.unpack"]);
    expect(members.every((member) => member.profile === "full")).toBe(true);

    const runtimeTools = await listMcpTools(sandbox);
    expect(runtimeTools.some((tool) => tool.name === "mstar_artifact")).toBe(false);
    const fullTools = await listMcpTools(sandbox, ["--profile", "full"]);
    const artifactTool = fullTools.find((tool) => tool.name === "mstar_artifact");
    expect(artifactTool).toBeDefined();
    const properties = artifactTool?.inputSchema.properties as
      | Record<string, { enum?: string[] }>
      | undefined;
    expect(properties?.action?.enum).toEqual(["pack", "verify", "unpack"]);

    const all = getCommandDefinitions();
    const project = (definitions: typeof all) =>
      foldFamilyTools(
        selectToolProfile(definitions, "runtime")
          .published.filter((definition) => !isCliOnlyCommand(definition.id))
          .map((definition) => ({
            definition,
            input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
          })),
      ).map(publishedTriple);
    const withArtifact = project(all);
    const withoutArtifact = project(all.filter((definition) => !definition.id.startsWith("artifact.")));
    expect(JSON.stringify(withArtifact)).toBe(JSON.stringify(withoutArtifact));
    expect(withArtifact.some((tool) => tool.toolName === "mstar_artifact")).toBe(false);
    expect(findStoreDb(sandbox.base)).toEqual([]);
  });

  test("mstar_artifact packs and verifies over the full-profile MCP path and returns structured refusals", { timeout: 30_000 }, async () => {
    const sandbox = createSandbox("mstar-artifact-cli-mcp-");
    const anchor = makeAnchor(sandbox);
    const out = join(sandbox.base, "mcp-bundle");
    await withMcpClient(sandbox, ["--profile", "full"], async (client) => {
      const packed = mcpEnvelope(await client.callTool({
        name: "mstar_artifact",
        arguments: { action: "pack", out, anchor },
      }));
      if (packed.status !== "ok") throw new Error(`expected artifact.pack ok, got ${packed.status} ${packed.code}`);
      expect(packed).toMatchObject({ command: "artifact.pack", code: "artifact.pack.ok" });
      const packedData = packed.data as { bundlePath: string };
      expect(packedData.bundlePath).toBe(out);

      const verified = mcpEnvelope(await client.callTool({
        name: "mstar_artifact",
        arguments: { action: "verify", bundle: out },
      }));
      expect(verified).toMatchObject({ command: "artifact.verify", status: "ok", code: "artifact.verify.ok" });

      const refused = mcpEnvelope(await client.callTool({
        name: "mstar_artifact",
        arguments: { action: "verify", bundle: join(sandbox.base, "missing-bundle") },
      }));
      if (refused.status !== "refused") throw new Error(`expected artifact.verify refusal, got ${refused.status}`);
      expect(refused).toMatchObject({ command: "artifact.verify", code: "artifact.manifest-invalid" });
      expect(String(refused.details?.recovery).length).toBeGreaterThan(0);
      expect(Array.isArray(refused.details?.refusals)).toBe(true);
    });
    expect(findStoreDb(sandbox.base)).toEqual([]);
  });

  test("mstar_artifact resolves relative paths against the declared MCP workspace, not the launch directory", { timeout: 30_000 }, async () => {
    const sandbox = createSandbox("mstar-artifact-cli-workspace-");
    const workspace = join(sandbox.base, "workspace");
    mkdirSync(workspace, { recursive: true });
    writeFiles(workspace, { "anchor/goal-contract.md": "# Goal\nShip it in the workspace.\n" });
    await withMcpClient(sandbox, ["--profile", "full"], async (client) => {
      const packed = mcpEnvelope(await client.callTool({
        name: "mstar_artifact",
        arguments: { action: "pack", out: "rel-bundle", anchor: "anchor" },
      }));
      if (packed.status !== "ok") throw new Error(`expected artifact.pack ok, got ${packed.status} ${packed.code}`);
      const packedData = packed.data as { bundlePath: string };
      expect(packedData.bundlePath).toBe(join(workspace, "rel-bundle"));
      expect(existsSync(join(workspace, "rel-bundle", MANIFEST_FILE))).toBe(true);
      expect(existsSync(join(sandbox.repo, "rel-bundle"))).toBe(false);

      const verified = mcpEnvelope(await client.callTool({
        name: "mstar_artifact",
        arguments: { action: "verify", bundle: "rel-bundle" },
      }));
      expect(verified).toMatchObject({ command: "artifact.verify", status: "ok", code: "artifact.verify.ok" });
      const verifiedData = verified.data as { bundlePath: string };
      expect(verifiedData.bundlePath).toBe(join(workspace, "rel-bundle"));
    }, workspace);
    expect(findStoreDb(sandbox.base)).toEqual([]);
  });
});
