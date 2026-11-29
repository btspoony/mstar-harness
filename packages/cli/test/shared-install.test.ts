import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureSymlink } from "../src/adapters/shared-install";

describe("ensureSymlink", () => {
  test("replaces a symlink that points at the wrong target", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-symlink-"));
    try {
      const target = join(root, "commands", "iteration-start.md");
      const wrong = join(root, "stale.md");
      const link = join(root, ".agents", "skills", "iteration-start", "SKILL.md");
      mkdirSync(join(root, "commands"));
      mkdirSync(join(root, ".agents", "skills", "iteration-start"), { recursive: true });
      writeFileSync(target, "target");
      writeFileSync(wrong, "wrong");
      symlinkSync(wrong, link);

      expect(ensureSymlink(target, link, false)).toStartWith("Replaced symlink");
      expect(readlinkSync(link)).toBe(target);
      expect(ensureSymlink(target, link, false)).toBe(`Symlink already exists: ${link} -> ${target}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
