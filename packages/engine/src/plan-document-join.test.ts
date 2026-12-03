/**
 * plan-document-join.test.ts -- proof that an execution plan joins the document
 * its own Git path names, never a same-named file.
 *
 * Document identity is the repository-relative path, so two plans called
 * `delivery.md` in different directories are different documents. A plan's frozen
 * input names the real one; without a pin only an unambiguous id may answer, and
 * a shared file name is never proof.
 *
 * Run with `bun test packages/engine/src/plan-document-join.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { documentForPlan, planDocumentFor, registeredPlanDocument, type DocumentIdentityDTO } from "./store-read.js";
import type { StoreContext } from "./store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-plan-join-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/** A temp checkout whose harness holds a real plans root. */
function workspace(name: string): { context: StoreContext; root: string } {
  const root = realpathSync(mkdtempSync(join(ROOT, name)));
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  writeFileSync(join(root, ".gitignore"), ".mstar/\n");
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  return { context: { harnessDir: harness }, root };
}

function writePlan(context: StoreContext, relative: string, title: string): void {
  const absolute = join(context.harnessDir, relative);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, `---\nplan_id: ${title}\ntitle: ${title}\nstatus: Todo\n---\n\n# ${title}\n`);
}

const COMMIT = "c".repeat(40);

function document(path: string, sha256: string, title: string): DocumentIdentityDTO {
  return { path, commit: COMMIT, sha256, title, documentKind: "plan" };
}

const DRAFT = document("docs/plans/drafts/delivery.md", "1".repeat(64), "Draft delivery");
const SHIPPED = document("docs/plans/shipped/delivery.md", "2".repeat(64), "Shipped delivery");
const CANDIDATES = [DRAFT, SHIPPED].sort((left, right) => (left.path < right.path ? -1 : 1));

describe("execution plan document join", () => {
  test("the frozen input path selects the plan's own document among duplicate file names", () => {
    expect(documentForPlan(CANDIDATES, SHIPPED.path)).toEqual(SHIPPED);
    expect(documentForPlan(CANDIDATES, DRAFT.path)).toEqual(DRAFT);
  });

  test("a shared file name without a frozen path is not guessed", () => {
    expect(documentForPlan(CANDIDATES, null)).toBeNull();
  });

  test("an unambiguous plan id answers without a pin", () => {
    expect(documentForPlan([SHIPPED], null)).toEqual(SHIPPED);
  });

  test("a frozen path that no discovered document holds is an explicit absence", () => {
    expect(documentForPlan(CANDIDATES, "docs/plans/removed/delivery.md")).toBeNull();
    expect(documentForPlan(undefined, SHIPPED.path)).toBeNull();
  });

  test("a registered plan file resolves its own document among duplicate basenames", () => {
    const { context } = workspace("duplicate");
    writePlan(context, "plans/drafts/delivery.md", "Draft delivery");
    writePlan(context, "plans/shipped/delivery.md", "Shipped delivery");

    const shipped = registeredPlanDocument(context, "plans/shipped/delivery.md");
    const draft = registeredPlanDocument(context, "plans/drafts/delivery.md");

    expect(shipped?.title).toBe("Shipped delivery");
    expect(draft?.title).toBe("Draft delivery");
    expect(shipped?.sha256).not.toBe(draft?.sha256);
    // Discovery indexes both by basename; the registered path is what tells them apart.
    expect(documentForPlan([draft!, shipped!], null)).toBeNull();
  });

  test("a process-local plan resolves from its registered file even with no Git-backed pin", () => {
    const { context } = workspace("process-local");
    writePlan(context, "plans/local-only.md", "Local only");

    const document = registeredPlanDocument(context, "plans/local-only.md");

    expect(document?.title).toBe("Local only");
    // Untracked: the plan is not Git-proven, and no pin is consulted to find it.
    expect(document?.commit).toBeNull();
  });

  test("a registered file outside the plans root answers absence instead of another document", () => {
    const { context } = workspace("outside");
    writePlan(context, "plans/real.md", "Real");

    expect(registeredPlanDocument(context, "docs/readme.md")).toBeNull();
    expect(registeredPlanDocument(context, "plans/missing.md")).toBeNull();
  });

  test("a deleted registered plan file stays absent instead of adopting another same-named plan", () => {
    const { context } = workspace("deleted-registered");
    writePlan(context, "plans/shipped/delivery.md", "Shipped delivery");
    const shipped = registeredPlanDocument(context, "plans/shipped/delivery.md");
    expect(shipped).not.toBeNull();

    // The plan registered `plans/drafts/delivery.md`, which no longer exists; shipped.md shares its basename.
    expect(planDocumentFor(context, [shipped as DocumentIdentityDTO], "plans/drafts/delivery.md")).toBeNull();
    // Without a registered path the single candidate may still answer (id-only fallback).
    expect(planDocumentFor(context, [shipped as DocumentIdentityDTO], undefined)).toEqual(shipped as DocumentIdentityDTO);
  });
});
