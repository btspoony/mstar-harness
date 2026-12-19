/**
 * rule-duplication.ts — Guard 10: cross-file duplicate obligation-rule fingerprints.
 *
 * A skill file may state an obligation rule once. A second file that repeats
 * the same wording must point at the canonical copy (`→ \`<skill>\` § <Section>`)
 * instead of re-vendoring it, because a copy is what drifts (a bilingual
 * variant, a stale tail) once nobody owns the original sentence.
 *
 * A pointer is exempt only when the line *is* the pointer: the callout is
 * removed before fingerprinting, so wording retained around it still registers
 * as a rule site and appending a token can never silence a duplicate. Only a
 * line left with no wording of its own ends a run as a pointer.
 *
 * The fingerprint matches a candidate outside fenced code blocks (` ``` ` / `~~~`)
 * when either holds:
 * - a tight block of >=3 consecutive lines carries a rule signal; or
 * - a single line carries a rule signal and has >=8 words or >=14 CJK ideographs.
 *
 * Rule signal = a case-insensitive English obligation token (`never`, `must`,
 * `must not`, `forbidden`, `prohibited`, `do not`, excluding hyphenated labels
 * like `must-fix`), uppercase-only `HARD`, a Chinese obligation token
 * (`禁止`/`不得`/`必须`/`严禁`/`绝不`/`切勿`/`不可`), or a line made only of
 * upper-case words.
 *
 * Normalization strips what Markdown may vary without changing the rule —
 * blockquote markers, list markers, inline-code backticks — and collapses
 * whitespace. Fingerprints fold ASCII case (`.toLowerCase()`), so `NEVER ...`
 * and `never ...` map to the same group, while `hasRuleSignal` inspects the
 * un-folded line so `HARD` and all-upper-case lines stay case-sensitive.
 *
 * `scripts/rule-duplication.allowlist.json` records accepted exceptions, one
 * `{ file, normalizedHash, reason }` entry each. A reason must name the owner
 * of the rule: another `skills/` path, or the covered file itself together
 * with the word `owner`. A reason that only repeats the covered file parks a
 * duplicate instead of recording an exception, so it fails that entry; so
 * does an entry whose `file` + `normalizedHash` matches no scanned site.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const RULE_DUPLICATION_ALLOWLIST = "scripts/rule-duplication.allowlist.json";

const BLOCK_MIN_LINES = 3;
const LINE_MIN_WORDS = 8;
const LINE_MIN_CJK = 14;
const EN_OBLIGATION_TOKEN = /\b(?:never|must(?:\s+not)?(?!-)|forbidden|prohibited|do\s+not)\b/i;
const HARD_TOKEN = /\bHARD\b/;
const ZH_OBLIGATION_TOKEN = /(?:禁止|不得|必须|严禁|绝不|切勿|不可)/;
const CJK_IDEOGRAPH = /[\u4E00-\u9FFF]/g;
const POINTER_CALLOUT = /→\s*\S+\s*§\s*\S+/;
const UPPER_WORD = /^[\p{Lu}][\p{Lu}\d'’.-]*$/u;

export type RuleHit = { file: string; line: number };

export type RuleDuplicateGroup = {
  /** Normalized rule text shared by every hit. */
  normalized: string;
  /** Sites that still duplicate: the group fails on these. */
  hits: RuleHit[];
  /** Sites accepted by the allowlist; reported, never failing. */
  exempt: RuleHit[];
};

export type RuleDuplicationResult = {
  filesChecked: number;
  /** Groups that still duplicate after allowlist exemptions. */
  duplicates: RuleDuplicateGroup[];
  /** Groups every remaining site of which was allowlisted. */
  exemptGroups: RuleDuplicateGroup[];
  /** Malformed allowlist entries; each one is a failure row. */
  allowlistFailures: string[];
};

export type RuleDuplicationAllowlistEntry = {
  file: string;
  normalizedHash: string;
  reason: string;
};

export type RuleCandidate = { normalized: string; line: number };

/**
 * Strip blockquote and list markers plus inline-code backticks, collapse
 * whitespace, and keep the case of the rule text.
 */
export function normalizeRuleLine(line: string): string {
  return line
    .replace(/^\s*(?:>\s*)+/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Rule signal: EN/ZH obligation token, uppercase `HARD`, or an all-upper-case line. */
export function hasRuleSignal(line: string): boolean {
  if (EN_OBLIGATION_TOKEN.test(line) || HARD_TOKEN.test(line) || ZH_OBLIGATION_TOKEN.test(line)) {
    return true;
  }
  const words = line.split(" ").filter((word) => /\p{L}/u.test(word));
  return words.length >= 2 && words.every((word) => UPPER_WORD.test(word));
}

function isSubstantiveRuleLine(content: string): boolean {
  if (content.split(" ").length >= LINE_MIN_WORDS) return true;
  return (content.match(CJK_IDEOGRAPH)?.length ?? 0) >= LINE_MIN_CJK;
}

/**
 * The rule wording of a normalized line, excluding any pointer callout and
 * whatever follows it. Empty means the line is a pointer, not a rule site; a
 * line that leads with a callout but states a rule after it keeps that rule.
 */
function ruleContent(normalized: string): string {
  const at = normalized.search(POINTER_CALLOUT);
  if (at < 0) return normalized;
  const head = normalized.slice(0, at).trim();
  const tail = normalized.slice(at).replace(POINTER_CALLOUT, "").trim();
  return head === "" && hasRuleSignal(tail) ? tail : head;
}

/** Stable case-folded allowlist key for one normalized rule text. */
export function ruleFingerprintHash(normalized: string): string {
  return createHash("sha256").update(normalized.toLowerCase()).digest("hex").slice(0, 12);
}

/**
 * Candidate fingerprints in one file: every tight run of >=3 lines that
 * carries a rule signal, plus every single rule line with >=8 words or >=14 CJK
 * ideographs. Fenced code blocks (` ``` ` / `~~~`), pointer lines, and blank
 * lines end a run and are never rule sites themselves.
 */
export function collectRuleCandidates(text: string): RuleCandidate[] {
  const candidates: RuleCandidate[] = [];
  let run: Array<{ content: string; line: number }> = [];
  let fence: { char: string; len: number; quote: string } | null = null;
  const quoteOf = (value: string): string => (value.match(/^\s*((?:>\s*)+)/)?.[1] ?? "").trim();

  const flush = (): void => {
    if (run.length >= BLOCK_MIN_LINES && run.some((entry) => hasRuleSignal(entry.content))) {
      candidates.push({
        normalized: run.map((entry) => entry.content).join(" ").toLowerCase(),
        line: run[0].line,
      });
    }
    run = [];
  };

  // see packages/engine/src/domains/lint/markdown-wrap.ts — strip leading BOM so line 1 fingerprints consistently.
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((raw, index) => {
    const delimiter = raw.match(/^\s*((?:>\s*)*)(`{3,}|~{3,})(.*)$/);
    const quote = quoteOf(raw);
    if (fence !== null) {
      const sameContainer = fence.quote === "" || quote === fence.quote;
      const quoteLine = /^\s*>/.test(raw) && fence.quote === "";
      const closes =
        sameContainer &&
        !quoteLine &&
        delimiter !== null &&
        delimiter[2][0] === fence.char &&
        delimiter[2].length >= fence.len &&
        delimiter[3].trim() === "";
      if (closes) {
        fence = null;
        return;
      }
      if (sameContainer) return;
      fence = null;
    }
    if (delimiter !== null && !(delimiter[2][0] === "`" && delimiter[3].includes("`"))) {
      flush();
      fence = { char: delimiter[2][0], len: delimiter[2].length, quote };
      return;
    }
    const content = ruleContent(normalizeRuleLine(raw));
    if (content === "") {
      flush();
      return;
    }
    const line = index + 1;
    run.push({ content, line });
    if (hasRuleSignal(content) && isSubstantiveRuleLine(content)) {
      candidates.push({ normalized: content.toLowerCase(), line });
    }
  });
  flush();
  return candidates;
}

/** A `skills/...` path inside a reason: the owner an exception names. */
const SKILL_PATH = /skills\/[\w./-]+/g;

/**
 * Whether a reason identifies the owning rule site: a `skills/` path other
 * than the covered file, or the covered file together with the word `owner`.
 * A reason that only repeats the covered file parks a duplicate instead of
 * recording an accepted exception, so it fails.
 */
function namesOwner(file: string, reason: string): boolean {
  const paths = (reason.match(SKILL_PATH) ?? []).map((path) => path.replace(/[.,;:]+$/, ""));
  if (paths.some((path) => path !== file)) return true;
  return paths.includes(file) && /\bowner\b/i.test(reason);
}

/**
 * Read the allowlist. A malformed shape throws (the file is SSOT, so an
 * unreadable one must not silently exempt nothing); an entry whose reason
 * names no owner is reported per entry.
 */
export function readRuleDuplicationAllowlist(root: string): {
  entries: RuleDuplicationAllowlistEntry[];
  failures: string[];
} {
  const raw: unknown = JSON.parse(readFileSync(join(root, RULE_DUPLICATION_ALLOWLIST), "utf8"));
  if (!Array.isArray(raw)) {
    throw new Error(`${RULE_DUPLICATION_ALLOWLIST} must be an array of { file, normalizedHash, reason } entries`);
  }
  const entries: RuleDuplicationAllowlistEntry[] = [];
  const failures: string[] = [];
  for (const item of raw) {
    const { file, normalizedHash, reason } = (item ?? {}) as Record<string, unknown>;
    if (typeof file !== "string" || !file.startsWith("skills/")) {
      throw new Error(`${RULE_DUPLICATION_ALLOWLIST}: every entry needs a repo-relative "skills/..." file`);
    }
    if (typeof normalizedHash !== "string" || normalizedHash === "") {
      throw new Error(`${RULE_DUPLICATION_ALLOWLIST}: "${file}" needs a normalizedHash`);
    }
    if (typeof reason !== "string" || !namesOwner(file, reason)) {
      failures.push(
        `${RULE_DUPLICATION_ALLOWLIST}: "${file}" (${normalizedHash}) needs a reason naming the owner - another skills/ path, or this file plus the word "owner"; the allowlist records accepted exceptions, never parked duplicates`,
      );
      continue;
    }
    entries.push({ file, normalizedHash, reason });
  }
  return { entries, failures };
}

/**
 * Compare the rule fingerprints of `files` (repo-relative, read under `root`)
 * and report every group duplicated across at least two files.
 */
export function checkRuleDuplication(root: string, files: string[]): RuleDuplicationResult {
  const { entries, failures: allowlistFailures } = readRuleDuplicationAllowlist(root);
  const allowed = new Set(entries.map((entry) => `${entry.file}\u0000${entry.normalizedHash}`));

  const sites = new Map<string, RuleHit[]>();
  for (const file of files) {
    for (const candidate of collectRuleCandidates(readFileSync(join(root, file), "utf8"))) {
      const hits = sites.get(candidate.normalized);
      if (hits) hits.push({ file, line: candidate.line });
      else sites.set(candidate.normalized, [{ file, line: candidate.line }]);
    }
  }

  // One pass: each group's fingerprint is hashed once and feeds both the
  // stale-entry check and the exemption grouping.
  const liveSites = new Set<string>();
  const duplicates: RuleDuplicateGroup[] = [];
  const exemptGroups: RuleDuplicateGroup[] = [];
  for (const [normalized, allHits] of sites) {
    const hash = ruleFingerprintHash(normalized);
    for (const hit of allHits) liveSites.add(`${hit.file}\u0000${hash}`);
    if (new Set(allHits.map((hit) => hit.file)).size < 2) continue;
    const exempt = allHits.filter((hit) => allowed.has(`${hit.file}\u0000${hash}`));
    const hits = allHits.filter((hit) => !allowed.has(`${hit.file}\u0000${hash}`));
    // One entry silences its whole group: exempting one site drops the group
    // below two active files, so it leaves `duplicates` entirely and the
    // remaining copies appear only in the exemptGroups advisory row.
    if (new Set(hits.map((hit) => hit.file)).size < 2) {
      if (exempt.length > 0) exemptGroups.push({ normalized, hits, exempt });
      continue;
    }
    duplicates.push({ normalized, hits, exempt });
  }

  // An entry that no longer matches a scanned site hides a deletion or a
  // wording change: name it, matching Guard 9's manifest-stale direction.
  for (const entry of entries) {
    if (liveSites.has(`${entry.file}\u0000${entry.normalizedHash}`)) continue;
    allowlistFailures.push(
      `${RULE_DUPLICATION_ALLOWLIST}: "${entry.file}" (${entry.normalizedHash}) matches no scanned rule site - drop the entry`,
    );
  }

  duplicates.sort((a, b) => (a.normalized < b.normalized ? -1 : a.normalized > b.normalized ? 1 : 0));
  exemptGroups.sort((a, b) => (a.normalized < b.normalized ? -1 : a.normalized > b.normalized ? 1 : 0));
  return { filesChecked: files.length, duplicates, exemptGroups, allowlistFailures };
}
