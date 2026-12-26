import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  ARTIFACT_MANIFEST_FILE,
  ARTIFACT_SCHEMA_VERSION,
  ArtifactBundleError,
  packArtifactBundle,
  unpackArtifactBundle,
  verifyArtifactBundle,
  type ArtifactManifest,
  type ArtifactSection,
} from "../src/domains/artifact/index.js";
import { encodeTarGz, MAX_ARCHIVE_ENTRIES, MAX_ARCHIVE_UNCOMPRESSED_BYTES } from "../src/domains/artifact/tar.js";

const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempRoots.push(dir);
  return dir;
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, ...rel.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
}

function expectNoStoreDb(root: string): void {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    expect(entry.name).not.toBe("store.db");
    if (entry.isDirectory()) expectNoStoreDb(join(root, entry.name));
  }
}

type Fixture = {
  root: string;
  anchor: string;
  evidence: string;
  decisions: string;
  tamperLock: string;
};

function makeFixture(): Fixture {
  const root = makeTempDir("mstar-artifact-test-");
  const anchor = join(root, "anchor");
  const evidence = join(root, "ev");
  const decisionsDir = join(root, "decisions");
  const tamperLockDir = join(root, "tamperLock");
  writeTree(anchor, {
    "goal-contract.md": "# Goal\nShip the portable bundle.\n",
    "prototypes/p.html": "<!doctype html><html><body>proto</body></html>\n",
  });
  writeTree(evidence, {
    "base/check.txt": "base evidence\n",
  });
  mkdirSync(decisionsDir, { recursive: true });
  writeFileSync(join(decisionsDir, "owner-decisions.md"), "# Decisions\nOD-004\n", "utf8");
  mkdirSync(tamperLockDir, { recursive: true });
  writeFileSync(join(tamperLockDir, "locked-paths.json"), JSON.stringify({ locked: ["a"] }), "utf8");
  return {
    root,
    anchor,
    evidence,
    decisions: join(decisionsDir, "owner-decisions.md"),
    tamperLock: join(tamperLockDir, "locked-paths.json"),
  };
}

function catchBundleError(run: () => unknown): ArtifactBundleError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ArtifactBundleError);
    return error as ArtifactBundleError;
  }
  throw new Error("expected ArtifactBundleError to be thrown");
}

function makeRawTarGz(entries: Array<{ path: string; data?: string; typeflag?: string }>, trailing?: Buffer): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? "", "utf8");
    const header = Buffer.alloc(512);
    header.write(entry.path, 0, 100, "utf8");
    header.write("0000644\0", 100, 8, "ascii");
    header.write("0000000\0", 108, 8, "ascii");
    header.write("0000000\0", 116, 8, "ascii");
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.write("00000000000\0", 136, 12, "ascii");
    header.fill(0x20, 148, 156);
    header.write(entry.typeflag ?? "0", 156, 1, "ascii");
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    let sum = 0;
    for (let index = 0; index < 512; index += 1) sum += header[index]!;
    header.write(sum.toString(8).padStart(6, "0"), 148, 6, "ascii");
    header[154] = 0;
    header[155] = 0x20;
    blocks.push(header);
    if (data.length > 0) {
      blocks.push(data);
      const padding = (512 - (data.length % 512)) % 512;
      if (padding > 0) blocks.push(Buffer.alloc(padding));
    }
  }
  blocks.push(Buffer.alloc(1024));
  if (trailing !== undefined) blocks.push(trailing);
  return gzipSync(Buffer.concat(blocks));
}

function mutateManifest(bundleDir: string, mutate: (manifest: Record<string, unknown>) => void): void {
  const manifestPath = join(bundleDir, ARTIFACT_MANIFEST_FILE);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  mutate(manifest);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function contaminateBundle(bundleDir: string, relPath: string, content: string, section: ArtifactSection): void {
  const target = join(bundleDir, ...relPath.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
  const manifestPath = join(bundleDir, ARTIFACT_MANIFEST_FILE);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ArtifactManifest;
  const bytes = Buffer.from(content, "utf8");
  const entries = [
    ...manifest.entries,
    { path: relPath, section, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const sections = {
    ...manifest.sections,
    [section]: [...manifest.sections[section], relPath].sort(),
  };
  writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, entries, sections }, null, 2)}\n`, "utf8");
}

describe("artifact bundle owner-full", () => {
  test("packs, verifies, and unpacks a directory bundle without store.db", () => {
    const fx = makeFixture();
    const out = join(fx.root, "bundle");
    const result = packArtifactBundle({
      out,
      role: "owner-full",
      sources: {
        anchor: fx.anchor,
        evidence: [fx.evidence],
        decisions: [fx.decisions],
        tamperLock: [fx.tamperLock],
      },
      sourceRepo: "acme/demo",
      sourceRef: "abc123",
      now: "2026-12-27T00:00:00.000Z",
    });
    expect(result.archive).toBe(false);
    expect(result.bundlePath).toBe(out);
    const manifestPath = join(out, ARTIFACT_MANIFEST_FILE);
    expect(result.manifestPath).toBe(manifestPath);

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ArtifactManifest;
    expect(manifest.schemaVersion).toBe(ARTIFACT_SCHEMA_VERSION);
    expect(manifest.bundleId.length).toBeGreaterThan(0);
    expect(manifest.role).toBe("owner-full");
    expect(manifest.redacted).toBe(true);
    expect(manifest.createdAt).toBe("2026-12-27T00:00:00.000Z");
    expect(manifest.sourceRepo).toBe("acme/demo");
    expect(manifest.sourceRef).toBe("abc123");
    expect(manifest.strippedEntries).toEqual([]);
    expect(manifest.entries.length).toBeGreaterThan(0);
    for (const entry of manifest.entries) {
      const bytes = readFileSync(join(out, ...entry.path.split("/")));
      expect(entry.size).toBe(bytes.length);
      expect(entry.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(manifest.sections[entry.section]).toContain(entry.path);
    }
    const paths = manifest.entries.map((entry) => entry.path);
    expect(paths).toEqual([...paths].sort());
    expect(manifest.sections.anchor).toContain("anchor/goal-contract.md");
    expect(manifest.sections.anchor).toContain("anchor/prototypes/p.html");
    expect(manifest.sections.decisions).toEqual(["decisions/owner-decisions.md"]);
    expect(manifest.sections.tamperLock).toEqual(["tamperLock/locked-paths.json"]);
    expect(manifest.sections.evidence).toHaveLength(1);
    expect(manifest.sections.evidence[0]).toContain("check.txt");

    const verified = verifyArtifactBundle(out);
    expect(verified.ok).toBe(true);
    if (verified.ok) expect(verified.manifest).toEqual(manifest);

    const unpackDir = join(fx.root, "unpacked");
    const unpacked = unpackArtifactBundle(out, unpackDir);
    expect(unpacked.root).toBe(unpackDir);
    expect(unpacked.manifestPath).toBe(join(unpackDir, ARTIFACT_MANIFEST_FILE));
    expect(unpacked.sections).toEqual(manifest.sections);
    expect(unpacked.files).toHaveLength(manifest.entries.length);
    for (const entry of manifest.entries) {
      const abs = join(unpackDir, ...entry.path.split("/"));
      expect(unpacked.files).toContain(abs);
      expect(readFileSync(abs).equals(readFileSync(join(out, ...entry.path.split("/"))))).toBe(true);
    }
    expectNoStoreDb(fx.root);
  });

  test("packs, verifies, and unpacks a .tar.gz bundle", () => {
    const fx = makeFixture();
    const archivePath = join(fx.root, "bundle.tar.gz");
    const result = packArtifactBundle({
      out: archivePath,
      role: "owner-full",
      sources: { anchor: fx.anchor, decisions: [fx.decisions] },
      now: "2026-12-27T00:00:00.000Z",
    });
    expect(result.archive).toBe(true);
    expect(result.bundlePath).toBe(archivePath);
    expect(result.manifestPath).toBe(`${archivePath}#${ARTIFACT_MANIFEST_FILE}`);
    expect(existsSync(archivePath)).toBe(true);

    const secondPath = join(fx.root, "second.tar.gz");
    const second = packArtifactBundle({
      out: secondPath,
      role: "owner-full",
      sources: { anchor: fx.anchor },
      now: "2026-12-27T00:00:00.000Z",
    });
    expect(second.manifest.bundleId).not.toBe(result.manifest.bundleId);

    const verified = verifyArtifactBundle(archivePath);
    expect(verified.ok).toBe(true);
    if (verified.ok) expect(verified.manifest.role).toBe("owner-full");

    const unpackDir = join(fx.root, "unpacked-archive");
    const unpacked = unpackArtifactBundle(archivePath, unpackDir);
    expect(unpacked.sections.anchor).toContain("anchor/goal-contract.md");
    expect(existsSync(unpacked.manifestPath)).toBe(true);
    expect(readFileSync(join(unpackDir, "anchor", "goal-contract.md"), "utf8")).toContain("portable bundle");
    expectNoStoreDb(fx.root);
  });

  test("packs repeatable inputs with colliding basenames under unique bundle paths", () => {
    const fx = makeFixture();
    const secondDecisionsDir = join(fx.root, "decisions-b");
    writeTree(secondDecisionsDir, { "owner-decisions.md": "# Decisions\nOD-005\n" });
    const secondTamperDir = join(fx.root, "tamperLock-b");
    writeTree(secondTamperDir, { "locked-paths.json": JSON.stringify({ locked: ["b"] }) });
    const secondEvidence = join(fx.root, "ev-b", "ev");
    writeTree(secondEvidence, { "base/check.txt": "second evidence\n" });
    const out = join(fx.root, "multi-bundle");
    const result = packArtifactBundle({
      out,
      role: "owner-full",
      sources: {
        evidence: [fx.evidence, secondEvidence],
        decisions: [fx.decisions, join(secondDecisionsDir, "owner-decisions.md")],
        tamperLock: [fx.tamperLock, join(secondTamperDir, "locked-paths.json")],
      },
      now: "2026-12-27T00:00:00.000Z",
    });
    expect(result.manifest.sections.decisions).toEqual([
      "decisions/owner-decisions-2.md",
      "decisions/owner-decisions.md",
    ]);
    expect(result.manifest.sections.tamperLock).toEqual([
      "tamperLock/locked-paths-2.json",
      "tamperLock/locked-paths.json",
    ]);
    expect(result.manifest.sections.evidence).toEqual([
      "evidence/ev-2/base/check.txt",
      "evidence/ev/base/check.txt",
    ]);
    expect(verifyArtifactBundle(out).ok).toBe(true);
    expect(readFileSync(join(out, "decisions", "owner-decisions-2.md"), "utf8")).toContain("OD-005");
    expect(readFileSync(join(out, "tamperLock", "locked-paths-2.json"), "utf8")).toContain("\"b\"");
  });

  test("redacts secret-shaped text with kernel redactSecrets", () => {
    const fx = makeFixture();
    const secret = `AKIA${"ABCDEFGHIJKLMNOP"}`;
    const passwordValue = "s3cr3t-value-123456";
    writeFileSync(join(fx.anchor, "notes.md"), `aws_key=${secret}\npassword = "${passwordValue}"\n`, "utf8");
    const out = join(fx.root, "redacted-bundle");
    const result = packArtifactBundle({
      out,
      role: "owner-full",
      sources: { anchor: fx.anchor },
      now: "2026-12-27T00:00:00.000Z",
    });
    expect(result.manifest.redacted).toBe(true);
    const stored = readFileSync(join(out, "anchor", "notes.md"), "utf8");
    expect(stored).toContain("[REDACTED");
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain(passwordValue);
    expect(verifyArtifactBundle(out).ok).toBe(true);
  });

  test("redacts secrets in known text extensions with incidental NUL bytes and keeps binary files byte-identical", () => {
    const fx = makeFixture();
    const secret = `AKIA${"ABCDEFGHIJKLMNOP"}`;
    const logBytes = Buffer.concat([Buffer.from(`aws_key=${secret}\n`, "utf8"), Buffer.from([0]), Buffer.from("tail\n", "utf8")]);
    writeFileSync(join(fx.anchor, "trace.log"), logBytes);
    const binary = Buffer.from([0, 1, 2, 3, 0xff, 0, 0x41]);
    writeFileSync(join(fx.anchor, "payload.bin"), binary);
    const out = join(fx.root, "nul-bundle");
    packArtifactBundle({
      out,
      role: "owner-full",
      sources: { anchor: fx.anchor },
      now: "2026-12-27T00:00:00.000Z",
    });
    const storedLog = readFileSync(join(out, "anchor", "trace.log"), "utf8");
    expect(storedLog).toContain("[REDACTED");
    expect(storedLog).not.toContain(secret);
    expect(readFileSync(join(out, "anchor", "payload.bin")).equals(binary)).toBe(true);
    expect(verifyArtifactBundle(out).ok).toBe(true);
  });

  test("redacts secret-shaped sourceRepo and sourceRef in the manifest", () => {
    const fx = makeFixture();
    const token = `ghp_${"A".repeat(36)}`;
    const out = join(fx.root, "repo-bundle");
    const result = packArtifactBundle({
      out,
      role: "owner-full",
      sources: { anchor: fx.anchor },
      sourceRepo: `https://github.com/acme/demo?token=${token}`,
      sourceRef: `refs/heads/${token}`,
      now: "2026-12-27T00:00:00.000Z",
    });
    for (const value of [result.manifest.sourceRepo, result.manifest.sourceRef]) {
      expect(value).toContain("[REDACTED");
      expect(value).not.toContain(token);
    }
    const written = readFileSync(join(out, ARTIFACT_MANIFEST_FILE), "utf8");
    expect(written).not.toContain(token);
    expect(verifyArtifactBundle(out).ok).toBe(true);
  });
});

describe("artifact bundle blind-verifier", () => {
  test("strips diffs, source files, and QC conclusions and records strippedEntries", () => {
    const fx = makeFixture();
    writeTree(fx.anchor, {
      "x.diff": "diff --git a/x b/x\n",
      "y.patch": "--- a/y\n+++ b/y\n",
      "src/a.ts": "export const answer = 42;\n",
      "qc-1.md": "QC PASS\n",
      "pm-acceptance.md": "accepted\n",
      "task-1-report.md": "report\n",
      "task-1-review.md": "review\n",
    });
    const out = join(fx.root, "blind-bundle");
    const result = packArtifactBundle({
      out,
      role: "blind-verifier",
      sources: { anchor: fx.anchor, decisions: [fx.decisions] },
      now: "2026-12-27T00:00:00.000Z",
    });
    const strippedPaths = result.manifest.strippedEntries.map((entry) => entry.path);
    const entryPaths = result.manifest.entries.map((entry) => entry.path);
    for (const stripped of [
      "anchor/x.diff",
      "anchor/y.patch",
      "anchor/src/a.ts",
      "anchor/qc-1.md",
      "anchor/pm-acceptance.md",
      "anchor/task-1-report.md",
      "anchor/task-1-review.md",
    ]) {
      expect(strippedPaths).toContain(stripped);
      expect(entryPaths).not.toContain(stripped);
      expect(existsSync(join(out, ...stripped.split("/")))).toBe(false);
    }
    for (const strippedEntry of result.manifest.strippedEntries) {
      expect(strippedEntry.reason.length).toBeGreaterThan(0);
      expect(result.manifest.sections[strippedEntry.section]).not.toContain(strippedEntry.path);
    }
    for (const kept of ["anchor/goal-contract.md", "anchor/prototypes/p.html", "decisions/owner-decisions.md"]) {
      expect(entryPaths).toContain(kept);
    }
    expect(verifyArtifactBundle(out).ok).toBe(true);

    const contaminated = join(fx.root, "contaminated-bundle");
    cpSync(out, contaminated, { recursive: true });
    contaminateBundle(contaminated, "anchor/src/a.ts", "export const answer = 42;\n", "anchor");
    const rejected = verifyArtifactBundle(contaminated);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.refusals.some((entry) => entry.code === "artifact.blind-contaminated")).toBe(true);
      for (const entry of rejected.refusals) {
        expect(entry.message.length).toBeGreaterThan(0);
        expect(entry.recovery.length).toBeGreaterThan(0);
      }
    }
  });

  test("blind-verifier strips duplicate decisions and anchor reports before unique renaming", () => {
    const fx = makeFixture();
    const decisionDirs = ["d1", "d2", "d3", "d4"].map((name) => join(fx.root, name));
    writeTree(decisionDirs[0]!, { "pm-acceptance.md": "accept one\n" });
    writeTree(decisionDirs[1]!, { "pm-acceptance.md": "accept two\n" });
    writeTree(decisionDirs[2]!, { "task-1-report.md": "report one\n" });
    writeTree(decisionDirs[3]!, { "task-1-report.md": "report two\n" });
    writeTree(fx.anchor, { "pm-acceptance.md": "anchor acceptance\n", "task-1-report.md": "anchor report\n" });
    const out = join(fx.root, "blind-renamed");
    const result = packArtifactBundle({
      out,
      role: "blind-verifier",
      sources: {
        anchor: fx.anchor,
        decisions: decisionDirs.map((dir, index) => join(dir, index < 2 ? "pm-acceptance.md" : "task-1-report.md")),
      },
      now: "2026-12-27T00:00:00.000Z",
    });
    const strippedPaths = result.manifest.strippedEntries.map((entry) => entry.path);
    for (const path of [
      "anchor/pm-acceptance.md",
      "anchor/task-1-report.md",
      "decisions/pm-acceptance.md",
      "decisions/pm-acceptance-2.md",
      "decisions/task-1-report.md",
      "decisions/task-1-report-2.md",
    ]) {
      expect(strippedPaths).toContain(path);
    }
    expect(result.manifest.strippedEntries).toHaveLength(6);
    const entryPaths = result.manifest.entries.map((entry) => entry.path);
    expect(entryPaths).toEqual(["anchor/goal-contract.md", "anchor/prototypes/p.html"]);
    for (const path of entryPaths) expect(path).not.toMatch(/pm-acceptance|task-1-report/);
    expect(existsSync(join(out, "decisions"))).toBe(false);
    expect(existsSync(join(out, "anchor", "pm-acceptance.md"))).toBe(false);
    expect(existsSync(join(out, "anchor", "pm-acceptance-2.md"))).toBe(false);
    expect(verifyArtifactBundle(out).ok).toBe(true);

    const evA = join(fx.root, "ev-a", "ev");
    const evB = join(fx.root, "ev-b", "ev");
    writeTree(evA, { "a.ts": "export const a = 1;\n" });
    writeTree(evB, { "note.md": "kept\n" });
    const evOut = join(fx.root, "blind-evidence");
    const evResult = packArtifactBundle({
      out: evOut,
      role: "blind-verifier",
      sources: { evidence: [evA, evB] },
      now: "2026-12-27T00:00:00.000Z",
    });
    expect(evResult.manifest.sections.evidence).toEqual(["evidence/ev/note.md"]);
    expect(evResult.manifest.strippedEntries.map((entry) => entry.path)).toEqual(["evidence/ev/a.ts"]);
    expect(verifyArtifactBundle(evOut).ok).toBe(true);
  });
});

describe("artifact bundle fail-closed refusals", () => {
  test("verify refuses tampered, resized, unlisted, symlinked, escaping, and invalid bundles", () => {
    const fx = makeFixture();
    const out = join(fx.root, "bundle");
    packArtifactBundle({
      out,
      role: "owner-full",
      sources: { anchor: fx.anchor },
      now: "2026-12-27T00:00:00.000Z",
    });

    const tampered = join(fx.root, "tampered");
    cpSync(out, tampered, { recursive: true });
    const original = readFileSync(join(tampered, "anchor", "goal-contract.md"), "utf8");
    writeFileSync(join(tampered, "anchor", "goal-contract.md"), original.replace("bundle", "bundlE"), "utf8");
    const tamperedResult = verifyArtifactBundle(tampered);
    expect(tamperedResult.ok).toBe(false);
    if (!tamperedResult.ok) {
      expect(tamperedResult.refusals.some((entry) => entry.code === "artifact.hash-mismatch")).toBe(true);
    }

    const resized = join(fx.root, "resized");
    cpSync(out, resized, { recursive: true });
    writeFileSync(join(resized, "anchor", "goal-contract.md"), `${original}extra bytes\n`, "utf8");
    const resizedResult = verifyArtifactBundle(resized);
    expect(resizedResult.ok).toBe(false);
    if (!resizedResult.ok) {
      expect(resizedResult.refusals.some((entry) => entry.code === "artifact.size-mismatch")).toBe(true);
      expect(resizedResult.refusals.some((entry) => entry.code === "artifact.hash-mismatch")).toBe(true);
    }

    const unlisted = join(fx.root, "unlisted");
    cpSync(out, unlisted, { recursive: true });
    writeFileSync(join(unlisted, "anchor", "extra.md"), "extra\n", "utf8");
    const unlistedResult = verifyArtifactBundle(unlisted);
    expect(unlistedResult.ok).toBe(false);
    if (!unlistedResult.ok) {
      expect(
        unlistedResult.refusals.some((entry) => entry.code === "artifact.unlisted-file" && entry.path === "anchor/extra.md"),
      ).toBe(true);
    }

    const outside = join(fx.root, "outside.md");
    writeFileSync(outside, "outside\n", "utf8");
    const symlinked = join(fx.root, "symlinked");
    cpSync(out, symlinked, { recursive: true });
    symlinkSync(outside, join(symlinked, "anchor", "link.md"));
    const symlinkResult = verifyArtifactBundle(symlinked);
    expect(symlinkResult.ok).toBe(false);
    if (!symlinkResult.ok) {
      expect(symlinkResult.refusals.some((entry) => entry.code === "artifact.symlink-refused")).toBe(true);
    }

    const escaped = join(fx.root, "escaped");
    cpSync(out, escaped, { recursive: true });
    const escapeManifest = JSON.parse(readFileSync(join(escaped, ARTIFACT_MANIFEST_FILE), "utf8")) as ArtifactManifest;
    const firstEntry = escapeManifest.entries[0]!;
    const escapingEntries = [{ ...firstEntry, path: "../x" }, ...escapeManifest.entries.slice(1)];
    const escapingSections = {
      ...escapeManifest.sections,
      [firstEntry.section]: escapeManifest.sections[firstEntry.section].map((path) =>
        path === firstEntry.path ? "../x" : path,
      ),
    };
    writeFileSync(
      join(escaped, ARTIFACT_MANIFEST_FILE),
      `${JSON.stringify({ ...escapeManifest, entries: escapingEntries, sections: escapingSections }, null, 2)}\n`,
      "utf8",
    );
    const escapedResult = verifyArtifactBundle(escaped);
    expect(escapedResult.ok).toBe(false);
    if (!escapedResult.ok) {
      expect(escapedResult.refusals.some((entry) => entry.code === "artifact.path-escape")).toBe(true);
    }

    const invalid = join(fx.root, "invalid-manifest");
    cpSync(out, invalid, { recursive: true });
    const invalidManifest = JSON.parse(readFileSync(join(invalid, ARTIFACT_MANIFEST_FILE), "utf8")) as Record<string, unknown>;
    writeFileSync(
      join(invalid, ARTIFACT_MANIFEST_FILE),
      `${JSON.stringify({ ...invalidManifest, schemaVersion: "mstar-artifact/0" }, null, 2)}\n`,
      "utf8",
    );
    const invalidResult = verifyArtifactBundle(invalid);
    expect(invalidResult.ok).toBe(false);
    if (!invalidResult.ok) {
      expect(invalidResult.refusals.some((entry) => entry.code === "artifact.manifest-invalid")).toBe(true);
      for (const entry of invalidResult.refusals) {
        expect(entry.message.length).toBeGreaterThan(0);
        expect(entry.recovery.length).toBeGreaterThan(0);
      }
    }
  });

  test("verify and unpack refuse malicious archives without writing outside the target", () => {
    const fx = makeFixture();
    const slipArchive = join(fx.root, "slip.tar.gz");
    writeFileSync(slipArchive, makeRawTarGz([{ path: "../escape.txt", data: "escaped\n" }]));
    const slipVerify = verifyArtifactBundle(slipArchive);
    expect(slipVerify.ok).toBe(false);
    if (!slipVerify.ok) {
      expect(slipVerify.refusals.some((entry) => entry.code === "artifact.archive-unsafe")).toBe(true);
      for (const entry of slipVerify.refusals) {
        expect(entry.message.length).toBeGreaterThan(0);
        expect(entry.recovery.length).toBeGreaterThan(0);
      }
    }
    const slipOut = join(fx.root, "slip-out");
    const slipError = catchBundleError(() => unpackArtifactBundle(slipArchive, slipOut));
    expect(slipError.code).toBe("artifact.bundle-refused");
    expect(slipError.causeCode).toBe("archive-unsafe");
    expect(slipError.recovery.length).toBeGreaterThan(0);
    expect(existsSync(join(fx.root, "escape.txt"))).toBe(false);
    expect(existsSync(slipOut)).toBe(false);

    const symlinkArchive = join(fx.root, "symlink.tar.gz");
    writeFileSync(symlinkArchive, makeRawTarGz([{ path: "anchor/link.md", typeflag: "2" }]));
    const symlinkVerify = verifyArtifactBundle(symlinkArchive);
    expect(symlinkVerify.ok).toBe(false);
    if (!symlinkVerify.ok) {
      expect(symlinkVerify.refusals.some((entry) => entry.code === "artifact.archive-unsafe")).toBe(true);
    }
    const symlinkOut = join(fx.root, "symlink-out");
    const symlinkError = catchBundleError(() => unpackArtifactBundle(symlinkArchive, symlinkOut));
    expect(symlinkError.causeCode).toBe("archive-unsafe");
    expect(existsSync(symlinkOut)).toBe(false);
  });

  test("pack and unpack refuse unsafe outputs and inputs", () => {
    const fx = makeFixture();

    const noSources = catchBundleError(() =>
      packArtifactBundle({ out: join(fx.root, "none"), role: "owner-full", sources: {} }),
    );
    expect(noSources.code).toBe("artifact.bundle-refused");
    expect(noSources.causeCode).toBe("no-sources");
    expect(noSources.recovery.length).toBeGreaterThan(0);

    const nonEmpty = join(fx.root, "existing-dir");
    mkdirSync(nonEmpty, { recursive: true });
    const sentinelPath = join(nonEmpty, "keep.txt");
    writeFileSync(sentinelPath, "keep\n", "utf8");
    const sentinelBefore = readFileSync(sentinelPath);
    const outExists = catchBundleError(() =>
      packArtifactBundle({ out: nonEmpty, role: "owner-full", sources: { anchor: fx.anchor } }),
    );
    expect(outExists.causeCode).toBe("out-exists");
    expect(outExists.recovery.length).toBeGreaterThan(0);
    expect(readFileSync(sentinelPath).equals(sentinelBefore)).toBe(true);

    const existingArchive = join(fx.root, "existing.tar.gz");
    writeFileSync(existingArchive, "keep", "utf8");
    const archiveBefore = readFileSync(existingArchive);
    const archiveExists = catchBundleError(() =>
      packArtifactBundle({ out: existingArchive, role: "owner-full", sources: { anchor: fx.anchor } }),
    );
    expect(archiveExists.causeCode).toBe("out-exists");
    expect(readFileSync(existingArchive).equals(archiveBefore)).toBe(true);

    const symlinkSource = join(fx.root, "symlink-anchor");
    cpSync(fx.anchor, symlinkSource, { recursive: true });
    symlinkSync(join(fx.root, "outside.md"), join(symlinkSource, "link.md"));
    const symlinkError = catchBundleError(() =>
      packArtifactBundle({ out: join(fx.root, "symlink-out"), role: "owner-full", sources: { anchor: symlinkSource } }),
    );
    expect(symlinkError.causeCode).toBe("symlink-refused");
    expect(symlinkError.recovery.length).toBeGreaterThan(0);

    const validOut = join(fx.root, "valid-bundle");
    packArtifactBundle({
      out: validOut,
      role: "owner-full",
      sources: { anchor: fx.anchor },
      now: "2026-12-27T00:00:00.000Z",
    });
    const occupied = join(fx.root, "occupied-unpack");
    mkdirSync(occupied, { recursive: true });
    writeFileSync(join(occupied, "keep.txt"), "keep\n", "utf8");
    const unpackExists = catchBundleError(() => unpackArtifactBundle(validOut, occupied));
    expect(unpackExists.causeCode).toBe("out-exists");
    expect(unpackExists.recovery.length).toBeGreaterThan(0);
  });

  test("packs refuse invalid roles, hardlinked inputs, and non-regular entries", () => {
    const fx = makeFixture();
    const badRole = catchBundleError(() =>
      packArtifactBundle({ out: join(fx.root, "bad-role"), role: "bogus" as never, sources: { anchor: fx.anchor } }),
    );
    expect(badRole.code).toBe("artifact.bundle-refused");
    expect(badRole.causeCode).toBe("input-invalid");
    expect(badRole.recovery.length).toBeGreaterThan(0);

    const hardlinkAnchor = join(fx.root, "hardlink-anchor");
    writeTree(hardlinkAnchor, { "a.md": "linked\n" });
    linkSync(join(hardlinkAnchor, "a.md"), join(hardlinkAnchor, "b.md"));
    const hardlinkPack = catchBundleError(() =>
      packArtifactBundle({ out: join(fx.root, "hardlink-out"), role: "owner-full", sources: { anchor: hardlinkAnchor } }),
    );
    expect(hardlinkPack.causeCode).toBe("hardlink-refused");
    expect(hardlinkPack.recovery.length).toBeGreaterThan(0);

    const fifoAnchor = join(fx.root, "fifo-anchor");
    writeTree(fifoAnchor, { "a.md": "plain\n" });
    execFileSync("mkfifo", [join(fifoAnchor, "pipe")]);
    const fifoPack = catchBundleError(() =>
      packArtifactBundle({ out: join(fx.root, "fifo-out"), role: "owner-full", sources: { anchor: fifoAnchor } }),
    );
    expect(fifoPack.causeCode).toBe("non-regular-refused");
    expect(fifoPack.recovery.length).toBeGreaterThan(0);
  });

  test("pack refuses archive paths that cannot be represented in ustar", () => {
    const fx = makeFixture();
    const longAnchor = join(fx.root, "long-anchor");
    const segment = "s".repeat(60);
    writeTree(join(longAnchor, segment, segment, segment, segment), { "leaf.md": "deep\n" });
    const archiveOut = join(fx.root, "long.tar.gz");
    const error = catchBundleError(() =>
      packArtifactBundle({ out: archiveOut, role: "owner-full", sources: { anchor: longAnchor } }),
    );
    expect(error.code).toBe("artifact.bundle-refused");
    expect(error.causeCode).toBe("archive-path-unsupported");
    expect(error.recovery.length).toBeGreaterThan(0);
    expect(existsSync(archiveOut)).toBe(false);
  });

  test("verify refuses an invalid createdAt and unsorted or duplicated manifest entries", () => {
    const fx = makeFixture();
    const out = join(fx.root, "bundle");
    packArtifactBundle({ out, role: "owner-full", sources: { anchor: fx.anchor }, now: "2026-12-27T00:00:00.000Z" });

    const badDate = join(fx.root, "bad-date");
    cpSync(out, badDate, { recursive: true });
    mutateManifest(badDate, (manifest) => {
      manifest.createdAt = "not-a-date";
    });
    const badDateResult = verifyArtifactBundle(badDate);
    expect(badDateResult.ok).toBe(false);
    if (!badDateResult.ok) expect(badDateResult.refusals[0]?.code).toBe("artifact.manifest-invalid");

    const unsorted = join(fx.root, "unsorted");
    cpSync(out, unsorted, { recursive: true });
    mutateManifest(unsorted, (manifest) => {
      (manifest.entries as unknown[]).reverse();
    });
    const unsortedResult = verifyArtifactBundle(unsorted);
    expect(unsortedResult.ok).toBe(false);
    if (!unsortedResult.ok) expect(unsortedResult.refusals[0]?.code).toBe("artifact.manifest-invalid");

    writeTree(fx.anchor, { "x.diff": "diff\n", "y.patch": "patch\n" });
    const blindOut = join(fx.root, "blind-bundle");
    packArtifactBundle({
      out: blindOut,
      role: "blind-verifier",
      sources: { anchor: fx.anchor },
      now: "2026-12-27T00:00:00.000Z",
    });
    const dupStripped = join(fx.root, "dup-stripped");
    cpSync(blindOut, dupStripped, { recursive: true });
    mutateManifest(dupStripped, (manifest) => {
      const stripped = manifest.strippedEntries as Array<Record<string, unknown>>;
      stripped.splice(1, 0, { ...stripped[0]! });
    });
    const dupResult = verifyArtifactBundle(dupStripped);
    expect(dupResult.ok).toBe(false);
    if (!dupResult.ok) expect(dupResult.refusals[0]?.code).toBe("artifact.manifest-invalid");

    const unsortedStripped = join(fx.root, "unsorted-stripped");
    cpSync(blindOut, unsortedStripped, { recursive: true });
    mutateManifest(unsortedStripped, (manifest) => {
      (manifest.strippedEntries as unknown[]).reverse();
    });
    const unsortedStrippedResult = verifyArtifactBundle(unsortedStripped);
    expect(unsortedStrippedResult.ok).toBe(false);
    if (!unsortedStrippedResult.ok) expect(unsortedStrippedResult.refusals[0]?.code).toBe("artifact.manifest-invalid");
  });

  test("verify and unpack refuse directory hardlinks and non-regular entries", () => {
    const fx = makeFixture();
    const out = join(fx.root, "bundle");
    packArtifactBundle({
      out,
      role: "owner-full",
      sources: { anchor: fx.anchor },
      now: "2026-12-27T00:00:00.000Z",
    });
    const hardlinked = join(fx.root, "hardlinked");
    cpSync(out, hardlinked, { recursive: true });
    const goalPath = join(hardlinked, "anchor", "goal-contract.md");
    const twinPath = join(fx.root, "goal-twin.md");
    writeFileSync(twinPath, readFileSync(goalPath));
    rmSync(goalPath);
    linkSync(twinPath, goalPath);
    const hardlinkResult = verifyArtifactBundle(hardlinked);
    expect(hardlinkResult.ok).toBe(false);
    if (!hardlinkResult.ok) {
      expect(hardlinkResult.refusals[0]?.code).toBe("artifact.hardlink-refused");
      expect(hardlinkResult.refusals[0]?.recovery.length).toBeGreaterThan(0);
    }
    const hardlinkOut = join(fx.root, "hardlink-unpack");
    const hardlinkError = catchBundleError(() => unpackArtifactBundle(hardlinked, hardlinkOut));
    expect(hardlinkError.causeCode).toBe("hardlink-refused");
    expect(existsSync(hardlinkOut)).toBe(false);

    const fifoBundle = join(fx.root, "fifo-bundle");
    cpSync(out, fifoBundle, { recursive: true });
    execFileSync("mkfifo", [join(fifoBundle, "anchor", "pipe")]);
    const fifoResult = verifyArtifactBundle(fifoBundle);
    expect(fifoResult.ok).toBe(false);
    if (!fifoResult.ok) {
      expect(
        fifoResult.refusals.some((entry) => entry.code === "artifact.archive-unsafe" && entry.path === "anchor/pipe"),
      ).toBe(true);
    }
  });

  test("verify reports manifest refusals before symlink refusals", () => {
    const fx = makeFixture();
    const out = join(fx.root, "bundle");
    packArtifactBundle({ out, role: "owner-full", sources: { anchor: fx.anchor }, now: "2026-12-27T00:00:00.000Z" });
    const mixed = join(fx.root, "mixed");
    cpSync(out, mixed, { recursive: true });
    const outside = join(fx.root, "outside.md");
    writeFileSync(outside, "outside\n");
    symlinkSync(outside, join(mixed, "anchor", "link.md"));
    mutateManifest(mixed, (manifest) => {
      manifest.schemaVersion = "mstar-artifact/0";
    });
    const result = verifyArtifactBundle(mixed);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusals[0]?.code).toBe("artifact.manifest-invalid");
      expect(result.refusals.some((entry) => entry.code === "artifact.symlink-refused")).toBe(true);
    }
  });

  test("verify and unpack refuse archives with non-zero data after the end-of-archive marker", () => {
    const fx = makeFixture();
    const archive = join(fx.root, "trailing.tar.gz");
    const hidden = Buffer.alloc(512);
    hidden.write("hidden payload", 0, "utf8");
    writeFileSync(archive, makeRawTarGz([{ path: "anchor/goal-contract.md", data: "# Goal\n" }], hidden));
    const verified = verifyArtifactBundle(archive);
    expect(verified.ok).toBe(false);
    if (!verified.ok) {
      expect(verified.refusals[0]?.code).toBe("artifact.archive-unsafe");
      expect(verified.refusals[0]?.message).toContain("non-zero data after the end-of-archive marker");
      expect(verified.refusals[0]?.recovery.length).toBeGreaterThan(0);
    }
    const out = join(fx.root, "trailing-out");
    const error = catchBundleError(() => unpackArtifactBundle(archive, out));
    expect(error.code).toBe("artifact.bundle-refused");
    expect(error.causeCode).toBe("archive-unsafe");
    expect(existsSync(out)).toBe(false);
  });

  test("verify and unpack refuse manifest entries that collide with a directory prefix", () => {
    const fx = makeFixture();
    const anchorData = Buffer.from("directory placeholder\n", "utf8");
    const childData = Buffer.from("child\n", "utf8");
    const entryFor = (path: string, data: Buffer) => ({
      path,
      section: "anchor" as const,
      size: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    });
    const manifest = {
      schemaVersion: ARTIFACT_SCHEMA_VERSION,
      bundleId: "prefix-collision",
      role: "owner-full",
      redacted: true,
      createdAt: "2026-12-27T00:00:00.000Z",
      sourceRepo: "example/repo",
      sourceRef: "abc123",
      sections: { anchor: ["anchor", "anchor/x.md"], evidence: [], decisions: [], tamperLock: [] },
      entries: [entryFor("anchor", anchorData), entryFor("anchor/x.md", childData)],
      strippedEntries: [],
    };
    const archive = join(fx.root, "prefix-collision.tar.gz");
    writeFileSync(archive, makeRawTarGz([
      { path: ARTIFACT_MANIFEST_FILE, data: `${JSON.stringify(manifest, null, 2)}\n` },
      { path: "anchor", data: anchorData.toString("utf8") },
      { path: "anchor/x.md", data: childData.toString("utf8") },
    ]));

    const verified = verifyArtifactBundle(archive);
    expect(verified.ok).toBe(false);
    if (!verified.ok) {
      expect(verified.refusals[0]?.code).toBe("artifact.manifest-invalid");
      expect(verified.refusals[0]?.path).toBe("anchor/x.md");
      expect(verified.refusals[0]?.recovery.length).toBeGreaterThan(0);
    }

    const out = join(fx.root, "prefix-collision-out");
    const error = catchBundleError(() => unpackArtifactBundle(archive, out));
    expect(error.code).toBe("artifact.bundle-refused");
    expect(error.causeCode).toBe("manifest-invalid");
    expect(error.recovery.length).toBeGreaterThan(0);
    expect(existsSync(out)).toBe(false);
  });

  test("encodeTarGz refuses archives over the entry and uncompressed-size limits", () => {
    const tooMany = Array.from({ length: MAX_ARCHIVE_ENTRIES + 1 }, (_, index) => ({
      path: `f-${index}.txt`,
      data: Buffer.alloc(0),
    }));
    const entryError = catchBundleError(() => encodeTarGz(tooMany));
    expect(entryError.code).toBe("artifact.bundle-refused");
    expect(entryError.causeCode).toBe("archive-limits");
    expect(entryError.recovery.length).toBeGreaterThan(0);

    const oversized = catchBundleError(() => encodeTarGz([
      { path: "big.bin", data: Buffer.alloc(MAX_ARCHIVE_UNCOMPRESSED_BYTES - 1024) },
    ]));
    expect(oversized.code).toBe("artifact.bundle-refused");
    expect(oversized.causeCode).toBe("archive-limits");
    expect(oversized.recovery.length).toBeGreaterThan(0);
  });

  test("verify refuses archives beyond the decompression limits", () => {
    const fx = makeFixture();
    const bigArchive = join(fx.root, "bomb.tar.gz");
    writeFileSync(bigArchive, gzipSync(Buffer.alloc(MAX_ARCHIVE_UNCOMPRESSED_BYTES + 1024)));
    const bigResult = verifyArtifactBundle(bigArchive);
    expect(bigResult.ok).toBe(false);
    if (!bigResult.ok) {
      expect(bigResult.refusals[0]?.code).toBe("artifact.archive-unsafe");
      expect(bigResult.refusals[0]?.message).toContain("limit");
    }
    const manyArchive = join(fx.root, "many.tar.gz");
    const entries = Array.from({ length: MAX_ARCHIVE_ENTRIES + 1 }, (_, index) => ({ path: `f-${index}.txt` }));
    writeFileSync(manyArchive, makeRawTarGz(entries));
    const manyResult = verifyArtifactBundle(manyArchive);
    expect(manyResult.ok).toBe(false);
    if (!manyResult.ok) expect(manyResult.refusals[0]?.code).toBe("artifact.archive-unsafe");
  });
});
