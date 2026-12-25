/**
 * mstarc.test.ts -- linear binding section: additive parse + validation
 * (binding-config plan Task 1).
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ARCHITECTURE_SECTION,
  ArchitectureConfigError,
  HarnessLayoutKeyRetiredError,
  LANGUAGE_SECTION,
  LanguageConfigError,
  LINEAR_SECTION,
  MSTARC_ARCHITECTURE_DENY_IMPORT_KEY,
  MSTARC_NOTES_DIR_KEY,
  MSTARC_PROCESS_LANG_KEY,
  MSTARC_TESTING_ACCRETION_RATIO_KEY,
  MSTARC_TESTING_BLOATED_FILE_GROWTH_KEY,
  MSTARC_TESTING_INVARIANT_PATHS_KEY,
  MSTARC_TESTING_MAX_TEST_FILE_LINES_KEY,
  MSTARC_TESTING_MAX_TEST_TO_PROD_RATIO_KEY,
  MSTARC_TESTING_RATCHET_KEY,
  MSTARC_TESTING_TWIN_FILE_KEY,
  MSTARC_TRACKED_LANG_KEY,
  PROCESS_LANGUAGES,
  TESTING_RATCHET_MODES,
  TESTING_SECTION,
  TestingConfigError,
  TRACKED_LANGUAGES,
  loadMstarc,
  parseDenyImportRule,
  parseLinearBinding,
  parseMstarc,
  readRepoLinearBinding,
  resolveRepoRoot,
} from "./mstarc.js";

const VALID_LINEAR = ["[linear]", "enabled=true", "mode=mirror", "workspace=acme", "team=eng"].join("\n");

describe("parseMstarc [linear] collection", () => {
  test("a valid [linear] block parses to four fields", () => {
    const out = parseMstarc(VALID_LINEAR);
    expect(out.linear).toEqual({ enabled: "true", mode: "mirror", workspace: "acme", team: "eng" });
  });

  test("an absent [linear] section leaves existing behavior untouched", () => {
    const out = parseMstarc("[config]\nharness_dir=.custom\n; comment\nunknown_section\n[other]\nkey=value\n");
    expect("harnessDir" in out).toBe(false);
    expect(out.linear).toBeUndefined();
    expect(out.linearMapping).toBeUndefined();
  });

  test("[linear.mapping] overrides are collected and unknown mapping keys are ignored by the validator", () => {
    const out = parseMstarc(`${VALID_LINEAR}\n[linear.mapping]\nseverity.high=critical\nfuture-key=ignored\n`);
    expect(out.linearMapping).toEqual({ "severity.high": "critical", "future-key": "ignored" });
    const parsed = parseLinearBinding(out.linear, out.linearMapping);
    expect(parsed.ok && parsed.binding.mapping.severity).toEqual({ high: "critical" });
  });
});

describe("parseLinearBinding", () => {
  test("absent section -> enabled=false with the default (identity) mapping", () => {
    const parsed = parseLinearBinding(undefined, undefined);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.binding.enabled).toBe(false);
      expect(parsed.binding.mode).toBe("mirror");
      expect(parsed.binding.mapping).toEqual({ disposition: {}, kind: {}, severity: {} });
    }
  });

  test("an unknown mode is refused by name", () => {
    const parsed = parseLinearBinding({ enabled: "true", mode: "yaml", workspace: "w", team: "t" }, undefined);
    expect(parsed).toEqual({
      ok: false,
      code: "linear.mode-refused",
      message: 'linear.mode-refused: [linear] mode "yaml" is not supported; only "mirror" is accepted this iteration',
    });
  });

  test("enabled=true with a missing workspace/team is refused by name", () => {
    const missingTeam = parseLinearBinding({ enabled: "true", workspace: "w" }, undefined);
    expect(missingTeam).toMatchObject({ ok: false, code: "linear.binding-incomplete" });
    expect((missingTeam as { message: string }).message).toContain("team");
    const missingBoth = parseLinearBinding({ enabled: "true" }, undefined);
    expect((missingBoth as { message: string }).message).toContain("workspace, team");
  });

  test("enabled=false does not require workspace/team", () => {
    const parsed = parseLinearBinding({ enabled: "false" }, undefined);
    expect(parsed.ok).toBe(true);
  });

  test("F8: common boolean spellings are enabled; an unreadable value is refused by name", () => {
    for (const spelling of ["true", "TRUE", "1", "yes", "On"]) {
      const parsed = parseLinearBinding({ enabled: spelling, workspace: "w", team: "t" }, undefined);
      expect([spelling, parsed.ok && parsed.binding.enabled]).toEqual([spelling, true]);
    }
    for (const spelling of ["false", "FALSE", "0", "no", "off"]) {
      const parsed = parseLinearBinding({ enabled: spelling }, undefined);
      expect([spelling, parsed.ok && parsed.binding.enabled]).toEqual([spelling, false]);
    }
    const refused = parseLinearBinding({ enabled: "maybe" }, undefined);
    expect(refused).toMatchObject({ ok: false, code: "linear.binding-invalid" });
    expect((refused as { message: string }).message).toContain('enabled="maybe"');
  });

  test("the optional [linear] repo= override parses; an absent one stays empty", () => {
    const declared = parseLinearBinding(
      { enabled: "true", workspace: "acme", team: "eng", repo: "acme/widgets" },
      undefined,
    );
    expect(declared.ok && declared.binding.repo).toBe("acme/widgets");
    const absent = parseLinearBinding({ enabled: "true", workspace: "acme", team: "eng" }, undefined);
    expect(absent.ok && absent.binding.repo).toBe("");
  });

  test(`section constant stays "${LINEAR_SECTION}"`, () => {
    expect(LINEAR_SECTION).toBe("linear");
  });

  test("notes_dir parses as the notes directory key", () => {
    expect(MSTARC_NOTES_DIR_KEY).toBe("notes_dir");
    expect(parseMstarc("[config]\nnotes_dir=local/notes\n")).toEqual({ notesDir: "local/notes" });
    expect(parseMstarc("[config]\nnotes_dir=\n")).toEqual({});
  });

  test("a leftover project_dir key refuses harness.layout-key-retired with the bridge recovery", () => {
    let caught: unknown;
    try {
      parseMstarc("[config]\nproject_dir=legacy/projects\n");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HarnessLayoutKeyRetiredError);
    const error = caught as HarnessLayoutKeyRetiredError;
    expect(error.code).toBe("harness.layout-key-retired");
    expect(error.message).toContain("project_dir");
    expect(error.message).toContain("notes_dir");
    expect(error.message).toContain("docs/migration-6.0.md");
    expect(error.recovery).toContain("5.x release line pre-upgrade bridge");
    expect(error.recovery).toContain("docs/migration-6.0.md");
    expect(error.recovery).toContain("notes_dir");
  });

  test("a harness inside repo B reads B's .mstarc even when the CLI runs from repo A", async () => {
    // The case that matters: `--harness B/.mstar` while cwd is A. Enablement,
    // team and mapping must come from the repository the HARNESS belongs to,
    // never from wherever the command happened to be invoked.
    const a = mkdtempSync(join(tmpdir(), "repo-a-"));
    const b = mkdtempSync(join(tmpdir(), "repo-b-"));
    writeFileSync(join(a, ".mstarc"), "[linear]\nenabled = false\nmode = mirror\nworkspace = acme\nteam = Team A\n");
    mkdirSync(join(b, ".mstar"), { recursive: true });
    mkdirSync(join(b, ".git"), { recursive: true });
    writeFileSync(join(b, ".mstarc"), "[linear]\nenabled = true\nmode = mirror\nworkspace = acme\nteam = Team B\n");
    // The root is an input now: the caller asks "which checkout does this
    // harness belong to?" and passes the answer. A harness nested in B resolves
    // to B, whatever directory the command was launched from.
    const root = resolveRepoRoot(join(b, ".mstar"));
    expect(root).toBe(b);
    const binding = readRepoLinearBinding(root!);
    expect(binding.kind).toBe("bound");
    expect(binding.kind === "bound" && binding.binding.team).toBe("Team B");
    expect(binding.kind === "bound" && binding.binding.enabled).toBe(true);
  });
});

describe("parseMstarc [language] section", () => {
  test("exports canonical language constants and parses valid [language] entries", () => {
    expect(LANGUAGE_SECTION).toBe("language");
    expect(MSTARC_TRACKED_LANG_KEY).toBe("tracked");
    expect(MSTARC_PROCESS_LANG_KEY).toBe("process");
    expect(TRACKED_LANGUAGES).toEqual(["en", "zh"]);
    expect(PROCESS_LANGUAGES).toEqual(["auto", "zh", "en"]);

    const parsed = parseMstarc([
      "[language]",
      "# comment",
      "; semicolon comment",
      "tracked = zh",
      "process = auto",
      "unknown_key = ignored",
    ].join("\n"));
    expect(parsed.language).toEqual({ tracked: "zh", process: "auto" });

    expect(parseMstarc("[language]\nunknown_key=ignored\n").language).toBeUndefined();
    expect(parseMstarc("[language]\ntracked=\nprocess=\n").language).toBeUndefined();
  });

  test("rejects invalid tracked and process values with structured LanguageConfigError", () => {
    let trackedError: unknown;
    try {
      parseMstarc("[language]\ntracked=auto\n");
    } catch (error) {
      trackedError = error;
    }
    expect(trackedError).toBeInstanceOf(LanguageConfigError);
    expect(trackedError).toMatchObject({ code: "language.invalid-value" });
    const te = trackedError as LanguageConfigError;
    expect(te.message).toContain("tracked");
    expect(te.message).toContain("en, zh");
    expect(te.recovery).toContain("en, zh");

    let processError: unknown;
    try {
      parseMstarc("[language]\nprocess=fr\n");
    } catch (error) {
      processError = error;
    }
    expect(processError).toBeInstanceOf(LanguageConfigError);
    expect(processError).toMatchObject({ code: "language.invalid-value" });
    const pe = processError as LanguageConfigError;
    expect(pe.message).toContain("process");
    expect(pe.message).toContain("auto, zh, en");
    expect(pe.recovery).toContain("auto, zh, en");
  });

  test("ignoreLanguage skips invalid [language] entries while default remains strict", () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-mstarc-ignore-lang-"));
    const invalidText = "[config]\nnotes_dir=local/notes\n[language]\nprocess=invalid\n";
    writeFileSync(join(dir, ".mstarc"), invalidText, "utf8");

    expect(() => parseMstarc(invalidText)).toThrow(LanguageConfigError);
    expect(() => loadMstarc(dir, dir)).toThrow(LanguageConfigError);
    expect(parseMstarc(invalidText, { ignoreLanguage: true })).toEqual({ notesDir: "local/notes" });
    expect(loadMstarc(dir, dir, { ignoreLanguage: true })?.config).toEqual({ notesDir: "local/notes" });
  });
});

describe("parseMstarc [testing] section", () => {
  test("exports canonical testing constants and parses valid [testing] entries", () => {
    expect(TESTING_SECTION).toBe("testing");
    expect(MSTARC_TESTING_RATCHET_KEY).toBe("ratchet");
    expect(MSTARC_TESTING_INVARIANT_PATHS_KEY).toBe("invariant_paths");
    expect(TESTING_RATCHET_MODES).toEqual(["warn", "error", "off"]);

    for (const mode of TESTING_RATCHET_MODES) {
      const parsed = parseMstarc(`[testing]\nratchet=${mode}\n`);
      expect(parsed.testing).toEqual({ ratchet: mode });
    }

    const parsed = parseMstarc(
      [
        "[testing]",
        "# full-line comment",
        "ratchet = warn          ; warn | error | off",
        "invariant_paths = packages/engine/src/kernel/** , , hooks\\src\\** ; glob list",
        "unknown_key = ignored",
      ].join("\n"),
    );
    expect(parsed.testing).toEqual({
      ratchet: "warn",
      invariantPaths: ["packages/engine/src/kernel/**", "hooks/src/**"],
    });
  });

  test("absent or empty [testing] section leaves testing undefined", () => {
    expect(parseMstarc("[config]\nnotes_dir=local/notes\n").testing).toBeUndefined();
    expect(parseMstarc("[testing]\nunknown_key=ignored\n").testing).toBeUndefined();
    expect(parseMstarc("[testing]\nratchet=\ninvariant_paths= , , \n").testing).toBeUndefined();
    expect(parseMstarc("[testing]\nratchet= ; inline comment only\n").testing).toBeUndefined();
  });

  test("rejects invalid [testing] ratchet with structured TestingConfigError and propagates via loadMstarc", () => {
    let caught: unknown;
    try {
      parseMstarc("[testing]\nratchet=strict\n");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TestingConfigError);
    expect(caught).toMatchObject({ code: "testing.invalid-value" });
    const te = caught as TestingConfigError;
    expect(te.message).toContain("strict");
    expect(te.message).toContain("warn, error, off");
    expect(te.message).toContain("ratchet=warn");
    expect(te.recovery).toContain("warn, error, off");
    expect(te.recovery).toContain("ratchet=warn");

    const dir = mkdtempSync(join(tmpdir(), "mstar-mstarc-testing-err-"));
    writeFileSync(join(dir, ".mstarc"), "[testing]\nratchet=strict\n", "utf8");
    expect(() => loadMstarc(dir, dir)).toThrow(TestingConfigError);
  });

  test("exports and parses all five test-hygiene v2 keys with inline comments", () => {
    expect(MSTARC_TESTING_TWIN_FILE_KEY).toBe("twin_file");
    expect(MSTARC_TESTING_BLOATED_FILE_GROWTH_KEY).toBe("bloated_file_growth");
    expect(MSTARC_TESTING_MAX_TEST_FILE_LINES_KEY).toBe("max_test_file_lines");
    expect(MSTARC_TESTING_ACCRETION_RATIO_KEY).toBe("accretion_ratio");
    expect(MSTARC_TESTING_MAX_TEST_TO_PROD_RATIO_KEY).toBe("max_test_to_prod_ratio");

    const parsed = parseMstarc(
      [
        "[testing]",
        "ratchet = warn ; master mode",
        "twin_file = error ; duplicate stems",
        "bloated_file_growth = off ; oversized files",
        "max_test_file_lines = 1200 ; positive int",
        "accretion_ratio = error ; net test/prod ratio",
        "max_test_to_prod_ratio = 2.25 ; positive decimal",
      ].join("\n"),
    );
    expect(parsed.testing).toEqual({
      ratchet: "warn",
      twinFile: "error",
      bloatedFileGrowth: "off",
      maxTestFileLines: 1200,
      accretionRatio: "error",
      maxTestToProdRatio: 2.25,
    });

    expect(parseMstarc("[testing]\nmax_test_to_prod_ratio=.5 ; leading dot\n").testing).toEqual({
      maxTestToProdRatio: 0.5,
    });
    expect(parseMstarc("[testing]\nmax_test_to_prod_ratio=3 ; whole number\n").testing).toEqual({
      maxTestToProdRatio: 3,
    });
    expect(parseMstarc("[testing]\ntwin_file= ; empty\nmax_test_file_lines= ; empty\n").testing).toBeUndefined();
  });

  test("rejects invalid mode, line ceiling, and ratio values with actionable TestingConfigError", () => {
    const modeKeys = [
      MSTARC_TESTING_TWIN_FILE_KEY,
      MSTARC_TESTING_BLOATED_FILE_GROWTH_KEY,
      MSTARC_TESTING_ACCRETION_RATIO_KEY,
    ];
    for (const key of modeKeys) {
      let caught: unknown;
      try {
        parseMstarc(`[testing]\n${key}=strict\n`);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TestingConfigError);
      const err = caught as TestingConfigError;
      expect(err.code).toBe("testing.invalid-value");
      expect(err.message).toContain(key);
      expect(err.message).toContain("strict");
      expect(err.recovery).toContain(key);
      expect(err.recovery).toContain(`${key}=warn`);
    }

    const badInts = ["0", "-5", "1.5", "01500", "1500px", "9007199254740993", "NaN", "Infinity"];
    for (const bad of badInts) {
      let caught: unknown;
      try {
        parseMstarc(`[testing]\nmax_test_file_lines=${bad}\n`);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TestingConfigError);
      const err = caught as TestingConfigError;
      expect(err.code).toBe("testing.invalid-value");
      expect(err.message).toContain("max_test_file_lines");
      expect(err.recovery).toContain("max_test_file_lines=1500");
    }

    const badRatios = ["0", "0.0", ".0", "-1.5", "NaN", "Infinity", "-Infinity", "0x10", "1e2", "1.5x", "1."];
    for (const bad of badRatios) {
      let caught: unknown;
      try {
        parseMstarc(`[testing]\nmax_test_to_prod_ratio=${bad}\n`);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TestingConfigError);
      const err = caught as TestingConfigError;
      expect(err.code).toBe("testing.invalid-value");
      expect(err.message).toContain("max_test_to_prod_ratio");
      expect(err.recovery).toContain("max_test_to_prod_ratio=1.5");
    }
  });
});

describe("parseMstarc [architecture] section", () => {
  test("exports canonical architecture constants and parses single and multiple deny_import rules", () => {
    expect(ARCHITECTURE_SECTION).toBe("architecture");
    expect(MSTARC_ARCHITECTURE_DENY_IMPORT_KEY).toBe("deny_import");

    const parsed = parseMstarc(
      [
        "[architecture]",
        "deny_import=packages/engine/src/kernel/**->packages/cli/**",
        "deny_import=",
        "deny_import=packages\\engine\\src\\domains\\lint\\** -> packages\\commands\\** ; boundary rule",
        "unknown_key=ignored",
      ].join("\n"),
    );
    expect(parsed.architecture).toEqual({
      denyImport: [
        {
          from: "packages/engine/src/kernel/**",
          to: "packages/cli/**",
          raw: "packages/engine/src/kernel/**->packages/cli/**",
        },
        {
          from: "packages/engine/src/domains/lint/**",
          to: "packages/commands/**",
          raw: "packages\\engine\\src\\domains\\lint\\** -> packages\\commands\\**",
        },
      ],
    });

    const single = parseMstarc("[architecture]\ndeny_import=src/a/**->src/b/**\n");
    expect(single.architecture?.denyImport).toEqual([{ from: "src/a/**", to: "src/b/**", raw: "src/a/**->src/b/**" }]);
  });

  test("absent or empty [architecture] section leaves architecture undefined", () => {
    expect(parseMstarc("[config]\nnotes_dir=local/notes\n").architecture).toBeUndefined();
    expect(parseMstarc("[architecture]\nunknown_key=ignored\n").architecture).toBeUndefined();
    expect(parseMstarc("[architecture]\ndeny_import=\ndeny_import= ; comment only\n").architecture).toBeUndefined();
  });

  test("rejects malformed deny_import rules with structured ArchitectureConfigError and propagates via loadMstarc", () => {
    const malformed = [
      "packages/a/** packages/b/**",
      "->packages/b/**",
      "packages/a/**->",
      "packages/a/**->packages/b/**->packages/c/**",
    ];
    for (const rule of malformed) {
      let caught: unknown;
      try {
        parseDenyImportRule(rule);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ArchitectureConfigError);
      expect(caught).toMatchObject({ code: "architecture.invalid-rule" });
      const ae = caught as ArchitectureConfigError;
      expect(ae.message).toContain("deny_import=packages/engine/src/kernel/**->packages/cli/**");
      expect(ae.recovery).toContain("deny_import=packages/engine/src/kernel/**->packages/cli/**");
    }

    const dir = mkdtempSync(join(tmpdir(), "mstar-mstarc-arch-err-"));
    writeFileSync(join(dir, ".mstarc"), "[architecture]\ndeny_import=packages/a/**\n", "utf8");
    expect(() => loadMstarc(dir, dir)).toThrow(ArchitectureConfigError);
  });
});
