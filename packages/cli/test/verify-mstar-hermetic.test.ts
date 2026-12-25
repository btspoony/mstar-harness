import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { cliEnv, writeFixtureRepoId } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

type PipedChild = ChildProcessByStdio<null, Readable, Readable>;

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CLI_BUNDLE = join(REPO_ROOT, "packages/cli/dist/mstar-harness.js");
const WRITE_GATE_BUNDLE = join(REPO_ROOT, "hooks/mstar-write-gate.mjs");
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";
const JOURNEY_TIMEOUT_MS = 45_000;

const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createSandbox(prefix: string): { base: string; repo: string; home: string; harness: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempRoots.push(base);
  const repo = join(base, "repo");
  const home = join(base, "home");
  const harness = join(repo, ".mstar");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  return { base, repo, home, harness };
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

const GIT_ENV_SCRUB: Record<string, undefined> = {
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_OBJECT_DIRECTORY: undefined,
  GIT_COMMON_DIR: undefined,
  GIT_PREFIX: undefined,
  GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
};

function isolatedEnv(
  home?: string,
  extra?: Record<string, string | undefined>,
): Record<string, string> {
  return cliEnv({
    ...GIT_ENV_SCRUB,
    ...(home !== undefined ? { HOME: home, USERPROFILE: home } : {}),
    ...extra,
  });
}

function git(cwd: string, args: string[], home?: string): string {
  return execFileSync(
    "git",
    ["-c", "user.email=hermetic-test@example.invalid", "-c", "user.name=Hermetic Test", ...args],
    {
      cwd,
      env: isolatedEnv(home, {
        GIT_CONFIG_NOSYSTEM: "1",
      }),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  ).trim();
}

type CliRun = {
  exitCode: number;
  stdout: string;
  stderr: string;
  envelope?: Record<string, unknown>;
};

function runCli(
  cwd: string,
  home: string,
  args: string[],
  extraEnv?: Record<string, string | undefined>,
): CliRun {
  const proc = spawnSync(NODE_BIN, [CLI_BUNDLE, ...args], {
    cwd,
    env: isolatedEnv(home, extraEnv),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 20_000,
  });
  const stdout = proc.stdout ?? "";
  const stderr = proc.stderr ?? "";
  let envelope: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(stdout);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      envelope = parsed as Record<string, unknown>;
    }
  } catch {
    envelope = undefined;
  }
  return { exitCode: proc.status ?? 1, stdout, stderr, envelope };
}

function runWriteGate(
  cwd: string,
  home: string,
  payload: Record<string, unknown>,
): { exitCode: number; stdout: string; stderr: string } {
  const proc = spawnSync(NODE_BIN, [WRITE_GATE_BUNDLE], {
    cwd,
    env: isolatedEnv(home, {
      MSTAR_WRITE_GATE: undefined,
      MSTAR_LOCKED_PATHS: undefined,
    }),
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15_000,
  });
  return {
    exitCode: proc.status ?? 1,
    stdout: proc.stdout ?? "",
    stderr: proc.stderr ?? "",
  };
}

function violationCodes(envelope?: Record<string, unknown>): string[] {
  const details = envelope?.details as { results?: { violations?: { code?: string }[] }[] } | undefined;
  return (details?.results ?? []).flatMap((result) => (result.violations ?? []).map((item) => item.code ?? ""));
}

function recoveryText(envelope?: Record<string, unknown>): string {
  const details = envelope?.details as { recovery?: string } | undefined;
  return String(details?.recovery ?? envelope?.recovery ?? "");
}

function waitForViewServeUrl(child: PipedChild): Promise<string> {
  return new Promise((resolveUrl, reject) => {
    let buffer = "";
    let stderr = "";
    let settled = false;
    const onStdout = (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        try {
          const envelope = JSON.parse(line) as {
            command?: string;
            status?: string;
            message?: string;
            data?: { url?: string };
          };
          if (envelope.command !== "view.serve") continue;
          if (envelope.status !== "ok" || typeof envelope.data?.url !== "string") {
            finish(new Error(`view serve failed: ${envelope.message ?? "missing URL"}`));
            return;
          }
          finish(null, envelope.data.url);
          return;
        } catch {
          stderr += `${line}\n`;
        }
      }
    };
    const onStderr = (chunk: Buffer) => {
      if (settled) return;
      stderr += chunk.toString("utf8");
    };
    const onError = (error: Error) => finish(error);
    const onExit = (code: number | null) =>
      finish(new Error(`view serve exited early (${String(code)}); stderr: ${stderr}`));
    const timer = setTimeout(() => {
      finish(new Error(`view serve startup timed out; stderr: ${stderr}`));
    }, 10_000);
    const finish = (error: Error | null, url?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      buffer = "";
      stderr = "";
      child.off("error", onError);
      child.off("exit", onExit);
      if (error) reject(error);
      else resolveUrl(url!);
    };
    child.stdout.on("data", onStdout);
    child.stderr.on("data", onStderr);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}

function waitForExit(
  child: PipedChild,
  timeoutMs = 10_000,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  }
  return new Promise((resolveExit) => {
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timer);
      resolveExit({ code, signal });
    };
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      resolveExit({ code: null, signal: null });
    }, timeoutMs);
    child.once("exit", onExit);
  });
}

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolveOpen) => {
    let settled = false;
    const socket = connect({ host: "127.0.0.1", port });
    const onConnect = () => done(true);
    const onError = () => done(false);
    const onTimeout = () => done(true);
    const done = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.setTimeout(0);
      socket.off("connect", onConnect);
      socket.off("timeout", onTimeout);
      socket.destroy();
      resolveOpen(open);
    };
    socket.setTimeout(2_000, onTimeout);
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
}

function extractSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  return setCookieHeader.split(";")[0]?.trim() ?? "";
}

describe("verify-mstar hermetic E2E journeys", () => {
  test(
    "Journey 1: built CLI, SQLite store, tamper-lock write-gate, and journey evidence",
    () => {
      expect(existsSync(CLI_BUNDLE)).toBe(true);
      expect(existsSync(WRITE_GATE_BUNDLE)).toBe(true);

      const { repo, home, harness } = createSandbox("mstar-verify-j1-");
      git(repo, ["init", "-q", "-b", "main"], home);
      writeFixtureRepoId(repo);
      const lockedRel = "test/acceptance.test.ts";
      writeFiles(repo, {
        "README.md": "# Hermetic Fixture\n",
        [lockedRel]: "export const contract = 1;\n",
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "init"], home);

      const initHarness = runCli(repo, home, ["harness", "init", repo]);
      expect(initHarness.exitCode, initHarness.stderr || initHarness.stdout).toBe(0);

      const initStore = runCli(repo, home, ["store", "init", "--harness", harness]);
      expect(initStore.exitCode, initStore.stderr || initStore.stdout).toBe(0);
      expect(existsSync(join(harness, "store.db"))).toBe(true);

      const planId = "hermetic-j1-plan";
      const planFile = join(harness, "plans", `${planId}.md`);
      writeFiles(repo, {
        [`.mstar/plans/${planId}.md`]: planFrontMatter(planId, "# Hermetic Journey 1\n"),
      });

      const planRun = runCli(repo, home, [
        "plan",
        "run",
        "--plan-file",
        planFile,
        "--delivery-kind",
        "development",
        "--branch-base",
        "main",
        "--branch-work",
        "main",
        "--branch-target",
        "main",
        "--session-id",
        "synthetic-hermetic-session",
        "--harness",
        harness,
      ]);
      expect(planRun.exitCode, planRun.stderr || planRun.stdout).toBe(0);

      const lockRes = runCli(repo, home, [
        "verify",
        "lock-tests",
        "--paths",
        lockedRel,
        "--reason",
        "protect acceptance contract",
        "--harness",
        harness,
      ]);
      expect(lockRes.exitCode, lockRes.stderr || lockRes.stdout).toBe(0);

      const lockedTarget = join(repo, lockedRel);
      const writePayload = {
        tool_name: "Write",
        cwd: repo,
        tool_input: {
          file_path: lockedTarget,
          content: "export const contract = 2;\n",
        },
      };

      const blockedGate = runWriteGate(repo, home, writePayload);
      expect(blockedGate.exitCode).toBe(2);
      expect(blockedGate.stdout).toBe("");
      expect(blockedGate.stderr).toContain("mstar verify unlock-tests");

      const unlockRes = runCli(repo, home, [
        "verify",
        "unlock-tests",
        "--paths",
        lockedRel,
        "--reason",
        "authorized contract update",
        "--actor",
        "hermetic-owner",
        "--harness",
        harness,
      ]);
      expect(unlockRes.exitCode, unlockRes.stderr || unlockRes.stdout).toBe(0);

      const manifest = JSON.parse(readFileSync(join(harness, "locked-paths.json"), "utf8")) as {
        paths: string[];
        unlocked_records?: Array<{ path: string; reason: string; actor?: string }>;
      };
      expect(manifest.paths).not.toContain(lockedRel);
      expect(
        manifest.unlocked_records?.some(
          (record) =>
            record.path === lockedRel &&
            record.reason === "authorized contract update" &&
            record.actor === "hermetic-owner",
        ),
      ).toBe(true);

      const allowedGate = runWriteGate(repo, home, writePayload);
      expect(allowedGate.exitCode, allowedGate.stderr).toBe(0);

      const proof = "Exits non-zero if the built CLI fails to print usage metadata";
      const journeyRes = runCli(repo, home, [
        "verify",
        "journey",
        "--workflow",
        planId,
        "--scenario",
        "cli-store-tamper-lock",
        "--command",
        `"${NODE_BIN}" "${CLI_BUNDLE}" verify --help`,
        "--ability-to-fail",
        proof,
        "--harness",
        harness,
      ]);
      expect(journeyRes.exitCode, journeyRes.stderr || journeyRes.stdout).toBe(0);
      expect(journeyRes.envelope?.data).toMatchObject({
        scenario: "cli-store-tamper-lock",
        outcome: "passed",
        ability_to_fail: proof,
      });

      const statusRes = runCli(repo, home, [
        "verify",
        "status",
        "--workflow",
        planId,
        "--harness",
        harness,
      ]);
      expect(statusRes.exitCode, statusRes.stderr || statusRes.stdout).toBe(0);
      expect(statusRes.stdout).toContain("cli-store-tamper-lock");
      expect(statusRes.stdout).toContain(proof);

      const digestPath = join(harness, "evidence", planId, "digest.md");
      expect(existsSync(digestPath)).toBe(true);
      const digest = readFileSync(digestPath, "utf8");
      expect(digest).toContain("cli-store-tamper-lock");
      expect(digest).toContain(proof);
    },
    JOURNEY_TIMEOUT_MS,
  );

  test(
    "Journey 2: mstar lint ratchets (test-hygiene, locked-paths, arch-boundary)",
    () => {
      const { repo, home, harness } = createSandbox("mstar-verify-j2-");
      git(repo, ["init", "-q", "-b", "main"], home);
      writeFiles(repo, {
        ".mstarc": [
          "[testing]",
          "ratchet = error",
          "invariant_paths = packages/core/src/invariants/**",
          "",
          "[architecture]",
          "deny_import = packages/a/src/**->packages/b/src/**",
          "deny_import = packages/a/src/**->@mstar-harness/commands",
          "deny_import = packages/a/src/**->@mstar-harness/commands/**",
          "",
        ].join("\n"),
        "packages/core/src/service.ts": "export const service = () => 1;\n",
        "packages/a/src/index.ts": "export const a = 1;\n",
        "packages/b/src/dep.ts": "export const b = 2;\n",
        "test/locked.test.ts": "export const locked = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({
          paths: ["test/locked.test.ts"],
          reason: "acceptance lock",
        }),
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "base"], home);
      const baseSha = git(repo, ["rev-parse", "HEAD"], home);

      git(repo, ["checkout", "-q", "-b", "bad-hygiene"], home);
      writeFiles(repo, {
        "packages/core/src/service.test.ts": 'vi.mock("./dep");\nexport const bad = 1;\n',
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "add hygiene violations"], home);

      const hygieneFail = runCli(repo, home, ["lint", "--type", "test-hygiene", "--diff-base", baseSha]);
      expect(hygieneFail.exitCode).toBe(1);
      const hygieneCodes = violationCodes(hygieneFail.envelope);
      expect(hygieneCodes).toContain("lint.test-hygiene.internal-mock");
      expect(hygieneCodes).toContain("lint.test-hygiene.non-invariant-mirror");

      git(repo, ["checkout", "-q", "main"], home);
      git(repo, ["checkout", "-q", "-b", "clean-hygiene"], home);
      writeFiles(repo, {
        "packages/core/src/invariants/math.test.ts": "export const invariantOk = true;\n",
        "test/service.contract.test.ts": "export const contractOk = true;\n",
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "add clean contract and invariant tests"], home);

      const hygienePass = runCli(repo, home, ["lint", "--type", "test-hygiene", "--diff-base", baseSha]);
      expect(hygienePass.exitCode, hygienePass.stderr || hygienePass.stdout).toBe(0);

      git(repo, ["checkout", "-q", "main"], home);
      git(repo, ["checkout", "-q", "-b", "locked-edit"], home);
      writeFiles(repo, {
        "test/locked.test.ts": "export const locked = 2;\n",
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "edit locked file"], home);

      const lockedFail = runCli(repo, home, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(lockedFail.exitCode).toBe(1);
      expect(lockedFail.envelope?.code).toBe("lint.locked-paths.modified");
      expect(recoveryText(lockedFail.envelope)).toContain("mstar verify unlock-tests");

      const unlock = runCli(repo, home, [
        "verify",
        "unlock-tests",
        "--paths",
        "test/locked.test.ts",
        "--reason",
        "approved contract revision",
        "--actor",
        "hermetic-owner",
        "--harness",
        harness,
      ]);
      expect(unlock.exitCode, unlock.stderr || unlock.stdout).toBe(0);
      git(repo, ["add", ".mstar/locked-paths.json"], home);
      git(repo, ["commit", "-q", "-m", "record unlock"], home);

      const lockedPass = runCli(repo, home, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(lockedPass.exitCode, lockedPass.stderr || lockedPass.stdout).toBe(0);

      git(repo, ["checkout", "-q", "main"], home);
      git(repo, ["checkout", "-q", "-b", "arch-edit"], home);
      writeFiles(repo, {
        "packages/a/src/index.ts": 'import { b } from "../../b/src/dep.js";\nexport const a = b;\n',
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "introduce forbidden import"], home);

      const archFail = runCli(repo, home, ["lint", "--type", "arch-boundary", "--diff-base", baseSha]);
      expect(archFail.exitCode).toBe(1);
      expect(archFail.envelope?.code).toBe("lint.arch-boundary.forbidden-import");

      writeFiles(repo, {
        "packages/a/src/index.ts": 'import { x } from "@mstar-harness/commands";\nexport const a = x;\n',
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "introduce forbidden bare package import"], home);

      const archPkgBareFail = runCli(repo, home, ["lint", "--type", "arch-boundary", "--diff-base", baseSha]);
      expect(archPkgBareFail.exitCode).toBe(1);
      expect(archPkgBareFail.envelope?.code).toBe("lint.arch-boundary.forbidden-import");

      writeFiles(repo, {
        "packages/a/src/index.ts": 'import { x } from "@mstar-harness/commands/lazy";\nexport const a = x;\n',
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "introduce forbidden package subpath import"], home);

      const archPkgSubpathFail = runCli(repo, home, ["lint", "--type", "arch-boundary", "--diff-base", baseSha]);
      expect(archPkgSubpathFail.exitCode).toBe(1);
      expect(archPkgSubpathFail.envelope?.code).toBe("lint.arch-boundary.forbidden-import");

      writeFiles(repo, {
        "packages/a/src/index.ts": "export const a = 3;\n",
      });
      git(repo, ["add", "-A"], home);
      git(repo, ["commit", "-q", "-m", "remove forbidden import"], home);

      const archPass = runCli(repo, home, ["lint", "--type", "arch-boundary", "--diff-base", baseSha]);
      expect(archPass.exitCode, archPass.stderr || archPass.stdout).toBe(0);
    },
    JOURNEY_TIMEOUT_MS,
  );

  test.skipIf(process.platform === "win32")(
    "Journey 3: mstar view serve loopback HTML shell, JSON API, and clean shutdown",
    async () => {
      const { repo, home, harness } = createSandbox("mstar-verify-j3-");
      git(repo, ["init", "-q", "-b", "main"], home);
      writeFixtureRepoId(repo);
      git(repo, ["commit", "-q", "--allow-empty", "-m", "init"], home);

      const initHarness = runCli(repo, home, ["harness", "init", repo]);
      expect(initHarness.exitCode, initHarness.stderr || initHarness.stdout).toBe(0);
      const initStore = runCli(repo, home, ["store", "init", "--harness", harness]);
      expect(initStore.exitCode, initStore.stderr || initStore.stdout).toBe(0);

      for (const dir of ["notes", "iterations", "evidence"]) {
        mkdirSync(join(harness, dir), { recursive: true });
      }
      writeFiles(repo, {
        ".mstar/notes/sample-packet/README.md": "# Sample Review Packet\n\nHermetic loopback fixture.\n",
      });

      const child = spawn(
        NODE_BIN,
        [CLI_BUNDLE, "view", "serve", "--harness", harness, "--bind", "127.0.0.1", "--port", "0", "--lang", "en"],
        {
          cwd: repo,
          env: isolatedEnv(home),
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        },
      );

      let port = 0;
      let trySucceeded = false;
      try {
        const launchUrl = await waitForViewServeUrl(child);
        const parsedUrl = new URL(launchUrl);
        expect(parsedUrl.hostname).toBe("127.0.0.1");
        expect(parsedUrl.searchParams.has("token")).toBe(true);
        port = Number(parsedUrl.port);
        expect(port).toBeGreaterThan(0);
        const origin = `http://127.0.0.1:${port}`;

        const unauthRes = await fetch(`${origin}/`);
        expect(unauthRes.status).toBe(403);

        const loginRes = await fetch(launchUrl, { redirect: "manual" });
        expect(loginRes.status).toBe(302);
        const cookie = extractSessionCookie(loginRes.headers.get("set-cookie"));
        expect(cookie.length).toBeGreaterThan(0);

        const htmlRes = await fetch(`${origin}/`, { headers: { cookie } });
        expect(htmlRes.status).toBe(200);
        expect(htmlRes.headers.get("content-type") ?? "").toContain("text/html");
        const html = await htmlRes.text();
        expect(html.toLowerCase()).toContain("<!doctype html");
        expect(html).toContain("<div");

        const packetsRes = await fetch(`${origin}/api/packets`, { headers: { cookie } });
        expect(packetsRes.status).toBe(200);
        expect(packetsRes.headers.get("content-type") ?? "").toContain("application/json");
        const packetsBody = (await packetsRes.json()) as {
          packets?: unknown[];
          readOnly?: boolean;
          scope?: { mode?: string };
        };
        expect(Array.isArray(packetsBody.packets)).toBe(true);
        expect(packetsBody.readOnly).toBe(false);
        expect(packetsBody.scope?.mode).toBe("all");

        const decisionsRes = await fetch(`${origin}/api/decisions`, { headers: { cookie } });
        expect(decisionsRes.status).toBe(200);
        const decisionsBody = (await decisionsRes.json()) as {
          decisions?: unknown[];
          records?: unknown[];
        };
        expect(Array.isArray(decisionsBody.decisions)).toBe(true);
        expect(Array.isArray(decisionsBody.records)).toBe(true);

        if (child.pid !== undefined) process.kill(-child.pid, "SIGINT");
        else child.kill("SIGINT");
        const exit = await waitForExit(child, 10_000);
        expect(exit.code).toBe(130);
        expect(await isPortOpen(port)).toBe(false);
        trySucceeded = true;
      } finally {
        if (!trySucceeded && child.exitCode === null && child.signalCode === null) {
          try {
            if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
            else child.kill("SIGKILL");
          } catch {
            try {
              child.kill("SIGKILL");
            } catch {}
          }
          await waitForExit(child, 2_000);
        }
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});
