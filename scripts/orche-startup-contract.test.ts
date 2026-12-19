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
    expect(found.sort()).toEqual(["`host-dsh`", "`host-herdr`", "`host-herdr-core`", "`host-omp`"].sort());
    expect(hostRows[0]!.page).toBe("`references/channel.md`");
  });

  test("non-host rows route only the report, wish-handoff and dispatch closure tokens", () => {
    const nonHost = rows.filter((row) => !row.condition.includes("`host-"));
    expect(nonHost.map((row) => row.page).sort()).toEqual([
      "`references/dispatch.md`",
      "`references/report.md`",
      "`references/wish-handoff.md`",
    ]);
    expect(nonHost.find((row) => row.page === "`references/report.md`")?.condition).toContain("`report`");
    expect(nonHost.find((row) => row.page === "`references/wish-handoff.md`")?.condition).toContain("`wish`");
    expect(nonHost.find((row) => row.page === "`references/dispatch.md`")?.condition).toContain("`dispatch`");
  });
});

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
    expect(orcheCard).toMatch(/denied by default/i);
    expect(orcheCard).toMatch(/ask Owner whether to delegate PR Merge Supervision & Sign-Off/i);
    expect(orcheCard).toMatch(/never silent default/i);
    expect(orcheCard).toMatch(/exact PR \+ current head SHA/i);
    expect(orcheCard).toMatch(/required CI/i);
    expect(orcheCard).toMatch(/mstar pr merge-gate/);
    expect(orcheCard).toMatch(/Never edits product code\/branches, `store\.db` plan rows, or Done/i);
    expect(orcheCard).toMatch(/runs `git merge`\/`gh pr merge`/i);

    expect(wishHandoff).toMatch(/Default: `orche` denies PR merge sign-off/i);
    expect(wishHandoff).toMatch(/explicitly ask Owner whether to delegate \*\*PR Merge Supervision & Sign-Off\*\*/i);
    expect(wishHandoff).toMatch(/pr_merge_signoff_delegated: owner-opted-in/);
    expect(wishHandoff).toMatch(/\*\*exact PR \+ current head SHA\*\*/i);
    expect(wishHandoff).toMatch(/required CI, attached bot bar, and `mstar pr merge-gate`/i);
    expect(wishHandoff).toMatch(/no product code\/branch, `store\.db` plan row, `Done`/i);
    expect(wishHandoff).toMatch(/`git merge`\/`gh pr merge`/i);
  });

  test("dispatch-gates, entry-contract, pr-delivery and AGENTS.md align on opt-in delegation and deterministic gates", () => {
    const orcheRow = dispatchGates
      .split("\n")
      .find((line) => line.startsWith("| `orche` |"));
    expect(orcheRow).toBeDefined();
    const cells = (orcheRow ?? "").split("|").map((cell) => cell.trim());
    expect(cells.slice(3, 7)).toEqual(["no", "no", "no", "no"]);
    expect(cells[7]).toMatch(/Done no; merge execution no/i);
    expect(cells[7]).toMatch(/denied by default/i);
    expect(cells[7]).toMatch(/opt-in Owner delegation/i);
    expect(cells[7]).toMatch(/exact PR \+ head SHA/i);
    expect(cells[7]).toMatch(/deterministic merge gates/i);

    expect(entryContract).toMatch(/opt-in Owner-delegated PR Merge Sign-Off/i);
    expect(entryContract).toMatch(/never edits product branches, writes `store\.db` plan rows, executes merges or approves Done/i);

    const mergeAuthSection = prDelivery.slice(prDelivery.indexOf("## Merge authorization"));
    const headRecSection = prDelivery.slice(prDelivery.indexOf("## Head reconciliation before merge"));
    expect(mergeAuthSection).toMatch(/opt-in.*`orche` PR Merge Sign-Off/i);
    expect(mergeAuthSection).toMatch(/PR .*head SHA/i);
    expect(headRecSection).toMatch(/opt-in.*`orche` PR Merge Sign-Off/i);
    expect(headRecSection).toMatch(/head SHA/i);

    expect(agentsMd).toMatch(/opt-in Owner-delegated PR Merge Sign-Off/i);
    expect(agentsMd).toMatch(/denied by default unless explicitly delegated/i);
    expect(agentsMd).toMatch(/exact PR and current head SHA/i);
    expect(agentsMd).toMatch(/never bypasses required CI, attached review bots, or `mstar pr merge-gate`/i);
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
