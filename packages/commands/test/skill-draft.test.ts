import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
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

    expect(RUNTIME_TOOL_PROFILE).toHaveLength(23);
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
    expect(String(refused.details?.recovery ?? "")).toContain("--overwrite");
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
    expect(String(refused.details?.recovery ?? "")).toContain("--overwrite");

    writeText(inputFile, "## Short sample\nSummarize the merged release.\n");
    const recovered = await executeCommand("skill-draft.generate", { name: NAME, input: [inputFile], date: DATE, overwrite: true }, context());
    okData(recovered);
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
      const defaulted = await executeCommand("skill-draft.promote", { draft: generated.draftPath }, context());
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
});
