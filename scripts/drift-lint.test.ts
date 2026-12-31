/** see scripts/drift-lint.ts — Guard 1–25 semantics.
 * Guard 12 walks scripts/adr-check.ts; per-code semantics: see scripts/adr-check.test.ts */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import { AUDIT_CATEGORIES } from "../packages/engine/src/domains/review-qc/index.ts";
import { VERIFICATION_CADENCES, VERIFICATION_VERDICTS } from "../packages/engine/src/domains/run/verification.ts";
import { CANONICAL_ROLE_IDS, DISPATCH_MATRIX } from "../packages/engine/src/kernel/contracts.ts";
import { checkAdrTree, summarizeAdrCheck } from "./adr-check.ts";
import { extractCliGrammar, type CliGrammar } from "./cli-grammar.ts";
import {
  AUDIT_CATEGORY_DOC,
  ENGINE_CHECK_MARKER,
  buildCanonicalCommandInventory,
  buildEngineExportIndex,
  buildEngineExportNames,
  ENGINE_SUBPATH_ENTRIES,
  readEngineSubpathEntries,
  findBrokenReverseSpecCitations,
  LAYER_0_SKILLS,
  TOOL_ADMISSION_MANIFEST,
  readNativeHostToolNames,
  readEngineNamedImports,
  unknownEngineImports,
  checkBilingualContentParity,
  checkBilingualPairing,
  checkCalloutDuplication,
  checkCliCitationsInText,
  checkEngineCallouts,
  checkFiveQuestionCorpus,
  checkGateSurfaceChange,
  checkProvenanceScan,
  checkReferenceCorpus,
  checkRetiredStageNames,
  extractSvgText,
  findRetiredStageSpellings,
  readReferenceCorpus,
  readRetiredStageCorpus,
  RETIRED_STAGE_MACHINE_LITERALS,
  RETIRED_STAGE_OWN_PROCESS,
  RETIRED_STAGE_ROOTS,
  checkSkillIndexCoverage,
  readSkillIndexCoverage,
  readSkillIndexTable,
  checkRolesCorpus,
  checkUseCliSkillCliCitations,
  citesKnowledgeConventions,
  collectProvenanceScanFiles,
  evaluateBilingualGuard,
  extractCategoryRowTokens,
  isGitHubActions,
  readDeclaredBins,
  readGateSide,
  readRolesCorpus,
  readTrackedFiles,
  readUseCliSkillMarkdown,
  findOversizedTestFiles,
  VERIFY_VERDICT_PARITY_FILES,
  VERIFY_CADENCE_PARITY_FILES,
  checkVerifyVerdictsParity,
  ORCH_CARRIERS_DOC,
  ORCH_CHANNEL_READMES,
  parseDeclaredOrcheCarriers,
  checkOrcheCarrierParity,
  checkProposedAdrCodeCitations,
  DISPATCH_MATRIX_DOC,
  checkDispatchMatrixParity,
  checkTerminologyConsistency,
  checkUserFacingDocReferences,
  runParagraphAnchoringGuard,
  checkRetiredCliStoreInstructions,
  readRetiredCliStoreCorpus,
  checkRolePresetParity,
  checkCliGrammarCitations,
  readCliGrammarCorpus,
  checkSeatActionsParity,
  readSeatActions,
  SEAT_ACTIONS_SOURCE,
  SEAT_ACTIONS_DOCS,
  type EngineExportIndex,
  type GateSurfaceInput,
  type ManifestEntry,
} from "./drift-lint.ts";

/** The retired `(when available)` marker, derived from the live one so this
 * file carries no copy of it: both guards must ignore that form (the rename
 * pinned by the marker cases below). */
const RETIRED_CALLOUT_MARKER = ENGINE_CHECK_MARKER.replace(" check:", " check (when available):");

const REPO_ROOT = join(import.meta.dir, "..");
const SKILLS_ROOT = join(REPO_ROOT, "skills");

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content);
  }
}

function withTempDir<T>(run: (dir: string) => T): T;
function withTempDir<T>(files: Record<string, string>, run: (dir: string) => T): T;
function withTempDir<T>(
  runOrFiles: ((dir: string) => T) | Record<string, string>,
  maybeRun?: (dir: string) => T,
): T {
  const dir = mkdtempSync(join(tmpdir(), "drift-lint-"));
  const files = typeof runOrFiles === "function" ? {} : runOrFiles;
  const run = typeof runOrFiles === "function" ? runOrFiles : maybeRun!;
  try {
    writeTree(dir, files);
    const result = run(dir);
    if (result !== null && typeof result === "object" && "then" in result && typeof result.then === "function") {
      throw new Error("withTempDir callback must be synchronous — an async callback would outlive its temp directory");
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runScript(
  script: string,
  cwd: string,
  timeout?: number,
): { status: number; stdout: string; stderr: string } {
  try {
    return {
      status: 0,
      stdout: execFileSync("bun", [script], {
        cwd,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        ...(timeout === undefined ? {} : { timeout }),
      }),
      stderr: "",
    };
  } catch (error) {
    const err = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
    return { status: err.status ?? 1, stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? "") };
  }
}

/** The real shipped corpus as the guard sees it: every mstar-* SKILL.md under
 * `skills/`, with the repo-relative `rel` the guard filters on.
 * see scripts/drift-lint.ts Guard 5, checkRolesCorpus */
const readRealCorpus = () =>
  readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("mstar-"))
    .map((entry) => ({
      rel: `skills/${entry.name}/SKILL.md`,
      text: readFileSync(join(SKILLS_ROOT, entry.name, "SKILL.md"), "utf8"),
    }));

const countMstarSkills = () =>
  readdirSync(SKILLS_ROOT, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && entry.name.startsWith("mstar-"),
  ).length;

const callout = (body: string) => `> ${ENGINE_CHECK_MARKER} ${body}`;
const fixtureDoc = (text: string, rel = "fixture.md") => ({ rel, text });
const PROBE = RETIRED_STAGE_MACHINE_LITERALS[0];
const PROBE2 = RETIRED_STAGE_MACHINE_LITERALS[1];
const stageHits = (rel: string, text: string) => checkRetiredStageNames([{ rel, text }]).hits;
const expectAnyStageHit = (rel: string, text: string) => expect(stageHits(rel, text).length).toBeGreaterThan(0);
const expectCleanStage = (rel: string, text: string) => expect(stageHits(rel, text)).toEqual([]);
const expectStageHit = (rel: string, text: string, needle?: string | RegExp) => {
  const hits = stageHits(rel, text);
  expect(hits).toHaveLength(1);
  if (typeof needle === "string") expect(hits[0]).toContain(needle);
  else if (needle instanceof RegExp) expect(hits[0]).toMatch(needle);
};
const spellHit = (line: string, inFence = false) =>
  expect(findRetiredStageSpellings(line, inFence).length).toBeGreaterThan(0);
const spellClean = (line: string, inFence = false) => expect(findRetiredStageSpellings(line, inFence)).toEqual([]);

const canonicalInventory = () => {
  const { cliCommands, failures } = buildCanonicalCommandInventory(REPO_ROOT);
  expect(failures).toEqual([]);
  const { binNames, failures: binFailures } = readDeclaredBins(join(REPO_ROOT, "packages/cli/package.json"));
  expect(binFailures).toEqual([]);
  return { cliCommands, binNames };
};

describe("checkBilingualPairing — README pairing logic (guard 2)", () => {

  test.each([
    ["both READMEs changed passes", ["README.md", "README_CN.md", "docs/commands.md"], []],
    ["neither README changed passes", ["docs/commands.md", "scripts/drift-lint.ts"], []],
    ["empty change list passes", [], []],
  ] as Array<[name: string, changed: string[], expected: string[]]>)("%s", (_, changed, expected) =>
    expect(checkBilingualPairing(changed)).toEqual(expected),
  );

  test.each([
    ["only README.md changed fails naming the missing CN file", "README.md", "README.md changed but README_CN.md did not"],
    ["only README_CN.md changed fails naming the missing EN file", "README_CN.md", "README_CN.md changed but README.md did not"],
  ] as Array<[name: string, file: string, message: string]>)("%s", (_, file, message) => {
    const failures = checkBilingualPairing([file]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain(message);
  });
});
describe("checkBilingualContentParity — README changed-set mirroring (S-f)", () => {
  const readme = (added: number, deleted: number) => ({ file: "README.md", added, deleted });
  const cn = (added: number, deleted: number) => ({ file: "README_CN.md", added, deleted });

  test.each([
    ["matching added/deleted counts on both READMEs passes", [readme(9, 5), cn(9, 5), { file: "scripts/drift-lint.ts", added: 40, deleted: 10 }], []],
    ["empty change set passes", [], []],
  ] as Array<[name: string, input: Array<{ file: string; added: number; deleted: number }>, expected: string[]]>)(
    "%s",
    (_, input, expected) => expect(checkBilingualContentParity(input)).toEqual(expected),
  );

  test("either README absent from the change set passes (presence guard owns that case)", () => {
    expect(checkBilingualContentParity([readme(9, 5)])).toEqual([]);
    expect(checkBilingualContentParity([readme(0, 0), cn(0, 0)])).toEqual([]);
  });

  test.each([
    ["mismatched added counts fail naming both numbers", [readme(9, 5), cn(2, 5)], "README.md +9/-5 vs README_CN.md +2/-5"],
    ["mismatched deleted counts fail naming both numbers", [readme(9, 5), cn(9, 1)], "README.md +9/-5 vs README_CN.md +9/-1"],
  ] as Array<[name: string, input: Array<{ file: string; added: number; deleted: number }>, message: string]>)(
    "%s",
    (_, input, message) => {
      const failures = checkBilingualContentParity(input);
      expect(failures.length).toBe(1);
      expect(failures[0]).toContain(message);
    },
  );
});
describe("evaluateBilingualGuard — CI fail-loudly vs local skip", () => {

  test("null range + GITHUB_ACTIONS fails loudly with a fetch-depth hint", () => {
    const out = evaluateBilingualGuard(null, { ci: true });
    if (out.status !== "failed") throw new Error(`expected failed, got ${out.status}`);
    expect(out.failures.length).toBe(1);
    expect(out.failures[0]).toContain("fetch-depth: 0");
  });

  test("null range + non-CI skips silently", () => {
    const out = evaluateBilingualGuard(null, { ci: false });
    if (out.status !== "skipped") throw new Error(`expected skipped, got ${out.status}`);
  });

  test("empty range (direct-to-main push) skips by design even in CI", () => {
    const out = evaluateBilingualGuard([], { ci: true });
    if (out.status !== "skipped") throw new Error(`expected skipped, got ${out.status}`);
    expect(out.reason).toContain("empty range");
  });

  test("non-empty range runs the pairing check in CI", () => {
    const unpaired = evaluateBilingualGuard(["README.md"], { ci: true });
    if (unpaired.status !== "checked") throw new Error(`expected checked, got ${unpaired.status}`);
    expect(unpaired.failures.length).toBe(1);
    const paired = evaluateBilingualGuard(["README.md", "README_CN.md"], { ci: true });
    if (paired.status !== "checked") throw new Error(`expected checked, got ${paired.status}`);
    expect(paired.failures).toEqual([]);
  });

  test("GITHUB_ACTIONS env var injection flips the guard to fail-loudly", () => {
    const prev = process.env.GITHUB_ACTIONS;
    try {
      process.env.GITHUB_ACTIONS = "true";
      expect(isGitHubActions()).toBe(true);
      const ciOut = evaluateBilingualGuard(null);
      if (ciOut.status !== "failed") throw new Error(`expected failed, got ${ciOut.status}`);
      process.env.GITHUB_ACTIONS = "false";
      expect(isGitHubActions()).toBe(false);
      const localOut = evaluateBilingualGuard(null);
      if (localOut.status !== "skipped") throw new Error(`expected skipped, got ${localOut.status}`);
    } finally {
      if (prev === undefined) delete process.env.GITHUB_ACTIONS;
      else process.env.GITHUB_ACTIONS = prev;
    }
  });
});
describe("extractCategoryRowTokens — checks-and-lints `<category>` row (guard 1)", () => {

  test("real checks-and-lints.md <category> row yields exactly AUDIT_CATEGORIES", () => {
    const cliMd = readFileSync(join(import.meta.dir, "..", AUDIT_CATEGORY_DOC), "utf8");
    const row = cliMd.split(/\r?\n/).find((l) => /^\|\s*`<category>`\s*\|/.test(l));
    expect(row).toBeDefined();
    expect(extractCategoryRowTokens(row!)).toEqual([...AUDIT_CATEGORIES]);
  });

  test.each([
    ["fabricated token is kept for the membership check (extraction is faithful)", "| `<category>` | recon then focus: `bug`, `deps` | all nine |", ["bug", "deps"]],
    ["plan-field `Category` reference and `<category>` placeholder are filtered", "| `<category>` | plan `Category` field values: `bug` | all nine |", ["bug"]],
  ] as Array<[name: string, row: string, expected: string[]]>)("%s", (_, row, expected) =>
    expect(extractCategoryRowTokens(row)).toEqual(expected),
  );
});
describe("checkEngineCallouts — Guard 1 CLI citation binary-prefix check", () => {
  const declaredBins = () => {
    const manifest: unknown = JSON.parse(readFileSync(join(import.meta.dir, "..", "packages", "cli", "package.json"), "utf8"));
    if (manifest === null || typeof manifest !== "object" || !("bin" in manifest)) return [];
    const bin = manifest.bin;
    return bin !== null && typeof bin === "object" ? Object.keys(bin) : [];
  };
  /** see scripts/drift-lint.ts (EngineExportIndex) — the entries a case does not name export nothing. */
  const subpathIndex = (bySubpath: Record<string, string[]>) => ({
    union: new Set(Object.values(bySubpath).flat()),
    forSubpath: (subpath: string) => new Set(bySubpath[subpath] ?? []),
  }) as const;
  const rel = "skills/mstar-foo/SKILL.md";
  const opts = (
    cliCommands: string[] = ["status snapshot"],
    engineExports: EngineExportIndex = subpathIndex({}),
    binNames: string[] = declaredBins(),
  ) => ({ cliCommands: new Set(cliCommands), engineExports, binNames });

  test("both declared bin names pass — `mstar …` and `mstar-harness …` citations (load-bearing)", () => {
    const binNames = declaredBins();
    expect(binNames).toEqual(expect.arrayContaining(["mstar", "mstar-harness"]));
    const { calloutsChecked, cliCitationsChecked, failures } = checkEngineCallouts(
      [
        { rel, text: callout("run `mstar status snapshot <path>`") },
        { rel, text: callout("run `mstar-harness dispatch validate <file>`") },
      ],
      opts(["status snapshot", "dispatch validate"], subpathIndex({}), binNames),
    );
    expect(calloutsChecked).toBe(2);
    expect(cliCitationsChecked).toBe(2);
    expect(failures).toEqual([]);
  });

  test("undeclared binary prefix fails — `mstarr status validate` (load-bearing)", () => {
    const binNames = declaredBins();
    const { failures } = checkEngineCallouts([{ rel, text: callout("run `mstarr status validate <path>`") }], opts(undefined, undefined, binNames));
    expect(failures).toEqual([`${rel}:1 citation binary "mstarr" is not a declared CLI bin (${binNames.join(" | ")})`]);
  });

  test("unknown command path still fails under a declared bin", () => {
    const { failures } = checkEngineCallouts([{ rel, text: callout("run `mstar bogus validate <path>`") }], opts());
    expect(failures).toEqual([expect.stringContaining('callout references unknown CLI command "mstar bogus validate"')]);
  });

  test("prose outside Engine-check callouts is not scanned", () => {
    const { calloutsChecked, failures } = checkEngineCallouts([{ rel, text: "run `mstarr status validate` in prose" }], opts());
    expect(calloutsChecked).toBe(0);
    expect(failures).toEqual([]);
  });

  test("the collapsed marker is what Guard 1 scans (marker pin)", () => {
    const body = "run `mstar status snapshot <path>`";
    const collapsed = checkEngineCallouts([{ rel, text: callout(body) }], opts());
    expect(collapsed.calloutsChecked).toBe(1);
    expect(collapsed.cliCitationsChecked).toBe(1);
    const legacy = checkEngineCallouts(
      [{ rel, text: `> ${RETIRED_CALLOUT_MARKER} ${body}\n> On \`fail\` -> do not proceed.` }],
      opts(),
    );
    expect(legacy.calloutsChecked).toBe(0);
  });

  test("named engine symbols in a collapsed callout are checked like imports", () => {
    const symbolOpts = opts(undefined, subpathIndex({ kernel: ["assertDefaultBranchProtected", "canonicalizeNearestExisting"] }));
    const known = checkEngineCallouts(
      [{ rel, text: callout("run `mstar status snapshot` (engine `assertDefaultBranchProtected`, `canonicalizeNearestExisting`)") }],
      symbolOpts,
    );
    expect(known.failures).toEqual([]);
    const unknown = checkEngineCallouts(
      [{ rel, text: callout("run `mstar status snapshot` (engine `assertDefaultBranchProtectd`)") }],
      symbolOpts,
    );
    expect(unknown.failures).toEqual([`${rel}:1 callout names unknown engine export "assertDefaultBranchProtectd"`]);
  });
});

describe("engine named imports are validated against the entry they select", () => {
  const index: EngineExportIndex = {
    union: new Set(["validateFindingDoc", "assertDefaultBranchProtected"]),
    forSubpath: (subpath: string) => new Set(subpath === "review-qc" ? ["validateFindingDoc"] : ["assertDefaultBranchProtected"]),
  };

  test("a name the selected subpath does not export fails, even when another subpath exports it", () => {
    expect(unknownEngineImports('import { validateFindingDoc } from "@mstar-harness/engine/lint";', index)).toEqual([
      { specifier: "@mstar-harness/engine/lint", subpath: "lint", name: "validateFindingDoc" },
    ]);
    expect(unknownEngineImports('import { validateFindingDoc } from "@mstar-harness/engine/review-qc";', index)).toEqual([]);
  });

  test("an explicit import from the retired root specifier names nothing — even a name another entry exports", () => {
    // see scripts/drift-lint.ts (EngineExportIndex) — the union serves only the
    // bare-symbol callout form; a real import names a specifier.
    withTempDir(
      { "packages/engine/src/kernel/index.ts": "export const validateFindingDoc = 1;\n" },
      (root) => {
        // see scripts/drift-lint.ts (ENGINE_SUBPATH_ENTRIES) — the entry lives at
        // its published source path, so the real index resolves it.
        const built = buildEngineExportIndex(root);
        expect([...built.union]).toEqual(["validateFindingDoc"]);
        expect([...built.forSubpath("")]).toEqual([]);
        expect(unknownEngineImports('import { validateFindingDoc } from "@mstar-harness/engine";', built)).toEqual([
          { specifier: "@mstar-harness/engine", subpath: "", name: "validateFindingDoc" },
        ]);
      },
    );
  });

  test("a declaration-level `import type` is validated like a value import", () => {
    expect(unknownEngineImports('import type { validateFindingDoc } from "@mstar-harness/engine/lint";', index)).toEqual([
      { specifier: "@mstar-harness/engine/lint", subpath: "lint", name: "validateFindingDoc" },
    ]);
    expect(unknownEngineImports('import type { validateFindingDoc } from "@mstar-harness/engine/review-qc";', index)).toEqual([]);
  });

  test("the compact `import{…}from\"…\"` form is read, as a value or a type import", () => {
    expect(readEngineNamedImports('import{validateFindingDoc}from"@mstar-harness/engine/review-qc";')).toEqual([
      { specifier: "@mstar-harness/engine/review-qc", subpath: "review-qc", name: "validateFindingDoc" },
    ]);
    expect(unknownEngineImports('import type{validateFindingDoc}from"@mstar-harness/engine/lint";', index)).toEqual([
      { specifier: "@mstar-harness/engine/lint", subpath: "lint", name: "validateFindingDoc" },
    ]);
  });

  test("a prototype-key subpath is unknown, not a thrown lookup", () => {
    withTempDir(
      { "packages/engine/src/kernel/index.ts": "export const realExport = 1;\n" },
      (root) => {
        const built = buildEngineExportIndex(root);
        expect([...built.forSubpath("constructor")]).toEqual([]);
        // see scripts/drift-lint.ts (buildEngineExportIndex) — the retired root
        // specifier and an unknown one both answer empty for an import.
        expect([...built.forSubpath("")]).toEqual([]);
        expect(unknownEngineImports('import { whatever } from "@mstar-harness/engine/constructor";', built)).toEqual([
          { specifier: "@mstar-harness/engine/constructor", subpath: "constructor", name: "whatever" },
        ]);
      },
    );
  });

  test("type modifiers and aliases resolve to the imported name", () => {
    expect(readEngineNamedImports('import { type validateFindingDoc, assertDefaultBranchProtected as check } from "@mstar-harness/engine/review-qc";')).toEqual([
      { specifier: "@mstar-harness/engine/review-qc", subpath: "review-qc", name: "validateFindingDoc" },
      { specifier: "@mstar-harness/engine/review-qc", subpath: "review-qc", name: "assertDefaultBranchProtected" },
    ]);
  });

  test("a local named export block publishes its names", () => {
    withTempDir(
      {
        "src/application/collaboration-view.ts":
          "function refuse(message: string): never { throw new Error(message); }\nfunction requireSafeId(label: string, value: string): string { return value; }\nexport { refuse, requireSafeId };\n",
        "src/application/index.ts": 'export * from "./collaboration-view.js";\n',
      },
      (root) => {
        const names = buildEngineExportNames(root, ["src/application/index.ts"]);
        expect(names.has("refuse")).toBe(true);
        expect(names.has("requireSafeId")).toBe(true);
      },
    );
  });

  test("ENGINE_SUBPATH_ENTRIES is derived from packages/engine/package.json#exports (including future exports)", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "packages/engine/package.json"), "utf8")) as {
      exports: Record<string, string | { default?: string }>;
    };
    const expectedSubpaths = Object.entries(pkg.exports)
      .filter(([key, value]) => {
        if (!key.startsWith("./") || key === "./package.json") return false;
        const target = typeof value === "string" ? value : value?.default;
        return typeof target === "string" && target.startsWith("./dist/") && target.endsWith(".js");
      })
      .map(([key]) => key.slice(2))
      .sort();
    expect(Object.keys(ENGINE_SUBPATH_ENTRIES).sort()).toEqual(expectedSubpaths);
    expect(Object.hasOwn(ENGINE_SUBPATH_ENTRIES, "view")).toBe(true);

    withTempDir(
      {
        "packages/engine/package.json": JSON.stringify({
          exports: {
            "./alpha": { default: "./dist/domains/alpha/index.js" },
            "./package.json": "./package.json",
          },
        }),
      },
      (dir) => {
        expect(readEngineSubpathEntries(dir)).toEqual({
          alpha: "packages/engine/src/domains/alpha/index.ts",
        });
        rmSync(join(dir, "packages/engine/package.json"));
        expect(() => readEngineSubpathEntries(dir)).toThrow(/cannot read/);
      },
    );
  });
});

describe("buildEngineExportNames — export inventory scope", () => {

  test("a named re-export contributes only its named exports; the target's internal helpers stay out", () => {
    withTempDir(
      {
        "src/kernel/impl.ts": "export function realExport() {}\nexport function internalHelper() {}\n",
        "src/kernel/index.ts": 'export { realExport } from "./impl.js";\n',
      },
      (root) => {
        const names = buildEngineExportNames(root, ["src/kernel/index.ts"]);
        expect([...names].sort()).toEqual(["realExport"]);
        expect(names.has("internalHelper")).toBe(false);
      },
    );
  });

  test("`export *` still recurses, and a selective star re-export keeps only what it names", () => {
    withTempDir(
      {
        "src/kernel/impl.ts": "export const starred = 1;\nexport const hidden = 2;\n",
        "src/kernel/index.ts": 'export * from "./impl.js";\n',
      },
      (root) => {
        expect([...buildEngineExportNames(root, ["src/kernel/index.ts"])].sort()).toEqual(["hidden", "starred"]);
      },
    );
  });

  test("the shipped engine inventory is non-empty and names real exports only", () => {
    const names = buildEngineExportNames(REPO_ROOT);
    expect(names.size).toBeGreaterThan(0);
    expect(names.has("readDeclaredNodeFloor")).toBe(true);
    expect(names.has("resolveEngineModule")).toBe(false);
  });
});

describe("canonical CLI command inventory", () => {

  test("uses definition paths consumed by the adapter and resolves newly split command callouts", () => {
    const { cliCommands, failures } = buildCanonicalCommandInventory(REPO_ROOT);
    expect(failures).toEqual([]);
    for (const path of [
      "status snapshot",
      "lint",
      "run status",
      "review verify",
      "run archive",
      "issue show",
    ]) expect(cliCommands.has(path)).toBe(true);

    for (const path of ["status snapshot", "lint", "run status", "review verify"]) {
      const { failures: citationFailures } = checkCliCitationsInText(
        "fixture.md",
        `run \`mstar ${path}\``,
        { cliCommands, binNames: ["mstar"] },
      );
      expect(citationFailures).toEqual([]);
    }
  });
});

describe("checkCliCitationsInText — depth-aware nested command validation (Greptile F1)", () => {
  const binNames = ["mstar", "mstar-harness"];
  const cliCommands = new Set([
    "persist",
    "issue show",
    "sdd",
    "sdd workspace",
    "sdd task-brief",
    "sdd review-package",
    "sdd check-context",
    "plan handoff",
  ]);

  test.each([
    [
      "unknown third-level token under a command with children fails",
      "run `mstar sdd evidence totally-fake` here",
      'unknown CLI command "mstar sdd evidence totally-fake"',
    ],
    ["third token after a leaf command is treated as an argument value, not a subcommand", "run `mstar persist get snapshot` here", null],
  ] as Array<[name: string, text: string, expected: string | null]>)("%s", (_, text, expected) => {
    const { failures, cliCitationsChecked } = checkCliCitationsInText("fixture.md", text, { cliCommands, binNames });
    expect(cliCitationsChecked).toBe(1);
    expect(failures).toEqual(expected === null ? [] : [expect.stringContaining(expected)]);
  });
});

describe("checkUseCliSkillCliCitations — mstar-use-cli skill scan (Task 3)", () => {

  test("fabricated command path in the use-cli skill fails", () => {
    const { failures } = checkUseCliSkillCliCitations(
      [{ rel: "skills/mstar-use-cli/SKILL.md", text: "run `mstar plan totally-fake-verb` here" }],
      canonicalInventory(),
    );
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain('unknown CLI command "mstar plan totally-fake-verb"');
  });

  test("real mstar-use-cli corpus passes against canonical definitions", () => {
    const { files, failures } = readUseCliSkillMarkdown(REPO_ROOT);
    expect(failures).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
    const { failures: citeFailures } = checkUseCliSkillCliCitations(files, canonicalInventory());
    expect(citeFailures).toEqual([]);
  });

  test("readUseCliSkillMarkdown scans repoRoot when process cwd differs (D2)", () => {
    withTempDir((outer) => {
      const prev = process.cwd();
      try {
        process.chdir(outer);
        const { files, failures } = readUseCliSkillMarkdown(REPO_ROOT);
        expect(failures).toEqual([]);
        expect(files.length).toBe(6);
        expect(files.every((f) => f.rel.startsWith("skills/mstar-use-cli/"))).toBe(true);
      } finally {
        process.chdir(prev);
      }
    });
  });

  test("missing use-cli skill dir returns one explicit failure row (D1 guard-or-clear)", () => {
    withTempDir((dir) => {
      const { files, failures } = readUseCliSkillMarkdown(dir);
      expect(files).toEqual([]);
      expect(failures.length).toBe(1);
      expect(failures[0]).toContain("skills/mstar-use-cli is missing");
    });
  });

  test("empty use-cli skill dir returns one explicit failure row (D1 zero-md)", () => {
    withTempDir((dir) => {
      mkdirSync(join(dir, "skills", "mstar-use-cli"), { recursive: true });
      const { files, failures } = readUseCliSkillMarkdown(dir);
      expect(files).toEqual([]);
      expect(failures.length).toBe(1);
      expect(failures[0]).toContain("contains no .md files");
    });
  });
});

describe("drift-lint executable — use-cli scan wiring (Task 3 fix round)", () => {
  const SCRIPT = join(REPO_ROOT, "scripts/drift-lint.ts");
  /** Guard 2 environment row when merge-base(origin/main, HEAD) cannot run under
   * GITHUB_ACTIONS; tolerate only this row here. see scripts/drift-lint.ts */
  const README_BILINGUAL_ENV_VIOLATION =
    "README bilingual pairing guard: no git range in CI (merge-base failed or origin/main missing) — the drift-lint job must checkout with fetch-depth: 0 so the pairing check can run (PR runs are the enforcement surface)";
  const REQUIRED_INPUTS = [
    "packages/engine/src/kernel/index.ts",
    "packages/engine/src/domains/run/index.ts",
    "packages/engine/src/domains/issue/index.ts",
    "packages/engine/src/domains/collaboration/index.ts",
    "packages/engine/src/domains/review-qc/index.ts",
    "packages/engine/src/domains/lint/index.ts",
    "packages/engine/src/application/index.ts",
    "packages/engine/src/application/issue.ts",
    "packages/cli/package.json",
    "packages/cli/src/command-adapter.ts",
    "README.md",
    "README_CN.md",
  ];
  const stageRepo = (dir: string, extra: string[] = []): void => {
    writeTree(
      dir,
      Object.fromEntries([...REQUIRED_INPUTS, ...extra].map((rel) => [rel, readFileSync(join(REPO_ROOT, rel), "utf8")])),
    );
  };

  test("clean repo exits 0 and reports use-cli skill file scan count (D3)", () => {
    const { status, stdout, stderr } = runScript(SCRIPT, REPO_ROOT, 60_000);
    const combined = stdout + stderr;
    const violations = stderr.split(/\r?\n/).flatMap((line) => {
      const m = line.match(/^\s+✗\s+(.+)$/);
      return m ? [m[1]!] : [];
    });
    expect(combined).toMatch(/\d+ use-cli skill files/);
    expect(combined).toContain("full-text citations");
    if (violations.length === 0) {
      expect(status).toBe(0);
      return;
    }
    expect(violations).toEqual([README_BILINGUAL_ENV_VIOLATION]);
    expect(status).toBe(1);
  }, 120_000);

  test("running outside repo root does not exit 0 silently (D1/D2 executable)", () => {
    withTempDir((outer) => {
      const { status } = runScript(SCRIPT, outer);
      expect(status).toBe(1);
    });
  }, { timeout: 30_000 });

  test("temp fixture with fabricated CLI citation fails the executable guard (D3)", () => {
    withTempDir((dir) => {
      stageRepo(dir, [
        "skills/mstar-use-cli/SKILL.md",
        "skills/mstar-use-cli/references/checks-and-lints.md",
        AUDIT_CATEGORY_DOC,
        "skills/mstar-harness-core/SKILL.md",
      ]);
      writeFileSync(join(dir, "skills/mstar-use-cli/SKILL.md"), "run `mstar plan totally-fake-verb` here\n");
      const { status, stderr } = runScript(SCRIPT, dir);
      expect(status).toBe(1);
      expect(stderr).toMatch(/totally-fake-verb/);
    });
  }, { timeout: 30_000 });

  test("temp fixture over a maxChars ceiling reports the Guard 9 over-chars row", () => {
    withTempDir((dir) => {
      stageRepo(dir, [
        "skills/mstar-use-cli/SKILL.md",
        "skills/mstar-use-cli/references/checks-and-lints.md",
        "skills/mstar-harness-core/SKILL.md",
        AUDIT_CATEGORY_DOC,
      ]);
      writeTree(dir, {
        "skills/chars/SKILL.md": "abcdef\n",
        "scripts/skill-budgets.manifest.json": `${JSON.stringify([
          { file: "skills/chars/SKILL.md", maxLines: 10, maxChars: 5 },
          { file: "skills/mstar-harness-core/SKILL.md", maxLines: 9999, maxChars: 999999 },
          { file: "skills/mstar-use-cli/SKILL.md", maxLines: 9999, maxChars: 999999 },
          { file: "skills/mstar-use-cli/references/checks-and-lints.md", maxLines: 9999, maxChars: 999999 },
        ])}\n`,
      });
      const { status, stderr } = runScript(SCRIPT, dir);
      expect(status).toBe(1);
      expect(stderr).toContain("skills/chars/SKILL.md: 7 chars exceeds its 5-char ceiling");
      expect(stderr).toContain("raise maxChars in the same PR");
    });
  }, { timeout: 30_000 });

  test("temp fixture over a maxLineChars ceiling reports the Guard 9 over-line-chars row", () => {
    withTempDir((dir) => {
      stageRepo(dir, [
        "skills/mstar-use-cli/SKILL.md",
        "skills/mstar-use-cli/references/checks-and-lints.md",
        "skills/mstar-harness-core/SKILL.md",
        AUDIT_CATEGORY_DOC,
      ]);
      writeTree(dir, {
        "skills/monster/SKILL.md": `ok\n${"z".repeat(601)}\n`,
        "scripts/skill-budgets.manifest.json": `${JSON.stringify([
          { file: "skills/monster/SKILL.md", maxLines: 10, maxChars: 2000 },
          { file: "skills/mstar-harness-core/SKILL.md", maxLines: 9999, maxChars: 999999, maxLineChars: 9999 },
          { file: "skills/mstar-use-cli/SKILL.md", maxLines: 9999, maxChars: 999999, maxLineChars: 9999 },
          { file: "skills/mstar-use-cli/references/checks-and-lints.md", maxLines: 9999, maxChars: 999999, maxLineChars: 9999 },
        ])}\n`,
      });
      const { status, stderr } = runScript(SCRIPT, dir);
      expect(status).toBe(1);
      expect(stderr).toContain("skills/monster/SKILL.md:2:");
      expect(stderr).toContain("601 chars exceeds its 600-char line ceiling");
      expect(stderr).toContain("blank-line-separated short paragraphs or list bullets");
    });
  }, { timeout: 30_000 });
});

describe("checkCalloutDuplication — Guard 6 Engine-check callout dedup", () => {
  const relA = "skills/mstar-a/SKILL.md";
  const relB = "skills/mstar-b/SKILL.md";

  test.each([
    [
      "identical callout bodies in >1 file fail (load-bearing)",
      "run `mstar lease verify --workflow <id>`",
      "run `mstar lease verify --workflow <id>`",
    ],
    [
      "bilingual variant (`或 import` vs `or import`) of the same callout fails (load-bearing)",
      "run `mstar lease validate` 或 import `validateExecutionLease` from `@mstar-harness/engine`",
      "run `mstar lease validate` or import `validateExecutionLease` from `@mstar-harness/engine`",
    ],
  ] as Array<[name: string, a: string, b: string]>)("%s", (_, a, b) => {
    const { failures } = checkCalloutDuplication([
      { rel: relA, text: callout(a) },
      { rel: relB, text: callout(b) },
    ]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain(relA);
    expect(failures[0]).toContain(relB);
  });

  test.each([
    [
      "unique callout passes",
      [
        { rel: relA, text: callout("run `mstar lease validate`") },
        { rel: relB, text: callout("run `mstar status snapshot <path>`") },
      ],
    ],
    [
      "same file may hold multiple distinct callouts",
      [
        {
          rel: relA,
          text: `${callout("run `mstar lease validate`")}\n${callout("run `mstar status snapshot`")}`,
        },
      ],
    ],
    [
      "callouts that differ in substantive tail prose do not collide",
      [
        { rel: relA, text: callout("run `mstar lease verify` to validate the leases above") },
        { rel: relB, text: callout("run `mstar lease verify` to validate the other leases") },
      ],
    ],
  ] as Array<[name: string, docs: Array<{ rel: string; text: string }>]>)("%s", (_, docs) => {
    expect(checkCalloutDuplication(docs).failures).toEqual([]);
  });

  test("non-callout blockquotes and prose are ignored", () => {
    const text = [
      "> A plain blockquote, no Engine-check marker.",
      "run `mstar lease validate` in prose",
      "> " + RETIRED_CALLOUT_MARKER + " run `mstar lease validate`",
    ].join("\n");
    expect(
      checkCalloutDuplication([{ rel: relA, text }, { rel: relB, text: callout("run `mstar lease validate`") }]).failures,
    ).toEqual([]);
  });

  test("the collapsed marker is what Guard 6 matches (marker pin)", () => {
    const body = "run `mstar lease validate`";
    expect(
      checkCalloutDuplication([
        { rel: relA, text: callout(body) },
        { rel: relB, text: callout(body) },
      ]).failures.length,
    ).toBe(1);
    const legacy = `> ${RETIRED_CALLOUT_MARKER} ${body}\n> On \`fail\` -> do not proceed; fix and re-run.`;
    expect(
      checkCalloutDuplication([
        { rel: relA, text: legacy },
        { rel: relB, text: legacy },
      ]).failures,
    ).toEqual([]);
  });
});

describe("readDeclaredBins — Guard 1 manifest read fail-loud (F-S2)", () => {

  test("missing / corrupt / bin-less manifests each return one explicit failure row, never a silent skip", () => {
    withTempDir((dir) => {
      writeTree(dir, { "corrupt.json": "{ not json", "empty-bin.json": JSON.stringify({ name: "x", bin: {} }) });
      expect(readDeclaredBins(join(dir, "missing.json"))).toEqual({
        binNames: [],
        failures: [expect.stringContaining("could not read CLI manifest")],
      });
      expect(readDeclaredBins(join(dir, "corrupt.json"))).toEqual({
        binNames: [],
        failures: [expect.stringContaining("is not valid JSON")],
      });
      expect(readDeclaredBins(join(dir, "empty-bin.json"))).toEqual({
        binNames: [],
        failures: [expect.stringContaining("declares no bin names")],
      });
    });
  });

  test("valid manifest returns the declared bin names with no failures", () => {
    withTempDir((dir) => {
      writeTree(dir, {
        "ok.json": JSON.stringify({
          name: "@mstar-harness/cli",
          bin: { "mstar-harness": "dist/mstar-harness.js", mstar: "dist/mstar-harness.js" },
        }),
      });
      expect(readDeclaredBins(join(dir, "ok.json"))).toEqual({
        binNames: ["mstar-harness", "mstar"],
        failures: [],
      });
    });
  });
});

describe("citesKnowledgeConventions — anchored exemption (W-2)", () => {
  const idxOf = (text: string, token: string) => text.indexOf(token);
  const token = "skill-content-porting-discipline.md";

  test.each([
    ["knowledge `conventions/<file>` citation is exempt", `spec: knowledge \`conventions/${token}\``, token, true],
    ["plain conventions/<file> (no knowledge prefix) is exempt", `spec: conventions/${token}`, token, true],
    ["parenthesized conventions/<file> is exempt", `(conventions/${token})`, token, true],
    ["x-conventions/<file> is NOT exempt (citation path must start with conventions/)", `spec: x-conventions/${token}`, token, false],
    ["sub/conventions/<file> is NOT exempt (citation path must start with conventions/)", `spec: sub/conventions/${token}`, token, false],
    ["unrelated skills/<file> citation is NOT exempt", "spec: skills/mstar-foo.md", "mstar-foo.md", false],
    [
      "nearby unrelated token is no longer swallowed by a prior conventions/ mention",
      "knowledge `conventions/real-doc.md`\n\nspec: typo'd missing.md on an adjacent line",
      "missing.md",
      false,
    ],
    [
      "token on the next line after conventions/ is NOT exempt (path is broken)",
      `spec: conventions/\n${token}`,
      token,
      false,
    ],
  ] as Array<[name: string, text: string, cited: string, expected: boolean]>)("%s", (_, text, cited, expected) => {
    expect(citesKnowledgeConventions(text, idxOf(text, cited))).toBe(expected);
  });
});

describe("checkFiveQuestionCorpus — Guard 5 five-question runtime smoke", () => {
  const dropHeading = (corpus: Array<{ rel: string; text: string }>, rel: string, pattern: RegExp) =>
    corpus.map((entry) =>
      entry.rel === rel
        ? { ...entry, text: entry.text.split(/\r?\n/).filter((line) => !pattern.test(line)).join("\n") }
        : entry,
    );

  test("real corpus passes runtime-mode five-question lint (count derived from readdir)", () => {
    // mstar-* skill dirs minus the two exempt (mstar-harness-core,
    // mstar-skill-authoring), derived from readdir so a new aligned skill
    // never forces a multi-site pin update. see scripts/drift-lint.ts
    const { checked, failures } = checkFiveQuestionCorpus(readRealCorpus());
    expect(checked).toBe(countMstarSkills() - 2);
    expect(failures).toEqual([]);
  });

  test("standalone load-heading exemption retains corpus coverage and the other heading checks", () => {
    const rel = "skills/mstar-coding-behavior/SKILL.md";
    const sample = readRealCorpus().find((entry) => entry.rel === rel);
    expect(sample).toBeDefined();
    expect(checkFiveQuestionCorpus([sample!])).toEqual({ checked: 1, failures: [] });
    const result = checkFiveQuestionCorpus(dropHeading([sample!], rel, /^#{1,6}\s+Evidence\s*$/));
    expect(result.checked).toBe(1);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toContain("five-question.evidence");
  });

  test.each([
    ["removing an alias-covered heading (mstar-audit ## Output format) fails the guard", "skills/mstar-audit/SKILL.md", "## Output format", /^#{1,6}\s+Output format\s*$/],
    ["removing a Step-3 aligned heading (mstar-sdd ## Progress ledger) fails the guard", "skills/mstar-sdd/SKILL.md", "## Progress ledger", /^#{1,6}\s+Progress ledger/],
  ] as Array<[name: string, rel: string, heading: string, pattern: RegExp]>)("%s", (_, rel, heading, pattern) => {
    const corpus = readRealCorpus();
    expect(corpus.find((entry) => entry.rel === rel)?.text).toContain(heading);
    const { failures } = checkFiveQuestionCorpus(dropHeading(corpus, rel, pattern));
    expect(failures.some((row) => row.includes(rel) && row.includes("five-question.evidence"))).toBe(true);
  });

  test("non-corpus files are ignored (references/, non-mstar, exempt pair)", () => {
    const { checked, failures } = checkFiveQuestionCorpus([
      { rel: "skills/mstar-roles/references/fullstack-dev-shared.md", text: "# no five questions here" },
      { rel: "skills/grill-me/SKILL.md", text: "# no five questions here" },
      { rel: "skills/mstar-harness-core/SKILL.md", text: "# hub headings — exempt by design" },
      { rel: "skills/mstar-skill-authoring/SKILL.md", text: "# strict mode — exempt" },
    ]);
    expect(checked).toBe(0);
    expect(failures).toEqual([]);
  });

  test("canonical fixture corpus: the classifier selects exactly the runtime rows (spec A4 parity)", () => {
    type FixtureRow = {
      id: string;
      skillId: string | null;
      doc: string;
      expectedKind: "core" | "runtime" | "authoring";
      expectedFiveQuestionCodes: string[] | null;
    };
    const fixtures = JSON.parse(
      readFileSync(join(REPO_ROOT, "packages", "engine", "test", "fixtures", "skill-lint-profiles.json"), "utf8"),
    ) as { schemaVersion: number; rows: FixtureRow[] };
    const codeOf = (failureRow: string) => failureRow.match(/ five-question runtime smoke ([\w.-]+) - /)?.[1] ?? "";
    for (const row of fixtures.rows.filter((r) => r.expectedKind === "runtime")) {
      const single = checkFiveQuestionCorpus([{ rel: `skills/${row.skillId}/SKILL.md`, text: row.doc }]);
      expect(single.checked).toBe(1);
      expect(single.failures.map(codeOf)).toEqual(row.expectedFiveQuestionCodes ?? []);
    }
    for (const row of fixtures.rows.filter((r) => r.expectedKind !== "runtime")) {
      const single = checkFiveQuestionCorpus([
        { rel: `skills/${row.skillId ?? "unparented-skill"}/SKILL.md`, text: row.doc },
      ]);
      expect(single).toEqual({ checked: 0, failures: [] });
    }
    const all = checkFiveQuestionCorpus(
      fixtures.rows.map((row) => ({ rel: `skills/${row.skillId ?? "unparented-skill"}/SKILL.md`, text: row.doc })),
    );
    expect(all.checked).toBe(fixtures.rows.filter((r) => r.expectedKind === "runtime").length);
    expect(all.failures).toHaveLength(1);
    expect(all.failures[0]).toContain("skills/mstar-topic-fixture/SKILL.md");
    expect(codeOf(all.failures[0])).toBe("skill-authoring.five-question.workflow");
  });

  test("red probe: intentionally mismatched classification fails the corpus; restore passes", () => {
    const corpus = readRealCorpus();
    const core = corpus.find((e) => e.rel === "skills/mstar-harness-core/SKILL.md");
    const audit = corpus.find((e) => e.rel === "skills/mstar-audit/SKILL.md");
    expect(core).toBeDefined();
    expect(audit).toBeDefined();
    const mismatched = corpus.map((e) => (e.rel === "skills/mstar-audit/SKILL.md" ? { ...e, text: core!.text } : e));
    const red = checkFiveQuestionCorpus(mismatched);
    expect(red.checked).toBe(corpus.length - 2);
    // Under injection every runtime question is uncovered: load-order, workflow,
    // decision-rules, evidence, references all go red. see scripts/drift-lint.ts
    expect(red.failures).toHaveLength(5);
    expect(red.failures.every((row) => row.includes("skills/mstar-audit/SKILL.md"))).toBe(true);
    expect(checkFiveQuestionCorpus(corpus)).toEqual({ checked: corpus.length - 2, failures: [] });
  });

  test("red probe: removing a real heading (mstar-branch-worktree Load order) fails the corpus; restore passes", () => {
    const rel = "skills/mstar-branch-worktree/SKILL.md";
    const corpus = readRealCorpus();
    const sample = corpus.find((e) => e.rel === rel);
    expect(sample).toBeDefined();
    expect(sample!.text).toMatch(/^#{1,6}\s+Load order/m);
    const red = checkFiveQuestionCorpus(dropHeading(corpus, rel, /^#{1,6}\s+Load order\b.*$/));
    expect(red.checked).toBe(corpus.length - 2);
    expect(red.failures).toHaveLength(1);
    expect(red.failures[0]).toContain(rel);
    expect(red.failures[0]).toContain("five-question.load-order");
    expect(checkFiveQuestionCorpus(corpus).failures).toEqual([]);
  });
});
describe("checkRolesCorpus — Guard 4 roles/load-order corpus", () => {
  const ROLES_DIR = join(SKILLS_ROOT, "mstar-roles");
  const LOAD_ORDER_HEADING = /^#{1,6}\s+[^\r\n]*\b(?:load[\s-]*order|first\s+action)\b[^\r\n]*$/i;
  const replaceLoadOrderSection = (
    corpus: Array<{ rel: string; text: string }>,
    rel: string,
    replacement: string[],
  ) =>
    corpus.map((entry) => {
      if (entry.rel !== rel) return entry;
      const lines = entry.text.split(/\r?\n/);
      const start = lines.findIndex((line) => LOAD_ORDER_HEADING.test(line));
      if (start === -1) return entry;
      let end = start + 1;
      while (end < lines.length && !/^#{1,6}\s/.test(lines[end])) end++;
      return { ...entry, text: [...lines.slice(0, start), ...replacement, ...lines.slice(end)].join("\n") };
    });

  test("real corpus passes load-order lint, role mapping and capability declarations (count derived from readdir)", () => {
    const { skillsChecked, loadOrderViolations, mappingViolations, capabilityViolations, failures } = checkRolesCorpus(
      readRealCorpus(),
      ROLES_DIR,
    );
    // mstar-* skill dirs minus mstar-harness-core (exempt inside lintLoadOrder),
    // derived from readdir so a new properly-declared skill never forces a
    // multi-site pin update. see scripts/drift-lint.ts
    expect(skillsChecked).toBe(countMstarSkills() - 1);
    expect(loadOrderViolations).toBe(0);
    expect(mappingViolations).toBe(0);
    expect(capabilityViolations).toBe(0);
    expect(failures).toEqual([]);
  });

  test.each([
    [
      "deleting a Load Order section (mstar-roles) fails the guard (roles.loadorder.section.missing)",
      [],
      "roles: load-order roles.loadorder.section.missing",
    ],
    [
      "Load Order section without the core mention fails (roles.loadorder.core.missing)",
      ["## Load Order (Required)", "Read the role reference directly."],
      "roles: load-order roles.loadorder.core.missing",
    ],
  ] as Array<[name: string, replacement: string[], code: string]>)("%s", (_, replacement, code) => {
    const corpus = readRealCorpus();
    const roles = corpus.find((entry) => entry.rel === "skills/mstar-roles/SKILL.md");
    expect(roles).toBeDefined();
    expect(roles!.text).toContain("## Load Order");
    const { failures } = checkRolesCorpus(
      replaceLoadOrderSection(corpus, "skills/mstar-roles/SKILL.md", replacement),
      ROLES_DIR,
    );
    expect(failures.some((row) => row.includes(code) && row.includes("mstar-roles"))).toBe(true);
  });

  test("mapped reference file missing from the roles dir fails (roles.mapping.reference.missing)", () =>
    withTempDir(
      { "skills/mstar-roles/SKILL.md": readFileSync(join(ROLES_DIR, "SKILL.md"), "utf8") },
      (root) => {
        mkdirSync(join(root, "skills", "mstar-roles", "references"), { recursive: true });
        const { mappingViolations, failures } = checkRolesCorpus(readRealCorpus(), join(root, "skills", "mstar-roles"));
        expect(mappingViolations).toBeGreaterThan(0);
        expect(failures.some((row) => row.includes("roles: mapping roles.mapping.reference.missing"))).toBe(true);
      },
    ));

  test("shipped task-pack corpus violation is reported and an inventory-less fixture is accepted", () => {
    withTempDir((root) => {
      const skillsRoot = join(root, "skills");
      const rolesDir = join(skillsRoot, "mstar-roles");
      mkdirSync(rolesDir, { recursive: true });
      const inventoryFile = join(skillsRoot, "mstar-harness-core", "references", "entry-inventory.md");
      writeTree(root, {
        "skills/mstar-harness-core/references/entry-inventory.md":
          "# Entry inventory\n\n| Entry | Mode | View | Closure |\n|---|---|---|---|\n| `broken` skill (standalone pack) | `direct · read-only` | `none` | `pack` |\n",
      });
      const broken = checkRolesCorpus([], rolesDir);
      expect(broken.failures.some((row) => row.includes("roles: task-pack taskpack.inventory.stale") && row.includes('"broken skill"'))).toBe(true);
      rmSync(inventoryFile, { force: true });
      const isolated = checkRolesCorpus([], rolesDir);
      expect(isolated.failures.some((row) => row.includes("roles: task-pack "))).toBe(false);
    });
  });

  test("registered non-mstar pack is collected and its load-order violation is reported", () => {
    withTempDir((root) => {
      mkdirSync(join(root, "mstar-roles"), { recursive: true });
      const validOrche =
        "---\nname: orche\n---\n# Orche\n\n## Load Order\n\n" +
        "- Standalone task pack: stop and hand off to the lead entry.\n" +
        "- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n";
      writeTree(root, {
        "mstar-harness-core/references/entry-inventory.md":
          "# Entry inventory\n\n| Entry | Mode | View | Closure |\n|---|---|---|---|\n| `orche` skill (standalone pack) | `orchestration` | `none` | `pack` |\n",
        "orche/SKILL.md": validOrche,
      });
      const invalidOrche = validOrche.replace("Standalone task pack: ", "");
      const { skillsChecked, failures } = checkRolesCorpus(
        [{ rel: "skills/orche/SKILL.md", text: invalidOrche }],
        join(root, "mstar-roles"),
      );
      expect(skillsChecked).toBe(1);
      expect(failures.some((row) => row.includes("roles: load-order roles.loadorder.standalone.missing") && row.includes("orche"))).toBe(true);
    });
  });

  test("non-corpus files are ignored (references/, non-mstar)", () => {
    const { skillsChecked, failures } = checkRolesCorpus(
      [
        { rel: "skills/mstar-roles/references/fullstack-dev-shared.md", text: "# not a SKILL.md" },
        { rel: "skills/grill-me/SKILL.md", text: "# no load order" },
      ],
      ROLES_DIR,
    );
    expect(skillsChecked).toBe(0);
    expect(failures).toEqual([]);
  });

  test("Layer 0 thin entries are admitted to lintLoadOrder without false positives and catch unregistered pack claims", () => {
    withTempDir((root) => {
      const rolesDir = join(root, "mstar-roles");
      mkdirSync(join(root, "mstar-harness-core", "references"), { recursive: true });
      const refs = readdirSync(join(ROLES_DIR, "references"), { withFileTypes: true }).filter((entry) => entry.isFile());
      writeTree(root, {
        "mstar-roles/SKILL.md": readFileSync(join(ROLES_DIR, "SKILL.md"), "utf8"),
        ...Object.fromEntries(
          refs.map((entry) => [
            `mstar-roles/references/${entry.name}`,
            readFileSync(join(ROLES_DIR, "references", entry.name), "utf8"),
          ]),
        ),
      });
      const cleanLayer0 = [...LAYER_0_SKILLS].map((name) => ({
        rel: `skills/${name}/SKILL.md`,
        text: `---\nname: ${name}\n---\n# ${name}\n\n## Load Order\n\nLoad own card first.\n`,
      }));
      const clean = checkRolesCorpus(cleanLayer0, rolesDir);
      expect(clean.skillsChecked).toBe(LAYER_0_SKILLS.size);
      expect(clean.loadOrderViolations).toBe(0);
      const claimed = cleanLayer0.map((entry) =>
        entry.rel === "skills/pm/SKILL.md"
          ? { ...entry, text: "---\nname: pm\n---\n# pm\n\n## Load Order\n\n- Standalone task pack: `skill=pm`\n" }
          : entry,
      );
      const flagged = checkRolesCorpus(claimed, rolesDir);
      expect(
        flagged.failures.some(
          (row) => row.includes("roles.loadorder.standalone.unregistered") && row.includes('"pm"'),
        ),
      ).toBe(true);
    });
  });

  test("unreadable SKILL.md becomes an explicit roles: read row, not a crash (guard-or-clear-error)", () => {
    withTempDir((dir) => {
      mkdirSync(join(dir, "mstar-foo", "SKILL.md"), { recursive: true });
      const { entries, readFailures } = readRolesCorpus([join(dir, "mstar-foo", "SKILL.md")], dir);
      expect(entries).toEqual([]);
      expect(readFailures.length).toBe(1);
      expect(readFailures[0]).toContain("roles: read mstar-foo/SKILL.md");
      expect(readFailures[0]).toContain("EISDIR");
    });
  });
});

describe("checkProvenanceScan — Guard 7 repo text-face provenance scan", () => {
  const SAMPLE_ID = "20991216-provenance-guard-sample";
  /** Root ignores directory permission bits, so a chmod-0o000 probe cannot make
   * readdir fail there — skip instead of flaking. see scripts/drift-lint.ts */
  const CHMOD_PROBE_UNRELIABLE = typeof process.getuid === "function" && process.getuid() === 0;
  const scan = (rel: string, text: string) => checkProvenanceScan([{ rel, text }]);

  test("red probe: real-shaped leak on a temp tree fails the guard (ts comment + md prose)", () => {
    withTempDir(
      {
        "src/sample.ts": ["export const ok = 1;", `// ported from plan ${SAMPLE_ID} Task 2`].join("\n"),
        "docs/note.md": `see plan ${SAMPLE_ID} for details\n`,
        "docs/clean.md": "no tokens here\n",
      },
      (dir) => {
        const { entries, readFailures } = collectProvenanceScanFiles(
          dir,
          new Set(["src/sample.ts", "docs/note.md", "docs/clean.md"]),
        );
        expect(readFailures).toEqual([]);
        const result = checkProvenanceScan(entries);
        expect(result.filesScanned).toBe(3);
        expect(result.citationsFound).toBe(2);
        expect(result.failures.some((r) => r.startsWith("src/sample.ts:2 ") && r.includes("(plan-id)"))).toBe(true);
        expect(result.failures.some((r) => r.startsWith("docs/note.md:1 ") && r.includes("(plan-id)"))).toBe(true);
        expect(result.failures.every((r) => !r.includes("docs/clean.md"))).toBe(true);
      },
    );
  });

  test.skipIf(CHMOD_PROBE_UNRELIABLE)(
    "unlistable directory becomes an explicit provenance: read row, not a crash (guard-or-clear-error)",
    () => {
      withTempDir((dir) => {
        const locked = join(dir, "locked");
        mkdirSync(locked, { recursive: true });
        writeFileSync(join(dir, "clean.md"), "no tokens here\n");
        chmodSync(locked, 0o000);
        try {
          const { entries, readFailures } = collectProvenanceScanFiles(dir, new Set(["clean.md"]));
          expect(readFailures.length).toBe(1);
          expect(readFailures[0]).toContain("provenance: read locked");
          expect(entries.map((e) => e.rel)).toEqual(["clean.md"]);
        } finally {
          chmodSync(locked, 0o700);
        }
      });
    },
  );

  test.each([
    [
      "ts scan face is comment lines only: the same token in code position is not scanned",
      "src/sample.ts",
      [`const citedFrom = "${SAMPLE_ID}";`, `// cited from ${SAMPLE_ID}`].join("\n"),
      { filesScanned: 1, citations: 1, lines: ["src/sample.ts:2"] },
    ],
    [
      "ts trailing comments are scanned: the fragment from the first qualifying // fails at its real line (F-B)",
      "src/a.ts",
      ["export const ok = 1;", `const x = 1; // ported from plan ${SAMPLE_ID}`].join("\n"),
      { filesScanned: 1, citations: 1, lines: ["src/a.ts:2"], contains: ["(plan-id)"] },
    ],
    [
      "ts trailing-comment rule excludes :// URL sequences (F-B)",
      "src/a.ts",
      [`const u = "https://example.com/${SAMPLE_ID}";`, `const v = "https://example.com/x"; // clean trailing comment`].join("\n"),
      { citations: 0 },
    ],
    [
      "ts trailing-comment rule catches a no-whitespace `statement;// comment` line (F-E)",
      "src/a.ts",
      `const x = 1;// ported from plan ${SAMPLE_ID}`,
      { citations: 1, lines: ["src/a.ts:1"], contains: ["(plan-id)"] },
    ],
    [
      "ts trailing-comment rule masks string literals: a `//` inside a quoted span is not a comment introducer (F-E)",
      "src/a.ts",
      [`const s = "label // plan ${SAMPLE_ID}";`, `const t = 'single // plan ${SAMPLE_ID}';`].join("\n"),
      { citations: 0 },
    ],
    [
      "ts trailing-comment rule masks template literals: a `//` inside a backtick span is not a comment introducer (F-F)",
      "src/a.ts",
      ["const a = `see // plan " + SAMPLE_ID + "`;", "const b = `https://example.com/" + SAMPLE_ID + "/x`;"].join("\n"),
      { filesScanned: 1, citations: 0 },
    ],
    [
      "ts introducer face is template-literal aware: a line-start `//` inside a multi-line backtick span is not scanned (F-F)",
      "src/a.ts",
      ["const s = [", "  `", `// plan ${SAMPLE_ID}`, "  `,", "];"].join("\n"),
      { filesScanned: 1, citations: 0 },
    ],
    [
      "ts first-token comment face unchanged (F-B): block comment and continuation lines still scanned, code without a trailing comment stays blanked",
      "src/a.ts",
      [`/* header cites ${SAMPLE_ID} */`, ` * continued ${SAMPLE_ID}`, `const cited = "${SAMPLE_ID}";`].join("\n"),
      { citations: 2, lines: ["src/a.ts:1", "src/a.ts:2"], absentLines: ["src/a.ts:3"] },
    ],
  ] as Array<
    [
      name: string,
      rel: string,
      text: string,
      expected: { filesScanned?: number; citations: number; lines?: string[]; absentLines?: string[]; contains?: string[] },
    ]
  >)("%s", (_, rel, text, expected) => {
    const result = scan(rel, text);
    if (expected.filesScanned !== undefined) expect(result.filesScanned).toBe(expected.filesScanned);
    expect(result.citationsFound).toBe(expected.citations);
    if (expected.citations === 0) expect(result.failures).toEqual([]);
    for (const prefix of expected.lines ?? []) expect(result.failures.some((r) => r.startsWith(prefix))).toBe(true);
    for (const prefix of expected.absentLines ?? []) expect(result.failures.every((r) => !r.startsWith(prefix))).toBe(true);
    for (const needle of expected.contains ?? []) expect(result.failures[0]).toContain(needle);
  });

  test("exemption surfaces are skipped: assembled CHANGELOG files, archived change fragments, ignored dirs", () => {
    const leak = `plan ${SAMPLE_ID}`;
    const result = checkProvenanceScan([
      { rel: "CHANGELOG.md", text: leak },
      { rel: "README_CN.md", text: "clean\n" },
      { rel: "packages/cli/CHANGELOG.md", text: leak },
      { rel: "packages/cli/CHANGELOG_CN.md", text: leak },
      { rel: ".changes/archive/2026-09/bump.md", text: leak },
      { rel: "node_modules/pkg/index.d.ts", text: `// ${SAMPLE_ID}` },
      { rel: "dist/bundle.js", text: leak },
      { rel: ".tmp/probe.ts", text: `// ${SAMPLE_ID}` },
    ]);
    expect(result.citationsFound).toBe(0);
    expect(result.filesScanned).toBe(1);
    expect(result.failures).toEqual([]);
  });

  test("synthetic example forms pass (finder discrimination preserved through the seam)", () => {
    const result = checkProvenanceScan([
      { rel: "docs/note.md", text: "layout template: 20991231-example-plan\n" },
      { rel: "src/a.ts", text: "// layout template: 20991231-example-plan\n" },
    ]);
    expect(result.citationsFound).toBe(0);
    expect(result.failures).toEqual([]);
  });

  test("harness-path citations are caught with their kind (synthetic dated deeplink)", () => {
    const result = checkProvenanceScan([
      { rel: "docs/note.md", text: `recorded under .mstar/plans/${SAMPLE_ID}.md\n` },
    ]);
    expect(result.citationsFound).toBe(1);
    expect(result.failures[0]).toContain("(harness-path)");
  });

  test("real repo face is collectable and scannable; failure rows stay 1:1 with citations (cleanliness is enforced by the CLI guard run, not pinned here — the existing-leak cleanup is tracked as its own change)", () => {
    const { tracked, failures: trackedFailures } = readTrackedFiles(REPO_ROOT);
    expect(trackedFailures).toEqual([]);
    const { entries, readFailures } = collectProvenanceScanFiles(REPO_ROOT, tracked);
    expect(readFailures).toEqual([]);
    expect(entries.length).toBeGreaterThan(0);
    const result = checkProvenanceScan(entries);
    const assembled = entries.filter((e) => {
      const base = e.rel.split("/").pop();
      return base === "CHANGELOG.md" || base === "CHANGELOG_CN.md";
    }).length;
    expect(result.filesScanned).toBe(entries.length - assembled);
    expect(result.failures.length).toBe(result.citationsFound);
  });

  test("tracked-set seam: untracked files are not collected, tracked files stay on the face (F-C)", () => {
    withTempDir(
      { "tracked.md": `plan ${SAMPLE_ID}\n`, "untracked.md": `plan ${SAMPLE_ID}\n` },
      (dir) => {
        const { entries, readFailures } = collectProvenanceScanFiles(dir, new Set(["tracked.md"]));
        expect(readFailures).toEqual([]);
        expect(entries.map((e) => e.rel)).toEqual(["tracked.md"]);
        const result = checkProvenanceScan(entries);
        expect(result.citationsFound).toBe(1);
        expect(result.failures[0]).toContain("tracked.md:1");
      },
    );
  });

  test("readTrackedFiles returns the repo-root-relative tracked set; a git failure is one named row with an empty set (F-C guard-or-clear)", () => {
    const ok = readTrackedFiles(REPO_ROOT);
    expect(ok.failures).toEqual([]);
    expect(ok.tracked.has("scripts/drift-lint.ts")).toBe(true);
    withTempDir((notARepo) => {
      const bad = readTrackedFiles(notARepo);
      expect(bad.tracked.size).toBe(0);
      expect(bad.failures.length).toBe(1);
      expect(bad.failures[0]).toContain("provenance: git ls-files failed");
    });
  });

  test("readTrackedFiles keeps space-padded tracked filenames verbatim so the walk intersection still matches (F-D)", () => {
    const filename = " docs.md";
    withTempDir((dir) => {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(join(dir, filename), `plan ${SAMPLE_ID}\n`);
      execFileSync("git", ["add", "--", filename], { cwd: dir });
      const { tracked, failures } = readTrackedFiles(dir);
      expect(failures).toEqual([]);
      expect(tracked.has(filename)).toBe(true);
      const { entries, readFailures } = collectProvenanceScanFiles(dir, tracked);
      expect(readFailures).toEqual([]);
      expect(entries.map((e) => e.rel)).toEqual([filename]);
      const result = checkProvenanceScan(entries);
      expect(result.citationsFound).toBe(1);
      expect(result.failures[0]).toContain(`${filename}:1`);
    });
  });

  test("readTrackedFiles preserves filenames containing newlines via NUL-delimited Git output", () => {
    const filename = "line\nbreak.md";
    withTempDir((dir) => {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(join(dir, filename), "tracked content\n");
      execFileSync("git", ["add", "--", filename], { cwd: dir });
      const { tracked, failures } = readTrackedFiles(dir);
      expect(failures).toEqual([]);
      expect(tracked).toEqual(new Set([filename]));
    });
  });

  test("advisory inventory reports only test files over 2000 lines", () => {
    withTempDir(
      {
        "packages/sample/test/over.test.ts": `${"x\n".repeat(2000)}x`,
        "packages/sample/test/under.test.ts": `${"x\n".repeat(1998)}x`,
        "packages/dsh/tests/over.spec.tsx": `${"x\n".repeat(2000)}x`,
      },
      (dir) => {
        expect(findOversizedTestFiles(dir)).toEqual([
          { file: "packages/sample/test/over.test.ts", lines: 2001 },
          { file: "packages/dsh/tests/over.spec.tsx", lines: 2001 },
        ]);
      },
    );
  });
});

describe("Guard 12 — ADR format footer summary", () => {

  test("a real walk of a temp ADR tree yields the exact footer fragment", () => {
    withTempDir(
      {
        "docs/adr/implemented/architecture/2026-01-01-example.md": [
          "# ADR: Example record",
          "",
          "Status: implemented — accepted for the sample",
          "",
          "## Problem",
          "",
          "p",
          "",
          "## Decision",
          "",
          "d",
          "",
          "## Alternatives considered",
          "",
          "a",
          "",
          "## Consequences",
          "",
          "c",
          "",
        ].join("\n"),
      },
      (dir) => {
        expect(summarizeAdrCheck(checkAdrTree(dir))).toBe("Guard 12 ADR format 1 records, 0 failures");
      },
    );
  });
});

describe("checkSkillIndexCoverage — skill index ↔ skill directory coverage", () => {

  test("equal sets pass", () => {
    expect(checkSkillIndexCoverage({ shipped: ["a", "b"], indexed: ["a", "b"] })).toEqual({ failures: [] });
  });

  test("a shipped skill with no index row reports unindexed-skill once", () => {
    expect(checkSkillIndexCoverage({ shipped: ["a", "b"], indexed: ["a"] })).toEqual({
      failures: ["unindexed-skill: b"],
    });
  });

  test("an index row with no directory reports stale-index-row once", () => {
    expect(checkSkillIndexCoverage({ shipped: ["a"], indexed: ["a", "b"] })).toEqual({
      failures: ["stale-index-row: b"],
    });
  });

  test("a duplicated shipped name reports the mismatch once, not per occurrence", () => {
    expect(checkSkillIndexCoverage({ shipped: ["a", "a"], indexed: [] })).toEqual({
      failures: ["unindexed-skill: a"],
    });
  });
});

describe("readSkillIndexTable — core 专题 skill 索引 reader", () => {
  const core = (rows: string[]) =>
    ["# core", "", "## 专题 skill 索引", "", "| Skill | 职责 |", "|-------|------|", ...rows, "", "## next", ""].join("\n");

  test("reads the first backticked cell of each row and stops at the next heading", () => {
    expect(
      readSkillIndexTable(core(["| `mstar-a` | x |", "| `mstar-b` | y |", "plain prose line"])).indexed,
    ).toEqual(["mstar-a", "mstar-b"]);
  });

  test("a missing heading is a loud failure row, not an empty success", () => {
    const result = readSkillIndexTable("# core\n\n## other\n");
    expect(result.indexed).toEqual([]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toContain("专题 skill 索引");
  });

  test("a heading with no parseable row is a loud failure row", () => {
    const result = readSkillIndexTable("## 专题 skill 索引\n\nno table here\n");
    expect(result.failures[0]).toContain("no `mstar-*` row");
  });

  test("a row inside an HTML comment is not indexed, so the skill reports unindexed-skill", () => {
    const text = core(["| `mstar-a` | x |", "<!--", "| `mstar-b` | y |", "-->"]);
    const { indexed } = readSkillIndexTable(text);
    expect(indexed).toEqual(["mstar-a"]);
    expect(checkSkillIndexCoverage({ shipped: ["mstar-a", "mstar-b"], indexed })).toEqual({
      failures: ["unindexed-skill: mstar-b"],
    });
  });

  test("an inline-commented row and a row after the comment block still read correctly", () => {
    const text = core(["| `mstar-a` | x |", "<!-- | `mstar-hidden` | y | -->", "| `mstar-b` | z |"]);
    expect(readSkillIndexTable(text).indexed).toEqual(["mstar-a", "mstar-b"]);
  });
});

describe("readSkillIndexCoverage — the shipped corpus agrees with the index", () => {

  test("the real tree is consistent in both directions", () => {
    const result = readSkillIndexCoverage(REPO_ROOT);
    expect(result.failures).toEqual([]);
    expect(checkSkillIndexCoverage({ shipped: result.shipped, indexed: result.indexed })).toEqual({ failures: [] });
    // pm / grill-me are not mstar-* and must stay outside the comparison.
    expect(result.shipped).not.toContain("pm");
    expect(result.shipped).not.toContain("grill-me");
  });
});

describe("readGateSide — a corrupt gate file must not read as an empty collection", () => {
  const file = "scripts/lint-refusal-quality.allowlist.json";

  test("an absent file is a legitimate empty collection with no failure", () => {
    const result = readGateSide(file, "merge-base abc12345", () => {
      throw new Error("fatal: path does not exist");
    });
    expect(result.value).toBeNull();
    expect(result.failure).toBeNull();
  });

  test("a base-version file that is present but unparseable yields a failure naming the path and side", () => {
    const result = readGateSide(file, "merge-base abc12345", () => "[{ \"signature\": ");
    expect(result.value).toBeNull();
    expect(result.failure).toContain(file);
    expect(result.failure).toContain("merge-base abc12345");
    expect(result.failure).toContain("unparseable as JSON");
  });

  test("a worktree-version file that is present but unparseable yields a failure naming the path and side", () => {
    const result = readGateSide(file, "worktree", () => "not json");
    expect(result.value).toBeNull();
    expect(result.failure).toContain(file);
    expect(result.failure).toContain("(worktree)");
  });

  test("a parseable file returns its value with no failure", () => {
    const result = readGateSide(file, "worktree", () => '[{"signature":"k:skills/a/SKILL.md:abc"}]');
    expect(result.failure).toBeNull();
    expect(result.value).toEqual([{ signature: "k:skills/a/SKILL.md:abc" }]);
  });
});

describe("checkGateSurfaceChange — Guard 14 gate-surface self-approval", () => {
  const REFUSAL_ALLOWLIST = "scripts/lint-refusal-quality.allowlist.json";
  const RULE_ALLOWLIST = "scripts/rule-duplication.allowlist.json";
  const BUDGET_MANIFEST = "scripts/skill-budgets.manifest.json";
  const range = (changedFiles: string[]) => ({ allowlists: [], changedFiles, hasRange: true, ci: false });
  const entry = (file: string, maxLines: number, extra: Partial<ManifestEntry> = {}): ManifestEntry => ({
    file,
    maxLines,
    ...extra,
  });
  const gate = (changedFiles: string[], extra: Partial<GateSurfaceInput> = {}) =>
    checkGateSurfaceChange({ ...range(changedFiles), ...extra });
  const manifest = (
    base: ManifestEntry[],
    head: ManifestEntry[],
    changedFiles: string[],
    extra: Partial<GateSurfaceInput> = {},
  ) => gate(changedFiles, { manifest: { base, head }, ...extra });
  const allowlist = (
    file: string,
    base: unknown[],
    head: unknown[],
    changedFiles: string[],
    extra: Partial<GateSurfaceInput> = {},
  ) => gate(changedFiles, { allowlists: [{ file, base, head }], ...extra });
  const sessionEntry = (expectedCount?: number) => ({
    signature: "missing-recovery:packages/commands/src/families/session.ts:1fb700d536ac",
    justification: "x",
    trackingIssue: "I-000872",
    ...(expectedCount === undefined ? {} : { expectedCount }),
  });
  const expectFailure = (failures: string[], ...needles: string[]) => {
    expect(failures).toHaveLength(1);
    for (const needle of needles) expect(failures[0]).toContain(needle);
  };

  test("a manifest entry added with its own file changed passes", () =>
    expect(
      manifest(
        [entry("skills/mstar-audit/SKILL.md", 120)],
        [entry("skills/mstar-audit/SKILL.md", 120), entry("skills/mstar-audit/references/new.md", 40)],
        ["skills/mstar-audit/references/new.md"],
      ),
    ).toEqual([]));

  test("a manifest entry added with its file unchanged fails naming the entry", () =>
    expectFailure(
      manifest([], [entry("skills/mstar-audit/references/new.md", 40)], ["skills/mstar-audit/SKILL.md"]),
      "Guard 14",
      "skills/mstar-audit/references/new.md",
    ));

  test("a raised manifest ceiling with its file changed passes", () =>
    expect(
      manifest(
        [entry("skills/mstar-artifacts/SKILL.md", 70)],
        [entry("skills/mstar-artifacts/SKILL.md", 90)],
        ["skills/mstar-artifacts/SKILL.md"],
      ),
    ).toEqual([]));

  test("a raised manifest ceiling with its file unchanged fails", () =>
    expectFailure(
      manifest(
        [entry("skills/mstar-artifacts/SKILL.md", 70)],
        [entry("skills/mstar-artifacts/SKILL.md", 90)],
        ["README.md"],
      ),
      "raised ceiling 70→90",
    ));

  test("a removed manifest entry stands alone", () =>
    expect(manifest([entry("skills/mstar-artifacts/SKILL.md", 70)], [], [])).toEqual([]));

  test("an added entry is unpaid even when a sibling entry is removed", () =>
    expectFailure(
      manifest(
        [entry("skills/a/SKILL.md", 20), entry("skills/b/SKILL.md", 20)],
        [entry("skills/a/SKILL.md", 20), entry("skills/c/SKILL.md", 20)],
        ["skills/b/SKILL.md"],
      ),
      "skills/c/SKILL.md",
    ));

  test("a renamed target pays because both names are in the change set", () =>
    expect(
      manifest(
        [entry("skills/old/SKILL.md", 20)],
        [entry("skills/old/SKILL.md", 20), entry("skills/new/SKILL.md", 20)],
        ["skills/{old => new}/SKILL.md", "skills/old/SKILL.md", "skills/new/SKILL.md"],
      ),
    ).toEqual([]));

  test("an allowlist entry added with its signature path changed passes", () =>
    expect(
      allowlist(
        REFUSAL_ALLOWLIST,
        [],
        [{ signature: "duplicate-hard-rule:skills/mstar-audit/SKILL.md:abc123", justification: "x" }],
        ["skills/mstar-audit/SKILL.md"],
      ),
    ).toEqual([]));

  test("an allowlist entry added with its signature path unchanged fails", () =>
    expectFailure(
      allowlist(
        REFUSAL_ALLOWLIST,
        [],
        [{ signature: "duplicate-hard-rule:skills/mstar-audit/SKILL.md:abc123" }],
        ["skills/mstar-audit/references/other.md"],
      ),
      REFUSAL_ALLOWLIST,
      "skills/mstar-audit/SKILL.md is not in the same change set",
    ));

  test("a rule-duplication {file, normalizedHash} entry added with its file changed passes", () =>
    expect(
      allowlist(
        RULE_ALLOWLIST,
        [],
        [{ file: "skills/mstar-audit/SKILL.md", normalizedHash: "abc123", reason: "skills/mstar-sdd/SKILL.md owns this rule" }],
        ["skills/mstar-audit/SKILL.md"],
      ),
    ).toEqual([]));

  test("a rule-duplication {file, normalizedHash} entry added with its file unchanged fails naming the file", () =>
    expectFailure(
      allowlist(
        RULE_ALLOWLIST,
        [],
        [{ file: "skills/mstar-audit/SKILL.md", normalizedHash: "abc123", reason: "skills/mstar-sdd/SKILL.md owns this rule" }],
        ["README.md"],
      ),
      RULE_ALLOWLIST,
      "skills/mstar-audit/SKILL.md is not in the same change set",
    ));

  test("a raised expectedCount with its source file unchanged fails", () =>
    expectFailure(
      allowlist(REFUSAL_ALLOWLIST, [sessionEntry(1)], [sessionEntry(2)], ["README.md"]),
      "raised expectedCount 1→2",
      "packages/commands/src/families/session.ts is not in the same change set",
    ));

  test("a raised expectedCount with its source file changed passes, and a lowered one stands alone", () => {
    expect(
      allowlist(REFUSAL_ALLOWLIST, [sessionEntry(1)], [sessionEntry(2)], ["packages/commands/src/families/session.ts"]),
    ).toEqual([]);

    expect(allowlist(REFUSAL_ALLOWLIST, [sessionEntry(2)], [sessionEntry(1)], [])).toEqual([]);
  });

  test("an implicit expectedCount of 1 does not register as a widening when made explicit", () => {
    const signature = "missing-recovery:packages/commands/src/families/session.ts:1fb700d536ac";
    expect(
      allowlist(
        REFUSAL_ALLOWLIST,
        [{ signature, justification: "x" }],
        [{ signature, justification: "x", expectedCount: 1 }],
        [],
      ),
    ).toEqual([]);
  });

  test("a removed allowlist entry stands alone", () =>
    expect(
      allowlist(
        REFUSAL_ALLOWLIST,
        [{ signature: "missing-recovery:packages/commands/src/families/status.ts:1f78fdbe1af2" }],
        [],
        [],
      ),
    ).toEqual([]));

  test("a widened entry with no signature and no file fails closed", () =>
    expectFailure(allowlist(RULE_ALLOWLIST, [], [{ justification: "no key at all" }], ["README.md"]), "fails closed", "no key at all"));

  test("a widened entry whose signature has no path segment fails closed", () =>
    expectFailure(
      allowlist(REFUSAL_ALLOWLIST, [], [{ signature: "no-colon-signature" }], ["README.md"]),
      "fails closed",
      "no-colon-signature",
    ));

  test("an unparseable gate file is a violation row, not an empty collection", () => {
    const row =
      "Guard 14 gate-surface self-approval: scripts/lint-refusal-quality.allowlist.json (worktree) is present but unparseable as JSON (Unexpected token)";
    expect(gate([], { failures: [row] })).toEqual([row]);
  });

  test("no git range skips locally and fails in CI", () => {
    const input = { allowlists: [], changedFiles: [], hasRange: false };
    expect(checkGateSurfaceChange({ ...input, ci: false })).toEqual([]);

    expectFailure(checkGateSurfaceChange({ ...input, ci: true }), "no git range in CI");
  });

  test("a formatting-only change with identical JSON semantics passes", () =>
    expect(
      gate(["scripts/rule-duplication.allowlist.json"], {
        manifest: { base: [entry("skills/mstar-audit/SKILL.md", 120)], head: [entry("skills/mstar-audit/SKILL.md", 120)] },
        allowlists: [
          {
            file: RULE_ALLOWLIST,
            base: [{ file: "skills/mstar-audit/SKILL.md", normalizedHash: "abc123", reason: "x" }],
            head: [{ reason: "x", normalizedHash: "abc123", file: "skills/mstar-audit/SKILL.md" }],
          },
        ],
      }),
    ).toEqual([]));

  test("a reordered allowlist entry with a raised expectedCount still fails (key order is not the contract)", () => {
    const signature = "missing-recovery:packages/commands/src/families/session.ts:1fb700d536ac";

    expectFailure(
      allowlist(
        REFUSAL_ALLOWLIST,
        [{ signature, justification: "x", expectedCount: 1 }],
        [{ expectedCount: 3, justification: "x", signature }],
        [],
      ),
      "raised expectedCount 1→3",
    );
  });

  test("one-time bootstrap of maxLineChars passes only within legacy bounds and rejects inflated or unexempted files", () => {
    const bootstrap = { maxLineCharsEnforcedInBase: false, bootstrapMaxLineCharsBounds: new Map([["skills/a/SKILL.md", 750]]) };
    expect(
      manifest(
        [entry("skills/a/SKILL.md", 40, { maxChars: 3000 }), entry("skills/b/SKILL.md", 50, { maxChars: 4000 })],
        [entry("skills/a/SKILL.md", 40, { maxChars: 3000, maxLineChars: 750 }), entry("skills/b/SKILL.md", 50, { maxChars: 4000 })],
        [BUDGET_MANIFEST],
        bootstrap,
      ),
    ).toEqual([]);

    expectFailure(
      manifest(
        [entry("skills/a/SKILL.md", 40, { maxChars: 3000 })],
        [entry("skills/a/SKILL.md", 40, { maxChars: 3000, maxLineChars: 800 })],
        [BUDGET_MANIFEST],
        bootstrap,
      ),
      "exceeding legacy bound 750",
    );

    expectFailure(
      manifest(
        [entry("skills/clean/SKILL.md", 40, { maxChars: 3000 })],
        [entry("skills/clean/SKILL.md", 40, { maxChars: 3000, maxLineChars: 650 })],
        [BUDGET_MANIFEST],
        { maxLineCharsEnforcedInBase: false, bootstrapMaxLineCharsBounds: new Map() },
      ),
      "no legacy line > 600 chars",
    );
  });

  test("standalone maxLineChars addition fails closed by default even when base has zero maxLineChars entries", () => {
    const cleanBase = [entry("skills/clean/SKILL.md", 40, { maxChars: 3000 })];
    const cleanHead = [entry("skills/clean/SKILL.md", 40, { maxChars: 3000, maxLineChars: 650 })];

    expectFailure(
      manifest(cleanBase, cleanHead, [BUDGET_MANIFEST]),
      "added maxLineChars=650",
      "skills/clean/SKILL.md is not in the same change set",
    );

    expectFailure(manifest(cleanBase, cleanHead, [BUDGET_MANIFEST], { maxLineCharsEnforcedInBase: true }), "added maxLineChars=650");
  });

  test("standalone maxLineChars addition or raise fails closed once base manifest carries maxLineChars", () => {
    expectFailure(
      manifest(
        [
          entry("skills/legacy/SKILL.md", 40, { maxChars: 3000, maxLineChars: 750 }),
          entry("skills/clean/SKILL.md", 40, { maxChars: 3000 }),
        ],
        [
          entry("skills/legacy/SKILL.md", 40, { maxChars: 3000, maxLineChars: 750 }),
          entry("skills/clean/SKILL.md", 40, { maxChars: 3000, maxLineChars: 650 }),
        ],
        [BUDGET_MANIFEST],
      ),
      "added maxLineChars=650",
      "skills/clean/SKILL.md is not in the same change set",
    );

    expectFailure(
      manifest(
        [entry("skills/legacy/SKILL.md", 40, { maxChars: 3000, maxLineChars: 750 })],
        [entry("skills/legacy/SKILL.md", 40, { maxChars: 3000, maxLineChars: 850 })],
        ["README.md"],
      ),
      "raised maxLineChars 750→850",
      "skills/legacy/SKILL.md is not in the same change set",
    );
  });

  test("standalone maxChars raise or removal fails closed, while lowering maxChars/maxLineChars or removing optional maxLineChars stands alone", () => {
    expectFailure(
      manifest(
        [entry("skills/a/SKILL.md", 40, { maxChars: 3000, maxLineChars: 750 })],
        [entry("skills/a/SKILL.md", 40, { maxChars: 3500, maxLineChars: 750 })],
        ["README.md"],
      ),
      "raised maxChars 3000→3500",
      "skills/a/SKILL.md is not in the same change set",
    );

    expectFailure(
      manifest(
        [entry("skills/b/SKILL.md", 40, { maxChars: 3000 })],
        [entry("skills/b/SKILL.md", 40)],
        ["README.md"],
      ),
      "removed maxChars (was 3000)",
      "skills/b/SKILL.md is not in the same change set",
    );

    expect(
      manifest(
        [
          entry("skills/a/SKILL.md", 40, { maxChars: 3000, maxLineChars: 750 }),
          entry("skills/b/SKILL.md", 40, { maxChars: 3000, maxLineChars: 800 }),
        ],
        [
          entry("skills/a/SKILL.md", 40, { maxChars: 2500, maxLineChars: 650 }),
          entry("skills/b/SKILL.md", 40, { maxChars: 3000 }),
        ],
        [],
      ),
    ).toEqual([]);
  });

  test("raising maxChars or adding/raising maxLineChars with the exempted file changed passes", () =>
    expect(
      manifest(
        [
          entry("skills/legacy/SKILL.md", 40, { maxChars: 3000, maxLineChars: 750 }),
          entry("skills/clean/SKILL.md", 40, { maxChars: 3000 }),
        ],
        [
          entry("skills/legacy/SKILL.md", 40, { maxChars: 3500, maxLineChars: 850 }),
          entry("skills/clean/SKILL.md", 40, { maxChars: 3200, maxLineChars: 650 }),
        ],
        ["skills/legacy/SKILL.md", "skills/clean/SKILL.md"],
      ),
    ).toEqual([]));
});

describe("checkReferenceCorpus — Guard 15 reference entry points", () => {
  const corpus = (files: Record<string, string>) => ({
    files: Object.entries(files).map(([rel, text]) => ({ rel, text })),
    referenceFiles: Object.keys(files).filter((rel) => rel.includes("/references/")),
  });
  const failing = (files: Record<string, string>) => checkReferenceCorpus(corpus(files)).failures;
  const expectFailure = (files: Record<string, string>, ...needles: string[]) => {
    const failures = failing(files);
    expect(failures).toHaveLength(1);
    for (const needle of needles) expect(failures[0]).toContain(needle);
  };
  const alphaBase = {
    "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/used.md` - open when reading alpha.\n",
    "skills/mstar-alpha/references/used.md": "# used\n",
  };
  const betaBase = {
    "skills/mstar-beta/SKILL.md": "## References\n\n- `references/beta.md` - open when reading beta.\n",
    "skills/mstar-beta/references/beta.md": "# beta\n",
  };
  const withAlphaRef = (line: string) => ({
    ...alphaBase,
    "skills/mstar-alpha/SKILL.md": `${alphaBase["skills/mstar-alpha/SKILL.md"]}\n${line}\n`,
  });
  const collisionBase = {
    "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/report-template.md` - open when writing alpha's report.\n",
    "skills/mstar-alpha/references/report-template.md": "# alpha template\n",
    "skills/mstar-beta/SKILL.md": "## References\n\n- `references/report-template.md` - open when writing beta's report.\n",
    "skills/mstar-beta/references/report-template.md": "# beta template\n",
  };
  const gammaWith = (base: Record<string, string>, line: string) => ({
    ...base,
    "skills/mstar-gamma/SKILL.md": `## References\n\n- \`references/gamma.md\` - open when reading gamma.\n\n${line}\n`,
    "skills/mstar-gamma/references/gamma.md": "# gamma\n",
  });
  const nestedCollisionBase = {
    "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/reviewer/report-template.md` - open when writing alpha's review report.\n",
    "skills/mstar-alpha/references/reviewer/report-template.md": "# alpha review template\n",
    "skills/mstar-beta/SKILL.md":
      "## References\n\n- `references/report-template.md` - open when writing beta's report.\n\n- `references/reviewer/report-template.md` - open when writing beta's review report.\n",
    "skills/mstar-beta/references/report-template.md": "# beta template\n",
    "skills/mstar-beta/references/reviewer/report-template.md": "# beta review template\n",
  };

  const expectPass = (files: Record<string, string>) => expect(failing(files)).toEqual([]);

  test("the shipped skills corpus passes", () => {
    const { files, referenceFiles } = readReferenceCorpus(REPO_ROOT);
    const result = checkReferenceCorpus({ files, referenceFiles });
    expect(result.failures).toEqual([]);
    expect(result.referenceFiles).toBeGreaterThan(0);
    expect(result.citationsChecked).toBeGreaterThanOrEqual(result.referenceFiles);
  });

  test("a reference file with no reference from its own skill fails, naming the file", () =>
    expectFailure(
      { ...alphaBase, "skills/mstar-alpha/references/orphan.md": "# orphan\n" },
      "skills/mstar-alpha/references/orphan.md",
      "no reference from its own skill",
    ));

  test("a second-tier reference reached from another reference in the same skill is legal", () =>
    expectPass({
      "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/entry.md` - open when starting alpha.\n",
      "skills/mstar-alpha/references/entry.md": "# entry\n\nDeeper detail -> `references/second-tier.md`.\n",
      "skills/mstar-alpha/references/second-tier.md": "# second tier\n",
    }));

  test("a References row carrying a path without a trigger fails, naming the file and the row", () =>
    expectFailure(
      {
        "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/used.md` - the alpha reference on naming.\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
      },
      "skills/mstar-alpha/SKILL.md:3",
      "states no trigger",
    ));

  test("table rows pass when the trigger column is non-empty and fail when it is empty", () => {
    const table = (trigger: string) =>
      failing({
        "skills/mstar-alpha/SKILL.md": `## References\n\n| When | Open |\n|------|------|\n| ${trigger} | \`references/used.md\` |\n`,
        "skills/mstar-alpha/references/used.md": "# used\n",
      });
    expect(table("naming a plan or a review bundle")).toEqual([]);
    const failures = table("");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:5");
    expect(failures[0]).toContain("trigger column is empty");
  });

  test("a Chinese trigger column is recognized", () =>
    expectPass({
      "skills/mstar-alpha/SKILL.md": "## References\n\n| 何时 | 打开 |\n|------|------|\n| 落盘产物时 | `references/used.md` |\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
    }));

  test("a bare cross-skill filename is caught, while same-skill filenames and generic report.md pass", () => {
    expectFailure(
      {
        ...withAlphaRef("See `beta-only.md` for details."),
        "skills/mstar-beta/SKILL.md": "## References\n\n- `references/beta-only.md` - open when reading beta.\n",
        "skills/mstar-beta/references/beta-only.md": "# beta only\n",
      },
      "skills/mstar-alpha/SKILL.md:5",
      'cross-skill reference "beta-only.md" omits its owner',
      "mstar-beta/references/beta-only.md",
    );

    expectPass({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/used.md` - open when reading alpha.\n- `references/sub/nested.md` - open when reading nested.\n\nBody mentions `used.md`, `nested.md`, and `SKILL.md`.\n",
      "skills/mstar-alpha/references/used.md": "# used\n\nAlso mentions `nested.md` and `report.md`.\n",
      "skills/mstar-alpha/references/sub/nested.md": "# nested\n",
      "skills/orche/SKILL.md": "## References\n\n- `references/report.md` - open when reporting.\n",
      "skills/orche/references/report.md": "# report\n",
    });

    expectFailure(
      gammaWith(
        {
          "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/shared.md` - open when reading alpha.\n",
          "skills/mstar-alpha/references/shared.md": "# alpha shared\n",
          "skills/mstar-beta/SKILL.md": "## References\n\n- `references/shared.md` - open when reading beta.\n",
          "skills/mstar-beta/references/shared.md": "# beta shared\n",
        },
        "See `shared.md`.",
      ),
      "matches more than one reference file",
    );

    expectFailure(
      {
        "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/report.md` - open when reporting.\n",
        "skills/orche/SKILL.md": "## References\n\n- `references/report.md` - open when reporting.\n",
        "skills/orche/references/report.md": "# report\n",
      },
      'cross-skill reference "references/report.md" omits its owner',
    );
  });

  test("a bare same-skill citation is legal", () => expectPass(withAlphaRef("Body -> `references/used.md`.")));

  test("a cross-skill citation without the owner in the path fails, naming both skills", () =>
    expectFailure(
      { ...withAlphaRef("- **`mstar-beta`** -> `references/beta.md` - open when beta applies."), ...betaBase },
      "skills/mstar-alpha/SKILL.md:5",
      '"references/beta.md"',
      "mstar-beta/references/beta.md",
    ));

  test("the owner in the path is what passes, not the owner named elsewhere on the line", () =>
    expectFailure(
      {
        ...withAlphaRef("- `references/deep.md` - open when the deep contract applies."),
        ...betaBase,
        "skills/mstar-alpha/references/deep.md":
          "# deep\n\nContract -> **`mstar-beta`** `references/beta.md` (open when beta applies).\n",
      },
      "cross-skill reference",
      "omits its owner",
    ));

  test("an owner-prefixed cross-skill citation is legal", () =>
    expectPass({ ...withAlphaRef("- `mstar-beta/references/beta.md` - open when beta applies."), ...betaBase }));

  test("a wrong owner in the path fails, naming the declared and real owner", () =>
    expectFailure(
      gammaWith(
        { ...alphaBase, ...betaBase },
        "- `mstar-beta/references/beta.md` -> `mstar-alpha/references/beta.md` - open when beta applies.",
      ),
      'names owner "mstar-alpha"',
      'belongs to "mstar-beta"',
    ));

  test("colliding basenames resolve by longest suffix: the citing skill's own file wins bare", () =>
    expectPass(collisionBase));

  test("a colliding basename cited from a third skill is ambiguous and must name the owner", () =>
    expectFailure(
      gammaWith(collisionBase, "- `references/report-template.md` - open when writing gamma's report."),
      "skills/mstar-gamma/SKILL.md:5",
      "matches more than one reference file",
    ));

  test("naming the owner on a colliding basename resolves it for the third skill", () =>
    expectPass(gammaWith(collisionBase, "- `mstar-beta/references/report-template.md` - open when writing gamma's report.")));

  test("a placeholder References row still needs a trigger", () => {
    const withRow = (row: string) => failing(withAlphaRef(row));
    expect(withRow("- `references/<host>.md` - open when the active host applies.")).toEqual([]);

    const failures = withRow("- `references/<host>.md` - host adapters.");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:5");
    expect(failures[0]).toContain("states no trigger");
  });

  test("a table row whose only other cell is a placeholder path has no trigger", () =>
    expectFailure(
      { "skills/mstar-alpha/SKILL.md": "## References\n\n| Open | Notes |\n|------|-------|\n| `references/<host>.md` |  |\n" },
      "skills/mstar-alpha/SKILL.md:5",
      "trigger column is empty",
    ));

  test("nested references/_shared paths resolve, same-skill bare and cross-skill owner-prefixed", () =>
    expectPass({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/_shared/core.md` - open when shared rules apply.\n\n- `references/nested.md` - open when the nested path applies.\n",
      "skills/mstar-alpha/references/_shared/core.md": "# shared core\n",
      "skills/mstar-alpha/references/nested.md": "# nested\n\n-> `references/_shared/core.md`\n",
      "skills/mstar-beta/SKILL.md":
        "## References\n\n- `mstar-alpha/references/_shared/core.md` - open when shared rules apply to beta.\n\n- `references/beta.md` - open when reading beta.\n",
      "skills/mstar-beta/references/beta.md": "# beta\n",
    }));

  test("a nested colliding child needs the owner prefix from another skill", () =>
    expectFailure(
      gammaWith(nestedCollisionBase, "- `references/reviewer/report-template.md` - open when writing gamma's review report."),
      "skills/mstar-gamma/SKILL.md:5",
      "matches more than one reference file",
    ));

  test("naming the owner resolves a nested colliding child for another skill", () =>
    expectPass(
      gammaWith(
        nestedCollisionBase,
        "- `mstar-alpha/references/reviewer/report-template.md` - open when writing gamma's review report.",
      ),
    ));

  test("a path that names no reference file fails instead of passing silently", () =>
    expectFailure(withAlphaRef("-> `references/missing.md`"), '"references/missing.md"', "resolves to no reference file"));

  test("a placeholder inside the path is not truncated and misresolved as a citation", () =>
    expectPass({
      ...withAlphaRef(
        [
          "- `references/*/report-template.md` - open when reporting for any role.",
          "- `references/{role}/report-template.md` - open when reporting as that role.",
          "- `references/$KIND/report-template.md` - open when reporting for any kind.",
          "- `references/<role>/report-template.md` - open when reporting as that role.",
        ].join("\n\n"),
      ),
      "skills/mstar-beta/SKILL.md": "## References\n\n- `references/report-template.md` - open when writing beta's report.\n",
      "skills/mstar-beta/references/report-template.md": "# beta template\n",
    }));

  test("bold and italic emphasis around a path are not placeholders", () =>
    expectPass(withAlphaRef("**`references/used.md`** - bold, open when reading alpha.")));

  test("two tables in one References section each use their own header row", () =>
    expectFailure(
      {
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n| When | Open |\n|------|------|\n| naming a plan | `references/used.md` |\n\n| Open | When |\n|------|------|\n| `references/second.md` |  |\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
        "skills/mstar-alpha/references/second.md": "# second\n",
      },
      "skills/mstar-alpha/SKILL.md:9",
      "trigger column is empty",
    ));

  test("two tables with their own non-empty trigger columns both pass", () =>
    expectPass({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n| When | Open |\n|------|------|\n| naming a plan | `references/used.md` |\n\n| Open | When |\n|------|------|\n| `references/second.md` | reading the second tier |\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
      "skills/mstar-alpha/references/second.md": "# second\n",
    }));

  test("a subheading inside References groups rows without ending trigger checks", () => {
    const withGroup = (row: string) =>
      failing({
        "skills/mstar-alpha/SKILL.md": `## References\n\n- \`references/used.md\` - open when reading alpha.\n\n### Templates\n\n| When | Open |\n|------|------|\n${row}\n`,
        "skills/mstar-alpha/references/used.md": "# used\n",
        "skills/mstar-alpha/references/report-template.md": "# template\n",
      });
    expect(withGroup("| writing a report | `references/report-template.md` |")).toEqual([]);

    const failures = withGroup("|  | `references/report-template.md` |");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:9");
    expect(failures[0]).toContain("Guard 15 trigger-missing");
  });

  test("the next level-2 heading still ends trigger checks", () =>
    expectPass(withAlphaRef("## Notes\n\n| Open | Notes |\n|------|-------|\n| `references/used.md` |  |")));

  test("an unreadable skills tree returns a failure row, never an empty passing corpus", () => {
    withTempDir((dir) => {
      const read = readReferenceCorpus(dir);
      expect(read.files).toEqual([]);
      expect(read.failures).toHaveLength(1);
      expect(read.failures[0]).toContain("Guard 15 reference corpus read");
    });
  });
});

describe("findRetiredStageSpellings — Guard 16 retired stage names", () => {

  test("a compact stage name of 4, 5 or 6 fails in each spelling", () => {
    for (const line of ["Phase 4 PR delivery", "a phase-5-rollout step", "the phase6 habit"]) spellHit(line);
  });

  test("a stage run after phase(s) fails when it reaches 4, 5 or 6", () => {
    for (const line of ["Phase 2 → 3 → 4", "Phases 1–6", "Phase 2 through 6", "Phase 2–5"]) spellHit(line);
  });

  test("a retired section citation fails in both spellings", () => {
    for (const line of ["see §5.3", "per §6.1", "the policy 5.2 rule", "Section 6.0 covers it"]) spellHit(line);
  });

  test("a section citation inside a stage sentence is not read as a stage run", () => {
    spellClean("Phase 3 §3.4 owns the close");
    spellClean("Phase 1→2 is one step");
    spellClean("phase-1-lock and phase-2-execute stay");
  });

  test("bare §4 and §6 are not retired section citations", () => spellClean("§4 and §6 name other documents"));

  test("an engine probe passes in a code span or a fenced line and fails in prose", () => {
    for (const literal of RETIRED_STAGE_MACHINE_LITERALS) {
      spellClean(`run \`${literal}\` now`);
      spellClean(literal, true);
      spellHit(`run ${literal} now`);
    }
  });

  test("a retired stage name in backticks is still a retired stage name", () => spellHit("the `Phase 4` step"));

  test("a stage run keeps its context across a code span", () => {
    spellHit("Phase 2 → 3 → `4`");
    spellHit("Phase 2 → `3` → 4");
  });

  test("a multi-digit number is not a stage number", () => {
    spellClean("Phase 14 shipped");
    spellClean("Phases 12 to 14");
  });

  test("a long number before a retired stage does not hide it", () => spellHit("Phase 123 to 4"));

  test("an HTML code element passes a probe like a backtick span", () => {
    spellClean(`run <code>${PROBE}</code> now`);
    spellHit("the <code>Phase 4</code> step");
  });

  test("a numeric character reference is decoded on the markdown path", () => spellHit("Phase &#52; step"));

  test("a retired stage name is not re-licensable inside a code span", () => {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md —
    // a retired stage name is rejected in a code span, and a longer identifier is not a probe either.
    for (const form of ["`phase-4-pr-delivery`", "`phase-4-pr-delivery-extra`", "phase-4-pr-delivery"]) spellHit(`run ${form} now`);
    spellClean("`PHASE6_DELIVERY_MISSING` is the code");
  });

  test("the phase probe needs its space, since the engine takes flag and value apart", () => {
    spellHit("run `--phase6` now");
    spellHit("run --phase6 now", true);
    spellClean("run `--phase  6` now");
    spellClean("run `--phase\t6` now");
    spellClean("run --phase   6 now", true);
  });
});

describe("checkRetiredStageNames — quoted fences and escaped prompts", () => {
  const svg = "assets/workflow.svg";
  const json = ".agents/skills/skills-routing-eval/a.json";

  test.each([
    ["a fenced probe inside a blockquote passes", "skills/x/a.md", ["> ```text", "> " + PROBE, "> ```"].join("\n")],
    ["a commented-out diagram label is not read", svg, "<!-- <text>Phase 4</text> -->"],
    ["a bullet under a phase line is not a stage run", "skills/x/b.md", "Phase 2\n- 4 items\n"],
  ] as Array<[name: string, rel: string, text: string]>)("%s", (_, rel, text) => expectCleanStage(rel, text));

  test.each([
    ["a stage number written as a json escape is decoded", json, '{"prompt":"Phase \\u0034"}'],
    ["svg inline markup does not break the rendered name", svg, "<text>Pha<tspan>se</tspan> 4</text>"],
    ["an out-of-range code point does not abort the scan", "skills/x/a.md", "&#x110000; Phase 4"],
    ["a probe in a diagram label is prose", svg, "<text>" + PROBE + "</text>"],
    ["a backtick in a diagram label is a character, not a span", svg, "<text>`" + PROBE + "`</text>"],
  ] as Array<[name: string, rel: string, text: string]>)("%s", (_, rel, text) => expectAnyStageHit(rel, text));

  test.each([
    ["a label split by a multi-line inline tag still reports", svg, "<text>Pha<tspan\n  x=\"1\">se</tspan> 4</text>", undefined],
    ["a label split across a source line break renders joined", svg, "<text>Phase\n  4</text>", undefined],
    ["a hit inside the earlier line is not reported again as split", "skills/x/c.md", "Phase 4\nreview continues\n", ":1"],
  ] as Array<[name: string, rel: string, text: string, needle?: string]>)("%s", (_, rel, text, needle) =>
    expectStageHit(rel, text, needle),
  );

  test("a backticked probe in a diagram source and in its rendered label both report", () => {
    // see scripts/drift-lint.ts § 16 — paired fixture: the source label and the rendered label carry the
    // same text, so either format drifting from the other fails here.
    const label = "`" + PROBE + "` gate";
    expectStageHit("assets/x.archify.json", JSON.stringify({ nodes: [{ id: "close", label }] }), `"${PROBE}"`);
    expectStageHit("assets/x.svg", `<svg><g id="node-close"><text>${label}</text></g></svg>`, `"${PROBE}"`);
  });
});

describe("checkRetiredStageNames — a name split across a line break", () => {
  const md = "skills/x/a.md";
  const json = ".agents/skills/skills-routing-eval/a.json";
  const html = "assets/workflow.html";

  test.each([
    ["adjacent prose lines are judged as one block", md, "the Phase\n4 step\n", "split across the line break"],
    ["a word boundary on the earlier line does not hide the split", md, "The label is SubPhase 4; begin Phase\n4 now.\n", "split across the line break"],
    ["a section citation on the earlier line is not reported again as split", md, "Phase 3 §3.4 → 4\nReview continues.\n", ":1"],
    ["a wrapped name inside a non-exempt span still reports", md, "`Phase\n4`\n", "split across the line break"],
    ["a list item and its indented continuation are one paragraph", md, "- Open the Phase\n  4 delivery procedure.\n", "split across the line break"],
    ["an ordered list item and its indented continuation are one paragraph", md, "1. Open the Phase\n   4 delivery.\n", "split across the line break"],
    ["a paren-marker item and its indented continuation are one paragraph", md, "1) Open the Phase\n   4 delivery.\n", "split across the line break"],
    ["a bullet's lazy continuation under-indented past its marker still joins", md, "- Open the Phase\n 4 delivery\n", "split across the line break"],
    ["an ordered item's lazy continuation under-indented past its marker still joins", md, "1. Open the Phase\n  4 delivery.\n", "split across the line break"],
    ["two lines of one blockquote are one paragraph", md, "> Open the Phase\n> 4 delivery.\n", "split across the line break"],
    ["a quoted paragraph's lazy continuation joins without its own marker", md, "> Open the Phase\n4 delivery.\n", "split across the line break"],
    ["a stage name split across an html source line break is judged", html, "<html><body><p>Then Phase\n4 delivery closes it.</p></body></html>", '"Phase 4"'],
    ["an inline tag inside an html stage name does not hide it", html, "<html><body><p>Then Pha<b>se</b> 4 closes it.</p></body></html>", '"Phase 4"'],
    ["a quoted `>` in an attribute does not move the reported line", html, '<html><body>\n<p data-x="a>b"\n>Then Phase 5 closes it.</p>\n</body></html>', ":3 "],
    ["an html block reports the line its text starts on", html, "<html><body>\n<p>\n  Then Phase\n  4 delivery\n</p></body></html>", ":3 "],
    ["a dollar sequence in a code body does not expand", html, "<html><body><p><code>$` tail</code> then Phase 4.</p></body></html>", '"Phase 4"'],
    ["a button after inline text still reports its own label", html, "<html><body><p>Open<button>Phase 4</button></p></body></html>", '"Phase 4"'],
  ] as Array<[name: string, rel: string, text: string, needle: string]>)("%s", (_, rel, text, needle) => {
    expectStageHit(rel, text, needle);
  });

  test.each([
    ["a blank line separates the block", md, "the Phase\n\n4 step\n"],
    ["a probe in a span on the next line stays exempt", md, "Run the probe:\n`" + PROBE + "`.\n"],
    ["an indented quoted fence still passes", md, ["  > ```text", "  > " + PROBE, "  > ```"].join("\n")],
    ["a json escaped blank line still separates blocks", json, '{"prompt":"Phase 2\\n\\n-4 °C is the minimum."}'],
    ["a code span whose delimiters straddle the join stays exempt", md, "Use \`--phase\n6\` here.\n"],
    ["a double-backtick span is a code span", md, "The close code is \`\`" + PROBE2 + "INVALID_ROOT\`\` here.\n"],
    ["a CRLF fence keeps its probes exempt", md, "\`\`\`text\r\n" + PROBE + "\r\n\`\`\`\r\n"],
    ["a blockquote that opens after a paragraph is its own block", md, "A paragraph that ends with Phase\n> 4 delivery\n"],
    ["a level-two heading is not joined to its paragraph", md, "## Phase 2\n-4 °C is the minimum.\n"],
    ["a quoted bullet is a new block, not a stage run", md, "> Phase 2\n> - 4 checks passed\n"],
    ["a doubly escaped entity stays literal in a json prompt", json, '{"prompt":"Phase &amp;#52; here"}'],
    ["block-level html tags still separate blocks", html, "<html><body><div>Phase</div><div>4 closes</div></body></html>"],
    ["a probe inside a multi-line html code element is exempt", html, "<html><body><p>Run <code>--phase\n6</code> now.</p></body></html>"],
    ["a code body spelled in the opening tag is not blanked in place", html, '<html><body><p><code title="--phase 6">--phase 6</code> is the probe.</p></body></html>'],
    ["neighbouring buttons do not join into one run", html, "<html><body><button>Phase</button><button>4 checks</button></body></html>"],
    ["a leading quote mark inside an unquoted fence is literal content", md, ["```text", "> transcript line", PROBE, "```"].join("\n")],
    ["a quote-looking closer line stays content in an unquoted fence", md, ["```text", ">```", PROBE, "```"].join("\n")],
  ] as Array<[name: string, rel: string, text: string]>)("%s", (_, rel, text) => {
    expectCleanStage(rel, text);
  });

  test.each([
    ["an entity-rendered backtick does not become a code span across the join", md, "Use &#96;--phase\n6&#96; here.\n"],
    ["a json entity-escaped backtick is a character, not a delimiter", json, '{"prompt":"Use &#96;--phase 6&#96; here."}'],
    ["an interactive detail attribute is reader-visible text", html, '<html><body><svg><text>Review and CI</text><g data-node-sublabel="Phase 5"></g></svg></body></html>'],
    ["ordinary html prose outside the svg is judged", html, "<html><body><p>Then Phase 4 closes it.</p></body></html>"],
    ["a code-wrapped retired stage name still reports", html, "<html><body><p><code>Phase 5</code></p></body></html>"],
    ["a fence in one json value does not hide a probe in the next", json, `{"fixture":"Example:\\n\`\`\`\\n${PROBE}\\n\`\`\`","prompt":"Run ${PROBE} now."}`],
    ["a literal escaped backslash does not open a fence", json, '{"prompt":"Example:\\\\n```\\\\n' + PROBE + '"}'],
  ] as Array<[name: string, rel: string, text: string]>)("%s", (_, rel, text) => {
    expectAnyStageHit(rel, text);
  });

  test("a split hit that needs a code span or an entity is still reported", () => {
    for (const text of ["Phase\n`4` begins\n", "Phase\n&#52; begins\n"]) {
      expectStageHit(md, text, "split across the line break");
    }
  });

  test("two sibling ordered lists are not one stage run, in either marker spelling", () => {
    for (const text of [
      "1. Read the heading named Phase\n4) Verify the result.\n",
      "1. Read the heading named Phase\n4. Verify the result.\n",
      "1. Read the heading named Phase\n  4) Verify the result.\n",
    ]) {
      expectCleanStage(md, text);
    }
  });

  test("a quoted heading is not joined to the quoted paragraph below it", () => {
    for (const text of ["> ## Phase\n> 4 checks passed.\n", "> ## Phase 2\n> -4 °C is the minimum.\n"]) {
      expectCleanStage(md, text);
    }
  });

  test("a blank line or a new block opener breaks a quoted paragraph's lazy continuation", () => {
    for (const text of ["> Open the Phase\n\n4 delivery.\n", "> Open the Phase\n## 4 delivery.\n"]) {
      expectCleanStage(md, text);
    }
  });

  test("a mismatched backtick run is not a code span", () => {
    spellHit("Use ``--phase 6``` now.");
  });

  test("an element whose name extends a block name joins instead of splitting", () => {
    expectStageHit(
      html,
      "<html><body><p>Phase <li-item>4</li-item> delivery closes it.</p></body></html>",
      '"Phase 4"',
    );
    expectStageHit(
      "assets/x.svg",
      "<svg><foreignObject><p>Phase <li-item>4</li-item> delivery</p></foreignObject></svg>",
      '"Phase 4"',
    );
  });

  test("a wrapped code probe still exempts, and an unspaced one reports", () => {
    for (const text of [
      "<html><body><p>Run <code>--phase\n  6</code> now.</p></body></html>",
      "<html><body><p>Run <code>--phase  6</code> now.</p></body></html>",
      "<html><body><p>Run <code>--phase\t6</code> now.</p></body></html>",
    ]) {
      expectCleanStage(html, text);
    }
    expectStageHit(html, "<html><body><p>Run <code>--phase6</code> now.</p></body></html>", '"phase6"');
  });

  test("a quoted `>` inside a code element's opening tag does not hide a stage split", () => {
    const text = 'Then Phase<code data-x="a>b">--phase\n6</code> 4 delivery.\n';
    expectStageHit("docs/x.md", text, ":2 ");
    expect(stageHits("docs/x.md", text)[0]).toContain('"Phase  4"');
  });

  test("an entity-escaped stage number in an archify source decodes once", () => {
    expectAnyStageHit("assets/x.archify.json", '{"label":"Phase &#52; close"}');
    expectCleanStage("assets/x.archify.json", '{"label":"Phase &amp;#52; close"}');
  });
});

describe("checkRetiredStageNames — fence tracking", () => {

  test("a tilde line inside a backtick fence does not close it", () => {
    const text = ["```text", "~~~", PROBE2, "```", "prose " + PROBE2].join("\n");
    expectStageHit("skills/x/a.md", text, ":5");
  });

  test("a short closer does not end a longer fence", () => {
    expectCleanStage("skills/x/b.md", ["````text", "```", PROBE2, "````"].join("\n"));
  });

  test("a fence info string is judged as prose", () => {
    expectStageHit("skills/x/c.md", "```Phase 4\nx\n```\n", ":1");
  });
});

describe("extractSvgText — labels, entities and nodes", () => {

  test("a single-quoted aria-label is read", () => {
    expect(extractSvgText("<g aria-label='Phase 4'></g>").join(" ")).toContain("Phase 4");
  });

  test("a numeric character reference renders as the stage number", () => {
    expect(extractSvgText("<text>Phase &#52;</text>").join(" ")).toContain("Phase 4");
  });

  test("a desc element is reader-visible text", () => {
    expectAnyStageHit("assets/workflow.svg", "<desc>Phase 6 close</desc>");
  });

  test("text, title and aria-label values are read, nested markup flattened", () => {
    const svg = '<svg><title>Phase 5 merge</title><text x="1">a <tspan>Phase 4</tspan> b</text><g aria-label="§6.2"></g></svg>';
    const segments = extractSvgText(svg);
    expect(segments.length).toBe(3);
    expect(segments.join(" ")).toContain("Phase 5 merge");
    expect(segments.join(" ")).toContain("Phase 4");
    expect(segments.join(" ")).toContain("§6.2");
  });
});

describe("checkRetiredStageNames — Guard 16 corpus verdict", () => {
  const svg = "assets/x.svg";
  const html = "assets/x.html";
  const json = ".agents/skills/skills-routing-eval/a.json";

  test("markdown lines report their file and line, and a fence state carries", () => {
    const result = checkRetiredStageNames([
      { rel: "skills/x/SKILL.md", text: "clean\n\nPhase 4 was here\n" },
      { rel: "skills/x/references/a.md", text: "```text\n" + PROBE + "\n```\n" },
    ]);
    expect(result.filesScanned).toBe(2);
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toContain("skills/x/SKILL.md:3");
    expect(result.hits[0]).toContain("Phase 4");
  });

  test("diagram text is judged, and a clean diagram passes", () => {
    expectAnyStageHit("assets/workflow.svg", "<text>Phase 6 close</text>");
    expect(stageHits("assets/workflow.svg", "<text>Phase 6 close</text>")[0]).toContain("assets/workflow.svg");
    expectCleanStage("assets/workflow.svg", "<text>Phase 3 → close</text>");
  });

  test("a foreignObject label reports the row that holds it, not the element start", () =>
    expectStageHit(
      svg,
      [
        "<svg>",
        '  <foreignObject x="0" y="0" width="10" height="10">',
        '    <div xmlns="http://www.w3.org/1999/xhtml">',
        "      <p>clean</p>",
        "      <p>Phase 4 here</p>",
        "    </div>",
        "  </foreignObject>",
        "</svg>",
      ].join("\n"),
      "assets/x.svg:5",
    ));

  test("a label split by a multi-line comment is still the word a reader sees", () => {
    for (const text of ["<text>Pha<!--\n-->se 4</text>", "<text>Pha<!--\n  note\n-->se 4</text>"]) {
      expectStageHit(svg, text, '"Phase 4"');
    }
  });

  test("a commented-out diagram label is invisible, in an element body and in embedded HTML", () => {
    for (const text of [
      "<text><!-- Phase 4 --></text>",
      '<svg><foreignObject><div><p><!-- Phase 4 --></p></div></foreignObject></svg>',
      '<svg><foreignObject><div><p><!--\nPhase 4\n--></p></div></foreignObject></svg>',
    ]) {
      expectCleanStage(svg, text);
    }
  });

  test("a visible label beside a comment still reports", () => {
    for (const text of [
      '<svg><foreignObject><div><p><!-- note -->Phase 4</p></div></foreignObject></svg>',
      '<svg><foreignObject><div><p>Phase<!-- note --> 4</p></div></foreignObject></svg>',
      '<svg><foreignObject><div><p>Pha<!-- note -->se 4</p></div></foreignObject></svg>',
    ]) {
      expectStageHit(svg, text, '"Phase 4"');
    }
  });

  test("a break tag in embedded HTML keeps the space it renders", () => {
    for (const br of ["<br>", "<br/>", "<br />"]) {
      expectStageHit(svg, `<svg><foreignObject><div><p>section${br}5.1</p></div></foreignObject></svg>`, '"section 5.1"');
    }
  });

  test("a source line break inside embedded HTML keeps the space it renders", () =>
    expectStageHit(svg, "<svg><foreignObject><div><p>section\n5.1</p></div></foreignObject></svg>", '"section 5.1"'));

  test("a json case corpus is read as full text", () =>
    expectAnyStageHit(json, '{"prompt":"Phase 4 closes"}'));

  test("a single-quoted detail attribute is reader-visible text", () => {
    for (const text of [
      "<svg><g data-node-label='Phase 5'></g></svg>",
      "<svg><g data-edge-sublabel='Phase 4 now'></g></svg>",
      '<svg><g data-node-sublabel="Phase 5"></g></svg>',
    ]) {
      expectStageHit(svg, text, /"Phase [45]/);
    }
  });

  test("a single-quoted attribute value does not swallow the next node's label", () =>
    expectStageHit(svg, "<svg><g data-node-label='clean'></g><text>Phase 5</text></svg>", '"Phase 5"'));

  test("a separate-control element splits a run in page prose", () => {
    for (const text of [
      "<html><body><select><option>Phase</option><option>4 checks</option></select></body></html>",
      "<html><body><details><summary>Phase</summary><p>4 checks</p></details></body></html>",
      "<html><body><fieldset>Phase</fieldset><fieldset>4 checks</fieldset></body></html>",
    ]) {
      expectCleanStage(html, text);
    }
  });

  test("a separate-control element splits a run in embedded HTML", () => {
    for (const text of [
      "<svg><foreignObject><option>Phase</option><option>4 checks</option></foreignObject></svg>",
      "<svg><foreignObject><summary>Phase</summary><summary>4 checks</summary></foreignObject></svg>",
      "<svg><foreignObject><textarea>Phase</textarea><textarea>4 checks</textarea></foreignObject></svg>",
    ]) {
      expectCleanStage(svg, text);
    }
  });

  test("an inline element still joins its neighbours", () =>
    expectStageHit(html, "<html><body><p>Then Pha<span>se</span> 4 closes it.</p></body></html>", '"Phase 4"'));
});

describe("readRetiredStageCorpus — Guard 16 scope", () => {

  test("only tracked prompt-face text is read, and own-process skills are exempt", () => {
    withTempDir(
      {
        [`${RETIRED_STAGE_ROOTS[0]}example/SKILL.md`]: "Phase 4\n",
        [`${RETIRED_STAGE_OWN_PROCESS[0]}SKILL.md`]: "Phase 4\n",
        "scripts/notes.md": "Phase 4\n",
        "assets/diagram.svg": "<text>Phase 4</text>\n",
        "assets/nested/diagram.svg": "<text>Phase 4</text>\n",
      },
      (dir) => {
        const skill = `${RETIRED_STAGE_ROOTS[0]}example/SKILL.md`;
        const ownProcess = `${RETIRED_STAGE_OWN_PROCESS[0]}SKILL.md`;
        const tracked = new Set([skill, ownProcess, "scripts/notes.md", "assets/diagram.svg", "assets/nested/diagram.svg"]);
        const read = readRetiredStageCorpus(dir, tracked);
        expect(read.readFailures).toEqual([]);
        expect(read.files.map((file) => file.rel).sort()).toEqual([skill, "assets/diagram.svg"].sort());
      },
    );
  });

  test("RETIRED_STAGE_ROOTS includes agy/ and packages/opencode-v2/agents/", () => {
    expect(RETIRED_STAGE_ROOTS).toContain("agy/");
    expect(RETIRED_STAGE_ROOTS).toContain("packages/opencode-v2/agents/");
  });

  test("an unreadable tracked file returns a named row, never a silent skip", () => {
    withTempDir((dir) => {
      const read = readRetiredStageCorpus(dir, new Set([`${RETIRED_STAGE_ROOTS[0]}gone/SKILL.md`]));
      expect(read.files).toEqual([]);
      expect(read.readFailures).toHaveLength(1);
      expect(read.readFailures[0]).toContain("Guard 16 retired-stage-name corpus read");
    });
  });
});

describe("checkVerifyVerdictsParity — Guard 17 VERIFICATION_VERDICTS parity", () => {

  test("shipped verification skills and web-view locale list every VERIFICATION_VERDICTS and VERIFICATION_CADENCES token", () => {
    const result = checkVerifyVerdictsParity(REPO_ROOT);
    expect(result.filesChecked).toBe(VERIFY_VERDICT_PARITY_FILES.length);
    expect(result.verdictsChecked).toBe(VERIFICATION_VERDICTS.length);
    expect(result.cadencesChecked).toBe(VERIFICATION_CADENCES.length);
    expect(VERIFY_VERDICT_PARITY_FILES).toContain("packages/cli/web-view/locale.ts");
    expect(VERIFY_CADENCE_PARITY_FILES).toContain("packages/cli/web-view/locale.ts");
    expect(result.failures).toEqual([]);
  });

  test("missing cadence token fails with actionable recovery", () => {
    const rel = "packages/cli/web-view/locale.ts";
    const omitted = VERIFICATION_CADENCES[VERIFICATION_CADENCES.length - 1];
    const included = VERIFICATION_CADENCES.slice(0, -1);
    withTempDir(
      { [rel]: `verdicts: ${VERIFICATION_VERDICTS.join(" ")}\ncadences: ${included.join(" ")}\n` },
      (dir) => {
        const result = checkVerifyVerdictsParity(dir, { files: [rel], cadenceFiles: [rel] });
        expect(result.cadencesChecked).toBe(VERIFICATION_CADENCES.length);
        expect(result.failures).toHaveLength(1);
        expect(result.failures[0]).toContain("VERIFICATION_CADENCES");
        expect(result.failures[0]).toContain(`"${omitted}"`);
      },
    );
  });

  test("missing file and missing verdict token each fail with actionable recovery", () => {
    const partial = VERIFY_VERDICT_PARITY_FILES[0];
    const missingFile = VERIFY_VERDICT_PARITY_FILES[1];
    const omitted = VERIFICATION_VERDICTS[VERIFICATION_VERDICTS.length - 1];
    const included = VERIFICATION_VERDICTS.slice(0, -1);
    withTempDir({ [partial]: `Verdicts: ${included.join(" | ")}\n` }, (dir) => {
      const result = checkVerifyVerdictsParity(dir, { files: [partial, missingFile] });
      expect(result.failures).toHaveLength(2);
      expect(result.failures[0]).toContain(partial);
      expect(result.failures[0]).toContain(`"${omitted}"`);
      expect(result.failures[0]).toContain("packages/engine/src/domains/run/verification.ts");
      expect(result.failures[1]).toContain(missingFile);
      expect(result.failures[1]).toContain("missing or unreadable");
    });
  });

  test("verdict tokens require token boundaries rather than substring matches", () => {
    const rel = "skills/example/verifier.md";
    withTempDir({ [rel]: `Verdicts: not-${VERIFICATION_VERDICTS.join(" ")}\n` }, (dir) => {
      const result = checkVerifyVerdictsParity(dir, { files: [rel] });
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0]).toContain(`"${VERIFICATION_VERDICTS[0]}"`);
    });
  });
});

describe("checkOrcheCarrierParity — Guard 18 orche carrier parity", () => {

  test("shipped carriers.md matches README.md and README_CN.md tables", () => {
    const result = checkOrcheCarrierParity(REPO_ROOT);
    expect(result.declaredCarriers.length).toBeGreaterThan(0);
    expect(result.readmesChecked).toBe(ORCH_CHANNEL_READMES.length);
    expect(result.rowsChecked).toBeGreaterThan(0);
    expect(result.failures).toEqual([]);
  });

  test("parseDeclaredOrcheCarriers strips parentheticals and skips fenced headings", () => {
    const doc = [
      "# Carriers",
      "```md",
      "## NotACarrier",
      "```",
      "## herdr-core (`hc`)",
      "## Alpha",
      "## Beta（备注）",
    ].join("\n");
    expect(parseDeclaredOrcheCarriers(doc)).toEqual(["herdr-core", "alpha", "beta"]);
  });

  test("phantom carrier row, missing carrier, and missing heading each fail clearly", () => {
    withTempDir(
      {
        [ORCH_CARRIERS_DOC]: "## Alpha\n## Beta\n## Beta-Core (`bc`)\n",
        "README.md": [
          "### Cross-Session `orche` Channels",
          "",
          "| Channel | Kind |",
          "| --- | --- |",
          "| **Alpha (`alpha`)** | mux |",
          "| **Devin Cloud** | cloud |",
          "| **dsh Agent Teams (`dsh`)** | native |",
          "",
        ].join("\n"),
        "README_CN.md": [
          "### 跨会话 `orche` 渠道",
          "",
          "| 渠道 | 类型 |",
          "| --- | --- |",
          "| **Alpha（`alpha`）** | mux |",
          "| **Beta（`beta` / `beta-core`）** | mux |",
          "",
        ].join("\n"),
      },
      (dir) => {
        const result = checkOrcheCarrierParity(dir);
        expect(result.failures.some((f) => f.includes("README.md:6") && f.includes('"devin cloud"'))).toBe(true);
        expect(result.failures.some((f) => f.includes("README.md:7") && f.includes('"dsh"'))).toBe(true);
        expect(result.failures.some((f) => f.includes("README.md omits declared carrier(s)") && f.includes('"beta"'))).toBe(true);
        expect(result.failures.some((f) => f.includes("README_CN.md"))).toBe(false);

        writeFileSync(join(dir, "README_CN.md"), "# No channels heading\n");
        const missingHeading = checkOrcheCarrierParity(dir, { readmes: ["README_CN.md"] });
        expect(missingHeading.failures).toHaveLength(1);
        expect(missingHeading.failures[0]).toContain("missing the");
      },
    );
  });
});

describe("checkUserFacingDocReferences — Guard 20 user-facing doc references", () => {
  const writeRepo = (dir: string, install: string, packageReadme = ""): void => {
    writeTree(dir, {
      "README.md": "",
      "README_CN.md": "",
      "CONCEPTS.md": "",
      "docs/commands.md": "",
      "docs/runtime-reference.md": "",
      "docs/reusable-lint-workflow.md": "",
      [TOOL_ADMISSION_MANIFEST]: readFileSync(join(REPO_ROOT, TOOL_ADMISSION_MANIFEST), "utf8"),
      "INSTALL.md": install,
      "packages/sample/README.md": packageReadme,
      "packages/dsh/bundle/README.md": "",
      "packages/dsh/workflows/README.md": "",
      "packages/dsh/docs/DETAIL.md": "",
      "docs/migration-5.0.md": "`mstar report` `mstar_report` `store init --discard-legacy`\n",
      "CHANGELOG.md": "`mstar report` `mstar_report` `store init --discard-legacy`\n",
    });
  };
  const checkRepo = (dir: string) => checkUserFacingDocReferences(dir, canonicalInventory());

  test("native host tool admission manifest is dynamic and fails closed when missing or invalid", () => {
    withTempDir((dir) => {
      writeRepo(dir, "`mstar_custom_host`\n");
      expect(checkRepo(dir).failures.some((row) => row.includes("mstar_custom_host"))).toBe(true);

      writeFileSync(
        join(dir, TOOL_ADMISSION_MANIFEST),
        JSON.stringify({ records: [{ id: "mstar_custom_host" }] }),
        "utf8",
      );
      expect(checkRepo(dir).failures).toEqual([]);

      writeFileSync(join(dir, TOOL_ADMISSION_MANIFEST), "{not-json", "utf8");
      const corrupt = checkRepo(dir);
      expect(corrupt.failures).toHaveLength(1);
      expect(corrupt.failures[0]).toContain(TOOL_ADMISSION_MANIFEST);

      rmSync(join(dir, TOOL_ADMISSION_MANIFEST));
      expect(readNativeHostToolNames(dir).failures[0]).toContain(TOOL_ADMISSION_MANIFEST);
    });
  });

  test("dsh bundle, workflows, and DETAIL docs are included in Guard 20 scans", () => {
    withTempDir((dir) => {
      writeRepo(dir, "");
      writeTree(dir, {
        "packages/dsh/bundle/README.md": "`mstar report`\n",
        "packages/dsh/workflows/mstar-demo-flow.js": "",
        "packages/dsh/workflows/README.md":
          "Throws `mstar-demo-flow missing args`.\n`mstar-unknown-flow missing args`\n`mstar_report`\n",
        "packages/dsh/docs/DETAIL.zh.md": "`skill.lint`\n",
      });
      const result = checkRepo(dir);
      expect(result.failures.some((row) => row.includes("packages/dsh/bundle/README.md:1"))).toBe(true);
      expect(result.failures.some((row) => row.includes("packages/dsh/workflows/README.md:1"))).toBe(false);
      expect(result.failures.some((row) => row.includes("packages/dsh/workflows/README.md:2"))).toBe(true);
      expect(result.failures.some((row) => row.includes("packages/dsh/workflows/README.md:3"))).toBe(true);
      expect(result.failures.some((row) => row.includes("packages/dsh/docs/DETAIL.zh.md:1"))).toBe(true);
    });
  });

  test("retired CLI, MCP, dotted command ids, and flags fail with file and line", () => {
    withTempDir((dir) => {
      writeRepo(
        dir,
        [
          "# Install",
          "`mstar report`",
          "`mstar-harness report`",
          "`npx -y @mstar-harness/cli@6.0.0 report`",
          "`mstar_report`",
          "`skill.lint`",
          "`qc.validate-report`",
          "`store init --discard-legacy`",
          "```bash",
          "mstar plugin validate",
          "```",
        ].join("\n"),
      );
      const result = checkRepo(dir);
      for (const token of ["mstar report", "mstar-harness report", "mstar_report", "skill.lint", "qc.validate-report", "--discard-legacy", "plugin validate"]) {
        expect(result.failures.some((row) => row.includes(token))).toBe(true);
      }
      expect(result.failures.some((row) => row.includes("INSTALL.md:2"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4") && row.includes("mstar report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:10"))).toBe(true);
    });
  });

  test("live references pass and only the INSTALL 5-series retired table is excluded", () => {
    withTempDir((dir) => {
      writeRepo(
        dir,
        [
          "# Install",
          "`mstar harness report`",
          "`npx -y @mstar-harness/cli@6.0.0 harness report`",
          "`mstar_harness`",
          "`plan.status`",
          "```bash",
          "mstar status snapshot",
          "```",
          "The server publishes no `mstar_store` tool.",
          "## Upgrading from the 5-series",
          "| Retired (5-series) | Current (6-series) |",
          "| --- | --- |",
          "| `mstar report` | `mstar harness report` |",
          "| `mstar_report` | `mstar_harness` |",
          "| `store init --discard-legacy` | `store init` |",
          "## Report command",
          "`mstar harness report`",
        ].join("\n"),
        "`mstar_run` is the runtime MCP family tool.",
      );
      const result = checkRepo(dir);
      expect(result.filesScanned).toBeGreaterThan(0);
      expect(result.failures).toEqual([]);
    });
  });

  test("current guidance after the retired table is still scanned", () => {
    withTempDir((dir) => {
      writeRepo(
        dir,
        [
          "## Upgrading from the 5-series",
          "| Retired (5-series) | Current (6-series) |",
          "| --- | --- |",
          "| `mstar report` | `mstar harness report` |",
          "## Report command",
          "`mstar report`",
        ].join("\n"),
      );
      expect(checkRepo(dir).failures).toEqual([expect.stringContaining("INSTALL.md:6")]);
    });
  });

  test("quoted npx, prefixed MCP names, argument dotted ids, pipelines, and suffix negation are handled", () => {
    withTempDir((dir) => {
      writeRepo(
        dir,
        [
          "`npx -y \"@mstar-harness/cli@$VERSION\" report`",
          "`mcp__mstar__mstar_report`",
          "`skill.lint --watch`",
          "`mstar_report` is not published.",
          "`mstar_report` is no longer published.",
          "`mstar_report` was removed.",
          "`mstar_report` without redaction.",
          "`mstar_report` never writes.",
          "```bash",
          "echo ready | mstar report",
          "```",
        ].join("\n"),
      );
      const result = checkRepo(dir);
      expect(result.failures.some((row) => row.includes("INSTALL.md:1") && row.includes("mstar report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:3") && row.includes("skill.lint"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:5"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:6"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:7") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:8") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:10") && row.includes("mstar report"))).toBe(true);
    });
  });

  test("bounded negation verbs are accepted without masking unrelated clauses", () => {
    withTempDir((dir) => {
      writeRepo(
        dir,
        [
          "Never use `mstar_report`.",
          "Do not call `mstar_report`.",
          "Do not run `store init --discard-legacy`.",
          "Do not use the `mstar_report` tool.",
          "The `status` view is no longer live. Pass --discard-legacy only for legacy inputs.",
        ].join("\n"),
      );
      const result = checkRepo(dir);
      expect(result.failures.some((row) => row.includes("INSTALL.md:1"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:3"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:5") && row.includes("--discard-legacy"))).toBe(true);
    });
  });

  test("unrelated negation words do not mask retired names or flags", () => {
    withTempDir((dir) => {
      writeRepo(
        dir,
        [
          "The runtime exposes no alias for `mstar_report`.",
          "The runtime exposes no alias for `store init --discard-legacy`.",
          "Do not use `mstar_report`.",
          "The server publishes no `mstar_store` tool.",
        ].join("\n"),
      );
      const result = checkRepo(dir);
      expect(result.failures.some((row) => row.includes("INSTALL.md:1") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2") && row.includes("--discard-legacy"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:3"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4"))).toBe(false);
    });
  });

  test("token-local negation does not mask other mentions and shell lines scan every command", () => {
    withTempDir((dir) => {
      writeRepo(
        dir,
        [
          "Use `--no-cache` before `mstar_report`.",
          "Do not use `mstar_report`.",
          "```bash",
          "mstar status snapshot && mstar report",
          "```",
        ].join("\n"),
      );
      const result = checkRepo(dir);
      expect(result.failures.some((row) => row.includes("INSTALL.md:1") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4") && row.includes("mstar report"))).toBe(true);
    });
  });
});

describe("findBrokenReverseSpecCitations — Layer 0 and mstar-* skill paths", () => {

  test("catches missing Layer 0 skill paths, SKILL.md tokens, and references/ citations without false positives", () => {
    const header = [
      "/** Spec:",
      " * - skills/orche/SKILL.md",
      " * - `pm-iteration` SKILL.md",
      " * - mgr/references/missing.md",
      " * - drt `references/missing-drt.md`",
      " * - skills/pm/references/valid.md",
      " * - npm SKILL.md",
      " * - my-pm/references/ignored.md",
      " */",
    ].join("\n");
    const existing = new Set(["skills/pm/references/valid.md"]);
    const broken = findBrokenReverseSpecCitations(header, "packages/engine/src/example.ts", (p) =>
      existing.has(p),
    );
    expect(broken).toEqual([
      'packages/engine/src/example.ts: spec citation "skills/orche/SKILL.md" does not exist',
      'packages/engine/src/example.ts: spec citation "skills/pm-iteration/SKILL.md" does not exist',
      'packages/engine/src/example.ts: spec citation "skills/mgr/references/missing.md" does not exist',
      'packages/engine/src/example.ts: spec citation "skills/drt/references/missing-drt.md" does not exist',
    ]);
  });
});

describe("checkProposedAdrCodeCitations — Guard 19 proposed ADR code citations", () => {

  test("shipped repository has no broken docs/adr/proposed citations in non-test source", () => {
    const result = checkProposedAdrCodeCitations(REPO_ROOT);
    expect(result.filesScanned).toBeGreaterThan(0);
    expect(result.failures).toEqual([]);
  });

  test("existing proposed ADR passes, missing citation fails, and test fixtures are ignored", () => {
    const realAdr = ["docs", "adr", "proposed", "real.md"].join("/");
    const missingAdr = ["docs", "adr", "proposed", "missing.md"].join("/");
    const fakeFixtureAdr = ["docs", "adr", "proposed", "synthetic.md"].join("/");
    withTempDir(
      {
        [realAdr]: "# Real\n",
        "packages/sample/src/good.ts": `// see ${realAdr}\nexport const ok = true;\n`,
        "packages/sample/src/good.test.ts": `const fixture = "${fakeFixtureAdr}";\n`,
        "packages/sample/src/good.spec.ts": `const fixture = "${fakeFixtureAdr}";\n`,
        "packages/sample/src/good.generated.ts": `const fixture = "${fakeFixtureAdr}";\n`,
        "packages/sample/src/dist/bundle.js": `const fixture = "${fakeFixtureAdr}";\n`,
        "scripts/drift-lint.ts": `const pattern = "${fakeFixtureAdr}";\n`,
        "scripts/bad.ts": `// see ${missingAdr}\nexport const bad = false;\n`,
      },
      (dir) => {
        const result = checkProposedAdrCodeCitations(dir);
        expect(result.citationsChecked).toBe(2);
        expect(result.failures).toHaveLength(1);
        expect(result.failures[0]).toContain("scripts/bad.ts:1");
        expect(result.failures[0]).toContain(missingAdr);
        expect(result.failures[0]).toContain("update the citation to an existing docs/adr/ file");
      },
    );
  });
});

describe("runParagraphAnchoringGuard — Guard 11 reuses Guard 8 sourceText map", () => {

  test("judges supplied sourceText without re-reading disk and falls back for missing entries", () => {
    const skillRel = "skills/sample/SKILL.md";
    const untrackedRel = "skills/sample/untracked.md";
    withTempDir(
      {
        [skillRel]: "# Sample\n\nline one\nline two\n",
        [untrackedRel]: "# Untracked\n\nfirst line\nsecond line\n",
      },
      (dir) => {
        const cachedSingleLine = new Map<string, string>([[skillRel, "# Sample\n\nline one line two\n"]]);
        expect(runParagraphAnchoringGuard(dir, [skillRel, untrackedRel], cachedSingleLine)).toEqual({
          filesChecked: 2,
          violations: [{ file: untrackedRel, startLine: 3, endLine: 4 }],
        });

        const memoryOnlyRel = "skills/sample/memory-only.md";
        const cachedWrapped = new Map<string, string>([[memoryOnlyRel, "# Memory\n\nwrapped one\nwrapped two\n"]]);
        expect(runParagraphAnchoringGuard(dir, [memoryOnlyRel], cachedWrapped)).toEqual({
          filesChecked: 1,
          violations: [{ file: memoryOnlyRel, startLine: 3, endLine: 4 }],
        });

        expect(runParagraphAnchoringGuard(dir, [skillRel]).violations).toEqual([
          { file: skillRel, startLine: 3, endLine: 4 },
        ]);
      },
    );
  });
});

describe("Guard 21 dispatch-matrix-parity", () => {
  const leafCount = CANONICAL_ROLE_IDS.length;
  const canonicalRoleSet = new Set(CANONICAL_ROLE_IDS);
  const expectedIdentities = Object.keys(DISPATCH_MATRIX).filter((id) => !canonicalRoleSet.has(id));

  function validRows(overrides?: Partial<Record<string, string | null>>): string[] {
    const defaults: Record<string, string> = {
      orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` + \`mgr\` (parallel \`pm\`) | no |`,
      "pm+orche": `| \`pm+orche\` *(dispatch caller only; wire actor remains \`pm\\|mgr\\|orche\`)* | \`${leafCount} canonical leaf roles\` + \`mgr\` | yes |`,
      pm: `| \`pm\` / \`pm-iteration\` | \`${leafCount} canonical leaf roles\` (NOT \`mgr\` unless declared \`pm+orche\`) | yes |`,
      mgr: `| \`mgr\` | \`${leafCount} canonical leaf roles\` (NOT \`mgr\`) | no |`,
      drt: "| `drt` | none (zero delegation) | scoped unit only |",
    };
    const rows: string[] = [];
    for (const id of expectedIdentities) {
      if (overrides && Object.hasOwn(overrides, id)) {
        const replacement = overrides[id];
        if (replacement !== null && replacement !== undefined) rows.push(replacement);
        continue;
      }
      if (defaults[id]) rows.push(defaults[id]);
    }
    return rows;
  }

  const checkRows = (rows: string[], matrix?: Readonly<Record<string, readonly string[]>>) =>
    withTempDir((dir) => {
      writeTree(dir, {
        [DISPATCH_MATRIX_DOC]: [
          "## Layer 0 identity × permission matrix",
          "",
          "| Identity | May launch / dispatch | Product feature branch |",
          "|---|---|---|",
          ...rows,
          "",
        ].join("\n"),
      });
      return checkDispatchMatrixParity(dir, matrix === undefined ? undefined : { matrix });
    });
  const failuresFor = (rows: string[], matrix?: Readonly<Record<string, readonly string[]>>) =>
    checkRows(rows, matrix).failures;
  const expectFailures = (failures: string[], ...needles: string[]) => {
    expect(failures.length).toBeGreaterThan(0);
    const joined = failures.join("\n");
    for (const needle of needles) expect(joined).toContain(needle);
  };

  test("passes against shipped skills/mstar-dispatch-gates/SKILL.md and DISPATCH_MATRIX", () => {
    const result = checkDispatchMatrixParity(REPO_ROOT);
    expect(result.identitiesChecked).toBe(expectedIdentities.length);
    expect(result.leafRoleCount).toBe(leafCount);
    expect(result.failures).toEqual([]);
  });

  test("fails when pm row falsely claims + mgr or mentions mgr without negating it", () => {
    expectFailures(
      failuresFor(validRows({ pm: `| \`pm\` / \`pm-iteration\` | \`${leafCount} canonical leaf roles\` + \`mgr\` | yes |` })),
      'row "pm"',
      'claims "+ mgr"',
    );
    expectFailures(
      failuresFor(validRows({ pm: `| \`pm\` / \`pm-iteration\` | \`${leafCount} canonical leaf roles\` (also \`mgr\`) | yes |` })),
      'row "pm"',
      "without negating it",
    );
  });

  test("fails when orchestr row omits mgr or negates mgr", () => {
    expectFailures(
      failuresFor(validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` | no |` })),
      'row "orche"',
      'must allow "+ `mgr`"',
    );
    expectFailures(
      failuresFor(validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` (NOT \`mgr\`) | no |` })),
      'row "orche"',
      'must allow "+ `mgr`"',
    );
  });

  test("fails when orche row puts + mgr only inside parenthetical notes", () => {
    expectFailures(
      failuresFor(
        validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` (e.g., + \`mgr\`, parallel \`pm\`) | no |` }),
      ),
      'row "orche"',
      'must allow "+ `mgr`"',
    );
  });

  test("fails when drt row claims leaf roles instead of none", () => {
    expectFailures(
      failuresFor(validRows({ drt: `| \`drt\` | \`${leafCount} canonical leaf roles\` | scoped unit only |` })),
      'row "drt"',
      'must declare "none"',
      "claims canonical leaf roles",
    );
  });

  test("fails when pm+orche row is missing", () => {
    expectFailures(failuresFor(validRows({ "pm+orche": null })), 'missing row for DISPATCH_MATRIX identity "pm+orche"');
  });

  test("fails when canonical leaf role count disagrees with CANONICAL_ROLE_IDS.length", () => {
    const wrongCount = leafCount + 1;
    expectFailures(
      failuresFor(validRows({ mgr: `| \`mgr\` | \`${wrongCount} canonical leaf roles\` (NOT \`mgr\`) | no |` })),
      `declares "${wrongCount} canonical leaf roles"`,
      `CANONICAL_ROLE_IDS has ${leafCount} entries`,
    );
  });

  test("fails when matrix table documents an unexpected identity row", () => {
    expectFailures(failuresFor([...validRows(), "| `shadow-lead` | none | no |"]), 'unexpected row for identity "shadow-lead"');
  });

  test("fails when a row claims an explicit non-mgr non-canonical + target outside parenthetical notes", () => {
    expectFailures(
      failuresFor(
        validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` + \`mgr\` + \`orche\` (parallel \`pm\`) | no |` }),
      ),
      'row "orche"',
      'claims "+ orche"',
    );
    expectFailures(
      failuresFor(validRows({ drt: "| `drt` | none + `pm-iteration` (zero delegation) | scoped unit only |" })),
      'row "drt"',
      'claims "+ pm-iteration"',
    );
  });

  test("recognizes 'no mgr' and 'excluding mgr' as negations of mgr", () => {
    expect(
      checkRows(
        validRows({
          pm: `| \`pm\` / \`pm-iteration\` | \`${leafCount} canonical leaf roles\` (no \`mgr\`) | yes |`,
          mgr: `| \`mgr\` | \`${leafCount} canonical leaf roles\` (excluding \`mgr\`) | no |`,
        }),
      ).failures,
    ).toEqual([]);
    expectFailures(
      failuresFor(validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` + \`mgr\` (no \`mgr\`) | no |` })),
      'must allow "+ `mgr`"',
    );
    expectFailures(
      failuresFor(
        validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` + \`mgr\` (excluding \`mgr\`) | no |` }),
      ),
      'must allow "+ `mgr`"',
    );
  });

  test("fails when a row claims canonical leaf roles after DISPATCH_MATRIX narrows below all canonical roles", () => {
    const narrowedMatrix: Record<string, readonly string[]> = {
      ...DISPATCH_MATRIX,
      pm: CANONICAL_ROLE_IDS.slice(1),
    };
    expectFailures(failuresFor(validRows(), narrowedMatrix), 'row "pm"', `only ${leafCount - 1} of ${leafCount}`);
  });
});

describe("Guard 22 terminology consistency", () => {

  test("passes against shipped repository files", () => {
    const result = checkTerminologyConsistency(REPO_ROOT);
    expect(result.filesScanned).toBeGreaterThan(0);
    expect(result.failures).toEqual([]);
  });

  test("flags retired terminology across skills and active docs", () => {
    withTempDir(
      {
        "skills/sample/SKILL.md": [
          "The middle-layer lead coordinates work.",
          "File a Layer 2 issue for follow-up.",
          "Track Layer 2 plan-scoped issues here.",
          "Use the pm-iteration identity for loops.",
          "Entry selects the `pm-iteration` identity.",
        ].join("\n"),
        "rules/mstar-entry.mdc": "Closure: lead",
      },
      (dir) => {
        const result = checkTerminologyConsistency(dir);
        const joined = result.failures.join("\n");
        expect(result.failures).toHaveLength(6);
        expect(joined).toContain("skills/sample/SKILL.md:1 [middle-layer]");
        expect(joined).toContain("skills/sample/SKILL.md:2 [layer-2-issue]");
        expect(joined).toContain("skills/sample/SKILL.md:3 [layer-2-issue]");
        expect(joined).toContain("skills/sample/SKILL.md:4 [pm-iteration-identity]");
        expect(joined).toContain("skills/sample/SKILL.md:5 [pm-iteration-identity]");
        expect(joined).toContain("rules/mstar-entry.mdc:1 [closure-lead]");
        expect(joined).toContain("(see CONCEPTS.md § Identity and entry vocabulary)");
      },
    );
  });

  test("exempts CONCEPTS.md Retired terms section while checking other sections", () => {
    withTempDir(
      {
        "CONCEPTS.md": [
          "# CONCEPTS.md",
          "",
          "## Identity",
          'This phrase replaces the retired "Layer 2 issues" label.',
          "",
          "### Retired terms",
          "| Retired | Canonical |",
          "| --- | --- |",
          "| middle-layer lead | non-delivery orchestration lead |",
          "| Layer 2 issues | plan-scoped issues |",
          "| Closure: lead | Closure: layer0 |",
          "",
          "## Other section",
          "Do not write middle-layer lead here.",
        ].join("\n"),
      },
      (dir) => {
        const result = checkTerminologyConsistency(dir);
        expect(result.failures).toHaveLength(1);
        expect(result.failures[0]).toContain("CONCEPTS.md:14 [middle-layer]");
      },
    );
  });

  test("ignores excluded historical paths", () => {
    const legacy = "middle-layer lead tracks Layer 2 issues and Closure: lead; Blocked to pm.";
    withTempDir(
      {
        "CHANGELOG.md": legacy,
        ".changes/unreleased/x.md": legacy,
        "docs/adr/x.md": legacy,
        "docs/migration-6.0.md": legacy,
      },
      (dir) => {
        const result = checkTerminologyConsistency(dir);
        expect(result.filesScanned).toBe(0);
        expect(result.failures).toEqual([]);
      },
    );
  });

  test("passes on canonical replacements", () => {
    withTempDir(
      {
        "skills/sample/SKILL.md": [
          "The non-delivery orchestration lead coordinates work.",
          "File plan-scoped issues for follow-up.",
          "Use pm identity via the pm-iteration entry.",
          "Closure: layer0",
        ].join("\n"),
      },
      (dir) => {
        const result = checkTerminologyConsistency(dir);
        expect(result.filesScanned).toBe(1);
        expect(result.failures).toEqual([]);
      },
    );
  });
});

describe("Guard 23 retired CLI/store instructions", () => {
  const fixtureRel = "skills/sample/SKILL.md";

  const failuresForLine = (line: string) =>
    withTempDir({ [fixtureRel]: line }, (dir) => {
      const corpus = readRetiredCliStoreCorpus(dir);
      expect(corpus.readFailures).toEqual([]);
      return checkRetiredCliStoreInstructions(corpus).failures;
    });

  test.each([
    ["mstar status validate", "Read state with `mstar status validate`.\n"],
    ["mstar store init", "Bootstrap with `mstar store init`.\n"],
    ["mstar plan run", "Register work with `mstar plan run`.\n"],
    ["mstar plan prepare", "Stage inputs with `mstar plan prepare`.\n"],
    ["mstar plan status", "Inspect work with `mstar plan status`.\n"],
    ["mstar plan done", "Close work with `mstar plan done`.\n"],
    ["store.db authority", "Execution authority lives in `{HARNESS_DIR}/store.db`.\n"],
    ["store.db write", "Write progress directly to `{HARNESS_DIR}/store.db`.\n"],
    ["negated unrelated verb", "Do not fail run `mstar plan status`.\n"],
    ["progress validate", "Track progress with `mstar status validate`.\n"],
    ["conditional if it is not initialized", "Run `mstar store init` if it is not initialized.\n"],
    ["comma which is not synced", "Write directly to `store.db`, which is not synced.\n"],
    ["Chinese comma retention bypass", "运行 `mstar store init`，若不再使用旧目录。\n"],
    ["bare no before store.db", "When no `store.db` exists, create one.\n"],
    ["negation before live command cannot exempt retired", "Never use `mstar-harness store upgrade` and then `mstar store init`.\n"],
    ["retired workflow family", "Run `mstar workflow lifecycle`.\n"],
    ["retired session family", "Run `mstar session run`.\n"],
    ["retired persist family", "Run `mstar persist get`.\n"],
    ["retired sdd family", "Run `mstar sdd workspace`.\n"],
    ["retired iteration family", "Run `mstar iteration next`.\n"],
  ] as Array<[string, string]>)("flags active %s instruction", (_, line) => {
    const failures = failuresForLine(line);
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain(`${fixtureRel}:1`);
  });

  test("flags unrelated negation after a retired command", () => {
    const failures = failuresForLine("Run `mstar plan run`, not `mstar run init`.\n");
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain(`${fixtureRel}:1`);
  });

  test.each([
    ["Chinese retirement", "**store.db 执行态已彻底退役**\n"],
    ["English retirement", "The legacy `store.db` flow is retired.\n"],
    ["never write directly", "Never write directly to `store.db` or mutate a live `.mstar/` directory.\n"],
    ["do not use store.db", "Do not use `store.db` for new work.\n"],
    ["no longer use store.db", "No longer use `store.db` for new work.\n"],
    ["negation after live command targets retired", "Run `mstar store upgrade` and never use `mstar store init`.\n"],
    ["refusal wording", "Blocks direct verification-state writes unconditionally and refuses authority invariants unconditionally — store.db, collaboration.db.\n"],
  ] as Array<[string, string]>)("accepts %s clause", (_, line) => {
    expect(failuresForLine(line)).toEqual([]);
  });

  test("readRetiredCliStoreCorpus covers every active root and excludes unrelated docs", () => {
    const violation = "Track progress in `{HARNESS_DIR}/store.db`.\n";
    const scanned = [
      "skills/sample/SKILL.md",
      "rules/sample.mdc",
      "agents/sample.md",
      "agy/agents/sample.md",
      "codex/agents/sample.toml",
      "commands/sample.md",
      ".agents/skills/sample/SKILL.md",
      "scripts/package-qoder-plugin.ts",
      "hooks/hooks.json",
      "packages/opencode-v2/agents/sample.md",
    ];
    withTempDir(
      {
        ...Object.fromEntries(scanned.map((rel) => [rel, violation])),
        "docs/guide.md": violation,
      },
      (dir) => {
        const corpus = readRetiredCliStoreCorpus(dir);
        expect(corpus.readFailures).toEqual([]);
        expect(corpus.files.map((file) => file.rel).sort()).toEqual([...scanned].sort());
        const result = checkRetiredCliStoreInstructions(corpus);
        expect(result.filesScanned).toBe(scanned.length);
        const joined = result.failures.join("\n");
        for (const rel of scanned) expect(joined).toContain(rel);
      },
    );
  });

  test("shipped active surfaces have no retired CLI/store instructions", () => {
    const corpus = readRetiredCliStoreCorpus(REPO_ROOT);
    expect(corpus.readFailures).toEqual([]);
    const result = checkRetiredCliStoreInstructions(corpus);
    expect(result.filesScanned).toBeGreaterThan(0);
    expect(result.failures).toEqual([]);
  });
});

describe("Guard 24 role preset parity", () => {
  const CAPABILITY_JSON = "skills/mstar-roles/references/capability-declarations.json";
  const ROLES_SKILL = "skills/mstar-roles/SKILL.md";
  const ROLE_REF = "skills/mstar-roles/references/code-reviewer.md";
  const REQUEST_KINDS = "skills/drt/references/closure-and-request-kinds.md";
  const MENU = ["mstar-conventions", "mstar-prose"];

  const declarations = {
    schemaVersion: 1,
    presets: {
      direct: "every identity-owned target plus triggered task-selected targets",
      none: "mandatory identity and triggered role-owned methods",
      standard: "lead/PM engine use only",
    },
    presetRules: {
      direct: { leadOnly: false, excludes: [], standardTag: "implicit", roleOwnedOnly: false },
      none: { leadOnly: false, excludes: [], standardTag: "excluded", roleOwnedOnly: true },
      standard: { leadOnly: true, excludes: [], standardTag: "implicit", roleOwnedOnly: false },
    },
    roleOwnedPrefix: "references/",
    triggerImplications: {},
    directExclusions: [],
    coordinatorSeat: "pm",
    layer0Identities: ["orche", "mgr", "pm", "drt"],
    sharedFamilies: [],
    devTrackParams: [],
    presetIndependent: [],
    triggers: { standard: "the standard preset", prose: "prose review" },
    requestKinds: { "sample-kind": { roleId: "code-reviewer", triggers: ["sample-trigger"] } },
    declarations: [
      { role_id: "code-reviewer", load_class: "identity-owned", target: "references/code-reviewer.md", delegation: "forbidden" },
      { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-conventions", trigger: "standard", delegation: "forbidden" },
      { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-prose", trigger: "prose", delegation: "forbidden" },
      { role_id: "code-reviewer", load_class: "escalation-only", target: "pm", delegation: "forbidden" },
    ],
  };

  const rolesSkillDoc = (menu: string[]): string =>
    [
      "# mstar-roles",
      "",
      "## Role Reference Mapping",
      "",
      "| Agent id | Reference file | Parameterized slots |",
      "| --- | --- | --- |",
      "| `code-reviewer` | `references/code-reviewer.md` | — |",
      "",
      "### Role → skill presets (PM-activated)",
      "",
      "| Role | Preset menu |",
      "| --- | --- |",
      `| \`code-reviewer\` | ${menu.map((skill) => `\`${skill}\``).join(", ")} |`,
      "",
    ].join("\n");

  const roleRefDoc = (skills: string[]): string =>
    [
      "# Role Reference: code-reviewer",
      "",
      "## Skill Preset (PM-Activated)",
      "",
      ...skills.map((skill, index) => `${index + 1}. \`${skill}\``),
      "",
    ].join("\n");

  const requestKindsDoc = (kinds: string[]): string =>
    [
      "# drt closure, request kinds and triggers",
      "",
      "## Request kinds",
      "",
      ...kinds.map((kind) => `- \`${kind}\` → \`code-reviewer\` + \`sample-trigger\``),
      "",
    ].join("\n");

  const fixture = (
    overrides: { menu?: string[]; refSkills?: string[]; kinds?: string[] } = {},
  ): Record<string, string> => ({
    [CAPABILITY_JSON]: JSON.stringify(declarations),
    [ROLES_SKILL]: rolesSkillDoc(overrides.menu ?? MENU),
    [ROLE_REF]: roleRefDoc(overrides.refSkills ?? MENU),
    [REQUEST_KINDS]: requestKindsDoc(overrides.kinds ?? ["sample-kind"]),
  });

  const failuresFor = (overrides: Parameters<typeof fixture>[0] = {}) =>
    withTempDir(fixture(overrides), (dir) => checkRolePresetParity(dir).failures);

  test("accepts a fixture whose preset docs match capability-declarations.json", () => {
    expect(failuresFor()).toEqual([]);
  });

  test("fails when the mstar-roles/SKILL.md preset row misses or adds a skill", () => {
    const missing = failuresFor({ menu: ["mstar-conventions"] });
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.join("\n")).toContain(ROLES_SKILL);
    expect(missing.join("\n")).toContain("mstar-prose");

    const extra = failuresFor({ menu: ["mstar-conventions", "mstar-prose", "mstar-ghost"] });
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.join("\n")).toContain(ROLES_SKILL);
    expect(extra.join("\n")).toContain("mstar-ghost");
  });

  test("fails when a role reference Skill Preset section misses or adds a skill", () => {
    const missing = failuresFor({ refSkills: ["mstar-conventions"] });
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.join("\n")).toContain(ROLE_REF);
    expect(missing.join("\n")).toContain("mstar-prose");

    const extra = failuresFor({ refSkills: ["mstar-conventions", "mstar-prose", "mstar-ghost"] });
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.join("\n")).toContain(ROLE_REF);
    expect(extra.join("\n")).toContain("mstar-ghost");
  });

  test("fails when closure-and-request-kinds.md misses or adds a request kind", () => {
    const missing = failuresFor({ kinds: [] });
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.join("\n")).toContain(REQUEST_KINDS);
    expect(missing.join("\n")).toContain("sample-kind");

    const extra = failuresFor({ kinds: ["sample-kind", "ghost-kind"] });
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.join("\n")).toContain(REQUEST_KINDS);
    expect(extra.join("\n")).toContain("ghost-kind");
  });

  test("fails when a request kind trigger differs", () => {
    const files = fixture();
    files[CAPABILITY_JSON] = JSON.stringify({
      ...declarations,
      requestKinds: { "sample-kind": { roleId: "code-reviewer", triggers: ["doc-corpus"] } },
    });
    const failures = withTempDir(files, (dir) => checkRolePresetParity(dir).failures);
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain("sample-trigger");
    expect(failures.join("\n")).toContain("doc-corpus");
  });

  test("fails when a task-selected role lacks an identity-owned reference mapping", () => {
    const files = fixture();
    files[CAPABILITY_JSON] = JSON.stringify({
      ...declarations,
      declarations: declarations.declarations.filter(
        (row) => !(row.role_id === "code-reviewer" && row.load_class === "identity-owned"),
      ),
    });
    const failures = withTempDir(files, (dir) => checkRolePresetParity(dir).failures);
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain("code-reviewer");
    expect(failures.join("\n")).toContain("identity-owned");
  });

  test("passes against shipped mstar-roles and drt files", () => {
    const result = checkRolePresetParity(REPO_ROOT);
    expect(result.failures).toEqual([]);
  });

  test("enforces mstar-feedback instead of globally excluding it", () => {
    const files = fixture();
    files[CAPABILITY_JSON] = JSON.stringify({
      ...declarations,
      declarations: [
        ...declarations.declarations,
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-feedback", trigger: "feedback-export", delegation: "forbidden" },
      ],
    });
    const missing = withTempDir(files, (dir) => checkRolePresetParity(dir).failures);
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.join("\n")).toContain("mstar-feedback");

    const docsOnly = fixture({ menu: [...MENU, "mstar-feedback"], refSkills: [...MENU, "mstar-feedback"] });
    const unexpected = withTempDir(docsOnly, (dir) => checkRolePresetParity(dir).failures);
    expect(unexpected.length).toBeGreaterThan(0);
    expect(unexpected.join("\n")).toContain(ROLES_SKILL);
    expect(unexpected.join("\n")).toContain(ROLE_REF);
    expect(unexpected.join("\n")).toContain("mstar-feedback");

    const aligned = {
      ...files,
      [ROLES_SKILL]: rolesSkillDoc([...MENU, "mstar-feedback"]),
      [ROLE_REF]: roleRefDoc([...MENU, "mstar-feedback"]),
    };
    expect(withTempDir(aligned, (dir) => checkRolePresetParity(dir).failures)).toEqual([]);
  });

  test("strips parenthetical exclusions symmetrically in SKILL.md and role references", () => {
    const files = fixture();
    files[ROLES_SKILL] = files[ROLES_SKILL]!.replace(
      "`mstar-prose` |",
      "`mstar-prose` (not `mstar-ghost`) |",
    );
    files[ROLE_REF] = files[ROLE_REF]!.replace(
      "2. `mstar-prose`",
      "2. `mstar-prose` (not `mstar-ghost`)",
    );
    expect(withTempDir(files, (dir) => checkRolePresetParity(dir).failures)).toEqual([]);
  });

  test("still fails when a required skill is only listed inside a parenthetical exclusion", () => {
    const files = fixture({ refSkills: ["mstar-conventions"] });
    files[ROLE_REF] = files[ROLE_REF]!.replace(
      "1. `mstar-conventions`",
      "1. `mstar-conventions`\n2. (`mstar-prose` without activation)",
    );
    const failures = withTempDir(files, (dir) => checkRolePresetParity(dir).failures);
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain(ROLE_REF);
    expect(failures.join("\n")).toContain("mstar-prose");
  });

  test("fails on a phantom role row in mstar-roles/SKILL.md", () => {
    const files = fixture();
    files[ROLES_SKILL] = files[ROLES_SKILL]!.replace(
      "| `code-reviewer` | `mstar-conventions`",
      "| `ghost-role` | `mstar-conventions` |\n| `code-reviewer` | `mstar-conventions`",
    );
    const failures = withTempDir(files, (dir) => checkRolePresetParity(dir).failures);
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain('role "ghost-role" has no task-selected declarations');
  });

  test("fails on a phantom role reference with a Skill Preset section but no identity-owned declaration", () => {
    const files = fixture();
    files["skills/mstar-roles/references/ghost-role.md"] = roleRefDoc([...MENU]);
    const failures = withTempDir(files, (dir) => checkRolePresetParity(dir).failures);
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain("ghost-role.md");
    expect(failures.join("\n")).toContain("no identity-owned declaration");
  });
});

describe("Guard 1 CLI grammar — shared extractCliGrammar()", () => {
  const grammar: CliGrammar = {
    verbs: new Set(["run archive", "run status", "issue add", "issue link"]),
    flagsByVerb: new Map([
      ["run archive", new Set(["--run", "--reason", "--help"])],
      ["run status", new Set(["--run", "--help"])],
      ["issue add", new Set(["--actor", "--payload", "--file", "--help"])],
      ["issue link", new Set(["--run", "--help"])],
    ]),
  };
  const binNames = ["mstar", "mstar-harness"];
  const check = (text: string, rel = "skills/sample/SKILL.md") =>
    checkCliGrammarCitations([{ rel, text }], { grammar, binNames });

  test("accepts live verbs, alternations, family prefixes, placeholders and installer commands", () => {
    const result = check([
      "Run `mstar run archive --run r1 --reason done`.",
      "Use `mstar run archive|status --run r1`.",
      "Run `mstar issue --help` or `mstar issue <verb> --help`.",
      "Run `mstar-harness init --target codex`.",
      "```bash",
      "mstar issue add --actor dev --payload '{}'",
      "```",
      "```sh",
      "if command -v mstar >/dev/null 2>&1; then mstar issue link --run r1; fi",
      "```",
    ].join("\n"));
    expect(result.failures).toEqual([]);
    expect(result.citationsChecked).toBeGreaterThanOrEqual(5);
  });

  test("rejects unsupported flags and retired or unknown verbs", () => {
    const badFlag = check("Run `mstar issue add --run r1`.");
    expect(badFlag.failures).toEqual([
      'skills/sample/SKILL.md:1 citation references unsupported option --run for "mstar issue add"',
    ]);
    const retired = check("Run `mstar plan prepare`.");
    expect(retired.failures).toEqual([
      'skills/sample/SKILL.md:1 citation references unknown or retired CLI command "mstar plan prepare"',
    ]);
  });

  test("checks shell-fence commands behind shell control prefixes", () => {
    const result = check([
      "```bash",
      "if command -v mstar >/dev/null 2>&1; then mstar issue add --bogus; fi",
      "```",
    ].join("\n"));
    expect(result.failures).toEqual([
      'skills/sample/SKILL.md:2 citation references unsupported option --bogus for "mstar issue add"',
    ]);
  });

  test("allows family-only references while rejecting trailing tokens after family prefixes", () => {
    const executable: CliGrammar = {
      verbs: new Set(["run archive"]),
      flagsByVerb: new Map([["run archive", new Set(["--help"])]]),
    };
    expect(checkCliGrammarCitations([{ rel: "skills/sample/SKILL.md", text: "Run `mstar run archive r1`." }], { grammar: executable, binNames })).toMatchObject({ failures: [] });
    const family: CliGrammar = {
      verbs: new Set(["store collaboration restore"]),
      flagsByVerb: new Map([["store collaboration restore", new Set(["--help"])]]),
    };
    expect(checkCliGrammarCitations([{ rel: "skills/sample/SKILL.md", text: "Run `mstar store collaboration`." }], { grammar: family, binNames })).toMatchObject({ failures: [] });
    expect(checkCliGrammarCitations([{ rel: "skills/sample/SKILL.md", text: "Run `mstar store collaboration typo`." }], { grammar: family, binNames })).toMatchObject({
      failures: ['skills/sample/SKILL.md:1 citation references unknown or retired CLI command "mstar store collaboration typo"'],
    });
    const storeGrammar: CliGrammar = {
      verbs: new Set(["store upgrade"]),
      flagsByVerb: new Map([["store upgrade", new Set(["--help"])]]),
    };
    expect(checkCliGrammarCitations([{ rel: "skills/sample/SKILL.md", text: "Run `mstar store init`." }], { grammar: storeGrammar, binNames })).toMatchObject({
      failures: ['skills/sample/SKILL.md:1 citation references unknown or retired CLI command "mstar store init"'],
    });

    const liveGrammar = extractCliGrammar();
    const liveCheck = (text: string) =>
      checkCliGrammarCitations([{ rel: "skills/sample/SKILL.md", text }], { grammar: liveGrammar, binNames });
    expect(liveCheck("Run `mstar run archive r1`.").failures).toEqual([]);
    expect(liveCheck("Run `mstar store collaboration typo`.").failures).toEqual([
      'skills/sample/SKILL.md:1 citation references unknown or retired CLI command "mstar store collaboration typo"',
    ]);
    expect(liveCheck("Run `mstar issue add --bogus`.").failures).toEqual([
      'skills/sample/SKILL.md:1 citation references unsupported option --bogus for "mstar issue add"',
    ]);
  });

  test("reads all Guard 1 corpus roots including hooks JSON and codex TOML", () => {
    const violationFlag = "mstar issue add --bogus";
    withTempDir(
      {
        "skills/sample/SKILL.md": `Run \`${violationFlag}\`.\n`,
        "rules/sample.mdc": "Run `mstar run status --run r1`.\n",
        "agents/sample.md": "Use `mstar run status --run r1`.\n",
        "codex/agents/sample.toml": `args = "${violationFlag}"\n`,
        "packages/opencode-v2/agents/orchestrator.md": "Use `mstar run archive --run r1 --reason done`.\n",
        "hooks/hooks.json": JSON.stringify({ command: violationFlag }),
        "docs/ignored.md": `Run \`${violationFlag}\`.\n`,
      },
      (dir) => {
        const corpus = readCliGrammarCorpus(dir);
        expect(corpus.failures).toEqual([]);
        expect(corpus.files.map((file) => file.rel).sort()).toEqual([
          "agents/sample.md",
          "codex/agents/sample.toml",
          "hooks/hooks.json",
          "packages/opencode-v2/agents/orchestrator.md",
          "rules/sample.mdc",
          "skills/sample/SKILL.md",
        ]);
        const result = checkCliGrammarCitations(corpus.files, { grammar, binNames });
        expect(result.failures).toHaveLength(3);
        const joined = result.failures.join("\n");
        expect(joined).toContain("skills/sample/SKILL.md");
        expect(joined).toContain("codex/agents/sample.toml");
        expect(joined).toContain("hooks/hooks.json");
        expect(joined).not.toContain("docs/ignored.md");
      },
    );
  });

  test("the shipped Guard 1 corpus passes the live grammar", () => {
    const corpus = readCliGrammarCorpus(REPO_ROOT);
    expect(corpus.failures).toEqual([]);
    const result = checkCliGrammarCitations(corpus.files, { grammar: extractCliGrammar(), binNames });
    expect(result.filesScanned).toBeGreaterThan(200);
    expect(result.citationsChecked).toBeGreaterThan(900);
    expect(result.failures).toEqual([]);
  });
});

describe("Guard 25 SEAT_ACTIONS parity", () => {
  const docs = (overrides: Record<string, string> = {}): Record<string, string> => ({
    [SEAT_ACTIONS_DOCS[0]]: "`mstar verify resolve-memo`, `mstar verify unlock-tests`, `mstar run archive`, `mstar view decide`\n",
    [SEAT_ACTIONS_DOCS[1]]: "`verify resolve-memo`/`unlock-tests`, `run archive`, `view decide`\n",
    [SEAT_ACTIONS_DOCS[2]]: "`verify.resolve-memo`, `verify.unlock-tests`, `run.archive`, `view.decide`\n",
    ...overrides,
  });
  const source = [
    "const SEAT_ACTIONS: Readonly<Record<string, readonly string[]>> = {",
    '  verify: ["resolve-memo", "unlock-tests"],',
    '  run: ["archive"],',
    '  view: ["decide"],',
    "};",
    "",
  ].join("\n");

  test("reads every SEAT_ACTIONS entry from coordinator-seat.ts", () => {
    withTempDir({ [SEAT_ACTIONS_SOURCE]: source }, (dir) => {
      const parsed = readSeatActions(dir);
      expect(parsed.failures).toEqual([]);
      expect(parsed.entries).toEqual([
        { family: "verify", action: "resolve-memo" },
        { family: "verify", action: "unlock-tests" },
        { family: "run", action: "archive" },
        { family: "view", action: "decide" },
      ]);
    });
  });

  test("accepts docs that name every action and fails any doc that drops one", () => {
    const aligned = withTempDir({ [SEAT_ACTIONS_SOURCE]: source, ...docs() }, (dir) => checkSeatActionsParity(dir));
    expect(aligned.failures).toEqual([]);
    expect(aligned.actionsChecked).toBe(4);

    const omitted = withTempDir(
      { [SEAT_ACTIONS_SOURCE]: source, ...docs({ [SEAT_ACTIONS_DOCS[0]]: "`mstar verify resolve-memo`, `mstar verify unlock-tests`, `mstar run archive`\n" }) },
      (dir) => checkSeatActionsParity(dir),
    );
    expect(omitted.failures).toEqual([
      'Seat actions parity: docs/commands.md missing coordinator-seat action "view.decide"',
    ]);
  });

  test("fails closed when the SEAT_ACTIONS table is missing or empty", () => {
    const missing = withTempDir({ [SEAT_ACTIONS_SOURCE]: "export const x = 1;\n", ...docs() }, (dir) => checkSeatActionsParity(dir));
    expect(missing.failures.join("\n")).toContain("has no SEAT_ACTIONS table");
    const empty = withTempDir({ [SEAT_ACTIONS_SOURCE]: "const SEAT_ACTIONS: Record<string, string[]> = {};\n", ...docs() }, (dir) =>
      checkSeatActionsParity(dir),
    );
    expect(empty.failures.join("\n")).toContain("has no entries");
  });

  test("the shipped coordinator-seat and docs stay in parity", () => {
    const result = checkSeatActionsParity(REPO_ROOT);
    expect(result.failures).toEqual([]);
    expect(result.actionsChecked).toBeGreaterThan(0);
  });
});
