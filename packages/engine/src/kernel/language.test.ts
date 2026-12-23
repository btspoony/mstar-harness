import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  GLOBAL_CONFIG_DIR,
  LOCAL_CONFIG_FILE,
  MSTAR_PROCESS_LANG_ENV,
  parseLanguageConfig,
  resolveLanguagePreferences,
  validateLanguageConfigForWrite,
  writeProcessLanguageConfig,
} from "./language.js";
import { LanguageConfigError } from "./mstarc.js";

const tempRoots: string[] = [];

function makeSandbox(): { repoRoot: string; harnessDir: string; userHome: string } {
  const root = mkdtempSync(join(tmpdir(), "mstar-lang-test-"));
  tempRoots.push(root);
  const repoRoot = join(root, "repo");
  const harnessDir = join(repoRoot, ".mstar");
  const userHome = join(root, "home");
  mkdirSync(harnessDir, { recursive: true });
  mkdirSync(join(userHome, GLOBAL_CONFIG_DIR), { recursive: true });
  return { repoRoot, harnessDir, userHome };
}

afterEach(() => {
  while (tempRoots.length > 0) {
    rmSync(tempRoots.pop()!, { recursive: true, force: true });
  }
});

describe("parseLanguageConfig", () => {
  test("parses [language].process and ignores other sections, comments, and unknown keys", () => {
    const parsed = parseLanguageConfig([
      "[other]",
      "process=invalid-in-other-section",
      "",
      "[language]",
      "# comment",
      "; another comment",
      "tracked=zh",
      "unknown=value",
      "process = zh",
    ].join("\n"));
    expect(parsed).toEqual({ process: "zh" });
    expect(parseLanguageConfig("[language]\n# only comments\n")).toEqual({});
    expect(parseLanguageConfig("[language]\nprocess=\n")).toEqual({});
  });

  test("rejects invalid [language].process with LanguageConfigError", () => {
    let caught: unknown;
    try {
      parseLanguageConfig("[language]\nprocess=jp\n");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(LanguageConfigError);
    expect(caught).toMatchObject({ code: "language.invalid-value" });
    const err = caught as LanguageConfigError;
    expect(err.message).toContain("auto, zh, en");
    expect(err.recovery).toContain("auto, zh, en");
  });
});

describe("resolveLanguagePreferences", () => {
  test("returns defaults when no layer is configured", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const prefs = resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {} });
    expect(prefs).toEqual({
      tracked: "en",
      process: "auto",
      sources: { tracked: "default", process: "default" },
      files: { mstarc: null, projectConfig: null, globalConfig: null },
    });
  });

  test("applies full 6-layer precedence for process and reads tracked from .mstarc", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const mstarcPath = join(repoRoot, ".mstarc");
    const globalConfigPath = join(userHome, GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE);
    const projectConfigPath = join(harnessDir, LOCAL_CONFIG_FILE);

    writeFileSync(mstarcPath, "[language]\ntracked=zh\nprocess=en\n", "utf8");
    expect(resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {} })).toEqual({
      tracked: "zh",
      process: "en",
      sources: { tracked: "mstarc", process: "mstarc" },
      files: { mstarc: mstarcPath, projectConfig: null, globalConfig: null },
    });

    writeFileSync(globalConfigPath, "[language]\nprocess=zh\n", "utf8");
    expect(resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {} })).toMatchObject({
      tracked: "zh",
      process: "zh",
      sources: { tracked: "mstarc", process: "global-config" },
      files: { mstarc: mstarcPath, projectConfig: null, globalConfig: globalConfigPath },
    });

    writeFileSync(projectConfigPath, "[language]\nprocess=en\n", "utf8");
    expect(resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {} })).toMatchObject({
      tracked: "zh",
      process: "en",
      sources: { tracked: "mstarc", process: "project-config" },
      files: { mstarc: mstarcPath, projectConfig: projectConfigPath, globalConfig: globalConfigPath },
    });

    expect(
      resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: { [MSTAR_PROCESS_LANG_ENV]: "zh" } }),
    ).toMatchObject({
      process: "zh",
      sources: { process: "env" },
    });

    expect(
      resolveLanguagePreferences({
        harnessDir,
        repoRoot,
        userHome,
        env: { [MSTAR_PROCESS_LANG_ENV]: "zh" },
        explicitProcess: "en",
      }),
    ).toMatchObject({
      process: "en",
      sources: { process: "explicit" },
    });
  });

  test("falls through valid auto values until a concrete zh/en value or reports highest explicit auto source", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const mstarcPath = join(repoRoot, ".mstarc");
    const globalConfigPath = join(userHome, GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE);
    const projectConfigPath = join(harnessDir, LOCAL_CONFIG_FILE);

    writeFileSync(mstarcPath, "[language]\nprocess=zh\n", "utf8");
    writeFileSync(globalConfigPath, "[language]\nprocess=auto\n", "utf8");
    writeFileSync(projectConfigPath, "[language]\nprocess=auto\n", "utf8");

    expect(
      resolveLanguagePreferences({
        harnessDir,
        repoRoot,
        userHome,
        env: { [MSTAR_PROCESS_LANG_ENV]: "auto" },
        explicitProcess: "auto",
      }),
    ).toMatchObject({
      process: "zh",
      sources: { process: "mstarc" },
    });

    writeFileSync(mstarcPath, "[language]\nprocess=auto\n", "utf8");
    expect(
      resolveLanguagePreferences({
        harnessDir,
        repoRoot,
        userHome,
        env: { [MSTAR_PROCESS_LANG_ENV]: "auto" },
      }),
    ).toMatchObject({
      process: "auto",
      sources: { process: "env" },
    });
  });

  test("rejects invalid values in every layer even when a higher layer sets a valid value", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const mstarcPath = join(repoRoot, ".mstarc");
    const globalConfigPath = join(userHome, GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE);
    const projectConfigPath = join(harnessDir, LOCAL_CONFIG_FILE);

    expect(() =>
      resolveLanguagePreferences({
        harnessDir,
        repoRoot,
        userHome,
        env: {},
        explicitProcess: "fr" as "en",
      }),
    ).toThrow(LanguageConfigError);

    expect(() =>
      resolveLanguagePreferences({
        harnessDir,
        repoRoot,
        userHome,
        env: { [MSTAR_PROCESS_LANG_ENV]: "de" },
        explicitProcess: "en",
      }),
    ).toThrow(LanguageConfigError);

    writeFileSync(projectConfigPath, "[language]\nprocess=es\n", "utf8");
    expect(() =>
      resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {}, explicitProcess: "en" }),
    ).toThrow(LanguageConfigError);
    rmSync(projectConfigPath);

    writeFileSync(globalConfigPath, "[language]\nprocess=ko\n", "utf8");
    expect(() =>
      resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {}, explicitProcess: "en" }),
    ).toThrow(LanguageConfigError);
    rmSync(globalConfigPath);

    writeFileSync(mstarcPath, "[language]\nprocess=ru\n", "utf8");
    expect(() =>
      resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {}, explicitProcess: "en" }),
    ).toThrow(LanguageConfigError);
  });

  test("falls back to dirname(harnessDir)/.mstarc when repoRoot is omitted", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const mstarcPath = join(repoRoot, ".mstarc");
    writeFileSync(mstarcPath, "[language]\ntracked=zh\nprocess=zh\n", "utf8");

    expect(resolveLanguagePreferences({ harnessDir, userHome, env: {} })).toMatchObject({
      tracked: "zh",
      process: "zh",
      sources: { tracked: "mstarc", process: "mstarc" },
      files: { mstarc: mstarcPath },
    });
  });

  test("reads tracked from repoRoot and process from processRepoRoot when both are provided", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const linkedRoot = join(dirname(repoRoot), "linked");
    mkdirSync(linkedRoot, { recursive: true });
    writeFileSync(join(repoRoot, ".mstarc"), "[language]\ntracked=en\nprocess=zh\n", "utf8");
    writeFileSync(join(linkedRoot, ".mstarc"), "[language]\ntracked=zh\nprocess=en\n", "utf8");

    expect(
      resolveLanguagePreferences({
        harnessDir,
        repoRoot: linkedRoot,
        processRepoRoot: repoRoot,
        userHome,
        env: {},
      }),
    ).toMatchObject({
      tracked: "zh",
      process: "zh",
      sources: { tracked: "mstarc", process: "mstarc" },
      files: { mstarc: join(linkedRoot, ".mstarc") },
    });
  });
});

describe("writeProcessLanguageConfig", () => {
  test("creates missing directories and appends [language] while preserving other sections, comments, and keys", () => {
    const { userHome } = makeSandbox();
    const freshPath = join(userHome, "nested", LOCAL_CONFIG_FILE);
    writeProcessLanguageConfig(freshPath, "zh");
    expect(readFileSync(freshPath, "utf8")).toBe("[language]\nprocess=zh\n");

    const existing = [
      "# top comment",
      "[profile]",
      "name=dev",
      "",
      "[other]",
      "; keep me",
      "flag=true",
    ].join("\n") + "\n";
    writeFileSync(freshPath, existing, "utf8");
    writeProcessLanguageConfig(freshPath, "en");
    expect(readFileSync(freshPath, "utf8")).toBe(`${existing}\n[language]\nprocess=en\n`);

    const withLangNoProcess = [
      "[language]",
      "# language comment",
      "custom=keep",
      "",
      "[tail]",
      "k=v",
    ].join("\n") + "\n";
    writeFileSync(freshPath, withLangNoProcess, "utf8");
    writeProcessLanguageConfig(freshPath, "auto");
    expect(readFileSync(freshPath, "utf8")).toBe(
      [
        "[language]",
        "# language comment",
        "custom=keep",
        "process=auto",
        "",
        "[tail]",
        "k=v",
      ].join("\n") + "\n",
    );

    writeProcessLanguageConfig(freshPath, "zh");
    expect(readFileSync(freshPath, "utf8")).toBe(
      [
        "[language]",
        "# language comment",
        "custom=keep",
        "process=zh",
        "",
        "[tail]",
        "k=v",
      ].join("\n") + "\n",
    );
  });

  test("refuses invalid process values and refuses writing through a symlink", () => {
    const { userHome } = makeSandbox();
    const target = join(userHome, GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE);
    const link = join(userHome, GLOBAL_CONFIG_DIR, "linked-config.ini");
    writeFileSync(target, "[language]\nprocess=en\n", "utf8");
    symlinkSync(target, link);

    let invalidError: unknown;
    try {
      writeProcessLanguageConfig(target, "fr" as "en");
    } catch (error) {
      invalidError = error;
    }
    expect(invalidError).toBeInstanceOf(LanguageConfigError);
    expect(invalidError).toMatchObject({ code: "language.invalid-value" });

    let symlinkError: unknown;
    try {
      writeProcessLanguageConfig(link, "zh");
    } catch (error) {
      symlinkError = error;
    }
    expect(symlinkError).toBeInstanceOf(LanguageConfigError);
    expect(symlinkError).toMatchObject({ code: "language.symlink-refused" });
    expect((symlinkError as LanguageConfigError).recovery).toContain(link);
    expect(readFileSync(target, "utf8")).toBe("[language]\nprocess=en\n");

    const dirTarget = join(userHome, GLOBAL_CONFIG_DIR, "dir-config.ini");
    mkdirSync(dirTarget);
    let dirError: unknown;
    try {
      writeProcessLanguageConfig(dirTarget, "zh");
    } catch (error) {
      dirError = error;
    }
    expect(dirError).toBeInstanceOf(LanguageConfigError);
    expect(dirError).toMatchObject({ code: "language.invalid-value" });
    expect((dirError as LanguageConfigError).message).toContain("directory");
  });

  test("readProcessConfigFile emits a single language.invalid-value prefix", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const projectConfigPath = join(harnessDir, LOCAL_CONFIG_FILE);
    writeFileSync(projectConfigPath, "[language]\nprocess=jp\n", "utf8");

    let caught: unknown;
    try {
      resolveLanguagePreferences({ harnessDir, repoRoot, userHome, env: {} });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(LanguageConfigError);
    const message = (caught as LanguageConfigError).message;
    expect(message.match(/language\.invalid-value:/g)).toHaveLength(1);
    expect(message).toContain(projectConfigPath);
  });

  test("validateLanguageConfigForWrite skips only the target config layer and rejects invalid non-target layers", () => {
    const { repoRoot, harnessDir, userHome } = makeSandbox();
    const projectConfigPath = join(harnessDir, LOCAL_CONFIG_FILE);
    const globalConfigPath = join(userHome, GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE);

    writeFileSync(projectConfigPath, "[language]\nprocess=bad\n", "utf8");
    expect(() =>
      validateLanguageConfigForWrite({
        harnessDir,
        repoRoot,
        userHome,
        env: {},
        explicitProcess: "zh",
        targetScope: "project",
      }),
    ).not.toThrow();

    expect(() =>
      validateLanguageConfigForWrite({
        harnessDir,
        repoRoot,
        userHome,
        env: {},
        explicitProcess: "zh",
        targetScope: "global",
      }),
    ).toThrow(LanguageConfigError);

    writeFileSync(projectConfigPath, "[language]\nprocess=en\n", "utf8");
    writeFileSync(globalConfigPath, "[language]\nprocess=bad\n", "utf8");
    expect(() =>
      validateLanguageConfigForWrite({
        harnessDir,
        repoRoot,
        userHome,
        env: {},
        explicitProcess: "zh",
        targetScope: "global",
      }),
    ).not.toThrow();

    expect(() =>
      validateLanguageConfigForWrite({
        harnessDir,
        repoRoot,
        userHome,
        env: {},
        explicitProcess: "zh",
        targetScope: "project",
      }),
    ).toThrow(LanguageConfigError);
  });

  test("preserves existing 0600 file permissions and creates new config files with 0600", () => {
    if (process.platform === "win32") return;
    const { userHome } = makeSandbox();
    const configPath = join(userHome, GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE);

    writeProcessLanguageConfig(configPath, "en");
    expect(statSync(configPath).mode & 0o777).toBe(0o600);

    chmodSync(configPath, 0o600);
    writeProcessLanguageConfig(configPath, "zh");
    expect(statSync(configPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(configPath, "utf8")).toBe("[language]\nprocess=zh\n");
  });
});
