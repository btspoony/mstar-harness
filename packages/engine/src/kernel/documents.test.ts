/**
 * documents.test.ts -- proof for Git-backed document discovery.
 *
 * The suite runs against the real module, the real path resolvers and real Git
 * checkouts in per-test temporary workspaces. No store, no mock filesystem.
 *
 * Run with `bun test packages/engine/src/kernel/documents.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import {
  getDocument,
  listDocuments,
  DocumentError,
  MAX_DOCUMENT_BYTES,
  type DocumentErrorCode,
  type DocumentFailure,
  type DocumentRef,
} from "./documents.js";
import type { StoreContext } from "./sqlite-runtime.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-documents-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function workspace(name: string): { context: StoreContext; root: string } {
  const root = realpathSync(mkdtempSync(join(ROOT, name)));
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  writeFileSync(join(root, ".mstarc"), "[config]\nknowledge_dir=docs/knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n");
  writeFileSync(join(root, ".gitignore"), ".mstar/\n");
  git(root, "init", "-q");
  git(root, "config", "user.name", "documents fixture");
  git(root, "config", "user.email", "documents@example.invalid");
  return { context: { harnessDir: harness }, root };
}

function writeDocument(root: string, relativePath: string, content: string): string {
  const absolute = join(root, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
  return absolute;
}

function commitAll(root: string): string {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "fixture", "--no-gpg-sign");
  return git(root, "rev-parse", "HEAD");
}

function refusalCode(context: StoreContext, ref: DocumentRef): DocumentErrorCode {
  try {
    getDocument(context, ref);
  } catch (error) {
    if (error instanceof DocumentError) return error.code;
    throw error;
  }
  throw new Error("expected DocumentError");
}

describe("listDocuments", () => {
  test("discovers knowledge, spec and ADR documents from the configured roots", () => {
    const { context, root } = workspace("roots");
    writeDocument(root, "docs/knowledge/pattern.md", "# Pattern\n");
    writeDocument(root, "docs/specs/architecture.md", "# Architecture\n");
    writeDocument(root, "docs/adr/proposed/decision.md", "# Decision\n");
    writeDocument(root, "docs/knowledge/README.md", "# Navigation\n");

    expect(listDocuments(context).map((document) => [document.rootKind, document.path])).toEqual([
      ["knowledge", "docs/knowledge/pattern.md"],
      ["specs", "docs/specs/architecture.md"],
      ["adr", "docs/adr/proposed/decision.md"],
    ]);
  });

  test("reports the Git commit the roots were read at and hashes the file bytes", () => {
    const { context, root } = workspace("git-facts");
    const absolute = writeDocument(root, "docs/knowledge/pattern.md", "# Pattern\n");
    const head = commitAll(root);

    const [document] = listDocuments(context, { rootKinds: ["knowledge"] });
    expect(document?.commit).toBe(head);
    expect(document?.sha256).toBe(createHash("sha256").update(readFileSync(absolute)).digest("hex"));
  });

  test("derives title, description, lifecycle and document kind from path and frontmatter", () => {
    const { context, root } = workspace("metadata");
    writeDocument(root, "docs/knowledge/declared.md", "---\ntitle: Declared title\ndescription: A short note.\nlifecycle: archived\n---\n\n# Body heading\n");
    writeDocument(root, "docs/knowledge/heading.md", "# Heading title\n");
    writeDocument(root, "docs/knowledge/plain-note.md", "no heading here\n");
    writeDocument(root, "docs/knowledge/guide.md", "---\ndocument_kind: guide\n---\n# Guide\n");
    writeDocument(root, "docs/specs/contract.md", "# Contract\n");

    const byPath = new Map(listDocuments(context).map((document) => [document.path, document]));
    expect(byPath.get("docs/knowledge/declared.md")).toMatchObject({
      title: "Declared title",
      description: "A short note.",
      lifecycle: "archived",
      documentKind: "knowledge",
    });
    expect(byPath.get("docs/knowledge/heading.md")?.title).toBe("Heading title");
    expect(byPath.get("docs/knowledge/heading.md")?.lifecycle).toBeUndefined();
    expect(byPath.get("docs/knowledge/plain-note.md")?.title).toBe("plain-note");
    expect(byPath.get("docs/knowledge/guide.md")?.documentKind).toBe("guide");
    expect(byPath.get("docs/specs/contract.md")?.documentKind).toBe("spec");
  });

  test("declares the iteration a compass belongs to, and reports unparseable frontmatter as unreadable", () => {
    const { context, root } = workspace("declared-iteration");
    writeDocument(root, "docs/knowledge/valid.md", "---\ntitle: Valid\n---\n\n# Valid\n");
    writeDocument(root, "docs/knowledge/broken-note.md", "---\ntitle: Broken\n\tindented: tab\n---\n\n# Broken\n");
    writeDocument(root, "docs/knowledge/release.md", "---\niteration_id: release-a\ndocument_kind: compass\n---\n\n# Release A\n");

    const failures: DocumentFailure[] = [];
    const documents = listDocuments(context, { rootKinds: ["knowledge"], onFailure: (failure) => failures.push(failure) });
    expect(documents.map((document) => document.path)).toEqual(["docs/knowledge/release.md", "docs/knowledge/valid.md"]);
    expect(documents.find((document) => document.path === "docs/knowledge/release.md")?.iterationId).toBe("release-a");
    expect(documents.find((document) => document.path === "docs/knowledge/valid.md")?.iterationId).toBeUndefined();
    expect(failures.map((failure) => [failure.path, failure.code])).toEqual([
      ["docs/knowledge/broken-note.md", "document.unreadable"],
    ]);
    expect(failures[0]?.message).toContain("frontmatter is not parseable");
    expect(failures[0]?.message).toContain("docs/knowledge/broken-note.md");
    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/knowledge/broken-note.md" })).toBe("document.unreadable");
  });

  test("reads a registered pointer the iteration root does not walk, and refuses one that leaves the harness", () => {
    const { context, root } = workspace("declared-compass");
    writeDocument(root, ".mstar/iterations/package/delivery-compass.md", "---\niteration_id: release-a\n---\n\n# Package compass\n");
    writeDocument(root, ".mstar/delivery-compass.md", "---\niteration_id: release-b\n---\n\n# Harness compass\n");

    const [discovered] = listDocuments(context, { rootKinds: ["iterations"] });
    expect(discovered).toMatchObject({ path: ".mstar/iterations/package/delivery-compass.md", iterationId: "release-a" });

    expect(getDocument(context, { rootKind: "iterations", path: "delivery-compass.md", declared: true })).toMatchObject({
      path: ".mstar/delivery-compass.md",
      iterationId: "release-b",
      documentKind: "compass",
      title: "Harness compass",
    });
    expect(refusalCode(context, { rootKind: "iterations", path: "absent.md", declared: true })).toBe("document.missing");
    expect(refusalCode(context, { rootKind: "iterations", path: "../outside.md", declared: true })).toBe("document.path-refused");
  });

  test("reads plans and iteration compass documents from their configured roots", () => {
    const { context, root } = workspace("process-roots");
    writeDocument(root, ".mstar/plans/sample-plan.md", "# Plan\n");
    writeDocument(root, ".mstar/iterations/iter-1/delivery-compass.md", "# Compass\n");
    writeDocument(root, ".mstar/iterations/iter-1/guides/how-to.md", "# How to\n");

    const documents = listDocuments(context, { rootKinds: ["plans", "iterations"] });
    expect(documents.map((document) => [document.path, document.documentKind])).toEqual([
      [".mstar/plans/sample-plan.md", "plan"],
      [".mstar/iterations/iter-1/delivery-compass.md", "compass"],
      [".mstar/iterations/iter-1/guides/how-to.md", "other"],
    ]);
    expect(documents.map((document) => document.commit)).toEqual([null, null, null]);
  });

  test("keeps a root declared outside the repository discoverable with no commit", () => {
    const { context, root } = workspace("external");
    const external = realpathSync(mkdtempSync(join(ROOT, "external-corpus-")));
    writeDocument(external, "notes/pattern.md", "# External pattern\n");
    writeFileSync(join(root, ".mstarc"), `[config]\nknowledge_dir=${external}\nspecs_dir=docs/specs\nadr_dir=docs/adr\n`);

    const [document] = listDocuments(context, { rootKinds: ["knowledge"] });
    expect(document?.commit).toBeNull();
    expect(document?.path).toBe(join(external, "notes/pattern.md"));
    expect(document?.title).toBe("External pattern");
    expect(getDocument(context, { rootKind: "knowledge", path: document!.path }).sha256).toBe(document!.sha256);
  });

  test("orders documents deterministically and reports symlinked entries instead of vanishing", () => {
    const { context, root } = workspace("ordering");
    writeDocument(root, "docs/knowledge/zeta.md", "# Zeta\n");
    writeDocument(root, "docs/knowledge/alpha.md", "# Alpha\n");
    writeDocument(root, "docs/knowledge/nested/beta.md", "# Beta\n");
    writeDocument(root, "docs/knowledge/index.md", "# Index\n");
    writeDocument(root, "docs/specs/spec.md", "# Spec\n");
    symlinkSync(join(root, "docs/knowledge/alpha.md"), join(root, "docs/knowledge/linked.md"));

    const failures: DocumentFailure[] = [];
    expect(listDocuments(context, { onFailure: (failure) => failures.push(failure) }).map((document) => document.path)).toEqual([
      "docs/knowledge/alpha.md",
      "docs/knowledge/nested/beta.md",
      "docs/knowledge/zeta.md",
      "docs/specs/spec.md",
    ]);
    expect(failures.map((failure) => [failure.rootKind, failure.path, failure.code])).toEqual([
      ["knowledge", "docs/knowledge/linked.md", "document.symlink-refused"],
    ]);
  });

  test("reports a non-regular corpus entry instead of dropping it", () => {
    const { context, root } = workspace("non-regular");
    writeDocument(root, "docs/knowledge/pattern.md", "# Pattern\n");
    execFileSync("mkfifo", [join(root, "docs/knowledge/pipe.md")]);

    const failures: DocumentFailure[] = [];
    expect(listDocuments(context, { rootKinds: ["knowledge"], onFailure: (failure) => failures.push(failure) }).map((document) => document.path)).toEqual([
      "docs/knowledge/pattern.md",
    ]);
    expect(failures.map((failure) => [failure.path, failure.code])).toEqual([["docs/knowledge/pipe.md", "document.unreadable"]]);
  });

  test("refuses a document larger than the read bound instead of loading it whole", () => {
    const { context, root } = workspace("oversize");
    writeDocument(root, "docs/knowledge/small.md", "# Small\n");
    writeFileSync(join(root, "docs/knowledge/huge.md"), Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x61));

    const failures: DocumentFailure[] = [];
    expect(listDocuments(context, { rootKinds: ["knowledge"], onFailure: (failure) => failures.push(failure) }).map((document) => document.path)).toEqual([
      "docs/knowledge/small.md",
    ]);
    expect(failures.map((failure) => [failure.path, failure.code])).toEqual([["docs/knowledge/huge.md", "document.unreadable"]]);
    expect(failures[0]?.message).toContain(String(MAX_DOCUMENT_BYTES));
    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/knowledge/huge.md" })).toBe("document.unreadable");
  });

  test("reports a failing Git probe instead of labelling the document untracked", () => {
    const { context, root } = workspace("probe-failure");
    const absolute = writeDocument(root, "docs/knowledge/pattern.md", "# Pattern\n");
    commitAll(root);
    writeFileSync(join(root, ".git", "index"), "not a git index");

    const failures: DocumentFailure[] = [];
    const [document] = listDocuments(context, { rootKinds: ["knowledge"], onFailure: (failure) => failures.push(failure) });
    expect(document?.commit).toBeNull();
    expect(document?.sha256).toBe(createHash("sha256").update(readFileSync(absolute)).digest("hex"));
    expect(failures.map((failure) => [failure.rootKind, failure.path, failure.code])).toEqual([
      ["knowledge", realpathSync(join(root, "docs/knowledge")), "document.unreadable"],
    ]);
    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/knowledge/pattern.md" })).toBe("document.unreadable");
  });

  test("never labels a process-only root with a commit, even when Git tracks it", () => {
    const { context, root } = workspace("tracked-process-root");
    rmSync(join(root, ".gitignore"));
    writeDocument(root, ".mstar/plans/sample-plan.md", "# Plan\n");
    commitAll(root);
    expect(git(root, "ls-files", ".mstar/plans/sample-plan.md")).toBe(".mstar/plans/sample-plan.md");

    expect(listDocuments(context, { rootKinds: ["plans"] }).map((document) => [document.path, document.commit])).toEqual([
      [".mstar/plans/sample-plan.md", null],
    ]);
  });

  test("keeps a dirty leading-whitespace path out of the commit label", () => {
    const { context, root } = workspace("whitespace-labels");
    writeFileSync(join(root, ".mstarc"), "[config]\nspecs_dir=.\nknowledge_dir=docs/knowledge\nadr_dir=docs/adr\n");
    writeDocument(root, " a.md", "# A\n");
    writeDocument(root, " b.md", "# B\n");
    const head = commitAll(root);
    writeDocument(root, " b.md", "# B changed\n");

    const commits = new Map(listDocuments(context, { rootKinds: ["specs"] }).map((document) => [document.path, document.commit]));
    expect(commits.get(" a.md")).toBe(head);
    expect(commits.get(" b.md")).toBeNull();
  });

  test("sees an edit without any registration step and labels only committed, clean bytes", () => {
    const { context, root } = workspace("edits");
    writeDocument(root, "docs/knowledge/pattern.md", "# First\n");
    expect(listDocuments(context, { rootKinds: ["knowledge"] })[0]?.commit).toBeNull();

    const head = commitAll(root);
    const committed = listDocuments(context, { rootKinds: ["knowledge"] })[0]!;
    expect(committed.title).toBe("First");
    expect(committed.commit).toBe(head);

    writeDocument(root, "docs/knowledge/pattern.md", "# Second\n");
    const edited = listDocuments(context, { rootKinds: ["knowledge"] })[0]!;
    expect(edited.title).toBe("Second");
    expect(edited.commit).toBeNull();
    expect(edited.sha256).not.toBe(committed.sha256);
  });

  test("follows a move and a delete inside the same root without any registration step", () => {
    const { context, root } = workspace("transitions");
    const listed = () => listDocuments(context, { rootKinds: ["knowledge"] }).map((document) => document.path);
    writeDocument(root, "docs/knowledge/pattern.md", "# Pattern\n");
    expect(listed()).toEqual(["docs/knowledge/pattern.md"]);

    renameSync(join(root, "docs/knowledge/pattern.md"), join(root, "docs/knowledge/moved.md"));
    expect(listed()).toEqual(["docs/knowledge/moved.md"]);

    rmSync(join(root, "docs/knowledge/moved.md"));
    expect(listed()).toEqual([]);
  });
});

describe("getDocument", () => {
  test("returns parsed frontmatter and body for a discovered document", () => {
    const { context, root } = workspace("detail");
    writeDocument(root, "docs/knowledge/pattern.md", "---\ntitle: Declared\ntags:\n  - one\n---\n\nBody line\n");

    const detail = getDocument(context, { rootKind: "knowledge", path: "docs/knowledge/pattern.md" });
    expect(detail.title).toBe("Declared");
    expect(detail.frontmatter["tags"]).toEqual(["one"]);
    expect(detail.body).toContain("Body line");
    expect(detail.body).not.toContain("title: Declared");
  });

  test("refuses a missing file or missing root with document.missing", () => {
    const { context, root } = workspace("missing");
    writeDocument(root, "docs/knowledge/real.md", "# Real\n");

    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/knowledge/absent.md" })).toBe("document.missing");
    expect(refusalCode(context, { rootKind: "specs", path: "docs/specs/absent.md" })).toBe("document.missing");
  });

  test("refuses a symlink instead of following it", () => {
    const { context, root } = workspace("symlink");
    writeDocument(root, "docs/knowledge/real.md", "# Real\n");
    symlinkSync(join(root, "docs/knowledge/real.md"), join(root, "docs/knowledge/linked.md"));

    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/knowledge/linked.md" })).toBe("document.symlink-refused");
  });

  test("refuses a symlinked root and a symlinked directory inside the root", () => {
    const { context, root } = workspace("symlinked-components");
    writeDocument(root, "docs/knowledge/real.md", "# Real\n");
    writeDocument(root, "docs/knowledge/nested/real/deep.md", "# Deep\n");
    symlinkSync(join(root, "docs/knowledge/nested"), join(root, "docs/knowledge/alias"));

    expect(listDocuments(context, { rootKinds: ["knowledge"] }).map((document) => document.path)).toEqual([
      "docs/knowledge/nested/real/deep.md",
      "docs/knowledge/real.md",
    ]);
    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/knowledge/alias/real/deep.md" })).toBe("document.symlink-refused");

    const external = realpathSync(mkdtempSync(join(ROOT, "symlinked-root-")));
    writeDocument(external, "pattern.md", "# Pattern\n");
    symlinkSync(external, join(root, "docs/linked-knowledge"));
    writeFileSync(join(root, ".mstarc"), "[config]\nknowledge_dir=docs/linked-knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n");

    expect(listDocuments(context, { rootKinds: ["knowledge"] })).toEqual([]);
    expect(refusalCode(context, { rootKind: "knowledge", path: join(external, "pattern.md") })).toBe("document.symlink-refused");
  });

  test("round-trips a listed path with outer whitespace", () => {
    const { context, root } = workspace("round-trip");
    writeFileSync(join(root, ".mstarc"), "[config]\nspecs_dir=.\nknowledge_dir=docs/knowledge\nadr_dir=docs/adr\n");
    writeDocument(root, " spaced.md", "# Spaced\n");

    const [document] = listDocuments(context, { rootKinds: ["specs"] });
    expect(document?.path).toBe(" spaced.md");
    expect(getDocument(context, { rootKind: "specs", path: document!.path })).toMatchObject({ path: " spaced.md", title: "Spaced" });
  });

  test("refuses a path outside the referenced root", () => {
    const { context, root } = workspace("escape");
    writeDocument(root, "docs/knowledge/real.md", "# Real\n");
    writeDocument(root, "docs/specs/contract.md", "# Contract\n");

    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/specs/contract.md" })).toBe("document.path-refused");
    expect(refusalCode(context, { rootKind: "knowledge", path: "docs/knowledge/../../outside.md" })).toBe("document.path-refused");
    expect(refusalCode(context, { rootKind: "knowledge", path: "" })).toBe("document.path-refused");
  });
});

describe("listDocuments across checkouts", () => {
  test("follows the linked checkout for tracked roots and keeps process roots at the control harness", () => {
    const { context, root: main } = workspace("linked-checkout");
    writeDocument(main, "docs/knowledge/main-note.md", "# Main note\n");
    writeDocument(main, "docs/specs/main-spec.md", "# Main spec\n");
    writeDocument(main, "docs/adr/proposed/main-decision.md", "# Main decision\n");
    writeDocument(main, ".mstar/plans/main-plan.md", "# Main plan\n");
    commitAll(main);

    const linked = join(main, ".worktrees", "feat");
    git(main, "worktree", "add", "-q", "-b", "feat", linked);
    rmSync(join(linked, "docs/knowledge/main-note.md"));
    rmSync(join(linked, "docs/specs/main-spec.md"));
    rmSync(join(linked, "docs/adr/proposed/main-decision.md"));
    writeDocument(linked, "docs/knowledge/linked-note.md", "# Linked note\n");
    writeDocument(linked, "docs/specs/linked-spec.md", "# Linked spec\n");
    writeDocument(linked, "docs/adr/proposed/linked-decision.md", "# Linked decision\n");
    writeDocument(linked, ".mstar/plans/linked-plan.md", "# Linked plan\n");
    const linkedHead = commitAll(linked);

    const linkedContext: StoreContext = { harnessDir: context.harnessDir, checkoutRoot: linked };
    const tracked = listDocuments(linkedContext, { rootKinds: ["knowledge", "specs", "adr"] });
    expect(tracked.map((document) => [document.rootKind, document.path])).toEqual([
      ["knowledge", "docs/knowledge/linked-note.md"],
      ["specs", "docs/specs/linked-spec.md"],
      ["adr", "docs/adr/proposed/linked-decision.md"],
    ]);
    expect(tracked.map((document) => document.commit)).toEqual([linkedHead, linkedHead, linkedHead]);

    const linkedPlans = listDocuments(linkedContext, { rootKinds: ["plans"] });
    expect(linkedPlans.map((document) => [document.path, document.commit])).toEqual([
      [".mstar/plans/main-plan.md", null],
    ]);
  });

  test("keeps the control repository's corpora for another repository's checkout", () => {
    const { context, root: main } = workspace("foreign-checkout");
    writeDocument(main, "docs/knowledge/main-note.md", "# Main note\n");
    const mainHead = commitAll(main);

    const other = realpathSync(mkdtempSync(join(ROOT, "foreign-")));
    git(other, "init", "-q");
    git(other, "config", "user.name", "documents fixture");
    git(other, "config", "user.email", "documents@example.invalid");
    writeDocument(other, "docs/knowledge/other-note.md", "# Other note\n");
    commitAll(other);

    const foreignContext: StoreContext = { harnessDir: context.harnessDir, checkoutRoot: other };
    const documents = listDocuments(foreignContext, { rootKinds: ["knowledge"] });
    expect(documents.map((document) => [document.path, document.commit])).toEqual([
      ["docs/knowledge/main-note.md", mainHead],
    ]);
  });

  test("keeps a tracked result Git ignores in the linked checkout at the control checkout", () => {
    const { context, root: main } = workspace("ignored-linked-result");
    writeDocument(main, "docs/knowledge/main-note.md", "# Main note\n");
    const mainHead = commitAll(main);

    const linked = join(main, "linked");
    git(main, "worktree", "add", "-q", "-b", "ignored-fixture", linked);
    writeFileSync(join(linked, ".gitignore"), ".mstar/\ndocs/knowledge/\n");
    writeDocument(linked, "docs/knowledge/linked-note.md", "# Linked note\n");

    const documents = listDocuments({ harnessDir: context.harnessDir, checkoutRoot: linked }, { rootKinds: ["knowledge"] });
    expect(documents.map((document) => [document.path, document.commit])).toEqual([
      ["docs/knowledge/main-note.md", mainHead],
    ]);
  });

  test("anchors a nested harness's corpora at the repository root, not beside the harness", () => {
    const { root: main } = workspace("nested-harness");
    const harness = join(main, "runtime", "harness");
    mkdirSync(harness, { recursive: true });
    writeDocument(main, ".agents/knowledge/nested-note.md", "# Nested note\n");
    writeDocument(main, "runtime/.agents/knowledge/wrong-place.md", "# Wrong place\n");
    const head = commitAll(main);

    const documents = listDocuments({ harnessDir: harness }, { rootKinds: ["knowledge"] });
    expect(documents.map((document) => [document.path, document.commit])).toEqual([
      [".agents/knowledge/nested-note.md", head],
    ]);
    expect(getDocument({ harnessDir: harness }, { rootKind: "knowledge", path: ".agents/knowledge/nested-note.md" }).title).toBe("Nested note");
  });
});
