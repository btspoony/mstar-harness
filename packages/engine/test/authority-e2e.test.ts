/**
 * authority-e2e.test.ts -- direct Git authority, end to end.
 *
 * One real temporary Git repository proves the authority inputs a checkout
 * supplies without registration: `listDocuments`/`getDocument` read tracked
 * knowledge, spec and ADR documents straight from the working tree and report
 * the commit they were admitted at, and a Git input pin freezes and re-verifies
 * exactly one commit/path. The planboard grammar validates its captured
 * pointer without any store.
 *
 * Run with `bun test packages/engine/test/authority-e2e.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { getDocument, listDocuments } from "../src/documents.js";
import { freezeGitInputs, verifyGitInputPin } from "../src/git-input-pin.js";
import { PLANBOARD_FILE, checkPlanboard, parsePlanboard } from "../src/planboard.js";
import type { StoreContext } from "../src/store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-authority-e2e-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function write(root: string, relativePath: string, content: string): void {
  const absolute = join(root, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function commitAll(root: string, message: string): string {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message, "--no-gpg-sign");
  return git(root, "rev-parse", "HEAD");
}

/** A real repository whose tracked knowledge, spec and ADR documents live under declared roots. */
function repository(name: string): { context: StoreContext; root: string } {
  const root = realpathSync(mkdtempSync(join(ROOT, name)));
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  write(root, ".mstarc", "[config]\nknowledge_dir=docs/knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n");
  write(root, ".gitignore", ".mstar/\n");
  write(root, "docs/knowledge/authority.md", "# Authority\n");
  write(root, "docs/specs/architecture.md", "# Architecture\n");
  write(root, "docs/adr/proposed/decision.md", "# Decision\n");
  git(root, "init", "-q");
  git(root, "config", "user.name", "authority fixture");
  git(root, "config", "user.email", "authority@example.invalid");
  return { context: { harnessDir }, root };
}

describe("direct document discovery", () => {
  test("reads tracked knowledge, spec and ADR documents at the admitted commit", () => {
    const { context, root } = repository("discovery");
    const head = commitAll(root, "seed the corpus");

    expect(listDocuments(context).map(({ rootKind, path, commit }) => ({ rootKind, path, commit }))).toEqual([
      { rootKind: "knowledge", path: "docs/knowledge/authority.md", commit: head },
      { rootKind: "specs", path: "docs/specs/architecture.md", commit: head },
      { rootKind: "adr", path: "docs/adr/proposed/decision.md", commit: head },
    ]);
  });

  test("an unregistered edit is visible, and committing it moves the reported commit", () => {
    const { context, root } = repository("edit");
    const admitted = commitAll(root, "seed the corpus");
    const knowledge = { rootKind: "knowledge" as const, path: "docs/knowledge/authority.md" };
    const before = getDocument(context, knowledge);

    write(
      root,
      "docs/knowledge/authority.md",
      "---\ndescription: edited in the working tree\n---\n\n# Edited authority\n\nDiscovery reads this edit with no registration step.\n",
    );

    const after = getDocument(context, knowledge);
    expect(after.title).toBe("Edited authority");
    expect(after.description).toBe("edited in the working tree");
    expect(after.body).toContain("Discovery reads this edit with no registration step.");
    expect(after.sha256).not.toBe(before.sha256);
    expect(after.commit).toBeNull();
    expect(listDocuments(context, { rootKinds: ["knowledge"] }).map(({ path, title, sha256 }) => ({ path, title, sha256 }))).toEqual([
      { path: "docs/knowledge/authority.md", title: "Edited authority", sha256: after.sha256 },
    ]);
    // Only the edited document left its admitted commit; the untouched roots still report it.
    expect(listDocuments(context, { rootKinds: ["specs"] }).map(({ commit }) => commit)).toEqual([admitted]);

    const committed = commitAll(root, "record the edit");
    const admittedAgain = getDocument(context, knowledge);
    expect(admittedAgain.commit).toBe(committed);
    expect(admittedAgain.sha256).toBe(after.sha256);
    expect(admittedAgain.body).toBe(after.body);
  });
});

describe("Git input pins", () => {
  test("freeze and verify one admitted commit/path, and verify it after later edits and commits", () => {
    const { root } = repository("pin");
    const spec = "docs/specs/architecture.md";
    const admitted = commitAll(root, "admit the spec");

    const pin = freezeGitInputs(root, [spec], admitted);
    expect(pin.commit).toBe(admitted);
    expect(pin.inputs.map((input) => input.path)).toEqual([spec]);
    expect(pin.inputs[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyGitInputPin(root, pin)).toEqual({ state: "ok" });

    // The pin reads the frozen blob: the working tree and later commits never invalidate it.
    write(root, spec, "# Architecture\n\nThe working tree moved on.\n");
    expect(verifyGitInputPin(root, pin)).toEqual({ state: "ok" });
    const next = commitAll(root, "move the spec on");
    expect(verifyGitInputPin(root, pin)).toEqual({ state: "ok" });

    const advanced = freezeGitInputs(root, [spec], next);
    expect(advanced.commit).toBe(next);
    expect(advanced.inputs.map((input) => input.path)).toEqual([spec]);
    expect(advanced.inputs[0]?.sha256).not.toBe(pin.inputs[0]?.sha256);
    expect(verifyGitInputPin(root, advanced)).toEqual({ state: "ok" });
  });
});

describe("planboard pointers", () => {
  test("a captured pointer parses, and the board reader rejects a malformed pointer line", async () => {
    const parsed = parsePlanboard(
      [
        "review_after: 2099-01-01",
        "## Captured",
        "- I-000001 \u2014 unblocks the direct-discovery proof",
        "## Candidates",
        "- ? later evidence \u2014 docs/specs/architecture.md",
      ].join("\n"),
    );
    expect(parsed.findings).toEqual([]);
    expect(parsed.issues).toEqual([{ line: 3, id: "I-000001", reason: "unblocks the direct-discovery proof" }]);
    expect(parsed.candidates).toEqual([{ line: 5, candidate: "later evidence", evidence: "docs/specs/architecture.md" }]);

    const harnessDir = join(ROOT, "planboard", ".mstar");
    mkdirSync(harnessDir, { recursive: true });
    writeFileSync(
      join(harnessDir, PLANBOARD_FILE),
      ["review_after: 2099-01-01", "## Captured", "- [ ] I-000001 \u2014 todo"].join("\n"),
    );
    const findings = await checkPlanboard({ harnessDir });
    expect(findings.path).toBe(join(harnessDir, PLANBOARD_FILE));
    expect(findings.captured).toEqual([]);
    expect(findings.findings.map(({ code, line }) => ({ code, line }))).toEqual([{ code: "malformed", line: 3 }]);
  });
});
