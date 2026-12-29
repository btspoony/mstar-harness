---
name: mstar-use-cli
description: "Use when choosing, running or interpreting `mstar`/`mstar-harness` CLI commands: family selection, semantic preconditions (control root, cwd, actor, issue revision/operation id), exit codes and refusal codes."
---

# CLI contract (`mstar-use-cli`)

The CLI is the harness's machine surface: gates, run-ledger writes, collaboration writes and validators sit behind it. This skill is the index that says **which family answers a task, what must be true before running it, in what order a sequence goes, and how to read the answer**.

It is deliberately silent in one direction. Command help is generated from the same source that parses the arguments, so it is the only non-drifting owner of flags, option wording and argument shapes. Help cannot express cross-command choice, preconditions, sequence order or refusal meaning — those are what this skill owns.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand after the owning topical or method skill when running or interpreting `mstar` / `mstar-harness` commands; read `mstar-harness-core` only for lifecycle/authorization conflict, and `mstar-host` when host tool shapes decide launch. Run progress lives in file-native ledgers under `{RUNS_DIR}/<id>/` (written by `mstar run` verbs); issues/milestones live in the collaboration lane (written by `mstar issue` / `mstar milestone` verbs). Never reconstruct a refused write by editing `ledger.json` or `collaboration.db` by hand.

## Scope

Load when:

- a CLI command must be run, or output from one must be interpreted;
- a topical skill's engine-check callout pointed here;
- an exit 1 / 2 came back and its meaning is unclear, or a command refused for a reason that looks like a missing precondition;
- a decision is needed between families (read a run or issue, close a run, record track scope, land a track, check a worktree, run a lint);
- an issue mutation must be written under its current actor, operation id and issue revision (`--expect`), or a run write must respect ledger state and `merge.lock`.

Do not load for:

- installation, host bootstrap, per-host config — `INSTALL.md` plus `mstar-host`;
- flags, option wording, per-command argument shapes — the CLI help and `mstar schema --command <id>` own them;
- field schemas (`mstar-artifacts`), iteration phase semantics (`mstar-iteration`), checkout rules (`mstar-branch-worktree`), role preset decisions (`mstar-roles`);
- slash commands (`/amazing-audit`, `/amazing-wish`, …). They ship with the host plugin, not the CLI binary; their owning skills (`mstar-audit`, `mstar-wish`, …) hold their contracts.

## Workflow

### 1. Task → command family

Start with the intended ordinary action, not a universal preflight chain. The CLI publishes each command's owning skill (`details.skill` on refusals; `Skill:` in `--help`). Full task→family table and family notes → **`references/task-family-index.md`**. Validator/lint families → `references/checks-and-lints.md`. Repo-local readiness and host bootstrap run through the top-level installer verbs (unquoted: mstar setup --check, mstar init --target <target>) and harness scaffolding through `mstar harness init`; `mstar doctor` checks host/install health.

### 2. Conflict diagnostics (not a preflight chain)

Use `references/preconditions.md` when a verb refuses for a required fact; its code and facts name the one missing or conflicting input (control root/cwd, run state, `merge.lock`, collaboration lane, or stale `--expect`). Issue writes take `--actor` and `--payload`/`--file` (plus explicit `--operation-id` for replay); `triage|close|reopen|waive|duplicate|supersede|link` also require `--expect <n>` from `mstar issue show --id <id>` (`milestone assign` uses `--expect-issue`). On stale `--expect`, re-read and rerun keeping `--operation-id`, `--actor` and payload unchanged. There are no session or execution tokens. Repeated refusal is not a diagnostic method — friction budget → **`mstar-harness-core`** § 定向执行与验证边界.

### 3. Run and planboard lifecycle shape

File-native runs go `mstar run init` → `mstar run track` (scope/branch/worktree/status) → optional `mstar verify` steps → `mstar run land` (per landed track, under `merge.lock`) → `mstar run archive` (terminal outcome + reason). Short-term pointers go through `mstar planboard add|show|done|prune`. Verb shapes, `merge.lock` recovery, verification and workbench sequences → `references/plan-and-workflow.md`; close-out, issue lane and store lifecycle → `references/status-and-registers.md`.

## Decision Rules

- **The command→skill pointer is published by the CLI.** It is derived from the command definitions (`details.skill` on refusals, a `Skill:` line in CLI help); do not restate the mapping in this skill or any document.
- **Canonical binary is `mstar-harness`.** `mstar` shares its bin namespace with an unrelated npm package: outside harness installs, a package runner resolves `mstar` to that tool, and global co-install overwrites the shim (last install wins). Prefer `mstar-harness` in scripts, CI, and copyable snippets.
- **Review workbench (`view`).** Owner-facing session (never short-lived subagent): proactively start `mstar-harness view serve --target <selector>` as default Owner preview/decision surface; never raw prototype URL or asking first (raw path is fallback only). `--target`: bundle id, relPath, unique title, or view-root file; `--file <subPath>` (bad/`.json`/no target → `view.file-not-found`); route isolation (`403 view.target-out-of-scope`), scoped SSE. Reuse an active listener only if reachable in this session and its target/config includes the requested bundle (target, file, bind, lang, read-only, trust-proxy allowlist), else start one; `--bind tailscale` (CGNAT `100.64.0.0/10`) else `127.0.0.1`, `--lang <zh|en>` (or `auto`); lead with tokenized workbench URL; stop the listener on confirmation or close. `mstar view list` (`--root`/`--pending`); `mstar view decisions` covers `notes`/`evidence` bundles, not `iterations` (`--wait`/`--timeout`/`--since`); CLI-only `mstar view decide` (exact `--bundle`, `--key`, `--revision`, `--action`); `--harness` picks root; Revise supersedes; no lifecycle authority.
- **Snapshot (`status snapshot`).** Read-only file-native run ledger summary: `{ runs, review: { bundles, pendingDecisions } }` over active, non-archived ledgers under the resolved `{RUNS_DIR}` plus review bundles and pending decisions; filters `--root <notes|iterations|evidence>` and `--pending`. Carries no CAS or session token fields.
- **Exit codes: `0` ok, `1` engine refusal, `2` usage.** `0` includes idempotent no-ops and read-only reads. `1` carries a stable machine code; a refused call's commit state is action-local and stated by its receipt. `2` is a usage error — unknown flag, missing required argument or option, malformed or relative path where an absolute one is required, unreadable payload.
- **Flags come from the CLI help, never from this skill.** Run the group help, or the verb help, before guessing an option; the group help is also the authority for which verbs exist at all.
- **Verification (`verify`).** Every core verb (`init`/`packet`/`record`/`resolve-memo`/`status`) requires `--run <id>`. `packet` requires `--cp <CPk>` and an observation; `record` requires `--cp` and `--verdict` (five verdict tokens); `resolve-memo` requires `--memo` and `--disposition`. Base-first runs pass `--base-status <captured|feature-absent|not-applicable>` and `--base-reason`. Evidence lives under `{HARNESS_DIR}/evidence/<run-id>/` (or `<run-id>/<plan-id>/` when `--plan` differs); observation/report paths inside `{SDD_DIR}/` refuse.
- **Refusal semantics are action-local.** Read the receipt rather than assuming commit state. Refresh a stale `--expect` by re-reading the issue. An archived run refuses track/land writes (`run.archived`); a held `merge.lock` refuses (`run.merge-lock-active` / `run.merge-lock-live`). `--force-stale-lock` is only for a stale lock after confirming its holder process is dead — never a routine retry flag.
- Evidence digests record provenance, not immutable report bytes; semantic verification/review and source-proof rules still apply.
- **Streams are per command and mode — observe, never infer.** Machine output and structured refusals write to **stdout**; human success is usually one stdout line (some verbs use stderr), and usage errors/refusal details may go to **stderr**. Exit code is the verdict; empty stdout alone is not failure.
- **The CLI you run may lag the source you read.** Global installs run published builds; workspace entries run built output until rebuilt. Rebuild or re-resolve when results contradict source.
- **Never write run or issue state by editing a file.** Run ledger state changes go through `mstar run` verbs; issue/milestone state changes go through their public verbs. Never hand-edit `ledger.json`, delete a live `merge.lock`, or write `collaboration.db` bytes directly.
- **Never hand coordinator authority to a leaf.** `--actor` attribution, operator credentials and confirmation records stay with the authorized caller; leaf tasks carry only owned scope, paths and evidence paths.
- **A validator's `OK` is a statement about its own contract only.** Exit 0 means no violations of that check — not that the content is correct, complete or current.

## Evidence

A CLI claim is proven when:

- the command was actually run, or the result is a machine object a command produced this round — not a recollection of documentation;
- the exit code matches the family contract, and a `1` is reported with its stable code and message;
- preconditions were explicit: absolute paths, an explicit `--harness <abs>` or unambiguous Git control root, an active run ledger for track writes, `--actor` and an explicit `--operation-id` for replayable issue writes, and fresh `--expect` / `--expect-issue` revisions read from the lane immediately before a CAS mutation;
- no refusal was retried blindly: a stale `--expect` was refreshed from `mstar issue show --id <id>` and a `merge.lock` refusal was diagnosed with `mstar run status --run <id>` before any recovery;
- commands quoted in a plan, report or handoff are re-runnable as written, with real absolute paths or visibly-marked placeholders;
- for a validator, the cited check is the one that covers the claim being made.

## References

| Open | When |
|---|---|
| `references/plan-and-workflow.md` | When initializing, tracking, landing or archiving file-native runs, using planboard, or sequencing `verify --run` and `view` |
| `references/status-and-registers.md` | When reading run status/snapshots, closing a run, mutating or querying the issue/milestone lane, or upgrading/backing up/restoring collaboration stores |
| `references/checks-and-lints.md` | When running validators, lints, `pr` checks/gates, `review`, `worktree verify` or `audit` commands |
| `references/preconditions.md` | When a command refuses on harness root, cwd/worktree, collaboration lane, merge lock or issue CAS `--expect` preconditions |
| `references/task-family-index.md` | When choosing which surviving command family answers a task |
