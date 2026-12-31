import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import type { SetupReport } from "../src/setup";

const CLI_DIST = resolve(import.meta.dir, "../dist/mstar-harness.js");

type TestEnv = Record<string, string>;

function makeEnv(home: string): TestEnv {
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
  const root = mkdtempSync(join(tmpdir(), "mstar-setup-artifacts-"));
  const repo = join(root, "repo");
  const home = join(root, "home");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  const env = makeEnv(home);
  const init = spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
  if (init.status !== 0) throw new Error("git init failed");
  return { root, repo, home, env, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function parseReport(stdout: string): SetupReport {
  return JSON.parse(stdout) as SetupReport;
}

function runCli(fixture: Fixture, args: string[]): SetupReport {
  const result = spawnSync("node", [CLI_DIST, ...args], {
    cwd: fixture.repo,
    env: fixture.env,
    encoding: "utf8",
  });
  if (result.stdout === "") throw new Error(`empty CLI stdout: ${result.stderr}`);
  return parseReport(result.stdout);
}

function checkById(report: SetupReport, id: string) {
  const found = report.checks.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing readiness check: ${id}`);
  return found;
}

function seedReadyArtifacts(fixture: Fixture): void {
  mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
  writeFileSync(join(fixture.repo, ".mstarc"), "[config]\n[collaboration]\nmode=local\nrepo_id=fixture\n");
  writeFileSync(join(fixture.repo, ".gitignore"), ".mstar/\n");
  for (const dir of ["knowledge", "specs", "adr", "decisions"]) {
    mkdirSync(join(fixture.repo, ".agents", dir), { recursive: true });
  }
  for (const slug of ["corpus-discovery", "verify-fixture"]) {
    mkdirSync(join(fixture.repo, ".agents", "skills", slug), { recursive: true });
    writeFileSync(
      join(fixture.repo, ".agents", "skills", slug, "SKILL.md"),
      `---\nname: ${slug}\ndescription: fixture\n---\n\n# ${slug}\n`,
    );
  }
  writeFileSync(
    join(fixture.repo, "AGENTS.md"),
    [
      "<!-- mstar:repo-skills:start -->",
      "## Project Skills (`.agents/skills/`)",
      "",
      "Read the matching repo-local skill before editing covered areas (no Morning Star plugin required):",
      "",
      "- [`corpus-discovery`](.agents/skills/corpus-discovery/SKILL.md) - fixture",
      "- [`verify-fixture`](.agents/skills/verify-fixture/SKILL.md) - fixture",
      "<!-- mstar:repo-skills:end -->",
      "",
    ].join("\n"),
  );
  mkdirSync(join(fixture.home, ".mstar", "repos", "_id", "fixture"), { recursive: true });
  writeFileSync(join(fixture.home, ".mstar", "repos", "_id", "fixture", "collaboration.db"), "");
}

describe("setup --check harness artifact readiness", () => {
  test("reports executable recoveries for missing corpora, skills, index, verify cockpit, collaboration.db, and .mstar", () => {
    const fixture = createFixture();
    try {
      const report = runCli(fixture, ["setup", "--check"]);
      expect(checkById(report, "mstar-dir").status).toBe("missing");
      expect(checkById(report, "mstar-dir").nextStep).toContain("mstar harness init");
      const tracked = checkById(report, "tracked-corpora");
      expect(tracked.status).toBe("missing");
      expect(tracked.nextStep).toContain("mstar harness init");
      const skills = checkById(report, "agents-skills");
      expect(skills.status).toBe("missing");
      expect(skills.nextStep).toContain("mstar harness init");
      const index = checkById(report, "agents-index");
      expect(index.status).toBe("missing");
      expect(index.nextStep).toContain("mstar harness sync-agents --apply");
      const verify = checkById(report, "verify-skill");
      expect(verify.status).toBe("missing");
      expect(verify.nextStep).toContain("mstar verify bootstrap --project-dir");
      const collaboration = checkById(report, "collaboration-db");
      expect(collaboration.status).toBe("missing");
      expect(collaboration.nextStep).toContain("mstar store upgrade --operator");
    } finally {
      fixture.cleanup();
    }
  });

  test("accepts underscore verify cockpits such as verify-app_v2", () => {
    const fixture = createFixture();
    try {
      seedReadyArtifacts(fixture);
      mkdirSync(join(fixture.repo, ".agents", "skills", "verify-app_v2"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".agents", "skills", "verify-app_v2", "SKILL.md"),
        "---\nname: verify-app_v2\ndescription: fixture\n---\n\n# verify-app_v2\n",
      );
      const report = runCli(fixture, ["setup", "--check"]);
      const verify = checkById(report, "verify-skill");
      expect(verify.status).toBe("pass");
      expect(verify.detail).toContain("verify-app_v2");
    } finally {
      fixture.cleanup();
    }
  });

  test("reports an unreadable root AGENTS.md as a failed index check without aborting the report", () => {
    if (typeof process.getuid !== "function" || process.getuid() === 0) return;
    const fixture = createFixture();
    try {
      seedReadyArtifacts(fixture);
      const agentsPath = join(fixture.repo, "AGENTS.md");
      chmodSync(agentsPath, 0o000);
      try {
        const report = runCli(fixture, ["setup", "--check"]);
        const index = checkById(report, "agents-index");
        expect(index.status).toBe("fail");
        expect(index.nextStep).toContain("mstar harness sync-agents --apply");
        expect(checkById(report, "collaboration-db").status).toBe("pass");
      } finally {
        chmodSync(agentsPath, 0o644);
      }
    } finally {
      fixture.cleanup();
    }
  });

  test("treats the opt-in decisions corpus as optional unless declared or existing", () => {
    const plain = createFixture();
    try {
      const init = spawnSync("node", [CLI_DIST, "harness", "init", "."], { cwd: plain.repo, env: plain.env, encoding: "utf8" });
      expect(init.status).toBe(0);
      const tracked = checkById(runCli(plain, ["setup", "--check"]), "tracked-corpora");
      expect(tracked.status).toBe("pass");
      expect(tracked.detail).toContain("knowledge=");
      expect(tracked.detail).not.toContain("decisions=");
    } finally {
      plain.cleanup();
    }

    const withDecisions = createFixture();
    try {
      const init = spawnSync("node", [CLI_DIST, "harness", "init", "--decisions", "."], { cwd: withDecisions.repo, env: withDecisions.env, encoding: "utf8" });
      expect(init.status).toBe(0);
      const tracked = checkById(runCli(withDecisions, ["setup", "--check"]), "tracked-corpora");
      expect(tracked.status).toBe("pass");
      expect(tracked.detail).toContain("decisions=");
    } finally {
      withDecisions.cleanup();
    }
  });

  test("passes when artifacts exist and points stale index and missing collaboration.db at their recovery commands", () => {
    const fixture = createFixture();
    try {
      seedReadyArtifacts(fixture);
      const ready = runCli(fixture, ["setup", "--check"]);
      for (const id of ["tracked-corpora", "agents-skills", "agents-index", "verify-skill", "collaboration-db"]) {
        expect(checkById(ready, id).status).toBe("pass");
      }

      writeFileSync(
        join(fixture.repo, "AGENTS.md"),
        "<!-- mstar:repo-skills:start -->\n## stale entry\n<!-- mstar:repo-skills:end -->\n",
      );
      rmSync(join(fixture.home, ".mstar", "repos"), { recursive: true, force: true });
      const broken = runCli(fixture, ["setup", "--check"]);
      const index = checkById(broken, "agents-index");
      expect(index.status).toBe("fail");
      expect(index.nextStep).toContain("mstar harness sync-agents --apply");
      const collaboration = checkById(broken, "collaboration-db");
      expect(collaboration.status).toBe("missing");
      expect(collaboration.nextStep).toContain("mstar store upgrade --operator");

      const applied = spawnSync("node", [CLI_DIST, "harness", "sync-agents", "--apply", "--project-dir", fixture.repo], {
        cwd: fixture.repo,
        env: fixture.env,
        encoding: "utf8",
      });
      expect(applied.status).toBe(0);
      const after = runCli(fixture, ["setup", "--check"]);
      expect(checkById(after, "agents-index").status).toBe("pass");
    } finally {
      fixture.cleanup();
    }
  });
});
