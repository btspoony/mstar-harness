import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scaffoldHarness } from "@mstar-harness/engine/application";
import { doctorVerification } from "@mstar-harness/engine/run";
import { executeCommand } from "../src/definitions.js";
import type { InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];

function makeTempRepo(prefix = "mstar-repo-skills-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  return dir;
}

function commitAll(repo: string, message: string): string {
  execFileSync("git", ["add", "-A"], { cwd: repo, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", message], { cwd: repo, stdio: "ignore" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
}

function writeFile(repo: string, rel: string, content: string): string {
  const full = path.join(repo, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  return full;
}

function makeContext(cwd: string, stderrLines: string[] = []): InvocationContext {
  return {
    cwd,
    launchDirectory: false,
    sessionId: "test-session",
    sessionIdSource: "explicit",
    signal: new AbortController().signal,
    effects: {
      writeStderr(line: string) {
        stderrLines.push(line);
      },
      async spawn({ argv, cwd: spawnCwd, env }) {
        try {
          const out = execFileSync(argv[0]!, argv.slice(1), {
            cwd: spawnCwd,
            env: { ...process.env, ...env },
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          });
          return { exitCode: 0, stdout: out, stderr: "" };
        } catch (error) {
          const err = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
          return {
            exitCode: typeof err.status === "number" ? err.status : 1,
            stdout: typeof err.stdout === "string" ? err.stdout : err.stdout?.toString("utf8") ?? "",
            stderr: typeof err.stderr === "string" ? err.stderr : err.stderr?.toString("utf8") ?? "",
          };
        }
      },
    },
  };
}

function allViolationCodes(envelope: { status?: string; data?: unknown; details?: unknown }): string[] {
  const source = ((envelope.status === "ok" ? envelope.data : envelope.details) ?? {}) as {
    results?: Array<{ violations?: Array<{ code?: string }> }>;
  };
  const codes: string[] = [];
  for (const row of source.results ?? []) {
    for (const v of row.violations ?? []) {
      if (typeof v.code === "string") codes.push(v.code);
    }
  }
  return codes;
}

function allMarkers(envelope: { status?: string; data?: unknown; details?: unknown }): string[] {
  const source = ((envelope.status === "ok" ? envelope.data : envelope.details) ?? {}) as {
    results?: Array<{ markers?: string[] }>;
  };
  const markers: string[] = [];
  for (const row of source.results ?? []) {
    for (const m of row.markers ?? []) markers.push(m);
  }
  return markers;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("CORPUS_DISCOVERY_SKILL active pre-edit recall", () => {
  test("guides active pre-edit pitfall/spec recall with bounded read-only lookups and zero CLI", async () => {
    const repo = makeTempRepo("mstar-corpus-skill-");
    await scaffoldHarness(repo);
    const skillPath = path.join(repo, ".agents/skills/corpus-discovery/SKILL.md");
    const content = fs.readFileSync(skillPath, "utf8");
    expect(content).toMatch(/before\s+editing|pre-edit/i);
    expect(content).toMatch(/pitfall|lesson|spec/i);
    expect(content).toContain("project-decision/SKILL.md");
    expect(content).toContain("{DECISIONS_DIR}");
    expect(content).toContain("knowledge_dir");
    expect(content).toContain("specs_dir");
    expect(content).toContain("adr_dir");
    expect(content).toContain("DESIGN.md");
    expect(content).toContain(".agents/skills/design-system/SKILL.md");
    expect(content).toMatch(/\b2\b/);
    expect(content).not.toMatch(/\bmstar\s+[a-z-]+/);
    expect(content).not.toContain("store.db");
    expect(content).not.toContain("plugin");
  });
});

describe("mstar lint --type knowledge staleness advisory", () => {
  test("emits non-blocking warning when affected_paths changed after sync_commit and stays silent otherwise", async () => {
    const repo = makeTempRepo("mstar-knowledge-stale-");
    writeFile(repo, "src/auth.ts", "export const login = () => 1;\n");
    writeFile(repo, "src/clean.ts", "export const clean = () => 1;\n");
    const baseSha = commitAll(repo, "initial");

    writeFile(
      repo,
      ".agents/knowledge/runtime-errors/auth-pitfall.md",
      `---
module: auth
date: "2026-12-20"
problem_type: runtime_error
category: runtime-errors
severity: medium
symptoms:
  - "session token mismatch"
root_cause: "cookie path drift"
resolution_type: code_fix
sync_commit: "${baseSha}"
affected_paths:
  - "src/auth.ts"
---

# Auth pitfall
`,
    );
    writeFile(
      repo,
      ".agents/knowledge/best-practices/clean-guide.md",
      `---
module: clean
date: "2026-12-20"
problem_type: best_practice
category: best-practices
severity: low
sync_commit: "${baseSha}"
affected_paths:
  - "src/clean.ts"
---

# Clean guide
`,
    );
    writeFile(
      repo,
      ".agents/knowledge/conventions/no-sync.md",
      `---
module: misc
date: "2026-12-20"
problem_type: convention
category: conventions
severity: low
---

# No sync metadata
`,
    );
    writeFile(
      repo,
      ".agents/knowledge/conventions/bad-sync.md",
      `---
module: misc
date: "2026-12-20"
problem_type: convention
category: conventions
severity: low
sync_commit: "deadbeef1234"
affected_paths:
  - "src/clean.ts"
---

# Bad sync commit
`,
    );
    writeFile(repo, "src/auth.ts", "export const login = () => 2;\n");
    commitAll(repo, "modify auth");

    const stderr: string[] = [];
    const res = await executeCommand(
      "lint",
      { type: "knowledge", profile: "mstar", target: path.join(repo, ".agents/knowledge") },
      makeContext(repo, stderr),
    );
    expect(res.exitCode).toBe(0);
    expect(res.status).toBe("ok");
    const markers = allMarkers(res);
    expect(markers.some((m) => m.includes("knowledge.stale") && m.includes("src/auth.ts"))).toBe(true);
    expect(markers.some((m) => m.includes("knowledge.sync-commit-invalid") && m.includes("deadbeef1234"))).toBe(true);
    expect(markers.some((m) => m.includes("src/clean.ts") && m.includes("knowledge.stale"))).toBe(false);
    expect(markers.some((m) => m.includes("no-sync.md"))).toBe(false);
    expect(stderr.some((l) => l.includes("staleness"))).toBe(true);
  });
});

describe("mstar lint --type repo-skills", () => {
  test("passes on a clean repo skill and keeps verify doctor working", async () => {
    const repo = makeTempRepo("mstar-repo-skills-ok-");
    writeFile(repo, "src/app.ts", "export const ok = true;\n");
    writeFile(repo, "docs/guide.md", "# Guide\n");
    writeFile(repo, "docs/my guide.md", "# Spaced Guide\n");
    const baseSha = commitAll(repo, "initial");

    writeFile(
      repo,
      ".agents/skills/verify-demo/SKILL.md",
      `---
name: verify-demo
description: Hermetic local behavioral verification checklist for demo.
sync_commit: "${baseSha}"
kind: "verify"
covered_paths:
  - "src/app.ts"
---

# verify-demo

Run hermetic checks against a disposable temp dir on a loopback port with no prod access.
See [guide](../../../docs/guide.md) and [spaced](../../../docs/my%20guide.md).
`,
    );
    writeFile(
      repo,
      ".agents/skills/verify-demo/features/README.md",
      `---\nsync_commit: "${baseSha}"\n---\n\n| Feature | Covered paths | Journey scenario | Probe command |\n| --- | --- | --- | --- |\n| App | \`src/app.ts\` | smoke | \`echo ok\` |\n`,
    );
    writeFile(
      repo,
      "AGENTS.md",
      `# Root\n\n<!-- mstar:repo-skills:start -->\n- [\`verify-demo\`](.agents/skills/verify-demo/SKILL.md) - demo\n<!-- mstar:repo-skills:end -->\n`,
    );
    commitAll(repo, "add skill");

    const res = await executeCommand("lint", { type: "repo-skills", target: repo }, makeContext(repo));
    expect(res.exitCode).toBe(0);
    expect(allViolationCodes(res)).toEqual([]);

    const doctor = doctorVerification({ harnessRoot: path.join(repo, ".mstar"), projectDir: repo, app: "demo" });
    expect(doctor.ok).toBe(true);
    expect(doctor.sync_commit).toBe(baseSha);
  });

  test("detects structure, sync-commit missing/invalid/stale, broken-link, budget, blocking index drift, and non-blocking retire advisory", async () => {
    const repo = makeTempRepo("mstar-repo-skills-all-");
    writeFile(repo, "src/core.ts", "export const v = 1;\n");
    const oldSha = commitAll(repo, "initial");

    writeFile(repo, "src/core.ts", "export const v = 2;\n");
    const headSha = commitAll(repo, "change core");

    writeFile(
      repo,
      ".agents/skills/bad-name/SKILL.md",
      `---\nname: wrong-name\ndescription: Mismatched name.\nsync_commit: "${headSha}"\n---\n\n# Wrong\n`,
    );
    writeFile(
      repo,
      ".agents/skills/no-sync/SKILL.md",
      `---\nname: no-sync\ndescription: Missing sync commit.\n---\n\n# No sync\n`,
    );
    writeFile(
      repo,
      ".agents/skills/bad-sync/SKILL.md",
      `---\nname: bad-sync\ndescription: Invalid sync commit.\nsync_commit: "not-a-sha"\n---\n\n# Bad sync\n`,
    );
    writeFile(
      repo,
      ".agents/skills/stale-skill/SKILL.md",
      `---\nname: stale-skill\ndescription: Stale skill.\nsync_commit: "${oldSha}"\ncovered_paths:\n  - "src/core.ts"\n---\n\n# Stale\n\nBroken [ref](./missing-doc.md) and [plain](references/missing.md).\n`,
    );
    writeFile(
      repo,
      ".agents/skills/no-desc/SKILL.md",
      `---\nname: no-desc\nsync_commit: "${headSha}"\n---\n\n# No desc\n`,
    );
    await scaffoldHarness(repo);
    const oversizedLines = Array.from({ length: 205 }, (_, i) => `line ${i}`).join("\n");
    writeFile(
      repo,
      ".agents/skills/too-big/SKILL.md",
      `---\nname: too-big\ndescription: Over budget.\nsync_commit: "${headSha}"\n---\n\n${oversizedLines}\n`,
    );
    writeFile(
      repo,
      "AGENTS.md",
      `# Root\n\n<!-- mstar:repo-skills:start -->\n- [\`ghost-skill\`](.agents/skills/ghost-skill/SKILL.md) - old\n<!-- mstar:repo-skills:end -->\n`,
    );
    commitAll(repo, "add broken skills");

    const stderr: string[] = [];
    const res = await executeCommand("lint", { type: "repo-skills", target: repo }, makeContext(repo, stderr));
    expect(res.exitCode).toBe(1);
    const codes = allViolationCodes(res);
    expect(codes).toContain("repo-skills.structure");
    expect(codes).toContain("repo-skills.sync-commit-missing");
    expect(codes).toContain("repo-skills.sync-commit-invalid");
    expect(codes).not.toContain("repo-skills.sync-commit-stale");
    expect(codes).toContain("repo-skills.broken-link");
    expect(codes).toContain("repo-skills.budget");
    const resWarnings = ((res.details as { warnings?: Array<{ code?: string }> } | undefined)?.warnings ?? []);
    expect(resWarnings.some((w) => w.code === "repo-skills.sync-commit-stale")).toBe(true);

    const staleRows = ((res.details as { results?: Array<{ file?: string; violations?: Array<{ code?: string; line?: number; message?: string; fix?: string }> }> }).results ?? []);
    const brokenLinks = staleRows.flatMap((row) => row.violations ?? []).filter((v) => v.code === "repo-skills.broken-link");
    expect(brokenLinks.some((v) => v.line === 11 && (v.message ?? "").includes("./missing-doc.md"))).toBe(true);
    expect(brokenLinks.some((v) => v.line === 11 && (v.message ?? "").includes("references/missing.md"))).toBe(true);
    expect(staleRows.some((row) => (row.file ?? "").includes("no-desc") && (row.violations ?? []).some((v) => v.code === "repo-skills.structure" && (v.message ?? "").includes("description")))).toBe(true);
    expect(staleRows.some((row) => (row.file ?? "").includes("corpus-discovery") && (row.violations ?? []).some((v) => v.code === "repo-skills.sync-commit-missing"))).toBe(false);

    const nestedRes = await executeCommand(
      "lint",
      { type: "repo-skills", target: path.join(repo, ".agents/skills/stale-skill/SKILL.md") },
      makeContext(repo),
    );
    expect(nestedRes.exitCode).toBe(1);
    expect(allViolationCodes(nestedRes)).toContain("repo-skills.broken-link");

    expect(codes).toContain("repo-skills.agents-index-drift");
    const driftFixes = staleRows
      .flatMap((row) => row.violations ?? [])
      .filter((v) => v.code === "repo-skills.agents-index-drift")
      .map((v) => v.fix ?? "");
    expect(driftFixes.some((fix) => fix.includes("mstar harness sync-agents --apply"))).toBe(true);

    const markers = allMarkers(res);
    expect(markers.some((m) => m.includes("repo-skills.agents-index-drift"))).toBe(false);
    expect(markers.some((m) => m.includes("repo-skills.sync-commit-stale"))).toBe(true);
  });

  test("treats stale sync_commit drift as a non-blocking advisory and keeps missing/unreachable hard", async () => {
    const repo = makeTempRepo("mstar-repo-skills-stale-");
    writeFile(repo, "src/core.ts", "export const v = 1;\n");
    const oldSha = commitAll(repo, "initial");
    writeFile(repo, "src/core.ts", "export const v = 2;\n");
    commitAll(repo, "change core");
    writeFile(
      repo,
      ".agents/skills/stale-only/SKILL.md",
      `---\nname: stale-only\ndescription: Stale but valid.\nsync_commit: "${oldSha}"\ncovered_paths:\n  - "src/core.ts"\n---\n\n# Stale only\n`,
    );
    writeFile(
      repo,
      ".agents/skills/missing-sync/SKILL.md",
      `---\nname: missing-sync\ndescription: Missing sync commit.\n---\n\n# Missing sync\n`,
    );
    writeFile(
      repo,
      ".agents/skills/unreachable-sync/SKILL.md",
      `---\nname: unreachable-sync\ndescription: Unreachable sync commit.\nsync_commit: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"\n---\n\n# Unreachable sync\n`,
    );
    commitAll(repo, "add skills");

    const missingRes = await executeCommand("lint", { type: "repo-skills", target: path.join(repo, ".agents/skills/missing-sync/SKILL.md") }, makeContext(repo));
    expect(missingRes.exitCode).toBe(1);
    expect(allViolationCodes(missingRes)).toContain("repo-skills.sync-commit-missing");

    const invalidRes = await executeCommand("lint", { type: "repo-skills", target: path.join(repo, ".agents/skills/unreachable-sync/SKILL.md") }, makeContext(repo));
    expect(invalidRes.exitCode).toBe(1);
    expect(allViolationCodes(invalidRes)).toContain("repo-skills.sync-commit-invalid");

    fs.rmSync(path.join(repo, ".agents/skills/missing-sync"), { recursive: true, force: true });
    fs.rmSync(path.join(repo, ".agents/skills/unreachable-sync"), { recursive: true, force: true });
    commitAll(repo, "keep only stale skill");
    const staleRes = await executeCommand("lint", { type: "repo-skills", target: repo }, makeContext(repo));
    expect(staleRes.exitCode).toBe(0);
    expect(allViolationCodes(staleRes)).toEqual([]);
    const staleWarnings = ((staleRes.data as { warnings?: Array<{ code?: string; message?: string }> } | undefined)?.warnings ?? []);
    expect(staleWarnings.some((w) => w.code === "repo-skills.sync-commit-stale" && (w.message ?? "").includes("src/core.ts"))).toBe(true);
    expect(allMarkers(staleRes).some((m) => m.includes("repo-skills.sync-commit-stale") && m.includes("src/core.ts"))).toBe(true);
  });

  test("emits non-blocking retire-advisory for old unreferenced promoted-* skill without failing", async () => {
    const repo = makeTempRepo("mstar-repo-skills-retire-");
    writeFile(repo, "src/a.ts", "export const a = 1;\n");
    execFileSync("git", ["add", "-A"], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "old commit"], {
      cwd: repo,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z",
        GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z",
      },
      stdio: "ignore",
    });
    const oldSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

    writeFile(
      repo,
      ".agents/skills/old-promo/SKILL.md",
      `---\nname: old-promo\ndescription: Old promoted skill.\nsync_commit: "${oldSha}"\nkind: "promoted-bug"\ncovered_paths:\n  - "src/a.ts"\n---\n\n# Old promo\n`,
    );
    execFileSync("git", ["add", "-A"], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "add old promo"], {
      cwd: repo,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: "2020-01-02T00:00:00Z",
        GIT_COMMITTER_DATE: "2020-01-02T00:00:00Z",
      },
      stdio: "ignore",
    });

    const res = await executeCommand("lint", { type: "repo-skills", target: repo }, makeContext(repo));
    expect(res.exitCode).toBe(0);
    expect(allViolationCodes(res)).toEqual([]);
    expect(allMarkers(res).some((m) => m.includes("repo-skills.retire-advisory"))).toBe(true);
  });
});

describe("mstar harness sync-agents", () => {
  test("dry-run previews without writing, --apply updates only root AGENTS.md marker interior, rejects symlinks, skips plugin skills and CLAUDE.md", async () => {
    const repo = makeTempRepo("mstar-sync-agents-");
    const claudeContent = "# CLAUDE.md — untouched\n";
    const nestedAgentsContent = "# .agents/AGENTS.md — harness layer untouched\n";
    const rootBefore = "# Repo Header\n\nKeep this header verbatim.\n\n";
    const rootAfter = "\n\n## Footer\nKeep this footer verbatim.\n";

    writeFile(repo, "CLAUDE.md", claudeContent);
    writeFile(repo, ".agents/AGENTS.md", nestedAgentsContent);
    writeFile(
      repo,
      "AGENTS.md",
      `${rootBefore}<!-- mstar:repo-skills:start -->\n- old entry\n<!-- mstar:repo-skills:end -->${rootAfter}`,
    );
    writeFile(
      repo,
      ".agents/skills/local-helper/SKILL.md",
      `---\nname: local-helper\ndescription: Read-only project helper.\n---\n\n# local-helper\n`,
    );

    const outsideDir = makeTempRepo("mstar-sync-outside-");
    writeFile(
      outsideDir,
      "escaped/SKILL.md",
      `---\nname: escaped\ndescription: Escaped symlink skill.\n---\n\n# escaped\n`,
    );
    fs.symlinkSync(path.join(outsideDir, "escaped"), path.join(repo, ".agents/skills/escaped-link"));

    const dryRun = await executeCommand("harness.sync-agents", { projectDir: repo }, makeContext(repo));
    expect(dryRun.exitCode).toBe(0);
    const dryData = dryRun.data as { applied: boolean; changed: boolean; skills: string[]; diff: string };
    expect(dryData.applied).toBe(false);
    expect(dryData.changed).toBe(true);
    expect(dryData.skills).toEqual(["local-helper"]);
    expect(dryData.diff).toContain("local-helper");
    expect(fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8")).toContain("old entry");

    const applied = await executeCommand("harness.sync-agents", { projectDir: repo, apply: true }, makeContext(repo));
    expect(applied.exitCode).toBe(0);
    const applyData = applied.data as { applied: boolean; changed: boolean; skills: string[] };
    expect(applyData.applied).toBe(true);
    expect(applyData.changed).toBe(true);
    expect(applyData.skills).toEqual(["local-helper"]);

    const updated = fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8");
    expect(updated.startsWith(rootBefore)).toBe(true);
    expect(updated.endsWith(rootAfter)).toBe(true);
    expect(updated).toContain("local-helper");
    expect(updated).not.toContain("escaped-link");
    expect(updated).not.toContain("mstar-harness-core");
    expect(updated).not.toContain("mstar-prepare");
    expect(fs.readFileSync(path.join(repo, "CLAUDE.md"), "utf8")).toBe(claudeContent);
    expect(fs.readFileSync(path.join(repo, ".agents/AGENTS.md"), "utf8")).toBe(nestedAgentsContent);

    const second = await executeCommand("harness.sync-agents", { projectDir: repo, apply: true }, makeContext(repo));
    expect(second.exitCode).toBe(0);
    const secondData = second.data as { changed: boolean; note?: string };
    expect(secondData.changed).toBe(false);
    expect(secondData.note).toBeDefined();
    expect(secondData.note!).not.toMatch(/dry-run/i);
  });

  test("refuses symlinked root AGENTS.md (live and dangling)", async () => {
    const repo = makeTempRepo("mstar-sync-symlink-");
    const outside = makeTempRepo("mstar-sync-symlink-out-");
    const target = writeFile(outside, "AGENTS.md", "# outside\n");
    fs.symlinkSync(target, path.join(repo, "AGENTS.md"));

    const res = await executeCommand("harness.sync-agents", { projectDir: repo, apply: true }, makeContext(repo));
    expect(res.exitCode).toBe(1);
    expect(res.code).toBe("harness.sync-agents.symlink-refused");

    const danglingRepo = makeTempRepo("mstar-sync-dangling-");
    const missingTarget = path.join(outside, "does-not-exist-AGENTS.md");
    fs.symlinkSync(missingTarget, path.join(danglingRepo, "AGENTS.md"));
    const danglingRes = await executeCommand("harness.sync-agents", { projectDir: danglingRepo, apply: true }, makeContext(danglingRepo));
    expect(danglingRes.exitCode).toBe(1);
    expect(danglingRes.code).toBe("harness.sync-agents.symlink-refused");
    expect(fs.existsSync(missingTarget)).toBe(false);

    const dupRepo = makeTempRepo("mstar-sync-dup-");
    const dupContent = "# Top\n<!-- mstar:repo-skills:start -->\n# Keep me\n<!-- mstar:repo-skills:start -->\n# Also keep\n<!-- mstar:repo-skills:end -->\n";
    writeFile(dupRepo, "AGENTS.md", dupContent);
    const dupRes = await executeCommand("harness.sync-agents", { projectDir: dupRepo, apply: true }, makeContext(dupRepo));
    expect(dupRes.exitCode).toBe(1);
    expect(dupRes.code).toBe("harness.sync-agents.markers-invalid");
    expect(fs.readFileSync(path.join(dupRepo, "AGENTS.md"), "utf8")).toBe(dupContent);

    const launchRes = await executeCommand(
      "harness.sync-agents",
      { apply: true },
      { ...makeContext(repo), launchDirectory: true },
    );
    expect(launchRes.exitCode).toBe(2);
    expect(launchRes.code).toBe("command.invalid-input");
  });
});

describe("opt-in decisions corpus (harness.init --decisions + lint --type decisions)", () => {
  test("plain harness.init omits decisions seeds; --decisions seeds the router and corpus, skips existing, and refuses symlinks", async () => {
    const plainRepo = makeTempRepo("mstar-decisions-plain-");
    writeFile(plainRepo, "README.md", "# Plain\n");
    commitAll(plainRepo, "init");
    const plainInit = await executeCommand("harness.init", { path: plainRepo }, makeContext(plainRepo));
    expect(plainInit.exitCode).toBe(0);
    expect(fs.existsSync(path.join(plainRepo, ".agents/skills/project-decision/SKILL.md"))).toBe(false);
    expect(fs.existsSync(path.join(plainRepo, ".agents/decisions/principles.md"))).toBe(false);

    const decisionsRepo = makeTempRepo("mstar-decisions-optin-");
    writeFile(decisionsRepo, "README.md", "# Decisions\n");
    commitAll(decisionsRepo, "init");
    const init = await executeCommand("harness.init", { path: decisionsRepo, decisions: true }, makeContext(decisionsRepo));
    expect(init.exitCode).toBe(0);
    const created = (init.data as { created: string[] }).created;
    expect(created).toContain(".agents/skills/project-decision/SKILL.md");
    expect(created).toContain(".agents/decisions/principles.md");
    expect(created).toContain(".agents/decisions/goals.md");
    expect(created).toContain(".agents/decisions/autonomy.md");
    expect(created).toContain(".agents/decisions/precedents/README.md");

    const routerText = fs.readFileSync(path.join(decisionsRepo, ".agents/skills/project-decision/SKILL.md"), "utf8");
    expect(routerText.trimEnd().split("\n").length).toBeLessThanOrEqual(65);
    expect(routerText).not.toMatch(/\bmstar\s+[a-z-]+/);
    expect(routerText).toContain("read-only static router");
    for (const name of ["principles.md", "goals.md", "autonomy.md", "precedents/"]) {
      expect(routerText).toContain(name);
    }

    const principles = fs.readFileSync(path.join(decisionsRepo, ".agents/decisions/principles.md"), "utf8");
    expect(principles).toContain('kind: "principles"');
    expect(principles).toContain("## P1");
    expect(principles).toContain("## P3");
    const goals = fs.readFileSync(path.join(decisionsRepo, ".agents/decisions/goals.md"), "utf8");
    expect(goals).toContain('kind: "goals"');
    expect(goals).toContain("Status");
    expect(goals).toMatch(/baseline\s*\|\s*tracking\s*\|\s*healthy\s*\|\s*drifting/);
    expect(goals).toContain("Baseline -> Target");
    expect(goals).toMatch(/\|\s*Subsystem\s*\|/);
    expect(goals).toContain("Guardrail");
    const autonomy = fs.readFileSync(path.join(decisionsRepo, ".agents/decisions/autonomy.md"), "utf8");
    expect(autonomy).toContain('kind: "autonomy"');
    expect(autonomy).toMatch(/\bL0\b/);
    expect(autonomy).toMatch(/\bL1\b/);
    expect(autonomy).toMatch(/revocation/i);

    const repeat = await executeCommand("harness.init", { path: decisionsRepo, decisions: true }, makeContext(decisionsRepo));
    expect(repeat.exitCode).toBe(0);
    const skipped = (repeat.data as { skipped: string[] }).skipped;
    expect(skipped.some((s) => s.startsWith(".agents/skills/project-decision/SKILL.md"))).toBe(true);
    expect(skipped.some((s) => s.startsWith(".agents/decisions/principles.md"))).toBe(true);
    expect(skipped.some((s) => s.startsWith(".agents/decisions/goals.md"))).toBe(true);
    expect(skipped.some((s) => s.startsWith(".agents/decisions/autonomy.md"))).toBe(true);
    expect(skipped.some((s) => s.startsWith(".agents/decisions/precedents/README.md"))).toBe(true);

    const lintClean = await executeCommand("lint", { type: "decisions" }, makeContext(decisionsRepo));
    expect(lintClean.exitCode).toBe(0);
    expect(allViolationCodes(lintClean)).toEqual([]);
    expect(allMarkers(lintClean).some((m) => m.includes("decisions.length-advisory"))).toBe(false);

    const longBody = Array.from({ length: 85 }, (_, i) => `- Rule ${i + 1}`).join("\n");
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: decisionsRepo, encoding: "utf8" }).trim();
    writeFile(
      decisionsRepo,
      ".agents/decisions/principles.md",
      `---\nkind: "principles"\nsync_commit: "${headSha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Principles\n\n${longBody}\n`,
    );
    const lintWarn = await executeCommand("lint", { type: "decisions" }, makeContext(decisionsRepo));
    expect(lintWarn.exitCode).toBe(0);
    expect(allViolationCodes(lintWarn)).toEqual([]);
    expect(allMarkers(lintWarn).some((m) => m.includes("decisions.length-advisory"))).toBe(true);

    const symRepo = makeTempRepo("mstar-decisions-symlink-");
    writeFile(symRepo, "README.md", "# Symlink\n");
    commitAll(symRepo, "init");
    const outsideDir = makeTempRepo("mstar-decisions-outside-");
    fs.rmSync(path.join(outsideDir, ".git"), { recursive: true, force: true });
    fs.mkdirSync(path.join(symRepo, ".agents/skills"), { recursive: true });
    fs.symlinkSync(outsideDir, path.join(symRepo, ".agents/skills/project-decision"));
    const symRes = await executeCommand("harness.init", { path: symRepo, decisions: true }, makeContext(symRepo));
    expect(symRes.exitCode).toBe(1);
    expect(symRes.code).toBe("decisions.init.symlink-refused");
    if (symRes.status !== "ok") {
      expect(String(symRes.details?.recovery)).toContain("mstar harness init --decisions");
    }
    expect(fs.readdirSync(outsideDir)).toHaveLength(0);
    expect(fs.existsSync(path.join(symRepo, ".mstarc"))).toBe(false);
  });

  test("pre-first-commit --decisions reports unpinned recovery and repairs only opening sync_commit on rerun after first commit", async () => {
    const repo = makeTempRepo("mstar-decisions-unpinned-");
    const first = await executeCommand("harness.init", { path: repo, decisions: true }, makeContext(repo));
    expect(first.exitCode).toBe(0);
    const warnings = (first.data as { warnings?: string[] }).warnings ?? [];
    expect(warnings.length).toBe(3);
    expect(warnings.every((w) => w.includes("unpinned") && w.includes("harness init --decisions"))).toBe(true);

    const principlesPath = path.join(repo, ".agents/decisions/principles.md");
    const customMarker = "\n## Custom Note\nKeep this line intact.\n";
    fs.writeFileSync(principlesPath, fs.readFileSync(principlesPath, "utf8") + customMarker, "utf8");
    const headSha = commitAll(repo, "first commit with unpinned decisions");

    const repair = await executeCommand("harness.init", { path: repo, decisions: true }, makeContext(repo));
    expect(repair.exitCode).toBe(0);
    const repairData = repair.data as { created: string[]; warnings?: string[] };
    expect(repairData.warnings).toBeUndefined();
    expect(repairData.created.some((entry) => entry.includes("pinned sync_commit"))).toBe(true);

    const repairedText = fs.readFileSync(principlesPath, "utf8");
    expect(repairedText).toContain(`sync_commit: "${headSha}"`);
    expect(repairedText).toContain(customMarker.trim());

    const exampleBody = '\n```yaml\n---\nname: example\nsync_commit: "unpinned"\n---\n```\n';
    fs.writeFileSync(principlesPath, repairedText + exampleBody, "utf8");
    commitAll(repo, "add fenced yaml example with unpinned sync_commit");
    const untouched = await executeCommand("harness.init", { path: repo, decisions: true }, makeContext(repo));
    expect(untouched.exitCode).toBe(0);
    expect((untouched.data as { warnings?: string[] }).warnings).toBeUndefined();
    expect(fs.readFileSync(principlesPath, "utf8")).toContain(exampleBody);

    const symFileRepo = makeTempRepo("mstar-decisions-symfile-");
    writeFile(symFileRepo, "README.md", "# Symfile\n");
    commitAll(symFileRepo, "init");
    const targetDir = path.join(makeTempRepo("mstar-decisions-symtarget-"), "dir");
    fs.mkdirSync(targetDir, { recursive: true });
    fs.mkdirSync(path.join(symFileRepo, ".agents/decisions"), { recursive: true });
    fs.symlinkSync(targetDir, path.join(symFileRepo, ".agents/decisions/principles.md"));
    const symFileRes = await executeCommand("harness.init", { path: symFileRepo, decisions: true }, makeContext(symFileRepo));
    expect(symFileRes.exitCode).toBe(1);
    expect(symFileRes.code).toBe("decisions.init.symlink-refused");
  });

  test("refuses symlinked .agents/skills directory without writing outside the repo for both plain and --decisions init", async () => {
    const plainRepo = makeTempRepo("mstar-init-symskills-plain-");
    writeFile(plainRepo, "README.md", "# Plain\n");
    commitAll(plainRepo, "init");
    const outsidePlain = makeTempRepo("mstar-init-symskills-out-plain-");
    fs.rmSync(path.join(outsidePlain, ".git"), { recursive: true, force: true });
    fs.mkdirSync(path.join(plainRepo, ".agents"), { recursive: true });
    fs.symlinkSync(outsidePlain, path.join(plainRepo, ".agents/skills"));

    const plainRes = await executeCommand("harness.init", { path: plainRepo }, makeContext(plainRepo));
    expect(plainRes.exitCode).toBe(1);
    expect(plainRes.code).toBe("harness.init-skill.symlink-refused");
    if (plainRes.status !== "ok") {
      expect(String(plainRes.details?.recovery)).toContain("mstar harness init");
    }
    expect(fs.readdirSync(outsidePlain)).toHaveLength(0);

    const decisionsRepo = makeTempRepo("mstar-init-symskills-decisions-");
    writeFile(decisionsRepo, "README.md", "# Decisions\n");
    commitAll(decisionsRepo, "init");
    const outsideDecisions = makeTempRepo("mstar-init-symskills-out-decisions-");
    fs.rmSync(path.join(outsideDecisions, ".git"), { recursive: true, force: true });
    fs.mkdirSync(path.join(decisionsRepo, ".agents"), { recursive: true });
    fs.symlinkSync(outsideDecisions, path.join(decisionsRepo, ".agents/skills"));

    const decisionsRes = await executeCommand("harness.init", { path: decisionsRepo, decisions: true }, makeContext(decisionsRepo));
    expect(decisionsRes.exitCode).toBe(1);
    expect(decisionsRes.code).toBe("decisions.init.symlink-refused");
    if (decisionsRes.status !== "ok") {
      expect(String(decisionsRes.details?.recovery)).toContain("mstar harness init --decisions");
    }
    expect(fs.readdirSync(outsideDecisions)).toHaveLength(0);

    const lateSlugRepo = makeTempRepo("mstar-init-sym-project-decision-");
    writeFile(lateSlugRepo, "README.md", "# Late Slug\n");
    commitAll(lateSlugRepo, "init");
    const outsideLate = makeTempRepo("mstar-init-sym-late-out-");
    fs.rmSync(path.join(outsideLate, ".git"), { recursive: true, force: true });
    fs.mkdirSync(path.join(lateSlugRepo, ".agents/skills"), { recursive: true });
    fs.symlinkSync(outsideLate, path.join(lateSlugRepo, ".agents/skills/project-decision"));

    const lateRes = await executeCommand("harness.init", { path: lateSlugRepo, decisions: true }, makeContext(lateSlugRepo));
    expect(lateRes.exitCode).toBe(1);
    expect(lateRes.code).toBe("decisions.init.symlink-refused");
    expect(fs.existsSync(path.join(lateSlugRepo, ".mstarc"))).toBe(false);
    expect(fs.existsSync(path.join(lateSlugRepo, ".mstar"))).toBe(false);
    expect(fs.readdirSync(outsideLate)).toHaveLength(0);
  });

  test("refuses a configured decisions_dir whose parent segment is a symlink before writing", async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), "mstar-decisions-parent-"));
    tempDirs.push(parent);
    const repo = path.join(parent, "repo");
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo, stdio: "ignore" });
    writeFile(repo, "README.md", "# Parent Symlink\n");
    commitAll(repo, "init");
    const outside = makeTempRepo("mstar-decisions-parent-out-");
    fs.rmSync(path.join(outside, ".git"), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(parent, "shared"));
    writeFile(repo, ".mstarc", "[config]\ndecisions_dir=../shared/decisions\n");
    const res = await executeCommand("harness.init", { path: repo, decisions: true }, makeContext(repo));
    expect(res.exitCode).toBe(1);
    expect(res.code).toBe("decisions.init.symlink-refused");
    expect(fs.readdirSync(outside)).toHaveLength(0);
  });

  test("treats project-decision as a static built-in repo skill exempt from sync_commit", async () => {
    const repo = makeTempRepo("mstar-project-decision-static-");
    writeFile(repo, "README.md", "# Static Router\n");
    commitAll(repo, "init");
    await executeCommand("harness.init", { path: repo, decisions: true }, makeContext(repo));
    commitAll(repo, "seed decisions");
    const lintClean = await executeCommand("lint", { type: "repo-skills", target: repo }, makeContext(repo));
    expect(lintClean.exitCode).toBe(0);
    expect(allViolationCodes(lintClean)).toEqual([]);
    const skills = (lintClean.data as { skills?: string[] }).skills ?? [];
    expect(skills).toContain("project-decision");
    expect(skills).toContain("corpus-discovery");
  });

  test("--decisions writes decisions_dir into .mstarc and adds it on rerun when missing", async () => {
    const freshRepo = makeTempRepo("mstar-decisions-mstarc-fresh-");
    writeFile(freshRepo, "README.md", "# Fresh\n");
    commitAll(freshRepo, "init");
    const freshInit = await executeCommand("harness.init", { path: freshRepo, decisions: true }, makeContext(freshRepo));
    expect(freshInit.exitCode).toBe(0);
    expect(fs.readFileSync(path.join(freshRepo, ".mstarc"), "utf8")).toContain("decisions_dir=.agents/decisions");

    const legacyRepo = makeTempRepo("mstar-decisions-mstarc-legacy-");
    writeFile(legacyRepo, "README.md", "# Legacy\n");
    writeFile(legacyRepo, ".mstarc", "[config]\nknowledge_dir=.agents/knowledge\nnotes_dir=local-notes\n");
    commitAll(legacyRepo, "init");
    const plainInit = await executeCommand("harness.init", { path: legacyRepo }, makeContext(legacyRepo));
    expect(plainInit.exitCode).toBe(0);
    expect(fs.readFileSync(path.join(legacyRepo, ".mstarc"), "utf8")).not.toContain("decisions_dir=");
    const rerun = await executeCommand("harness.init", { path: legacyRepo, decisions: true }, makeContext(legacyRepo));
    expect(rerun.exitCode).toBe(0);
    const config = fs.readFileSync(path.join(legacyRepo, ".mstarc"), "utf8");
    expect(config).toContain("decisions_dir=.agents/decisions");
    expect(config).toContain("knowledge_dir=.agents/knowledge");
    expect(config).toContain("notes_dir=local-notes");
  });

  test("--refresh-skills updates stale static skills while default init keeps existing content", async () => {
    const repo = makeTempRepo("mstar-refresh-skills-");
    writeFile(repo, "README.md", "# Refresh\n");
    writeFile(repo, ".agents/skills/corpus-discovery/SKILL.md", "---\nname: corpus-discovery\ndescription: stale\n---\n\n# stale\n");
    commitAll(repo, "init");
    const plain = await executeCommand("harness.init", { path: repo }, makeContext(repo));
    expect(plain.exitCode).toBe(0);
    expect(fs.readFileSync(path.join(repo, ".agents/skills/corpus-discovery/SKILL.md"), "utf8")).toContain("# stale");
    const refreshed = await executeCommand("harness.init", { path: repo, refreshSkills: true }, makeContext(repo));
    expect(refreshed.exitCode).toBe(0);
    const content = fs.readFileSync(path.join(repo, ".agents/skills/corpus-discovery/SKILL.md"), "utf8");
    expect(content).not.toContain("# stale");
    expect(content).toContain("project-decision/SKILL.md");
    expect(content).toContain("adr_dir");
  });
});

describe("cold-start closure (harness init index refresh, project-decision refresh, design-system pin)", () => {
  test("harness init refreshes an existing root AGENTS.md repo-skills marker block and never creates a missing one", async () => {
    const repo = makeTempRepo("mstar-init-agents-index-");
    writeFile(repo, "README.md", "# Index\n");
    writeFile(repo, "AGENTS.md", "<!-- mstar:repo-skills:start -->\n## stale entry\n<!-- mstar:repo-skills:end -->\n");
    commitAll(repo, "init");
    const res = await executeCommand("harness.init", { path: repo }, makeContext(repo));
    expect(res.exitCode).toBe(0);
    const text = fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8");
    expect(text).toContain("[`corpus-discovery`](.agents/skills/corpus-discovery/SKILL.md)");
    expect(text).not.toContain("## stale entry");

    const bareRepo = makeTempRepo("mstar-init-agents-absent-");
    writeFile(bareRepo, "README.md", "# Bare\n");
    commitAll(bareRepo, "init");
    expect((await executeCommand("harness.init", { path: bareRepo }, makeContext(bareRepo))).exitCode).toBe(0);
    expect(fs.existsSync(path.join(bareRepo, "AGENTS.md"))).toBe(false);
  });

  test("--refresh-skills without --decisions refreshes an existing project-decision router only", async () => {
    const repo = makeTempRepo("mstar-init-refresh-project-decision-");
    writeFile(repo, "README.md", "# Refresh\n");
    writeFile(repo, ".agents/skills/project-decision/SKILL.md", "---\nname: project-decision\ndescription: stale\n---\n\n# stale router\n");
    commitAll(repo, "init");
    const res = await executeCommand("harness.init", { path: repo, refreshSkills: true }, makeContext(repo));
    expect(res.exitCode).toBe(0);
    const content = fs.readFileSync(path.join(repo, ".agents/skills/project-decision/SKILL.md"), "utf8");
    expect(content).toContain("read-only static router");
    expect(content).not.toContain("# stale router");
    expect(fs.existsSync(path.join(repo, ".agents/decisions/principles.md"))).toBe(false);
  });

  test("harness init warns without failing when the root AGENTS.md index cannot be read", async () => {
    if (typeof process.getuid !== "function" || process.getuid() === 0) return;
    const repo = makeTempRepo("mstar-init-agents-unreadable-");
    writeFile(repo, "README.md", "# Unreadable\n");
    writeFile(repo, "AGENTS.md", "<!-- mstar:repo-skills:start -->\n<!-- mstar:repo-skills:end -->\n");
    commitAll(repo, "init");
    const agentsPath = path.join(repo, "AGENTS.md");
    fs.chmodSync(agentsPath, 0o000);
    try {
      const res = await executeCommand("harness.init", { path: repo }, makeContext(repo));
      expect(res.exitCode).toBe(0);
      const warnings = res.data !== null && typeof res.data === "object" && "warnings" in res.data && Array.isArray(res.data.warnings)
        ? res.data.warnings.filter((entry): entry is string => typeof entry === "string")
        : [];
      expect(warnings.some((warning) => warning.includes("repo-skills index was not refreshed") && warning.includes("mstar harness sync-agents --apply"))).toBe(true);
    } finally {
      fs.chmodSync(agentsPath, 0o644);
    }
  });

  test("harness init warns without failing when the root AGENTS.md index cannot be refreshed", async () => {
    const repo = makeTempRepo("mstar-init-agents-invalid-");
    writeFile(repo, "README.md", "# Invalid Markers\n");
    const duplicated = "<!-- mstar:repo-skills:start -->\n<!-- mstar:repo-skills:start -->\n<!-- mstar:repo-skills:end -->\n";
    writeFile(repo, "AGENTS.md", duplicated);
    commitAll(repo, "init");
    const res = await executeCommand("harness.init", { path: repo }, makeContext(repo));
    expect(res.exitCode).toBe(0);
    const warnings = res.data !== null && typeof res.data === "object" && "warnings" in res.data && Array.isArray(res.data.warnings)
      ? res.data.warnings.filter((entry): entry is string => typeof entry === "string")
      : [];
    expect(warnings.some((warning) => warning.includes("repo-skills index was not refreshed") && warning.includes("mstar harness sync-agents --apply"))).toBe(true);
    expect(fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8")).toBe(duplicated);

    const symlinkRepo = makeTempRepo("mstar-init-agents-symlink-");
    writeFile(symlinkRepo, "README.md", "# Symlink\n");
    fs.symlinkSync("README.md", path.join(symlinkRepo, "AGENTS.md"));
    commitAll(symlinkRepo, "init");
    const symRes = await executeCommand("harness.init", { path: symlinkRepo }, makeContext(symlinkRepo));
    expect(symRes.exitCode).toBe(0);
    const symWarnings = symRes.data !== null && typeof symRes.data === "object" && "warnings" in symRes.data && Array.isArray(symRes.data.warnings)
      ? symRes.data.warnings.filter((entry): entry is string => typeof entry === "string")
      : [];
    expect(symWarnings.some((warning) => warning.includes("refusing to write through a symlink") && warning.includes("mstar harness sync-agents --apply"))).toBe(true);
    expect(fs.readFileSync(path.join(symlinkRepo, "README.md"), "utf8")).toBe("# Symlink\n");
  });

  test("rerunning harness init pins an unpinned design-system sync_commit once HEAD exists", async () => {
    const repo = makeTempRepo("mstar-init-design-pin-");
    writeFile(repo, "DESIGN.md", "# Design\n");
    const first = await executeCommand("harness.init", { path: repo }, makeContext(repo));
    expect(first.exitCode).toBe(0);
    const skillPath = path.join(repo, ".agents/skills/design-system/SKILL.md");
    expect(fs.readFileSync(skillPath, "utf8")).toContain('sync_commit: "unpinned"');
    const headSha = commitAll(repo, "first commit");
    const rerun = await executeCommand("harness.init", { path: repo }, makeContext(repo));
    expect(rerun.exitCode).toBe(0);
    const content = fs.readFileSync(skillPath, "utf8");
    expect(content).toContain(`sync_commit: "${headSha}"`);
    expect(content).not.toContain('sync_commit: "unpinned"');
  });
});

describe("repo-local .agents/skills dogfood drift", () => {
  const repoRoot = path.resolve(import.meta.dir, "../../..");

  test("verify-mstar maps to live v7.0 paths and commands", () => {
    const skill = fs.readFileSync(path.join(repoRoot, ".agents/skills/verify-mstar/SKILL.md"), "utf8");
    const features = fs.readFileSync(path.join(repoRoot, ".agents/skills/verify-mstar/features/README.md"), "utf8");
    for (const text of [skill, features]) {
      expect(text).not.toContain("domains/workflow");
      expect(text).not.toContain("store init");
      expect(text).not.toContain("plan run");
    }
    expect(features).toContain("packages/engine/src/domains/run/");
    expect(skill).toContain("mstar run");
    expect(skill).toContain("mstar verify");
    expect(skill).toContain("mstar store upgrade");
  });

  test("corpus-discovery Step 2 covers knowledge/specs/adr and DESIGN.md design guidance", () => {
    const content = fs.readFileSync(path.join(repoRoot, ".agents/skills/corpus-discovery/SKILL.md"), "utf8");
    const step2 = content.slice(content.indexOf("## 2."), content.indexOf("## 3."));
    expect(step2).toContain("knowledge_dir");
    expect(step2).toContain("specs_dir");
    expect(step2).toContain("adr_dir");
    expect(step2).toContain("DESIGN.md");
    expect(step2).toContain(".agents/skills/design-system/SKILL.md");
  });
});
