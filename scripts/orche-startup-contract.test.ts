/**
 * scripts/orche-startup-contract.test.ts — the `orche` pack's host-page selection.
 *
 * Contract: skills/orche/SKILL.md § References. A unit selects exactly one host
 * page, and the pages the host bundles ship are exactly the ones the card
 * routes to. A dangling route or an orphaned page is a broken install.
 *
 * This is shipped-asset evidence, not model routing or live-host behavior.
 *
 * Run: bun test scripts/orche-startup-contract.test.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CARD_REL = "skills/orche/SKILL.md";
const REF_DIR_REL = "skills/orche/references";

type Row = { condition: string; page: string };

/** Rows of the card's `## References` table — the host signal an agent keys on.
 *  see skills/orche/SKILL.md */
function referenceRows(card: string): Row[] {
  const rows: Row[] = [];
  for (const line of card.split("\n")) {
    if (!line.startsWith("|") || !line.includes("references/")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    rows.push({ condition: cells[1] ?? "", page: cells[2] ?? "" });
  }
  return rows;
}

const rows = referenceRows(readFileSync(join(ROOT, CARD_REL), "utf8"));
const shipped = readdirSync(join(ROOT, REF_DIR_REL))
  .filter((name) => name.endsWith(".md"))
  .sort();

describe("orche pack selection", () => {
  test("every routed page ships and every shipped page is routed", () => {
    expect(rows.length).toBeGreaterThan(0);
    const routed = rows
      .map((row) => {
        expect(row.page).toMatch(/^`references\/[a-z0-9-]+\.md`$/);
        return row.page.replaceAll("`", "").replace("references/", "");
      })
      .sort();
    expect(routed).toEqual(shipped);
  });

  test("every host signal routes to the single channel contract and is claimed once", () => {
    const hostRows = rows.filter((row) => row.condition.includes("`host-"));
    expect(hostRows).toHaveLength(1);
    const found = hostRows[0]!.condition.match(/`host-[a-z0-9-]+`/g) ?? [];
    expect(found.sort()).toEqual(["`host-herdr`", "`host-herdr-core`", "`host-orca`", "`host-rex`", "`host-tern`", "`host-tmux`"].sort());
    expect(hostRows[0]!.page).toBe("`references/channel.md`");
  });

  test("non-host rows route only the report, wish-handoff, dispatch, anchor and carriers closure tokens", () => {
    const nonHost = rows.filter((row) => !row.condition.includes("`host-"));
    expect(nonHost.map((row) => row.page).sort()).toEqual([
      "`references/anchor-prepare.md`",
      "`references/carriers.md`",
      "`references/dispatch.md`",
      "`references/report.md`",
      "`references/wish-handoff.md`",
    ]);
    expect(nonHost.find((row) => row.page === "`references/report.md`")?.condition).toContain("`report`");
    expect(nonHost.find((row) => row.page === "`references/wish-handoff.md`")?.condition).toContain("`wish`");
    expect(nonHost.find((row) => row.page === "`references/dispatch.md`")?.condition).toContain("`dispatch`");
    expect(nonHost.find((row) => row.page === "`references/anchor-prepare.md`")?.condition).toContain("`anchor`");
    expect(nonHost.find((row) => row.page === "`references/carriers.md`")?.condition).toContain("`carriers`");
  });
});

// see skills/orche/references/anchor-prepare.md, skills/mstar-prepare/SKILL.md,
// skills/mgr/SKILL.md, skills/mstar-dispatch-gates/SKILL.md
describe("orche anchor-prepare and bounded prototyper contract", () => {
  const readDoc = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
  const orcheCard = readDoc("skills/orche/SKILL.md");
  const anchorPrepare = readDoc("skills/orche/references/anchor-prepare.md");
  const wishHandoff = readDoc("skills/orche/references/wish-handoff.md");
  const dispatch = readDoc("skills/orche/references/dispatch.md");
  const mgrSkill = readDoc("skills/mgr/SKILL.md");
  const dispatchGates = readDoc("skills/mstar-dispatch-gates/SKILL.md");
  const prepareSkill = readDoc("skills/mstar-prepare/SKILL.md");

  test("mstar-prepare declares Layer 3 lifecycle independence and splits upstream anchor from plan lock", () => {
    expect(prepareSkill).toContain("Lifecycle-independent (Layer 3 pure domain method)");
    expect(prepareSkill).toMatch(/Upstream Anchor Framing/i);
    expect(prepareSkill).toMatch(/Downstream Plan-Lock Binding/i);
    expect(prepareSkill).toContain("{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}");
  });

  test("anchor-prepare defines adaptive 3-stage flow, heuristic trigger, dual orchestration and revision loop", () => {
    expect(orcheCard).toMatch(/references\/anchor-prepare\.md=anchor/);
    expect(orcheCard).toMatch(/wish -> \[anchor\/prototype\] -> handoff/);
    expect(anchorPrepare).toMatch(/wish -> \[anchor\/prototype\] -> handoff/);
    expect(anchorPrepare).toMatch(/prototyper/i);
    expect(anchorPrepare).toMatch(/mstar roles direct --request-kind prototype --mode writable/);
    expect(anchorPrepare).toMatch(/\{NOTES_DIR\}\/YYYY-MM-DD\/<slug>\/prototypes\//);
    expect(anchorPrepare).toMatch(/Pure docs, narrow fixes, or internal refactors/i);
    expect(anchorPrepare).toMatch(/blind `verifier` pre-check/i);
    expect(anchorPrepare).toMatch(/p1 -> p2 -> confirmed pN/);
    expect(anchorPrepare).toMatch(/r1->r2/);
  });

  test("wish-handoff and dispatch forward confirmed Anchor Bundle pointers", () => {
    for (const doc of [wishHandoff, dispatch]) {
      expect(doc).toContain("anchor_dir");
      expect(doc).toContain("goal_contract_path");
      expect(doc).toContain("prototype_path");
    }
    expect(wishHandoff).toContain("references/anchor-prepare.md");
    expect(dispatch).toContain("references/anchor-prepare.md");
  });

  test("Layer 0 dispatch-gates and mgr preserve zero product/store writes while enabling bounded prototype orchestration", () => {
    const orcheRow = dispatchGates
      .split("\n")
      .find((line) => line.startsWith("| `orche` |"));
    const mgrRow = dispatchGates
      .split("\n")
      .find((line) => line.startsWith("| `mgr` |"));
    expect(orcheRow).toBeDefined();
    expect(mgrRow).toBeDefined();
    const orcheCells = (orcheRow ?? "").split("|").map((cell) => cell.trim());
    expect(orcheCells[2]).toMatch(/bounded `drt` `prototyper`/i);
    expect(orcheCells[2]).toMatch(/gitignored `\{NOTES_DIR\}\/YYYY-MM-DD\/<slug>\/prototypes\/`/);
    expect(orcheCells.slice(3, 7)).toEqual([
      "no",
      "no",
      "yes (repo-scoped only: owner instruction/confirmed steering/portfolio triage)",
      "no",
    ]);
    expect(mgrRow).toMatch(/multi-screen prototype \+ blind `verifier` pre-check/i);
    expect(mgrSkill).toMatch(/Multi-screen prototype pre-check/i);
    expect(mgrSkill).toMatch(/gitignored `\{NOTES_DIR\}\/YYYY-MM-DD\/<slug>\/prototypes\/`/);
  });
});

/** Section body starting at `## <heading>` and ending before the next `## ` heading.
 *  see skills/mstar-roles/references/project-manager/pr-delivery.md */
function markdownSection(doc: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startMatch = new RegExp(`^${escaped}\\b[^\\n]*$`, "m").exec(doc);
  expect(startMatch, `missing section heading ${heading}`).not.toBeNull();
  const start = startMatch!.index;
  const headingLineEnd = doc.indexOf("\n", start);
  if (headingLineEnd === -1) return doc.slice(start);
  const rest = doc.slice(headingLineEnd + 1);
  const nextHeading = /^## /m.exec(rest);
  return nextHeading === null
    ? doc.slice(start)
    : doc.slice(start, headingLineEnd + 1 + nextHeading.index);
}

// see skills/orche/SKILL.md, skills/orche/references/wish-handoff.md, skills/mstar-dispatch-gates/SKILL.md,
// skills/mstar-harness-core/references/entry-contract.md, skills/mstar-roles/references/project-manager/pr-delivery.md, AGENTS.md
describe("orche opt-in Owner-delegated PR Merge Sign-Off contract", () => {
  const readDoc = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
  const orcheCard = readDoc("skills/orche/SKILL.md");
  const wishHandoff = readDoc("skills/orche/references/wish-handoff.md");
  const dispatchGates = readDoc("skills/mstar-dispatch-gates/SKILL.md");
  const entryContract = readDoc("skills/mstar-harness-core/references/entry-contract.md");
  const prDelivery = readDoc("skills/mstar-roles/references/project-manager/pr-delivery.md");
  const agentsMd = readDoc("AGENTS.md");

  test("orche defaults to no PR merge sign-off and requires explicit opt-in Owner delegation at startup", () => {
    expect(orcheCard).toMatch(/\bdenied by default\b/i);
    expect(orcheCard).toMatch(/\bask\b[^\n]*Owner[^\n]*delegate[^\n]*PR Merge/i);
    expect(orcheCard).toMatch(/\bnever\b[^\n]*silent\b/i);
    expect(orcheCard).toMatch(/\bexact PR\b[^\n]*\bhead SHA\b/i);
    expect(orcheCard).toMatch(/\bmstar pr merge-gate\b/);
    expect(orcheCard).toMatch(/\bNever\b[^\n]*plan\/execution rows[^\n]*Done/i);
    expect(orcheCard).toMatch(/\bNever\b[^\n]*Done, or merge\b/i);

    expect(wishHandoff).toMatch(/\bdefault\b[^\n]*denies[^\n]*PR merge sign-off/i);
    expect(wishHandoff).toMatch(/\bask\b[^\n]*Owner[^\n]*delegate[^\n]*PR Merge/i);
    expect(wishHandoff).toContain("pr_merge_signoff_delegated: owner-opted-in");
    expect(wishHandoff).toMatch(/\bexact PR\b[^\n]*\bhead SHA\b/i);
    expect(wishHandoff).toMatch(/\bmstar pr merge-gate\b/);
    expect(wishHandoff).toMatch(/\bno\b[^\n]*store\.db[^\n]*Done[^\n]*`git merge`\/`gh pr merge`/i);
  });

  test("dispatch-gates, entry-contract, pr-delivery and AGENTS.md align on opt-in delegation and deterministic gates", () => {
    const orcheRow = dispatchGates
      .split("\n")
      .find((line) => line.startsWith("| `orche` |"));
    expect(orcheRow).toBeDefined();
    const cells = (orcheRow ?? "").split("|").map((cell) => cell.trim());
    expect(cells.slice(3, 7)).toEqual([
      "no",
      "no",
      "yes (repo-scoped only: owner instruction/confirmed steering/portfolio triage)",
      "no",
    ]);
    expect(cells[7]).toMatch(/Done no; merge execution no/i);
    expect(cells[7]).toMatch(/denied by default/i);
    expect(cells[7]).toMatch(/opt-in Owner delegation/i);
    expect(cells[7]).toMatch(/exact PR \+ head SHA/i);
    expect(cells[7]).toMatch(/all merge gates passing/i);

    expect(entryContract).toMatch(/opt-in Owner-delegated PR Merge Sign-Off/i);
    expect(entryContract).toMatch(/\bnever\b[^\n]*store\.db[^\n]*merges[^\n]*Done/i);

    const mergeAuthSection = markdownSection(prDelivery, "## Merge authorization");
    const headRecSection = markdownSection(prDelivery, "## Head reconciliation before merge");
    expect(mergeAuthSection).not.toContain("## Head reconciliation before merge");
    expect(headRecSection).not.toContain("## Who performs the merge");
    expect(mergeAuthSection).toMatch(/opt-in[^\n]*`orche` PR Merge Sign-Off/i);
    expect(mergeAuthSection).toMatch(/PR[^\n]*head SHA/i);
    expect(headRecSection).toMatch(/opt-in[^\n]*`orche` PR Merge Sign-Off/i);
    expect(headRecSection).toMatch(/head SHA/i);

    const prMergeSection = markdownSection(agentsMd, "## Pull request review and merge");
    expect(prMergeSection).toMatch(/opt-in Owner-delegated PR Merge Sign-Off/i);
    expect(prMergeSection).toMatch(/\bdenied by default\b/i);
    expect(prMergeSection).toMatch(/\bexact PR\b[^\n]*\bhead SHA\b/i);
    expect(prMergeSection).toMatch(/\bnever bypasses\b[^\n]*`mstar pr merge-gate`/i);
  });

  test("bot-bar and unresolved-thread waivers remain strictly human-Owner-only and are never delegated to orche", () => {
    expect(orcheCard).toMatch(/human-Owner[^\n]*waivers/i);
    expect(orcheCard).toMatch(/`orche`\s+never waives[^\n]*threads[^\n]*bot/i);

    expect(wishHandoff).toMatch(/human-Owner[^\n]*waivers/i);
    expect(wishHandoff).toMatch(/`orche`\s+never waives[^\n]*threads[^\n]*bot/i);

    const unresolvedGateSection = markdownSection(prDelivery, "## Unresolved conversation gate");
    expect(unresolvedGateSection).not.toContain("## Head reconciliation before merge");
    expect(unresolvedGateSection).toMatch(/\u4eba\u7c7b owner \u672c\u4eba[^\n]*waive/i);
    expect(unresolvedGateSection).toMatch(/`orche`[^\n]*\u4e0d\u5f97[^\n]*waive[^\n]*thread/i);
  });

  test("retired unconditional wording is removed across all six contract documents", () => {
    for (const [rel, text] of [
      ["skills/orche/SKILL.md", orcheCard],
      ["skills/orche/references/wish-handoff.md", wishHandoff],
      ["skills/mstar-dispatch-gates/SKILL.md", dispatchGates],
      ["skills/mstar-harness-core/references/entry-contract.md", entryContract],
      ["skills/mstar-roles/references/project-manager/pr-delivery.md", prDelivery],
      ["AGENTS.md", agentsMd],
    ] as const) {
      expect(text, rel).not.toMatch(/orche never approves merges/i);
      expect(text, rel).not.toMatch(/approves no implementation, Done or merge/i);
    }
  });
});

describe("pm and mgr native subagent precedence contract", () => {
  const readDoc = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
  const capabilityProtocol = readDoc("skills/mstar-host/references/capability-protocol.md");
  const hostSkill = readDoc("skills/mstar-host/SKILL.md");
  const channel = readDoc("skills/orche/references/channel.md");
  const wishHandoff = readDoc("skills/orche/references/wish-handoff.md");
  const asyncSidecar = readDoc("skills/mstar-verification/references/shared/async-sidecar.md");
  const mgrSkill = readDoc("skills/mgr/SKILL.md");
  const asyncShadow = readDoc("skills/mgr/references/async-shadow-verification.md");

  test("capability-protocol extends native subagent precedence to mgr alongside pm and pm-iteration", () => {
    const precedenceLine = capabilityProtocol
      .split("\n")
      .find((line) => line.includes("Native subagent precedence:"));
    expect(precedenceLine).toBeDefined();
    expect(precedenceLine).toContain("`pm`/`pm-iteration`/`mgr`");
    expect(precedenceLine).toMatch(/bounded `drt` leaf seats/i);
    expect(precedenceLine).toContain("before_subagent_spawn");
  });

  test("mstar-host omp detection row advertises the task_agent_batch signal", () => {
    const ompRow = hostSkill
      .split("\n")
      .find((line) => line.startsWith("|") && line.includes("`omp`"));
    expect(ompRow).toBeDefined();
    expect(ompRow).toContain("task_agent_batch");
  });

  test("channel restricts default external launch to orchestrator and keeps native subagents for drt seats", () => {
    expect(channel).toMatch(/`mgr` and `pm` open this for `send`\/`observe`/);
    expect(channel).toMatch(/native subagents for ordinary `drt` leaf seats/i);
    expect(channel).not.toMatch(/\*\*Launch\*\*\s*\(`orche`\/`mgr`\)/);
    expect(channel).toMatch(/\*\*Launch\*\*\s*\(`orche` default\)/);
    expect(channel).toMatch(/`mgr`\/`pm` start external sessions here only without native subagents/i);
  });

  test("wish-handoff includes native subagent guidance in both pm and mgr launch prompt templates", () => {
    const templateSection = markdownSection(wishHandoff, "### Launch Prompt Template");
    const pmLine = templateSection.split("\n").find((line) => line.startsWith("complete pm Boot chain"));
    const mgrLine = templateSection.split("\n").find((line) => line.startsWith("complete mgr Boot chain"));
    expect(pmLine).toBeDefined();
    expect(mgrLine).toBeDefined();
    expect(pmLine).toMatch(/native host subagents/i);
    expect(pmLine).toMatch(/<channel> for <orche-id>\/<mgr> reporting/i);
    expect(mgrLine).toMatch(/native host subagents/i);
    expect(mgrLine).toMatch(/<channel> for <orche-id>\/pm reporting\/steering/i);
  });

  test("async-sidecar dispatches Collector and Verifier natively and tracks worktrees outside manifest.json", () => {
    expect(asyncSidecar).not.toMatch(/over `?orche\/references\/channel\.md`?/i);
    const mgrBullet = asyncSidecar.split("\n").find((line) => line.startsWith("- **`mgr`"));
    expect(mgrBullet).toBeDefined();
    expect(mgrBullet).toMatch(/dispatches Collector and fresh read-only Verifier as native host subagents/i);
    expect(mgrBullet).toMatch(/`orche\/references\/channel\.md` for Steering Memos to PM/i);
    expect(asyncSidecar).toMatch(/in `mgr`'s dispatch ledger/);
    expect(asyncSidecar).not.toMatch(/dispatch ledger\s*\/\s*`digest\.md`/);
    expect(asyncSidecar).toMatch(/`mstar verify` owns `manifest\.json` and regenerates `digest\.md`; never hand-edit either/i);
  });

  test("mgr skill and async-shadow-verification enforce native precedence, valid direct flags, and ledger tracking", () => {
    expect(mgrSkill).toMatch(/native subagents per `mstar-host`/i);
    expect(mgrSkill).toMatch(/`mstar-host` \(native subagents for `drt`\)/i);
    expect(mgrSkill).toMatch(/external fallback when native subagents are unavailable/i);

    expect(asyncShadow).toMatch(/only for `orche`\/`pm` send\/read\/patrol and external-session fallback/i);
    expect(asyncShadow).toMatch(/Prefer native host subagents \(`mstar-host`/i);
    expect(asyncShadow).not.toMatch(/--request-kind\s+evidence-collection/);
    expect(asyncShadow).toContain("--role ops-engineer --trigger evidence-collection");
    expect(asyncShadow).toContain("--request-kind goal-verification");
    expect(asyncShadow).toMatch(/path\/SHA\/status in dispatch ledger \(never hand-edit `manifest\.json` or regenerated `digest\.md`\)/i);
    expect(asyncShadow).not.toMatch(/dispatch ledger\s*\/\s*`digest\.md`/);
  });
});
