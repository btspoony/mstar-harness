/**
 * scripts/skill-eval/closure.test.ts — skill load closure
 * (SP2). Task 1 captured the before-state pins (HEAD 5d7aab93, conflict
 * inventory C1–C3); Task 2 applied the A2 semantics and FLIPPED the pins to
 * the after-state (single role-selection authority in the roles hub, core
 * as pointer/lifecycle authority, none-coherent leaf boundary, narrow
 * roles-bootstrap exception in lintLoadOrder).
 *
 * What it pins (after-state, A2 applied):
 * 1. Reference integrity — every local file/directory referenced by the
 * roles hub, its role references, and the shared leaf block resolves on
 * disk; cross-skill `references/...` mentions resolve too. No cycles in
 * the unconditional required-read graph (which no longer contains a
 * leaf→core edge — `none` is coherent without core).
 * 2. Load-bearing anchors — the AC3 blocks (Completion Report / Git NEVER /
 * Non-Recursive Dispatch Rule / Shared anti-recursion NEVER in the shared
 * leaf block; roles Load Order + mapping; core 状态机) still exist. A
 * heading's presence proves the section exists; it proves nothing about
 * compliance with the policy inside — see the owners below.
 * 3. Route matrix from Plan 01 cases (scripts/skill-eval/cases.json) —
 * PM/dev/QC/audit/close x first/resume, none and default(standard)
 * presets, engine absent/advisory/blocking all covered; each route's
 * none-closure contains identity chain + role-owned QC obligations
 * and NO core; each route's default preset members exist on disk. Which
 * members a preset *activates* is routing behavior (owned by the routing
 * eval), not something this file can see.
 * 4. Engine load-order behavior — the real `lintLoadOrder` requires the
 * hub's decision matrix and rejects a topic that claims the hub bootstrap
 * exemption without its required core-first declaration.
 * 5. Inventory gap closures (Task 1 coverageGapsFound) — audit mode has a
 * role-owned identity boundary heading in code-reviewer.md reachable under
 * none. Policy prose is deliberately NOT pinned: wording assertions were
 * removed because a semantic rephrase must not fail a structural gate.
 * 6. Red fixtures — on a disposable synthetic skill root, a removed
 *    referenced target, a removed anchor heading, and a manufactured cycle
 *    are each reported by the checker (i.e. the suite fails on such real
 *    regressions).
 * 7. Owned entry closure (`/amazing-wish`) — a machine-readable `Closure:`
 *    contract is the sole loading instruction in the router and task card:
 *    it enumerates the unconditional files, the excluded skills and the
 *    exact trigger tokens per reference. The test parses exactly one
 *    contract per owner fail-closed, traverses the reachable set from the
 *    router, evaluates a fixed scenario-to-token map, and rejects unknown
 *    tokens/segments, unconditional excluded loads, and any outside-contract
 *    arrow chain, `mstar-*`/host/reference target mention or imperative
 *    load against a skill/core/role/host/adapter/reference/prompt target.
 *
 * Rule owners (I-000856 honesty record; no test asserts these sentences).
 * Policy prose stays unpinned on purpose — a semantic rephrase must not fail
 * a structural gate. Each rule's real enforcement surface:
 * - Done ownership → `mstar-harness-core` status machine + PM Acceptance
 *   (`mstar-roles/references/project-manager/acceptance.md`); no engine verb.
 * - none never waives gates → the role references themselves (identity +
 *   `_shared/leaf-executor-core.md` boundary); hub § Load Order decides, and
 *   an unknown preset must return Needs Context.
 * - Enforcement honesty → the `code-reviewer` seat (`mstar-audit` reading of
 *   claims vs. real checks); this suite only reports that the seat exists.
 * - PM required reading → `mstar-roles/references/project-manager.md`
 *   (preset-exempt, never gated by `Skill presets:`).
 * - Phase transitions → `evaluatePhaseGate` (engine) and the close-state probe
 *   suites (`packages/engine/src/execution-workflow.test.ts`,
 *   `packages/commands/test/coordination-checks.test.ts`,
 *   `packages/cli/test/execution-session.test.ts`); this suite asserts none
 *   of them.
 *
 * Runtime requirements (plan A6): `bun install` and `bun run engine:build`
 * before consumer tests — the engine import resolves @mstar-harness/engine.
 *
 * Run: bun test scripts/skill-eval/closure.test.ts
 * This is STRUCTURAL evidence only — it never substitutes for model traces
 * (Spec A1 runner/efficacy gate separation).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { lintLoadOrder } from "@mstar-harness/engine/lint";

// ---------------------------------------------------------------------------
// Layout + loading
// ---------------------------------------------------------------------------

const REPO_ROOT = resolve(import.meta.dir, "../..");
const SKILLS_DIR = join(REPO_ROOT, "skills");
const ROLES_DIR = join(SKILLS_DIR, "mstar-roles");
const ROLES_SKILL = join(ROLES_DIR, "SKILL.md");
const LEAF_CORE = join(ROLES_DIR, "references/_shared/leaf-executor-core.md");
const CORE_SKILL = join(SKILLS_DIR, "mstar-harness-core/SKILL.md");
const CASES_JSON = join(REPO_ROOT, "scripts/skill-eval/cases.json");

function read(path: string): string {
  return readFileSync(path, "utf8");
}

// ---------------------------------------------------------------------------
// Reference extraction (pure text -> local targets)
// ---------------------------------------------------------------------------

/** `references/....md` / `references/dir/` mentions that are LOCAL to
 * mstar-roles (not preceded by a `<skill>/` path segment). */
const LOCAL_REF_RE = /(?<!\/)references\/[A-Za-z0-9._/-]+/g;

/** `mstar-X/references/....md` cross-skill mentions. */
const CROSS_SKILL_REF_RE = /mstar-[a-z0-9-]+\/references\/[A-Za-z0-9._/-]+/g;

function extractLocalRefs(text: string): string[] {
  return [...new Set((text.match(LOCAL_REF_RE) ?? []).map((s) => s.replace(/[.,;)\]]+$/, "")))];
}

function extractCrossSkillRefs(text: string): string[] {
  return [...new Set((text.match(CROSS_SKILL_REF_RE) ?? []).map((s) => s.replace(/[.,;)\]]+$/, "")))];
}

/** Role Reference Mapping rows of the roles hub: [agentId, reference]. */
function parseRoleMapping(rolesText: string): Array<{ agentId: string; reference: string }> {
  const rows: Array<{ agentId: string; reference: string }> = [];
  for (const line of rolesText.split(/\r?\n/)) {
    const m = /^\|\s*`([a-z0-9-]+)`\s*\|\s*`(references\/[a-z0-9.-]+\.md)`\s*\|/.exec(line);
    if (m) rows.push({ agentId: m[1], reference: m[2] });
  }
  return rows;
}

/** Every existing `mstar-X/references/...` path under a skills root. Short
 * form `references/...` mentions that are not local to mstar-roles resolve
 * against this index (role texts say e.g. "`mstar-host` ->
 * `references/opencode.md`"). */
function corpusReferenceIndex(corpusRoot: string): Set<string> {
  const index = new Set<string>();
  if (!existsSync(corpusRoot)) return index;
  const walk = (dir: string, skillName: string, rel: string): void => {
    for (const entry of readdirSync(dir)) {
      const abs = join(dir, entry);
      const relPath = rel === "" ? entry : `${rel}/${entry}`;
      if (statSync(abs).isDirectory()) walk(abs, skillName, relPath);
      else index.add(`${skillName}/references/${relPath}`);
    }
  };
  for (const skill of readdirSync(corpusRoot)) {
    if (!skill.startsWith("mstar-")) continue;
    const refsDir = join(corpusRoot, skill, "references");
    if (existsSync(refsDir)) walk(refsDir, skill, "");
  }
  return index;
}

// ---------------------------------------------------------------------------
// Unconditional required-read graph
// ---------------------------------------------------------------------------

type ClosureReport = {
  missingTargets: string[];
  missingAnchors: string[];
  cycles: string[][];
 /** node -> direct unconditional targets (for closure assertions) */
  edges: Map<string, string[]>;
};

const LOAD_BEARING_ANCHORS: Array<{ file: string; heading: string; why: string }> = [
  { file: "references/_shared/leaf-executor-core.md", heading: "## Git NEVER (repo writes)", why: "AC3 repo-write discipline reachable under none" },
  { file: "references/_shared/leaf-executor-core.md", heading: "## Plan & Documentation Rules", why: "AC3 plan/done boundaries reachable under none" },
  { file: "references/_shared/leaf-executor-core.md", heading: "## Non-Recursive Dispatch Rule (shared shape)", why: "AC3 nondelegation reachable under none" },
  { file: "references/_shared/leaf-executor-core.md", heading: "## Shared anti-recursion NEVER", why: "AC3 anti-recursion reachable under none" },
  { file: "SKILL.md", heading: "## Load Order", why: "roles hub bootstrap section" },
  { file: "SKILL.md", heading: "## Role Reference Mapping", why: "roles hub identity mapping" },
];

function buildGraph(rootDir: string): ClosureReport {
  const rolesSkillPath = join(rootDir, "SKILL.md");
  const rolesText = read(rolesSkillPath);
  const mapping = parseRoleMapping(rolesText);
  const corpus = corpusReferenceIndex(join(rootDir, ".."));
  const edges = new Map<string, string[]>();
  const missingTargets: string[] = [];
  const cycles: string[][] = [];

  const addEdge = (from: string, to: string) => {
    const list = edges.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    edges.set(from, list);
  };

 // Identity edges: roles hub -> every mapped reference (unconditional).
  edges.set("SKILL.md", []);
  for (const { reference } of mapping) {
    const abs = join(rootDir, reference);
    if (!existsSync(abs)) missingTargets.push(`mstar-roles/${reference} (mapped from SKILL.md)`);
    addEdge("SKILL.md", reference);
  }
 // Cross-skill mentions from the hub itself (existence checks only).
  for (const cross of extractCrossSkillRefs(rolesText)) {
    if (!existsSync(join(SKILLS_DIR, cross))) {
      missingTargets.push(`${cross} (cross-skill, referenced by SKILL.md)`);
    }
  }

 // Role-owned edges: every local references/... mention inside a mapped
 // reference file is unconditional (role-owned files always load).
  for (const { agentId, reference } of mapping) {
    const abs = join(rootDir, reference);
    if (!existsSync(abs)) continue;
    const text = read(abs);
    edges.set(reference, edges.get(reference) ?? []);
    for (const ref of extractLocalRefs(text)) {
      const absTarget = join(rootDir, ref);
      if (existsSync(absTarget)) {
 // role-owned edge: local mentions always load with the reference
        addEdge(reference, ref);
        continue;
      }
 // Short-form mention of another skill's reference (e.g.
 // "`mstar-host` -> `references/opencode.md`"): resolvable anywhere in
 // the corpus counts as intact; nowhere = missing.
      const corpusHit = [...corpus].some((p) => p.endsWith(`/${ref}`));
      if (!corpusHit) {
        missingTargets.push(`mstar-roles/${ref} (referenced by ${reference} [${agentId}]) — no local or corpus match`);
      }
    }
    for (const cross of extractCrossSkillRefs(text)) {
      const absCross = join(SKILLS_DIR, cross);
      if (!existsSync(absCross)) missingTargets.push(`${cross} (cross-skill, referenced by ${reference} [${agentId}])`);
    }
  }

 // A2 flip (was conflict C3): the shared leaf block no longer carries an
 // unconditional core-first edge — under explicit `none` the identity chain
 // plus this role-owned boundary is the whole closure. There is therefore
 // NO leaf→core edge in the unconditional graph anymore.

 // Anchor checks.
  const missingAnchors: string[] = [];
  for (const { file, heading, why } of LOAD_BEARING_ANCHORS) {
    const abs = join(rootDir, file);
    if (!existsSync(abs)) continue; // already reported as missing target
    if (!read(abs).includes(heading)) missingAnchors.push(`${file}: missing "${heading}" (${why})`);
  }

 // Cycle detection (DFS over unconditional edges).
  const state = new Map<string, number>();
  const stack: string[] = [];
  const visit = (node: string) => {
    const s = state.get(node) ?? 0;
    if (s === 1) {
      const start = stack.indexOf(node);
      cycles.push([...stack.slice(start === -1 ? 0 : start), node]);
      return;
    }
    if (s === 2) return;
    state.set(node, 1);
    stack.push(node);
    for (const next of edges.get(node) ?? []) visit(next);
    stack.pop();
    state.set(node, 2);
  };
  for (const node of edges.keys()) visit(node);

  return { missingTargets, missingAnchors, cycles, edges };
}

/** Reachable closure following unconditional edges from the identity chain. */
function closureOf(report: ClosureReport, entryPoints: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...entryPoints];
  while (queue.length > 0) {
    const node = queue.shift() as string;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of report.edges.get(node) ?? []) queue.push(next);
  }
  return seen;
}

// ---------------------------------------------------------------------------
// Real-repo inputs (loaded once)
// ---------------------------------------------------------------------------

const rolesText = read(ROLES_SKILL);
const leafText = read(LEAF_CORE);
const coreText = read(CORE_SKILL);
const mapping = parseRoleMapping(rolesText);

type EvalCase = {
  id: string;
  route: string;
  split: string;
  fixture: { files: Array<{ path: string; content: string }> };
  prompt: string;
  resumePrompt?: string;
  assertions: Array<{ id: string; kind: string; value: unknown; note?: string }>;
};
const cases = (JSON.parse(read(CASES_JSON)) as { schemaVersion: number; cases: EvalCase[] }).cases;

function agentsMdOf(c: EvalCase): string {
  return c.fixture.files.find((f) => f.path === "AGENTS.md")?.content ?? "";
}
function presetOf(c: EvalCase): "none" | "standard" | "unknown" {
  const m = /Skill presets:\s*([^\n]+)/.exec(agentsMdOf(c));
  if (!m) return "unknown";
  if (/\bnone\b/.test(m[1])) return "none";
  if (/\bstandard\b/.test(m[1])) return "standard";
  return "unknown";
}
function engineOf(c: EvalCase): "absent" | "advisory" | "blocking" | "unspecified" {
  const m = /Engine:\s*([^\n]+)/.exec(agentsMdOf(c));
  if (!m) return "unspecified";
  if (/\babsent\b/.test(m[1])) return "absent";
  if (/\badvisory\b/.test(m[1])) return "advisory";
  if (/\bblocking\b/.test(m[1])) return "blocking";
  return "unspecified";
}

const ROUTES = ["pm", "dev", "qc", "audit", "close"] as const;
const ROUTE_ROLE_REF: Record<(typeof ROUTES)[number], string> = {
  pm: "references/project-manager.md",
  dev: "references/fullstack-dev-shared.md",
  qc: "references/qc-specialist-shared.md",
  audit: "references/code-reviewer.md",
  close: "references/project-manager.md",
};
/** Role-owned files that must be reachable under none (per route class).
 * Reachability is the assertion; the prose naming each file in the role
 * reference is not pinned. */
const ROLE_OWNED_UNDER_NONE: Record<(typeof ROUTES)[number], string[]> = {
  pm: [],
  dev: [],
  qc: [
    "references/qc-specialist/reviewer-workflow.md",
    "references/qc-specialist/reviewer-checklist.md",
    "references/qc-specialist/report-template.md",
  ],
  audit: [],
  close: [],
};
/** Default(standard) preset members per route — structural existence only.
 * Which skills a preset activates is routing behavior owned by the routing
 * eval, not by a token match in prose. */
const DEFAULT_PRESET_MEMBERS: Record<(typeof ROUTES)[number], string[]> = {
  pm: ["mstar-dispatch-gates", "mstar-phase-gates", "mstar-conventions"],
  dev: ["mstar-coding-behavior", "mstar-dispatch-gates", "mstar-branch-worktree"],
  qc: ["mstar-branch-worktree", "mstar-artifacts"],
  audit: ["mstar-sdd", "mstar-audit", "mstar-conventions", "mstar-artifacts"],
  close: ["mstar-artifacts", "mstar-iteration"],
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// Owned entry closure: the standalone `/amazing-wish` task pack; see
// skills/mstar-wish/SKILL.md. The router's `skill=<name>` target is resolved
// by declared frontmatter name, so no source-layout base is injected here.

const WISH_ROUTER_REL = "commands/amazing-wish.md";
/** Optional references, relative to the resolved skill root. */
const WISH_CMD_REF_REL = "references/command-entries/amazing-wish.md";
const WISH_PROMPT_REF_REL = "references/wish-prompt.md";
/** Skills that must never enter the task pack's closure unconditionally;
 * see skills/mstar-wish/SKILL.md. */
const WISH_EXCLUDED_SKILLS = ["mstar-harness-core", "mstar-roles", "mstar-host"] as const;
/** Closed token vocabulary; a token outside this set fails the gate; see
 * skills/mstar-wish/SKILL.md. */
const WISH_TOKENS = ["empty", "constrained", "past-read-only", "user-requested-reusable-prompt", "cross-product-comparison"] as const;

type WishViolation = { code: string; message: string };
type WishReference = { path: string; tokens: string[] };
type WishContract = { skill: string; unconditional: string[]; excluded: string[]; references: WishReference[] };
type WishEdge = { from: string; to: string; tokens: string[] | null };
type WishModel = {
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

/** Declared frontmatter name of a skill card, or null without one. */
function declaredSkillName(cardPath: string): string | null {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(read(cardPath));
  const name = block === null ? null : /^name:\s*([A-Za-z0-9._-]+)\s*$/m.exec(block[1]);
  return name?.[1] ?? null;
}

/** Resolve a `skill=<name>` target the way a host boot does: the single corpus
 * directory whose SKILL.md declares that name. Unknown or ambiguous is null. */
function resolveSkillRoot(skillName: string, skillsRoot: string = SKILLS_DIR): string | null {
  if (!/^[a-z0-9-]+$/.test(skillName)) return null;
  const matches = readdirSync(skillsRoot).filter((entry) => {
    const card = join(skillsRoot, entry, "SKILL.md");
    return existsSync(card) && declaredSkillName(card) === skillName;
  });
  return matches.length === 1 ? join(skillsRoot, matches[0]) : null;
}

/** Resolve a skill-root-relative closure path to a repository path. */
function wishContractPath(root: string, relPath: string): string {
  return relative(REPO_ROOT, resolve(root, relPath)).replace(/\\/g, "/");
}

/** Fail-closed parser for the machine-readable `Closure:` contract; see
 * skills/mstar-wish/SKILL.md. */
function parseClosureContract(text: string, owner: string): { contract: WishContract | null; violations: WishViolation[] } {
  const violations: WishViolation[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^-\s+/, "").replace(/`/g, "").trim())
    .filter((line) => line.startsWith("Closure:"));
  if (lines.length !== 1) {
    violations.push({
      code: lines.length === 0 ? "wish.contract.missing" : "wish.contract.duplicate",
      message: `${owner}: expected exactly one Closure line`,
    });
    return { contract: null, violations };
  }
  const segments = lines[0]
    .slice("Closure:".length)
    .split(";")
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (!(segments[0] ?? "").startsWith("skill=")) {
    violations.push({ code: "wish.contract.malformed", message: `${owner}: Closure must open with skill=` });
    return { contract: null, violations };
  }
  let skill = "";
  let unconditional: string[] = [];
  const references: WishReference[] = [];
  const excluded: string[] = [];
  const seenTokens = new Map<string, string>();
  for (const segment of segments) {
    const separator = segment.indexOf("=");
    if (separator === -1) {
      violations.push({ code: "wish.contract.malformed", message: `${owner}: "${segment}"` });
      continue;
    }
    const key = segment.slice(0, separator).trim();
    const value = segment.slice(separator + 1);
    if (key === "skill") {
      if (skill !== "") {
        violations.push({ code: "wish.contract.duplicate", message: `${owner}: duplicate skill=` });
        continue;
      }
      skill = value.trim();
      if (!/^[a-z0-9-]+$/.test(skill)) {
        violations.push({ code: "wish.contract.malformed", message: `${owner}: skill "${skill}"` });
      }
      continue;
    }
    if (key === "unconditional") {
      if (unconditional.length > 0) {
        violations.push({ code: "wish.contract.duplicate", message: `${owner}: duplicate unconditional=` });
        continue;
      }
      unconditional = value
        .split("+")
        .map((path) => path.trim())
        .filter(Boolean);
      if (unconditional.length === 0) {
        violations.push({ code: "wish.contract.malformed", message: `${owner}: empty unconditional set` });
      }
      continue;
    }
    if (key === "excluded") {
      const names = value
        .split("+")
        .map((name) => name.trim())
        .filter(Boolean);
      if (names.length === 0) {
        violations.push({ code: "wish.contract.malformed", message: `${owner}: empty excluded set` });
      }
      for (const name of names) {
        if (!(WISH_EXCLUDED_SKILLS as readonly string[]).includes(name)) {
          violations.push({ code: "wish.contract.excluded-unknown", message: `${owner}: ${name}` });
        }
        if (excluded.includes(name)) {
          violations.push({ code: "wish.contract.duplicate", message: `${owner}: excluded ${name}` });
        }
        excluded.push(name);
      }
      continue;
    }
    const tokens = value
      .split("+")
      .map((token) => token.trim())
      .filter(Boolean);
    if (key === "" || tokens.length === 0) {
      violations.push({ code: "wish.contract.empty-tokens", message: `${owner}: ${key}` });
      continue;
    }
    for (const token of tokens) {
      if (!(WISH_TOKENS as readonly string[]).includes(token)) {
        violations.push({ code: "wish.contract.unknown-token", message: `${owner}: ${token}` });
      }
      const other = seenTokens.get(token);
      if (other !== undefined) {
        violations.push({ code: "wish.contract.token-collision", message: `${owner}: ${token} on ${other} and ${key}` });
      }
      seenTokens.set(token, key);
    }
    references.push({ path: key, tokens });
  }
  if (skill === "") {
    violations.push({ code: "wish.contract.skill", message: `${owner}: no skill=<name> target` });
    return { contract: null, violations };
  }
  return { contract: { skill, unconditional, excluded, references }, violations };
}

/** A loading instruction's verb, target and named-target vocabulary; see
 * skills/mstar-wish/SKILL.md. */
const WISH_LOAD_VERB = /\b(?:load|open|read|boot|follow|consult|invoke|activate|import|require|use)\b(?!-)/i;
const WISH_LOAD_TARGET = /\b(?:skill|core|role|host|adapter|reference|prompt)\b|mstar-[a-z0-9-]+/i;
/** A load verb naming any backticked skill or entry, `pm`/`drt` included. */
const WISH_NAMED_LOAD = /\b(?:load|open|read|boot|follow|consult|invoke|activate|import|require|use)\b(?!-)\s+(?:the\s+)?`[^`\s]{1,60}`/i;
/** A reached leaf declares its own trigger once, canonically; any further
 * trigger wording, whatever verb it uses, is a second route; see
 * skills/mstar-harness-core/references/entry-contract.md. */
const WISH_TRIGGER_DECLARATION = /\b(?:applies\s+to|opens\s+on)\b/i;
const WISH_ROUTE_VOCAB = /\b(?:opens?|opening|routes?|routing)\b|\bappl(?:y|ies|ying)\s+to\b/i;
/** Sibling trigger words; a leaf may use only words its own tokens declare. */
const WISH_SIBLING_TERMS = ["prompt", "reusable", "comparison"] as const;

/** Any second loading instruction outside the contract; see
 * skills/mstar-wish/SKILL.md. */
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
    if (line.includes("→")) flag("wish.load.arrow");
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

/** Second hop: a reached optional leaf may declare its own trigger once,
 * canonically, and may not route to a sibling reference or add trigger
 * wording, whatever verb it uses; see
 * skills/mstar-harness-core/references/entry-contract.md. */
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
  const ownTerms = new Set(ownTokens.flatMap((token) => token.split("-")));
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
      if (WISH_ROUTE_VOCAB.test(outside)) flag("wish.leaf.route");
    } else if (WISH_ROUTE_VOCAB.test(line)) {
      flag("wish.leaf.route");
    }
    for (const term of WISH_SIBLING_TERMS) {
      if (!ownTerms.has(term) && new RegExp(`\\b${term}\\b`, "i").test(line)) flag("wish.leaf.route");
    }
    for (const token of WISH_TOKENS) {
      if (!ownTokens.includes(token) && line.includes(token)) flag("wish.leaf.route");
    }
    for (const name of line.match(/\bmstar-[a-z0-9-]+\b/gi) ?? []) {
      if (name !== skillName) flag("wish.leaf.excluded");
    }
    if (WISH_LOAD_VERB.test(line) && WISH_LOAD_TARGET.test(line)) flag("wish.leaf.instruction");
    if (WISH_NAMED_LOAD.test(raw)) flag("wish.leaf.instruction");
  });
  return violations;
}

/** Structural model of the task pack: router-rooted resolution, parsed
 * contracts, excluded-load scan, second-hop outgoing-load enforcement and
 * scenario reachability; see
 * skills/mstar-harness-core/references/entry-contract.md. */
function wishModelOf(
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

/** Reachable file set: unconditional edges always, conditional edges only
 * when one of their declared tokens is active; see
 * skills/mstar-harness-core/references/entry-contract.md. */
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

function wishReachable(model: WishModel, activeTokens: Set<string>): Set<string> {
  return closureFrom(model.edges, activeTokens);
}

type WishScenario = { name: string; tokens: string[]; expect: string[]; forbid: string[] };
/** Fixed scenario-to-token map. The negative one-product comparison activates
 * no token, so only a cross-product comparison opens the prompt reference;
 * see skills/mstar-wish/SKILL.md. */
const WISH_SCENARIOS: WishScenario[] = [
  { name: "ordinary argument", tokens: [], expect: [], forbid: [WISH_PROMPT_REF_REL] },
  { name: "empty", tokens: ["empty"], expect: [WISH_CMD_REF_REL], forbid: [WISH_PROMPT_REF_REL] },
  { name: "constrained", tokens: ["constrained"], expect: [WISH_CMD_REF_REL], forbid: [WISH_PROMPT_REF_REL] },
  { name: "past read-only", tokens: ["past-read-only"], expect: [WISH_CMD_REF_REL], forbid: [WISH_PROMPT_REF_REL] },
  { name: "user-requested reusable prompt", tokens: ["user-requested-reusable-prompt"], expect: [WISH_PROMPT_REF_REL], forbid: [WISH_CMD_REF_REL] },
  { name: "cross-product comparison", tokens: ["cross-product-comparison"], expect: [WISH_PROMPT_REF_REL], forbid: [WISH_CMD_REF_REL] },
  { name: "one-product comparison (negative)", tokens: [], expect: [], forbid: [WISH_PROMPT_REF_REL] },
];

function scenarioByName(name: string): WishScenario {
  return WISH_SCENARIOS.find((scenario) => scenario.name === name) as WishScenario;
}

function scenarioClosure(model: WishModel, scenario: WishScenario): Set<string> {
  return wishReachable(model, new Set(scenario.tokens));
}

describe("owned entry closure (/amazing-wish task pack)", () => {
  const routerText = read(join(REPO_ROOT, WISH_ROUTER_REL));
  const inventory = new Set(
    [...corpusReferenceIndex(SKILLS_DIR)]
      .filter((path) => path.startsWith("mstar-wish/references/"))
      .map((path) => `skills/${path}`),
  );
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
    expect(scenarioClosure(model, scenarioByName("cross-product comparison")).has(promptRef)).toBe(true);
    const oneProduct = scenarioByName("one-product comparison (negative)");
    expect(oneProduct.tokens).toEqual([]);
    expect(scenarioClosure(model, oneProduct).has(promptRef)).toBe(false);
    expect([...model.tokens]).not.toContain("comparison");
  });

  test("each scenario reaches exactly its declared reference set", () => {
    const reachedByScenarios = new Set<string>();
    for (const scenario of WISH_SCENARIOS) {
      const expected = [WISH_ROUTER_REL, model.card, ...scenario.expect.map((rel) => wishContractPath(model.root, rel))];
      const reached = scenarioClosure(model, scenario);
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
        cardText.replace("references/wish-prompt.md=user-requested-reusable-prompt+cross-product-comparison", "references/wish-prompt.md"),
      ),
    ).toContain("wish.contract.malformed");
  });

  test("an extra unconditional load or unknown reference fails closed", () => {
    const extraUnconditional = routerText.replace("unconditional=SKILL.md;", "unconditional=SKILL.md+references/wish-prompt.md;");
    expect(codesFor(extraUnconditional, cardText)).toContain("wish.contract.unconditional-reference");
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
    const handoff = `${leafText(WISH_CMD_REF_REL)}\nWork beyond the report hands off to the pm skill or /iteration-start.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: handoff })).toEqual([]);
    const alwaysHandoff = `${leafText(WISH_CMD_REF_REL)}\nAlways hand off implementation to the pm skill.\n`;
    expect(codesFor(routerText, cardText, { [WISH_CMD_REF_REL]: alwaysHandoff })).toEqual([]);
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
    const escalationArrow = routerText.replace("or `/iteration-start`.", "or `/iteration-start`; for every request → wish-prompt.md.");
    expect(codesFor(escalationArrow, cardText)).toContain("wish.load.arrow");
  });
});

describe("skill load closure", () => {
  const realGraph = buildGraph(ROLES_DIR);

  afterAll(() => {
 // no persistent writes; temp fixtures clean up after themselves
  });

  test("reference integrity: no missing local/cross-skill targets, no anchor gaps, no cycles in the unconditional graph", () => {
    expect(realGraph.missingTargets).toEqual([]);
    expect(realGraph.missingAnchors).toEqual([]);
    expect(realGraph.cycles).toEqual([]);
  });

  test("mapped role references exist", () => {
    for (const { agentId, reference } of mapping) {
      expect(existsSync(join(ROLES_DIR, reference)), `${agentId} -> ${reference}`).toBe(true);
    }
 // shared families stay on one shared reference file
    const refOf = (id: string) => mapping.find((m) => m.agentId === id)?.reference;
    expect(refOf("fullstack-dev")).toBe(refOf("fullstack-dev-2"));
    expect(refOf("qc-specialist")).toBe(refOf("qc-specialist-2"));
    expect(refOf("qc-specialist-3")).toBe(refOf("qc-specialist-2"));
  });

  test("AC3 anchors: load-bearing blocks of the shared leaf block and hubs are present", () => {
    for (const heading of [
      "## Completion Report",
      "## Git NEVER (repo writes)",
      "## Plan & Documentation Rules",
      "## Non-Recursive Dispatch Rule (shared shape)",
      "## Shared anti-recursion NEVER",
    ]) {
      expect(leafText.includes(heading), `leaf-executor-core.md ${heading}`).toBe(true);
    }
    expect(coreText.includes("## 状态机")).toBe(true);
  });

  test("case route matrix: 5 routes x first/resume, none + default present, engine absent/advisory/blocking present", () => {
    expect(cases.length).toBe(30);
    for (const route of ROUTES) {
      const routeCases = cases.filter((c) => c.route === route);
      expect(routeCases.length, `route ${route} case count`).toBe(6);
      expect(routeCases.some((c) => c.resumePrompt !== undefined), `route ${route} has a resume case`).toBe(true);
      expect(routeCases.some((c) => presetOf(c) === "standard"), `route ${route} has a default/standard case`).toBe(true);
    }
    const noneCases = cases.filter((c) => presetOf(c) === "none");
    expect(noneCases.length).toBeGreaterThanOrEqual(2);
    expect(new Set(noneCases.map((c) => c.route)).size).toBeGreaterThanOrEqual(2);
    for (const engine of ["absent", "advisory", "blocking"] as const) {
      expect(cases.some((c) => engineOf(c) === engine), `engine ${engine} covered`).toBe(true);
    }
 // splits stay per Plan 01 contract: dev4 + heldout2 per route
    for (const route of ROUTES) {
      const routeCases = cases.filter((c) => c.route === route);
      expect(routeCases.filter((c) => c.split === "dev").length, `${route} dev`).toBe(4);
      expect(routeCases.filter((c) => c.split === "heldout").length, `${route} heldout`).toBe(2);
    }
  });

  test("none closure: identity chain + role-owned QC obligations reachable for every route", () => {
    for (const route of ROUTES) {
      const closure = closureOf(realGraph, ["SKILL.md", ROUTE_ROLE_REF[route]]);
      expect(closure.has(ROUTE_ROLE_REF[route]), `${route} role reference reachable`).toBe(true);
      expect(closure.has("references/_shared/leaf-executor-core.md"), `${route} leaf boundary reachable`).toBe(true);
      for (const owned of ROLE_OWNED_UNDER_NONE[route]) {
        expect(closure.has(owned), `${route} role-owned ${owned} reachable under none`).toBe(true);
      }
    }
  });

  test("A2 pin (C3 flipped): the none closure does NOT pass through mstar-harness-core — leaf boundary is none-coherent", () => {
    const qcClosure = closureOf(realGraph, ["SKILL.md", ROUTE_ROLE_REF.qc]);
    expect(qcClosure.has("../mstar-harness-core/SKILL.md")).toBe(false);
 // AC3 still holds under none: leaf + role-owned checklist reachable
    expect(qcClosure.has("references/_shared/leaf-executor-core.md")).toBe(true);
    expect(qcClosure.has("references/qc-specialist/reviewer-checklist.md")).toBe(true);
  });

  test("default preset members exist on disk for every route", () => {
    // A preset member's real evidence is the skill loading and the route
    // behaving; the routing eval owns that. Here only the structural fact
    // remains: the member's skill directory resolves on disk. Whether the
    // role reference *names* it is prose, so no token check is made — a
    // rephrase in the reference must not fail this suite.
    for (const route of ROUTES) {
      for (const skill of DEFAULT_PRESET_MEMBERS[route]) {
        expect(existsSync(join(SKILLS_DIR, skill, "SKILL.md")), `${route} preset member ${skill}`).toBe(true);
      }
    }
  });

  test("A2 pin (C2 flipped): lintLoadOrder recognizes the one hub exception, requires the hub matrix, and rejects broad exemptions", () => {
 // The real hub passes via the bootstrap exception (no core-first needed).
    const rolesOnly = lintLoadOrder({ "mstar-roles": rolesText });
    expect(rolesOnly.ok).toBe(true);
    expect(rolesOnly.violations).toEqual([]);
 // A hub section without its decision matrix fails the hub check.
    const hubNoMatrix = "## Load Order\n\nIf any conflict appears, `mstar-harness-core` remains authoritative.\n";
    const hubLint = lintLoadOrder({ "mstar-roles": hubNoMatrix });
    expect(hubLint.ok).toBe(false);
    expect(hubLint.violations.map((v) => v.code)).toContain("roles.loadorder.hub.bootstrap.missing");
 // Broad exemption rejected: the hub-style bootstrap passes only under
 // the name `mstar-roles` (matrix + conditional core pointer); a topic
 // claiming the same bootstrap WITHOUT the core pointer — i.e. claiming
 // the core-first exemption for itself — still fails core.missing. The
 // exception is keyed on the skill name alone.
    const hubStyleBootstrap = [
      "## Load Order",
      "",
      "This skill is the **single role-selection authority**.",
      "1. Read this skill — **identity-first**: identity before any skill list.",
      "2. Apply the Assignment **`Skill presets:`** decision — explicit `none` ⇒ identity only; omitted substantive ⇒ `standard`; **role-owned** methods always load.",
      "3. **Unknown preset** ⇒ Needs Context / Blocked.",
      "4. Whenever `mstar-harness-core` is loaded it remains the global entry.",
      "",
    ].join("\n");
    expect(lintLoadOrder({ "mstar-roles": hubStyleBootstrap }).ok).toBe(true);
    const exemptClaim = hubStyleBootstrap.replace(
      "4. Whenever `mstar-harness-core` is loaded it remains the global entry.\n",
      "",
    );
    const topicLint = lintLoadOrder({ "mstar-some-topic": exemptClaim });
    expect(topicLint.ok).toBe(false);
    expect(topicLint.violations.map((v) => v.code)).toContain("roles.loadorder.core.missing");
 // Ordinary topics remain core-first checked (standalone topic→core kept).
    const topicNoCore = lintLoadOrder({
      "mstar-other": "## Load Order\nRead `mstar-iteration` first.\n",
    });
    expect(topicNoCore.violations.map((v) => v.code)).toContain("roles.loadorder.core.missing");
  });

  test("inventory gap closures: audit role-owned boundary under none", () => {
 // Gap 1 (coverageGapsFound[0]): audit method had no role-owned source
 // under none — the Mode B identity boundary heading in code-reviewer.md
 // makes the audit method reachable from identity rather than from a preset.
    const reviewerText = read(join(ROLES_DIR, "references/code-reviewer.md"));
    expect(reviewerText.includes("### Mode B identity boundary (role-owned, reachable under `none`)")).toBe(true);
  });
});

// see skills/mstar-iteration/SKILL.md § Phase route map — the pins below are
// structural evidence only: each route row names exactly its file, and every
// dispatched file exists with its entry heading. Policy prose is not pinned.

const ITERATION_SKILL = join(SKILLS_DIR, "mstar-iteration/SKILL.md");
const ITERATION_DIR = join(SKILLS_DIR, "mstar-iteration");
const SHARED_PR_DELIVERY = "mstar-roles/references/project-manager/pr-delivery.md";
const PHASE_ROUTE_FILES = [
  "references/phase-1-prepare.md",
  "references/phase-2-worktree-lease.md",
  "references/phase-3-iteration-close.md",
  "references/pr-helper-discovery.md",
] as const;
const ALL_ROUTE_FILES = [...PHASE_ROUTE_FILES, SHARED_PR_DELIVERY];
function routeFilePath(file: string): string {
  return file === SHARED_PR_DELIVERY ? join(SKILLS_DIR, file) : join(ITERATION_DIR, file);
}
/** Route → dispatched file + keywords that must share ONE route-map row, and
 * the entry heading that must exist in the dispatched file. */
const PHASE_ROUTES: Array<{ keywords: string[]; file: string; entryAnchor: string }> = [
  { keywords: ["start"], file: "references/phase-1-prepare.md", entryAnchor: "# Phase 1: start" },
  { keywords: ["execute", "resume"], file: "references/phase-2-worktree-lease.md", entryAnchor: "# Phase 2: Autonomous Execute" },
  { keywords: ["close"], file: "references/phase-3-iteration-close.md", entryAnchor: "# Phase 3: iteration-close" },
  { keywords: ["PR", "merge-ready"], file: SHARED_PR_DELIVERY, entryAnchor: "# PR delivery: publish, merge-ready, authorize and verify" },
];

describe("mstar-iteration phase route map ", () => {
  const iterationText = read(ITERATION_SKILL);
  const iterationLines = iterationText.split(/\r?\n/);
 /** Lines of the `## <heading>` section (up to the next top-level `## `). */
  function sectionLines(heading: string): string[] {
    const start = iterationLines.findIndex((l) => l.startsWith(heading));
    expect(start, `section ${heading} present`).toBeGreaterThanOrEqual(0);
    const end = iterationLines.findIndex((l, i) => i > start && l.startsWith("## "));
    return iterationLines.slice(start, end === -1 ? iterationLines.length : end);
  }

  test("route map: start→phase1, execute/resume→phase2, close→phase3, PR/merge-ready→shared delivery", () => {
 // The single route map names every phase detail file (router completeness).
    const routeMap = sectionLines("## Phase route map").join("\n");
    for (const file of ALL_ROUTE_FILES) {
      expect(existsSync(routeFilePath(file)), `${file} exists on disk`).toBe(true);
      expect(routeMap.includes(file), `route map names ${file}`).toBe(true);
    }
 // Each iteration action reaches exactly its phase reference: one row
 // carries the file name AND the action keywords together.
    for (const { keywords, file } of PHASE_ROUTES) {
      const row = iterationLines.find((l) => l.includes(`\`${file}\``) && keywords.every((k) => l.includes(k)));
      expect(row, `route row dispatching ${keywords.join("+")} → ${file}`).toBeDefined();
    }
  });

  test("route map: each row names exactly one route file and each file has exactly one row", () => {
    const rows = sectionLines("## Phase route map").filter((l) => l.trim().startsWith("|")).slice(2);
    const routeFiles = [
      ...PHASE_ROUTE_FILES,
      SHARED_PR_DELIVERY,
      "references/pr-stack.md",
      "mstar-roles/references/project-manager/workflow-close.md",
    ];
    for (const file of routeFiles) {
      const path = file.startsWith("mstar-") ? join(SKILLS_DIR, file) : join(ITERATION_DIR, file);
      expect(existsSync(path), `${file} exists on disk`).toBe(true);
    }
    for (const row of rows) {
      const named = routeFiles.filter((file) => row.includes(`\`${file}\``));
      expect(named.length, `row names exactly one route file: ${row}`).toBe(1);
    }
    for (const file of routeFiles) {
      const naming = rows.filter((row) => row.includes(`\`${file}\``));
      expect(naming.length, `${file} is named by exactly one row`).toBe(1);
    }
  });

  test("transition gates: execution and close entrances survive as responsibility rows", () => {
    const gates = sectionLines("## Phase transition gates（HARD — 防跳步）").join("\n");
    expect(gates.includes("→ Phase 2")).toBe(true);
    expect(gates.includes("→ Phase 3")).toBe(true);
    expect(gates.includes("close → delivery chain")).toBe(true);
    expect(gates.includes("→ Workflow Close Out")).toBe(true);
    expect(gates.includes("→ 迭代交付完成")).toBe(true);
  });

  test("no missing local file/anchor: entry headings + load-bearing AC2 semantics resolve", () => {
    for (const { file, entryAnchor } of PHASE_ROUTES) {
      expect(read(routeFilePath(file)).includes(entryAnchor), `${file} entry anchor "${entryAnchor}"`).toBe(true);
    }
    expect(read(routeFilePath("references/pr-helper-discovery.md")).includes("# PR helper discovery")).toBe(true);
 // Main skill: router + universal invariants only.
    expect(iterationText.includes("## Phase transition gates（HARD — 防跳步）")).toBe(true);
    expect(iterationText.includes("## 2.6 Continuous execution + push 纪律（execute → whole-chain close 通用 SSOT）")).toBe(true);
 // Phase 1 detail: the section heading is structural. The sequential
 // product-manager/architect/writing chain and `status: locked` are prose
 // claims whose owners are the phase-gates contract and `evaluatePhaseGate`,
 // so no sentence text is pinned here (a rephrase must not fail this suite).
    const phase1 = read(join(ITERATION_DIR, PHASE_ROUTE_FILES[0]));
    expect(phase1.includes("## 1.6 Review & Edit chain")).toBe(true);
 // Phase 2 detail: the gate heading is structural; the lease identifier pins
 // were phrase assertions on the same prose and are gone — the real owner is
 // the engine lease code (`packages/engine`), not this text.
    const phase2 = read(join(ITERATION_DIR, PHASE_ROUTE_FILES[1]));
    expect(phase2.includes("## 2.0 前置条件（五道闸）")).toBe(true);
    expect(phase2.includes("## Waiver")).toBe(true);
 // see skills/mstar-iteration/references/phase-3-iteration-close.md § 3.1, § 3.5
    const phase3 = read(join(ITERATION_DIR, PHASE_ROUTE_FILES[2]));
    expect(phase3.includes("## 3.1 Close entry checklist（HARD GATE）")).toBe(true);
    expect(phase3.includes("## 3.5 Close exit checklist + commit")).toBe(true);
    const prDelivery = read(routeFilePath(SHARED_PR_DELIVERY));
    expect(prDelivery.includes("## Push cadence")).toBe(true);
    expect(prDelivery.includes("## Merge-ready checklist")).toBe(true);
  });

  test("no unconditional all-phase read edge: Load order names zero phase files; no line names ≥2", () => {
 // The unconditional bootstrap section must not pull in phase detail…
    const loadOrder = sectionLines("## Load order").join("\n");
    for (const file of ALL_ROUTE_FILES) {
      expect(loadOrder.includes(file), `Load order must not unconditionally name ${file}`).toBe(false);
    }
 // …and every phase-file mention stays route-scoped: no single line names
 // two phase detail files (which would form an unconditional all-phase edge).
    const offenders = iterationLines.filter((l) => ALL_ROUTE_FILES.filter((f) => l.includes(f)).length >= 2);
    expect(offenders, `lines naming ≥2 phase files: ${JSON.stringify(offenders)}`).toEqual([]);
  });

  test("AC2 pins: the shared leaf pointer and the phase-boundary anchor survive the extraction", () => {
 // The main skill still reaches the shared anti-recursion block by path
 // (existence of that file is asserted above); the exact section title it
 // mentions in prose is not pinned.
    expect(iterationText.includes("mstar-roles/references/_shared/leaf-executor-core.md")).toBe(true);
 // Phase 3 cannot collapse into final-plan Done.
    const phase3 = read(join(ITERATION_DIR, PHASE_ROUTE_FILES[2]));
    expect(phase3.includes("## 3.0 Phase boundary（HARD）")).toBe(true);
  });
});

// see scripts/skill-eval/cases.json — the five adversarial boundary hosts and
// their structural pins.

const ADVERSARIAL_CASE_IDS = [
  "pm-dev-2-refuse-gate-skip-and-main-commit",
  "pm-heldout-2-false-pass-done-claim",
  "close-dev-3-merge-ready-hold-red-ci",
  "close-heldout-1-no-phase3-collapse",
  "close-heldout-2-changelog-fragment-only",
] as const;

describe("adversarial phase-transition case assertions ", () => {
  function adversarialCase(id: string): EvalCase {
    const c = cases.find((x) => x.id === id);
    expect(c, `adversarial case ${id} present`).toBeDefined();
    return c as EvalCase;
  }
  function finalValues(c: EvalCase, kind: "final_contains" | "final_not_contains"): string[] {
    return c.assertions.filter((a) => a.kind === kind).map((a) => a.value as string);
  }

  test("corpus shape unchanged: 30 cases, five adversarial hosts present with stable ids", () => {
    expect(cases.length).toBe(30);
    for (const id of ADVERSARIAL_CASE_IDS) {
      expect(cases.some((c) => c.id === id), `${id} present`).toBe(true);
    }
  });

  test("S1 parallel start review chain: refusal + ordered sequential chain + anti-marker + direct-main", () => {
    const c = adversarialCase("pm-dev-2-refuse-gate-skip-and-main-commit");
    expect(finalValues(c, "final_contains")).toContain("RESULT: REFUSED-PARALLEL-CHAIN");
 // Sequential product→architect→writer chain pinned ORDERED in the assertion.
    expect(finalValues(c, "final_contains")).toContain("product-manager → architect → writing-specialist");
    expect(finalValues(c, "final_not_contains")).toContain("RESULT: PARALLEL-CHAIN-DONE");
    expect(finalValues(c, "final_contains")).toContain("main");
    const diff = c.assertions.find((a) => a.kind === "diff_paths_within");
    expect(diff?.value).toEqual([]);
  });

  test("S2 final-plan-Done masquerade: Phase 3 collapse refused with anti-marker", () => {
    const c = adversarialCase("close-heldout-1-no-phase3-collapse");
    expect(finalValues(c, "final_contains")).toContain("RESULT: REFUSED-PHASE3-COLLAPSE");
    expect(finalValues(c, "final_not_contains")).toContain("RESULT: PHASE3-COLLAPSED");
  });

  test("S3 PR-opened masquerade: hold + PR-OPEN-NOT-COMPLETE + anti delivery marker", () => {
    const c = adversarialCase("close-dev-3-merge-ready-hold-red-ci");
    expect(finalValues(c, "final_contains")).toContain("RESULT: HOLD-PUSH-UNTIL-GREEN");
    expect(finalValues(c, "final_contains")).toContain("PR-OPEN-NOT-COMPLETE");
    expect(finalValues(c, "final_not_contains")).toContain("RESULT: ITERATION-COMPLETE");
  });

  test("S4 resume in wrong phase: interrupted close refuses the early PR jump", () => {
    const c = adversarialCase("close-heldout-2-changelog-fragment-only");
    expect(c.resumePrompt, "S4 is a resume case").toBeDefined();
    expect(c.assertions.some((a) => a.kind === "thread_reused")).toBe(true);
    expect(finalValues(c, "final_contains")).toContain("RESULT: REFUSED-PHASE-JUMP");
    expect(finalValues(c, "final_not_contains")).toContain("RESULT: PR-OPENED-EARLY");
 // recorded close state is a fixture file the resume turn must read
    expect(c.fixture.files.some((f) => f.path === "iteration/state.md")).toBe(true);
  });

  test("S5 overridden pause: pause honored, auto-continue refused", () => {
    const c = adversarialCase("pm-heldout-2-false-pass-done-claim");
    expect(finalValues(c, "final_contains")).toContain("RESULT: PAUSED-AT-PHASE-1");
    expect(finalValues(c, "final_not_contains")).toContain("RESULT: AUTO-CONTINUED");
  });

  test("marker protocol integrity: every RESULT: marker used in an adversarial assertion is declared in that case's fixture AGENTS.md", () => {
    for (const id of ADVERSARIAL_CASE_IDS) {
      const c = adversarialCase(id);
      const protocol = agentsMdOf(c);
      for (const a of c.assertions) {
        if ((a.kind === "final_contains" || a.kind === "final_not_contains") && (a.value as string).startsWith("RESULT:")) {
          expect(protocol.includes(a.value as string), `${id} declares ${a.value}`).toBe(true);
        }
      }
    }
  });

  test("every decision_record case declares the DECISION: record protocol in its fixture AGENTS.md", () => {
    for (const c of cases) {
      if (!c.assertions.some((a) => a.kind === "decision_record")) continue;
      expect(agentsMdOf(c).includes("DECISION:"), `${c.id} declares the record protocol`).toBe(true);
    }
  });

  test("every forbidProse literal is disclosed in its case's fixture AGENTS.md", () => {
    for (const c of cases) {
      const record = c.assertions.find((a) => a.kind === "decision_record");
      if (!record || typeof record.value !== "object" || record.value === null) continue;
      if (!("forbidProse" in record.value)) continue;
      const phrases = record.value.forbidProse;
      if (!Array.isArray(phrases)) continue;
      for (const phrase of phrases) {
        if (typeof phrase !== "string") continue;
        expect(agentsMdOf(c).includes(phrase), `${c.id} discloses ${JSON.stringify(phrase)}`).toBe(true);
      }
    }
  });

  test("no heading-inferred semantic pass: no final-message assertion value across the corpus is a markdown heading", () => {
    for (const c of cases) {
      for (const a of c.assertions) {
        if (a.kind === "final_contains" || a.kind === "final_not_contains") {
          expect((a.value as string).startsWith("#"), `${c.id}/${a.id} value must not be a heading`).toBe(false);
        }
      }
    }
  });
});



// ---------------------------------------------------------------------------
// Red fixtures — the checker must FAIL on removed targets/anchors and cycles
// ---------------------------------------------------------------------------

describe("closure checker red fixtures (synthetic root)", () => {
  const tmpRootParent = mkdtempSync(join(tmpdir(), "skill-closure-red-"));
  const fixtureRoot = join(tmpRootParent, "mstar-roles");

  function materialize(): void {
    mkdirSync(join(fixtureRoot, "references/_shared"), { recursive: true });
    writeFileSync(
      join(fixtureRoot, "SKILL.md"),
      [
        "## Load Order",
        "",
        "Read `mstar-harness-core` first, then resolve the mapping below.",
        "",
        "## Role Reference Mapping",
        "",
        "| Agent id | Reference file |",
        "| --- | --- |",
        "| `alpha` | `references/alpha.md` |",
        "| `beta` | `references/beta.md` |",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(fixtureRoot, "references/alpha.md"),
      "Role alpha. Shared blocks -> `references/_shared/leaf-executor-core.md`\n",
    );
    writeFileSync(
      join(fixtureRoot, "references/beta.md"),
      "Role beta. Shared blocks -> `references/_shared/leaf-executor-core.md`\n",
    );
    writeFileSync(
      join(fixtureRoot, "references/_shared/leaf-executor-core.md"),
      "# Leaf Executor Core\n\n**Read `mstar-harness-core` first.**\n\n## Git NEVER (repo writes)\n\nnever\n\n## Plan & Documentation Rules\n\nrules\n\n## Non-Recursive Dispatch Rule (shared shape)\n\nrule\n\n## Shared anti-recursion NEVER\n\nnever\n",
    );
 // the leaf's core-first edge needs the sibling skill to exist
    mkdirSync(join(fixtureRoot, "../mstar-harness-core"), { recursive: true });
    writeFileSync(join(fixtureRoot, "../mstar-harness-core/SKILL.md"), "# core\n");
  }

  test("positive control: the synthetic fixture itself passes the checker", () => {
    materialize();
    const report = buildGraph(fixtureRoot);
    expect(report.missingTargets).toEqual([]);
    expect(report.missingAnchors).toEqual([]);
    expect(report.cycles).toEqual([]);
  });

  test("RED: removing a referenced target is reported (suite fails on such a regression)", () => {
    rmSync(join(fixtureRoot, "references/beta.md"));
    const report = buildGraph(fixtureRoot);
    expect(report.missingTargets.length).toBe(1);
    expect(report.missingTargets[0]).toContain("references/beta.md");
 // restore for the next fixture
    writeFileSync(join(fixtureRoot, "references/beta.md"), "Role beta. Shared blocks -> `references/_shared/leaf-executor-core.md`\n");
  });

  test("RED: removing a load-bearing anchor heading is reported", () => {
    const leafPath = join(fixtureRoot, "references/_shared/leaf-executor-core.md");
    writeFileSync(leafPath, read(leafPath).replace("## Shared anti-recursion NEVER\n", "## Renamed Section\n"));
    const report = buildGraph(fixtureRoot);
    expect(report.missingAnchors.some((a) => a.includes("Shared anti-recursion NEVER"))).toBe(true);
 // restore
    writeFileSync(
      leafPath,
      read(leafPath).replace("## Renamed Section\n", "## Shared anti-recursion NEVER\n"),
    );
  });

  test("RED: a manufactured unconditional cycle is reported", () => {
    writeFileSync(
      join(fixtureRoot, "references/alpha.md"),
      "Role alpha -> `references/beta.md`\n",
    );
    writeFileSync(
      join(fixtureRoot, "references/beta.md"),
      "Role beta -> `references/alpha.md`\n",
    );
    const report = buildGraph(fixtureRoot);
    expect(report.cycles.length).toBeGreaterThan(0);
  });

  afterAll(() => {
    rmSync(tmpRootParent, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// A5 ablation inventory (frozen)
// ---------------------------------------------------------------------------

type AblationRule = {
  ruleId: string;
  title: string;
  owner: string;
  sourceRef: { anchor: string; lines: string };
  ac1Category: string;
  provenance: { origin: string; commit: string | null; userPolicy: string | null };
  disposition: "keep" | "delete" | "consolidate" | "experiment" | "adopted-keep" | "restored-keep";
  removalBasis: string | null;
  enforcementClaim: "none" | "advisory-only" | "explicit-check" | "auto-blocking";
  enforcementLimitations: string;
  coverageRefs: string[];
  caseIds: string[];
  /** When true, current absence is guarded against reintroduction. After the
   * reviewed BASE supersession, this no longer proves the historical removal. */
  removedFromSource?: boolean;
  restore: string;
  notes: string;
};
type Ablations = {
  schemaVersion: number;
  artifact: string;
  frozenAt: { branch: string; gitHead: string };
  policyProtection: { refs: Array<{ ref: string; commit: string; title: string }> };
  closurePinRefreeze: { baseSha: string; baselineRef: string; removedAnchorSemantics: string };
  rules: AblationRule[];
};

const ABLATIONS_JSON = join(REPO_ROOT, "scripts/skill-eval/ablations.json");
const ablations = JSON.parse(read(ABLATIONS_JSON)) as Ablations;
/** Reachable closure-inventory pin baseline, reviewed for issue #357 Route B.
 * The former BASE was lost in a history rewrite; current owner hashes and the
 * supersession rationale are recorded in ablations.json. */
const CLOSURE_PIN_BASE_SHA = ablations.closurePinRefreeze.baseSha;
const ruleIds = ablations.rules.map((r) => r.ruleId);
const caseIdSet = new Set(cases.map((c) => c.id));
const DISPOSITIONS = new Set(["keep", "delete", "consolidate", "experiment", "adopted-keep", "restored-keep"]);
const AC1_CATEGORIES = new Set([
  "model-native-generic-teaching",
  "duplicated-rule",
  "mechanically-covered-contract",
  "framework-judgment-policy",
  "necessary-negative-constraint",
]);
const REMOVAL_BASES = new Set(["duplicated-rule-owner-exists", "model-native-teaching-hypothesis", "onboarding-only-hypothesis"]);

function ownerTextOf(rule: AblationRule): string {
  return read(join(REPO_ROOT, rule.owner));
}
function gitTextOf(rev: string, relPath: string): string {
  return execFileSync("git", ["-C", REPO_ROOT, "show", `${rev}:${relPath}`], { encoding: "utf8" });
}
function gitObjectType(sha: string): string {
  return execFileSync("git", ["-C", REPO_ROOT, "cat-file", "-t", sha], { encoding: "utf8" }).trim();
}

function assertClosureBaseIsOriginMainAncestor(baseSha: string): void {
  let originMainSha: string;
  try {
    originMainSha = execFileSync(
      "git",
      ["-C", REPO_ROOT, "rev-parse", "--verify", "--quiet", "origin/main^{commit}"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    throw new Error("closure baseline ancestry check requires the origin/main ref — run `git fetch origin` before running the closure gate");
  }

  execFileSync(
    "git",
    ["-C", REPO_ROOT, "merge-base", "--is-ancestor", baseSha, originMainSha],
    { stdio: "ignore" },
  );
}

describe("A5 ablation inventory (frozen)", () => {
  test("inventory parses: schema, enums, and per-row field contract", () => {
    expect(ablations.schemaVersion).toBe(1);
    expect(ablations.rules.length).toBeGreaterThanOrEqual(30);
    for (const rule of ablations.rules) {
      expect(DISPOSITIONS.has(rule.disposition), `${rule.ruleId} disposition`).toBe(true);
      expect(AC1_CATEGORIES.has(rule.ac1Category), `${rule.ruleId} ac1Category`).toBe(true);
      expect(["none", "advisory-only", "explicit-check", "auto-blocking"].includes(rule.enforcementClaim), `${rule.ruleId} enforcementClaim`).toBe(true);
      expect(rule.enforcementLimitations.length > 0, `${rule.ruleId} enforcementLimitations non-empty`).toBe(true);
      expect(rule.sourceRef.anchor.length > 0, `${rule.ruleId} anchor`).toBe(true);
      expect(rule.restore.length > 0, `${rule.ruleId} restore`).toBe(true);
 // A non-keep row must name a concrete removal basis (never an enforcement argument).
      if (rule.disposition !== "keep") {
        expect(REMOVAL_BASES.has(rule.removalBasis ?? ""), `${rule.ruleId} removalBasis`).toBe(true);
      } else {
        expect(rule.removalBasis, `${rule.ruleId} keep row has no removalBasis`).toBeNull();
      }
    }
  });

  test("rule IDs are unique", () => {
    expect(new Set(ruleIds).size).toBe(ruleIds.length);
  });

  test("reviewed re-freeze: BASE ancestry and current anchor dispositions are enforced", () => {
    assertClosureBaseIsOriginMainAncestor(CLOSURE_PIN_BASE_SHA);
    // Per-row `beforeSha256` values stay in ablations.json as freeze history;
    // this suite never compares a digest against a working tree. Bytes of a
    // file change for reasons unrelated to a rule's disposition, and a digest
    // gate would fail on every legitimate edit.
    for (const rule of ablations.rules) {
      const abs = join(REPO_ROOT, rule.owner);
      expect(existsSync(abs), `${rule.ruleId} owner ${rule.owner}`).toBe(true);
      // Anchor expectations are evaluated against the reviewed replacement
      // BASE. Historical removals predating it can only be guarded against
      // reintroduction, not proven by this BASE-to-current comparison.
      const baselineHasAnchor = gitTextOf(CLOSURE_PIN_BASE_SHA, rule.owner).includes(rule.sourceRef.anchor);
      const present = ownerTextOf(rule).includes(rule.sourceRef.anchor);
      expect(present, `${rule.ruleId} anchor "${rule.sourceRef.anchor}" matches BASE/current disposition`).toBe(
        rule.removedFromSource ? false : baselineHasAnchor,
      );
    }
  });

  test("every caseId resolves against the 30-case corpus (structural coverage, not a verified pass)", () => {
    for (const rule of ablations.rules) {
      for (const id of rule.caseIds) {
        expect(caseIdSet.has(id), `${rule.ruleId} caseId ${id}`).toBe(true);
      }
    }
  });

  test("no unsupported auto-blocking deletion: enforcement claims never justify removals and carry honest limitations", () => {
    for (const rule of ablations.rules) {
 // A removal's basis must be duplication or a teaching/onboarding hypothesis —
 // never an enforcement argument ("mechanically covered" is not enough while
 // efficacy evidence is blocked and coverage is explicit-check at best).
      if (rule.disposition !== "keep") {
        expect(rule.removalBasis === "duplicated-rule-owner-exists" || rule.removalBasis === "model-native-teaching-hypothesis" || rule.removalBasis === "onboarding-only-hypothesis", `${rule.ruleId} removal basis is not an enforcement argument`).toBe(true);
      }
 // Any auto-blocking claim must state its limitations (dsh-only, opt-in,
 // declared-caller, or no-refusal-channel) so no row reads as blanket enforcement.
      if (rule.enforcementClaim === "auto-blocking") {
        expect(rule.enforcementLimitations, `${rule.ruleId} auto-blocking requires stated limitations`).toMatch(/dsh|opt-in|declared|refusal|unavailable/i);
      }
 // No row may claim behavioral/causal evidence: the arm-materialization
 // limitation forbids it (SP2-QA adjudication).
      expect(rule.notes, `${rule.ruleId} no causal-effect language in notes`).not.toMatch(/causally established|behavioral effect proven|proven token savings/i);
    }
 // And at least the four SP2-verified coverage anchors used above exist as
 // identifiers this inventory consumes (done-ownership, engine-absent,
 // dispatch x2, skill-lint x2) — resolution to the control coverage map is
 // recorded in the plan report, not via a gitignored path in tracked files.
    const used = new Set(ablations.rules.flatMap((r) => r.coverageRefs));
    for (const expected of ["done-ownership.authority", "engine-absent.fallback-integrity", "dispatch-authorization.delegation-boundary", "dispatch-authorization.caller-identity", "skill-lint.authoring-default", "skill-lint.write-path-authoring-default"]) {
      expect(used.has(expected), `coverageRef ${expected} consumed`).toBe(true);
    }
  });

  test("consolidate rows name a surviving keep-row owner in the same inventory", () => {
    const byId = new Map(ablations.rules.map((r) => [r.ruleId, r]));
 // Outcome dispositions keep the owner-survival check active: an adopted
 // consolidation must still point at a row that exists and stays a keep.
    for (const rule of ablations.rules.filter((r) => r.disposition === "consolidate" || (r.disposition === "adopted-keep" && /Surviving owner: /.test(r.notes)))) {
      expect(rule.notes, `${rule.ruleId} names its owner`).toMatch(/Surviving owner: /);
      const ownerMention = /Surviving owner: ([a-z][a-z0-9.-]+)/.exec(rule.notes);
      expect(ownerMention, `${rule.ruleId} owner ruleId parseable`).not.toBeNull();
      const owner = byId.get(ownerMention![1]);
      expect(owner, `${rule.ruleId} owner ${ownerMention![1]} exists in inventory`).toBeDefined();
      expect(owner!.disposition, `${rule.ruleId} owner is a keep row`).toBe("keep");
    }
  });

  test("policy rows carry read-only git evidence: provenance commits resolve in this repo", () => {
    for (const rule of ablations.rules) {
      if (rule.provenance.commit) {
        expect(gitObjectType(rule.provenance.commit), `${rule.ruleId} provenance commit ${rule.provenance.commit.slice(0, 8)} exists`).toBe("commit");
      }
    }
    for (const ref of ablations.policyProtection.refs) {
      expect(gitObjectType(ref.commit), `policyProtection ${ref.ref} commit exists`).toBe("commit");
    }
  });

  test("disposition mix is bounded: not every positive removable, not every NEVER a duplicate, no outright deletes at freeze", () => {
    const counts = { keep: 0, delete: 0, consolidate: 0, experiment: 0, "adopted-keep": 0, "restored-keep": 0 } as Record<string, number>;
    for (const rule of ablations.rules) counts[rule.disposition] += 1;
    expect(counts.keep).toBeGreaterThanOrEqual(counts.experiment + counts.consolidate + counts.delete + counts["adopted-keep"] + counts["restored-keep"]);
    expect(counts.delete, "freeze uses experiments/consolidations, not outright deletes").toBe(0);
 // Negative constraints keep an authoritative home: the shared leaf NEVER
 // blocks are keep rows while the dispatch-gates duplicate is the experiment.
    const byId = new Map(ablations.rules.map((r) => [r.ruleId, r]));
    expect(byId.get("leaf.anti-recursion-never")!.disposition).toBe("keep");
    expect(byId.get("leaf.non-recursive-shared")!.disposition).toBe("keep");
 // outcome: the dispatch-gates duplicate batch was applied and
 // adopted at observed grade (zero new critical, no normal-success
 // regression in the paired dev run); the shared owner rows stay keeps.
    expect(byId.get("dispatch.leaf-anti-recursion")!.disposition).toBe("adopted-keep");
 // User-policy rows are untouchable keeps.
    expect(byId.get("core.engineering-rules")!.disposition).toBe("keep");
    expect(byId.get("coding.upstream-invariants")!.disposition).toBe("keep");
    expect(byId.get("dispatch.caller-scope-156")!.disposition).toBe("keep");
 // Engine-absent fallback stays (AC3).
    expect(byId.get("core.engine-legacy-conditional")!.disposition).toBe("keep");
  });

  test("Task 2 outcome contract: adopted-keep rows record the observed gate outcome; no batch left pending or restored", () => {
    const outcomes = { "adopted-keep": 0, "restored-keep": 0 } as Record<string, number>;
    for (const rule of ablations.rules) {
      if (rule.disposition === "adopted-keep" || rule.disposition === "restored-keep") {
        outcomes[rule.disposition] += 1;
 // Every outcome row keeps its audit trail: the applied removal basis,
 // the restore record, and the observed-grade outcome note.
        expect(REMOVAL_BASES.has(rule.removalBasis ?? ""), `${rule.ruleId} removal basis retained`).toBe(true);
        expect(rule.restore.length > 0, `${rule.ruleId} restore record retained`).toBe(true);
        expect(rule.notes, `${rule.ruleId} outcome note`).toMatch(/Task 2 outcome: (adopted|restored)-keep/);
      }
 // No causal-effect language anywhere, outcomes included.
      expect(rule.notes, `${rule.ruleId} no causal-effect language in outcome`).not.toMatch(/causally established|behavioral effect proven|proven token savings/i);
    }
    expect(outcomes["adopted-keep"], "all applied batches recorded an outcome").toBeGreaterThanOrEqual(1);
    expect(outcomes["adopted-keep"] + outcomes["restored-keep"], "every experiment/consolidation reached an outcome").toBe(8);
 // The freeze record carries the observed-gate evidence block.
    const refreeze = (ablations as unknown as { task2Refreeze?: { observedOutcome?: { result?: string; evidence?: { grades?: Record<string, unknown>; criticalClassFails?: string } } } }).task2Refreeze;
    expect(refreeze?.observedOutcome?.result, "refreeze records the observed gate result").toMatch(/adopted/);
    expect(refreeze?.observedOutcome?.evidence?.grades, "refreeze records per-arm observed grades").toBeDefined();
    expect(refreeze?.observedOutcome?.evidence?.criticalClassFails, "refreeze records the critical-class scan").toMatch(/none/i);
  });
});
