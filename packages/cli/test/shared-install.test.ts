import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureSymlink } from "../src/adapters/shared-install";

describe("ensureSymlink", () => {
  test("keeps a custom skill link instead of replacing it", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-symlink-"));
    const customRoot = mkdtempSync(join(tmpdir(), "mstar-custom-"));
    try {
      const target = join(root, "commands", "iteration-start.md");
      const custom = join(customRoot, "onboarding.md");
      const link = join(root, ".agents", "skills", "iteration-start", "SKILL.md");
      mkdirSync(join(root, "commands"));
      mkdirSync(join(root, ".agents", "skills", "iteration-start"), { recursive: true });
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
      const target = join(root, "commands", "iteration-start.md");
      const link = join(root, ".agents", "skills", "iteration-start", "SKILL.md");
      mkdirSync(join(root, "commands"));
      mkdirSync(join(root, ".agents", "skills", "iteration-start"), { recursive: true });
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
