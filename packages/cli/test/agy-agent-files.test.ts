import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractFrontmatterAndBody, isReadOnlyAssignmentRole, parseDocumentFrontmatter } from "@mstar-harness/engine/kernel";
import { validateAgyAgentFile } from "@mstar-harness/commands/lazy";
import { retireAgyProductAgent } from "../src/adapters/agy-agent-files";

const adapterUrl = new URL("../src/adapters/agy.ts", import.meta.url).href;
const commandsLazyUrl = import.meta.resolve("@mstar-harness/commands/lazy");
const repoRoot = path.resolve(new URL("../../..", import.meta.url).pathname);
const repoAgents = path.join(repoRoot, "agents");
const repoAgyAgents = path.join(repoRoot, "agy", "agents");
const repoCommands = path.join(repoRoot, "commands");
const roleFiles = fs.readdirSync(repoAgents).filter((name) => name.endsWith(".md")).sort();
const commandNames = fs.readdirSync(repoCommands).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -".md".length));

const productFrontmatter = `---
name: product-manager
description: "Product Manager - requirements analysis, product planning, market/user research, and product-facing documentation."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

`;
const legacyProductShells: Array<{ label: string; text: string }> = [
  { label: "one-line drt binding", text: `${productFrontmatter}Use the drt skill and act as product-manager.\n` },
  {
    label: "host-quirks routing shell",
    text: `${productFrontmatter}You are the Morning Star \`product-manager\` role.
This Antigravity custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect \`agy\` and read \`references/host-quirks.md\` (§ \`agy\`).
3. Load \`mstar-roles\` and read \`references/product-manager.md\`.
4. Follow the Assignment's \`delegation\`, \`working_branch\`, and read-only/writable boundaries strictly.

Execute the assigned product work in this session and return Completion Report v2.
Do not spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
`,
  },
];

type Fixture = { root: string; source: string };
type Scope = "global" | "project";

function withTempDir(prefix: string, fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function withFixture(fn: (f: Fixture) => void): void {
  withTempDir("agy-agent-test-", (root) => {
    const source = path.join(root, ".mstar", "harness");
    fs.mkdirSync(source, { recursive: true });
    const initialized = Bun.spawnSync(["git", "-C", source, "init", "--quiet"], { stdout: "pipe", stderr: "pipe" });
    if (initialized.exitCode !== 0) throw new Error(`Could not initialize fake harness checkout: ${initialized.stderr.toString()}`);
    const committed = Bun.spawnSync(["git", "-C", source, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "--quiet", "--allow-empty", "-m", "seed"], { stdout: "pipe", stderr: "pipe" });
    if (committed.exitCode !== 0) throw new Error(`Could not seed fake harness HEAD: ${committed.stderr.toString()}`);

    fs.mkdirSync(path.join(source, ".antigravity-plugin"), { recursive: true });
    fs.writeFileSync(path.join(source, ".antigravity-plugin", "plugin.json"), JSON.stringify({ version: "0.0.0-synthetic" }));
    fs.cpSync(repoAgyAgents, path.join(source, "agy", "agents"), { recursive: true });
    fs.mkdirSync(path.join(source, "commands"), { recursive: true });
    for (const name of commandNames) fs.writeFileSync(path.join(source, "commands", `${name}.md`), "command");

    const pluginRoot = path.join(root, ".gemini", "config", "plugins", "morning-star-harness");
    fs.mkdirSync(path.join(pluginRoot, "skills"), { recursive: true });
    fs.mkdirSync(path.join(pluginRoot, "agents"), { recursive: true });
    fs.writeFileSync(path.join(pluginRoot, "mcp_config.json"), "{}");

    fs.mkdirSync(path.join(root, "bin"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "bin", "agy"),
      `#!/bin/sh\nif [ "$1" = "--version" ]; then\n  echo "agy 1.0.0"\nelif [ "$1" = "plugin" ] && [ "$2" = "list" ]; then\n  printf '%s\\n' '[{"name":"morning-star-harness","enabled":true,"version":"0.0.0-synthetic","path":"${pluginRoot}"}]'\nfi\nexit 0\n`,
      { mode: 0o755 },
    );
    fs.mkdirSync(path.join(root, "project"), { recursive: true });
    fn({ root, source });
  });
}

const destFor = (f: Fixture, scope: Scope) =>
  scope === "global" ? path.join(f.root, ".gemini", "config", "agents") : path.join(f.root, "project", ".agents", "agents");

function runAdapter(root: string, scope: Scope, doctor = false, dryRun = false) {
  const targetExpr = scope === "global"
    ? 'path.join(process.env.MSTAR_TEST_ROOT, ".gemini/config/agents")'
    : 'path.join(process.env.MSTAR_CLI_PROJECT_ROOT, ".agents/agents")';
  const script = doctor
    ? `import os from "node:os"; import path from "node:path";
os.homedir = () => process.env.MSTAR_TEST_ROOT;
const validators = await import(${JSON.stringify(commandsLazyUrl)});
try {
  const source = path.join(process.env.MSTAR_TEST_ROOT, ".mstar/harness/agy/agents");
  const target = ${targetExpr};
  const errors = [
    ...validators.validateAgyAgentFiles(source, target, ${JSON.stringify(scope)}),
    ...validators.validateRetiredAgyQaAgent(path.join(target, "qa-engineer.md"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredAgyProductAgent(path.join(target, "product-manager.md"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredAgyQc3Agent(path.join(target, "qc-specialist-3.md"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredAgyQcAgent(path.join(target, "qc-specialist.md"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredAgyQcAgent(path.join(target, "qc-specialist-2.md"), ${JSON.stringify(scope)}),
  ];
  console.log(JSON.stringify({ errors }));
} catch (error) { console.log(JSON.stringify({ failure: error instanceof Error ? error.message : String(error) })); }`
    : `import os from "node:os"; os.homedir = () => process.env.MSTAR_TEST_ROOT;
const { agyAdapter } = await import(${JSON.stringify(adapterUrl)});
try { console.log(JSON.stringify(await agyAdapter.runInstallInit(${JSON.stringify(scope)}, ${dryRun}))); }
catch (error) { console.log(JSON.stringify({ failure: error instanceof Error ? error.message : String(error) })); }`;
  const result = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: root,
    env: { ...process.env, MSTAR_TEST_ROOT: root, MSTAR_CLI_PROJECT_ROOT: path.join(root, "project"), PATH: `${path.join(root, "bin")}:${process.env.PATH}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout.toString()) as { location?: string; notes?: string[]; errors?: string[]; failure?: string };
}

function assertRetiresShell(f: Fixture, scope: Scope, fileName: string, content: string, label: string, opts: { checkBackup?: boolean; clearedAbsentMatch?: string } = {}): void {
  const dest = destFor(f, scope);
  fs.mkdirSync(dest, { recursive: true });
  const target = path.join(dest, fileName);
  fs.writeFileSync(target, content);
  expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain(`Retired managed ${label} agent is still selectable`);
  expect(runAdapter(f.root, scope, false, true).notes?.join(" ")).toContain(`Would retire managed ${label} agent`);
  expect(fs.existsSync(target)).toBe(true);
  const applied = runAdapter(f.root, scope);
  expect(applied.failure).toBeUndefined();
  expect(applied.notes?.join(" ")).toContain(`Retired managed ${label} agent`);
  expect(fs.existsSync(target)).toBe(false);
  if (opts.checkBackup) {
    const backup = fs.readdirSync(dest).find((name) => name.startsWith(`${fileName}.`) && name.endsWith(".bak"));
    expect(backup).toBeDefined();
    expect(fs.readFileSync(path.join(dest, backup!), "utf8")).toContain(`name: ${fileName.slice(0, -3)}`);
  }
  expect(runAdapter(f.root, scope).failure).toBeUndefined();
  if (opts.clearedAbsentMatch) expect(runAdapter(f.root, scope, true).errors?.join(" ")).not.toContain(opts.clearedAbsentMatch);
  else expect(runAdapter(f.root, scope, true).errors).toEqual([]);
}

describe("agy/agents shell corpus", () => {
  test("every role in agents/*.md has a matching agy/agents/<role>.md with safe explicit tools frontmatter", () => {
    expect(roleFiles.length).toBeGreaterThan(0);
    expect(fs.readdirSync(repoAgyAgents).filter((name) => name.endsWith(".md")).sort()).toEqual(roleFiles);
    for (const fileName of roleFiles) {
      const roleName = fileName.slice(0, -".md".length);
      const { frontmatter, fenced, body } = extractFrontmatterAndBody(fs.readFileSync(path.join(repoAgyAgents, fileName), "utf8"));
      expect(fenced).toBe(true);
      const parsed = parseDocumentFrontmatter(frontmatter, fileName);
      expect(parsed).toMatchObject({ name: roleName, subagent: true, mainAgent: false, model: "inherit" });
      const readOnlySeat = isReadOnlyAssignmentRole(roleName) || roleName === "code-reviewer";
      expect(parsed.tools).toEqual(readOnlySeat ? ["read_file"] : ["read_file", "write_file", "edit_file", "run_command"]);
      expect(parsed.inheritMcp).toBeUndefined();
      expect(parsed.commandExecutionPolicy).toBeUndefined();
      expect(Array.isArray(parsed.tools) && parsed.tools.includes("send_message")).toBe(false);
      expect(Array.isArray(parsed.tools) && parsed.tools.includes("manage_task")).toBe(false);
      expect(body.trim()).toBe(`Use the drt skill and act as ${roleName}.`);
    }
  });
});

describe("agy regular agent installation and doctor", () => {
  for (const scope of ["global", "project"] as const) {
    test(`${scope}: fresh install is regular + O_NOFOLLOW readable, idempotent, and refreshes stale files with backup`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const dest = destFor(f, scope);
        expect(runAdapter(f.root, scope).failure).toBeUndefined();
        for (const fileName of roleFiles) {
          const target = path.join(dest, fileName);
          expect(fs.lstatSync(target).isSymbolicLink()).toBe(false);
          const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
          try {
            expect(fs.readFileSync(fd).length).toBeGreaterThan(0);
          } finally {
            fs.closeSync(fd);
          }
        }
        const second = runAdapter(f.root, scope);
        expect(second.failure).toBeUndefined();
        expect(second.notes?.some((note) => note.includes("Agent file already current"))).toBe(true);
        expect(runAdapter(f.root, scope, true).errors).toEqual([]);

        const sample = roleFiles[0]!;
        const target = path.join(dest, sample);
        fs.writeFileSync(target, "user customization");
        expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain(`Run: mstar-harness init --target agy --scope ${scope}`);
        expect(runAdapter(f.root, scope, false, true).notes?.join(" ")).toContain("Would back up differing agent file");
        expect(fs.readFileSync(target, "utf8")).toBe("user customization");
        const refresh = runAdapter(f.root, scope);
        expect(refresh.failure).toBeUndefined();
        expect(refresh.notes?.join(" ")).toContain("Backed up");
        expect(fs.readdirSync(dest).some((name) => name.endsWith(".bak") && fs.readFileSync(path.join(dest, name), "utf8") === "user customization")).toBe(true);
        expect(runAdapter(f.root, scope, true).errors).toEqual([]);

        fs.appendFileSync(path.join(f.source, "agy", "agents", sample), "\n<!-- source update -->\n");
        expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain("stale");
        expect(runAdapter(f.root, scope).failure).toBeUndefined();
        expect(runAdapter(f.root, scope, true).errors).toEqual([]);
      });
    });

    test(`${scope}: migrates expected symlinks, rejects unrelated symlinks/non-regular paths, and flags missing files`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const dest = destFor(f, scope);
        fs.mkdirSync(dest, { recursive: true });
        const sample = roleFiles[0]!;
        const target = path.join(dest, sample);
        fs.symlinkSync(path.relative(dest, path.join(f.source, "agy", "agents", sample)), target);
        expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain("symlink");
        expect(runAdapter(f.root, scope).failure).toBeUndefined();
        expect(fs.lstatSync(target).isFile()).toBe(true);
        expect(fs.lstatSync(target).isSymbolicLink()).toBe(false);

        fs.unlinkSync(target);
        expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain(`Missing agent file: ${target}. Run: mstar-harness init --target agy --scope ${scope}`);
        const unrelated = path.join(f.root, "unrelated.md");
        fs.writeFileSync(unrelated, "keep me");
        fs.symlinkSync(unrelated, target);
        expect(runAdapter(f.root, scope).failure).toContain("Refusing unrelated agent symlink");
        expect(fs.readFileSync(unrelated, "utf8")).toBe("keep me");
        fs.unlinkSync(target);
        fs.mkdirSync(target);
        expect(runAdapter(f.root, scope).failure).toContain("regular file");
        expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain("regular file");
      });
    });

    test(`${scope}: caps retained installer backups while preserving user backups and symlinks`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const dest = destFor(f, scope);
        const sample = roleFiles[0]!;
        expect(runAdapter(f.root, scope).failure).toBeUndefined();
        fs.writeFileSync(path.join(dest, sample), "user customization");
        const sentinel = `${sample}.release-notes.bak`;
        fs.writeFileSync(path.join(dest, sentinel), "release notes");
        for (let index = 0; index < 5; index += 1) {
          const seed = path.join(dest, `${sample}.00000000-0000-4000-8000-00000000000${index}.bak`);
          fs.writeFileSync(seed, `stale-${index}`);
          const when = new Date(Date.now() - (index + 1) * 60_000);
          fs.utimesSync(seed, when, when);
        }
        expect(runAdapter(f.root, scope).failure).toBeUndefined();
        const entries = fs.readdirSync(dest);
        expect(entries.filter((name) => name.endsWith(".bak") && name !== sentinel)).toHaveLength(3);
        expect(entries).toContain(sentinel);
      });
    });

    for (const variant of legacyProductShells) {
      test(`${scope}: retires the managed product shell (${variant.label})`, { timeout: 30_000 }, () => {
        const content = variant.label === "one-line drt binding" ? variant.text : variant.text.replace(/\n/g, "\r\n");
        withFixture((f) => assertRetiresShell(f, scope, "product-manager.md", content, "product", { checkBackup: true, clearedAbsentMatch: "product agent" }));
      });
    }

    test(`${scope}: preserves a customized or symlinked product shell`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const dest = destFor(f, scope);
        fs.mkdirSync(dest, { recursive: true });
        const target = path.join(dest, "product-manager.md");
        const customized = `${legacyProductShells[0]!.text}\n<!-- user customization -->\n`;
        fs.writeFileSync(target, customized);
        expect(runAdapter(f.root, scope).notes?.join(" ")).toContain("Retired product agent has unknown ownership");
        expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain("migrate");
        expect(fs.readFileSync(target, "utf8")).toBe(customized);
        fs.unlinkSync(target);
        const unrelated = path.join(f.root, "custom-product.md");
        fs.writeFileSync(unrelated, "# my own agent\n");
        fs.symlinkSync(unrelated, target);
        expect(runAdapter(f.root, scope).notes?.join(" ")).toContain("Retired product agent has unknown ownership");
        expect(fs.lstatSync(target).isSymbolicLink()).toBe(true);
        expect(fs.readFileSync(unrelated, "utf8")).toBe("# my own agent\n");
      });
    });

    test.each([
      {
        label: "qa-engineer",
        fileName: "qa-engineer.md",
        tag: "QA",
        managed: '---\nname: qa-engineer\ndescription: "QA Engineer - tiered L4 acceptance (DoD mapping, residual verify, report-only); dispatched when PM sets QA gate mandatory."\nsubagent: true\nmainAgent: false\nmodel: inherit\ntools:\n  - read_file\n  - write_file\n  - edit_file\n  - run_command\n---\n\nUse the drt skill and act as qa-engineer.\n',
        custom: "---\nname: qa-engineer\ntools:\n  - read_file\n---\n\nCustom user QA agent\n",
        checkBackup: true,
      },
      {
        label: "qc-specialist-3",
        fileName: "qc-specialist-3.md",
        tag: "QC-3",
        managed: '---\nname: qc-specialist-3\ndescription: "Quality Control Specialist (Reviewer #3) - code review (diff, logic, performance/reliability). Not a test runner."\nsubagent: true\nmainAgent: false\nmodel: inherit\ntools:\n  - read_file\n---\n\nUse the drt skill and act as qc-specialist-3.\n',
        custom: "---\nname: qc-specialist-3\ntools:\n  - read_file\n---\n\nCustom user agent\n",
        checkBackup: false,
      },
      {
        label: "qc-specialist",
        fileName: "qc-specialist.md",
        tag: "QC",
        managed: '---\nname: qc-specialist\ndescription: "Quality Control Specialist (Reviewer #1) - code review (architecture, contracts, maintainability). Not a test runner."\nsubagent: true\nmainAgent: false\nmodel: inherit\ntools:\n  - read_file\n---\n\nUse the drt skill and act as qc-specialist.\n',
        custom: "---\nname: qc-specialist\ntools:\n  - read_file\n---\n\nCustom user agent\n",
        checkBackup: false,
      },
      {
        label: "qc-specialist-2",
        fileName: "qc-specialist-2.md",
        tag: "QC",
        managed: '---\nname: qc-specialist-2\ndescription: "Quality Control Specialist (Reviewer #2) - code review (security, correctness, concurrency, reliability). Not a test runner."\nsubagent: true\nmainAgent: false\nmodel: inherit\ntools:\n  - read_file\n---\n\nUse the drt skill and act as qc-specialist-2.\n',
        custom: "---\nname: qc-specialist-2\ntools:\n  - read_file\n---\n\nCustom user agent\n",
        checkBackup: false,
      },
    ])(`${scope}: detects and retires managed $label shells and preserves unknown ones`, { timeout: 30_000 }, ({ fileName, tag, managed, custom, checkBackup }) => {
      withFixture((f) => {
        assertRetiresShell(f, scope, fileName, managed, tag, { checkBackup });
        const target = path.join(destFor(f, scope), fileName);
        fs.writeFileSync(target, custom);
        expect(runAdapter(f.root, scope, true).errors?.join(" ")).toContain(`Retired ${tag} agent has unknown ownership`);
        expect(runAdapter(f.root, scope).notes?.join(" ")).toContain(`Retired ${tag} agent has unknown ownership`);
        expect(fs.readFileSync(target, "utf8")).toBe(custom);
      });
    });
  }

  test("retirement restores a product shell that changed after inspection", () => {
    withTempDir("agy-product-retire-", (dir) => {
      const target = path.join(dir, "product-manager.md");
      fs.writeFileSync(target, legacyProductShells[1]!.text);
      const swap = path.join(dir, "swapped.md");
      fs.writeFileSync(swap, "# replaced after inspection\n");
      const rename = fs.renameSync;
      let swapped = false;
      try {
        fs.renameSync = ((source, destination) => {
          if (!swapped && source === target) {
            swapped = true;
            fs.writeFileSync(target, fs.readFileSync(swap));
          }
          return rename(source, destination);
        }) as typeof fs.renameSync;
        expect(retireAgyProductAgent(target, false).join(" ")).toContain("restored");
      } finally {
        fs.renameSync = rename;
      }
      expect(fs.readFileSync(target, "utf8")).toContain("replaced after inspection");
      const backup = fs.readdirSync(dir).find((name) => name.startsWith("product-manager.md.") && name.endsWith(".bak"));
      expect(backup).toBeDefined();
      expect(fs.readFileSync(path.join(dir, backup!), "utf8")).toContain("replaced after inspection");
    });
  });

  test("validator rejects an agent file lacking an explicit tools declaration", () => {
    withTempDir("agy-tools-check-", (dir) => {
      const noTools = "---\nname: architect\nsubagent: true\nmainAgent: false\n---\n\nbody\n";
      const source = path.join(dir, "source.md");
      const target = path.join(dir, "target.md");
      fs.writeFileSync(source, noTools);
      fs.writeFileSync(target, noTools);
      const errors = validateAgyAgentFile(source, target, "project");
      expect(errors.join(" ")).toContain("explicit tools declaration");
      expect(errors.join(" ")).toContain("Run: mstar-harness init --target agy --scope project");
    });
  });
});
