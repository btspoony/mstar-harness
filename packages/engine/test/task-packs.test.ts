/**
 * Engine task-pack gates — synthetic fixtures for the registry-driven closure
 * parser, budgets, registration and graph gates (plan
 * `wave03-task-pack-migration` Task 1, AC-1/AC-2).
 *
 * Every fixture is text-only: the gates are pure over `TaskPackInput`, so a
 * case names exactly the bytes it means and no temp directory is involved.
 * The shipped corpus is covered by `scripts/skill-eval/direct-packs.test.ts`,
 * which reads the real files.
 *
 * see docs/specs/architecture/task-pack-loading.md
 * see skills/mstar-harness-core/references/entry-inventory.md
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CLOSURE_LIMITS,
  parseClosure,
  parseEntryInventory,
  lintShippedSkillGraph,
  lintShippedTaskPacks,
  lintTaskPacks,
  readShippedPackCorpus,
  registeredPackSkills,
  type TaskPackInput,
} from "../src/domains/lint/task-packs.js";

const INVENTORY = [
  "# Entry inventory",
  "",
  "| Entry | Mode | View | Closure |",
  "|-------|------|------|---------|",
  "| `pm` skill | `lead` | `none` | `lead` |",
  "| `pm-iteration` skill | `lead` | `none` | `lead` |",
  "| `/amazing-wish` (standalone pack) | `direct · read-only` | `none` | `pack` |",
  "",
].join("\n");

const CLEAN_ROUTER =
  "---\nname: amazing-wish\n---\n# Wish\n\n## Entry\n\n" +
  "- Mode: `direct · read-only`; Exit: report.\n" +
  "- Escalation: hand off to the `pm` skill or `pm-iteration`.\n" +
  "- Closure: `skill=mstar-wish; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/command-entries/amazing-wish.md=empty`\n";

const CLEAN_CARD =
  "---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n" +
  "- Mode: `direct · read-only`; Exit: report. One seat.\n" +
  "- Authority: read-only report.\n" +
  "- Escalation: work beyond it hands off to `pm` or `pm-iteration`.\n" +
  "- Closure: `skill=mstar-wish; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/command-entries/amazing-wish.md=empty`\n\n" +
  "## Workflow\n\n1. Read-only: no edit, no commit.\n";

const CLEAN_LEAF = "# `amazing-wish` command entry\n\nApplies to `empty`. The deliverable is one report.\n";

function pad(text: string, size: number): string {
  if (Buffer.byteLength(text) > size) throw new Error(`${Buffer.byteLength(text)} > ${size}`);
  return text + "x".repeat(size - Buffer.byteLength(text));
}

function input(overrides: Partial<TaskPackInput> = {}): TaskPackInput {
  return {
    inventory: INVENTORY,
    commands: { "commands/amazing-wish.md": CLEAN_ROUTER },
    skills: { "mstar-wish": CLEAN_CARD },
    files: {
      "skills/mstar-wish/SKILL.md": CLEAN_CARD,
      "skills/mstar-wish/references/command-entries/amazing-wish.md": CLEAN_LEAF,
    },
    ...overrides,
  };
}

function codes(overrides: Partial<TaskPackInput> = {}): string[] {
  return lintTaskPacks(input(overrides)).violations.map((violation) => violation.code);
}

const COORD_PACK_CARD =
  "---\nname: mstar-coord\n---\n# Coord\n\n## Entry\n\n" +
  "- Mode: `orchestration`; View: none.\n" +
  "- Authority: **Cross-session orchestration only.** Relays one bounded message.\n" +
  "- Escalation: routes to `pm`.\n" +
  "- Closure: `skill=mstar-coord; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; memory=relevant-only`\n\n" +
  "## Workflow\n\n1. Send one message.\n";

function withCoordPack(card = COORD_PACK_CARD): Partial<TaskPackInput> {
  return {
    inventory: `${INVENTORY}| \`mstar-coord\` skill | \`orchestration\` | \`none\` | \`pack\` |\n`,
    skills: { "mstar-wish": CLEAN_CARD, "mstar-coord": card },
    files: { ...input().files, "skills/mstar-coord/SKILL.md": card },
  };
}

function skillWithFirst(name: string, first: string): string {
  return `---\nname: ${name}\n---\n\n## Load Order\n\nRead \`${first}\` first.\n`;
}

describe("closure grammar", () => {
  test("the shipped shape parses into skill, card, excluded set, memory and triggers", () => {
    const parsed = parseClosure(CLEAN_ROUTER, "router");
    expect(parsed.violations).toEqual([]);
    expect(parsed.closure?.skill).toBe("mstar-wish");
    expect(parsed.closure?.unconditional).toBe("SKILL.md");
    expect(parsed.closure?.excluded).toEqual(["mstar-harness-core", "mstar-roles", "mstar-host"]);
    expect(parsed.closure?.memory).toBe(false);
    expect(parsed.closure?.references).toEqual([{ path: "references/command-entries/amazing-wish.md", tokens: ["empty"] }]);
  });

  test("the parser accepts one line only, openable by skill=", () => {
    expect(parseClosure(CLEAN_ROUTER, "r").closure).not.toBeNull();
    const two = `${CLEAN_ROUTER}- Closure: \`skill=mstar-wish; unconditional=SKILL.md\`\n`;
    expect(parseClosure(two, "r").violations.map((v) => v.code)).toContain("taskpack.inventory.duplicate");
    const noSkill = CLEAN_ROUTER.replace("skill=mstar-wish; ", "");
    expect(parseClosure(noSkill, "r").closure).toBeNull();
    const emptyToken = CLEAN_ROUTER.replace("amazing-wish.md=empty", "amazing-wish.md=");
    expect(parseClosure(emptyToken, "r").violations.map((v) => v.code)).toContain("taskpack.closure.malformed");
  });
});

describe("entry inventory", () => {
  test("the Closure column is parsed per entry and a multi-entry row expands", () => {
    const { rows, violations } = parseEntryInventory(INVENTORY);
    expect(violations).toEqual([]);
    expect(rows.map((row) => `${row.form}:${row.name}=${row.closure}`)).toEqual([
      "skill:pm=lead",
      "skill:pm-iteration=lead",
      "command:amazing-wish=pack",
    ]);
    const extras = `${INVENTORY}| \`orche\` skill | \`orchestration\` | \`none\` | \`lead\` |\n| \`drt\` skill | routed direct | bound View | \`tracked exception\` |\n`;
    expect(parseEntryInventory(extras).rows.map((row) => `${row.form}:${row.name}=${row.closure}`)).toEqual([
      "skill:pm=lead",
      "skill:pm-iteration=lead",
      "command:amazing-wish=pack",
      "skill:orche=lead",
      "skill:drt=tracked exception",
    ]);
  });

  test("an unknown Closure value is malformed, a repeated entry is a duplicate", () => {
    const unknown = INVENTORY.replace("| `pm` skill | `lead` | `none` | `lead` |", "| `pm` skill | `lead` | `none` | `sometimes` |");
    const malformed = parseEntryInventory(unknown).violations.find((v) => v.code === "taskpack.inventory.malformed");
    expect(malformed?.message).toContain("expected lead, pack or tracked exception");
    expect(malformed?.message).not.toContain("or drt");
    const repeated = `${INVENTORY}| \`/amazing-wish\` | \`direct · read-only\` | \`none\` | \`pack\` |\n`;
    expect(parseEntryInventory(repeated).violations.map((v) => v.code)).toContain("taskpack.inventory.duplicate");
  });
});

describe("registration gates", () => {
  test("a Closure-bearing skill without the registry is missing, not OK", () => {
    const result = lintTaskPacks({ inventory: "", commands: {}, skills: { "mstar-wish": CLEAN_CARD }, files: { "skills/mstar-wish/SKILL.md": CLEAN_CARD } });
    expect(result.violations.map((violation) => violation.code)).toContain("taskpack.inventory.missing");
  });

  test("a Closure-bearing command router without the registry is missing, not OK", () => {
    const result = lintTaskPacks({ inventory: "", commands: { "commands/amazing-wish.md": CLEAN_ROUTER }, skills: {}, files: {} });
    expect(result.violations.map((violation) => violation.code)).toContain("taskpack.inventory.missing");
  });

  test("an empty isolated fixture without the registry is accepted", () => {
    expect(lintTaskPacks({ inventory: "", commands: {}, skills: {}, files: {} })).toEqual({ ok: true, violations: [] });
  });

  test("the registered pack with a clean closure passes", () => {
    expect(lintTaskPacks(input())).toEqual({ ok: true, violations: [] });
  });

  test("orche is a non-pack Layer 0 lead entry requiring no Closure line", () => {
    const inventory = `${INVENTORY}| \`orche\` skill | \`orchestration\` | \`none\` | \`lead\` |\n`;
    const orche =
      "---\nname: orche\n---\n# Orche\n\n## Entry\n\n- Mode: `orchestration`; View: `none`.\n\n" +
      "## Load Order\n\nOn demand: `references/report.md`, `mstar-dispatch-gates`.\n";
    const clean = input({
      inventory,
      skills: { "mstar-wish": CLEAN_CARD, orche },
      files: { ...input().files, "skills/orche/SKILL.md": orche },
    });
    expect(lintTaskPacks(clean)).toEqual({ ok: true, violations: [] });
    const stale = orche.replace(
      "- Mode:",
      "- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n- Mode:",
    );
    expect(
      codes({
        inventory,
        skills: { "mstar-wish": CLEAN_CARD, orche: stale },
        files: { ...input().files, "skills/orche/SKILL.md": stale },
      }),
    ).toContain("taskpack.inventory.missing");
  });

  test("a Closure-bearing router without a pack row is missing", () => {
    const inventory = INVENTORY.replace("| `pack` |", "| `lead` |");
    expect(codes({ inventory })).toContain("taskpack.inventory.missing");
  });

  test("a pack row whose router declares no Closure is stale", () => {
    const inventory = `${INVENTORY}| \`/amazing-test-audit\` | \`direct · read-only\` | \`code-reviewer\` | \`pack\` |\n`;
    expect(codes({ inventory })).toContain("taskpack.inventory.stale");
  });

  test("two rows for one entry are a duplicate", () => {
    const inventory = `${INVENTORY}| \`/amazing-wish\` | \`direct · read-only\` | \`none\` | \`pack\` |\n`;
    expect(codes({ inventory })).toContain("taskpack.inventory.duplicate");
  });

  test("a command-form card repeating a divergent closure is a duplicate finding", () => {
    const cardPath = "skills/mstar-wish/references/command-entries/amazing-wish.md";
    const router = CLEAN_ROUTER.replace("unconditional=SKILL.md", `unconditional=${cardPath.slice("skills/mstar-wish/".length)}`);
    const card =
      "---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n" +
      `- Closure: \`skill=mstar-wish; unconditional=${cardPath.slice("skills/mstar-wish/".length)}; excluded=mstar-harness-core+mstar-roles+mstar-host; references/command-entries/amazing-wish.md=other\`\n`;
    const files = { ...input().files, [cardPath]: card };
    const skills = { "mstar-wish": "---\nname: mstar-wish\n---\n# Wish\n\nNo closure here.\n" };
    expect(codes({ commands: { "commands/amazing-wish.md": router }, skills, files })).toContain("taskpack.inventory.duplicate");
    const agreeing = { ...files, [cardPath]: card.replace("=other", "=empty") };
    expect(codes({ commands: { "commands/amazing-wish.md": router }, skills, files: agreeing })).not.toContain("taskpack.inventory.duplicate");
  });

  test("a card copy that differs from the router's closure is a duplicate finding", () => {
    const card = CLEAN_CARD.replace("references/command-entries/amazing-wish.md=empty", "references/command-entries/amazing-wish.md=empty+constrained");
    const files = { ...input().files, "skills/mstar-wish/SKILL.md": card };
    expect(codes({ skills: { "mstar-wish": card }, files })).toContain("taskpack.inventory.duplicate");
  });

  test("a command router selects its declared skill card without an ownership violation", () => {
    const inventory = `${INVENTORY}| \`/relay\` | \`direct · read-only\` | \`none\` | \`pack\` |\n`;
    const relay = CLEAN_ROUTER.replace("name: amazing-wish", "name: relay");
    const result = lintTaskPacks(
      input({
        inventory,
        commands: { "commands/amazing-wish.md": CLEAN_ROUTER, "commands/relay.md": relay },
      }),
    );
    expect(result.violations.map((violation) => violation.code)).not.toContain("taskpack.closure.malformed");
    expect(result.violations.some((violation) => violation.message.includes("does not own this pack"))).toBe(false);
  });

  test("a skill-form closure whose owner differs from its skill directory fails", () => {
    const inventory = INVENTORY.replace(
      "| `/amazing-wish` (standalone pack) | `direct · read-only` | `none` | `pack` |",
      "| `mstar-wish` skill (standalone pack) | `direct · read-only` | `none` | `pack` |",
    );
    const mismatched = CLEAN_CARD.replace("skill=mstar-wish", "skill=mstar-other");
    const result = lintTaskPacks(
      input({
        inventory,
        commands: {},
        skills: { "mstar-wish": mismatched },
        files: { ...input().files, "skills/mstar-wish/SKILL.md": mismatched },
      }),
    );
    expect(result.violations.map((violation) => violation.code)).toContain("taskpack.closure.malformed");
    expect(result.violations.some((violation) => violation.message.includes("does not own this pack"))).toBe(true);
  });

  test("a skill-form row needs its own SKILL.md Closure, not command-pack ownership", () => {
    const skill =
      "---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n" +
      "- Mode: `direct · read-only`; Exit: report.\n" +
      "- Escalation: hand off to `pm`.\n\n" +
      "## Workflow\n\n1. Read-only report.\n";
    const inventory = `${INVENTORY}| \`mstar-wish\` skill (standalone pack) | \`direct · read-only\` | \`none\` | \`pack\` |\n`;
    const files = { ...input().files, "skills/mstar-wish/SKILL.md": skill };
    expect(codes({ inventory, skills: { "mstar-wish": skill }, files })).toContain("taskpack.inventory.stale");
  });

  test("a command-pack SKILL.md card with an invalid excluded set reports each violation once", () => {
    const card = CLEAN_CARD.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", "excluded=mstar-roles+mstar-host");
    const files = { ...input().files, "skills/mstar-wish/SKILL.md": card };
    const found = lintTaskPacks(input({ skills: { "mstar-wish": card }, files })).violations.map((violation) => violation.code);
    expect(found.filter((code) => code === "taskpack.closure.excluded-set")).toHaveLength(1);
    expect(found.filter((code) => code === "taskpack.inventory.duplicate")).toHaveLength(1);
  });

  test("a malformed command-pack SKILL.md card closure reports each violation once", () => {
    const card = CLEAN_CARD.replace("references/command-entries/amazing-wish.md=empty", "references/command-entries/amazing-wish.md=Bad_Token");
    const files = { ...input().files, "skills/mstar-wish/SKILL.md": card };
    const found = lintTaskPacks(input({ skills: { "mstar-wish": card }, files })).violations.map((violation) => violation.code);
    expect(found.filter((code) => code === "taskpack.closure.malformed")).toHaveLength(1);
    expect(found.filter((code) => code === "taskpack.inventory.duplicate")).toHaveLength(1);
  });

  test("a routed direct row carrying lead is untracked", () => {
    const inventory = `${INVENTORY}| \`drt\` skill | routed direct | bound View | \`lead\` |\n`;
    expect(codes({ inventory })).toContain("taskpack.inventory.untracked");
  });

  test("a command-form coordination pack may use memory=relevant-only", () => {
    const card =
      "---\nname: orche\n---\n# Orche\n\n## Entry\n\n" +
      "- Mode: `orchestration`; View: none.\n" +
      "- Authority: **Cross-session orchestration only.** Relays one bounded message.\n" +
      "- Escalation: routes to `pm`.\n\n" +
      "## Workflow\n\n1. Send one message.\n";
    const router =
      "---\nname: orche-direct\n---\n# Orche Direct\n\n## Entry\n\n" +
      "- Mode: `orchestration`; View: none.\n" +
      "- Authority: **Cross-session orchestration only.** Relays one bounded message.\n" +
      "- Escalation: routes to `pm`.\n" +
      "- Closure: `skill=orche; unconditional=references/command-entries/orche-direct.md; excluded=mstar-harness-core+mstar-roles+mstar-host; memory=relevant-only`\n";
    const inventory = `${INVENTORY}| \`/orche-direct\` | \`orchestration\` | \`none\` | \`pack\` |\n`;
    const base = input();
    const result = lintTaskPacks({
      inventory,
      commands: { ...base.commands, "commands/orche-direct.md": router },
      skills: base.skills,
      files: { ...base.files, "skills/orche/references/command-entries/orche-direct.md": card },
    });
    expect(result.violations.map((violation) => violation.code)).toEqual([]);
  });

  // see docs/specs/architecture/task-pack-loading.md
  test("a direct row carrying the retired drt value is untracked", () => {
    const retired = `${INVENTORY}| \`/codebase-comment-cleanup\` | \`direct · writable\` | \`fullstack-dev\` | \`drt\` |\n`;
    expect(codes({ inventory: retired })).toContain("taskpack.inventory.untracked");
    expect(codes({ inventory: retired })).not.toContain("taskpack.inventory.malformed");
    const shipped = `${INVENTORY}| \`/codebase-comment-cleanup\` | \`direct · writable\` | \`fullstack-dev\` | \`pack\` |\n`;
    expect(codes({ inventory: shipped })).not.toContain("taskpack.inventory.untracked");
  });

  // see docs/specs/architecture/task-pack-loading.md
  test("a direct row registered as lead is untracked", () => {
    const directLead = `${INVENTORY}| \`/codebase-arch-governance\` | \`direct · writable\` | \`fullstack-dev\` | \`lead\` |\n`;
    expect(codes({ inventory: directLead })).toContain("taskpack.inventory.untracked");
    const exceptionLead = `${INVENTORY}| \`/codebase-arch-governance\` | \`direct · writable\` | \`fullstack-dev\` | \`tracked exception\` |\n`;
    expect(codes({ inventory: exceptionLead })).not.toContain("taskpack.inventory.untracked");
  });

  test("a tracked exception without the dynamic source string fails", () => {
    const inventory = `${INVENTORY}| \`drt\` skill | routed direct | bound View | \`tracked exception\` |\n`;
    const skills = { "mstar-wish": CLEAN_CARD, drt: "---\nname: drt\n---\n# drt\n\nNo source named.\n" };
    expect(codes({ inventory, skills })).toContain("taskpack.exception.source");
    const sourced = { ...skills, drt: "Select from `mstar-roles/references/capability-declarations.json`.\n" };
    expect(codes({ inventory, skills: sourced })).not.toContain("taskpack.exception.source");
  });

  test("a tracked exception declares no Closure line", () => {
    const inventory = `${INVENTORY}| \`drt\` skill | routed direct | bound View | \`tracked exception\` |\n`;
    const exception = "---\nname: drt\n---\n# drt\n\n## Entry\n\nSelect from `mstar-roles/references/capability-declarations.json`.\n";
    expect(codes({ inventory, skills: { "mstar-wish": CLEAN_CARD, drt: exception } })).not.toContain("taskpack.exception.source");
    expect(parseClosure(exception, "skills/drt/SKILL.md").closure).toBeNull();
  });
});

describe("closure segments", () => {
  test("a wrong excluded= set fails closed", () => {
    const router = CLEAN_ROUTER.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", "excluded=mstar-roles+mstar-host");
    expect(codes({ commands: { "commands/amazing-wish.md": router } })).toContain("taskpack.closure.excluded-set");
  });

  test("an empty excluded= segment is malformed", () => {
    for (const bad of ["mstar-harness-core++mstar-roles+mstar-host", "mstar-harness-core+mstar-roles+mstar-host+"]) {
      const router = CLEAN_ROUTER.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", `excluded=${bad}`);
      const parsed = parseClosure(router, "r");
      expect(parsed.violations.map((v) => v.code), bad).toContain("taskpack.closure.malformed");
    }
  });

  test("memory= on a non-coordination pack is refused, on the coordination pack it passes", () => {
    const card = CLEAN_CARD.replace("; references/command-entries/amazing-wish.md=empty", "; memory=relevant-only; references/command-entries/amazing-wish.md=empty");
    const router = CLEAN_ROUTER.replace("; references/command-entries/amazing-wish.md=empty", "; memory=relevant-only; references/command-entries/amazing-wish.md=empty");
    expect(codes({ commands: { "commands/amazing-wish.md": router }, files: { ...input().files, "skills/mstar-wish/SKILL.md": card } })).toContain(
      "taskpack.closure.memory-mode",
    );
    expect(codes(withCoordPack())).toEqual([]);
  });

  test("a reference token outside [a-z0-9-] fails closed and drops the reference", () => {
    for (const bad of ["Report", "Bad_Token", "report+"]) {
      const router = CLEAN_ROUTER.replace("amazing-wish.md=empty", `amazing-wish.md=${bad}`);
      const parsed = parseClosure(router, "r");
      expect(parsed.violations.map((v) => v.code), bad).toContain("taskpack.closure.malformed");
      expect(parsed.closure?.references, bad).toEqual([]);
    }
  });

  test("a card or reference outside skill= is a cross-skill finding", () => {
    const crossSkill = CLEAN_ROUTER.replace("unconditional=SKILL.md", "unconditional=../mstar-audit/SKILL.md");
    expect(codes({ commands: { "commands/amazing-wish.md": crossSkill } })).toContain("taskpack.closure.cross-skill");
    const absolute = CLEAN_ROUTER.replace("references/command-entries/amazing-wish.md", "/etc/passwd.md");
    expect(codes({ commands: { "commands/amazing-wish.md": absolute } })).toContain("taskpack.closure.cross-skill");
  });
});

describe("byte and file budgets", () => {
  test("a router one byte over 1,024 fails and exactly at the ceiling passes", () => {
    const at = pad(CLEAN_ROUTER, CLOSURE_LIMITS.router);
    expect(codes({ commands: { "commands/amazing-wish.md": at }, files: { ...input().files } }).filter((code) => code === "taskpack.budget.router")).toEqual([]);
    const overRouter = `${at}x`;
    expect(codes({ commands: { "commands/amazing-wish.md": overRouter } })).toContain("taskpack.budget.router");
  });

  test("a card of 3,073 bytes fails on the card ceiling", () => {
    const card = pad(CLEAN_CARD, CLOSURE_LIMITS.card + 1);
    const files = { ...input().files, "skills/mstar-wish/SKILL.md": card };
    expect(codes({ skills: { "mstar-wish": card }, files })).toContain("taskpack.budget.card");
  });

  test("a reference of 4,097 bytes fails on the reference ceiling", () => {
    const leaf = pad(CLEAN_LEAF, CLOSURE_LIMITS.reference + 1);
    const files = { ...input().files, "skills/mstar-wish/references/command-entries/amazing-wish.md": leaf };
    expect(codes({ files })).toContain("taskpack.budget.reference");
  });

  test("a grammar-valid maximum scenario passes: router, card and one full reference", () => {
    const router = pad(CLEAN_ROUTER, CLOSURE_LIMITS.router);
    const card = pad(CLEAN_CARD, CLOSURE_LIMITS.card);
    const reference = pad(CLEAN_LEAF, CLOSURE_LIMITS.reference);
    const files = {
      "skills/mstar-wish/SKILL.md": card,
      "skills/mstar-wish/references/command-entries/amazing-wish.md": reference,
    };
    expect(codes({ commands: { "commands/amazing-wish.md": router }, files })).toEqual([]);
  });

  test("one token cannot open more than one reference", () => {
    const references = ["references/a.md=shared", "references/b.md=shared"].join("; ");
    const router = CLEAN_ROUTER.replace("references/command-entries/amazing-wish.md=empty", references);
    expect(parseClosure(router, "r").violations.map((violation) => violation.code)).toContain("taskpack.closure.malformed");
  });
});

describe("card constraints", () => {
  test("each Mode requires its critical tokens before the procedure", () => {
    // see docs/specs/architecture/task-pack-loading.md
    const late = CLEAN_CARD.replace("`direct · read-only`", "`direct · writable`").replace(
      "1. Read-only: no edit, no commit.",
      "1. Edit the report.\n\nDry-run first; before the first edit, publish the AC table.",
    );
    expect(codes({ skills: { "mstar-wish": late }, files: { ...input().files, "skills/mstar-wish/SKILL.md": late } })).toContain(
      "taskpack.card.constraint",
    );
    const verified = CLEAN_CARD.replace("`direct · read-only`", "`direct · verification`");
    expect(codes({ skills: { "mstar-wish": verified }, files: { ...input().files, "skills/mstar-wish/SKILL.md": verified } })).toContain(
      "taskpack.card.constraint",
    );
    const authorized = CLEAN_CARD.replace("`direct · read-only`", "`direct · verification`").replace(
      "- Escalation:",
      "- Authorized checks only; record each command's result and range.\n- Escalation:",
    );
    expect(codes({ skills: { "mstar-wish": authorized }, files: { ...input().files, "skills/mstar-wish/SKILL.md": authorized } })).not.toContain(
      "taskpack.card.constraint",
    );
  });

  test("every card carries an escalation naming pm or pm-iteration", () => {
    const noEscalation = CLEAN_CARD.replace("- Escalation: work beyond it hands off to `pm` or `pm-iteration`.\n", "");
    expect(codes({ skills: { "mstar-wish": noEscalation }, files: { ...input().files, "skills/mstar-wish/SKILL.md": noEscalation } })).toContain(
      "taskpack.card.constraint",
    );
  });

  test("an incidental pm outside the Escalation statement does not satisfy the escalation check", () => {
    const incidental = CLEAN_CARD.replace("- Escalation: work beyond it hands off to `pm` or `pm-iteration`.\n", "").replace(
      "## Workflow",
      "## Workflow\n\nMention `pm` and `pm-iteration` here only.",
    );
    expect(codes({ skills: { "mstar-wish": incidental }, files: { ...input().files, "skills/mstar-wish/SKILL.md": incidental } })).toContain(
      "taskpack.card.constraint",
    );
    const frontmatter = CLEAN_CARD.replace("- Escalation: work beyond it hands off to `pm` or `pm-iteration`.\n", "").replace(
      "description: \"",
      "description: \"pm or pm-iteration ",
    );
    expect(codes({ skills: { "mstar-wish": frontmatter }, files: { ...input().files, "skills/mstar-wish/SKILL.md": frontmatter } })).toContain(
      "taskpack.card.constraint",
    );
  });

  test("the Mode declaration line does not satisfy a required constraint token", () => {
    const card =
      "---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n" +
      "- Mode: `direct · read-only`; Exit: report.\n" +
      "- Escalation: hand off to `pm`.\n\n" +
      "## Workflow\n\n1. Report.\n";
    const files = { ...input().files, "skills/mstar-wish/SKILL.md": card };
    expect(codes({ skills: { "mstar-wish": card }, files })).toContain("taskpack.card.constraint");
    const authority = card.replace("- Escalation:", "- Authority: read-only report.\n- Escalation:");
    const authorityFiles = { ...input().files, "skills/mstar-wish/SKILL.md": authority };
    expect(codes({ skills: { "mstar-wish": authority }, files: authorityFiles })).not.toContain("taskpack.card.constraint");
  });

  test("frontmatter-only read-only does not satisfy the constraint token", () => {
    const card =
      "---\nname: mstar-wish\ndescription: \"Read-only report.\"\n---\n# Wish\n\n## Entry\n\n" +
      "- Mode: `direct · read-only`; Exit: report.\n" +
      "- Escalation: hand off to `pm`.\n\n" +
      "## Workflow\n\n1. Report.\n";
    const files = { ...input().files, "skills/mstar-wish/SKILL.md": card };
    expect(codes({ skills: { "mstar-wish": card }, files })).toContain("taskpack.card.constraint");
  });

  test("a writable card needs dry-run and before the first edit", () => {
    const writable = CLEAN_CARD.replace("`direct · read-only`", "`direct · writable`");
    expect(codes({ skills: { "mstar-wish": writable }, files: { ...input().files, "skills/mstar-wish/SKILL.md": writable } })).toContain(
      "taskpack.card.constraint",
    );
  });
});

describe("shipped filesystem entry points", () => {
  test("a packaged harness-skills/harness-commands layout resolves routers and owners", () => {
    const root = mkdtempSync(join(tmpdir(), "task-pack-packaged-"));
    try {
      const skillsRoot = join(root, "harness-skills");
      const commandsRoot = join(root, "harness-commands");
      mkdirSync(join(skillsRoot, "mstar-harness-core", "references"), { recursive: true });
      mkdirSync(join(skillsRoot, "mstar-wish", "references", "command-entries"), { recursive: true });
      mkdirSync(commandsRoot, { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-harness-core", "references", "entry-inventory.md"), INVENTORY);
      writeFileSync(join(skillsRoot, "mstar-wish", "SKILL.md"), CLEAN_CARD);
      writeFileSync(join(skillsRoot, "mstar-wish", "references", "command-entries", "amazing-wish.md"), CLEAN_LEAF);
      writeFileSync(join(commandsRoot, "amazing-wish.md"), CLEAN_ROUTER);
      expect(readShippedPackCorpus(skillsRoot).commands).toEqual({ "commands/amazing-wish.md": CLEAN_ROUTER });
      expect(registeredPackSkills(skillsRoot)).toEqual(new Set(["mstar-wish"]));
      expect(lintShippedTaskPacks(skillsRoot)).toEqual({ ok: true, violations: [] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a missing-inventory shipped corpus still reports a skill graph cycle", () => {
    const root = mkdtempSync(join(tmpdir(), "task-pack-cycle-"));
    try {
      const skillsRoot = join(root, "harness-skills");
      mkdirSync(join(skillsRoot, "mstar-a"), { recursive: true });
      mkdirSync(join(skillsRoot, "mstar-b"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-a", "SKILL.md"), skillWithFirst("mstar-a", "mstar-b"));
      writeFileSync(join(skillsRoot, "mstar-b", "SKILL.md"), skillWithFirst("mstar-b", "mstar-a"));
      const result = lintShippedTaskPacks(skillsRoot);
      expect(result.ok).toBe(false);
      expect(result.violations.map((violation) => violation.code)).toEqual(["graph.cycle"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a non-Closure isolated fixture without the registry is accepted", () => {
    const root = mkdtempSync(join(tmpdir(), "task-pack-isolated-"));
    try {
      const skillsRoot = join(root, "harness-skills");
      mkdirSync(join(skillsRoot, "mstar-a"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-a", "SKILL.md"), skillWithFirst("mstar-a", "mstar-harness-core"));
      expect(lintShippedTaskPacks(skillsRoot)).toEqual({ ok: true, violations: [] });
      rmSync(join(skillsRoot, "mstar-a"), { recursive: true, force: true });
      expect(lintShippedTaskPacks(skillsRoot)).toEqual({ ok: true, violations: [] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("declared owners", () => {
  test("a prose skill= before the Closure line never selects the owner", () => {
    const root = mkdtempSync(join(tmpdir(), "task-pack-prose-owner-"));
    try {
      const skillsRoot = join(root, "harness-skills");
      const commandsRoot = join(root, "harness-commands");
      mkdirSync(join(skillsRoot, "mstar-real"), { recursive: true });
      mkdirSync(commandsRoot, { recursive: true });
      const prose =
        "An example: `skill=mstar-decoy; unconditional=SKILL.md` is another pack's line.\n" +
        "- Closure: `skill=mstar-real; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n";
      writeFileSync(join(skillsRoot, "mstar-real", "SKILL.md"), `# card\n\n${prose}`);
      writeFileSync(join(commandsRoot, "example.md"), `# example\n\n${prose}`);
      expect(registeredPackSkills(skillsRoot)).toEqual(new Set(["mstar-real"]));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a skill= without a Closure line registers no owner", () => {
    const root = mkdtempSync(join(tmpdir(), "task-pack-prose-only-"));
    try {
      const skillsRoot = join(root, "harness-skills");
      mkdirSync(join(skillsRoot, "mstar-boot"), { recursive: true });
      writeFileSync(
        join(skillsRoot, "mstar-boot", "SKILL.md"),
        "# boot\n\nAn example closure: `skill=mstar-decoy; unconditional=SKILL.md`.\n",
      );
      expect(registeredPackSkills(skillsRoot)).toEqual(new Set());
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("shipped skill graph", () => {
  test("a core-first corpus has no cycle", () => {
    const result = lintShippedSkillGraph(
      { "mstar-a": skillWithFirst("mstar-a", "mstar-harness-core"), "mstar-harness-core": "# core\n" },
      {},
    );
    expect(result.ok).toBe(true);
  });

  test("two skills that Read each other first report their cycle path", () => {
    const result = lintShippedSkillGraph(
      { "mstar-a": skillWithFirst("mstar-a", "mstar-b"), "mstar-b": skillWithFirst("mstar-b", "mstar-a") },
      {},
    );
    expect(result.ok).toBe(false);
    const cycle = result.violations.find((violation) => violation.code === "graph.cycle");
    expect(cycle?.message).toContain("mstar-a");
    expect(cycle?.message).toContain("mstar-b");
    expect(cycle?.message).toContain("→");
  });

  test("on-demand pointers, excluded segments and handoff prose create no edge", () => {
    const onDemand = {
      "mstar-a": "## Load Order\n\nRead `mstar-harness-core` first. Optional by action: `mstar-b`.\n",
      "mstar-b": "## Load Order\n\nRead `mstar-harness-core` first. `mstar-a` → later.\n",
      "mstar-harness-core": "# core\n",
    };
    expect(lintShippedSkillGraph(onDemand, {}).ok).toBe(true);
    const router = "- Boot: `mstar-harness-core` → `mstar-roles`\n";
    expect(lintShippedSkillGraph({ "mstar-harness-core": "# core\n", "mstar-roles": "# roles\n" }, { "commands/x.md": router }).ok).toBe(true);
    const closing = "- Closure: `skill=mstar-b; unconditional=SKILL.md`\n- Boot: `mstar-a`\n";
    expect(lintShippedSkillGraph({ "mstar-a": "# a\n", "mstar-b": "# b\n" }, { "commands/x.md": closing }).ok).toBe(true);
  });

  test("a skill-to-skill Load Order cycle reports the cycle path", () => {
    const result = lintShippedSkillGraph(
      { "mstar-a": skillWithFirst("mstar-a", "mstar-harness-core"), "mstar-harness-core": "## Load Order\n\nRead `mstar-a` first.\n" },
      {},
    );
    expect(result.ok).toBe(false);
    expect(result.violations.map((violation) => violation.code)).toEqual(["graph.cycle"]);
  });

  test("Layer 0 thin-entry Load Order prose adds no unconditional graph edge over the shipped corpus", () => {
    const shipped = resolve(import.meta.dir, "../../../skills");
    if (!existsSync(shipped)) return;
    const corpus = readShippedPackCorpus(shipped);
    const result = lintShippedSkillGraph(corpus.skills, corpus.commands);
    expect(result.violations).toEqual([]);
  });

  test("a Closure skill= command router contributes its router-to-skill edge", () => {
    const router = "- Closure: `skill=mstar-a; unconditional=SKILL.md`\n";
    const result = lintShippedSkillGraph(
      { "mstar-a": "## Load Order\n\nRead `mstar-b` first.\n", "mstar-b": "## Load Order\n\nRead `mstar-a` first.\n" },
      { "commands/x.md": router },
    );
    expect(result.ok).toBe(false);
    expect(result.violations.map((violation) => violation.code)).toEqual(["graph.cycle"]);
  });
});
