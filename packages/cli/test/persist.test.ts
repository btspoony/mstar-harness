/** why: CLI `mstar persist` / `persist get` — ArtifactStore persist port.
 *
 * Each case spawns the real CLI entry as a subprocess. The default FsStore
 * resolves the fixed `<git main worktree>/.mstar` root from the child's cwd,
 * so every temp dir below is a real Git main worktree and the spawn cwd is
 * its root — the same resolution the writers use, so the round-trip asserts
 * real file placement. The `--store` / `MSTAR_STORE_MODULE` path loads a
 * self-contained temp module (no engine import — the loader accepts a plain
 * factory).
 *
 * Ordering: run this suite only after `bun run --cwd ../engine build` (run from
 * `packages/cli`) has finished — never beside a concurrent engine build. The
 * engine import below resolves through `packages/engine/dist`, and that build
 * begins with `rm -rf dist`, so a build overlapping this file can take the
 * module out from under it: the run then dies with `Cannot find module
 * @mstar-harness/engine` instead of reporting a test result. `bun run test` in
 * this package builds the engine first; `packages/cli/AGENTS.md` owns the rule.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { persistPayloadContracts } from "@mstar-harness/engine/kernel";
import { synthesizeReview } from "@mstar-harness/engine/review-qc";
import { expectUsageDiagnostic } from "./support/cli-assertions";
import { runCli as spawnCli, type RunResult } from "./harness";

type CommandEnvelope = {
  command: string;
  status: "ok" | "refused" | "usage";
  code: string;
  exitCode: number;
  message?: string;
  data?: unknown;
};

function envelope(result: RunResult): CommandEnvelope {
  return JSON.parse(result.stdout) as CommandEnvelope;
}

function message(result: RunResult): string {
  return envelope(result).message ?? "";
}

function persistedPayload(result: RunResult): unknown {
  const data = envelope(result).data;
  if (data === null || typeof data !== "object" || !("payload" in data)) {
    throw new Error("expected persist response with a payload");
  }
  return data.payload;
}

/** Run the real CLI entry; cwd + env overrides. An ambient MSTAR_STORE_MODULE
 * is pinned out so it cannot redirect a fixture; a caller may re-pin it. */
function runCli(args: string[], opts: { cwd?: string; env?: Record<string, string | undefined> } = {}): RunResult {
  return spawnCli(args, { ...opts, env: { MSTAR_STORE_MODULE: undefined, ...opts.env } });
}


/** why: Temp Git main worktree per test, cleaned up after; the callback receives
 * the fixed harness root `<repo>/.mstar` (created, store-free). */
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

/** Write `payload` as a JSON file under `dir` and return its path. */
function writePayload(dir: string, name: string, payload: unknown): string {
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(payload), "utf8");
  return file;
}

/** why: Spawn opts pinning the store to the harness root `dir`: run the child
 * from its checkout root (`dirname(dir)`) so the fixed-root probe finds
 * `<root>/.mstar` === `dir`. */
function harnessOpts(dir: string): { cwd: string } {
  return { cwd: dirname(dir) };
}

/** Valid payloads (each passes the kind's existing validator). */
const STATUS_PAYLOAD = { version: 2, updated_at: "2026-08-27", workflows: [] };
/** Register-shaped payload: what the retired `residuals` kind used to accept. */
const REGISTER_PAYLOAD = { entries: {} };
/** Minimal valid `mstar.review/v1` envelope (shape; tally consistent
 * — {1 should-fix, 1 nit} ⇒ 100-12-2=86, needs fixes). */
const REVIEW_PAYLOAD = {
  schema: "mstar.review/v1",
  verdict: "needs fixes",
  summary_md: "2 findings: 1 should-fix, 1 nit.",
  findings: [
    {
      mergeClass: "should-fix",
      title: "Unhandled null deref",
      body: "foo() can return null before the call site dereferences it.",
    },
    { mergeClass: "nit", title: "Typo in comment", body: "s/recieve/receive/" },
  ],
  tally: {
    verdict: "needs fixes",
    scorePct: 86,
    tally: { mustFix: 0, shouldFix: 1, nit: 1 },
    chatHeader: "needs fixes \u00b7 86% (good)\nmust-fix=0 should-fix=1 may-fix=0 nit=1",
  },
};

/** Self-contained store module (plain factory — no engine import): put/get
 * over a single JSON file whose path comes from `envVar`. */
function storeModuleSource(envVar: string): string {
  return [
    'import { writeFileSync, readFileSync, existsSync } from "node:fs";',
    `const file = process.env.${envVar};`,
    `if (!file) throw new Error("${envVar} is required");`,
    "export function createArtifactStore() {",
    "  return {",
    "    async put(doc) { writeFileSync(file, JSON.stringify({ key: doc.key, payload: doc.payload })); },",
    "    async get(ref) {",
    "      if (!existsSync(file)) return undefined;",
    '      const stored = JSON.parse(readFileSync(file, "utf8"));',
    "      return stored.key === ref.key ? stored.payload : undefined;",
    "    },",
    "  };",
    "}",
  ].join("\n");
}

/** Self-contained recording store module: writes {kind, key, payload} so a
 * test can assert the kind that reached the store's put. */
function recordingStoreModuleSource(envVar: string): string {
  return [
    'import { writeFileSync } from "node:fs";',
    `const file = process.env.${envVar};`,
    `if (!file) throw new Error("${envVar} is required");`,
    "export function createArtifactStore() {",
    "  return {",
    "    async put(doc) { writeFileSync(file, JSON.stringify({ kind: doc.kind, key: doc.key, payload: doc.payload })); },",
    "    async get() { return undefined; },",
    "  };",
    "}",
  ].join("\n");
}

/**
 * `persist write` validates documents before replacing them. Snapshot writes
 * remain coordinator-session protected; status writes use ordinary replacement.
 */
describe("mstar persist — FsStore round-trip in a fixed <git root>/.mstar harness", () => {
  // Dispositions (issue #428): the status/snapshot persist faces are retired
  // with the pre-activation file route. Protected coordination documents are
  // written only through the engine's lifecycle producers (asserted in the
  // ACTIVE execution suites), and the validated status document is no longer a
  // persist kind. The retired residuals alias refusal below stays asserted.
  test("issue authority: the retired residuals kind refuses with the migration path and writes no register", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "payload.json", REGISTER_PAYLOAD);
      const put = runCli(["persist", "write", "residuals", "--key", "proj-1", "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(put.exitCode).toBe(1);
      expect(message(put)).toContain("residuals is retired");
      expect(message(put)).toContain("issue store is the only findings authority");
      expect(existsSync(join(dir, "projects", "proj-1", "residuals.json"))).toBe(false);
      expect(existsSync(join(dir, "projects"))).toBe(false);

      // The read/delete faces refuse the same way — the kind has no authority.
      const get = runCli(["persist", "get", "residuals", "--key", "proj-1"], harnessOpts(dir));
      expect(get.exitCode).toBe(1);
      expect(message(get)).toContain("residuals is retired");
    });
  });

  test("issue authority: a json alias to a project register is refused and no register file appears", () => {
    withTempDir((dir) => {
      const registerPath = join(dir, "projects", "proj-1", "residuals.json");
      mkdirSync(join(dir, "projects", "proj-1"), { recursive: true });
      const payloadFile = writePayload(dir, "payload.json", REGISTER_PAYLOAD);
      const put = runCli(["persist", "write", "json", "--key", registerPath, "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(put.exitCode).toBe(1);
      expect(message(put)).toContain("project registers are retired migration history");
      expect(existsSync(registerPath)).toBe(false);

      // The alias is not a read path either, and a same-named file outside the
      // resolved project dir is not a register (the guard is boundary-scoped).
      const get = runCli(["persist", "get", "json", "--key", registerPath], harnessOpts(dir));
      expect(get.exitCode).toBe(1);
      const outside = join(dir, "elsewhere", "residuals.json");
      const allowed = runCli(["persist", "write", "json", "--key", outside, "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(allowed.exitCode).toBe(0);
      expect(existsSync(outside)).toBe(true);
    });
  });

  test("review round-trips for a plan-shaped key (sdd/<key>/review/report.json) and an other key (sdd/_reviews/)", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const planShaped = runCli(["persist", "write", "review", "--key", "20260827-artifact-store", "--file", payloadFile], harnessOpts(dir),);
      expect(planShaped.exitCode).toBe(0);
      expect(existsSync(join(dir, "sdd", "20260827-artifact-store", "review", "report.json"))).toBe(true);

      const otherKey = runCli(["persist", "write", "review", "--key", "review-abc", "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(otherKey.exitCode).toBe(0);
      expect(existsSync(join(dir, "sdd", "_reviews", "review-abc.json"))).toBe(true);

      const get = runCli(["persist", "get", "review", "--key", "20260827-artifact-store"], harnessOpts(dir));
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual(REVIEW_PAYLOAD);
    });
  });

  test("json kind persists to the absolute key path", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "payload.json", { hello: "world" });
      const target = join(dir, "custom", "payload.json");
      const put = runCli(["persist", "write", "json", "--key", target, "--file", payloadFile], harnessOpts(dir));
      expect(put.exitCode).toBe(0);
      expect(existsSync(target)).toBe(true);

      const get = runCli(["persist", "get", "json", "--key", target], harnessOpts(dir));
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual({ hello: "world" });
    });
  });

  test("json kind with a non-absolute key is rejected", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "payload.json", { hello: "world" });
      const r = runCli(["persist", "write", "json", "--key", "relative/path.json", "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("absolute path");
    });
  });
});

describe("mstar persist — validators run before put", () => {
  test("review validator rejects an inconsistent envelope (exit 1, no write)", () => {
    withTempDir((dir) => {
      const bad = { ...REVIEW_PAYLOAD, verdict: "approve" };
      const payloadFile = writePayload(dir, "bad-review.json", bad);
      const r = runCli(["persist", "write", "review", "--key", "review-bad", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("refusing to persist invalid review document");
      expect(existsSync(join(dir, "sdd", "_reviews", "review-bad.json"))).toBe(false);
    });
  });

  test("issue authority: the retired residuals kind is refused before any payload is read (exit 1)", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "bad-residuals.json", { nope: 1 });
      const r = runCli(["persist", "write", "residuals", "--key", "proj-1", "--file", payloadFile], harnessOpts(dir),);
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("residuals is retired");
      expect(existsSync(join(dir, "projects", "proj-1", "residuals.json"))).toBe(false);
      // Retirement precedes the payload read: a missing file changes nothing.
      const missing = runCli(["persist", "write", "residuals", "--key", "proj-1", "--file", join(dir, "absent.json")], {
        ...harnessOpts(dir),
      });
      expect(missing.exitCode).toBe(1);
      expect(message(missing)).toContain("residuals is retired");
      expect(message(missing)).not.toContain("payload file not found");
    });
  });

  test("invalid JSON payload is rejected (exit 1)", () => {
    withTempDir((dir) => {
      const payloadFile = join(dir, "bad.json");
      writeFileSync(payloadFile, "{ not json", "utf8");
      const r = runCli(["persist", "write", "json", "--key", join(dir, "out.json"), "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("not valid JSON");
    });
  });
});

describe("mstar persist review — validateMstarReviewV1 before put", () => {
  test("rejects an inspector M1 vocab envelope (exit 1, no write)", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "m1-review.json", { verdict: "approve" });
      const r = runCli(["persist", "write", "review", "--key", "20260827-review-json", "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("refusing to persist invalid review document");
      expect(message(r)).toContain("review.inspector-vocab");
      expect(existsSync(join(dir, "sdd", "20260827-review-json", "review", "report.json"))).toBe(false);
    });
  });

  test("rejects a missing-schema envelope (exit 1, no write)", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "no-schema.json", {
        verdict: "needs fixes",
        summary_md: "summary",
        findings: [],
      });
      const r = runCli(["persist", "write", "review", "--key", "review-abc", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("refusing to persist invalid review document");
      expect(message(r)).toContain("review.missing-schema");
      expect(existsSync(join(dir, "sdd", "_reviews", "review-abc.json"))).toBe(false);
    });
  });

  test("aggregated refusal names every missing review field in one attempt", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "empty.json", {});
      const r = runCli(["persist", "write", "review", "--key", "review-empty", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      const refusal = message(r);
      // One refusal, every problem: the caller repairs the document once.
      expect(refusal).toContain("review.missing-schema");
      expect(refusal).toContain("review.missing-verdict");
      expect(refusal).toContain("review.findings-not-array");
      expect(existsSync(join(dir, "sdd", "_reviews", "review-empty.json"))).toBe(false);
    });
  });

  test("rejects a verdict/tally mismatch (exit 1, no write)", () => {
    withTempDir((dir) => {
      const mismatched = { ...REVIEW_PAYLOAD, verdict: "ship it" };
      const payloadFile = writePayload(dir, "mismatch.json", mismatched);
      const r = runCli(["persist", "write", "review", "--key", "pr-42", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("refusing to persist invalid review document");
      expect(message(r)).toContain("review.verdict-tally-mismatch");
      expect(existsSync(join(dir, "sdd", "_reviews", "pr-42.json"))).toBe(false);
    });
  });

  test("rejects a hand-authored tally missing fields (exit 1, no write)", () => {
    withTempDir((dir) => {
      const doctored = {
        ...REVIEW_PAYLOAD,
        tally: { verdict: "needs fixes" }, // no scorePct / counts / chatHeader
      };
      const payloadFile = writePayload(dir, "doctored-tally.json", doctored);
      const r = runCli(["persist", "write", "review", "--key", "pr-42", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("refusing to persist invalid review document");
      expect(message(r)).toContain("review.tally-malformed");
      expect(existsSync(join(dir, "sdd", "_reviews", "pr-42.json"))).toBe(false);
    });
  });

  test("persists a genuine synthesizeReview product end-to-end (exit 0)", () => {
    withTempDir((dir) => {
      const synthesized = synthesizeReview({
        findings: [
          {
            mergeClass: "should-fix",
            title: "Unhandled null deref",
            body: "foo() can return null before the call site dereferences it.",
          },
          { mergeClass: "nit", title: "Typo in comment", body: "s/recieve/receive/" },
        ],
      });
      const payloadFile = writePayload(dir, "synthesized-review.json", synthesized);
      const r = runCli(["persist", "write", "review", "--key", "pr-7", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(0);
      expect(envelope(r)).toMatchObject({ command: "persist.write", status: "ok", data: { kind: "review", key: "pr-7" } });
      expect(existsSync(join(dir, "sdd", "_reviews", "pr-7.json"))).toBe(true);
    });
  });

  test("accepts an envelope with no summary_md at all (exit 0, persisted)", () => {
    withTempDir((dir) => {
      const absent = synthesizeReview({ findings: REVIEW_PAYLOAD.findings });
      // The optional-narrative contract in the exact shape the CLI receives.
      expect("summary_md" in absent).toBe(false);
      const payloadFile = writePayload(dir, "no-narrative.json", absent);
      const r = runCli(["persist", "write", "review", "--key", "pr-8", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(0);
      expect(envelope(r)).toMatchObject({ command: "persist.write", status: "ok", data: { kind: "review", key: "pr-8" } });

      const get = runCli(["persist", "get", "review", "--key", "pr-8"], harnessOpts(dir));
      expect(get.exitCode).toBe(0);
      const stored = persistedPayload(get) as Record<string, unknown>;
      expect("summary_md" in stored).toBe(false);
      expect(stored.findings).toEqual(REVIEW_PAYLOAD.findings);
    });
  });

  test("still refuses a present-but-blank summary_md (exit 1, no write)", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "blank-narrative.json", { ...REVIEW_PAYLOAD, summary_md: "   " });
      const r = runCli(["persist", "write", "review", "--key", "pr-9", "--file", payloadFile], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("review.blank-summary");
      expect(existsSync(join(dir, "sdd", "_reviews", "pr-9.json"))).toBe(false);
    });
  });

  test("recording store receives kind: review for a valid envelope", () => {
    withTempDir((dir) => {
      const moduleFile = join(dir, "recording-store.ts");
      writeFileSync(moduleFile, recordingStoreModuleSource("RECORDING_STORE_FILE"), "utf8");
      const outFile = join(dir, "recorded.json");
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);

      const put = runCli(["persist", "write", "review", "--key", "pr-134", "--file", payloadFile, "--store", moduleFile], {
        env: { RECORDING_STORE_FILE: outFile },
      });
      expect(put.exitCode).toBe(0);
      const recorded = JSON.parse(readFileSync(outFile, "utf8"));
      expect(recorded.kind).toBe("review");
      expect(recorded.key).toBe("pr-134");
      expect(recorded.payload).toEqual(REVIEW_PAYLOAD);
    });
  });
});

describe("mstar persist — usage errors", () => {
  test("unknown kind → usage, exit 2", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "payload.json", { a: 1 });
      const put = runCli(["persist", "write", "bogus", "--key", "k", "--file", payloadFile], harnessOpts(dir));
      expect(put.exitCode).toBe(2);
      expect(message(put)).toContain("kind must be review or json");

      const get = runCli(["persist", "get", "bogus", "--key", "k"], harnessOpts(dir));
      expect(get.exitCode).toBe(2);
      expect(message(get)).toContain("kind must be review or json");
    });
  });

  test("--file and --input together → usage, exit 2", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "payload.json", { a: 1 });
      const r = runCli([
        "persist", "write", "review", "--key", "k", "--file", payloadFile,
        "--input", JSON.stringify({ alternate: true }),
      ], harnessOpts(dir));
      expect(r.exitCode).toBe(2);
      expect(message(r)).toContain("mutually exclusive");
    });
  });

  test("missing payload file → exit 1", () => {
    withTempDir((dir) => {
      const r = runCli(["persist", "write", "review", "--key", "k", "--file", join(dir, "no-such.json")], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("payload file not found");
    });
  });
});

describe("mstar persist get — absent document", () => {
  test("missing key → exit 1 with a message (no stored document)", () => {
    withTempDir((dir) => {
      const r = runCli(["persist", "get", "review", "--key", "no-such-review"], harnessOpts(dir));
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("no stored document");
    });
  });
});

describe("mstar persist — inline JSON input", () => {
  test("--input supplies a validated replacement payload (round-trip; malformed JSON refuses)", () => {
    withTempDir((dir) => {
      const put = runCli(["persist", "write", "review", "--key", "review-inline", "--input", JSON.stringify(REVIEW_PAYLOAD)], {
        ...harnessOpts(dir),
      });
      expect(put.exitCode).toBe(0);
      expect(existsSync(join(dir, "sdd", "_reviews", "review-inline.json"))).toBe(true);

      const malformed = runCli(["persist", "write", "review", "--key", "review-inline", "--input", "{not json"], {
        ...harnessOpts(dir),
      });
      expect(malformed.exitCode).toBe(1);
      expect(message(malformed)).toContain("not valid JSON");
    });
  });

  test("--input writes an unprotected JSON payload to an absolute key", () => {
    withTempDir((dir) => {
      const target = join(dir, "loose.json");
      const put = runCli(["persist", "write", "json", "--key", target, "--input", JSON.stringify({ anything: ["goes", 1] })], {
        ...harnessOpts(dir),
      });
      expect(put.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ anything: ["goes", 1] });

      const get = runCli(["persist", "get", "json", "--key", target], harnessOpts(dir));
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual({ anything: ["goes", 1] });
    });
  });
});

describe("mstar persist — --store / MSTAR_STORE_MODULE module injection", () => {
  test("--store loads the module and routes the put through it", () => {
    withTempDir((dir) => {
      const moduleFile = join(dir, "store-mod.ts");
      writeFileSync(moduleFile, storeModuleSource("PERSIST_MODULE_FILE"), "utf8");
      const outFile = join(dir, "module-out.json");
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);

      const put = runCli(["persist", "write", "review", "--key", "mod-1", "--file", payloadFile, "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: outFile },
      });
      expect(put.exitCode).toBe(0);
      // The put went through the module (module-out.json), not the FsStore.
      expect(existsSync(outFile)).toBe(true);
      expect(JSON.parse(readFileSync(outFile, "utf8"))).toEqual({ key: "mod-1", payload: REVIEW_PAYLOAD });

      const get = runCli(["persist", "get", "review", "--key", "mod-1", "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: outFile },
      });
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual(REVIEW_PAYLOAD);
    });
  });


  test("the ambient MSTAR_STORE_MODULE is pinned out, and an explicit re-pin still wins", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const ambient = join(dir, "ambient-store.ts");
      writeFileSync(ambient, 'export function createArtifactStore() { throw new Error("ambient module loaded"); }', "utf8");
      const previous = process.env.MSTAR_STORE_MODULE;
      process.env.MSTAR_STORE_MODULE = ambient;
      try {
        // Deleted by the wrapper: the child falls back to the FsStore.
        const pinnedOut = runCli(["persist", "write", "review", "--key", "pin-1", "--file", payloadFile], harnessOpts(dir));
        expect(pinnedOut.exitCode).toBe(0);
        expect(message(pinnedOut)).not.toContain("ambient module loaded");

        // String re-pin reaches the child ahead of the delete.
        const moduleFile = join(dir, "store-mod.ts");
        writeFileSync(moduleFile, storeModuleSource("PERSIST_MODULE_FILE"), "utf8");
        const outFile = join(dir, "module-out.json");
        const repinned = runCli(["persist", "write", "review", "--key", "pin-2", "--file", payloadFile], {
          env: { MSTAR_STORE_MODULE: moduleFile, PERSIST_MODULE_FILE: outFile }, ...harnessOpts(dir) });
        expect(repinned.exitCode).toBe(0);
        expect(existsSync(outFile)).toBe(true);
      } finally {
        if (previous === undefined) delete process.env.MSTAR_STORE_MODULE;
        else process.env.MSTAR_STORE_MODULE = previous;
      }
    });
  });

  test("--store with a URI scheme is rejected before any import", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const r = runCli(["persist", "write", "review", "--key", "k", "--file", payloadFile, "--store", "http://example.com/s.mjs"], {
        ...harnessOpts(dir),
      });
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("only filesystem paths are allowed");
    });
  });
});

describe("mstar persist — --schema under the D3 fail-loud store contract", () => {
  test("--schema + default FsStore is a store refusal: exit 1 with the canonical message", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const r = runCli(["persist", "write", "review", "--key", "20260827-artifact-store", "--file", payloadFile, "--schema", "mstar.review/v1"], harnessOpts(dir),);
      expect(r.exitCode).toBe(1);
      expect(message(r)).toContain("FsStore does not persist schema ids");
      expect(existsSync(join(dir, "sdd", "20260827-artifact-store", "review", "report.json"))).toBe(false);
    });
  });

  test("--schema lands through an injected store module that persists it", () => {
    withTempDir((dir) => {
      const module = join(dir, "schema-store.ts");
      writeFileSync(
        module,
        [
          'import { writeFileSync, readFileSync, existsSync } from "node:fs";',
          "const file = process.env.PERSIST_SCHEMA_FILE;",
          'if (!file) throw new Error("PERSIST_SCHEMA_FILE is required");',
          "export function createArtifactStore() {",
          "  return {",
          "    async put(doc) {",
          "      writeFileSync(file, JSON.stringify({ key: doc.key, schema: doc.schema, payload: doc.payload }));",
          "    },",
          "    async get(ref) {",
          "      if (!existsSync(file)) return undefined;",
          '      const stored = JSON.parse(readFileSync(file, "utf8"));',
          "      return stored.key === ref.key ? stored.payload : undefined;",
          "    },",
          "  };",
          "}",
        ].join("\n"),
        "utf8",
      );
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const out = join(dir, "schema-store.json");
      const r = runCli(["persist", "write", "review", "--key",
      "20260827-artifact-store",
      "--file",
      payloadFile,
      "--schema",
      "mstar.review/v1",
      "--store",
      module,], { ...harnessOpts(dir), env: { PERSIST_SCHEMA_FILE: out } },);
      expect(r.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(out, "utf8")).schema).toBe("mstar.review/v1");
    });
  });
});

describe("mstar persist list — D4/D5 enumeration face", () => {
  // Disposition (issue #428): the snapshot-key enumeration and the status
  // exists-conditional list retired with the pre-activation file route; the
  // review union below is the live enumeration face.
  test("review union: plan-shaped dir keys + _reviews flat keys (D4)", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const planShaped = runCli(["persist", "write", "review", "--key", "20260828-store-cli-faces", "--file", payloadFile], harnessOpts(dir),);
      expect(planShaped.exitCode).toBe(0);
      const flat = runCli(["persist", "write", "review", "--key", "review-abc", "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(flat.exitCode).toBe(0);
      const list = runCli(["persist", "list", "review"], harnessOpts(dir));
      expect(list.exitCode).toBe(0);
      expect(envelope(list).data).toEqual(["20260828-store-cli-faces", "review-abc"]);
    });
  });

  test("empty kind → empty stdout, exit 0 (D5)", () => {
    withTempDir((dir) => {
      const list = runCli(["persist", "list", "review"], harnessOpts(dir));
      expect(list.exitCode).toBe(0);
      expect(envelope(list).data).toEqual([]);
    });
  });

  test("json kind → usage error exit 2 before calling list (D5)", () => {
    withTempDir((dir) => {
      const list = runCli(["persist", "list", "json"], harnessOpts(dir));
      expect(list.exitCode).toBe(2);
      expect(message(list)).toContain("json keys are absolute paths and cannot be listed");
      expect(envelope(list)).toMatchObject({ command: "persist.list", status: "usage", code: "command.invalid-input" });
    });
  });

  test("unknown kind → usage, exit 2", () => {
    withTempDir((dir) => {
      const list = runCli(["persist", "list", "bogus"], harnessOpts(dir));
      expect(list.exitCode).toBe(2);
      expect(message(list)).toContain("kind must be review or json");
    });
  });

  test("injected store without list → usage error exit 2, not TypeError exit 1 (D4 probe)", () => {
    withTempDir((dir) => {
      const moduleFile = join(dir, "store-mod.ts");
      writeFileSync(moduleFile, storeModuleSource("PERSIST_MODULE_FILE"), "utf8");
      const list = runCli(["persist", "list", "review", "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: join(dir, "recording.json") }, ...harnessOpts(dir) });
      expect(list.exitCode).toBe(2);
      expect(message(list)).toContain("store does not support list");
    });
  });
});

/** Self-contained store module WITH delete: records the deleted ref so a
 * test can assert the ref that reached the store's delete (D2 routing). */
function deletingStoreModuleSource(envVar: string): string {
  return [
    'import { writeFileSync } from "node:fs";',
    `const file = process.env.${envVar};`,
    `if (!file) throw new Error("${envVar} is required");`,
    "export function createArtifactStore() {",
    "  return {",
    "    async put() {},",
    "    async get() { return undefined; },",
    "    async delete(ref) { writeFileSync(file, JSON.stringify({ kind: ref.kind, key: ref.key })); },",
    "  };",
    "}",
  ].join("\n");
}

describe("mstar persist get --validate + persist delete — D1/D2 faces", () => {
  test("valid review doc + --validate → exit 0 with the payload and validation: ok (D1)", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const put = runCli(["persist", "write", "review", "--key", "review-d1", "--file", payloadFile], harnessOpts(dir));
      expect(put.exitCode).toBe(0);
      const get = runCli(["persist", "get", "review", "--key", "review-d1", "--validate"], {
        ...harnessOpts(dir),
      });
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual(REVIEW_PAYLOAD);
      expect((envelope(get).data as { validation: string }).validation).toBe("ok");
    });
  });

  test("invalid stored review doc + --validate → exit 1 refused with the put-gate violations (D1)", () => {
    withTempDir((dir) => {
      // Bypass the put gate by writing the backing file directly.
      const target = join(dir, "sdd", "_reviews", "review-bad.json");
      mkdirSync(join(dir, "sdd", "_reviews"), { recursive: true });
      writeFileSync(target, JSON.stringify({ ...REVIEW_PAYLOAD, verdict: "approve" }), "utf8");
      const get = runCli(["persist", "get", "review", "--key", "review-bad", "--validate"], {
        ...harnessOpts(dir),
      });
      expect(get.exitCode).toBe(1);
      expect(envelope(get)).toMatchObject({ command: "persist.get", status: "refused" });
      expect(message(get)).toContain("refusing to persist invalid review document");
    });
  });

  test("without --validate an invalid stored doc still prints raw, exit 0 (D1 read-stays-raw)", () => {
    withTempDir((dir) => {
      const invalid = { schema: "mstar.review/v1", verdict: "bogus" };
      const target = join(dir, "sdd", "_reviews", "review-raw.json");
      mkdirSync(join(dir, "sdd", "_reviews"), { recursive: true });
      writeFileSync(target, JSON.stringify(invalid), "utf8");
      const get = runCli(["persist", "get", "review", "--key", "review-raw"], harnessOpts(dir));
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual(invalid);
      expect(message(get)).not.toContain("validation");
    });
  });

  test("json kind + --validate is a parse-only no-op → exit 0, stderr note json: parse-only (D1)", () => {
    withTempDir((dir) => {
      const loose = { anything: ["goes", 1] };
      const looseFile = writePayload(dir, "loose.json", loose);
      const get = runCli(["persist", "get", "json", "--key", looseFile, "--validate"], {
        ...harnessOpts(dir),
      });
      expect(get.exitCode).toBe(0);
      expect(persistedPayload(get)).toEqual(loose);
      expect((envelope(get).data as { validation: string }).validation).toBe("parse-only");
    });
  });

  test("miss + --validate → exit 1 with the existing miss string; validation never runs (D1)", () => {
    withTempDir((dir) => {
      const get = runCli(["persist", "get", "review", "--key", "no-such-review", "--validate"], {
        ...harnessOpts(dir),
      });
      expect(get.exitCode).toBe(1);
      expect(envelope(get)).toMatchObject({ command: "persist.get", status: "refused" });
      expect(message(get)).toContain("persist get review/no-such-review: no stored document");
      expect(message(get)).not.toContain("validation: ok");
    });
  });

  // Dispositions (issue #428): the protected-kind delete refusals retired with
  // the status/snapshot persist faces — review/json are the only kinds and
  // both delete through the store. The protected-PATH guard (canonical path,
  // not kind name) stays asserted in the coordinated-writer suite.

  test("delete of a review kind deletes and is idempotent for an absent key", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "review.json", REVIEW_PAYLOAD);
      const put = runCli(["persist", "write", "review", "--key", "review-abc", "--file", payloadFile], {
        ...harnessOpts(dir),
      });
      expect(put.exitCode).toBe(0);
      const target = join(dir, "sdd", "_reviews", "review-abc.json");
      expect(existsSync(target)).toBe(true);

      const del = runCli(["persist", "delete", "review", "--key", "review-abc"], harnessOpts(dir));
      expect(del.exitCode).toBe(0);
      expect(envelope(del)).toMatchObject({ command: "persist.delete", status: "ok", data: { deleted: true, kind: "review", key: "review-abc" } });
      expect(existsSync(target)).toBe(false);

      // Idempotent: an already-absent key is a no-op.
      const again = runCli(["persist", "delete", "review", "--key", "review-abc"], harnessOpts(dir));
      expect(again.exitCode).toBe(0);
      expect(envelope(again)).toMatchObject({ command: "persist.delete", status: "ok", data: { deleted: true, kind: "review", key: "review-abc" } });
    });
  });

  test("delete without --key → usage error exit 2 (D5)", () => {
    withTempDir((dir) => {
      const del = runCli(["persist", "delete", "review"], harnessOpts(dir));
      expect(del.exitCode).toBe(2);
      expectUsageDiagnostic(del, "key");
    });
  });

  test("delete with an unknown kind → usage error exit 2 (D5)", () => {
    withTempDir((dir) => {
      const del = runCli(["persist", "delete", "bogus", "--key", "x"], harnessOpts(dir));
      expect(del.exitCode).toBe(2);
      expect(message(del)).toContain("kind must be review or json");
    });
  });

  test("injected store without delete → usage error exit 2, not TypeError exit 1 (D2 probe)", () => {
    withTempDir((dir) => {
      const moduleFile = join(dir, "store-mod.ts");
      writeFileSync(moduleFile, storeModuleSource("PERSIST_MODULE_FILE"), "utf8");
      const del = runCli(["persist", "delete", "review", "--key", "review-abc", "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: join(dir, "recording.json") }, ...harnessOpts(dir) });
      expect(del.exitCode).toBe(2);
      expect(message(del)).toContain("store does not support delete");
    });
  });

  test("injected store with delete → delete routes through the module with the resolved ref (D2)", () => {
    withTempDir((dir) => {
      const moduleFile = join(dir, "store-mod.ts");
      writeFileSync(moduleFile, deletingStoreModuleSource("PERSIST_MODULE_FILE"), "utf8");
      const recording = join(dir, "recording.json");
      const del = runCli(["persist", "delete", "review", "--key", "review-abc", "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: recording }, ...harnessOpts(dir) });
      expect(del.exitCode).toBe(0);
      expect(envelope(del)).toMatchObject({ command: "persist.delete", status: "ok", data: { deleted: true, kind: "review", key: "review-abc" } });
      expect(JSON.parse(readFileSync(recording, "utf8"))).toEqual({ kind: "review", key: "review-abc" });
    });
  });
});

describe("mstar persist coordinated-writer — identity and path boundaries", () => {

  test("an existing review document can be replaced without a byte token", () => {
    withTempDir((dir) => {
      const original = JSON.stringify({ ...REVIEW_PAYLOAD, summary_md: "original summary." });
      mkdirSync(join(dir, "sdd", "_reviews"), { recursive: true });
      writeFileSync(join(dir, "sdd", "_reviews", "review-abc.json"), original, "utf8");
      const payloadFile = writePayload(dir, "payload.json", REVIEW_PAYLOAD);

      const replaced = runCli(["persist", "write", "review", "--key", "review-abc", "--file", payloadFile], harnessOpts(dir));
      expect(replaced.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(join(dir, "sdd", "_reviews", "review-abc.json"), "utf8"))).toEqual(REVIEW_PAYLOAD);
      expect(REVIEW_PAYLOAD).not.toEqual(JSON.parse(original));
    });
  });

  test("a json alias of a protected target is refused by canonical path, not by kind name", () => {
    withTempDir((dir) => {
      const payloadFile = writePayload(dir, "payload.json", STATUS_PAYLOAD);
      const put = runCli(["persist", "write", "json", "--key", join(dir, "status.json"), "--file", payloadFile], harnessOpts(dir),);
      expect(put.exitCode).toBe(1);
      expect(message(put)).toContain("Raw writes are refused for protected coordination documents.");
      expect(existsSync(join(dir, "status.json"))).toBe(false);
    });
  });


  test("--versioned reports the absent token for a missing document (the first-create precondition)", () => {
    withTempDir((dir) => {
      const read = runCli(["persist", "get", "review", "--key", "review-none", "--versioned"], {
        ...harnessOpts(dir),
      });
      expect(read.exitCode).toBe(0);
      expect(envelope(read).data).toEqual({ payload: null, version: "absent" });
    });
  });

  test("--versioned refuses a pluggable store module (no same-host CAS on a remote module)", () => {
    withTempDir((dir) => {
      const moduleFile = join(dir, "store-mod.ts");
      writeFileSync(moduleFile, storeModuleSource("PERSIST_MODULE_FILE"), "utf8");
      const read = runCli(["persist", "get", "review", "--key", "review-abc", "--versioned", "--store", moduleFile], {
        env: { PERSIST_MODULE_FILE: join(dir, "recording.json") }, ...harnessOpts(dir) });
      expect(read.exitCode).toBe(1);
      expect(envelope(read).code).toBe("coordination.local-store-required");
    });
  });
});

/**
 * AC4 for `persist`: the `json` kind cannot be typed — arbitrary JSON has no
 * domain validator — so the published surface must carry that record and the
 * typed alternative instead of presenting an empty schema. The assertions read
 * the statement from the engine contract, not from this file's prose, so a
 * dropped publication fails here.
 */
describe("mstar persist \u2014 published payload contracts", () => {
  test("publishes the review fields and the json out-of-contract record", () => {
    const jsonKind = persistPayloadContracts().json;
    const schema = runCli(["schema", "--command", "persist.write"]);
    expect(schema.exitCode, schema.stdout + schema.stderr).toBe(0);
    const descriptor = (JSON.parse(schema.stdout) as {
      data: { descriptor: { payloadSchemas: Record<string, { description?: string; properties?: Record<string, unknown> }> } };
    }).data.descriptor;
    expect(Object.keys(descriptor.payloadSchemas.review?.properties ?? {}))
      .toEqual(expect.arrayContaining(["schema", "verdict", "summary_md", "findings"]));
    const published = descriptor.payloadSchemas.json?.description ?? "";
    expect(published).toContain(jsonKind.reason);
    expect(published).toContain(jsonKind.alternative);

    const help = runCli(["persist", "write", "--help"]);
    expect(help.exitCode, help.stderr).toBe(0);
    const helpText = help.stdout.replace(/\s+/g, " ");
    expect(helpText).toContain(jsonKind.reason);
    expect(helpText).toContain(jsonKind.alternative);
  });
});
