/**
 * scripts/skill-eval/direct-packs.test.ts — the shipped direct-entry task packs
 * through the engine's one registry-driven gate (plan
 * `wave03-task-pack-migration` Task 1, AC-1/AC-2/AC-5).
 *
 * Registry, grammar, budgets and card constraints are `lintTaskPacks`
 * (`packages/engine/src/domains/lint/task-packs.ts`); the cycle gate over the
 * shipped corpus is `lintShippedSkillGraph`. This file supplies the real
 * corpus and pins the two facts a green gate does not prove by itself: the
 * inventory is the registry the engine reads, and a registered pack's closure
 * stays inside its owning skill.
 *
 * Static byte/file evidence only — never a token or model-routing claim.
 *
 * Run: bun test scripts/skill-eval/direct-packs.test.ts
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";
import {
  CLOSURE_LIMITS,
  ENTRY_INVENTORY_REL,
  lintShippedSkillGraph,
  lintTaskPacks,
  parseEntryInventory,
  readShippedPackCorpus,
  registeredPackSkills,
} from "@mstar-harness/engine/lint";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SKILLS_ROOT = join(REPO_ROOT, "skills");
const INVENTORY = join(SKILLS_ROOT, ENTRY_INVENTORY_REL);
const COMMANDS_ROOT = join(REPO_ROOT, "commands");

const inventoryText = readFileSync(INVENTORY, "utf8");
const rows = parseEntryInventory(inventoryText).rows;

describe("shipped direct-entry registry", () => {
  test("the inventory parses with no malformed row", () => {
    expect(parseEntryInventory(inventoryText).violations).toEqual([]);
    expect(rows.length).toBeGreaterThan(0);
  });

  test("every declared closure agrees with the registry and its budgets", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    const result = lintTaskPacks(corpus);
    expect(result.violations.map((violation) => `${violation.code}: ${violation.message}`)).toEqual([]);
  });

  test("the shipped skill graph is acyclic", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    const result = lintShippedSkillGraph(corpus.skills, corpus.commands);
    expect(result.violations.map((violation) => `${violation.code}: ${violation.message}`)).toEqual([]);
  });

  test("registeredPackSkills is the registry: exactly the pack rows' owners", () => {
    const registered = [...registeredPackSkills(SKILLS_ROOT)].sort();
    const expected = rows
      .filter((row) => row.closure === "pack")
      .map((row) => {
        const file = row.form === "command" ? join(COMMANDS_ROOT, `${row.name}.md`) : join(SKILLS_ROOT, row.name, "SKILL.md");
        return /`?skill=([a-z0-9-]+)/.exec(readFileSync(file, "utf8"))?.[1] ?? "";
      })
      .sort();
    expect(registered).toEqual(expected);
    expect(registered.length).toBeGreaterThan(0);
  });

  test("each pack's unconditional closure stays within two files and 4,096 bytes", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    for (const row of rows.filter((candidate) => candidate.closure === "pack")) {
      const router = row.form === "command" ? corpus.commands[`commands/${row.name}.md`] : undefined;
      const skill = row.form === "skill" ? row.name : /`?skill=([a-z0-9-]+)/.exec(router ?? "")?.[1];
      expect(skill).toBeDefined();
      const card = corpus.files[`skills/${skill}/SKILL.md`];
      expect(card).toBeDefined();
      const total = Buffer.byteLength(card ?? "") + (router === undefined ? 0 : Buffer.byteLength(router));
      expect(total, row.label).toBeLessThanOrEqual(CLOSURE_LIMITS.unconditionalBytes);
      if (router !== undefined) expect(Buffer.byteLength(router), row.label).toBeLessThanOrEqual(CLOSURE_LIMITS.router);
      expect(Buffer.byteLength(card ?? ""), row.label).toBeLessThanOrEqual(CLOSURE_LIMITS.card);
    }
  });

  test("the orche card ships under the 3,072-byte ceiling and its report page is routed", () => {
    const card = readFileSync(join(SKILLS_ROOT, "orche", "SKILL.md"), "utf8");
    expect(statSync(join(SKILLS_ROOT, "orche", "SKILL.md")).size).toBeLessThanOrEqual(CLOSURE_LIMITS.card);
    expect(card).toContain("references/report.md=report");
    const report = readFileSync(join(SKILLS_ROOT, "orche", "references", "report.md"), "utf8");
    expect(Buffer.byteLength(report)).toBeLessThanOrEqual(CLOSURE_LIMITS.reference);
  });
});
