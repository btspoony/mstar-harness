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
