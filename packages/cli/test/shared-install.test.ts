import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateProjectCommandSkillLinks } from "@mstar-harness/commands";
import { ensureSymlink } from "../src/adapters/shared-install";

const adapterUrl = new URL("../src/adapters/shared-install.ts", import.meta.url).href;

/** shared-install captures the home path at module load, so each case runs in its own process.
 *  see packages/cli/src/adapters/shared-install.ts */
function runInstallerStep(root: string, home: string, body: string) {
  const script = `import os from "node:os";
const home = ${JSON.stringify(home)};
os.homedir = () => home;
const m = await import(${JSON.stringify(adapterUrl)});
console.log(JSON.stringify(await (async () => { ${body} })()));`;
  const result = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: root,
    env: { ...process.env, MSTAR_CLI_PROJECT_ROOT: root },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as string[];
}

/** Shipped command documents, enumerated from the repository's own `commands/` directory,
 *  so a newly shipped command joins the fixture and its link assertion without a second roster.
 *  see packages/cli/src/adapters/shared-install.ts */
const COMMAND_NAMES = readdirSync(join(import.meta.dir, "..", "..", "..", "commands"))
  .filter((name) => name.endsWith(".md"))
  .map((name) => name.slice(0, -3))
  .sort();

function seedHarnessCommands(home: string) {
  const dir = join(home, ".mstar", "harness", "commands");
  mkdirSync(dir, { recursive: true });
  for (const name of COMMAND_NAMES) writeFileSync(join(dir, `${name}.md`), name);
}

const LEGACY_COMMAND_NAMES = ["codebase-audit", "iteration-start", "iteration-drive", "iteration-loop"] as const;

function legacyLink(root: string, name: string = LEGACY_COMMAND_NAMES[0]) {
  const link = join(root, ".agents", "skills", name, "SKILL.md");
  mkdirSync(join(root, ".agents", "skills", name), { recursive: true });
  return link;
}

describe("project command skill links", () => {
  test("a real install links every project command to its canonical command source", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-links-"));
    const home = mkdtempSync(join(tmpdir(), "mstar-links-home-"));
    try {
      seedHarnessCommands(home);
      runInstallerStep(root, home, 'return m.ensureProjectCommandSkillLinks("codex", "Codex", false);');
      for (const name of COMMAND_NAMES) {
        expect(existsSync(join(root, ".agents", "skills", name, "SKILL.md"))).toBe(true);
        expect(readlinkSync(join(root, ".agents", "skills", name, "SKILL.md")))
          .toBe(join(home, ".mstar", "harness", "commands", `${name}.md`));
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("legacy command skill links", () => {
  for (const name of LEGACY_COMMAND_NAMES) {
    test(`a real install removes the managed ${name} link`, () => {
      const root = mkdtempSync(join(tmpdir(), "mstar-legacy-link-"));
      const home = mkdtempSync(join(tmpdir(), "mstar-legacy-home-"));
      try {
        seedHarnessCommands(home);
        const link = legacyLink(root, name);
        const stale = join(home, ".mstar", "harness", "commands", `${name}.md`);
        symlinkSync(stale, link);

        const notes = runInstallerStep(root, home, 'return m.ensureProjectCommandSkillLinks("codex", "Codex", false);');
        expect(notes.some((note) => note.includes(link))).toBe(true);
        expect(existsSync(link)).toBe(false);
        expect(readlinkSync(join(root, ".agents", "skills", "amazing-audit", "SKILL.md")))
          .toBe(join(home, ".mstar", "harness", "commands", "amazing-audit.md"));
      } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(home, { recursive: true, force: true });
      }
    });

    test(`a dry-run reports the ${name} removal without deleting the link`, () => {
      const root = mkdtempSync(join(tmpdir(), "mstar-legacy-link-"));
      const home = mkdtempSync(join(tmpdir(), "mstar-legacy-home-"));
      try {
        seedHarnessCommands(home);
        const link = legacyLink(root, name);
        const stale = join(home, ".mstar", "harness", "commands", `${name}.md`);
        symlinkSync(stale, link);

        const notes = runInstallerStep(root, home, 'return m.ensureProjectCommandSkillLinks("codex", "Codex", true);');
        expect(notes.some((note) => note.includes(link))).toBe(true);
        expect(readlinkSync(link)).toBe(stale);
        expect(existsSync(join(root, ".agents", "skills", "amazing-audit", "SKILL.md"))).toBe(false);
      } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(home, { recursive: true, force: true });
      }
    });

    test(`a ${name} link to another target is preserved and reported`, () => {
      const root = mkdtempSync(join(tmpdir(), "mstar-legacy-link-"));
      const home = mkdtempSync(join(tmpdir(), "mstar-legacy-home-"));
      const customRoot = mkdtempSync(join(tmpdir(), "mstar-legacy-custom-"));
      try {
        seedHarnessCommands(home);
        const link = legacyLink(root, name);
        const custom = join(customRoot, "onboarding.md");
        writeFileSync(custom, "custom");
        symlinkSync(custom, link);

        const notes = runInstallerStep(root, home, 'return m.ensureProjectCommandSkillLinks("codex", "Codex", false);');
        expect(notes.some((note) => note.includes(link))).toBe(true);
        expect(readlinkSync(link)).toBe(custom);
      } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(home, { recursive: true, force: true });
        rmSync(customRoot, { recursive: true, force: true });
      }
    });

    test(`doctor reports the managed ${name} link as stale and never fails on an unmanaged one`, () => {
      const root = mkdtempSync(join(tmpdir(), "mstar-legacy-link-"));
      const home = mkdtempSync(join(tmpdir(), "mstar-legacy-home-"));
      const customRoot = mkdtempSync(join(tmpdir(), "mstar-legacy-custom-"));
      try {
        seedHarnessCommands(home);
        const harnessRepoPath = join(home, ".mstar", "harness");
        const link = legacyLink(root, name);
        const stale = join(harnessRepoPath, "commands", `${name}.md`);
        symlinkSync(stale, link);
        const staleErrors = validateProjectCommandSkillLinks(root, harnessRepoPath);
        expect(staleErrors.some((error) => error.includes(link) && error.includes("mstar-harness init"))).toBe(true);

        rmSync(link);
        const baselineErrors = validateProjectCommandSkillLinks(root, harnessRepoPath);
        const custom = join(customRoot, "onboarding.md");
        writeFileSync(custom, "custom");
        symlinkSync(custom, link);
        const preservedErrors = validateProjectCommandSkillLinks(root, harnessRepoPath);
        expect(preservedErrors).toHaveLength(baselineErrors.length);
        expect(preservedErrors.some((error) => error.includes(link))).toBe(false);
        expect(readlinkSync(link)).toBe(custom);
      } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(home, { recursive: true, force: true });
        rmSync(customRoot, { recursive: true, force: true });
      }
    });
  }
});

describe("ensureSymlink", () => {
  test("keeps a custom skill link instead of replacing it", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-symlink-"));
    const customRoot = mkdtempSync(join(tmpdir(), "mstar-custom-"));
    try {
      const target = join(root, "commands", "amazing-audit.md");
      const custom = join(customRoot, "onboarding.md");
      const link = join(root, ".agents", "skills", "amazing-audit", "SKILL.md");
      mkdirSync(join(root, "commands"));
      mkdirSync(join(root, ".agents", "skills", "amazing-audit"), { recursive: true });
      writeFileSync(target, "target");
      writeFileSync(custom, "custom");
      symlinkSync(custom, link);

      expect(() => ensureSymlink(target, link, false)).toThrow("which this installer does not manage");
      expect(readlinkSync(link)).toBe(custom);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(customRoot, { recursive: true, force: true });
    }
  });

  test("replaces a dangling skill link", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-symlink-"));
    try {
      const target = join(root, "commands", "amazing-audit.md");
      const link = join(root, ".agents", "skills", "amazing-audit", "SKILL.md");
      mkdirSync(join(root, "commands"));
      mkdirSync(join(root, ".agents", "skills", "amazing-audit"), { recursive: true });
      writeFileSync(target, "target");
      symlinkSync(join(root, "removed.md"), link);

      expect(ensureSymlink(target, link, false)).toStartWith("Replaced symlink");
      expect(readlinkSync(link)).toBe(target);
      expect(ensureSymlink(target, link, false)).toBe(`Symlink already exists: ${link} -> ${target}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
