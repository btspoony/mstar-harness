/**
 * knowledge-corpus.test.ts -- proof that corpus validation refuses an
 * unreadable knowledge corpus.
 *
 * The check reads knowledge documents directly, so "no documents found" and
 * "the corpus could not be read" are different answers: an unavailable or
 * symlinked root, or a document the process cannot read, must fail the gate
 * instead of passing it with zero violations. The suite runs against real
 * temporary Git workspaces.
 *
 * Run with `bun test packages/engine/src/knowledge-corpus.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { assertKnowledgeDocumentCompleteness } from "./compound.js";
import type { StoreContext } from "./store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-knowledge-corpus-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function workspace(name: string): { context: StoreContext; knowledge: string } {
  const root = realpathSync(mkdtempSync(join(ROOT, name)));
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  writeFileSync(join(root, ".mstarc"), "[config]\nknowledge_dir=docs/knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n");
  writeFileSync(join(root, ".gitignore"), ".mstar/\n");
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  const knowledge = join(root, "docs/knowledge");
  mkdirSync(knowledge, { recursive: true });
  return { context: { harnessDir: harness }, knowledge };
}

const VALID = `---
module: sample
date: 2026-12-03
problem_type: logic_error
category: logic-errors
severity: high
symptoms:
  - the check passes on an unreadable corpus
root_cause: discovery treated an unreadable location as absent
resolution_type: code_fix
---

# Sample
`;

function writeDocument(directory: string, name: string, content: string): string {
  const absolute = join(directory, name);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
  return absolute;
}

/** `chmod` cannot make a file unreadable to a process that owns the filesystem view as root. */
const RUNNING_AS_ROOT = typeof process.getuid === "function" && process.getuid() === 0;

describe("knowledge corpus completeness", () => {
  test("a readable knowledge corpus satisfies the gate and validates every body", async () => {
    const { context, knowledge } = workspace("readable");
    writeDocument(knowledge, "logic-errors/valid.md", VALID);

    const gate = await assertKnowledgeDocumentCompleteness(context);

    expect(gate).toEqual({ ok: true, violations: [] });
  });

  test("a schema violation names the document it came from", async () => {
    const { context, knowledge } = workspace("invalid-body");
    writeDocument(knowledge, "logic-errors/invalid.md", VALID.replace("problem_type: logic_error", "problem_type: not_a_kind"));

    const gate = await assertKnowledgeDocumentCompleteness(context);

    expect(gate.ok).toBe(false);
    expect(gate.violations.map((violation) => violation.code)).toContain("compound.schema.invalid-problem-type");
    expect(gate.violations.find((violation) => violation.code === "compound.schema.invalid-problem-type")?.message).toContain(
      "logic-errors/invalid.md",
    );
  });

  test.skipIf(RUNNING_AS_ROOT)("an unreadable document fails the gate instead of vanishing from it", async () => {
    const { context, knowledge } = workspace("unreadable-document");
    writeDocument(knowledge, "logic-errors/valid.md", VALID);
    const unreadable = writeDocument(knowledge, "logic-errors/unreadable.md", VALID);
    chmodSync(unreadable, 0o000);
    try {
      const gate = await assertKnowledgeDocumentCompleteness(context);

      expect(gate.ok).toBe(false);
      expect(gate.violations.map((violation) => violation.code)).toContain("document.unreadable");
      expect(gate.violations.find((violation) => violation.code === "document.unreadable")?.message).toContain("unreadable.md");
    } finally {
      chmodSync(unreadable, 0o644);
    }
  });

  test.skipIf(RUNNING_AS_ROOT)("an unreadable subdirectory fails the gate instead of reading as empty", async () => {
    const { context, knowledge } = workspace("unreadable-subtree");
    writeDocument(knowledge, "logic-errors/valid.md", VALID);
    const closed = join(knowledge, "closed");
    writeDocument(closed, "hidden.md", VALID);
    chmodSync(closed, 0o000);
    try {
      const gate = await assertKnowledgeDocumentCompleteness(context);

      expect(gate.ok).toBe(false);
      expect(gate.violations.find((violation) => violation.code === "document.unreadable")?.message).toContain("closed");
    } finally {
      chmodSync(closed, 0o755);
    }
  });

  test("a symlinked knowledge root is refused, not treated as an empty corpus", async () => {
    const { context, knowledge } = workspace("symlinked-root");
    writeDocument(knowledge, "logic-errors/valid.md", VALID);
    const elsewhere = realpathSync(mkdtempSync(join(ROOT, "elsewhere-")));
    writeDocument(elsewhere, "logic-errors/other.md", VALID);
    rmSync(knowledge, { recursive: true, force: true });
    symlinkSync(elsewhere, knowledge);

    const gate = await assertKnowledgeDocumentCompleteness(context);

    expect(gate.ok).toBe(false);
    expect(gate.violations.map((violation) => violation.code)).toContain("document.symlink-refused");
  });
});
