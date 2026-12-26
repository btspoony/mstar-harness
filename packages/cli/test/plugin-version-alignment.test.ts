/**
 * plugin-version-alignment — shared CLI/host-plugin version discovery and doctor note formatting.
 * see packages/commands/src/host-health/plugin-version-alignment.ts
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectInstalledPluginVersion, detectOmpPluginVersion } from "../src/plugin-version-alignment";
import type { Target } from "../src/types";
import {
  detectCursorPluginVersion,
  detectCursorPluginVersionForScope,
  detectDshPluginVersion,
  detectKimiPluginVersion,
  detectOpencodePluginVersion,
  detectZcodePluginVersion,
  findInstalledPlugin,
  formatPluginVersionDoctorNote,
  ompEntryVersion,
  parseCodexInstalledEntries,
  parseOmpPluginList,
} from "@mstar-harness/commands";
import { OMP_LIST_TIMEOUT_MS } from "../src/adapters/omp";

const PLUGIN_DIR_NAME = "morning-star-harness";
const RELEASE = "0.0.0";
const OLD = "0.0.0-synthetic";
const BASE = "0.0.0-synthetic-a";
const MID = "0.0.0-synthetic-a.1";
const NEW = "0.0.0-synthetic-b";
const GREATER = "0.0.0-synthetic-c";

function withDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "pva-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeJsonAt(filePath: string, value: unknown): void {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, JSON.stringify(value));
}

function makeVersionDir(
  cacheRoot: string,
  marketplace: string,
  dirName: string,
  opts: { zcodeManifestVersion?: string; rootManifestVersion?: string; malformedManifest?: boolean } = {},
): string {
  const dir = join(cacheRoot, marketplace, PLUGIN_DIR_NAME, dirName);
  mkdirSync(dir, { recursive: true });
  if (opts.zcodeManifestVersion !== undefined) {
    writeJsonAt(join(dir, ".zcode-plugin", "plugin.json"), { name: PLUGIN_DIR_NAME, version: opts.zcodeManifestVersion });
  }
  if (opts.rootManifestVersion !== undefined) {
    writeJsonAt(join(dir, "plugin.json"), { name: PLUGIN_DIR_NAME, version: opts.rootManifestVersion });
  }
  if (opts.malformedManifest) {
    mkdirSync(join(dir, ".zcode-plugin"), { recursive: true });
    writeFileSync(join(dir, ".zcode-plugin", "plugin.json"), "{ not json");
  }
  return dir;
}

describe("detectZcodePluginVersion", () => {
  test("missing cache root reports null (no throw)", () => {
    expect(detectZcodePluginVersion(join(tmpdir(), "zcode-cache-does-not-exist"))).toBeNull();
  });

  test.each([
    { label: "empty cache root reports null", entries: [] as const, expected: null },
    { label: "manifest version wins over the directory name", entries: [["mstar-local", NEW, { zcodeManifestVersion: BASE }]] as const, expected: BASE },
    { label: "root plugin.json is the manifest fallback when .zcode-plugin is absent", entries: [["mstar-local", BASE, { rootManifestVersion: BASE }]] as const, expected: BASE },
    { label: "directory name is the fallback when no manifest carries a version", entries: [["mstar-local", BASE, {}]] as const, expected: BASE },
    { label: "malformed manifest degrades to the directory name instead of throwing", entries: [["mstar-local", BASE, { malformedManifest: true }]] as const, expected: BASE },
    {
      label: "multiple versions across marketplaces resolve to the highest semver",
      entries: [
        ["mstar-local", OLD, {}],
        ["other-marketplace", NEW, { zcodeManifestVersion: NEW }],
        ["mstar-local", MID, { rootManifestVersion: MID }],
      ] as const,
      expected: NEW,
    },
    { label: "non-version-shaped directories are ignored", entries: [["mstar-local", "tmp-checkout", {}]] as const, expected: null },
  ])("$label", ({ entries, expected }) => {
    withDir((cacheRoot) => {
      for (const [marketplace, dirName, opts] of entries) makeVersionDir(cacheRoot, marketplace, dirName, opts);
      expect(detectZcodePluginVersion(cacheRoot)).toBe(expected);
    });
  });
});

function makeOpencodeSpec(packagesRoot: string, spec: string, version: string | null): void {
  const pkgJson = join(packagesRoot, "@mstar-harness", spec, "node_modules", "@mstar-harness", "opencode-v2", "package.json");
  if (version !== null) writeJsonAt(pkgJson, { name: "@mstar-harness/opencode-v2", version });
  else mkdirSync(join(packagesRoot, "@mstar-harness", spec), { recursive: true });
}

describe("detectOpencodePluginVersion", () => {
  test("missing packages root reports null (no throw)", () => {
    expect(detectOpencodePluginVersion(join(tmpdir(), "opencode-cache-does-not-exist"))).toBeNull();
  });

  test.each([
    ["reads the version from the spec's nested opencode package.json", [["opencode@latest", BASE]] as const, BASE],
    ["multiple cached specs resolve to the highest semver", [[`opencode@${OLD}`, OLD], ["opencode@latest", NEW]] as const, NEW],
    ["spec without an installed opencode package contributes nothing", [["opencode@latest", null]] as const, null],
  ])("%s", (_label, specs, expected) => {
    withDir((root) => {
      for (const [spec, version] of specs) makeOpencodeSpec(root, spec, version);
      expect(detectOpencodePluginVersion(root)).toBe(expected);
    });
  });
});

describe("detectCursorPluginVersion", () => {
  test.each([
    [" .cursor-plugin/plugin.json wins over package.json", [[".cursor-plugin/plugin.json", { name: PLUGIN_DIR_NAME, version: BASE }], ["package.json", { version: OLD }]] as const, BASE],
    ["package.json is the manifest fallback", [["package.json", { version: BASE }]] as const, BASE],
    ["absent install reports null (no throw)", [] as const, null],
  ])("%s", (_label, files, expected) => {
    withDir((root) => {
      for (const [rel, data] of files) writeJsonAt(join(root, rel), data);
      expect(detectCursorPluginVersion(root)).toBe(expected);
    });
  });
});

describe("detectCursorPluginVersionForScope", () => {
  const paths = (project: string | null, global: string | null) => ({
    project: project ?? join(tmpdir(), "pva-cursor-project-absent"),
    global: global ?? join(tmpdir(), "pva-cursor-global-absent"),
  });

  test("project scope prefers the project install and global ignores it", () => {
    withDir((project) => withDir((globalDir) => {
      writeJsonAt(join(project, ".cursor-plugin", "plugin.json"), { version: OLD });
      writeJsonAt(join(globalDir, "package.json"), { version: BASE });
      expect(detectCursorPluginVersionForScope("project", paths(project, globalDir))).toBe(OLD);
      rmSync(join(globalDir, "package.json"));
      expect(detectCursorPluginVersionForScope("global", paths(project, globalDir))).toBeNull();
    }));
  });

  test("project scope falls back to the global install when the project checkout is absent", () => {
    withDir((globalDir) => {
      writeJsonAt(join(globalDir, ".cursor-plugin", "plugin.json"), { version: BASE });
      expect(detectCursorPluginVersionForScope("project", paths(null, globalDir))).toBe(BASE);
    });
  });
});

describe("detectDshPluginVersion", () => {
  const writeProfile = (home: string, profile: string, version: string) =>
    writeJsonAt(join(home, "profiles", profile, "node_modules", "@mstar-harness", "dsh", "package.json"), { version });

  test("missing dsh home reports null (no throw)", () => {
    expect(detectDshPluginVersion(join(tmpdir(), "dsh-home-does-not-exist"))).toBeNull();
  });

  test.each([
    ["reads the version from the default web profile", [["web", BASE]] as const, BASE],
    ["a newer version in a NON-default profile does NOT win (Greptile P1)", [["web", BASE], ["headless", NEW]] as const, BASE],
  ])("%s", (_label, profiles, expected) => {
    withDir((home) => {
      for (const [profile, version] of profiles) writeProfile(home, profile, version);
      expect(detectDshPluginVersion(home)).toBe(expected);
    });
  });

  test("link installs resolve by reading through the symlinked dir", () => {
    withDir((home) => withDir((target) => {
      writeJsonAt(join(target, "package.json"), { version: BASE });
      const link = join(home, "profiles", "web", "node_modules", "@mstar-harness", "dsh");
      mkdirSync(join(link, ".."), { recursive: true });
      symlinkSync(target, link, "dir");
      expect(detectDshPluginVersion(home)).toBe(BASE);
    }));
  });

  test("dsh home without the web profile plugin reports null", () => {
    withDir((home) => {
      mkdirSync(join(home, "profiles", "headless", "node_modules", "@mstar-harness", "dsh"), { recursive: true });
      expect(detectDshPluginVersion(home)).toBeNull();
    });
  });
});

function makeKimiPlugin(managedRoot: string, rel: string, manifests: Array<{ file: string; version: string }>): void {
  const dir = join(managedRoot, rel);
  mkdirSync(dir, { recursive: true });
  for (const manifest of manifests) writeJsonAt(join(dir, manifest.file), { name: PLUGIN_DIR_NAME, version: manifest.version });
}

describe("detectKimiPluginVersion", () => {
  test("missing KIMI_CODE_HOME reports null (no throw)", () => {
    expect(detectKimiPluginVersion(join(tmpdir(), "kimi-home-does-not-exist"))).toBeNull();
  });

  test.each([
    ["finds a plugin directly under plugins/managed (depth 1)", [[PLUGIN_DIR_NAME, [{ file: ".kimi-plugin/plugin.json", version: BASE }]]], BASE],
    ["finds a plugin nested to depth 3 but not depth 4", [[join("marketplace", "cache", PLUGIN_DIR_NAME), [{ file: "plugin.json", version: BASE }]], [join("too", "deep", "nesting", PLUGIN_DIR_NAME), [{ file: "plugin.json", version: NEW }]]], BASE],
    ["tolerant manifest read: .kimi-plugin wins, then plugin.json, then package.json", [[PLUGIN_DIR_NAME, [{ file: ".kimi-plugin/plugin.json", version: BASE }, { file: "plugin.json", version: MID }, { file: "package.json", version: OLD }]]], BASE],
    ["multiple plugin roots resolve to the highest semver; other names are ignored", [[PLUGIN_DIR_NAME, [{ file: "plugin.json", version: OLD }]], [join("other", PLUGIN_DIR_NAME), [{ file: "plugin.json", version: NEW }]], ["some-other-plugin", [{ file: "plugin.json", version: GREATER }]]], NEW],
  ] as Array<[string, Array<[string, Array<{ file: string; version: string }>]>, string]>)("%s", (_label, plugins, expected) => {
    withDir((home) => {
      const managed = join(home, "plugins", "managed");
      for (const [rel, manifests] of plugins) makeKimiPlugin(managed, rel, manifests);
      expect(detectKimiPluginVersion(home)).toBe(expected);
    });
  });
});

describe("parseCodexInstalledEntries", () => {
  test("returns the full installed[] entries (pluginId + version readable)", () => {
    const entries = parseCodexInstalledEntries(JSON.stringify({
      installed: [
        { pluginId: "documents@openai-primary-runtime", version: NEW },
        { pluginId: `${PLUGIN_DIR_NAME}@mstar-repo`, version: BASE, enabled: true },
      ],
    }));
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry.pluginId === `${PLUGIN_DIR_NAME}@mstar-repo`)?.version).toBe(BASE);
  });

  test("handles missing key, drops non-object entries, and throws on invalid JSON", () => {
    expect(parseCodexInstalledEntries(JSON.stringify({}))).toEqual([]);
    expect(parseCodexInstalledEntries(JSON.stringify({ installed: ["nope", 42, null] }))).toEqual([]);
    expect(() => parseCodexInstalledEntries("{ not json")).toThrow();
  });
});

describe("parseOmpPluginList", () => {
  test("omp 17.x shape: npm + marketplace groups flatten into entries", () => {
    const parsed = parseOmpPluginList(JSON.stringify({
      npm: [{ name: "@mstar-harness/omp", version: BASE }],
      marketplace: [{ name: "other", version: OLD }],
    }));
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.name).toBe("@mstar-harness/omp");
  });

  test("plain array input passes through; { plugins: [...] } is honored; garbage yields []", () => {
    expect(parseOmpPluginList(JSON.stringify([{ name: "a" }]))).toEqual([{ name: "a" }]);
    expect(parseOmpPluginList(JSON.stringify({ plugins: [{ name: "a" }] }))).toEqual([{ name: "a" }]);
    expect(parseOmpPluginList(JSON.stringify({ unrelated: true }))).toEqual([]);
  });
});

describe("findInstalledPlugin + ompEntryVersion", () => {
  test("finds the mstar entry by npm name and reads its version", () => {
    const plugins = parseOmpPluginList(JSON.stringify({
      npm: [
        { name: "unrelated", version: OLD },
        { name: "@mstar-harness/omp", version: BASE, path: "/omp/plugins/node_modules/@mstar-harness/omp", manifest: { name: PLUGIN_DIR_NAME, version: BASE } },
      ],
    }));
    const found = findInstalledPlugin(plugins);
    expect(found).toBeDefined();
    expect(ompEntryVersion(found!)).toBe(BASE);
  });

  test("version precedence: entry.version > manifest.version > package.json at path", () => {
    withDir((entryPath) => {
      writeJsonAt(join(entryPath, "package.json"), { version: OLD });
      expect(ompEntryVersion({ version: BASE })).toBe(BASE);
      expect(ompEntryVersion({ version: "not-semver", manifest: { version: BASE } })).toBe(BASE);
      expect(ompEntryVersion({ path: entryPath })).toBe(OLD);
    });
  });

  test("no readable version anywhere reports null and probe stays bounded", () => {
    expect(ompEntryVersion({})).toBeNull();
    expect(ompEntryVersion({ path: join(tmpdir(), "pva-omp-path-absent") })).toBeNull();
    expect(OMP_LIST_TIMEOUT_MS).toBe(10_000);
  });

  test("detectOmpPluginVersion selects the requested scope and keeps first-match fallback", () => {
    withDir((projectRoot) => {
      const globalEntry = { name: "@mstar-harness/omp", version: OLD, path: join(tmpdir(), "pva-omp-global", ".omp", "plugins", "@mstar-harness", "omp") };
      const projectEntry = { name: "@mstar-harness/omp", version: NEW, path: join(projectRoot, ".omp", "plugins", "@mstar-harness", "omp") };
      expect(detectOmpPluginVersion("project", [globalEntry, projectEntry], projectRoot)).toBe(NEW);
      expect(detectOmpPluginVersion("global", [globalEntry, projectEntry], projectRoot)).toBe(OLD);
      expect(detectOmpPluginVersion("project", [globalEntry], projectRoot)).toBe(OLD);
      expect(detectOmpPluginVersion("project", [{ name: "@mstar-harness/omp", version: BASE }], projectRoot)).toBe(BASE);
    });
  });
});

const ALL_TARGETS: readonly Target[] = ["opencode", "cursor", "codex", "zcode", "omp", "dsh", "kimi", "agy"];

describe("formatPluginVersionDoctorNote", () => {
  test("aligned — same line for every target", () => {
    for (const target of ALL_TARGETS) {
      expect(formatPluginVersionDoctorNote(target, BASE, BASE)).toBe(`Plugin/CLI versions aligned (${BASE}).`);
    }
  });

  test("a newer plugin suggests the matching CLI or a local build, never a floating release", () => {
    for (const target of ALL_TARGETS) {
      const note = formatPluginVersionDoctorNote(target, BASE, NEW);
      expect(note).toContain(`npm i -g @mstar-harness/cli@${NEW}`);
      expect(note).toContain("local CLI build");
      expect(note).not.toContain("@latest");
    }
  });

  test.each([
    ["zcode", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin in ZCode (Settings \u2192 Plugin Management \u2192 update from the mstar-local marketplace).`],
    ["opencode", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin (@mstar-harness/opencode-v2) and restart OpenCode.`],
    ["cursor", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin checkout (git pull, or re-run mstar init --target cursor).`],
    ["codex", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin: codex plugin marketplace upgrade, then codex plugin add morning-star-harness@mstar-repo.`],
    ["omp", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin: omp plugin install @mstar-harness/omp@${NEW}.`],
    ["dsh", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin: re-run mstar init --target dsh (re-adds @mstar-harness/dsh in the web profile).`],
    ["kimi", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin via the Kimi TUI: /plugins install.`],
    ["agy", `CLI ${NEW} is newer than installed plugin ${BASE} \u2014 update the Morning Star plugin: re-run mstar init --target agy (or \`agy plugin install https://github.com/btspoony/mstar-harness\`).`],
  ] as const)("CLI newer: %s", (target, expected) => {
    expect(formatPluginVersionDoctorNote(target, NEW, BASE)).toBe(expected);
  });

  test.each([
    ["zcode", "No installed Morning Star plugin found under ~/.zcode/cli/plugins/cache/ (install from the mstar-local marketplace)."],
    ["opencode", "No installed Morning Star plugin found under ~/.cache/opencode/packages/ (run mstar init --target opencode to add @mstar-harness/opencode-v2)."],
    ["cursor", "No installed Morning Star plugin found under ~/.cursor/plugins/ (run mstar init --target cursor)."],
    ["codex", "No installed Morning Star plugin found in `codex plugin list` (install: codex plugin add morning-star-harness@mstar-repo)."],
    ["omp", "No installed Morning Star plugin found in `omp plugin list` (install: omp plugin install @mstar-harness/omp)."],
    ["dsh", "No installed Morning Star plugin found under ~/.dsh/profiles/ (run mstar init --target dsh to add @mstar-harness/dsh)."],
    ["kimi", "No installed Morning Star plugin found under $KIMI_CODE_HOME/plugins/managed (install via the Kimi TUI: /plugins install)."],
    ["agy", "No installed Morning Star plugin found under ~/.gemini/config/plugins/ (run mstar init --target agy, or `agy plugin install https://github.com/btspoony/mstar-harness`)."],
  ] as const)("not installed: %s", (target, expected) => {
    expect(formatPluginVersionDoctorNote(target, BASE, null)).toBe(expected);
  });

  test("dispatcher honors the no-throw contract and prerelease comparison", () => {
    expect(detectInstalledPluginVersion("not-a-host" as Target, "project")).toBeNull();
    expect(formatPluginVersionDoctorNote("zcode", OLD, RELEASE)).toContain(`@mstar-harness/cli@${RELEASE}`);
  });
});
