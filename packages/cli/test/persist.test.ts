// see packages/cli/AGENTS.md — build engine before running this CLI shard.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { persistPayloadContracts } from "@mstar-harness/engine/kernel";
import { runCli as spawnCli, type RunResult } from "./harness";

type CommandEnvelope = {
  command: string;
  status: "ok" | "refused" | "usage";
  code: string;
  exitCode: number;
  message?: string;
  data?: unknown;
};

const envelope = (result: RunResult): CommandEnvelope => JSON.parse(result.stdout) as CommandEnvelope;
const message = (result: RunResult): string => envelope(result).message ?? "";
const persistedPayload = (result: RunResult): unknown => {
  const data = envelope(result).data;
  if (data === null || typeof data !== "object" || !("payload" in data)) throw new Error("expected persist payload");
  return data.payload;
};
const runCli = (args: string[], opts: { cwd?: string; env?: Record<string, string | undefined> } = {}): RunResult =>
  spawnCli(args, { ...opts, env: { MSTAR_STORE_MODULE: undefined, ...opts.env } });
const harnessOpts = (dir: string): { cwd: string } => ({ cwd: dirname(dir) });

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "mstar-persist-cli-"));
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
    const harness = join(dir, ".mstar");
    mkdirSync(harness, { recursive: true });
    fn(harness);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writePayload(dir: string, name: string, payload: unknown): string {
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(payload), "utf8");
  return file;
}

const REVIEW_PAYLOAD = {
  schema: "mstar.review/v1",
  verdict: "needs fixes",
  summary_md: "2 findings: 1 should-fix, 1 nit.",
  findings: [
    { mergeClass: "should-fix", title: "Unhandled null deref", body: "foo() can return null." },
    { mergeClass: "nit", title: "Typo in comment", body: "s/recieve/receive/" },
  ],
  tally: {
    verdict: "needs fixes",
    scorePct: 86,
    tally: { mustFix: 0, shouldFix: 1, nit: 1 },
    chatHeader: "needs fixes \u00b7 86% (good)\nmust-fix=0 should-fix=1 may-fix=0 nit=1",
  },
};

function storeModuleSource(envVar: string, includeSchema = false): string {
  const schemaField = includeSchema ? "schema: doc.schema, " : "";
  return [
    'import { writeFileSync, readFileSync, existsSync } from "node:fs";',
    `const file = process.env.${envVar};`,
    `if (!file) throw new Error("${envVar} is required");`,
    "export function createArtifactStore() {",
    "  return {",
    `    async put(doc) { writeFileSync(file, JSON.stringify({ key: doc.key, ${schemaField}payload: doc.payload })); },`,
    "    async get(ref) {",
    "      if (!existsSync(file)) return undefined;",
    '      const stored = JSON.parse(readFileSync(file, "utf8"));',
    "      return stored.key === ref.key ? stored.payload : undefined;",
    "    },",
    "  };",
    "}",
  ].join("\n");
}

describe("mstar persist — thin CLI adapter smokes", () => {
  test("review and json round-trip through --file and --input into <git root>/.mstar", () => {
    withTempDir((dir) => {
      const reviewFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      expect(runCli(["persist", "write", "review", "--key", "20260827-artifact-store", "--file", reviewFile], harnessOpts(dir)).exitCode).toBe(0);
      expect(existsSync(join(dir, "sdd", "20260827-artifact-store", "review", "report.json"))).toBe(true);
      const gotReview = runCli(["persist", "get", "review", "--key", "20260827-artifact-store"], harnessOpts(dir));
      expect(gotReview.exitCode).toBe(0);
      expect(persistedPayload(gotReview)).toEqual(REVIEW_PAYLOAD);

      const target = join(dir, "loose.json");
      expect(runCli(["persist", "write", "json", "--key", target, "--input", JSON.stringify({ anything: ["goes", 1] })], harnessOpts(dir)).exitCode).toBe(0);
      const gotJson = runCli(["persist", "get", "json", "--key", target], harnessOpts(dir));
      expect(gotJson.exitCode).toBe(0);
      expect(persistedPayload(gotJson)).toEqual({ anything: ["goes", 1] });
    });
  });

  test("review write → list → validated get → delete journey", () => {
    withTempDir((dir) => {
      const reviewFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      expect(runCli(["persist", "write", "review", "--key", "review-journey", "--file", reviewFile], harnessOpts(dir)).exitCode).toBe(0);

      const list = runCli(["persist", "list", "review"], harnessOpts(dir));
      expect(list.exitCode).toBe(0);
      expect(envelope(list).data).toEqual(["review-journey"]);

      const got = runCli(["persist", "get", "review", "--key", "review-journey", "--validate"], harnessOpts(dir));
      expect(got.exitCode).toBe(0);
      expect(persistedPayload(got)).toEqual(REVIEW_PAYLOAD);
      expect((envelope(got).data as { validation: string }).validation).toBe("ok");

      const del = runCli(["persist", "delete", "review", "--key", "review-journey"], harnessOpts(dir));
      expect(del.exitCode).toBe(0);
      expect(envelope(del)).toMatchObject({ command: "persist.delete", status: "ok", data: { deleted: true, kind: "review", key: "review-journey" } });

      const missing = runCli(["persist", "get", "review", "--key", "review-journey"], harnessOpts(dir));
      expect(missing.exitCode).toBe(1);
      expect(message(missing)).toContain("no stored document");
    });
  });

  test("--store loads module, MSTAR_STORE_MODULE pin/re-pin applies, and URI scheme is rejected", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const moduleFile = join(dir, "store-mod.ts");
      writeFileSync(moduleFile, storeModuleSource("PERSIST_MODULE_FILE"), "utf8");
      const outFile = join(dir, "module-out.json");

      const put = runCli(["persist", "write", "review", "--key", "mod-1", "--file", payloadFile, "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: outFile },
      });
      expect(put.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(outFile, "utf8"))).toEqual({ key: "mod-1", payload: REVIEW_PAYLOAD });
      const get = runCli(["persist", "get", "review", "--key", "mod-1", "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: outFile },
      });
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual(REVIEW_PAYLOAD);

      const ambient = join(dir, "ambient-store.ts");
      writeFileSync(ambient, 'export function createArtifactStore() { throw new Error("ambient module loaded"); }', "utf8");
      const previous = process.env.MSTAR_STORE_MODULE;
      process.env.MSTAR_STORE_MODULE = ambient;
      try {
        const pinnedOut = runCli(["persist", "write", "review", "--key", "pin-1", "--file", payloadFile], harnessOpts(dir));
        expect(pinnedOut.exitCode).toBe(0);
        expect(message(pinnedOut)).not.toContain("ambient module loaded");
        const repinned = runCli(["persist", "write", "review", "--key", "pin-2", "--file", payloadFile], {
          env: { MSTAR_STORE_MODULE: moduleFile, PERSIST_MODULE_FILE: outFile },
          ...harnessOpts(dir),
        });
        expect(repinned.exitCode).toBe(0);
        expect(JSON.parse(readFileSync(outFile, "utf8")).key).toBe("pin-2");
      } finally {
        if (previous === undefined) delete process.env.MSTAR_STORE_MODULE;
        else process.env.MSTAR_STORE_MODULE = previous;
      }

      const uri = runCli(["persist", "write", "review", "--key", "k", "--file", payloadFile, "--store", "http://example.com/s.mjs"], harnessOpts(dir));
      expect(uri.exitCode).toBe(1);
      expect(message(uri)).toContain("only filesystem paths are allowed");
    });
  });

  test("--schema fails loud on default FsStore and passes through injected store module", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const refused = runCli(["persist", "write", "review", "--key", "20260827-artifact-store", "--file", payloadFile, "--schema", "mstar.review/v1"], harnessOpts(dir));
      expect(refused.exitCode).toBe(1);
      expect(message(refused)).toContain("FsStore does not persist schema ids");
      expect(existsSync(join(dir, "sdd", "20260827-artifact-store", "review", "report.json"))).toBe(false);

      const moduleFile = join(dir, "schema-store.ts");
      writeFileSync(moduleFile, storeModuleSource("PERSIST_SCHEMA_FILE", true), "utf8");
      const out = join(dir, "schema-store.json");
      const ok = runCli(["persist", "write", "review", "--key", "20260827-artifact-store", "--file", payloadFile, "--schema", "mstar.review/v1", "--store", moduleFile], {
        ...harnessOpts(dir),
        env: { PERSIST_SCHEMA_FILE: out },
      });
      expect(ok.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(out, "utf8")).schema).toBe("mstar.review/v1");
    });
  });

  test("--versioned reports absent token and refuses pluggable store module", () => {
    withTempDir((dir) => {
      const absent = runCli(["persist", "get", "review", "--key", "review-none", "--versioned"], harnessOpts(dir));
      expect(absent.exitCode).toBe(0);
      expect(envelope(absent).data).toEqual({ payload: null, version: "absent" });

      const moduleFile = join(dir, "store-mod.ts");
      writeFileSync(moduleFile, storeModuleSource("PERSIST_MODULE_FILE"), "utf8");
      const refused = runCli(["persist", "get", "review", "--key", "review-abc", "--versioned", "--store", moduleFile], {
        ...harnessOpts(dir),
        env: { PERSIST_MODULE_FILE: join(dir, "recording.json") },
      });
      expect(refused.exitCode).toBe(1);
      expect(envelope(refused).code).toBe("coordination.local-store-required");
    });
  });

  test("publishes review fields and json out-of-contract record in schema and --help", () => {
    const jsonKind = persistPayloadContracts().json;
    const schema = runCli(["schema", "--command", "persist.write"]);
    expect(schema.exitCode, schema.stdout + schema.stderr).toBe(0);
    const descriptor = (JSON.parse(schema.stdout) as {
      data: { descriptor: { payloadSchemas: Record<string, { description?: string; properties?: Record<string, unknown> }> } };
    }).data.descriptor;
    expect(Object.keys(descriptor.payloadSchemas.review?.properties ?? {}))
      .toEqual(expect.arrayContaining(["schema", "verdict", "summary_md", "findings"]));
    expect(descriptor.payloadSchemas.json?.description ?? "").toContain(jsonKind.reason);
    expect(descriptor.payloadSchemas.json?.description ?? "").toContain(jsonKind.alternative);

    const help = runCli(["persist", "write", "--help"]);
    expect(help.exitCode, help.stderr).toBe(0);
    const helpText = help.stdout.replace(/\s+/g, " ");
    expect(helpText).toContain(jsonKind.reason);
    expect(helpText).toContain(jsonKind.alternative);
  });
});
