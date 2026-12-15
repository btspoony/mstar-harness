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
  parseClosure,
  parseEntryInventory,
  readShippedPackCorpus,
} from "@mstar-harness/engine/lint";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SKILLS_ROOT = join(REPO_ROOT, "skills");
const INVENTORY = join(SKILLS_ROOT, ENTRY_INVENTORY_REL);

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

  test("shipped amazing-wish and orche still pass the task-pack gate", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    expect(lintTaskPacks(corpus)).toEqual({ ok: true, violations: [] });
    const inventoryRows = rows.map((row) => `${row.form}:${row.name}=${row.closure}`);
    expect(inventoryRows).toEqual(expect.arrayContaining(["command:amazing-wish=pack", "skill:orche=pack"]));
  });

  test("the registered-pack table matches each pack's Closure references", () => {
    const spec = readFileSync(join(REPO_ROOT, "docs/specs/architecture/task-pack-loading.md"), "utf8");
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    const rowsFound = new Map<string, string[]>();
    for (const line of spec.split("\n")) {
      const match = /^\| `\/([a-z0-9-]+)` \| `[^`]+` \| (.+) \|$/.exec(line);
      if (match === null) continue;
      const refs = [...match[2]!.matchAll(/`([^`]+)` \(`([^`]+)`\)/g)]
        .map((entry) => `\`${entry[1]}\` (\`${entry[2]}\`)`)
        .sort();
      rowsFound.set(match[1]!, refs);
    }
    expect(rowsFound.size).toBe(7);
    for (const [pack, refs] of rowsFound) {
      const parsed = parseClosure(corpus.commands[`commands/${pack}.md`] ?? "", pack);
      expect(parsed.closure, pack).not.toBeNull();
      const expected = (parsed.closure?.references ?? [])
        .map((reference) => `\`${reference.path}\` (\`${reference.tokens.join("+")}\`)`)
        .sort();
      expect(refs, pack).toEqual(expected);
    }
  });

  test("the shipped skill graph is acyclic", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    const result = lintShippedSkillGraph(corpus.skills, corpus.commands);
    expect(result.violations.map((violation) => `${violation.code}: ${violation.message}`)).toEqual([]);
  });

  test("orche-with-wish registers as a bounded skill-form pack with two routed references and writable card constraints", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    const card = corpus.files["skills/orche-with-wish/SKILL.md"] ?? "";
    const parsed = parseClosure(card, "skills/orche-with-wish/SKILL.md");
    expect(parsed.violations).toEqual([]);
    expect(parsed.closure?.skill).toBe("orche-with-wish");
    expect(parsed.closure?.unconditional).toBe("SKILL.md");
    expect(parsed.closure?.references).toEqual([
      { path: "references/wish.md", tokens: ["wish"] },
      { path: "references/handoff.md", tokens: ["handoff"] },
    ]);
    expect(corpus.commands["commands/orche-with-wish.md"]).toBeUndefined();
    expect(rows.some((row) => row.form === "skill" && row.name === "orche-with-wish" && row.closure === "pack")).toBe(true);
    expect(rows.some((row) => row.form === "command" && row.name === "orche-with-wish")).toBe(false);
    expect(corpus.files["skills/orche-with-wish/references/wish.md"]).toBeDefined();
    expect(corpus.files["skills/orche-with-wish/references/handoff.md"]).toBeDefined();
    expect(Buffer.byteLength(card)).toBeLessThanOrEqual(CLOSURE_LIMITS.card);
    expect(Buffer.byteLength(card)).toBeLessThanOrEqual(CLOSURE_LIMITS.unconditionalBytes);
    const procedureAt = card.search(PROCEDURE_HEADING);
    expect(procedureAt).toBeGreaterThan(-1);
    for (const token of ["dry-run", "before the first edit", "AC"]) {
      const at = card.toLowerCase().indexOf(token.toLowerCase());
      expect(at, `orche-with-wish states ${token}`).toBeGreaterThan(-1);
      expect(at, `orche-with-wish states ${token} before its procedure`).toBeLessThan(procedureAt);
    }
    expect(card).toContain("Never guess the HC Agent");
  });

  test("each pack's unconditional closure stays within two files and 4,096 bytes", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    for (const row of rows.filter((candidate) => candidate.closure === "pack")) {
      const routerPath = row.form === "command" ? `commands/${row.name}.md` : undefined;
      const router = routerPath === undefined ? undefined : corpus.commands[routerPath];
      const declaration = row.form === "command" ? (router ?? "") : (corpus.skills[row.name] ?? "");
      const parsed = parseClosure(declaration, row.label);
      expect(parsed.violations, row.label).toEqual([]);
      const skill = parsed.closure?.skill;
      expect(skill, row.label).toBeDefined();
      const card = corpus.files[`skills/${skill}/${parsed.closure?.unconditional}`];
      expect(card, row.label).toBeDefined();
      const total = Buffer.byteLength(card ?? "") + (router === undefined ? 0 : Buffer.byteLength(router));
      expect(total, row.label).toBeLessThanOrEqual(CLOSURE_LIMITS.unconditionalBytes);
      if (router !== undefined) expect(Buffer.byteLength(router), row.label).toBeLessThanOrEqual(CLOSURE_LIMITS.router);
      expect(Buffer.byteLength(card ?? ""), row.label).toBeLessThanOrEqual(CLOSURE_LIMITS.card);
    }
  });

  test("the orche card ships under the 3,072-byte ceiling and its report page is routed", () => {
    const card = readFileSync(join(SKILLS_ROOT, "orche", "SKILL.md"), "utf8");
    expect(statSync(join(SKILLS_ROOT, "orche", "SKILL.md")).size).toBeLessThanOrEqual(CLOSURE_LIMITS.card);
    expect(card).toContain("one carrier, no cross-host shape");
    expect(card).toContain("references/report.md=report");
    const reportStep = card.split("\n").find((line) => line.startsWith("6. **Report.**")) ?? "";
    expect(reportStep).toContain("`report`");
    expect(reportStep).not.toContain("references/report.md");
    const report = readFileSync(join(SKILLS_ROOT, "orche", "references", "report.md"), "utf8");
    expect(Buffer.byteLength(report)).toBeLessThanOrEqual(CLOSURE_LIMITS.reference);
  });
});

type MigratedPack = {
  pack: string;
  skill: string;
  card: string;
  constraints: string[];
  scenarios: Record<string, string>;
};

const MIGRATED_PACKS: MigratedPack[] = [
  {
    pack: "amazing-audit",
    skill: "mstar-audit",
    card: "references/command-entries/amazing-audit.md",
    constraints: ["read-only"],
    scenarios: {
      scope: "references/direct/codebase-audit.md",
      report: "references/direct/finding-format.md",
      "target-model": "references/direct/model-fit-audit.md",
    },
  },
  {
    pack: "amazing-test-audit",
    skill: "mstar-audit",
    card: "references/command-entries/amazing-test-audit.md",
    constraints: ["read-only"],
    scenarios: {
      scope: "references/direct/codebase-audit.md",
      report: "references/direct/finding-format.md",
      method: "references/direct/test-audit.md",
    },
  },
  {
    pack: "amazing-pr-review",
    skill: "mstar-audit",
    card: "references/command-entries/amazing-pr-review.md",
    constraints: ["read-only"],
    scenarios: {
      report: "references/direct/finding-format.md",
      method: "references/direct/pr-review.md",
    },
  },
  {
    pack: "amazing-e2e-check",
    skill: "mstar-e2e",
    card: "references/command-entries/amazing-e2e-check.md",
    constraints: ["authorized"],
    scenarios: {
      method: "references/direct/verification.md",
      report: "references/report-template.md",
    },
  },
];

type WritablePack = {
  pack: string;
  skill: string;
  card: string;
  reference: string;
  token: string;
};

const WRITABLE_PACKS: WritablePack[] = [
  {
    pack: "codebase-comment-cleanup",
    skill: "mstar-coding-behavior",
    card: "references/command-entries/codebase-comment-cleanup.md",
    reference: "references/direct/comment-cleanup.md",
    token: "classify",
  },
  {
    pack: "codebase-arch-governance",
    skill: "mstar-coding-behavior",
    card: "references/command-entries/codebase-arch-governance.md",
    reference: "references/direct/architecture-governance.md",
    token: "batch",
  },
  {
    pack: "codebase-skills-improve",
    skill: "mstar-skill-authoring",
    card: "references/command-entries/codebase-skills-improve.md",
    reference: "references/direct/agent-text-ablation.md",
    token: "method",
  },
];

const PROCEDURE_HEADING = /^##\s+[^\r\n]*(?:workflow|procedure|method|steps|protocol)[^\r\n]*$/im;
const FORBIDDEN_PACK_NAMES = ["drt", "mstar-harness-core", "mstar-roles", "mstar-host"];

describe("migrated writable direct packs", () => {
  const corpus = readShippedPackCorpus(SKILLS_ROOT);

  test("each router declares its closure and its card states the writable gate before the procedure", () => {
    for (const pack of WRITABLE_PACKS) {
      const routerPath = `commands/${pack.pack}.md`;
      const router = corpus.commands[routerPath];
      expect(router, routerPath).toBeDefined();
      expect(router).not.toMatch(/^\s*-\s*Boot:/m);
      expect(router).toContain("Closure:");
      const parsed = parseClosure(router ?? "", routerPath);
      expect(parsed.violations, routerPath).toEqual([]);
      expect(parsed.closure?.skill).toBe(pack.skill);
      expect(parsed.closure?.unconditional).toBe(pack.card);
      expect(parsed.closure?.excluded).toEqual(["mstar-harness-core", "mstar-roles", "mstar-host"]);
      expect(parsed.closure?.references).toEqual([{ path: pack.reference, tokens: [pack.token] }]);

      const cardPath = `skills/${pack.skill}/${pack.card}`;
      const card = corpus.files[cardPath] ?? "";
      expect(card, cardPath).not.toBe("");
      expect(card).toMatch(/^\s*-\s*Mode:\s*`direct \u00b7 writable`/m);
      const procedureAt = card.search(PROCEDURE_HEADING);
      expect(procedureAt, `${pack.pack} procedure heading`).toBeGreaterThan(-1);
      for (const token of ["dry-run", "before the first edit"]) {
        const at = card.toLowerCase().indexOf(token);
        expect(at, `${pack.pack} states ${token}`).toBeGreaterThan(-1);
        expect(at, `${pack.pack} states ${token} before its procedure`).toBeLessThan(procedureAt);
      }
      expect(card, `${pack.pack} names its token`).toContain(`\`${pack.token}\``);
      expect(card, pack.pack).toMatch(/\bpm\b|\/iteration-start/);
      const reference = corpus.files[`skills/${pack.skill}/${pack.reference}`] ?? "";
      expect(reference, `${pack.pack} reference`).not.toBe("");
      expect(Buffer.byteLength(card), pack.pack).toBeLessThanOrEqual(CLOSURE_LIMITS.card);
      expect(Buffer.byteLength(reference), pack.pack).toBeLessThanOrEqual(CLOSURE_LIMITS.reference);
      expect(Buffer.byteLength(router ?? "") + Buffer.byteLength(card), pack.pack).toBeLessThanOrEqual(
        CLOSURE_LIMITS.unconditionalBytes,
      );
      expect(
        Buffer.byteLength(router ?? "") + Buffer.byteLength(card) + Buffer.byteLength(reference),
        pack.pack,
      ).toBeLessThanOrEqual(CLOSURE_LIMITS.scenarioBytes);
    }
  });

  test("no writable pack file names an excluded skill, drt, or a Boot chain", () => {
    for (const pack of WRITABLE_PACKS) {
      const paths = [
        `commands/${pack.pack}.md`,
        `skills/${pack.skill}/${pack.card}`,
        `skills/${pack.skill}/${pack.reference}`,
      ];
      for (const path of paths) {
        const text = corpus.commands[path] ?? corpus.files[path] ?? "";
        expect(text.length, path).toBeGreaterThan(0);
        const checked = text.replace(/excluded=mstar-harness-core\+mstar-roles\+mstar-host/g, "");
        for (const name of FORBIDDEN_PACK_NAMES) {
          expect(new RegExp(`\\b${name}\\b`).test(checked), `${path} names ${name}`).toBe(false);
        }
        expect(checked, path).not.toMatch(/^\s*-\s*Boot:/m);
      }
    }
  });

  test("each writable card keeps its dry-run, AC-before-edit and forbidden-action boundary", () => {
    for (const pack of WRITABLE_PACKS) {
      const card = corpus.files[`skills/${pack.skill}/${pack.card}`] ?? "";
      expect(card, pack.pack).toMatch(/dry-run[^\n]*\b(?:no edit|writes nothing|stop)/i);
      expect(card, pack.pack).toMatch(/(?:no|never)[^\n]*\b(?:issue capture|issue|merge|plan file|workflow row)/i);
      expect(card, pack.pack).toMatch(/\bAC\b/);
    }
  });

  test("the arch-governance card names both rounds recoveries before its triggered reference and procedure", () => {
    const corpus = readShippedPackCorpus(SKILLS_ROOT);
    const card = corpus.files["skills/mstar-coding-behavior/references/command-entries/codebase-arch-governance.md"] ?? "";
    const procedureAt = card.search(/^##\s+Workflow\b/m);
    const referenceAt = card.search(/references\/direct\/architecture-governance\.md/);
    expect(procedureAt).toBeGreaterThan(-1);
    expect(referenceAt).toBeGreaterThan(-1);
    for (const recovery of ["omit `rounds`", "positive integer"]) {
      const at = card.indexOf(recovery);
      expect(at, recovery).toBeGreaterThanOrEqual(0);
      expect(at, recovery).toBeLessThan(referenceAt);
      expect(at, recovery).toBeLessThan(procedureAt);
    }
  });

  test("each writable reference opens only on its declared token and stays inside its skill", () => {
    for (const pack of WRITABLE_PACKS) {
      const card = corpus.files[`skills/${pack.skill}/${pack.card}`] ?? "";
      const opening = card.match(new RegExp("`" + pack.token + "`[^\\n]*", "g")) ?? [];
      expect(opening.length, pack.pack).toBeGreaterThan(0);
      const router = corpus.commands[`commands/${pack.pack}.md`] ?? "";
      expect(router, pack.pack).toContain(`${pack.reference}=${pack.token}`);
    }
  });
});

describe("migrated read-only and verification direct packs", () => {
  const corpus = readShippedPackCorpus(SKILLS_ROOT);

  test("each pack closure matches its declared trigger tokens and scenario closures", () => {
    for (const pack of MIGRATED_PACKS) {
      const routerPath = `commands/${pack.pack}.md`;
      const router = corpus.commands[routerPath];
      expect(router, routerPath).toBeDefined();
      expect(router).not.toMatch(/^\s*-\s*Boot:/m);
      expect(router).toContain("Closure:");
      const parsed = parseClosure(router ?? "", routerPath);
      expect(parsed.violations, routerPath).toEqual([]);
      const closure = parsed.closure;
      expect(closure?.skill).toBe(pack.skill);
      expect(closure?.unconditional).toBe(pack.card);
      expect(closure?.excluded).toEqual(["mstar-harness-core", "mstar-roles", "mstar-host"]);
      const declaredTokens = (closure?.references ?? []).flatMap((reference) => reference.tokens).sort();
      expect(declaredTokens, pack.pack).toEqual(Object.keys(pack.scenarios).sort());
      const routerBytes = Buffer.byteLength(router ?? "");
      const cardPath = `skills/${pack.skill}/${pack.card}`;
      const card = corpus.files[cardPath];
      expect(card, cardPath).toBeDefined();
      const cardBytes = Buffer.byteLength(card ?? "");
      for (const [token, expectedReference] of Object.entries(pack.scenarios)) {
        const opening = (closure?.references ?? []).filter((reference) => reference.tokens.includes(token));
        expect(opening.map((reference) => reference.path), `${pack.pack}:${token}`).toEqual([expectedReference]);
        const referencePath = `skills/${pack.skill}/${expectedReference}`;
        const reference = corpus.files[referencePath];
        expect(reference, referencePath).toBeDefined();
        expect(routerBytes + cardBytes + Buffer.byteLength(reference ?? ""), `${pack.pack}:${token}`).toBeLessThanOrEqual(
          CLOSURE_LIMITS.scenarioBytes,
        );
        expect(card, `${pack.pack} names ${token}`).toContain(`\`${token}\``);
      }
    }
  });

  test("no pack file names an excluded skill or loader outside its excluded declaration", () => {
    for (const pack of MIGRATED_PACKS) {
      const paths = [
        `commands/${pack.pack}.md`,
        `skills/${pack.skill}/${pack.card}`,
        ...Object.values(pack.scenarios).map((reference) => `skills/${pack.skill}/${reference}`),
      ];
      for (const path of paths) {
        const text = corpus.commands[path] ?? corpus.files[path] ?? "";
        expect(text.length, path).toBeGreaterThan(0);
        const checked = text.replace(/excluded=mstar-harness-core\+mstar-roles\+mstar-host/g, "");
        for (const name of FORBIDDEN_PACK_NAMES) {
          expect(new RegExp(`\\b${name}\\b`).test(checked), `${path} names ${name}`).toBe(false);
        }
        expect(checked, path).not.toMatch(/^\s*-\s*Boot:/m);
      }
    }
  });

  test("each card states its mode constraint before its procedure and names the escalation", () => {
    for (const pack of MIGRATED_PACKS) {
      const card = corpus.files[`skills/${pack.skill}/${pack.card}`] ?? "";
      expect(card, pack.pack).toMatch(/^\s*-\s*Mode:\s*`direct \u00b7 (?:read-only|verification)`/m);
      const procedureAt = card.search(PROCEDURE_HEADING);
      expect(procedureAt, `${pack.pack} procedure heading`).toBeGreaterThan(-1);
      for (const constraint of pack.constraints) {
        const at = card.toLowerCase().indexOf(constraint.toLowerCase());
        expect(at, `${pack.pack} states ${constraint}`).toBeGreaterThan(-1);
        expect(at, `${pack.pack} states ${constraint} before its procedure`).toBeLessThan(procedureAt);
      }
      expect(card, pack.pack).toMatch(/\bpm\b|\/iteration-start/);
    }
  });

  test("the PR card keeps its read-only boundary and lead-route stop", () => {
    const card = corpus.files["skills/mstar-audit/references/command-entries/amazing-pr-review.md"] ?? "";
    expect(card).toContain("never posts a GitHub Review");
    expect(card).toMatch(/`default`\s*\/\s*`deep`[^\n]*stop[^\n]*(?:pm|\/iteration-start)/i);
  });

  test("the E2E card keeps explicit-scenario authorization before any run", () => {
    const card = corpus.files["skills/mstar-e2e/references/command-entries/amazing-e2e-check.md"] ?? "";
    const authorizationAt = card.toLowerCase().indexOf("authorized");
    const procedureAt = card.search(PROCEDURE_HEADING);
    expect(authorizationAt).toBeGreaterThan(-1);
    expect(authorizationAt).toBeLessThan(procedureAt);
    expect(card).toMatch(/explicit[^\n]*authorization[^\n]*before any run/i);
  });
});
