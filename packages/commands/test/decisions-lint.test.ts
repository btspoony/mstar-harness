import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import path from "node:path";
import { getCommandDefinitions } from "../src/definitions.js";
import { invocation } from "./validation-lint.test-support.js";
import type { CommandEnvelope } from "../src/types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function makeRepo(prefix = "decisions-lint-"): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  roots.push(dir);
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "README.md"), "# Fixture\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

function commitAll(dir: string, message = "update"): string {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    const target = path.join(dir, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text, "utf8");
  }
}

function coreFiles(sha: string, decisionsRel = ".agents/decisions"): Record<string, string> {
  return {
    [`${decisionsRel}/principles.md`]: `---\nkind: "principles"\nsync_commit: "${sha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Principles\n\n## P1\n- Scope: tests.\n`,
    [`${decisionsRel}/goals.md`]: `---\nkind: "goals"\nsync_commit: "${sha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Goals\n\n## Subsystem Goals & Guardrails\n\n| Subsystem | Status | Goal | Baseline -> Target | Guardrail / Signal | Gate / Eval Pointer |\n| --- | --- | --- | --- | --- | --- |\n| Engine | baseline | Deterministic | unknown -> target | Pure core | \`bun test\` |\n`,
    [`${decisionsRel}/autonomy.md`]: `---\nkind: "autonomy"\nsync_commit: "${sha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Autonomy\n\n## L0\n\n## L1\n\n## Single-override revocation ledger\n`,
    [`${decisionsRel}/precedents/README.md`]: "# Precedents\n",
    [`${decisionsRel}/precedents/2026-12-30-merge-policy.md`]: `---\nstatus: active\nprinciples:\n  - P1\nsubsystems: []\nreconsider_trigger: "Revisit when policy changes: owner opts in"\nsource_type: owner-decision\n---\n\n# Merge policy\n`,
  };
}

function lintDefinition() {
  const definition = getCommandDefinitions().find(({ id }) => id === "lint");
  if (definition === undefined) throw new Error("missing lint definition");
  return definition;
}

async function runLint(cwd: string, input: Record<string, unknown>): Promise<CommandEnvelope> {
  const definition = lintDefinition();
  return definition.execute(definition.input.parse({ profile: "mstar", ...input }), invocation(cwd));
}

function payloadOf(envelope: CommandEnvelope): { results?: Array<{ file?: string; markers?: string[]; violations?: Array<{ code?: string }> }>; warnings?: Array<{ code?: string }>; decisionsDir?: string; precedents?: { active: number; total: number } } {
  const data = envelope.status === "ok" ? envelope.data : envelope.details;
  if (data === null || typeof data !== "object") return {};
  return data as { results?: Array<{ file?: string; markers?: string[]; violations?: Array<{ code?: string }> }>; warnings?: Array<{ code?: string }>; decisionsDir?: string; precedents?: { active: number; total: number } };
}

function codesOf(envelope: CommandEnvelope): string[] {
  return (payloadOf(envelope).results ?? []).flatMap((row) => (row.violations ?? []).map((v) => v.code ?? ""));
}

function markersOf(envelope: CommandEnvelope): string[] {
  return (payloadOf(envelope).results ?? []).flatMap((row) => row.markers ?? []);
}

describe("lint --type decisions", () => {
  test("validates a clean decisions corpus resolved from the checkout and reports precedents", async () => {
    const repo = makeRepo();
    writeFiles(repo, coreFiles(git(repo, "rev-parse", "HEAD")));
    commitAll(repo, "seed decisions");
    const result = await runLint(repo, { type: "decisions" });
    expect(result.status).toBe("ok");
    expect(payloadOf(result).decisionsDir).toBe(path.join(repo, ".agents", "decisions"));
    expect(payloadOf(result).precedents).toEqual({ active: 1, total: 1 });
    expect(codesOf(result)).toEqual([]);

    const generic = lintDefinition();
    const genericResult = await generic.execute(
      generic.input.parse({ type: "decisions", profile: "generic" }),
      invocation(repo),
    );
    expect(genericResult.status).toBe("ok");
  });

  test("honors .mstarc decisions_dir as the authoritative corpus location", async () => {
    const repo = makeRepo();
    const sha = git(repo, "rev-parse", "HEAD");
    writeFiles(repo, {
      ".mstarc": "[config]\ndecisions_dir=docs/decisions\n",
      ...coreFiles(sha, "docs/decisions"),
    });
    commitAll(repo, "declare decisions_dir");
    const result = await runLint(repo, { type: "decisions" });
    expect(result.status).toBe("ok");
    expect(payloadOf(result).decisionsDir).toBe(path.join(repo, "docs", "decisions"));
  });

  test("refuses a missing corpus with lint.corpus.absent when the target is omitted", async () => {
    const repo = makeRepo();
    const result = await runLint(repo, { type: "decisions" });
    expect(result).toMatchObject({ status: "refused", code: "lint.corpus.absent", exitCode: 1 });
  });

  test("reports frontmatter, fence, leak, sync, goals table, autonomy and precedent violations", async () => {
    const repo = makeRepo();
    const sha = git(repo, "rev-parse", "HEAD");
    writeFiles(repo, {
      ".agents/decisions/principles.md": `---\nkind: "wrong"\nsync_commit: "not-a-sha"\ncovered_paths: "README.md"\n---\n\n\`\`\`text\nunclosed fence\n.mstar/notes/2026-12-30/demo.md\n`,
      ".agents/decisions/goals.md": `---\nkind: "goals"\nsync_commit: "${sha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Goals\n\n## Subsystem Goals & Guardrails\n\n| Subsystem | Goal |\n| --- | --- |\n| Engine | Deterministic |\n`,
      ".agents/decisions/autonomy.md": `---\nkind: "autonomy"\nsync_commit: "${sha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Autonomy\n\n## L0\n`,
      ".agents/decisions/precedents/bad-name.md": `---\nstatus: pending\nprinciples:\n  - performance\nsubsystems: "engine"\nreconsider_trigger: ""\nsource_type: guess\n---\n\n# Bad\n`,
    });
    const result = await runLint(repo, { type: "decisions" });
    expect(result.status).toBe("refused");
    expect(result.exitCode).toBe(1);
    const codes = codesOf(result);
    expect(codes).toContain("decisions.frontmatter-kind");
    expect(codes).toContain("decisions.fence-unbalanced");
    expect(codes).toContain("decisions.local-harness-leak");
    expect(codes).toContain("decisions.sync-commit-invalid");
    expect(codes).toContain("decisions.goals-table-invalid");
    expect(codes).toContain("decisions.autonomy-tiers-missing");
    expect(codes).toContain("decisions.precedent-filename");
    expect(codes).toContain("decisions.precedent-frontmatter");
  });

  test("reports stale sync_commit drift as a non-blocking advisory and missing core files as hard", async () => {
    const repo = makeRepo();
    const sha = git(repo, "rev-parse", "HEAD");
    const files = coreFiles(sha);
    files[".agents/decisions/precedents/2026-12-30-stale-precedent.md"] = `---\nstatus: active\nprinciples:\n  - P1\nsubsystems: []\nreconsider_trigger: "Revisit when policy changes"\nsource_type: owner-decision\nsync_commit: "${sha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Stale precedent\n`;
    writeFiles(repo, files);
    commitAll(repo, "seed decisions");
    writeFileSync(path.join(repo, "README.md"), "# Changed\n");
    commitAll(repo, "change covered readme");
    const stale = await runLint(repo, { type: "decisions" });
    expect(stale.status).toBe("ok");
    expect(stale.exitCode).toBe(0);
    expect(codesOf(stale)).not.toContain("decisions.sync-commit-stale");
    const staleWarnings = (payloadOf(stale).warnings ?? []).filter((w) => w.code === "decisions.sync-commit-stale");
    expect(staleWarnings.length).toBeGreaterThanOrEqual(2);
    expect(markersOf(stale).some((m) => m.includes("decisions.sync-commit-stale") && m.includes("2026-12-30-stale-precedent.md"))).toBe(true);
    expect(markersOf(stale).some((m) => m.includes("decisions.sync-commit-stale"))).toBe(true);

    rmSync(path.join(repo, ".agents", "decisions", "autonomy.md"));
    const missing = await runLint(repo, { type: "decisions" });
    expect(missing.status).toBe("refused");
    expect(missing.exitCode).toBe(1);
    expect(codesOf(missing)).toContain("decisions.file-missing");
  });

  test("keeps missing and unreachable sync_commit as hard decisions violations", async () => {
    const repo = makeRepo();
    const sha = git(repo, "rev-parse", "HEAD");
    const files = coreFiles(sha);
    files[".agents/decisions/principles.md"] = `---\nkind: "principles"\ncovered_paths:\n  - "README.md"\n---\n\n# Principles\n\n## P1\n- Scope: tests.\n`;
    files[".agents/decisions/autonomy.md"] = `---\nkind: "autonomy"\nsync_commit: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"\ncovered_paths:\n  - "README.md"\n---\n\n# Autonomy\n\n## L0\n\n## L1\n\n## Single-override revocation ledger\n`;
    writeFiles(repo, files);
    commitAll(repo, "seed invalid sync commits");
    const result = await runLint(repo, { type: "decisions" });
    expect(result.status).toBe("refused");
    expect(result.exitCode).toBe(1);
    expect(codesOf(result)).toContain("decisions.sync-commit-missing");
    expect(codesOf(result)).toContain("decisions.sync-commit-invalid");
  });

  test("emits a non-blocking length advisory above 80 lines and refuses symlinked paths", async () => {
    const repo = makeRepo();
    const sha = git(repo, "rev-parse", "HEAD");
    const files = coreFiles(sha);
    files[".agents/decisions/principles.md"] = `---\nkind: "principles"\nsync_commit: "${sha}"\ncovered_paths:\n  - "README.md"\n---\n\n# Principles\n\n${Array.from({ length: 85 }, (_, i) => `- Rule ${i + 1}`).join("\n")}\n`;
    writeFiles(repo, files);
    commitAll(repo, "seed decisions");
    const warned = await runLint(repo, { type: "decisions" });
    expect(warned.status).toBe("ok");
    expect(codesOf(warned)).toEqual([]);
    expect((payloadOf(warned).warnings ?? []).some((w) => w.code === "decisions.length-advisory")).toBe(true);
    expect(markersOf(warned).some((m) => m.includes("decisions.length-advisory"))).toBe(true);

    const outside = mkdtempSync(path.join(os.tmpdir(), "decisions-outside-"));
    roots.push(outside);
    const symlinkRepo = makeRepo();
    mkdirSync(path.join(symlinkRepo, ".agents"), { recursive: true });
    symlinkSync(outside, path.join(symlinkRepo, ".agents", "decisions"));
    const refused = await runLint(symlinkRepo, { type: "decisions", target: path.join(symlinkRepo, ".agents", "decisions") });
    expect(refused).toMatchObject({ status: "refused", code: "decisions.symlink-refused", exitCode: 1 });
  });

  test("explicit target uses the target checkout root for sync_commit drift", async () => {
    const caller = makeRepo("decisions-caller-");
    const target = makeRepo("decisions-target-");
    writeFiles(target, coreFiles(git(target, "rev-parse", "HEAD")));
    commitAll(target, "seed target decisions");
    const result = await runLint(caller, { type: "decisions", target: path.join(target, ".agents", "decisions") });
    expect(result.status).toBe("ok");
    expect(codesOf(result)).toEqual([]);
  });

  test("resolves the decisions corpus when the target is the repository root", async () => {
    const agentsRepo = makeRepo();
    writeFiles(agentsRepo, coreFiles(git(agentsRepo, "rev-parse", "HEAD")));
    commitAll(agentsRepo, "seed decisions");
    const fromRoot = await runLint(agentsRepo, { type: "decisions", target: agentsRepo });
    expect(fromRoot.status).toBe("ok");
    expect(payloadOf(fromRoot).decisionsDir).toBe(path.join(agentsRepo, ".agents", "decisions"));

    const declaredRepo = makeRepo("decisions-declared-");
    const sha = git(declaredRepo, "rev-parse", "HEAD");
    writeFiles(declaredRepo, {
      ".mstarc": "[config]\ndecisions_dir=docs/decisions\n",
      ...coreFiles(sha, "docs/decisions"),
    });
    commitAll(declaredRepo, "declare decisions dir");
    const declared = await runLint(declaredRepo, { type: "decisions", target: declaredRepo });
    expect(declared.status).toBe("ok");
    expect(payloadOf(declared).decisionsDir).toBe(path.join(declaredRepo, "docs", "decisions"));
  });

  test("passes through a symlinked outer parent but still refuses in-repo symlinks", async () => {
    const parent = realpathSync(mkdtempSync(path.join(os.tmpdir(), "decisions-outer-")));
    roots.push(parent);
    const repo = path.join(parent, "repo");
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# Fixture\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "init");
    writeFiles(repo, coreFiles(git(repo, "rev-parse", "HEAD")));
    commitAll(repo, "seed decisions");
    const alias = path.join(parent, "alias");
    symlinkSync(parent, alias);
    const aliased = await runLint(repo, { type: "decisions", target: path.join(alias, "repo") });
    expect(aliased.status).toBe("ok");
    expect(codesOf(aliased)).toEqual([]);

    const outside = mkdtempSync(path.join(os.tmpdir(), "decisions-outside-"));
    roots.push(outside);
    rmSync(path.join(repo, ".agents", "decisions"), { recursive: true, force: true });
    symlinkSync(outside, path.join(repo, ".agents", "decisions"));
    const linkedCorpus = await runLint(repo, { type: "decisions", target: repo });
    expect(linkedCorpus).toMatchObject({ status: "refused", code: "decisions.symlink-refused", exitCode: 1 });

    const coreLinkRepo = makeRepo("decisions-core-link-");
    writeFiles(coreLinkRepo, coreFiles(git(coreLinkRepo, "rev-parse", "HEAD")));
    commitAll(coreLinkRepo, "seed decisions");
    const outsideFile = path.join(outside, "principles.md");
    writeFileSync(outsideFile, "---\nkind: \"principles\"\n---\n\n# Escaped\n");
    rmSync(path.join(coreLinkRepo, ".agents", "decisions", "principles.md"), { force: true });
    symlinkSync(outsideFile, path.join(coreLinkRepo, ".agents", "decisions", "principles.md"));
    const linkedCoreFile = await runLint(coreLinkRepo, { type: "decisions", target: coreLinkRepo });
    expect(linkedCoreFile).toMatchObject({ status: "refused", code: "decisions.symlink-refused", exitCode: 1 });
  });

  test("refuses a repository-local symlink loop back to the repository root through an alias", async () => {
    const parent = realpathSync(mkdtempSync(path.join(os.tmpdir(), "decisions-loop-")));
    roots.push(parent);
    const repo = path.join(parent, "repo");
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# Fixture\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "init");
    writeFiles(repo, coreFiles(git(repo, "rev-parse", "HEAD")));
    commitAll(repo, "seed decisions");
    mkdirSync(path.join(repo, ".agents"), { recursive: true });
    symlinkSync(repo, path.join(repo, ".agents", "back"));
    const alias = path.join(parent, "alias");
    symlinkSync(parent, alias);
    const result = await runLint(repo, { type: "decisions", target: path.join(alias, "repo", ".agents", "back", ".agents", "decisions") });
    expect(result).toMatchObject({ status: "refused", code: "decisions.symlink-refused", exitCode: 1 });
  });

  test("refuses a self-loop symlinked decisions target with decisions.symlink-refused", async () => {
    const repo = makeRepo();
    mkdirSync(path.join(repo, ".agents"), { recursive: true });
    const link = path.join(repo, ".agents", "decisions");
    symlinkSync(link, link);
    const refused = await runLint(repo, { type: "decisions", target: link });
    expect(refused).toMatchObject({ status: "refused", code: "decisions.symlink-refused", exitCode: 1 });
  });

  test("reports unreadable decisions and precedents directories as structured rows", async () => {
    if (typeof process.getuid !== "function" || process.getuid() === 0) return;
    const repo = makeRepo();
    writeFiles(repo, coreFiles(git(repo, "rev-parse", "HEAD")));
    commitAll(repo, "seed decisions");
    const decisionsDir = path.join(repo, ".agents", "decisions");
    const precedentsDir = path.join(decisionsDir, "precedents");
    chmodSync(precedentsDir, 0o000);
    try {
      const refusedPrecedents = await runLint(repo, { type: "decisions" });
      expect(refusedPrecedents.status).toBe("refused");
      expect(codesOf(refusedPrecedents)).toContain("decisions.file-unreadable");
      if (refusedPrecedents.status === "refused") {
        expect(String(refusedPrecedents.details?.recovery ?? "")).toContain("mstar lint --type decisions");
      }
    } finally {
      chmodSync(precedentsDir, 0o755);
    }
    chmodSync(decisionsDir, 0o000);
    try {
      const refusedDecisions = await runLint(repo, { type: "decisions" });
      expect(refusedDecisions.status).toBe("refused");
      expect(codesOf(refusedDecisions)).toContain("decisions.file-unreadable");
    } finally {
      chmodSync(decisionsDir, 0o755);
    }
  });

  test("refuses a configured decisions_dir whose parent segment is a symlink", async () => {
    const parent = realpathSync(mkdtempSync(path.join(os.tmpdir(), "decisions-parent-")));
    roots.push(parent);
    const repo = path.join(parent, "repo");
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# Fixture\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "init");
    const outside = mkdtempSync(path.join(os.tmpdir(), "decisions-linked-outside-"));
    roots.push(outside);
    mkdirSync(path.join(outside, "decisions"), { recursive: true });
    symlinkSync(outside, path.join(parent, "shared"));
    writeFiles(repo, { ".mstarc": "[config]\ndecisions_dir=../shared/decisions\n" });
    const refused = await runLint(repo, { type: "decisions" });
    expect(refused).toMatchObject({ status: "refused", code: "decisions.symlink-refused", exitCode: 1 });
  });

  test("flags a superseded precedent without a replacement reference and accepts one that names it", async () => {
    const repo = makeRepo();
    writeFiles(repo, coreFiles(git(repo, "rev-parse", "HEAD")));
    const precedentPath = path.join(repo, ".agents/decisions/precedents/2026-12-31-old-rule.md");
    const supersededBody = "---\nstatus: superseded\nprinciples:\n  - P1\nsubsystems: []\nreconsider_trigger: \"Revisit when policy changes\"\nsource_type: owner-decision\n---\n\n# Old rule\n";
    writeFileSync(precedentPath, supersededBody);
    commitAll(repo, "add superseded precedent");

    const missing = await runLint(repo, { type: "decisions" });
    expect(missing.status).toBe("refused");
    expect(codesOf(missing)).toContain("decisions.precedent-superseded-without-replacement");

    writeFileSync(precedentPath, supersededBody.replace("status: superseded\n", "status: superseded\nsuperseded_by: \"2026-12-30-merge-policy.md\"\n"));
    commitAll(repo, "name replacement");
    const named = await runLint(repo, { type: "decisions" });
    expect(named.status).toBe("ok");
    expect(codesOf(named)).toEqual([]);
    const rows = payloadOf(named).results ?? [];
    const supersededRow = rows.find((row) => row.file?.endsWith("2026-12-31-old-rule.md"));
    expect(supersededRow).toBeDefined();
    expect(supersededRow?.violations).toEqual([]);
    expect(rows.some((row) => row.violations?.some((v) => v.code === "decisions.precedent-superseded-without-replacement"))).toBe(false);
  });
});
