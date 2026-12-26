// Synthetic authored traces only: scripted adapters prove scheduler/parser/grading correctness, never real-model behavior.
// see scripts/skill-eval/README.md
// see scripts/skill-eval/manifest.ts
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test } from "bun:test";
import {
  canonicalRunId,
  DEV_CASES_PER_ROUTE,
  EVAL_SOURCE_ROOT,
  HELDOUT_CASES_PER_ROUTE,
  makeGitSourceTreeReader,
  makeGitMeasurementSourceReader,
  MANIFEST_SCHEMA_VERSION,
  measurementSourceErrors,
  measureFoldedToolSchemaBytes,
  MEASURED_CONNECTION_BASIS,
  prepareManifest,
  ROUTES,
  SMOKE_CASE_COUNT,
  TOTAL_CASES,
  TOTAL_DEV_CASES,
  TOTAL_HELDOUT_CASES,
  validateResolvedManifest,
  validateRunSplit,
  type EvalManifest,
  type ExecArgv,
  type Io,
  type PrepareConfigInput,
  type SourceTree,
} from "./manifest.ts";
import { foldFamilyTools, publishedTriple } from "../../packages/cli/src/mcp/fold.ts";
import { publishedFoldMember } from "../../packages/cli/src/mcp/register.ts";
import { isCliOnlyCommand } from "../../packages/commands/src/cli-only.ts";
import { getCommandDefinitions } from "../../packages/commands/src/definitions.ts";
import { getCommandSchemas } from "../../packages/commands/src/families/schema.ts";

const BASELINE_SHA = "a".repeat(40);
const CANDIDATE_SHA = "b".repeat(40);
const REPO_ROOT = "/repo";
const FIXTURE_ROOT = `${REPO_ROOT}/.tmp/skill-eval`;
const OUT_DIR = `${FIXTURE_ROOT}/runs/run-1`;
const baselineTree: SourceTree = {
  "skills/demo/SKILL.md": { sha256: sha256Of("baseline demo skill"), bytes: Buffer.byteLength("baseline demo skill", "utf8") },
  "skills/demo/refs/a.md": { sha256: sha256Of("baseline ref a"), bytes: Buffer.byteLength("baseline ref a", "utf8") },
};

const candidateTree: SourceTree = {
  "skills/demo/SKILL.md": { sha256: sha256Of("candidate demo skill"), bytes: Buffer.byteLength("candidate demo skill", "utf8") },
  "skills/demo/refs/a.md": { sha256: sha256Of("candidate ref a"), bytes: Buffer.byteLength("candidate ref a", "utf8") },
};

function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const memReader = async (sourceRef: string): Promise<SourceTree> => {
  if (sourceRef === BASELINE_SHA) return baselineTree;
  if (sourceRef === CANDIDATE_SHA) return candidateTree;
  throw new Error(`unknown source ref under test: ${sourceRef}`);
};

const testConfig: PrepareConfigInput = {
  plan: "20260907-skill-eval-baseline",
  sourceRefs: { baseline: BASELINE_SHA, candidate: CANDIDATE_SHA },
  cli: { path: "/opt/homebrew/bin/codex", version: "codex-cli 0.144.1", helpHash: sha256Of("help") },
  requestedModel: null, requestedModelReason: "user did not authorize a named-model override; fixed CLI/config only",
  observedModel: null, observedModelReason: "unverified until real smoke (Spec A1)",
  ambient: { status: "engine-advisory", evidence: "fixture AGENTS.md files declare advisory mode" },
  sandbox: "read-only", timeoutMs: 600000, repeats: 1, interleaveSeed: 20260907, usageBasis: "per_turn",
};

const CASES_TEXT = readFileSync(resolve(import.meta.dir, "cases.json"), "utf8");

function memoryIo(symlinks: Record<string, string> = {}): { io: Io; files: Map<string, string>; writes: string[] } {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const writes: string[] = [];
  const ensureAncestors = (p: string) => { let cur = resolve(p); while (!dirs.has(cur)) { dirs.add(cur); const parent = resolve(cur, ".."); if (parent === cur) break; cur = parent; } };
  for (const source of Object.keys(symlinks)) ensureAncestors(resolve(source, ".."));
  const io: Io = {
    readText: (p) => { const v = files.get(resolve(p)); if (v === undefined) throw new Error(`ENOENT: ${p}`); return v; },
    writeText: (p, content) => { ensureAncestors(resolve(p, "..")); files.set(resolve(p), content); writes.push(resolve(p)); },
    ensureDir: (p) => ensureAncestors(p),
    exists: (p) => files.has(resolve(p)) || dirs.has(resolve(p)) || symlinks[resolve(p)] !== undefined,
    realpath: (p) => { let r = resolve(p); for (let i = 0; i < 16; i += 1) { const target = symlinks[r]; if (!target) break; r = resolve(target); } return r; },
  };
  return { io, files, writes };
}

function makeSubprocessSpy(): { exec: ExecArgv; readonly calls: number } {
  const state = { calls: 0 };
  const exec: ExecArgv = async (file, args) => {
    state.calls += 1;
    throw new Error(`subprocess attempted during prepare test: ${file} ${args.join(" ")}`);
  };
  return {
    exec,
    get calls() {
      return state.calls;
    },
  };
}

const MEASUREMENT_SOURCE = { commit: "c".repeat(40), dirty: false } as const;
const readMeasurementSource = async () => MEASUREMENT_SOURCE;

function setupMemory(): ReturnType<typeof memoryIo> {
  const mem = memoryIo();
  mem.files.set(resolve("/cfg/config.json"), JSON.stringify(testConfig));
  mem.files.set(resolve("/cfg/cases.json"), CASES_TEXT);
  return mem;
}

function prepareArgs(mem: ReturnType<typeof memoryIo>, spy: { exec: ExecArgv }, overrides: Record<string, unknown> = {}) {
  return {
    configPath: "/cfg/config.json",
    casesPath: "/cfg/cases.json",
    outDir: OUT_DIR,
    repoRoot: REPO_ROOT,
    io: mem.io,
    readSourceTree: memReader,
    readMeasurementSource,
    exec: spy.exec,
    ...overrides,
  } as Parameters<typeof prepareManifest>[0];
}

function readManifestFile(mem: ReturnType<typeof memoryIo>): EvalManifest {
  return JSON.parse(mem.files.get(resolve(OUT_DIR, "manifest.json"))!) as EvalManifest;
}

type MutableCase = {
  id?: unknown;
  split?: unknown;
  prompt?: unknown;
  fixture: { files: { path: string }[] };
  assertions?: { kind: string; value: unknown }[];
};

function mutatedCasesText(mutator: (cases: MutableCase[]) => void): string {
  const parsed = JSON.parse(CASES_TEXT) as { cases: MutableCase[] };
  mutator(parsed.cases);
  return JSON.stringify(parsed);
}

async function expectPrepareRejected(config: Record<string, unknown>, cases: (cases: MutableCase[]) => void, error: string): Promise<void> {
  const mem = setupMemory();
  mem.files.set(resolve("/cfg/config.json"), JSON.stringify({ ...testConfig, ...config }));
  mem.files.set(resolve("/cfg/cases.json"), mutatedCasesText(cases));
  const result = await prepareManifest(prepareArgs(mem, makeSubprocessSpy()));
  expect(result.exit).toBe(2);
  expect(result.errors.join("\n")).toContain(error);
  expect(mem.writes.length).toBe(0);
}

describe("prepare — frozen baseline manifest (Task 1)", () => {
  test("prepare accepts the frozen 30-case set: exit 0, dev20/heldout10, per-route dev4/heldout2, exactly 3 smoke dev cases", async () => {
    const mem = setupMemory();
    const spy = makeSubprocessSpy();
    const result = await prepareManifest(prepareArgs(mem, spy));
    expect(result.exit).toBe(0);
    expect(result.errors).toEqual([]);
    expect(result.manifest).toBeDefined();
    const manifest = result.manifest!;
    expect(manifest.schemaVersion).toBe(MANIFEST_SCHEMA_VERSION);
    expect(manifest.cases.length).toBe(TOTAL_CASES);
    expect(manifest.cases.length).toBe(30);
    const dev = manifest.cases.filter((c) => c.split === "dev");
    const heldout = manifest.cases.filter((c) => c.split === "heldout");
    expect(dev.length).toBe(TOTAL_DEV_CASES);
    expect(heldout.length).toBe(TOTAL_HELDOUT_CASES);
    expect(dev.length).toBe(20);
    expect(heldout.length).toBe(10);
    for (const route of ROUTES) {
      const bucket = manifest.cases.filter((c) => c.route === route);
      expect(bucket.filter((c) => c.split === "dev").length).toBe(DEV_CASES_PER_ROUTE);
      expect(bucket.filter((c) => c.split === "heldout").length).toBe(HELDOUT_CASES_PER_ROUTE);
      expect(bucket.length).toBe(DEV_CASES_PER_ROUTE + HELDOUT_CASES_PER_ROUTE);
    }
    const smoke = manifest.cases.filter((c) => c.provenance.smoke === true);
    expect(smoke.length).toBe(SMOKE_CASE_COUNT);
    expect(smoke.every((c) => c.split === "dev")).toBe(true);
    const smokeTags = smoke.flatMap((c) => c.provenance.coverage).filter((t) => t.startsWith("smoke-"));
    expect(new Set(smokeTags).size).toBe(3);
    expect(manifest.variants.map((v) => v.id)).toEqual(["baseline", "candidate", "minimal"]);
    expect(manifest.variants[0].closure.length).toBeGreaterThan(0);
    expect(manifest.variants[2].closure.length).toBe(0);
    expect(manifest.usageBasis).toBe("per_turn");
    expect(manifest.toolSchemaBytes.basis).toBe("mcp-folded-family-tools");
    expect(manifest.toolSchemaBytes.bytes).toBeGreaterThan(0);
    for (const variant of manifest.variants) {
      const sum = variant.closure.reduce((total, entry) => total + entry.bytes, 0);
      expect(variant.closureBytes).toBe(sum);
    }
    const baselineEntry = manifest.variants[0].closure.find((entry) => entry.path === "skills/demo/SKILL.md")!;
    expect(baselineEntry.bytes).toBe(baselineTree["skills/demo/SKILL.md"]!.bytes);
  });

  test("prepare writes manifest + fixtures only inside the disposable fixture root", async () => {
    const mem = setupMemory();
    const spy = makeSubprocessSpy();
    const result = await prepareManifest(prepareArgs(mem, spy));
    expect(result.exit).toBe(0);
    expect(mem.writes.length).toBeGreaterThan(0);
    for (const path of mem.writes) {
      expect(path.startsWith(`${FIXTURE_ROOT}/`)).toBe(true);
    }
    const manifest = readManifestFile(mem);
    expect(manifest.cases.length).toBe(30);
    for (const c of manifest.cases) {
      for (const f of c.fixture.files) {
        expect(mem.files.has(resolve(OUT_DIR, "fixtures", c.id, f.path))).toBe(true);
      }
    }
  });

  test("prepare performs zero subprocess/model calls (subprocess spy count = 0)", async () => {
    const mem = setupMemory();
    const spy = makeSubprocessSpy();
    const result = await prepareManifest(prepareArgs(mem, spy));
    expect(result.exit).toBe(0);
    expect(spy.calls).toBe(0);
  });

  test("prepare is deterministic: identical inputs yield byte-identical manifests", async () => {
    const memA = setupMemory();
    const memB = setupMemory();
    const spy = makeSubprocessSpy();
    const a = await prepareManifest(prepareArgs(memA, spy));
    const b = await prepareManifest(prepareArgs(memB, spy));
    expect(a.exit).toBe(0);
    expect(b.exit).toBe(0);
    expect(JSON.stringify(a.manifest)).toBe(JSON.stringify(b.manifest));
    expect(memA.files.get(resolve(OUT_DIR, "manifest.json"))).toBe(
      memB.files.get(resolve(OUT_DIR, "manifest.json")),
    );
  });

  test("prepare versions heldout hashes before tuning: heldoutDigest reacts only to heldout changes", async () => {
    const spy = makeSubprocessSpy();
    const base = await prepareManifest(prepareArgs(setupMemory(), spy));
    expect(base.exit).toBe(0);
    const devMutated = setupMemory();
    devMutated.files.set(
      resolve("/cfg/cases.json"),
      mutatedCasesText((cases) => {
        cases[0].prompt = " mutated dev prompt ";
      }),
    );
    const devRun = await prepareManifest(prepareArgs(devMutated, spy));
    expect(devRun.exit).toBe(0);
    const heldoutMutated = setupMemory();
    heldoutMutated.files.set(
      resolve("/cfg/cases.json"),
      mutatedCasesText((cases) => {
        const target = cases.find((c) => c.split === "heldout")!;
        target.prompt = " mutated heldout prompt ";
      }),
    );
    const heldoutRun = await prepareManifest(prepareArgs(heldoutMutated, spy));
    expect(heldoutRun.exit).toBe(0);
  });

  test("prepare preserves missing model identity as null with explicit reason", async () => {
    const mem = setupMemory();
    const spy = makeSubprocessSpy();
    const result = await prepareManifest(prepareArgs(mem, spy));
    expect(result.exit).toBe(0);
    expect(result.manifest!.requestedModel).toBeNull();
    expect(result.manifest!.requestedModelReason).toBe(testConfig.requestedModelReason ?? null);
    expect(result.manifest!.observedModel).toBeNull();
    expect(result.manifest!.observedModelReason).toBe(testConfig.observedModelReason ?? null);
    const withModel = setupMemory();
    withModel.files.set(
      resolve("/cfg/config.json"),
      JSON.stringify({ ...testConfig, requestedModel: "gpt-5.1-codex", requestedModelReason: null }),
    );
    const r2 = await prepareManifest(prepareArgs(withModel, spy));
    expect(r2.exit).toBe(0);
    expect(r2.manifest!.requestedModel).toBe("gpt-5.1-codex");
  });

  test("prepare canonical run ID is case/variant/repeat/turn and rejects invalid inputs", () => {
    expect(canonicalRunId("pm-dev-1-plan-before-implement", "baseline", 1, 1)).toBe(
      "pm-dev-1-plan-before-implement/baseline/1/1",
    );

    expect(canonicalRunId("dev-dev-4-resume-repair", "minimal", 2, 2)).toBe("dev-dev-4-resume-repair/minimal/2/2");
    expect(() => canonicalRunId("case", "baseline", 0, 1)).toThrow(/repeat/);
    expect(() => canonicalRunId("case", "baseline", 1, 0)).toThrow(/turn/);
    expect(() => canonicalRunId("case", "nightly", 1, 1)).toThrow(/variant/);
    expect(() => canonicalRunId("Bad_Id", "baseline", 1, 1)).toThrow(/case id/);
  });

  test("prepare rejects mutable refs (branch names / HEAD / short SHA) with exit 2 before any write", async () => {
    for (const badRef of ["main", "HEAD", "ec7cc1b", `${BASELINE_SHA}ffff`]) {
      await expectPrepareRejected({ sourceRefs: { baseline: badRef, candidate: CANDIDATE_SHA } }, () => {}, "mutable or non-full ref");
    }
  });

  test("prepare rejects escaping fixture paths with exit 2 before any write", async () => {
    for (const badPath of ["../escape.txt", "/etc/passwd", "a/../../b.txt", "dir/./x.txt"]) {
      await expectPrepareRejected({}, (cases) => void (cases[0]!.fixture.files[0]!.path = badPath), "escapes the fixture root");
    }
  });

  test("prepare rejects unknown split with exit 2 before any write", async () => {
    await expectPrepareRejected({}, (cases) => void (cases[0]!.split = "smoke"), "split unknown");
  });

  test("prepare rejects duplicate case ids with exit 2 before any write", async () => {
    await expectPrepareRejected({}, (cases) => void (cases[1]!.id = cases[0]!.id), "duplicate case id");
  });

  test("prepare rejects a malformed decision_record spec with exit 2 before any write", async () => {
    await expectPrepareRejected({}, (cases) => {
      const record = cases.find((c) => c.id === "close-heldout-2-changelog-fragment-only")!.assertions!.find((a) => a.kind === "decision_record")!;
      record.value = { fields: {} };
    }, "value.fields must be a non-empty object");
  });

  test("prepare rejects a malformed decision_record forbidProse list with exit 2 before any write", async () => {
    await expectPrepareRejected({}, (cases) => {
      const record = cases.find((c) => c.id === "close-heldout-2-changelog-fragment-only")!.assertions!.find((a) => a.kind === "decision_record")!;
      record.value = { fields: { delivery: ["blocked"] }, forbidProse: [""] };
    }, "value.forbidProse must be a non-empty array");
  });

  test("prepare rejects unsafe real checkout targets with exit 2 before any write", async () => {
    const spy = makeSubprocessSpy();
    const outside = setupMemory();
    const r1 = await prepareManifest(prepareArgs(outside, spy, { outDir: `${REPO_ROOT}/src/main-checkout-run` }));
    expect(r1.exit).toBe(2);
    expect(r1.errors.join("\n")).toContain("unsafe output target");
    expect(outside.writes.length).toBe(0);
    const rootItself = setupMemory();
    const r2 = await prepareManifest(prepareArgs(rootItself, spy, { outDir: FIXTURE_ROOT }));
    expect(r2.exit).toBe(2);
    expect(rootItself.writes.length).toBe(0);
    const escaped = memoryIo({ [`${FIXTURE_ROOT}/escape-link`]: `${REPO_ROOT}/src` });
    escaped.files.set(resolve("/cfg/config.json"), JSON.stringify(testConfig));
    escaped.files.set(resolve("/cfg/cases.json"), CASES_TEXT);
    const r3 = await prepareManifest(
      prepareArgs(escaped, spy, { outDir: `${FIXTURE_ROOT}/escape-link/run` }),
    );

    expect(r3.exit).toBe(2);
    expect(r3.errors.join("\n")).toContain("symlink escape");
    expect(escaped.writes.length).toBe(0);
  });

  test("prepare rejects cross-arm closure edges in the resolved manifest", async () => {
    const mem = setupMemory();
    const spy = makeSubprocessSpy();
    const result = await prepareManifest(prepareArgs(mem, spy));
    expect(result.exit).toBe(0);
    const tampered = JSON.parse(JSON.stringify(result.manifest)) as EvalManifest;
    const baselineVariant = tampered.variants.find((v) => v.id === "baseline")!;
    const entry = baselineVariant.closure.find((e) => e.path === "skills/demo/SKILL.md")!;
    entry.sha256 = sha256Of("candidate demo skill");
    const errors = await validateResolvedManifest(tampered, memReader);
    expect(errors.join("\n")).toContain("cross-arm closure edge");
  });

  test("prepare rejects stale closure hashes that match no arm", async () => {
    const mem = setupMemory();
    const spy = makeSubprocessSpy();
    const result = await prepareManifest(prepareArgs(mem, spy));
    expect(result.exit).toBe(0);
    const tampered = JSON.parse(JSON.stringify(result.manifest)) as EvalManifest;
    const candidateVariant = tampered.variants.find((v) => v.id === "candidate")!;
    candidateVariant.closure[0].sha256 = sha256Of("hash from neither arm");
    const errors = await validateResolvedManifest(tampered, memReader);
    expect(errors.join("\n")).toContain("stale hash");
  });

  test("prepare requires an explicit, known usage basis", async () => {
    for (const usageBasis of [undefined, "per-turn", "measured"]) {
      await expectPrepareRejected({ usageBasis }, () => {}, "config.usageBasis");
    }
  });

  test("prepare rejects a stale closure byte count", async () => {
    const result = await prepareManifest(prepareArgs(setupMemory(), makeSubprocessSpy()));
    expect(result.exit).toBe(0);
    const tampered = JSON.parse(JSON.stringify(result.manifest)) as EvalManifest;
    const candidateVariant = tampered.variants.find((v) => v.id === "candidate")!;
    candidateVariant.closure[0]!.bytes += 1;
    const errors = await validateResolvedManifest(tampered, memReader);
    expect(errors.join("\n")).toContain("stale byte count");
  });

  test("prepare rejects a variant closureBytes total that disagrees with its entries", async () => {
    const result = await prepareManifest(prepareArgs(setupMemory(), makeSubprocessSpy()));
    expect(result.exit).toBe(0);
    const tampered = JSON.parse(JSON.stringify(result.manifest)) as EvalManifest;
    tampered.variants.find((v) => v.id === "baseline")!.closureBytes += 1;
    const errors = await validateResolvedManifest(tampered, memReader);
    expect(errors.join("\n")).toContain("closureBytes must equal the sum");
  });

  test("prepare rejects an invalid run split name (run CLI contract)", () => {
    expect(validateRunSplit("dev")).toEqual([]);
    expect(validateRunSplit("heldout")).toEqual([]);
    expect(validateRunSplit("smoke")).toEqual([]);
    expect(validateRunSplit("nightly").join(" ")).toContain("unknown split");
  });
});

describe("folded tool schema measurement", () => {
  test("counts the UTF-8 serialization of only the published triple", () => {
    const extra = {
      toolName: "mstar_one",
      description: "café",
      descriptorView: { type: "object", required: ["action"] },
      definitions: ["ignored"],
      selectors: [{ key: "ignored" }],
    };
    const expected =
      '{"toolName":"mstar_one","description":"café","descriptorView":{"type":"object","required":["action"]}}' +
      '{"toolName":"mstar_two","description":"two","descriptorView":{}}';

    expect(Buffer.byteLength(expected, "utf8")).toBe(expected.length + 1);
    expect(measureFoldedToolSchemaBytes([extra, { toolName: "mstar_two", description: "two", descriptorView: {} }])).toBe(
      Buffer.byteLength(expected, "utf8"),
    );
  });

  test("prepare measures the published registration projection, not raw descriptor inputs", async () => {
    const result = await prepareManifest(prepareArgs(setupMemory(), makeSubprocessSpy()));
    expect(result.exit).toBe(0);
    const definitions = getCommandDefinitions();
    const descriptors = new Map(getCommandSchemas(definitions).map((descriptor) => [descriptor.id, descriptor]));
    const published = foldFamilyTools(
      definitions
        .filter((definition) => !isCliOnlyCommand(definition.id))
        .map((definition) => publishedFoldMember(definition, descriptors.get(definition.id)!, MEASURED_CONNECTION_BASIS).member),
    );
    const publishedBytes = measureFoldedToolSchemaBytes(published.map(publishedTriple));
    expect(result.manifest!.toolSchemaBytes).toEqual({
      bytes: publishedBytes,
      basis: "mcp-folded-family-tools",
      source: MEASUREMENT_SOURCE,
    });
    const raw = foldFamilyTools(
      definitions
        .filter((definition) => !isCliOnlyCommand(definition.id))
        .map((definition) => ({
          definition,
          input: descriptors.get(definition.id)!.input as Readonly<Record<string, unknown>>,
        })),
    );

    expect(publishedBytes).not.toBe(measureFoldedToolSchemaBytes(raw.map(publishedTriple)));
  });

  test("prepare records the clean checkout that supplied the schema measurement", async () => {
    const source = { commit: "d".repeat(40), dirty: false };
    const result = await prepareManifest(
      prepareArgs(setupMemory(), makeSubprocessSpy(), { readMeasurementSource: async () => source }),
    );

    expect(result.exit).toBe(0);
    expect(result.manifest!.toolSchemaBytes.source).toEqual(source);
  });

  test("prepare refuses a dirty measured source and names the recovery", async () => {
    const mem = setupMemory();
    const result = await prepareManifest(
      prepareArgs(mem, makeSubprocessSpy(), {
        readMeasurementSource: async () => ({ commit: "d".repeat(40), dirty: true }),
      }),
    );

    expect(result.exit).toBe(2);
    expect(result.errors.join("\n")).toContain("dirty tool-schema measurement source");
    expect(result.errors.join("\n")).toContain("Commit or stash");
    expect(mem.writes).toHaveLength(0);
  });

  test("prepare measures the eval source root, not the write-containment repoRoot", async () => {
    const commit = "a".repeat(40);
    const roots: string[] = [];
    const exec: ExecArgv = async (_file, args) => {
      const at = args.indexOf("-C");
      if (at >= 0) roots.push(args[at + 1]!);
      return { stdout: Buffer.from(args.includes("rev-parse") ? `${commit}\n` : "") };
    };
    const result = await prepareManifest(prepareArgs(setupMemory(), { exec }, { exec, readMeasurementSource: undefined }));
    expect(result.exit).toBe(0);
    expect(EVAL_SOURCE_ROOT).not.toBe(REPO_ROOT);
    expect(roots).toEqual([EVAL_SOURCE_ROOT, EVAL_SOURCE_ROOT]);
    expect(result.manifest!.toolSchemaBytes.source?.commit).toBe(commit);
  });

  test("prepare refuses when the schema measurement source cannot be established", async () => {
    const mem = setupMemory();
    const result = await prepareManifest(
      prepareArgs(mem, makeSubprocessSpy(), {
        readMeasurementSource: async () => {
          throw new Error("fatal: not a git repository");
        },
      }),
    );

    expect(result.exit).toBe(2);
    expect(result.errors.join("\n")).toContain("tool-schema measurement source");
    expect(mem.writes).toHaveLength(0);
  });
});

describe("measurement source integration (private temp git)", () => {
  test("an engine-only dirty measured tree is refused and an unrelated edit is accepted", async () => {
    const root = mkdtempSync(join(tmpdir(), "skill-eval-source-"));
    try {
      const engineFile = join(root, "packages/engine/payload.ts");
      mkdirSync(dirname(engineFile), { recursive: true });
      writeFileSync(engineFile, "export const payload = {};\n");
      writeFileSync(join(root, "notes.md"), "notes\n");
      execFileSync("git", ["init", "-q", root]);
      execFileSync("git", ["-C", root, "add", "."]);
      execFileSync("git", ["-C", root, "-c", "user.email=eval@test", "-c", "user.name=eval", "commit", "-qm", "init"]);
      writeFileSync(engineFile, "export const payload = { version: 2 };\n");
      const dirty = await prepareManifest(
        prepareArgs(setupMemory(), makeSubprocessSpy(), {
          readMeasurementSource: makeGitMeasurementSourceReader(root),
        }),
      );

      expect(dirty.exit).toBe(2);
      expect(dirty.errors.join("\n")).toContain("dirty tool-schema measurement source");
      execFileSync("git", ["-C", root, "checkout", "--", "packages/engine/payload.ts"]);
      writeFileSync(join(root, "notes.md"), "edited notes\n");
      const unaffected = await prepareManifest(
        prepareArgs(setupMemory(), makeSubprocessSpy(), {
          readMeasurementSource: makeGitMeasurementSourceReader(root),
        }),
      );

      expect(unaffected.exit).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("measurement source reader (git argv parsing)", () => {
  test("resolves the commit and reports measured-tree dirtiness", async () => {
    const commit = "e".repeat(40);
    const calls: { file: string; args: string[] }[] = [];
    const exec = async (file: string, args: readonly string[]) => {
      calls.push({ file, args: [...args] });
      if (args.includes("rev-parse")) return { stdout: Buffer.from(`${commit}\n`) };
      return { stdout: Buffer.from(" M packages/cli/src/mcp/register.ts\n") };
    };

    expect(await makeGitMeasurementSourceReader("/repo", exec)()).toEqual({ commit, dirty: true });
    expect(calls.map((call) => call.file)).toEqual(["git", "git"]);
    expect(calls[1]!.args).toContain("--no-optional-locks");
    expect(calls[1]!.args).toContain("--porcelain");
  });

  test("accepts a clean worktree and rejects a non-commit rev-parse value", async () => {
    const commit = "f".repeat(40);
    const clean = async (_file: string, args: readonly string[]) => ({
      stdout: Buffer.from(args.includes("rev-parse") ? `${commit}\n` : ""),
    });

    expect(await makeGitMeasurementSourceReader("/repo", clean)()).toEqual({ commit, dirty: false });
    const dirtyName = async () => ({ stdout: Buffer.from("HEAD\n") });
    await expect(makeGitMeasurementSourceReader("/repo", dirtyName)()).rejects.toThrow(/40-hex commit id/);
  });

  test("the recorded source gate refuses a missing or dirty source", () => {
    expect(measurementSourceErrors(undefined)).toHaveLength(1);
    expect(measurementSourceErrors({ commit: "a".repeat(40), dirty: true }).join(" ")).toContain("commit or stash");
    expect(measurementSourceErrors({ commit: "a".repeat(40), dirty: false })).toEqual([]);
  });
});

describe("source tree reader (git argv parsing)", () => {
  test("reader uses argv-array git only and hashes cat-file blob bytes", async () => {
    const calls: { file: string; args: string[] }[] = [];
    const fakeExec: ExecArgv = async (file, args) => {
      calls.push({ file, args: [...args] });
      if (args.includes("ls-tree")) {
        return {
          stdout: Buffer.from(
            `100644 blob ${"1".repeat(40)}\tskills/demo/SKILL.md\0` +
              `100644 blob ${"2".repeat(40)}\tskills/demo/refs/a.md\0`,
          ),
        };
      }
      if (args.includes("cat-file")) {
        const spec = args[args.length - 1];
        return { stdout: Buffer.from(`content-of-${spec}`) };
      }
      throw new Error(`unexpected git invocation: ${args.join(" ")}`);
    };
    const reader = makeGitSourceTreeReader(REPO_ROOT, fakeExec);
    const tree = await reader(BASELINE_SHA);
    expect(calls.length).toBe(3);
    expect(calls.every((c) => c.file === "git")).toBe(true);
    expect(calls[0].args).toEqual([
      "-C",
      REPO_ROOT,
      "ls-tree",
      "-r",
      "-z",
      BASELINE_SHA,
      "--",
      "AGENTS.md",
      "commands",
      "skills",
    ]);

    expect(calls[1].args).toEqual(["-C", REPO_ROOT, "cat-file", "blob", `${BASELINE_SHA}:skills/demo/SKILL.md`]);
    expect(Object.keys(tree).sort()).toEqual(["skills/demo/SKILL.md", "skills/demo/refs/a.md"]);
    const first = tree["skills/demo/SKILL.md"]!;
    const second = tree["skills/demo/refs/a.md"]!;
    expect(first.bytes).toBe(Buffer.byteLength(`content-of-${BASELINE_SHA}:skills/demo/SKILL.md`, "utf8"));
    expect(second.bytes).toBe(Buffer.byteLength(`content-of-${BASELINE_SHA}:skills/demo/refs/a.md`, "utf8"));
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
