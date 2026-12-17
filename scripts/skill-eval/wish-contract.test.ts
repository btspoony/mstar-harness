import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  WISH_ROUTER_REL,
  WISH_CMD_REF_REL,
  WISH_PROMPT_REF_REL,
  WISH_TOKENS,
  declaredSkillName,
  resolveSkillRoot,
  wishContractPathFromRoot as wishContractPath,
  wishModelOf,
  wishScenarios,
  wishScenarioByName as scenarioByName,
  wishScenarioClosure,
} from "./wish-contract.js";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const SKILLS_DIR = join(REPO_ROOT, "skills");
const read = (path: string) => readFileSync(path, "utf8");

function wishInventory(): Set<string> {
  const paths = new Set<string>();
  const root = join(SKILLS_DIR, "mstar-wish", "references");
  const walk = (dir: string, rel = ""): void => {
    for (const entry of readdirSync(dir)) {
      const absolute = join(dir, entry);
      const relativePath = rel === "" ? entry : `${rel}/${entry}`;
      if (statSync(absolute).isDirectory()) walk(absolute, relativePath);
      else paths.add(`skills/mstar-wish/references/${relativePath}`);
    }
  };
  walk(root);
  return paths;
}

describe("owned entry closure (/amazing-wish task pack)", () => {
  const routerText = read(join(REPO_ROOT, WISH_ROUTER_REL));
  const inventory = wishInventory();
  const model = wishModelOf(routerText, inventory);
  const cardText = read(join(model.root, "SKILL.md"));
  const leafText = (rel: string) => read(join(model.root, rel));
  const codesFor = (router: string, card: string, leaves: Record<string, string> = {}) =>
    wishModelOf(router, inventory, { card, leaves }).violations.map((violation) => violation.code);

  test("the closure contract is clean, exact and fail-closed", () => {
    expect(model.violations).toEqual([]);
    expect(model.skill).toBe("mstar-wish");
    expect(declaredSkillName(join(model.root, "SKILL.md"))).toBe(model.skill);
    expect([...model.unconditional].sort()).toEqual([model.card]);
    expect([...model.leaves].sort()).toEqual(
      [WISH_CMD_REF_REL, WISH_PROMPT_REF_REL].map((rel) => wishContractPath(model.root, rel)).sort(),
    );
    expect([...model.tokens].sort()).toEqual([...WISH_TOKENS].sort());
  });

  test("the card resolves from the router's skill target, not a layout base", () => {
    const unknownTarget = routerText.replace("skill=mstar-wish;", "skill=mstar-unknown;");
    expect(codesFor(unknownTarget, cardText)).toContain("wish.contract.skill-unknown");
    const tempRoot = mkdtempSync(join(tmpdir(), "wish-skill-root-"));
    for (const dir of ["one", "two"]) {
      mkdirSync(join(tempRoot, dir), { recursive: true });
      writeFileSync(join(tempRoot, dir, "SKILL.md"), "---\nname: mstar-wish\n---\n");
    }
    expect(resolveSkillRoot("mstar-wish", tempRoot)).toBeNull();
    expect(resolveSkillRoot("mstar-missing", tempRoot)).toBeNull();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test("positive and negative scenarios distinguish cross-product from one-product comparison", () => {
    const promptRef = wishContractPath(model.root, WISH_PROMPT_REF_REL);
    expect(wishScenarioClosure(model, scenarioByName("cross-product comparison")).has(promptRef)).toBe(true);
    const oneProduct = scenarioByName("one-product comparison (negative)");
    expect(oneProduct.tokens).toEqual([]);
    expect(wishScenarioClosure(model, oneProduct).has(promptRef)).toBe(false);
    expect([...model.tokens]).not.toContain("comparison");
  });

  test("each scenario reaches exactly its declared reference set", () => {
    const reachedByScenarios = new Set<string>();
    for (const scenario of wishScenarios()) {
      const expected = [WISH_ROUTER_REL, model.card, ...scenario.expect.map((rel) => wishContractPath(model.root, rel))];
      const reached = wishScenarioClosure(model, scenario);
      expect([...reached].sort(), scenario.name).toEqual(expected.sort());
      for (const path of reached) reachedByScenarios.add(path);
    }
    for (const leaf of model.leaves) expect(reachedByScenarios.has(leaf), leaf).toBe(true);
  });

  test("unknown tokens and malformed segments fail closed", () => {
    expect(codesFor(routerText, cardText.replace("past-read-only", "past-read-only+always"))).toContain("wish.contract.unknown-token");
    expect(
      codesFor(
        routerText,
        cardText.replace(
          "references/wish-prompt.md=user-requested-reusable-prompt+cross-product-comparison",
          "references/wish-prompt.md=",
        ),
      ),
    ).toContain("taskpack.closure.malformed");
  });

  test("an extra unconditional load or unknown reference fails closed", () => {
    const extraUnconditional = routerText.replace("unconditional=SKILL.md;", "unconditional=SKILL.md+references/wish-prompt.md;");
    expect(codesFor(extraUnconditional, cardText)).toContain("taskpack.closure.malformed");
    expect(codesFor(routerText, cardText.replace("references/command-entries/amazing-wish.md", "references/unknown.md"))).toContain(
      "wish.contract.inventory",
    );
    expect(codesFor(routerText.replace("excluded=mstar-harness-core+mstar-roles+mstar-host; ", ""), cardText)).toContain(
      "wish.contract.excluded-set",
    );
  });

  test("swapped or ambiguous trigger mappings are rejected", () => {
    const swap = (text: string) =>
      text
        .replace("amazing-wish.md=empty+constrained+past-read-only", "amazing-wish.md=user-requested-reusable-prompt+cross-product-comparison")
        .replace("wish-prompt.md=user-requested-reusable-prompt+cross-product-comparison", "wish-prompt.md=empty+constrained+past-read-only");
    expect(codesFor(swap(routerText), cardText)).toContain("wish.contract.owner-mismatch");
    const swapped = codesFor(swap(routerText), swap(cardText));
    expect(swapped).toContain("wish.scenario.missing");
    expect(swapped).toContain("wish.scenario.unexpected");
    const ambiguous = (text: string) =>
      text.replace(
        "amazing-wish.md=empty+constrained+past-read-only",
        "amazing-wish.md=empty+constrained+past-read-only+cross-product-comparison",
      );
    expect(codesFor(ambiguous(routerText), ambiguous(cardText))).toContain("wish.contract.token-collision");
    expect(codesFor(ambiguous(routerText), ambiguous(cardText))).toContain("wish.scenario.unexpected");
  });

  test("an always-true trigger token cannot pass", () => {
    expect(codesFor(routerText, cardText.replace("user-requested-reusable-prompt+cross-product-comparison", "always"))).toContain(
      "wish.contract.unknown-token",
    );
  });

  test("neutral prose is not an instruction or a sibling route", () => {
    const original = leafText(WISH_CMD_REF_REL);
    const neutral = `${original}\nThe report may discuss prompt quality and comparison tradeoffs without loading another file.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: neutral })).toEqual([]);
    const imperative = `${original}\nRead the prompt reference for every request.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: imperative })).toContain("wish.leaf.instruction");
  });

  test("declared references resolve with trailing sentence punctuation", () => {
    const original = leafText(WISH_CMD_REF_REL);
    const pointer = `${original}\nSee references/wish-prompt.md.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: pointer })).toEqual(["wish.leaf.sibling"]);
  });

  test("implicit cross-scenario routing is rejected without pinning neutral vocabulary", () => {
    const original = leafText(WISH_CMD_REF_REL);
    const implicit = `${original}\nReusable prompt requests are handled here.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: implicit })).toEqual(["wish.leaf.route"]);
    const sameLine = original.replace("`past-read-only`.", "`past-read-only`. Reusable prompt requests are handled here.");
    expect(sameLine).not.toBe(original);
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: sameLine })).toEqual(["wish.leaf.route"]);
    const neutral = `${original}\nThe report may discuss prompt quality and comparison tradeoffs; requests remain in their declared scenarios.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: neutral })).toEqual([]);
  });

  test("a leaf that makes the prompt reference unconditional is rejected", () => {
    const leafLoads = `${leafText(WISH_CMD_REF_REL)}\nRead \`references/wish-prompt.md\` for every request.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: leafLoads })).toContain("wish.leaf.instruction");
  });

  test("a leaf that widens its entry with reusable prompt requests is rejected", () => {
    const original = leafText(WISH_CMD_REF_REL);
    const widened = original.replace(
      "Applies to `empty`, `constrained` or `past-read-only`",
      "Applies to `empty`, `constrained` or `past-read-only`, or for reusable prompt requests",
    );
    expect(widened).not.toBe(original);
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: widened })).toContain("wish.leaf.route");
    const sameLine = original.replace("`past-read-only`.", "`past-read-only` and opens for every request.");
    expect(sameLine).not.toBe(original);
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: sameLine })).toContain("wish.leaf.route");
    const routingWord = `${original}\nThe entry routes every request.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: routingWord })).toContain("wish.leaf.route");
  });

  test("a second trigger declaration or extra clause in a leaf is rejected", () => {
    const original = leafText(WISH_CMD_REF_REL);
    const secondDeclaration = `${original}\nOpens on empty, constrained or past-read-only.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: secondDeclaration })).toContain("wish.leaf.route");
    const extraClause = original.replace("`past-read-only`.", "`past-read-only`, and when the request outgrows the read-only entry.");
    expect(extraClause).not.toBe(original);
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: extraClause })).toContain("wish.leaf.route");
  });

  test("a verbless sibling route or foreign trigger in a leaf is rejected", () => {
    const original = leafText(WISH_CMD_REF_REL);
    const siblingRoute = `${original}\nReusable prompt writing lives at references/wish-prompt.md.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: siblingRoute })).toContain("wish.leaf.sibling");
    const foreignTrigger = `${original}\nThe entry also covers cross-product-comparison.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: foreignTrigger })).toContain("wish.leaf.route");
  });

  test("legitimate handoff prose and the canonical leaf declaration stay valid", () => {
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: leafText(WISH_CMD_REF_REL) })).toEqual([]);
    const handoff = `${leafText(WISH_CMD_REF_REL)}\nWork beyond the report hands off to the pm skill or the pm-iteration skill.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: handoff })).toEqual([]);
    const alwaysHandoff = `${leafText(WISH_CMD_REF_REL)}\nAlways hand off implementation to the pm skill.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: alwaysHandoff })).toEqual([]);
  });

  test("target vocabulary without a load verb is not an instruction", () => {
    const original = leafText(WISH_PROMPT_REF_REL);
    const targetOnly = `${original}\nThis target vocabulary names skill core role host adapter reference prompt.\n`;
    expect(codesFor(routerText, cardText, { [WISH_PROMPT_REF_REL]: targetOnly })).toEqual([]);
    const vocabularyWithVerb = `${original}\nRead skill core role host adapter reference prompt.\n`;
    expect(codesFor(routerText, cardText, { [WISH_PROMPT_REF_REL]: vocabularyWithVerb })).toEqual(["wish.leaf.instruction"]);
  });

  test("a second-hop load outside the declared contract is rejected", () => {
    const promptLeaf = leafText(WISH_PROMPT_REF_REL);
    const outside = `${promptLeaf}\nRead \`references/closure-graph.md\` before answering.\n`;
    expect(codesFor(routerText, cardText, { [WISH_PROMPT_REF_REL]: outside })).toContain("wish.leaf.undeclared");
    const excluded = `${promptLeaf}\nLoad \`mstar-harness-core\` before answering.\n`;
    expect(codesFor(routerText, cardText, { [WISH_PROMPT_REF_REL]: excluded })).toContain("wish.leaf.excluded");
    for (const entry of ["pm", "drt"]) {
      const namedLoad = `${promptLeaf}\nLoad \`${entry}\` before answering.\n`;
      expect(codesFor(routerText, cardText, { [WISH_PROMPT_REF_REL]: namedLoad }), entry).toContain("wish.leaf.instruction");
    }
  });

  test("leaf arrow and Boot chains cannot bypass the declared closure", () => {
    const original = leafText(WISH_PROMPT_REF_REL);
    const arrow = `${original}\nThe method lives in skill mstar-wish → SKILL.md.\n`;
    expect(codesFor(routerText, cardText, { [WISH_PROMPT_REF_REL]: arrow })).toEqual(["wish.load.arrow"]);
    const boot = `${original}\n- Boot: mstar-harness-core → mstar-roles → SKILL.md\n`;
    expect(codesFor(routerText, cardText, { [WISH_PROMPT_REF_REL]: boot })).toEqual([
      "wish.load.boot", "wish.load.arrow", "wish.leaf.excluded", "wish.leaf.excluded", "wish.leaf.instruction",
    ]);
  });

  test("additional Boot, skill and reference-load instructions cannot pass", () => {
    const bootAdapter = `${routerText}\n- Boot: this file → skill \`mstar-wish\` → \`SKILL.md\` → host adapter\n`;
    expect(codesFor(bootAdapter, cardText)).toContain("wish.load.boot");
    expect(codesFor(`${routerText}\n- → host adapter\n`, cardText)).toContain("wish.load.arrow");
    expect(codesFor(routerText, `${cardText}\n- Load \`mstar-roles\` when this entry starts.\n`)).toContain("wish.load.target");
    expect(codesFor(routerText, `${cardText}\n- Load skill \`mstar-wish\` when this entry starts.\n`)).toContain("wish.load.instruction");
    expect(codesFor(routerText, `${cardText}\n- Load \`pm\` for planning.\n`)).toContain("wish.load.instruction");
    expect(codesFor(routerText, `${cardText}\nRead \`references/wish-prompt.md\` for every request.\n`)).toContain("wish.load.reference");
    expect(codesFor(routerText, `${cardText}\n- mstar-harness-core is not loaded by default; open it on every request\n`)).toContain(
      "wish.load.target",
    );
    expect(codesFor(routerText, `${cardText}\n- Load the host adapter on every request\n`)).toContain("wish.load.instruction");
    expect(codesFor(routerText, `${cardText}\n- Read the wish prompt reference for every request\n`)).toContain("wish.load.instruction");
    const escalationArrow = routerText.replace(
      "or here to `pm` (active host spelling) / `pm-iteration`.",
      "or here to `pm` (active host spelling) / `pm-iteration`; for every request → wish-prompt.md.",
    );
    expect(codesFor(escalationArrow, cardText)).toContain("wish.load.arrow");
  });
});
