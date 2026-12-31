import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { refreshAgentsRepoSkillsIndex } from "@mstar-harness/engine/application";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "@mstar-harness/engine/kernel";
import { CLI_ONLY_COMMANDS, isCliOnlyCommand } from "../src/cli-only.js";
import { executeCommand, getCommandDefinitions, getCommandSchemas, owningSkillFor } from "../src/index.js";
import { getSkillDraftCommandDefinitions } from "../src/families/skill-draft.js";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE, toolProfileOf } from "../src/tool-profiles.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const fixtures: string[] = [];
let tempRoot = "";
let repo = "";

const DATE = "2026-12-27";
const NAME = "release-notes-helper";

function gitIn(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-C", cwd, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-skill-draft-")));
  fixtures.push(tempRoot);
  repo = path.join(tempRoot, "repo");
  mkdirSync(repo, { recursive: true });
  gitIn(repo, "init", "-q", "-b", "main");
  gitIn(repo, "commit", "-q", "--allow-empty", "-m", "init");
  mkdirSync(path.join(repo, ".mstar"), { recursive: true });
});

afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function context(cwd: string = repo): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("skill-draft commands must not spawn a process"); },
      async startView() { throw new Error("view is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function okData<T>(envelope: CommandEnvelope): T {
  if (envelope.status !== "ok") throw new Error(`expected ok, got ${envelope.status} ${envelope.code}: ${envelope.message ?? ""}`);
  return envelope.data as T;
}

function refusalOf(envelope: CommandEnvelope): Extract<CommandEnvelope, { status: "refused" }> {
  if (envelope.status !== "refused") throw new Error(`expected refused, got ${envelope.status} ${envelope.code}`);
  return envelope;
}

function writeText(filePath: string, content: string): string {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function draftDirOf(name: string, date: string = DATE): string {
  return path.join(repo, ".mstar", "notes", date, "skill-drafts", name);
}

function generateInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const md = writeText(
    path.join(tempRoot, "inputs", "samples.md"),
    [
      "## Summarize release notes",
      "Turn merged changes into a short summary for password=hunter2pass and sk-test1234567890abcdef.",
      "Send Authorization: Bearer abcdefgh12345678 with the request.",
      "Read /Users/alice/work/app.ts for context.",
      "",
      "## Triage failed checks",
      "Read C:\\Users\\carol\\docs\\notes.md and report the failing check.",
      "",
    ].join("\n"),
  );
  const jsonl = writeText(
    path.join(tempRoot, "inputs", "samples.jsonl"),
    `${JSON.stringify({ prompt: "Use ghp_abcdefgh12345678 when calling /home/bob/project" })}\n`,
  );
  return { name: NAME, input: [md, jsonl], date: DATE, ...overrides };
}

function draftWith(headings: readonly string[], bodyLines: readonly string[] = []): string {
  return [
    "---",
    "name: handcrafted-draft",
    "description: Use when a repeated prompt workflow matches the handcrafted draft; load it only after human review.",
    "---",
    "",
    "# Handcrafted Draft",
    "",
    "Draft status: handcrafted; needs human review.",
    "",
    ...headings.flatMap((heading) => [`## ${heading}`, "", ...bodyLines, ""]),
  ].join("\n");
}

describe("skill-draft command surface", () => {
  test("publishes skill-draft generate and promote as CLI-only writes owned by mstar-skill-authoring", async () => {
    const definitions = getSkillDraftCommandDefinitions();
    expect(definitions.map((entry) => entry.id)).toEqual(["skill-draft.generate", "skill-draft.promote"]);
    const byId = new Map(definitions.map((entry) => [entry.id, entry]));
    expect(byId.get("skill-draft.generate")?.cli.path).toEqual(["skill-draft", "generate"]);
    expect(byId.get("skill-draft.generate")?.effects).toEqual(["write"]);
    expect(byId.get("skill-draft.promote")?.cli.path).toEqual(["skill-draft", "promote"]);
    expect(byId.get("skill-draft.promote")?.effects).toEqual(["write"]);
    const liveIds = new Set(getCommandDefinitions().map((entry) => entry.id));
    for (const entry of definitions) expect(liveIds.has(entry.id)).toBe(true);
    expect(getCommandSchemas(definitions).map((schema) => schema.id)).toEqual(["skill-draft.generate", "skill-draft.promote"]);

    for (const id of ["skill-draft.generate", "skill-draft.promote"]) {
      expect(toolProfileOf(id)).toBe("cli-only");
      expect(isCliOnlyCommand(id)).toBe(true);
      expect(RUNTIME_TOOL_PROFILE).not.toContain(id);
      expect(MAINTENANCE_TOOL_PROFILE).not.toContain(id);
      expect(owningSkillFor(id)).toBe("mstar-skill-authoring");
      expect(CLI_ONLY_COMMANDS[id]?.cli).toBe(`mstar ${byId.get(id)!.cli.path.join(" ")}`);
    }

    const schema = okData<{ kind: string; family: string; members: Array<{ id: string; transport?: string; profile?: string }> }>(
      await executeCommand("schema", { family: "skill-draft" }, context()),
    );
    expect(schema.kind).toBe("family");
    expect(schema.family).toBe("skill-draft");
    expect(schema.members.map((member) => member.id).sort()).toEqual(["skill-draft.generate", "skill-draft.promote"]);
    for (const member of schema.members) {
      expect(member.transport).toBe("cli");
      expect(member.profile).toBeUndefined();
    }
  });

  test("skill-draft generate refuses invalid input usage with command.invalid-input", async () => {
    const missing = await executeCommand("skill-draft.generate", { name: NAME }, context());
    expect(missing.status).toBe("usage");
    expect(missing.code).toBe("command.invalid-input");
    const md = writeText(path.join(tempRoot, "inputs", "ok.md"), "## One\nSummarize the release.\n");
    const badDate = await executeCommand("skill-draft.generate", { name: NAME, input: [md], date: "2026-13-40" }, context());
    expect(badDate.status).toBe("usage");
    expect(badDate.code).toBe("command.invalid-input");
  });

  test("skill-draft promote refuses invalid input usage with command.invalid-input", async () => {
    const missing = await executeCommand("skill-draft.promote", {}, context());
    expect(missing.status).toBe("usage");
    expect(missing.code).toBe("command.invalid-input");
  });
});

describe("skill-draft.generate", () => {
  test("writes a deterministic redacted draft from explicit markdown and jsonl inputs only", async () => {
    const input = generateInput();
    const decoyHome = path.join(tempRoot, "decoy-home");
    const sentinel = "DECOY_SENTINEL_NEVER_READ";
    writeText(path.join(decoyHome, ".omp", "transcript.jsonl"), `${JSON.stringify({ prompt: sentinel })}\n`);
    writeText(path.join(decoyHome, ".gemini", "history.json"), JSON.stringify({ prompt: sentinel }));
    const savedHome = process.env.HOME;
    process.env.HOME = decoyHome;
    try {
      const first = await executeCommand("skill-draft.generate", input, context());
      const data = okData<{
        draftPath: string;
        skillPath: string;
        name: string;
        date: string;
        sampleCount: number;
        redaction: { credentials: number; personalPaths: number };
      }>(first);
      expect(data.name).toBe(NAME);
      expect(data.date).toBe(DATE);
      expect(data.sampleCount).toBe(3);
      expect(data.redaction.credentials).toBeGreaterThanOrEqual(3);
      expect(data.redaction.personalPaths).toBeGreaterThanOrEqual(3);
      expect(data.draftPath).toBe(draftDirOf(NAME));
      expect(data.skillPath).toBe(path.join(draftDirOf(NAME), "SKILL.md"));
      expect(existsSync(data.skillPath)).toBe(true);

      const content = readFileSync(data.skillPath, "utf8");
      expect(content.startsWith("---\n")).toBe(true);
      expect(content).toContain(`name: ${NAME}`);
      expect(content).toMatch(/^description: Use when .+$/m);
      for (const heading of ["## Load Order", "## Workflow", "## Decision Rules", "## Evidence", "## References"]) {
        expect(content).toContain(heading);
      }
      expect(content).toContain("3 source samples");
      expect(content).toContain("needs human review");
      expect(content).toContain("[REDACTED_SECRET]");
      expect(content).toContain("[REDACTED_TOKEN]");
      expect(content).toContain("[REDACTED_BEARER_TOKEN]");
      expect(content).toContain("[PERSONAL_HOME]");
      for (const secret of [
        "sk-test1234567890abcdef",
        "ghp_abcdefgh12345678",
        "hunter2pass",
        "Bearer abcdefgh12345678",
        "/Users/alice",
        "/home/bob",
        "C:\\Users\\carol",
        sentinel,
      ]) {
        expect(content).not.toContain(secret);
      }

      const rerun = await executeCommand("skill-draft.generate", input, context());
      expect(rerun.status).toBe("refused");
      expect(rerun.code).toBe("skill-draft.draft-exists");

      const overwritten = await executeCommand("skill-draft.generate", { ...input, overwrite: true }, context());
      okData(overwritten);
      expect(readFileSync(data.skillPath, "utf8")).toBe(content);
    } finally {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
    }
  });

  test("refuses invalid names, unsafe inputs and malformed jsonl lines with named refusals", async () => {
    const md = writeText(path.join(tempRoot, "inputs", "ok.md"), "## One\nSummarize the release.\n");

    const badName = await executeCommand("skill-draft.generate", { name: "Bad Name", input: [md], date: DATE }, context());
    expect(badName).toMatchObject({ status: "refused", code: "skill-draft.invalid-name", exitCode: 1 });

    const directory = path.join(tempRoot, "inputs", "dir.md");
    mkdirSync(directory, { recursive: true });
    const dirRefusal = await executeCommand("skill-draft.generate", { name: NAME, input: [directory], date: DATE }, context());
    expect(dirRefusal).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const link = path.join(tempRoot, "inputs", "link.md");
    symlinkSync(md, link);
    const linkRefusal = await executeCommand("skill-draft.generate", { name: NAME, input: [link], date: DATE }, context());
    expect(linkRefusal).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const unsupported = writeText(path.join(tempRoot, "inputs", "notes.yaml"), "## One\nSummarize the release.\n");
    const extRefusal = await executeCommand("skill-draft.generate", { name: NAME, input: [unsupported], date: DATE }, context());
    expect(extRefusal).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const missing = await executeCommand("skill-draft.generate", { name: NAME, input: [path.join(tempRoot, "inputs", "absent.md")], date: DATE }, context());
    expect(missing).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const malformed = writeText(path.join(tempRoot, "inputs", "malformed.jsonl"), `${JSON.stringify({ prompt: "ok" })}\nnot-json\n`);
    const malformedRefusal = refusalOf(await executeCommand("skill-draft.generate", { name: NAME, input: [malformed], date: DATE }, context()));
    expect(malformedRefusal).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });
    expect(malformedRefusal.message).toContain("line 2");
    expect(String(malformedRefusal.details?.recovery ?? "")).toContain("mstar skill-draft generate");

    const wrongShape = writeText(path.join(tempRoot, "inputs", "shape.jsonl"), `${JSON.stringify({ other: "value" })}\n`);
    const shapeRefusal = refusalOf(await executeCommand("skill-draft.generate", { name: NAME, input: [wrongShape], date: DATE }, context()));
    expect(shapeRefusal).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });
    expect(shapeRefusal.message).toContain("line 1");
  });

  test("keeps a lint-failing draft on disk and recovers through --overwrite", async () => {
    const inputFile = writeText(path.join(tempRoot, "inputs", "lint.md"), "## Bad sample\nFollow task-42-report.md for details.\n");
    const refused = refusalOf(await executeCommand("skill-draft.generate", { name: NAME, input: [inputFile], date: DATE }, context()));
    expect(refused).toMatchObject({ status: "refused", code: "skill-draft.lint-failed", exitCode: 1 });
    const draftPath = draftDirOf(NAME);
    expect(existsSync(path.join(draftPath, "SKILL.md"))).toBe(true);
    const recovery = String(refused.details?.recovery ?? "");
    expect(recovery).toContain("mstar skill-draft promote <draft-dir>");
    expect(recovery).toContain("mstar skill-draft generate --name <slug> --input <file> --overwrite");
    expect(recovery).toMatch(/replaces draft edits/);
    const details = refused.details as { violations?: Array<{ code: string }> };
    expect(details.violations?.some((violation) => violation.code.startsWith("skill.ephemeral."))).toBe(true);

    writeText(inputFile, "## Good sample\nSummarize the merged release without concrete task artifacts.\n");
    const recovered = await executeCommand("skill-draft.generate", { name: NAME, input: [inputFile], date: DATE, overwrite: true }, context());
    okData(recovered);
    expect(readFileSync(path.join(draftPath, "SKILL.md"), "utf8")).not.toContain("task-42-report.md");
  });

  test("keeps a budget-failing draft on disk and recovers through --overwrite", async () => {
    const inputFile = writeText(path.join(tempRoot, "inputs", "long.md"), `## Long sample\n${"a".repeat(700)}\n`);
    const refused = refusalOf(await executeCommand("skill-draft.generate", { name: NAME, input: [inputFile], date: DATE }, context()));
    expect(refused).toMatchObject({ status: "refused", code: "skill-draft.budget-failed", exitCode: 1 });
    expect(existsSync(path.join(draftDirOf(NAME), "SKILL.md"))).toBe(true);
    const recovery = String(refused.details?.recovery ?? "");
    expect(recovery).toContain("mstar skill-draft promote <draft-dir>");
    expect(recovery).toContain("mstar skill-draft generate --name <slug> --input <file> --overwrite");
    expect(recovery).toMatch(/replaces draft edits/);

    writeText(inputFile, "## Short sample\nSummarize the merged release.\n");
    const recovered = await executeCommand("skill-draft.generate", { name: NAME, input: [inputFile], date: DATE, overwrite: true }, context());
    okData(recovered);
  });

  test("redacts quoted credential assignments in markdown and jsonl samples", async () => {
    const md = writeText(
      path.join(tempRoot, "inputs", "quoted.md"),
      [
        "## Quoted assignments",
        'Use password="hunter2pass" and token=\'tok-abc123\' for the task.',
        "",
      ].join("\n"),
    );
    const jsonl = writeText(
      path.join(tempRoot, "inputs", "quoted.jsonl"),
      `${JSON.stringify({ prompt: 'Config {"api_key":"abc123","secret": "xyz789"} stays hidden.' })}\n`,
    );
    const generated = okData<{ skillPath: string }>(
      await executeCommand("skill-draft.generate", { name: NAME, input: [md, jsonl], date: DATE }, context()),
    );
    const content = readFileSync(generated.skillPath, "utf8");
    for (const secret of ["hunter2pass", "tok-abc123", "abc123", "xyz789"]) {
      expect(content).not.toContain(secret);
    }
    expect(content).toContain('password="[REDACTED_SECRET]"');
    expect(content).toContain("token='[REDACTED_SECRET]'");
    expect(content).toContain('"api_key":"[REDACTED_SECRET]"');
    expect(content).toContain('"secret": "[REDACTED_SECRET]"');
  });

  test("redacts secrets and personal paths in lint-failure refusal envelopes", async () => {
    const inputFile = writeText(
      path.join(tempRoot, "inputs", "leaky.md"),
      "## Leaky sample\nUse sk-test1234567890abcdef and /Users/alice/private/notes.md then follow task-42-report.md.\n",
    );
    const refused = refusalOf(await executeCommand("skill-draft.generate", { name: NAME, input: [inputFile], date: DATE }, context()));
    expect(refused).toMatchObject({ status: "refused", code: "skill-draft.lint-failed" });
    const serialized = JSON.stringify(refused);
    for (const sensitive of ["sk-test1234567890abcdef", "/Users/alice"]) {
      expect(serialized).not.toContain(sensitive);
    }
    const draftText = readFileSync(path.join(draftDirOf(NAME), "SKILL.md"), "utf8");
    expect(draftText).not.toContain("sk-test1234567890abcdef");
    expect(draftText).not.toContain("/Users/alice");
    expect(draftText).toContain("[REDACTED_TOKEN]");
    expect(draftText).toContain("[PERSONAL_HOME]");

    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const rawDraft = path.join(tempRoot, "drafts", "raw-leak");
    writeText(
      path.join(rawDraft, "SKILL.md"),
      draftWith(headings, [
        "Follow .mstar/sdd/sk-test1234567890abcdef and /Users/alice/private/file.md for details.",
      ]).replace("name: handcrafted-draft", "name: raw-leak"),
    );
    const promoted = refusalOf(
      await executeCommand("skill-draft.promote", { draft: rawDraft, target: path.join(tempRoot, "promoted", "raw-leak") }, context()),
    );
    expect(promoted).toMatchObject({ status: "refused", code: "skill-draft.lint-failed" });
    const promotedJson = JSON.stringify(promoted);
    expect(promotedJson).not.toContain("sk-test1234567890abcdef");
    expect(promotedJson).not.toContain("/Users/alice");
  });

  test("redacts a credential before the heading excerpt is truncated to 120 characters", async () => {
    const prefix = "a".repeat(113);
    const inputFile = writeText(
      path.join(tempRoot, "inputs", "boundary.md"),
      `## ${prefix} sk-abcdef123456\nSummarize the merged release.\n`,
    );
    const generated = okData<{ skillPath: string }>(
      await executeCommand("skill-draft.generate", { name: NAME, input: [inputFile], date: DATE }, context()),
    );
    const content = readFileSync(generated.skillPath, "utf8");
    expect(content).not.toContain("sk-abcdef");
    expect(content).not.toContain("sk-abc");
    expect(content).toContain("[REDACTED_TOKEN]");
  });

  test("recovers lint- and budget-failing drafts by editing SKILL.md and promoting without regenerating", async () => {
    const lintInput = writeText(path.join(tempRoot, "inputs", "lint-recover.md"), "## Bad sample\nFollow task-42-report.md for details.\n");
    const lintRefused = refusalOf(
      await executeCommand("skill-draft.generate", { name: "lint-recover", input: [lintInput], date: DATE }, context()),
    );
    expect(lintRefused).toMatchObject({ status: "refused", code: "skill-draft.lint-failed" });
    const lintDraft = draftDirOf("lint-recover");
    const lintSkill = path.join(lintDraft, "SKILL.md");
    writeText(lintSkill, readFileSync(lintSkill, "utf8").replace("task-42-report.md", "references/verification.md"));
    const lintTarget = path.join(tempRoot, "promoted", "lint-recover");
    okData(await executeCommand("skill-draft.promote", { draft: lintDraft, target: lintTarget }, context()));
    const promotedLint = readFileSync(path.join(lintTarget, "SKILL.md"), "utf8");
    expect(promotedLint).toContain("references/verification.md");
    expect(promotedLint).not.toContain("task-42-report.md");

    const budgetInput = writeText(path.join(tempRoot, "inputs", "budget-recover.md"), `## Long sample\n${"a".repeat(700)}\n`);
    const budgetRefused = refusalOf(
      await executeCommand("skill-draft.generate", { name: "budget-recover", input: [budgetInput], date: DATE }, context()),
    );
    expect(budgetRefused).toMatchObject({ status: "refused", code: "skill-draft.budget-failed" });
    const budgetDraft = draftDirOf("budget-recover");
    const budgetSkill = path.join(budgetDraft, "SKILL.md");
    writeText(budgetSkill, readFileSync(budgetSkill, "utf8").replace("a".repeat(700), "Short sample"));
    const budgetTarget = path.join(tempRoot, "promoted", "budget-recover");
    okData(await executeCommand("skill-draft.promote", { draft: budgetDraft, target: budgetTarget }, context()));
    expect(existsSync(path.join(budgetTarget, "SKILL.md"))).toBe(true);
  });

  test("preserves markdown content before the first heading and ignores headings inside fenced code blocks", async () => {
    const md = writeText(
      path.join(tempRoot, "inputs", "fenced.md"),
      [
        "Lead instructions before any heading.",
        "",
        "## First section",
        "Body for the first section.",
        "",
        "```markdown",
        "## Not a heading",
        "example body",
        "```",
        "",
        "~~~text",
        "## Tilde heading",
        "~~~",
        "",
        "## Second section",
        "Body for the second section.",
        "",
      ].join("\n"),
    );
    const generated = okData<{ skillPath: string; sampleCount: number }>(
      await executeCommand("skill-draft.generate", { name: NAME, input: [md], date: DATE }, context()),
    );
    expect(generated.sampleCount).toBe(3);
    const content = readFileSync(generated.skillPath, "utf8");
    expect(content).toContain("Lead instructions before any heading.");
    expect(content).toContain("## Not a heading");
    expect(content).toContain("## Tilde heading");
    expect(content).toContain("Body for the first section.");
    expect(content).toContain("Body for the second section.");
    expect(content).toContain("- Sample 3 (`fenced.md`): Second section");
  });

  test("resolves notes without spawning git, including linked worktrees and .mstarc overrides", async () => {
    const decoyBin = path.join(tempRoot, "decoy-bin");
    const marker = path.join(tempRoot, "git-spawned");
    writeText(path.join(decoyBin, "git"), `#!/bin/sh\nprintf spawned > "$DECOY_GIT_MARKER"\nexit 1\n`);
    chmodSync(path.join(decoyBin, "git"), 0o755);
    const savedPath = process.env.PATH;
    const savedMarker = process.env.DECOY_GIT_MARKER;
    process.env.PATH = decoyBin;
    process.env.DECOY_GIT_MARKER = marker;
    try {
      okData(await executeCommand("skill-draft.generate", generateInput({ name: "no-spawn-demo" }), context(repo)));
      expect(existsSync(marker)).toBe(false);

      const main = path.join(tempRoot, "main-repo");
      mkdirSync(path.join(main, ".mstar"), { recursive: true });
      const linked = path.join(tempRoot, "linked-checkout");
      const gitDir = path.join(main, ".git", "worktrees", "linked-checkout");
      mkdirSync(gitDir, { recursive: true });
      writeText(path.join(linked, ".git"), `gitdir: ${gitDir}\n`);
      writeText(path.join(gitDir, "commondir"), "../..\n");
      const linkedInput = writeText(path.join(tempRoot, "inputs", "linked.md"), "## Linked sample\nSummarize the merged release.\n");
      const linkedData = okData<{ draftPath: string; skillPath: string }>(
        await executeCommand("skill-draft.generate", { name: NAME, input: [linkedInput], date: DATE }, context(linked)),
      );
      expect(linkedData.draftPath).toBe(path.join(main, ".mstar", "notes", DATE, "skill-drafts", NAME));
      expect(existsSync(linkedData.skillPath)).toBe(true);
      expect(existsSync(path.join(linked, ".mstar"))).toBe(false);

      writeText(path.join(main, ".mstarc"), "[config]\nnotes_dir = custom-notes\n");
      const overrideData = okData<{ draftPath: string }>(
        await executeCommand("skill-draft.generate", { name: "override-demo", input: [linkedInput], date: DATE }, context(linked)),
      );
      expect(overrideData.draftPath).toBe(path.join(main, "custom-notes", DATE, "skill-drafts", "override-demo"));
      expect(existsSync(marker)).toBe(false);
    } finally {
      if (savedPath === undefined) delete process.env.PATH;
      else process.env.PATH = savedPath;
      if (savedMarker === undefined) delete process.env.DECOY_GIT_MARKER;
      else process.env.DECOY_GIT_MARKER = savedMarker;
    }
  });

  test("refuses a nested repository without its own harness instead of writing into the parent project's notes", async () => {
    const nested = path.join(repo, "nested");
    mkdirSync(nested, { recursive: true });
    gitIn(nested, "init", "-q", "-b", "main");
    gitIn(nested, "commit", "-q", "--allow-empty", "-m", "init");
    const input = writeText(path.join(tempRoot, "inputs", "nested.md"), "## Nested sample\nSummarize the merged release.\n");
    const refused = refusalOf(
      await executeCommand("skill-draft.generate", { name: NAME, input: [input], date: DATE }, context(nested)),
    );
    expect(refused).toMatchObject({ status: "refused", code: "path.harness-not-found", exitCode: 1 });
    expect(existsSync(draftDirOf(NAME))).toBe(false);
    expect(existsSync(path.join(nested, ".mstar"))).toBe(false);
  });
});

describe("skill-draft.promote", () => {
  test("copies a passing draft, refuses existing targets without --force and never mutates host config", async () => {
    const generated = okData<{ draftPath: string; skillPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );
    const content = readFileSync(generated.skillPath, "utf8");

    const hostHome = path.join(tempRoot, "host-home");
    const hostConfig = writeText(path.join(hostHome, ".omp", "agent.json"), "{\"keep\":true}\n");
    const hostGemini = writeText(path.join(hostHome, ".gemini", "settings.json"), "{\"keep\":true}\n");
    const savedHome = process.env.HOME;
    process.env.HOME = hostHome;
    try {
      const target = path.join(tempRoot, "promoted", "target-skill");
      const promoted = await executeCommand("skill-draft.promote", { draft: generated.draftPath, target }, context());
      const data = okData<{ name: string; targetDir: string; files: string[] }>(promoted);
      expect(data.name).toBe(NAME);
      expect(data.targetDir).toBe(target);
      expect(data.files).toContain("SKILL.md");
      expect(readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe(content);

      const existing = refusalOf(await executeCommand("skill-draft.promote", { draft: generated.draftPath, target }, context()));
      expect(existing).toMatchObject({ status: "refused", code: "skill-draft.target-exists", exitCode: 1 });
      expect(String(existing.details?.recovery ?? "")).toContain("--force");

      okData(await executeCommand("skill-draft.promote", { draft: generated.draftPath, target, force: true }, context()));

      const defaultTarget = path.join(repo, ".agents", "skills", NAME);
      const defaulted = await executeCommand("skill-draft.promote", { draft: generated.draftPath, to: "workflow-skill" }, context());
      expect(okData<{ targetDir: string }>(defaulted).targetDir).toBe(defaultTarget);
      expect(existsSync(path.join(defaultTarget, "SKILL.md"))).toBe(true);

      expect(readFileSync(hostConfig, "utf8")).toBe("{\"keep\":true}\n");
      expect(readFileSync(hostGemini, "utf8")).toBe("{\"keep\":true}\n");
      expect(existsSync(path.join(hostHome, ".omp", "skills"))).toBe(false);
    } finally {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
    }
  });

  test("requires an explicit destination and routes --to precedent/knowledge without touching .agents/skills", async () => {
    const generated = okData<{ draftPath: string; skillPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );

    const missing = refusalOf(await executeCommand("skill-draft.promote", { draft: generated.draftPath }, context()));
    expect(missing).toMatchObject({ status: "refused", code: "skill-draft.destination-required", exitCode: 1 });
    expect(missing.message).toContain("--to precedent");
    expect(missing.message).toContain("--to knowledge");
    expect(missing.message).toContain("--to workflow-skill");
    expect(String(missing.details?.recovery ?? "")).toContain("--to workflow-skill");

    const both = await executeCommand(
      "skill-draft.promote",
      { draft: generated.draftPath, target: path.join(tempRoot, "promoted", "both"), to: "precedent" },
      context(),
    );
    expect(both).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

    const missingFields = refusalOf(
      await executeCommand("skill-draft.promote", { draft: generated.draftPath, to: "precedent" }, context()),
    );
    expect(missingFields).toMatchObject({ status: "refused", code: "skill-draft.precedent-fields-required", exitCode: 1 });
    expect(missingFields.message).toContain("--principles");
    expect(missingFields.message).toContain("--source-type");

    const today = new Date().toISOString().slice(0, 10);
    const precedent = okData<{ targetFile: string; destination: string }>(
      await executeCommand(
        "skill-draft.promote",
        {
          draft: generated.draftPath,
          to: "precedent",
          principles: "P1,P2",
          sourceType: "override",
          reconsiderTrigger: "Revisit when policy changes: owner opts in",
        },
        context(),
      ),
    );
    expect(precedent.destination).toBe("precedent");
    expect(precedent.targetFile).toBe(path.join(repo, ".agents", "decisions", "precedents", `${today}-${NAME}.md`));
    const precedentText = readFileSync(precedent.targetFile, "utf8");
    expect(precedentText).toContain("status: active");
    expect(precedentText).toContain("principles:");
    expect(precedentText).toContain("  - P1");
    expect(precedentText).toContain("  - P2");
    expect(precedentText).toContain("subsystems: []");
    expect(precedentText).toContain("reconsider_trigger: |-\n  Revisit when policy changes: owner opts in");
    expect(precedentText).toContain("source_type: override");
    expect(precedentText).not.toContain(".mstar/");
    expect(existsSync(path.join(repo, ".agents", "skills", NAME))).toBe(false);

    const knowledge = okData<{ targetFile: string; category: string }>(
      await executeCommand("skill-draft.promote", { draft: generated.draftPath, to: "knowledge" }, context()),
    );
    expect(knowledge.category).toBe("best-practices");
    expect(knowledge.targetFile).toBe(path.join(repo, ".agents", "knowledge", "best-practices", `${NAME}.md`));
    const knowledgeText = readFileSync(knowledge.targetFile, "utf8");
    expect(knowledgeText).toContain("problem_type: best_practice");
    expect(knowledgeText).toContain("category: best-practices");
    expect(existsSync(path.join(repo, ".agents", "skills", NAME))).toBe(false);

    const repeated = refusalOf(
      await executeCommand(
        "skill-draft.promote",
        { draft: generated.draftPath, to: "precedent", principles: "P1,P2", sourceType: "override" },
        context(),
      ),
    );
    expect(repeated).toMatchObject({ status: "refused", code: "skill-draft.target-exists", exitCode: 1 });

    const leakedTrigger = refusalOf(
      await executeCommand(
        "skill-draft.promote",
        {
          draft: generated.draftPath,
          to: "precedent",
          principles: "P1,P2",
          sourceType: "override",
          reconsiderTrigger: "Revisit when .mstar/workflows changes",
          force: true,
        },
        context(),
      ),
    );
    expect(leakedTrigger).toMatchObject({ status: "refused", code: "skill-draft.lint-failed", exitCode: 1 });

    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
    writeText(
      path.join(repo, ".agents/decisions/principles.md"),
      `---\nkind: "principles"\nsync_commit: "${headSha}"\ncovered_paths: []\n---\n\n# Principles\n\n## P1\n- Scope: tests.\n`,
    );
    writeText(
      path.join(repo, ".agents/decisions/goals.md"),
      `---\nkind: "goals"\nsync_commit: "${headSha}"\ncovered_paths: []\n---\n\n# Goals\n\n## Subsystem Goals & Guardrails\n\n| Subsystem | Goal | Guardrail |\n| --- | --- | --- |\n| Engine | Deterministic | Pure core |\n`,
    );
    writeText(
      path.join(repo, ".agents/decisions/autonomy.md"),
      `---\nkind: "autonomy"\nsync_commit: "${headSha}"\ncovered_paths: []\n---\n\n# Autonomy\n\n## L0\n\n## L1\n\n## Single-override revocation ledger\n`,
    );
    const triggers = [
      "It's time: don't break 'quotes'",
      'Revisit when: API "v2" at C:\\path # p95',
      "2027",
      "123",
      "true",
      "false",
      "null",
      "~",
    ];
    for (const trigger of triggers) {
      const quotedTrigger = okData<{ targetFile: string }>(
        await executeCommand(
          "skill-draft.promote",
          {
            draft: generated.draftPath,
            to: "precedent",
            principles: "P1",
            sourceType: "adr",
            reconsiderTrigger: trigger,
            force: true,
          },
          context(),
        ),
      );
      const quotedText = readFileSync(quotedTrigger.targetFile, "utf8");
      const { frontmatter } = extractFrontmatterAndBody(quotedText);
      expect(parseDocumentFrontmatter(frontmatter, "precedent.md").reconsider_trigger).toBe(trigger);
      const lintResult = await executeCommand(
        "lint",
        { type: "decisions", target: path.join(repo, ".agents", "decisions") },
        context(),
      );
      expect(lintResult.exitCode).toBe(0);
    }
  });

  test("routes --to precedent and --to knowledge into the caller linked worktree", async () => {
    writeText(path.join(repo, ".mstarc"), "[config]\ndecisions_dir=docs/decisions\nknowledge_dir=docs/knowledge\n");
    gitIn(repo, "add", "-A");
    gitIn(repo, "commit", "-q", "-m", "declare decisions_dir");
    const linked = path.join(tempRoot, "linked-wt");
    gitIn(repo, "worktree", "add", "-q", "-b", "linked-wt-branch", linked);
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context(linked)),
    );

    const precedent = okData<{ targetFile: string }>(
      await executeCommand(
        "skill-draft.promote",
        { draft: generated.draftPath, to: "precedent", principles: "P1", sourceType: "owner-decision" },
        context(linked),
      ),
    );
    expect(precedent.targetFile.startsWith(path.join(linked, "docs", "decisions", "precedents") + path.sep)).toBe(true);
    expect(existsSync(precedent.targetFile)).toBe(true);
    expect(existsSync(path.join(repo, "docs", "decisions", "precedents"))).toBe(false);

    const knowledge = okData<{ targetFile: string }>(
      await executeCommand("skill-draft.promote", { draft: generated.draftPath, to: "knowledge" }, context(linked)),
    );
    expect(knowledge.targetFile.startsWith(path.join(linked, "docs", "knowledge") + path.sep)).toBe(true);
    expect(existsSync(knowledge.targetFile)).toBe(true);
    expect(existsSync(path.join(repo, "docs", "knowledge"))).toBe(false);
  });

  test("accepts precedent subsystems/covered-paths and knowledge module/category/severity flags", async () => {
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );
    const head = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const precedent = okData<{ targetFile: string }>(
      await executeCommand(
        "skill-draft.promote",
        {
          draft: generated.draftPath,
          to: "precedent",
          principles: "P1",
          sourceType: "adr",
          subsystems: "engine, cli",
          coveredPaths: "src/a.ts, packages/engine",
        },
        context(),
      ),
    );
    const precedentFm = parseDocumentFrontmatter(extractFrontmatterAndBody(readFileSync(precedent.targetFile, "utf8")).frontmatter, "precedent.md");
    expect(precedentFm.subsystems).toEqual(["engine", "cli"]);
    expect(precedentFm.covered_paths).toEqual(["src/a.ts", "packages/engine"]);
    expect(precedentFm.sync_commit).toBe(head);

    const knowledge = okData<{ targetFile: string; category: string }>(
      await executeCommand(
        "skill-draft.promote",
        {
          draft: generated.draftPath,
          to: "knowledge",
          module: "engine",
          category: "conventions",
          severity: "medium",
        },
        context(),
      ),
    );
    expect(knowledge.category).toBe("conventions");
    expect(knowledge.targetFile).toBe(path.join(repo, ".agents", "knowledge", "conventions", `${NAME}.md`));
    const knowledgeFm = parseDocumentFrontmatter(extractFrontmatterAndBody(readFileSync(knowledge.targetFile, "utf8")).frontmatter, "knowledge.md");
    expect(knowledgeFm).toMatchObject({ module: "engine", category: "conventions", problem_type: "convention", severity: "medium" });

    const inferDraft = path.join(tempRoot, "drafts", "inferred-knowledge");
    writeText(
      path.join(inferDraft, "SKILL.md"),
      draftWith(["Load Order", "Workflow", "Decision Rules", "Evidence", "References"])
        .replace("name: handcrafted-draft", "name: inferred-knowledge")
        .replace("\n---\n\n# Handcrafted Draft", "\nmodule: docs\ncategory: conventions\nseverity: high\n---\n\n# Handcrafted Draft"),
    );
    const inferred = okData<{ targetFile: string; category: string }>(
      await executeCommand("skill-draft.promote", { draft: inferDraft, to: "knowledge" }, context()),
    );
    expect(inferred.category).toBe("conventions");
    const inferredFm = parseDocumentFrontmatter(extractFrontmatterAndBody(readFileSync(inferred.targetFile, "utf8")).frontmatter, "knowledge.md");
    expect(inferredFm).toMatchObject({ module: "docs", category: "conventions", problem_type: "convention", severity: "high" });
  });

  test("pins knowledge sync_commit and affected_paths when paths are supplied", async () => {
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );
    const head = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const viaCovered = okData<{ targetFile: string }>(
      await executeCommand(
        "skill-draft.promote",
        { draft: generated.draftPath, to: "knowledge", coveredPaths: "packages/engine/src/a.ts" },
        context(),
      ),
    );
    const coveredFm = parseDocumentFrontmatter(extractFrontmatterAndBody(readFileSync(viaCovered.targetFile, "utf8")).frontmatter, "knowledge.md");
    expect(coveredFm.sync_commit).toBe(head);
    expect(coveredFm.affected_paths).toEqual(["packages/engine/src/a.ts"]);

    const viaAffected = okData<{ targetFile: string }>(
      await executeCommand(
        "skill-draft.promote",
        { draft: generated.draftPath, to: "knowledge", affectedPaths: "src/b.ts, src/c.ts", force: true },
        context(),
      ),
    );
    const affectedFm = parseDocumentFrontmatter(extractFrontmatterAndBody(readFileSync(viaAffected.targetFile, "utf8")).frontmatter, "knowledge.md");
    expect(affectedFm.sync_commit).toBe(head);
    expect(affectedFm.affected_paths).toEqual(["src/b.ts", "src/c.ts"]);
  });

  test("rejects unsafe and unknown knowledge categories with an executable recovery", async () => {
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );
    for (const category of ["../../escape", "not-a-known-category", "build-errors"]) {
      const refused = refusalOf(
        await executeCommand("skill-draft.promote", { draft: generated.draftPath, to: "knowledge", category }, context()),
      );
      expect(refused.code).toBe("skill-draft.knowledge-path-invalid");
      const recovery = String(refused.details?.recovery ?? "");
      expect(recovery).toContain("mstar skill-draft promote");
      expect(recovery).toContain("best-practices");
      expect(recovery).toContain("conventions");
      expect(recovery).not.toContain("build-errors");
    }
    expect(existsSync(path.join(repo, "escape"))).toBe(false);
    expect(existsSync(path.join(repo, ".agents", "knowledge", "not-a-known-category"))).toBe(false);
    expect(existsSync(path.join(repo, ".agents", "knowledge", "build-errors"))).toBe(false);
  });

  test("rejects an illegal severity from draft metadata or --severity", async () => {
    const draftDir = path.join(tempRoot, "drafts", "bad-severity");
    writeText(
      path.join(draftDir, "SKILL.md"),
      draftWith(["Load Order", "Workflow", "Decision Rules", "Evidence", "References"])
        .replace("name: handcrafted-draft", "name: bad-severity")
        .replace("\n---\n\n# Handcrafted Draft", "\nseverity: warning\n---\n\n# Handcrafted Draft"),
    );
    for (const input of [
      { draft: draftDir, to: "knowledge" },
      { draft: draftDir, to: "knowledge", severity: "warning" },
    ]) {
      const refused = refusalOf(await executeCommand("skill-draft.promote", input, context()));
      expect(refused.code).toBe("skill-draft.knowledge-path-invalid");
      const recovery = String(refused.details?.recovery ?? "");
      expect(recovery).toContain("mstar skill-draft promote");
      expect(recovery).toContain("--severity");
    }
    expect(existsSync(path.join(repo, ".agents", "knowledge", "best-practices", "bad-severity.md"))).toBe(false);
  });

  test("refuses lint-failing, budget-failing, invalid and symlinked drafts before touching the target", async () => {
    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];

    const lintDraft = path.join(tempRoot, "drafts", "lint-draft");
    writeText(path.join(lintDraft, "SKILL.md"), "---\nname: lint-draft\ndescription: Use when a repeated prompt matches the lint draft; load it after human review.\n---\n\n# Lint Draft\n\nDraft status: needs human review.\n");
    const lintRefused = await executeCommand("skill-draft.promote", { draft: lintDraft }, context());
    expect(lintRefused).toMatchObject({ status: "refused", code: "skill-draft.lint-failed" });
    expect(existsSync(path.join(repo, ".agents", "skills", "lint-draft"))).toBe(false);

    const budgetDraft = path.join(tempRoot, "drafts", "budget-draft");
    writeText(
      path.join(budgetDraft, "SKILL.md"),
      draftWith(headings, ["b".repeat(700)]).replace("name: handcrafted-draft", "name: budget-draft"),
    );
    const budgetRefused = await executeCommand("skill-draft.promote", { draft: budgetDraft }, context());
    expect(budgetRefused).toMatchObject({ status: "refused", code: "skill-draft.budget-failed" });
    expect(existsSync(path.join(repo, ".agents", "skills", "budget-draft"))).toBe(false);

    const missingSkill = path.join(tempRoot, "drafts", "missing-draft");
    mkdirSync(missingSkill, { recursive: true });
    const missingRefused = await executeCommand("skill-draft.promote", { draft: missingSkill }, context());
    expect(missingRefused).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const absent = await executeCommand("skill-draft.promote", { draft: path.join(tempRoot, "drafts", "absent") }, context());
    expect(absent).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const badNameDraft = path.join(tempRoot, "drafts", "bad-name-draft");
    writeText(path.join(badNameDraft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: Bad Name"));
    const badNameRefused = await executeCommand("skill-draft.promote", { draft: badNameDraft }, context());
    expect(badNameRefused).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const symlinkedDraft = path.join(tempRoot, "drafts", "symlink-draft");
    writeText(path.join(symlinkedDraft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: symlink-draft"));
    const secret = writeText(path.join(tempRoot, "outside-secret.txt"), "do not copy\n");
    symlinkSync(secret, path.join(symlinkedDraft, "leak.txt"));
    const target = path.join(tempRoot, "promoted", "symlink-target");
    const symlinkRefused = await executeCommand("skill-draft.promote", { draft: symlinkedDraft, target }, context());
    expect(symlinkRefused).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });
    expect(existsSync(target)).toBe(false);
  });

  test("refuses symlinked, non-directory and overlapping targets without deleting the draft", async () => {
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );
    const draftPath = generated.draftPath;
    const skillPath = path.join(draftPath, "SKILL.md");
    const draftContent = readFileSync(skillPath, "utf8");

    const realTarget = path.join(tempRoot, "promoted", "real-target");
    mkdirSync(realTarget, { recursive: true });
    const linkTarget = path.join(tempRoot, "promoted", "link-target");
    symlinkSync(realTarget, linkTarget);
    const symlinkRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft: draftPath, target: linkTarget, force: true }, context()),
    );
    expect(symlinkRefused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid" });
    expect(String(symlinkRefused.details?.recovery ?? "")).toContain("--target");
    expect(String(symlinkRefused.details?.recovery ?? "")).not.toContain("--force");
    expect(existsSync(realTarget)).toBe(true);

    const fileTarget = writeText(path.join(tempRoot, "promoted", "file-target"), "not a directory\n");
    const fileRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft: draftPath, target: fileTarget, force: true }, context()),
    );
    expect(fileRefused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid" });
    expect(String(fileRefused.details?.recovery ?? "")).not.toContain("--force");
    expect(readFileSync(fileTarget, "utf8")).toBe("not a directory\n");

    const sameRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft: draftPath, target: draftPath, force: true }, context()),
    );
    expect(sameRefused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid" });
    expect(String(sameRefused.details?.recovery ?? "")).toContain("--target");
    expect(readFileSync(skillPath, "utf8")).toBe(draftContent);

    const ancestorRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft: draftPath, target: path.dirname(draftPath), force: true }, context()),
    );
    expect(ancestorRefused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid" });
    expect(existsSync(skillPath)).toBe(true);
    expect(readFileSync(skillPath, "utf8")).toBe(draftContent);
  });

  test("keeps an existing target intact when a draft file cannot be read before --force removal", async () => {
    if (typeof process.getuid !== "function" || process.getuid() === 0) return;
    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const draft = path.join(tempRoot, "drafts", "unreadable-draft");
    writeText(path.join(draft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: unreadable-draft"));
    const nested = writeText(path.join(draft, "nested", "note.md"), "nested\n");
    const target = path.join(tempRoot, "promoted", "unreadable-target");
    const first = okData<{ files: string[] }>(await executeCommand("skill-draft.promote", { draft, target }, context()));
    expect(first.files).toContain("nested/note.md");
    writeText(path.join(target, "keep.txt"), "previous target content\n");
    chmodSync(nested, 0o000);
    try {
      const refused = refusalOf(await executeCommand("skill-draft.promote", { draft, target, force: true }, context()));
      expect(refused).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });
      expect(readFileSync(path.join(target, "keep.txt"), "utf8")).toBe("previous target content\n");
      expect(existsSync(path.join(target, "SKILL.md"))).toBe(true);
    } finally {
      chmodSync(nested, 0o644);
    }
  });

  test("round-trips numeric and boolean-like slugs through generate and promote", async () => {
    for (const name of ["123", "true"]) {
      const input = writeText(path.join(tempRoot, "inputs", `slug-${name}.md`), "## Slug sample\nSummarize the merged release.\n");
      const generated = okData<{ draftPath: string; skillPath: string }>(
        await executeCommand("skill-draft.generate", { name, input: [input], date: DATE }, context()),
      );
      expect(readFileSync(generated.skillPath, "utf8")).toContain(`name: "${name}"`);
      const target = path.join(tempRoot, "promoted", name);
      const promoted = okData<{ name: string }>(
        await executeCommand("skill-draft.promote", { draft: generated.draftPath, target }, context()),
      );
      expect(promoted.name).toBe(name);
      expect(readFileSync(path.join(target, "SKILL.md"), "utf8")).toContain(`name: "${name}"`);
    }
  });

  test("preserves executable permissions when copying a draft script", async () => {
    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const draft = path.join(tempRoot, "drafts", "exec-draft");
    writeText(path.join(draft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: exec-draft"));
    const script = writeText(path.join(draft, "scripts", "run.sh"), "#!/bin/sh\necho ok\n");
    chmodSync(script, 0o755);
    const target = path.join(tempRoot, "promoted", "exec-target");
    okData(await executeCommand("skill-draft.promote", { draft, target }, context()));
    expect(statSync(path.join(target, "scripts", "run.sh")).mode & 0o777).toBe(0o755);
  });

  test("promotes with a readable skill directory mode and keeps it on --force replacement", async () => {
    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const draft = path.join(tempRoot, "drafts", "mode-draft");
    writeText(path.join(draft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: mode-draft"));
    const target = path.join(tempRoot, "promoted", "mode-target");
    okData(await executeCommand("skill-draft.promote", { draft, target }, context()));
    expect(statSync(target).mode & 0o777).toBe(0o755);
    chmodSync(target, 0o750);
    okData(await executeCommand("skill-draft.promote", { draft, target, force: true }, context()));
    expect(statSync(target).mode & 0o777).toBe(0o750);
    chmodSync(target, 0o700);
    okData(await executeCommand("skill-draft.promote", { draft, target, force: true }, context()));
    expect(statSync(target).mode & 0o777).toBe(0o700);
  });

  test("keeps an existing target intact when a destination replacement cannot be staged", async () => {
    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const draft = path.join(tempRoot, "drafts", "atomic-draft");
    writeText(path.join(draft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: atomic-draft"));
    const parent = path.join(tempRoot, "promoted");
    const target = path.join(parent, "t".repeat(250));
    writeText(path.join(target, "SKILL.md"), "previous SKILL.md content\n");
    writeText(path.join(target, "keep.txt"), "previous target content\n");
    const refused = refusalOf(
      await executeCommand("skill-draft.promote", { draft, target, force: true }, context()),
    );
    expect(refused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid" });
    expect(readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe("previous SKILL.md content\n");
    expect(readFileSync(path.join(target, "keep.txt"), "utf8")).toBe("previous target content\n");
    expect(readdirSync(parent)).toEqual(["t".repeat(250)]);
  });

  test("refuses a target inside the draft directory and keeps repeated promotions stable", async () => {
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );
    const draftPath = generated.draftPath;
    const nested = writeText(path.join(draftPath, "references", "notes.md"), "draft reference\n");
    const skillContent = readFileSync(path.join(draftPath, "SKILL.md"), "utf8");
    const insideRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft: draftPath, target: path.join(draftPath, "out"), force: true }, context()),
    );
    expect(insideRefused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid" });
    expect(existsSync(path.join(draftPath, "out"))).toBe(false);
    expect(readFileSync(path.join(draftPath, "SKILL.md"), "utf8")).toBe(skillContent);
    expect(readFileSync(nested, "utf8")).toBe("draft reference\n");

    const parent = path.join(tempRoot, "promoted");
    const target = path.join(parent, "stable-target");
    const first = okData<{ files: string[] }>(await executeCommand("skill-draft.promote", { draft: draftPath, target }, context()));
    const second = okData<{ files: string[] }>(
      await executeCommand("skill-draft.promote", { draft: draftPath, target, force: true }, context()),
    );
    expect(second.files).toEqual(first.files);
    expect([...second.files].sort()).toEqual(["SKILL.md", "references/notes.md"]);
    expect(readdirSync(target).sort()).toEqual(["SKILL.md", "references"]);
    expect(readdirSync(parent)).toEqual(["stable-target"]);
    expect(readFileSync(path.join(draftPath, "SKILL.md"), "utf8")).toBe(skillContent);
  });

  test("refuses symlinked .agents/skills and .agents parents for workflow-skill and accepts an aliased outer parent", async () => {
    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const draft = path.join(tempRoot, "drafts", "symlink-parent-draft");
    writeText(path.join(draft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: symlink-parent-draft"));

    const outsideSkills = path.join(tempRoot, "outside-skills");
    mkdirSync(outsideSkills, { recursive: true });
    mkdirSync(path.join(repo, ".agents"), { recursive: true });
    symlinkSync(outsideSkills, path.join(repo, ".agents", "skills"));
    const skillsLinkRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft, to: "workflow-skill" }, context()),
    );
    expect(skillsLinkRefused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid", exitCode: 1 });
    expect(readdirSync(outsideSkills)).toEqual([]);

    rmSync(path.join(repo, ".agents", "skills"), { force: true });
    const outsideAgents = path.join(tempRoot, "outside-agents");
    mkdirSync(outsideAgents, { recursive: true });
    rmSync(path.join(repo, ".agents"), { recursive: true, force: true });
    symlinkSync(outsideAgents, path.join(repo, ".agents"));
    const agentsLinkRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft, to: "workflow-skill" }, context()),
    );
    expect(agentsLinkRefused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid", exitCode: 1 });
    expect(readdirSync(outsideAgents)).toEqual([]);

    rmSync(path.join(repo, ".agents"), { force: true });
    mkdirSync(path.join(repo, ".agents", "skills"), { recursive: true });
    const aliasRoot = path.join(tempRoot, "alias-root");
    symlinkSync(tempRoot, aliasRoot);
    const aliasedTarget = path.join(aliasRoot, "repo", ".agents", "skills", "symlink-parent-draft");
    const promoted = okData<{ targetDir: string }>(
      await executeCommand("skill-draft.promote", { draft, target: aliasedTarget }, context()),
    );
    expect(promoted.targetDir).toBe(aliasedTarget);
    expect(existsSync(path.join(repo, ".agents", "skills", "symlink-parent-draft", "SKILL.md"))).toBe(true);
  });

  test("refuses a repository-local symlink that loops back to the repository root through an alias", async () => {
    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const draft = path.join(tempRoot, "drafts", "loop-draft");
    writeText(path.join(draft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: loop-draft"));
    mkdirSync(path.join(repo, ".agents"), { recursive: true });
    symlinkSync(repo, path.join(repo, ".agents", "back"));
    const aliasRoot = path.join(tempRoot, "alias-loop");
    symlinkSync(tempRoot, aliasRoot);
    const target = path.join(aliasRoot, "repo", ".agents", "back", ".agents", "skills", "loop-draft");
    const refused = refusalOf(await executeCommand("skill-draft.promote", { draft, target }, context()));
    expect(refused).toMatchObject({ status: "refused", code: "skill-draft.target-invalid" });
    expect(existsSync(path.join(repo, ".agents", "skills", "loop-draft"))).toBe(false);
  });
});

describe("skill-draft gate refusals", () => {
  test("skill-draft generate refuses existing draft overwrite without --overwrite, non-regular inputs and invalid usage", async () => {
    const badUsage = await executeCommand("skill-draft.generate", { name: NAME }, context());
    expect(badUsage).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const input = generateInput();
    const first = okData<{ draftPath: string; skillPath: string }>(await executeCommand("skill-draft.generate", input, context()));
    const before = readFileSync(first.skillPath, "utf8");
    const existing = refusalOf(await executeCommand("skill-draft.generate", input, context()));
    expect(existing).toMatchObject({ status: "refused", code: "skill-draft.draft-exists" });
    expect(readFileSync(first.skillPath, "utf8")).toBe(before);

    const directory = path.join(tempRoot, "inputs", "gate-dir.md");
    mkdirSync(directory, { recursive: true });
    const dirRefused = refusalOf(await executeCommand("skill-draft.generate", { name: "gate-dir", input: [directory], date: DATE }, context()));
    expect(dirRefused).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });

    const linkSource = writeText(path.join(tempRoot, "inputs", "gate-source.md"), "## Gate source\nSummarize the release.\n");
    const link = path.join(tempRoot, "inputs", "gate-link.md");
    symlinkSync(linkSource, link);
    const linkRefused = refusalOf(await executeCommand("skill-draft.generate", { name: "gate-link", input: [link], date: DATE }, context()));
    expect(linkRefused).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });
  });

  test("skill-draft promote refuses existing targets without --force, lint-failing drafts and symlink entries with invalid usage", async () => {
    const badUsage = await executeCommand("skill-draft.promote", {}, context());
    expect(badUsage).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ overwrite: true }), context()),
    );
    const target = path.join(tempRoot, "promoted", "gate-target");
    okData(await executeCommand("skill-draft.promote", { draft: generated.draftPath, target }, context()));
    const existing = refusalOf(await executeCommand("skill-draft.promote", { draft: generated.draftPath, target }, context()));
    expect(existing).toMatchObject({ status: "refused", code: "skill-draft.target-exists" });
    okData(await executeCommand("skill-draft.promote", { draft: generated.draftPath, target, force: true }, context()));

    const headings = ["Load Order", "Workflow", "Decision Rules", "Evidence", "References"];
    const lintDraft = path.join(tempRoot, "drafts", "gate-lint");
    writeText(
      path.join(lintDraft, "SKILL.md"),
      "---\nname: gate-lint\ndescription: Use when a repeated prompt matches the gate lint draft; load it after human review.\n---\n\n# Gate Lint\n\nDraft status: needs human review.\n",
    );
    const lintTarget = path.join(tempRoot, "promoted", "gate-lint-target");
    const lintRefused = refusalOf(await executeCommand("skill-draft.promote", { draft: lintDraft, target: lintTarget }, context()));
    expect(lintRefused).toMatchObject({ status: "refused", code: "skill-draft.lint-failed" });
    expect(existsSync(lintTarget)).toBe(false);

    const symlinkDraft = path.join(tempRoot, "drafts", "gate-symlink");
    writeText(path.join(symlinkDraft, "SKILL.md"), draftWith(headings).replace("name: handcrafted-draft", "name: gate-symlink"));
    symlinkSync(path.join(tempRoot, "inputs", "samples.md"), path.join(symlinkDraft, "leak.md"));
    const symlinkTarget = path.join(tempRoot, "promoted", "gate-symlink-target");
    const symlinkRefused = refusalOf(
      await executeCommand("skill-draft.promote", { draft: symlinkDraft, target: symlinkTarget }, context()),
    );
    expect(symlinkRefused).toMatchObject({ status: "refused", code: "skill-draft.draft-invalid" });
    expect(existsSync(symlinkTarget)).toBe(false);
  });

  test("rejects conflicting or incomplete input mode combinations", async () => {
    const md = writeText(path.join(tempRoot, "inputs", "mode.md"), "## Mode sample\nCheck mode handling.\n");
    const conflict = await executeCommand("skill-draft.generate", { name: "mode-conflict", input: [md], fromDrift: md, date: DATE }, context());
    expect(conflict).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const orphanKey = await executeCommand("skill-draft.generate", { name: "orphan-key", input: [md], key: "workflow.x", date: DATE }, context());
    expect(orphanKey).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
  });

  test("generates drafts from --from-drift and --from-knowledge with metadata and paired falsifiers", async () => {
    const driftPath = writeText(path.join(tempRoot, "inputs", "drift.json"), JSON.stringify({
      status: "ok",
      data: {
        candidates: [
          {
            rootCauseKey: "workflow.review.judgment",
            count: 3,
            distinctSources: 2,
            sources: ["101", "102"],
            carrier: "skill",
            targetSketch: "docs/guide.md:12: draft a repo skill",
          },
          {
            rootCauseKey: "lint.comment.drift",
            count: 2,
            distinctSources: 2,
            sources: ["103", "104"],
            carrier: "lint",
            targetSketch: "packages/a.ts:1: add a lint rule",
          },
        ],
      },
    }));
    const ambiguous = refusalOf(await executeCommand("skill-draft.generate", { name: "ambig-drift", fromDrift: driftPath, date: DATE }, context()));
    expect(ambiguous.code).toBe("skill-draft.draft-invalid");
    expect(ambiguous.message).toContain("--key");

    const fromDrift = okData<{ skillPath: string; kind: string; syncCommit?: string }>(
      await executeCommand("skill-draft.generate", { name: "review-judgment", fromDrift: driftPath, key: "workflow.review.judgment", date: DATE }, context()),
    );
    expect(fromDrift.kind).toBe("promoted-bug");
    expect(fromDrift.syncCommit).toMatch(/^[0-9a-f]{40}$/i);
    const driftText = readFileSync(fromDrift.skillPath, "utf8");
    expect(driftText).toContain("kind: promoted-bug");
    expect(driftText).toContain("sync_commit:");
    expect(driftText).toContain("covered_paths:");
    expect(driftText).toContain("source_refs:");
    expect(driftText).toContain("Paired falsifier (without skill):");
    expect(driftText).toContain("Paired falsifier (with skill):");

    const knowledgeDir = path.join(repo, ".agents", "knowledge");
    const doc = writeText(path.join(knowledgeDir, "ops", "safe-retries.md"), [
      "---",
      "title: Safe Retries",
      "affected_paths:",
      "  - packages/ops/**",
      "---",
      "",
      "# Safe Retries",
      "",
      "## Pattern",
      "Retry idempotent operations only.",
      "",
    ].join("\n"));
    const outsideDoc = writeText(path.join(tempRoot, "outside.md"), "# Outside\nDo not allow.\n");
    const outsideRefused = refusalOf(
      await executeCommand("skill-draft.generate", { name: "outside-k", fromKnowledge: outsideDoc, date: DATE }, context()),
    );
    expect(outsideRefused.code).toBe("skill-draft.knowledge-path-invalid");

    const fromKnowledge = okData<{ skillPath: string; kind: string }>(
      await executeCommand("skill-draft.generate", { name: "safe-retries", fromKnowledge: doc, date: DATE }, context()),
    );
    expect(fromKnowledge.kind).toBe("promoted-knowledge");
    const knowledgeText = readFileSync(fromKnowledge.skillPath, "utf8");
    expect(knowledgeText).toContain("kind: promoted-knowledge");
    expect(knowledgeText).toContain("knowledge:ops/safe-retries.md");
    expect(knowledgeText).toContain("packages/ops/**");
  });

  test("generates drafts from --from-issue using read-only collaboration.db lookup", async () => {
    const { spyOn } = await import("bun:test");
    const { ensureCollaborationAuthority } = await import("@mstar-harness/engine/application");
    const harness = path.join(repo, ".mstar");
    const savedHome = process.env.HOME;
    const isoHome = path.join(tempRoot, "issue-home");
    mkdirSync(isoHome, { mode: 0o700 });
    const homeSpy = spyOn(os, "homedir").mockImplementation(() => isoHome);
    process.env.HOME = isoHome;
    try {
      const repoId = `sd-issue-${path.basename(tempRoot).toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}`;
      writeText(path.join(repo, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId}\n`);
      await ensureCollaborationAuthority({ harnessDir: harness });
      const added = await executeCommand("issue.add", {
        harness,
        actor: "pm",
        operationId: "sd-issue-1",
        payload: {
          title: "Avoid duplicate listeners",
          kind: "bug",
          severity: "high",
          impact: "memory leak",
          acceptance: "clean teardown",
          sourceIdentity: "qc/run-1",
          rootCauseKey: "workflow.listener.cleanup",
          acceptanceKey: "acc-1",
          occurrenceKey: "occ-1",
          sourceKind: "qc",
          location: "packages/app/src/bus.ts:44",
          observedBehavior: "listener leaks on restart",
          evidence: ["ev-1"],
          discoveredAt: "2026-12-27T10:00:00Z",
        },
      }, context());
      const issueId = okData<{ issueId: string }>(added).issueId;
      const missing = refusalOf(await executeCommand("skill-draft.generate", { name: "missing-iss", fromIssue: "I-999999", date: DATE }, context()));
      expect(missing.code).toBe("skill-draft.issue-not-found");

      const generated = okData<{ skillPath: string; kind: string }>(
        await executeCommand("skill-draft.generate", { name: "listener-cleanup", fromIssue: issueId, date: DATE }, context()),
      );
      expect(generated.kind).toBe("promoted-bug");
      const content = readFileSync(generated.skillPath, "utf8");
      expect(content).toContain(`issue:${issueId}`);
      expect(content).toContain("packages/app/src/bus.ts");
      expect(content).toContain("Avoid duplicate listeners");
    } finally {
      homeSpy.mockRestore();
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
    }
  });

  test("promote refreshes existing AGENTS.md repo-skills marker block only and never touches CLAUDE.md", async () => {
    const beforeBlock = "# Project Policy\n\nKeep this header untouched.\n\n";
    const afterBlock = "\n\n## Footer\n\nKeep this footer untouched.\n";
    const agentsPath = writeText(
      path.join(repo, "AGENTS.md"),
      `${beforeBlock}<!-- mstar:repo-skills:start -->\nold content\n<!-- mstar:repo-skills:end -->${afterBlock}`,
    );
    const claudePath = writeText(path.join(repo, "CLAUDE.md"), "# Untouched CLAUDE.md\n");
    const generated = okData<{ draftPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ name: "repo-local-helper", overwrite: true }), context()),
    );
    const promoted = okData<{ agentsIndex: { updated: boolean; skills?: string[] } }>(
      await executeCommand("skill-draft.promote", { draft: generated.draftPath, to: "workflow-skill" }, context()),
    );
    expect(promoted.agentsIndex).toMatchObject({ updated: true, skills: ["repo-local-helper"] });
    const updatedAgents = readFileSync(agentsPath, "utf8");
    expect(updatedAgents.startsWith(beforeBlock)).toBe(true);
    expect(updatedAgents.endsWith(afterBlock)).toBe(true);
    expect(updatedAgents).toContain("repo-local-helper");
    expect(updatedAgents).not.toContain("mstar-harness-core");
    expect(updatedAgents).not.toContain("morning-star-harness");
    expect(readFileSync(claudePath, "utf8")).toBe("# Untouched CLAUDE.md\n");

    const decisionsPath = path.join(generated.draftPath, "owner-decisions.md");
    writeText(decisionsPath, "# Owner Decisions\n\nkeep-me\n");
    const regen = okData<{ skillPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ name: "repo-local-helper", overwrite: true }), context()),
    );
    expect(readFileSync(decisionsPath, "utf8")).toBe("# Owner Decisions\n\nkeep-me\n");
    expect(readFileSync(regen.skillPath, "utf8")).toContain("revision: r2");
    const regen2 = okData<{ skillPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ name: "repo-local-helper", overwrite: true }), context()),
    );
    expect(readFileSync(regen2.skillPath, "utf8")).toContain("revision: r3");

    writeText(regen2.skillPath, "---\nname: [broken\n---\n");
    writeText(decisionsPath, '# Owner Decisions\n\n```yaml\ntarget_revision: "r5"\n```\n');
    const regen3 = okData<{ skillPath: string }>(
      await executeCommand("skill-draft.generate", generateInput({ name: "repo-local-helper", overwrite: true }), context()),
    );
    expect(readFileSync(regen3.skillPath, "utf8")).toContain("revision: r6");

    const altDraft = path.join(tempRoot, "drafts", "alt-dir-name");
    writeText(
      path.join(altDraft, "SKILL.md"),
      draftWith(["Load Order", "Workflow", "Decision Rules", "Evidence", "References"]).replace("name: handcrafted-draft", "name: renamed-skill"),
    );
    const altTarget = path.join(repo, ".agents", "skills", "custom-dir");
    okData(await executeCommand("skill-draft.promote", { draft: altDraft, target: altTarget }, context()));
    expect(refreshAgentsRepoSkillsIndex(repo)).toMatchObject({ updated: true, skills: ["custom-dir", "repo-local-helper"] });
    const withAlt = readFileSync(agentsPath, "utf8");
    expect(withAlt).toContain("[`renamed-skill`](.agents/skills/custom-dir/SKILL.md)");
    expect(withAlt).not.toContain("(.agents/skills/renamed-skill/SKILL.md)");

    if (typeof process.getuid === "function" && process.getuid() !== 0) {
      const roDraft = path.join(tempRoot, "drafts", "ro-agents-skill");
      writeText(
        path.join(roDraft, "SKILL.md"),
        draftWith(["Load Order", "Workflow", "Decision Rules", "Evidence", "References"]).replace("name: handcrafted-draft", "name: ro-agents-skill"),
      );
      chmodSync(agentsPath, 0o444);
      try {
        const roPromoted = okData<{ targetDir: string; agentsIndex: { updated: boolean; reason?: string } }>(
          await executeCommand("skill-draft.promote", { draft: roDraft, to: "workflow-skill" }, context()),
        );
        expect(existsSync(path.join(roPromoted.targetDir, "SKILL.md"))).toBe(true);
        expect(roPromoted.agentsIndex).toMatchObject({ updated: false, reason: "write-failed" });
      } finally {
        chmodSync(agentsPath, 0o644);
      }
    }
  });
});
