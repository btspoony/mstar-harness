import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadSkillDraftInputs,
  promoteSkillDraft,
  readSkillDraft,
  SkillDraftError,
  writePromotedDocumentFile,
} from "../src/domains/skill-draft/index.js";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mstar-skill-draft-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function skillText(name: string, body: string): string {
  return `---\nname: ${name}\ndescription: Synthetic draft skill\n---\n# ${name}\n\n${body}\n`;
}

function armSymlinkSwap(targetPath: string, linkTarget: string): { swapped: () => boolean; restore: () => void } {
  const realLstat = fs.lstatSync;
  const realOpen = fs.openSync;
  const realReadFile = fs.readFileSync;
  let swapped = false;
  const swap = (): void => {
    if (swapped) return;
    swapped = true;
    unlinkSync(targetPath);
    symlinkSync(linkTarget, targetPath);
  };
  const lstatSpy = spyOn(fs, "lstatSync").mockImplementation(((path: fs.PathLike, ...rest: unknown[]) => {
    const stat = (realLstat as (...args: unknown[]) => fs.Stats)(path, ...rest);
    if (String(path) === targetPath) swap();
    return stat;
  }) as unknown as typeof fs.lstatSync);
  const openSpy = spyOn(fs, "openSync").mockImplementation(((path: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
    if (String(path) === targetPath) swap();
    return mode === undefined
      ? (realOpen as (...args: unknown[]) => number)(path, flags)
      : (realOpen as (...args: unknown[]) => number)(path, flags, mode);
  }) as unknown as typeof fs.openSync);
  const readSpy = spyOn(fs, "readFileSync").mockImplementation(((path: fs.PathOrFileDescriptor, options?: unknown) => {
    if (typeof path === "string" && path === targetPath) swap();
    return (realReadFile as (...args: unknown[]) => unknown)(path, options);
  }) as unknown as typeof fs.readFileSync);
  return {
    swapped: () => swapped,
    restore: () => {
      lstatSpy.mockRestore();
      openSpy.mockRestore();
      readSpy.mockRestore();
    },
  };
}

function armDirectorySwap(
  watchedPath: string,
  draftDir: string,
  directoryName: string,
  outsideDir: string,
): { swapped: () => boolean; restore: () => void } {
  const realOpen = fs.openSync;
  let swapped = false;
  const swap = (): void => {
    if (swapped) return;
    swapped = true;
    const target = join(draftDir, directoryName);
    renameSync(target, `${target}-orig`);
    symlinkSync(outsideDir, target);
  };
  const openSpy = spyOn(fs, "openSync").mockImplementation(((path: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
    if (String(path) === watchedPath) swap();
    return mode === undefined
      ? (realOpen as (...args: unknown[]) => number)(path, flags)
      : (realOpen as (...args: unknown[]) => number)(path, flags, mode);
  }) as unknown as typeof fs.openSync);
  return { swapped: () => swapped, restore: () => openSpy.mockRestore() };
}

describe("skill-draft normal paths", () => {
  test("loadSkillDraftInputs reads regular markdown and jsonl inputs", () => {
    const root = tempDir();
    const markdown = join(root, "notes.md");
    const jsonl = join(root, "prompts.jsonl");
    writeFileSync(markdown, "# Heading one\n\nFirst paragraph.\n\n## Second heading\n\nSecond paragraph.\n");
    writeFileSync(jsonl, '{"prompt":"first prompt"}\n{"text":"second prompt"}\n');

    const { samples } = loadSkillDraftInputs([markdown, jsonl]);
    expect(samples).toHaveLength(4);
    expect(samples[0]).toMatchObject({ source: "notes.md", index: 1, heading: "Heading one" });
    expect(samples[0]?.excerpt).toContain("First paragraph.");
    expect(samples[1]).toMatchObject({ source: "notes.md", index: 2, heading: "Second heading" });
    expect(samples[1]?.excerpt).toContain("Second paragraph.");
    expect(samples[2]).toMatchObject({ source: "prompts.jsonl", index: 3, heading: "first prompt" });
    expect(samples[2]?.excerpt).toBe("first prompt");
    expect(samples[3]).toMatchObject({ source: "prompts.jsonl", index: 4, heading: "second prompt" });
    expect(samples[3]?.excerpt).toBe("second prompt");
  });

  test("readSkillDraft and promoteSkillDraft copy a valid draft directory", () => {
    const root = tempDir();
    const draftDir = join(root, "draft");
    mkdirSync(join(draftDir, "references"), { recursive: true });
    const draftText = skillText("sample-skill", "Body line.");
    const referenceText = "Reference guidance.\n";
    writeFileSync(join(draftDir, "SKILL.md"), draftText);
    writeFileSync(join(draftDir, "references", "extra.md"), referenceText);

    const inspected = readSkillDraft(draftDir);
    expect(inspected.name).toBe("sample-skill");
    expect(inspected.text).toBe(draftText);

    const targetDir = join(root, "promoted");
    const promoted = promoteSkillDraft({ draftDir, targetDir, rootDir: root });
    expect(promoted.name).toBe("sample-skill");
    expect(promoted.files).toHaveLength(2);
    expect(promoted.files).toContain("SKILL.md");
    expect(promoted.files).toContain("references/extra.md");
    expect(readFileSync(join(targetDir, "SKILL.md"), "utf8")).toBe(draftText);
    expect(readFileSync(join(targetDir, "references", "extra.md"), "utf8")).toBe(referenceText);
  });

  test("promoteSkillDraft accepts regular filenames that start with two dots", () => {
    const root = tempDir();
    const draftDir = join(root, "draft");
    mkdirSync(draftDir);
    writeFileSync(join(draftDir, "SKILL.md"), skillText("dotdot-name", "Body line."));
    writeFileSync(join(draftDir, "..notes.md"), "dotdot note.\n");
    const targetDir = join(root, "promoted");
    const promoted = promoteSkillDraft({ draftDir, targetDir, rootDir: root });
    expect(promoted.files).toContain("..notes.md");
    expect(readFileSync(join(targetDir, "..notes.md"), "utf8")).toBe("dotdot note.\n");
  });
});

describe("skill-draft negative controls", () => {
  test("loadSkillDraftInputs refuses symlink and directory inputs", () => {
    const root = tempDir();
    const realFile = join(root, "real.md");
    const linkFile = join(root, "link.md");
    const directory = join(root, "folder.md");
    writeFileSync(realFile, "# Real\n\nReal sample.\n");
    symlinkSync(realFile, linkFile);
    mkdirSync(directory);

    expect(() => loadSkillDraftInputs([linkFile])).toThrow(SkillDraftError);
    expect(() => loadSkillDraftInputs([directory])).toThrow(SkillDraftError);
  });

  test("readSkillDraft refuses a symlink SKILL.md", () => {
    const root = tempDir();
    const draftDir = join(root, "draft");
    const externalSkill = join(root, "external-skill.md");
    mkdirSync(draftDir);
    writeFileSync(externalSkill, skillText("linked-skill", "Linked body."));
    symlinkSync(externalSkill, join(draftDir, "SKILL.md"));

    expect(() => readSkillDraft(draftDir)).toThrow(SkillDraftError);
  });

  test("promoteSkillDraft refuses a symlink inside the draft directory", () => {
    const root = tempDir();
    const draftDir = join(root, "draft");
    const targetDir = join(root, "target");
    const external = join(root, "external.md");
    mkdirSync(draftDir);
    writeFileSync(join(draftDir, "SKILL.md"), skillText("draft-with-link", "Body line."));
    writeFileSync(external, "external content\n");
    symlinkSync(external, join(draftDir, "linked.md"));

    expect(() => promoteSkillDraft({ draftDir, targetDir, rootDir: root })).toThrow(SkillDraftError);
    expect(existsSync(targetDir)).toBe(false);
  });

  test("writePromotedDocumentFile refuses a symlink target", () => {
    const root = tempDir();
    const realTarget = join(root, "real.md");
    const linkTarget = join(root, "link.md");
    writeFileSync(realTarget, "existing content\n");
    symlinkSync(realTarget, linkTarget);

    expect(() =>
      writePromotedDocumentFile({ targetFile: linkTarget, content: "overwritten\n", force: true, rootDir: root }),
    ).toThrow(SkillDraftError);
    expect(readFileSync(realTarget, "utf8")).toBe("existing content\n");
  });

  test("non-regular targets are refused synchronously", () => {
    const root = tempDir();
    const directoryTarget = join(root, "directory-target.md");
    const fileTargetDir = join(root, "file-target");
    const draftDir = join(root, "draft");
    mkdirSync(directoryTarget);
    mkdirSync(draftDir);
    writeFileSync(join(draftDir, "SKILL.md"), skillText("non-regular-target", "Body line."));
    writeFileSync(fileTargetDir, "not a directory\n");

    expect(() =>
      writePromotedDocumentFile({ targetFile: directoryTarget, content: "content\n", rootDir: root }),
    ).toThrow(SkillDraftError);
    expect(() => promoteSkillDraft({ draftDir, targetDir: fileTargetDir, rootDir: root })).toThrow(SkillDraftError);
  });

  test.skipIf(process.platform === "win32")("FIFO inputs and SKILL.md are refused synchronously", () => {
    const root = tempDir();
    const fifoInput = join(root, "pipe.md");
    const fifoDraft = join(root, "fifo-draft");
    const mkfifoInput = spawnSync("mkfifo", [fifoInput]);
    if (mkfifoInput.error !== undefined || mkfifoInput.status !== 0) {
      throw new Error(`mkfifo unavailable for FIFO negative control: ${mkfifoInput.error?.message ?? mkfifoInput.stderr?.toString() ?? ""}`);
    }
    mkdirSync(fifoDraft);
    const mkfifoSkill = spawnSync("mkfifo", [join(fifoDraft, "SKILL.md")]);
    if (mkfifoSkill.error !== undefined || mkfifoSkill.status !== 0) {
      throw new Error(`mkfifo unavailable for FIFO SKILL.md negative control: ${mkfifoSkill.error?.message ?? mkfifoSkill.stderr?.toString() ?? ""}`);
    }

    expect(() => loadSkillDraftInputs([fifoInput])).toThrow(SkillDraftError);
    expect(() => readSkillDraft(fifoDraft)).toThrow(SkillDraftError);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("loadSkillDraftInputs reports an unreadable regular file without claiming it is missing", () => {
    const root = tempDir();
    const unreadable = join(root, "unreadable.md");
    writeFileSync(unreadable, "# Heading\n\nReadable body.\n");
    chmodSync(unreadable, 0o000);
    try {
      let error: unknown;
      try {
        loadSkillDraftInputs([unreadable]);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(SkillDraftError);
      const message = error instanceof Error ? error.message : "";
      expect(message).not.toContain("not found");
      expect(message.includes("could not be opened") || message.includes("EACCES")).toBe(true);
    } finally {
      chmodSync(unreadable, 0o644);
    }
  });
});

describe("skill-draft symlink-swap regressions", () => {
  test("loadSkillDraftInputs refuses a file swapped to a symlink after validation", () => {
    const root = tempDir();
    const victim = join(root, "victim.md");
    const attacker = join(root, "attacker.md");
    writeFileSync(victim, "# Victim\n\nvictim sample.\n");
    writeFileSync(attacker, "# Attacker\n\nattacker sample.\n");

    const armed = armSymlinkSwap(victim, attacker);
    try {
      let excerpts: string[] = [];
      let error: unknown;
      try {
        excerpts = loadSkillDraftInputs([victim]).samples.map((sample) => sample.excerpt);
      } catch (caught) {
        error = caught;
      }
      expect(armed.swapped()).toBe(true);
      expect(excerpts.join("\n")).not.toContain("attacker sample");
      expect(error).toBeInstanceOf(SkillDraftError);
    } finally {
      armed.restore();
    }
  });

  test("readSkillDraft refuses a SKILL.md swapped to a symlink after validation", () => {
    const root = tempDir();
    const draftDir = join(root, "draft");
    const attackerSkill = join(root, "attacker-skill.md");
    mkdirSync(draftDir);
    const skillPath = join(draftDir, "SKILL.md");
    writeFileSync(skillPath, skillText("good-skill", "Good body."));
    writeFileSync(attackerSkill, skillText("attacker-skill", "Attacker body."));

    const armed = armSymlinkSwap(skillPath, attackerSkill);
    try {
      let text = "";
      let name: string | undefined;
      let error: unknown;
      try {
        const inspected = readSkillDraft(draftDir);
        text = inspected.text;
        name = inspected.name;
      } catch (caught) {
        error = caught;
      }
      expect(armed.swapped()).toBe(true);
      expect(text).not.toContain("Attacker body.");
      expect(name).not.toBe("attacker-skill");
      expect(error).toBeInstanceOf(SkillDraftError);
    } finally {
      armed.restore();
    }
  });

  test("promoteSkillDraft refuses a staged draft file swapped to a symlink after scanning", () => {
    const root = tempDir();
    const draftDir = join(root, "draft");
    const targetDir = join(root, "target");
    const attacker = join(root, "attacker-note.md");
    mkdirSync(draftDir);
    writeFileSync(join(draftDir, "SKILL.md"), skillText("staged-skill", "Staged body."));
    const stagedNote = join(draftDir, "notes.md");
    writeFileSync(stagedNote, "legit note.\n");
    writeFileSync(attacker, "attacker note.\n");

    const armed = armSymlinkSwap(stagedNote, attacker);
    try {
      let error: unknown;
      try {
        promoteSkillDraft({ draftDir, targetDir, rootDir: root });
      } catch (caught) {
        error = caught;
      }
      const copiedNote = join(targetDir, "notes.md");
      const copiedText = existsSync(copiedNote) ? readFileSync(copiedNote, "utf8") : "";
      expect(armed.swapped()).toBe(true);
      expect(copiedText).not.toContain("attacker note");
      expect(error).toBeInstanceOf(SkillDraftError);
    } finally {
      armed.restore();
    }
  });

  test("promoteSkillDraft refuses a draft subdirectory swapped to a symlink after scanning", () => {
    const root = tempDir();
    const draftDir = join(root, "draft");
    const targetDir = join(root, "target");
    const outsideDir = join(root, "outside");
    mkdirSync(join(draftDir, "references"), { recursive: true });
    mkdirSync(outsideDir);
    writeFileSync(join(draftDir, "SKILL.md"), skillText("dir-swap-skill", "Body line."));
    writeFileSync(join(draftDir, "references", "extra.md"), "legit reference.\n");
    writeFileSync(join(outsideDir, "extra.md"), "outside secret\n");
    const watched = join(draftDir, "references", "extra.md");

    const armed = armDirectorySwap(watched, draftDir, "references", outsideDir);
    try {
      let error: unknown;
      try {
        promoteSkillDraft({ draftDir, targetDir, rootDir: root });
      } catch (caught) {
        error = caught;
      }
      expect(armed.swapped()).toBe(true);
      expect(error).toBeInstanceOf(SkillDraftError);
      expect(existsSync(join(targetDir, "references", "extra.md"))).toBe(false);
    } finally {
      armed.restore();
    }
  });
});
