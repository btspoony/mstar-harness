---
module: Decision OS v2 ({DECISIONS_DIR}) and mstar audit decision-eval calibration engine
date: 2026-12-31
problem_type: architecture_pattern
category: architecture-patterns
severity: high
applies_when:
  - "authoring or curating blind close-call decision calibration cohorts"
  - "scaffolding or running mstar audit decision-eval init / lint / score"
  - "mining active owner-decisions.md overrides into evaluation drafts"
  - "editing CLI help or description text for commands whose names or modes include eval-like tokens"
tags:
  - decision-os
  - decision-eval
  - blind-eval
  - contamination
  - symlink-hardening
  - l1-eligibility
related_components:
  - packages/engine/src/domains/run/decision-eval.ts
  - packages/engine/src/domains/run/drift-miner.ts
  - packages/commands/src/families/audit.ts
  - packages/engine/src/domains/lint/decisions.ts
  - packages/engine/src/kernel/path.ts
sync_commit: 59ab78835253899bf08e9f39e2fafe98e62678af
last_updated: 2027-01-02
affected_paths:
  - packages/engine/src/domains/run/decision-eval.ts
  - packages/engine/src/domains/run/drift-miner.ts
  - packages/commands/src/families/audit.ts
  - packages/engine/src/domains/lint/decisions.ts
  - packages/engine/src/kernel/path.ts
---

# Blind decision-eval calibration: packets vs sealed separation and anti-gaming gates

## Context

Decision OS v2 makes `{DECISIONS_DIR}` a tracked decision corpus (resolved by `resolveDecisionsDir` in `packages/engine/src/kernel/path.ts`, declared via `decisions_dir` in `.mstarc`, checked by `packages/engine/src/domains/lint/decisions.ts`, with fixed core files and router rules in [2026-12-30-decisions-corpus-and-fixed-router-skill.md](../../adr/implemented/architecture/2026-12-30-decisions-corpus-and-fixed-router-skill.md)). Alongside it, `mstar audit decision-eval` (`packages/engine/src/domains/run/decision-eval.ts`, command definition `makeDecisionEvalDefinition` in `packages/commands/src/families/audit.ts`) measures whether a decision router/method (Arm B) beats a baseline (Arm A) on close-call cases without letting the evaluated model read the answers.

The default eval directory is `{HARNESS_DIR}/evals/decisions` (an explicit `--dir <abs>` overrides it). Unlike the tracked `{DECISIONS_DIR}` corpus, the eval cohort lives in a filesystem harness directory and separates public blind inputs from sealed ground truth on disk.

The kernel's directory override loader accepts an optional config root so a delivery worktree can resolve the main checkout's declared corpus layout. This changes resolution plumbing only: decision-eval packet, sealing and scoring rules below are unchanged, and the audit command drift reviewed here was help-text clarification.

## Guidance

### 1. Keep the packets/ directory (under the eval root) and the sealed/ directory (under the eval root) physically and semantically separate

A scaffolded eval directory has two subdirectories:

- `{EVAL_DIR}/packets/` — blind public inputs. `{EVAL_DIR}/packets/cases.json` has schema closecall-case-public/v1 and file mode `0o644`. Public cases carry only `id`, `category`, `bucket` (`discriminating` or `regression`), `situation`, `options` (`{id, text}`), and optional `missing_constraint_check`.
- `{EVAL_DIR}/sealed/` — ground truth. `{EVAL_DIR}/sealed/ground-truth.json` has schema closecall-ground-truth/v1 and restrictive file mode `0o600` (enforced via `fchmodSync` on the temp file before rename/link). Each record carries `source_type`, `source_ref`, `decision_key`, `true_option`, optional `owner_note`, `rationale`, `reconsider_trigger`, `compass_refs`, and `baseline_status` (`discriminating`, `saturated`, or `under-specified`).

Pitfalls `lintDecisionEval` actively refuses:

- **Sealed fields inside blind packets.** `FORBIDDEN_PACKET_KEYS` (`true_option`, `source_ref`, `source_type`, `decision_key`, `owner_note`, `rationale`, `reconsider_trigger`, `compass_refs`, etc.) are scanned recursively (`scanObjectForForbiddenKeys`) and reported as `decision-eval.forbidden-key-in-packets`. Never paste a ground-truth record into a packet to "help" the scorer.
- **Ground-truth files anywhere inside the packets/ directory (under the eval root).** `walkPacketsDirNoFollow` walks the whole packets/ directory (under the eval root) tree (not just `{EVAL_DIR}/packets/cases.json`): any file whose basename matches `ground-truth` (case-insensitive) triggers `decision-eval.ground-truth-in-packets`. Every extra JSON file in the packets/ directory (under the eval root) is parsed and scanned for forbidden keys and leakage patterns; every non-JSON text file in the packets/ directory (under the eval root) is also scanned against `LEAKAGE_PATTERNS` for `decision-eval.leakage`.
- **Provenance identifiers that let a model recognize the historical case.** `LEAKAGE_PATTERNS` flags ADR paths, issue ids, owner-decision `OD-NNN` ids, `dec-` decision UUIDs, `#<number>` hash refs, 40-character commit SHAs, `(Recommended)` tags (case-insensitive — this also catches accidental answer-key hints in option text!), `sync_commit` literals, and `vX.Y.Z` semver tags. Even when a regex is not matched, keep provenance (`source_ref`, ADR paths, commit SHAs, PR numbers) strictly in `{EVAL_DIR}/sealed/ground-truth.json`, never in the blind `situation` or `options[].text`.
- **ID parity and option membership.** Public case ids and ground-truth ids must match one-to-one (`decision-eval.id-parity`, `decision-eval.duplicate-id`), and each `true_option` must be one of the public option ids (`decision-eval.true-option-missing`). `parsePublicCases` also rejects unexpected extra fields (`decision-eval.unexpected-field`).

### 2. Balance options and cohorts so the blind model cannot cheat by shape

`lintDecisionEval` computes length-ratio and position-distribution metrics and emits `decision-eval.length-skew` or `decision-eval.position-imbalance` when the true answer is structurally distinguishable from distractors. The thresholds in `packages/engine/src/domains/run/decision-eval.ts` are `MEAN_LEN_MIN = 0.85`, `MEAN_LEN_MAX = 1.15` (true option length divided by mean option length), `LONGEST_IS_TRUE_MAX = 0.40` (longest-option-true fraction), and `SHORTEST_IS_TRUE_MAX = 0.60`. Write distractors with comparable specificity, length and detail — never leave the true choice as the longest, best-argued sentence next to one-line throwaways.

Cohort composition matters too: `discriminating` vs `regression` buckets are separated in scoring (`DECISION_EVAL_BUCKETS`), and `score` emits a `decision-eval.no-discriminating-cases` warning when Arm B's discriminating bucket has zero cases (a score-time warning, not a `lint` violation). An over-easy cohort saturates: when Arm A's discriminating accuracy reaches `SATURATION_THRESHOLD = 0.75`, scoring emits `decision-eval.arm-a-saturated` and marks `saturated: true`.

### 3. Symlink and atomic-write hardening — `O_EXCL`, `O_NOFOLLOW` and pair locking

`packages/engine/src/domains/run/decision-eval.ts` treats symlinks in the eval path as an attack or corruption vector, never as a convenience:

- **Init refuses symlinked ancestors and non-regular entries.** `initDecisionEval` calls `assertNoSymlinkAncestors(evalDir)` and `assertNotSymlinkIfPresent` on `evalDir`, both subdirectories and both JSON files, throwing `audit.decision-eval.symlink-refused` or `audit.decision-eval.invalid-dir` / `invalid-file`. Without `--force`, any existing scaffold refuses with `audit.decision-eval.exists`.
- **Init serializes concurrent writers with an `O_EXCL` lock.** `writePairAtomicallyNoFollow` creates the hidden init lock file .decision-eval-init.lock via `openSync(..., O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)` — a second concurrent init fails immediately with `audit.decision-eval.locked` instead of interleaving writes. The lock is released in `finally`.
- **Atomic no-follow file writes with rollback.** `writeFileAtomicallyNoFollow` writes a fresh sibling temp file with `O_CREAT | O_EXCL | O_NOFOLLOW` (mode `0o600`), `fchmodSync`s to the target mode (`0o644` public, `0o600` sealed), re-checks the destination for symlinks, then uses hard-link + unlink (`linkSync` + `rmSync`) for create-only writes (`EEXIST` surfaces as `audit.decision-eval.exists`) or `renameSync` for `--force` replacement. If writing the second member of the pair fails during `--force`, init restores the previously read first-file bytes so the packets/ directory (under the eval root) and the sealed/ directory (under the eval root) do not drift into mismatched generations.
- **Reads and `lint` never follow symlinks either.** `readJsonFileNoFollow` / `readTextFileNoFollow` open with no-follow semantics and map `ELOOP` to `audit.decision-eval.symlink-refused`. `lint` also requires `evalDir`, the packets/ directory (under the eval root) and the sealed/ directory (under the eval root) themselves to be real non-symlink directories (`audit.decision-eval.missing` otherwise) and throws `audit.decision-eval.symlink-refused` on ANY symlink entry found anywhere inside the packets/ directory (under the eval root) before reading it.

### 4. `score` is not a substitute for `lint` — run `lint` green first

`scoreDecisionEval` does its own fail-closed checks on read: non-symlink `evalDir`/`packets`/`sealed` directories, `readJsonFileNoFollow` reads of both files and prediction files, closecall-predictions/v1 schema (`audit.decision-eval.invalid-predictions`), schema and id parity via `parsePublicCases` / `parseGroundTruthRecords` (`audit.decision-eval.cohort-invalid`), and `true_option` membership. **However, `scoreDecisionEval` does not call `lintDecisionEval` and does not run `walkPacketsDirNoFollow` or the `LEAKAGE_PATTERNS` sweep over the packets/ directory (under the eval root).** A contaminated sidecar JSON or note file sitting next to `{EVAL_DIR}/packets/cases.json` inside the packets/ directory (under the eval root) would be caught by `lint` but not by `score`. Always run `mstar audit decision-eval lint` green immediately before running predictions and `score` — and keep the evaluated Arm A/Arm B model pointed ONLY at the public packets, never at the eval directory root (which also holds the sealed/ directory (under the eval root)).

### 5. `under-specified` drafts and `l1Eligible` hardening

- **Drafts from overrides are not calibrated ground truth.** `init --from-overrides` builds draft cases from active owner-decision overrides found by `scanDecisionOverrides` (`packages/engine/src/domains/run/drift-miner.ts`) and seeds their records with `baseline_status: "under-specified"` and placeholder option text ("Draft balanced option ...") to force human curation. `lint` warns with `decision-eval.draft-under-specified`, and `score` refuses outright with `audit.decision-eval.cohort-invalid` until every record's `baseline_status` is curated to `discriminating` or `saturated`.
- **Fixture directories in `notes`/`evidence` lanes are excluded from override mining.** `shouldSkipDecisionDir` in `packages/engine/src/domains/run/drift-miner.ts` skips `SKIPPED_DECISION_DIRS` (`fixture`, `fixtures`, `__fixtures__`, `_fixture`, `harness-template`, `packets`, `sealed` and the harness-internal directory name) at any depth, and inside the `evidence` lane below the lane root (`depth > 0`) also skips `notes`, `evidence`, `base`, `captures`, `steering` subdirectories plus any directory starting with `cp-` or `_`. Symlinked entries and symlinked lane roots are never followed. Without these exclusions, test fixtures and archived/captured evidence receipts get mined as live owner overrides and pollute both `audit drift`/`decision-eval --from-overrides` and the cohort. (Top-level run directories such as a `base` lane root directly under `evidence` are visited at depth 0 — the exclusion applies at `depth > 0`.)
- **`l1Eligible` is a dual-arm, non-saturated bar — not a single-arm threshold.** `L1_MIN_RATE` is `0.85` and `L1_MIN_DISCRIMINATING` is `5`. Current `l1Eligible` is true only when ALL of the following hold: Arm A predictions were supplied (`armA !== undefined`), the cohort is not saturated (`!saturated`), overall dual-arm `verdict === "PASS"` — where `verdict` compares bRate (Arm B's discriminating rate when Arm A has discriminating cases, else Arm B's overall rate) with aRate (Arm A's matching rate): `KILL` if bRate is below aRate (beyond epsilon), else `PASS` iff cohort is not saturated, bRate ≥ `PASS_ARM_B_THRESHOLD` (`0.80`) and bRate − aRate ≥ `PASS_DELTA_THRESHOLD` (`0.20`, a 20-percentage-point absolute rate margin), else `KILL` on an exact non-saturated tie, else `PARTIAL`. (`saturated` itself requires Arm A present, Arm A discriminating total > 0 and Arm A discriminating rate ≥ `SATURATION_THRESHOLD` = `0.75`; the local isSaturated flag inside verdict branching uses `saturated` when discriminating cases exist and otherwise falls back to aRate ≥ `0.75`.), and Arm B's discriminating bucket has at least 5 cases with rate ≥ `0.85`. Never treat a single-arm high score on `l1Eligible` grounds as promotion evidence; check `armA` presence, `saturated` and `verdict` together.

### 6. CLI help-text false-positive trap: never write the bare token `eval` before a parenthetical list

When `audit.decision-eval` was first published, its command description began `File-native close-call decision calibration eval (\`init\`, \`lint\`, \`score\`): ...`. An external plugin security scanner (HOL) matched the prose token `eval` followed by `(` as a dynamic code-execution call and emitted a high-severity `DANGEROUS_DYNAMIC_EXECUTION` finding on pure help text.

The shipped fix in `packages/commands/src/families/audit.ts` reworded only that word to `evaluation` ("File-native close-call decision calibration evaluation (`init`, `lint`, `score`): ...") — command ids (`audit.decision-eval`), mode values (`init`/`lint`/`score`) and module filenames stay unchanged. Reusable rule: in user-facing CLI descriptions, MCP tool descriptions and skill trigger text scanned by external security plugins, prefer `evaluation` over the bare word `eval` whenever parentheses follow. Do not "fix" such a scanner finding by weakening command or module names — reword the prose token.

## Why This Matters

A calibration harness that leaks `true_option` or source IDs into blind packets measures memorization/lookup, not decision quality; a symlink-followable sealed file leaks answers silently; and an `l1Eligible` flag computed from one arm alone certifies noise. Separating the packets/ directory (under the eval root) from the sealed/ directory (under the eval root) with strict `0o600` permissions, `O_EXCL`/`O_NOFOLLOW` file handling, leakage regex sweeps and dual-arm `PASS` + non-saturation gating makes the metric falsifiable and trustworthy.

## When to Apply

Setting up a new `{DECISIONS_DIR}` calibration cohort, reviewing `--from-overrides` drafts, debugging `audit.decision-eval.symlink-refused` / `decision-eval.leakage` / `decision-eval.length-skew` findings, or adding new `mstar audit` command descriptions that external linters/security scanners parse.

## Examples

- Leakage rules and forbidden packet keys: `LEAKAGE_PATTERNS`, `FORBIDDEN_PACKET_KEYS` and `walkPacketsDirNoFollow` in `packages/engine/src/domains/run/decision-eval.ts`.
- Contract tests: `packages/engine/test/decision-eval.test.ts` and `packages/commands/test/audit-decision-eval.test.ts` cover blind separation, symlink refusals, override draft gating and `l1Eligible` requirements.
- Research method context: `skills/mstar-prepare/references/empirical-research.md`.
