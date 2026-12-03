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
import { describe, expect, test } from "bun:test";
import { documentForPlan, type DocumentIdentityDTO } from "./store-read.js";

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
});
