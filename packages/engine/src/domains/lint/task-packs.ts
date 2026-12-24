/**
 * Engine task-pack module \u2014 the one registry-driven closure parser, budget
 * gate, registration gate and shipped-graph gate for direct-entry task packs
 * (plan `wave03-task-pack-migration`, Task 1).
 *
 * Source of truth (semantic SSOT \u2014 this module implements their deterministic
 * rules, it never redefines them):
 * - `mstar-harness-core/references/entry-inventory.md` \u00a7 Entry inventory \u2014 the
 *   registry. Its `Closure` column lists Layer 0 thin entries (`lead`:
 *   `orche`, `mgr`, `pm`, `pm-iteration`), direct task packs (`pack`, closure
 *   declared in `commands/<name>.md` or `skills/<name>/SKILL.md`) and the one
 *   `tracked exception` (`drt`).
 * - `mstar-harness-core/references/entry-contract.md` \u00a7 Standalone task-pack
 *   boot \u2014 the loading contract the direct-pack closure expresses.
 * - the task-pack loading spec (`docs/specs/architecture`, `task-pack-loading`) \u2014
 *   pack structure, budgets, grammar, codes and the edge rule.
 *
 * Two gates, both pure over texts so a fixture needs no filesystem:
 * - `lintTaskPacks` \u2014 inventory registration, closure grammar, byte/file
 *   budgets, cross-skill paths, the card's mode constraint.
 * - `lintShippedSkillGraph` \u2014 cycles over unconditional loads only.
 * `registeredPackSkills` is the one filesystem reader, so the three
 * `lintLoadOrder` callers derive their registered pack set from the registry
 * instead of a second hardcoded list.
 *
 * see skills/mstar-harness-core/references/entry-inventory.md
 * see docs/specs/architecture (`task-pack-loading`)
 */
import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import { join } from "node:path";
import type { GateResult, Severity, ValidationResult } from "../../kernel/core.js";
import { extractLoadOrderSection } from "./roles.js";

/**
 * Closure budgets in UTF-8 bytes (`Buffer.byteLength`) and file counts
 * (task-pack loading spec, Pack structure).
 */
export const CLOSURE_LIMITS = {
  router: 1024,
  card: 3072,
  reference: 4096,
  unconditionalFiles: 2,
  unconditionalBytes: 4096,
  scenarioFiles: 4,
  scenarioBytes: 12288,
} as const;

/** see docs/specs/architecture/task-pack-loading.md */
const EXCLUDED_ORDER = ["mstar-harness-core", "mstar-roles", "mstar-host"] as const;

/** `lead` = non-pack Layer 0 entry (no Closure line); `pack` = bounded direct pack; `tracked exception` = dynamic closure. `drt` stays only so the retired value reports untracked, not malformed; see skills/mstar-harness-core/references/entry-inventory.md. */
const CLOSURE_VALUES: readonly string[] = ["lead", "pack", "tracked exception", "drt"];

const TOKEN_RE = /^[a-z0-9-]+$/;

/** The registry file, relative to the skills root. */
export const ENTRY_INVENTORY_REL = "mstar-harness-core/references/entry-inventory.md";

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

function bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function plain(value: string): string {
  return value.replace(/`/g, "").trim();
}

function hasClosureLine(text: string): boolean {
  return text.split(/\r?\n/).some((line) => line.replace(/^\s*-\s+/, "").trim().startsWith("Closure:"));
}

/** see docs/specs/architecture/task-pack-loading.md — the declared owner, never a prose `skill=` example. */
function declaredOwner(text: string): string | null {
  return parseClosure(text, "closure").closure?.skill ?? null;
}

function commandName(rel: string): string | null {
  const match = /^commands\/([a-z0-9-]+)\.md$/.exec(rel);
  return match?.[1] ?? null;
}

/** Registry rows for one `| Entry | Mode | View | Closure |` table. */
export type EntryInventoryRow = {
  label: string;
  form: "command" | "skill";
  name: string;
  mode: string;
  closure: string;
};

function isDirectMode(mode: string): boolean {
  return /^(?:routed )?direct\b/.test(mode);
}

/**
 * Parse the entry inventory table: `Entry | Mode | View | Closure`. An entry
 * cell may name several entries (`/amazing-audit`, `pm-iteration skill`) and
 * may carry a parenthetical qualifier (`(standalone pack)` on `/amazing-wish`);
 * Layer 0 entries (`orche`, `mgr`, `pm`, `pm-iteration`) use `lead` and declare
 * no Closure; `drt skill` is skill form.
 */
export function parseEntryInventory(text: string): { rows: EntryInventoryRow[]; violations: ValidationResult[] } {
  const rows: EntryInventoryRow[] = [];
  const violations: ValidationResult[] = [];
  const seen = new Map<string, string>();
  let inTable = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) {
      if (inTable) inTable = false;
      continue;
    }
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
    if (cells.length < 4) continue;
    if (/^:?-{2,}:?$/.test(cells[0])) {
      inTable = true;
      continue;
    }
    if (!inTable || plain(cells[0]).toLowerCase() === "entry") continue;
    const mode = plain(cells[1]);
    const closure = plain(cells[3]).toLowerCase();
    if (!CLOSURE_VALUES.includes(closure)) {
      violations.push(
        violation(
          "medium",
          "taskpack.inventory.malformed",
          `entry inventory row "${plain(cells[0])}" declares Closure "${plain(cells[3])}" \u2014 expected lead, pack or tracked exception`,
          "use one of the Registry closure values in the Closure column",
        ),
      );
      continue;
    }
    for (const cell of cells[0].split(",")) {
      const label = plain(cell).replace(/\s*\([^)]*\)\s*$/, "");
      const command = /^\/([a-z0-9-]+)$/.exec(label);
      const skill = /^([a-z0-9-]+)\s+skill$/.exec(label);
      const parsed = command !== null ? { form: "command" as const, name: command[1] } : skill !== null ? { form: "skill" as const, name: skill[1] } : null;
      if (parsed === null) continue;
      const key = `${parsed.form}:${parsed.name}`;
      const previous = seen.get(key);
      if (previous !== undefined) {
        violations.push(
          violation(
            "medium",
            "taskpack.inventory.duplicate",
            `entry inventory declares "${parsed.form}:${parsed.name}" twice ("${previous}", "${label}")`,
            "keep exactly one row per direct entry",
          ),
        );
        continue;
      }
      seen.set(key, label);
      if (closure !== "pack" && closure !== "tracked exception" && (closure === "drt" || isDirectMode(mode))) {
        violations.push(
          violation(
            "medium",
            "taskpack.inventory.untracked",
            `entry inventory registers "${label}" as ${closure} \u2014 every direct row is a bounded pack or a tracked exception, and the retired drt value registers nothing`,
            "declare the row's Closure line and register it as pack, or name its dynamic closure source as tracked exception",
          ),
        );
      }
      rows.push({ label, form: parsed.form, name: parsed.name, mode, closure });
    }
  }
  return { rows, violations };
}

/** One triggered reference: a skill-root-relative path and the tokens that open it. */
export type ClosureReference = { path: string; tokens: string[] };

/** The parsed `Closure:` instruction (task-pack loading spec, Closure contract). */
export type TaskPackClosure = {
  skill: string;
  unconditional: string;
  excluded: string[];
  memory: boolean;
  references: ClosureReference[];
};

/**
 * Parse exactly one `Closure:` line: `skill=<name>` first, one
 * `unconditional=<path>`, the fixed `excluded=` set, an optional
 * `memory=relevant-only`, then `<relpath>=<token>[+<token>]` segments.
 */
export function parseClosure(text: string, owner: string): { closure: TaskPackClosure | null; violations: ValidationResult[] } {
  const violations: ValidationResult[] = [];
  const fail = (message: string, fix?: string): void => {
    violations.push(violation("medium", "taskpack.closure.malformed", `${owner}: ${message}`, fix));
  };
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*-\s+/, "").trim())
    .filter((line) => line.startsWith("Closure:"));
  if (lines.length === 0) {
    fail("expected exactly one Closure line");
    return { closure: null, violations };
  }
  if (lines.length > 1) {
    violations.push(
      violation(
        "medium",
        "taskpack.inventory.duplicate",
        `${owner}: ${lines.length} Closure lines \u2014 one file declares one closure`,
        "keep a single Closure line; a card may repeat its owner's closure verbatim",
      ),
    );
    return { closure: null, violations };
  }
  const payload = /`([^`]*)`/.exec(lines[0])?.[1] ?? lines[0].slice("Closure:".length);
  const segments = payload.split(";").map((segment) => segment.trim()).filter(Boolean);
  if (segments.length === 0 || !/^skill=[a-z0-9-]+$/.test(segments[0])) {
    fail("the first segment must be skill=<name>");
    return { closure: null, violations };
  }
  const closure: TaskPackClosure = { skill: segments[0].slice("skill=".length), unconditional: "", excluded: [], memory: false, references: [] };
  const tokens = new Map<string, string>();
  for (const segment of segments.slice(1)) {
    const separator = segment.indexOf("=");
    if (separator === -1) {
      fail(`"${segment}" is not key=value`);
      continue;
    }
    const key = segment.slice(0, separator).trim();
    const value = segment.slice(separator + 1).trim();
    if (key === "" || value === "") {
      fail(`"${segment}" has an empty key or value`);
      continue;
    }
    if (key === "skill") {
      fail("duplicate skill= segment");
      continue;
    }
    if (key === "unconditional") {
      if (closure.unconditional !== "") {
        fail("duplicate unconditional= segment");
        continue;
      }
      if (value.includes("+")) {
        fail("unconditional= names exactly one task card");
        continue;
      }
      closure.unconditional = value;
      continue;
    }
    if (key === "excluded") {
      if (closure.excluded.length > 0) {
        fail("duplicate excluded= segment");
        continue;
      }
      const names = value.split("+").map((name) => name.trim());
      if (names.some((name) => name === "")) {
        fail("excluded= carries an empty segment");
        continue;
      }
      closure.excluded = names;
      continue;
    }
    if (key === "memory") {
      if (value !== "relevant-only") {
        fail(`memory=${value} \u2014 the only declared memory mode is relevant-only`);
        continue;
      }
      if (closure.memory) {
        fail("duplicate memory= segment");
        continue;
      }
      closure.memory = true;
      continue;
    }
    if (!value.split("+").every((token) => TOKEN_RE.test(token.trim()))) {
      fail(`"${key}" carries a token outside [a-z0-9-]`);
      continue;
    }
    const pathTokens = value.split("+").map((token) => token.trim()).filter(Boolean);
    closure.references.push({ path: key, tokens: pathTokens });
    for (const token of pathTokens) {
      const other = tokens.get(token);
      if (other !== undefined && other !== key) fail(`token "${token}" opens both "${other}" and "${key}"`);
      tokens.set(token, key);
    }
  }
  if (closure.unconditional === "") {
    fail("no unconditional= task card");
    return { closure: null, violations };
  }
  if (closure.excluded.join("+") !== EXCLUDED_ORDER.join("+")) {
    violations.push(
      violation(
        "medium",
        "taskpack.closure.excluded-set",
        `${owner}: excluded=${closure.excluded.join("+") || "(none)"} \u2014 the standalone closure excludes exactly ${EXCLUDED_ORDER.join("+")}`,
        `declare excluded=${EXCLUDED_ORDER.join("+")}`,
      ),
    );
  }
  return { closure, violations };
}

/** see docs/specs/architecture/task-pack-loading.md */
function canonicalClosure(closure: TaskPackClosure): string {
  return [
    closure.skill,
    closure.unconditional,
    [...closure.excluded].sort().join("+"),
    closure.memory ? "memory" : "",
    ...closure.references.map((reference) => `${reference.path}=${[...reference.tokens].sort().join("+")}`).sort(),
  ].join(";");
}

function insideSkill(skill: string, path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("..")) return false;
  return `${skill}/${path}`.startsWith(skill + "/");
}

function stripEscalationBullet(text: string): string {
  return text.replace(/^\s*-\s*Escalation:.*$/m, "");
}

function cardMode(text: string): string | null {
  const line = /^\s*-\s*Mode:\s*(.+)$/m.exec(text)?.[1] ?? "";
  const quoted = /`((?:orchestration|direct \u00b7 [a-z]+))`/.exec(line)?.[1];
  if (quoted !== undefined) return quoted;
  return ["orchestration", "direct \u00b7 read-only", "direct \u00b7 writable", "direct \u00b7 verification"].find((mode) => line.includes(mode)) ?? null;
}

/** see docs/specs/architecture/task-pack-loading.md — the card carries its Mode's critical tokens before its procedure. */
const MODE_CONSTRAINTS: Record<string, string[]> = {
  orchestration: ["Cross-session orchestration only"],
  "direct \u00b7 read-only": ["read-only"],
  "direct \u00b7 writable": ["dry-run", "before the first edit"],
  "direct \u00b7 verification": ["authorized"],
};

const PROCEDURE_HEADING_RE = /^##\s+[^\r\n]*(?:workflow|procedure|method|steps|protocol)[^\r\n]*$/im;

/**
 * Registry, grammar, budget, path and card gates for every shipped pack, from
 * texts alone: `commands` keyed `commands/<name>.md`, `skills` keyed by skill
 * directory (SKILL.md), `files` keyed `skills/<skill>/<path>`.
 */
export type TaskPackInput = {
  inventory: string;
  commands: Record<string, string>;
  skills: Record<string, string>;
  files: Record<string, string>;
};

type Pack = {
  form: "command" | "skill";
  name: string;
  owner: string;
  closure: TaskPackClosure;
  router: string | null;
  card: string;
};

/**
 * Registry-driven task-pack gate (AC-1, AC-2, AC-5):
 * - `taskpack.inventory.missing|stale|duplicate|malformed|untracked` \u2014 the
 *   registry and the shipped closure declarations agree; `lead` rows are
 *   non-pack Layer 0 entries requiring no Closure, and every direct row is a
 *   `pack` or a `tracked exception`;
 * - `taskpack.closure.malformed|excluded-set|memory-mode|cross-skill` \u2014 the
 *   grammar, the fixed excluded set, memory only for coordination, and every
 *   declared path inside its owning skill;
 * - `taskpack.card.constraint` \u2014 the card carries its Mode's critical tokens
 *   before its procedure and an escalation naming `pm` or `pm-iteration`;
 * - `taskpack.budget.router|card|reference|files|bytes` \u2014 UTF-8 byte and file
 *   ceilings per closure;
 * - `taskpack.exception.source` \u2014 a `tracked exception` row names
 *   `capability-declarations.json` as its dynamic closure source.
 */
export function lintTaskPacks(input: TaskPackInput): GateResult {
  const violations: ValidationResult[] = [];
  const inventory = parseEntryInventory(input.inventory);
  violations.push(...inventory.violations);
  if (input.inventory.trim() === "") {
    if (Object.values(input.skills).some(hasClosureLine)) {
      violations.push(
        violation(
          "medium",
          "taskpack.inventory.missing",
          "a skill declares a Closure but the entry inventory is absent",
          "restore mstar-harness-core/references/entry-inventory.md or remove the Closure declaration",
        ),
      );
    }
    if (Object.values(input.commands).some(hasClosureLine)) {
      violations.push(
        violation(
          "medium",
          "taskpack.inventory.missing",
          "a command router declares a Closure but the entry inventory is absent",
          "restore mstar-harness-core/references/entry-inventory.md or remove the Closure declaration",
        ),
      );
    }
  }
  const rows = new Map(inventory.rows.map((row) => [`${row.form}:${row.name}`, row]));

  const packs: Pack[] = [];
  const parsedCommandCards = new Set<string>();
  for (const [rel, text] of Object.entries(input.commands)) {
    const name = commandName(rel);
    if (name === null || !hasClosureLine(text)) continue;
    const parsed = parseClosure(text, rel);
    violations.push(...parsed.violations);
    if (parsed.closure === null) continue;
    const row = rows.get(`command:${name}`);
    if (row === undefined || row.closure !== "pack") {
      violations.push(
        violation(
          "medium",
          "taskpack.inventory.missing",
          `${rel} declares a Closure but the entry inventory does not register "/${name}" as pack (found ${row === undefined ? "no row" : `"${row.closure}"`})`,
          "register the entry with Closure pack, or remove its Closure line",
        ),
      );
      continue;
    }
    const card = `skills/${parsed.closure.skill}/${parsed.closure.unconditional}`;
    if (!insideSkill(parsed.closure.skill, parsed.closure.unconditional)) {
      violations.push(
        violation(
          "medium",
          "taskpack.closure.cross-skill",
          `${rel}: unconditional=${parsed.closure.unconditional} resolves outside skill=${parsed.closure.skill}`,
          "keep every packaged path inside the owning skill directory",
        ),
      );
      continue;
    }
    if (input.files[card] === undefined) {
      violations.push(
        violation(
          "medium",
          "taskpack.closure.malformed",
          `${rel}: unconditional=${parsed.closure.unconditional} does not ship at ${card}`,
          "declare the task card that ships under the owning skill",
        ),
      );
      continue;
    }
    packs.push({ form: "command", name, owner: parsed.closure.skill, closure: parsed.closure, router: rel, card });
    const cardText = input.files[card] ?? "";
    if (hasClosureLine(cardText)) {
      parsedCommandCards.add(card);
      const repeated = parseClosure(cardText, card);
      violations.push(...repeated.violations);
      if (repeated.closure !== null && canonicalClosure(repeated.closure) !== canonicalClosure(parsed.closure)) {
        violations.push(
          violation(
            "medium",
            "taskpack.inventory.duplicate",
            `${card} repeats ${rel} with a different closure`,
            "repeat the router's Closure line verbatim, or declare it only once",
          ),
        );
      }
    }
  }

  for (const [skill, text] of Object.entries(input.skills)) {
    const skillCard = `skills/${skill}/SKILL.md`;
    if (parsedCommandCards.has(skillCard)) continue;
    if (!hasClosureLine(text)) continue;
    const parsed = parseClosure(text, skillCard);
    violations.push(...parsed.violations);
    if (parsed.closure === null) continue;
    const owner = packs.find(
      (pack) => pack.form === "command" && pack.owner === skill && pack.closure.unconditional === "SKILL.md",
    );
    if (owner !== undefined) {
      if (canonicalClosure(parsed.closure) !== canonicalClosure(owner.closure)) {
        violations.push(
          violation(
            "medium",
            "taskpack.inventory.duplicate",
            `skills/${skill}/SKILL.md repeats ${owner.router} with a different closure`,
            "repeat the owner's Closure line verbatim, or declare it only once",
          ),
        );
      }
      continue;
    }
    const row = rows.get(`skill:${skill}`);
    if (row === undefined || row.closure !== "pack") {
      violations.push(
        violation(
          "medium",
          "taskpack.inventory.missing",
          `skills/${skill}/SKILL.md declares a Closure but the entry inventory does not register "${skill} skill" as pack (found ${row === undefined ? "no row" : `"${row.closure}"`})`,
          "register the skill entry with Closure pack, or remove its Closure line",
        ),
      );
      continue;
    }
    packs.push({ form: "skill", name: skill, owner: skill, closure: parsed.closure, router: null, card: skillCard });
  }

  for (const row of inventory.rows) {
    if (row.closure === "pack") {
      const declared =
        row.form === "command"
          ? hasClosureLine(input.commands[`commands/${row.name}.md`] ?? "")
          : hasClosureLine(input.skills[row.name] ?? "");
      if (!declared) {
        violations.push(
          violation(
            "medium",
            "taskpack.inventory.stale",
            `entry inventory registers "${row.label}" as pack, but ${
              row.form === "command" ? `commands/${row.name}.md` : `skills/${row.name}/SKILL.md`
            } declares no Closure`,
            "declare the closure in the registered file, or change the row's Closure value",
          ),
        );
      }
    }
    if (row.closure === "tracked exception") {
      const text = input.skills[row.name] ?? "";
      if (!text.includes("capability-declarations.json")) {
        violations.push(
          violation(
            "medium",
            "taskpack.exception.source",
            `entry inventory registers "${row.label}" as a tracked exception, but its skill does not name capability-declarations.json as the dynamic closure source`,
            "name the capability declaration asset the dynamic closure is selected from",
          ),
        );
      }
    }
  }

  for (const pack of packs) {
    const cardText = input.files[pack.card] ?? "";
    const label = pack.router ?? `skills/${pack.owner}/SKILL.md`;
    const malformed = (message: string): void => {
      violations.push(violation("medium", "taskpack.closure.malformed", `${label}: ${message}`));
    };
    if (pack.form === "skill" && pack.closure.skill !== pack.owner) malformed(`skill=${pack.closure.skill} does not own this pack`);
    if (pack.form === "skill" && pack.closure.unconditional !== "SKILL.md") {
      malformed("a skill-form pack's unconditional card is SKILL.md");
    }
    for (const path of [pack.closure.unconditional, ...pack.closure.references.map((reference) => reference.path)]) {
      if (!insideSkill(pack.owner, path)) {
        violations.push(
          violation(
            "medium",
            "taskpack.closure.cross-skill",
            `${label}: "${path}" resolves outside skill=${pack.owner}`,
            "keep every packaged path inside the owning skill directory",
          ),
        );
      }
    }
    if (pack.closure.memory && cardMode(cardText) !== "orchestration") {
      violations.push(
        violation(
          "medium",
          "taskpack.closure.memory-mode",
          `${label}: memory=relevant-only is allowed only for an orchestration pack`,
          "drop memory= or register the pack as orchestration",
        ),
      );
    }

    if (pack.router !== null) {
      const routerBytes = bytes(input.commands[pack.router] ?? "");
      if (routerBytes > CLOSURE_LIMITS.router) {
        violations.push(
          violation(
            "medium",
            "taskpack.budget.router",
            `${pack.router}: ${routerBytes} bytes > ${CLOSURE_LIMITS.router} (router ceiling)`,
            "move detail behind a declared trigger token",
          ),
        );
      }
    }
    const cardBytes = bytes(cardText);
    if (cardBytes > CLOSURE_LIMITS.card) {
      violations.push(
        violation(
          "medium",
          "taskpack.budget.card",
          `${pack.card}: ${cardBytes} bytes > ${CLOSURE_LIMITS.card} (task card ceiling)`,
          "move detail to a triggered reference",
        ),
      );
    }
    const unconditionalFiles = (pack.router === null ? 0 : 1) + 1;
    const unconditionalBytes = cardBytes + (pack.router === null ? 0 : bytes(input.commands[pack.router] ?? ""));
    if (unconditionalFiles > CLOSURE_LIMITS.unconditionalFiles || unconditionalBytes > CLOSURE_LIMITS.unconditionalBytes) {
      violations.push(
        violation(
          "medium",
          "taskpack.budget.bytes",
          `${label}: unconditional closure is ${unconditionalFiles} file(s), ${unconditionalBytes} bytes > ${CLOSURE_LIMITS.unconditionalFiles} file(s), ${CLOSURE_LIMITS.unconditionalBytes} bytes`,
          "shrink the router and card, or move detail behind a trigger token",
        ),
      );
    }
    const referenceBytes = new Map<string, number>();
    for (const reference of pack.closure.references) {
      const rel = `skills/${pack.owner}/${reference.path}`;
      const text = input.files[rel];
      if (text === undefined) {
        malformed(`reference "${reference.path}" does not ship at ${rel}`);
        continue;
      }
      const size = bytes(text);
      referenceBytes.set(reference.path, size);
      if (size > CLOSURE_LIMITS.reference) {
        violations.push(
          violation(
            "medium",
            "taskpack.budget.reference",
            `${rel}: ${size} bytes > ${CLOSURE_LIMITS.reference} (reference ceiling)`,
            "split the reference behind another trigger token",
          ),
        );
      }
    }
    for (const reference of pack.closure.references) {
      for (const token of reference.tokens) {
        const opened = pack.closure.references.filter((candidate) => candidate.tokens.includes(token));
        const files = (pack.router === null ? 1 : 2) + opened.length;
        const total =
          unconditionalBytes + opened.reduce((sum, candidate) => sum + (referenceBytes.get(candidate.path) ?? 0), 0);
        // see docs/specs/architecture/task-pack-loading.md - a scenario overrun reports one code; the file ceiling wins when both trip.
        if (files > CLOSURE_LIMITS.scenarioFiles) {
          violations.push(
            violation(
              "medium",
              "taskpack.budget.files",
              `${label}: token "${token}" opens ${files} file(s), ${total} bytes > ${CLOSURE_LIMITS.scenarioFiles} file(s) (scenario file ceiling)`,
              "drop a trigger token or split a reference",
            ),
          );
        } else if (total > CLOSURE_LIMITS.scenarioBytes) {
          violations.push(
            violation(
              "medium",
              "taskpack.budget.bytes",
              `${label}: token "${token}" opens ${total} bytes, ${files} file(s) > ${CLOSURE_LIMITS.scenarioBytes} bytes (scenario byte ceiling)`,
              "split the references behind another trigger token",
            ),
          );
        }
      }
    }

    const withoutFrontmatter = cardText.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
    const procedure = withoutFrontmatter.search(PROCEDURE_HEADING_RE);
    const preProcedureText = procedure === -1 ? withoutFrontmatter : withoutFrontmatter.slice(0, procedure);
    const mode = cardMode(cardText);
    const required = mode === null ? null : MODE_CONSTRAINTS[mode];
    if (required === null || required === undefined) {
      violations.push(
        violation(
          "medium",
          "taskpack.card.constraint",
          `${pack.card}: no declared Mode with a known constraint set`,
          "declare Mode in the Entry block as orchestration | direct \u00b7 read-only | writable | verification",
        ),
      );
    } else {
      const constraintText = stripEscalationBullet(preProcedureText).replace(/^\s*-\s*Mode:.*$/m, "").toLowerCase();
      for (const token of required) {
        if (!constraintText.includes(token.toLowerCase())) {
          violations.push(
            violation(
              "medium",
              "taskpack.card.constraint",
              `${pack.card}: Mode ${mode} requires "${token}" in the task card before its procedure`,
              `state "${token}" as a task-card constraint before the procedure`,
            ),
          );
        }
      }
    }
    if (!/\bpm\b|pm-iteration/.test(preProcedureText)) {
      violations.push(
        violation(
          "medium",
          "taskpack.card.constraint",
          `${pack.card}: no escalation naming \`pm\` or \`pm-iteration\``,
          "state the lead entry the pack hands off to",
        ),
      );
    }
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Full shipped dependency graph gate (AC-2): nodes are skill directories and
 * command routers, edges are unconditional loads only \u2014
 * - a skill's Load Order / First action section: `Read \`<skill>\` first`;
 * - a command router's `Boot:` chain, or its Closure `skill=` owner.
 * On-demand pointers (including Layer 0 thin-entry Load Order prose),
 * Also-Read tables, `excluded=` segments and handoff prose create no edge, so
 * the on-demand cycles of the shipped corpus stay legal.
 * Violation: `graph.cycle` with its path.
 */
export function lintShippedSkillGraph(skillTexts: Record<string, string>, commandTexts: Record<string, string>): GateResult {
  const edges = new Map<string, string[]>();
  const add = (from: string, to: string): void => {
    const out = edges.get(from) ?? [];
    if (!out.includes(to)) out.push(to);
    edges.set(from, out);
  };
  const skills = new Set(Object.keys(skillTexts));
  for (const [skill, text] of Object.entries(skillTexts)) {
    const section = extractLoadOrderSection(text);
    if (section === null) continue;
    for (const match of section.matchAll(/\bRead\s+`([a-z0-9-]+)`\s+first/gi)) {
      if (match[1] !== skill && skills.has(match[1])) add(skill, match[1]);
    }
  }
  for (const [rel, text] of Object.entries(commandTexts)) {
    const owner = declaredOwner(text);
    if (owner !== null) {
      if (skills.has(owner)) add(rel, owner);
      continue;
    }
    const boot = /^\s*-\s*Boot:\s*(.+)$/m.exec(text)?.[1];
    if (boot === undefined) continue;
    for (const segment of boot.split("\u2192")) {
      const name = /^`?([a-z0-9-]+)`?/.exec(segment.trim())?.[1];
      if (name !== undefined && skills.has(name)) add(rel, name);
    }
  }

  const violations: ValidationResult[] = [];
  const reported = new Set<string>();
  const state = new Map<string, "open" | "done">();
  const stack: string[] = [];
  const visit = (node: string): void => {
    state.set(node, "open");
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      if (state.get(next) === "open") {
        const at = stack.indexOf(next);
        const cycle = [...stack.slice(at === -1 ? 0 : at), next];
        const key = [...new Set(cycle)].sort().join("|");
        if (!reported.has(key)) {
          reported.add(key);
          violations.push(
            violation(
              "high",
              "graph.cycle",
              `shipped skill graph cycle: ${cycle.join(" \u2192 ")}`,
              "break the unconditional load; an on-demand pointer replaces an unconditional edge",
            ),
          );
        }
        continue;
      }
      if (state.get(next) !== "done") visit(next);
    }
    stack.pop();
    state.set(node, "done");
  };
  for (const node of [...Object.keys(skillTexts), ...Object.keys(commandTexts)]) {
    if (state.get(node) === undefined) visit(node);
  }
  return { ok: violations.length === 0, violations };
}

/**
 * The registered pack set for `lintLoadOrder(skillTexts, registeredPacks)`:
 * each `pack` row's owning skill, read from its shipped closure declaration
 * (a command's router, or a skill's SKILL.md). `lead` rows (Layer 0 thin
 * entries including `orche`) and `tracked exception` rows register no pack.
 * Unreadable or absent files are skipped \u2014 the gate reports the missing
 * closure itself, and a validator must not crash on a partial corpus.
 */
export function registeredPackSkills(skillsRoot: string): Set<string> {
  const registered = new Set<string>();
  const inventoryFile = join(skillsRoot, ENTRY_INVENTORY_REL);
  const commandsRoot = shippedCommandsRoot(skillsRoot);
  if (!existsSync(inventoryFile)) {
    for (const entry of readEntries(skillsRoot)) {
      const skillFile = join(skillsRoot, entry.name, "SKILL.md");
      try {
        const owner = declaredOwner(readFileSync(skillFile, "utf8"));
        if (owner !== null) registered.add(owner);
      } catch {
      }
    }
    try {
      for (const entry of readdirSync(commandsRoot)) {
        const owner = declaredOwner(readFileSync(join(commandsRoot, entry), "utf8"));
        if (owner !== null) registered.add(owner);
      }
    } catch {
    }
    return registered;
  }
  let text = "";
  try {
    text = readFileSync(inventoryFile, "utf8");
  } catch {
    return registered;
  }
  for (const row of parseEntryInventory(text).rows) {
    // Layer 0 entries (`lead`, e.g. `orche`) own no closure source; see docs/specs/architecture/task-pack-loading.md
    if (row.closure !== "pack") continue;
    const file =
      row.form === "command" ? join(commandsRoot, `${row.name}.md`) : join(skillsRoot, row.name, "SKILL.md");
    try {
      const owner = declaredOwner(readFileSync(file, "utf8"));
      if (owner !== null) registered.add(owner);
    } catch {
    }
  }
  return registered;
}

function shippedCommandsRoot(skillsRoot: string): string {
  const legacy = join(skillsRoot, "..", "commands");
  return existsSync(legacy) ? legacy : join(skillsRoot, "..", "harness-commands");
}

function readEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Read the shipped pack corpus from a skills root, for tests and the drift guard. */
export function readShippedPackCorpus(skillsRoot: string): TaskPackInput {
  const files: Record<string, string> = {};
  const skills: Record<string, string> = {};
  const commands: Record<string, string> = {};
  const walk = (dir: string, rel: string): void => {
    for (const entry of readEntries(dir)) {
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      const childDir = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(childDir, childRel);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      try {
        files[`skills/${childRel}`] = readFileSync(childDir, "utf8");
      } catch {
      }
    }
  };
  for (const entry of readEntries(skillsRoot)) {
    if (!entry.isDirectory()) continue;
    walk(join(skillsRoot, entry.name), entry.name);
    const skillFile = files[`skills/${entry.name}/SKILL.md`];
    if (skillFile !== undefined) skills[entry.name] = skillFile;
  }
  const commandsRoot = shippedCommandsRoot(skillsRoot);
  for (const entry of readEntries(commandsRoot)) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    try {
      commands[`commands/${entry.name}`] = readFileSync(join(commandsRoot, entry.name), "utf8");
    } catch {
    }
  }
  let inventory = "";
  try {
    inventory = readFileSync(join(skillsRoot, ENTRY_INVENTORY_REL), "utf8");
  } catch {
    inventory = "";
  }
  return { inventory, commands, skills, files };
}

/**
 * Production entry for both shipped task-pack gates over one skills root.
 * An absent entry inventory is accepted only for an empty isolated fixture;
 * otherwise the shipped corpus is read once and both the registration/closure
 * gate and the graph gate run over it.
 * see docs/specs/architecture/task-pack-loading.md
 */
export function lintShippedTaskPacks(skillsRoot: string): GateResult {
  const corpus = readShippedPackCorpus(skillsRoot);
  const emptyCorpus = Object.keys(corpus.skills).length === 0 && Object.keys(corpus.commands).length === 0;
  if (emptyCorpus && !existsSync(join(skillsRoot, ENTRY_INVENTORY_REL)) && corpus.inventory.trim() === "") {
    return { ok: true, violations: [] };
  }
  const violations: ValidationResult[] = [];
  violations.push(...lintTaskPacks(corpus).violations);
  violations.push(...lintShippedSkillGraph(corpus.skills, corpus.commands).violations);
  return { ok: violations.length === 0, violations };
}
