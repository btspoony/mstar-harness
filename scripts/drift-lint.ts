#!/usr/bin/env bun
/**
 * drift-lint.ts — roadmap §8.7 item 4 (guards risk R1): pointer callouts in
 * skills/ must reference real engine exports, real CLI subcommands, and a
 * declared CLI bin name, and engine spec-citation comments must resolve to
 * real skill files.
 *
 * Guards added by the mechanical-verification pass:
 * 1. docs audit enum — `/amazing-audit` category tokens in
 * skills/mstar-use-cli/references/checks-and-lints.md (the `<category>`
 * keyword-table row) and README.md / README_CN.md (the category-focus
 * list) must be real AUDIT_CATEGORIES members; the checks-and-lints row
 * must enumerate the full nine (fabrications like `deps` and omissions
 * like a missing `bug` / `direction` both fail). Guard 1 forward also
 * scans skills/mstar-use-cli/** markdown for declared-bin prefixes and
 * real CLI paths (Engine-check callout bodies elsewhere are unchanged).
 * 2. README bilingual pairing — README.md and README_CN.md must change
 * together over the committed range merge-base(origin/main, HEAD)..HEAD
 * (AGENTS.md bilingual rule); skipped silently when git has no range
 * (local non-commit runs), but a missing range under GITHUB_ACTIONS
 * fails loudly — the drift-lint CI job checks out with fetch-depth: 0
 * so origin/main exists and PR runs are the enforcement surface.
 * 3. skills corpus — no ephemeral citations anywhere in the skills/
 * markdown tree (engine findEphemeralCitations over the full corpus),
 * turning the manual corpus smoke into a permanent CI guard.
 * 4. roles/load-order corpus ( * every `mstar-*` SKILL.md under `skills` must declare
 * `mstar-harness-core` in a Load Order / First action section (engine
 * `lintLoadOrder`) and the mstar-roles mapping / parameter tables must
 * resolve against the on-disk `references/<role>.md` layout
 * (engine `validateRoleMapping` on `skills/mstar-roles`).
 * 5. skills corpus — five-question runtime smoke (audit finding 5;
 * classifier wiring per the shared lint-classifier):
 * every shipped `mstar-*` SKILL.md under `skills` selected as `runtime` by the
 * shared Engine classifier (`classifySkillLint`; the
 * `mstar-harness-core` hub and the standard-bearing
 * `mstar-skill-authoring` are not runtime corpus) must pass engine
 * `lintFiveQuestion` in its classified runtime mode, so the corpus
 * cannot drift out of five-question alignment without failing CI.
 * Guard numbers are per-plan locked, not positional.
 * 6. skills corpus — Engine-check callout dedup: the same normalized
 * `ENGINE_CHECK_MARKER` (`**Engine check:**`) callout body must not appear
 * in more than one file (bilingual variant `或 import` → `or import`
 * counts as identical), so a re-vendored canonical callout fails CI
 * before it drifts.
 * 7. repo text face — dated plan/iteration ids and dated harness deep
 * paths on the tracked text face fail (engine findProvenanceCitations
 * over the repo tree, intersected with `git ls-files -z` so untracked local
 * files never fail the guard): `.md` files are scanned full text, `.ts`
 * files at comment lines only (leading comment lines plus trailing `//`
 * comments; `://` URL sequences are not comment fragments);
 * `.changes/archive` and the assembled `CHANGELOG`
 * release surfaces are exempt (historical release record, not new
 * prose). One failure row per citation, named `file:line`, turning the
 * repo AGENTS.md provenance rule (no local plan/iteration ids or harness
 * deep paths in tracked text; synthetic forms only) into a CI guard.
 * Face note: `.mstar|agents/sdd/…` deeplinks stay attributed to the
 * ephemeral check (item 3, skills corpus) by the finder contract, so
 * that subclass is policed there, not on the repo face.
 * 8. tracked Markdown links and anchors resolve within the checkout using
 * the canonical tracked-file set; each real diagnostic is reported as a
 * drift row.
 * 9. skills corpus — per-file size ceilings: every shipped skill Markdown
 * file is compared against `scripts/skill-budgets.manifest.json` (ceiling =
 * the size at introduction, rounded up to a multiple of 10, floor 20). A
 * file over its ceiling fails, and so does manifest drift in either
 * direction (`manifest-stale` for a ceiling whose file is gone,
 * `budget-missing` for a shipped file with no ceiling).
 * 10. skills corpus — duplicate HARD rules: the same rule wording may live in
 * one file only; a second file points at it (arrow -> backticked skill ->
 * section marker) instead of re-vendoring it. A group that still duplicates
 * fails the run; genuine exceptions live in
 * `scripts/rule-duplication.allowlist.json` with a reason naming the rule
 * owner — another `skills/` path, or the covered file plus the word `owner` —
 * and allowlisted groups are reported without failing.
 * 15. skills corpus — reference entry points (`checkReferenceCorpus`):
 * every `skills/<skill>/references/**` file is referenced from that same
 * skill, every `## References` row carrying a reference path states a
 * trigger, and a cross-skill citation writes the owner in the path
 * (`<owner>/references/<file>.md`) — tested by path, never by whether the
 * owner name appears elsewhere on the line. References resolve by longest
 * existing suffix over the on-disk reference set, so nested children
 * (`references/reviewer/report-template.md`) and colliding basenames
 * (`report-template.md` under two skills) resolve to the file a citation
 * names; an owner prefix disambiguates a collision, then the citing skill's
 * own file, and only a genuinely ambiguous basename fails.
 * 16. prompt face — retired stage names (`checkRetiredStageNames`): the
 * iteration delivery stages 4, 5 and 6 no longer exist, so a tracked line
 * under the prompt roots (`skills/`, `commands/`, `agents/`, `codex/`,
 * `docs/`, the routing-eval assets, `.changes/unreleased/`) or in
 * `AGENTS.md`, `README.md`, `README_CN.md`, `INSTALL.md` that cites a retired
 * section (`§5.x`, `§6.x`, or its word spellings `policy 5.x` /
 * `section 5.x`), or names stage 4, 5 or 6 (`Phase 4`, `phase-4-…`,
 * `phase5-…`, a stage list after `phase(s)` such as `Phase 2 → 3 → 4`),
 * fails. A stage number is the whole number, so `Phase 14` is not stage 4 and
 * `Phase 123 to 4` still reaches 4. Section citations are removed before a
 * stage list is read, so `Phase 3 §3.4` stays clean. Text faces are `.md`,
 * `.svg`, `.html`, `.json`, `.toml` (the Codex prompt sources) and, in
 * `assets/`, only a direct `*.svg`, `*.html` or `*.archify.json` child.
 * Diagram text counts:
 * the `<text>`, `<title>`, `<desc>` and `aria-label` values are read with
 * comments skipped, inline markup joined and numeric character references
 * decoded, and so are the `data-node-*` / `data-edge-*` detail attributes an
 * interactive viewer renders on demand, in either quote style. A diagram label is literal text: a
 * backtick is a character a reader sees, so a probe in a label is prose. An
 * `.html` page also has its ordinary prose judged as rendered blocks:
 * block-level elements, separate controls and embedded blocks separate runs,
 * a source line break or `<br>` inside a run renders as one space, and an
 * inline tag is dropped without adding one, so `Pha<b>se</b>
 * 4` and a `Phase` / `4` line break both read as `Phase 4`. Both passes read
 * one element list (`BLOCK_ELEMENTS`), so a diagram's embedded HTML and the
 * page prose cannot disagree about what a block is. Each run's
 * diagnostic names the line its text starts on. A `foreignObject`'s embedded
 * HTML is read the same way, so `section<br>5.1` reads as `section 5.1`.
 * The same decode runs on Markdown and on a JSON prompt's `\\uXXXX` escape,
 * and adjacent prose lines are judged as one block. One rule decides the join:
 * a line joins its predecessor only when the predecessor is a **paragraph**
 * line — not a heading, fence or table row — and it then either continues the
 * same blockquote container, carries a quote prefix equal to the previous
 * container's, or carries none under a quoted paragraph, which is a lazy
 * continuation. A new block opener always breaks: a heading, a fence, a table
 * row, or a list marker `-`/`*`/`+`/`1.`/`1)` in either spelling at any
 * indentation, never a wrapped line. So `> Phase` / `4 delivery` joins (a
 * lazy continuation), `> Phase` / `> 4 delivery` joins (one container), a
 * quoted heading `> ## Phase` does not join the paragraph below it even in the
 * same quote, and a quote opened after a plain paragraph is its own block. A
 * blank line ends the block and the quote prefix is dropped before the join; a
 * match wholly inside the earlier line is reported there only. `<code>` is
 * judged
 * like a backtick span in Markdown, and a span opens and closes on a whole
 * backtick run of equal length. A fence
 * closes only on its own character, at least as long as the opener, with
 * nothing after it, and may sit inside a blockquote. The two engine probes
 * `--phase 6` and `PHASE6_` pass only inside an inline
 * code span or a fenced block, matched at their boundaries (the `PHASE6_`
 * code family is exempt by prefix, and a code element's or fence's own
 * whitespace run inside `--phase 6` folds to one space, so the flag and its
 * value stay exempt together while `--phase6` without its space fails), and
 * their presence in prose fails. No other retired spelling is exempt, so
 * `phase-4-pr-delivery` fails in a code span as it does in prose.
 * Generated bundles and changelog history are skipped; skills whose numbered
 * steps are their own process (`mstar-audit`, `mstar-knowledge`) are exempt
 * by path. Guard-or-clear-error: a failed `git ls-files` reports the guard as
 * skipped, and an unreadable file becomes one named row.
 * 17. skills corpus — verify verdicts parity (`checkVerifyVerdictsParity`):
 * imports `VERIFICATION_VERDICTS` directly from
 * `packages/engine/src/domains/run/verification.ts` and verifies every
 * verdict token appears in the four core verification skills.
 * 18. docs parity — `orche` carrier parity (`checkOrcheCarrierParity`):
 * parses `## <Carrier>` headings from `skills/orche/references/carriers.md`
 * and verifies the `Cross-Session \`orche\` Channels` / `跨会话 \`orche\` 渠道`
 * tables in `README.md` and `README_CN.md` list exactly the declared carriers.
 * 19. code citations — proposed ADR citations (`checkProposedAdrCodeCitations`):
 * scans non-test, non-changelog source files under `packages/<pkg>/src/` and
 * `scripts/` (excluding `*.test.*`, `*.spec.*`, `*.generated.*`, `dist/`,
 * `node_modules/`, and `scripts/drift-lint.ts`) for proposed-ADR `.md` path
 * citations and fails if any cited file does not exist under `repoRoot`.
 * 20. user-facing docs — retired CLI and MCP references
 * (`checkUserFacingDocReferences`): scans `mstar ...`, `mstar-harness ...` and
 * `npx [-y] @mstar-harness/cli[@<ver>] ...` invocations in inline code and
 * shell fences against the live CLI inventory and declared bins; validates
 * `mstar_*` MCP family tools against the live tool-profile families plus
 * declared host-native tools; and rejects known retired dotted command ids
 * and flags. Dotted command ids use a bounded deny-list of verified 5-series
 * retirements; CLI and MCP names use the live inventories. Historical migration
 * docs, the `INSTALL.md` 5-series retired-command table, archived/rejected ADRs
 * and changelogs are structurally excluded.
 * 21. docs parity — dispatch matrix parity (`checkDispatchMatrixParity`):
 * imports `DISPATCH_MATRIX` and `CANONICAL_ROLE_IDS` directly from
 * `packages/engine/src/kernel/contracts.ts` and verifies the
 * `## Layer 0 identity × permission matrix` table in
 * `skills/mstar-dispatch-gates/SKILL.md` declares every non-leaf matrix
 * identity and matches its `May launch / dispatch` cell semantically (zero
 * delegation for `drt`, canonical leaf role count matching
 * `CANONICAL_ROLE_IDS.length`, and `mgr` grant/exclusion parity).
 * 22. terminology consistency (`checkTerminologyConsistency`):
 * scans active `skills/**` (`*.md`, skipping generated mirrors and symlinks)
 * plus active docs (`CONCEPTS.md`, `README.md`, `README_CN.md`, `INSTALL.md`,
 * `rules/**` `*.md`/`*.mdc`, `docs/runtime-reference.md`, `docs/specs/**`
 * `*.md`) against `RETIRED_TERMINOLOGY_RULES`. Historical records
 * (`CHANGELOG*`, `.changes/`, `docs/adr/`, historical migration docs) are
 * excluded, and `CONCEPTS.md`'s `### Retired terms` section is exempt.
 * 23. retired CLI/store instructions (`checkRetiredCliStoreInstructions`):
 * scans Markdown/MDC/TOML files under `skills/`, `rules/`, `agents/`,
 * `agy/agents/`, `codex/agents/`, `commands/`, `.agents/skills/`,
 * `packages/opencode-v2/agents/` plus `scripts/package-qoder-plugin.ts`
 * and `hooks/hooks.json`, and fails active `mstar(-harness)? status
 * validate`, `mstar(-harness)? store init`, `mstar(-harness)? plan
 * run|prepare|status|done|show|complete|bind`, `mstar(-harness)?
 * workflow|session|persist|sdd|iteration`, and active `store.db`
 * authority/write lines. Explicit retirement or negation clauses in the
 * same comma-delimited clause are exempt.
 * 24. role preset parity (`checkRolePresetParity`):
 * compares `mstar-roles/SKILL.md` preset rows and role reference
 * `Skill Preset` sections against task-selected targets in
 * `capability-declarations.json`, and `drt` request kinds against
 * `requestKinds`; global startup/hub targets are excluded from both sides.
 *
 * The forward callout citation check also validates the **binary prefix**
 * of every backticked CLI
 * citation in Engine-check callouts against the declared `bin` names read
 * from packages/cli/package.json — the manifest is SSOT, never a hardcoded
 * list — closing the blind spot where prose could cite a nonexistent
 * executable while every subcommand path still validated.
 *
 * Engine symbols are imported from the engine source subpath entries
 * (../packages/engine/src/{kernel,domains/*,application}/index.ts plus
 * ../packages/engine/src/application/issue.ts), NOT the
 * "@mstar-harness/engine" package specifier: its package export resolves to
 * the gitignored dist build, which is not available in a fresh checkout
 * until dependencies are installed and built. The engine source is loaded
 * directly.
 *
 * Usage: bun run scripts/drift-lint.ts
 * Exit 0 = no drift; exit 1 = drift found (one line per violation).
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, type Dirent } from "node:fs";
import { dirname, join, relative } from "node:path";
import { getCommandDefinitions } from "../packages/commands/src/definitions.ts";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE } from "../packages/commands/src/tool-profiles.ts";
import { checkAdrTree, summarizeAdrCheck, type AdrCheckResult } from "./adr-check.ts";
import { RETIRED_CLI_COMMAND, extractCliGrammar, type CliGrammar } from "./cli-grammar.ts";
import { commentMask } from "./ascii-literal-utils.ts";
import {
  RULE_DUPLICATION_ALLOWLIST,
  checkRuleDuplication,
  ruleFingerprintHash,
  type RuleDuplicationResult,
} from "./rule-duplication.ts";
import { ENGINE_CHECK_MARKER, blockquoteRuns } from "./skill-callout-contract.ts";
import {
  DEFAULT_MAX_LINE_CHARS,
  SKILL_BUDGETS_MANIFEST,
  checkSkillBudgets,
  readSkillBudgets,
  type SkillBudgetResult,
} from "./skill-budgets.ts";
import {
  classifySkillLint,
  findEphemeralCitations,
  findProvenanceCitations,
  lintFiveQuestion,
  lintLoadOrder,
  lintShippedTaskPacks,
  registeredPackSkills,
  stripFrontmatter,
  validateCapabilityAsset,
  validateCapabilityDeclarations,
  ROLE_CAPABILITY_DECLARATIONS,
  validateRoleMapping,
  checkMarkdownLinks,
  checkParagraphAnchoring,
} from "../packages/engine/src/domains/lint/index.ts";
import type { ParagraphAnchoringResult } from "../packages/engine/src/domains/lint/index.ts";
import { AUDIT_CATEGORIES } from "../packages/engine/src/domains/review-qc/index.ts";
import { VERIFICATION_CADENCES, VERIFICATION_VERDICTS } from "../packages/engine/src/domains/run/verification.ts";
import { CANONICAL_ROLE_IDS, DISPATCH_MATRIX } from "../packages/engine/src/kernel/contracts.ts";

/** see packages/engine/src/domains/lint/markdown-links.ts `checkMarkdownLinks` — this
 * repository's own generated mirrors and assembled changelogs are not
 * canonical Markdown, so Guard 8 skips them; the engine excludes nothing. */
const EXCLUDED_PREFIXES = [
  "packages/omp/skills/", "packages/omp/commands/", "packages/omp/agents/", "packages/omp/assets/",
  "packages/omp/harness-skills/", "packages/omp/harness-commands/", "packages/omp/harness-agents/",
  "packages/dsh/harness-skills/", "packages/dsh/harness-commands/", "packages/dsh/harness-agents/",
  "packages/opencode-v2/harness-skills/", "packages/opencode-v2/harness-commands/", "packages/opencode-v2/harness-agents/",
];
function excludedMarkdown(path: string): boolean {
  return EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    path === "CHANGELOG.md" || path === "CHANGELOG_CN.md" || /^packages\/[^/]+\/CHANGELOG\.md$/i.test(path);
}
export const AUDIT_CATEGORY_DOC = "skills/mstar-use-cli/references/checks-and-lints.md";
export const USE_CLI_SKILL_DIR = "skills/mstar-use-cli";
/* The callout marker and the contract pointer live in
 * `scripts/skill-callout-contract.ts` (dependency-free, so the standalone
 * smoke job can import them without the engine installed) and are re-exported
 * here for the guard tests. */
export {
  ENGINE_CHECK_CONTRACT_POINTER,
  ENGINE_CHECK_MARKER,
} from "./skill-callout-contract.ts";
const root = process.cwd();
const failures: string[] = [];
let calloutsChecked = 0;
let cliCitationsChecked = 0;

function fail(message: string): void {
  failures.push(message);
}

/** Recursively collect files under `dir` matching `ext`. */
function collectFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  const entries = readdirSync(join(root, dir), { withFileTypes: true });
  for (const entry of entries) {
    const full = join(root, dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(join(dir, entry.name), ext));
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      // A symlink is not a shipped skill file: skipping non-regular entries
      // keeps tree-external content out of every guard reading this corpus.
      out.push(full);
    }
  }
  return out;
}

function exists(rel: string): boolean {
  try {
    return statSync(join(root, rel)).isFile();
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Guard 2 helpers: README bilingual pairing (AGENTS.md) */
/* ------------------------------------------------------------------ */

/** merge-base(origin/main, HEAD), or null when git cannot produce one. */
function mergeBaseOrNull(): string | null {
  try {
    const base = execFileSync("git", ["merge-base", "origin/main", "HEAD"], { encoding: "utf8" }).trim();
    return base || null;
  } catch {
    return null;
  }
}

/**
 * Changed files over the committed range merge-base(origin/main, HEAD)..HEAD
 * (the push range in CI), or null when git cannot produce a range (no repo,
 * no origin/main, empty diff). A null result skips the pairing guard — it
 * must not block non-commit scenarios such as a plain local run while
 * editing.
 */
function changedFilesSinceMergeBase(): string[] | null {
  const base = mergeBaseOrNull();
  if (!base) return null;
  try {
    const out = execFileSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8" });
    return out.split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * One side of a gate file: absent (the loader throws) reads as an empty
 * collection, a legitimate state that lets adding or deleting a gate file be
 * a pure diff; present but unparseable is a failure row naming the path and
 * the side, because an empty collection there would silently narrow the gate
 * and hide a widening.
 */
export function readGateSide(
  file: string,
  side: string,
  load: () => string,
): { value: unknown; failure: string | null } {
  let text: string;
  try {
    text = load();
  } catch {
    return { value: null, failure: null };
  }
  try {
    return { value: JSON.parse(text), failure: null };
  } catch (error) {
    return {
      value: null,
      failure: `Guard 14 gate-surface self-approval: ${file} (${side}) is present but unparseable as JSON (${
        (error as Error).message
      }) — a corrupt gate file must not read as an empty exemption list (AGENTS.md gate-surface rule)`,
    };
  }
}

/**
 * Gate-surface snapshots for Guard 14: the merge-base JSON of every allowlist
 * and of the skill-budget manifest versus the working-tree JSON, plus the
 * change set (merge-base..worktree, untracked included). `null` when git has
 * no range, the same skip Guard 2 takes.
 */
function gateSurfaceSnapshots(): Omit<GateSurfaceInput, "ci"> | null {
  const base = mergeBaseOrNull();
  if (!base) return null;
  const failures: string[] = [];
  const read = (path: string, at: "base" | "head"): unknown => {
    const side = at === "base" ? `merge-base ${base.slice(0, 8)}` : "worktree";
    const { value, failure } = readGateSide(path, side, () =>
      at === "base"
        ? execFileSync("git", ["show", `${base}:${path}`], { encoding: "utf8" })
        : readFileSync(join(root, path), "utf8"),
    );
    if (failure) failures.push(failure);
    return value;
  };
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const manifestEntries = (entries: unknown[]): ManifestEntry[] =>
    entries
      .filter(
        (entry): entry is Record<string, unknown> =>
          !!entry &&
          typeof entry === "object" &&
          typeof (entry as Record<string, unknown>).file === "string" &&
          typeof (entry as Record<string, unknown>).maxLines === "number",
      )
      .map((entry) => {
        const out: ManifestEntry = {
          file: entry.file as string,
          maxLines: entry.maxLines as number,
        };
        if (typeof entry.maxChars === "number") out.maxChars = entry.maxChars;
        if (typeof entry.maxLineChars === "number") out.maxLineChars = entry.maxLineChars;
        return out;
      });
  try {
    let baseNames: string[] = [];
    try {
      baseNames = execFileSync("git", ["ls-tree", "-r", "--name-only", base, "scripts/"], { encoding: "utf8" })
        .split("\n")
        .map((l) => l.trim())
        .filter((name) => name.endsWith(".allowlist.json"));
    } catch {
      baseNames = [];
    }
    const headNames = readdirSync(join(root, "scripts")).filter((name) => name.endsWith(".allowlist.json"));
    const allowlistPaths = [...new Set([...baseNames, ...headNames.map((name) => `scripts/${name}`)])].sort();

    const changedFiles = execFileSync("git", ["diff", "--name-status", base], { encoding: "utf8" })
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .flatMap((line) => line.split("\t").slice(1));
    const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], { encoding: "utf8" })
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    const manifestBase = manifestEntries(list(read(SKILL_BUDGETS_MANIFEST, "base")));
    const manifestHead = manifestEntries(list(read(SKILL_BUDGETS_MANIFEST, "head")));
    const allChangedFiles = [...new Set([...changedFiles, ...untracked])];

    // see scripts/skill-budgets.ts — derive bootstrap state from base code so removing legacy entries never re-opens it.
    let maxLineCharsEnforcedInBase = true;
    try {
      const baseBudgetsSource = execFileSync("git", ["show", `${base}:scripts/skill-budgets.ts`], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (!baseBudgetsSource.includes("DEFAULT_MAX_LINE_CHARS")) {
        maxLineCharsEnforcedInBase = false;
      }
    } catch {
      maxLineCharsEnforcedInBase = true;
    }

    const bootstrapMaxLineCharsBounds = new Map<string, number>();
    if (!maxLineCharsEnforcedInBase) {
      const changedSet = new Set(allChangedFiles);
      for (const entry of manifestHead) {
        if (entry.maxLineChars === undefined || changedSet.has(entry.file)) continue;
        try {
          const text = readFileSync(join(root, entry.file), "utf8");
          const lines = text.split(/\r\n|\r|\n/);
          if (lines[lines.length - 1] === "") lines.pop();
          let longest = 0;
          for (const line of lines) {
            const len = [...line].length;
            if (len > longest) longest = len;
          }
          if (longest > DEFAULT_MAX_LINE_CHARS) {
            bootstrapMaxLineCharsBounds.set(entry.file, Math.ceil(longest / 50) * 50);
          }
        } catch {
          continue;
        }
      }
    }

    const snapshots = {
      manifest: {
        base: manifestBase,
        head: manifestHead,
      },
      allowlists: allowlistPaths.map((file) => ({
        file,
        base: list(read(file, "base")),
        head: list(read(file, "head")),
      })),
      changedFiles: allChangedFiles,
      hasRange: true,
      maxLineCharsEnforcedInBase,
      bootstrapMaxLineCharsBounds,
    };
    return { ...snapshots, failures };
  } catch {
    return null;
  }
}

/**
 * Per-file diff sizes (added/deleted line counts) over the same
 * merge-base(origin/main, HEAD)..HEAD range, or null when git cannot
 * produce the range. Drives the bilingual content-parity check (S-f):
 * README.md and README_CN.md must mirror not only presence but the size of
 * the change set (`--numstat`; binary entries report "-" and count as 0).
 */
function changedFileStatsSinceMergeBase(): Array<{ file: string; added: number; deleted: number }> | null {
  const base = mergeBaseOrNull();
  if (!base) return null;
  try {
    const out = execFileSync("git", ["diff", "--numstat", base, "HEAD"], { encoding: "utf8" });
    return out
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [added, deleted, file] = line.split("\t");
        return {
          file,
          added: added === "-" ? 0 : Number(added) || 0,
          deleted: deleted === "-" ? 0 : Number(deleted) || 0,
        };
      });
  } catch {
    return null;
  }
}

/**
 * Pure pairing check — AGENTS.md ("README = developer consumer docs"):
 * README.md and README_CN.md must change together. Both changed or both
 * unchanged passes; exactly one changed fails. Returns failure lines
 * ([] = pass) so callers can test it with plain file-name lists.
 * Exported as a test seam — the script's own main block uses it for guard 2.
 */
export function checkBilingualPairing(changedFiles: string[]): string[] {
  const changed = new Set(changedFiles);
  const enChanged = changed.has("README.md");
  const cnChanged = changed.has("README_CN.md");
  if (enChanged === cnChanged) return [];
  const updated = enChanged ? "README.md" : "README_CN.md";
  const missing = enChanged ? "README_CN.md" : "README.md";
  return [
    `${updated} changed but ${missing} did not — update the paired README in the same change set (AGENTS.md bilingual rule)`,
  ];
}

/**
 * Bilingual content-parity check (S-f): when both READMEs changed, the
 * change sets must mirror each other — same added/deleted line counts
 * (per-file `--numstat` over the push range). Presence-only pairing passed
 * a change touching both files while updating only one semantically; a
 * mismatched change-set size fails loudly with the observed numbers.
 */
export function checkBilingualContentParity(
  stats: Array<{ file: string; added: number; deleted: number }>,
): string[] {
  const en = stats.find((s) => s.file === "README.md");
  const cn = stats.find((s) => s.file === "README_CN.md");
  if (!en || !cn) return [];
  if (en.added === cn.added && en.deleted === cn.deleted) return [];
  return [
    `README.md/README_CN.md changed-set size mismatch — README.md +${en.added}/-${en.deleted} vs README_CN.md +${cn.added}/-${cn.deleted}; mirror the same change set in both files (AGENTS.md bilingual rule)`,
  ];
}

export type ManifestEntry = {
  file: string;
  maxLines: number;
  maxChars?: number;
  maxLineChars?: number;
};

export type GateSurfaceInput = {
  manifest?: { base: ManifestEntry[]; head: ManifestEntry[] };
  allowlists: Array<{ file: string; base: unknown[]; head: unknown[] }>;
  changedFiles: string[];
  hasRange: boolean;
  ci: boolean;
  /** Gate files present but unreadable or unparseable. Carried as failures
   * instead of an empty collection, which would hide a widening. */
  failures?: string[];
  // see scripts/skill-budgets.ts — true (default) once base defines DEFAULT_MAX_LINE_CHARS; false only for the one-time bootstrap.
  maxLineCharsEnforcedInBase?: boolean;
  // see scripts/skill-budgets.ts — per-file Math.ceil(longestLine / 50) * 50 caps enforced during the one-time bootstrap.
  bootstrapMaxLineCharsBounds?: ReadonlyMap<string, number>;
};

/** The signature string of an allowlist entry, or null (non-string / absent). */
function allowlistSignature(entry: unknown): string | null {
  if (!entry || typeof entry !== "object" || !("signature" in entry)) return null;
  const { signature } = entry;
  return typeof signature === "string" ? signature : null;
}

/** A named string field of an allowlist entry, or null when absent/empty. */
function allowlistStringField(entry: unknown, field: string): string | null {
  if (!entry || typeof entry !== "object" || !(field in entry)) return null;
  const value = (entry as Record<string, unknown>)[field];
  return typeof value === "string" && value !== "" ? value : null;
}

/** `<kind>:<path>:<hash>` → `<path>`, or null when no path segment resolves. */
function signatureTargetPath(signature: string): string | null {
  const first = signature.indexOf(":");
  const last = signature.lastIndexOf(":");
  if (first < 0 || last <= first) return null;
  const path = signature.slice(first + 1, last);
  return path.includes("/") ? path : null;
}

/**
 * Identity of one allowlist entry: the multiset key, the artifact the entry
 * exempts, and how many findings it tolerates.
 *
 * Two entry shapes exist in this repo, so neither alone can be the contract:
 * `lint-refusal-quality.allowlist.json` keys on `signature`
 * (`<kind>:<path>:<hash>`, path between the first and last colon), while
 * `rule-duplication.allowlist.json` keys on `file` + `normalizedHash` and has
 * no signature at all. `signature` wins, `file` is the fallback, and an entry
 * naming neither has no target and fails closed on a widening.
 *
 * Tolerance is the entry's `expectedCount` (lint-refusal-quality.ts treats it
 * as the number of tolerated findings), so raising it widens the exemption.
 */
function allowlistEntryIdentity(entry: unknown): { key: string; target: string | null; tolerance: number } {
  const expected = entry && typeof entry === "object" ? (entry as Record<string, unknown>).expectedCount : undefined;
  const tolerance = typeof expected === "number" && Number.isSafeInteger(expected) && expected > 0 ? expected : 1;
  const signature = allowlistSignature(entry);
  if (signature !== null) return { key: signature, target: signatureTargetPath(signature), tolerance };
  const file = allowlistStringField(entry, "file");
  if (file !== null) {
    const hash = allowlistStringField(entry, "normalizedHash");
    return { key: hash === null ? file : `${file}#${hash}`, target: file, tolerance };
  }
  return { key: JSON.stringify(entry), target: null, tolerance };
}

/**
 * Pure gate-surface check — a change to an allowlist or the skill-budget
 * manifest is part of the change it exempts (AGENTS.md gate-surface rule).
 * Compares JSON semantics, not line counts: formatting and compression cannot
 * move the verdict. Per entry, an added manifest key or a raised ceiling, an
 * added allowlist entry, and a raised `expectedCount` on an existing entry
 * (which widens the number of tolerated findings), are widenings; each widened
 * entry must name the artifact it exempts and that artifact must be in the
 * same change set. Removal, lowered ceilings and lowered counts stand alone.
 * `hasRange: false` skips locally and fails under CI, mirroring Guard 2.
 */
export function checkGateSurfaceChange(input: GateSurfaceInput): string[] {
  if (!input.hasRange) {
    return input.ci
      ? [
          "Guard 14 gate-surface self-approval: no git range in CI (merge-base failed or origin/main missing) — the drift-lint job must checkout with fetch-depth: 0 so the gate-surface check can run",
        ]
      : [];
  }
  const failures: string[] = [...(input.failures ?? [])];
  const changed = new Set(input.changedFiles);
  const requirePayment = (gateFile: string, detail: string, target: string) => {
    if (changed.has(target)) return;
    failures.push(
      `Guard 14 gate-surface self-approval: ${gateFile} (${detail}) widens a lint exemption but ${target} is not in the same change set — widen a gate only in the same change as the artifact it exempts, because a widened gate is not a fix (AGENTS.md gate-surface rule)`,
    );
  };

  if (input.manifest) {
    const base = new Map(input.manifest.base.map((e) => [e.file, e]));
    const maxLineCharsEnforcedInBase = input.maxLineCharsEnforcedInBase ?? true;
    for (const entry of input.manifest.head) {
      const before = base.get(entry.file);
      if (before === undefined) {
        requirePayment("scripts/skill-budgets.manifest.json", `added entry maxLines=${entry.maxLines}`, entry.file);
        continue;
      }
      if (entry.maxLines > before.maxLines) {
        requirePayment(
          "scripts/skill-budgets.manifest.json",
          `raised ceiling ${before.maxLines}→${entry.maxLines}`,
          entry.file,
        );
      }
      if (before.maxChars !== undefined) {
        if (entry.maxChars === undefined) {
          requirePayment(
            "scripts/skill-budgets.manifest.json",
            `removed maxChars (was ${before.maxChars})`,
            entry.file,
          );
        } else if (entry.maxChars > before.maxChars) {
          requirePayment(
            "scripts/skill-budgets.manifest.json",
            `raised maxChars ${before.maxChars}→${entry.maxChars}`,
            entry.file,
          );
        }
      }
      if (entry.maxLineChars !== undefined) {
        if (before.maxLineChars === undefined) {
          if (maxLineCharsEnforcedInBase) {
            requirePayment(
              "scripts/skill-budgets.manifest.json",
              `added maxLineChars=${entry.maxLineChars}`,
              entry.file,
            );
          } else {
            const bound = input.bootstrapMaxLineCharsBounds?.get(entry.file);
            if (bound === undefined || entry.maxLineChars > bound) {
              const reason =
                bound === undefined
                  ? `added bootstrap maxLineChars=${entry.maxLineChars} (file has no legacy line > ${DEFAULT_MAX_LINE_CHARS} chars)`
                  : `added bootstrap maxLineChars=${entry.maxLineChars} exceeding legacy bound ${bound}`;
              requirePayment("scripts/skill-budgets.manifest.json", reason, entry.file);
            }
          }
        } else if (entry.maxLineChars > before.maxLineChars) {
          requirePayment(
            "scripts/skill-budgets.manifest.json",
            `raised maxLineChars ${before.maxLineChars}→${entry.maxLineChars}`,
            entry.file,
          );
        }
      }
    }
  }

  for (const { file, base, head } of input.allowlists) {
    type Totals = { entries: number; tolerance: number; target: string | null };
    const tally = (entries: unknown[]) => {
      const counts = new Map<string, Totals>();
      for (const entry of entries) {
        const { key, target, tolerance } = allowlistEntryIdentity(entry);
        const before = counts.get(key);
        counts.set(key, {
          entries: (before?.entries ?? 0) + 1,
          tolerance: (before?.tolerance ?? 0) + tolerance,
          target: before?.target ?? target,
        });
      }
      return counts;
    };
    const before = tally(base);
    for (const [key, current] of tally(head)) {
      const prev = before.get(key);
      const added = current.entries - (prev?.entries ?? 0);
      const widened = added > 0 || current.tolerance > (prev?.tolerance ?? 0);
      if (!widened) continue;
      const target = prev?.target ?? current.target;
      if (target === null) {
        failures.push(
          `Guard 14 gate-surface self-approval: ${file} widens a lint exemption with an entry that names no exempted artifact — expected a \`signature\` of the form <kind>:<path>:<hash> or a \`file\` field (${key}) — a widened entry must name the artifact it exempts, so the check fails closed (AGENTS.md gate-surface rule)`,
        );
        continue;
      }
      const detail = added > 0 ? `added entry ${key}` : `raised expectedCount ${prev?.tolerance ?? 0}→${current.tolerance}`;
      requirePayment(file, detail, target);
    }
  }

  return failures;
}

export function isGitHubActions(): boolean {
  return process.env.GITHUB_ACTIONS === "true";
}

export type BilingualGuardResult =
  | { status: "checked"; failures: string[] }
  | { status: "skipped"; reason: string }
  | { status: "failed"; failures: string[] };

/**
 * Guard 2 decision given the git range result and CI context:
 * - `changedFiles === null` — git could not resolve the range (no repo /
 * no origin/main). Locally this is a legitimate non-commit run and skips
 * silently; under GITHUB_ACTIONS it is a wiring failure (the drift-lint
 * job must checkout with fetch-depth: 0 so origin/main exists) and fails
 * loudly instead of silently skipping.
 * - `changedFiles === []` — range resolved but empty (direct-to-main push
 * where origin/main == HEAD). Uncovered by design; PR runs are the
 * enforcement surface, so this skips in CI too.
 * - non-empty — run the pairing check.
 * Exported as a test seam; `opts.ci` defaults to the GITHUB_ACTIONS env var
 * (the main block passes nothing, tests inject the env explicitly).
 */
export function evaluateBilingualGuard(
  changedFiles: string[] | null,
  opts: { ci?: boolean } = {},
): BilingualGuardResult {
  const ci = opts.ci ?? isGitHubActions();
  if (changedFiles === null) {
    if (ci) {
      return {
        status: "failed",
        failures: [
          "README bilingual pairing guard: no git range in CI (merge-base failed or origin/main missing) — the drift-lint job must checkout with fetch-depth: 0 so the pairing check can run (PR runs are the enforcement surface)",
        ],
      };
    }
    return { status: "skipped", reason: "no git range (non-CI run)" };
  }
  if (changedFiles.length === 0) {
    return { status: "skipped", reason: "empty range (direct-to-main push)" };
  }
  return { status: "checked", failures: checkBilingualPairing(changedFiles) };
}

/**
 * Category tokens from the `<category>` keyword-table row: the backticked
 * cell values after the keyword cell, filtered to lowercase-kebab codes
 * (`^[a-z][a-z-]*$`). The filter drops the `<category>` placeholder cell and
 * the plan-field reference "plan `Category` field values" (capitalized) —
 * neither is a category code. Exported as a test seam for guard 1.
 */
export function extractCategoryRowTokens(row: string): string[] {
  return [...row.split("|").slice(2).join("|").matchAll(/`([^`]+)`/g)]
    .map((mm) => mm[1])
    .filter((t) => /^[a-z][a-z-]*$/.test(t));
}

/** True when the bare token at `index` is itself the file name of a
 * knowledge-conventions citation — the citation path starts with
 * `conventions/` ("conventions/<file>" / "knowledge \`conventions/<file>\`").
 * Such docs resolve under `{KNOWLEDGE_DIR}/conventions/` (gitignored), so
 * existence is not verifiable in CI. The exemption is
 * anchored to the cited token itself: `conventions/` must immediately
 * precede it and start a path segment (`x-conventions/<file>` and
 * `sub/conventions/<file>` are NOT exempt), so nearby unrelated citations
 * are still existence-checked. */
export function citesKnowledgeConventions(text: string, index: number): boolean {
  return /(?:^|[^\w./-])conventions\/$/.test(text.slice(Math.max(0, index - 200), index));
}

/* ------------------------------------------------------------------ */
/* Guard 4 helpers: roles/load-order corpus (plan audit-003 Task 2) */
/* ------------------------------------------------------------------ */

/** Guard 4 result: mstar-* skill texts linted for their load-order
 * declarations plus the role-mapping verdict over `rolesDir`, with one
 * failure row per violation. */
export type RolesCorpusResult = {
 /** mstar-* SKILL.md texts under `skills/` fed to lintLoadOrder — see packages/engine/src/domains/lint/roles.ts (mstar-harness-core is exempt inside the engine) */
  skillsChecked: number;
 /** violations reported by lintLoadOrder on the collected skill texts */
  loadOrderViolations: number;
 /** violations reported by validateRoleMapping on `rolesDir` */
  mappingViolations: number;
 /** canonical declaration violations only (validateCapabilityDeclarations);
   * capability-asset violations stay failures-only and are never counted here —
   * see packages/engine/src/domains/lint/role-capability-packs.ts */
  capabilityViolations: number;
  failures: string[];
};

/** Layer 0 thin entry skills admitted to lintLoadOrder so an unregistered
 * standalone-pack declaration cannot bypass Guard 4.
 * see packages/engine/src/domains/lint/roles.ts */
export const LAYER_0_SKILLS: ReadonlySet<string> = new Set([
  "orche",
  "mgr",
  "pm",
  "pm-iteration",
  "drt",
]);

/** Guard 4 — roles/load-order corpus smoke over the shipped `mstar-*`
 * corpus plus Layer 0 thin entries: every mstar-* SKILL.md text under
 * `skills/` must declare `mstar-harness-core` in a Load Order / First action
 * section (`lintLoadOrder`; core itself is exempt by design), Layer 0 thin
 * entries are checked against unregistered standalone-pack claims, and the
 * mstar-roles mapping / parameter tables must resolve against the on-disk
 * `references/*.md` layout (`validateRoleMapping` on `rolesDir`).
 * Load-bearing: deleting a Load Order heading or a mapped reference file
 * fails drift-lint (regression-pinned by scripts/drift-lint.test.ts). */
export function checkRolesCorpus(
  files: Array<{ rel: string; text: string }>,
  rolesDir: string,
): RolesCorpusResult {
  const failures: string[] = [];
  const skillsRoot = dirname(rolesDir);
  const registeredPacks = registeredPackSkills(skillsRoot);
  const skillTexts: Record<string, string> = {};
  for (const { rel, text } of files) {
    const m = rel.match(/^skills\/([\w-]+)\/SKILL\.md$/);
    if (!m) continue;
    const name = m[1]!;
    if (!name.startsWith("mstar-") && !registeredPacks.has(name) && !LAYER_0_SKILLS.has(name)) continue;
    skillTexts[name] = text;
  }
  const loadOrder = lintLoadOrder(skillTexts, registeredPacks);
  for (const v of loadOrder.violations) {
    failures.push(`roles: load-order ${v.code} - ${v.message}`);
  }
  const shippedPacks = lintShippedTaskPacks(skillsRoot);
  for (const v of shippedPacks.violations) {
    failures.push(`roles: task-pack ${v.code} - ${v.message}`);
  }
  const mapping = validateRoleMapping(rolesDir);
  for (const v of mapping.violations) {
    failures.push(`roles: mapping ${v.code} - ${v.message}`);
  }
  const capability = validateCapabilityDeclarations(ROLE_CAPABILITY_DECLARATIONS, {
    rolesDir,
    skillsRoot,
    requireCanonicalIdentities: true,
  });
  for (const v of capability.violations) {
    failures.push(`roles: capability ${v.code} - ${v.message}`);
  }
  const assetFile = join(rolesDir, "references", "capability-declarations.json");
  try {
    const asset: unknown = JSON.parse(readFileSync(assetFile, "utf8"));
    for (const v of validateCapabilityAsset(asset, { rolesDir, skillsRoot: dirname(rolesDir) }).violations) {
      failures.push(`roles: capability asset ${v.code} - ${v.message}`);
    }
  } catch (error) {
    failures.push(`roles: capability asset ${assetFile} is unreadable - ${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    skillsChecked: Object.keys(skillTexts).filter((name) => name !== "mstar-harness-core").length,
    loadOrderViolations: loadOrder.violations.length,
    mappingViolations: mapping.violations.length,
    capabilityViolations: capability.violations.length,
    failures,
  };
}

/** Guard 4 corpus read — guard-or-clear-error (engine corpus test
 * pattern): every skill Markdown file (`SKILL.md` + `references/*.md`)
 * under `skills/` is read with a
 * try/catch so an unreadable file (EISDIR/EPERM) becomes an explicit
 * `roles: read` failure row instead of crashing drift-lint with a raw
 * stack. The dsh seam and CLI skip unreadable siblings best-effort; the CI
 * guard must fail loudly with a clear row, never die mid-scan. */
export function readRolesCorpus(
  files: string[],
  root: string,
): { entries: Array<{ rel: string; text: string }>; readFailures: string[] } {
  const entries: Array<{ rel: string; text: string }> = [];
  const readFailures: string[] = [];
  for (const file of files) {
    const rel = relative(root, file);
    try {
      entries.push({ rel, text: readFileSync(file, "utf8") });
    } catch (error) {
      readFailures.push(`roles: read ${rel} - ${(error as Error).message}`);
    }
  }
  return { entries, readFailures };
}

/* ------------------------------------------------------------------ */
/* Guard 5 helpers: five-question runtime corpus smoke */
/* ------------------------------------------------------------------ */

/** Guard 5 result: runtime skills checked (classifier-selected runtime
 * profiles) plus one failure row per uncovered question. */
export type FiveQuestionCorpusResult = { checked: number; failures: string[] };

/** Guard 5 — five-question runtime smoke over the shipped `mstar-*`
 * corpus: the shared Engine classifier (spec A4, `classifySkillLint` on the
 * resolved skill-directory basename) selects the runtime corpus — the
 * `mstar-harness-core` hub is five-question-exempt by design and the
 * standard-bearing `mstar-skill-authoring` stays in its own strict
 * authoring suite — and each selected skill must pass `lintFiveQuestion`
 * in its classified runtime mode. No local exempt-name set is forked here.
 * Load-bearing: deleting a Step-3 aligned heading or losing runtime alias
 * coverage fails drift-lint (regression-pinned by scripts/drift-lint.test.ts). */
export function checkFiveQuestionCorpus(files: Array<{ rel: string; text: string }>): FiveQuestionCorpusResult {
  const failures: string[] = [];
  let checked = 0;
  for (const { rel, text } of files) {
    const m = rel.match(/^skills\/(mstar-[\w-]+)\/SKILL\.md$/);
    if (!m) continue;
    const profile = classifySkillLint(m[1]);
    // Runtime profiles retain their classified checks, including partial
    // heading exemptions. Core and strict authoring stay outside this guard.
    if (profile.kind !== "runtime" || profile.mode === null) continue;
    checked++;
    const result = lintFiveQuestion(stripFrontmatter(text), profile.mode);
    for (const v of result.violations) {
      failures.push(`${rel}: five-question runtime smoke ${v.code} - ${v.message}`);
    }
  }
  return { checked, failures };
}

/* ------------------------------------------------------------------ */
/* Guard 1 forward helpers: Engine-check callouts (bin-prefix guard) */
/* ------------------------------------------------------------------ */

export type EngineCalloutResult = {
  calloutsChecked: number;
  cliCitationsChecked: number;
  failures: string[];
};

/** Engine export names reachable from the engine source subpath entries
 * (`kernel`, `domains/*`, `application`). A named re-export contributes exactly
 * the names it names — its target module is NOT walked, so an internal helper
 * the target declares stays out of the inventory. Only `export *` recurses, as
 * TypeScript resolves it. Never the retired root barrel. A local
 * `export { localName }` block names exports too, and contributes the aliased
 * name a caller imports. */
export function buildEngineExportNames(root: string, entries: readonly string[] = ENGINE_MODULE_SOURCES): Set<string> {
  const engineExports = new Set<string>();
  const seen = new Set<string>();
  const pending = entries.map((rel) => join(root, rel));
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(
      /export\s+(?:declare\s+)?(?:abstract\s+|async\s+|default\s+)*(?:type|interface|const|function|class|enum|let|var)\s+(\w+)/g,
    )) {
      engineExports.add(m[1]);
    }
    for (const m of source.matchAll(
      /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["'](\.[^"']+)["']/g,
    )) {
      for (const raw of m[1].split(",")) {
        const exported = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop()?.trim();
        if (exported) engineExports.add(exported);
      }
    }
    // see packages/engine/src/application/collaboration-view.ts (export block): a
    // local block publishes this module's own names to a citation.
    for (const m of source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}(?!\s*from\b)/g)) {
      for (const raw of m[1].split(",")) {
        const exported = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop()?.trim();
        if (exported) engineExports.add(exported);
      }
    }
    for (const m of source.matchAll(/export\s+\*\s+from\s*["'](\.[^"']+)["']/g)) {
      pending.push(resolveEngineModule(file, m[1]));
    }
  }
  return engineExports;
}

/** Resolve an engine source-relative specifier to its `.ts` file (see packages/engine/src). */
function resolveEngineModule(fromFile: string, specifier: string): string {
  const base = join(dirname(fromFile), specifier.replace(/\.js$/, ""));
  for (const candidate of [`${base}.ts`, join(base, "index.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return `${base}.ts`;
}

/** Derive published engine subpath -> source entry directly from
 * `packages/engine/package.json#exports` so new exports cannot lag a manual map;
 * fails closed if the manifest is unreadable or malformed.
 * see packages/engine/package.json */
export function readEngineSubpathEntries(repoRoot: string): Readonly<Record<string, string>> {
  const pkgPath = join(repoRoot, "packages/engine/package.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch (error) {
    throw new Error(`drift-lint: cannot read ${pkgPath}: ${(error as Error).message}`);
  }
  const exportsField = (parsed as { exports?: unknown } | null)?.exports;
  if (!exportsField || typeof exportsField !== "object" || Array.isArray(exportsField)) {
    throw new Error(`drift-lint: ${pkgPath} is missing a valid "exports" object`);
  }
  const entries: Record<string, string> = {};
  for (const [key, value] of Object.entries(exportsField as Record<string, unknown>)) {
    if (!key.startsWith("./") || key === "./package.json") continue;
    const target =
      typeof value === "string"
        ? value
        : value && typeof value === "object" && !Array.isArray(value)
          ? (value as { default?: unknown }).default
          : undefined;
    if (typeof target !== "string" || !target.startsWith("./dist/") || !target.endsWith(".js")) continue;
    const subpath = key.slice(2);
    entries[subpath] = `packages/engine/src/${target.slice("./dist/".length, -".js".length)}.ts`;
  }
  if (Object.keys(entries).length === 0) {
    throw new Error(`drift-lint: ${pkgPath} "exports" resolved zero source entries`);
  }
  return entries;
}

/** The published engine subpath -> the source entry that publishes it. */
export const ENGINE_SUBPATH_ENTRIES: Readonly<Record<string, string>> = readEngineSubpathEntries(
  join(import.meta.dir, ".."),
);

/** The engine source subpath entries whose exports skills may cite. */
export const ENGINE_MODULE_SOURCES = Object.values(ENGINE_SUBPATH_ENTRIES) as readonly string[];

/**
 * Exported names the caller may resolve per package subpath. `union` is every
 * subpath entry's exports (the collapsed-callout symbol check), and
 * `forSubpath` answers one entry's own exports on first use — a subpath no
 * citation selects costs no walk of its own.
 */
export type EngineExportIndex = Readonly<{
  readonly union: ReadonlySet<string>;
  forSubpath(subpath: string): ReadonlySet<string>;
}>;

const NO_ENGINE_EXPORTS: ReadonlySet<string> = new Set<string>();

/** see packages/engine/package.json (exports) — an import is validated against
 * the entry it names, not against the union of every entry. */
export function buildEngineExportIndex(root: string): EngineExportIndex {
  const cache = new Map<string, ReadonlySet<string>>();
  const union = buildEngineExportNames(root);
  return {
    union,
    forSubpath(subpath: string): ReadonlySet<string> {
      // see packages/engine/package.json (exports) — the retired root specifier
      // declares no entry, so an explicit import from it names nothing; the
      // union serves the bare-symbol callout form (`engine `a``), which states
      // no specifier. `constructor` and other prototype keys are not subpaths.
      if (!Object.hasOwn(ENGINE_SUBPATH_ENTRIES, subpath)) return NO_ENGINE_EXPORTS;
      const entry = ENGINE_SUBPATH_ENTRIES[subpath]!;
      let names = cache.get(subpath);
      if (names === undefined) {
        names = buildEngineExportNames(root, [entry]);
        cache.set(subpath, names);
      }
      return names;
    },
  };
}

/** One named engine import a citation states, with the subpath it selects. */
export type EngineNamedImport = Readonly<{ specifier: string; subpath: string; name: string }>;

/** The ONE named-import reader both citation checks share: subpath-aware (the
 * retired root specifier included), and tolerant of `type` modifiers and
 * aliases (`Foo as Bar` names the imported `Foo`). */
export function readEngineNamedImports(text: string): EngineNamedImport[] {
  const rows: EngineNamedImport[] = [];
  // see packages/engine/package.json (exports) — the reader also takes the compact
  // `import{…}from"…"` form a bundler emits, and a declaration-level `import type`.
  for (const match of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']@mstar-harness\/engine(\/[^"']*)?["']/g)) {
    const suffix = match[2] ?? "";
    const subpath = suffix.replace(/^\//, "");
    for (const raw of match[1].split(",")) {
      const name = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]?.trim();
      if (name !== undefined && name !== "") {
        rows.push({ specifier: `@mstar-harness/engine${suffix}`, subpath, name });
      }
    }
  }
  return rows;
}

/** Every named import the text states whose name the selected subpath does not export. */
export function unknownEngineImports(text: string, index: EngineExportIndex): EngineNamedImport[] {
  return readEngineNamedImports(text).filter((row) => !index.forSubpath(row.subpath).has(row.name));
}

/** Build the CLI inventory from canonical definitions consumed by the CLI adapter. */
export function buildCanonicalCommandInventory(repoRoot: string): { cliCommands: Set<string>; failures: string[] } {
  let adapter: string;
  try {
    adapter = readFileSync(join(repoRoot, "packages/cli/src/command-adapter.ts"), "utf8");
  } catch {
    return { cliCommands: new Set(), failures: ["drift: could not read packages/cli/src/command-adapter.ts"] };
  }
  if (!adapter.includes("definition.cli.path")) {
    return { cliCommands: new Set(), failures: ["drift: CLI adapter no longer registers canonical definition paths"] };
  }
  const cliCommands = new Set<string>();
  for (const definition of getCommandDefinitions()) {
    const segments = definition.cli.path;
    for (let length = 1; length <= segments.length; length++) {
      cliCommands.add(segments.slice(0, length).join(" "));
    }
    for (const argument of definition.cli.arguments) {
      for (const choice of argument.choices ?? []) {
        cliCommands.add(`${segments.join(" ")} ${choice}`);
      }
    }
  }
  return { cliCommands, failures: [] };
}

/** 1-based line number for a character index in `text`. */
function lineNumberAt(text: string, index: number): number {
  return text.slice(0, index).split(/\r?\n/).length;
}

export function validateCliCommandTokens(cliCommands: ReadonlySet<string>, tokens: readonly string[]): string | null {
  let prefix = "";
  for (const token of tokens) {
    prefix = prefix.length === 0 ? token : `${prefix} ${token}`;
    const exact = cliCommands.has(prefix);
    const hasChild = [...cliCommands].some((command) => command.startsWith(`${prefix} `));
    if (exact && !hasChild) return null;
    if (!exact && !hasChild) return tokens.join(" ");
  }
  return cliCommands.has(prefix) ? null : tokens.join(" ");
}
/**
 * Backticked CLI citations — declared bin plus inventory path. Shared by
 * Engine-check callout bodies and the mstar-use-cli skill scan surface.
 */
export function checkCliCitationsInText(
  rel: string,
  text: string,
  opts: {
    cliCommands: Set<string>;
    binNames: string[];
    lineBase?: number;
    /** see packages/dsh/workflows/README.md - non-CLI identifiers sharing the bin prefix. */
    nonBinPrefixes?: ReadonlySet<string>;
  },
): { cliCitationsChecked: number; failures: string[] } {
  const failures: string[] = [];
  let cliCitationsChecked = 0;
  const bins = new Set(opts.binNames);
  const lineBase = opts.lineBase ?? 0;

  const citationRe = /`([a-z][a-z0-9-]*)[ \t]+([a-z][a-z0-9-]*(?:[ \t]+[a-z][a-z0-9-]*)*)/g;
  for (const cm of text.matchAll(citationRe)) {
    const bin = cm[1];
    const tokens = cm[2]!.trim().split(/[ \t]+/);
    if (!bins.has(bin)) {
      // Shorthand like `persist get` (no bin) and fence-tag artifacts are not CLI citations.
      if (!bin.startsWith("mstar") || opts.nonBinPrefixes?.has(bin)) continue;
      const line = lineBase + lineNumberAt(text, cm.index ?? 0);
      failures.push(
        `${rel}:${line} citation binary "${bin}" is not a declared CLI bin (${opts.binNames.join(" | ")})`,
      );
      continue;
    }
    cliCitationsChecked++;
    const line = lineBase + lineNumberAt(text, cm.index ?? 0);
    const unknownPath = validateCliCommandTokens(opts.cliCommands, tokens);
    if (unknownPath !== null) {
      failures.push(
        `${rel}:${line} citation references unknown CLI command "${bin} ${unknownPath}" (known: ${[...opts.cliCommands].sort().join(", ")})`,
      );
    }
  }

  return { cliCitationsChecked, failures };
}

export type UseCliSkillScanResult = {
  filesScanned: number;
  cliCitationsChecked: number;
  failures: string[];
};

/** Recursively collect `ext` files under `join(repoRoot, dir)` (not process cwd). */
function collectFilesUnder(repoRoot: string, dir: string, ext: string): string[] {
  const out: string[] = [];
  const entries = readdirSync(join(repoRoot, dir), { withFileTypes: true });
  for (const entry of entries) {
    const relDir = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesUnder(repoRoot, relDir, ext));
    } else if (entry.name.endsWith(ext)) {
      out.push(join(repoRoot, relDir));
    }
  }
  return out;
}

/** Every `.md` file under skills/mstar-use-cli/ for Guard 1 forward.
 * Guard-or-clear-error (mirrors `readRolesCorpus` / `readDeclaredBins`): a
 * missing skill tree, an unreadable traversal, a read failure, or zero
 * markdown files each return explicit failure rows — never an empty scan
 * that lets the guard pass silently. */
export function readUseCliSkillMarkdown(
  repoRoot: string,
): { files: Array<{ rel: string; text: string }>; failures: string[] } {
  const failures: string[] = [];
  const skillDirAbs = join(repoRoot, USE_CLI_SKILL_DIR);
  try {
    if (!statSync(skillDirAbs).isDirectory()) {
      failures.push(
        `drift: ${USE_CLI_SKILL_DIR} exists but is not a directory (use-cli skill scan skipped)`,
      );
      return { files: [], failures };
    }
  } catch {
    failures.push(`drift: ${USE_CLI_SKILL_DIR} is missing (use-cli skill scan skipped)`);
    return { files: [], failures };
  }

  let paths: string[];
  try {
    paths = collectFilesUnder(repoRoot, USE_CLI_SKILL_DIR, ".md");
  } catch (error) {
    failures.push(`use-cli: traverse ${USE_CLI_SKILL_DIR} - ${(error as Error).message}`);
    return { files: [], failures };
  }
  if (paths.length === 0) {
    failures.push(`drift: ${USE_CLI_SKILL_DIR} contains no .md files (use-cli skill scan skipped)`);
    return { files: [], failures };
  }

  const files: Array<{ rel: string; text: string }> = [];
  for (const file of paths) {
    const rel = relative(repoRoot, file);
    try {
      files.push({ rel, text: readFileSync(file, "utf8") });
    } catch (error) {
      failures.push(`use-cli: read ${rel} - ${(error as Error).message}`);
    }
  }
  return { files, failures };
}

/** Guard 1 forward — full-text CLI citations in skills/mstar-use-cli/**. */
export function checkUseCliSkillCliCitations(
  files: Array<{ rel: string; text: string }>,
  opts: { cliCommands: Set<string>; binNames: string[] },
): UseCliSkillScanResult {
  const failures: string[] = [];
  let cliCitationsChecked = 0;
  for (const { rel, text } of files) {
    const row = checkCliCitationsInText(rel, text, opts);
    cliCitationsChecked += row.cliCitationsChecked;
    failures.push(...row.failures);
  }
  return { filesScanned: files.length, cliCitationsChecked, failures };
}

export const CLI_GRAMMAR_SCAN_ROOTS = [
  "skills",
  "rules",
  "agents",
  "codex/agents",
  "packages/opencode-v2/agents",
] as const;
export const CLI_GRAMMAR_SCAN_FILES = ["hooks/hooks.json"] as const;
const CLI_GRAMMAR_SCAN_EXTS = [".md", ".mdc", ".toml"] as const;
const CLI_GRAMMAR_SHELL_PREFIXES = new Set(["then", "else", "if", "elif", "do", "and", "or", "!", "sudo", "env", "time", "exec"]);

/** Guard 1 grammar corpus read: all doc/skill/agent/hook surfaces, guard-or-clear-error. */
export function readCliGrammarCorpus(repoRoot: string): {
  files: Array<{ rel: string; text: string }>;
  failures: string[];
} {
  const files: Array<{ rel: string; text: string }> = [];
  const failures: string[] = [];
  const addFile = (rel: string): void => {
    try {
      files.push({ rel, text: readFileSync(join(repoRoot, rel), "utf8") });
    } catch (error) {
      failures.push(`Guard 1 CLI grammar corpus read: ${rel} - ${(error as Error).message}`);
    }
  };
  const walk = (relDir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(repoRoot, relDir), { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      failures.push(`Guard 1 CLI grammar corpus read: ${relDir} - ${(error as Error).message}`);
      return;
    }
    for (const entry of entries) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.isFile() && CLI_GRAMMAR_SCAN_EXTS.some((ext) => entry.name.endsWith(ext))) addFile(rel);
    }
  };
  for (const dir of CLI_GRAMMAR_SCAN_ROOTS) walk(dir);
  for (const rel of CLI_GRAMMAR_SCAN_FILES) addFile(rel);
  return { files, failures };
}

type CliGrammarPathMatch = { verbs: string[]; consumed: number };

function matchCliGrammarPath(path: readonly string[], grammar: CliGrammar): CliGrammarPathMatch | undefined {
  const prefixVerbs = (candidate: string): string[] =>
    [...grammar.verbs].filter((verb) => verb.startsWith(`${candidate} `));
  for (let end = path.length; end >= 1; end -= 1) {
    const base = path.slice(0, end);
    const last = base[end - 1]!;
    const separator = last.includes("|") ? "|" : last.includes("/") ? "/" : null;
    if (separator !== null) {
      const alternatives = last.split(separator).filter(Boolean);
      if (alternatives.length > 1) {
        const expanded = alternatives.map((alternative) => [...base.slice(0, -1), alternative].join(" "));
        if (expanded.every((verb) => grammar.verbs.has(verb))) {
          return { verbs: expanded, consumed: end };
        }
      }
    }
    const candidate = base.join(" ");
    if (grammar.verbs.has(candidate)) return { verbs: [candidate], consumed: end };
    const family = prefixVerbs(candidate);
    // see scripts/drift-lint.ts (Guard 1) — a compound family prefix may carry trailing positional argument tokens; a
    // one-token family must consume the whole path so a retired child verb is not
    // accepted as an argument (e.g. `store init`).
    if (family.length > 0 && (end === path.length || end >= 2)) return { verbs: family, consumed: end };
  }
  return undefined;
}

function cliGrammarSpans(rel: string, text: string): Array<{ text: string; line: number }> {
  const spans: Array<{ text: string; line: number }> = [];
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    spans.push({ text: match[1]!, line: lineNumberAt(text, match.index ?? 0) });
  }
  const lines = text.split(/\r?\n/);
  let inShellFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index]!.trim();
    if (/^(?:```|~~~)/.test(trimmed)) {
      if (!inShellFence) inShellFence = /^(?:```|~~~)\s*(?:bash|sh|shell|zsh)\b/.test(trimmed);
      else inShellFence = false;
      continue;
    }
    if (inShellFence) {
      const command = trimmed.replace(/^\$\s+/, "");
      if (/(?:^|[;&|()\s])(?:mstar|mstar-harness)\s/.test(command)) spans.push({ text: command, line: index + 1 });
    }
  }
  if (rel.endsWith(".json")) {
    try {
      const walk = (value: unknown): void => {
        if (typeof value === "string") {
          if (/^\s*(?:mstar|mstar-harness)\s/.test(value)) spans.push({ text: value.trim(), line: 1 });
        } else if (Array.isArray(value)) {
          for (const item of value) walk(item);
        } else if (value !== null && typeof value === "object") {
          for (const item of Object.values(value)) walk(item);
        }
      };
      walk(JSON.parse(text));
    } catch {
      // see scripts/drift-lint.ts (Guard 1) — malformed JSON is outside this guard's contract; the caller still scans backticked spans.
    }
  }
  if (rel.endsWith(".toml")) {
    for (const match of text.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
      const value = match[1]!.replace(/\\"/g, '"');
      if (/^\s*(?:mstar|mstar-harness)\s/.test(value)) {
        spans.push({ text: value.trim(), line: lineNumberAt(text, match.index ?? 0) });
      }
    }
  }
  return spans;
}

const normalizeCliToken = (token: string): string =>
  token.replace(/^[`"'(]+/, "").replace(/[`"'.,;!?)\]]+$/, "");

/** Guard 1 grammar half — real command verbs and flags over all documentation surfaces. */
export function checkCliGrammarCitations(
  files: Array<{ rel: string; text: string }>,
  opts: { grammar: CliGrammar; binNames: string[] },
): { filesScanned: number; citationsChecked: number; failures: string[] } {
  const failures: string[] = [];
  let citationsChecked = 0;
  const bins = new Set(opts.binNames);
  const checkSegment = (rel: string, line: number, segment: string): void => {
    const rawTokens = segment.split(/\s+/).map(normalizeCliToken).filter(Boolean);
    let binIndex = -1;
    for (let index = 0; index < rawTokens.length; index += 1) {
      if (!bins.has(rawTokens[index]!)) continue;
      const before = rawTokens.slice(0, index);
      if (before.every((token) => CLI_GRAMMAR_SHELL_PREFIXES.has(token))) binIndex = index;
      else binIndex = -2;
      break;
    }
    if (binIndex < 0) return;
    const bin = rawTokens[binIndex]!;
    const tokens = rawTokens.slice(binIndex + 1);
    if (tokens.length === 0) return;
    citationsChecked += 1;
    const path: string[] = [];
    for (const token of tokens) {
      if (token === "" || token.startsWith("-") || token === "…" || token === "..." || token.startsWith("<") || token.startsWith("[") || /[$`{}]/.test(token)) break;
      path.push(token);
    }
    if (path.length === 0) return;
    const match = matchCliGrammarPath(path, opts.grammar);
    if (!match) {
      if (INSTALLER_CLI_COMMANDS.includes(path[0]! as (typeof INSTALLER_CLI_COMMANDS)[number])) return;
      failures.push(
        `${rel}:${line} citation references unknown or retired CLI command "${bin} ${path.join(" ")}"`,
      );
      return;
    }
    const allowedFlags = new Set<string>();
    for (const verb of match.verbs) {
      for (const flag of opts.grammar.flagsByVerb.get(verb) ?? []) allowedFlags.add(flag);
    }
    for (const token of tokens.slice(match.consumed)) {
      if (token === "--") break;
      if (!token.startsWith("-") || /[[\]<>|]/.test(token)) continue;
      const cleaned = token.replace(/[,.;:!?)\]]+$/g, "");
      const equals = cleaned.indexOf("=");
      const flag = equals < 0 ? cleaned : cleaned.slice(0, equals);
      if (!/^--?[A-Za-z][A-Za-z0-9-]*$/.test(flag)) continue;
      if (!allowedFlags.has(flag)) {
        failures.push(
          `${rel}:${line} citation references unsupported option ${flag} for "${bin} ${match.verbs[0]}"`,
        );
      }
    }
  };
  for (const { rel, text } of files) {
    for (const span of cliGrammarSpans(rel, text)) {
      const segments = span.text
        .split(/\s*(?:&&|\|\||;|\s\|\s)\s*|\s+(?:then|and)\s+(?=(?:mstar|mstar-harness)\b)/)
        .map((segment) => segment.trim())
        .filter(Boolean);
      for (const segment of segments) checkSegment(rel, span.line, segment);
    }
  }
  return { filesScanned: files.length, citationsChecked, failures };
}

/** Declared CLI bin names — the manifest is SSOT, never a hardcoded list.
 * Guard-or-clear-error (mirrors `readRolesCorpus`): a missing / corrupt /
 * bin-less manifest returns one explicit failure row, never a silent skip —
 * with no declared bins the prefix check would flood every citation. */
export function readDeclaredBins(
  manifestPath: string,
): { binNames: string[]; failures: string[] } {
  let raw: string;
  try {
    raw = readFileSync(manifestPath, "utf8");
  } catch {
    return {
      binNames: [],
      failures: [`drift: could not read CLI manifest at ${manifestPath} (declared-bin prefix check skipped)`],
    };
  }
  let cliManifest: { bin?: Record<string, string> };
  try {
    cliManifest = JSON.parse(raw) as { bin?: Record<string, string> };
  } catch {
    return {
      binNames: [],
      failures: [`drift: CLI manifest at ${manifestPath} is not valid JSON (declared-bin prefix check skipped)`],
    };
  }
  const binNames = Object.keys(cliManifest.bin ?? {});
  if (binNames.length === 0) {
    return {
      binNames: [],
      failures: [`drift: CLI manifest at ${manifestPath} declares no bin names (declared-bin prefix check skipped)`],
    };
  }
  return { binNames, failures: [] };
}

/**
 * Guard 1 forward half — every `ENGINE_CHECK_MARKER` blockquote run in a
 * skill file. Backticked CLI citations
 * (`mstar status validate`, `mstar-harness dispatch validate`, …) must
 * reference a **declared CLI bin** (the caller passes the `bin` names read
 * from packages/cli/package.json — the manifest is SSOT, never hardcoded)
 * and a real `.command()` path from the CLI inventory; engine imports —
 * or, on a collapsed one-line callout, the named engine symbol — must
 * reference real engine exports. One failure row per violation.
 * Load-bearing: an undeclared binary prefix (e.g. `mstarr`) fails
 * drift-lint (regression-pinned by scripts/drift-lint.test.ts).
 */
export function checkEngineCallouts(
  files: Array<{ rel: string; text: string }>,
  opts: { cliCommands: Set<string>; engineExports: EngineExportIndex; binNames: string[] },
): EngineCalloutResult {
  const failures: string[] = [];
  let calloutsChecked = 0;
  let cliCitationsChecked = 0;

  for (const { rel, text } of files) {
    const lines = text.split(/\r?\n/);
    const runs = blockquoteRuns(lines);

    for (const run of runs) {
      if (!run.text.includes(ENGINE_CHECK_MARKER)) continue;
      calloutsChecked++;

      const cited = checkCliCitationsInText(rel, run.text, {
        cliCommands: opts.cliCommands,
        binNames: opts.binNames,
        lineBase: run.start,
      });
      cliCitationsChecked += cited.cliCitationsChecked;
      for (const row of cited.failures) {
        failures.push(row.replace(" citation references ", " callout references "));
      }

      for (const unknown of unknownEngineImports(run.text, opts.engineExports)) {
        failures.push(`${rel}:${run.start + 1} callout imports unknown engine export "${unknown.name}" from ${unknown.specifier}`);
      }

 // Collapsed callouts name the engine symbol instead of re-writing the
 // import (`(engine `a`, `b`)` / `engine `a` —`); those names are exports
 // too, so they get the same check as a spelled-out import.
      for (const named of run.text.matchAll(/\bengine ((?:`[A-Za-z_$][\w$]*`(?:, | \/ )?)+)/g)) {
        for (const name of named[1].matchAll(/`([^`]+)`/g)) {
          if (!opts.engineExports.union.has(name[1]!)) {
            failures.push(`${rel}:${run.start + 1} callout names unknown engine export "${name[1]}"`);
          }
        }
      }
    }
  }

  return { calloutsChecked, cliCitationsChecked, failures };
}

/* ------------------------------------------------------------------ */
/* Guard 13 helpers: skill index ↔ skill directory coverage. Guard 12 is the
 * ADR-format guard (`scripts/adr-check.ts`); guard labels are unique across
 * both files, so this one is 13. */
/* ------------------------------------------------------------------ */

export const SKILL_INDEX_CORE = "mstar-harness-core";
export const SKILL_INDEX_HEADING = "## 专题 skill 索引";
/** An HTML comment span in Markdown, including a multiline one. */
const COMMENT_SPAN = /<!--[\s\S]*?-->/g;

/** Guard 13 — every shipped `mstar-*` skill directory must have a row in
 * the core skill index table, and every table row must name a live
 * directory. Both directions, each mismatch reported once (input arrays are
 * deduped through Sets, so a doubled name never yields a doubled row).
 * `pm` and `grill-me` are not `mstar-*` and fall outside the comparison by
 * construction — no allowlist here. */
export function checkSkillIndexCoverage(input: { shipped: string[]; indexed: string[] }): { failures: string[] } {
  const failures: string[] = [];
  const shipped = new Set(input.shipped);
  const indexed = new Set(input.indexed);
  for (const name of [...shipped].sort()) {
    if (!indexed.has(name)) failures.push(`unindexed-skill: ${name}`);
  }
  for (const name of [...indexed].sort()) {
    if (!shipped.has(name)) failures.push(`stale-index-row: ${name}`);
  }
  return { failures };
}

/** First backticked cell of each row under the core `## 专题 skill 索引`
 * heading. HTML comments are stripped first (newlines preserved): a row
 * wrapped in `<!-- ... -->` does not render, so it must not count as an
 * index entry. A missing heading or a heading with no parseable row is a loud
 * failure row: an empty `indexed` set would otherwise report every skill as
 * unindexed and read as a corpus problem instead of a parser/contract break. */
export function readSkillIndexTable(coreText: string): { indexed: string[]; failures: string[] } {
  const lines = coreText.replace(COMMENT_SPAN, (span) => span.replace(/[^\n]/g, "")).split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === SKILL_INDEX_HEADING);
  if (start === -1) {
    return { indexed: [], failures: [`skills/${SKILL_INDEX_CORE}/SKILL.md: missing "${SKILL_INDEX_HEADING}" heading`] };
  }
  const indexed: string[] = [];
  for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) {
    const m = lines[i].match(/^\|\s*`([^`]+)`\s*\|/);
    if (m) indexed.push(m[1]);
  }
  if (indexed.length === 0) {
    return { indexed: [], failures: [`skills/${SKILL_INDEX_CORE}/SKILL.md: "${SKILL_INDEX_HEADING}" table has no \`mstar-*\` row`] };
  }
  return { indexed, failures: [] };
}

/** Guard 13 corpus read: shipped names from the mstar-* skill
 * directories, indexed names from the core table. */
export function readSkillIndexCoverage(repoRoot: string): {
  shipped: string[];
  indexed: string[];
  failures: string[];
} {
  let coreText: string;
  try {
    coreText = readFileSync(join(repoRoot, "skills", SKILL_INDEX_CORE, "SKILL.md"), "utf8");
  } catch (error) {
    return {
      shipped: [],
      indexed: [],
      failures: [`skills/${SKILL_INDEX_CORE}/SKILL.md: ${(error as Error).message}`],
    };
  }
  const shipped = readdirSync(join(repoRoot, "skills"), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name.startsWith("mstar-") &&
        existsSync(join(repoRoot, "skills", entry.name, "SKILL.md")),
    )
    .map((entry) => entry.name);
  const { indexed, failures } = readSkillIndexTable(coreText);
  return { shipped, indexed, failures };
}

/**
 * Guard 6 — Engine-check callout dedup ( * each contract's `ENGINE_CHECK_MARKER` callout must
 * live in exactly one skill file. A normalized body appearing in >1 file is
 * a violation (one failure row naming every site) — the drift this guard
 * exists to catch is a copy of a canonical callout landing at a second site
 * and then drifting bilingual (Chinese `或 import` vs English `or import`).
 *
 * Normalization is deliberately light: strip the blockquote prefix, collapse
 * whitespace, and map the bilingual variant `或 import` → `or import`. The
 * trailing "On `fail` -> do not proceed" clause is part of the body, so a
 * pointer that re-runs the canonical sentence with a different tail still
 * fails; blockquote runs that carry no `ENGINE_CHECK_MARKER` are naturally
 * exempt (they are not callouts at all).
 */
export function checkCalloutDuplication(
  files: Array<{ rel: string; text: string }>,
): { failures: string[] } {
  const failures: string[] = [];
  const bodies = new Map<string, Array<{ rel: string; line: number }>>();

  const normalize = (runText: string): string =>
    runText
      .split(/\r?\n/)
      .map((line) => line.trimStart().replace(/^>\s?/, ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .replace(/或 import/g, "or import")
      .trim();

  for (const { rel, text } of files) {
    const lines = text.split(/\r?\n/);

    for (const run of blockquoteRuns(lines)) {
      if (!run.text.includes(ENGINE_CHECK_MARKER)) continue;
      const body = normalize(run.text);
      if (!bodies.has(body)) bodies.set(body, []);
      bodies.get(body)!.push({ rel, line: run.start + 1 });
    }
  }

  for (const [body, sites] of bodies) {
    if (sites.length < 2) continue;
    const at = sites.map((s) => `${s.rel}:${s.line}`).join(", ");
    failures.push(`Engine-check callout body duplicated at ${at}:\n    ${body}`);
  }

  return { failures };
}

/* ------------------------------------------------------------------ */
/* Guard 7 helpers: repo text-face provenance scan */
/* ------------------------------------------------------------------ */

/** Guard 7 result: scanned tracked-text files plus one failure row per
 * provenance citation. */
export type ProvenanceScanResult = {
  filesScanned: number;
  citationsFound: number;
  failures: string[];
};

/**
 * Guard 7 exemption set — the single place provenance-scan exemptions
 * live (no scattered path strings at call sites). Why each entry exists:
 * - dirs `node_modules` / `dist` / `.git` / `.worktrees` / `.mstar` /
 *   `.tmp`: not tracked text face (installed deps, build output, git
 *   object database, sibling checkouts, the gitignored local harness root,
 *   disposable local scratch).
 * - `.changes/archive`: assembled release record — archived change
 *   fragments are appended verbatim into the changelog at release time,
 *   so they legitimately carry the ids of already-shipped changes; the
 *   guard polices new prose, not the historical record.
 * - files `CHANGELOG.md` / `CHANGELOG_CN.md` (any depth): assembled
 *   release surfaces generated from `.changes/` fragments — same
 *   historical-record rationale.
 */
const PROVENANCE_SCAN_EXEMPTS = {
  dirs: ["node_modules", "dist", ".git", ".worktrees", ".mstar", ".tmp"],
  archivedDir: ".changes/archive",
  files: new Set(["CHANGELOG.md", "CHANGELOG_CN.md"]),
};

/** Scan-face extension whitelist: `.ts` is scanned at comment lines only,
 * `.md` full text. Other extensions (lockfiles, build metadata, test
 * fixture data like the engine's JSON corpora) are not on the face. */
const PROVENANCE_SCAN_EXTS = [".ts", ".md"];

/** First `//` in `line` that starts a real trailing comment — mask-then-
 * detect: `mask` is the file-level commentMask of the whole text (`base` is
 * `line`'s offset in it), and the first `//` the mask marks as comment
 * content that is not part of a `://` URL sequence is the comment start (no
 * whitespace requirement, so `statement;// comment` qualifies). Returns -1
 * when no occurrence qualifies. simplify: the search trusts commentMask, so a
 * `/` the tokenizer reads as division (the regex-vs-division heuristic in
 * packages/engine/src/domains/lint/comment-scan.ts) masks a real trailing comment as
 * literal. upgrade: let a parser decide regex-vs-division inside
 * packages/engine/src/domains/lint/comment-scan.ts and read the comment spans from it when
 * a masked line costs a real citation. */
function trailingCommentStart(line: string, mask: Uint8Array, base: number): number {
  let idx = line.indexOf("//");
  while (idx !== -1) {
    if (mask[base + idx] === 1 && line[idx - 1] !== ":") return idx;
    idx = line.indexOf("//", idx + 1);
  }
  return -1;
}

/** Line-level comment prefilter for the `.ts` scan face: keep lines whose
 * trimmed text starts with a comment introducer — `*` (block-comment
 * continuation and close; the same line-level heuristic as the engine's
 * COMMENT_INTRODUCER, kept unconditional), or `//` / `/*` when
 * commentMask confirms real comment content — plus the trailing-comment
 * fragment of code lines (from the first `//` the mask marks as a real
 * comment and that is not part of a `://` URL sequence —
 * trailingCommentStart). Every other line is blanked so citation line
 * numbers stay the real file lines. The mask is computed once over the
 * whole text, so a `//` or `/*` inside a template literal (backtick spans,
 * including multi-line and `${}` expressions) or a quoted string is never
 * taken for a comment introducer. simplify: the introducer test stays a
 * line-level first-token heuristic on top of the mask; residual ceilings =
 * the unconditional `*` line (over-inclusive once its block comment has
 * closed) and commentMask's own regex-vs-division heuristic
 * (packages/engine/src/domains/lint/comment-scan.ts). upgrade: replace the line prefilter
 * with exact comment spans from a parser inside packages/engine/src/domains/lint/comment-scan.ts
 * when a mis-read line costs a real citation. */
function tsCommentLines(text: string): string {
  const mask = commentMask(text);
  const out: string[] = [];
  let base = 0;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trimStart();
    const intro = line.length - trimmed.length;
    const introducer =
      trimmed.startsWith("*") ||
      ((trimmed.startsWith("//") || trimmed.startsWith("/*")) && mask[base + intro] === 1);
    if (introducer) {
      out.push(line);
    } else {
      const idx = trailingCommentStart(line, mask, base);
      out.push(idx === -1 ? "" : line.slice(idx));
    }
    // Advance past the line plus its real separator (`\r\n` counts 2); the
    // final line has none — the overshoot is never read.
    base += line.length + (text.charCodeAt(base + line.length) === 13 ? 2 : 1);
  }
  return out.join("\n");
}

/** Tracked-file set at `repoRoot` (`git ls-files -z` with cwd = `repoRoot`).
 * NUL-delimited output preserves every legal Git path, including embedded
 * newlines. Guard-or-clear-error: a git failure returns one explicit failure
 * row and an empty set, so callers skip tracked-file scans with a loud named
 * row instead of crashing or silently passing. Exported as a test seam. */
export function readTrackedFiles(repoRoot: string): {
  tracked: Set<string>;
  failures: string[];
} {
  try {
    const out = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", cwd: repoRoot });
    return {
      tracked: new Set(out.split("\0").filter(Boolean)),
      failures: [],
    };
  } catch (error) {
    return {
      tracked: new Set(),
      failures: [`provenance: git ls-files failed at ${repoRoot} - ${(error as Error).message}`],
    };
  }
}

/** Guard 7 collection — walk `repoRoot` for the `.ts`/`.md` scan face,
 * pruning exemption dirs during traversal (the same PROVENANCE_SCAN_EXEMPTS
 * the scan filters by; pruning only avoids reading ignored/derived trees).
 * The walk is intersected with `tracked` (repo-root-relative paths from
 * `git ls-files`, readTrackedFiles): untracked local files cannot leak into
 * committed history, so they must not fail the guard. Reads are
 * guard-or-clear-error (same pattern as `readRolesCorpus`): an unreadable
 * file — or an unlistable directory, which is skipped rather than walked —
 * becomes an explicit `provenance: read` row, never a raw crash mid-scan.
 * Exported as a test seam over temp trees with an injected tracked-set. */
export function collectProvenanceScanFiles(
  repoRoot: string,
  tracked: Set<string>,
): {
  entries: Array<{ rel: string; text: string }>;
  readFailures: string[];
} {
  const entries: Array<{ rel: string; text: string }> = [];
  const readFailures: string[] = [];
  const walk = (absDir: string) => {
    let dirents: Dirent[];
    try {
      dirents = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : 1,
      );
    } catch (error) {
      // Guard-or-clear-error, same idiom as the file-read branch: an
      // unlistable directory (e.g. permission-denied scratch) becomes an
      // explicit row and is skipped, never a raw crash that loses the
      // accumulated report.
      readFailures.push(`provenance: read ${relative(repoRoot, absDir)} - ${(error as Error).message}`);
      return;
    }
    for (const entry of dirents) {
      const abs = join(absDir, entry.name);
      const rel = relative(repoRoot, abs);
      if (entry.isDirectory()) {
        if (PROVENANCE_SCAN_EXEMPTS.dirs.includes(entry.name)) continue;
        if (rel === PROVENANCE_SCAN_EXEMPTS.archivedDir) continue;
        walk(abs);
      } else if (tracked.has(rel) && PROVENANCE_SCAN_EXTS.some((ext) => entry.name.endsWith(ext))) {
        try {
          entries.push({ rel, text: readFileSync(abs, "utf8") });
        } catch (error) {
          readFailures.push(`provenance: read ${rel} - ${(error as Error).message}`);
        }
      }
    }
  };
  walk(repoRoot);
  return { entries, readFailures };
}

/**
 * Guard 7 — repo-wide provenance scan over the collected text face:
 * `.md` entries are scanned full text, `.ts` entries at comment lines only
 * (tsCommentLines prefilter), exemption surfaces are skipped, and every
 * engine findProvenanceCitations hit becomes a `${rel}:${line}` failure
 * row (same row idiom as the ephemeral-citation guard). No guard-level
 * dedup or extra exemptions: sdd deeplinks stay exclusively attributed to
 * the ephemeral check by the finder contract, so the two guards cannot
 * double-report. Load-bearing: a dated plan id or a dated-instance
 * non-sdd harness deeplink on the face fails drift-lint; sdd deeplinks
 * are policed by the ephemeral check over the skills corpus, not here
 * (regression-pinned by scripts/drift-lint.test.ts).
 */
export function checkProvenanceScan(files: Array<{ rel: string; text: string }>): ProvenanceScanResult {
  const failures: string[] = [];
  let filesScanned = 0;
  let citationsFound = 0;
  for (const { rel, text } of files) {
    const segments = rel.split("/");
    if (segments.some((s) => PROVENANCE_SCAN_EXEMPTS.dirs.includes(s))) continue;
    if (rel.startsWith(`${PROVENANCE_SCAN_EXEMPTS.archivedDir}/`)) continue;
    if (PROVENANCE_SCAN_EXEMPTS.files.has(segments[segments.length - 1])) continue;
    const ext = PROVENANCE_SCAN_EXTS.find((e) => rel.endsWith(e));
    if (!ext) continue;
    filesScanned++;
    const scanText = ext === ".ts" ? tsCommentLines(text) : text;
    const citations = findProvenanceCitations(scanText);
    if (citations.length === 0) continue;
    citationsFound += citations.length;
    for (const c of citations) {
      failures.push(
        `${rel}:${c.line} provenance citation "${c.match}" (${c.kind}) — tracked text must not disclose local plan/iteration ids or harness deep paths (use synthetic forms)`,
      );
    }
  }
  return { filesScanned, citationsFound, failures };
}

/* why: Guard 15 helpers — the properties are stated once, in this file's header § 15. */

/** Guard 15 result: corpus sizes plus one failure row per violation. */
export interface ReferenceCorpusResult {
  filesChecked: number;
  referenceFiles: number;
  citationsChecked: number;
  failures: string[];
}

/** why: a reference token is a `.md` path with a `references/` segment or a
 * subpath. The class includes the placeholder characters so a pattern stays one
 * token: excluding them would split a `references/` + wildcard path at the star
 * and resolve its tail as a real citation. */
const REFERENCE_TOKEN = /[A-Za-z0-9_.\/<>*{}$-]+\.md/g;
/** why: the same token shape without `g`, because a shared global regex would make `.test()`
 * stateful across calls (`lastIndex` carries over between rows). It keeps the
 * placeholder characters so a pattern cell (`` `references/<host>.md` ``) reads
 * as a path, not as a trigger. */
const REFERENCE_TOKEN_TEST = /[A-Za-z0-9_./<>*{}$-]+\.md/;
/** why: a placeholder inside a token makes it a pattern, not a citation. */
const REFERENCE_PLACEHOLDER = /[<>*{}$]/;
const isReferenceToken = (token: string): boolean => !REFERENCE_PLACEHOLDER.test(token);
/** why: a `## References` row states a trigger as a condition clause
 * (`when …`, `何时`, `…时打开`). A bare description of the file's topic is not
 * a trigger. Only rows are judged — a prose paragraph in the block is not a
 * row. */
const REFERENCE_TRIGGER = /\bwhen\b|何时|时打开/i;
/** why: the row shapes a list item or a table row of the `## References` block takes. */
const REFERENCE_ROW = /^\s*(?:[-*+]|\d+\.)\s|^\s*\|/;
/** why: the header cell names the trigger column in a `## References` table. */
const REFERENCE_TRIGGER_HEADER = /\bwhen\b|何时/i;

/** why: the owner is the `skills/<skill>` segment of a repo-relative reference path. */
function referenceOwner(file: string): string {
  return file.split("/")[1] ?? "";
}

/** why: the owner a token names is the path segment immediately
 * before `references/`, so `..`, `../..` and a leading `skills/` all
 * normalize away (`../../mstar-audit/references/pr-review.md` -> `mstar-audit`). */
function referenceTokenOwner(token: string): string | null {
  const at = token.lastIndexOf("references/");
  if (at < 0) return null;
  const segments = token
    .slice(0, at)
    .split("/")
    .filter((segment) => segment !== "" && segment !== "." && segment !== "..");
  return segments.length === 0 ? null : segments[segments.length - 1];
}

/** see skills/orche/references/report.md - generic bare artifact basenames (SKILL.md, report.md) are exempt from bare cross-skill matching; explicit references/report.md is still validated. */
const BARE_REFERENCE_EXEMPT_BASENAMES = new Set(["SKILL.md", "report.md"]);

/**
 * Guard 15 — the three properties over `skills/**` and the longest-suffix
 * resolution rule are stated once, in this file's header (item 15). This
 * function enforces them.
 */
export function checkReferenceCorpus(input: {
  files: Array<{ rel: string; text: string }>;
  referenceFiles: string[];
}): ReferenceCorpusResult {
  const failures: string[] = [];
  const bySuffix = new Map<string, string[]>();
  const byBasename = new Map<string, string[]>();
  const ownBasenamesBySkill = new Map<string, Set<string>>();
  const suffixOf = (file: string): string => {
    const at = file.indexOf("/references/");
    return at >= 0 ? file.slice(at + "/references/".length) : file;
  };
  const basenameOf = (file: string): string => {
    const at = file.lastIndexOf("/");
    return at >= 0 ? file.slice(at + 1) : file;
  };
  for (const { rel } of input.files) {
    const owner = referenceOwner(rel);
    let own = ownBasenamesBySkill.get(owner);
    if (!own) {
      own = new Set<string>();
      ownBasenamesBySkill.set(owner, own);
    }
    own.add(basenameOf(rel));
  }
  for (const file of input.referenceFiles) {
    const at = file.indexOf("/references/");
    if (at < 0) continue;
    const suffix = file.slice(at + "/references/".length);
    const hits = bySuffix.get(suffix) ?? [];
    hits.push(file);
    bySuffix.set(suffix, hits);
    const base = basenameOf(file);
    const baseHits = byBasename.get(base) ?? [];
    baseHits.push(file);
    byBasename.set(base, baseHits);
  }

  type Resolution = { file: string; suffix: string } | "ambiguous" | "unresolved";
  const resolve = (token: string, citing: string): Resolution | null => {
    const hasReferences = token.includes("references/");
    const normalized = token.startsWith("skills/") ? token.slice("skills/".length) : token;
    const tail = hasReferences
      ? normalized.slice(normalized.lastIndexOf("references/") + "references/".length)
      : normalized;
    if (!hasReferences && !tail.includes("/")) {
      // see scripts/drift-lint.ts (Guard 15) - bare <file>.md absent from the citing skill's tree but present in another skill's references/ omits its owner.
      if (BARE_REFERENCE_EXEMPT_BASENAMES.has(token)) return null;
      if (ownBasenamesBySkill.get(citing)?.has(token)) return null;
      const hits = byBasename.get(token);
      if (!hits || hits.length === 0) return null;
      if (hits.length === 1) return { file: hits[0]!, suffix: suffixOf(hits[0]!) };
      return "ambiguous";
    }
    const segments = tail.split("/");
    for (let i = 0; i < segments.length; i++) {
      const suffix = segments.slice(i).join("/");
      const hits = bySuffix.get(suffix);
      if (!hits) continue;
      if (hits.length === 1) return { file: hits[0]!, suffix };
      const named = referenceTokenOwner(token);
      const byOwner = named ? hits.find((hit) => referenceOwner(hit) === named) : undefined;
      if (byOwner) return { file: byOwner, suffix };
      const byCiting = hits.find((hit) => referenceOwner(hit) === citing);
      if (byCiting) return { file: byCiting, suffix };
      return "ambiguous";
    }
    return hasReferences ? "unresolved" : null;
  };

  const citedFromOwnSkill = new Set<string>();
  let citationsChecked = 0;

  for (const { rel, text } of input.files) {
    const citing = rel.split("/")[1] ?? "";
    const lines = text.split(/\r?\n/);
    let inReferences = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      // why: a deeper subheading inside `## References` groups rows without
      // ending the section, so only `#`/`##` closes it.
      if (/^#{1,2}\s/.test(line)) {
        inReferences = line.trim() === "## References";
      }
      const rowTokens = [
        ...new Set(
          [...line.matchAll(REFERENCE_TOKEN)]
            // why: a leading `*` is Markdown emphasis around a real path, not a wildcard.
            .map((m) => m[0]!.replace(/^\*+/, "")),
        ),
      ];
      let rowPath = false;
      for (const token of rowTokens) {
        // why: a placeholder path is a row path but not a citation - it names a file
        // shape, so it skips resolution yet still owes a trigger below.
        if (!isReferenceToken(token)) {
          if (token.includes("references/")) rowPath = true;
          continue;
        }
        const resolution = resolve(token, citing);
        if (resolution === null) continue;
        rowPath = true;
        citationsChecked++;
        if (resolution === "unresolved") {
          failures.push(`Guard 15 unresolved-reference: ${rel}:${i + 1} reference "${token}" resolves to no reference file - fix the path`);
          continue;
        }
        if (resolution === "ambiguous") {
          failures.push(
            `Guard 15 ambiguous-reference: ${rel}:${i + 1} reference "${token}" matches more than one reference file - write the owner path <owner>/references/<file>.md`,
          );
          continue;
        }
        const owner = referenceOwner(resolution.file);
        const declared = referenceTokenOwner(token);
        if (owner === citing) {
          if (declared !== null && declared !== owner) {
            failures.push(
              `Guard 15 owner-mismatch: ${rel}:${i + 1} reference "${token}" names owner "${declared}" but the file belongs to "${owner}"`,
            );
          }
          if (resolution.file !== rel) citedFromOwnSkill.add(resolution.file);
        } else if (declared === null) {
          failures.push(
            `Guard 15 owner-omitted: ${rel}:${i + 1} cross-skill reference "${token}" omits its owner - write "${owner}/references/${resolution.suffix}"`,
          );
        } else if (declared !== owner) {
          failures.push(
            `Guard 15 owner-mismatch: ${rel}:${i + 1} cross-skill reference "${token}" names owner "${declared}" but the file belongs to "${owner}"`,
          );
        }
      }
      if (!inReferences || !rowPath) continue;

      if (!REFERENCE_ROW.test(line)) continue;
      const isTableRow = line.trim().startsWith("|");
      if (!isTableRow) {
        if (!REFERENCE_TRIGGER.test(line)) {
          failures.push(
            `Guard 15 trigger-missing: ${rel}:${i + 1} References row carries a path but states no trigger - say when to open it`,
          );
        }
        continue;
      }
      const splitRow = (row: string): string[] =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());
      // why: the `| When | Open |` / `| 何时 | 打开 |` header of this table owns the
      // trigger column; a table without one falls back to "any cell that
      // carries no reference path". Derived from this row's own table: a
      // `## References` section may hold several tables with different column
      // orders, so a cached index reads the wrong cell in the next table.
      let header = i;
      while (header > 0 && lines[header - 1]!.trim().startsWith("|")) header--;
      const tableHeader = lines[header]!.trim().startsWith("|") ? splitRow(lines[header]!) : [];
      const tableTriggerColumn = tableHeader.findIndex((cell) => REFERENCE_TRIGGER_HEADER.test(cell));
      const cells = splitRow(line);
      const triggered =
        tableTriggerColumn >= 0
          ? (cells[tableTriggerColumn] ?? "") !== ""
          : cells.some((cell) => cell !== "" && !REFERENCE_TOKEN_TEST.test(cell));
      if (!triggered) {
        failures.push(
          `Guard 15 trigger-missing: ${rel}:${i + 1} References row carries a path but its trigger column is empty - say when to open it`,
        );
      }
    }
  }

  for (const file of input.referenceFiles) {
    if (citedFromOwnSkill.has(file)) continue;
    failures.push(
      `Guard 15 orphan-reference: ${file}: no reference from its own skill - name it in ${referenceOwner(file)}/SKILL.md or in another ${referenceOwner(file)} reference`,
    );
  }

  return {
    filesChecked: input.files.length,
    referenceFiles: input.referenceFiles.length,
    citationsChecked,
    failures,
  };
}

/** Guard 15 corpus read: every `skills/**` Markdown file plus the reference
 * set, both repo-relative. Guard-or-clear-error: an unreadable skills tree
 * returns one failure row instead of an empty corpus that would pass. */
export function readReferenceCorpus(repoRoot: string): {
  files: Array<{ rel: string; text: string }>;
  referenceFiles: string[];
  failures: string[];
} {
  const files: Array<{ rel: string; text: string }> = [];
  const referenceFiles: string[] = [];
  try {
    for (const absolute of collectFilesUnder(repoRoot, "skills", ".md")) {
      const rel = relative(repoRoot, absolute);
      files.push({ rel, text: readFileSync(absolute, "utf8") });
      if (rel.includes("/references/")) referenceFiles.push(rel);
    }
  } catch (error) {
    return { files: [], referenceFiles: [], failures: [`Guard 15 reference corpus read: ${(error as Error).message}`] };
  }
  return { files, referenceFiles, failures: [] };
}

/* Guard 16: retired stage names — the rule lives in this file's header (item 16).
 * see scripts/drift-lint.ts */

/** Roots of the prompt face a retired stage name may not survive in. */
export const RETIRED_STAGE_ROOTS = [
  "skills/",
  "commands/",
  "agents/",
  "codex/",
  "agy/",
  "packages/opencode-v2/agents/",
  "docs/",
  ".agents/skills/skills-routing-eval/",
  ".changes/unreleased/",
  "assets/",
] as const;
/** Prompt-face files outside those roots. */
export const RETIRED_STAGE_FILES = ["AGENTS.md", "README.md", "README_CN.md", "INSTALL.md"] as const;
/** Text faces read from that set: Markdown, diagram text, evaluation cases,
 * and the Codex prompt sources. */
export const RETIRED_STAGE_EXTS = [".md", ".svg", ".html", ".json", ".toml"] as const;
/** Tracked trees the scan skips: generated bundles and changelog history. */
export const RETIRED_STAGE_EXEMPTS = ["harness-skills/", "harness-agents/", ".changes/archive/"] as const;
/** The two engine probes that stay, only inside a code span or fenced block. */
export const RETIRED_STAGE_MACHINE_LITERALS = ["--phase 6", "PHASE6_"] as const;
/** Skills whose numbered steps are their own process, not delivery stages. */
export const RETIRED_STAGE_OWN_PROCESS = ["skills/mstar-audit/", "skills/mstar-knowledge/"] as const;

/** Guard 16 result: corpus size plus one failure row per retired spelling. */
export interface RetiredStageResult {
  filesScanned: number;
  hits: string[];
}

/** see scripts/drift-lint.ts § 16 — a retired section citation: `§5.x` / `§6.x` and the word spellings the
 * English workflow diagram uses. */
const RETIRED_SECTION = /§\s*[56]\.\d+/g;
const RETIRED_SECTION_WORD = /\b(?:policy|section)\s+[56]\.\d+/gi;
/** see scripts/drift-lint.ts § 16 — why: a stage number is the whole number, so `Phase 14` is not stage 4. */
const isRetiredStage = (digits: string): boolean => digits === "4" || digits === "5" || digits === "6";
/** see scripts/drift-lint.ts § 16 — a compact stage spelling: `Phase 4`, `phase-4-…`, `phase5-…`. */
const RETIRED_COMPACT_STAGE = /\bphase[- ]?([0-9]+)\b/gi;
/** see scripts/drift-lint.ts § 16 — a stage run after `phase(s)`: numbers joined only by list separators, so
 * a sentence that merely follows a stage number (`Phase 3 completes 4 checks`)
 * does not read as a list. */
const STAGE_RUN =
  /\bphases?\s*[:：]?\s*([0-9]+(?:\s*(?:→|->|–|—|-|~|,|、|\/|&|\+|to|through|and)\s*[0-9]+)*)/gi;
/** see scripts/drift-lint.ts § 16 — the unquoted remainder of a tag: a `>` inside a quoted attribute is
 * part of the tag, so it can never end it. Every tag matcher below is built from this one body. */
const TAG_BODY = `(?:[^>"']|"[^"]*"|'[^']*')*`;
/** see scripts/drift-lint.ts § 16 — an element name ends at whitespace, `/` or `>`. A `\b` boundary also
 * accepts a hyphen, so `<li-item>` would read as the block element `<li>`. */
const NAME_END = `(?=[\\s/>])`;
/** see scripts/drift-lint.ts § 16 — an inline code span; its content is judged in place, so a stage run that
 * straddles prose and a span keeps its list context. */
const INLINE_CODE = /(?<!`)(`+)([^`]*)\1(?!`)/g;
/** see scripts/drift-lint.ts § 16 — a diagram text node or label; the value is decoded before it is judged.
 * `desc` is reader-visible too (tooltip and screen-reader text). */
const SVG_NODE = new RegExp(`<(?:text|title|desc)${NAME_END}${TAG_BODY}>([\\s\\S]*?)<\\/(?:text|title|desc)>`, "gi");
const SVG_ARIA = /aria-label\s*=\s*(["'])([\s\S]*?)\1/gi;
// see scripts/drift-lint.ts § 16 — node and edge detail attributes feed the interactive viewer's on-demand text;
// the quote style is not part of the contract, so either pair opens the value.
const DATA_TEXT = /\bdata-(?:node|edge)-(?:label|sublabel)\s*=\s*(["'])([\s\S]*?)\1/gi;
/** see scripts/drift-lint.ts § 16 — why: a probe exemption must name the probe, not a longer identifier —
 * the `PHASE6_` code family is exempt by prefix because the CLI names its
 * delivery codes that way. The `--phase 6` probe needs its space: the engine
 * takes the flag and the value apart, so `--phase6` is a retired spelling and
 * reports again; a code element's or fence's own whitespace run still joins
 * the pair. `phase-4-pr-delivery` is NOT here: it is a retired stage name the
 * guard rejects in a code span too, so the vocabulary cannot be re-licensed. */
const PROBE_PATTERN = new RegExp(
  [
    String.raw`(?<![\w])--phase\s+6(?![\w])`,
    String.raw`PHASE6_`,
  ].join("|"),
  "g",
);
/** see scripts/drift-lint.ts § 16 — one token of element body text: a whole tag (a `>` inside a quoted
 * attribute is part of the tag, not the label) or the text between two tags or comment boundaries. */
const TAG = new RegExp(`<${TAG_BODY}>`, "g");
const TAG_OR_TEXT = new RegExp(`<${TAG_BODY}>|[^\\0<]+`, "g");
/** see scripts/drift-lint.ts § 16 — an HTML code element; render-equivalent to a backtick span. */
const HTML_CODE = new RegExp(`<code${NAME_END}${TAG_BODY}>([\\s\\S]*?)</code>`, "gi");
/** see scripts/drift-lint.ts § 16 — the one element list both prose passes read: block-level elements,
 * separate controls and embedded blocks break a text run, while an inline element is dropped without
 * adding whitespace. */
const BLOCK_ELEMENTS = [
  "address", "article", "aside", "audio", "blockquote", "br", "button", "canvas", "caption", "dd",
  "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
  "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "iframe", "li", "main", "nav",
  "noscript", "object", "ol", "option", "p", "picture", "pre", "section", "select", "summary",
  "table", "tbody", "td", "template", "textarea", "tfoot", "th", "thead", "tr", "ul", "video",
].join("|");
/** see scripts/drift-lint.ts § 16 — the `foreignObject` pass tests a single tag token against the list. */
const BLOCK_TAG = new RegExp(`^</?(?:${BLOCK_ELEMENTS})${NAME_END}`, "i");
/** see scripts/drift-lint.ts § 16 — the HTML prose pass splits a page on the same list. */
const BLOCK_ELEMENT = new RegExp(`</?(?:${BLOCK_ELEMENTS})${NAME_END}${TAG_BODY}>`, "gi");
/** see scripts/drift-lint.ts § 16 — why: `<br>` renders a line break inside a run, which a reader sees as
 * whitespace, so it joins its neighbours with one space instead of ending the run; `br` sits in the list
 * above, so a pass that tests this first keeps that meaning. */
const BR_TAG = new RegExp(`^<br${NAME_END}`, "i");
/** see scripts/drift-lint.ts § 16 — the full `<br>` tag token, for the HTML pass's whitespace blanking. */
const BR_ELEMENT = new RegExp(`<br${NAME_END}${TAG_BODY}>`, "gi");
/** see scripts/drift-lint.ts § 16 — an SVG element that embeds HTML the reader sees as ordinary prose. */
const FOREIGN_OBJECT = new RegExp(`<foreignObject${NAME_END}${TAG_BODY}>([\\s\\S]*?)<\\/foreignObject>`, "gi");
/** see scripts/drift-lint.ts § 16 — why: a diagram may spell a stage as a numeric character reference, which
 * renders as the stage number; decode before matching. */
function decodeXmlEntities(text: string): string {
  // see scripts/drift-lint.ts § 16 — why: an out-of-range code point must not abort the whole lint; a
  // rendering that cannot be produced cannot hide a retired name either.
  const fromCodePoint = (codePoint: number): string =>
    codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "\uFFFD";
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec: string) => fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** see scripts/drift-lint.ts § 16 — why: the two engine probes survive only where the reader sees them as a
 * literal, so the scan removes them from a code span or fence and reports
 * them anywhere else. Other span content is judged like prose: a retired
 * stage name in backticks is still a retired stage name. `markup: false`
 * judges literal text (a diagram label, where a backtick is a character a
 * reader sees, not Markdown). */
export function findRetiredStageSpellings(line: string, inFence = false, markup = true): string[] {
  const hits: string[] = [];
  // see scripts/drift-lint.ts § 16 — why: span recognition must see the source form. A decoded `&lt;code&gt;`
  // renders as literal angle brackets, not as an HTML code element.
  let rest = line;
  const stripProbes = (inner: string): string => inner.replace(PROBE_PATTERN, " ");
  if (inFence) {
    rest = stripProbes(decodeXmlEntities(rest));
  } else if (!markup) {
    // see scripts/drift-lint.ts § 16 — literal text: nothing here is a code span, so a probe is prose. The
    // caller already decoded it (a JSON value or a diagram label), so no second decode runs here.
    for (const literal of RETIRED_STAGE_MACHINE_LITERALS) if (rest.includes(literal)) hits.push(literal);
  } else {
    // see scripts/drift-lint.ts § 16 — a span keeps its position: only the probe literals leave it, so a
    // stage run written across prose and backticks is still one run. `<code>` is the render-equivalent
    // HTML form and is judged the same way, and a code span opens and closes with a matching run of
    // backticks, not only one.
    rest = rest.replace(INLINE_CODE, (_match, _fence: string, inner: string) => stripProbes(inner));
    rest = rest.replace(HTML_CODE, (_match, inner: string) => stripProbes(inner));
    for (const literal of RETIRED_STAGE_MACHINE_LITERALS) if (rest.includes(literal)) hits.push(literal);
  }
  // see scripts/drift-lint.ts § 16 — a render-equivalent spelling may be written as `&#52;`; decode before
  // the spelling rules read the text. A literal-text caller already decoded its input, so decoding again
  // would read `&amp;lt;` as a tag.
  if (markup || inFence) rest = decodeXmlEntities(rest);
  for (const match of rest.matchAll(RETIRED_SECTION)) hits.push(match[0]);
  for (const match of rest.matchAll(RETIRED_SECTION_WORD)) hits.push(match[0]);
  // see scripts/drift-lint.ts § 16 — section citations are removed before a stage run is read, so
  // `Phase 3 §3.4` is not mistaken for a list that reaches stage 4.
  const withoutSections = rest.replace(/§\s*\d+(?:\.\d+)?/g, " ");
  for (const match of withoutSections.matchAll(RETIRED_COMPACT_STAGE)) {
    if (isRetiredStage(match[1])) hits.push(match[0]);
  }
  for (const match of withoutSections.matchAll(STAGE_RUN)) {
    if (match[1].split(/[^0-9]+/).some((digits) => digits !== "" && isRetiredStage(digits))) hits.push(match[0].trim());
  }
  const unique = [...new Set(hits)];
  // see scripts/drift-lint.ts § 16 — a probe literal already names the compact spelling inside it; report
  // the longer match once rather than twice.
  return unique.filter((hit) => !unique.some((other) => other !== hit && other.includes(hit)));
}

/** see scripts/drift-lint.ts § 16 — text a reader of a diagram sees: `<text>`/`<title>`/`<desc>` bodies and
 * `aria-label` values (either quote style), entity-decoded. Comments and whole tags (a `>` inside a quoted
 * attribute still belongs to the tag) are dropped, and the fragments they leave are joined the way the
 * browser renders them, each run keeping the source offset of its first visible character. */
function svgTextSegments(text: string): Array<{ text: string; line: number }> {
  const segments: Array<{ text: string; line: number }> = [];
  // see scripts/drift-lint.ts § 16 — a comment renders as nothing: its text is invisible, and a comment or
  // tag inside a label joins the fragments around it with no whitespace. One sentinel per UTF-16 unit,
  // line breaks included, keeps every later offset in place while making the whole comment a boundary the
  // structure regexes cannot match into; extraction drops the sentinels instead of rendering them as
  // spaces, so a label split by a comment reads as the joined word a browser shows.
  const markup = text.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[\s\S]/g, "\0"));
  const lineStarts: number[] = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) lineStarts.push(at + 1);
  const lineAt = (index: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid] <= index) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  // see scripts/drift-lint.ts § 16 — one element body renders as one run: the tag itself and any inline
  // markup are dropped without adding whitespace, and the diagnostic names the line the visible text
  // starts on, not the line the opening tag sits on.
  for (const match of markup.matchAll(SVG_NODE)) {
    const body = match[1];
    const bodyOffset = (match.index ?? 0) + (match[0].match(TAG)?.[0].length ?? 0);
    const parts: string[] = [];
    let first = -1;
    for (const token of body.matchAll(TAG_OR_TEXT)) {
      const fragment = token[0];
      if (fragment.startsWith("<")) continue;
      const lead = fragment.search(/\S/);
      if (first < 0 && lead >= 0) first = bodyOffset + (token.index ?? 0) + lead;
      parts.push(fragment);
    }
    const rendered = decodeXmlEntities(parts.join("").replace(/\s+/g, " "));
    if (rendered.trim() === "") continue;
    segments.push({ text: rendered, line: lineAt(first >= 0 ? first : (match.index ?? 0)) });
  }
  for (const match of markup.matchAll(SVG_ARIA)) {
    const value = decodeXmlEntities(match[2].replace(/\0+/g, ""));
    if (value.trim() === "") continue;
    segments.push({ text: value, line: lineAt(match.index ?? 0) });
  }
  // see scripts/drift-lint.ts § 16 — an interactive viewer renders some text from element attributes on
  // demand, so a clean static caption does not prove the interactive detail is clean.
  for (const match of markup.matchAll(DATA_TEXT)) {
    const value = decodeXmlEntities(match[2].replace(/\0+/g, ""));
    if (value.trim() === "") continue;
    segments.push({ text: value, line: lineAt(match.index ?? 0) });
  }
  // see scripts/drift-lint.ts § 16 — a diagram may embed HTML in a `foreignObject`; that text is
  // reader-visible too, and the prose pass blanks the whole SVG, so it is read here. The body is
  // tokenised the way a browser renders it: a block tag ends a run, `<br>` (in any spelling) or a source
  // line break inside a run is one space, and an inline tag or a comment joins its neighbours — so
  // `section<br>5.1` reads as `section 5.1`. Each run keeps the source offset of its first visible
  // character, so a label in the fourth block is not reported on the element's first line.
  for (const match of markup.matchAll(FOREIGN_OBJECT)) {
    const body = match[1];
    const bodyOffset = (match.index ?? 0) + (match[0].match(TAG)?.[0].length ?? 0);
    let run = "";
    let runStart = -1;
    const flush = (): void => {
      const rendered = decodeXmlEntities(run.replace(/\s+/g, " "));
      if (rendered.trim() !== "" && runStart >= 0) segments.push({ text: rendered, line: lineAt(runStart) });
      run = "";
      runStart = -1;
    };
    for (const token of body.matchAll(TAG_OR_TEXT)) {
      const fragment = token[0];
      if (fragment.startsWith("<")) {
        if (BR_TAG.test(fragment)) run += " ";
        else if (BLOCK_TAG.test(fragment)) flush();
        continue;
      }
      const lead = fragment.search(/\S/);
      if (runStart < 0 && lead >= 0) runStart = bodyOffset + (token.index ?? 0) + lead;
      run += fragment;
    }
    flush();
  }
  return segments;
}

export function extractSvgText(text: string): string[] {
  return svgTextSegments(text).map((segment) => segment.text);
}

/** see scripts/drift-lint.ts § 16
 * Guard 16 — the rule is stated once, in this file's header (item 16). A
 * Markdown line is judged with its fenced state; an `.svg` file is judged on
 * the text a reader sees; a `.json` file is judged value by value.
 */
/** see scripts/drift-lint.ts § 16 — why: a JSON value is a document of its own. Scanning the serialized wire
 * text as one Markdown stream would let a fence opened in one field hide a
 * probe in the next, so each string value is decoded and scanned separately,
 * keeping the source line of its first row for the diagnostic. */
export function jsonStringValues(text: string): Array<{ text: string; line: number }> {
  const lineStarts: number[] = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) lineStarts.push(at + 1);
  const lineAt = (index: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid] <= index) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  const values: Array<{ text: string; line: number }> = [];
  for (const match of text.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
    // see scripts/drift-lint.ts § 16 — why: the native decoder is the only faithful one — it keeps a
    // literal `\\n` as a backslash and an `n`, and turns a real `\n` into a line break. Character
    // references stay as written: the Markdown scan recognises a span on the source form, so `&#96;`
    // renders as a backtick character and never becomes a delimiter, while `&#52;` still reads as a
    // stage number there.
    let decoded: string;
    try {
      decoded = JSON.parse(`"${match[1]}"`);
    } catch {
      decoded = match[1];
    }
    values.push({ text: decoded, line: lineAt(match.index ?? 0) });
  }
  return values;
}

/** see scripts/drift-lint.ts § 16 — the quote prefix is markup, so the inner line is what is classified:
 * `> Phase 2` followed by `> - 4 checks` is a new bullet. */
const quoteless = (value: string): string => value.replace(/^\s*(?:>\s*)+/, "");
/** see scripts/drift-lint.ts § 16 — a list marker in either spelling starts a block. */
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])(?:\s|$)/;
/** see scripts/drift-lint.ts § 16 — a list marker with no item content opens no paragraph, so nothing joins
 * it; a marker line carrying prose opens the item's paragraph and its continuation joins it. */
const BARE_MARKER = /^\s*(?:[-*+]|\d+[.)])\s*$/;
/** see scripts/drift-lint.ts § 16 — a heading or table row opens a block that is not a paragraph, so it
 * never joins the line below it. A fence is tracked separately. */
const PARAGRAPH_BREAKER = /^\s*(?:#{1,6}(?:\s|$)|\|)/;
/** see scripts/drift-lint.ts § 16 — a heading, table or fence opens a block; a blockquote is judged
 * against the previous line, since the same container's next line continues it. */
const BLOCK_OPENER = /^\s*(?:#{1,6}(?:\s|$)|\||`{3,}|~{3,})/;

/** see scripts/drift-lint.ts § 16 — Scan one prose document: fence state, quote container and the cross-line
 * join reset per document, so one JSON value cannot inherit another's fence. */
function scanProseRows(rows: Array<{ text: string; line: number }>, rel: string, hits: string[]): void {
  const report = (row: number, hit: string, note = ""): void => {
    hits.push(
      `Guard 16 retired-stage-name: ${rel}:${row} "${hit}"${note} - the iteration delivery has no stages 4-6; name the procedure instead`,
    );
  };
  // see scripts/drift-lint.ts § 16 — why: quote membership is decided by the parsed `>` prefix, not by
  // raw whitespace, so a permitted indent does not drop a quoted fence.
  const quoteOf = (value: string): string => (value.match(/^\s*((?:>\s*)+)/)?.[1] ?? "").trim();
  // see scripts/drift-lint.ts § 16 — why: a fence closes only on its own delimiter character, at least
  // as long as the opener, with nothing after it, and only inside the quote container it opened in; an
  // unquoted fence keeps a leading `>` as literal content.
  let fence: { char: string; len: number; quote: string } | null = null;
  // see scripts/drift-lint.ts § 16 — why: Markdown renders adjacent prose lines as one block, so a name
  // split across a line break is judged on the joined pair as well. What the predecessor line was decides
  // whether the next one may join it: its quote container, and whether it was a paragraph at all.
  let previous = "";
  let previousQuote = "";
  let previousIsParagraph = false;
  for (const { text, line } of rows) {
    const delimiter = text.match(/^\s*((?:>\s*)*)(`{3,}|~{3,})(.*)$/);
    const quote = quoteOf(text);
    if (fence !== null) {
      const sameContainer = fence.quote === "" || quote === fence.quote;
      // see scripts/drift-lint.ts § 16 — inside an unquoted fence a `>` line is literal content, even
      // when it looks like a quoted closer.
      const quoteLine = /^\s*>/.test(text) && fence.quote === "";
      const closes =
        sameContainer &&
        !quoteLine &&
        delimiter !== null &&
        delimiter[2][0] === fence.char &&
        delimiter[2].length >= fence.len &&
        delimiter[3].trim() === "";
      if (closes) {
        fence = null;
        previous = "";
        continue;
      }
      if (sameContainer) {
        previous = "";
        for (const hit of findRetiredStageSpellings(text, true)) report(line, hit);
        continue;
      }
      // see scripts/drift-lint.ts § 16 — the blockquote ended; the fence cannot continue outside it.
      fence = null;
    }
    if (delimiter !== null) {
      previous = "";
      fence = { char: delimiter[2][0], len: delimiter[2].length, quote };
      // see scripts/drift-lint.ts § 16 — an info string after the opening fence is prose a reader can see.
      for (const hit of findRetiredStageSpellings(delimiter[3], false)) report(line, hit);
      continue;
    }
    const lineHits = findRetiredStageSpellings(text, false);
    for (const hit of lineHits) report(line, hit);
    // see scripts/drift-lint.ts § 16 — the rule, stated once: a line joins its predecessor only when the
    // predecessor is a paragraph line (not a heading, table row or fence) and the current line is not a
    // new block opener (a list marker `-`/`*`/`+`/`1.`/`1)` at any indentation, a heading, a fence or a
    // table row). Then it must also continue the same container: the same blockquote prefix, or — under a
    // quoted paragraph — no prefix at all, which is a lazy continuation; an opening quote after a plain
    // paragraph is a new block. The quote prefix is markup, so the inner line is classified: `> Phase 2`
    // followed by `> - 4 checks` is a new bullet, and `> ## Phase` followed by `> 4 checks` is two blocks.
    const inner = quoteless(text);
    const startsBlock = LIST_MARKER.test(inner) || BLOCK_OPENER.test(inner);
    const continues = quote === previousQuote || (quote === "" && previousQuote !== "");
    const joins = previousIsParagraph && !startsBlock && continues;
    if (previous !== "" && text.trim() !== "" && joins) {
      // see scripts/drift-lint.ts § 16 — recognize spans on the joined SOURCE (a Markdown code span may
      // cross one line break), with the boundary rendered as a space so a probe inside a straddling
      // span is still stripped.
      const MARKER = "\u0000";
      const render = (value: string): string =>
        decodeXmlEntities(
          value
            .replace(/(?<!`)(`+)([^`]*)\1(?!`)/g, (_match, _fence: string, inner: string) =>
              inner.split(MARKER).join(" ").replace(/\s+/g, " ").replace(PROBE_PATTERN, " "),
            )
            .replace(HTML_CODE, (_match, inner: string) =>
              inner.split(MARKER).join(" ").replace(/\s+/g, " ").replace(PROBE_PATTERN, " "),
            ),
        );
      const joinedRendered = render(`${quoteless(previous)}${MARKER}${quoteless(text)}`).split(MARKER).join(" ");
      // see scripts/drift-lint.ts § 16 — a hit is split only when neither standalone line *matches* it — a
      // substring test would hide a real `Phase 4` behind `SubPhase 4`.
      const previousHits = findRetiredStageSpellings(render(quoteless(previous)), false, false);
      const textHits = findRetiredStageSpellings(render(quoteless(text)), false, false);
      for (const hit of findRetiredStageSpellings(joinedRendered, false, false)) {
        if (lineHits.includes(hit)) continue;
        if (previousHits.includes(hit) || textHits.includes(hit)) continue;
        report(line, hit, " (split across the line break)");
      }
    }
    previous = text.trim() === "" ? "" : text;
    // see scripts/drift-lint.ts § 16 — a blank line ends the block, so nothing joins it; otherwise what
    // this line was decides whether the next one may.
    if (text.trim() === "") {
      previousQuote = "";
      previousIsParagraph = false;
    } else {
      previousQuote = quote;
      previousIsParagraph = !BARE_MARKER.test(inner) && !PARAGRAPH_BREAKER.test(inner);
    }
  }
}

export function checkRetiredStageNames(files: Array<{ rel: string; text: string }>): RetiredStageResult {
  const hits: string[] = [];
  for (const file of files) {
    const splitLines = (value: string): string[] => value.split(/\r\n|\n|\r/);
    if (/\.(?:svg|html)$/.test(file.rel)) {
      // see scripts/drift-lint.ts § 16 — diagram label text is literal text a reader sees: a backtick is a
      // character, and a probe in a label is prose.
      for (const segment of svgTextSegments(file.text)) {
        for (const hit of findRetiredStageSpellings(segment.text, false, false)) {
          hits.push(
            `Guard 16 retired-stage-name: ${file.rel}:${segment.line} "${hit}" - the iteration delivery has no stages 4-6; name the procedure instead`,
          );
        }
      }
      // see scripts/drift-lint.ts § 16 — an interactive page also carries ordinary HTML prose outside the
      // SVG. Comments, scripts, styles and the already-scanned SVG are blanked without moving a line; a
      // probe inside a `<code>` element is blanked the same way, across as many lines as it spans and in
      // place, so a block still names the line its text starts on.
      if (file.rel.endsWith(".html")) {
        const blank = (block: string): string => block.replace(/[^\n]/g, " ");
        const source = file.text
          .replace(/<!--[\s\S]*?-->/g, blank)
          .replace(/<script[\s\S]*?<\/script>/gi, blank)
          .replace(/<style[\s\S]*?<\/style>/gi, blank)
          .replace(/<svg[\s\S]*?<\/svg>/gi, blank)
          .replace(HTML_CODE, (whole: string, inner: string) => {
            // see scripts/drift-lint.ts § 16 — why: the element is rebuilt from the match bounds, not by
            // string replacement, so a body spelled inside the opening tag is not blanked by mistake and
            // a `$` sequence in the body cannot expand. The reader sees the body wrapped to one space per
            // source line break, so the probe matches folded whitespace; equal-length space runs keep
            // every later offset in place.
            const close = whole.lastIndexOf("</");
            const open = whole.slice(0, close - inner.length);
            const body = inner
              .replace(/\s*\n\s*/g, (gap: string) => " ".repeat(gap.length))
              .replace(PROBE_PATTERN, (probe: string) => " ".repeat(probe.length));
            return open + body + whole.slice(close);
          })
          // see scripts/drift-lint.ts § 16 — why: a `<br>` is a line break inside a block, which a reader
          // sees as whitespace, not as a block boundary.
          .replace(BR_ELEMENT, blank);
        // see scripts/drift-lint.ts § 16 — a reader sees a rendered block, not a source line: block tags
        // separate blocks, a line break or `<br>` between inline content renders as one space, and an
        // inline tag is dropped without inserting one (so `Pha<b>se</b> 4` renders `Phase 4`). `<button>`
        // is a boundary too: two buttons are separate controls, so `Open` + `Phase 4` never joins.
        // Each block is judged whole, on the one element list `BLOCK_TAG` also reads.
        const blockTag = BLOCK_ELEMENT;
        // see scripts/drift-lint.ts § 16 — the first character of the rendered text, so the diagnostic
        // names the line that text starts on rather than the line its opening tag sits on. Tag spans come
        // from the same quote-aware matcher as the SVG pass, so a `>` inside an attribute value cannot end
        // a tag early and leave its tail to be judged as prose on the tag's line.
        const firstContent = (slice: string): number => {
          let at = 0;
          for (const tag of slice.matchAll(TAG)) {
            const start = tag.index ?? 0;
            for (; at < start; at += 1) if (!/\s/.test(slice[at])) return at;
            at = start + tag[0].length;
          }
          for (; at < slice.length; at += 1) if (!/\s/.test(slice[at])) return at;
          return -1;
        };
        let cursor = 0;
        let line = 1;
        // see scripts/drift-lint.ts § 16 — why: every blanking step preserves length, and a code element
        // may swallow a line break, so the original page text is what maps an offset back to its source
        // line.
        const original = file.text;
        const lineAt = (index: number): number => {
          for (; cursor < index; cursor += 1) if (original[cursor] === "\n") line += 1;
          return line;
        };
        let at = 0;
        for (const match of source.matchAll(blockTag)) {
          const boundary = match.index ?? 0;
          const piece = source.slice(at, boundary);
          const start = firstContent(piece);
          if (start >= 0) {
            // see scripts/drift-lint.ts § 16 — collapsed whitespace is the rendered spacing; a backtick
            // is a character in HTML, so the block is literal text and only `<code>` exempts.
            const rendered = decodeXmlEntities(piece.replace(TAG, "").replace(/\s+/g, " "));
            for (const hit of findRetiredStageSpellings(rendered, false, false)) {
              hits.push(
                `Guard 16 retired-stage-name: ${file.rel}:${lineAt(at + start)} "${hit}" - the iteration delivery has no stages 4-6; name the procedure instead`,
              );
            }
          }
          at = boundary + match[0].length;
        }
        const tail = source.slice(at);
        const tailStart = firstContent(tail);
        if (tailStart >= 0) {
          const rendered = decodeXmlEntities(tail.replace(TAG, "").replace(/\s+/g, " "));
          for (const hit of findRetiredStageSpellings(rendered, false, false)) {
            hits.push(
              `Guard 16 retired-stage-name: ${file.rel}:${lineAt(at + tailStart)} "${hit}" - the iteration delivery has no stages 4-6; name the procedure instead`,
            );
          }
        }
      }
      continue;
    }
    if (file.rel.endsWith(".archify.json")) {
      // see scripts/drift-lint.ts § 16 — a diagram source holds display strings, not Markdown: a backtick
      // in a label is a character a reader sees, so the same string is judged literally here and in the
      // rendered SVG, and neither can exempt a probe the other reports. Character references decode once
      // before the literal match, like the SVG sibling.
      for (const value of jsonStringValues(file.text)) {
        for (const hit of findRetiredStageSpellings(decodeXmlEntities(value.text), false, false)) {
          hits.push(
            `Guard 16 retired-stage-name: ${file.rel}:${value.line} "${hit}" - the iteration delivery has no stages 4-6; name the procedure instead`,
          );
        }
      }
      continue;
    }
    const groups: Array<Array<{ text: string; line: number }>> = file.rel.endsWith(".json")
      ? jsonStringValues(file.text).map((value) => splitLines(value.text).map((text) => ({ text, line: value.line })))
      : [splitLines(file.text).map((text, index) => ({ text, line: index + 1 }))];
    for (const group of groups) scanProseRows(group, file.rel, hits);
  }
  return { filesScanned: files.length, hits };
}

/** see scripts/drift-lint.ts § 16 — Guard 16 corpus read: tracked files under the prompt roots, intersected
 * with the tracked set so an untracked scratch file cannot fail the scan.
 * Guard-or-clear-error: an unreadable file becomes one named row. */
export function readRetiredStageCorpus(
  repoRoot: string,
  tracked: Set<string>,
): {
  files: Array<{ rel: string; text: string }>;
  readFailures: string[];
} {
  const files: Array<{ rel: string; text: string }> = [];
  const readFailures: string[] = [];
  for (const rel of tracked) {
    const inRoot = RETIRED_STAGE_ROOTS.some((root) => rel.startsWith(root));
    if (!inRoot && !RETIRED_STAGE_FILES.some((name) => name === rel)) continue;
    if (!RETIRED_STAGE_EXTS.some((ext) => rel.endsWith(ext))) continue;
    // see scripts/drift-lint.ts § 16 — the diagram face is a direct `assets/*.svg`, `assets/*.html` or
    // `assets/*.archify.json` child (the static image, the interactive page and the source they are
    // generated from); a nested file is not the diagram face.
    if (rel.startsWith("assets/") && !/^assets\/[^/]+\.(?:svg|html|archify\.json)$/.test(rel)) continue;
    if (RETIRED_STAGE_EXEMPTS.some((root) => rel.startsWith(root))) continue;
    if (RETIRED_STAGE_OWN_PROCESS.some((root) => rel.startsWith(root))) continue;
    try {
      files.push({ rel, text: readFileSync(join(repoRoot, rel), "utf8") });
    } catch (error) {
      readFailures.push(`Guard 16 retired-stage-name corpus read: ${rel} - ${(error as Error).message}`);
    }
  }
  return { files, readFailures };
}

/** see scripts/drift-lint.ts § 11 — Advisory inventory of oversized test suites; this never contributes failure rows. */
export function findOversizedTestFiles(repoRoot: string): Array<{ file: string; lines: number }> {
  try {
    const candidates: string[] = [];
    const addTree = (dir: string, extensions: readonly string[]): void => {
      const visit = (current: string): void => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          if (entry.name === "node_modules" || entry.name === "dist") continue;
          const path = join(current, entry.name);
          if (entry.isDirectory()) visit(path);
          else if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext))) candidates.push(path);
        }
      };
      try {
        visit(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    };
    for (const pkg of readdirSync(join(repoRoot, "packages"), { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      for (const subdir of ["test", "src"]) addTree(join(repoRoot, "packages", pkg.name, subdir), [".test.ts"]);
    }
    addTree(join(repoRoot, "packages", "dsh", "tests"), [".spec.ts", ".spec.tsx"]);
    return candidates.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      const lines = text.split(/\r?\n/).length - (text.endsWith("\n") ? 1 : 0);
      return lines > 2000 ? [{ file: relative(repoRoot, file), lines }] : [];
    });
  } catch {
    return [];
  }
}

export const VERIFY_VERDICT_PARITY_FILES = [
  "skills/mgr/references/async-shadow-verification.md",
  "skills/mstar-roles/references/verifier.md",
  "skills/mstar-roles/references/verifier-methods.md",
  "skills/mstar-verification/references/shared/async-sidecar.md",
  "skills/mstar-verification/references/evaluation/blind-review.md",
  "skills/pm/references/acceptance.md",
  "skills/orche/references/anchor-prepare.md",
  "packages/cli/web-view/locale.ts",
] as const;

export const VERIFY_CADENCE_PARITY_FILES = [
  "packages/cli/web-view/locale.ts",
] as const;

export type VerifyVerdictsParityResult = {
  filesChecked: number;
  verdictsChecked: number;
  cadencesChecked: number;
  failures: string[];
};

function containsVerdictToken(text: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`).test(text);
}

/**
 * Guard 17 — verify verdicts and cadences parity: every token in
 * `VERIFICATION_VERDICTS` must appear as a bounded token in each core
 * verification file (including web-view locale chrome), and every token in
 * `VERIFICATION_CADENCES` must appear in `VERIFY_CADENCE_PARITY_FILES`.
 */
export function checkVerifyVerdictsParity(
  repoRoot: string,
  options?: {
    files?: readonly string[];
    verdicts?: readonly string[];
    cadenceFiles?: readonly string[];
    cadences?: readonly string[];
  },
): VerifyVerdictsParityResult {
  const files = options?.files ?? VERIFY_VERDICT_PARITY_FILES;
  const verdicts = options?.verdicts ?? VERIFICATION_VERDICTS;
  // see scripts/drift-lint.ts (Guard 17) - explicit `files` override without `cadenceFiles` checks verdict parity only.
  const cadenceFiles = options?.cadenceFiles ?? (options?.files ? [] : VERIFY_CADENCE_PARITY_FILES);
  const cadences = options?.cadences ?? VERIFICATION_CADENCES;
  const failures: string[] = [];
  const textCache = new Map<string, string | null>();
  const readParityFile = (rel: string, listName: string): string | null => {
    if (textCache.has(rel)) return textCache.get(rel)!;
    try {
      const text = readFileSync(join(repoRoot, rel), "utf8");
      textCache.set(rel, text);
      return text;
    } catch (error) {
      failures.push(
        `Guard 17 verify-verdicts-parity: ${rel} is missing or unreadable (${(error as Error).message}) - restore the file or update ${listName} in scripts/drift-lint.ts`,
      );
      textCache.set(rel, null);
      return null;
    }
  };
  for (const rel of files) {
    const text = readParityFile(rel, "VERIFY_VERDICT_PARITY_FILES");
    if (text === null) continue;
    const missing = verdicts.filter((verdict) => !containsVerdictToken(text, verdict));
    if (missing.length > 0) {
      failures.push(
        `Guard 17 verify-verdicts-parity: ${rel} omits VERIFICATION_VERDICTS token(s) ${missing
          .map((verdict) => `"${verdict}"`)
          .join(", ")} - add the missing verdict(s) to match packages/engine/src/domains/run/verification.ts`,
      );
    }
  }
  for (const rel of cadenceFiles) {
    const text = readParityFile(rel, "VERIFY_CADENCE_PARITY_FILES");
    if (text === null) continue;
    const missing = cadences.filter((cadence) => !containsVerdictToken(text, cadence));
    if (missing.length > 0) {
      failures.push(
        `Guard 17 verify-verdicts-parity: ${rel} omits VERIFICATION_CADENCES token(s) ${missing
          .map((cadence) => `"${cadence}"`)
          .join(", ")} - add the missing cadence(s) to match packages/engine/src/domains/run/verification.ts`,
      );
    }
  }
  return {
    filesChecked: files.length,
    verdictsChecked: verdicts.length,
    cadencesChecked: cadenceFiles.length > 0 ? cadences.length : 0,
    failures,
  };
}

export const ORCH_CARRIERS_DOC = "skills/orche/references/carriers.md";
export const ORCH_CHANNEL_READMES = ["README.md", "README_CN.md"] as const;

export type OrcheCarrierParityResult = {
  declaredCarriers: string[];
  readmesChecked: number;
  rowsChecked: number;
  failures: string[];
};

function updateSimpleFence(
  line: string,
  current: { char: string; len: number } | null,
): { char: string; len: number } | null {
  const match = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
  if (!match) return current;
  const marker = match[1];
  const rest = match[2];
  if (current === null) return { char: marker[0], len: marker.length };
  if (marker[0] === current.char && marker.length >= current.len && rest.trim() === "") return null;
  return current;
}

function normalizeCarrierName(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, "")
    .replace(/（[^）]*）/g, "")
    .replace(/[`*]/g, "")
    .trim()
    .toLowerCase();
}

/**
 * Parse declared `## <Carrier>` headings from `skills/orche/references/carriers.md`.
 */
export function parseDeclaredOrcheCarriers(markdown: string): string[] {
  const carriers: string[] = [];
  const seen = new Set<string>();
  let fence: { char: string; len: number } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const nextFence = updateSimpleFence(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence !== null) continue;
    const match = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (!match) continue;
    const id = normalizeCarrierName(match[1]);
    if (id !== "" && !seen.has(id)) {
      seen.add(id);
      carriers.push(id);
    }
  }
  return carriers;
}

function extractReadmeOrcheChannelSection(
  markdown: string,
): { found: boolean; rows: Array<{ line: number; cell: string; ids: string[] }> } {
  const lines = markdown.split(/\r?\n/);
  const headingRe = /^###\s+(?:Cross-Session\s+`orche`\s+Channels|跨会话\s+`orche`\s+渠道)\s*$/;
  let fence: { char: string; len: number } | null = null;
  let headingIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const nextFence = updateSimpleFence(lines[i], fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence !== null) continue;
    if (headingRe.test(lines[i].trim())) {
      headingIdx = i;
      break;
    }
  }
  if (headingIdx === -1) return { found: false, rows: [] };

  const tableLines: Array<{ line: number; text: string }> = [];
  for (let i = headingIdx + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === "") {
      if (tableLines.length > 0) break;
      continue;
    }
    if (/^#{1,6}\s+/.test(trimmed)) break;
    if (!trimmed.startsWith("|")) {
      if (tableLines.length > 0) break;
      continue;
    }
    tableLines.push({ line: i + 1, text: trimmed });
  }

  const rows: Array<{ line: number; cell: string; ids: string[] }> = [];
  // see scripts/drift-lint.ts § 18 — skip the header row and alignment separator row when present.
  const dataLines = tableLines.length >= 2 && /^\|[\s:-]+\|/.test(tableLines[1].text) ? tableLines.slice(2) : tableLines;
  for (const row of dataLines) {
    const cells = row.text.split("|").slice(1);
    const firstCell = (cells[0] ?? "").trim();
    const backticked = [...firstCell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim().toLowerCase()).filter(Boolean);
    const ids = backticked.length > 0 ? backticked : [normalizeCarrierName(firstCell)].filter(Boolean);
    rows.push({ line: row.line, cell: firstCell, ids });
  }
  return { found: true, rows };
}

/**
 * Guard 18 — `orche` carrier parity between `skills/orche/references/carriers.md`
 * and the `Cross-Session \`orche\` Channels` tables in `README.md` / `README_CN.md`.
 */
export function checkOrcheCarrierParity(
  repoRoot: string,
  options?: {
    carriersDoc?: string;
    readmes?: readonly string[];
  },
): OrcheCarrierParityResult {
  const carriersDoc = options?.carriersDoc ?? ORCH_CARRIERS_DOC;
  const readmes = options?.readmes ?? ORCH_CHANNEL_READMES;
  const failures: string[] = [];

  let carriersText: string;
  try {
    carriersText = readFileSync(join(repoRoot, carriersDoc), "utf8");
  } catch (error) {
    return {
      declaredCarriers: [],
      readmesChecked: 0,
      rowsChecked: 0,
      failures: [
        `Guard 18 orche-carrier-parity: ${carriersDoc} is missing or unreadable (${(error as Error).message}) - restore ${carriersDoc} so declared carriers can be checked`,
      ],
    };
  }

  const declaredCarriers = parseDeclaredOrcheCarriers(carriersText);
  if (declaredCarriers.length === 0) {
    return {
      declaredCarriers,
      readmesChecked: 0,
      rowsChecked: 0,
      failures: [
        `Guard 18 orche-carrier-parity: ${carriersDoc} declares no \`## <Carrier>\` headings - declare each supported carrier as a level-2 heading`,
      ],
    };
  }

  const declaredSet = new Set(declaredCarriers);
  let readmesChecked = 0;
  let rowsChecked = 0;

  for (const readme of readmes) {
    let text: string;
    try {
      text = readFileSync(join(repoRoot, readme), "utf8");
    } catch (error) {
      failures.push(
        `Guard 18 orche-carrier-parity: ${readme} is missing or unreadable (${(error as Error).message}) - restore ${readme} or update ORCH_CHANNEL_READMES in scripts/drift-lint.ts`,
      );
      continue;
    }
    readmesChecked += 1;
    const section = extractReadmeOrcheChannelSection(text);
    if (!section.found) {
      failures.push(
        `Guard 18 orche-carrier-parity: ${readme} is missing the \`### Cross-Session \`orche\` Channels\` / \`### 跨会话 \`orche\` 渠道\` heading - restore the section table matching ${carriersDoc}`,
      );
      continue;
    }
    if (section.rows.length === 0) {
      failures.push(
        `Guard 18 orche-carrier-parity: ${readme} has an empty \`orche\` channel table - populate rows matching ${carriersDoc} (${declaredCarriers.join(", ")})`,
      );
      continue;
    }

    const seenInReadme = new Map<string, number>();
    for (const row of section.rows) {
      rowsChecked += 1;
      if (row.ids.length === 0) {
        failures.push(
          `Guard 18 orche-carrier-parity: ${readme}:${row.line} has an empty channel cell - list a declared carrier from ${carriersDoc} (${declaredCarriers.join(", ")})`,
        );
        continue;
      }
      for (const id of row.ids) {
        if (!declaredSet.has(id)) {
          failures.push(
            `Guard 18 orche-carrier-parity: ${readme}:${row.line} lists undeclared carrier "${id}" (cell: ${row.cell}) - remove it or declare \`## ${id}\` in ${carriersDoc}`,
          );
          continue;
        }
        const prevLine = seenInReadme.get(id);
        if (prevLine !== undefined) {
          failures.push(
            `Guard 18 orche-carrier-parity: ${readme}:${row.line} duplicates carrier "${id}" (already listed on line ${prevLine}) - keep one entry per carrier matching ${carriersDoc}`,
          );
        } else {
          seenInReadme.set(id, row.line);
        }
      }
    }

    const missing = declaredCarriers.filter((id) => !seenInReadme.has(id));
    if (missing.length > 0) {
      failures.push(
        `Guard 18 orche-carrier-parity: ${readme} omits declared carrier(s) ${missing
          .map((id) => `"${id}"`)
          .join(", ")} from ${carriersDoc} - add the missing row(s) to the \`orche\` channel table`,
      );
    }
  }

  return { declaredCarriers, readmesChecked, rowsChecked, failures };
}

const PROPOSED_ADR_SOURCE_EXTS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".sh",
  ".bash",
  ".zsh",
  ".py",
  ".rs",
  ".go",
  ".css",
  ".html",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".md",
] as const;

const PROPOSED_ADR_EXCLUDED_FILE_RE = /\.(?:test|spec|generated)\.[^./]+$/i;
const PROPOSED_ADR_CHANGELOG_RE = /^CHANGELOG.*\.md$/i;
const PROPOSED_ADR_CITATION_RE = new RegExp(["docs", "adr", "proposed", "[A-Za-z0-9._/-]+\\.md"].join("\\/"), "g");

export type ProposedAdrCodeCitationResult = {
  filesScanned: number;
  citationsChecked: number;
  failures: string[];
};

function isExcludedProposedAdrSourceFile(rel: string): boolean {
  const normalized = rel.replace(/\\/g, "/");
  if (normalized === "scripts/drift-lint.ts") return true;
  const parts = normalized.split("/");
  if (parts.includes("dist") || parts.includes("node_modules")) return true;
  const name = parts[parts.length - 1] ?? "";
  if (PROPOSED_ADR_EXCLUDED_FILE_RE.test(name)) return true;
  if (PROPOSED_ADR_CHANGELOG_RE.test(name)) return true;
  return !PROPOSED_ADR_SOURCE_EXTS.some((ext) => name.endsWith(ext));
}

function collectProposedAdrScanFiles(repoRoot: string): { rootsFound: number; files: string[]; readFailures: string[] } {
  const files: string[] = [];
  const readFailures: string[] = [];
  let rootsFound = 0;

  const visit = (absDir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch (error) {
      readFailures.push(
        `Guard 19 proposed-adr-code-citation: failed to read directory ${relative(repoRoot, absDir)} (${(error as Error).message})`,
      );
      return;
    }
    for (const entry of entries) {
      const full = join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "dist" || entry.name === "node_modules") continue;
        visit(full);
      } else if (entry.isFile()) {
        const rel = relative(repoRoot, full).replace(/\\/g, "/");
        if (!isExcludedProposedAdrSourceFile(rel)) files.push(rel);
      }
    }
  };

  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    let pkgEntries: Dirent[] = [];
    try {
      pkgEntries = readdirSync(packagesDir, { withFileTypes: true });
      rootsFound += 1;
    } catch (error) {
      readFailures.push(`Guard 19 proposed-adr-code-citation: failed to read packages/ (${(error as Error).message})`);
    }
    for (const pkg of pkgEntries) {
      if (!pkg.isDirectory()) continue;
      const srcDir = join(packagesDir, pkg.name, "src");
      if (existsSync(srcDir) && statSync(srcDir).isDirectory()) visit(srcDir);
    }
  }

  const scriptsDir = join(repoRoot, "scripts");
  if (existsSync(scriptsDir) && statSync(scriptsDir).isDirectory()) {
    rootsFound += 1;
    visit(scriptsDir);
  }

  return { rootsFound, files: files.sort(), readFailures };
}

/**
 * Guard 19 — verify every `docs/adr/proposed/...md` path cited in non-test,
 * non-changelog code under `packages/*\/src/` and `scripts/` exists on disk.
 */
export function checkProposedAdrCodeCitations(repoRoot: string): ProposedAdrCodeCitationResult {
  const { rootsFound, files, readFailures } = collectProposedAdrScanFiles(repoRoot);
  if (rootsFound === 0) {
    return {
      filesScanned: 0,
      citationsChecked: 0,
      failures: [
        "Guard 19 proposed-adr-code-citation: neither packages/ nor scripts/ exists under repoRoot - run from the repository root",
      ],
    };
  }

  const failures: string[] = [...readFailures];
  let citationsChecked = 0;

  for (const rel of files) {
    let text: string;
    try {
      text = readFileSync(join(repoRoot, rel), "utf8");
    } catch (error) {
      failures.push(
        `Guard 19 proposed-adr-code-citation: failed to read ${rel} (${(error as Error).message}) - fix file permissions or remove the unreadable file`,
      );
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      PROPOSED_ADR_CITATION_RE.lastIndex = 0;
      for (const match of line.matchAll(PROPOSED_ADR_CITATION_RE)) {
        const cited = match[0];
        citationsChecked += 1;
        if (cited.split("/").includes("..")) {
          failures.push(
            `Guard 19 proposed-adr-code-citation: ${rel}:${i + 1} cites invalid path traversal "${cited}" - replace with a valid repo-relative ADR path`,
          );
          continue;
        }
        let isFile = false;
        try {
          isFile = statSync(join(repoRoot, cited)).isFile();
        } catch {
          isFile = false;
        }
        if (!isFile) {
          failures.push(
            `Guard 19 proposed-adr-code-citation: ${rel}:${i + 1} cites missing "${cited}" - update the citation to an existing docs/adr/ file or remove the stale pointer`,
          );
        }
      }
    }
  }

  return { filesScanned: files.length, citationsChecked, failures };
}

const USER_FACING_ROOT_DOCS = [
  "INSTALL.md",
  "README.md",
  "README_CN.md",
  "CONCEPTS.md",
  "docs/commands.md",
  "docs/runtime-reference.md",
  "docs/reusable-lint-workflow.md",
] as const;
const USER_FACING_PACKAGE_DOCS = ["README.md", "README.zh.md", "INSTALL.md"] as const;
const SHELL_FENCE_RE = /^\s*```(?:bash|sh|shell|zsh)\b/;
const FENCE_RE = /^\s*```/;
const INSTALLER_CLI_COMMANDS = ["init", "setup", "mcp"] as const;
const RETIRED_CLI_FLAGS: Readonly<Record<string, true>> = { "--discard-legacy": true };
const RETIRED_COMMAND_IDS: Readonly<Record<string, true>> = {
  "harness.scaffold": true,
  "path.resolve": true,
  "path.check": true,
  "plan.show": true,
  "plan.complete": true,
  "plan.bind": true,
  "session.recover": true,
  "workflow.register": true,
  "workflow.phase": true,
  "workflow.execution-policy": true,
  "iteration.register": true,
  "iteration.gate": true,
  "iteration.push-cadence": true,
  "worktree.check": true,
  "status.findings-cleanup": true,
  "status.tech-debt": true,
  "planboard.check": true,
  "workflow-note.coverage": true,
  "workflow-note.append": true,
  "skill.lint": true,
  "design-md.validate": true,
  "compound.validate": true,
  "dispatch.validate": true,
  "qc.validate-report": true,
  "plugin.validate": true,
};
export const TOOL_ADMISSION_MANIFEST = "scripts/tool-admission.manifest.json";
const USER_FACING_DSH_DOCS = [
  "packages/dsh/bundle/README.md",
  "packages/dsh/workflows/README.md",
] as const;

/** Derive admitted native host tool names from `scripts/tool-admission.manifest.json`.
 * Fails closed when the manifest is missing, unreadable, or malformed.
 * see scripts/tool-admission.manifest.json */
export function readNativeHostToolNames(
  repoRoot: string,
): { names: Set<string>; failures: string[] } {
  const manifestPath = join(repoRoot, TOOL_ADMISSION_MANIFEST);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    return {
      names: new Set(),
      failures: [
        `Guard 20 user-facing-doc-references: cannot read ${TOOL_ADMISSION_MANIFEST} (${(error as Error).message}) - restore the manifest to validate native host tools`,
      ],
    };
  }
  const records = (parsed as { records?: unknown } | null)?.records;
  if (!Array.isArray(records)) {
    return {
      names: new Set(),
      failures: [
        `Guard 20 user-facing-doc-references: ${TOOL_ADMISSION_MANIFEST} is missing a "records" array`,
      ],
    };
  }
  const names = new Set<string>();
  for (const record of records) {
    const id = (record as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || id.trim() === "") {
      return {
        names: new Set(),
        failures: [
          `Guard 20 user-facing-doc-references: ${TOOL_ADMISSION_MANIFEST} contains a record without a non-empty string "id"`,
        ],
      };
    }
    names.add(id);
  }
  return { names, failures: [] };
}

export type UserFacingDocReferenceResult = {
  filesScanned: number;
  cliCitationsChecked: number;
  mcpNamesChecked: number;
  commandIdsChecked: number;
  failures: string[];
};

function collectUserFacingDocFiles(repoRoot: string): { files: string[]; failures: string[] } {
  const files: string[] = [];
  const failures: string[] = [];
  for (const rel of USER_FACING_ROOT_DOCS) {
    if (existsSync(join(repoRoot, rel))) files.push(rel);
    else failures.push(`Guard 20 user-facing-doc-references: missing ${rel}`);
  }
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    failures.push("Guard 20 user-facing-doc-references: missing packages/ directory");
    return { files, failures };
  }
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of USER_FACING_PACKAGE_DOCS) {
      const rel = `packages/${entry.name}/${name}`;
      if (existsSync(join(repoRoot, rel))) files.push(rel);
    }
  }
  if (existsSync(join(repoRoot, "packages/dsh"))) {
    for (const rel of USER_FACING_DSH_DOCS) {
      if (existsSync(join(repoRoot, rel))) files.push(rel);
      else failures.push(`Guard 20 user-facing-doc-references: missing ${rel}`);
    }
    const dshDocsDir = join(repoRoot, "packages/dsh/docs");
    if (existsSync(dshDocsDir)) {
      for (const entry of readdirSync(dshDocsDir, { withFileTypes: true })) {
        if (entry.isFile() && /^DETAIL.*\.md$/.test(entry.name)) {
          files.push(`packages/dsh/docs/${entry.name}`);
        }
      }
    }
  }
  return { files: files.sort(), failures };
}

function maskInstallRetiredTable(rel: string, text: string): string {
  if (rel !== "INSTALL.md") return text;
  let inUpgradeSection = false;
  let inRetiredTable = false;
  return text.split(/\r?\n/).map((line) => {
    if (/^##\s+Upgrading from the 5-series\b/.test(line)) {
      inUpgradeSection = true;
      inRetiredTable = false;
      return line;
    }
    if (inUpgradeSection && /^##\s+/.test(line)) {
      inUpgradeSection = false;
      inRetiredTable = false;
      return line;
    }
    if (!inUpgradeSection) return line;
    if (/^\|\s*Retired \(5-series\)\s*\|\s*Current \(6-series\)\s*\|/.test(line)) {
      inRetiredTable = true;
      return "";
    }
    if (inRetiredTable && /^\s*\|/.test(line)) return "";
    inRetiredTable = false;
    return line;
  }).join("\n");
}

function hasNegatedMention(text: string, index: number): boolean {
  const prefix = text.slice(0, index);
  const suffix = text.slice(index, index + 80);
  return /(?<![\w-])(?:do not|never|not|no longer|without|removed|retired|retires|no)(?:\s+(?:use|using|call|run|cite|expose|reference|invoke|the|a|an|old|former|legacy|deprecated|tool|command|option|flag))*\s+$/i.test(prefix) ||
    /^`?[^`]*`?\s*(?:(?:is|are|was|were)\s+(?:not|never|no longer|removed|retired|retires)|(?:not|no longer|removed|retired|retires))\b/i.test(suffix);
}

function enclosingInlineCodeStart(text: string, index: number): number | null {
  const before = text.slice(0, index);
  if ((before.match(/`/g) ?? []).length % 2 === 0) return null;
  const open = before.lastIndexOf("`");
  return open >= 0 && text.indexOf("`", index) >= 0 ? open : null;
}

/**
 * Guard 20 — user-facing docs must cite live CLI commands, MCP family tools,
 * and dotted command ids. Historical migration material is excluded by scan
 * roots and by the explicit INSTALL 5-series retired-command table boundary.
 */
export function checkUserFacingDocReferences(
  repoRoot: string,
  opts: { cliCommands: Set<string>; binNames: string[] },
): UserFacingDocReferenceResult {
  const failures: string[] = [];
  let cliCitationsChecked = 0;
  let mcpNamesChecked = 0;
  let commandIdsChecked = 0;
  const guardCliCommands = new Set([...opts.cliCommands, ...INSTALLER_CLI_COMMANDS]);
  const nativeTools = readNativeHostToolNames(repoRoot);
  if (nativeTools.failures.length > 0) {
    return {
      filesScanned: 0,
      cliCitationsChecked: 0,
      mcpNamesChecked: 0,
      commandIdsChecked: 0,
      failures: nativeTools.failures,
    };
  }
  const mcpToolNames = new Set(
    [...RUNTIME_TOOL_PROFILE, ...MAINTENANCE_TOOL_PROFILE]
      .map((id) => `mstar_${id.split(".")[0]!.replace(/-/g, "_")}`),
  );
  // why: packages/dsh/workflows/README.md quotes thrown workflow error prefixes
  // like `mstar-audit-fanout missing args: ...`; derive those module names from disk.
  const dshWorkflowsDir = join(repoRoot, "packages/dsh/workflows");
  const dshWorkflowNames = existsSync(dshWorkflowsDir)
    ? new Set(
        readdirSync(dshWorkflowsDir, { withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
          .map((entry) => entry.name.slice(0, -".js".length)),
      )
    : undefined;
  const collection = collectUserFacingDocFiles(repoRoot);
  failures.push(...collection.failures);

  for (const rel of collection.files) {
    let text: string;
    try {
      text = readFileSync(join(repoRoot, rel), "utf8");
    } catch (error) {
      failures.push(`Guard 20 user-facing-doc-references: failed to read ${rel} (${(error as Error).message})`);
      continue;
    }
    const lines = maskInstallRetiredTable(rel, text).split(/\r?\n/);
    let inShellFence = false;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      const trimmed = line.trim();
      if (FENCE_RE.test(trimmed)) {
        inShellFence = SHELL_FENCE_RE.test(trimmed);
        continue;
      }
      const normalized = line.replace(/\bnpx\s+(?:-y\s+)?(["']?)@mstar-harness\/cli(?:@[^\s"'`]+)?\1/g, "mstar");
      const citationTexts = inShellFence
        ? normalized.trim().replace(/^\$\s+/, "").split(/\s*(?:&&|\|\||;|\||&)\s*/)
        : [normalized];
      for (const command of citationTexts) {
        const citationText = inShellFence ? `\`${command.trim().replace(/^sudo\s+/, "")}\`` : command;
        const cited = checkCliCitationsInText(rel, citationText, {
          cliCommands: guardCliCommands,
          binNames: opts.binNames,
          lineBase: index,
          nonBinPrefixes: rel === "packages/dsh/workflows/README.md" ? dshWorkflowNames : undefined,
        });
        cliCitationsChecked += cited.cliCitationsChecked;
        failures.push(...cited.failures.map((row) => row.replace(" citation references ", " references ")));
      }

      for (const match of normalized.matchAll(/`(?:mcp__mstar__)?(mstar_[a-z0-9_]+)(?:\s+[^`]*)?`/g)) {
        const name = match[1]!;
        mcpNamesChecked += 1;
        if (!hasNegatedMention(normalized, match.index ?? 0) && !mcpToolNames.has(name) && !nativeTools.names.has(name)) {
          failures.push(`${rel}:${index + 1} references unknown MCP tool "${name}"`);
        }
      }
      for (const match of normalized.matchAll(/`([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+)(?:\s+[^`]*)?`/g)) {
        const id = match[1]!;
        commandIdsChecked += 1;
        if (Object.hasOwn(RETIRED_COMMAND_IDS, id)) {
          failures.push(`${rel}:${index + 1} references retired command id "${id}"`);
        }
      }
      for (const flag of Object.keys(RETIRED_CLI_FLAGS)) {
        const flagIndex = normalized.indexOf(flag);
        if (flagIndex < 0) continue;
        const openingBacktick = enclosingInlineCodeStart(normalized, flagIndex);
        if (!hasNegatedMention(normalized, openingBacktick ?? flagIndex)) {
          failures.push(`${rel}:${index + 1} references retired CLI flag "${flag}"`);
        }
      }
    }
  }

  return {
    filesScanned: collection.files.length,
    cliCitationsChecked,
    mcpNamesChecked,
    commandIdsChecked,
    failures,
  };
}

export const DISPATCH_MATRIX_DOC = "skills/mstar-dispatch-gates/SKILL.md";

export type DispatchMatrixParityResult = {
  identitiesChecked: number;
  leafRoleCount: number;
  failures: string[];
};

function splitMarkdownTableRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      current += ch;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  if (cells.length > 0 && cells[0] === "") cells.shift();
  if (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

function normalizeDispatchMatrixIdentity(cell: string): string {
  const leadingBacktick = cell.match(/^\s*`([^`]+)`/);
  const raw = leadingBacktick
    ? leadingBacktick[1]!
    : cell
        .replace(/\*?\([^)]*\)\*?/g, "")
        .replace(/（[^）]*）/g, "")
        .split("/")[0] ?? "";
  return raw.replace(/[`*]/g, "").trim().toLowerCase().replace(/\s*\+\s*/g, "+");
}

function extractDispatchMatrixTable(
  markdown: string,
): { found: boolean; header: string[]; rows: Array<{ line: number; cells: string[] }> } {
  const lines = markdown.split(/\r?\n/);
  const headingRe = /^##\s+Layer\s+0\s+identity\s*×\s*permission\s+matrix\b/i;
  let fence: { char: string; len: number } | null = null;
  let headingIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const nextFence = updateSimpleFence(lines[i]!, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence !== null) continue;
    if (headingRe.test(lines[i]!.trim())) {
      headingIdx = i;
      break;
    }
  }
  if (headingIdx === -1) return { found: false, header: [], rows: [] };

  const tableLines: Array<{ line: number; text: string }> = [];
  for (let i = headingIdx + 1; i < lines.length; i += 1) {
    const nextFence = updateSimpleFence(lines[i]!, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      if (tableLines.length > 0) break;
      continue;
    }
    if (fence !== null) continue;
    const trimmed = lines[i]!.trim();
    if (trimmed === "") {
      if (tableLines.length > 0) break;
      continue;
    }
    if (/^#{1,6}\s+/.test(trimmed)) break;
    if (!trimmed.startsWith("|")) {
      if (tableLines.length > 0) break;
      continue;
    }
    tableLines.push({ line: i + 1, text: trimmed });
  }
  if (tableLines.length < 2) return { found: true, header: [], rows: [] };
  const hasSeparator = /^\|[\s:-]+\|/.test(tableLines[1]!.text);
  const header = splitMarkdownTableRow(tableLines[0]!.text);
  const dataLines = hasSeparator ? tableLines.slice(2) : tableLines.slice(1);
  return {
    found: true,
    header,
    rows: dataLines.map((row) => ({ line: row.line, cells: splitMarkdownTableRow(row.text) })),
  };
}

/**
 * Guard 21 — dispatch matrix parity between `DISPATCH_MATRIX` /
 * `CANONICAL_ROLE_IDS` in `packages/engine/src/kernel/contracts.ts` and the
 * `## Layer 0 identity × permission matrix` table in
 * `skills/mstar-dispatch-gates/SKILL.md`.
 */
export function checkDispatchMatrixParity(
  repoRoot: string,
  options?: {
    docPath?: string;
    matrix?: Readonly<Record<string, readonly string[]>>;
    canonicalRoleIds?: readonly string[];
  },
): DispatchMatrixParityResult {
  const docPath = options?.docPath ?? DISPATCH_MATRIX_DOC;
  const matrix = options?.matrix ?? DISPATCH_MATRIX;
  const canonicalRoleIds = options?.canonicalRoleIds ?? CANONICAL_ROLE_IDS;
  const canonicalRoleSet = new Set(canonicalRoleIds);
  const expectedIdentities = Object.keys(matrix).filter((id) => !canonicalRoleSet.has(id));
  const expectedLeafCount = canonicalRoleIds.length;
  const recovery = `align ${docPath} with DISPATCH_MATRIX and CANONICAL_ROLE_IDS in packages/engine/src/kernel/contracts.ts`;

  let text: string;
  try {
    text = readFileSync(join(repoRoot, docPath), "utf8");
  } catch (error) {
    return {
      identitiesChecked: 0,
      leafRoleCount: expectedLeafCount,
      failures: [
        `Guard 21 dispatch-matrix-parity: ${docPath} is missing or unreadable (${(error as Error).message}) - restore ${docPath} so matrix parity can be checked`,
      ],
    };
  }

  const table = extractDispatchMatrixTable(text);
  if (!table.found) {
    return {
      identitiesChecked: 0,
      leafRoleCount: expectedLeafCount,
      failures: [
        `Guard 21 dispatch-matrix-parity: ${docPath} is missing the \`## Layer 0 identity × permission matrix\` heading - ${recovery}`,
      ],
    };
  }
  if (table.header.length === 0 || table.rows.length === 0) {
    return {
      identitiesChecked: 0,
      leafRoleCount: expectedLeafCount,
      failures: [
        `Guard 21 dispatch-matrix-parity: ${docPath} has a missing or empty Layer 0 matrix table - ${recovery}`,
      ],
    };
  }

  const identityCol = table.header.findIndex((h) => h.toLowerCase() === "identity");
  const dispatchCol = table.header.findIndex((h) => h.toLowerCase() === "may launch / dispatch");
  const failures: string[] = [];
  if (identityCol === -1) {
    failures.push(
      `Guard 21 dispatch-matrix-parity: ${docPath} matrix table is missing the "Identity" column - ${recovery}`,
    );
  }
  if (dispatchCol === -1) {
    failures.push(
      `Guard 21 dispatch-matrix-parity: ${docPath} matrix table is missing the "May launch / dispatch" column - ${recovery}`,
    );
  }
  if (failures.length > 0) {
    return { identitiesChecked: 0, leafRoleCount: expectedLeafCount, failures };
  }

  const rowsByIdentity = new Map<string, { line: number; dispatchCell: string }>();
  for (const row of table.rows) {
    const id = normalizeDispatchMatrixIdentity(row.cells[identityCol] ?? "");
    if (id === "") continue;
    const prev = rowsByIdentity.get(id);
    if (prev !== undefined) {
      failures.push(
        `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} duplicates row for identity "${id}" (already on line ${prev.line}) - keep one row per identity and ${recovery}`,
      );
      continue;
    }
    rowsByIdentity.set(id, { line: row.line, dispatchCell: row.cells[dispatchCol] ?? "" });
  }

  const expectedIdentitySet = new Set(expectedIdentities);
  for (const [identity, row] of rowsByIdentity) {
    if (!expectedIdentitySet.has(identity)) {
      failures.push(
        `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} documents unexpected row for identity "${identity}" not in DISPATCH_MATRIX - remove the row or ${recovery}`,
      );
    }
  }

  const stripParentheticalNotes = (value: string): string => {
    let result = value;
    let prev: string;
    do {
      prev = result;
      result = result.replace(/\([^()]*\)/g, " ");
    } while (result !== prev);
    return result;
  };
  const explicitPlusGrantRe = /\+\s*`?([A-Za-z][A-Za-z0-9_-]*(?:\+[A-Za-z0-9_-]+)*)`?/g;
  const grantsMgrRe = /\+\s*`?mgr`?(?![A-Za-z0-9_-])/i;
  const negatesMgrRe = /\b(?:not|no|excluding)\s+`?mgr`?(?![A-Za-z0-9_-])/i;
  const mentionsMgrRe = /(?<![A-Za-z0-9_-])`?mgr`?(?![A-Za-z0-9_-])/i;
  const canonicalRolesRe = /\b(\d+)\s+canonical\s+leaf\s+roles?\b/gi;
  const anyCanonicalRolesRe = /\bcanonical\s+leaf\s+roles?\b/i;

  let identitiesChecked = 0;
  for (const identity of expectedIdentities) {
    const row = rowsByIdentity.get(identity);
    if (!row) {
      failures.push(
        `Guard 21 dispatch-matrix-parity: ${docPath} is missing row for DISPATCH_MATRIX identity "${identity}" - ${recovery}`,
      );
      continue;
    }
    identitiesChecked += 1;
    const allowedTargets = matrix[identity] ?? [];
    const cell = row.dispatchCell;
    const cellWithoutParens = stripParentheticalNotes(cell);
    for (const grantMatch of cellWithoutParens.matchAll(explicitPlusGrantRe)) {
      const target = grantMatch[1] ?? "";
      if (target === "" || target.toLowerCase() === "mgr") continue;
      if (!canonicalRoleSet.has(target) && !allowedTargets.includes(target)) {
        failures.push(
          `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" claims "+ ${target}", which is not a canonical leaf role or allowed target in DISPATCH_MATRIX - ${recovery}`,
        );
      }
    }
    const cellGrantsMgr = grantsMgrRe.test(cellWithoutParens);
    const cellNegatesMgr = negatesMgrRe.test(cell);
    const cellMentionsMgr = mentionsMgrRe.test(cell);

    if (allowedTargets.length === 0) {
      if (!/\bnone\b/i.test(cell)) {
        failures.push(
          `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" must declare "none" (DISPATCH_MATRIX allows 0 targets) - ${recovery}`,
        );
      }
      if (anyCanonicalRolesRe.test(cell)) {
        failures.push(
          `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" claims canonical leaf roles, but DISPATCH_MATRIX allows 0 targets - ${recovery}`,
        );
      }
      if (cellGrantsMgr) {
        failures.push(
          `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" claims "+ mgr", but DISPATCH_MATRIX allows 0 targets - ${recovery}`,
        );
      }
      continue;
    }

    const allowsAllCanonical =
      expectedLeafCount > 0 && canonicalRoleIds.every((roleId) => allowedTargets.includes(roleId));
    if (allowsAllCanonical) {
      const countMatches = [...cell.matchAll(canonicalRolesRe)];
      if (countMatches.length === 0) {
        failures.push(
          `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" must declare "${expectedLeafCount} canonical leaf roles" to match DISPATCH_MATRIX - ${recovery}`,
        );
      } else {
        for (const match of countMatches) {
          const declaredCount = Number(match[1]);
          if (declaredCount !== expectedLeafCount) {
            failures.push(
              `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" declares "${match[0]}", but CANONICAL_ROLE_IDS has ${expectedLeafCount} entries - ${recovery}`,
            );
          }
        }
      }
    } else if (anyCanonicalRolesRe.test(cell)) {
      const allowedLeafCount = canonicalRoleIds.filter((roleId) => allowedTargets.includes(roleId)).length;
      failures.push(
        `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" claims canonical leaf roles, but DISPATCH_MATRIX allows only ${allowedLeafCount} of ${expectedLeafCount} canonical leaf roles - ${recovery}`,
      );
    }

    const allowsMgr = allowedTargets.includes("mgr");
    if (allowsMgr) {
      if (!cellGrantsMgr || cellNegatesMgr) {
        failures.push(
          `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" must allow "+ \`mgr\`" without negating it to match DISPATCH_MATRIX - ${recovery}`,
        );
      }
    } else if (cellGrantsMgr) {
      failures.push(
        `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" claims "+ mgr", but DISPATCH_MATRIX does not allow "mgr" - ${recovery}`,
      );
    } else if (cellMentionsMgr && !cellNegatesMgr) {
      failures.push(
        `Guard 21 dispatch-matrix-parity: ${docPath}:${row.line} row "${identity}" mentions "mgr" without negating it, but DISPATCH_MATRIX does not allow "mgr" - ${recovery}`,
      );
    }
  }

  return { identitiesChecked, leafRoleCount: expectedLeafCount, failures };
}

export type RetiredTerminologyRule = {
  id: string;
  pattern: RegExp;
  replacement: string;
};

/** Glossary citations (`retired "Layer 2 issues"`) are excluded from `layer-2-issue`. */
export const RETIRED_TERMINOLOGY_RULES: readonly RetiredTerminologyRule[] = [
  {
    id: "middle-layer",
    pattern: /\bmiddle-layer\b/i,
    replacement: "non-delivery orchestration lead (or mgr)",
  },
  {
    id: "layer-2-issue",
    pattern: /(?<!\bretired\s")(?<!\bretired\s`)\bLayer[\s-]+2\s+(?:plan-scoped\s+)?issues?\b/i,
    replacement: "plan-scoped issues",
  },
  {
    id: "pm-iteration-identity",
    pattern: /`?\bpm-iteration\b`?\s+identity\b/i,
    replacement: "pm identity via the pm-iteration entry",
  },
  {
    id: "closure-lead",
    pattern: /\bClosure:\s*`?lead`?\b/i,
    replacement: "Closure: layer0",
  },
];

export type TerminologyConsistencyResult = {
  filesScanned: number;
  failures: string[];
};

const TERMINOLOGY_SINGLE_DOCS = [
  "CONCEPTS.md",
  "README.md",
  "README_CN.md",
  "INSTALL.md",
  "docs/runtime-reference.md",
] as const;

function isExcludedTerminologyPath(relPath: string): boolean {
  if (excludedMarkdown(relPath)) return true;
  const base = relPath.split("/").pop() ?? "";
  if (/^CHANGELOG/i.test(base)) return true;
  if (relPath.startsWith(".changes/")) return true;
  if (relPath.startsWith("docs/adr/")) return true;
  if (/^docs\/migration-[^/]*\.md$/i.test(relPath)) return true;
  return false;
}

function collectTerminologyFiles(repoRoot: string): string[] {
  const collected = new Set<string>();
  const walkDir = (relDir: string, exts: readonly string[]): void => {
    const absDir = join(repoRoot, relDir);
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!exts.some((ext) => entry.name.endsWith(ext))) continue;
      const rel = relative(repoRoot, join(entry.parentPath, entry.name)).replaceAll("\\", "/");
      if (!isExcludedTerminologyPath(rel)) collected.add(rel);
    }
  };

  walkDir("skills", [".md"]);
  walkDir("rules", [".md", ".mdc"]);
  walkDir("docs/specs", [".md"]);
  for (const rel of TERMINOLOGY_SINGLE_DOCS) {
    if (isExcludedTerminologyPath(rel)) continue;
    try {
      if (lstatSync(join(repoRoot, rel)).isFile()) collected.add(rel);
    } catch {
      continue;
    }
  }
  return [...collected].sort();
}

/**
 * Guard 22 — active skills and docs must use canonical identity/entry terms
 * defined in `CONCEPTS.md` instead of retired labels.
 */
export function checkTerminologyConsistency(
  repoRoot: string,
  options?: { rules?: readonly RetiredTerminologyRule[] },
): TerminologyConsistencyResult {
  const rules = options?.rules ?? RETIRED_TERMINOLOGY_RULES;
  const files = collectTerminologyFiles(repoRoot);
  const failures: string[] = [];

  for (const rel of files) {
    const lines = readFileSync(join(repoRoot, rel), "utf8").split(/\r\n|\r|\n/);
    let inRetiredTermsSection = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (rel === "CONCEPTS.md") {
        const trimmed = line.trim();
        if (/^###\s+Retired terms\s*$/i.test(trimmed)) {
          inRetiredTermsSection = true;
          continue;
        }
        if (inRetiredTermsSection && /^#{1,3}\s+/.test(trimmed)) {
          inRetiredTermsSection = false;
        }
        if (inRetiredTermsSection) continue;
      }
      for (const rule of rules) {
        const hit = rule.pattern.exec(line)?.[0] ?? null;
        if (hit !== null) {
          failures.push(
            `Guard 22 terminology: ${rel}:${i + 1} [${rule.id}] "${hit}" - use ${rule.replacement} (see CONCEPTS.md § Identity and entry vocabulary)`,
          );
        }
      }
    }
  }

  return { filesScanned: files.length, failures };
}

/* see scripts/drift-lint.ts § 23 — roots scanned for retired CLI/store instructions. */
export const RETIRED_CLI_STORE_ROOTS = [
  "skills/",
  "rules/",
  "agents/",
  "agy/agents/",
  "codex/agents/",
  "commands/",
  ".agents/skills/",
  "packages/opencode-v2/agents/",
] as const;
const RETIRED_CLI_STORE_FILES = ["scripts/package-qoder-plugin.ts", "hooks/hooks.json"] as const;
const RETIRED_CLI_STORE_DATABASE = /\bstore\.db\b/g;
/* see skills/mstar-harness-core/references/execution-contract.md — retirement and negation clauses exempt explicit warnings. */
const RETIRED_CLI_STORE_PREFIX_NEGATION = [
  /(?:已彻底退役|已退役|已废弃|已移除|不再使用|不再写入|不要使用|不要写入|不得使用|不得写入|禁止使用|禁止写入|严禁直写|严禁写入|不得直写|不要直写)\s*`?$/,
  /\b(?:do not|don't|never|must not|should not|no longer|not|without|removed|retired|deprecated|legacy|former)\b(?:\s+(?:use|using|call|run|cite|expose|reference|invoke|write|writing|edit|directly|to|the|a|an|old|former|legacy|deprecated|tool|command|option|flag|flow|rows)\b)*\s*`?$/i,
  /\brefus(?:e|es|ed|ing)\b(?:\s+[\w/-]+){0,8}\s*(?:—|–|---|--)\s*`?$/i,
] as const;
const RETIRED_CLI_STORE_SUFFIX_RETIREMENT = [
  /^\s*`?[^,，。；;\n]{0,20}(?:已彻底退役|已退役|已废弃|已移除|彻底退役|不再存在|不再使用|不再写入)/,
  /^\s*`?[^,.;，\n]{0,30}?(?:(?:is|are|was|were)\s+(?:no longer|removed|retired|deprecated|legacy)|(?:no longer|removed|retired|retires|deprecated)\b)/i,
] as const;

export interface RetiredCliStoreResult {
  filesScanned: number;
  failures: string[];
}

/* see scripts/drift-lint.ts § 23 — Guard 23 corpus read: active roots tolerate a missing directory. */
export function readRetiredCliStoreCorpus(repoRoot: string): {
  files: Array<{ rel: string; text: string }>;
  readFailures: string[];
} {
  const files: Array<{ rel: string; text: string }> = [];
  const readFailures: string[] = [];
  const addFile = (rel: string): void => {
    try {
      files.push({ rel, text: readFileSync(join(repoRoot, rel), "utf8") });
    } catch (error) {
      readFailures.push(`Guard 23 retired-CLI/store corpus read: ${rel} - ${(error as Error).message}`);
    }
  };
  const walk = (relDir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(repoRoot, relDir), { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      readFailures.push(`Guard 23 retired-CLI/store corpus read: ${relDir} - ${(error as Error).message}`);
      return;
    }
    for (const entry of entries) {
      const rel = `${relDir}${entry.name}`;
      if (entry.isDirectory()) walk(`${rel}/`);
      else if (entry.isFile() && /\.(?:md|mdc|toml)$/.test(entry.name)) addFile(rel);
    }
  };
  for (const rootDir of RETIRED_CLI_STORE_ROOTS) walk(rootDir);
  for (const rel of RETIRED_CLI_STORE_FILES) {
    if (existsSync(join(repoRoot, rel))) addFile(rel);
  }
  return { files, readFailures };
}

/* see scripts/drift-lint.ts § 23 — Guard 23 flags active retired hits and accepts clause-local retirement or negation. */
export function checkRetiredCliStoreInstructions(corpus: {
  files: Array<{ rel: string; text: string }>;
}): RetiredCliStoreResult {
  const failures: string[] = [];
  for (const file of corpus.files) {
    const lines = file.text.split(/\r\n|\r|\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const hits = [
        ...[...line.matchAll(RETIRED_CLI_COMMAND)].map((match) => ({
          kind: "command" as const,
          hit: match[0],
          index: match.index ?? 0,
        })),
        ...[...line.matchAll(RETIRED_CLI_STORE_DATABASE)].map((match) => ({
          kind: "store" as const,
          hit: match[0],
          index: match.index ?? 0,
        })),
      ].sort((a, b) => a.index - b.index);
      for (const { kind, hit, index } of hits) {
        const clausePrefix = line.slice(0, index).split(/[;|,，。]|\.\s/).pop() ?? "";
        // see scripts/drift-lint.ts (Guard 23) — drop through the last earlier live CLI command token so its own negation
        // cannot exempt the hit, while a later negation still targets the hit.
        const liveMatches = [...clausePrefix.matchAll(/(?<![\w-])mstar(?:-harness)?\b/g)];
        const lastLive = liveMatches.at(-1);
        const localPrefix = lastLive === undefined
          ? clausePrefix
          : clausePrefix.slice((lastLive.index ?? 0) + lastLive[0].length);
        const suffix = line.slice(index + hit.length);
        const exempt =
          RETIRED_CLI_STORE_PREFIX_NEGATION.some((pattern) => pattern.test(localPrefix)) ||
          RETIRED_CLI_STORE_SUFFIX_RETIREMENT.some((pattern) => pattern.test(suffix));
        if (exempt) continue;
        failures.push(
          kind === "command"
            ? `Guard 23 retired CLI instruction: ${file.rel}:${i + 1} "${hit}" - use mstar run, mstar status snapshot, or the live CLI inventory`
            : `Guard 23 retired store authority: ${file.rel}:${i + 1} "${hit}" - use {RUNS_DIR}/<run-id>/ledger.json or {PLAN_DIR}`,
        );
      }
    }
  }
  return { filesScanned: corpus.files.length, failures };
}

/* see skills/mstar-roles/references/capability-declarations.json — task-selected targets excluded from role preset menus. */
const ROLE_PRESET_EXCLUDED_TARGETS = new Set([
  "mstar-harness-core",
  "mstar-dispatch-gates",
  "mstar-host",
  "mstar-roles",
]);
const ROLE_PRESET_CAPABILITIES = "skills/mstar-roles/references/capability-declarations.json";
const ROLE_PRESET_ROLES_SKILL = "skills/mstar-roles/SKILL.md";
const ROLE_PRESET_REQUEST_KINDS = "skills/drt/references/closure-and-request-kinds.md";
const ROLE_PRESET_SKILL = /^mstar-[a-z0-9-]+/;

type RolePresetDeclaration = {
  role_id?: string;
  load_class?: string;
  target?: string;
};

type RolePresetDeclarations = {
  roleOwnedPrefix?: string;
  declarations?: RolePresetDeclaration[];
  requestKinds?: Record<string, { roleId?: string; triggers?: string[] }>;
};

function rolePresetBackticks(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]!.trim());
}

function stripRolePresetExclusions(text: string): string {
  return text.replace(/\([^)]*(?:not\b|except\b|excluding\b|without\b|不含|除)[^)]*\)/gi, "");
}

function rolePresetSkillNames(text: string): string[] {
  return rolePresetBackticks(text).flatMap((token) => {
    const match = ROLE_PRESET_SKILL.exec(token);
    return match === null ? [] : [match[0]];
  });
}

function rolePresetCompare(
  rel: string,
  label: string,
  expected: Set<string>,
  actual: Set<string>,
  failures: string[],
): void {
  const expectedSet = new Set([...expected].filter((skill) => !ROLE_PRESET_EXCLUDED_TARGETS.has(skill)));
  const actualSet = new Set([...actual].filter((skill) => !ROLE_PRESET_EXCLUDED_TARGETS.has(skill)));
  const missing = [...expectedSet].filter((skill) => !actualSet.has(skill)).sort();
  const extra = [...actualSet].filter((skill) => !expectedSet.has(skill)).sort();
  if (missing.length > 0) {
    failures.push(`Guard 24 role preset parity: ${rel} ${label} missing ${missing.join(", ")}`);
  }
  if (extra.length > 0) {
    failures.push(`Guard 24 role preset parity: ${rel} ${label} unexpected ${extra.join(", ")}`);
  }
}

function parseRolePresetRows(markdown: string): Array<{ roles: string[]; menu: Set<string> }> {
  const rows: Array<{ roles: string[]; menu: Set<string> }> = [];
  let inSection = false;
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^###\s+Role\b.*skill presets/i.test(trimmed)) {
      inSection = true;
      continue;
    }
    if (inSection && /^#{1,3}\s+/.test(trimmed)) {
      inSection = false;
      continue;
    }
    if (!inSection || !trimmed.startsWith("|")) continue;
    if (/^\|[\s\-:|]+\|$/.test(trimmed)) continue;
    const cells = trimmed
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length < 2 || /^role$/i.test(cells[0]!)) continue;
    const roles = rolePresetBackticks(cells[0]!);
    const menuCell = stripRolePresetExclusions(cells[1]!);
    rows.push({
      roles: roles.length > 0 ? roles : cells[0]!.split(",").map((role) => role.trim()).filter(Boolean),
      menu: new Set(rolePresetSkillNames(menuCell)),
    });
  }
  return rows;
}

function rolePresetSection(markdown: string): string | null {
  const lines = markdown.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (/^##\s+Skill Preset\b/i.test(trimmed)) {
      start = i + 1;
      continue;
    }
    if (start !== -1 && /^#{1,2}\s+/.test(trimmed)) {
      return lines.slice(start, i).join("\n");
    }
  }
  return start === -1 ? null : lines.slice(start).join("\n");
}

function parseRequestKinds(markdown: string): Map<string, { roleId: string; triggers: string[] }> {
  const kinds = new Map<string, { roleId: string; triggers: string[] }>();
  let inSection = false;
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^##\s+(?:Request kinds|Prototype and verifier triggers)\b/i.test(trimmed)) {
      inSection = true;
      continue;
    }
    if (inSection && /^#{1,2}\s+/.test(trimmed)) {
      inSection = false;
      continue;
    }
    if (!inSection || !trimmed.startsWith("- ")) continue;
    const match = /^-\s+(.*?)\s*(?:→|->)\s*(.*)$/.exec(trimmed);
    if (match === null) continue;
    const left = rolePresetBackticks(match[1]!);
    const right = match[2]!.trim();
    const leadingRole = /^`([^`]+)`/.exec(right);
    const roleId = (leadingRole?.[1] ?? rolePresetBackticks(right)[0] ?? "").trim();
    const triggers: string[] = [];
    let rest = leadingRole === null ? "" : right.slice(leadingRole[0].length);
    for (;;) {
      const plus = /^\s*\+\s*`([^`]+)`/.exec(rest);
      if (plus === null) break;
      triggers.push(plus[1]!.trim());
      rest = rest.slice(plus[0].length);
    }
    for (const kind of left) kinds.set(kind, { roleId, triggers });
  }
  return kinds;
}

/* see scripts/drift-lint.ts § 24 — Guard 24 compares role preset docs against capability-declarations.json. */
export function checkRolePresetParity(repoRoot: string): {
  filesScanned: number;
  failures: string[];
} {
  const failures: string[] = [];
  let filesScanned = 0;
  let declarations: RolePresetDeclarations;
  try {
    declarations = JSON.parse(readFileSync(join(repoRoot, ROLE_PRESET_CAPABILITIES), "utf8")) as RolePresetDeclarations;
    filesScanned += 1;
  } catch (error) {
    return {
      filesScanned,
      failures: [`Guard 24 role preset parity: cannot read ${ROLE_PRESET_CAPABILITIES} - ${(error as Error).message}`],
    };
  }

  const roleOwnedPrefix = typeof declarations.roleOwnedPrefix === "string" ? declarations.roleOwnedPrefix : "references/";
  const expectedByRole = new Map<string, Set<string>>();
  const roleRefByRole = new Map<string, string>();
  const identityOwnedRefs = new Set<string>();
  for (const row of declarations.declarations ?? []) {
    const roleId = typeof row.role_id === "string" ? row.role_id : "";
    const target = typeof row.target === "string" ? row.target : "";
    if (roleId === "" || target === "") continue;
    if (row.load_class === "task-selected" && target.startsWith("mstar-") && !ROLE_PRESET_EXCLUDED_TARGETS.has(target)) {
      let expected = expectedByRole.get(roleId);
      if (expected === undefined) {
        expected = new Set();
        expectedByRole.set(roleId, expected);
      }
      expected.add(target);
    }
    if (
      row.load_class === "identity-owned" &&
      target.startsWith(roleOwnedPrefix) &&
      !target.startsWith(`${roleOwnedPrefix}_shared/`)
    ) {
      identityOwnedRefs.add(target);
      if (!roleRefByRole.has(roleId)) roleRefByRole.set(roleId, target);
    }
  }

  let rolesSkill = "";
  try {
    rolesSkill = readFileSync(join(repoRoot, ROLE_PRESET_ROLES_SKILL), "utf8");
    filesScanned += 1;
  } catch (error) {
    failures.push(`Guard 24 role preset parity: cannot read ${ROLE_PRESET_ROLES_SKILL} - ${(error as Error).message}`);
  }
  if (rolesSkill !== "") {
    const rows = parseRolePresetRows(rolesSkill);
    for (const [roleId, expected] of expectedByRole) {
      const matched = rows.filter((row) =>
        row.roles.some((label) => (label.endsWith("*") ? roleId.startsWith(label.slice(0, -1)) : label === roleId)),
      );
      if (matched.length === 0) {
        failures.push(`Guard 24 role preset parity: ${ROLE_PRESET_ROLES_SKILL} role "${roleId}" has no preset menu row`);
        continue;
      }
      const actual = new Set(matched.flatMap((row) => [...row.menu]));
      rolePresetCompare(ROLE_PRESET_ROLES_SKILL, `role "${roleId}" preset menu`, expected, actual, failures);
    }
    for (const row of rows) {
      for (const label of row.roles) {
        const known = label.endsWith("*")
          ? [...expectedByRole.keys()].some((roleId) => roleId.startsWith(label.slice(0, -1)))
          : expectedByRole.has(label);
        if (!known) {
          failures.push(`Guard 24 role preset parity: ${ROLE_PRESET_ROLES_SKILL} role "${label}" has no task-selected declarations`);
        }
      }
    }
  }

  const refCache = new Map<string, string | null>();
  for (const [roleId, expected] of expectedByRole) {
    const ref = roleRefByRole.get(roleId);
    if (ref === undefined) {
      failures.push(`Guard 24 role preset parity: role "${roleId}" has task-selected declarations but no identity-owned reference mapping`);
      continue;
    }
    const rel = `skills/mstar-roles/${ref}`;
    if (!refCache.has(rel)) {
      try {
        refCache.set(rel, readFileSync(join(repoRoot, rel), "utf8"));
        filesScanned += 1;
      } catch (error) {
        failures.push(`Guard 24 role preset parity: cannot read ${rel} - ${(error as Error).message}`);
        refCache.set(rel, null);
      }
    }
    const markdown = refCache.get(rel);
    if (markdown === null || markdown === undefined) continue;
    const section = rolePresetSection(markdown);
    if (section === null) {
      failures.push(`Guard 24 role preset parity: ${rel} role "${roleId}" has no Skill Preset section`);
      continue;
    }
    rolePresetCompare(rel, `role "${roleId}" skill preset section`, expected, new Set(rolePresetSkillNames(stripRolePresetExclusions(section))), failures);
  }

  const roleReferencesDir = "skills/mstar-roles/references";
  try {
    for (const entry of readdirSync(join(repoRoot, roleReferencesDir), { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const rel = `${roleReferencesDir}/${entry.name}`;
      if (!refCache.has(rel)) {
        try {
          refCache.set(rel, readFileSync(join(repoRoot, rel), "utf8"));
          filesScanned += 1;
        } catch (error) {
          failures.push(`Guard 24 role preset parity: cannot read ${rel} - ${(error as Error).message}`);
          refCache.set(rel, null);
        }
      }
      const markdown = refCache.get(rel);
      if (markdown === null || markdown === undefined) continue;
      if (rolePresetSection(markdown) !== null && !identityOwnedRefs.has(`references/${entry.name}`)) {
        failures.push(
          `Guard 24 role preset parity: ${rel} has a Skill Preset section but no identity-owned declaration`,
        );
      }
    }
  } catch (error) {
    failures.push(`Guard 24 role preset parity: cannot scan ${roleReferencesDir} - ${(error as Error).message}`);
  }

  let requestKindDoc = "";
  try {
    requestKindDoc = readFileSync(join(repoRoot, ROLE_PRESET_REQUEST_KINDS), "utf8");
    filesScanned += 1;
  } catch (error) {
    failures.push(`Guard 24 role preset parity: cannot read ${ROLE_PRESET_REQUEST_KINDS} - ${(error as Error).message}`);
  }
  if (requestKindDoc !== "") {
    const expectedKinds = declarations.requestKinds ?? {};
    const actualKinds = parseRequestKinds(requestKindDoc);
    for (const [kind, definition] of Object.entries(expectedKinds)) {
      if (!actualKinds.has(kind)) {
        failures.push(`Guard 24 role preset parity: ${ROLE_PRESET_REQUEST_KINDS} missing request kind "${kind}"`);
        continue;
      }
      const expectedRole = typeof definition.roleId === "string" ? definition.roleId : "";
      const actual = actualKinds.get(kind)!;
      if (expectedRole !== actual.roleId) {
        failures.push(
          `Guard 24 role preset parity: ${ROLE_PRESET_REQUEST_KINDS} request kind "${kind}" maps to "${actual.roleId}" but capability-declarations.json declares "${expectedRole}"`,
        );
      }
      const expectedTriggers = new Set(Array.isArray(definition.triggers) ? definition.triggers : []);
      const actualTriggers = new Set(actual.triggers);
      const missingTriggers = [...expectedTriggers].filter((trigger) => !actualTriggers.has(trigger)).sort();
      const unexpectedTriggers = [...actualTriggers].filter((trigger) => !expectedTriggers.has(trigger)).sort();
      if (missingTriggers.length > 0) {
        failures.push(
          `Guard 24 role preset parity: ${ROLE_PRESET_REQUEST_KINDS} request kind "${kind}" missing triggers: ${missingTriggers.join(", ")}`,
        );
      }
      if (unexpectedTriggers.length > 0) {
        failures.push(
          `Guard 24 role preset parity: ${ROLE_PRESET_REQUEST_KINDS} request kind "${kind}" unexpected triggers: ${unexpectedTriggers.join(", ")}`,
        );
      }
    }
    for (const kind of actualKinds.keys()) {
      if (!(kind in expectedKinds)) {
        failures.push(`Guard 24 role preset parity: ${ROLE_PRESET_REQUEST_KINDS} unexpected request kind "${kind}"`);
      }
    }
  }

  return { filesScanned, failures };
}

export const SEAT_ACTIONS_SOURCE = "packages/commands/src/coordinator-seat.ts";
export const SEAT_ACTIONS_DOCS = [
  "docs/commands.md",
  "skills/mstar-use-cli/references/preconditions.md",
  "skills/mstar-dispatch-gates/references/leaf-executor-contract.md",
] as const;

/** Read the coordinator-seat family → actions table from its source SSOT. */
export function readSeatActions(repoRoot: string): {
  entries: Array<{ family: string; action: string }>;
  failures: string[];
} {
  let source: string;
  try {
    source = readFileSync(join(repoRoot, SEAT_ACTIONS_SOURCE), "utf8");
  } catch (error) {
    return { entries: [], failures: [`Seat actions parity: cannot read ${SEAT_ACTIONS_SOURCE} - ${(error as Error).message}`] };
  }
  const block = /const\s+SEAT_ACTIONS\b[^=]*=\s*\{([\s\S]*?)\};/.exec(source);
  if (!block) {
    return { entries: [], failures: [`Seat actions parity: ${SEAT_ACTIONS_SOURCE} has no SEAT_ACTIONS table`] };
  }
  const entries: Array<{ family: string; action: string }> = [];
  for (const row of block[1]!.matchAll(/(["']?)([A-Za-z0-9_-]+)\1\s*:\s*\[([^\]]*)\]/g)) {
    const family = row[2]!;
    const actions = [...row[3]!.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]!);
    for (const action of actions) entries.push({ family, action });
  }
  if (entries.length === 0) {
    return { entries: [], failures: [`Seat actions parity: ${SEAT_ACTIONS_SOURCE} SEAT_ACTIONS table has no entries`] };
  }
  return { entries, failures: [] };
}

/** Guard 25 — SEAT_ACTIONS must stay named in the three coordinator-seat docs. */
export function checkSeatActionsParity(repoRoot: string): {
  filesScanned: number;
  actionsChecked: number;
  failures: string[];
} {
  const source = readSeatActions(repoRoot);
  const failures = [...source.failures];
  let filesScanned = source.failures.length === 0 ? 1 : 0;
  for (const rel of SEAT_ACTIONS_DOCS) {
    let text: string;
    try {
      text = readFileSync(join(repoRoot, rel), "utf8");
      filesScanned += 1;
    } catch (error) {
      failures.push(`Seat actions parity: cannot read ${rel} - ${(error as Error).message}`);
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (const { family, action } of source.entries) {
      const familyPattern = family.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const actionPattern = action.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const present = lines.some((line) => new RegExp(`\\b${familyPattern}\\b[^\\n]{0,120}\\b${actionPattern}\\b`).test(line));
      if (!present) {
        failures.push(`Seat actions parity: ${rel} missing coordinator-seat action "${family}.${action}"`);
      }
    }
  }
  return { filesScanned, actionsChecked: source.entries.length, failures };
}

function reportOversizedTests(): void {
  for (const { file, lines } of findOversizedTestFiles(root)) {
    console.warn(`advisory: oversized test file ${file} (${lines} lines; threshold 2000)`);
  }
}

/**
 * Report Guard 10 allowlisted groups. A duplicate group is a failure row (the
 * guard is blocking); this prints only the accepted exceptions, each with its
 * fingerprint so the matching allowlist entry is findable.
 */
function reportRuleDuplication(result: RuleDuplicationResult): void {
  if (result.exemptGroups.length === 0) return;
  const exemptSites = result.exemptGroups.reduce((sum, group) => sum + group.exempt.length, 0);
  console.warn(
    `allowlisted: Guard 10 duplicate HARD rules ${result.exemptGroups.length} groups (${exemptSites} exempt sites) - accepted exceptions from ${RULE_DUPLICATION_ALLOWLIST}`,
  );
  for (const group of result.exemptGroups) {
    const sites = [...group.hits, ...group.exempt].map((hit) => `${hit.file}:${hit.line}`).join(", ");
    console.warn(
      `allowlisted:   [${ruleFingerprintHash(group.normalized)}] ${group.hits.length} active, ${group.exempt.length} exempt - ${sites}`,
    );
  }
}

/** Advisory rows printed for Guard 11 before the tail line takes over. */
const PARAGRAPH_ADVISORY_SAMPLES = 20;

/** see packages/engine/src/domains/lint/markdown-wrap.ts `checkParagraphAnchoring` —
 * Guard 11 reuses Guard 8's accepted source text map when present so tracked
 * skill files are not reopened from disk. */
export function runParagraphAnchoringGuard(
  repoRoot: string,
  files: string[],
  sourceText?: ReadonlyMap<string, string>,
): ParagraphAnchoringResult {
  return checkParagraphAnchoring(repoRoot, files, sourceText);
}

/**
 * Advisory inventory of Guard 11 multi-line paragraphs. Report-only: the rule
 * binds new and modified paragraphs now, and existing wrapped paragraphs are
 * reflowed when their file is next edited, so the count shrinks without a
 * whole-corpus reformat commit.
 */
function reportParagraphAnchoring(result: ParagraphAnchoringResult): void {
  if (result.violations.length === 0) return;
  const files = new Set(result.violations.map((violation) => violation.file)).size;
  console.warn(
    `advisory: Guard 11 paragraph anchoring ${result.violations.length} multi-line paragraphs across ${files} of ${result.filesChecked} skill files - new and modified paragraphs must be single-line; existing paragraphs are reflowed when their file is next edited`,
  );
  for (const violation of result.violations.slice(0, PARAGRAPH_ADVISORY_SAMPLES)) {
    console.warn(`advisory:   ${violation.file}:${violation.startLine}-${violation.endLine}`);
  }
  if (result.violations.length > PARAGRAPH_ADVISORY_SAMPLES) {
    console.warn(`advisory:   ... ${result.violations.length - PARAGRAPH_ADVISORY_SAMPLES} more`);
  }
}


/** see skills/mstar-harness-core/references/entry-inventory.md - Layer 0 entries (`pm-iteration` before `pm` for greedy match) plus `mstar-*`. */
const SPEC_SKILL_NAME = "(?:orche|mgr|pm-iteration|pm|drt|mstar-[\\w-]+)";

/** why: V7-B3 retired these legacy skill references; engine headers still cite them and V7-B3 keeps packages/engine/src untouched, so resolve each retired citation to the surviving owner file.
 * see skills/mstar-artifacts/references/severity-and-findings.md */
const RETIRED_SKILL_REF_REDIRECTS: Record<string, string> = {
  "skills/mstar-sdd/references/file-handoffs.md": "skills/mstar-sdd/SKILL.md",
  "skills/mstar-artifacts/references/status-and-residuals.md": "skills/mstar-artifacts/references/severity-and-findings.md",
};
function specCitationExists(path: string, pathExists: (path: string) => boolean): boolean {
  if (pathExists(path)) return true;
  const redirect = RETIRED_SKILL_REF_REDIRECTS[path];
  return redirect !== undefined && pathExists(redirect);
}
/** Validate engine header spec citations against existing skill files.
 * Checks explicit `skills/<skill>/SKILL.md`, `<skill> SKILL[.md]`, and
 * `<skill>/references/<file>` / `<skill> references/<file>` forms for both
 * Layer 0 entries and `mstar-*` skills. */
export function findBrokenReverseSpecCitations(
  headerText: string,
  rel: string,
  pathExists: (path: string) => boolean,
): string[] {
  const broken: string[] = [];
  const skillPathRe = new RegExp(`skills/(${SPEC_SKILL_NAME})/SKILL\\.md`, "g");
  for (const sm of headerText.matchAll(skillPathRe)) {
    const p = `skills/${sm[1]}/SKILL.md`;
    if (!specCitationExists(p, pathExists)) broken.push(`${rel}: spec citation "${p}" does not exist`);
  }
  const skillTokenRe = new RegExp(`(?<![\\w-])\`?(${SPEC_SKILL_NAME})\`?\\s+SKILL(?:\\.md)?`, "g");
  for (const sm of headerText.matchAll(skillTokenRe)) {
    const p = `skills/${sm[1]}/SKILL.md`;
    if (!specCitationExists(p, pathExists)) broken.push(`${rel}: spec citation "${p}" does not exist`);
  }
  const skillRefRe = new RegExp(`(?<![\\w-])\`?(${SPEC_SKILL_NAME})\`?\\s*(?:/|\\s+)\`?references/([\\w.-]+)`, "g");
  for (const sm of headerText.matchAll(skillRefRe)) {
    const p = `skills/${sm[1]}/references/${sm[2]}`;
    if (!specCitationExists(p, pathExists)) broken.push(`${rel}: spec citation "${p}" does not exist`);
  }
  return broken;
}

if (import.meta.main) {
 /* ------------------------------------------------------------------ */
 /* Engine export inventory — see packages/engine/src/kernel/index.ts and sibling subpath entries */
 /* ------------------------------------------------------------------ */

  const engineExports = buildEngineExportIndex(root);
  const unionExports = engineExports.union;
  if (unionExports.size === 0) {
    console.error("drift: could not parse any exports from the engine source subpath entries");
    process.exit(1);
  }

 /* ------------------------------------------------------------------ */
 /* CLI inventory from canonical command definitions + CLI adapter */
 /* ------------------------------------------------------------------ */

  const { cliCommands, failures: cliInventoryFailures } = buildCanonicalCommandInventory(root);
  for (const row of cliInventoryFailures) fail(row);

 /* ------------------------------------------------------------------ */
 /* Forward: skill callouts → engine exports + CLI commands + bins */
 /* ------------------------------------------------------------------ */

  const skillFiles = collectFiles("skills", ".md");

 // Declared CLI bin names — the manifest is SSOT, never a hardcoded list.
 // A missing / corrupt / bin-less manifest is a loud failure row; with no
 // declared bins the prefix check would flood every citation, so the
 // callout scan is skipped (guard-or-clear-error) — the separate
 // import-statement loop below still runs for engine exports.
  const { binNames, failures: manifestFailures } = readDeclaredBins(
    join(root, "packages/cli/package.json"),
  );
  for (const row of manifestFailures) fail(row);

  const forward =
    manifestFailures.length === 0
      ? checkEngineCallouts(
          skillFiles.map((file) => ({ rel: relative(root, file), text: readFileSync(file, "utf8") })),
          { cliCommands, engineExports, binNames },
        )
      : { calloutsChecked: 0, cliCitationsChecked: 0, failures: [] as string[] };
  calloutsChecked += forward.calloutsChecked;
  cliCitationsChecked += forward.cliCitationsChecked;
  for (const row of forward.failures) fail(row);

  const { files: useCliFiles, failures: useCliReadFailures } = readUseCliSkillMarkdown(root);
  for (const row of useCliReadFailures) fail(row);
  const useCliScan =
    manifestFailures.length === 0 && useCliReadFailures.length === 0
      ? checkUseCliSkillCliCitations(useCliFiles, { cliCommands, binNames })
      : { filesScanned: useCliFiles.length, cliCitationsChecked: 0, failures: [] as string[] };
  cliCitationsChecked += useCliScan.cliCitationsChecked;
  for (const row of useCliScan.failures) fail(row);

  // see scripts/cli-grammar.ts — Guard 1 grammar half: shared extractCliGrammar() over all doc/skill/agent/hook surfaces.
  const cliGrammar = extractCliGrammar();
  const cliGrammarCorpus = readCliGrammarCorpus(root);
  for (const row of cliGrammarCorpus.failures) fail(row);
  const cliGrammarScan =
    manifestFailures.length === 0 && cliGrammarCorpus.failures.length === 0
      ? checkCliGrammarCitations(cliGrammarCorpus.files, { grammar: cliGrammar, binNames })
      : { filesScanned: cliGrammarCorpus.files.length, citationsChecked: 0, failures: [] as string[] };
  for (const row of cliGrammarScan.failures) fail(row);

 // Guard 6: Engine-check callout dedup — the same normalized callout body
 // must not appear in more than one file (canonical copy + pointers; a
 // re-vendored copy with a divergent tail drifts bilingual and fails).
  for (const row of checkCalloutDuplication(
    skillFiles.map((file) => ({ rel: relative(root, file), text: readFileSync(file, "utf8") })),
  ).failures) {
    fail(row);
  }

 // Import statements anywhere in a skill file must reference real exports.
  for (const file of skillFiles) {
    const rel = relative(root, file);
    const text = readFileSync(file, "utf8");
    for (const unknown of unknownEngineImports(text, engineExports)) {
      fail(`${rel}: import of unknown engine export "${unknown.name}" from ${unknown.specifier}`);
    }
  }

 /* ------------------------------------------------------------------ */
 /* Reverse: engine module spec citations → skill files */
 /* ------------------------------------------------------------------ */

  /**
 * see skills/mstar-coding-behavior/references/comments.md - Non-skill spec sources the engine legitimately cites: generated artifact
 * types (`main.md`, `task-N-report.md`, …), root convention docs
 * (`CONCEPTS.md`, `README.md`, …) and review-bundle files (`qcN.md`). These
 * are not skill files — existence is not expected under skills/.
 */
  const ARTIFACT_SPEC_SOURCES = new Set([
    "main.md",
    "task-N-report.md",
    "delivery-compass.md",
    "README.md",
    "CONCEPTS.md",
    "DESIGN.md",
    "DESIGN.dark.md",
    "qc1.md",
    "qc2.md",
    "qc-consolidated.md",
    "schema.yaml",
  ]);

  const engineModules = collectFiles("packages/engine/src", ".ts").filter(
    (f) => !f.endsWith("/index.ts"),
  );
  const skillRefFiles = collectFiles("skills", ".md").map((f) => relative(root, f));
  const yamlRefs = collectFiles("skills", ".yaml").map((f) => relative(root, f));
  const allSkillFiles = new Set([...skillRefFiles, ...yamlRefs]);

  for (const file of engineModules) {
    const rel = relative(root, file);
    const lines = readFileSync(file, "utf8").split(/\r?\n/);

 // Header block: contiguous comment lines at the top of the file.
    const header: string[] = [];
    for (const line of lines) {
      const t = line.trim();
      if (header.length === 0 && (t === "" || t.startsWith("/*") || t.startsWith("//") || t.startsWith("*"))) {
        if (t !== "" || header.length > 0) header.push(line);
        if (t.startsWith("*/")) break;
      } else if (header.length > 0 && (t === "" || t.startsWith("*"))) {
        header.push(line);
        if (t.startsWith("*/")) break;
      } else if (header.length > 0) {
        break;
      } else {
        break;
      }
    }
    const headerText = header.join("\n");
    if (!/Spec|spec/.test(headerText)) continue;

    for (const row of findBrokenReverseSpecCitations(headerText, rel, exists)) {
      fail(row);
    }
 // Bare "references/<file>" citations (no skill token): must exist under
 // some skill.
    for (const rm of headerText.matchAll(/references\/([\w.-]+)/g)) {
      const candidates = [...allSkillFiles].filter((f) => f.endsWith(`/references/${rm[1]}`));
      if (candidates.length === 0) {
        const redirect = Object.entries(RETIRED_SKILL_REF_REDIRECTS).find(([from]) => from.endsWith(`/references/${rm[1]}`))?.[1];
        if (redirect === undefined || !allSkillFiles.has(redirect)) {
          fail(`${rel}: spec citation "references/${rm[1]}" does not exist under any skill`);
        }
      }
    }
 // Bare "<file>.md"/"<file>.yaml" next to a spec marker ("spec:" / "§"):
 // must resolve under skills/, or be a known artifact-type spec source.
    for (const bm of headerText.matchAll(/(?<![-\w])([a-zA-Z0-9][\w-]*\.(?:md|yaml))/g)) {
      const name = bm[1];
      if (name === "SKILL.md") continue;
      const nearSpec = headerText.slice(Math.max(0, bm.index - 60), (bm.index ?? 0) + name.length + 60);
      if (!/spec|§/.test(nearSpec)) continue;
      if (citesKnowledgeConventions(headerText, bm.index)) continue;
      if ([...allSkillFiles].some((f) => f.endsWith(`/${name}`))) continue;
      if (Object.entries(RETIRED_SKILL_REF_REDIRECTS).some(([from, to]) => from.endsWith(`/${name}`) && allSkillFiles.has(to))) continue;
      if (ARTIFACT_SPEC_SOURCES.has(name)) continue;
      fail(`${rel}: spec citation "${name}" does not exist under skills/ and is not a known artifact spec source`);
    }
  }

 /* ------------------------------------------------------------------ */
 /* Guard 1: `/amazing-audit` docs tokens ↔ engine AUDIT_CATEGORIES
    see skills/mstar-use-cli/references/checks-and-lints.md */
 /* ------------------------------------------------------------------ */

  /**
 * Category tokens in docs must be real `AUDIT_CATEGORIES` members, and
 * the migrated checks-and-lints row must enumerate the full set:
 * - skills/mstar-use-cli/references/checks-and-lints.md: the `<category>`
 * keyword-table row (set equality — a fabricated token like `deps` fails,
 * and so does an omission such as a missing `bug` / `direction`).
 * - README.md / README_CN.md: the category-focus list in the audit usage
 * line ("category focus (…)" / "按类别聚焦（…）") — membership only,
 * the list is illustrative (`…`).
 * Only lowercase-kebab tokens are scanned (`^[a-z][a-z-]*$`); the
 * placeholder `<category>` cell and the plan-field reference `Category`
 * are not category codes.
 */
  const auditCategories = new Set<string>(AUDIT_CATEGORIES);
  let categoryTokensChecked = 0;

  {
    const file = AUDIT_CATEGORY_DOC;
    if (!exists(file)) {
      fail(`${file}: missing audit category doc (expected the migrated <category> row)`);
    } else {
      const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
      const rowIdx = lines.findIndex((l) => /^\|\s*`<category>`\s*\|/.test(l));
      if (rowIdx === -1) {
        fail(`${file}: could not locate the \`<category>\` keyword-table row (expected a row starting with \`| \`<category>\` |\`)`);
      } else {
        const tokens = extractCategoryRowTokens(lines[rowIdx]);
        categoryTokensChecked += tokens.length;
        for (const t of tokens) {
          if (!auditCategories.has(t)) {
            fail(`${file}:${rowIdx + 1} category token "${t}" is not an AUDIT_CATEGORY (valid: ${AUDIT_CATEGORIES.join(", ")})`);
          }
        }
        for (const c of AUDIT_CATEGORIES) {
          if (!tokens.includes(c)) {
            fail(`${file}:${rowIdx + 1} category table omits AUDIT_CATEGORY "${c}" — add \`${c}\` to the <category> row`);
          }
        }
      }
    }
  }

  for (const file of ["README.md", "README_CN.md"]) {
    const text = readFileSync(join(root, file), "utf8");
    const fm = text.match(/(?:category\s+focus|按类别聚焦)\s*[（(]([^）)]*)[）)]/i);
    if (!fm) {
      fail(`${file}: could not locate the category-focus list (expected "category focus (\`a\`, \`b\`, …)" / "按类别聚焦（…）")`);
      continue;
    }
    const line = text.slice(0, fm.index ?? 0).split(/\r?\n/).length;
    for (const t of fm[1].matchAll(/`([^`]+)`/g)) {
      categoryTokensChecked++;
      if (!auditCategories.has(t[1])) {
        fail(`${file}:${line} category token "${t[1]}" is not an AUDIT_CATEGORY (valid: ${AUDIT_CATEGORIES.join(", ")})`);
      }
    }
  }

 /* ------------------------------------------------------------------ */
 /* Guard 2: README.md / README_CN.md bilingual pairing (AGENTS.md) */
 /* ------------------------------------------------------------------ */

  const outcome = evaluateBilingualGuard(changedFilesSinceMergeBase());
  let bilingualStatus = "skipped (no git range)";
  if (outcome.status === "checked") {
    bilingualStatus = "checked";
    for (const line of outcome.failures) fail(line);
 // Content parity (S-f): the pairing check is presence-only; when both
 // READMEs changed, their change-set sizes must mirror each other.
    const changeStats = changedFileStatsSinceMergeBase();
    if (changeStats) {
      for (const line of checkBilingualContentParity(changeStats)) fail(line);
    }
  } else if (outcome.status === "failed") {
    bilingualStatus = "failed (no git range in CI)";
    for (const line of outcome.failures) fail(line);
  } else {
    bilingualStatus = `skipped (${outcome.reason})`;
  }

 /* ------------------------------------------------------------------ */
 /* Guard 3: skills corpus — ephemeral citations (engine lint) */
 /* ------------------------------------------------------------------ */

  let ephemeralFilesScanned = 0;
  let ephemeralCitationsFound = 0;
  for (const file of skillFiles) {
    ephemeralFilesScanned++;
    const citations = findEphemeralCitations(readFileSync(file, "utf8"));
    if (citations.length === 0) continue;
    ephemeralCitationsFound += citations.length;
    const rel = relative(root, file);
    for (const c of citations) {
      fail(`${rel}:${c.line} ephemeral citation "${c.match}" (${c.kind}) — concrete task artifacts / SDD deeplinks must not appear in durable skill text`);
    }
  }

 /* ------------------------------------------------------------------ */
 /* Guard 4: skills corpus — roles / load-order (engine lint) */
 /* ------------------------------------------------------------------ */

  const { entries: rolesEntries, readFailures: rolesReadFailures } = readRolesCorpus(skillFiles, root);
  for (const row of rolesReadFailures) fail(row);
  const roles = checkRolesCorpus(rolesEntries, join(root, "skills", "mstar-roles"));
  for (const row of roles.failures) fail(row);

 /* ------------------------------------------------------------------ */
 /* Guard 5: skills corpus — five-question runtime smoke */
 /* ------------------------------------------------------------------ */

  const fiveQuestion = checkFiveQuestionCorpus(
    skillFiles.map((file) => ({ rel: relative(root, file), text: readFileSync(file, "utf8") })),
  );
  for (const row of fiveQuestion.failures) fail(row);

 /* ------------------------------------------------------------------ */
 /* Guard 7: repo text face — provenance citations (engine lint) */
 /* ------------------------------------------------------------------ */

  const tracked = readTrackedFiles(root);
  for (const row of tracked.failures) fail(row);
 // A git failure skips both tracked-file scans behind its loud named row:
 // neither an unfiltered walk nor an empty-success scan is permitted.
  const provenanceCollection =
    tracked.failures.length === 0
      ? collectProvenanceScanFiles(root, tracked.tracked)
      : { entries: [], readFailures: [] as string[] };
  for (const row of provenanceCollection.readFailures) fail(row);
  const provenance = checkProvenanceScan(provenanceCollection.entries);
  for (const row of provenance.failures) fail(row);

 /* ------------------------------------------------------------------ */
 /* Guard 8: tracked Markdown links and anchors */
 /* ------------------------------------------------------------------ */

  const markdownLinks =
    tracked.failures.length === 0
      ? checkMarkdownLinks(root, tracked.tracked, { exclude: excludedMarkdown })
      : {
          filesScanned: 0,
          linksChecked: 0,
          anchorsChecked: 0,
          skipped: {},
          diagnostics: [],
          readSources: [] as string[],
          sourceText: new Map<string, string>(),
        };
  for (const diagnostic of markdownLinks.diagnostics) {
    fail(
      `${diagnostic.source}:${diagnostic.line} markdown link ${diagnostic.kind} "${diagnostic.rawTarget}"`,
    );
  }

/* ------------------------------------------------------------------ */
/* Guard 9: skills corpus — per-file size ceilings */
/* ------------------------------------------------------------------ */

  let skillBudgets: SkillBudgetResult = { filesChecked: 0, failures: [] };
  try {
    skillBudgets = checkSkillBudgets(root, readSkillBudgets(root));
  } catch (error) {
    fail(`Guard 9 skill budgets: ${(error as Error).message}`);
  }
  for (const failure of skillBudgets.failures) {
    if (failure.kind === "over-budget") {
      fail(
        `${failure.file}: ${failure.lines} lines exceeds its ${failure.maxLines}-line ceiling in ${SKILL_BUDGETS_MANIFEST} (relocate -> condense -> raise the ceiling in the PR)`,
      );
    } else if (failure.kind === "over-chars") {
      fail(
        `${failure.file}: ${failure.chars} chars exceeds its ${failure.maxChars}-char ceiling in ${SKILL_BUDGETS_MANIFEST} (relocate -> condense -> raise maxChars in the same PR)`,
      );
    } else if (failure.kind === "over-line-chars") {
      fail(
        `${failure.file}:${failure.longestLineNumber}: line length ${failure.longestLine} chars exceeds its ${failure.maxLineChars}-char line ceiling (split wall-of-text into separate blank-line-separated short paragraphs or list bullets \`- ...\`, never soft-wrap mid-paragraph)`,
      );
    } else if (failure.kind === "manifest-stale") {
      fail(
        `${SKILL_BUDGETS_MANIFEST}: ${failure.file} has a ${failure.maxLines}-line ceiling but the file no longer exists - drop the entry`,
      );
    } else {
      fail(
        `${failure.file}: no line ceiling in ${SKILL_BUDGETS_MANIFEST} (${failure.lines} lines) - add one`,
      );
    }
  }

/* ------------------------------------------------------------------ */
/* Guard 10: skills corpus — duplicate HARD rules (blocking) */
/* ------------------------------------------------------------------ */

  let ruleDuplication: RuleDuplicationResult = {
    filesChecked: 0,
    duplicates: [],
    exemptGroups: [],
    allowlistFailures: [],
  };
  try {
    ruleDuplication = checkRuleDuplication(
      root,
      skillFiles.map((file) => relative(root, file)),
    );
  } catch (error) {
    fail(`Guard 10 rule duplication: ${(error as Error).message}`);
  }
  for (const row of ruleDuplication.allowlistFailures) fail(row);
  for (const group of ruleDuplication.duplicates) {
    // A partially allowlisted group fails on its active sites only; name the
    // exempt ones too, or the row reads as if nothing were exempt.
    const exempt =
      group.exempt.length === 0
        ? ""
        : `; ${group.exempt.length} exempt: ${group.exempt
            .map((hit) => `${hit.file}:${hit.line}`)
            .join(", ")}`;
    fail(
      `Guard 10 duplicate HARD rules [${ruleFingerprintHash(group.normalized)}] ${group.hits
        .map((hit) => `${hit.file}:${hit.line}`)
        .join(", ")}${exempt} - state the rule in one file and point at that owner (→ <skill> § <Section>); a genuine exception goes in ${RULE_DUPLICATION_ALLOWLIST} with a reason naming the rule owner (another skills/ path, or this file plus the word "owner")`,
    );
  }

/* ------------------------------------------------------------------ */
/* Guard 11: skills corpus — paragraph anchoring (advisory) */
/* ------------------------------------------------------------------ */

  let paragraphAnchoring: ParagraphAnchoringResult = { filesChecked: 0, violations: [] };
  try {
    paragraphAnchoring = runParagraphAnchoringGuard(
      root,
      skillFiles.map((file) => relative(root, file)),
      markdownLinks.sourceText,
    );
  } catch (error) {
    fail(`Guard 11 paragraph anchoring: ${(error as Error).message}`);
  }

/* ------------------------------------------------------------------ */
/* Guard 12: ADR tree format (docs/adr/ contract) */
/* ------------------------------------------------------------------ */

  let adr: AdrCheckResult = { records: 0, failures: [], migrations: 0, exemptions: 0 };
  try {
    adr = checkAdrTree(root);
  } catch (error) {
    fail(`Guard 12 ADR format: ${(error as Error).message}`);
  }
  for (const failure of adr.failures) {
    fail(`Guard 12 ${failure.code} ${failure.file}: ${failure.message} - ${failure.recovery}`);
  }

/* ------------------------------------------------------------------ */
/* Guard 13: skills corpus — skill index ↔ skill directory coverage */
/* ------------------------------------------------------------------ */

  let skillIndex: { shipped: string[]; indexed: string[]; failures: string[] } = {
    shipped: [],
    indexed: [],
    failures: [],
  };
  try {
    skillIndex = readSkillIndexCoverage(root);
    const coverage = checkSkillIndexCoverage({ shipped: skillIndex.shipped, indexed: skillIndex.indexed });
    skillIndex.failures = [...skillIndex.failures, ...coverage.failures];
  } catch (error) {
    skillIndex.failures = [`Guard 13 skill index coverage: ${(error as Error).message}`];
  }
  for (const row of skillIndex.failures) {
    const name = row.split(":")[1]?.trim() ?? "";
    if (row.startsWith("unindexed-skill:")) {
      fail(
        `Guard 13 unindexed-skill: ${name} - add a row to skills/${SKILL_INDEX_CORE}/SKILL.md § 专题 skill 索引`,
      );
    } else if (row.startsWith("stale-index-row:")) {
      fail(
        `Guard 13 stale-index-row: ${name} - skills/${name}/SKILL.md no longer exists; drop the index row`,
      );
    } else {
      fail(row);
    }
  }

/* why: Guard 15 wiring — the properties are stated once, in this file's header § 15. */

  let references: ReferenceCorpusResult = {
    filesChecked: 0,
    referenceFiles: 0,
    citationsChecked: 0,
    failures: [],
  };
  try {
    const corpus = readReferenceCorpus(root);
    references = checkReferenceCorpus({ files: corpus.files, referenceFiles: corpus.referenceFiles });
    references.failures = [...corpus.failures, ...references.failures];
  } catch (error) {
    references.failures = [`Guard 15 reference entry points: ${(error as Error).message}`];
  }
  for (const row of references.failures) fail(row);

/* see scripts/drift-lint.ts § 16 — why: Guard 16 wiring — the rule is stated once, in this file's header § 16. */

  const retiredStageRan = tracked.failures.length === 0;
  const retiredStage = retiredStageRan
      ? readRetiredStageCorpus(root, tracked.tracked)
      : { files: [], readFailures: [] as string[] };
  for (const row of retiredStage.readFailures) fail(row);
  const retiredStageHits = checkRetiredStageNames(retiredStage.files);
  for (const row of retiredStageHits.hits) fail(row);

  /* see scripts/drift-lint.ts § 17 — verify verdicts parity */
  const verifyVerdicts = checkVerifyVerdictsParity(root);
  for (const row of verifyVerdicts.failures) fail(row);

  /* see scripts/drift-lint.ts § 18 — orche carrier parity */
  const orcheCarriers = checkOrcheCarrierParity(root);
  for (const row of orcheCarriers.failures) fail(row);

  /* see scripts/drift-lint.ts § 19 — proposed ADR code citations */
  const proposedAdrCitations = checkProposedAdrCodeCitations(root);
  for (const row of proposedAdrCitations.failures) fail(row);

  /* see scripts/drift-lint.ts § 20 — user-facing doc references */
  const userFacingDocs = checkUserFacingDocReferences(root, { cliCommands, binNames });
  for (const row of userFacingDocs.failures) fail(row);

  /* see scripts/drift-lint.ts § 21 — dispatch matrix parity */
  const dispatchMatrix = checkDispatchMatrixParity(root);
  for (const row of dispatchMatrix.failures) fail(row);

  /* see scripts/drift-lint.ts § 22 — terminology consistency */
  const terminology = checkTerminologyConsistency(root);
  for (const row of terminology.failures) fail(row);

  /* see scripts/drift-lint.ts § 23 — retired CLI/store instructions */
  const retiredCliStoreCorpus = readRetiredCliStoreCorpus(root);
  for (const row of retiredCliStoreCorpus.readFailures) fail(row);
  const retiredCliStore = checkRetiredCliStoreInstructions(retiredCliStoreCorpus);
  for (const row of retiredCliStore.failures) fail(row);

  /* see scripts/drift-lint.ts § 24 — role preset parity */
  const rolePresetParity = checkRolePresetParity(root);
  for (const row of rolePresetParity.failures) fail(row);

  /* see scripts/drift-lint.ts § 25 — coordinator-seat SEAT_ACTIONS parity */
  const seatActionsParity = checkSeatActionsParity(root);
  for (const row of seatActionsParity.failures) fail(row);

/* ------------------------------------------------------------------ */
/* Guard 14: gate-surface self-approval (allowlists + budget manifest) */
/* ------------------------------------------------------------------ */

  const gateSurfaceSnap = gateSurfaceSnapshots();
  const gateSurfaceCi = isGitHubActions();
  const gateSurfaceFailures = checkGateSurfaceChange(
    gateSurfaceSnap
      ? { ...gateSurfaceSnap, ci: gateSurfaceCi }
      : { allowlists: [], changedFiles: [], hasRange: false, ci: gateSurfaceCi },
  );
  for (const row of gateSurfaceFailures) fail(row);
  const gateSurfaceSummary = `Guard 14 gate-surface self-approval ${
    gateSurfaceSnap === null
      ? gateSurfaceCi
        ? "FAIL (no git range in CI)"
        : "skipped (no git range)"
      : gateSurfaceFailures.length === 0
        ? "OK"
        : `FAIL (${gateSurfaceFailures.length} violation${gateSurfaceFailures.length === 1 ? "" : "s"})`
  }`;

/* ------------------------------------------------------------------ */

 // Guard 4 footer fragment: report each check's own verdict + count so a
 // load-order-only failure is never misstated as a combined/OK status.
  const rolesSummary = `${roles.skillsChecked} mstar-* skills load-order lint ${
    roles.loadOrderViolations === 0
      ? "OK"
      : `FAIL (${roles.loadOrderViolations} violation${roles.loadOrderViolations === 1 ? "" : "s"})`
  }; roles mapping ${
    roles.mappingViolations === 0 ? "OK" : `FAIL (${roles.mappingViolations} violation${roles.mappingViolations === 1 ? "" : "s"})`
  }`;

  const markdownLinksSummary = `Guard 8 Markdown links ${markdownLinks.filesScanned} files scanned, ${markdownLinks.linksChecked} links resolved, ${markdownLinks.anchorsChecked} anchors checked, ${markdownLinks.diagnostics.length} diagnostics`;

  const skillBudgetsSummary = `Guard 9 skill budgets ${skillBudgets.filesChecked} files checked, ${
    skillBudgets.failures.filter((failure) => failure.kind === "over-budget").length
  } over line budget, ${
    skillBudgets.failures.filter((failure) => failure.kind === "over-chars").length
  } over char budget, ${
    skillBudgets.failures.filter((failure) => failure.kind === "over-line-chars").length
  } over line-char budget`;

  const ruleDuplicationSummary = `Guard 10 duplicate HARD rules ${ruleDuplication.duplicates.length} groups (${
    ruleDuplication.exemptGroups.length
  } allowlisted)`;

  const paragraphAnchoringSummary = `Guard 11 paragraph anchoring ${paragraphAnchoring.filesChecked} files checked, ${paragraphAnchoring.violations.length} multi-line paragraphs (advisory; new and modified paragraphs must be single-line)`;

  const adrSummary = summarizeAdrCheck(adr);

  const skillIndexFailures = skillIndex.failures.length;
  const skillIndexSummary = `Guard 13 skill index coverage ${skillIndex.shipped.length} shipped mstar-* dirs, ${skillIndex.indexed.length} index rows, ${
    skillIndexFailures === 0 ? "OK" : `FAIL (${skillIndexFailures} violation${skillIndexFailures === 1 ? "" : "s"})`
  }`;

  const referenceFailures = references.failures.length;
  const referenceSummary = `Guard 15 reference entry points ${references.filesChecked} skill files, ${references.referenceFiles} reference files, ${references.citationsChecked} citations, ${
    referenceFailures === 0 ? "OK" : `FAIL (${referenceFailures} violation${referenceFailures === 1 ? "" : "s"})`
  }`;

  const retiredStageSummary = `Guard 16 retired stage names ${
    retiredStageRan
      ? `${retiredStageHits.filesScanned} files scanned, ${
          retiredStageHits.hits.length === 0 ? "OK" : `FAIL (${retiredStageHits.hits.length} hit${retiredStageHits.hits.length === 1 ? "" : "s"})`
        }`
      : "skipped (git ls-files failed)"
  }`;

  const verifyVerdictsSummary = `Guard 17 verify verdicts parity ${verifyVerdicts.filesChecked} files checked, ${verifyVerdicts.verdictsChecked} verdicts, ${verifyVerdicts.cadencesChecked} cadences, ${
    verifyVerdicts.failures.length === 0
      ? "OK"
      : `FAIL (${verifyVerdicts.failures.length} violation${verifyVerdicts.failures.length === 1 ? "" : "s"})`
  }`;

  const orcheCarriersSummary = `Guard 18 orche carrier parity ${orcheCarriers.declaredCarriers.length} carriers, ${orcheCarriers.readmesChecked} READMEs, ${orcheCarriers.rowsChecked} rows, ${
    orcheCarriers.failures.length === 0
      ? "OK"
      : `FAIL (${orcheCarriers.failures.length} violation${orcheCarriers.failures.length === 1 ? "" : "s"})`
  }`;

  const proposedAdrSummary = `Guard 19 proposed ADR code citations ${proposedAdrCitations.filesScanned} files scanned, ${proposedAdrCitations.citationsChecked} citations, ${
    proposedAdrCitations.failures.length === 0
      ? "OK"
      : `FAIL (${proposedAdrCitations.failures.length} violation${proposedAdrCitations.failures.length === 1 ? "" : "s"})`
  }`;

  const userFacingDocsSummary = `Guard 20 user-facing doc references ${userFacingDocs.filesScanned} files scanned, ${userFacingDocs.cliCitationsChecked} CLI citations, ${userFacingDocs.mcpNamesChecked} MCP names, ${userFacingDocs.commandIdsChecked} command ids, ${
    userFacingDocs.failures.length === 0
      ? "OK"
      : `FAIL (${userFacingDocs.failures.length} violation${userFacingDocs.failures.length === 1 ? "" : "s"})`
  }`;

  const dispatchMatrixSummary = `Guard 21 dispatch matrix parity ${dispatchMatrix.identitiesChecked} identities, ${dispatchMatrix.leafRoleCount} leaf roles, ${
    dispatchMatrix.failures.length === 0
      ? "OK"
      : `FAIL (${dispatchMatrix.failures.length} violation${dispatchMatrix.failures.length === 1 ? "" : "s"})`
  }`;

  const terminologySummary = `Guard 22 terminology ${terminology.filesScanned} files scanned, ${
    terminology.failures.length === 0
      ? "OK"
      : `FAIL (${terminology.failures.length} violation${terminology.failures.length === 1 ? "" : "s"})`
  }`;
  const retiredCliStoreSummary = `Guard 23 retired CLI/store instructions ${retiredCliStore.filesScanned} files scanned, ${
    retiredCliStore.failures.length === 0
      ? "OK"
      : `FAIL (${retiredCliStore.failures.length} violation${retiredCliStore.failures.length === 1 ? "" : "s"})`
  }`;
  const rolePresetParitySummary = `Guard 24 role preset parity ${rolePresetParity.filesScanned} files scanned, ${
    rolePresetParity.failures.length === 0
      ? "OK"
      : `FAIL (${rolePresetParity.failures.length} violation${rolePresetParity.failures.length === 1 ? "" : "s"})`
  }`;
  const seatActionsSummary = `Guard 25 SEAT_ACTIONS parity ${seatActionsParity.filesScanned} files scanned, ${seatActionsParity.actionsChecked} actions, ${
    seatActionsParity.failures.length === 0
      ? "OK"
      : `FAIL (${seatActionsParity.failures.length} violation${seatActionsParity.failures.length === 1 ? "" : "s"})`
  }`;
  const cliGrammarSummary = `Guard 1 CLI grammar ${cliGrammarScan.filesScanned} files scanned, ${cliGrammarScan.citationsChecked} citations, ${
    cliGrammarScan.failures.length === 0
      ? "OK"
      : `FAIL (${cliGrammarScan.failures.length} violation${cliGrammarScan.failures.length === 1 ? "" : "s"})`
  }`;
  reportOversizedTests();
  reportRuleDuplication(ruleDuplication);
  reportParagraphAnchoring(paragraphAnchoring);
  if (failures.length > 0) {
    console.error(`drift-lint: ${failures.length} violation(s) found\n`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    console.error(
      `\nchecked ${calloutsChecked} Engine-check callouts (${cliCitationsChecked} CLI citations prefix-checked against ${binNames.length} declared bins; ${useCliScan.filesScanned} use-cli skill files with ${useCliScan.cliCitationsChecked} full-text citations) against ${unionExports.size} engine exports and ${cliCommands.size} CLI commands; ${cliGrammarSummary}; ${categoryTokensChecked} audit category tokens; README bilingual pairing ${bilingualStatus}; ${ephemeralFilesScanned} skill files (${ephemeralCitationsFound} ephemeral citations); ${rolesSummary}; ${fiveQuestion.checked} runtime mstar-* skills pass five-question lint (${fiveQuestion.failures.length} violations); provenance scan ${provenance.filesScanned} repo text files (${provenance.citationsFound} provenance citations); ${markdownLinksSummary}; ${skillBudgetsSummary}; ${ruleDuplicationSummary}; ${paragraphAnchoringSummary}; ${adrSummary}; ${skillIndexSummary}; ${referenceSummary}; ${retiredStageSummary}; ${verifyVerdictsSummary}; ${orcheCarriersSummary}; ${proposedAdrSummary}; ${userFacingDocsSummary}; ${dispatchMatrixSummary}; ${terminologySummary}; ${retiredCliStoreSummary}; ${rolePresetParitySummary}; ${seatActionsSummary}; ${gateSurfaceSummary}`,
    );
    process.exit(1);
  }

  console.log(
    `drift-lint: OK — ${calloutsChecked} Engine-check callouts reference real exports (${unionExports.size}) and CLI commands (${cliCommands.size}); ${cliCitationsChecked} CLI citations prefix-checked against ${binNames.length} declared bins (${useCliScan.filesScanned} use-cli skill files, ${useCliScan.cliCitationsChecked} full-text citations); ${cliGrammarSummary}; engine spec citations resolve; ${categoryTokensChecked} audit category tokens match AUDIT_CATEGORIES; README bilingual pairing ${bilingualStatus}; ${ephemeralFilesScanned} skill files clean of ephemeral citations; ${rolesSummary}; ${fiveQuestion.checked} runtime mstar-* skills pass five-question lint (${fiveQuestion.failures.length} violations); provenance scan ${provenance.filesScanned} repo text files (${provenance.citationsFound} provenance citations); ${markdownLinksSummary}; ${skillBudgetsSummary}; ${ruleDuplicationSummary}; ${paragraphAnchoringSummary}; ${adrSummary}; ${skillIndexSummary}; ${referenceSummary}; ${retiredStageSummary}; ${verifyVerdictsSummary}; ${orcheCarriersSummary}; ${proposedAdrSummary}; ${userFacingDocsSummary}; ${dispatchMatrixSummary}; ${terminologySummary}; ${retiredCliStoreSummary}; ${rolePresetParitySummary}; ${seatActionsSummary}; ${gateSurfaceSummary}`,
  );
}
