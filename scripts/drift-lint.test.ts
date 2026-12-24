/**
 * scripts/drift-lint.ts — guard semantics. Pins the committed guard behavior that previously had zero
 * automated coverage:
 * - checkBilingualPairing (guard 2 pairing logic) — all four change sets.
 * - evaluateBilingualGuard — the CI fail-loudly contract (GITHUB_ACTIONS
 * env injection): a null range fails in CI, skips locally; an empty range
 * (direct-to-main push) skips by design; a non-empty range runs the check.
 * - extractCategoryRowTokens (guard 1) — the `<category>` row in the CLI
 * skill's reference yields exactly AUDIT_CATEGORIES; fabricated tokens are
 * kept for the membership check; `Category` / `<category>` placeholders are
 * filtered.
 * - citesKnowledgeConventions (W-2) — the exemption is anchored to the
 * cited token itself (the citation path starts with `conventions/`);
 * proximity alone no longer exempts unrelated citations.
 * - checkFiveQuestionCorpus (guard 5) — five-question runtime smoke over
 * the shipped `mstar-*` corpus: the real corpus passes runtime-mode
 * lint; deleting an alias-covered heading (mstar-audit `## Output
 * format`) or a Step-3 aligned heading (mstar-sdd `## Progress ledger`)
 * fails; non-corpus files are ignored (load-bearing per plan Step 7).
 * Classifier wiring: the
 * runtime corpus is selected by the shared Engine classifier and agrees
 * row for row with the canonical fixture table consumed by the Engine,
 * CLI and dsh suites. Task 3 red probes (isolated injection): an
 * intentionally mismatched classification (core hub body under a
 * runtime identity) fails the corpus, and removing a real load-order
 * heading fails it — each restored to green through the same seam.
 * - checkRolesCorpus (guard 4) — roles/load-order corpus smoke: the real
 * corpus (every SKILL.md) passes load-order lint + role mapping (19 skills,
 * 0 mapping violations); deleting a Load Order section
 * (roles.loadorder.section.missing) or losing the core mention
 * (roles.loadorder.core.missing) fails; a roles dir missing mapped
 * reference files fails (roles.mapping.reference.missing); non-corpus
 * files are ignored (load-bearing per plan Step 3).
 * - readDeclaredBins (F-S2) — Guard 1's manifest read is guard-or-clear:
 * missing / corrupt / bin-less manifests each return one explicit
 * failure row (never a silent skip that would flood every citation).
 * - Guard 12 (`scripts/adr-check.ts`) footer fragment — a real walk of a temp
 * ADR tree yields the exact `Guard 12 ADR format N records, M failures` line;
 * the per-code semantics are pinned in `scripts/adr-check.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { AUDIT_CATEGORIES } from "../packages/engine/src/domains/review-qc/index.ts";
import { VERIFICATION_CADENCES, VERIFICATION_VERDICTS } from "../packages/engine/src/domains/workflow/verification.ts";
import { CANONICAL_ROLE_IDS, DISPATCH_MATRIX } from "../packages/engine/src/kernel/contracts.ts";
import { checkAdrTree, summarizeAdrCheck } from "./adr-check.ts";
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
} from "./drift-lint.ts";

/** The retired `(when available)` marker, derived from the live one so this
 * file carries no copy of it: both guards must ignore that form (the rename
 * pinned by the marker cases below). */
const RETIRED_CALLOUT_MARKER = ENGINE_CHECK_MARKER.replace(" check:", " check (when available):");

describe("checkBilingualPairing — README pairing logic (guard 2)", () => {
  test("both READMEs changed passes", () => {
    expect(checkBilingualPairing(["README.md", "README_CN.md", "docs/commands.md"])).toEqual([]);
  });

  test("neither README changed passes", () => {
    expect(checkBilingualPairing(["docs/commands.md", "scripts/drift-lint.ts"])).toEqual([]);
  });

  test("empty change list passes", () => {
    expect(checkBilingualPairing([])).toEqual([]);
  });

  test("only README.md changed fails naming the missing CN file", () => {
    const failures = checkBilingualPairing(["README.md"]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("README.md changed but README_CN.md did not");
  });

  test("only README_CN.md changed fails naming the missing EN file", () => {
    const failures = checkBilingualPairing(["README_CN.md"]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("README_CN.md changed but README.md did not");
  });
});

describe("checkBilingualContentParity — README changed-set mirroring (S-f)", () => {
  test("matching added/deleted counts on both READMEs passes", () => {
    expect(
      checkBilingualContentParity([
        { file: "README.md", added: 9, deleted: 5 },
        { file: "README_CN.md", added: 9, deleted: 5 },
        { file: "scripts/drift-lint.ts", added: 40, deleted: 10 },
      ]),
    ).toEqual([]);
  });

  test("mismatched added counts fail naming both numbers", () => {
    const failures = checkBilingualContentParity([
      { file: "README.md", added: 9, deleted: 5 },
      { file: "README_CN.md", added: 2, deleted: 5 },
    ]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("README.md +9/-5 vs README_CN.md +2/-5");
  });

  test("mismatched deleted counts fail naming both numbers", () => {
    const failures = checkBilingualContentParity([
      { file: "README.md", added: 9, deleted: 5 },
      { file: "README_CN.md", added: 9, deleted: 1 },
    ]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("README.md +9/-5 vs README_CN.md +9/-1");
  });

  test("either README absent from the change set passes (presence guard owns that case)", () => {
    expect(
      checkBilingualContentParity([{ file: "README.md", added: 9, deleted: 5 }]),
    ).toEqual([]);
    expect(
      checkBilingualContentParity([
        { file: "README.md", added: 0, deleted: 0 },
        { file: "README_CN.md", added: 0, deleted: 0 },
      ]),
    ).toEqual([]);
  });

  test("empty change set passes", () => {
    expect(checkBilingualContentParity([])).toEqual([]);
  });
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

  test("fabricated token is kept for the membership check (extraction is faithful)", () => {
    const row = "| `<category>` | recon then focus: `bug`, `deps` | all nine |";
    expect(extractCategoryRowTokens(row)).toEqual(["bug", "deps"]);
  });

  test("plan-field `Category` reference and `<category>` placeholder are filtered", () => {
    const row = "| `<category>` | plan `Category` field values: `bug` | all nine |";
    expect(extractCategoryRowTokens(row)).toEqual(["bug"]);
  });
});

describe("checkEngineCallouts — Guard 1 CLI citation binary-prefix check", () => {
  /** Declared bin names from the manifest — the guard's SSOT (a rename in
 * packages/cli/package.json must move this pin with it, mirroring the
 * manifest test from . */
  const declaredBins = () => {
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "packages", "cli", "package.json"), "utf8"),
    ) as { bin?: Record<string, string> };
    return Object.keys(manifest.bin ?? {});
  };

 /** One Engine-check callout blockquote with `body` as its content —
 * the collapsed one-line form the runtime skills now carry. */
  const callout = (body: string) =>
    `> ${ENGINE_CHECK_MARKER} ${body}`;

 /** see scripts/drift-lint.ts (EngineExportIndex) — the entries a case does not name export nothing. */
  const subpathIndex = (bySubpath: Record<string, string[]>) => ({
    union: new Set(Object.values(bySubpath).flat()),
    forSubpath: (subpath: string) => new Set(bySubpath[subpath] ?? []),
  }) as const;

  test("both declared bin names pass — `mstar …` and `mstar-harness …` citations (load-bearing)", () => {
    const binNames = declaredBins();
    expect(binNames).toEqual(expect.arrayContaining(["mstar", "mstar-harness"]));
    const { calloutsChecked, cliCitationsChecked, failures } = checkEngineCallouts(
      [
        { rel: "skills/mstar-foo/SKILL.md", text: callout("run `mstar status validate <path>`") },
        { rel: "skills/mstar-foo/SKILL.md", text: callout("run `mstar-harness dispatch validate <file>`") },
      ],
      {
        cliCommands: new Set(["status validate", "dispatch validate"]),
        engineExports: subpathIndex({}),
        binNames,
      },
    );
    expect(calloutsChecked).toBe(2);
    expect(cliCitationsChecked).toBe(2);
    expect(failures).toEqual([]);
  });

  test("undeclared binary prefix fails — `mstarr status validate` (load-bearing)", () => {
    const binNames = declaredBins();
    const { failures } = checkEngineCallouts(
      [{ rel: "skills/mstar-foo/SKILL.md", text: callout("run `mstarr status validate <path>`") }],
      { cliCommands: new Set(["status validate"]), engineExports: subpathIndex({}), binNames },
    );
    expect(failures).toEqual([
      `skills/mstar-foo/SKILL.md:1 citation binary "mstarr" is not a declared CLI bin (${binNames.join(" | ")})`,
    ]);
  });

  test("unknown command path still fails under a declared bin", () => {
    const { failures } = checkEngineCallouts(
      [{ rel: "skills/mstar-foo/SKILL.md", text: callout("run `mstar bogus validate <path>`") }],
      {
        cliCommands: new Set(["status validate"]),
        engineExports: subpathIndex({}),
        binNames: declaredBins(),
      },
    );
    expect(failures).toEqual([
      expect.stringContaining('callout references unknown CLI command "mstar bogus validate"'),
    ]);
  });

  test("prose outside Engine-check callouts is not scanned", () => {
    const { calloutsChecked, failures } = checkEngineCallouts(
      [{ rel: "skills/mstar-foo/SKILL.md", text: "run `mstarr status validate` in prose" }],
      {
        cliCommands: new Set(["status validate"]),
        engineExports: subpathIndex({}),
        binNames: declaredBins(),
      },
    );
    expect(calloutsChecked).toBe(0);
    expect(failures).toEqual([]);
  });

  test("the collapsed marker is what Guard 1 scans (marker pin)", () => {
    const body = "run `mstar status validate <path>`";
    const collapsed = checkEngineCallouts(
      [{ rel: "skills/mstar-foo/SKILL.md", text: callout(body) }],
      { cliCommands: new Set(["status validate"]), engineExports: subpathIndex({}), binNames: declaredBins() },
    );
    expect(collapsed.calloutsChecked).toBe(1);
    expect(collapsed.cliCitationsChecked).toBe(1);

    const legacy = checkEngineCallouts(
      [
        {
          rel: "skills/mstar-foo/SKILL.md",
          text: `> ${RETIRED_CALLOUT_MARKER} ${body}\n> On \`fail\` -> do not proceed.`,
        },
      ],
      { cliCommands: new Set(["status validate"]), engineExports: subpathIndex({}), binNames: declaredBins() },
    );
    expect(legacy.calloutsChecked).toBe(0);
  });

  test("named engine symbols in a collapsed callout are checked like imports", () => {
    const opts = {
      cliCommands: new Set(["status validate"]),
      engineExports: subpathIndex({ kernel: ["assertQcAlignment", "singleReviewSnapshot"] }),
      binNames: declaredBins(),
    };
    const known = checkEngineCallouts(
      [{ rel: "skills/mstar-foo/SKILL.md", text: callout("run `mstar status validate` (engine `assertQcAlignment`, `singleReviewSnapshot`)") }],
      opts,
    );
    expect(known.failures).toEqual([]);

    const unknown = checkEngineCallouts(
      [{ rel: "skills/mstar-foo/SKILL.md", text: callout("run `mstar status validate` (engine `assertQcAlignmnt`)") }],
      opts,
    );
    expect(unknown.failures).toEqual([
      'skills/mstar-foo/SKILL.md:1 callout names unknown engine export "assertQcAlignmnt"',
    ]);
  });
});

describe("engine named imports are validated against the entry they select", () => {
  const index = {
    union: new Set(["validateQcReport", "assertQcAlignment"]),
    forSubpath: (subpath: string) => new Set(subpath === "review-qc" ? ["validateQcReport"] : ["assertQcAlignment"]),
  };

  test("a name the selected subpath does not export fails, even when another subpath exports it", () => {
    expect(unknownEngineImports('import { validateQcReport } from "@mstar-harness/engine/lint";', index)).toEqual([
      { specifier: "@mstar-harness/engine/lint", subpath: "lint", name: "validateQcReport" },
    ]);
    expect(unknownEngineImports('import { validateQcReport } from "@mstar-harness/engine/review-qc";', index)).toEqual([]);
  });

  test("an explicit import from the retired root specifier names nothing — even a name another entry exports", () => {
    // see scripts/drift-lint.ts (EngineExportIndex) — the union serves only the
    // bare-symbol callout form; a real import names a specifier.
    const root = mkdtempSync(join(tmpdir(), "drift-root-import-"));
    try {
      // see scripts/drift-lint.ts (ENGINE_SUBPATH_ENTRIES) — the entry lives at
      // its published source path, so the real index resolves it.
      mkdirSync(join(root, "packages/engine/src/kernel"), { recursive: true });
      writeFileSync(join(root, "packages/engine/src/kernel/index.ts"), "export const validateQcReport = 1;\n");
      const built = buildEngineExportIndex(root);
      expect([...built.union]).toEqual(["validateQcReport"]);
      expect([...built.forSubpath("")]).toEqual([]);
      expect(unknownEngineImports('import { validateQcReport } from "@mstar-harness/engine";', built)).toEqual([
        { specifier: "@mstar-harness/engine", subpath: "", name: "validateQcReport" },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a declaration-level `import type` is validated like a value import", () => {
    expect(unknownEngineImports('import type { validateQcReport } from "@mstar-harness/engine/lint";', index)).toEqual([
      { specifier: "@mstar-harness/engine/lint", subpath: "lint", name: "validateQcReport" },
    ]);
    expect(unknownEngineImports('import type { validateQcReport } from "@mstar-harness/engine/review-qc";', index)).toEqual([]);
  });

  test("the compact `import{…}from\"…\"` form is read, as a value or a type import", () => {
    expect(readEngineNamedImports('import{validateQcReport}from"@mstar-harness/engine/review-qc";')).toEqual([
      { specifier: "@mstar-harness/engine/review-qc", subpath: "review-qc", name: "validateQcReport" },
    ]);
    expect(unknownEngineImports('import type{validateQcReport}from"@mstar-harness/engine/lint";', index)).toEqual([
      { specifier: "@mstar-harness/engine/lint", subpath: "lint", name: "validateQcReport" },
    ]);
  });

  test("a prototype-key subpath is unknown, not a thrown lookup", () => {
    const root = mkdtempSync(join(tmpdir(), "drift-subpath-key-"));
    try {
      mkdirSync(join(root, "packages/engine/src/kernel"), { recursive: true });
      writeFileSync(join(root, "packages/engine/src/kernel/index.ts"), "export const realExport = 1;\n");
      const built = buildEngineExportIndex(root);
      expect([...built.forSubpath("constructor")]).toEqual([]);
      // see scripts/drift-lint.ts (buildEngineExportIndex) — the retired root
      // specifier and an unknown one both answer empty for an import.
      expect([...built.forSubpath("")]).toEqual([]);
      expect(unknownEngineImports('import { whatever } from "@mstar-harness/engine/constructor";', built)).toEqual([
        { specifier: "@mstar-harness/engine/constructor", subpath: "constructor", name: "whatever" },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("type modifiers and aliases resolve to the imported name", () => {
    expect(readEngineNamedImports('import { type validateQcReport, assertQcAlignment as check } from "@mstar-harness/engine/review-qc";')).toEqual([
      { specifier: "@mstar-harness/engine/review-qc", subpath: "review-qc", name: "validateQcReport" },
      { specifier: "@mstar-harness/engine/review-qc", subpath: "review-qc", name: "assertQcAlignment" },
    ]);
  });

  test("a local named export block publishes its names", () => {
    const root = mkdtempSync(join(tmpdir(), "drift-local-export-"));
    try {
      mkdirSync(join(root, "src/application"), { recursive: true });
      writeFileSync(
        join(root, "src/application/dashboard-view.ts"),
        "function refuse(message: string): never { throw new Error(message); }\nfunction requireSafeId(label: string, value: string): string { return value; }\nexport { refuse, requireSafeId };\n",
      );
      writeFileSync(join(root, "src/application/index.ts"), 'export * from "./dashboard-view.js";\n');
      const names = buildEngineExportNames(root, ["src/application/index.ts"]);
      expect(names.has("refuse")).toBe(true);
      expect(names.has("requireSafeId")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ENGINE_SUBPATH_ENTRIES is derived from packages/engine/package.json#exports (including future exports)", () => {
    const repoRoot = join(import.meta.dir, "..");
    const pkg = JSON.parse(readFileSync(join(repoRoot, "packages/engine/package.json"), "utf8")) as {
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

    const dir = mkdtempSync(join(tmpdir(), "drift-engine-exports-manifest-"));
    try {
      mkdirSync(join(dir, "packages/engine"), { recursive: true });
      writeFileSync(
        join(dir, "packages/engine/package.json"),
        JSON.stringify({
          exports: {
            "./alpha": { default: "./dist/domains/alpha/index.js" },
            "./package.json": "./package.json",
          },
        }),
      );
      expect(readEngineSubpathEntries(dir)).toEqual({
        alpha: "packages/engine/src/domains/alpha/index.ts",
      });
      rmSync(join(dir, "packages/engine/package.json"));
      expect(() => readEngineSubpathEntries(dir)).toThrow(/cannot read/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("buildEngineExportNames — export inventory scope", () => {
  test("a named re-export contributes only its named exports; the target's internal helpers stay out", () => {
    const root = mkdtempSync(join(tmpdir(), "drift-engine-exports-"));
    try {
      mkdirSync(join(root, "src/kernel"), { recursive: true });
      // see packages/engine/src — the target declares one real export and one helper.
      writeFileSync(
        join(root, "src/kernel/impl.ts"),
        "export function realExport() {}\nexport function internalHelper() {}\n",
      );
      // see packages/engine/src — a named re-export publishes only `realExport`.
      writeFileSync(join(root, "src/kernel/index.ts"), 'export { realExport } from "./impl.js";\n');

      const names = buildEngineExportNames(root, ["src/kernel/index.ts"]);

      expect([...names].sort()).toEqual(["realExport"]);
      expect(names.has("internalHelper")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("`export *` still recurses, and a selective star re-export keeps only what it names", () => {
    const root = mkdtempSync(join(tmpdir(), "drift-engine-exports-star-"));
    try {
      mkdirSync(join(root, "src/kernel"), { recursive: true });
      writeFileSync(
        join(root, "src/kernel/impl.ts"),
        "export const starred = 1;\nexport const hidden = 2;\n",
      );
      writeFileSync(join(root, "src/kernel/index.ts"), 'export * from "./impl.js";\n');
      expect([...buildEngineExportNames(root, ["src/kernel/index.ts"])].sort()).toEqual(["hidden", "starred"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the shipped engine inventory is non-empty and names real exports only", () => {
    const root = join(import.meta.dir, "..");
    const names = buildEngineExportNames(root);
    expect(names.size).toBeGreaterThan(0);
    expect(names.has("readDeclaredNodeFloor")).toBe(true);
    // see packages/engine/src/kernel — an internal helper is not a re-exported symbol.
    expect(names.has("resolveEngineModule")).toBe(false);
  });
});

describe("canonical CLI command inventory", () => {
  const REPO_ROOT = join(import.meta.dir, "..");

  test("uses definition paths consumed by the adapter and resolves newly split command callouts", () => {
    const { cliCommands, failures } = buildCanonicalCommandInventory(REPO_ROOT);
    expect(failures).toEqual([]);
    for (const path of [
      "status validate",
      "lint",
      "iteration next",
      "review seats",
      "plan done",
      "persist get",
    ]) expect(cliCommands.has(path)).toBe(true);

    for (const path of ["status validate", "lint", "iteration next", "review seats"]) {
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
    "persist get",
    "sdd",
    "sdd workspace",
    "sdd task-brief",
    "sdd review-package",
    "sdd check-context",
    "plan handoff",
  ]);

  test("unknown third-level token under a command with children fails", () => {
    const { failures, cliCitationsChecked } = checkCliCitationsInText(
      "fixture.md",
      "run `mstar sdd evidence totally-fake` here",
      { cliCommands, binNames },
    );
    expect(cliCitationsChecked).toBe(1);
    expect(failures).toEqual([
      expect.stringContaining('unknown CLI command "mstar sdd evidence totally-fake"'),
    ]);
  });

  test("third token after a leaf command is treated as an argument value, not a subcommand", () => {
    const { failures, cliCitationsChecked } = checkCliCitationsInText(
      "fixture.md",
      "run `mstar persist get snapshot` here",
      { cliCommands, binNames },
    );
    expect(cliCitationsChecked).toBe(1);
    expect(failures).toEqual([]);
  });
});


describe("checkUseCliSkillCliCitations — mstar-use-cli skill scan (Task 3)", () => {
  const REPO_ROOT = join(import.meta.dir, "..");
  const inventory = async () => {
    const { cliCommands, failures } = buildCanonicalCommandInventory(REPO_ROOT);
    expect(failures).toEqual([]);
    return cliCommands;
  };
  const binNames = () => {
    const { binNames, failures } = readDeclaredBins(join(REPO_ROOT, "packages/cli/package.json"));
    expect(failures).toEqual([]);
    return binNames;
  };

  test("fabricated command path in the use-cli skill fails", async () => {
    const { failures } = checkUseCliSkillCliCitations(
      [{ rel: "skills/mstar-use-cli/SKILL.md", text: "run `mstar plan totally-fake-verb` here" }],
      { cliCommands: await inventory(), binNames: binNames() },
    );
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain('unknown CLI command "mstar plan totally-fake-verb"');
  });

  test("real mstar-use-cli corpus passes against canonical definitions", async () => {
    const { files, failures } = readUseCliSkillMarkdown(REPO_ROOT);
    expect(failures).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
    const { failures: citeFailures } = checkUseCliSkillCliCitations(files, {
      cliCommands: await inventory(),
      binNames: binNames(),
    });
    expect(citeFailures).toEqual([]);
  });

  test("readUseCliSkillMarkdown scans repoRoot when process cwd differs (D2)", () => {
    const outer = mkdtempSync(join(tmpdir(), "drift-use-cli-cwd-"));
    const prev = process.cwd();
    try {
      process.chdir(outer);
      const { files, failures } = readUseCliSkillMarkdown(REPO_ROOT);
      expect(failures).toEqual([]);
      expect(files.length).toBe(6);
      expect(files.every((f) => f.rel.startsWith("skills/mstar-use-cli/"))).toBe(true);
    } finally {
      process.chdir(prev);
      rmSync(outer, { recursive: true, force: true });
    }
  });

  test("missing use-cli skill dir returns one explicit failure row (D1 guard-or-clear)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-use-cli-missing-"));
    try {
      const { files, failures } = readUseCliSkillMarkdown(dir);
      expect(files).toEqual([]);
      expect(failures.length).toBe(1);
      expect(failures[0]).toContain("skills/mstar-use-cli is missing");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("empty use-cli skill dir returns one explicit failure row (D1 zero-md)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-use-cli-empty-"));
    try {
      mkdirSync(join(dir, "skills", "mstar-use-cli"), { recursive: true });
      const { files, failures } = readUseCliSkillMarkdown(dir);
      expect(files).toEqual([]);
      expect(failures.length).toBe(1);
      expect(failures[0]).toContain("contains no .md files");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("drift-lint executable — use-cli scan wiring (Task 3 fix round)", () => {
  const REPO_ROOT = join(import.meta.dir, "..");
  const SCRIPT = join(REPO_ROOT, "scripts/drift-lint.ts");

  /** Guard 2 environment row when merge-base(origin/main, HEAD) cannot run under GITHUB_ACTIONS. */
  const README_BILINGUAL_ENV_VIOLATION =
    "README bilingual pairing guard: no git range in CI (merge-base failed or origin/main missing) — the drift-lint job must checkout with fetch-depth: 0 so the pairing check can run (PR runs are the enforcement surface)";

  function runDriftLintExecutable(): { status: number; combined: string; violations: string[] } {
    let stdout = "";
    let stderr = "";
    let status = 0;
    try {
      stdout = execFileSync("bun", [SCRIPT], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 60_000,
      });
    } catch (error) {
      const err = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
      status = err.status ?? 1;
      stdout = String(err.stdout ?? "");
      stderr = String(err.stderr ?? "");
    }
    const violations: string[] = [];
    for (const line of stderr.split(/\r?\n/)) {
      const m = line.match(/^\s+✗\s+(.+)$/);
      if (m) violations.push(m[1]);
    }
    return { status, combined: stdout + stderr, violations };
  }

  test("clean repo exits 0 and reports use-cli skill file scan count (D3)", () => {
    // Guard 2 needs merge-base(origin/main, HEAD). The dedicated drift-lint job checks out
    // with fetch-depth: 0; the validate job does not, so CI may surface exactly this
    // environment row while the use-cli scan still runs. That is documented guard behavior
    // (see evaluateBilingualGuard), not a wiring defect — tolerate only this row here.
    const { status, combined, violations } = runDriftLintExecutable();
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
    const outer = mkdtempSync(join(tmpdir(), "drift-use-cli-exec-"));
    try {
      let failed = false;
      try {
        execFileSync("bun", [SCRIPT], { cwd: outer, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
      } catch (error) {
        failed = true;
        const err = error as { status?: number };
        expect(err.status).toBe(1);
      }
      expect(failed).toBe(true);
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  test("temp fixture with fabricated CLI citation fails the executable guard (D3)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-use-cli-fixture-"));
    try {
      for (const rel of [
        "packages/engine/src/kernel/index.ts",
        "packages/engine/src/domains/workflow/index.ts",
        "packages/engine/src/domains/issue/index.ts",
        "packages/engine/src/domains/collaboration/index.ts",
        "packages/engine/src/domains/review-qc/index.ts",
        "packages/engine/src/domains/lint/index.ts",
        "packages/engine/src/application/index.ts",
        "packages/engine/src/application/issue.ts",
        "packages/cli/package.json",
        "packages/cli/src/command-adapter.ts",
        "skills/mstar-use-cli/SKILL.md",
        "skills/mstar-use-cli/references/checks-and-lints.md",
        "README.md",
        "README_CN.md",
      ]) {
        const dest = join(dir, rel);
        mkdirSync(join(dest, ".."), { recursive: true });
        writeFileSync(dest, readFileSync(join(REPO_ROOT, rel), "utf8"));
      }
      writeFileSync(
        join(dir, "skills/mstar-use-cli/SKILL.md"),
        "run `mstar plan totally-fake-verb` here\n",
      );
      const checks = readFileSync(join(REPO_ROOT, AUDIT_CATEGORY_DOC), "utf8");
      writeFileSync(join(dir, AUDIT_CATEGORY_DOC), checks);
      const skillMd = readFileSync(join(REPO_ROOT, "skills/mstar-harness-core/SKILL.md"), "utf8");
      mkdirSync(join(dir, "skills/mstar-harness-core"), { recursive: true });
      writeFileSync(join(dir, "skills/mstar-harness-core/SKILL.md"), skillMd);
      let failed = false;
      try {
        execFileSync("bun", [SCRIPT], { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
      } catch (error) {
        failed = true;
        const err = error as { status?: number; stderr?: string };
        expect(err.status).toBe(1);
        expect(String(err.stderr ?? "")).toMatch(/totally-fake-verb/);
      }
      expect(failed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("temp fixture over a maxChars ceiling reports the Guard 9 over-chars row", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-over-chars-fixture-"));
    try {
      for (const rel of [
        "packages/engine/src/kernel/index.ts",
        "packages/engine/src/domains/workflow/index.ts",
        "packages/engine/src/domains/issue/index.ts",
        "packages/engine/src/domains/collaboration/index.ts",
        "packages/engine/src/domains/review-qc/index.ts",
        "packages/engine/src/domains/lint/index.ts",
        "packages/engine/src/application/index.ts",
        "packages/engine/src/application/issue.ts",
        "packages/cli/package.json",
        "packages/cli/src/command-adapter.ts",
        "skills/mstar-use-cli/SKILL.md",
        "skills/mstar-use-cli/references/checks-and-lints.md",
        "skills/mstar-harness-core/SKILL.md",
        "README.md",
        "README_CN.md",
      ]) {
        const dest = join(dir, rel);
        mkdirSync(join(dest, ".."), { recursive: true });
        writeFileSync(dest, readFileSync(join(REPO_ROOT, rel), "utf8"));
      }
      writeFileSync(join(dir, AUDIT_CATEGORY_DOC), readFileSync(join(REPO_ROOT, AUDIT_CATEGORY_DOC), "utf8"));
      mkdirSync(join(dir, "scripts"), { recursive: true });
      mkdirSync(join(dir, "skills/chars"), { recursive: true });
      writeFileSync(join(dir, "skills/chars/SKILL.md"), "abcdef\n");
      writeFileSync(
        join(dir, "scripts/skill-budgets.manifest.json"),
        `${JSON.stringify([
          { file: "skills/chars/SKILL.md", maxLines: 10, maxChars: 5 },
          { file: "skills/mstar-harness-core/SKILL.md", maxLines: 9999, maxChars: 999999 },
          { file: "skills/mstar-use-cli/SKILL.md", maxLines: 9999, maxChars: 999999 },
          { file: "skills/mstar-use-cli/references/checks-and-lints.md", maxLines: 9999, maxChars: 999999 },
        ])}\n`,
      );
      let failed = false;
      try {
        execFileSync("bun", [SCRIPT], { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
      } catch (error) {
        failed = true;
        const err = error as { status?: number; stderr?: string };
        expect(err.status).toBe(1);
        expect(String(err.stderr ?? "")).toContain("skills/chars/SKILL.md: 7 chars exceeds its 5-char ceiling");
        expect(String(err.stderr ?? "")).toContain("raise maxChars in the same PR");
      }
      expect(failed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("temp fixture over a maxLineChars ceiling reports the Guard 9 over-line-chars row", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-over-line-chars-fixture-"));
    try {
      for (const rel of [
        "packages/engine/src/kernel/index.ts",
        "packages/engine/src/domains/workflow/index.ts",
        "packages/engine/src/domains/issue/index.ts",
        "packages/engine/src/domains/collaboration/index.ts",
        "packages/engine/src/domains/review-qc/index.ts",
        "packages/engine/src/domains/lint/index.ts",
        "packages/engine/src/application/index.ts",
        "packages/engine/src/application/issue.ts",
        "packages/cli/package.json",
        "packages/cli/src/command-adapter.ts",
        "skills/mstar-use-cli/SKILL.md",
        "skills/mstar-use-cli/references/checks-and-lints.md",
        "skills/mstar-harness-core/SKILL.md",
        "README.md",
        "README_CN.md",
      ]) {
        const dest = join(dir, rel);
        mkdirSync(join(dest, ".."), { recursive: true });
        writeFileSync(dest, readFileSync(join(REPO_ROOT, rel), "utf8"));
      }
      writeFileSync(join(dir, AUDIT_CATEGORY_DOC), readFileSync(join(REPO_ROOT, AUDIT_CATEGORY_DOC), "utf8"));
      mkdirSync(join(dir, "scripts"), { recursive: true });
      mkdirSync(join(dir, "skills/monster"), { recursive: true });
      writeFileSync(join(dir, "skills/monster/SKILL.md"), `ok\n${"z".repeat(601)}\n`);
      writeFileSync(
        join(dir, "scripts/skill-budgets.manifest.json"),
        `${JSON.stringify([
          { file: "skills/monster/SKILL.md", maxLines: 10, maxChars: 2000 },
          { file: "skills/mstar-harness-core/SKILL.md", maxLines: 9999, maxChars: 999999, maxLineChars: 9999 },
          { file: "skills/mstar-use-cli/SKILL.md", maxLines: 9999, maxChars: 999999, maxLineChars: 9999 },
          { file: "skills/mstar-use-cli/references/checks-and-lints.md", maxLines: 9999, maxChars: 999999, maxLineChars: 9999 },
        ])}\n`,
      );
      let failed = false;
      try {
        execFileSync("bun", [SCRIPT], { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
      } catch (error) {
        failed = true;
        const err = error as { status?: number; stderr?: string };
        expect(err.status).toBe(1);
        expect(String(err.stderr ?? "")).toContain("skills/monster/SKILL.md:2:");
        expect(String(err.stderr ?? "")).toContain("601 chars exceeds its 600-char line ceiling");
        expect(String(err.stderr ?? "")).toContain("blank-line-separated short paragraphs or list bullets");
      }
      expect(failed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("checkCalloutDuplication — Guard 6 Engine-check callout dedup", () => {
 /** One Engine-check callout blockquote with `body` as its content —
 * the collapsed one-line form the runtime skills now carry. */
  const callout = (body: string) => `> ${ENGINE_CHECK_MARKER} ${body}`;

  test("identical callout bodies in >1 file fail (load-bearing)", () => {
    const body = "run `mstar lease verify --workflow <id>`";
    const { failures } = checkCalloutDuplication([
      { rel: "skills/mstar-a/SKILL.md", text: callout(body) },
      { rel: "skills/mstar-b/SKILL.md", text: callout(body) },
    ]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-a/SKILL.md");
    expect(failures[0]).toContain("skills/mstar-b/SKILL.md");
  });

  test("bilingual variant (`或 import` vs `or import`) of the same callout fails (load-bearing)", () => {
    const zh = "run `mstar lease validate` 或 import `validateExecutionLease` from `@mstar-harness/engine`";
    const en = "run `mstar lease validate` or import `validateExecutionLease` from `@mstar-harness/engine`";
    const { failures } = checkCalloutDuplication([
      { rel: "skills/mstar-a/SKILL.md", text: callout(zh) },
      { rel: "skills/mstar-b/SKILL.md", text: callout(en) },
    ]);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-a/SKILL.md");
    expect(failures[0]).toContain("skills/mstar-b/SKILL.md");
  });

  test("unique callout passes", () => {
    const { failures } = checkCalloutDuplication([
      { rel: "skills/mstar-a/SKILL.md", text: callout("run `mstar lease validate`") },
      { rel: "skills/mstar-b/SKILL.md", text: callout("run `mstar status validate <path>`") },
    ]);
    expect(failures).toEqual([]);
  });

  test("same file may hold multiple distinct callouts", () => {
    const { failures } = checkCalloutDuplication([
      { rel: "skills/mstar-a/SKILL.md", text: `${callout("run `mstar lease validate`")}\n${callout("run `mstar status validate`")}` },
    ]);
    expect(failures).toEqual([]);
  });

  test("non-callout blockquotes and prose are ignored", () => {
    const text = [
      "> A plain blockquote, no Engine-check marker.",
      "run `mstar lease validate` in prose",
      "> " + RETIRED_CALLOUT_MARKER + " run `mstar lease validate`",
    ].join("\n");
    const { failures } = checkCalloutDuplication([
      { rel: "skills/mstar-a/SKILL.md", text },
      { rel: "skills/mstar-b/SKILL.md", text: callout("run `mstar lease validate`") },
    ]);
    expect(failures).toEqual([]);
  });

  test("callouts that differ in substantive tail prose do not collide", () => {
    const { failures } = checkCalloutDuplication([
      { rel: "skills/mstar-a/SKILL.md", text: callout("run `mstar lease verify` to validate the leases above") },
      { rel: "skills/mstar-b/SKILL.md", text: callout("run `mstar lease verify` to validate the other leases") },
    ]);
    expect(failures).toEqual([]);
  });

  test("the collapsed marker is what Guard 6 matches (marker pin)", () => {
    const body = "run `mstar lease validate`";
    expect(
      checkCalloutDuplication([
        { rel: "skills/mstar-a/SKILL.md", text: callout(body) },
        { rel: "skills/mstar-b/SKILL.md", text: callout(body) },
      ]).failures.length,
    ).toBe(1);

    const legacy = `> ${RETIRED_CALLOUT_MARKER} ${body}\n> On \`fail\` -> do not proceed; fix and re-run.`;
    expect(
      checkCalloutDuplication([
        { rel: "skills/mstar-a/SKILL.md", text: legacy },
        { rel: "skills/mstar-b/SKILL.md", text: legacy },
      ]).failures,
    ).toEqual([]);
  });
});

describe("readDeclaredBins — Guard 1 manifest read fail-loud (F-S2)", () => {
  test("missing / corrupt / bin-less manifests each return one explicit failure row, never a silent skip", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-bins-"));
    try {
      expect(readDeclaredBins(join(dir, "missing.json"))).toEqual({
        binNames: [],
        failures: [expect.stringContaining("could not read CLI manifest")],
      });

      writeFileSync(join(dir, "corrupt.json"), "{ not json");
      expect(readDeclaredBins(join(dir, "corrupt.json"))).toEqual({
        binNames: [],
        failures: [expect.stringContaining("is not valid JSON")],
      });

      writeFileSync(join(dir, "empty-bin.json"), JSON.stringify({ name: "x", bin: {} }));
      expect(readDeclaredBins(join(dir, "empty-bin.json"))).toEqual({
        binNames: [],
        failures: [expect.stringContaining("declares no bin names")],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("valid manifest returns the declared bin names with no failures", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-bins-ok-"));
    try {
      const manifest = join(dir, "ok.json");
      writeFileSync(
        manifest,
        JSON.stringify({
          name: "@mstar-harness/cli",
          bin: { "mstar-harness": "dist/mstar-harness.js", mstar: "dist/mstar-harness.js" },
        }),
      );
      expect(readDeclaredBins(manifest)).toEqual({
        binNames: ["mstar-harness", "mstar"],
        failures: [],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("citesKnowledgeConventions — anchored exemption (W-2)", () => {
  const idxOf = (text: string, token: string) => text.indexOf(token);

  test("knowledge `conventions/<file>` citation is exempt", () => {
    const text = "spec: knowledge `conventions/skill-content-porting-discipline.md`";
    expect(citesKnowledgeConventions(text, idxOf(text, "skill-content-porting-discipline.md"))).toBe(true);
  });

  test("plain conventions/<file> (no knowledge prefix) is exempt", () => {
    const text = "spec: conventions/skill-content-porting-discipline.md";
    expect(citesKnowledgeConventions(text, idxOf(text, "skill-content-porting-discipline.md"))).toBe(true);
  });

  test("parenthesized conventions/<file> is exempt", () => {
    const text = "(conventions/skill-content-porting-discipline.md)";
    expect(citesKnowledgeConventions(text, idxOf(text, "skill-content-porting-discipline.md"))).toBe(true);
  });

  test("x-conventions/<file> is NOT exempt (citation path must start with conventions/)", () => {
    const text = "spec: x-conventions/skill-content-porting-discipline.md";
    expect(citesKnowledgeConventions(text, idxOf(text, "skill-content-porting-discipline.md"))).toBe(false);
  });

  test("sub/conventions/<file> is NOT exempt (citation path must start with conventions/)", () => {
    const text = "spec: sub/conventions/skill-content-porting-discipline.md";
    expect(citesKnowledgeConventions(text, idxOf(text, "skill-content-porting-discipline.md"))).toBe(false);
  });

  test("unrelated skills/<file> citation is NOT exempt", () => {
    const text = "spec: skills/mstar-foo.md";
    expect(citesKnowledgeConventions(text, idxOf(text, "mstar-foo.md"))).toBe(false);
  });

  test("nearby unrelated token is no longer swallowed by a prior conventions/ mention", () => {
 // The old 60-char proximity window exempted `missing.md` here because
 // "conventions/" appeared within 60 chars before it; the anchored check
 // exempts only the token immediately preceded by "conventions/".
    const text = "knowledge `conventions/real-doc.md`\n\nspec: typo'd missing.md on an adjacent line";
    expect(citesKnowledgeConventions(text, idxOf(text, "missing.md"))).toBe(false);
  });

  test("token on the next line after conventions/ is NOT exempt (path is broken)", () => {
    const text = "spec: conventions/\nskill-content-porting-discipline.md";
    expect(citesKnowledgeConventions(text, idxOf(text, "skill-content-porting-discipline.md"))).toBe(false);
  });
});

describe("checkFiveQuestionCorpus — Guard 5 five-question runtime smoke", () => {
  const SKILLS_ROOT = join(import.meta.dir, "..", "skills");

  /** The real shipped corpus as the guard sees it: every mstar-* SKILL.md
 * under `skills/`, with the repo-relative `rel` the guard filters on —
 * see scripts/drift-lint.ts Guard 5. */
  const realCorpus = () =>
    readdirSync(SKILLS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("mstar-"))
      .map((entry) => ({
        rel: `skills/${entry.name}/SKILL.md`,
        text: readFileSync(join(SKILLS_ROOT, entry.name, "SKILL.md"), "utf8"),
      }));

  /** Corpus fixture with every heading line matching `pattern` dropped
 * from the entry at `rel` — simulates a Step-3 heading being removed. */
  const dropHeading = (corpus: Array<{ rel: string; text: string }>, rel: string, pattern: RegExp) =>
    corpus.map((entry) =>
      entry.rel === rel
        ? { ...entry, text: entry.text.split(/\r?\n/).filter((line) => !pattern.test(line)).join("\n") }
        : entry,
    );

  test("real corpus passes runtime-mode five-question lint (count derived from readdir)", () => {
    const { checked, failures } = checkFiveQuestionCorpus(realCorpus());
 // 20 mstar-* skill dirs minus the two exempt (mstar-harness-core,
 // mstar-skill-authoring) — count derived from readdir so adding a
 // properly-aligned skill never forces a multi-site pin update; a new
 // unaligned skill still fails this test via the failures array.
    const mstarSkillCount = readdirSync(SKILLS_ROOT, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && entry.name.startsWith("mstar-"),
    ).length;
    expect(checked).toBe(mstarSkillCount - 2);
    expect(failures).toEqual([]);
  });
  test("standalone load-heading exemption retains corpus coverage and the other heading checks", () => {
    const rel = "skills/mstar-coding-behavior/SKILL.md";
    const sample = realCorpus().find((entry) => entry.rel === rel);
    expect(sample).toBeDefined();
    expect(checkFiveQuestionCorpus([sample!])).toEqual({ checked: 1, failures: [] });
    const gapped = dropHeading([sample!], rel, /^#{1,6}\s+Evidence\s*$/);
    const result = checkFiveQuestionCorpus(gapped);
    expect(result.checked).toBe(1);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toContain("five-question.evidence");
  });


  test("removing an alias-covered heading (mstar-audit ## Output format) fails the guard", () => {
    const corpus = realCorpus();
    const audit = corpus.find((entry) => entry.rel === "skills/mstar-audit/SKILL.md");
    expect(audit).toBeDefined();
    expect(audit!.text).toContain("## Output format");
    const gapped = dropHeading(corpus, "skills/mstar-audit/SKILL.md", /^#{1,6}\s+Output format\s*$/);
    const { failures } = checkFiveQuestionCorpus(gapped);
    expect(failures.length).toBeGreaterThan(0);
    expect(
      failures.some(
        (row) => row.includes("skills/mstar-audit/SKILL.md") && row.includes("five-question.evidence"),
      ),
    ).toBe(true);
  });

  test("removing a Step-3 aligned heading (mstar-sdd ## Progress ledger) fails the guard", () => {
    const corpus = realCorpus();
    const sdd = corpus.find((entry) => entry.rel === "skills/mstar-sdd/SKILL.md");
    expect(sdd).toBeDefined();
    expect(sdd!.text).toContain("## Progress ledger");
    const gapped = dropHeading(corpus, "skills/mstar-sdd/SKILL.md", /^#{1,6}\s+Progress ledger/);
    const { failures } = checkFiveQuestionCorpus(gapped);
    expect(failures.length).toBeGreaterThan(0);
    expect(
      failures.some(
        (row) => row.includes("skills/mstar-sdd/SKILL.md") && row.includes("five-question.evidence"),
      ),
    ).toBe(true);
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
 // The same canonical rows the Engine, CLI and dsh suites consume —
 // Guard5's corpus selection must agree row for row (cross-consumer
 // decision parity).
    type FixtureRow = {
      id: string;
      skillId: string | null;
      doc: string;
      expectedKind: "core" | "runtime" | "authoring";
      expectedFiveQuestionCodes: string[] | null;
    };
    const fixtures = JSON.parse(
      readFileSync(
        join(import.meta.dir, "..", "packages", "engine", "test", "fixtures", "skill-lint-profiles.json"),
        "utf8",
      ),
    ) as { schemaVersion: number; rows: FixtureRow[] };
    const codeOf = (failureRow: string) =>
      failureRow.match(/ five-question runtime smoke ([\w.-]+) - /)?.[1] ?? "";

 // Runtime rows: guard checks them and reports exactly the expected codes.
    for (const row of fixtures.rows.filter((r) => r.expectedKind === "runtime")) {
      const single = checkFiveQuestionCorpus([
        { rel: `skills/${row.skillId}/SKILL.md`, text: row.doc },
      ]);
      expect(single.checked).toBe(1);
      expect(single.failures.map(codeOf)).toEqual(row.expectedFiveQuestionCodes ?? []);
    }

 // Non-runtime rows (core exemption + standard-bearing authoring + strict
 // defaults) never enter the runtime corpus, regardless of their bodies —
 // the fence/alias bodies that would fail authoring produce no guard rows.
    for (const row of fixtures.rows.filter((r) => r.expectedKind !== "runtime")) {
      const single = checkFiveQuestionCorpus([
        { rel: `skills/${row.skillId ?? "unparented-skill"}/SKILL.md`, text: row.doc },
      ]);
      expect(single).toEqual({ checked: 0, failures: [] });
    }

 // Aggregate over the full table: checked = runtime rows only; the only
 // expected failure is the fence-only workflow gap on the shared fixture
 // identity (load-bearing: the corpus decision is the fixture decision).
    const all = checkFiveQuestionCorpus(
      fixtures.rows.map((row) => ({
        rel: `skills/${row.skillId ?? "unparented-skill"}/SKILL.md`,
        text: row.doc,
      })),
    );
    expect(all.checked).toBe(fixtures.rows.filter((r) => r.expectedKind === "runtime").length);
    expect(all.failures).toHaveLength(1);
    expect(all.failures[0]).toContain("skills/mstar-topic-fixture/SKILL.md");
    expect(codeOf(all.failures[0])).toBe("skill-authoring.five-question.workflow");
  });

  test("red probe: intentionally mismatched classification fails the corpus; restore passes", () => {
 // Inject the core hub body under mstar-audit's runtime identity: the
 // classifier still selects runtime for the rel basename, but the
 // injected content does not answer the runtime corpus contract — the
 // guard must go RED (spec A4 / AC5: the drift guard rejects an
 // intentionally mismatched classification). Isolated test injection
 // only — no shipped file and no production rule is touched.
    const corpus = realCorpus();
    const core = corpus.find((e) => e.rel === "skills/mstar-harness-core/SKILL.md");
    const audit = corpus.find((e) => e.rel === "skills/mstar-audit/SKILL.md");
    expect(core).toBeDefined();
    expect(audit).toBeDefined();
    const mismatched = corpus.map((e) =>
      e.rel === "skills/mstar-audit/SKILL.md" ? { ...e, text: core!.text } : e,
    );
    const red = checkFiveQuestionCorpus(mismatched);
    expect(red.checked).toBe(corpus.length - 2); // runtime corpus selection unchanged
 // The thinned hub body answers none of the five runtime alias rows, so
 // under injection every runtime question is uncovered: load-order,
 // workflow, decision-rules, evidence, references all go red.
    expect(red.failures).toHaveLength(5);
    expect(red.failures.every((row) => row.includes("skills/mstar-audit/SKILL.md"))).toBe(true);
 // Restore the real shipped content through the same seam — green again.
    expect(checkFiveQuestionCorpus(corpus)).toEqual({ checked: corpus.length - 2, failures: [] });
  });

  test("red probe: removing a real heading (mstar-branch-worktree Load order) fails the corpus; restore passes", () => {
 // load-order has no alias row, so the
 // single real `Load order` heading is the only cover — dropping it must
 // flip the guard red for exactly that question. In-memory drop only;
 // the shipped file is never modified.
    const rel = "skills/mstar-branch-worktree/SKILL.md";
    const corpus = realCorpus();
    const sample = corpus.find((e) => e.rel === rel);
    expect(sample).toBeDefined();
    expect(sample!.text).toMatch(/^#{1,6}\s+Load order/m);
    const gapped = dropHeading(corpus, rel, /^#{1,6}\s+Load order\b.*$/);
    const red = checkFiveQuestionCorpus(gapped);
    expect(red.checked).toBe(corpus.length - 2);
    expect(red.failures).toHaveLength(1);
    expect(red.failures[0]).toContain(rel);
    expect(red.failures[0]).toContain("five-question.load-order");
 // Restore: the untouched corpus is green through the same seam.
    expect(checkFiveQuestionCorpus(corpus).failures).toEqual([]);
  });
});

describe("checkRolesCorpus — Guard 4 roles/load-order corpus", () => {
  const SKILLS_ROOT = join(import.meta.dir, "..", "skills");
  const ROLES_DIR = join(SKILLS_ROOT, "mstar-roles");

  // see scripts/drift-lint.ts (checkRolesCorpus) — the real shipped corpus is every sibling SKILL.md, with the repo-relative `rel` the guard filters on.
  const realCorpus = () =>
    readdirSync(SKILLS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("mstar-"))
      .map((entry) => ({
        rel: `skills/${entry.name}/SKILL.md`,
        text: readFileSync(join(SKILLS_ROOT, entry.name, "SKILL.md"), "utf8"),
      }));

 /** Same heading contract as engine lintLoadOrder. */
  const LOAD_ORDER_HEADING = /^#{1,6}\s+[^\r\n]*\b(?:load[\s-]*order|first\s+action)\b[^\r\n]*$/i;

  /** Replace the first Load Order / First action section of the entry at
 * `rel` with `replacement` lines (empty array deletes the section) —
 * simulates a skill losing its load-order declaration. */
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
      realCorpus(),
      ROLES_DIR,
    );
 // Count derived from readdir: mstar-* skill dirs minus mstar-harness-core
 // (exempt inside the engine's lintLoadOrder) — a new mstar-* skill must
 // declare its load order or fail the guard loudly (no multi-site pin to
 // sync when a properly-declared skill is added).
    const mstarSkillCount = readdirSync(SKILLS_ROOT, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && entry.name.startsWith("mstar-"),
    ).length;
    expect(skillsChecked).toBe(mstarSkillCount - 1);
    expect(loadOrderViolations).toBe(0);
    expect(mappingViolations).toBe(0);
    expect(capabilityViolations).toBe(0);
    expect(failures).toEqual([]);
  });

  test("deleting a Load Order section (mstar-roles) fails the guard (roles.loadorder.section.missing)", () => {
    const corpus = realCorpus();
    const roles = corpus.find((entry) => entry.rel === "skills/mstar-roles/SKILL.md");
    expect(roles).toBeDefined();
    expect(roles!.text).toContain("## Load Order");
    const gapped = replaceLoadOrderSection(corpus, "skills/mstar-roles/SKILL.md", []);
    const { failures } = checkRolesCorpus(gapped, ROLES_DIR);
    expect(failures.length).toBeGreaterThan(0);
    expect(
      failures.some(
        (row) => row.includes("roles: load-order roles.loadorder.section.missing") && row.includes("mstar-roles"),
      ),
    ).toBe(true);
  });

  test("Load Order section without the core mention fails (roles.loadorder.core.missing)", () => {
    const corpus = realCorpus();
    const roles = corpus.find((entry) => entry.rel === "skills/mstar-roles/SKILL.md");
    expect(roles).toBeDefined();
    const gapped = replaceLoadOrderSection(corpus, "skills/mstar-roles/SKILL.md", [
      "## Load Order (Required)",
      "Read the role reference directly.",
    ]);
    const { failures } = checkRolesCorpus(gapped, ROLES_DIR);
    expect(failures.length).toBeGreaterThan(0);
    expect(
      failures.some(
        (row) => row.includes("roles: load-order roles.loadorder.core.missing") && row.includes("mstar-roles"),
      ),
    ).toBe(true);
  });

  test("mapped reference file missing from the roles dir fails (roles.mapping.reference.missing)", () => {
    const root = mkdtempSync(join(tmpdir(), "drift-roles-"));
    const dir = join(root, "skills", "mstar-roles");
    try {
      mkdirSync(join(dir, "references"), { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), readFileSync(join(ROLES_DIR, "SKILL.md"), "utf8"));
      const { mappingViolations, failures } = checkRolesCorpus(realCorpus(), dir);
      expect(mappingViolations).toBeGreaterThan(0);
      expect(
        failures.some((row) => row.includes("roles: mapping roles.mapping.reference.missing")),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("shipped task-pack corpus violation is reported and an inventory-less fixture is accepted", () => {
    const root = mkdtempSync(join(tmpdir(), "drift-roles-taskpack-"));
    try {
      const skillsRoot = join(root, "skills");
      const rolesDir = join(skillsRoot, "mstar-roles");
      mkdirSync(join(skillsRoot, "mstar-harness-core", "references"), { recursive: true });
      mkdirSync(rolesDir, { recursive: true });
      const inventoryFile = join(skillsRoot, "mstar-harness-core", "references", "entry-inventory.md");
      writeFileSync(
        inventoryFile,
        "# Entry inventory\n\n| Entry | Mode | View | Closure |\n|---|---|---|---|\n| `broken` skill (standalone pack) | `direct · read-only` | `none` | `pack` |\n",
      );
      const broken = checkRolesCorpus([], rolesDir);
      expect(broken.failures.some((row) => row.includes("roles: task-pack taskpack.inventory.stale") && row.includes('"broken skill"'))).toBe(true);
      rmSync(inventoryFile, { force: true });
      const isolated = checkRolesCorpus([], rolesDir);
      expect(isolated.failures.some((row) => row.includes("roles: task-pack "))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("registered non-mstar pack is collected and its load-order violation is reported", () => {
    const root = mkdtempSync(join(tmpdir(), "drift-roles-orche-"));
    try {
      mkdirSync(join(root, "mstar-harness-core", "references"), { recursive: true });
      mkdirSync(join(root, "orche"), { recursive: true });
      mkdirSync(join(root, "mstar-roles"), { recursive: true });
      writeFileSync(
        join(root, "mstar-harness-core", "references", "entry-inventory.md"),
        "# Entry inventory\n\n| Entry | Mode | View | Closure |\n|---|---|---|---|\n| `orche` skill (standalone pack) | `orchestration` | `none` | `pack` |\n",
      );
      const validOrche =
        "---\nname: orche\n---\n# Orche\n\n## Load Order\n\n" +
        "- Standalone task pack: stop and hand off to the lead entry.\n" +
        "- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n";
      writeFileSync(join(root, "orche", "SKILL.md"), validOrche);
      const invalidOrche = validOrche.replace("Standalone task pack: ", "");
      const { skillsChecked, failures } = checkRolesCorpus(
        [{ rel: "skills/orche/SKILL.md", text: invalidOrche }],
        join(root, "mstar-roles"),
      );
      expect(skillsChecked).toBe(1);
      expect(failures.some((row) => row.includes("roles: load-order roles.loadorder.standalone.missing") && row.includes("orche"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
    const root = mkdtempSync(join(tmpdir(), "drift-roles-layer0-"));
    try {
      const rolesDir = join(root, "mstar-roles");
      mkdirSync(join(root, "mstar-harness-core", "references"), { recursive: true });
      mkdirSync(rolesDir, { recursive: true });
      writeFileSync(join(rolesDir, "SKILL.md"), readFileSync(join(ROLES_DIR, "SKILL.md"), "utf8"));
      mkdirSync(join(rolesDir, "references"), { recursive: true });
      for (const entry of readdirSync(join(ROLES_DIR, "references"), { withFileTypes: true })) {
        if (entry.isFile()) {
          writeFileSync(
            join(rolesDir, "references", entry.name),
            readFileSync(join(ROLES_DIR, "references", entry.name), "utf8"),
          );
        }
      }
      const cleanLayer0 = [...LAYER_0_SKILLS].map((name) => ({
        rel: `skills/${name}/SKILL.md`,
        text: `---\nname: ${name}\n---\n# ${name}\n\n## Load Order\n\nLoad own card first.\n`,
      }));
      const clean = checkRolesCorpus(cleanLayer0, rolesDir);
      expect(clean.skillsChecked).toBe(LAYER_0_SKILLS.size);
      expect(clean.loadOrderViolations).toBe(0);

      const claimed = cleanLayer0.map((entry) =>
        entry.rel === "skills/pm/SKILL.md"
          ? {
              ...entry,
              text: "---\nname: pm\n---\n# pm\n\n## Load Order\n\n- Standalone task pack: `skill=pm`\n",
            }
          : entry,
      );
      const flagged = checkRolesCorpus(claimed, rolesDir);
      expect(
        flagged.failures.some(
          (row) => row.includes("roles.loadorder.standalone.unregistered") && row.includes('"pm"'),
        ),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("unreadable SKILL.md becomes an explicit roles: read row, not a crash (guard-or-clear-error)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-roles-read-"));
    try {
 // A directory named SKILL.md makes readFileSync throw EISDIR
 // deterministically (same trick as the CLI best-effort test) — the
 // guard must surface a clear row and keep scanning, never raw-stack.
      mkdirSync(join(dir, "mstar-foo", "SKILL.md"), { recursive: true });
      const { entries, readFailures } = readRolesCorpus([join(dir, "mstar-foo", "SKILL.md")], dir);
      expect(entries).toEqual([]);
      expect(readFailures.length).toBe(1);
      expect(readFailures[0]).toContain("roles: read mstar-foo/SKILL.md");
      expect(readFailures[0]).toContain("EISDIR");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("checkProvenanceScan — Guard 7 repo text-face provenance scan", () => {
  /** Synthetic dated-slug token mirroring the real leak shape (a dated
   * plan id cited in a comment / doc prose). Synthetic on purpose —
   * fixtures must never carry real provenance. */
  const SAMPLE_ID = "20991216-provenance-guard-sample";
  /** Root ignores directory permission bits, so a chmod-0o000 probe cannot
   * make readdir fail there — skip instead of flaking on such systems. */
  const CHMOD_PROBE_UNRELIABLE = typeof process.getuid === "function" && process.getuid() === 0;

  test("red probe: real-shaped leak on a temp tree fails the guard (ts comment + md prose)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-prov-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(
        join(dir, "src", "sample.ts"),
        ["export const ok = 1;", `// ported from plan ${SAMPLE_ID} Task 2`].join("\n"),
      );
      writeFileSync(join(dir, "docs", "note.md"), `see plan ${SAMPLE_ID} for details\n`);
      writeFileSync(join(dir, "docs", "clean.md"), "no tokens here\n");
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
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.skipIf(CHMOD_PROBE_UNRELIABLE)(
    "unlistable directory becomes an explicit provenance: read row, not a crash (guard-or-clear-error)",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "drift-prov-dir-"));
      const locked = join(dir, "locked");
      try {
        mkdirSync(locked, { recursive: true });
        writeFileSync(join(dir, "clean.md"), "no tokens here\n");
        chmodSync(locked, 0o000);
        const { entries, readFailures } = collectProvenanceScanFiles(dir, new Set(["clean.md"]));
        expect(readFailures.length).toBe(1);
        expect(readFailures[0]).toContain("provenance: read locked");
        // The readable face is still collected; the CLI guard run turns the
        // surfaced row into a named failure + exit 1 through the normal path.
        expect(entries.map((e) => e.rel)).toEqual(["clean.md"]);
      } finally {
        chmodSync(locked, 0o700);
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  test("ts scan face is comment lines only: the same token in code position is not scanned", () => {
    const text = [
      `const citedFrom = "${SAMPLE_ID}";`,
      `// cited from ${SAMPLE_ID}`,
    ].join("\n");
    const result = checkProvenanceScan([{ rel: "src/sample.ts", text }]);
    expect(result.filesScanned).toBe(1);
    expect(result.citationsFound).toBe(1);
    expect(result.failures[0]).toContain("src/sample.ts:2");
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
    const REPO_ROOT = join(import.meta.dir, "..");
    const { tracked, failures: trackedFailures } = readTrackedFiles(REPO_ROOT);
    expect(trackedFailures).toEqual([]);
    const { entries, readFailures } = collectProvenanceScanFiles(REPO_ROOT, tracked);
    expect(readFailures).toEqual([]);
    expect(entries.length).toBeGreaterThan(0);
    const result = checkProvenanceScan(entries);
    // The scan skips exactly the assembled-changelog entries the collector
    // hands it: file-level exemption lives at scan level, the walk prunes
    // only exemption dirs.
    const assembled = entries.filter((e) => {
      const base = e.rel.split("/").pop();
      return base === "CHANGELOG.md" || base === "CHANGELOG_CN.md";
    }).length;
    expect(result.filesScanned).toBe(entries.length - assembled);
    expect(result.failures.length).toBe(result.citationsFound);
  });

  test("ts trailing comments are scanned: the fragment from the first qualifying // fails at its real line (F-B)", () => {
    const text = [
      "export const ok = 1;",
      `const x = 1; // ported from plan ${SAMPLE_ID}`,
    ].join("\n");
    const result = checkProvenanceScan([{ rel: "src/a.ts", text }]);
    expect(result.filesScanned).toBe(1);
    expect(result.citationsFound).toBe(1);
    expect(result.failures[0]).toContain("src/a.ts:2");
    expect(result.failures[0]).toContain("(plan-id)");
  });

  test("ts trailing-comment rule excludes :// URL sequences (F-B)", () => {
    const text = [
      `const u = "https://example.com/${SAMPLE_ID}";`,
      `const v = "https://example.com/x"; // clean trailing comment`,
    ].join("\n");
    const result = checkProvenanceScan([{ rel: "src/a.ts", text }]);
    expect(result.citationsFound).toBe(0);
    expect(result.failures).toEqual([]);
  });

  test("ts trailing-comment rule catches a no-whitespace `statement;// comment` line (F-E)", () => {
    const text = [`const x = 1;// ported from plan ${SAMPLE_ID}`].join("\n");
    const result = checkProvenanceScan([{ rel: "src/a.ts", text }]);
    expect(result.citationsFound).toBe(1);
    expect(result.failures[0]).toContain("src/a.ts:1");
    expect(result.failures[0]).toContain("(plan-id)");
  });

  test("ts trailing-comment rule masks string literals: a `//` inside a quoted span is not a comment introducer (F-E)", () => {
    const text = [
      `const s = "label // plan ${SAMPLE_ID}";`,
      `const t = 'single // plan ${SAMPLE_ID}';`,
    ].join("\n");
    const result = checkProvenanceScan([{ rel: "src/a.ts", text }]);
    expect(result.citationsFound).toBe(0);
    expect(result.failures).toEqual([]);
  });

  test("ts trailing-comment rule masks template literals: a `//` inside a backtick span is not a comment introducer (F-F)", () => {
    const text = [
      "const a = `see // plan " + SAMPLE_ID + "`;",
      "const b = `https://example.com/" + SAMPLE_ID + "/x`;",
    ].join("\n");
    const result = checkProvenanceScan([{ rel: "src/a.ts", text }]);
    expect(result.filesScanned).toBe(1);
    expect(result.citationsFound).toBe(0);
    expect(result.failures).toEqual([]);
  });

  test("ts introducer face is template-literal aware: a line-start `//` inside a multi-line backtick span is not scanned (F-F)", () => {
    const text = [
      "const s = [",
      "  `",
      `// plan ${SAMPLE_ID}`,
      "  `,",
      "];",
    ].join("\n");
    const result = checkProvenanceScan([{ rel: "src/a.ts", text }]);
    expect(result.filesScanned).toBe(1);
    expect(result.citationsFound).toBe(0);
    expect(result.failures).toEqual([]);
  });

  test("ts first-token comment face unchanged (F-B): block comment and continuation lines still scanned, code without a trailing comment stays blanked", () => {
    const text = [
      `/* header cites ${SAMPLE_ID} */`,
      ` * continued ${SAMPLE_ID}`,
      `const cited = "${SAMPLE_ID}";`,
    ].join("\n");
    const result = checkProvenanceScan([{ rel: "src/a.ts", text }]);
    expect(result.citationsFound).toBe(2);
    expect(result.failures.some((r) => r.startsWith("src/a.ts:1 "))).toBe(true);
    expect(result.failures.some((r) => r.startsWith("src/a.ts:2 "))).toBe(true);
    expect(result.failures.every((r) => !r.startsWith("src/a.ts:3"))).toBe(true);
  });

  test("tracked-set seam: untracked files are not collected, tracked files stay on the face (F-C)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-prov-tracked-"));
    try {
      writeFileSync(join(dir, "tracked.md"), `plan ${SAMPLE_ID}\n`);
      writeFileSync(join(dir, "untracked.md"), `plan ${SAMPLE_ID}\n`);
      const { entries, readFailures } = collectProvenanceScanFiles(dir, new Set(["tracked.md"]));
      expect(readFailures).toEqual([]);
      expect(entries.map((e) => e.rel)).toEqual(["tracked.md"]);
      const result = checkProvenanceScan(entries);
      expect(result.citationsFound).toBe(1);
      expect(result.failures[0]).toContain("tracked.md:1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("readTrackedFiles returns the repo-root-relative tracked set; a git failure is one named row with an empty set (F-C guard-or-clear)", () => {
    const REPO_ROOT = join(import.meta.dir, "..");
    const ok = readTrackedFiles(REPO_ROOT);
    expect(ok.failures).toEqual([]);
    expect(ok.tracked.has("scripts/drift-lint.ts")).toBe(true);
    const notARepo = mkdtempSync(join(tmpdir(), "drift-prov-norepo-"));
    try {
      const bad = readTrackedFiles(notARepo);
      expect(bad.tracked.size).toBe(0);
      expect(bad.failures.length).toBe(1);
      expect(bad.failures[0]).toContain("provenance: git ls-files failed");
    } finally {
      rmSync(notARepo, { recursive: true, force: true });
    }
  });

  test("readTrackedFiles keeps space-padded tracked filenames verbatim so the walk intersection still matches (F-D)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-prov-space-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(join(dir, " docs.md"), `plan ${SAMPLE_ID}\n`);
      execFileSync("git", ["add", " docs.md"], { cwd: dir });
      const { tracked, failures } = readTrackedFiles(dir);
      expect(failures).toEqual([]);
      expect(tracked.has(" docs.md")).toBe(true);
      // The verbatim ls-files entry matches the fs-relative walk path: the
      // legitimately-named tracked file stays on the scan face instead of
      // being skipped by a trimmed comparison.
      const { entries, readFailures } = collectProvenanceScanFiles(dir, tracked);
      expect(readFailures).toEqual([]);
      expect(entries.map((e) => e.rel)).toEqual([" docs.md"]);
      const result = checkProvenanceScan(entries);
      expect(result.citationsFound).toBe(1);
      expect(result.failures[0]).toContain(" docs.md:1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("readTrackedFiles preserves filenames containing newlines via NUL-delimited Git output", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-prov-newline-"));
    const filename = "line\nbreak.md";
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(join(dir, filename), "tracked content\n");
      execFileSync("git", ["add", "--", filename], { cwd: dir });
      const { tracked, failures } = readTrackedFiles(dir);
      expect(failures).toEqual([]);
      expect(tracked).toEqual(new Set([filename]));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("advisory inventory reports only test files over 2000 lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-oversized-tests-"));
    try {
      const testDir = join(dir, "packages", "sample", "test");
      const dshTestDir = join(dir, "packages", "dsh", "tests");
      mkdirSync(testDir, { recursive: true });
      mkdirSync(dshTestDir, { recursive: true });
      writeFileSync(join(testDir, "over.test.ts"), `${"x\n".repeat(2000)}x`);
      writeFileSync(join(testDir, "under.test.ts"), `${"x\n".repeat(1998)}x`);
      writeFileSync(join(dshTestDir, "over.spec.tsx"), `${"x\n".repeat(2000)}x`);
      const rows = findOversizedTestFiles(dir);
      expect(rows).toEqual([
        { file: "packages/sample/test/over.test.ts", lines: 2001 },
        { file: "packages/dsh/tests/over.spec.tsx", lines: 2001 },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Guard 12 — ADR format footer summary", () => {
  test("a real walk of a temp ADR tree yields the exact footer fragment", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-adr-"));
    try {
      mkdirSync(join(dir, "docs/adr/implemented/architecture"), { recursive: true });
      writeFileSync(
        join(dir, "docs/adr/implemented/architecture/2026-01-01-example.md"),
        [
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
      );
      expect(summarizeAdrCheck(checkAdrTree(dir))).toBe("Guard 12 ADR format 1 records, 0 failures");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
    const repo = join(import.meta.dir, "..");
    const result = readSkillIndexCoverage(repo);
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
  const range = (changedFiles: string[]) => ({ allowlists: [], changedFiles, hasRange: true, ci: false });

  test("a manifest entry added with its own file changed passes", () => {
    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [{ file: "skills/mstar-audit/SKILL.md", maxLines: 120 }],
          head: [
            { file: "skills/mstar-audit/SKILL.md", maxLines: 120 },
            { file: "skills/mstar-audit/references/new.md", maxLines: 40 },
          ],
        },
        ...range(["skills/mstar-audit/references/new.md"]),
      }),
    ).toEqual([]);
  });

  test("a manifest entry added with its file unchanged fails naming the entry", () => {
    const failures = checkGateSurfaceChange({
      manifest: {
        base: [],
        head: [{ file: "skills/mstar-audit/references/new.md", maxLines: 40 }],
      },
      ...range(["skills/mstar-audit/SKILL.md"]),
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("Guard 14");
    expect(failures[0]).toContain("skills/mstar-audit/references/new.md");
  });

  test("a raised manifest ceiling with its file changed passes", () => {
    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [{ file: "skills/mstar-artifacts/SKILL.md", maxLines: 70 }],
          head: [{ file: "skills/mstar-artifacts/SKILL.md", maxLines: 90 }],
        },
        ...range(["skills/mstar-artifacts/SKILL.md"]),
      }),
    ).toEqual([]);
  });

  test("a raised manifest ceiling with its file unchanged fails", () => {
    const failures = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/mstar-artifacts/SKILL.md", maxLines: 70 }],
        head: [{ file: "skills/mstar-artifacts/SKILL.md", maxLines: 90 }],
      },
      ...range(["README.md"]),
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("raised ceiling 70→90");
  });

  test("a removed manifest entry stands alone", () => {
    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [{ file: "skills/mstar-artifacts/SKILL.md", maxLines: 70 }],
          head: [],
        },
        ...range([]),
      }),
    ).toEqual([]);
  });

  test("an added entry is unpaid even when a sibling entry is removed", () => {
    const failures = checkGateSurfaceChange({
      manifest: {
        base: [
          { file: "skills/a/SKILL.md", maxLines: 20 },
          { file: "skills/b/SKILL.md", maxLines: 20 },
        ],
        head: [
          { file: "skills/a/SKILL.md", maxLines: 20 },
          { file: "skills/c/SKILL.md", maxLines: 20 },
        ],
      },
      ...range(["skills/b/SKILL.md"]),
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/c/SKILL.md");
  });

  test("a renamed target pays because both names are in the change set", () => {
    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [{ file: "skills/old/SKILL.md", maxLines: 20 }],
          head: [
            { file: "skills/old/SKILL.md", maxLines: 20 },
            { file: "skills/new/SKILL.md", maxLines: 20 },
          ],
        },
        ...range(["skills/{old => new}/SKILL.md", "skills/old/SKILL.md", "skills/new/SKILL.md"]),
      }),
    ).toEqual([]);
  });

  test("an allowlist entry added with its signature path changed passes", () => {
    expect(
      checkGateSurfaceChange({
        ...range(["skills/mstar-audit/SKILL.md"]),
        allowlists: [
          {
            file: "scripts/lint-refusal-quality.allowlist.json",
            base: [],
            head: [{ signature: "duplicate-hard-rule:skills/mstar-audit/SKILL.md:abc123", justification: "x" }],
          },
        ],
      }),
    ).toEqual([]);
  });

  test("an allowlist entry added with its signature path unchanged fails", () => {
    const failures = checkGateSurfaceChange({
      ...range(["skills/mstar-audit/references/other.md"]),
      allowlists: [
        {
          file: "scripts/lint-refusal-quality.allowlist.json",
          base: [],
          head: [{ signature: "duplicate-hard-rule:skills/mstar-audit/SKILL.md:abc123" }],
        },
      ],
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("scripts/lint-refusal-quality.allowlist.json");
    expect(failures[0]).toContain("skills/mstar-audit/SKILL.md is not in the same change set");
  });

  test("a rule-duplication {file, normalizedHash} entry added with its file changed passes", () => {
    expect(
      checkGateSurfaceChange({
        allowlists: [
          {
            file: "scripts/rule-duplication.allowlist.json",
            base: [],
            head: [
              {
                file: "skills/mstar-audit/SKILL.md",
                normalizedHash: "abc123",
                reason: "skills/mstar-sdd/SKILL.md owns this rule",
              },
            ],
          },
        ],
        ...range(["skills/mstar-audit/SKILL.md"]),
      }),
    ).toEqual([]);
  });

  test("a rule-duplication {file, normalizedHash} entry added with its file unchanged fails naming the file", () => {
    const failures = checkGateSurfaceChange({
      ...range(["README.md"]),
      allowlists: [
        {
          file: "scripts/rule-duplication.allowlist.json",
          base: [],
          head: [
            {
              file: "skills/mstar-audit/SKILL.md",
              normalizedHash: "abc123",
              reason: "skills/mstar-sdd/SKILL.md owns this rule",
            },
          ],
        },
      ],
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("scripts/rule-duplication.allowlist.json");
    expect(failures[0]).toContain("skills/mstar-audit/SKILL.md is not in the same change set");
  });

  test("a raised expectedCount with its source file unchanged fails", () => {
    const entry = (expectedCount?: number) => ({
      signature: "missing-recovery:packages/commands/src/families/session.ts:1fb700d536ac",
      justification: "x",
      trackingIssue: "I-000872",
      ...(expectedCount === undefined ? {} : { expectedCount }),
    });
    const failures = checkGateSurfaceChange({
      ...range(["README.md"]),
      allowlists: [
        {
          file: "scripts/lint-refusal-quality.allowlist.json",
          base: [entry(1)],
          head: [entry(2)],
        },
      ],
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("raised expectedCount 1→2");
    expect(failures[0]).toContain("packages/commands/src/families/session.ts is not in the same change set");
  });

  test("a raised expectedCount with its source file changed passes, and a lowered one stands alone", () => {
    const entry = (expectedCount?: number) => ({
      signature: "missing-recovery:packages/commands/src/families/session.ts:1fb700d536ac",
      justification: "x",
      trackingIssue: "I-000872",
      ...(expectedCount === undefined ? {} : { expectedCount }),
    });
    const allowlist = (base: number, head: number) => [
      {
        file: "scripts/lint-refusal-quality.allowlist.json",
        base: [entry(base)],
        head: [entry(head)],
      },
    ];
    expect(
      checkGateSurfaceChange({
        ...range(["packages/commands/src/families/session.ts"]),
        allowlists: allowlist(1, 2),
      }),
    ).toEqual([]);
    expect(checkGateSurfaceChange({ allowlists: allowlist(2, 1), ...range([]) })).toEqual([]);
  });

  test("an implicit expectedCount of 1 does not register as a widening when made explicit", () => {
    const signature = "missing-recovery:packages/commands/src/families/session.ts:1fb700d536ac";
    expect(
      checkGateSurfaceChange({
        allowlists: [
          {
            file: "scripts/lint-refusal-quality.allowlist.json",
            base: [{ signature, justification: "x" }],
            head: [{ signature, justification: "x", expectedCount: 1 }],
          },
        ],
        ...range([]),
      }),
    ).toEqual([]);
  });

  test("a removed allowlist entry stands alone", () => {
    expect(
      checkGateSurfaceChange({
        allowlists: [
          {
            file: "scripts/lint-refusal-quality.allowlist.json",
            base: [{ signature: "missing-recovery:packages/commands/src/families/status.ts:1f78fdbe1af2" }],
            head: [],
          },
        ],
        ...range([]),
      }),
    ).toEqual([]);
  });

  test("a widened entry with no signature and no file fails closed", () => {
    const failures = checkGateSurfaceChange({
      ...range(["README.md"]),
      allowlists: [
        {
          file: "scripts/rule-duplication.allowlist.json",
          base: [],
          head: [{ justification: "no key at all" }],
        },
      ],
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("fails closed");
    expect(failures[0]).toContain("no key at all");
  });

  test("a widened entry whose signature has no path segment fails closed", () => {
    const failures = checkGateSurfaceChange({
      ...range(["README.md"]),
      allowlists: [
        {
          file: "scripts/lint-refusal-quality.allowlist.json",
          base: [],
          head: [{ signature: "no-colon-signature" }],
        },
      ],
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("fails closed");
    expect(failures[0]).toContain("no-colon-signature");
  });

  test("an unparseable gate file is a violation row, not an empty collection", () => {
    const failures = checkGateSurfaceChange({
      allowlists: [],
      changedFiles: [],
      hasRange: true,
      ci: false,
      failures: [
        "Guard 14 gate-surface self-approval: scripts/lint-refusal-quality.allowlist.json (worktree) is present but unparseable as JSON (Unexpected token)",
      ],
    });
    expect(failures).toEqual([
      "Guard 14 gate-surface self-approval: scripts/lint-refusal-quality.allowlist.json (worktree) is present but unparseable as JSON (Unexpected token)",
    ]);
  });

  test("no git range skips locally and fails in CI", () => {
    const input = { allowlists: [], changedFiles: [], hasRange: false };
    expect(checkGateSurfaceChange({ ...input, ci: false })).toEqual([]);
    const failures = checkGateSurfaceChange({ ...input, ci: true });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("no git range in CI");
  });

  test("a formatting-only change with identical JSON semantics passes", () => {
    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [{ file: "skills/mstar-audit/SKILL.md", maxLines: 120 }],
          head: [{ file: "skills/mstar-audit/SKILL.md", maxLines: 120 }],
        },
        allowlists: [
          {
            file: "scripts/rule-duplication.allowlist.json",
            base: [{ file: "skills/mstar-audit/SKILL.md", normalizedHash: "abc123", reason: "x" }],
            head: [{ reason: "x", normalizedHash: "abc123", file: "skills/mstar-audit/SKILL.md" }],
          },
        ],
        ...range(["scripts/rule-duplication.allowlist.json"]),
      }),
    ).toEqual([]);
  });

  test("a reordered allowlist entry with a raised expectedCount still fails (key order is not the contract)", () => {
    const signature = "missing-recovery:packages/commands/src/families/session.ts:1fb700d536ac";
    const failures = checkGateSurfaceChange({
      ...range([]),
      allowlists: [
        {
          file: "scripts/lint-refusal-quality.allowlist.json",
          base: [{ signature, justification: "x", expectedCount: 1 }],
          head: [{ expectedCount: 3, justification: "x", signature }],
        },
      ],
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("raised expectedCount 1→3");
  });

  test("one-time bootstrap of maxLineChars passes only within legacy bounds and rejects inflated or unexempted files", () => {
    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [
            { file: "skills/a/SKILL.md", maxLines: 40, maxChars: 3000 },
            { file: "skills/b/SKILL.md", maxLines: 50, maxChars: 4000 },
          ],
          head: [
            { file: "skills/a/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 750 },
            { file: "skills/b/SKILL.md", maxLines: 50, maxChars: 4000 },
          ],
        },
        maxLineCharsEnforcedInBase: false,
        bootstrapMaxLineCharsBounds: new Map([["skills/a/SKILL.md", 750]]),
        ...range(["scripts/skill-budgets.manifest.json"]),
      }),
    ).toEqual([]);

    const inflatedFailures = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/a/SKILL.md", maxLines: 40, maxChars: 3000 }],
        head: [{ file: "skills/a/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 800 }],
      },
      maxLineCharsEnforcedInBase: false,
      bootstrapMaxLineCharsBounds: new Map([["skills/a/SKILL.md", 750]]),
      ...range(["scripts/skill-budgets.manifest.json"]),
    });
    expect(inflatedFailures).toHaveLength(1);
    expect(inflatedFailures[0]).toContain("exceeding legacy bound 750");

    const cleanFileFailures = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000 }],
        head: [{ file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 650 }],
      },
      maxLineCharsEnforcedInBase: false,
      bootstrapMaxLineCharsBounds: new Map(),
      ...range(["scripts/skill-budgets.manifest.json"]),
    });
    expect(cleanFileFailures).toHaveLength(1);
    expect(cleanFileFailures[0]).toContain("no legacy line > 600 chars");
  });

  test("standalone maxLineChars addition fails closed by default even when base has zero maxLineChars entries", () => {
    const omittedFlagFailures = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000 }],
        head: [{ file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 650 }],
      },
      ...range(["scripts/skill-budgets.manifest.json"]),
    });
    expect(omittedFlagFailures).toHaveLength(1);
    expect(omittedFlagFailures[0]).toContain("added maxLineChars=650");
    expect(omittedFlagFailures[0]).toContain("skills/clean/SKILL.md is not in the same change set");

    const enforcedFlagFailures = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000 }],
        head: [{ file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 650 }],
      },
      maxLineCharsEnforcedInBase: true,
      ...range(["scripts/skill-budgets.manifest.json"]),
    });
    expect(enforcedFlagFailures).toHaveLength(1);
    expect(enforcedFlagFailures[0]).toContain("added maxLineChars=650");
  });

  test("standalone maxLineChars addition or raise fails closed once base manifest carries maxLineChars", () => {
    const addedFailures = checkGateSurfaceChange({
      manifest: {
        base: [
          { file: "skills/legacy/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 750 },
          { file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000 },
        ],
        head: [
          { file: "skills/legacy/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 750 },
          { file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 650 },
        ],
      },
      ...range(["scripts/skill-budgets.manifest.json"]),
    });
    expect(addedFailures).toHaveLength(1);
    expect(addedFailures[0]).toContain("added maxLineChars=650");
    expect(addedFailures[0]).toContain("skills/clean/SKILL.md is not in the same change set");

    const raisedFailures = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/legacy/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 750 }],
        head: [{ file: "skills/legacy/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 850 }],
      },
      ...range(["README.md"]),
    });
    expect(raisedFailures).toHaveLength(1);
    expect(raisedFailures[0]).toContain("raised maxLineChars 750→850");
    expect(raisedFailures[0]).toContain("skills/legacy/SKILL.md is not in the same change set");
  });

  test("standalone maxChars raise or removal fails closed, while lowering maxChars/maxLineChars or removing optional maxLineChars stands alone", () => {
    const raisedMaxChars = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/a/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 750 }],
        head: [{ file: "skills/a/SKILL.md", maxLines: 40, maxChars: 3500, maxLineChars: 750 }],
      },
      ...range(["README.md"]),
    });
    expect(raisedMaxChars).toHaveLength(1);
    expect(raisedMaxChars[0]).toContain("raised maxChars 3000→3500");
    expect(raisedMaxChars[0]).toContain("skills/a/SKILL.md is not in the same change set");

    const removedMaxChars = checkGateSurfaceChange({
      manifest: {
        base: [{ file: "skills/b/SKILL.md", maxLines: 40, maxChars: 3000 }],
        head: [{ file: "skills/b/SKILL.md", maxLines: 40 }],
      },
      ...range(["README.md"]),
    });
    expect(removedMaxChars).toHaveLength(1);
    expect(removedMaxChars[0]).toContain("removed maxChars (was 3000)");
    expect(removedMaxChars[0]).toContain("skills/b/SKILL.md is not in the same change set");

    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [
            { file: "skills/a/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 750 },
            { file: "skills/b/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 800 },
          ],
          head: [
            { file: "skills/a/SKILL.md", maxLines: 40, maxChars: 2500, maxLineChars: 650 },
            { file: "skills/b/SKILL.md", maxLines: 40, maxChars: 3000 },
          ],
        },
        ...range([]),
      }),
    ).toEqual([]);
  });

  test("raising maxChars or adding/raising maxLineChars with the exempted file changed passes", () => {
    expect(
      checkGateSurfaceChange({
        manifest: {
          base: [
            { file: "skills/legacy/SKILL.md", maxLines: 40, maxChars: 3000, maxLineChars: 750 },
            { file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3000 },
          ],
          head: [
            { file: "skills/legacy/SKILL.md", maxLines: 40, maxChars: 3500, maxLineChars: 850 },
            { file: "skills/clean/SKILL.md", maxLines: 40, maxChars: 3200, maxLineChars: 650 },
          ],
        },
        ...range(["skills/legacy/SKILL.md", "skills/clean/SKILL.md"]),
      }),
    ).toEqual([]);
  });
});

describe("checkReferenceCorpus — Guard 15 reference entry points", () => {
  /** why: a two-skill fixture corpus — `mstar-alpha` owns a bare reference and a
   * nested child, `mstar-beta` owns a colliding `report-template.md` plus a
   * second-tier file reached only from another of its references. */
  const corpus = (files: Record<string, string>) => ({
    files: Object.entries(files).map(([rel, text]) => ({ rel, text })),
    referenceFiles: Object.keys(files).filter((rel) => rel.includes("/references/")),
  });

  const failing = (files: Record<string, string>) =>
    checkReferenceCorpus(corpus(files)).failures;

  test("the shipped skills corpus passes", () => {
    const { files, referenceFiles } = readReferenceCorpus(join(import.meta.dir, ".."));
    const result = checkReferenceCorpus({ files, referenceFiles });
    expect(result.failures).toEqual([]);
    // why: properties, not corpus sizes — the read found reference files at all, and
    // every one of them needed an own-skill citation, so a passing corpus
    // checked at least one citation per file. A truncated or vacuous read
    // fails here; a smaller corpus does not.
    expect(result.referenceFiles).toBeGreaterThan(0);
    expect(result.citationsChecked).toBeGreaterThanOrEqual(result.referenceFiles);
  });

  test("a reference file with no reference from its own skill fails, naming the file", () => {
    const failures = failing({
      "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/used.md` - open when reading alpha.\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
      "skills/mstar-alpha/references/orphan.md": "# orphan\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/references/orphan.md");
    expect(failures[0]).toContain("no reference from its own skill");
  });

  test("a second-tier reference reached from another reference in the same skill is legal", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/entry.md` - open when starting alpha.\n",
        "skills/mstar-alpha/references/entry.md":
          "# entry\n\nDeeper detail -> `references/second-tier.md`.\n",
        "skills/mstar-alpha/references/second-tier.md": "# second tier\n",
      }),
    ).toEqual([]);
  });

  test("a References row carrying a path without a trigger fails, naming the file and the row", () => {
    const failures = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/used.md` - the alpha reference on naming.\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:3");
    expect(failures[0]).toContain("states no trigger");
  });

  test("table rows pass when the trigger column is non-empty and fail when it is empty", () => {
    const table = (trigger: string) =>
      failing({
        "skills/mstar-alpha/SKILL.md": `## References\n\n| When | Open |\n|------|------|\n| ${trigger} | \`references/used.md\` |\n`,
        "skills/mstar-alpha/references/used.md": "# used\n",
      });
    expect(table("naming a plan or a review bundle")).toEqual([]);
    const failures = table("");
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:5");
    expect(failures[0]).toContain("trigger column is empty");
  });

  test("a Chinese trigger column is recognized", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md": "## References\n\n| 何时 | 打开 |\n|------|------|\n| 落盘产物时 | `references/used.md` |\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
      }),
    ).toEqual([]);
  });

  test("a bare cross-skill filename is caught, while same-skill filenames and generic report.md pass", () => {
    const caught = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/used.md` - open when reading alpha.\n\nSee `beta-only.md` for details.\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
      "skills/mstar-beta/SKILL.md": "## References\n\n- `references/beta-only.md` - open when reading beta.\n",
      "skills/mstar-beta/references/beta-only.md": "# beta only\n",
    });
    expect(caught.length).toBe(1);
    expect(caught[0]).toContain("skills/mstar-alpha/SKILL.md:5");
    expect(caught[0]).toContain('cross-skill reference "beta-only.md" omits its owner');
    expect(caught[0]).toContain("mstar-beta/references/beta-only.md");

    const sameSkillAllowed = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/used.md` - open when reading alpha.\n- `references/sub/nested.md` - open when reading nested.\n\nBody mentions `used.md`, `nested.md`, and `SKILL.md`.\n",
      "skills/mstar-alpha/references/used.md": "# used\n\nAlso mentions `nested.md` and `report.md`.\n",
      "skills/mstar-alpha/references/sub/nested.md": "# nested\n",
      "skills/orche/SKILL.md": "## References\n\n- `references/report.md` - open when reporting.\n",
      "skills/orche/references/report.md": "# report\n",
    });
    expect(sameSkillAllowed).toEqual([]);

    const ambiguousBare = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/shared.md` - open when reading alpha.\n",
      "skills/mstar-alpha/references/shared.md": "# alpha shared\n",
      "skills/mstar-beta/SKILL.md":
        "## References\n\n- `references/shared.md` - open when reading beta.\n",
      "skills/mstar-beta/references/shared.md": "# beta shared\n",
      "skills/mstar-gamma/SKILL.md":
        "## References\n\n- `references/gamma.md` - open when reading gamma.\n\nSee `shared.md`.\n",
      "skills/mstar-gamma/references/gamma.md": "# gamma\n",
    });
    expect(ambiguousBare.length).toBe(1);
    expect(ambiguousBare[0]).toContain("matches more than one reference file");

    const explicitReportRef = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/report.md` - open when reporting.\n",
      "skills/orche/SKILL.md": "## References\n\n- `references/report.md` - open when reporting.\n",
      "skills/orche/references/report.md": "# report\n",
    });
    expect(explicitReportRef.length).toBe(1);
    expect(explicitReportRef[0]).toContain('cross-skill reference "references/report.md" omits its owner');
  });

  test("a bare same-skill citation is legal", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/used.md` - open when reading alpha.\n\nBody -> `references/used.md`.\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
      }),
    ).toEqual([]);
  });

  test("a cross-skill citation without the owner in the path fails, naming both skills", () => {
    const failures = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/used.md` - open when reading alpha.\n\n- **`mstar-beta`** -> `references/beta.md` - open when beta applies.\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
      "skills/mstar-beta/SKILL.md": "## References\n\n- `references/beta.md` - open when reading beta.\n",
      "skills/mstar-beta/references/beta.md": "# beta\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:5");
    expect(failures[0]).toContain('"references/beta.md"');
    expect(failures[0]).toContain("mstar-beta/references/beta.md");
  });

  test("the owner in the path is what passes, not the owner named elsewhere on the line", () => {
    // why: this is the half-converted shape — the skill is named before the arrow, the path is not.
    const failures = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/used.md` - open when reading alpha.\n\n- `references/deep.md` - open when the deep contract applies.\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
      "skills/mstar-beta/SKILL.md": "## References\n\n- `references/beta.md` - open when reading beta.\n",
      "skills/mstar-beta/references/beta.md": "# beta\n",
      "skills/mstar-alpha/references/deep.md":
        "# deep\n\nContract -> **`mstar-beta`** `references/beta.md` (open when beta applies).\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("cross-skill reference");
    expect(failures[0]).toContain("omits its owner");
  });

  test("an owner-prefixed cross-skill citation is legal", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/used.md` - open when reading alpha.\n\n- `mstar-beta/references/beta.md` - open when beta applies.\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
        "skills/mstar-beta/SKILL.md": "## References\n\n- `references/beta.md` - open when reading beta.\n",
        "skills/mstar-beta/references/beta.md": "# beta\n",
      }),
    ).toEqual([]);
  });

  test("a wrong owner in the path fails, naming the declared and real owner", () => {
    const failures = failing({
      "skills/mstar-alpha/SKILL.md": "## References\n\n- `references/used.md` - open when reading alpha.\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
      "skills/mstar-beta/SKILL.md": "## References\n\n- `references/beta.md` - open when reading beta.\n",
      "skills/mstar-beta/references/beta.md": "# beta\n",
      "skills/mstar-gamma/references/gamma.md": "# gamma\n",
      "skills/mstar-gamma/SKILL.md":
        "## References\n\n- `references/gamma.md` - open when reading gamma.\n\n- `mstar-beta/references/beta.md` -> `mstar-alpha/references/beta.md` - open when beta applies.\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain('names owner "mstar-alpha"');
    expect(failures[0]).toContain('belongs to "mstar-beta"');
  });

  test("colliding basenames resolve by longest suffix: the citing skill's own file wins bare", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/report-template.md` - open when writing alpha's report.\n",
        "skills/mstar-alpha/references/report-template.md": "# alpha template\n",
        "skills/mstar-beta/SKILL.md":
          "## References\n\n- `references/report-template.md` - open when writing beta's report.\n",
        "skills/mstar-beta/references/report-template.md": "# beta template\n",
      }),
    ).toEqual([]);
  });

  test("a colliding basename cited from a third skill is ambiguous and must name the owner", () => {
    // why: alpha and beta each own a `report-template.md`; inside either skill the
    // bare citation is that skill's own file (pinned above). From gamma, which
    // owns neither, the basename alone resolves to two files.
    const failures = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/report-template.md` - open when writing alpha's report.\n",
      "skills/mstar-alpha/references/report-template.md": "# alpha template\n",
      "skills/mstar-beta/SKILL.md":
        "## References\n\n- `references/report-template.md` - open when writing beta's report.\n",
      "skills/mstar-beta/references/report-template.md": "# beta template\n",
      "skills/mstar-gamma/SKILL.md":
        "## References\n\n- `references/gamma.md` - open when reading gamma.\n\n- `references/report-template.md` - open when writing gamma's report.\n",
      "skills/mstar-gamma/references/gamma.md": "# gamma\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-gamma/SKILL.md:5");
    expect(failures[0]).toContain("matches more than one reference file");
  });

  test("naming the owner on a colliding basename resolves it for the third skill", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/report-template.md` - open when writing alpha's report.\n",
        "skills/mstar-alpha/references/report-template.md": "# alpha template\n",
        "skills/mstar-beta/SKILL.md":
          "## References\n\n- `references/report-template.md` - open when writing beta's report.\n",
        "skills/mstar-beta/references/report-template.md": "# beta template\n",
        "skills/mstar-gamma/SKILL.md":
          "## References\n\n- `references/gamma.md` - open when reading gamma.\n\n- `mstar-beta/references/report-template.md` - open when writing gamma's report.\n",
        "skills/mstar-gamma/references/gamma.md": "# gamma\n",
      }),
    ).toEqual([]);
  });

  test("a placeholder References row still needs a trigger", () => {
    // why: a placeholder path is not a citation to resolve, but the row is still a
    // References entry: excluding it from resolution must not also exempt it
    // from the trigger property.
    const withRow = (row: string) =>
      failing({
        "skills/mstar-alpha/SKILL.md": `## References\n\n- \`references/used.md\` - open when reading alpha.\n\n${row}\n`,
        "skills/mstar-alpha/references/used.md": "# used\n",
      });
    expect(withRow("- `references/<host>.md` - open when the active host applies.")).toEqual([]);
    const failures = withRow("- `references/<host>.md` - host adapters.");
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:5");
    expect(failures[0]).toContain("states no trigger");
  });

  test("a table row whose only other cell is a placeholder path has no trigger", () => {
    // why: the header names no trigger column, so the trigger is any cell carrying
    // no reference path — a placeholder path is still a path, not a trigger.
    const failures = failing({
      "skills/mstar-alpha/SKILL.md": `## References\n\n| Open | Notes |\n|------|-------|\n| \`references/<host>.md\` |  |\n`,
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:5");
    expect(failures[0]).toContain("trigger column is empty");
  });

  test("nested references/_shared paths resolve, same-skill bare and cross-skill owner-prefixed", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/_shared/core.md` - open when shared rules apply.\n\n- `references/nested.md` - open when the nested path applies.\n",
        "skills/mstar-alpha/references/_shared/core.md": "# shared core\n",
        "skills/mstar-alpha/references/nested.md": "# nested\n\n-> `references/_shared/core.md`\n",
        "skills/mstar-beta/SKILL.md":
          "## References\n\n- `mstar-alpha/references/_shared/core.md` - open when shared rules apply to beta.\n\n- `references/beta.md` - open when reading beta.\n",
        "skills/mstar-beta/references/beta.md": "# beta\n",
      }),
    ).toEqual([]);
  });

  test("a nested colliding child needs the owner prefix from another skill", () => {
    // why: `qc-specialist/report-template.md` exists under two skills, so only the
    // longer nested suffix exposes the collision: from gamma the basename
    // `report-template.md` alone is unique to beta, and a resolution that
    // stops at the basename silently picks beta instead of reporting the
    // ambiguity.
    const failures = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/qc-specialist/report-template.md` - open when writing alpha's QC report.\n",
      "skills/mstar-alpha/references/qc-specialist/report-template.md": "# alpha qc template\n",
      "skills/mstar-beta/SKILL.md":
        "## References\n\n- `references/report-template.md` - open when writing beta's report.\n\n- `references/qc-specialist/report-template.md` - open when writing beta's QC report.\n",
      "skills/mstar-beta/references/report-template.md": "# beta template\n",
      "skills/mstar-beta/references/qc-specialist/report-template.md": "# beta qc template\n",
      "skills/mstar-gamma/SKILL.md":
        "## References\n\n- `references/gamma.md` - open when reading gamma.\n\n- `references/qc-specialist/report-template.md` - open when writing gamma's QC report.\n",
      "skills/mstar-gamma/references/gamma.md": "# gamma\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-gamma/SKILL.md:5");
    expect(failures[0]).toContain("matches more than one reference file");
  });

  test("naming the owner resolves a nested colliding child for another skill", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/qc-specialist/report-template.md` - open when writing alpha's QC report.\n",
        "skills/mstar-alpha/references/qc-specialist/report-template.md": "# alpha qc template\n",
        "skills/mstar-beta/SKILL.md":
          "## References\n\n- `references/report-template.md` - open when writing beta's report.\n\n- `references/qc-specialist/report-template.md` - open when writing beta's QC report.\n",
        "skills/mstar-beta/references/report-template.md": "# beta template\n",
        "skills/mstar-beta/references/qc-specialist/report-template.md": "# beta qc template\n",
        "skills/mstar-gamma/SKILL.md":
          "## References\n\n- `references/gamma.md` - open when reading gamma.\n\n- `mstar-alpha/references/qc-specialist/report-template.md` - open when writing gamma's QC report.\n",
        "skills/mstar-gamma/references/gamma.md": "# gamma\n",
      }),
    ).toEqual([]);
  });

  test("a path that names no reference file fails instead of passing silently", () => {
    const failures = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n- `references/used.md` - open when reading alpha.\n\n-> `references/missing.md`\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain('"references/missing.md"');
    expect(failures[0]).toContain("resolves to no reference file");
  });

  test("placeholder rows are patterns, not citations", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/used.md` - open when reading alpha.\n\n- `references/<host>.md` - open when the active host applies.\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
      }),
    ).toEqual([]);
  });

  test("a placeholder inside the path is not truncated and misresolved as a citation", () => {
    // why: each pattern's tail `report-template.md` exists in beta only. The old
    // token class split at the placeholder and resolved that tail, so alpha was
    // charged with a cross-skill citation it never wrote.
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/used.md` - open when reading alpha.\n\n- `references/*/report-template.md` - open when reporting for any role.\n\n- `references/{role}/report-template.md` - open when reporting as that role.\n\n- `references/$KIND/report-template.md` - open when reporting for any kind.\n\n- `references/<role>/report-template.md` - open when reporting as that role.\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
        "skills/mstar-beta/SKILL.md": "## References\n\n- `references/report-template.md` - open when writing beta's report.\n",
        "skills/mstar-beta/references/report-template.md": "# beta template\n",
      }),
    ).toEqual([]);
  });

  test("bold and italic emphasis around a path are not placeholders", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/used.md` - open when reading alpha.\n\n**`references/used.md`** - bold, open when reading alpha.\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
      }),
    ).toEqual([]);
  });

  test("two tables in one References section each use their own header row", () => {
    // why: the first table's trigger column is 0; the second moves it to column 1.
    // Reusing the cached index reads the path cell as the trigger and passes a
    // row whose real trigger cell is empty.
    const failures = failing({
      "skills/mstar-alpha/SKILL.md":
        "## References\n\n| When | Open |\n|------|------|\n| naming a plan | `references/used.md` |\n\n| Open | When |\n|------|------|\n| `references/second.md` |  |\n",
      "skills/mstar-alpha/references/used.md": "# used\n",
      "skills/mstar-alpha/references/second.md": "# second\n",
    });
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:9");
    expect(failures[0]).toContain("trigger column is empty");
  });

  test("two tables with their own non-empty trigger columns both pass", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n| When | Open |\n|------|------|\n| naming a plan | `references/used.md` |\n\n| Open | When |\n|------|------|\n| `references/second.md` | reading the second tier |\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
        "skills/mstar-alpha/references/second.md": "# second\n",
      }),
    ).toEqual([]);
  });

  test("a subheading inside References groups rows without ending trigger checks", () => {
    // why: only `#`/`##` closes the section; a `### Templates` group must not
    // exempt the rows under it from the trigger property.
    const withGroup = (row: string) =>
      failing({
        "skills/mstar-alpha/SKILL.md": `## References\n\n- \`references/used.md\` - open when reading alpha.\n\n### Templates\n\n| When | Open |\n|------|------|\n${row}\n`,
        "skills/mstar-alpha/references/used.md": "# used\n",
        "skills/mstar-alpha/references/report-template.md": "# template\n",
      });
    expect(withGroup("| writing a report | `references/report-template.md` |")).toEqual([]);
    const failures = withGroup("|  | `references/report-template.md` |");
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain("skills/mstar-alpha/SKILL.md:9");
    expect(failures[0]).toContain("Guard 15 trigger-missing");
  });

  test("the next level-2 heading still ends trigger checks", () => {
    expect(
      failing({
        "skills/mstar-alpha/SKILL.md":
          "## References\n\n- `references/used.md` - open when reading alpha.\n\n## Notes\n\n| Open | Notes |\n|------|-------|\n| `references/used.md` |  |\n",
        "skills/mstar-alpha/references/used.md": "# used\n",
      }),
    ).toEqual([]);
  });

  test("an unreadable skills tree returns a failure row, never an empty passing corpus", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-reference-corpus-"));
    try {
      const read = readReferenceCorpus(dir);
      expect(read.files).toEqual([]);
      expect(read.failures.length).toBe(1);
      expect(read.failures[0]).toContain("Guard 15 reference corpus read");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("findRetiredStageSpellings — Guard 16 retired stage names", () => {
  test("a compact stage name of 4, 5 or 6 fails in each spelling", () => {
    for (const line of ["Phase 4 PR delivery", "a phase-5-rollout step", "the phase6 habit"]) {
      expect(findRetiredStageSpellings(line).length).toBeGreaterThan(0);
    }
  });

  test("a stage run after phase(s) fails when it reaches 4, 5 or 6", () => {
    for (const line of ["Phase 2 → 3 → 4", "Phases 1–6", "Phase 2 through 6", "Phase 2–5"]) {
      expect(findRetiredStageSpellings(line).length).toBeGreaterThan(0);
    }
  });

  test("a retired section citation fails in both spellings", () => {
    for (const line of ["see §5.3", "per §6.1", "the policy 5.2 rule", "Section 6.0 covers it"]) {
      expect(findRetiredStageSpellings(line).length).toBeGreaterThan(0);
    }
  });

  test("a section citation inside a stage sentence is not read as a stage run", () => {
    expect(findRetiredStageSpellings("Phase 3 §3.4 owns the close")).toEqual([]);
    expect(findRetiredStageSpellings("Phase 1→2 is one step")).toEqual([]);
    expect(findRetiredStageSpellings("phase-1-lock and phase-2-execute stay")).toEqual([]);
  });

  test("bare §4 and §6 are not retired section citations", () => {
    expect(findRetiredStageSpellings("§4 and §6 name other documents")).toEqual([]);
  });

  test("an engine probe passes in a code span or a fenced line and fails in prose", () => {
    for (const literal of RETIRED_STAGE_MACHINE_LITERALS) {
      expect(findRetiredStageSpellings(`run \`${literal}\` now`)).toEqual([]);
      expect(findRetiredStageSpellings(literal, true)).toEqual([]);
      expect(findRetiredStageSpellings(`run ${literal} now`).length).toBeGreaterThan(0);
    }
  });

  test("a retired stage name in backticks is still a retired stage name", () => {
    expect(findRetiredStageSpellings("the `Phase 4` step").length).toBeGreaterThan(0);
  });

  test("a stage run keeps its context across a code span", () => {
    expect(findRetiredStageSpellings("Phase 2 → 3 → `4`").length).toBeGreaterThan(0);
    expect(findRetiredStageSpellings("Phase 2 → `3` → 4").length).toBeGreaterThan(0);
  });

  test("a multi-digit number is not a stage number", () => {
    expect(findRetiredStageSpellings("Phase 14 shipped")).toEqual([]);
    expect(findRetiredStageSpellings("Phases 12 to 14")).toEqual([]);
  });

  test("a long number before a retired stage does not hide it", () => {
    expect(findRetiredStageSpellings("Phase 123 to 4").length).toBeGreaterThan(0);
  });

  test("an HTML code element passes a probe like a backtick span", () => {
    expect(findRetiredStageSpellings(`run <code>${RETIRED_STAGE_MACHINE_LITERALS[0]}</code> now`)).toEqual([]);
    expect(findRetiredStageSpellings("the <code>Phase 4</code> step").length).toBeGreaterThan(0);
  });

  test("a numeric character reference is decoded on the markdown path", () => {
    expect(findRetiredStageSpellings("Phase &#52; step").length).toBeGreaterThan(0);
  });

  test("a retired stage name is not re-licensable inside a code span", () => {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md —
    // a retired stage name is rejected in a code span, and a longer identifier is not a probe either.
    for (const form of ["`phase-4-pr-delivery`", "`phase-4-pr-delivery-extra`", "phase-4-pr-delivery"]) {
      expect(findRetiredStageSpellings(`run ${form} now`).length).toBeGreaterThan(0);
    }
    expect(findRetiredStageSpellings("`PHASE6_DELIVERY_MISSING` is the code")).toEqual([]);
  });

  test("the phase probe needs its space, since the engine takes flag and value apart", () => {
    expect(findRetiredStageSpellings("run `--phase6` now").length).toBeGreaterThan(0);
    expect(findRetiredStageSpellings("run --phase6 now", true).length).toBeGreaterThan(0);
    expect(findRetiredStageSpellings("run `--phase  6` now")).toEqual([]);
    expect(findRetiredStageSpellings("run `--phase\t6` now")).toEqual([]);
    expect(findRetiredStageSpellings("run --phase   6 now", true)).toEqual([]);
  });
});

describe("checkRetiredStageNames — quoted fences and escaped prompts", () => {
  test("a fenced probe inside a blockquote passes", () => {
    const text = ["> ```text", "> " + RETIRED_STAGE_MACHINE_LITERALS[0], "> ```"].join("\n");
    expect(checkRetiredStageNames([{ rel: "skills/x/a.md", text }]).hits).toEqual([]);
  });

  test("a stage number written as a json escape is decoded", () => {
    const result = checkRetiredStageNames([{ rel: ".agents/skills/skills-routing-eval/a.json", text: '{"prompt":"Phase \\u0034"}' }]);
    expect(result.hits.length).toBeGreaterThan(0);
  });

  test("svg inline markup does not break the rendered name", () => {
    const result = checkRetiredStageNames([{ rel: "assets/workflow.svg", text: "<text>Pha<tspan>se</tspan> 4</text>" }]);
    expect(result.hits.length).toBeGreaterThan(0);
  });

  test("a commented-out diagram label is not read", () => {
    const result = checkRetiredStageNames([{ rel: "assets/workflow.svg", text: "<!-- <text>Phase 4</text> -->" }]);
    expect(result.hits).toEqual([]);
  });

  test("a label split by a multi-line inline tag still reports", () => {
    const result = checkRetiredStageNames([
      { rel: "assets/workflow.svg", text: "<text>Pha<tspan\n  x=\"1\">se</tspan> 4</text>" },
    ]);
    expect(result.hits.length).toBe(1);
  });

  test("a label split across a source line break renders joined", () => {
    const result = checkRetiredStageNames([{ rel: "assets/workflow.svg", text: "<text>Phase\n  4</text>" }]);
    expect(result.hits.length).toBe(1);
  });

  test("an out-of-range code point does not abort the scan", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/a.md", text: "&#x110000; Phase 4" }]);
    expect(result.hits.length).toBeGreaterThan(0);
  });

  test("a bullet under a phase line is not a stage run", () => {
    expect(checkRetiredStageNames([{ rel: "skills/x/b.md", text: "Phase 2\n- 4 items\n" }]).hits).toEqual([]);
  });

  test("a probe in a diagram label is prose", () => {
    const result = checkRetiredStageNames([{ rel: "assets/workflow.svg", text: "<text>" + RETIRED_STAGE_MACHINE_LITERALS[0] + "</text>" }]);
    expect(result.hits.length).toBeGreaterThan(0);
  });

  test("a backtick in a diagram label is a character, not a span", () => {
    const text = "<text>`" + RETIRED_STAGE_MACHINE_LITERALS[0] + "`</text>";
    expect(checkRetiredStageNames([{ rel: "assets/workflow.svg", text }]).hits.length).toBeGreaterThan(0);
  });

  test("a backticked probe in a diagram source and in its rendered label both report", () => {
    // see scripts/drift-lint.ts § 16 — paired fixture: the source label and the rendered label carry the
    // same text, so either format drifting from the other fails here.
    const label = "`" + RETIRED_STAGE_MACHINE_LITERALS[0] + "` gate";
    const source = checkRetiredStageNames([{ rel: "assets/x.archify.json", text: JSON.stringify({ nodes: [{ id: "close", label }] }) }]);
    const rendered = checkRetiredStageNames([{ rel: "assets/x.svg", text: `<svg><g id="node-close"><text>${label}</text></g></svg>` }]);
    for (const result of [source, rendered]) {
      expect(result.hits.length).toBe(1);
      expect(result.hits[0]).toContain(`"${RETIRED_STAGE_MACHINE_LITERALS[0]}"`);
    }
  });

  test("a hit inside the earlier line is not reported again as split", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/c.md", text: "Phase 4\nreview continues\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain(":1");
  });
});

describe("checkRetiredStageNames — a name split across a line break", () => {
  test("adjacent prose lines are judged as one block", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/a.md", text: "the Phase\n4 step\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("a blank line separates the block", () => {
    expect(checkRetiredStageNames([{ rel: "skills/x/b.md", text: "the Phase\n\n4 step\n" }]).hits).toEqual([]);
  });

  test("a split hit that needs a code span or an entity is still reported", () => {
    for (const text of ["Phase\n`4` begins\n", "Phase\n&#52; begins\n"]) {
      const result = checkRetiredStageNames([{ rel: "skills/x/c.md", text }]);
      expect(result.hits.length).toBe(1);
      expect(result.hits[0]).toContain("split across the line break");
    }
  });

  test("a probe in a span on the next line stays exempt", () => {
    const text = "Run the probe:\n`" + RETIRED_STAGE_MACHINE_LITERALS[0] + "`.\n";
    expect(checkRetiredStageNames([{ rel: "skills/x/d.md", text }]).hits).toEqual([]);
  });

  test("an indented quoted fence still passes", () => {
    const text = ["  > ```text", "  > " + RETIRED_STAGE_MACHINE_LITERALS[0], "  > ```"].join("\n");
    expect(checkRetiredStageNames([{ rel: "skills/x/e.md", text }]).hits).toEqual([]);
  });

  test("a json escaped blank line still separates blocks", () => {
    const text = '{"prompt":"Phase 2\\n\\n-4 °C is the minimum."}';
    expect(checkRetiredStageNames([{ rel: ".agents/skills/skills-routing-eval/a.json", text }]).hits).toEqual([]);
  });

  test("a word boundary on the earlier line does not hide the split", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/l.md", text: "The label is SubPhase 4; begin Phase\n4 now.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("a section citation on the earlier line is not reported again as split", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/m.md", text: "Phase 3 §3.4 → 4\nReview continues.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain(":1");
  });

  test("a wrapped name inside a non-exempt span still reports", () => {
    const text = "`Phase\n4`\n";
    const result = checkRetiredStageNames([{ rel: "skills/x/j.md", text }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("a code span whose delimiters straddle the join stays exempt", () => {
    const text = "Use \`--phase\n6\` here.\n";
    expect(checkRetiredStageNames([{ rel: "skills/x/h.md", text }]).hits).toEqual([]);
  });

  test("a double-backtick span is a code span", () => {
    const text = "The close code is \`\`" + RETIRED_STAGE_MACHINE_LITERALS[1] + "INVALID_ROOT\`\` here.\n";
    expect(checkRetiredStageNames([{ rel: "skills/x/n.md", text }]).hits).toEqual([]);
  });

  test("a CRLF fence keeps its probes exempt", () => {
    const text = "\`\`\`text\r\n" + RETIRED_STAGE_MACHINE_LITERALS[0] + "\r\n\`\`\`\r\n";
    expect(checkRetiredStageNames([{ rel: "skills/x/o.md", text }]).hits).toEqual([]);
  });

  test("a list item and its indented continuation are one paragraph", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/p.md", text: "- Open the Phase\n  4 delivery procedure.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("an ordered list item and its indented continuation are one paragraph", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/s.md", text: "1. Open the Phase\n   4 delivery.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("a paren-marker item and its indented continuation are one paragraph", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/s2.md", text: "1) Open the Phase\n   4 delivery.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("a bullet's lazy continuation under-indented past its marker still joins", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/p2.md", text: "- Open the Phase\n 4 delivery\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("an ordered item's lazy continuation under-indented past its marker still joins", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/s3.md", text: "1. Open the Phase\n  4 delivery.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("a blockquote that opens after a paragraph is its own block", () => {
    expect(
      checkRetiredStageNames([{ rel: "skills/x/q2.md", text: "A paragraph that ends with Phase\n> 4 delivery\n" }]).hits,
    ).toEqual([]);
  });

  test("two sibling ordered lists are not one stage run, in either marker spelling", () => {
    for (const text of [
      "1. Read the heading named Phase\n4) Verify the result.\n",
      "1. Read the heading named Phase\n4. Verify the result.\n",
      "1. Read the heading named Phase\n  4) Verify the result.\n",
    ]) {
      expect(checkRetiredStageNames([{ rel: "skills/x/t.md", text }]).hits).toEqual([]);
    }
  });

  test("two lines of one blockquote are one paragraph", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/q.md", text: "> Open the Phase\n> 4 delivery.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("an entity-rendered backtick does not become a code span across the join", () => {
    const text = "Use &#96;--phase\n6&#96; here.\n";
    const result = checkRetiredStageNames([{ rel: "skills/x/g.md", text }]);
    expect(result.hits.length).toBeGreaterThan(0);
  });

  test("a level-two heading is not joined to its paragraph", () => {
    expect(checkRetiredStageNames([{ rel: "skills/x/f.md", text: "## Phase 2\n-4 °C is the minimum.\n" }]).hits).toEqual([]);
  });

  test("a quoted heading is not joined to the quoted paragraph below it", () => {
    for (const text of ["> ## Phase\n> 4 checks passed.\n", "> ## Phase 2\n> -4 °C is the minimum.\n"]) {
      expect(checkRetiredStageNames([{ rel: "skills/x/fq.md", text }]).hits).toEqual([]);
    }
  });

  test("a quoted paragraph's lazy continuation joins without its own marker", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/ql.md", text: "> Open the Phase\n4 delivery.\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("split across the line break");
  });

  test("a blank line or a new block opener breaks a quoted paragraph's lazy continuation", () => {
    for (const text of ["> Open the Phase\n\n4 delivery.\n", "> Open the Phase\n## 4 delivery.\n"]) {
      expect(checkRetiredStageNames([{ rel: "skills/x/ql2.md", text }]).hits).toEqual([]);
    }
  });

  test("a quoted bullet is a new block, not a stage run", () => {
    expect(checkRetiredStageNames([{ rel: "skills/x/r.md", text: "> Phase 2\n> - 4 checks passed\n" }]).hits).toEqual([]);
  });

  test("a mismatched backtick run is not a code span", () => {
    expect(findRetiredStageSpellings("Use ``--phase 6``` now.").length).toBeGreaterThan(0);
  });

  test("a json entity-escaped backtick is a character, not a delimiter", () => {
    const text = '{"prompt":"Use &#96;--phase 6&#96; here."}';
    expect(checkRetiredStageNames([{ rel: ".agents/skills/skills-routing-eval/a.json", text }]).hits.length).toBeGreaterThan(0);
  });

  test("a doubly escaped entity stays literal in a json prompt", () => {
    const text = '{"prompt":"Phase &amp;#52; here"}';
    expect(checkRetiredStageNames([{ rel: ".agents/skills/skills-routing-eval/a.json", text }]).hits).toEqual([]);
  });

  test("an interactive detail attribute is reader-visible text", () => {
    const html = '<html><body><svg><text>Review and CI</text><g data-node-sublabel="Phase 5"></g></svg></body></html>';
    expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits.length).toBeGreaterThan(0);
  });

  test("ordinary html prose outside the svg is judged", () => {
    const html = "<html><body><p>Then Phase 4 closes it.</p></body></html>";
    expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits.length).toBeGreaterThan(0);
  });

  test("a stage name split across an html source line break is judged", () => {
    const html = "<html><body><p>Then Phase\n4 delivery closes it.</p></body></html>";
    const result = checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain('"Phase 4"');
  });

  test("an inline tag inside an html stage name does not hide it", () => {
    const html = "<html><body><p>Then Pha<b>se</b> 4 closes it.</p></body></html>";
    const result = checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain('"Phase 4"');
  });

  test("block-level html tags still separate blocks", () => {
    const html = "<html><body><div>Phase</div><div>4 closes</div></body></html>";
    expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits).toEqual([]);
  });

  test("a quoted `>` in an attribute does not move the reported line", () => {
    const html = '<html><body>\n<p data-x="a>b"\n>Then Phase 5 closes it.</p>\n</body></html>';
    const result = checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain(":3 ");
  });

  test("an element whose name extends a block name joins instead of splitting", () => {
    const cases = [
      { rel: "assets/workflow.html", text: "<html><body><p>Phase <li-item>4</li-item> delivery closes it.</p></body></html>" },
      { rel: "assets/x.svg", text: "<svg><foreignObject><p>Phase <li-item>4</li-item> delivery</p></foreignObject></svg>" },
    ];
    for (const file of cases) {
      const result = checkRetiredStageNames([file]);
      expect(result.hits.length).toBe(1);
      expect(result.hits[0]).toContain('"Phase 4"');
    }
  });

  test("an html block reports the line its text starts on", () => {
    const html = "<html><body>\n<p>\n  Then Phase\n  4 delivery\n</p></body></html>";
    const result = checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain(":3 ");
  });

  test("a probe inside a multi-line html code element is exempt", () => {
    const html = "<html><body><p>Run <code>--phase\n6</code> now.</p></body></html>";
    expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits).toEqual([]);
  });

  test("a wrapped code probe still exempts, and an unspaced one reports", () => {
    for (const html of [
      "<html><body><p>Run <code>--phase\n  6</code> now.</p></body></html>",
      "<html><body><p>Run <code>--phase  6</code> now.</p></body></html>",
      "<html><body><p>Run <code>--phase\t6</code> now.</p></body></html>",
    ]) {
      expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits).toEqual([]);
    }
    const unspaced = checkRetiredStageNames([
      { rel: "assets/workflow.html", text: "<html><body><p>Run <code>--phase6</code> now.</p></body></html>" },
    ]);
    expect(unspaced.hits.length).toBe(1);
    expect(unspaced.hits[0]).toContain('"phase6"');
  });

  test("a code body spelled in the opening tag is not blanked in place", () => {
    const html = '<html><body><p><code title="--phase 6">--phase 6</code> is the probe.</p></body></html>';
    expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits).toEqual([]);
  });

  test("a dollar sequence in a code body does not expand", () => {
    const html = "<html><body><p><code>$` tail</code> then Phase 4.</p></body></html>";
    const result = checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain('"Phase 4"');
  });

  test("a code-wrapped retired stage name still reports", () => {
    const html = "<html><body><p><code>Phase 5</code></p></body></html>";
    expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits.length).toBeGreaterThan(0);
  });

  test("a quoted `>` inside a code element's opening tag does not hide a stage split", () => {
    const md = 'Then Phase<code data-x="a>b">--phase\n6</code> 4 delivery.\n';
    const result = checkRetiredStageNames([{ rel: "docs/x.md", text: md }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain(":2 ");
    expect(result.hits[0]).toContain('"Phase  4"');
  });

  test("neighbouring buttons do not join into one run", () => {
    const html = "<html><body><button>Phase</button><button>4 checks</button></body></html>";
    expect(checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]).hits).toEqual([]);
  });

  test("a button after inline text still reports its own label", () => {
    const html = "<html><body><p>Open<button>Phase 4</button></p></body></html>";
    const result = checkRetiredStageNames([{ rel: "assets/workflow.html", text: html }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain('"Phase 4"');
  });

  test("an entity-escaped stage number in an archify source decodes once", () => {
    const text = '{"label":"Phase &#52; close"}';
    expect(checkRetiredStageNames([{ rel: "assets/x.archify.json", text }]).hits.length).toBeGreaterThan(0);
    const doubled = '{"label":"Phase &amp;#52; close"}';
    expect(checkRetiredStageNames([{ rel: "assets/x.archify.json", text: doubled }]).hits).toEqual([]);
  });

  test("a fence in one json value does not hide a probe in the next", () => {
    const probe = RETIRED_STAGE_MACHINE_LITERALS[0];
    const text = `{"fixture":"Example:\\n\`\`\`\\n${probe}\\n\`\`\`","prompt":"Run ${probe} now."}`;
    expect(checkRetiredStageNames([{ rel: ".agents/skills/skills-routing-eval/a.json", text }]).hits.length).toBeGreaterThan(0);
  });

  test("a leading quote mark inside an unquoted fence is literal content", () => {
    const text = ["```text", "> transcript line", RETIRED_STAGE_MACHINE_LITERALS[0], "```"].join("\n");
    expect(checkRetiredStageNames([{ rel: "skills/x/i.md", text }]).hits).toEqual([]);
  });

  test("a quote-looking closer line stays content in an unquoted fence", () => {
    const text = ["```text", ">```", RETIRED_STAGE_MACHINE_LITERALS[0], "```"].join("\n");
    expect(checkRetiredStageNames([{ rel: "skills/x/k.md", text }]).hits).toEqual([]);
  });

  test("a literal escaped backslash does not open a fence", () => {
    const text = '{"prompt":"Example:\\\\n```\\\\n' + RETIRED_STAGE_MACHINE_LITERALS[0] + '"}';
    expect(checkRetiredStageNames([{ rel: ".agents/skills/skills-routing-eval/a.json", text }]).hits.length).toBeGreaterThan(0);
  });
});

describe("checkRetiredStageNames — fence tracking", () => {
  test("a tilde line inside a backtick fence does not close it", () => {
    const text = ["```text", "~~~", RETIRED_STAGE_MACHINE_LITERALS[1], "```", "prose " + RETIRED_STAGE_MACHINE_LITERALS[1]].join("\n");
    const result = checkRetiredStageNames([{ rel: "skills/x/a.md", text }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain(":5");
  });

  test("a short closer does not end a longer fence", () => {
    const text = ["````text", "```", RETIRED_STAGE_MACHINE_LITERALS[1], "````"].join("\n");
    expect(checkRetiredStageNames([{ rel: "skills/x/b.md", text }]).hits).toEqual([]);
  });

  test("a fence info string is judged as prose", () => {
    const result = checkRetiredStageNames([{ rel: "skills/x/c.md", text: "```Phase 4\nx\n```\n" }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain(":1");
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
    const result = checkRetiredStageNames([{ rel: "assets/workflow.svg", text: "<desc>Phase 6 close</desc>" }]);
    expect(result.hits.length).toBeGreaterThan(0);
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
  test("markdown lines report their file and line, and a fence state carries", () => {
    const result = checkRetiredStageNames([
      { rel: "skills/x/SKILL.md", text: "clean\n\nPhase 4 was here\n" },
      { rel: "skills/x/references/a.md", text: "```text\n" + RETIRED_STAGE_MACHINE_LITERALS[0] + "\n```\n" },
    ]);
    expect(result.filesScanned).toBe(2);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("skills/x/SKILL.md:3");
    expect(result.hits[0]).toContain("Phase 4");
  });

  test("diagram text is judged, and a clean diagram passes", () => {
    const dirty = checkRetiredStageNames([{ rel: "assets/workflow.svg", text: "<text>Phase 6 close</text>" }]);
    expect(dirty.hits.length).toBeGreaterThan(0);
    expect(dirty.hits[0]).toContain("assets/workflow.svg");
    const clean = checkRetiredStageNames([{ rel: "assets/workflow.svg", text: "<text>Phase 3 → close</text>" }]);
    expect(clean.hits).toEqual([]);
  });

  test("a foreignObject label reports the row that holds it, not the element start", () => {
    const svg = [
      "<svg>",
      '  <foreignObject x="0" y="0" width="10" height="10">',
      '    <div xmlns="http://www.w3.org/1999/xhtml">',
      "      <p>clean</p>",
      "      <p>Phase 4 here</p>",
      "    </div>",
      "  </foreignObject>",
      "</svg>",
    ].join("\n");
    const result = checkRetiredStageNames([{ rel: "assets/x.svg", text: svg }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain("assets/x.svg:5");
  });

  test("a label split by a multi-line comment is still the word a reader sees", () => {
    for (const text of ["<text>Pha<!--\n-->se 4</text>", "<text>Pha<!--\n  note\n-->se 4</text>"]) {
      const result = checkRetiredStageNames([{ rel: "assets/x.svg", text }]);
      expect(result.hits.length).toBe(1);
      expect(result.hits[0]).toContain('"Phase 4"');
    }
  });

  test("a commented-out diagram label is invisible, in an element body and in embedded HTML", () => {
    for (const text of [
      "<text><!-- Phase 4 --></text>",
      '<svg><foreignObject><div><p><!-- Phase 4 --></p></div></foreignObject></svg>',
      '<svg><foreignObject><div><p><!--\nPhase 4\n--></p></div></foreignObject></svg>',
    ]) {
      expect(checkRetiredStageNames([{ rel: "assets/x.svg", text }]).hits).toEqual([]);
    }
  });

  test("a visible label beside a comment still reports", () => {
    for (const text of [
      '<svg><foreignObject><div><p><!-- note -->Phase 4</p></div></foreignObject></svg>',
      '<svg><foreignObject><div><p>Phase<!-- note --> 4</p></div></foreignObject></svg>',
      '<svg><foreignObject><div><p>Pha<!-- note -->se 4</p></div></foreignObject></svg>',
    ]) {
      const result = checkRetiredStageNames([{ rel: "assets/x.svg", text }]);
      expect(result.hits.length).toBe(1);
      expect(result.hits[0]).toContain('"Phase 4"');
    }
  });

  test("a break tag in embedded HTML keeps the space it renders", () => {
    for (const br of ["<br>", "<br/>", "<br />"]) {
      const svg = `<svg><foreignObject><div><p>section${br}5.1</p></div></foreignObject></svg>`;
      const result = checkRetiredStageNames([{ rel: "assets/x.svg", text: svg }]);
      expect(result.hits.length).toBe(1);
      expect(result.hits[0]).toContain('"section 5.1"');
    }
  });

  test("a source line break inside embedded HTML keeps the space it renders", () => {
    const svg = "<svg><foreignObject><div><p>section\n5.1</p></div></foreignObject></svg>";
    const result = checkRetiredStageNames([{ rel: "assets/x.svg", text: svg }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain('"section 5.1"');
  });

  test("a json case corpus is read as full text", () => {
    const result = checkRetiredStageNames([{ rel: ".agents/skills/skills-routing-eval/a.json", text: '{"prompt":"Phase 4 closes"}' }]);
    expect(result.hits.length).toBeGreaterThan(0);
  });

  test("a single-quoted detail attribute is reader-visible text", () => {
    for (const text of [
      "<svg><g data-node-label='Phase 5'></g></svg>",
      "<svg><g data-edge-sublabel='Phase 4 now'></g></svg>",
      '<svg><g data-node-sublabel="Phase 5"></g></svg>',
    ]) {
      const result = checkRetiredStageNames([{ rel: "assets/x.svg", text }]);
      expect(result.hits.length).toBe(1);
      expect(result.hits[0]).toMatch(/"Phase [45]/);
    }
  });

  test("a single-quoted attribute value does not swallow the next node's label", () => {
    const svg = "<svg><g data-node-label='clean'></g><text>Phase 5</text></svg>";
    const result = checkRetiredStageNames([{ rel: "assets/x.svg", text: svg }]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain('"Phase 5"');
  });

  test("a separate-control element splits a run in page prose", () => {
    for (const html of [
      "<html><body><select><option>Phase</option><option>4 checks</option></select></body></html>",
      "<html><body><details><summary>Phase</summary><p>4 checks</p></details></body></html>",
      "<html><body><fieldset>Phase</fieldset><fieldset>4 checks</fieldset></body></html>",
    ]) {
      expect(checkRetiredStageNames([{ rel: "assets/x.html", text: html }]).hits).toEqual([]);
    }
  });

  test("a separate-control element splits a run in embedded HTML", () => {
    for (const text of [
      "<svg><foreignObject><option>Phase</option><option>4 checks</option></foreignObject></svg>",
      "<svg><foreignObject><summary>Phase</summary><summary>4 checks</summary></foreignObject></svg>",
      "<svg><foreignObject><textarea>Phase</textarea><textarea>4 checks</textarea></foreignObject></svg>",
    ]) {
      expect(checkRetiredStageNames([{ rel: "assets/x.svg", text }]).hits).toEqual([]);
    }
  });

  test("an inline element still joins its neighbours", () => {
    const result = checkRetiredStageNames([
      { rel: "assets/x.html", text: "<html><body><p>Then Pha<span>se</span> 4 closes it.</p></body></html>" },
    ]);
    expect(result.hits.length).toBe(1);
    expect(result.hits[0]).toContain('"Phase 4"');
  });
});

describe("readRetiredStageCorpus — Guard 16 scope", () => {
  test("only tracked prompt-face text is read, and own-process skills are exempt", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-retired-stage-"));
    try {
      const write = (rel: string, text: string): void => {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), text, "utf8");
      };
      const skill = `${RETIRED_STAGE_ROOTS[0]}example/SKILL.md`;
      const ownProcess = `${RETIRED_STAGE_OWN_PROCESS[0]}SKILL.md`;
      write(skill, "Phase 4\n");
      write(ownProcess, "Phase 4\n");
      write("scripts/notes.md", "Phase 4\n");
      write("assets/diagram.svg", "<text>Phase 4</text>\n");
      write("assets/nested/diagram.svg", "<text>Phase 4</text>\n");
      const tracked = new Set([skill, ownProcess, "scripts/notes.md", "assets/diagram.svg", "assets/nested/diagram.svg"]);
      const read = readRetiredStageCorpus(dir, tracked);
      expect(read.readFailures).toEqual([]);
      expect(read.files.map((file) => file.rel).sort()).toEqual([skill, "assets/diagram.svg"].sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("RETIRED_STAGE_ROOTS includes agy/ and packages/opencode-v2/agents/", () => {
    expect(RETIRED_STAGE_ROOTS).toContain("agy/");
    expect(RETIRED_STAGE_ROOTS).toContain("packages/opencode-v2/agents/");
  });

  test("an unreadable tracked file returns a named row, never a silent skip", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-retired-stage-read-"));
    try {
      const read = readRetiredStageCorpus(dir, new Set([`${RETIRED_STAGE_ROOTS[0]}gone/SKILL.md`]));
      expect(read.files).toEqual([]);
      expect(read.readFailures.length).toBe(1);
      expect(read.readFailures[0]).toContain("Guard 16 retired-stage-name corpus read");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("checkVerifyVerdictsParity — Guard 17 VERIFICATION_VERDICTS parity", () => {
  const REPO_ROOT = join(import.meta.dir, "..");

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
    const dir = mkdtempSync(join(tmpdir(), "drift-verify-cadences-"));
    try {
      const rel = "packages/cli/web-view/locale.ts";
      const omitted = VERIFICATION_CADENCES[VERIFICATION_CADENCES.length - 1];
      const included = VERIFICATION_CADENCES.slice(0, -1);
      mkdirSync(join(dir, rel, ".."), { recursive: true });
      writeFileSync(
        join(dir, rel),
        `verdicts: ${VERIFICATION_VERDICTS.join(" ")}\ncadences: ${included.join(" ")}\n`,
        "utf8",
      );
      const result = checkVerifyVerdictsParity(dir, { files: [rel], cadenceFiles: [rel] });
      expect(result.cadencesChecked).toBe(VERIFICATION_CADENCES.length);
      expect(result.failures.length).toBe(1);
      expect(result.failures[0]).toContain("VERIFICATION_CADENCES");
      expect(result.failures[0]).toContain(`"${omitted}"`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("missing file and missing verdict token each fail with actionable recovery", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-verify-verdicts-"));
    try {
      const partial = VERIFY_VERDICT_PARITY_FILES[0];
      const missingFile = VERIFY_VERDICT_PARITY_FILES[1];
      const omitted = VERIFICATION_VERDICTS[VERIFICATION_VERDICTS.length - 1];
      const included = VERIFICATION_VERDICTS.slice(0, -1);
      mkdirSync(join(dir, partial, ".."), { recursive: true });
      writeFileSync(join(dir, partial), `Verdicts: ${included.join(" | ")}\n`, "utf8");

      const result = checkVerifyVerdictsParity(dir, { files: [partial, missingFile] });
      expect(result.failures.length).toBe(2);
      expect(result.failures[0]).toContain(partial);
      expect(result.failures[0]).toContain(`"${omitted}"`);
      expect(result.failures[0]).toContain("packages/engine/src/domains/workflow/verification.ts");
      expect(result.failures[1]).toContain(missingFile);
      expect(result.failures[1]).toContain("missing or unreadable");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("verdict tokens require token boundaries rather than substring matches", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-verify-verdicts-boundary-"));
    try {
      const rel = "skills/example/verifier.md";
      mkdirSync(join(dir, rel, ".."), { recursive: true });
      writeFileSync(join(dir, rel), `Verdicts: not-${VERIFICATION_VERDICTS.join(" ")}\n`, "utf8");

      const result = checkVerifyVerdictsParity(dir, { files: [rel] });
      expect(result.failures.length).toBe(1);
      expect(result.failures[0]).toContain(`"${VERIFICATION_VERDICTS[0]}"`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("checkOrcheCarrierParity — Guard 18 orche carrier parity", () => {
  const REPO_ROOT = join(import.meta.dir, "..");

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
    const dir = mkdtempSync(join(tmpdir(), "drift-orche-carriers-"));
    try {
      const write = (rel: string, text: string): void => {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), text, "utf8");
      };
      write(ORCH_CARRIERS_DOC, "## Alpha\n## Beta\n## Beta-Core (`bc`)\n");
      write(
        "README.md",
        [
          "### Cross-Session `orche` Channels",
          "",
          "| Channel | Kind |",
          "| --- | --- |",
          "| **Alpha (`alpha`)** | mux |",
          "| **Devin Cloud** | cloud |",
          "| **dsh Agent Teams (`dsh`)** | native |",
          "",
        ].join("\n"),
      );
      write(
        "README_CN.md",
        [
          "### 跨会话 `orche` 渠道",
          "",
          "| 渠道 | 类型 |",
          "| --- | --- |",
          "| **Alpha（`alpha`）** | mux |",
          "| **Beta（`beta` / `beta-core`）** | mux |",
          "",
        ].join("\n"),
      );
      const result = checkOrcheCarrierParity(dir);
      expect(result.failures.some((f) => f.includes('README.md:6') && f.includes('"devin cloud"'))).toBe(true);
      expect(result.failures.some((f) => f.includes('README.md:7') && f.includes('"dsh"'))).toBe(true);
      expect(result.failures.some((f) => f.includes("README.md omits declared carrier(s)") && f.includes('"beta"'))).toBe(true);
      expect(result.failures.some((f) => f.includes("README_CN.md"))).toBe(false);

      write("README_CN.md", "# No channels heading\n");
      const missingHeading = checkOrcheCarrierParity(dir, { readmes: ["README_CN.md"] });
      expect(missingHeading.failures.length).toBe(1);
      expect(missingHeading.failures[0]).toContain("missing the");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("checkUserFacingDocReferences — Guard 20 user-facing doc references", () => {
  const REPO_ROOT = join(import.meta.dir, "..");
  const inventory = () => {
    const { cliCommands, failures } = buildCanonicalCommandInventory(REPO_ROOT);
    expect(failures).toEqual([]);
    const { binNames, failures: binFailures } = readDeclaredBins(join(REPO_ROOT, "packages/cli/package.json"));
    expect(binFailures).toEqual([]);
    return { cliCommands, binNames };
  };
  const writeRepo = (dir: string, install: string, packageReadme = ""): void => {
    for (const rel of [
      "README.md",
      "README_CN.md",
      "CONCEPTS.md",
      "docs/commands.md",
      "docs/runtime-reference.md",
      "docs/reusable-lint-workflow.md",
    ]) {
      mkdirSync(join(dir, rel, ".."), { recursive: true });
      writeFileSync(join(dir, rel), "", "utf8");
    }
    mkdirSync(join(dir, "packages/sample"), { recursive: true });
    mkdirSync(join(dir, "packages/dsh/bundle"), { recursive: true });
    mkdirSync(join(dir, "packages/dsh/workflows"), { recursive: true });
    mkdirSync(join(dir, "packages/dsh/docs"), { recursive: true });
    mkdirSync(join(dir, "scripts"), { recursive: true });
    writeFileSync(
      join(dir, TOOL_ADMISSION_MANIFEST),
      readFileSync(join(REPO_ROOT, TOOL_ADMISSION_MANIFEST), "utf8"),
      "utf8",
    );
    writeFileSync(join(dir, "INSTALL.md"), install, "utf8");
    writeFileSync(join(dir, "packages/sample/README.md"), packageReadme, "utf8");
    writeFileSync(join(dir, "packages/dsh/bundle/README.md"), "", "utf8");
    writeFileSync(join(dir, "packages/dsh/workflows/README.md"), "", "utf8");
    writeFileSync(join(dir, "packages/dsh/docs/DETAIL.md"), "", "utf8");
    writeFileSync(join(dir, "docs/migration-5.0.md"), "`mstar report` `mstar_report` `store init --discard-legacy`\n", "utf8");
    writeFileSync(join(dir, "CHANGELOG.md"), "`mstar report` `mstar_report` `store init --discard-legacy`\n", "utf8");
  };

  test("native host tool admission manifest is dynamic and fails closed when missing or invalid", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-manifest-"));
    try {
      writeRepo(dir, "`mstar_custom_host`\n");
      const missingBefore = checkUserFacingDocReferences(dir, inventory());
      expect(missingBefore.failures.some((row) => row.includes("mstar_custom_host"))).toBe(true);

      writeFileSync(
        join(dir, TOOL_ADMISSION_MANIFEST),
        JSON.stringify({ records: [{ id: "mstar_custom_host" }] }),
        "utf8",
      );
      expect(checkUserFacingDocReferences(dir, inventory()).failures).toEqual([]);

      writeFileSync(join(dir, TOOL_ADMISSION_MANIFEST), "{not-json", "utf8");
      const corrupt = checkUserFacingDocReferences(dir, inventory());
      expect(corrupt.failures.length).toBe(1);
      expect(corrupt.failures[0]).toContain(TOOL_ADMISSION_MANIFEST);

      rmSync(join(dir, TOOL_ADMISSION_MANIFEST));
      expect(readNativeHostToolNames(dir).failures[0]).toContain(TOOL_ADMISSION_MANIFEST);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("dsh bundle, workflows, and DETAIL docs are included in Guard 20 scans", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-dsh-docs-"));
    try {
      writeRepo(dir, "");
      writeFileSync(join(dir, "packages/dsh/bundle/README.md"), "`mstar report`\n", "utf8");
      writeFileSync(join(dir, "packages/dsh/workflows/mstar-demo-flow.js"), "", "utf8");
      writeFileSync(
        join(dir, "packages/dsh/workflows/README.md"),
        "Throws `mstar-demo-flow missing args`.\n`mstar-unknown-flow missing args`\n`mstar_report`\n",
        "utf8",
      );
      writeFileSync(join(dir, "packages/dsh/docs/DETAIL.zh.md"), "`skill.lint`\n", "utf8");
      const result = checkUserFacingDocReferences(dir, inventory());
      expect(result.failures.some((row) => row.includes("packages/dsh/bundle/README.md:1"))).toBe(true);
      expect(result.failures.some((row) => row.includes("packages/dsh/workflows/README.md:1"))).toBe(false);
      expect(result.failures.some((row) => row.includes("packages/dsh/workflows/README.md:2"))).toBe(true);
      expect(result.failures.some((row) => row.includes("packages/dsh/workflows/README.md:3"))).toBe(true);
      expect(result.failures.some((row) => row.includes("packages/dsh/docs/DETAIL.zh.md:1"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("retired CLI, MCP, dotted command ids, and flags fail with file and line", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-"));
    try {
      writeRepo(dir, [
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
      ].join("\n"));
      const result = checkUserFacingDocReferences(dir, inventory());
      for (const token of ["mstar report", "mstar-harness report", "mstar_report", "skill.lint", "qc.validate-report", "--discard-legacy", "plugin validate"]) {
        expect(result.failures.some((row) => row.includes(token))).toBe(true);
      }
      expect(result.failures.some((row) => row.includes("INSTALL.md:2"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4") && row.includes("mstar report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:10"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("live references pass and only the INSTALL 5-series retired table is excluded", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-"));
    try {
      writeRepo(dir, [
        "# Install",
        "`mstar harness report`",
        "`npx -y @mstar-harness/cli@6.0.0 harness report`",
        "`mstar_harness`",
        "`plan.status`",
        "```bash",
        "mstar status validate",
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
      ].join("\n"), "`mstar_plan_bind`, `mstar_execution_clear`, and `mstar_coordinator` are native host tools.");
      const result = checkUserFacingDocReferences(dir, inventory());
      expect(result.filesScanned).toBeGreaterThan(0);
      expect(result.failures).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("current guidance after the retired table is still scanned", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-"));
    try {
      writeRepo(dir, [
        "## Upgrading from the 5-series",
        "| Retired (5-series) | Current (6-series) |",
        "| --- | --- |",
        "| `mstar report` | `mstar harness report` |",
        "## Report command",
        "`mstar report`",
      ].join("\n"));
      const result = checkUserFacingDocReferences(dir, inventory());
      expect(result.failures).toEqual([expect.stringContaining("INSTALL.md:6")]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("quoted npx, prefixed MCP names, argument dotted ids, pipelines, and suffix negation are handled", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-"));
    try {
      writeRepo(dir, [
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
      ].join("\n"));
      const result = checkUserFacingDocReferences(dir, inventory());
      expect(result.failures.some((row) => row.includes("INSTALL.md:1") && row.includes("mstar report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:3") && row.includes("skill.lint"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:5"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:6"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:7") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:8") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:10") && row.includes("mstar report"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("bounded negation verbs are accepted without masking unrelated clauses", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-"));
    try {
      writeRepo(dir, [
        "Never use `mstar_report`.",
        "Do not call `mstar_report`.",
        "Do not run `store init --discard-legacy`.",
        "Do not use the `mstar_report` tool.",
        "The `status` view is no longer live. Pass --discard-legacy only for legacy inputs.",
      ].join("\n"));
      const result = checkUserFacingDocReferences(dir, inventory());
      expect(result.failures.some((row) => row.includes("INSTALL.md:1"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:3"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:5") && row.includes("--discard-legacy"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("unrelated negation words do not mask retired names or flags", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-"));
    try {
      writeRepo(dir, [
        "The runtime exposes no alias for `mstar_report`.",
        "The runtime exposes no alias for `store init --discard-legacy`.",
        "Do not use `mstar_report`.",
        "The server publishes no `mstar_store` tool.",
      ].join("\n"));
      const result = checkUserFacingDocReferences(dir, inventory());
      expect(result.failures.some((row) => row.includes("INSTALL.md:1") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2") && row.includes("--discard-legacy"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:3"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("token-local negation does not mask other mentions and shell lines scan every command", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard20-"));
    try {
      writeRepo(dir, [
        "Use `--no-cache` before `mstar_report`.",
        "Do not use `mstar_report`.",
        "```bash",
        "mstar status validate && mstar report",
        "```",
      ].join("\n"));
      const result = checkUserFacingDocReferences(dir, inventory());
      expect(result.failures.some((row) => row.includes("INSTALL.md:1") && row.includes("mstar_report"))).toBe(true);
      expect(result.failures.some((row) => row.includes("INSTALL.md:2"))).toBe(false);
      expect(result.failures.some((row) => row.includes("INSTALL.md:4") && row.includes("mstar report"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
  const REPO_ROOT = join(import.meta.dir, "..");

  test("shipped repository has no broken docs/adr/proposed citations in non-test source", () => {
    const result = checkProposedAdrCodeCitations(REPO_ROOT);
    expect(result.filesScanned).toBeGreaterThan(0);
    expect(result.failures).toEqual([]);
  });

  test("existing proposed ADR passes, missing citation fails, and test fixtures are ignored", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-proposed-adr-"));
    try {
      const write = (rel: string, text: string): void => {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), text, "utf8");
      };
      const realAdr = ["docs", "adr", "proposed", "real.md"].join("/");
      const missingAdr = ["docs", "adr", "proposed", "missing.md"].join("/");
      const fakeFixtureAdr = ["docs", "adr", "proposed", "synthetic.md"].join("/");
      write(realAdr, "# Real\n");
      write("packages/sample/src/good.ts", `// see ${realAdr}\nexport const ok = true;\n`);
      write("packages/sample/src/good.test.ts", `const fixture = "${fakeFixtureAdr}";\n`);
      write("packages/sample/src/good.spec.ts", `const fixture = "${fakeFixtureAdr}";\n`);
      write("packages/sample/src/good.generated.ts", `const fixture = "${fakeFixtureAdr}";\n`);
      write("packages/sample/src/dist/bundle.js", `const fixture = "${fakeFixtureAdr}";\n`);
      write("scripts/drift-lint.ts", `const pattern = "${fakeFixtureAdr}";\n`);
      write("scripts/bad.ts", `// see ${missingAdr}\nexport const bad = false;\n`);

      const result = checkProposedAdrCodeCitations(dir);
      expect(result.citationsChecked).toBe(2);
      expect(result.failures.length).toBe(1);
      expect(result.failures[0]).toContain("scripts/bad.ts:1");
      expect(result.failures[0]).toContain(missingAdr);
      expect(result.failures[0]).toContain("update the citation to an existing docs/adr/ file");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runParagraphAnchoringGuard — Guard 11 reuses Guard 8 sourceText map", () => {
  test("judges supplied sourceText without re-reading disk and falls back for missing entries", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-guard11-reuse-"));
    try {
      const skillRel = "skills/sample/SKILL.md";
      const untrackedRel = "skills/sample/untracked.md";
      mkdirSync(join(dir, "skills/sample"), { recursive: true });
      writeFileSync(join(dir, skillRel), "# Sample\n\nline one\nline two\n", "utf8");
      writeFileSync(join(dir, untrackedRel), "# Untracked\n\nfirst line\nsecond line\n", "utf8");

      const cachedSingleLine = new Map<string, string>([
        [skillRel, "# Sample\n\nline one line two\n"],
      ]);
      const reused = runParagraphAnchoringGuard(dir, [skillRel, untrackedRel], cachedSingleLine);
      expect(reused).toEqual({
        filesChecked: 2,
        violations: [{ file: untrackedRel, startLine: 3, endLine: 4 }],
      });

      const memoryOnlyRel = "skills/sample/memory-only.md";
      const cachedWrapped = new Map<string, string>([
        [memoryOnlyRel, "# Memory\n\nwrapped one\nwrapped two\n"],
      ]);
      expect(runParagraphAnchoringGuard(dir, [memoryOnlyRel], cachedWrapped)).toEqual({
        filesChecked: 1,
        violations: [{ file: memoryOnlyRel, startLine: 3, endLine: 4 }],
      });

      expect(runParagraphAnchoringGuard(dir, [skillRel]).violations).toEqual([
        { file: skillRel, startLine: 3, endLine: 4 },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Guard 21 dispatch-matrix-parity", () => {
  const REPO_ROOT = join(import.meta.dir, "..");
  const leafCount = CANONICAL_ROLE_IDS.length;
  const canonicalRoleSet = new Set(CANONICAL_ROLE_IDS);
  const expectedIdentities = Object.keys(DISPATCH_MATRIX).filter((id) => !canonicalRoleSet.has(id));

  function writeMatrixDoc(dir: string, rows: string[]): void {
    const abs = join(dir, DISPATCH_MATRIX_DOC);
    mkdirSync(join(abs, ".."), { recursive: true });
    const content = [
      "## Layer 0 identity × permission matrix",
      "",
      "| Identity | May launch / dispatch | Product feature branch |",
      "|---|---|---|",
      ...rows,
      "",
    ].join("\n");
    writeFileSync(abs, content, "utf8");
  }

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

  test("passes against shipped skills/mstar-dispatch-gates/SKILL.md and DISPATCH_MATRIX", () => {
    const result = checkDispatchMatrixParity(REPO_ROOT);
    expect(result.identitiesChecked).toBe(expectedIdentities.length);
    expect(result.leafRoleCount).toBe(leafCount);
    expect(result.failures).toEqual([]);
  });

  test("fails when pm row falsely claims + mgr or mentions mgr without negating it", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(
        dir,
        validRows({ pm: `| \`pm\` / \`pm-iteration\` | \`${leafCount} canonical leaf roles\` + \`mgr\` | yes |` }),
      );
      const granted = checkDispatchMatrixParity(dir);
      expect(granted.failures.length).toBeGreaterThan(0);
      expect(granted.failures.join("\n")).toContain('row "pm"');
      expect(granted.failures.join("\n")).toContain('claims "+ mgr"');

      writeMatrixDoc(
        dir,
        validRows({ pm: `| \`pm\` / \`pm-iteration\` | \`${leafCount} canonical leaf roles\` (also \`mgr\`) | yes |` }),
      );
      const unnegated = checkDispatchMatrixParity(dir);
      expect(unnegated.failures.length).toBeGreaterThan(0);
      expect(unnegated.failures.join("\n")).toContain('row "pm"');
      expect(unnegated.failures.join("\n")).toContain('without negating it');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when orchestr row omits mgr or negates mgr", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      const omitRow = "| `orche` | `" + leafCount + " canonical leaf roles` | no |";
      writeMatrixDoc(dir, validRows({ orche: omitRow }));
      const omitted = checkDispatchMatrixParity(dir);
      expect(omitted.failures.length).toBeGreaterThan(0);
      expect(omitted.failures.join("\n")).toContain('row "orche"');
      expect(omitted.failures.join("\n")).toContain('must allow "+ `mgr`"');

      const negateRow = "| `orche` | `" + leafCount + " canonical leaf roles` (NOT `mgr`) | no |";
      writeMatrixDoc(dir, validRows({ orche: negateRow }));
      const negated = checkDispatchMatrixParity(dir);
      expect(negated.failures.length).toBeGreaterThan(0);
      expect(negated.failures.join("\n")).toContain('row "orche"');
      expect(negated.failures.join("\n")).toContain('must allow "+ `mgr`"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when orche row puts + mgr only inside parenthetical notes", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(
        dir,
        validRows({
          orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` (e.g., + \`mgr\`, parallel \`pm\`) | no |`,
        }),
      );
      const result = checkDispatchMatrixParity(dir);
      expect(result.failures.length).toBeGreaterThan(0);
      expect(result.failures.join("\n")).toContain('row "orche"');
      expect(result.failures.join("\n")).toContain('must allow "+ `mgr`"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when drt row claims leaf roles instead of none", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(
        dir,
        validRows({ drt: `| \`drt\` | \`${leafCount} canonical leaf roles\` | scoped unit only |` }),
      );
      const result = checkDispatchMatrixParity(dir);
      expect(result.failures.length).toBeGreaterThan(0);
      expect(result.failures.join("\n")).toContain('row "drt"');
      expect(result.failures.join("\n")).toContain('must declare "none"');
      expect(result.failures.join("\n")).toContain("claims canonical leaf roles");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when pm+orche row is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(dir, validRows({ "pm+orche": null }));
      const result = checkDispatchMatrixParity(dir);
      expect(result.failures.length).toBeGreaterThan(0);
      expect(result.failures.join("\n")).toContain('missing row for DISPATCH_MATRIX identity "pm+orche"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when canonical leaf role count disagrees with CANONICAL_ROLE_IDS.length", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    const wrongCount = leafCount + 1;
    try {
      writeMatrixDoc(
        dir,
        validRows({ mgr: `| \`mgr\` | \`${wrongCount} canonical leaf roles\` (NOT \`mgr\`) | no |` }),
      );
      const result = checkDispatchMatrixParity(dir);
      expect(result.failures.length).toBeGreaterThan(0);
      expect(result.failures.join("\n")).toContain(`declares "${wrongCount} canonical leaf roles"`);
      expect(result.failures.join("\n")).toContain(`CANONICAL_ROLE_IDS has ${leafCount} entries`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when matrix table documents an unexpected identity row", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(dir, [...validRows(), "| `shadow-lead` | none | no |"]);
      const result = checkDispatchMatrixParity(dir);
      expect(result.failures.length).toBeGreaterThan(0);
      expect(result.failures.join("\n")).toContain('unexpected row for identity "shadow-lead"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when a row claims an explicit non-mgr non-canonical + target outside parenthetical notes", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(
        dir,
        validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` + \`mgr\` + \`orche\` (parallel \`pm\`) | no |` }),
      );
      const extraOrche = checkDispatchMatrixParity(dir);
      expect(extraOrche.failures.length).toBeGreaterThan(0);
      expect(extraOrche.failures.join("\n")).toContain('row "orche"');
      expect(extraOrche.failures.join("\n")).toContain('claims "+ orche"');

      writeMatrixDoc(
        dir,
        validRows({ drt: "| `drt` | none + `pm-iteration` (zero delegation) | scoped unit only |" }),
      );
      const drtExtra = checkDispatchMatrixParity(dir);
      expect(drtExtra.failures.length).toBeGreaterThan(0);
      expect(drtExtra.failures.join("\n")).toContain('row "drt"');
      expect(drtExtra.failures.join("\n")).toContain('claims "+ pm-iteration"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("recognizes 'no mgr' and 'excluding mgr' as negations of mgr", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(
        dir,
        validRows({
          pm: `| \`pm\` / \`pm-iteration\` | \`${leafCount} canonical leaf roles\` (no \`mgr\`) | yes |`,
          mgr: `| \`mgr\` | \`${leafCount} canonical leaf roles\` (excluding \`mgr\`) | no |`,
        }),
      );
      const ok = checkDispatchMatrixParity(dir);
      expect(ok.failures).toEqual([]);

      writeMatrixDoc(
        dir,
        validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` + \`mgr\` (no \`mgr\`) | no |` }),
      );
      const negatedNo = checkDispatchMatrixParity(dir);
      expect(negatedNo.failures.join("\n")).toContain('must allow "+ `mgr`"');

      writeMatrixDoc(
        dir,
        validRows({ orche: `| \`orche\` | \`${leafCount} canonical leaf roles\` + \`mgr\` (excluding \`mgr\`) | no |` }),
      );
      const negatedExcluding = checkDispatchMatrixParity(dir);
      expect(negatedExcluding.failures.join("\n")).toContain('must allow "+ `mgr`"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails when a row claims canonical leaf roles after DISPATCH_MATRIX narrows below all canonical roles", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-dispatch-matrix-"));
    try {
      writeMatrixDoc(dir, validRows());
      const narrowedMatrix: Record<string, readonly string[]> = {
        ...DISPATCH_MATRIX,
        pm: CANONICAL_ROLE_IDS.slice(1),
      };
      const result = checkDispatchMatrixParity(dir, { matrix: narrowedMatrix });
      expect(result.failures.length).toBeGreaterThan(0);
      expect(result.failures.join("\n")).toContain('row "pm"');
      expect(result.failures.join("\n")).toContain(`only ${leafCount - 1} of ${leafCount}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Guard 22 terminology consistency", () => {
  const REPO_ROOT = join(import.meta.dir, "..");

  function writeDoc(dir: string, relPath: string, content: string): void {
    const abs = join(dir, relPath);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }

  test("passes against shipped repository files", () => {
    const result = checkTerminologyConsistency(REPO_ROOT);
    expect(result.filesScanned).toBeGreaterThan(0);
    expect(result.failures).toEqual([]);
  });

  test("flags retired terminology across skills and active docs", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-terminology-"));
    try {
      writeDoc(
        dir,
        "skills/sample/SKILL.md",
        [
          "The middle-layer lead coordinates work.",
          "File a Layer 2 issue for follow-up.",
          "Track Layer 2 plan-scoped issues here.",
          "Use the pm-iteration identity for loops.",
          "Entry selects the `pm-iteration` identity.",
        ].join("\n"),
      );
      writeDoc(dir, "README.md", "Return Blocked to pm when stuck.");
      writeDoc(dir, "docs/runtime-reference.md", "Escalate Blocked to the owning mgr / pm on conflict.");
      writeDoc(
        dir,
        "docs/specs/sample.md",
        [
          "Blocked -> mgr or Blocked 时回报 mgr",
          "Return Blocked not to mgr but to pm.",
          "Return Blocked to pm, never to mgr.",
          "If not done return Blocked to pm.",
        ].join("\n"),
      );
      writeDoc(dir, "rules/mstar-entry.mdc", "Closure: lead");

      const result = checkTerminologyConsistency(dir);
      const joined = result.failures.join("\n");
      expect(result.failures.length).toBe(12);
      expect(joined).toContain("skills/sample/SKILL.md:1 [middle-layer]");
      expect(joined).toContain("skills/sample/SKILL.md:2 [layer-2-issue]");
      expect(joined).toContain("skills/sample/SKILL.md:3 [layer-2-issue]");
      expect(joined).toContain("skills/sample/SKILL.md:4 [pm-iteration-identity]");
      expect(joined).toContain("skills/sample/SKILL.md:5 [pm-iteration-identity]");
      expect(joined).toContain("README.md:1 [blocked-to-lead]");
      expect(joined).toContain("docs/runtime-reference.md:1 [blocked-to-lead]");
      expect(joined).toContain("docs/specs/sample.md:1 [blocked-to-lead]");
      expect(joined).toContain("docs/specs/sample.md:2 [blocked-to-lead]");
      expect(joined).toContain("docs/specs/sample.md:3 [blocked-to-lead]");
      expect(joined).toContain("docs/specs/sample.md:4 [blocked-to-lead]");
      expect(joined).toContain("rules/mstar-entry.mdc:1 [closure-lead]");
      expect(joined).toContain("(see CONCEPTS.md § Identity and entry vocabulary)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("exempts CONCEPTS.md Retired terms section while checking other sections", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-terminology-"));
    try {
      writeDoc(
        dir,
        "CONCEPTS.md",
        [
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
      );

      const result = checkTerminologyConsistency(dir);
      expect(result.failures.length).toBe(1);
      expect(result.failures[0]).toContain("CONCEPTS.md:14 [middle-layer]");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignores excluded historical paths", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-terminology-"));
    try {
      const legacy = "middle-layer lead tracks Layer 2 issues and Closure: lead; Blocked to pm.";
      writeDoc(dir, "CHANGELOG.md", legacy);
      writeDoc(dir, ".changes/unreleased/x.md", legacy);
      writeDoc(dir, "docs/adr/x.md", legacy);
      writeDoc(dir, "docs/migration-6.0.md", legacy);

      const result = checkTerminologyConsistency(dir);
      expect(result.filesScanned).toBe(0);
      expect(result.failures).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("passes on canonical replacements", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-terminology-"));
    try {
      writeDoc(
        dir,
        "skills/sample/SKILL.md",
        [
          "The non-delivery orchestration lead coordinates work.",
          "File plan-scoped issues for follow-up.",
          "Use pm identity via the pm-iteration entry.",
          "Return Blocked to the dispatcher when stuck.",
          "Return Blocked to the dispatcher (never to pm).",
          "Never return Blocked → pm.",
          "Do not return Blocked -> mgr.",
          "A leaf MUST NOT return Blocked to pm.",
          "Never report Blocked to pm.",
          "Never directly return Blocked to pm.",
          "Blocked tasks escalate to pm-iteration when multi-plan.",
          "Closure: layer0",
        ].join("\n"),
      );

      const result = checkTerminologyConsistency(dir);
      expect(result.filesScanned).toBe(1);
      expect(result.failures).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
