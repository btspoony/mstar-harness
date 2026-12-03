/** Command-owned CLI subprocess coverage; fixture and assertion contracts are preserved. */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertKnowledgeDocumentCompleteness } from "@mstar-harness/engine";
import { runCli, withTempDir, writeFixtureRepoId } from "./harness";
import { cliEnvelope, violationCodes } from "./support/cli-assertions";
import { KNOWLEDGE_GOOD } from "./support/cli-content-fixtures";

/** why: Make `dir` a real Git main worktree (the spawned CLI's fixed root is
 * `<main worktree>/.mstar`, never a bare temp directory). */
function gitMainWorktree(dir: string): void {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  writeFixtureRepoId(dir);
  execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
}

/** why: One workspace whose configured knowledge root is COMPLETE (its only body is a
 * valid knowledge document), so any later verdict is about the directory the caller
 * named. Returns the physical root: the engine realpaths its roots and macOS tmpdirs
 * are symlinked. The root is a real Git main worktree, because a spawned CLI
 * derives the fixed `<main worktree>/.mstar` root from it.
 */
async function completeKnowledgeRoot(dir: string): Promise<{ root: string; harness: string; configured: string }> {
  const root = realpathSync(dir);
  gitMainWorktree(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const configured = join(root, ".agents", "knowledge");
  mkdirSync(configured, { recursive: true });
  writeFileSync(join(configured, "registered.md"), KNOWLEDGE_GOOD);
  expect((await assertKnowledgeDocumentCompleteness({ harnessDir: harness })).ok).toBe(true);
  return { root, harness, configured };
}

// ---------------------------------------------------------------------------
// mstar compound validate
// ---------------------------------------------------------------------------

describe("mstar compound validate — knowledge-doc schema / index / scope", () => {
  test("valid knowledge doc → schema OK, exit 0", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const doc = join(dir, "doc.md");
      writeFileSync(doc, KNOWLEDGE_GOOD);
      const result = runCli(["compound", "validate", doc]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "compound.validate.ok").data?.ok).toBe(true);
    });
  });

  test("doc missing required field → compound.schema.missing-field, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const doc = join(dir, "doc.md");
      writeFileSync(doc, "---\ndate: 2026-08-08\n---\n");
      const result = runCli(["compound", "validate", doc]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("compound.schema.missing-field");
    });
  });

  test("--knowledge-dir with no resolvable harness → compound.corpus.unresolved-harness, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const doc = join(dir, "doc.md");
      writeFileSync(doc, KNOWLEDGE_GOOD);
      const knowledgeDir = join(dir, "knowledge");
      mkdirSync(knowledgeDir);
      // A tree with no harness root: catalog completeness is a store.db query,
      // so the check refuses instead of passing (the retired README reader is
      // no longer the answer, and a silently skipped check is not either).
      const result = runCli(["compound", "validate", doc, "--knowledge-dir", knowledgeDir], { cwd: dir });
      expect(result.exitCode).toBe(1);
      expect(cliEnvelope(result, "refused", "compound.corpus.unresolved-harness").message).toContain("knowledge corpus");
    });
  });

  test("--knowledge-dir validates the Git corpus without any store", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      gitMainWorktree(dir);
      const harness = join(dir, ".mstar");
      mkdirSync(harness);
      const knowledgeDir = join(dir, ".agents", "knowledge");
      mkdirSync(knowledgeDir, { recursive: true });
      const doc = join(knowledgeDir, "existing.md");
      writeFileSync(doc, KNOWLEDGE_GOOD);
      const result = runCli(["compound", "validate", doc, "--knowledge-dir", knowledgeDir], {
        cwd: dir,
      });
      // Document discovery reads Git directly: a corpus is complete without a
      // store, and no unavailable catalog state can stand between the two.
      expect(result.exitCode).toBe(0);
      expect(violationCodes(result)).not.toContain("store.not-initialized");
      expect(violationCodes(result)).not.toContain("compound.index.retired");
      expect(cliEnvelope(result, "ok", "compound.validate.ok").data).toMatchObject({ ok: true, violations: [] });
    });
  });

  test("--knowledge-dir outside the configured root is refused even though the configured corpus is complete", async () => {
    await withTempDir("mstar-slice4-cli-", async (dir) => {
      const { root, harness, configured } = await completeKnowledgeRoot(dir);
      const alternate = join(root, "alternate-knowledge");
      mkdirSync(alternate, { recursive: true });
      const unregistered = join(alternate, "unregistered.md");
      writeFileSync(unregistered, KNOWLEDGE_GOOD);

      const result = runCli(["compound", "validate", unregistered, "--knowledge-dir", alternate], {
        cwd: root,
      });
      // Inverted assertion (PR #558 review must-fix 2): before the fix this case
      // was ok / exit 0 — the complete configured catalog vouched for a
      // directory the completeness query never discovered.
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("compound.corpus.knowledge-dir-mismatch");
      expect(cliEnvelope(result, "refused").message).toContain(configured);
    });
  });

  test("a SUBDIRECTORY of the configured root is refused even though the configured corpus is complete", async () => {
    await withTempDir("mstar-slice4-cli-", async (dir) => {
      const { root, harness, configured } = await completeKnowledgeRoot(dir);
      const sub = join(configured, "engineering");
      mkdirSync(sub);
      const unregistered = join(sub, "unregistered.md");
      writeFileSync(unregistered, KNOWLEDGE_GOOD);

      const result = runCli(["compound", "validate", unregistered, "--knowledge-dir", sub], {
        cwd: root,
      });
      // Inverted assertion (PR #558 review must-fix 2, round 2): the previous
      // rule accepted any directory at or inside the configured root and
      // answered it with that root's verdict. The inverted assertion is the
      // CODE — the refusal must name the directory, not be an accident of the
      // root's walk happening to reach this body (before the change this
      // invocation exited 1 with catalog.discovery.missing-document).
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("compound.corpus.knowledge-dir-mismatch");
      expect(violationCodes(result)).not.toContain("compound.corpus.unresolved-harness");
      const refusal = cliEnvelope(result, "refused");
      expect(refusal.message).toContain(configured);
      expect(refusal.message).toContain("document discovery scans the configured root");
    });
  });

  test("the configured knowledge root still passes, and an equal path spelled differently is not refused", async () => {
    await withTempDir("mstar-slice4-cli-", async (dir) => {
      const { root, harness, configured } = await completeKnowledgeRoot(dir);
      const link = join(root, "knowledge-link");
      symlinkSync(configured, link);

      for (const [doc, knowledgeDir] of [
        [join(configured, "registered.md"), configured],
        [join(configured, "registered.md"), `${configured}/./`],
        // Both sides spelled through the symlink: the scope guard stays lexical.
        [join(link, "registered.md"), link],
      ] as const) {
        const result = runCli(["compound", "validate", doc, "--knowledge-dir", knowledgeDir], {
          cwd: root,
        });
        expect(result.exitCode).toBe(0);
        expect(cliEnvelope(result, "ok", "compound.validate.ok").data).toMatchObject({ ok: true, violations: [] });
      }
    });
  });

  test("doc outside --knowledge-dir → compound.scope.outside, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const doc = join(dir, "doc.md");
      writeFileSync(doc, KNOWLEDGE_GOOD);
      const knowledgeDir = join(dir, "knowledge");
      mkdirSync(knowledgeDir);
      const result = runCli(["compound", "validate", doc, "--knowledge-dir", knowledgeDir], { cwd: dir });
      expect(result.exitCode).toBe(1);
      // The scope guard still runs independently of the catalog query.
      expect(violationCodes(result)).toContain("compound.scope.outside");
    });
  });

  test("missing <doc-path> arg → usage, exit 2", () => {
    const result = runCli(["compound", "validate"]);
    expect(result.exitCode).toBe(2);
    expect(cliEnvelope(result, "usage", "command.invalid-input").message).toContain("docPath");
  });

  test("nonexistent doc → exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const result = runCli(["compound", "validate", join(dir, "nope.md")]);
      expect(result.exitCode).toBe(1);
      expect(cliEnvelope(result, "refused").message).toContain("not found");
    });
  });
});
