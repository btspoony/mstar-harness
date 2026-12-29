import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..", "..", "..");
const corpus = JSON.parse(
  readFileSync(join(root, ".agents/skills/skills-routing-eval/assets/routing-evals.json"), "utf8"),
) as { cases: Array<{ id: string; expected_route: string[]; must_have_artifacts: string[]; hard_fail_if: string[] }> };

const caseText = (id: string) => {
  const row = corpus.cases.find((entry) => entry.id === id);
  expect(row, `routing case ${id}`).toBeDefined();
  return JSON.stringify(row);
};

describe("V7 routing semantics", () => {
  test("Direct Contract is the default without mandatory lifecycle ceremony", () => {
    const text = caseText("direct-contract-single-write-track");
    expect(text).toContain("Goal Contract");
    expect(text).toContain("Pre-impl Falsifiers");
    expect(text).toContain("Locked Failing Black-Box Tests");
    expect(text).toContain("one bounded read-only `verifier`");
    expect(text).toContain("open `mstar-prepare`");
    expect(text).toContain("open `mstar-verification`");
    expect(text).toContain("one bounded read-only `verifier` on the host/session default model");
    expect(text).toContain("same-model locking never skips the verifier");
    expect(text).toContain("zero mandatory `store.db` / `plan run` / `sdd workspace` / `pm-acceptance.md`");
  });

  test("Coordination Ledger activates only for concurrent writers, stacked iterations, or recovery", () => {
    const text = caseText("coordination-ledger-multi-writer");
    expect(text).toContain("N >= 2");
    expect(text).toContain("path ownership");
    expect(text).toContain("interface splits");
    expect(text).toContain("merge order");
    expect(text).toContain("Steering Memos");
    expect(text).toContain("checkpoints");
    expect(text).toContain("no L3 QC bureaucracy");
  });

  test("Strict Review-Once gives PR-bot repositories zero local static seats", () => {
    const text = caseText("strict-review-once-pr-bot");
    expect(text).toContain("zero local static review seats");
    expect(text).toContain("Draft/Ready");
    expect(text).toContain("mstar-inspector");
    expect(text).toContain("prohibits local static re-review");
    expect(text).toContain("bot-fix deltas");
  });

  test("without a PR bot the single unified code-reviewer round is optional", () => {
    const text = caseText("strict-review-once-offline-optional");
    expect(text).toContain("one unified `code-reviewer`");
    expect(text).toContain("optional");
    expect(text).toContain("Scoring V2");
  });

  test("frontend visual delivery restores design skills, visual wiring and rendered-capture refusal", () => {
    const text = caseText("frontend-visual-delivery-chain");
    expect(text).toContain("mstar-design-md");
    expect(text).toContain("mstar-design-system");
    expect(text).toContain("prototype-handoff.md");
    expect(text).toContain("visual-delivery.md");
    expect(text).toContain("verification_surface: visual");
    expect(text).toContain("rendered prototype/base/CP");
    expect(text).toContain("--surface visual");
    expect(text).toContain("evidence-missing");
  });
});
