import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { checkGitHooks, installGitHooks, uninstallGitHooks } from "../src/git-hooks";
import type { SetupReport } from "../src/setup";
import { SUPPORTED_TARGETS } from "../src/types";

const CLI_DIST = resolve(import.meta.dir, "../dist/mstar-harness.js");

type TestEnv = Record<string, string>;

function makeEnv(home: string, extra: Record<string, string | undefined> = {}): TestEnv {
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

function withEnv(env: TestEnv, extra: Record<string, string | undefined>): TestEnv {
  const next = { ...env };
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

function runCommand(command: string, args: string[], opts: { cwd: string; env: TestEnv; input?: string }) {
  const result = spawnSync(command, args, {
    cwd: opts.cwd,
    env: opts.env,
    encoding: "utf8",
    ...(opts.input !== undefined ? { input: opts.input } : {}),
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

type Fixture = {
  root: string;
  repo: string;
  home: string;
  env: TestEnv;
  cleanup: () => void;
};

function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "mstar-setup-hooks-"));
  const repo = join(root, "repo");
  const home = join(root, "home");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  const env = makeEnv(home);
  const init = runCommand("git", ["init", "-b", "main"], { cwd: repo, env });
  if (init.status !== 0) throw new Error(`git init failed: ${init.stderr}`);
  git(repo, ["config", "user.name", "Fixture User"], env);
  git(repo, ["config", "user.email", "fixture@example.com"], env);
  writeFileSync(join(repo, "README.md"), "# fixture\n");
  git(repo, ["add", "README.md"], env);
  const commit = git(repo, ["commit", "-m", "initial"], env);
  if (commit.status !== 0) throw new Error(`initial commit failed: ${commit.stderr}`);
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

function git(repo: string, args: string[], env: TestEnv, extra: Record<string, string | undefined> = {}) {
  return runCommand("git", ["-C", repo, ...args], { cwd: repo, env: withEnv(env, extra) });
}

function cli(fixture: Fixture, args: string[], extra: Record<string, string | undefined> = {}) {
  return runCommand("node", [CLI_DIST, ...args], {
    cwd: fixture.repo,
    env: withEnv(fixture.env, extra),
  });
}

function setupHooksCli(fixture: Fixture) {
  const result = cli(fixture, ["setup", "--hooks"]);
  if (result.status !== 0) throw new Error(`setup --hooks failed: ${result.stderr}`);
  return result;
}

function shell(fixture: Fixture, command: string, extra: Record<string, string | undefined> = {}) {
  return runCommand("/bin/sh", ["-c", command], {
    cwd: fixture.repo,
    env: withEnv(fixture.env, extra),
  });
}

function shellAt(fixture: Fixture, cwd: string, command: string, extra: Record<string, string | undefined> = {}) {
  return runCommand("/bin/sh", ["-c", command], {
    cwd,
    env: withEnv(fixture.env, extra),
  });
}

function localHooksPath(repo: string, env: TestEnv): string | null {
  const result = git(repo, ["config", "--local", "--get", "core.hooksPath"], env);
  if (result.status !== 0) return null;
  const value = result.stdout.trim();
  return value === "" ? null : value;
}

function isExecutable(filePath: string): boolean {
  return (statSync(filePath).mode & 0o111) !== 0;
}

function prepareReadyRepo(fixture: Fixture): void {
  mkdirSync(join(fixture.repo, ".mstar"), { recursive: true }); writeFileSync(join(fixture.repo, ".mstarc"), "[config]\n[collaboration]\nmode=local\nrepo_id=fixture\n"); writeFileSync(join(fixture.repo, ".gitignore"), ".mstar/\n");
  for (const d of ["knowledge", "specs", "adr", "decisions"]) mkdirSync(join(fixture.repo, ".agents", d), { recursive: true });
  for (const s of ["corpus-discovery", "verify-fixture"]) { mkdirSync(join(fixture.repo, ".agents", "skills", s), { recursive: true }); writeFileSync(join(fixture.repo, ".agents", "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: fixture\n---\n\n# ${s}\n`); }
  writeFileSync(join(fixture.repo, "AGENTS.md"), "<!-- mstar:repo-skills:start -->\n## Project Skills (`.agents/skills/`)\n\nRead the matching repo-local skill before editing covered areas (no Morning Star plugin required):\n\n- [`corpus-discovery`](.agents/skills/corpus-discovery/SKILL.md) - fixture\n- [`verify-fixture`](.agents/skills/verify-fixture/SKILL.md) - fixture\n<!-- mstar:repo-skills:end -->\n"); mkdirSync(join(fixture.home, ".mstar", "repos", "_id", "fixture"), { recursive: true }); writeFileSync(join(fixture.home, ".mstar", "repos", "_id", "fixture", "collaboration.db"), "");
}

function snapshotTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string, prefix: string): void => {
    for (const entry of readdirSync(current).sort()) {
      const full = join(current, entry);
      const rel = prefix === "" ? entry : `${prefix}/${entry}`;
      if (statSync(full).isDirectory()) {
        out[`${rel}/`] = "";
        walk(full, rel);
      } else {
        out[rel] = readFileSync(full, "utf8");
      }
    }
  };
  walk(dir, "");
  return out;
}

function checkById(report: SetupReport, id: string) {
  const found = report.checks.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing readiness check: ${id}`);
  return found;
}

function parseReport(stdout: string): SetupReport {
  return JSON.parse(stdout) as SetupReport;
}

function writeExecutable(filePath: string, content: string): void {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content);
  chmodSync(filePath, 0o755);
}

describe("git hooks", () => {
  test("install, check, dry-run, and uninstall update repo-local state", () => {
    withFixture((fixture) => {
      const before = checkGitHooks(fixture.repo, { env: fixture.env });
      expect(before.installed).toBe(false);
      expect(before.hooksPath).toBeNull();
      expect(before.hooksPathSource).toBeNull();
      expect(before.preCommit.present).toBe(false);

      const preview = installGitHooks(fixture.repo, { dryRun: true, env: fixture.env });
      expect(preview.action).toBe("would-install");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();

      const installed = installGitHooks(fixture.repo, { env: fixture.env });
      expect(installed.action).toBe("installed");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");
      const preCommitPath = join(fixture.repo, ".mstar", "hooks", "pre-commit");
      const prePushPath = join(fixture.repo, ".mstar", "hooks", "pre-push");
      expect(existsSync(preCommitPath)).toBe(true);
      expect(existsSync(prePushPath)).toBe(true);
      expect(isExecutable(preCommitPath)).toBe(true);
      expect(isExecutable(prePushPath)).toBe(true);

      const installedCheck = checkGitHooks(fixture.repo, { env: fixture.env });
      expect(installedCheck.installed).toBe(true);
      expect(installedCheck.hooksPath).toBe(".mstar/hooks");
      expect(installedCheck.hooksPathSource).toBe("local");
      expect(installedCheck.preCommit).toEqual({ present: true, executable: true });
      expect(installedCheck.prePush).toEqual({ present: true, executable: true });
      expect(installedCheck.chainedPreviousPath).toBeNull();

      const uninstallPreview = uninstallGitHooks(fixture.repo, { dryRun: true, env: fixture.env });
      expect(uninstallPreview.action).toBe("would-uninstall");
      expect(checkGitHooks(fixture.repo, { env: fixture.env }).installed).toBe(true);

      const uninstalled = uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(existsSync(preCommitPath)).toBe(false);
      expect(existsSync(prePushPath)).toBe(false);
      expect(checkGitHooks(fixture.repo, { env: fixture.env }).installed).toBe(false);
      expect(uninstallGitHooks(fixture.repo, { env: fixture.env }).action).toBe("unchanged");
    });
  });

  test("chains an existing core.hooksPath and restores it on uninstall", () => {
    withFixture((fixture) => {
      const previousDir = join(fixture.repo, ".githooks");
      const markerLog = join(fixture.repo, "chained.log");
      const postCheckoutLog = join(fixture.repo, "post-checkout.log");
      writeExecutable(
        join(previousDir, "pre-commit"),
        `#!/bin/sh\nprintf 'chained\\n' >> ${JSON.stringify(markerLog)}\nexit 0\n`,
      );
      writeExecutable(
        join(previousDir, "post-checkout"),
        `#!/bin/sh\nprintf 'post-checkout\\n' >> ${JSON.stringify(postCheckoutLog)}\nexit 0\n`,
      );
      git(fixture.repo, ["config", "--local", "core.hooksPath", ".githooks"], fixture.env);

      const installed = installGitHooks(fixture.repo, { env: fixture.env });
      expect(installed.chainedHooksPath).toBe(".githooks");
      expect(installed.forwardedHooks).toEqual(["post-checkout"]);
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");
      expect(checkGitHooks(fixture.repo, { env: fixture.env }).chainedPreviousPath).toBe(".githooks");
      const postCheckoutForwarder = join(fixture.repo, ".mstar", "hooks", "post-checkout");
      expect(existsSync(postCheckoutForwarder)).toBe(true);
      expect(isExecutable(postCheckoutForwarder)).toBe(true);

      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/chain"], fixture.env).status).toBe(0);
      expect(readFileSync(postCheckoutLog, "utf8")).toContain("post-checkout");
      shell(fixture, "printf 'change\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      const commit = git(fixture.repo, ["commit", "-q", "-m", "chained commit"], fixture.env);
      expect(commit.status).toBe(0);
      expect(readFileSync(markerLog, "utf8")).toContain("chained");

      writeExecutable(join(previousDir, "pre-commit"), "#!/bin/sh\necho 'previous hook refuses' >&2\nexit 1\n");
      shell(fixture, "printf 'more\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-q", "-m", "blocked by previous"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("previous hook refuses");

      writeExecutable(join(previousDir, "pre-commit"), "#!/bin/sh\nexit 0\n");
      const uninstalled = uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".githooks");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
      expect(existsSync(postCheckoutForwarder)).toBe(false);
      expect(existsSync(join(previousDir, "pre-commit"))).toBe(true);
      expect(existsSync(join(previousDir, "post-checkout"))).toBe(true);
    });
  });

  test("chains default .git/hooks hooks when core.hooksPath is unset", () => {
    withFixture((fixture) => {
      const markerLog = join(fixture.repo, "default-hook.log");
      writeExecutable(
        join(fixture.repo, ".git", "hooks", "pre-commit"),
        `#!/bin/sh\nprintf 'default-hook\\n' >> ${JSON.stringify(markerLog)}\nexit 0\n`,
      );
      const installed = installGitHooks(fixture.repo, { env: fixture.env });
      expect(installed.chainedHooksPath).not.toBeNull();
      expect(installed.chainedHooksPath).toContain(".git/hooks");
      expect(checkGitHooks(fixture.repo, { env: fixture.env }).chainedPreviousPath).toBe(installed.chainedHooksPath);

      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/default-chain"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'change\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "default chain"], fixture.env).status).toBe(0);
      expect(readFileSync(markerLog, "utf8")).toContain("default-hook");

      uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(existsSync(join(fixture.repo, ".git", "hooks", "pre-commit"))).toBe(true);
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
    });
  });

  test("blocks absolute locked-path entries from env and manifest", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      mkdirSync(join(fixture.repo, "scripts"), { recursive: true });
      writeFileSync(join(fixture.repo, "scripts", "check.sh"), "#!/bin/sh\necho ok\n");
      writeFileSync(join(fixture.repo, "manifest-locked.txt"), "locked\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: [join(fixture.repo, "manifest-locked.txt")], reason: "absolute lock" }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "scripts/check.sh", "manifest-locked.txt", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "absolute lock fixtures"], fixture.env).status).toBe(0);

      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/abs-locks"], fixture.env).status).toBe(0);

      shell(fixture, "printf 'tamper\\n' >> scripts/check.sh");
      git(fixture.repo, ["add", "scripts/check.sh"], fixture.env);
      const envLocked = git(fixture.repo, ["commit", "-m", "edit absolute env lock"], fixture.env, {
        MSTAR_LOCKED_PATHS: join(fixture.repo, "scripts", "check.sh"),
      });
      expect(envLocked.status).not.toBe(0);
      expect(envLocked.stderr).toContain("scripts/check.sh");
      expect(envLocked.stderr).toContain("locked path");
      git(fixture.repo, ["restore", "--staged", "scripts/check.sh"], fixture.env);

      shell(fixture, "printf 'tamper\\n' >> manifest-locked.txt");
      git(fixture.repo, ["add", "manifest-locked.txt"], fixture.env);
      const manifestLocked = git(fixture.repo, ["commit", "-m", "edit absolute manifest lock"], fixture.env);
      expect(manifestLocked.status).not.toBe(0);
      expect(manifestLocked.stderr).toContain("manifest-locked.txt");
      expect(manifestLocked.stderr).toContain("locked path");
    });
  });

  test("blocks renaming a locked file out of protection", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      writeFileSync(join(fixture.repo, "other.txt"), "other\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: ["locked.test.ts"], reason: "acceptance lock" }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", "other.txt", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "rename fixtures"], fixture.env).status).toBe(0);

      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/rename"], fixture.env).status).toBe(0);
      expect(git(fixture.repo, ["mv", "locked.test.ts", "renamed.test.ts"], fixture.env).status).toBe(0);
      const blocked = git(fixture.repo, ["commit", "-m", "rename locked out"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("locked.test.ts");
      expect(blocked.stderr).toContain("locked path");
    });
  });

  test("reports global .mstar/hooks accurately and refuses unsafe uninstall", () => {
    withFixture((fixture) => {
      const globalConfig = join(fixture.root, "global.gitconfig");
      writeFileSync(globalConfig, "[core]\n\thooksPath = .mstar/hooks\n");
      const globalEnv = withEnv(fixture.env, { GIT_CONFIG_GLOBAL: globalConfig });

      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["config", "--local", "--unset", "core.hooksPath"], fixture.env).status).toBe(0);
      const globalBefore = readFileSync(globalConfig, "utf8");

      const check = checkGitHooks(fixture.repo, { env: globalEnv });
      expect(check.hooksPath).toBe(".mstar/hooks");
      expect(check.hooksPathSource).toBe("global");
      expect(check.hooksPathTarget).toBe(".mstar/hooks");
      expect(check.installed).toBe(true);

      expect(() => uninstallGitHooks(fixture.repo, { env: globalEnv })).toThrow(/global Git config/i);
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(true);
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-push"))).toBe(true);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(readFileSync(globalConfig, "utf8")).toBe(globalBefore);
    });
  });

  test("local install overriding a global core.hooksPath restores the global path on uninstall", () => {
    withFixture((fixture) => {
      const globalConfig = join(fixture.root, "global.gitconfig");
      writeFileSync(globalConfig, "[core]\n\thooksPath = .githooks\n");
      const globalEnv = withEnv(fixture.env, { GIT_CONFIG_GLOBAL: globalConfig });

      const installed = installGitHooks(fixture.repo, { env: globalEnv });
      expect(installed.previousHooksPath).toBe(".githooks");
      expect(installed.chainedHooksPath).toBe(".githooks");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");
      const check = checkGitHooks(fixture.repo, { env: globalEnv });
      expect(check.hooksPathSource).toBe("local");
      expect(check.installed).toBe(true);

      const uninstalled = uninstallGitHooks(fixture.repo, { env: globalEnv });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(readFileSync(globalConfig, "utf8")).toContain(".githooks");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
      const after = checkGitHooks(fixture.repo, { env: globalEnv });
      expect(after.hooksPath).toBe(".githooks");
      expect(after.hooksPathSource).toBe("global");
      expect(after.installed).toBe(false);
    });
  });

  test("surfaces git config mutation failures instead of claiming success", () => {
    withFixture((fixture) => {
      const realGit = runCommand("which", ["git"], { cwd: fixture.repo, env: fixture.env }).stdout.trim();
      const fakeBin = join(fixture.root, "fake-bin");
      const orderMarker = join(fixture.root, "hooks-written-before-config");
      mkdirSync(fakeBin, { recursive: true });
      writeExecutable(
        join(fakeBin, "git"),
        `#!/bin/sh\nrepo=""\nprev=""\nfor arg in "$@"; do\n  if [ "$prev" = "-C" ]; then repo="$arg"; fi\n  prev="$arg"\ndone\ncase "$*" in\n  *"config --local core.hooksPath"*|*"config --local --unset core.hooksPath"*)\n    if [ -n "$repo" ] && [ -f "$repo/.mstar/hooks/pre-commit" ]; then\n      printf 'hooks-written-before-config\\n' > ${JSON.stringify(orderMarker)}\n    fi\n    echo "simulated config failure" >&2\n    exit 1\n    ;;\nesac\nexec ${JSON.stringify(realGit)} "$@"\n`,
      );
      const fakeEnv = withEnv(fixture.env, { PATH: `${fakeBin}:${fixture.env.PATH ?? ""}` });

      expect(() => installGitHooks(fixture.repo, { env: fakeEnv })).toThrow(/core\.hooksPath/);
      expect(existsSync(orderMarker)).toBe(true);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);

      git(fixture.repo, ["config", "--local", "core.hooksPath", ".githooks"], fixture.env);
      rmSync(orderMarker, { force: true });
      expect(() => installGitHooks(fixture.repo, { env: fakeEnv })).toThrow(/core\.hooksPath/);
      expect(existsSync(orderMarker)).toBe(true);
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".githooks");

      installGitHooks(fixture.repo, { env: fixture.env });
      expect(() => uninstallGitHooks(fixture.repo, { env: fakeEnv })).toThrow(/core\.hooksPath/);
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(true);
    });
  });

  test("rejects malicious forwardedHooks path traversal entries in state", () => {
    withFixture((fixture) => {
      installGitHooks(fixture.repo, { env: fixture.env });
      const statePath = join(fixture.repo, ".mstar", "hooks", ".mstar-hooks-state.json");
      const outside = join(fixture.root, "outside-malicious.txt");
      writeFileSync(outside, "keep\n");
      const maliciousState = `${JSON.stringify({
        version: 1,
        previousHooksPath: ".githooks",
        previousHooksPathWasLocal: true,
        chainedHooksPath: ".githooks",
        forwardedHooks: ["../../README.md", "../../../outside-malicious.txt", "..", ".", "a/b", "a\\b"],
      })}\n`;
      writeFileSync(statePath, maliciousState);

      const reinstalled = installGitHooks(fixture.repo, { env: fixture.env });
      expect(reinstalled.previousHooksPath).toBe(".githooks");
      expect(reinstalled.forwardedHooks).toEqual([]);
      expect(readFileSync(join(fixture.repo, "README.md"), "utf8")).toContain("# fixture");
      expect(existsSync(outside)).toBe(true);

      writeFileSync(statePath, maliciousState);
      const uninstalled = uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(readFileSync(join(fixture.repo, "README.md"), "utf8")).toContain("# fixture");
      expect(readFileSync(outside, "utf8")).toBe("keep\n");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".githooks");
    });
  });

  test("reinstall after state loss does not record .mstar/hooks as its own previous path", () => {
    withFixture((fixture) => {
      installGitHooks(fixture.repo, { env: fixture.env });
      rmSync(join(fixture.repo, ".mstar", "hooks", ".mstar-hooks-state.json"), { force: true });

      const reinstalled = installGitHooks(fixture.repo, { env: fixture.env });
      expect(reinstalled.previousHooksPath).toBeNull();
      expect(reinstalled.chainedHooksPath).toBeNull();
      const check = checkGitHooks(fixture.repo, { env: fixture.env });
      expect(check.previousHooksPath).toBeNull();
      expect(check.chainedPreviousPath).toBeNull();

      const uninstalled = uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
    });
  });

  test("detects and forwards non-mstar hooks from the default hooks directory", () => {
    withFixture((fixture) => {
      const markerLog = join(fixture.repo, "commit-msg.log");
      writeExecutable(
        join(fixture.repo, ".git", "hooks", "commit-msg"),
        `#!/bin/sh\nprintf 'forwarded:%s\\n' "$(cat "$1")" >> ${JSON.stringify(markerLog)}\nexit 0\n`,
      );
      const installed = installGitHooks(fixture.repo, { env: fixture.env });
      expect(installed.chainedHooksPath).not.toBeNull();
      expect(installed.chainedHooksPath).toContain(".git/hooks");
      expect(installed.forwardedHooks).toEqual(["commit-msg"]);
      const forwarder = join(fixture.repo, ".mstar", "hooks", "commit-msg");
      expect(existsSync(forwarder)).toBe(true);
      expect(isExecutable(forwarder)).toBe(true);

      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/forward"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'change\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      const commit = git(fixture.repo, ["commit", "-q", "-m", "forwarded message"], fixture.env);
      expect(commit.status).toBe(0);
      expect(readFileSync(markerLog, "utf8")).toContain("forwarded message");

      uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(existsSync(forwarder)).toBe(false);
      expect(existsSync(join(fixture.repo, ".git", "hooks", "commit-msg"))).toBe(true);
    });
  });

  test("rejects symlinked hook destinations and parents without touching targets", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const outsideFile = join(fixture.root, "outside.sh");
      writeFileSync(outsideFile, "#!/bin/sh\necho outside\n");
      chmodSync(outsideFile, 0o644);
      const outsideBefore = readFileSync(outsideFile, "utf8");
      const outsideModeBefore = statSync(outsideFile).mode & 0o777;
      mkdirSync(join(fixture.repo, ".mstar", "hooks"), { recursive: true });
      symlinkSync(outsideFile, join(fixture.repo, ".mstar", "hooks", "pre-commit"));

      expect(() => installGitHooks(fixture.repo, { env: fixture.env })).toThrow(/symlink/i);
      expect(readFileSync(outsideFile, "utf8")).toBe(outsideBefore);
      expect(statSync(outsideFile).mode & 0o777).toBe(outsideModeBefore);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();

      rmSync(join(fixture.repo, ".mstar"), { recursive: true, force: true });
      const outsideDir = join(fixture.root, "outside-hooks");
      mkdirSync(outsideDir, { recursive: true });
      const outsideHook = join(outsideDir, "pre-commit");
      writeFileSync(outsideHook, "#!/bin/sh\nexit 0\n");
      chmodSync(outsideHook, 0o644);
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      symlinkSync(outsideDir, join(fixture.repo, ".mstar", "hooks"));
      const cliResult = cli(fixture, ["setup", "--hooks"]);
      expect(cliResult.status).not.toBe(0);
      expect(cliResult.stderr).toContain("symlink");
      expect(existsSync(outsideHook)).toBe(true);
      expect(statSync(outsideHook).mode & 0o777).toBe(0o644);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();

      rmSync(join(fixture.repo, ".mstar"), { recursive: true, force: true });
      mkdirSync(join(fixture.repo, ".mstar", "hooks"), { recursive: true });
      const outsideState = join(fixture.root, "outside-state.json");
      writeFileSync(outsideState, "sentinel\n");
      symlinkSync(outsideState, join(fixture.repo, ".mstar", "hooks", ".mstar-hooks-state.json"));
      expect(() => installGitHooks(fixture.repo, { env: fixture.env })).toThrow(/symlink/i);
      expect(readFileSync(outsideState, "utf8")).toBe("sentinel\n");
    });
  });

  test("installs and removes hooks across linked worktrees", () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.txt"), "locked\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: ["locked.txt"], reason: "lock" }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.txt", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "lock fixtures"], fixture.env).status).toBe(0);

      const linked = join(fixture.root, "linked-wt");
      expect(git(fixture.repo, ["worktree", "add", "-q", "-b", "feat/linked", linked], fixture.env).status).toBe(0);
      const installed = installGitHooks(fixture.repo, { env: fixture.env });
      expect(installed.worktrees.length).toBeGreaterThanOrEqual(2);
      for (const root of [fixture.repo, linked]) {
        expect(existsSync(join(root, ".mstar", "hooks", "pre-commit"))).toBe(true);
        expect(existsSync(join(root, ".mstar", "hooks", "pre-push"))).toBe(true);
        expect(existsSync(join(root, ".mstar", "hooks", ".mstar-hooks-state.json"))).toBe(true);
      }

      shellAt(fixture, linked, "printf 'tamper\\n' >> locked.txt");
      git(linked, ["add", "locked.txt"], fixture.env);
      const blocked = git(linked, ["commit", "-m", "linked locked edit"], fixture.env, { MSTAR_LOCKED_PATHS: "locked.txt" });
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("locked.txt");
      expect(checkGitHooks(linked, { env: fixture.env }).installed).toBe(true);

      const uninstalled = uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      for (const root of [fixture.repo, linked]) {
        expect(existsSync(join(root, ".mstar", "hooks", "pre-commit"))).toBe(false);
        expect(existsSync(join(root, ".mstar", "hooks", "pre-push"))).toBe(false);
        expect(existsSync(join(root, ".mstar", "hooks", ".mstar-hooks-state.json"))).toBe(false);
      }
    });
  });

  test("parses top-level paths robustly with reordered keys and bracketed reason text", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          reason: "locked: [\"paths\"] and [brackets] in reason",
          unlocked_records: [],
          paths: ["locked.test.ts"],
        }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "reordered manifest"], fixture.env).status).toBe(0);
      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/reordered"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "edit reordered locked"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("locked.test.ts");
    });
  });

  test("still enforces the committed manifest when the working manifest is deleted or emptied", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: ["locked.test.ts"], reason: "lock" }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "lock fixtures"], fixture.env).status).toBe(0);
      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/manifest-bypass"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);

      rmSync(join(fixture.repo, ".mstar", "locked-paths.json"));
      const deletedBlocked = git(fixture.repo, ["commit", "-m", "deleted manifest bypass"], fixture.env);
      expect(deletedBlocked.status).not.toBe(0);
      expect(deletedBlocked.stderr).toContain("locked.test.ts");

      git(fixture.repo, ["checkout", "--", ".mstar/locked-paths.json"], fixture.env);
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: [], reason: "emptied" }, null, 2)}\n`,
      );
      const emptiedBlocked = git(fixture.repo, ["commit", "-m", "emptied manifest bypass"], fixture.env);
      expect(emptiedBlocked.status).not.toBe(0);
      expect(emptiedBlocked.stderr).toContain("locked.test.ts");
    });
  });

  test("honors schema-valid committed unlock records and rejects blank audit fields", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          paths: ["locked.test.ts"],
          reason: "lock",
          unlocked_records: [{ path: "locked.test.ts", reason: "approved", actor: "tester", timestamp: "2026-01-01T00:00:00Z" }],
        }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "valid unlock fixture"], fixture.env).status).toBe(0);
      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/unlock-valid"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const allowed = git(fixture.repo, ["commit", "-q", "-m", "unlocked edit"], fixture.env);
      expect(allowed.status).toBe(0);
    });

    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          paths: ["locked.test.ts"],
          reason: "lock",
          unlocked_records: [
            { path: "locked.test.ts", reason: "", actor: "tester", timestamp: "2026-01-01T00:00:00Z" },
            { path: "locked.test.ts", reason: "approved", actor: "  ", timestamp: "2026-01-01T00:00:00Z" },
            { path: "locked.test.ts", reason: "approved", actor: "tester", timestamp: "" },
          ],
        }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "invalid unlock fixture"], fixture.env).status).toBe(0);
      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/unlock-invalid"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "invalid unlock edit"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("locked.test.ts");
    });
  });

  test("ignores invalid committed manifests without dropping working or valid committed locks", { timeout: 30_000 }, () => {
    for (const scenario of [
      {
        badHead: JSON.stringify({ paths: ["locked.test.ts"], reason: "lock", unlocked: ["locked.test.ts"] }, null, 2),
        repaired: { paths: ["locked.test.ts"], reason: "lock" },
      },
      {
        badHead: '{"paths":["locked.test.ts"],"reason":"bad\\q"}',
        repaired: { paths: [], reason: "lock" },
      },
    ]) {
      withFixture((fixture) => {
        writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
        mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
        writeFileSync(join(fixture.repo, ".mstar", "locked-paths.json"), `${scenario.badHead}\n`);
        git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
        expect(git(fixture.repo, ["commit", "-q", "-m", "bad head manifest"], fixture.env).status).toBe(0);
        installGitHooks(fixture.repo, { env: fixture.env });
        expect(git(fixture.repo, ["switch", "-q", "-c", "feat/repair-manifest"], fixture.env).status).toBe(0);

        writeFileSync(
          join(fixture.repo, ".mstar", "locked-paths.json"),
          `${JSON.stringify(scenario.repaired, null, 2)}\n`,
        );
        shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
        git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
        const locked = git(fixture.repo, ["commit", "-m", "locked edit during repair"], fixture.env);
        expect(locked.status).not.toBe(0);
        expect(locked.stderr).toContain("locked.test.ts");
        git(fixture.repo, ["restore", "--staged", "locked.test.ts"], fixture.env);

        shell(fixture, "printf 'change\\n' >> README.md");
        git(fixture.repo, ["add", "README.md"], fixture.env);
        const unrelated = git(fixture.repo, ["commit", "-q", "-m", "unrelated commit"], fixture.env);
        expect(unrelated.status).toBe(0);

        git(fixture.repo, ["add", ".mstar/locked-paths.json"], fixture.env);
        const repair = git(fixture.repo, ["commit", "-q", "-m", "repair manifest"], fixture.env);
        expect(repair.status).toBe(0);
      });
    }
  });

  test("rejects legacy unlocked arrays with an actionable manifest schema error", () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: ["locked.test.ts"], reason: "lock", unlocked: ["locked.test.ts"] }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "legacy unlocked fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/legacy-unlocked"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "legacy unlocked edit"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("manifest schema");
      expect(blocked.stderr).toContain("mstar verify unlock-tests");
    });
  });

  test("decodes unicode escapes and rejects malformed manifest escapes", () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "café.txt"), "café\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        '{"paths":["caf\\u00e9.txt"],"reason":"unicode lock"}\n',
      );
      git(fixture.repo, ["add", "-f", "café.txt", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "unicode lock fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/unicode-lock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> café.txt");
      git(fixture.repo, ["add", "café.txt"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "unicode locked edit"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("café.txt");
    });

    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "😀.txt"), "emoji\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        '{"paths":["\\ud83d\\ude00.txt"],"reason":"surrogate lock"}\n',
      );
      git(fixture.repo, ["add", "-f", "😀.txt", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "surrogate lock fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/surrogate-lock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> 😀.txt");
      git(fixture.repo, ["add", "😀.txt"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "surrogate locked edit"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("😀.txt");
    });

    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "café.txt"), "café\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        '{"paths":["caf\\u00e9.txt"],"reason":"lock","unlocked_records":[{"path":"caf\\u00e9.txt","reason":"approved","actor":"tester","timestamp":"2026-01-01T00:00:00Z"}]}\n',
      );
      git(fixture.repo, ["add", "-f", "café.txt", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "unicode unlock fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/unicode-unlock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> café.txt");
      git(fixture.repo, ["add", "café.txt"], fixture.env);
      const allowed = git(fixture.repo, ["commit", "-q", "-m", "unicode unlocked edit"], fixture.env);
      expect(allowed.status).toBe(0);
    });

    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        '{"paths":["bad\\q.txt"],"reason":"lock"}\n',
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "invalid escape fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/invalid-escape"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "invalid escape edit"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("manifest schema");
      expect(blocked.stderr).toContain("unsupported JSON escape");
    });
  });

  test("env locks are never unlocked by manifest unlock records", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          paths: ["locked.test.ts"],
          reason: "lock",
          unlocked_records: [{ path: "locked.test.ts", reason: "approved", actor: "tester", timestamp: "2026-01-01T00:00:00Z" }],
        }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "env unlock fixture"], fixture.env).status).toBe(0);
      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/env-unlock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "env locked despite manifest unlock"], fixture.env, {
        MSTAR_LOCKED_PATHS: "locked.test.ts",
      });
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("locked.test.ts");
    });
  });

  test("rejects parent-directory unlock records for individually locked files", () => {
    withFixture((fixture) => {
      mkdirSync(join(fixture.repo, "tests"), { recursive: true });
      writeFileSync(join(fixture.repo, "tests", "a.ts"), "export const a = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          paths: ["tests/a.ts"],
          reason: "lock",
          unlocked_records: [{ path: "tests/", reason: "approved", actor: "tester", timestamp: "2026-01-01T00:00:00Z" }],
        }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "tests/a.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "parent unlock fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/parent-unlock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> tests/a.ts");
      git(fixture.repo, ["add", "tests/a.ts"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "parent unlock edit"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("tests/a.ts");
    });
  });

  test("allows narrower directory unlock records and exact file unlock records", () => {
    withFixture((fixture) => {
      mkdirSync(join(fixture.repo, "tests", "sub"), { recursive: true });
      writeFileSync(join(fixture.repo, "tests", "sub", "a.ts"), "export const a = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          paths: ["tests/"],
          reason: "lock",
          unlocked_records: [{ path: "tests/sub/", reason: "approved", actor: "tester", timestamp: "2026-01-01T00:00:00Z" }],
        }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "tests/sub/a.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "narrow unlock fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/narrow-unlock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> tests/sub/a.ts");
      git(fixture.repo, ["add", "tests/sub/a.ts"], fixture.env);
      const allowed = git(fixture.repo, ["commit", "-q", "-m", "narrow unlock edit"], fixture.env);
      expect(allowed.status).toBe(0);
    });

    withFixture((fixture) => {
      mkdirSync(join(fixture.repo, "tests"), { recursive: true });
      writeFileSync(join(fixture.repo, "tests", "a.ts"), "export const a = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          paths: ["tests/a.ts"],
          reason: "lock",
          unlocked_records: [{ path: "tests/a.ts", reason: "approved", actor: "tester", timestamp: "2026-01-01T00:00:00Z" }],
        }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "tests/a.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "exact unlock fixture"], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/exact-unlock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> tests/a.ts");
      git(fixture.repo, ["add", "tests/a.ts"], fixture.env);
      const allowed = git(fixture.repo, ["commit", "-q", "-m", "exact unlock edit"], fixture.env);
      expect(allowed.status).toBe(0);
    });
  });

  test("working-tree unlock records unlock committed locks through the unlock-tests flow", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: ["locked.test.ts"], reason: "lock" }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "committed lock fixture"], fixture.env).status).toBe(0);
      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/working-unlock"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'tamper\\n' >> locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const baselineBlocked = git(fixture.repo, ["commit", "-m", "baseline committed lock"], fixture.env);
      expect(baselineBlocked.status).not.toBe(0);
      expect(baselineBlocked.stderr).toContain("locked.test.ts");

      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({
          paths: [],
          reason: "lock",
          unlocked_records: [{ path: "locked.test.ts", reason: "approved", actor: "tester", timestamp: "2026-01-01T00:00:00Z" }],
        }, null, 2)}\n`,
      );
      const allowed = git(fixture.repo, ["commit", "-q", "-m", "working unlock edit"], fixture.env);
      expect(allowed.status).toBe(0);
    });
  });

  test("uninstall removes orphaned forwarders after state loss", () => {
    withFixture((fixture) => {
      writeExecutable(join(fixture.repo, ".githooks", "commit-msg"), "#!/bin/sh\nexit 0\n");
      git(fixture.repo, ["config", "--local", "core.hooksPath", ".githooks"], fixture.env);
      const installed = installGitHooks(fixture.repo, { env: fixture.env });
      expect(installed.forwardedHooks).toEqual(["commit-msg"]);
      const forwarder = join(fixture.repo, ".mstar", "hooks", "commit-msg");
      expect(existsSync(forwarder)).toBe(true);
      rmSync(join(fixture.repo, ".mstar", "hooks", ".mstar-hooks-state.json"), { force: true });

      const uninstalled = uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(existsSync(forwarder)).toBe(false);
      expect(existsSync(join(fixture.repo, ".mstar", "hooks"))).toBe(false);
      expect(existsSync(join(fixture.repo, ".githooks", "commit-msg"))).toBe(true);
    });
  });

  test("recovers chained state from a linked worktree after current state loss", () => {
    withFixture((fixture) => {
      writeExecutable(join(fixture.repo, ".githooks", "pre-commit"), "#!/bin/sh\nexit 0\n");
      git(fixture.repo, ["config", "--local", "core.hooksPath", ".githooks"], fixture.env);
      const linked = join(fixture.root, "linked-recover");
      expect(git(fixture.repo, ["worktree", "add", "-q", "-b", "feat/recover", linked], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      rmSync(join(linked, ".mstar", "hooks", ".mstar-hooks-state.json"), { force: true });

      const reinstalled = installGitHooks(linked, { env: fixture.env });
      expect(reinstalled.previousHooksPath).toBe(".githooks");
      expect(reinstalled.chainedHooksPath).toBe(".githooks");
      expect(checkGitHooks(linked, { env: fixture.env }).chainedPreviousPath).toBe(".githooks");

      const uninstalled = uninstallGitHooks(linked, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".githooks");
      expect(existsSync(join(linked, ".mstar", "hooks", "pre-commit"))).toBe(false);
    });
  });

  test("recovers linked state when repo-local core.hooksPath is unset", () => {
    withFixture((fixture) => {
      writeExecutable(join(fixture.repo, ".githooks", "pre-commit"), "#!/bin/sh\nexit 0\n");
      git(fixture.repo, ["config", "--local", "core.hooksPath", ".githooks"], fixture.env);
      const linked = join(fixture.root, "linked-recover-unset");
      expect(git(fixture.repo, ["worktree", "add", "-q", "-b", "feat/recover-unset", linked], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      rmSync(join(linked, ".mstar", "hooks", ".mstar-hooks-state.json"), { force: true });
      expect(git(fixture.repo, ["config", "--local", "--unset", "core.hooksPath"], fixture.env).status).toBe(0);

      const reinstalled = installGitHooks(linked, { env: fixture.env });
      expect(reinstalled.previousHooksPath).toBe(".githooks");
      expect(reinstalled.chainedHooksPath).toBe(".githooks");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");

      const uninstalled = uninstallGitHooks(linked, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".githooks");
    });
  });

  test("ignores malformed linked worktree state candidates", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeExecutable(join(fixture.repo, ".githooks", "pre-commit"), "#!/bin/sh\nexit 0\n");
      git(fixture.repo, ["config", "--local", "core.hooksPath", ".githooks"], fixture.env);
      const linked = join(fixture.root, "linked-recover-invalid");
      expect(git(fixture.repo, ["worktree", "add", "-q", "-b", "feat/recover-invalid", linked], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      rmSync(join(linked, ".mstar", "hooks", ".mstar-hooks-state.json"), { force: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "hooks", ".mstar-hooks-state.json"),
        `${JSON.stringify({ previousHooksPath: 42, forwardedHooks: "nope" })}\n`,
      );

      const reinstalled = installGitHooks(linked, { env: fixture.env });
      expect(reinstalled.previousHooksPath).toBeNull();
      expect(reinstalled.chainedHooksPath).toBeNull();
    });
  });

  test("uninstall leaves unowned symlinks and files in place across worktrees and keeps dry-run in sync", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const linked = join(fixture.root, "linked-ownership");
      expect(git(fixture.repo, ["worktree", "add", "-q", "-b", "feat/ownership", linked], fixture.env).status).toBe(0);
      installGitHooks(fixture.repo, { env: fixture.env });
      const outside = join(fixture.root, "outside-target.txt");
      writeFileSync(outside, "sentinel\n");
      const userLink = join(fixture.repo, ".mstar", "hooks", "custom-user-link");
      symlinkSync(outside, userLink);
      const userFile = join(fixture.repo, ".mstar", "hooks", "custom-user.txt");
      writeFileSync(userFile, "user file\n");
      const linkedOutside = join(fixture.root, "linked-outside-target.txt");
      writeFileSync(linkedOutside, "linked sentinel\n");
      const linkedLink = join(linked, ".mstar", "hooks", "linked-user-link");
      symlinkSync(linkedOutside, linkedLink);
      const linkedFile = join(linked, ".mstar", "hooks", "linked-user.txt");
      writeFileSync(linkedFile, "linked user file\n");

      const preview = uninstallGitHooks(fixture.repo, { dryRun: true, env: fixture.env });
      expect(preview.action).toBe("would-uninstall");
      for (const unowned of ["custom-user-link", "custom-user.txt", "linked-user-link", "linked-user.txt"]) {
        expect(preview.removedScripts).not.toContain(unowned);
      }

      const uninstalled = uninstallGitHooks(fixture.repo, { env: fixture.env });
      expect(uninstalled.action).toBe("uninstalled");
      expect([...uninstalled.removedScripts].sort()).toEqual([...preview.removedScripts].sort());
      expect(existsSync(userLink)).toBe(true);
      expect(readFileSync(outside, "utf8")).toBe("sentinel\n");
      expect(existsSync(userFile)).toBe(true);
      expect(existsSync(linkedLink)).toBe(true);
      expect(readFileSync(linkedOutside, "utf8")).toBe("linked sentinel\n");
      expect(existsSync(linkedFile)).toBe(true);
      for (const root of [fixture.repo, linked]) {
        expect(existsSync(join(root, ".mstar", "hooks", "pre-commit"))).toBe(false);
        expect(existsSync(join(root, ".mstar", "hooks", "pre-push"))).toBe(false);
        expect(existsSync(join(root, ".mstar", "hooks", ".mstar-hooks-state.json"))).toBe(false);
        expect(existsSync(join(root, ".mstar", "hooks"))).toBe(true);
      }
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
    });
  });

  test("uninstall refuses symlinked owned hook paths", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      installGitHooks(fixture.repo, { env: fixture.env });
      const preCommit = join(fixture.repo, ".mstar", "hooks", "pre-commit");
      const outside = join(fixture.root, "outside-hook.sh");
      writeFileSync(outside, "#!/bin/sh\nexit 0\n");
      chmodSync(outside, 0o644);
      rmSync(preCommit);
      symlinkSync(outside, preCommit);

      expect(() => uninstallGitHooks(fixture.repo, { env: fixture.env })).toThrow(/symlink/i);
      expect(readFileSync(outside, "utf8")).toContain("exit 0");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-push"))).toBe(true);
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");
    });
  });

  test("allows non-default branch and tag pushes while checked out on the default branch", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const remote = join(fixture.root, "remote.git");
      expect(runCommand("git", ["init", "--bare", "-q", remote], { cwd: fixture.root, env: fixture.env }).status).toBe(0);
      expect(git(fixture.repo, ["remote", "add", "origin", remote], fixture.env).status).toBe(0);
      expect(git(fixture.repo, ["push", "-q", "-u", "origin", "main"], fixture.env).status).toBe(0);
      setupHooksCli(fixture);
      expect(git(fixture.repo, ["branch", "feat/other"], fixture.env).status).toBe(0);

      expect(git(fixture.repo, ["push", "-q", "origin", "feat/other"], fixture.env).status).toBe(0);
      expect(git(fixture.repo, ["push", "-q", "origin", "HEAD:feat/x"], fixture.env).status).toBe(0);
      expect(git(fixture.repo, ["tag", "v1"], fixture.env).status).toBe(0);
      expect(git(fixture.repo, ["push", "-q", "origin", "--tags"], fixture.env).status).toBe(0);

      shell(fixture, "printf 'next\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "next"], fixture.env, { MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1" }).status).toBe(0);
      const blocked = git(fixture.repo, ["push", "origin", "main"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("default branch");
      const forced = git(fixture.repo, ["push", "--force", "origin", "main"], fixture.env);
      expect(forced.status).not.toBe(0);
      expect(forced.stderr).toContain("MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1");

      const manual = runCommand("/bin/sh", [join(fixture.repo, ".mstar", "hooks", "pre-push")], {
        cwd: fixture.repo,
        env: fixture.env,
        input: "",
      });
      expect(manual.status).not.toBe(0);
      expect(manual.stderr).toContain("default branch");
    });
  });

  test("blocks commits on the default branch with reason and escape", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      setupHooksCli(fixture);
      shell(fixture, "printf 'change\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      const blocked = git(fixture.repo, ["commit", "-m", "blocked on main"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("default branch");
      expect(blocked.stderr).toContain("main");
      expect(blocked.stderr).toContain("MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1");

      const escaped = git(fixture.repo, ["commit", "-q", "-m", "allowed on main"], fixture.env, {
        MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1",
      });
      expect(escaped.status).toBe(0);

      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/commit-ok"], fixture.env).status).toBe(0);
      shell(fixture, "printf 'feature\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      const featureCommit = git(fixture.repo, ["commit", "-q", "-m", "feature commit"], fixture.env);
      expect(featureCommit.status).toBe(0);
    });
  });

  test("blocks staged locked-path edits including shell redirection and manifest writes", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repo, "locked.test.ts"), "export const value = 1;\n");
      mkdirSync(join(fixture.repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(fixture.repo, ".mstar", "locked-paths.json"),
        `${JSON.stringify({ paths: ["locked.test.ts"], reason: "acceptance lock" }, null, 2)}\n`,
      );
      git(fixture.repo, ["add", "-f", "locked.test.ts", ".mstar/locked-paths.json"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "lock fixtures"], fixture.env).status).toBe(0);

      setupHooksCli(fixture);
      expect(git(fixture.repo, ["switch", "-q", "-c", "feat/locks"], fixture.env).status).toBe(0);

      shell(fixture, "printf 'export const value = 2;\\n' > locked.test.ts");
      git(fixture.repo, ["add", "locked.test.ts"], fixture.env);
      const locked = git(fixture.repo, ["commit", "-m", "edit locked file"], fixture.env);
      expect(locked.status).not.toBe(0);
      expect(locked.stderr).toContain("locked.test.ts");
      expect(locked.stderr).toContain("locked");
      expect(locked.stderr).toContain("unlock-tests");
      expect(locked.stderr).toContain("MSTAR_GIT_HOOKS=off");
      git(fixture.repo, ["restore", "--staged", "locked.test.ts"], fixture.env);

      shell(fixture, "printf '\\n' >> .mstar/locked-paths.json");
      git(fixture.repo, ["add", ".mstar/locked-paths.json"], fixture.env);
      const manifest = git(fixture.repo, ["commit", "-m", "edit manifest"], fixture.env);
      expect(manifest.status).not.toBe(0);
      expect(manifest.stderr).toContain(".mstar/locked-paths.json");
      expect(manifest.stderr).toContain("Recovery");
      git(fixture.repo, ["restore", "--staged", ".mstar/locked-paths.json"], fixture.env);

      mkdirSync(join(fixture.repo, "src"), { recursive: true });
      shell(fixture, "printf 'protected\\n' > src/protected.txt");
      git(fixture.repo, ["add", "src/protected.txt"], fixture.env);
      const envLocked = git(fixture.repo, ["commit", "-m", "edit env locked"], fixture.env, {
        MSTAR_LOCKED_PATHS: "other.txt, src/protected.txt",
      });
      expect(envLocked.status).not.toBe(0);
      expect(envLocked.stderr).toContain("src/protected.txt");
      expect(envLocked.stderr).toContain("MSTAR_LOCKED_PATHS");

      const colonLocked = git(fixture.repo, ["commit", "-m", "edit colon locked"], fixture.env, {
        MSTAR_LOCKED_PATHS: "other.txt:src/protected.txt",
      });
      expect(colonLocked.status).not.toBe(0);
      expect(colonLocked.stderr).toContain("src/protected.txt");
      expect(colonLocked.stderr).toContain("MSTAR_LOCKED_PATHS");

      const escaped = git(fixture.repo, ["commit", "-q", "-m", "skip checks"], fixture.env, {
        MSTAR_LOCKED_PATHS: "src/protected.txt",
        MSTAR_GIT_HOOKS: "off",
      });
      expect(escaped.status).toBe(0);
    });
  });

  test("blocks default-branch pushes and force pushes with escape", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      const remote = join(fixture.root, "remote.git");
      expect(runCommand("git", ["init", "--bare", "-q", remote], { cwd: fixture.root, env: fixture.env }).status).toBe(0);
      expect(git(fixture.repo, ["remote", "add", "origin", remote], fixture.env).status).toBe(0);
      expect(git(fixture.repo, ["push", "-q", "-u", "origin", "main"], fixture.env).status).toBe(0);

      setupHooksCli(fixture);
      shell(fixture, "printf 'push change\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "next"], fixture.env, { MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1" }).status).toBe(0);
      const remoteBefore = runCommand("git", ["--git-dir", remote, "rev-parse", "refs/heads/main"], { cwd: fixture.root, env: fixture.env }).stdout.trim();

      const blocked = git(fixture.repo, ["push", "origin", "main"], fixture.env);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("default branch");
      expect(blocked.stderr).toContain("main");
      expect(blocked.stderr).toContain("MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1");
      const remoteAfterBlocked = runCommand("git", ["--git-dir", remote, "rev-parse", "refs/heads/main"], { cwd: fixture.root, env: fixture.env }).stdout.trim();
      expect(remoteAfterBlocked).toBe(remoteBefore);

      const forceBlocked = git(fixture.repo, ["push", "--force", "origin", "main"], fixture.env);
      expect(forceBlocked.status).not.toBe(0);
      expect(forceBlocked.stderr).toContain("MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1");

      const escaped = git(fixture.repo, ["push", "origin", "main"], fixture.env, { MSTAR_ALLOW_DEFAULT_BRANCH_PUSH: "1" });
      expect(escaped.status).toBe(0);
      const localHead = git(fixture.repo, ["rev-parse", "HEAD"], fixture.env).stdout.trim();
      const remoteAfterPush = runCommand("git", ["--git-dir", remote, "rev-parse", "refs/heads/main"], { cwd: fixture.root, env: fixture.env }).stdout.trim();
      expect(remoteAfterPush).toBe(localHead);

      shell(fixture, "printf 'global escape\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      expect(git(fixture.repo, ["commit", "-q", "-m", "escape commit"], fixture.env, { MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1" }).status).toBe(0);
      const globallySkipped = git(fixture.repo, ["push", "origin", "main"], fixture.env, { MSTAR_GIT_HOOKS: "off" });
      expect(globallySkipped.status).toBe(0);
    });
  });

  test("MSTAR_GIT_HOOKS=off skips all mstar hook checks", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      setupHooksCli(fixture);
      shell(fixture, "printf 'change\\n' >> README.md");
      git(fixture.repo, ["add", "README.md"], fixture.env);
      const skipped = git(fixture.repo, ["commit", "-q", "-m", "skip on main"], fixture.env, { MSTAR_GIT_HOOKS: "off" });
      expect(skipped.status).toBe(0);
    });
  });
});

describe("mstar setup", () => {
  test("--dry-run previews readiness and writes nothing", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      mkdirSync(join(fixture.home, ".omp"), { recursive: true });
      writeFileSync(join(fixture.home, ".omp", "config.json"), "{\"sentinel\":true}\n");
      const homeBefore = snapshotTree(fixture.home);

      const result = cli(fixture, ["setup", "--dry-run"]);
      expect(result.status).toBe(0);
      const report = parseReport(result.stdout);
      expect(report.command).toBe("setup");
      expect(report.level).toBe("full");
      expect(report.mcp).toEqual({ enabled: false, profile: null });
      expect(checkById(report, "mcp").status).toBe("pass");
      expect(report.dryRun).toBe(true);
      expect(report.readOnly).toBe(true);
      expect(report.hooks.action).toBe("would-install");
      expect(checkById(report, "git-root").status).toBe("pass");
      expect(checkById(report, "mstar-dir").status).toBe("pass");
      expect(checkById(report, "mstarc").status).toBe("pass");
      expect(checkById(report, "gitignore-mstar").status).toBe("pass");
      const hooksCheck = checkById(report, "git-hooks");
      expect(hooksCheck.status).toBe("missing");
      expect(hooksCheck.nextStep).toContain("mstar setup --hooks");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(snapshotTree(fixture.home)).toEqual(homeBefore);
    });
  });

  test("default full installs hooks and reports complete readiness", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      mkdirSync(join(fixture.home, ".omp"), { recursive: true });
      writeFileSync(join(fixture.home, ".omp", "config.json"), "{\"sentinel\":true}\n");
      const homeBefore = snapshotTree(fixture.home);

      const result = cli(fixture, ["setup"]);
      expect(result.status).toBe(0);
      const report = parseReport(result.stdout);
      expect(report.level).toBe("full");
      expect(checkById(report, "host").status).toBe("pass");
      expect(report.hooks.action).toBe("installed");
      expect(report.hooks.installed).toBe(true);
      expect(report.ready).toBe(true);
      expect(checkById(report, "git-hooks").status).toBe("pass");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(true);
      expect(snapshotTree(fixture.home)).toEqual(homeBefore);

      const core = cli(fixture, ["setup", "--ci", "--level", "core"]);
      expect(core.status).toBe(0);
      const coreReport = parseReport(core.stdout);
      expect(coreReport.level).toBe("core");
      expect(coreReport.ci).toBe(true);
      expect(coreReport.readOnly).toBe(true);
      expect(coreReport.ready).toBe(true);
      expect(coreReport.hooks.action).toBe("none");
      expect(snapshotTree(fixture.home)).toEqual(homeBefore);
    });
  });

  test("setup --with-mcp --mcp-profile full reports opt-in MCP exposure", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      const result = cli(fixture, ["setup", "--with-mcp", "--mcp-profile", "full"]);
      expect(result.status).toBe(0);
      const report = parseReport(result.stdout);
      expect(report.mcp).toEqual({ enabled: true, profile: "full" });
      expect(checkById(report, "mcp").detail).toContain("profile full");
    });
  });

  test("setup refuses --mcp-profile without --with-mcp", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      const result = cli(fixture, ["setup", "--mcp-profile", "runtime"]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("--mcp-profile");
      expect(result.stderr).toContain("--with-mcp");
    });
  });

  test("--level full adds host readiness checks", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      mkdirSync(join(fixture.home, ".omp"), { recursive: true });

      const result = cli(fixture, ["setup", "--hooks", "--level", "full"]);
      expect(result.status).toBe(0);
      const report = parseReport(result.stdout);
      expect(report.level).toBe("full");
      expect(report.hooks.action).toBe("installed");
      expect(report.hosts.detected).toContain("omp");
      expect(checkById(report, "host").status).toBe("pass");
      expect(report.ready).toBe(true);

      const ci = cli(fixture, ["setup", "--ci", "--level", "full"]);
      expect(ci.status).toBe(0);
      expect(parseReport(ci.stdout).ready).toBe(true);
    });
  });

  test("--level full detects all supported hosts and the cursor-agent binary", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      mkdirSync(join(fixture.home, ".config", "opencode"), { recursive: true });
      writeFileSync(join(fixture.home, ".config", "opencode", "opencode.json"), "{}\n");
      for (const dir of [".cursor", ".codex", ".zcode", ".omp", ".dsh", ".kimi-code", ".gemini/config/agents"]) {
        mkdirSync(join(fixture.home, dir), { recursive: true });
      }
      const result = cli(fixture, ["setup", "--hooks", "--level", "full"]);
      expect(result.status).toBe(0);
      const report = parseReport(result.stdout);
      expect(report.hosts.detected).toEqual(expect.arrayContaining([...SUPPORTED_TARGETS]));
      for (const target of SUPPORTED_TARGETS) {
        const host = report.hosts.checks.find((entry) => entry.host === target);
        expect(host?.detected).toBe(true);
      }
      expect(checkById(report, "host").status).toBe("pass");
    });

    const binaryFixture = createFixture();
    try {
      const fakeBin = join(binaryFixture.root, "fake-bin");
      mkdirSync(fakeBin, { recursive: true });
      writeExecutable(join(fakeBin, "cursor-agent"), "#!/bin/sh\nexit 0\n");
      const binaryEnv = withEnv(binaryFixture.env, { PATH: `${fakeBin}:${binaryFixture.env.PATH ?? ""}` });
      const binaryResult = runCommand("node", [CLI_DIST, "setup", "--check", "--level", "full"], {
        cwd: binaryFixture.repo,
        env: binaryEnv,
      });
      const binaryReport = parseReport(binaryResult.stdout);
      expect(binaryReport.hosts.detected).toContain("cursor");
    } finally {
      binaryFixture.cleanup();
    }
  });

  test("--level full detects hosts from project-root markers", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      writeFileSync(join(fixture.repo, "opencode.json"), "{}\n");
      for (const dir of [".cursor-plugin", ".codex", ".zcode", ".omp", ".dsh", ".kimi", ".agents/agents"]) {
        mkdirSync(join(fixture.repo, dir), { recursive: true });
      }
      const result = cli(fixture, ["setup", "--check", "--level", "full"]);
      const report = parseReport(result.stdout);
      for (const target of SUPPORTED_TARGETS) {
        const host = report.hosts.checks.find((entry) => entry.host === target);
        expect(host?.detected).toBe(true);
      }
    });
  });

  test("read-only modes report symlinked hook layout as structured readiness failure", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      const outsideDir = join(fixture.root, "outside-hooks");
      mkdirSync(outsideDir, { recursive: true });
      const outsideHook = join(outsideDir, "pre-commit");
      writeFileSync(outsideHook, "#!/bin/sh\nexit 0\n");
      chmodSync(outsideHook, 0o644);
      symlinkSync(outsideDir, join(fixture.repo, ".mstar", "hooks"));
      for (const args of [["setup", "--check"], ["setup", "--ci"], ["setup", "--dry-run"]]) {
        const result = cli(fixture, args);
        expect(result.status).not.toBe(0);
        expect(result.stderr).not.toContain("Setup failed:");
        const report = parseReport(result.stdout);
        expect(report.ready).toBe(false);
        expect(report.hooks.error).toBeTruthy();
        const hookCheck = checkById(report, "git-hooks");
        expect(hookCheck.status).toBe("fail");
        expect(hookCheck.nextStep).toBeTruthy();
      }
      expect(existsSync(outsideHook)).toBe(true);
      expect(statSync(outsideHook).mode & 0o777).toBe(0o644);
    });
  });

  test("checks gitignore coverage in a single batched check-ignore invocation", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      writeFileSync(join(fixture.repo, ".gitignore"), ".mstar/\n");
      mkdirSync(join(fixture.repo, ".mstar", "sub"), { recursive: true });
      writeFileSync(join(fixture.repo, ".mstar", "a.txt"), "a\n");
      writeFileSync(join(fixture.repo, ".mstar", "sub", "b.txt"), "b\n");
      const realGit = runCommand("which", ["git"], { cwd: fixture.repo, env: fixture.env }).stdout.trim();
      const fakeBin = join(fixture.root, "fake-bin");
      const callLog = join(fixture.root, "check-ignore.log");
      mkdirSync(fakeBin, { recursive: true });
      writeExecutable(
        join(fakeBin, "git"),
        `#!/bin/sh\ncase "$*" in\n  *"check-ignore"*) printf 'check-ignore\\n' >> ${JSON.stringify(callLog)} ;;\nesac\nexec ${JSON.stringify(realGit)} "$@"\n`,
      );
      const env = withEnv(fixture.env, { PATH: `${fakeBin}:${fixture.env.PATH ?? ""}` });
      const result = runCommand("node", [CLI_DIST, "setup", "--check"], { cwd: fixture.repo, env });
      const report = parseReport(result.stdout);
      expect(checkById(report, "gitignore-mstar").status).toBe("pass");
      expect(readFileSync(callLog, "utf8").trim().split("\n")).toHaveLength(1);
    });
  });

  test("handles large batched check-ignore output beyond the default buffer", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      writeFileSync(join(fixture.repo, ".gitignore"), ".mstar/\n");
      writeFileSync(join(fixture.repo, ".mstar", "a.txt"), "a\n");
      const realGit = runCommand("which", ["git"], { cwd: fixture.repo, env: fixture.env }).stdout.trim();
      const fakeBin = join(fixture.root, "fake-bin-large");
      mkdirSync(fakeBin, { recursive: true });
      writeExecutable(
        join(fakeBin, "git"),
        `#!/bin/sh\ncase "$*" in\n  *"check-ignore"*)\n    tr '\\0' '\\n' | tr '\\n' '\\0'\n    printf '\\0'\n    head -c 1200000 /dev/zero | tr '\\0' 'x'\n    exit 0\n    ;;\nesac\nexec ${JSON.stringify(realGit)} "$@"\n`,
      );
      const env = withEnv(fixture.env, { PATH: `${fakeBin}:${fixture.env.PATH ?? ""}` });
      const result = runCommand("node", [CLI_DIST, "setup", "--check"], { cwd: fixture.repo, env });
      const report = parseReport(result.stdout);
      expect(checkById(report, "gitignore-mstar").status).toBe("pass");
    });
  });

  test("reports batched check-ignore failures as actionable readiness failures", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      writeFileSync(join(fixture.repo, ".gitignore"), ".mstar/\n");
      const realGit = runCommand("which", ["git"], { cwd: fixture.repo, env: fixture.env }).stdout.trim();
      const fakeBin = join(fixture.root, "fake-bin-error");
      mkdirSync(fakeBin, { recursive: true });
      writeExecutable(
        join(fakeBin, "git"),
        `#!/bin/sh\ncase "$*" in\n  *"check-ignore"*)\n    echo "fatal: simulated check-ignore failure" >&2\n    exit 2\n    ;;\nesac\nexec ${JSON.stringify(realGit)} "$@"\n`,
      );
      const env = withEnv(fixture.env, { PATH: `${fakeBin}:${fixture.env.PATH ?? ""}` });
      const result = runCommand("node", [CLI_DIST, "setup", "--check"], { cwd: fixture.repo, env });
      expect(result.status).not.toBe(0);
      expect(result.stderr).not.toContain("Setup failed:");
      const report = parseReport(result.stdout);
      const gitignoreCheck = checkById(report, "gitignore-mstar");
      expect(gitignoreCheck.status).toBe("fail");
      expect(gitignoreCheck.detail).toContain("check-ignore");
      expect(gitignoreCheck.nextStep).toBeTruthy();
    });
  });

  test("accepts .mstar/ ignored by git exclude rules without a root .gitignore", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      rmSync(join(fixture.repo, ".gitignore"));
      mkdirSync(join(fixture.repo, ".git", "info"), { recursive: true });
      writeFileSync(join(fixture.repo, ".git", "info", "exclude"), ".mstar/\n");
      const result = cli(fixture, ["setup", "--check"]);
      const report = parseReport(result.stdout);
      expect(checkById(report, "gitignore-mstar").status).toBe("pass");
    });
  });

  test("fails when a nested .mstar/.gitignore negation re-exposes files", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      writeFileSync(join(fixture.repo, ".gitignore"), ".mstar/*\n");
      writeFileSync(join(fixture.repo, ".mstar", ".gitignore"), "!notes/\n");
      const result = cli(fixture, ["setup", "--check"]);
      const report = parseReport(result.stdout);
      expect(checkById(report, "gitignore-mstar").status).toBe("fail");
    });
  });

  test("uses effective git ignore rules including negations", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      writeFileSync(join(fixture.repo, ".gitignore"), ".mstar/*\n!.mstar/notes/\n");
      const result = cli(fixture, ["setup", "--check"]);
      const report = parseReport(result.stdout);
      const gitignoreCheck = checkById(report, "gitignore-mstar");
      expect(gitignoreCheck.status).toBe("fail");
      expect(gitignoreCheck.detail).toContain("uncovered probe");
      expect(gitignoreCheck.nextStep).toContain(".mstar/");
    });
  });

  test("--hooks, --no-hooks, and --uninstall-hooks control hook state", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);

      const noHooks = cli(fixture, ["setup", "--no-hooks"]);
      expect(noHooks.status).toBe(0);
      const noHooksReport = parseReport(noHooks.stdout);
      expect(noHooksReport.hooks.action).toBe("none");
      expect(noHooksReport.hooks.installed).toBe(false);
      expect(checkById(noHooksReport, "git-hooks").status).toBe("missing");
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);

      const withHooks = cli(fixture, ["setup", "--hooks"]);
      expect(withHooks.status).toBe(0);
      expect(parseReport(withHooks.stdout).hooks.action).toBe("installed");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");

      const uninstalled = cli(fixture, ["setup", "--uninstall-hooks"]);
      expect(uninstalled.status).toBe(0);
      const uninstalledReport = parseReport(uninstalled.stdout);
      expect(uninstalledReport.hooks.action).toBe("uninstalled");
      expect(uninstalledReport.hooks.installed).toBe(false);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
    });
  });

  test("--uninstall-hooks restores a chained previous core.hooksPath and respects --dry-run", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      writeExecutable(join(fixture.repo, ".githooks", "pre-commit"), "#!/bin/sh\nexit 0\n");
      git(fixture.repo, ["config", "--local", "core.hooksPath", ".githooks"], fixture.env);

      const installed = cli(fixture, ["setup", "--hooks"]);
      expect(installed.status).toBe(0);
      expect(parseReport(installed.stdout).hooks.chainedPreviousPath).toBe(".githooks");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");

      const preview = cli(fixture, ["setup", "--uninstall-hooks", "--dry-run"]);
      expect(preview.status).toBe(0);
      expect(parseReport(preview.stdout).hooks.action).toBe("would-uninstall");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".mstar/hooks");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(true);

      const uninstalled = cli(fixture, ["setup", "--uninstall-hooks"]);
      expect(uninstalled.status).toBe(0);
      expect(parseReport(uninstalled.stdout).hooks.action).toBe("uninstalled");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(".githooks");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
    });
  });

  test("--check reports readiness and hook status read-only with --ci exit semantics", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      prepareReadyRepo(fixture);
      mkdirSync(join(fixture.home, ".omp"), { recursive: true });
      writeFileSync(join(fixture.home, "sentinel.txt"), "untouched\n");
      const homeBefore = snapshotTree(fixture.home);

      const help = cli(fixture, ["setup", "--help"]);
      expect(help.status).toBe(0);
      expect(help.stdout).toContain("--check");

      const incomplete = cli(fixture, ["setup", "--check"]);
      expect(incomplete.status).not.toBe(0);
      const incompleteReport = parseReport(incomplete.stdout);
      expect(incompleteReport.check).toBe(true);
      expect(incompleteReport.ci).toBe(false);
      expect(incompleteReport.readOnly).toBe(true);
      expect(incompleteReport.ready).toBe(false);
      expect(incompleteReport.hooks.action).toBe("none");
      expect(incompleteReport.hooks.installed).toBe(false);
      expect(checkById(incompleteReport, "git-hooks").status).toBe("missing");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(snapshotTree(fixture.home)).toEqual(homeBefore);

      setupHooksCli(fixture);
      const hooksDirBefore = snapshotTree(join(fixture.repo, ".mstar", "hooks"));
      const configBefore = localHooksPath(fixture.repo, fixture.env);

      const ready = cli(fixture, ["setup", "--check"]);
      expect(ready.status).toBe(0);
      const readyReport = parseReport(ready.stdout);
      expect(readyReport.check).toBe(true);
      expect(readyReport.ci).toBe(false);
      expect(readyReport.ready).toBe(true);
      expect(readyReport.hooks.action).toBe("none");
      expect(readyReport.hooks.installed).toBe(true);
      expect(checkById(readyReport, "git-hooks").status).toBe("pass");
      expect(localHooksPath(fixture.repo, fixture.env)).toBe(configBefore);
      expect(snapshotTree(join(fixture.repo, ".mstar", "hooks"))).toEqual(hooksDirBefore);
      expect(snapshotTree(fixture.home)).toEqual(homeBefore);
    });
  });

  test("--ci exits non-zero and stays deterministic when readiness is incomplete", { timeout: 30_000 }, () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.home, "sentinel.txt"), "untouched\n");
      const homeBefore = snapshotTree(fixture.home);

      const first = cli(fixture, ["setup", "--ci"]);
      const second = cli(fixture, ["setup", "--ci"]);
      expect(first.status).not.toBe(0);
      expect(second.status).not.toBe(0);
      const firstReport = parseReport(first.stdout);
      const secondReport = parseReport(second.stdout);
      expect(firstReport.ready).toBe(false);
      expect(firstReport.ci).toBe(true);
      expect(secondReport).toEqual(firstReport);
      const missing = firstReport.checks.filter((entry) => entry.status !== "pass");
      expect(missing.length).toBeGreaterThan(0);
      for (const entry of missing) expect(entry.nextStep).toBeTruthy();
      expect(checkById(firstReport, "git-root").status).toBe("pass");
      expect(checkById(firstReport, "mstarc").status).toBe("missing");
      expect(checkById(firstReport, "mstarc").nextStep).toContain("mstar harness init");
      expect(checkById(firstReport, "mstarc").nextStep).not.toContain("mstar init --target");
      expect(checkById(firstReport, "gitignore-mstar").status).toBe("missing");
      expect(existsSync(join(fixture.repo, ".mstar", "hooks", "pre-commit"))).toBe(false);
      expect(localHooksPath(fixture.repo, fixture.env)).toBeNull();
      expect(snapshotTree(fixture.home)).toEqual(homeBefore);
    });
  });
});
