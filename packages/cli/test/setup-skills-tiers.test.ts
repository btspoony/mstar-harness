import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  COMPANION_SKILLS,
  CORE_ENTRY_SKILLS,
  SKILL_CATALOG,
  TOPIC_SKILLS,
  exposedSkillNames,
  resolveSkillLevel,
  type SkillLevel,
} from "../src/setup/skill-tiers";

const CLI_DIST = resolve(import.meta.dir, "../dist/mstar-harness.js");
const REPO_SKILLS_DIR = resolve(import.meta.dir, "../../../skills");

function readPackageVersion(): string {
  const parsed: unknown = JSON.parse(readFileSync(resolve(import.meta.dir, "../package.json"), "utf8"));
  if (parsed !== null && typeof parsed === "object" && "version" in parsed && typeof parsed.version === "string") {
    return parsed.version;
  }
  throw new Error("CLI package.json has no string version");
}

const CLI_PACKAGE_VERSION = readPackageVersion();

type SetupReportShape = {
  level: SkillLevel;
  skills: { level: SkillLevel; exposed: string[] };
};

function parseSetupReport(stdout: string): SetupReportShape {
  const parsed: unknown = JSON.parse(stdout);
  if (
    parsed !== null &&
    typeof parsed === "object" &&
    "level" in parsed &&
    (parsed.level === "core" || parsed.level === "full") &&
    "skills" in parsed &&
    parsed.skills !== null &&
    typeof parsed.skills === "object" &&
    "level" in parsed.skills &&
    (parsed.skills.level === "core" || parsed.skills.level === "full") &&
    "exposed" in parsed.skills &&
    Array.isArray(parsed.skills.exposed) &&
    parsed.skills.exposed.every((entry) => typeof entry === "string")
  ) {
    return {
      level: parsed.level,
      skills: { level: parsed.skills.level, exposed: parsed.skills.exposed },
    };
  }
  throw new Error(`unexpected setup report: ${stdout}`);
}

type TestEnv = Record<string, string>;

function isolatedEnv(home: string, extra: Record<string, string | undefined> = {}): TestEnv {
  const env: TestEnv = {};
  for (const [key, value] of Object.entries(process.env as Record<string, string | undefined>)) {
    if (typeof value !== "string") continue;
    if (
      key.startsWith("MSTAR_") ||
      key === "DSH_HOME" ||
      key === "XDG_DATA_HOME" ||
      key === "KIMI_CODE_HOME" ||
      key === "INIT_CWD" ||
      key === "GIT_DIR" ||
      key === "GIT_WORK_TREE" ||
      key === "GIT_INDEX_FILE"
    ) {
      continue;
    }
    env[key] = value;
  }
  env.HOME = home;
  env.USERPROFILE = home;
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_SYSTEM = "/dev/null";
  env.TZ = "UTC";
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

type Fixture = {
  root: string;
  repo: string;
  home: string;
  env: TestEnv;
  cleanup: () => void;
};

function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "mstar-setup-skills-"));
  const repo = join(root, "repo");
  const home = join(root, "home");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  const env = isolatedEnv(home);
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
  return { root, repo, home, env, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function withFixture(fn: (fixture: Fixture) => void): void {
  const fixture = createFixture();
  try {
    fn(fixture);
  } finally {
    fixture.cleanup();
  }
}

function runCli(cwd: string, env: TestEnv, args: string[]) {
  const result = spawnSync("node", [CLI_DIST, ...args], { cwd, env, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function repoSkillNames(): string[] {
  return readdirSync(REPO_SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

describe("skill tier SSOT", () => {
  test("core tier exposes the method-core and visual delivery skills plus curated companion skills", () => {
    for (const name of [
      "mstar-prepare",
      "mstar-coding-behavior",
      "mstar-verification",
      "mstar-design-md",
      "mstar-design-system",
      "drt",
    ]) {
      expect(CORE_ENTRY_SKILLS).toContain(name);
      expect(TOPIC_SKILLS).not.toContain(name);
    }
    expect(COMPANION_SKILLS.length).toBeGreaterThan(0);
    expect(new Set(SKILL_CATALOG).size).toBe(SKILL_CATALOG.length);
  });

  test("resolveSkillLevel defaults to full and rejects unknown values", () => {
    expect(resolveSkillLevel(undefined)).toBe("full");
    expect(resolveSkillLevel("")).toBe("full");
    expect(resolveSkillLevel("core")).toBe("core");
    expect(resolveSkillLevel("full")).toBe("full");
    expect(() => resolveSkillLevel("bogus")).toThrow(/core/);
  });

  test("bundled catalog matches the repository skills directory", () => {
    expect([...SKILL_CATALOG].sort()).toEqual(repoSkillNames().sort());
    expect(TOPIC_SKILLS).toContain("mstar-audit");
    expect(TOPIC_SKILLS).toContain("mstar-sdd");
    for (const name of ["orche", "pm", "pm-iteration", "mgr", "mstar-harness-core"]) {
      expect(TOPIC_SKILLS).toContain(name);
    }
  });

  test("exposedSkillNames keeps core entries and companions in core, all in full", () => {
    const fullOnly = ["mstar-audit", "mstar-sdd", "orche", "pm", "pm-iteration", "mgr", "mstar-harness-core"];
    const all = [...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS, ...fullOnly, "custom-skill"];
    const core = exposedSkillNames(all, "core");
    expect(core).toEqual([...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS, "custom-skill"].sort());
    for (const name of fullOnly) expect(core).not.toContain(name);

    const full = exposedSkillNames(all, "full");
    expect(full).toEqual([...all].sort());
    expect(exposedSkillNames(all, "core")).toEqual(core);
  });
});

describe("mstar setup skill tier report", () => {
  test("default setup reports full exposure", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const result = runCli(fixture.repo, fixture.env, ["setup", "--no-hooks"]);
      expect(result.status, result.stderr).toBe(0);
      const report = parseSetupReport(result.stdout);
      expect(report.level).toBe("full");
      expect(report.skills.level).toBe("full");
      expect(report.skills.exposed).toEqual(repoSkillNames().sort());
    });
  });

  test("--level core reports core exposure with all companion skills retained", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const result = runCli(fixture.repo, fixture.env, ["setup", "--no-hooks", "--level", "core"]);
      expect(result.status, result.stderr).toBe(0);
      const report = parseSetupReport(result.stdout);
      expect(report.level).toBe("core");
      expect(report.skills.level).toBe("core");
      expect(report.skills.exposed).toEqual(exposedSkillNames(SKILL_CATALOG, "core"));
      for (const name of CORE_ENTRY_SKILLS) expect(report.skills.exposed).toContain(name);
      for (const name of COMPANION_SKILLS) expect(report.skills.exposed).toContain(name);
      for (const name of ["orche", "pm", "pm-iteration", "mgr", "mstar-harness-core", "mstar-audit"]) {
        expect(report.skills.exposed).not.toContain(name);
      }
    });
  });

  test("--level full reports every repo skill", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const result = runCli(fixture.repo, fixture.env, ["setup", "--no-hooks", "--level", "full"]);
      expect(result.status, result.stderr).toBe(0);
      const report = parseSetupReport(result.stdout);
      expect(report.level).toBe("full");
      expect(report.skills.level).toBe("full");
      expect(report.skills.exposed).toEqual(repoSkillNames().sort());
      for (const name of COMPANION_SKILLS) expect(report.skills.exposed).toContain(name);
    });
  });

  test("--level full reports bundled topic skills in an isolated project and ignores unrelated skills/ dirs", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      mkdirSync(join(fixture.repo, "skills", "unrelated-project-skill"), { recursive: true });
      writeFileSync(join(fixture.repo, "skills", "unrelated-project-skill", "SKILL.md"), "project skill\n");
      const result = runCli(fixture.repo, fixture.env, ["setup", "--no-hooks", "--level", "full"]);
      expect(result.status, result.stderr).toBe(0);
      const report = parseSetupReport(result.stdout);
      expect(report.skills.exposed).toEqual([...SKILL_CATALOG].sort());
      for (const name of TOPIC_SKILLS) expect(report.skills.exposed).toContain(name);
      expect(report.skills.exposed).not.toContain("unrelated-project-skill");
    });
  });

  test("--level normalizes CORE and Full case-insensitively", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const core = runCli(fixture.repo, fixture.env, ["setup", "--no-hooks", "--level", "CORE"]);
      expect(core.status, core.stderr).toBe(0);
      expect(parseSetupReport(core.stdout).level).toBe("core");
      const full = runCli(fixture.repo, fixture.env, ["setup", "--no-hooks", "--level", "Full"]);
      expect(full.status, full.stderr).toBe(0);
      expect(parseSetupReport(full.stdout).level).toBe("full");
      expect(resolveSkillLevel("CORE")).toBe("core");
      expect(resolveSkillLevel(" Full ")).toBe("full");
    });
  });

  test("invalid --level exits 2 as a usage error", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const result = runCli(fixture.repo, fixture.env, ["setup", "--no-hooks", "--level", "bogus"]);
      expect(result.status).toBe(2);
      const output = `${result.stdout}\n${result.stderr}`;
      expect(output).toContain("--level");
      expect(output).toContain("core");
      expect(output).toContain("full");
    });
  });
});

describe("mstar init skill tier propagation", () => {
  test("default init level is full and explicit core is accepted under --dry-run", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = { ...fixture.env, MSTAR_CLI_PROJECT_ROOT: fixture.repo };
      const full = runCli(fixture.repo, env, ["init", "--target", "omp", "--dry-run", "--no-global-cli"]);
      expect(full.status, full.stderr).toBe(0);
      expect(full.stdout).toContain("Skill level: full");
      expect(full.stdout).toContain("omp plugin config set @mstar-harness/omp skillTier core");
      expect(full.stdout).not.toContain(".omp/settings.json");
      expect(existsSync(join(fixture.repo, ".omp", "settings.json"))).toBe(false);
      expect(existsSync(join(fixture.home, ".omp", "settings.json"))).toBe(false);

      const core = runCli(fixture.repo, env, ["init", "--target", "omp", "--level", "core", "--dry-run", "--no-global-cli"]);
      expect(core.status, core.stderr).toBe(0);
      expect(core.stdout).toContain("Skill level: core");
      expect(core.stdout).toContain("Would run (user-wide omp setting): omp plugin config set @mstar-harness/omp skillTier core");
      expect(existsSync(join(fixture.repo, ".omp", "settings.json"))).toBe(false);
      expect(existsSync(join(fixture.home, ".omp", "settings.json"))).toBe(false);
    });
  });

  test("opencode config-mode defaults to full and prints a core hint without schema-breaking keys", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = { ...fixture.env, MSTAR_CLI_PROJECT_ROOT: fixture.repo };
      const full = runCli(fixture.repo, env, ["init", "--target", "opencode", "--dry-run", "--no-global-cli"]);
      expect(full.status, full.stderr).toBe(0);
      expect(full.stdout).toContain("Skill level: full");
      expect(full.stdout).not.toContain("MSTAR_SKILL_LEVEL");

      const core = runCli(fixture.repo, env, [
        "init", "--target", "opencode", "--level", "core", "--dry-run", "--no-global-cli",
      ]);
      expect(core.status, core.stderr).toBe(0);
      expect(core.stdout).toContain("Skill level: core");
      expect(core.stdout).toContain("MSTAR_SKILL_LEVEL=core");
      expect(existsSync(join(fixture.repo, "opencode.json"))).toBe(false);
    });
  });

  test("dsh install-mode accepts explicit --level core under --dry-run with a host note", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = { ...fixture.env, MSTAR_CLI_PROJECT_ROOT: fixture.repo };
      const result = runCli(fixture.repo, env, ["init", "--target", "dsh", "--level", "core", "--dry-run", "--no-global-cli"]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain("Skill level: core");
      expect(result.stdout).toContain("Skill level: core (opt-in");
    });
  });

  test("invalid --level exits 2 as a usage error", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = { ...fixture.env, MSTAR_CLI_PROJECT_ROOT: fixture.repo };
      const result = runCli(fixture.repo, env, ["init", "--target", "omp", "--level", "bogus", "--dry-run", "--no-global-cli"]);
      expect(result.status).toBe(2);
      const output = `${result.stdout}\n${result.stderr}`;
      expect(output).toContain("--level");
      expect(output).toContain("core");
      expect(output).toContain("full");
    });
  });
});

describe("omp native skill tier configuration", () => {
  function withFakeOmp(fixture: Fixture): TestEnv & { argv: () => string[] } {
    const binDir = join(fixture.root, "fake-bin");
    mkdirSync(binDir, { recursive: true });
    const pluginsRoot = join(fixture.home, ".omp", "plugins");
    const entry = join(pluginsRoot, "node_modules", "@mstar-harness", "omp");
    const logFile = join(fixture.root, "omp-argv.log");
    const script = [
      "#!/bin/sh",
      `echo "$@" >> ${JSON.stringify(logFile)}`,
      'if [ "$1" = "plugin" ] && [ "$2" = "install" ]; then',
      `  mkdir -p ${JSON.stringify(entry)}`,
      "  exit 0",
      "fi",
      'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then',
      `  if [ -d ${JSON.stringify(entry)} ]; then`,
      `    printf '[{"name":"@mstar-harness/omp","path":"%s","manifest":{"name":"@mstar-harness/omp","version":"%s"}}]\\n' ${JSON.stringify(entry)} ${JSON.stringify(CLI_PACKAGE_VERSION)}`,
      "  else",
      "    printf '[]\\n'",
      "  fi",
      "  exit 0",
      "fi",
      'if [ "$1" = "plugin" ] && [ "$2" = "uninstall" ]; then',
      `  rm -rf ${JSON.stringify(entry)}`,
      "  exit 0",
      "fi",
      "exit 0",
    ].join("\n");
    const fakeOmp = join(binDir, "omp");
    writeFileSync(fakeOmp, `${script}\n`);
    chmodSync(fakeOmp, 0o755);
    return {
      ...fixture.env,
      MSTAR_CLI_PROJECT_ROOT: fixture.repo,
      PATH: `${binDir}:${fixture.env.PATH ?? ""}`,
      argv: () => {
        if (!existsSync(logFile)) return [];
        const raw = readFileSync(logFile, "utf8").trim();
        return raw ? raw.split("\n") : [];
      },
    };
  }

  test("default init keeps project .omp/settings.json untouched and prints core opt-in guidance", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = withFakeOmp(fixture);
      const result = runCli(fixture.repo, env, ["init", "--target", "omp", "--no-global-cli"]);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(result.stdout).toContain("Skill level: full");
      expect(result.stdout).toContain("omp plugin config set @mstar-harness/omp skillTier core");
      expect(existsSync(join(fixture.repo, ".omp", "settings.json"))).toBe(false);
      expect(existsSync(join(fixture.home, ".omp", "settings.json"))).toBe(false);
      expect(env.argv()).not.toContain("plugin config set @mstar-harness/omp skillTier core");
    });
  });

  test("explicit --level full leaves project settings untouched even when a settings file exists", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = withFakeOmp(fixture);
      const settingsPath = join(fixture.repo, ".omp", "settings.json");
      mkdirSync(join(fixture.repo, ".omp"), { recursive: true });
      const before = `${JSON.stringify({ theme: "dark", skills: { ignoredSkills: ["legacy"] } }, null, 2)}\n`;
      writeFileSync(settingsPath, before);
      const result = runCli(fixture.repo, env, ["init", "--target", "omp", "--level", "full", "--no-global-cli"]);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(result.stdout).toContain("Skill level: full");
      expect(readFileSync(settingsPath, "utf8")).toBe(before);
    });
  });

  test("explicit --level core runs the native omp skillTier command and writes no project settings", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = withFakeOmp(fixture);
      const result = runCli(fixture.repo, env, ["init", "--target", "omp", "--level", "core", "--no-global-cli"]);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(result.stdout).toContain("Skill level: core");
      expect(result.stdout).toContain("Native skill tier set to core");
      expect(env.argv()).toContain("plugin config set @mstar-harness/omp skillTier core");
      expect(existsSync(join(fixture.repo, ".omp", "settings.json"))).toBe(false);
      expect(existsSync(join(fixture.home, ".omp", "settings.json"))).toBe(false);
    });
  });

  test("explicit --level core --dry-run prints the exact command without running omp", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const env = withFakeOmp(fixture);
      const result = runCli(fixture.repo, env, ["init", "--target", "omp", "--level", "core", "--dry-run", "--no-global-cli"]);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(result.stdout).toContain("Would run (user-wide omp setting): omp plugin config set @mstar-harness/omp skillTier core");
      expect(env.argv()).toEqual([]);
      expect(existsSync(join(fixture.repo, ".omp", "settings.json"))).toBe(false);
    });
  });
});
