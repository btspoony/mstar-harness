import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { readHarnessVersion } from "../src/utils";

const adapterUrl = new URL("../src/adapters/agy.ts", import.meta.url).href;
const roots: string[] = [];
const servers: net.Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      server.close(() => resolve());
      return promise;
    }),
  );
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function listenUnix(socketPath: string): Promise<net.Server> {
  const { promise, resolve, reject } = Promise.withResolvers<net.Server>();
  const server = net.createServer();
  server.once("error", reject);
  server.listen(socketPath, () => {
    servers.push(server);
    resolve(server);
  });
  return promise;
}

const MANAGED_QC_1 = `---
name: qc-specialist
description: "Quality Control Specialist (Reviewer #1) - code review (diff, logic, maintainability). Not a test runner."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
---

Use the drt skill and act as qc-specialist.
`;

const MANAGED_QC_2 = `---
name: qc-specialist-2
description: "Quality Control Specialist (Reviewer #2) - code review (diff, logic, security/correctness). Not a test runner."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
---

Use the drt skill and act as qc-specialist-2.
`;

const MANAGED_QC_3 = `---
name: qc-specialist-3
description: "Quality Control Specialist (Reviewer #3) - code review (diff, logic, performance/reliability). Not a test runner."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
---

Use the drt skill and act as qc-specialist-3.
`;

describe("agy plugin staging", () => {
  test("stages a clean temporary copy without .git or sockets, refreshes agents, retires qc shells, and cleans up", async () => {
    const fixtureHome = mkdtempSync(path.join(os.tmpdir(), "agy-"));
    roots.push(fixtureHome);
    const checkout = path.join(fixtureHome, ".mstar", "harness");
    mkdirSync(path.join(checkout, "agy", "agents"), { recursive: true });
    mkdirSync(path.join(checkout, ".codex-plugin"), { recursive: true });
    mkdirSync(path.join(checkout, "commands"), { recursive: true });
    mkdirSync(path.join(checkout, "skills", "mstar-use-cli"), { recursive: true });

    const reviewerContent = "# code reviewer fixture\n";
    const verifierContent = "# verifier fixture\n";
    writeFileSync(
      path.join(checkout, ".codex-plugin", "plugin.json"),
      `${JSON.stringify({ name: "morning-star-harness" }, null, 2)}\n`,
    );
    writeFileSync(
      path.join(checkout, "package.json"),
      `${JSON.stringify({ name: "morning-star", version: readHarnessVersion(), private: true }, null, 2)}\n`,
    );
    writeFileSync(path.join(checkout, "agy", "agents", "code-reviewer.md"), reviewerContent);
    writeFileSync(path.join(checkout, "agy", "agents", "verifier.md"), verifierContent);
    writeFileSync(path.join(checkout, "commands", "amazing-audit.md"), "# audit command\n");
    writeFileSync(path.join(checkout, "skills", "mstar-use-cli", "SKILL.md"), "# use cli\n");
    git(checkout, ["init", "-q", "-b", "main"]);
    git(checkout, ["config", "user.email", "test@example.com"]);
    git(checkout, ["config", "user.name", "Test"]);
    git(checkout, ["add", "."]);
    git(checkout, ["commit", "-q", "-m", "base"]);

    await listenUnix(path.join(checkout, ".git", "fsmonitor--daemon.ipc"));
    await listenUnix(path.join(checkout, "stray.sock"));

    const agentsDir = path.join(fixtureHome, ".gemini", "config", "agents");
    mkdirSync(agentsDir, { recursive: true });
    writeFileSync(path.join(agentsDir, "qc-specialist.md"), MANAGED_QC_1);
    writeFileSync(path.join(agentsDir, "qc-specialist-2.md"), MANAGED_QC_2);
    writeFileSync(path.join(agentsDir, "qc-specialist-3.md"), MANAGED_QC_3);

    const binDir = path.join(fixtureHome, "bin");
    mkdirSync(binDir, { recursive: true });
    const logFile = path.join(fixtureHome, "agy-args.log");
    const stageFile = path.join(fixtureHome, "agy-stage.txt");
    const treeFile = path.join(fixtureHome, "agy-tree.txt");
    const stateFile = path.join(fixtureHome, "agy-state.txt");
    const fakeAgy = path.join(binDir, "agy");
    writeFileSync(
      fakeAgy,
      [
        "#!/bin/sh",
        'printf \'%s\\n\' "$*" >> "$FAKE_AGY_LOG"',
        'if [ "$1" = "plugin" ] && [ "$2" = "install" ]; then',
        '  printf \'%s\\n\' "$3" > "$FAKE_AGY_STAGE"',
        '  if [ -d "$3" ]; then printf \'present\\n\' > "$FAKE_AGY_STATE"; else printf \'absent\\n\' > "$FAKE_AGY_STATE"; fi',
        '  find "$3" -print > "$FAKE_AGY_TREE" 2>/dev/null || true',
        "fi",
        'if [ "$1" = "--version" ]; then printf \'agy 1.0.0\\n\'; fi',
        'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then printf \'[]\\n\'; fi',
        "exit 0",
        "",
      ].join("\n"),
    );
    chmodSync(fakeAgy, 0o755);

    // see packages/cli/src/adapters/shared-install.ts - the child must patch os.homedir before the adapter graph is imported, because shared-install captures the harness path at module load time.
    const script = `import os from "node:os";
os.homedir = () => process.env.MSTAR_TEST_HOME;
const { agyAdapter } = await import(${JSON.stringify(adapterUrl)});
console.log(JSON.stringify(await agyAdapter.runInstallInit("global", false)));`;
    const child = Bun.spawnSync([process.execPath, "-e", script], {
      cwd: fixtureHome,
      env: {
        ...process.env,
        MSTAR_TEST_HOME: fixtureHome,
        PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
        FAKE_AGY_LOG: logFile,
        FAKE_AGY_STAGE: stageFile,
        FAKE_AGY_TREE: treeFile,
        FAKE_AGY_STATE: stateFile,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(child.exitCode).toBe(0);
    if (child.exitCode !== 0) throw new Error(child.stderr.toString());

    const invocations = readFileSync(logFile, "utf8").split("\n").filter((line) => line !== "");
    const installLine = invocations.find((line) => line.startsWith("plugin install "));
    expect(installLine).toBeDefined();
    const stagedDir = readFileSync(stageFile, "utf8").trim();
    expect(stagedDir).not.toBe(checkout);
    expect(path.resolve(stagedDir).startsWith(path.resolve(os.tmpdir()))).toBe(true);
    expect(readFileSync(stateFile, "utf8").trim()).toBe("present");

    const tree = readFileSync(treeFile, "utf8").split("\n").filter((line) => line !== "");
    expect(tree.some((entry) => entry.endsWith(`${path.sep}package.json`))).toBe(true);
    expect(tree.some((entry) => entry.endsWith(path.join("agy", "agents", "code-reviewer.md")))).toBe(true);
    expect(tree.some((entry) => entry.endsWith(path.join("agy", "agents", "verifier.md")))).toBe(true);
    expect(tree.some((entry) => entry === path.join(stagedDir, ".git") || entry.includes(`${path.sep}.git${path.sep}`))).toBe(false);
    expect(tree.some((entry) => entry.includes("fsmonitor--daemon.ipc") || entry.includes("stray.sock"))).toBe(false);
    expect(tree.some((entry) => entry.endsWith(".sock") || entry.endsWith(".ipc"))).toBe(false);

    expect(readFileSync(path.join(agentsDir, "code-reviewer.md"), "utf8")).toBe(reviewerContent);
    expect(readFileSync(path.join(agentsDir, "verifier.md"), "utf8")).toBe(verifierContent);
    expect(existsSync(path.join(agentsDir, "qc-specialist.md"))).toBe(false);
    expect(existsSync(path.join(agentsDir, "qc-specialist-2.md"))).toBe(false);
    expect(existsSync(path.join(agentsDir, "qc-specialist-3.md"))).toBe(false);

    expect(existsSync(stagedDir)).toBe(false);
  }, 60_000);
});
