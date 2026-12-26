/**
 * Engine task-pack gates — synthetic fixtures for closure grammar, budgets,
 * registration, card constraints, and skill graph checks.
 * see docs/specs/architecture/task-pack-loading.md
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
  "| `pm` skill | `lead` | `none` | `layer0` |",
  "| `pm-iteration` skill | `lead` | `none` | `layer0` |",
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

const pad = (text: string, size: number): string => {
  if (Buffer.byteLength(text) > size) throw new Error(`${Buffer.byteLength(text)} > ${size}`);
  return text + "x".repeat(size - Buffer.byteLength(text));
};

const input = (overrides: Partial<TaskPackInput> = {}): TaskPackInput => ({
  inventory: INVENTORY,
  commands: { "commands/amazing-wish.md": CLEAN_ROUTER },
  skills: { "mstar-wish": CLEAN_CARD },
  files: {
    "skills/mstar-wish/SKILL.md": CLEAN_CARD,
    "skills/mstar-wish/references/command-entries/amazing-wish.md": CLEAN_LEAF,
  },
  ...overrides,
});

const codes = (overrides: Partial<TaskPackInput> = {}): string[] =>
  lintTaskPacks(input(overrides)).violations.map((v) => v.code);

const cardOverrides = (card: string): Partial<TaskPackInput> => ({
  skills: { "mstar-wish": card },
  files: { ...input().files, "skills/mstar-wish/SKILL.md": card },
});

const skillWithFirst = (name: string, first: string): string =>
  `---\nname: ${name}\n---\n\n## Load Order\n\nRead \`${first}\` first.\n`;

function withTempDir(prefix: string, fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), prefix));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("closure grammar and entry inventory", () => {
  test("parses shipped shape and enforces single skill=-prefixed line", () => {
    const parsed = parseClosure(CLEAN_ROUTER, "router");
    expect(parsed.violations).toEqual([]);
    expect(parsed.closure).toMatchObject({
      skill: "mstar-wish",
      unconditional: "SKILL.md",
      excluded: ["mstar-harness-core", "mstar-roles", "mstar-host"],
      references: [{ path: "references/command-entries/amazing-wish.md", tokens: ["empty"] }],
    });
    expect(parseClosure(`${CLEAN_ROUTER}- Closure: \`skill=mstar-wish; unconditional=SKILL.md\`\n`, "r").violations.map((v) => v.code)).toContain("taskpack.inventory.duplicate");
    expect(parseClosure(CLEAN_ROUTER.replace("skill=mstar-wish; ", ""), "r").closure).toBeNull();
    expect(parseClosure(CLEAN_ROUTER.replace("amazing-wish.md=empty", "amazing-wish.md="), "r").violations.map((v) => v.code)).toContain("taskpack.closure.malformed");
    expect(parseClosure(CLEAN_ROUTER.replace("references/command-entries/amazing-wish.md=empty", "references/a.md=shared; references/b.md=shared"), "r").violations.map((v) => v.code)).toContain("taskpack.closure.malformed");
  });

  test("parses Closure column, rejects unknown values, and flags duplicates", () => {
    const parsed = parseEntryInventory(INVENTORY);
    expect(parsed.violations).toEqual([]);
    expect(parsed.rows.map((r) => `${r.form}:${r.name}=${r.closure}`)).toEqual(["skill:pm=layer0", "skill:pm-iteration=layer0", "command:amazing-wish=pack"]);
    const extras = `${INVENTORY}| \`orche\` skill | \`orchestration\` | \`none\` | \`layer0\` |\n| \`drt\` skill | routed direct | bound View | \`tracked exception\` |\n`;
    expect(parseEntryInventory(extras).rows.map((r) => `${r.form}:${r.name}=${r.closure}`)).toContain("skill:drt=tracked exception");
    const malformed = parseEntryInventory(INVENTORY.replace("| `pm` skill | `lead` | `none` | `layer0` |", "| `pm` skill | `lead` | `none` | `sometimes` |")).violations.find((v) => v.code === "taskpack.inventory.malformed");
    expect(malformed?.message).toContain("expected layer0, pack or tracked exception");
    expect(malformed?.message).not.toContain("or drt");
    expect(parseEntryInventory(`${INVENTORY}| \`/amazing-wish\` | \`direct · read-only\` | \`none\` | \`pack\` |\n`).violations.map((v) => v.code)).toContain("taskpack.inventory.duplicate");
  });
});

describe("registration gates", () => {
  test("missing registry, empty fixture, clean pack, and Layer 0 orche", () => {
    expect(lintTaskPacks({ inventory: "", commands: {}, skills: { "mstar-wish": CLEAN_CARD }, files: { "skills/mstar-wish/SKILL.md": CLEAN_CARD } }).violations.map((v) => v.code)).toContain("taskpack.inventory.missing");
    expect(lintTaskPacks({ inventory: "", commands: {}, skills: {}, files: {} })).toEqual({ ok: true, violations: [] });
    expect(lintTaskPacks({ inventory: "", commands: { "commands/amazing-wish.md": CLEAN_ROUTER }, skills: {}, files: {} }).violations.map((v) => v.code)).toContain("taskpack.inventory.missing");
    expect(lintTaskPacks(input())).toEqual({ ok: true, violations: [] });

    const inventory = `${INVENTORY}| \`orche\` skill | \`orchestration\` | \`none\` | \`layer0\` |\n`;
    const orche = "---\nname: orche\n---\n# Orche\n\n## Entry\n\n- Mode: `orchestration`; View: `none`.\n\n## Load Order\n\nOn demand: `references/report.md`, `mstar-dispatch-gates`.\n";
    expect(lintTaskPacks(input({ inventory, skills: { "mstar-wish": CLEAN_CARD, orche }, files: { ...input().files, "skills/orche/SKILL.md": orche } }))).toEqual({ ok: true, violations: [] });
    const stale = orche.replace("- Mode:", "- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n- Mode:");
    expect(codes({ inventory, skills: { "mstar-wish": CLEAN_CARD, orche: stale }, files: { ...input().files, "skills/orche/SKILL.md": stale } })).toContain("taskpack.inventory.missing");
  });

  test("router/pack/card mismatches, ownership, duplicate reporting, and tracked exceptions", () => {
    expect(codes({ inventory: INVENTORY.replace("| `pack` |", "| `layer0` |") })).toContain("taskpack.inventory.missing");
    expect(codes({ inventory: `${INVENTORY}| \`/amazing-test-audit\` | \`direct · read-only\` | \`code-reviewer\` | \`pack\` |\n` })).toContain("taskpack.inventory.stale");
    expect(codes({ inventory: `${INVENTORY}| \`/amazing-wish\` | \`direct · read-only\` | \`none\` | \`pack\` |\n` })).toContain("taskpack.inventory.duplicate");
    expect(codes(cardOverrides(CLEAN_CARD.replace("references/command-entries/amazing-wish.md=empty", "references/command-entries/amazing-wish.md=empty+constrained")))).toContain("taskpack.inventory.duplicate");

    const cardPath = "skills/mstar-wish/references/command-entries/amazing-wish.md";
    const router = CLEAN_ROUTER.replace("unconditional=SKILL.md", `unconditional=${cardPath.slice("skills/mstar-wish/".length)}`);
    const subCard = `---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n- Closure: \`skill=mstar-wish; unconditional=${cardPath.slice("skills/mstar-wish/".length)}; excluded=mstar-harness-core+mstar-roles+mstar-host; references/command-entries/amazing-wish.md=other\`\n`;
    const noSkillClosure = { "mstar-wish": "---\nname: mstar-wish\n---\n# Wish\n\nNo closure here.\n" };
    expect(codes({ commands: { "commands/amazing-wish.md": router }, skills: noSkillClosure, files: { ...input().files, [cardPath]: subCard } })).toContain("taskpack.inventory.duplicate");
    expect(codes({ commands: { "commands/amazing-wish.md": router }, skills: noSkillClosure, files: { ...input().files, [cardPath]: subCard.replace("=other", "=empty") } })).not.toContain("taskpack.inventory.duplicate");

    const relayResult = lintTaskPacks(input({
      inventory: `${INVENTORY}| \`/relay\` | \`direct · read-only\` | \`none\` | \`pack\` |\n`,
      commands: { "commands/amazing-wish.md": CLEAN_ROUTER, "commands/relay.md": CLEAN_ROUTER.replace("name: amazing-wish", "name: relay") },
    }));
    expect(relayResult.violations.map((v) => v.code)).not.toContain("taskpack.closure.malformed");
    expect(relayResult.violations.some((v) => v.message.includes("does not own this pack"))).toBe(false);

    const skillInv = INVENTORY.replace("| `/amazing-wish` (standalone pack) | `direct · read-only` | `none` | `pack` |", "| `mstar-wish` skill (standalone pack) | `direct · read-only` | `none` | `pack` |");
    const wrongOwner = lintTaskPacks(input({ inventory: skillInv, commands: {}, ...cardOverrides(CLEAN_CARD.replace("skill=mstar-wish", "skill=mstar-other")) }));
    expect(wrongOwner.violations.map((v) => v.code)).toContain("taskpack.closure.malformed");
    expect(wrongOwner.violations.some((v) => v.message.includes("does not own this pack"))).toBe(true);

    const bareSkill = "---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n- Mode: `direct · read-only`; Exit: report.\n- Escalation: hand off to `pm`.\n\n## Workflow\n\n1. Read-only report.\n";
    expect(codes({ inventory: `${INVENTORY}| \`mstar-wish\` skill (standalone pack) | \`direct · read-only\` | \`none\` | \`pack\` |\n`, ...cardOverrides(bareSkill) })).toContain("taskpack.inventory.stale");

    const badExcluded = codes(cardOverrides(CLEAN_CARD.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", "excluded=mstar-roles+mstar-host")));
    expect(badExcluded.filter((c) => c === "taskpack.closure.excluded-set")).toHaveLength(1);
    expect(badExcluded.filter((c) => c === "taskpack.inventory.duplicate")).toHaveLength(1);

    const badToken = codes(cardOverrides(CLEAN_CARD.replace("references/command-entries/amazing-wish.md=empty", "references/command-entries/amazing-wish.md=Bad_Token")));
    expect(badToken.filter((c) => c === "taskpack.closure.malformed")).toHaveLength(1);
    expect(badToken.filter((c) => c === "taskpack.inventory.duplicate")).toHaveLength(1);

    expect(codes({ inventory: `${INVENTORY}| \`drt\` skill | routed direct | bound View | \`layer0\` |\n` })).toContain("taskpack.inventory.untracked");
    const retiredDrt = codes({ inventory: `${INVENTORY}| \`/codebase-comment-cleanup\` | \`direct · writable\` | \`fullstack-dev\` | \`drt\` |\n` });
    expect(retiredDrt).toContain("taskpack.inventory.untracked");
    expect(retiredDrt).not.toContain("taskpack.inventory.malformed");
    expect(codes({ inventory: `${INVENTORY}| \`/codebase-comment-cleanup\` | \`direct · writable\` | \`fullstack-dev\` | \`pack\` |\n` })).not.toContain("taskpack.inventory.untracked");
    expect(codes({ inventory: `${INVENTORY}| \`/codebase-arch-governance\` | \`direct · writable\` | \`fullstack-dev\` | \`layer0\` |\n` })).toContain("taskpack.inventory.untracked");
    expect(codes({ inventory: `${INVENTORY}| \`/codebase-arch-governance\` | \`direct · writable\` | \`fullstack-dev\` | \`tracked exception\` |\n` })).not.toContain("taskpack.inventory.untracked");

    const drtInv = `${INVENTORY}| \`drt\` skill | routed direct | bound View | \`tracked exception\` |\n`;
    expect(codes({ inventory: drtInv, skills: { "mstar-wish": CLEAN_CARD, drt: "---\nname: drt\n---\n# drt\n\nNo source named.\n" } })).toContain("taskpack.exception.source");
    const sourced = "---\nname: drt\n---\n# drt\n\n## Entry\n\nSelect from `mstar-roles/references/capability-declarations.json`.\n";
    expect(codes({ inventory: drtInv, skills: { "mstar-wish": CLEAN_CARD, drt: sourced } })).not.toContain("taskpack.exception.source");
    expect(parseClosure(sourced, "skills/drt/SKILL.md").closure).toBeNull();
  });
});

describe("closure segments and byte budgets", () => {
  test("excluded set, empty segments, retired memory=, bad tokens, and cross-skill paths", () => {
    expect(codes({ commands: { "commands/amazing-wish.md": CLEAN_ROUTER.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", "excluded=mstar-roles+mstar-host") } })).toContain("taskpack.closure.excluded-set");
    for (const bad of ["mstar-harness-core++mstar-roles+mstar-host", "mstar-harness-core+mstar-roles+mstar-host+"]) {
      expect(parseClosure(CLEAN_ROUTER.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", `excluded=${bad}`), "r").violations.map((v) => v.code), bad).toContain("taskpack.closure.malformed");
    }
    expect(codes({
      commands: { "commands/amazing-wish.md": CLEAN_ROUTER.replace("; references/command-entries/amazing-wish.md=empty", "; memory=relevant-only; references/command-entries/amazing-wish.md=empty") },
      files: { ...input().files, "skills/mstar-wish/SKILL.md": CLEAN_CARD.replace("; references/command-entries/amazing-wish.md=empty", "; memory=relevant-only; references/command-entries/amazing-wish.md=empty") },
    })).toContain("taskpack.closure.malformed");
    for (const bad of ["Report", "Bad_Token", "report+"]) {
      const parsed = parseClosure(CLEAN_ROUTER.replace("amazing-wish.md=empty", `amazing-wish.md=${bad}`), "r");
      expect(parsed.violations.map((v) => v.code), bad).toContain("taskpack.closure.malformed");
      expect(parsed.closure?.references, bad).toEqual([]);
    }
    expect(codes({ commands: { "commands/amazing-wish.md": CLEAN_ROUTER.replace("unconditional=SKILL.md", "unconditional=../mstar-audit/SKILL.md") } })).toContain("taskpack.closure.cross-skill");
    expect(codes({ commands: { "commands/amazing-wish.md": CLEAN_ROUTER.replace("references/command-entries/amazing-wish.md", "/etc/passwd.md") } })).toContain("taskpack.closure.cross-skill");
  });

  test("router, card, and reference byte ceilings enforce exact boundary", () => {
    const atRouter = pad(CLEAN_ROUTER, CLOSURE_LIMITS.router);
    expect(codes({ commands: { "commands/amazing-wish.md": atRouter } }).filter((c) => c === "taskpack.budget.router")).toEqual([]);
    expect(codes({ commands: { "commands/amazing-wish.md": `${atRouter}x` } })).toContain("taskpack.budget.router");
    expect(codes(cardOverrides(pad(CLEAN_CARD, CLOSURE_LIMITS.card + 1)))).toContain("taskpack.budget.card");
    expect(codes({ files: { ...input().files, "skills/mstar-wish/references/command-entries/amazing-wish.md": pad(CLEAN_LEAF, CLOSURE_LIMITS.reference + 1) } })).toContain("taskpack.budget.reference");
    expect(codes({
      commands: { "commands/amazing-wish.md": atRouter },
      files: {
        "skills/mstar-wish/SKILL.md": pad(CLEAN_CARD, CLOSURE_LIMITS.card),
        "skills/mstar-wish/references/command-entries/amazing-wish.md": pad(CLEAN_LEAF, CLOSURE_LIMITS.reference),
      },
    })).toEqual([]);
  });
});

describe("card constraints", () => {
  test.each<[string, string, boolean]>([
    ["writable late constraints", CLEAN_CARD.replace("`direct · read-only`", "`direct · writable`").replace("1. Read-only: no edit, no commit.", "1. Edit.\n\nDry-run first; before the first edit, publish AC."), true],
    ["verification missing authorized checks", CLEAN_CARD.replace("`direct · read-only`", "`direct · verification`"), true],
    ["verification with authorized checks", CLEAN_CARD.replace("`direct · read-only`", "`direct · verification`").replace("- Escalation:", "- Authorized checks only; record each command's result and range.\n- Escalation:"), false],
    ["missing escalation", CLEAN_CARD.replace("- Escalation: work beyond it hands off to `pm` or `pm-iteration`.\n", ""), true],
    ["incidental pm outside escalation", CLEAN_CARD.replace("- Escalation: work beyond it hands off to `pm` or `pm-iteration`.\n", "").replace("## Workflow", "## Workflow\n\nMention `pm` and `pm-iteration` here only."), true],
    ["mode line alone cannot satisfy constraint", "---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n- Mode: `direct · read-only`; Exit: report.\n- Escalation: hand off to `pm`.\n\n## Workflow\n\n1. Report.\n", true],
    ["authority line satisfies read-only constraint", "---\nname: mstar-wish\n---\n# Wish\n\n## Entry\n\n- Mode: `direct · read-only`; Exit: report.\n- Authority: read-only report.\n- Escalation: hand off to `pm`.\n\n## Workflow\n\n1. Report.\n", false],
    ["frontmatter-only read-only cannot satisfy constraint", "---\nname: mstar-wish\ndescription: \"Read-only report.\"\n---\n# Wish\n\n## Entry\n\n- Mode: `direct · read-only`; Exit: report.\n- Escalation: hand off to `pm`.\n\n## Workflow\n\n1. Report.\n", true],
    ["writable without dry-run and before-first-edit", CLEAN_CARD.replace("`direct · read-only`", "`direct · writable`"), true],
  ])("%s", (_label, card, shouldFail) => {
    const found = codes(cardOverrides(card));
    if (shouldFail) expect(found).toContain("taskpack.card.constraint");
    else expect(found).not.toContain("taskpack.card.constraint");
  });
});

describe("shipped filesystem entry points and declared owners", () => {
  test("packaged layout, missing-inventory cycle, isolated fixture, and prose-owner guards", () => {
    withTempDir("task-pack-fs-", (root) => {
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
    });

    withTempDir("task-pack-cycle-", (root) => {
      const skillsRoot = join(root, "harness-skills");
      mkdirSync(join(skillsRoot, "mstar-a"), { recursive: true });
      mkdirSync(join(skillsRoot, "mstar-b"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-a", "SKILL.md"), skillWithFirst("mstar-a", "mstar-b"));
      writeFileSync(join(skillsRoot, "mstar-b", "SKILL.md"), skillWithFirst("mstar-b", "mstar-a"));
      expect(lintShippedTaskPacks(skillsRoot).violations.map((v) => v.code)).toEqual(["graph.cycle"]);
    });

    withTempDir("task-pack-isolated-", (root) => {
      const skillsRoot = join(root, "harness-skills");
      mkdirSync(join(skillsRoot, "mstar-a"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-a", "SKILL.md"), skillWithFirst("mstar-a", "mstar-harness-core"));
      expect(lintShippedTaskPacks(skillsRoot)).toEqual({ ok: true, violations: [] });
      rmSync(join(skillsRoot, "mstar-a"), { recursive: true, force: true });
      expect(lintShippedTaskPacks(skillsRoot)).toEqual({ ok: true, violations: [] });
    });

    withTempDir("task-pack-prose-owner-", (root) => {
      const skillsRoot = join(root, "harness-skills");
      const commandsRoot = join(root, "harness-commands");
      mkdirSync(join(skillsRoot, "mstar-real"), { recursive: true });
      mkdirSync(commandsRoot, { recursive: true });
      const prose = "An example: `skill=mstar-decoy; unconditional=SKILL.md`.\n- Closure: `skill=mstar-real; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n";
      writeFileSync(join(skillsRoot, "mstar-real", "SKILL.md"), `# card\n\n${prose}`);
      writeFileSync(join(commandsRoot, "example.md"), `# example\n\n${prose}`);
      expect(registeredPackSkills(skillsRoot)).toEqual(new Set(["mstar-real"]));
      mkdirSync(join(skillsRoot, "mstar-boot"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-boot", "SKILL.md"), "# boot\n\nAn example closure: `skill=mstar-decoy; unconditional=SKILL.md`.\n");
      expect(registeredPackSkills(skillsRoot)).toEqual(new Set(["mstar-real"]));
    });
  });
});

describe("shipped skill graph", () => {
  test("core-first, on-demand pointers, excluded segments, cycles, router edges, and shipped corpus", () => {
    expect(lintShippedSkillGraph({ "mstar-a": skillWithFirst("mstar-a", "mstar-harness-core"), "mstar-harness-core": "# core\n" }, {}).ok).toBe(true);
    const cycle = lintShippedSkillGraph({ "mstar-a": skillWithFirst("mstar-a", "mstar-b"), "mstar-b": skillWithFirst("mstar-b", "mstar-a") }, {});
    expect(cycle.ok).toBe(false);
    expect(cycle.violations.find((v) => v.code === "graph.cycle")?.message).toContain("mstar-a");
    expect(cycle.violations.find((v) => v.code === "graph.cycle")?.message).toContain("→");

    expect(lintShippedSkillGraph({
      "mstar-a": "## Load Order\n\nRead `mstar-harness-core` first. Optional by action: `mstar-b`.\n",
      "mstar-b": "## Load Order\n\nRead `mstar-harness-core` first. `mstar-a` → later.\n",
      "mstar-harness-core": "# core\n",
    }, {}).ok).toBe(true);
    expect(lintShippedSkillGraph({ "mstar-harness-core": "# core\n", "mstar-roles": "# roles\n" }, { "commands/x.md": "- Boot: `mstar-harness-core` → `mstar-roles`\n" }).ok).toBe(true);
    expect(lintShippedSkillGraph({ "mstar-a": "# a\n", "mstar-b": "# b\n" }, { "commands/x.md": "- Closure: `skill=mstar-b; unconditional=SKILL.md`\n- Boot: `mstar-a`\n" }).ok).toBe(true);
    expect(lintShippedSkillGraph({ "mstar-a": skillWithFirst("mstar-a", "mstar-harness-core"), "mstar-harness-core": "## Load Order\n\nRead `mstar-a` first.\n" }, {}).violations.map((v) => v.code)).toEqual(["graph.cycle"]);
    expect(lintShippedSkillGraph({ "mstar-a": "## Load Order\n\nRead `mstar-b` first.\n", "mstar-b": "## Load Order\n\nRead `mstar-a` first.\n" }, { "commands/x.md": "- Closure: `skill=mstar-a; unconditional=SKILL.md`\n" }).violations.map((v) => v.code)).toEqual(["graph.cycle"]);

    const shipped = resolve(import.meta.dir, "../../../skills");
    if (existsSync(shipped)) {
      const corpus = readShippedPackCorpus(shipped);
      expect(lintShippedSkillGraph(corpus.skills, corpus.commands).violations).toEqual([]);
    }
  });
});
