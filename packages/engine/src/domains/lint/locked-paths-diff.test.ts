/**
 * see packages/engine/src/domains/lint/locked-paths-diff.ts — unit tests for
 * locked-paths manifest validation and diff enforcement.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  LOCKED_PATHS_FILE,
  checkLockedPathsDiff,
  checkLockedPathsDiffManifest,
  checkLockedPathsDiffWithBase,
  parseLockedPathsManifest,
} from "./locked-paths-diff.js";

function withTempRepo(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "locked-paths-diff-"));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeManifest(root: string, content: string): void {
  const file = join(root, LOCKED_PATHS_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
}

describe("parseLockedPathsManifest", () => {
  test("accepts { paths, reason } without unlocked_records", () => {
    const parsed = parseLockedPathsManifest(
      JSON.stringify({ paths: ["test/contract.test.ts"], reason: "verification baseline" }),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.manifest.paths).toEqual(["test/contract.test.ts"]);
      expect(parsed.manifest.reason).toBe("verification baseline");
      expect(parsed.manifest.unlocked_records).toBeUndefined();
    }
  });

  test("rejects malformed JSON and invalid schemas", () => {
    const badJson = parseLockedPathsManifest("{ not json");
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      expect(badJson.violation.code).toBe("lint.locked-paths.invalid-schema");
      expect(badJson.violation.fix).toContain("mstar verify lock-tests");
    }

    const badPaths = parseLockedPathsManifest(JSON.stringify({ paths: [""], reason: "x" }));
    expect(badPaths.ok).toBe(false);

    const badReason = parseLockedPathsManifest(JSON.stringify({ paths: ["a.test.ts"], reason: 123 }));
    expect(badReason.ok).toBe(false);

    const badUnlock = parseLockedPathsManifest(
      JSON.stringify({
        paths: ["a.test.ts"],
        reason: "lock",
        unlocked_records: [{ path: "a.test.ts", reason: "ok", actor: "dev" }],
      }),
    );
    expect(badUnlock.ok).toBe(false);
  });
});

describe("checkLockedPathsDiff", () => {
  test("passes silently when manifest is absent", () => {
    withTempRepo((root) => {
      expect(checkLockedPathsDiff(root, ["test/a.test.ts"])).toEqual({
        ok: true,
        present: false,
        violations: [],
        markers: [],
        unlocked: [],
      });
    });
  });

  test("fails closed when manifest JSON or schema is invalid", () => {
    withTempRepo((root) => {
      writeManifest(root, "[]");
      const result = checkLockedPathsDiff(root, ["src/index.ts"]);
      expect(result.ok).toBe(false);
      expect(result.present).toBe(true);
      expect(result.violations).toHaveLength(1);
      expect(result.violations[0]?.code).toBe("lint.locked-paths.invalid-schema");
    });
  });

  test("passes when changed paths do not intersect locked paths", () => {
    withTempRepo((root) => {
      writeManifest(root, JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance suite" }));
      const result = checkLockedPathsDiff(root, ["src/app.ts", "test/other.test.ts"]);
      expect(result).toEqual({ ok: true, present: true, violations: [], markers: [], unlocked: [] });
    });
  });

  test("refuses modified locked file and directory prefix with exact recovery command", () => {
    withTempRepo((root) => {
      writeManifest(
        root,
        JSON.stringify({ paths: ["test/locked.test.ts", "e2e/"], reason: "release gate" }),
      );
      const result = checkLockedPathsDiff(root, [
        "./test/locked.test.ts",
        "e2e/login.spec.ts",
        "e2e/login.spec.ts",
      ]);
      expect(result.ok).toBe(false);
      expect(result.violations).toHaveLength(2);
      expect(result.violations[0]).toMatchObject({
        code: "lint.locked-paths.modified",
        path: "test/locked.test.ts",
        fix: 'mstar verify unlock-tests --paths test/locked.test.ts --reason "<why>"',
      });
      expect(result.violations[0]?.message).toContain("release gate");
      expect(result.violations[1]).toMatchObject({
        code: "lint.locked-paths.modified",
        path: "e2e/login.spec.ts",
        fix: 'mstar verify unlock-tests --paths e2e/login.spec.ts --reason "<why>"',
      });
    });
  });

  test("allows matching unlock record with non-empty reason and echoes marker", () => {
    withTempRepo((root) => {
      const record = {
        path: "e2e",
        reason: "selector updated after layout change",
        actor: "alice",
        timestamp: "2026-12-25T00:00:00Z",
      };
      writeManifest(
        root,
        JSON.stringify({ paths: ["e2e/"], reason: "release gate", unlocked_records: [record] }),
      );
      const result = checkLockedPathsDiff(root, ["e2e/login.spec.ts", "e2e/home.spec.ts"]);
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
      expect(result.unlocked).toEqual([record]);
      expect(result.markers).toHaveLength(2);
      expect(result.markers[0]).toContain("unlocked locked path: e2e/login.spec.ts");
      expect(result.markers[0]).toContain(record.reason);
      expect(result.markers[0]).toContain(record.actor);
    });
  });

  test("refuses locked path when matching unlock record has blank reason, actor, or timestamp", () => {
    for (const patch of [{ reason: "   " }, { actor: "  " }, { timestamp: "" }]) {
      withTempRepo((root) => {
        writeManifest(
          root,
          JSON.stringify({
            paths: ["test/locked.test.ts"],
            reason: "release gate",
            unlocked_records: [
              {
                path: "test/locked.test.ts",
                reason: "valid reason",
                actor: "alice",
                timestamp: "2026-12-25T00:00:00Z",
                ...patch,
              },
            ],
          }),
        );
        const result = checkLockedPathsDiff(root, ["test/locked.test.ts"]);
        expect(result.ok).toBe(false);
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]?.code).toBe("lint.locked-paths.modified");
        expect(result.unlocked).toEqual([]);
      });
    }
  });

  test("fails closed on broken symlink, symlink to valid manifest, and directory manifest", () => {
    withTempRepo((root) => {
      const target = join(root, ".mstar");
      mkdirSync(target, { recursive: true });
      symlinkSync(join(root, "does-not-exist.json"), join(root, LOCKED_PATHS_FILE));
      const result = checkLockedPathsDiff(root, ["test/locked.test.ts"]);
      expect(result.ok).toBe(false);
      expect(result.present).toBe(true);
      expect(result.violations[0]?.code).toBe("lint.locked-paths.invalid-schema");
    });

    withTempRepo((root) => {
      const permissive = join(root, "permissive.json");
      writeFileSync(permissive, JSON.stringify({ paths: [], reason: "empty" }), "utf8");
      mkdirSync(join(root, ".mstar"), { recursive: true });
      symlinkSync(permissive, join(root, LOCKED_PATHS_FILE));
      const result = checkLockedPathsDiff(root, ["test/locked.test.ts"]);
      expect(result.ok).toBe(false);
      expect(result.present).toBe(true);
      expect(result.violations[0]?.code).toBe("lint.locked-paths.invalid-schema");
    });

    withTempRepo((root) => {
      mkdirSync(join(root, LOCKED_PATHS_FILE), { recursive: true });
      const result = checkLockedPathsDiff(root, ["test/locked.test.ts"]);
      expect(result.ok).toBe(false);
      expect(result.present).toBe(true);
      expect(result.violations[0]?.code).toBe("lint.locked-paths.invalid-schema");
    });
  });

  test("does not allow parent-directory unlock record to unlock an individually locked file", () => {
    withTempRepo((root) => {
      writeManifest(
        root,
        JSON.stringify({
          paths: ["test/b.test.ts"],
          reason: "release gate",
          unlocked_records: [
            {
              path: "test",
              reason: "unrelated",
              actor: "a",
              timestamp: "2026-12-25T00:00:00Z",
            },
          ],
        }),
      );
      const result = checkLockedPathsDiff(root, ["test/b.test.ts"]);
      expect(result.ok).toBe(false);
      expect(result.violations).toHaveLength(1);
      expect(result.violations[0]?.code).toBe("lint.locked-paths.modified");
      expect(result.unlocked).toEqual([]);
    });

    withTempRepo((root) => {
      writeManifest(
        root,
        JSON.stringify({
          paths: ["e2e/"],
          reason: "release gate",
          unlocked_records: [
            {
              path: "e2e/sub",
              reason: "narrow unlock",
              actor: "a",
              timestamp: "2026-12-25T00:00:00Z",
            },
          ],
        }),
      );
      const result = checkLockedPathsDiff(root, ["e2e/sub/login.spec.ts", "e2e/other.spec.ts"]);
      expect(result.ok).toBe(false);
      expect(result.violations.map((v) => v.path)).toEqual(["e2e/other.spec.ts"]);
      expect(result.markers).toHaveLength(1);
      expect(result.markers[0]).toContain("e2e/sub/login.spec.ts");
    });
  });

  test("checkLockedPathsDiffManifest validates changed paths against raw manifest text", () => {
    const raw = JSON.stringify({ paths: ["test/locked.test.ts"], reason: "base lock" });
    const result = checkLockedPathsDiffManifest(raw, ["test/locked.test.ts"]);
    expect(result.ok).toBe(false);
    expect(result.present).toBe(true);
    expect(result.violations[0]?.code).toBe("lint.locked-paths.modified");
  });

  test("checkLockedPathsDiffWithBase blocks removing a lock entry, honors new unlock records, and fails closed on bad base", () => {
    withTempRepo((root) => {
      const baseRaw = JSON.stringify({ paths: ["test/locked.test.ts"], reason: "base lock" });
      writeManifest(root, JSON.stringify({ paths: [], reason: "weakened" }));
      const tampered = checkLockedPathsDiffWithBase(root, baseRaw, [LOCKED_PATHS_FILE, "test/locked.test.ts"]);
      expect(tampered.ok).toBe(false);
      expect(tampered.violations.map((v) => ({ path: v.path, code: v.code }))).toEqual([
        { path: "test/locked.test.ts", code: "lint.locked-paths.modified" },
      ]);

      writeManifest(
        root,
        JSON.stringify({
          paths: ["test/locked.test.ts"],
          reason: "base lock",
          unlocked_records: [
            {
              path: "test/locked.test.ts",
              reason: "approved update",
              actor: "owner",
              timestamp: "2026-12-25T00:00:00Z",
            },
          ],
        }),
      );
      const unlocked = checkLockedPathsDiffWithBase(root, baseRaw, [LOCKED_PATHS_FILE, "test/locked.test.ts"]);
      expect(unlocked.ok).toBe(true);
      expect(unlocked.unlocked).toHaveLength(1);
      expect(unlocked.markers).toHaveLength(1);

      const badBase = checkLockedPathsDiffWithBase(root, "{broken", [LOCKED_PATHS_FILE, "test/locked.test.ts"]);
      expect(badBase.ok).toBe(false);
      expect(badBase.violations[0]?.code).toBe("lint.locked-paths.invalid-schema");
    });
  });
});
