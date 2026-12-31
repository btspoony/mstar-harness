import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("verify doctor/bootstrap must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initRepo(): { root: string; head: string } {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-verify-doctor-contract-")));
  tempDirs.push(root);
  git(root, "init", "-q", "-b", "main");
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "src", "app.ts"), "export const value = 1;\n", "utf8");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  return { root, head: git(root, "rev-parse", "HEAD") };
}

function dataOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (envelope.status !== "ok" || envelope.data === null || typeof envelope.data !== "object" || Array.isArray(envelope.data)) return {};
  return envelope.data as Record<string, unknown>;
}

function detailsOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (!("details" in envelope) || envelope.details === null || typeof envelope.details !== "object") return {};
  return envelope.details as Record<string, unknown>;
}

function recoveryOf(envelope: CommandEnvelope): string {
  if (envelope.status !== "refused") return "";
  if ("recovery" in envelope && typeof envelope.recovery === "string") return envelope.recovery;
  const recovery = detailsOf(envelope).recovery;
  return typeof recovery === "string" ? recovery : "";
}

describe("verify doctor/bootstrap without .mstar", () => {
  test("runs on a clean repo, refuses structural failures by default, and downgrades with --advisory", async () => {
    const { root, head } = initRepo();
    const ctx = invocation(root);

    const missing = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(missing.status).toBe("refused");
    expect(missing.code).toBe("verify.doctor-failed");
    expect(missing.exitCode).toBe(1);
    const missingDetails = detailsOf(missing);
    expect(missingDetails.ok).toBe(false);
    expect((missingDetails.checks as Array<{ id: string; ok: boolean }>).some((check) => check.id === "skill-dir" && !check.ok)).toBe(true);
    expect(Array.isArray(missingDetails.warnings)).toBe(true);
    expect(missing.next?.[0]).toContain("bootstrap");
    expect(missing.next?.[0]).not.toContain("--force");
    expect(recoveryOf(missing)).toContain("mstar verify bootstrap --project-dir <abs-path>.");
    expect(recoveryOf(missing)).not.toContain("--force");
    expect(recoveryOf(missing)).toContain("--advisory");

    const missingAdvisory = await executeCommand("verify.doctor", { projectDir: root, app: "demo", advisory: true }, ctx);
    expect(missingAdvisory.status).toBe("ok");
    expect(missingAdvisory.exitCode).toBe(0);
    expect(dataOf(missingAdvisory).ok).toBe(false);

    const boot = await executeCommand("verify.bootstrap", { projectDir: root, app: "demo" }, ctx);
    expect(boot.status).toBe("ok");
    expect(boot.exitCode).toBe(0);
    expect((dataOf(boot).created as string[]).length).toBe(2);
    expect(dataOf(boot).sync_commit).toBe(head);

    const healthy = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(healthy.status).toBe("ok");
    expect(healthy.exitCode).toBe(0);
    expect(dataOf(healthy).ok).toBe(true);

    rmSync(path.join(root, ".agents", "skills", "verify-demo", "features"), { recursive: true, force: true });
    const broken = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(broken.status).toBe("refused");
    expect(broken.code).toBe("verify.doctor-failed");
    expect(broken.exitCode).toBe(1);
    expect((detailsOf(broken).checks as Array<{ id: string; ok: boolean }>).some((check) => check.id === "features-dir" && !check.ok)).toBe(true);
    expect(recoveryOf(broken)).toContain("mstar verify bootstrap --project-dir <abs-path>.");
    expect(recoveryOf(broken)).not.toContain("--force");
    expect(broken.next?.[0]).not.toContain("--force");

    expect((await executeCommand("verify.bootstrap", { projectDir: root, app: "demo" }, ctx)).status).toBe("ok");
    expect(dataOf(await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx)).ok).toBe(true);

    const skillPath = path.join(root, ".agents", "skills", "verify-demo", "SKILL.md");
    writeFileSync(skillPath, readFileSync(skillPath, "utf8").replace(/sync_commit:.*$/m, "sync_commit: not-a-sha"), "utf8");
    const badSync = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(badSync.status).toBe("refused");
    expect(badSync.code).toBe("verify.doctor-failed");
    expect((detailsOf(badSync).checks as Array<{ id: string; ok: boolean }>).some((check) => check.id === "sync-commit" && !check.ok)).toBe(true);
    const badSyncRecovery = recoveryOf(badSync);
    expect(badSyncRecovery).toContain("Fix the reported check in place");
    expect(badSyncRecovery).toContain("mstar verify doctor --project-dir <abs-path>.");
    expect(badSyncRecovery).toContain("overwrites SKILL.md and features/README.md");
    expect(badSyncRecovery).toContain("mstar verify bootstrap --project-dir <abs-path> --force");
    expect(badSync.next).toBeUndefined();
    writeFileSync(skillPath, readFileSync(skillPath, "utf8").replace(/sync_commit:.*$/m, `sync_commit: ${head}`), "utf8");
    expect(dataOf(await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx)).ok).toBe(true);

    writeFileSync(skillPath, readFileSync(skillPath, "utf8").replace(/^sync_commit:.*\n/m, ""), "utf8");
    const missingSync = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(missingSync.status).toBe("refused");
    expect(missingSync.code).toBe("verify.doctor-failed");
    expect(recoveryOf(missingSync)).toContain("Fix the reported check in place");
    expect(recoveryOf(missingSync)).toContain("overwrites SKILL.md and features/README.md");
    expect(missingSync.next).toBeUndefined();
    writeFileSync(skillPath, readFileSync(skillPath, "utf8").replace(/^---\n/, `---\nsync_commit: ${head}\n`), "utf8");
    expect(dataOf(await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx)).ok).toBe(true);

    const brokenAdvisory = await executeCommand("verify.doctor", { projectDir: root, app: "demo", advisory: true }, ctx);
    expect(brokenAdvisory.status).toBe("ok");
    expect(brokenAdvisory.exitCode).toBe(0);
  });

  test("explains the initial-commit recovery for an unborn repository with an unpinned sync_commit", async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-verify-doctor-unborn-")));
    tempDirs.push(root);
    git(root, "init", "-q", "-b", "main");
    mkdirSync(path.join(root, "src"), { recursive: true });
    writeFileSync(path.join(root, "src", "app.ts"), "export const value = 1;\n", "utf8");
    const ctx = invocation(root);

    const boot = await executeCommand("verify.bootstrap", { projectDir: root, app: "demo" }, ctx);
    expect(boot.status).toBe("ok");
    expect(dataOf(boot).sync_commit).toBe("unpinned");

    const unborn = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(unborn.status).toBe("refused");
    expect(unborn.code).toBe("verify.doctor-failed");
    expect(unborn.exitCode).toBe(1);
    expect((detailsOf(unborn).checks as Array<{ id: string; ok: boolean; detail: string }>).some((check) => check.id === "sync-commit" && !check.ok && check.detail.includes("unpinned"))).toBe(true);
    const unbornRecovery = recoveryOf(unborn);
    expect(unbornRecovery).toContain("initial commit");
    expect(unbornRecovery).toContain("mstar verify bootstrap --project-dir <abs-path> --force");
    expect(unborn.next?.[0]).toContain("bootstrap");
    expect(unborn.next?.[0]).toContain("--force");

    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial commit");
    const rebootstrap = await executeCommand("verify.bootstrap", { projectDir: root, app: "demo", force: true }, ctx);
    expect(rebootstrap.status).toBe("ok");
    const healthy = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(healthy.status).toBe("ok");
    expect(healthy.exitCode).toBe(0);
    expect(dataOf(healthy).ok).toBe(true);
  });

  test("keeps stale drift advisory by default and refuses only with --fail-on-drift", async () => {
    const { root } = initRepo();
    const ctx = invocation(root);
    expect((await executeCommand("verify.bootstrap", { projectDir: root, app: "demo" }, ctx)).status).toBe("ok");

    writeFileSync(path.join(root, "src", "app.ts"), "export const value = 2;\n", "utf8");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "change source");

    const drifted = await executeCommand("verify.doctor", { projectDir: root, app: "demo" }, ctx);
    expect(drifted.status).toBe("ok");
    expect(drifted.exitCode).toBe(0);
    const driftedData = dataOf(drifted);
    expect(driftedData.ok).toBe(false);
    expect(driftedData.drifted_files).toEqual(["src/app.ts"]);
    expect((driftedData.warnings as string[]).some((warning) => warning.includes("covered file(s) changed"))).toBe(true);

    const failed = await executeCommand("verify.doctor", { projectDir: root, app: "demo", failOnDrift: true }, ctx);
    expect(failed.status).toBe("refused");
    expect(failed.code).toBe("verify.doctor-failed");
    expect(failed.exitCode).toBe(1);
    expect(detailsOf(failed).drifted_files).toEqual(["src/app.ts"]);
    expect(recoveryOf(failed)).toContain("mstar verify doctor --project-dir");

    const advisoryWins = await executeCommand("verify.doctor", { projectDir: root, app: "demo", failOnDrift: true, advisory: true }, ctx);
    expect(advisoryWins.status).toBe("ok");
    expect(advisoryWins.exitCode).toBe(0);
  });
});
