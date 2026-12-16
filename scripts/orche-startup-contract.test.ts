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

  test("one host signal selects one page, and no signal is claimed twice", () => {
    // see skills/orche/SKILL.md — one row routes the `report` closure token instead of a host page.
    const signals = rows
      .filter((row) => row.condition.includes("`host-"))
      .map((row) => {
        const found = row.condition.match(/`host-[a-z0-9-]+`/g) ?? [];
        expect(found).toHaveLength(1);
        return found[0];
      });
    expect(new Set(signals).size).toBe(signals.length);
  });

  test("non-host rows route only the report closure token and the conditional shadow Orchestrator entry", () => {
    const nonHost = rows.filter((row) => !row.condition.includes("`host-"));
    expect(nonHost.map((row) => row.page).sort()).toEqual([
      "`references/async-shadow-orchestrator.md`",
      "`references/report.md`",
    ]);
    expect(nonHost.find((row) => row.page === "`references/report.md`")?.condition).toContain("`report`");
    expect(nonHost.find((row) => row.page === "`references/async-shadow-orchestrator.md`")?.condition).toContain("Shadow");
  });
});
