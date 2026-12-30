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
    expect(content).toContain("design-principles/SKILL.md");
    expect(content).toContain("project-goals/SKILL.md");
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

  test("detects structure, sync-commit missing/invalid/stale, broken-link, budget, and non-blocking retire/index advisories", async () => {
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
    expect(codes).toContain("repo-skills.sync-commit-stale");
    expect(codes).toContain("repo-skills.broken-link");
    expect(codes).toContain("repo-skills.budget");

    const staleRows = ((res.details as { results?: Array<{ file?: string; violations?: Array<{ code?: string; line?: number; message?: string }> }> }).results ?? []);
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

    const markers = allMarkers(res);
    expect(markers.some((m) => m.includes("repo-skills.agents-index-drift"))).toBe(true);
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

describe("opt-in compass skills (harness.init --compass + repo-skills lint)", () => {
  test("plain harness.init omits compass skills; --compass seeds <=80-line zero-CLI skills, skips existing, and refuses symlinks", async () => {
    const plainRepo = makeTempRepo("mstar-compass-plain-");
    writeFile(plainRepo, "README.md", "# Plain\n");
    commitAll(plainRepo, "init");
    const plainInit = await executeCommand("harness.init", { path: plainRepo }, makeContext(plainRepo));
    expect(plainInit.exitCode).toBe(0);
    expect(fs.existsSync(path.join(plainRepo, ".agents/skills/design-principles/SKILL.md"))).toBe(false);
    expect(fs.existsSync(path.join(plainRepo, ".agents/skills/project-goals/SKILL.md"))).toBe(false);

    const compassRepo = makeTempRepo("mstar-compass-optin-");
    writeFile(compassRepo, "README.md", "# Compass\n");
    commitAll(compassRepo, "init");
    const init = await executeCommand("harness.init", { path: compassRepo, compass: true }, makeContext(compassRepo));
    expect(init.exitCode).toBe(0);
    const created = (init.data as { created: string[] }).created;
    expect(created).toContain(".agents/skills/design-principles/SKILL.md");
    expect(created).toContain(".agents/skills/project-goals/SKILL.md");

    for (const slug of ["design-principles", "project-goals"]) {
      const text = fs.readFileSync(path.join(compassRepo, `.agents/skills/${slug}/SKILL.md`), "utf8");
      const lines = text.trimEnd().split("\n");
      expect(lines.length).toBeLessThanOrEqual(65);
      expect(text).not.toMatch(/\bmstar\s+[a-z-]+/);
    }
    const dpTemplate = fs.readFileSync(path.join(compassRepo, ".agents/skills/design-principles/SKILL.md"), "utf8");
    expect(dpTemplate).toContain("## Autonomy Tiers & Revocation (L0 / L1)");
    expect(dpTemplate).toMatch(/\bL0\b/);
    expect(dpTemplate).toMatch(/\bL1\b/);
    expect(dpTemplate).toMatch(/Single-override revocation/i);
    const pgTemplate = fs.readFileSync(path.join(compassRepo, ".agents/skills/project-goals/SKILL.md"), "utf8");
    expect(pgTemplate).toContain("Status");
    expect(pgTemplate).toMatch(/baseline\s*\|\s*tracking\s*\|\s*healthy\s*\|\s*drifting/);
    expect(pgTemplate).toContain("Baseline -> Target");

    const repeat = await executeCommand("harness.init", { path: compassRepo, compass: true }, makeContext(compassRepo));
    expect(repeat.exitCode).toBe(0);
    const skipped = (repeat.data as { skipped: string[] }).skipped;
    expect(skipped.some((s) => s.startsWith(".agents/skills/design-principles/SKILL.md"))).toBe(true);
    expect(skipped.some((s) => s.startsWith(".agents/skills/project-goals/SKILL.md"))).toBe(true);

    commitAll(compassRepo, "commit compass skills");
    const lintClean = await executeCommand("lint", { type: "repo-skills", target: compassRepo }, makeContext(compassRepo));
    expect(lintClean.exitCode).toBe(0);
    expect(allViolationCodes(lintClean)).toEqual([]);
    expect(allMarkers(lintClean).some((m) => m.includes("repo-skills.compass-length-advisory"))).toBe(false);

    const longBody = Array.from({ length: 85 }, (_, i) => `- Rule ${i + 1}`).join("\n");
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: compassRepo, encoding: "utf8" }).trim();
    writeFile(
      compassRepo,
      ".agents/skills/design-principles/SKILL.md",
      `---\nname: design-principles\ndescription: Oversized compass skill.\nsync_commit: "${headSha}"\nkind: "design-principles"\ncovered_paths:\n  - "README.md"\n---\n\n${longBody}\n`,
    );
    commitAll(compassRepo, "grow design-principles beyond 80 lines");
    const lintWarn = await executeCommand("lint", { type: "repo-skills", target: compassRepo }, makeContext(compassRepo));
    expect(lintWarn.exitCode).toBe(0);
    expect(allViolationCodes(lintWarn)).toEqual([]);
    expect(allMarkers(lintWarn).some((m) => m.includes("repo-skills.compass-length-advisory"))).toBe(true);

    const symRepo = makeTempRepo("mstar-compass-symlink-");
    writeFile(symRepo, "README.md", "# Symlink\n");
    commitAll(symRepo, "init");
    const outsideDir = makeTempRepo("mstar-compass-outside-");
    fs.mkdirSync(path.join(symRepo, ".agents/skills"), { recursive: true });
    fs.symlinkSync(outsideDir, path.join(symRepo, ".agents/skills/design-principles"));
    const symRes = await executeCommand("harness.init", { path: symRepo, compass: true }, makeContext(symRepo));
    expect(symRes.exitCode).toBe(1);
    expect(symRes.code).toBe("compass.init-skill.symlink-refused");
  });

  test("pre-first-commit --compass reports unpinned recovery and repairs only sync_commit on rerun after first commit", async () => {
    const repo = makeTempRepo("mstar-compass-unpinned-");
    const first = await executeCommand("harness.init", { path: repo, compass: true }, makeContext(repo));
    expect(first.exitCode).toBe(0);
    const warnings = (first.data as { warnings?: string[] }).warnings ?? [];
    expect(warnings.length).toBe(2);
    expect(warnings.every((w) => w.includes("unpinned") && w.includes("harness init --compass"))).toBe(true);

    const dpPath = path.join(repo, ".agents/skills/design-principles/SKILL.md");
    const customMarker = "\n## Custom Note\nKeep this line intact.\n";
    fs.writeFileSync(dpPath, fs.readFileSync(dpPath, "utf8") + customMarker, "utf8");
    const headSha = commitAll(repo, "first commit with unpinned compass");

    const repair = await executeCommand("harness.init", { path: repo, compass: true }, makeContext(repo));
    expect(repair.exitCode).toBe(0);
    const repairData = repair.data as { created: string[]; warnings?: string[] };
    expect(repairData.warnings).toBeUndefined();
    expect(repairData.created.some((entry) => entry.includes("pinned sync_commit"))).toBe(true);

    const repairedText = fs.readFileSync(dpPath, "utf8");
    expect(repairedText).toContain(`sync_commit: "${headSha}"`);
    expect(repairedText).toContain(customMarker.trim());

    const exampleBody = '\n```yaml\n---\nname: example\nsync_commit: "unpinned"\n---\n```\n';
    fs.writeFileSync(dpPath, repairedText + exampleBody, "utf8");
    commitAll(repo, "add fenced yaml example with unpinned sync_commit");
    const untouched = await executeCommand("harness.init", { path: repo, compass: true }, makeContext(repo));
    expect(untouched.exitCode).toBe(0);
    expect((untouched.data as { warnings?: string[] }).warnings).toBeUndefined();
    expect(fs.readFileSync(dpPath, "utf8")).toContain(exampleBody);

    const symFileRepo = makeTempRepo("mstar-compass-symfile-");
    writeFile(symFileRepo, "README.md", "# Symfile\n");
    commitAll(symFileRepo, "init");
    const targetDir = path.join(makeTempRepo("mstar-compass-symtarget-"), "dir");
    fs.mkdirSync(targetDir, { recursive: true });
    fs.mkdirSync(path.join(symFileRepo, ".agents/skills/design-principles"), { recursive: true });
    fs.symlinkSync(targetDir, path.join(symFileRepo, ".agents/skills/design-principles/SKILL.md"));
    const symFileRes = await executeCommand("harness.init", { path: symFileRepo, compass: true }, makeContext(symFileRepo));
    expect(symFileRes.exitCode).toBe(1);
    expect(symFileRes.code).toBe("compass.init-skill.symlink-refused");
  });

  test("refuses symlinked .agents/skills directory without writing outside the repo for both plain and --compass init", async () => {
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

    const compassRepo = makeTempRepo("mstar-init-symskills-compass-");
    writeFile(compassRepo, "README.md", "# Compass\n");
    commitAll(compassRepo, "init");
    const outsideCompass = makeTempRepo("mstar-init-symskills-out-compass-");
    fs.rmSync(path.join(outsideCompass, ".git"), { recursive: true, force: true });
    fs.mkdirSync(path.join(compassRepo, ".agents"), { recursive: true });
    fs.symlinkSync(outsideCompass, path.join(compassRepo, ".agents/skills"));

    const compassRes = await executeCommand("harness.init", { path: compassRepo, compass: true }, makeContext(compassRepo));
    expect(compassRes.exitCode).toBe(1);
    expect(compassRes.code).toBe("compass.init-skill.symlink-refused");
    if (compassRes.status !== "ok") {
      expect(String(compassRes.details?.recovery)).toContain("mstar harness init --compass");
    }
    expect(fs.readdirSync(outsideCompass)).toHaveLength(0);

    const lateSlugRepo = makeTempRepo("mstar-init-sym-project-goals-");
    writeFile(lateSlugRepo, "README.md", "# Late Slug\n");
    commitAll(lateSlugRepo, "init");
    const outsideLate = makeTempRepo("mstar-init-sym-late-out-");
    fs.rmSync(path.join(outsideLate, ".git"), { recursive: true, force: true });
    fs.mkdirSync(path.join(lateSlugRepo, ".agents/skills"), { recursive: true });
    fs.symlinkSync(outsideLate, path.join(lateSlugRepo, ".agents/skills/project-goals"));

    const lateRes = await executeCommand("harness.init", { path: lateSlugRepo, compass: true }, makeContext(lateSlugRepo));
    expect(lateRes.exitCode).toBe(1);
    expect(lateRes.code).toBe("compass.init-skill.symlink-refused");
    expect(fs.existsSync(path.join(lateSlugRepo, ".mstarc"))).toBe(false);
    expect(fs.existsSync(path.join(lateSlugRepo, ".mstar"))).toBe(false);
    expect(fs.readdirSync(outsideLate)).toHaveLength(0);
  });
});
