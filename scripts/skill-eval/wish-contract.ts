import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseClosure } from "@mstar-harness/engine/lint";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const WISH_ROUTER_REL = "commands/amazing-wish.md";
export const WISH_CMD_REF_REL = "references/command-entries/amazing-wish.md";
export const WISH_PROMPT_REF_REL = "references/wish-prompt.md";
const SKILLS_DIR = join(REPO_ROOT, "skills");

/** The excluded set every standalone pack declares (entry-contract § Standalone task-pack boot). */
const WISH_EXCLUDED_SKILLS = ["mstar-harness-core", "mstar-roles", "mstar-host"] as const;
export const WISH_TOKENS = ["empty", "constrained", "past-read-only", "user-requested-reusable-prompt", "cross-product-comparison"] as const;

export type WishViolation = { code: string; message: string };
type WishReference = { path: string; tokens: string[] };
type WishContract = { skill: string; unconditional: string[]; excluded: string[]; references: WishReference[] };
type WishEdge = { from: string; to: string; tokens: string[] | null };
export type WishModel = {
  skill: string;
  root: string;
  card: string;
  unconditional: string[];
  references: WishReference[];
  leaves: string[];
  tokens: string[];
  edges: WishEdge[];
  violations: WishViolation[];
};
export type WishScenario = { name: string; tokens: string[]; expect: string[]; forbid: string[] };

const WISH_SCENARIOS: WishScenario[] = [
  { name: "ordinary argument", tokens: [], expect: [], forbid: [WISH_PROMPT_REF_REL] },
  { name: "empty", tokens: ["empty"], expect: [WISH_CMD_REF_REL], forbid: [WISH_PROMPT_REF_REL] },
  { name: "constrained", tokens: ["constrained"], expect: [WISH_CMD_REF_REL], forbid: [WISH_PROMPT_REF_REL] },
  { name: "past read-only", tokens: ["past-read-only"], expect: [WISH_CMD_REF_REL], forbid: [WISH_PROMPT_REF_REL] },
  { name: "user-requested reusable prompt", tokens: ["user-requested-reusable-prompt"], expect: [WISH_PROMPT_REF_REL], forbid: [WISH_CMD_REF_REL] },
  { name: "cross-product comparison", tokens: ["cross-product-comparison"], expect: [WISH_PROMPT_REF_REL], forbid: [WISH_CMD_REF_REL] },
  { name: "one-product comparison (negative)", tokens: [], expect: [], forbid: [WISH_PROMPT_REF_REL] },
];

const WISH_LOAD_VERB = /\b(?:load|open|read|boot|follow|consult|invoke|activate|import|require|use)\b(?!-)/i;
const WISH_LOAD_TARGET = /\b(?:skill|core|role|host|adapter|reference|prompt)\b|mstar-[a-z0-9-]+/i;
const WISH_NAMED_LOAD = /\b(?:load|open|read|boot|follow|consult|invoke|activate|import|require|use)\b(?!-)\s+(?:the\s+)?`[^`\s]{1,60}`/i;
const WISH_TRIGGER_DECLARATION = /\b(?:applies\s+to|opens\s+on)\b/i;
const WISH_ROUTE_VOCAB = /\b(?:opens?|opening|routes?|routing)\b|\bappl(?:y|ies|ying)\s+to\b/i;
const WISH_IMPLICIT_ROUTE = /\b(?:handled|served|covered|processed)\s+here\b/i;
const WISH_ARROW = /→/;

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function declaredSkillName(cardPath: string): string | null {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(read(cardPath));
  const name = block === null ? null : /^name:\s*([A-Za-z0-9._-]+)\s*$/m.exec(block[1]);
  return name?.[1] ?? null;
}

export function resolveSkillRoot(skillName: string, skillsRoot: string = SKILLS_DIR): string | null {
  if (!/^[a-z0-9-]+$/.test(skillName)) return null;
  const matches = readdirSync(skillsRoot).filter((entry) => {
    const card = join(skillsRoot, entry, "SKILL.md");
    return existsSync(card) && declaredSkillName(card) === skillName;
  });
  return matches.length === 1 ? join(skillsRoot, matches[0]) : null;
}

function wishContractPath(root: string, relPath: string): string {
  return relative(REPO_ROOT, resolve(root, relPath)).replace(/\\/g, "/");
}

export function wishContractPathFromRoot(root: string, relPath: string): string {
  return wishContractPath(root, relPath);
}

/**
 * The wish pack's closure reading — the engine's one closure parser, adapted
 * to this pack's model (a pack-specific grammar would be a second parser).
 * see packages/engine/src/domains/lint/task-packs.ts `parseClosure`
 */
function parseClosureContract(text: string, owner: string): { contract: WishContract | null; violations: WishViolation[] } {
  const parsed = parseClosure(text, owner);
  const violations: WishViolation[] = parsed.violations.map((row) => ({ code: row.code, message: row.message }));
  if (parsed.closure === null) return { contract: null, violations };
  const { skill, unconditional, excluded, references, memory } = parsed.closure;
  if (memory) violations.push({ code: "wish.contract.malformed", message: `${owner}: memory= is not a read-only pack segment` });
  // The pack's own scenario vocabulary: the grammar accepts any [a-z0-9-] token,
  // and this pack declares which ones its scenarios name.
  const seenTokens = new Map<string, string>();
  for (const reference of references) {
    for (const token of reference.tokens) {
      if (!(WISH_TOKENS as readonly string[]).includes(token)) {
        violations.push({ code: "wish.contract.unknown-token", message: `${owner}: ${token}` });
      }
      const other = seenTokens.get(token);
      if (other !== undefined) {
        violations.push({ code: "wish.contract.token-collision", message: `${owner}: ${token} on ${other} and ${reference.path}` });
      }
      seenTokens.set(token, reference.path);
    }
  }
  return { contract: { skill, unconditional: unconditional === "" ? [] : [unconditional], excluded, references }, violations };
}

/**
 * Every declared trigger token opens something, and a scenario names it: an
 * unused token is a loading instruction no closure reaches.
 */
function unreachableTokenViolations(contract: WishContract, owner: string): WishViolation[] {
  const declared = new Set(contract.references.flatMap((reference) => reference.tokens));
  const used = new Set(WISH_SCENARIOS.flatMap((scenario) => scenario.tokens));
  return [...declared]
    .filter((token) => !used.has(token))
    .map((token) => ({ code: "wish.contract.unreachable", message: `${owner}: token "${token}" opens no scenario` }));
}

function outsideContractViolations(text: string, owner: string): WishViolation[] {
  const violations: WishViolation[] = [];
  const lines = text.split(/\r?\n/);
  const contract = new Set<number>();
  lines.forEach((raw, index) => {
    const normalized = raw.replace(/^-\s+/, "").replace(/`/g, "").trim();
    if (normalized.startsWith("Closure:")) contract.add(index);
  });
  lines.forEach((raw, index) => {
    if (contract.has(index)) return;
    const line = raw.replace(/`/g, "").trim();
    const flag = (code: string) => violations.push({ code, message: `${owner}:${index + 1} "${line}"` });
    if (/\bBoot:/.test(line)) flag("wish.load.boot");
    if (WISH_ARROW.test(line)) flag("wish.load.arrow");
    const ownFrontmatterName = /^name:\s*mstar-[a-z0-9-]+$/i.test(line);
    if (/\bmstar-[a-z0-9-]+\b/i.test(line) && !ownFrontmatterName) flag("wish.load.target");
    if (/\bhost\s+(?:adapter|reference)\b/i.test(line) || /\badapter\b/i.test(line)) flag("wish.load.target");
    if (/\bprompt\s+reference\b/i.test(line)) flag("wish.load.target");
    if (line.includes("references/")) flag("wish.load.reference");
    if (WISH_LOAD_VERB.test(line) && WISH_LOAD_TARGET.test(line)) flag("wish.load.instruction");
    if (WISH_NAMED_LOAD.test(raw)) flag("wish.load.instruction");
  });
  return violations;
}

function instructionViolations(raw: string, line: string, owner: string, index: number): WishViolation[] {
  const violations: WishViolation[] = [];
  const flag = (code: string) => violations.push({ code, message: `${owner}:${index + 1} "${line}"` });
  if (WISH_LOAD_VERB.test(line) && WISH_LOAD_TARGET.test(line)) flag("wish.leaf.instruction");
  if (WISH_NAMED_LOAD.test(raw)) flag("wish.leaf.instruction");
  return violations;
}

function extractLocalRefs(text: string): string[] {
  return [...new Set((text.match(/references\/[A-Za-z0-9._/-]+/g) ?? []).map((ref) => ref.replace(/[.,;)\]]+$/, "")))];
}

function leafLoadViolations(
  text: string,
  owner: string,
  allowed: Set<string>,
  root: string,
  skillName: string,
  ownTokens: string[],
  siblings: string[],
): WishViolation[] {
  const violations: WishViolation[] = [];
  const lines = text.split(/\r?\n/);
  const siblingForms = siblings.map((sibling) => [
    sibling,
    sibling.slice(sibling.indexOf("references/")),
    sibling.slice(sibling.lastIndexOf("/") + 1),
  ]);
  const declarations: Array<{ line: number; start: number; end: number }> = [];
  lines.forEach((raw, index) => {
    const text = raw.replace(/`/g, "").trim();
    for (const match of text.matchAll(new RegExp(WISH_TRIGGER_DECLARATION.source, "gi"))) {
      const start = match.index ?? 0;
      const rest = text.slice(start);
      const terminator = rest.search(/[.;]/);
      declarations.push({ line: index, start, end: start + (terminator === -1 ? rest.length : terminator) });
    }
  });
  const declaration = declarations.length === 1 ? declarations[0] : null;
  for (const extra of declarations.slice(1)) {
    violations.push({ code: "wish.leaf.route", message: `${owner}:${extra.line + 1} "duplicate trigger declaration"` });
  }
  lines.forEach((raw, index) => {
    const line = raw.replace(/`/g, "").trim();
    const flag = (code: string) => violations.push({ code, message: `${owner}:${index + 1} "${line}"` });
    if (line.startsWith("Closure:")) flag("wish.leaf.contract");
    if (/\bBoot:/.test(line)) flag("wish.load.boot");
    for (const mention of extractLocalRefs(line)) {
      if (!allowed.has(wishContractPath(root, mention))) flag("wish.leaf.undeclared");
    }
    for (const span of raw.match(/`[^`]+`/g) ?? []) {
      const inner = span.slice(1, -1);
      if (!inner.endsWith(".md") || inner.startsWith("references/")) continue;
      if (!allowed.has(wishContractPath(root, inner))) flag("wish.leaf.undeclared");
    }
    if (siblingForms.some((forms) => forms.some((form) => line.includes(form)))) flag("wish.leaf.sibling");
    if (declaration !== null && declaration.line === index) {
      const clause = line.slice(declaration.start, declaration.end);
      const residual = ownTokens
        .reduce((rest, token) => rest.split(token).join(""), clause.replace(WISH_TRIGGER_DECLARATION, ""))
        .replace(/\b(?:and|or)\b/gi, "")
        .replace(/[\s,()`]/g, "");
      if (!ownTokens.some((token) => clause.includes(token)) || residual !== "") flag("wish.leaf.route");
      const outside = `${line.slice(0, declaration.start)} ${line.slice(declaration.end)}`;
      if (WISH_ROUTE_VOCAB.test(outside) || WISH_IMPLICIT_ROUTE.test(outside)) flag("wish.leaf.route");
      if (WISH_ARROW.test(outside)) flag("wish.load.arrow");
    } else if (WISH_ROUTE_VOCAB.test(line) || WISH_IMPLICIT_ROUTE.test(line)) {
      flag("wish.leaf.route");
    }
    if (declaration === null || declaration.line !== index) {
      if (WISH_ARROW.test(line)) flag("wish.load.arrow");
    }
    for (const token of WISH_TOKENS) {
      if (!ownTokens.includes(token) && line.includes(token)) flag("wish.leaf.route");
    }
    for (const name of line.match(/\bmstar-[a-z0-9-]+\b/gi) ?? []) {
      if (name !== skillName) flag("wish.leaf.excluded");
    }
    violations.push(...instructionViolations(raw, line, owner, index));
  });
  return violations;
}

export function wishModelOf(
  routerText: string,
  inventory: Set<string>,
  options: { card?: string; leaves?: Record<string, string>; skillsRoot?: string } = {},
): WishModel {
  const violations: WishViolation[] = [];
  const routerParsed = parseClosureContract(routerText, WISH_ROUTER_REL);
  violations.push(...routerParsed.violations);
  const routerContract = routerParsed.contract;
  if (routerContract === null) {
    return { skill: "", root: "", card: "", unconditional: [], references: [], leaves: [], tokens: [], edges: [], violations };
  }

  const root = resolveSkillRoot(routerContract.skill, options.skillsRoot);
  if (root === null) {
    violations.push({ code: "wish.contract.skill-unknown", message: `skill=${routerContract.skill}` });
    return { skill: routerContract.skill, root: "", card: "", unconditional: [], references: [], leaves: [], tokens: [], edges: [], violations };
  }
  const cardPath = join(root, "SKILL.md");
  const card = relative(REPO_ROOT, cardPath).replace(/\\/g, "/");
  if (!existsSync(cardPath)) {
    violations.push({ code: "wish.contract.missing-file", message: card });
    return { skill: routerContract.skill, root, card, unconditional: [], references: [], leaves: [], tokens: [], edges: [], violations };
  }
  const cardText = options.card ?? read(cardPath);
  const skillParsed = parseClosureContract(cardText, card);
  violations.push(...skillParsed.violations);
  const skillContract = skillParsed.contract;
  if (skillContract === null) {
    return { skill: routerContract.skill, root, card, unconditional: [], references: [], leaves: [], tokens: [], edges: [], violations };
  }

  const toRepoPath = (relPath: string) => wishContractPath(root, relPath);
  const canonical = (contract: WishContract) =>
    [
      contract.skill,
      [...contract.unconditional].sort().join("+"),
      [...contract.excluded].sort().join("+"),
      ...contract.references.map((ref) => `${ref.path}=${[...ref.tokens].sort().join("+")}`).sort(),
    ].join(";");
  if (canonical(routerContract) !== canonical(skillContract)) {
    violations.push({ code: "wish.contract.owner-mismatch", message: "router and task card declare different closures" });
  }

  const excluded = [...new Set(routerContract.excluded)].sort();
  if (excluded.join("+") !== [...WISH_EXCLUDED_SKILLS].sort().join("+")) {
    violations.push({ code: "wish.contract.excluded-set", message: `excluded: ${excluded.join(", ")}` });
  }

  const unconditional = [...new Set(routerContract.unconditional.map(toRepoPath))].sort();
  if (unconditional.length !== routerContract.unconditional.length) {
    violations.push({ code: "wish.contract.duplicate", message: "duplicate unconditional entry" });
  }
  if (unconditional.join("\n") !== card) {
    violations.push({ code: "wish.contract.unconditional", message: `unconditional: ${unconditional.join(", ")}` });
  }

  const references: WishReference[] = [];
  const leafRel = new Map<string, string>();
  for (const contract of [routerContract, skillContract]) {
    const seen = new Set<string>();
    for (const ref of contract.references) {
      const target = toRepoPath(ref.path);
      if (seen.has(target)) {
        violations.push({ code: "wish.contract.duplicate", message: `duplicate reference ${target}` });
      }
      seen.add(target);
      leafRel.set(target, ref.path);
      references.push({ path: target, tokens: ref.tokens });
    }
  }
  const declaredRefs = new Set(references.map((ref) => ref.path));
  for (const target of [...declaredRefs, ...unconditional]) {
    if (declaredRefs.has(target) && unconditional.includes(target)) {
      violations.push({ code: "wish.contract.unconditional-reference", message: target });
    }
    if (WISH_EXCLUDED_SKILLS.some((skill) => target.startsWith(`skills/${skill}`))) {
      violations.push({ code: "wish.contract.excluded", message: target });
    }
    if (!existsSync(join(REPO_ROOT, target))) {
      violations.push({ code: "wish.contract.missing-file", message: target });
    }
  }
  if (declaredRefs.size !== inventory.size || [...declaredRefs].some((path) => !inventory.has(path))) {
    violations.push({ code: "wish.contract.inventory", message: `declared: ${[...declaredRefs].join(", ")}` });
  }

  violations.push(...outsideContractViolations(routerText, WISH_ROUTER_REL));
  violations.push(...outsideContractViolations(cardText, card));

  const edges: WishEdge[] = [];
  for (const target of unconditional) {
    if (target !== WISH_ROUTER_REL) edges.push({ from: WISH_ROUTER_REL, to: target, tokens: null });
  }
  for (const ref of routerContract.references) {
    edges.push({ from: WISH_ROUTER_REL, to: toRepoPath(ref.path), tokens: ref.tokens });
  }
  for (const ref of skillContract.references) {
    edges.push({ from: card, to: toRepoPath(ref.path), tokens: ref.tokens });
  }

  const leaves = [...declaredRefs].sort();
  const allowed = new Set<string>([WISH_ROUTER_REL, card, ...leaves]);
  for (const leaf of leaves) {
    const rel = leafRel.get(leaf) as string;
    const ownTokens = references.find((reference) => reference.path === leaf)?.tokens ?? [];
    const siblings = leaves.filter((other) => other !== leaf);
    const text = options.leaves?.[rel] ?? (existsSync(join(REPO_ROOT, leaf)) ? read(join(REPO_ROOT, leaf)) : "");
    violations.push(...leafLoadViolations(text, leaf, allowed, root, routerContract.skill, ownTokens, siblings));
  }

  for (const scenario of WISH_SCENARIOS) {
    const reached = closureFrom(edges, new Set(scenario.tokens));
    for (const rel of scenario.expect) {
      if (!reached.has(toRepoPath(rel))) {
        violations.push({ code: "wish.scenario.missing", message: `${scenario.name}: ${rel}` });
      }
    }
    for (const rel of scenario.forbid) {
      if (reached.has(toRepoPath(rel))) {
        violations.push({ code: "wish.scenario.unexpected", message: `${scenario.name}: ${rel}` });
      }
    }
  }

  return {
    skill: routerContract.skill,
    root,
    card,
    unconditional,
    references,
    leaves,
    tokens: [...new Set(references.flatMap((ref) => ref.tokens))],
    edges,
    violations,
  };
}

function closureFrom(edges: WishEdge[], activeTokens: Set<string>): Set<string> {
  const seen = new Set<string>([WISH_ROUTER_REL]);
  const queue = [WISH_ROUTER_REL];
  while (queue.length > 0) {
    const node = queue.shift() as string;
    for (const edge of edges) {
      if (edge.from !== node) continue;
      if (edge.tokens !== null && !edge.tokens.some((token) => activeTokens.has(token))) continue;
      if (seen.has(edge.to)) continue;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return seen;
}

export function wishReachable(model: WishModel, activeTokens: Set<string>): Set<string> {
  return closureFrom(model.edges, activeTokens);
}

export function wishScenarios(): readonly WishScenario[] {
  return WISH_SCENARIOS;
}

export function wishScenarioByName(name: string): WishScenario {
  return WISH_SCENARIOS.find((scenario) => scenario.name === name) as WishScenario;
}

export function wishScenarioClosure(model: WishModel, scenario: WishScenario): Set<string> {
  return wishReachable(model, new Set(scenario.tokens));
}

export { declaredSkillName };
