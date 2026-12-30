import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compareSemver,
  dshFallbacksSpec,
  dshFallbacksVersion,
  diagnoseZcodeHost,
  HARNESS_MARKERS,
  diagnoseCodexHost,
  diagnoseCursorHost,
  diagnoseDshHost,
  diagnoseKimiHost,
  diagnoseOmpHost,
  detectCodexPluginVersion,
  detectCursorPluginVersionForScope,
  detectKimiPluginVersion,
  detectOpencodePluginVersion,
  detectZcodePluginVersion,
  formatPluginVersionDoctorNote,
  getLocalCommandDefinitions,
  globalInstallPath,
  isCodexAvailable,
  isDshAvailable,
  kimiManagedRoot,
  LEGACY_PROJECT_COMMAND_NAMES,
  legacyCodexMarketplaceNote,
  parseCodexInstalledEntries,
  parseCodexMarketplaceNames,
  parseDshLoaderEntries,
  PROJECT_COMMAND_NAMES,
  projectInstallPath,
  readInstalledFallbacksVersion,
  resolveDshProfileDir,
  validateAgentPlugin,
  validateProjectCommandSkillLinks,
} from "../src/index.js";

const previousProjectRoot = process.env.MSTAR_CLI_PROJECT_ROOT;
const fixtures: string[] = [];

afterEach(() => {
  if (previousProjectRoot === undefined) delete process.env.MSTAR_CLI_PROJECT_ROOT;
  else process.env.MSTAR_CLI_PROJECT_ROOT = previousProjectRoot;
  for (const fixture of fixtures.splice(0)) rmSync(fixture, { recursive: true, force: true });
});

function fixture(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "commands-host-health-"));
  fixtures.push(root);
  return root;
}

function writeJson(root: string, relative: string, value: unknown): void {
  writeText(root, relative, JSON.stringify(value));
}

function writeText(root: string, relative: string, value: string): void {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, value);
}

function writeAgents(root: string, format: "frontmatter" | "plain"): void {
  for (const agent of ["fullstack-dev", "code-reviewer"]) {
    const body = format === "frontmatter" ? `---\nname: ${agent}\ndescription: test\nmodel: test\n---\n` : `agent: ${agent}`;
    writeText(root, `agents/${agent}.md`, body);
  }
}

function writeOmpPluginTree(
  root: string,
  options: {
    identityExtension?: boolean;
    registerIdentityExtension?: boolean;
    skillTierExtension?: boolean;
    registerSkillTierExtension?: boolean;
    skillTierSettings?: unknown;
  } = {},
): void {
  writeJson(root, "plugin.json", { name: "@mstar-harness/omp" });
  for (const skill of ["mstar-harness-core", "orche", "mgr", "pm", "pm-iteration", "drt", "mstar-host", "mstar-delivery"]) {
    writeText(root, `skills/${skill}/SKILL.md`, "synthetic skill");
  }
  for (const command of ["amazing-audit", "codebase-comment-cleanup"]) {
    writeText(root, `commands/${command}.md`, "synthetic command");
  }
  writeText(root, "skills/mstar-host/references/hosts/omp.md", "synthetic host reference");
  if (options.identityExtension !== false) writeText(root, "extensions/mcp-identity.js", "synthetic identity extension");
  if (options.skillTierExtension !== false) writeText(root, "extensions/skill-tier.js", "synthetic skill-tier extension");
  const extensions = [
    ...(options.registerIdentityExtension === false ? [] : ["./extensions/mcp-identity.js"]),
    ...(options.registerSkillTierExtension === false ? [] : ["./extensions/skill-tier.js"]),
  ];
  writeJson(root, "package.json", {
    omp: {
      extensions,
      settings: options.skillTierSettings === undefined
        ? { skillTier: { type: "enum", values: ["full", "core"], default: "full", env: "MSTAR_SKILL_LEVEL" } }
        : options.skillTierSettings,
    },
  });
}

function doctorContext(projectRoot: string) {
  return {
    cwd: projectRoot,
    controlRoot: projectRoot,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startView: async () => ({ url: "", port: 0, close: async () => {} }),
      openBrowser: async () => {},
    },
  };
}

async function withOpenCodeScope(fn: (home: string, projectRoot: string, runDoctor: (scope: "global" | "project") => Promise<unknown>) => Promise<void>) {
  const home = fixture();
  const projectRoot = fixture();
  const homedir = spyOn(os, "homedir").mockReturnValue(home);
  process.env.MSTAR_CLI_PROJECT_ROOT = projectRoot;
  const definition = getLocalCommandDefinitions().find(({ id }) => id === "doctor");
  expect(definition).toBeDefined();
  if (!definition) {
    homedir.mockRestore();
    return;
  }
  try {
    await fn(home, projectRoot, (scope) => definition.execute({ target: "opencode", scope }, doctorContext(projectRoot)));
  } finally {
    homedir.mockRestore();
  }
}

function makeZcodeFixture(options: { marketplace?: boolean; agents?: boolean; manifest?: boolean } = {}) {
  const root = fixture();
  const pluginsRoot = path.join(root, "plugins");
  const harnessRepoPath = path.join(root, "harness");
  mkdirSync(harnessRepoPath, { recursive: true });
  if (options.manifest !== false) writeJson(harnessRepoPath, ".zcode-plugin/plugin.json", { name: "morning-star-harness" });
  if (options.agents !== false) writeAgents(harnessRepoPath, "plain");
  writeJson(pluginsRoot, "known_marketplaces.json", {
    marketplaces: [{ id: "mstar-local", source: { source: "github", repo: "btspoony/mstar-harness" } }],
  });
  if (options.marketplace !== false) {
    writeJson(pluginsRoot, "marketplaces/mstar-local/marketplace.json", {
      name: "mstar-local",
      plugins: [{ name: "morning-star-harness", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });
  }
  return { root, pluginsRoot, harnessRepoPath };
}

describe("host-health helpers", () => {
  test("shared semver comparison applies prerelease precedence", () => {
    const a = "0.0.0-synthetic-a";
    const a1 = "0.0.0-synthetic-a.1";
    const b = "0.0.0-synthetic-b";
    expect(compareSemver(a, a1)).toBeLessThan(0);
    expect(compareSemver(a1, b)).toBeLessThan(0);
    expect(compareSemver("0.0.0", a)).toBeGreaterThan(0);
  });

  test("shared manifest discovery selects highest installed version and preserves note wording", () => {
    const project = fixture();
    const global = fixture();
    const projectVersion = "0.0.0-synthetic-a";
    const globalVersion = "0.0.0-synthetic-b";
    writeJson(project, ".cursor-plugin/plugin.json", { version: projectVersion });
    writeJson(global, "package.json", { version: globalVersion });
    expect(detectCursorPluginVersionForScope("project", { project, global })).toBe(projectVersion);
    expect(detectCursorPluginVersionForScope("global", { project, global })).toBe(globalVersion);
    expect(formatPluginVersionDoctorNote("cursor", globalVersion, globalVersion)).toBe(`Plugin/CLI versions aligned (${globalVersion}).`);
    expect(formatPluginVersionDoctorNote("cursor", globalVersion, null)).toContain("No installed Morning Star plugin found");
  });

  test("shared ZCode discovery tolerates missing manifests and orders cache versions", () => {
    const root = fixture();
    const lower = "0.0.0-synthetic-a";
    const higher = "0.0.0-synthetic-b";
    writeJson(root, `marketplace/morning-star-harness/${lower}/.zcode-plugin/plugin.json`, { version: lower });
    mkdirSync(path.join(root, "marketplace", "morning-star-harness", higher), { recursive: true });
    expect(detectZcodePluginVersion(root)).toBe(higher);
    expect(detectZcodePluginVersion(path.join(root, "missing"))).toBeNull();
  });

  test("shared agent-plugin validation reports schema violations and preserves frontmatter fence rules", () => {
    const root = fixture();
    writeJson(root, "plugin.json", { "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", name: "fixture-plugin" });
    expect(validateAgentPlugin(root)).toMatchObject({ ok: true, errors: [], warnings: [] });

    writeText(root, "skills/demo/SKILL.md", "---\r\nname: demo\r\ndescription: demo skill\r\n---\r\n\r\nbody\r\n");
    expect(validateAgentPlugin(root)).toMatchObject({ ok: true, warnings: [] });
    for (const skillMd of ["---\nname: demo\ndescription: demo skill\n---", "---\n---\n"]) {
      writeText(root, "skills/demo/SKILL.md", skillMd);
      const result = validateAgentPlugin(root);
      expect(result.ok).toBe(true);
      expect(result.warnings).toContain(
        "skills: demo/SKILL.md is missing YAML frontmatter (name and description are required; skill skipped)",
      );
    }

    writeJson(root, "plugin.json", { name: "Invalid--Name" });
    const invalid = validateAgentPlugin(root);
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toContain('plugin.json: "$schema" is required and must be the string https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(invalid.errors.some((error) => error.includes("violates Agent Plugins name rules"))).toBe(true);
  });
});

describe("codex, kimi, and cursor host health", () => {
  test("codex reports legacy marketplace note, detects version, and reports unavailable CLI", () => {
    const root = fixture();
    const legacyPath = path.join(root, ".agents", "plugins", "marketplace.json");
    writeJson(root, ".agents/plugins/marketplace.json", { plugins: [{ name: "morning-star-harness" }] });
    const installedVersion = "0.0.0-synthetic";
    expect(diagnoseCodexHost((args) => {
      if (args[0] === "--version") return "codex 0.0.0-synthetic";
      if (args[1] === "marketplace") return JSON.stringify({ marketplaces: [{ name: "mstar-repo" }] });
      return JSON.stringify({ installed: [{ pluginId: "morning-star-harness@mstar-repo" }] });
    }, legacyPath)).toMatchObject({
      errors: [],
      notes: [
        `Legacy personal marketplace entry found at ${legacyPath} — the morning-star-harness plugin now installs from the repo marketplace (btspoony/mstar-harness). Remove the entry, then install: codex plugin add morning-star-harness@mstar-repo`,
      ],
    });
    expect(detectCodexPluginVersion(() => JSON.stringify({
      installed: [{ pluginId: "morning-star-harness@mstar-repo", version: installedVersion }],
    }))).toBe(installedVersion);

    const unavailable = () => { throw new Error("codex unavailable"); };
    const missingPath = path.join(fixture(), ".agents", "plugins", "marketplace.json");
    expect(diagnoseCodexHost(unavailable, missingPath)).toMatchObject({
      errors: ["codex CLI not found on PATH. Install the Codex CLI (https://github.com/openai/codex), e.g. `npm install -g @openai/codex`, then re-run init."],
      notes: [],
    });
    expect(isCodexAvailable(unavailable)).toBe(false);
    expect(() => parseCodexInstalledEntries("{ invalid json")).toThrow();
    expect(parseCodexMarketplaceNames(JSON.stringify({ marketplaces: [{ name: "mstar-repo" }, {}, null] }))).toEqual(["mstar-repo"]);
    expect(legacyCodexMarketplaceNote(JSON.stringify({ plugins: [] }), missingPath)).toBeNull();
  });

  test("kimi discovers managed plugin and tolerates missing artifact", () => {
    const home = fixture();
    const emptyHome = fixture();
    const installedVersion = "0.0.0-synthetic";
    writeJson(home, "plugins/managed/morning-star-harness/.kimi-plugin/plugin.json", { version: installedVersion });
    expect(kimiManagedRoot(home)).toBe(path.join(home, "plugins", "managed"));
    expect(detectKimiPluginVersion(home)).toBe(installedVersion);
    expect(diagnoseKimiHost(home)).toEqual({ location: kimiManagedRoot(home), errors: [], notes: [] });
    expect(detectKimiPluginVersion(emptyHome)).toBeNull();
    expect(diagnoseKimiHost(emptyHome)).toEqual({ location: kimiManagedRoot(emptyHome), errors: [], notes: [] });
  });

  test("cursor validates project plugin checkout and reports missing marker", () => {
    const projectRoot = fixture();
    const pluginRoot = projectInstallPath(projectRoot);
    mkdirSync(path.join(pluginRoot, ".git"), { recursive: true });
    writeJson(pluginRoot, ".cursor-plugin/plugin.json", { version: "0.0.0-synthetic" });
    writeAgents(pluginRoot, "frontmatter");
    expect(globalInstallPath(projectRoot)).toBe(path.join(projectRoot, ".cursor", "plugins", "local", "morning-star-harness"));
    expect(diagnoseCursorHost("project", { project: pluginRoot })).toEqual({ location: pluginRoot, errors: [] });

    const markerless = fixture();
    mkdirSync(path.join(markerless, ".git"), { recursive: true });
    writeAgents(markerless, "frontmatter");
    expect(diagnoseCursorHost("global", { global: markerless }).errors).toEqual([
      `Missing marker file: ${path.join(markerless, ".cursor-plugin/plugin.json")}`,
    ]);
  });
});

describe("doctor OpenCode scope", () => {
  test("validates global/project config roots and checks project MCP row", async () => {
    await withOpenCodeScope(async (home, projectRoot, runDoctor) => {
      const config = {
        plugins: ["@mstar-harness/opencode-v2@latest"],
        mcp: { servers: { "morning-star": { type: "local", command: ["npx", "-y", "@mstar-harness/cli", "mcp"] } } },
      };
      writeJson(home, path.join(".config", "opencode", "opencode.json"), config);
      writeJson(projectRoot, "opencode.json", config);
      expect(await runDoctor("global")).toMatchObject({ status: "ok", data: { location: path.join(home, ".config", "opencode", "opencode.json") } });
      expect(await runDoctor("project")).toMatchObject({ status: "ok", data: { location: path.join(projectRoot, "opencode.json") } });

      writeJson(home, path.join(".config", "opencode", "opencode.json"), { mcp: { servers: { unrelated: { type: "local", command: ["other"] } } } });
      expect(await runDoctor("project")).toMatchObject({
        status: "ok",
        data: { mcpHealth: { status: "aligned", location: path.join(projectRoot, "opencode.json") } },
      });
    });
  });
});

describe("omp host health", () => {
  test.each([["1.0.0", "2.0.0-alpha.0"], ["2.0.0-alpha.0", "1.0.0"]])("rejects plugin %s with CLI %s", (version, cliVersion) => {
    const root = fixture();
    writeOmpPluginTree(root);
    const result = diagnoseOmpHost({
      harnessRepoPath: root, scope: "global", ompAvailable: true, cliVersion,
      installedPlugins: [{ name: "@mstar-harness/omp", path: root, version }],
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(`@mstar-harness/cli@${cliVersion} init --target omp`);
  });

  test("validates installed omp tree and reports missing plugin, identity/skill-tier extensions, registration, and skills", () => {
    const harnessRepo = fixture();
    const run = (
      installedRoot: string | null,
      opts?: {
        identityExtension?: boolean;
        registerIdentityExtension?: boolean;
        skillTierExtension?: boolean;
        registerSkillTierExtension?: boolean;
      },
      dropSkills: string[] = [],
    ) => {
      if (installedRoot !== null) {
        writeOmpPluginTree(installedRoot, opts);
        for (const skill of dropSkills) {
          rmSync(path.join(installedRoot, "skills", skill), { recursive: true, force: true });
        }
      }
      return diagnoseOmpHost({
        harnessRepoPath: harnessRepo, scope: "global", ompAvailable: true, cliVersion: null,
        installedPlugins: installedRoot === null ? [] : [{ name: "@mstar-harness/omp", path: installedRoot, enabled: true }],
      });
    };

    const validRoot = path.join(harnessRepo, "installed-valid");
    expect(run(validRoot)).toEqual({ location: validRoot, errors: [] });

    const missing = run(null);
    expect(missing.errors).toHaveLength(1);
    expect(missing.errors[0]).toContain("init --target omp --scope global");

    const noExt = path.join(harnessRepo, "installed-no-ext");
    expect(run(noExt, { identityExtension: false }).errors).toContain(
      `Missing omp MCP session identity injection extension: ${path.join(noExt, "extensions", "mcp-identity.js")}. Update @mstar-harness/omp and enable its mcp-identity extension; ACTIVE workflow registration requires the host to supply sessionId on each MCP call.`,
    );

    const noReg = path.join(harnessRepo, "installed-no-reg");
    expect(run(noReg, { registerIdentityExtension: false }).errors).toContain(
      `omp MCP session identity injection is not registered in ${path.join(noReg, "package.json")}. Update @mstar-harness/omp so its mcp-identity extension supplies sessionId for ACTIVE workflow registration.`,
    );

    const noTierExt = path.join(harnessRepo, "installed-no-tier-ext");
    expect(run(noTierExt, { skillTierExtension: false }).errors).toContain(
      `Missing omp skill-tier extension: ${path.join(noTierExt, "extensions", "skill-tier.js")}. Update @mstar-harness/omp so its skill-tier extension exposes the default full tier and the core opt-in skillTier setting.`,
    );

    const noTierReg = path.join(harnessRepo, "installed-no-tier-reg");
    expect(run(noTierReg, { registerSkillTierExtension: false }).errors).toContain(
      `omp skill-tier extension is not registered in ${path.join(noTierReg, "package.json")}. Update @mstar-harness/omp so its skill-tier extension exposes the default full tier and the core opt-in skillTier setting.`,
    );

    const dropped = ["orche", "mgr", "mstar-delivery"];
    const noSkills = path.join(harnessRepo, "installed-no-skills");
    const skillErrors = run(noSkills, undefined, dropped).errors;
    for (const skill of dropped) {
      expect(skillErrors).toContain(`Missing skill: ${path.join(noSkills, "skills", skill, "SKILL.md")}`);
    }
  });

  test("accepts the bundled single skills/ layout with all skills", () => {
    const root = fixture();
    writeOmpPluginTree(root);
    const result = diagnoseOmpHost({
      harnessRepoPath: root, scope: "global", ompAvailable: true, cliVersion: null,
      installedPlugins: [{ name: "@mstar-harness/omp", path: root, enabled: true }],
    });
    expect(result).toEqual({ location: root, errors: [] });
  });

  test("rejects an invalid omp skillTier setting schema", () => {
    const harnessRepo = fixture();
    const invalidSettings = [
      { skillTier: { type: "boolean", values: ["full", "core"], default: "full", env: "MSTAR_SKILL_LEVEL" } },
      { skillTier: { type: "enum", values: ["full", "core"], default: "core", env: "MSTAR_SKILL_LEVEL" } },
      { skillTier: { type: "enum", values: ["full"], default: "full", env: "MSTAR_SKILL_LEVEL" } },
      { skillTier: { type: "enum", values: ["full", "core"], default: "full", env: "MSTAR_SKILL_LEVEL_OTHER" } },
    ];
    for (const [index, settings] of invalidSettings.entries()) {
      const root = path.join(harnessRepo, `installed-invalid-tier-${index}`);
      writeOmpPluginTree(root, { skillTierSettings: settings });
      const result = diagnoseOmpHost({
        harnessRepoPath: harnessRepo, scope: "global", ompAvailable: true, cliVersion: null,
        installedPlugins: [{ name: "@mstar-harness/omp", path: root, enabled: true }],
      });
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain("Invalid omp skillTier setting schema");
    }
  });

  test("reports the omp host reference missing from the shipped skills/ root", () => {
    const root = fixture();
    writeOmpPluginTree(root);
    rmSync(path.join(root, "skills/mstar-host/references/hosts/omp.md"));
    const result = diagnoseOmpHost({
      harnessRepoPath: root, scope: "global", ompAvailable: true, cliVersion: null,
      installedPlugins: [{ name: "@mstar-harness/omp", path: root, enabled: true }],
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toBe(`Missing omp host reference: ${path.join(root, "skills", "mstar-host", "references", "hosts", "omp.md")}`);
  });
});

const DSH_DUMP_BOTH = [
  "# == @mstar-harness/dsh", "- id: mstar", "  name: '@mstar-harness/dsh'", "  config: {}",
  "# == dsh-llm-fallbacks", "- id: llm-fallbacks", "  name: dsh-llm-fallbacks", "  config: {}", "",
].join("\n");
const DSH_DUMP_FALLBACKS_DISABLED = [
  "# == @mstar-harness/dsh", "- id: mstar", "  name: '@mstar-harness/dsh'",
  "# == dsh-llm-fallbacks", "- id: llm-fallbacks", "  name: dsh-llm-fallbacks", "  enabled: false", "",
].join("\n");
const dshProbe = (dump: string) => (args: string[]) => {
  if (args[0] === "--version") return "dsh 0.0.0-synthetic";
  if (args.includes("--dump-config")) return dump;
  throw new Error(`unexpected dsh args: ${args.join(" ")}`);
};

describe("dsh host health", () => {
  test("diagnoses mounted, disabled, missing, and unavailable dsh states", () => {
    const root = fixture();
    writeJson(root, "profiles/web/node_modules/dsh-llm-fallbacks/package.json", { version: dshFallbacksVersion() });
    const profileDir = resolveDshProfileDir(root);
    expect(profileDir).toBe(path.join(root, "profiles", "web"));
    expect(diagnoseDshHost(dshProbe(DSH_DUMP_BOTH), { dshHome: root })).toEqual({
      location: profileDir, errors: [], notes: ["@mstar-harness/dsh: mounted", `${dshFallbacksSpec()}: mounted`],
    });
    expect(diagnoseDshHost(dshProbe(DSH_DUMP_FALLBACKS_DISABLED), { dshHome: root })).toEqual({
      location: profileDir,
      errors: [`${dshFallbacksSpec()} is disabled. Enable it (e.g. remove the disable entry from cordis.patch.yml) and re-run doctor.`],
      notes: ["@mstar-harness/dsh: mounted", `${dshFallbacksSpec()}: disabled`],
    });
    expect(parseDshLoaderEntries(DSH_DUMP_FALLBACKS_DISABLED)?.find((entry) => entry.name === "dsh-llm-fallbacks")?.enabled).toBe(false);

    const emptyRoot = fixture();
    const emptyProfile = resolveDshProfileDir(emptyRoot);
    expect(readInstalledFallbacksVersion(emptyProfile)).toBeNull();
    expect(diagnoseDshHost(dshProbe(DSH_DUMP_BOTH), { dshHome: emptyRoot })).toEqual({
      location: emptyProfile,
      errors: [`${dshFallbacksSpec()} is drifted (profile has unknown, harness pins ${dshFallbacksVersion()}). Run: mstar init --target dsh`],
      notes: ["@mstar-harness/dsh: mounted", `${dshFallbacksSpec()}: drifted (installed unknown, pinned ${dshFallbacksVersion()})`],
    });
    const unavailable = () => { throw new Error("dsh unavailable"); };
    expect(diagnoseDshHost(unavailable, { dshHome: emptyRoot })).toEqual({
      location: emptyProfile,
      errors: ["dsh CLI not found on PATH. Install the DeepSeek Harness CLI (@deepseek-ai/dsh), e.g. `pnpm add -g @deepseek-ai/dsh` or `npm install -g @deepseek-ai/dsh`, then re-run init."],
      notes: [],
    });
    expect(isDshAvailable(unavailable)).toBe(false);
    expect(parseDshLoaderEntries("not a loader dump")).toBeNull();
  });
});

describe("zcode host health", () => {
  test("validates ZCode marketplace, shared plugin markers, and symlink recovery", () => {
    const valid = makeZcodeFixture();
    expect(diagnoseZcodeHost("global", { pluginsRoot: valid.pluginsRoot, harnessRepoPath: valid.harnessRepoPath })).toEqual({
      location: path.join(valid.pluginsRoot, "known_marketplaces.json"), errors: [],
    });

    const missing = makeZcodeFixture({ marketplace: false, agents: false });
    expect(diagnoseZcodeHost("global", { pluginsRoot: missing.pluginsRoot, harnessRepoPath: missing.harnessRepoPath }).errors).toEqual([
      `Missing plugin agents directory: ${path.join(missing.harnessRepoPath, "agents")}`,
      `Missing ZCode marketplace: ${path.join(missing.pluginsRoot, "marketplaces", "mstar-local", "marketplace.json")}`,
    ]);

    const markers = makeZcodeFixture({ manifest: false });
    expect(HARNESS_MARKERS.length).toBeGreaterThan(0);
    for (const marker of HARNESS_MARKERS) {
      writeText(markers.harnessRepoPath, marker, "{}");
      expect(diagnoseZcodeHost("global", { pluginsRoot: markers.pluginsRoot, harnessRepoPath: markers.harnessRepoPath }).errors).toEqual([]);
      rmSync(path.join(markers.harnessRepoPath, marker));
    }
    const noMarkers = diagnoseZcodeHost("global", { pluginsRoot: markers.pluginsRoot, harnessRepoPath: markers.harnessRepoPath }).errors;
    expect(noMarkers).toHaveLength(1);
    for (const marker of HARNESS_MARKERS) expect(noMarkers[0]).toContain(marker);

    const linked = makeZcodeFixture();
    const projectRoot = path.join(linked.root, "project");
    const linkTarget = path.join(linked.root, "elsewhere");
    mkdirSync(linkTarget, { recursive: true });
    mkdirSync(path.join(projectRoot, ".zcode"), { recursive: true });
    symlinkSync(linkTarget, path.join(projectRoot, ".zcode", "plugin-checkout"));
    const linkErrors = diagnoseZcodeHost("project", { pluginsRoot: linked.pluginsRoot, projectRoot, harnessRepoPath: linked.harnessRepoPath }).errors;
    expect(linkErrors.some((error) => error.includes("mstar init --target zcode") && !error.includes("--target cursor"))).toBe(true);
  });
});

describe("opencode-v2 plugin version detection and project command skill links", () => {
  test("detectOpencodePluginVersion reads @mstar-harness/opencode-v2 and ignores retired v1 package", () => {
    const packagesRoot = fixture();
    writeJson(packagesRoot, path.join("@mstar-harness", "opencode@latest", "node_modules", "@mstar-harness", "opencode", "package.json"), { version: "9.9.9" });
    expect(detectOpencodePluginVersion(packagesRoot)).toBeNull();

    writeJson(packagesRoot, path.join("@mstar-harness", "opencode-v2@latest", "node_modules", "@mstar-harness", "opencode-v2", "package.json"), { version: "6.1.0" });
    expect(detectOpencodePluginVersion(packagesRoot)).toBe("6.1.0");
    expect(formatPluginVersionDoctorNote("opencode", "6.2.0", "6.1.0")).toContain("@mstar-harness/opencode-v2");
    expect(formatPluginVersionDoctorNote("opencode", "6.2.0", null)).toContain("@mstar-harness/opencode-v2");
  });

  test("validateProjectCommandSkillLinks accepts valid symlinks and rejects regular files, dangling links, and managed legacy links", () => {
    const root = fixture();
    const projectRoot = path.join(root, "project");
    const harnessRepoPath = path.join(root, "harness");
    for (const name of PROJECT_COMMAND_NAMES) {
      writeText(harnessRepoPath, `commands/${name}.md`, `# ${name}`);
      const link = path.join(projectRoot, ".agents", "skills", name, "SKILL.md");
      mkdirSync(path.dirname(link), { recursive: true });
      symlinkSync(path.join(harnessRepoPath, "commands", `${name}.md`), link);
    }
    const userLegacy = path.join(projectRoot, ".agents", "skills", LEGACY_PROJECT_COMMAND_NAMES[0], "SKILL.md");
    writeText(projectRoot, `.agents/skills/${LEGACY_PROJECT_COMMAND_NAMES[0]}/SKILL.md`, "user-owned file");
    expect(validateProjectCommandSkillLinks(projectRoot, harnessRepoPath, "codex")).toEqual([]);

    const firstLink = path.join(projectRoot, ".agents", "skills", PROJECT_COMMAND_NAMES[0], "SKILL.md");
    rmSync(firstLink);
    writeText(projectRoot, `.agents/skills/${PROJECT_COMMAND_NAMES[0]}/SKILL.md`, "copied regular file");

    const secondLink = path.join(projectRoot, ".agents", "skills", PROJECT_COMMAND_NAMES[1], "SKILL.md");
    rmSync(secondLink);
    symlinkSync(path.join(root, "missing-target.md"), secondLink);

    const managedLegacy = path.join(projectRoot, ".agents", "skills", LEGACY_PROJECT_COMMAND_NAMES[1], "SKILL.md");
    mkdirSync(path.dirname(managedLegacy), { recursive: true });
    symlinkSync(path.join(harnessRepoPath, "commands", `${LEGACY_PROJECT_COMMAND_NAMES[1]}.md`), managedLegacy);

    const errors = validateProjectCommandSkillLinks(projectRoot, harnessRepoPath, "codex");
    expect(errors.some((error) => error.includes("must be a symlink") && error.includes(firstLink))).toBe(true);
    expect(errors.some((error) => error.includes("Could not resolve project command skill symlink") && error.includes(secondLink))).toBe(true);
    expect(errors.some((error) => error.includes("Stale legacy command skill link") && error.includes(managedLegacy) && error.includes("--target codex"))).toBe(true);
    expect(errors.some((error) => error.includes(userLegacy))).toBe(false);
  });
});
