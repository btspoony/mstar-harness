import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initializeStore, StoreActivationError, takeVerifiedBackup, type StoreContext } from "../src/kernel/index.js";

const ROOTS: string[] = [];

afterEach(() => {
  while (ROOTS.length > 0) rmSync(ROOTS.pop()!, { recursive: true, force: true });
});

async function freshContext(): Promise<StoreContext> {
  const root = mkdtempSync(join(tmpdir(), "mstar-backup-label-"));
  ROOTS.push(root);
  const context: StoreContext = { harnessDir: root };
  (await initializeStore(context)).close();
  return context;
}

function listFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listFilesRecursive(full));
    else found.push(full);
  }
  return found;
}

describe("store backup label validation", () => {
  test("a legal label produces backups/<label>.db", async () => {
    const context = await freshContext();
    const backups = join(context.harnessDir, "archived", "store-migration", "backups");
    const receipt = await takeVerifiedBackup(context, { label: "nightly-01", reuseMatchingIdentity: false });
    expect(receipt.backupPath).toBe(join(backups, "nightly-01.db"));
    expect(existsSync(receipt.backupPath)).toBe(true);
  });

  test("no label keeps the default backup name", async () => {
    const context = await freshContext();
    const backups = join(context.harnessDir, "archived", "store-migration", "backups");
    const receipt = await takeVerifiedBackup(context, { reuseMatchingIdentity: false });
    expect(receipt.backupPath.startsWith(`${backups}/`)).toBe(true);
    expect(receipt.backupPath.endsWith(".db")).toBe(true);
    expect(receipt.backupPath.includes("/../")).toBe(false);
    expect(existsSync(receipt.backupPath)).toBe(true);
  });

  test("options.out keeps precedence over default naming", async () => {
    const context = await freshContext();
    const out = join(context.harnessDir, "archived", "custom.db");
    mkdirSync(join(context.harnessDir, "archived"), { recursive: true });
    const receipt = await takeVerifiedBackup(context, { out, reuseMatchingIdentity: false });
    expect(receipt.backupPath).toBe(out);
    expect(existsSync(out)).toBe(true);
  });

  test("options.out ignores an invalid label because default naming is not used", async () => {
    for (const label of ["", "../escape", "a/b"]) {
      const context = await freshContext();
      const out = join(context.harnessDir, "archived", "custom-label.db");
      mkdirSync(join(context.harnessDir, "archived"), { recursive: true });
      const receipt = await takeVerifiedBackup(context, { out, label, reuseMatchingIdentity: false });
      expect(receipt.backupPath).toBe(out);
      expect(existsSync(out)).toBe(true);
    }
  });

  const badLabels = ["", ".", "..", "../escape", "a/b", "a\\b", "C:evil", "/abs", "a\0b"];

  const backupsOf = (context: StoreContext) => join(context.harnessDir, "archived", "store-migration", "backups");

  for (const label of badLabels) {
    test(`rejects unsafe label ${JSON.stringify(label)} without writing outside backups`, async () => {
      const context = await freshContext();
      const backups = backupsOf(context);
      const outsideBackups = () => listFilesRecursive(context.harnessDir).filter((file) => !file.startsWith(backups));
      const before = outsideBackups();
      const error = await takeVerifiedBackup(context, { label, reuseMatchingIdentity: false }).catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(StoreActivationError);
      const activation = error as StoreActivationError;
      expect(activation.code).toBe("store.activation-stale");
      expect(activation.message).toContain("single path segment");
      expect(activation.message).toContain("--out <path>");

      expect(outsideBackups()).toEqual(before);
      expect(listFilesRecursive(backups)).toEqual([]);
    });
  }
});
