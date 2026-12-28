import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { retireCodexProductAgent, retireCodexQaAgent } from "../src/adapters/codex-agent-files";

const adapterUrl = new URL("../src/adapters/codex.ts", import.meta.url).href;
const commandsLazyUrl = import.meta.resolve("@mstar-harness/commands/lazy");
const repoAgents = new URL("../../../codex/agents/", import.meta.url).pathname;
const repoCommands = new URL("../../../commands/", import.meta.url).pathname;
const names = fs.readdirSync(repoAgents).filter((name) => name.endsWith(".toml"));
const commandNames = fs.readdirSync(repoCommands).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -".md".length));

const legacyQa = `name = "qa-engineer"
description = "Morning Star QA Engineer: test planning, automated tests, verification evidence, and acceptance validation."
developer_instructions = """
You are the Morning Star \`qa-engineer\` role.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/codex.md\`.
3. Load \`mstar-roles\` and read \`references/qa-engineer.md\`.

Execute the assigned QA scope personally and return Completion Report v2 with reproducible evidence.
Do not spawn dev or QC roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""
`;

const productHeader = `name = "product-manager"
description = "Morning Star Product Manager: requirements, product planning, user research, and product-facing documents."
`;
const legacyProductShells: Array<{ label: string; text: string }> = [
  { label: "one-line drt binding", text: `${productHeader}developer_instructions = "Use the drt skill and act as product-manager."\n` },
  {
    label: "codex reference routing shell",
    text: `${productHeader}developer_instructions = """
You are the Morning Star \`product-manager\` role.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/codex.md\`.
3. Load \`mstar-roles\` and read \`references/product-manager.md\`.

Execute the assigned product work in this session and return Completion Report v2.
Do not spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""
`,
  },
  {
    label: "host-quirks routing shell",
    text: `${productHeader}developer_instructions = """
You are the Morning Star \`product-manager\` role.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/host-quirks.md\` (§ \`codex\`).
3. Load \`mstar-roles\` and read \`references/product-manager.md\`.

Execute the assigned product work in this session and return Completion Report v2.
Do not spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""
`,
  },
];

type Fixture = { root: string; source: string };

function withFixture(fn: (f: Fixture) => void, prefix = "codex-agent-test-"): void {
  fs.mkdirSync(path.resolve(".tmp"), { recursive: true });
  const root = fs.mkdtempSync(path.resolve(".tmp", prefix));
  try {
    const source = path.join(root, ".mstar/harness");
    fs.mkdirSync(source, { recursive: true });
    const initialized = Bun.spawnSync(["git", "-C", source, "init", "--quiet"], { stdout: "pipe", stderr: "pipe" });
    if (initialized.exitCode !== 0) throw new Error(`Could not initialize fake harness checkout: ${initialized.stderr.toString()}`);
    const committed = Bun.spawnSync(["git", "-C", source, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "--quiet", "--allow-empty", "-m", "seed"], { stdout: "pipe", stderr: "pipe" });
    if (committed.exitCode !== 0) throw new Error(`Could not seed fake harness HEAD: ${committed.stderr.toString()}`);
    const checkoutRoot = Bun.spawnSync(["git", "-C", source, "rev-parse", "--show-toplevel"], { stdout: "pipe", stderr: "pipe" });
    if (checkoutRoot.exitCode !== 0 || checkoutRoot.stdout.toString().trim() !== source) {
      throw new Error(`Fake harness checkout resolves to an unexpected repository: ${checkoutRoot.stdout.toString().trim()}`);
    }
    fs.mkdirSync(path.join(source, ".codex-plugin"), { recursive: true });
    fs.writeFileSync(path.join(source, ".codex-plugin/plugin.json"), "{}");
    fs.cpSync(repoAgents, path.join(source, "codex/agents"), { recursive: true });
    fs.mkdirSync(path.join(source, "commands"));
    for (const name of commandNames) fs.writeFileSync(path.join(source, "commands", `${name}.md`), "command");
    fs.mkdirSync(path.join(root, "bin"));
    fs.writeFileSync(path.join(root, "bin/codex"), '#!/bin/sh\nprintf \'%s\\n\' \'{"marketplaces":[{"name":"mstar-repo"}],"installed":[]}\'\n', { mode: 0o755 });
    fs.mkdirSync(path.join(root, "project"));
    fn({ root, source });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const destFor = (f: Fixture, scope: string) => path.join(f.root, scope === "project" ? "project" : "", ".codex/agents");

function run(root: string, scope: string, doctor = false, dry = false) {
  const targetExpr = scope === "global"
    ? 'path.join(process.env.MSTAR_TEST_ROOT, ".codex/agents")'
    : 'path.join(process.env.MSTAR_CLI_PROJECT_ROOT, ".codex/agents")';
  const script = doctor
    ? `import os from "node:os"; import path from "node:path";
os.homedir = () => process.env.MSTAR_TEST_ROOT;
const validators = await import(${JSON.stringify(commandsLazyUrl)});
try {
  const source = path.join(process.env.MSTAR_TEST_ROOT, ".mstar/harness/codex/agents");
  const target = ${targetExpr};
  const errors = [
    ...validators.validateCodexAgentFiles(source, target, ${JSON.stringify(scope)}),
    ...validators.validateRetiredCodexQaAgent(path.join(target, "qa-engineer.toml"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredCodexProductAgent(path.join(target, "product-manager.toml"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredCodexQc3Agent(path.join(target, "qc-specialist-3.toml"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredCodexQcAgent(path.join(target, "qc-specialist.toml"), ${JSON.stringify(scope)}),
    ...validators.validateRetiredCodexQcAgent(path.join(target, "qc-specialist-2.toml"), ${JSON.stringify(scope)}),
  ];
  console.log(JSON.stringify({ errors }));
} catch (e) { console.log(JSON.stringify({failure: e.message})); }`
    : `import os from "node:os"; os.homedir = () => process.env.MSTAR_TEST_ROOT;
const { codexAdapter } = await import(${JSON.stringify(adapterUrl)});
try { console.log(JSON.stringify(codexAdapter.runInstallInit(${JSON.stringify(scope)}, ${dry}))); }
catch (e) { console.log(JSON.stringify({failure: e.message})); }`;
  const result = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: root,
    env: { ...process.env, MSTAR_TEST_ROOT: root, MSTAR_CLI_PROJECT_ROOT: path.join(root, "project"), PATH: `${root}/bin:${process.env.PATH}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout.toString());
}

function assertSwapRestore(
  f: Fixture,
  scope: string,
  fileName: string,
  seed: string,
  retire: (target: string, dry: boolean) => string[],
  swapBeforeFirstRename: boolean,
): void {
  const dest = destFor(f, scope);
  fs.mkdirSync(dest, { recursive: true });
  const target = path.join(dest, fileName);
  const replacement = path.join(f.root, "custom-swap.toml");
  fs.writeFileSync(target, seed);
  fs.writeFileSync(replacement, 'name = "custom-agent"\ndeveloper_instructions = "Keep my instructions"\n');
  const rename = fs.renameSync;
  let swapped = false;
  try {
    fs.renameSync = ((source, destination) => {
      if (swapBeforeFirstRename && !swapped && source === target) {
        swapped = true;
        fs.writeFileSync(target, fs.readFileSync(replacement));
      } else if (!swapBeforeFirstRename) {
        rename(replacement, target);
      }
      return rename(source, destination);
    }) as typeof fs.renameSync;
    expect(retire(target, false).join(" ")).toContain("restored");
  } finally {
    fs.renameSync = rename;
  }
  const backup = fs.readdirSync(dest).find((name) => name.startsWith(`${fileName}.`) && name.endsWith(".bak"));
  expect(backup).toBeDefined();
  expect(fs.existsSync(target)).toBe(true);
  for (const file of swapBeforeFirstRename ? [path.join(dest, backup!)] : [target, path.join(dest, backup!)]) {
    expect(String(Bun.TOML.parse(fs.readFileSync(file, "utf8")).developer_instructions)).toContain("Keep my instructions");
  }
}

function assertPreservesCustomAndSymlink(f: Fixture, scope: string, fileName: string, customized: string, noteMatch: string): void {
  const dest = destFor(f, scope);
  fs.mkdirSync(dest, { recursive: true });
  const target = path.join(dest, fileName);
  fs.writeFileSync(target, customized);
  expect(run(f.root, scope).notes.join(" ")).toContain(noteMatch);
  expect(run(f.root, scope, true).errors.join(" ")).toContain("migrate");
  expect(fs.readFileSync(target, "utf8")).toBe(customized);
  fs.unlinkSync(target);
  const unrelated = path.join(f.root, `other-${fileName}`);
  fs.writeFileSync(unrelated, 'name = "user-agent"\n');
  fs.symlinkSync(unrelated, target);
  expect(run(f.root, scope).notes.join(" ")).toContain(noteMatch);
  expect(fs.lstatSync(target).isSymbolicLink()).toBe(true);
  expect(Bun.TOML.parse(fs.readFileSync(unrelated, "utf8")).name).toBe("user-agent");
}

function assertRetiresShell(f: Fixture, scope: string, fileName: string, content: string, opts: {
  doctorMatch: string; dryMatch: string; applyMatch: string; clearedAbsentMatch?: string; expectedName: string; expectedBody?: string;
}): void {
  const dest = destFor(f, scope);
  fs.mkdirSync(dest, { recursive: true });
  const target = path.join(dest, fileName);
  fs.writeFileSync(target, content);
  expect(run(f.root, scope, true).errors.join(" ")).toContain(opts.doctorMatch);
  expect(run(f.root, scope, false, true).notes.join(" ")).toContain(opts.dryMatch);
  expect(fs.existsSync(target)).toBe(true);
  expect(run(f.root, scope).notes.join(" ")).toContain(opts.applyMatch);
  expect(fs.existsSync(target)).toBe(false);
  const backup = fs.readdirSync(dest).find((name) => name.startsWith(`${fileName}.`) && name.endsWith(".bak"));
  expect(backup).toBeDefined();
  const parsed = Bun.TOML.parse(fs.readFileSync(path.join(dest, backup!), "utf8"));
  expect(parsed.name).toBe(opts.expectedName);
  if (opts.expectedBody) expect(String(parsed.developer_instructions)).toContain(opts.expectedBody);
  expect(run(f.root, scope).failure).toBeUndefined();
  if (opts.clearedAbsentMatch) expect(run(f.root, scope, true).errors.join(" ")).not.toContain(opts.clearedAbsentMatch);
  else expect(run(f.root, scope, true).errors).toEqual([]);
}

describe("Codex regular agent installation", () => {
  test("captures and restores a custom QA agent swapped in before retirement", () => {
    withFixture((f) => assertSwapRestore(f, "project", "qa-engineer.toml", legacyQa, retireCodexQaAgent, false));
  });

  for (const scope of ["global", "project"] as const) {
    test(`${scope}: retires managed QA shell without losing instructions`, { timeout: 30_000 }, () => {
      const shell = scope === "global" ? legacyQa : legacyQa.replace(
        "test planning, automated tests, verification evidence, and acceptance validation.",
        "tiered L4 acceptance (DoD mapping, residual verify, report-only); dispatched when PM sets QA gate mandatory.",
      );
      withFixture((f) => assertRetiresShell(f, scope, "qa-engineer.toml", shell, {
        doctorMatch: `init --target codex --scope ${scope}`,
        dryMatch: "Would retire",
        applyMatch: "Retired managed QA agent",
        clearedAbsentMatch: "Retired managed QA agent",
        expectedName: "qa-engineer",
        expectedBody: "references/qa-engineer.md",
      }));
    });

    test(`${scope}: preserves unknown QA agents and unrelated symlink targets`, { timeout: 30_000 }, () => {
      withFixture((f) => assertPreservesCustomAndSymlink(f, scope, "qa-engineer.toml", `${legacyQa}\n# user customization\n`, "unknown ownership"));
    });

    test(`${scope}: fresh install is no-follow readable, idempotent, refresh preserves previous bytes`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const dest = destFor(f, scope);
        expect(run(f.root, scope).failure).toBeUndefined();
        if (scope === "project") expect(fs.existsSync(path.join(f.root, "project", ".gitignore"))).toBe(false);
        for (const name of names) {
          const target = path.join(dest, name);
          expect(fs.lstatSync(target).isSymbolicLink()).toBe(false);
          const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
          try {
            expect(fs.readFileSync(fd).length).toBeGreaterThan(0);
          } finally {
            fs.closeSync(fd);
          }
        }
        expect(run(f.root, scope).failure).toBeUndefined();
        expect(run(f.root, scope, true).errors).toEqual([]);
        const target = path.join(dest, names[0]!);
        fs.writeFileSync(target, "user customization");
        expect(run(f.root, scope, true).errors.join(" ")).toContain(`--scope ${scope}`);
        run(f.root, scope, false, true);
        expect(run(f.root, scope).notes.join(" ")).toContain("Backed up");
        expect(fs.readdirSync(dest).some((name) => name.endsWith(".bak") && fs.readFileSync(path.join(dest, name), "utf8") === "user customization")).toBe(true);
        if (scope === "project") {
          const ignorePath = path.join(f.root, "project", ".gitignore");
          const seeded = "# user rules\nnode_modules\n";
          fs.writeFileSync(ignorePath, seeded);
          expect(run(f.root, scope).failure).toBeUndefined();
          expect(fs.readFileSync(ignorePath, "utf8")).toBe(seeded);
        }
        fs.appendFileSync(path.join(f.source, "codex/agents", names[0]!), "\n# source update\n");
        expect(run(f.root, scope, true).errors.join(" ")).toContain("stale");
        expect(run(f.root, scope).failure).toBeUndefined();
        expect(run(f.root, scope, true).errors).toEqual([]);
      });
    });

    test(`${scope}: caps retained backups, install survives with and without prior backups`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const dest = destFor(f, scope);
        const target = path.join(dest, names[0]!);
        expect(run(f.root, scope).failure).toBeUndefined();
        expect(fs.readdirSync(dest).some((name) => name.endsWith(".bak"))).toBe(false);
        fs.writeFileSync(target, "user customization");
        const sentinel = `${names[0]!}.release-notes.bak`;
        fs.writeFileSync(path.join(dest, sentinel), "release notes, keep me");
        const sentinelAge = new Date(Date.now() - 30 * 60_000);
        fs.utimesSync(path.join(dest, sentinel), sentinelAge, sentinelAge);
        for (let index = 0; index < 5; index += 1) {
          const seed = path.join(dest, `${names[0]!}.00000000-0000-4000-8000-00000000000${index}.bak`);
          fs.writeFileSync(seed, `stale-${index}`);
          const when = new Date(Date.now() - (index + 1) * 60_000);
          fs.utimesSync(seed, when, when);
        }
        const linkName = `${names[0]!}.00000000-0000-4000-8000-000000000099.bak`;
        const linkTarget = path.join(f.root, "linked-user-file");
        fs.writeFileSync(linkTarget, "linked user data");
        fs.symlinkSync(linkTarget, path.join(dest, linkName));
        const linkAge = new Date(Date.now() - 60 * 60_000);
        fs.lutimesSync(path.join(dest, linkName), linkAge, linkAge);
        const install = run(f.root, scope);
        expect(install.failure).toBeUndefined();
        expect(install.notes.join(" ")).toContain("Backed up");
        expect(fs.readFileSync(target, "utf8")).not.toBe("user customization");
        const entries = fs.readdirSync(dest);
        const installerBackups = entries.filter((name) => name.endsWith(".bak") && name !== sentinel && name !== linkName);
        expect(installerBackups).toHaveLength(3);
        expect(installerBackups.filter((name) => name.includes(".00000000-")).sort())
          .toEqual([`${names[0]!}.00000000-0000-4000-8000-000000000000.bak`, `${names[0]!}.00000000-0000-4000-8000-000000000001.bak`]);
        expect(entries).toContain(sentinel);
        expect(fs.readFileSync(path.join(dest, sentinel), "utf8")).toBe("release notes, keep me");
        expect(fs.lstatSync(path.join(dest, linkName)).isSymbolicLink()).toBe(true);
        expect(fs.readFileSync(linkTarget, "utf8")).toBe("linked user data");
      });
    });

    test(`${scope}: migrates expected legacy links, rejects unrelated and nonregular targets`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const dest = destFor(f, scope);
        fs.mkdirSync(dest, { recursive: true });
        const target = path.join(dest, names[0]!);
        const source = path.join(f.source, "codex/agents", names[0]!);
        fs.symlinkSync(path.relative(dest, source), target);
        expect(run(f.root, scope, false, true).failure).toBeUndefined();
        expect(run(f.root, scope, true).errors.join(" ")).toContain("symlink");
        expect(run(f.root, scope).failure).toBeUndefined();
        expect(fs.lstatSync(target).isFile()).toBe(true);
        fs.unlinkSync(target);
        const unrelated = path.join(f.root, "unrelated");
        fs.writeFileSync(unrelated, "keep");
        fs.symlinkSync(unrelated, target);
        expect(run(f.root, scope).failure).toContain("unrelated");
        expect(fs.readFileSync(unrelated, "utf8")).toBe("keep");
        fs.unlinkSync(target);
        fs.mkdirSync(target);
        expect(run(f.root, scope).failure).toContain("regular file");
        expect(run(f.root, scope, true).errors.join(" ")).toContain("regular file");
        fs.rmdirSync(target);
        expect(run(f.root, scope, true).errors.join(" ")).toContain("Missing");
      });
    });

    for (const variant of legacyProductShells) {
      test(`${scope}: retires the managed product shell (${variant.label})`, { timeout: 30_000 }, () => {
        const content = variant.label === "one-line drt binding" ? variant.text : variant.text.replace(/\n/g, "\r\n");
        withFixture((f) => assertRetiresShell(f, scope, "product-manager.toml", content, {
          doctorMatch: "Retired managed product agent is still selectable",
          dryMatch: "Would retire managed product agent",
          applyMatch: "Retired managed product agent",
          clearedAbsentMatch: "product agent",
          expectedName: "product-manager",
        }));
      });
    }

    test(`${scope}: preserves a customized or symlinked product shell`, { timeout: 30_000 }, () => {
      withFixture((f) => assertPreservesCustomAndSymlink(f, scope, "product-manager.toml", `${legacyProductShells[0]!.text}# user customization\n`, "Retired product agent has unknown ownership"));
    });

    test(`${scope}: retires a product shell captured after a swap instead of destroying it`, () => {
      withFixture((f) => assertSwapRestore(f, scope, "product-manager.toml", legacyProductShells[1]!.text, retireCodexProductAgent, true));
    });

    test(`${scope}: detects and retires managed qc-specialist-3 shells and preserves unknown ones`, { timeout: 30_000 }, () => {
      withFixture((f) => {
        const managed = 'name = "qc-specialist-3"\ndescription = "Morning Star QC Reviewer 3: performance, reliability, and structured review reporting."\ndeveloper_instructions = "Use the drt skill and act as qc-specialist-3."\n';
        assertRetiresShell(f, scope, "qc-specialist-3.toml", managed, {
          doctorMatch: "Retired managed QC-3 agent is still selectable",
          dryMatch: "Would retire managed QC-3 agent",
          applyMatch: "Retired managed QC-3 agent",
          expectedName: "qc-specialist-3",
        });
        const target = path.join(destFor(f, scope), "qc-specialist-3.toml");
        const custom = 'name = "qc-specialist-3"\ndeveloper_instructions = "Custom user agent"\n';
        fs.writeFileSync(target, custom);
        expect(run(f.root, scope, true).errors.join(" ")).toContain("Retired QC-3 agent has unknown ownership");
        expect(run(f.root, scope).notes.join(" ")).toContain("Retired QC-3 agent has unknown ownership");
        expect(fs.readFileSync(target, "utf8")).toBe(custom);
      });
    });

    test.each([
      {
        fileName: "qc-specialist.toml",
        managed: 'name = "qc-specialist"\ndescription = "Morning Star QC Reviewer 1: architecture, contracts, maintainability risk, and structured review reporting."\ndeveloper_instructions = "Use the drt skill and act as qc-specialist."\n',
      },
      {
        fileName: "qc-specialist-2.toml",
        managed: 'name = "qc-specialist-2"\ndescription = "Morning Star QC Reviewer 2: security, correctness, concurrency, reliability risk, and structured review reporting."\ndeveloper_instructions = "Use the drt skill and act as qc-specialist-2."\n',
      },
    ])(`${scope}: retires the managed $fileName shell and preserves unknown ones`, { timeout: 30_000 }, ({ fileName, managed }) => {
      withFixture((f) => {
        assertRetiresShell(f, scope, fileName, managed, {
          doctorMatch: "Retired managed QC agent is still selectable",
          dryMatch: "Would retire managed QC agent",
          applyMatch: "Retired managed QC agent",
          expectedName: fileName.slice(0, -".toml".length),
        });
        const target = path.join(destFor(f, scope), fileName);
        const custom = `name = "${fileName.slice(0, -".toml".length)}"\ndeveloper_instructions = "Custom user agent"\n`;
        fs.writeFileSync(target, custom);
        expect(run(f.root, scope, true).errors.join(" ")).toContain("Retired QC agent has unknown ownership");
        expect(run(f.root, scope).notes.join(" ")).toContain("Retired QC agent has unknown ownership");
        expect(fs.readFileSync(target, "utf8")).toBe(custom);
      });
    });
  }

  test("project: refuses to link a command the harness checkout predates", { timeout: 30_000 }, () => {
    withFixture((f) => {
      const missing = path.join(f.source, "commands", "codebase-comment-cleanup.md");
      const link = path.join(f.root, "project", ".agents", "skills", "codebase-comment-cleanup", "SKILL.md");
      fs.unlinkSync(missing);
      const refused = run(f.root, "project");
      expect(refused.failure).toContain(`Missing Codex project command sources: '${missing}'`);
      expect(refused.failure).toContain("does not have");
      expect(refused.failure).toContain(`git -C '${f.source}' pull --ff-only`);
      expect(refused.failure).not.toContain("restore");
      expect(refused.failure).toContain("init --target codex --scope project");
      expect(fs.existsSync(link)).toBe(false);
      expect(run(f.root, "project", false, true).notes.join(" ")).toContain(`Would refuse: Missing Codex project command sources: '${missing}'`);
      expect(fs.existsSync(link)).toBe(false);
      fs.writeFileSync(missing, "command");
      expect(run(f.root, "project").failure).toBeUndefined();
      expect(fs.realpathSync(link)).toBe(missing);
    });
  });

  test("project: quotes a spaced checkout path as one copy-paste argument", { timeout: 30_000 }, () => {
    withFixture((f) => {
      expect(f.source).toContain(" ");
      const missing = path.join(f.source, "commands", "codebase-comment-cleanup.md");
      fs.unlinkSync(missing);
      const refused = run(f.root, "project");
      expect(refused.failure).toContain(`git -C '${f.source}' pull --ff-only`);
      const emitted = refused.failure.match(/`(git -C .*? pull --ff-only)`/)?.[1];
      expect(emitted).toBeDefined();
      const parsed = Bun.spawnSync(["/bin/sh", "-c", `set -- ${emitted}; printf '%s' "$3"`], { stdout: "pipe", stderr: "pipe" });
      expect(parsed.stdout.toString()).toBe(f.source);
      fs.writeFileSync(missing, "command");
      expect(run(f.root, "project").failure).toBeUndefined();
      expect(fs.realpathSync(path.join(f.root, "project", ".agents", "skills", "codebase-comment-cleanup", "SKILL.md"))).toBe(missing);
    }, "codex agent test-");
  });

  test("project: restores a tracked command deleted from the working tree instead of pulling", { timeout: 30_000 }, () => {
    withFixture((f) => {
      const relative = "commands/codebase-comment-cleanup.md";
      const tracked = path.join(f.source, relative);
      const git = (...args: string[]) => Bun.spawnSync(["git", "-C", f.source, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { stdout: "pipe", stderr: "pipe" });
      expect(git("add", relative).exitCode).toBe(0);
      expect(git("commit", "--quiet", "-m", "track").exitCode).toBe(0);
      fs.unlinkSync(tracked);
      const refused = run(f.root, "project");
      expect(refused.failure).toContain(`Missing Codex project command sources: '${tracked}'`);
      expect(refused.failure).toContain(`git -C '${f.source}' restore -- '${relative}'`);
      expect(refused.failure).not.toContain("pull");
      expect(git("restore", "--", relative).exitCode).toBe(0);
      expect(run(f.root, "project").failure).toBeUndefined();
      expect(fs.realpathSync(path.join(f.root, "project", ".agents", "skills", "codebase-comment-cleanup", "SKILL.md"))).toBe(tracked);
    });
  });

  test("project: dry run previews the refusal before following a dangling installed link", { timeout: 30_000 }, () => {
    withFixture((f) => {
      expect(run(f.root, "project").failure).toBeUndefined();
      const missing = path.join(f.source, "commands", "codebase-comment-cleanup.md");
      const link = path.join(f.root, "project", ".agents", "skills", "codebase-comment-cleanup", "SKILL.md");
      expect(fs.realpathSync(link)).toBe(missing);
      fs.unlinkSync(missing);
      const preview = run(f.root, "project", false, true);
      expect(preview.failure).toBeUndefined();
      expect(preview.notes.join(" ")).toContain(`Would refuse: Missing Codex project command sources: '${missing}'`);
    });
  });
});
