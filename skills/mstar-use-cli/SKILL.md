---
name: mstar-use-cli
description: "Use when choosing, running or interpreting `mstar`/`mstar-harness` CLI commands: family selection, preconditions (control root, cwd, actor, issue revision/operation id), exit codes and refusal codes."
---

# CLI contract (`mstar-use-cli`)

The CLI is the machine surface: gates, run-ledger/collaboration writes and validators sit behind it. This skill indexes which family answers a task, preconditions, sequence and how to read answers.

Command help is generated from the parsing source and owns flags, option wording and argument shapes; help cannot express cross-command choice, preconditions, order or refusal meaning — this skill owns those.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand after the owning topical/method skill when running or interpreting `mstar`/`mstar-harness`; read `mstar-harness-core` only for lifecycle/authorization conflict and `mstar-host` when host tool shapes decide launch. Run progress lives in `{RUNS_DIR}/<id>/` (`mstar run`); issues/milestones live in the collaboration lane (`mstar issue`/`mstar milestone`). Never reconstruct refused writes by hand-editing `ledger.json` or `collaboration.db`.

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

Start with the intended action, not a preflight chain. The CLI publishes each command's owning skill (`details.skill`; `Skill:` in `--help`). Task→family table → **`references/task-family-index.md`**; validators/lints → `references/checks-and-lints.md`. Readiness/host bootstrap use top-level installer verbs (unquoted: mstar setup --check, mstar init --target <target>); harness scaffolding uses `mstar harness init`; `mstar doctor` checks host/install health.

### 2. Conflict diagnostics (not a preflight chain)

Use `references/preconditions.md` when a verb refuses for a missing fact; its code names the conflicting input (root/cwd, run state, `merge.lock`, lane, stale `--expect`). Issue writes take `--actor` and `--payload`/`--file` (plus `--operation-id` for replay); `triage|close|reopen|waive|duplicate|supersede|link` require `--expect <n>` from `mstar issue show --id <id>` (`milestone assign` uses `--expect-issue`). On stale `--expect`, re-read and rerun keeping `--operation-id`, `--actor` and payload unchanged. There are no session/execution tokens. Repeated refusal is not diagnosis — friction budget → **`mstar-harness-core`** § 定向执行与验证边界.

### 3. Run and planboard lifecycle shape

File-native runs go `mstar run init` → `mstar run track` (scope/branch/worktree/status) → optional `mstar verify` steps → `mstar run land` (per landed track, under `merge.lock`; open Steering Memo refuses `coordination.steering-unresolved`) → `mstar run archive` (terminal outcome + reason; steering-unresolved; leaf refuses `run.leaf-seat-forbidden`). Short-term pointers go through `mstar planboard add|show|done|prune`. Verb shapes, `merge.lock` recovery, verification and workbench sequences → `references/plan-and-workflow.md`; close-out, issue lane and store lifecycle → `references/status-and-registers.md`.

## Decision Rules

- **The command→skill pointer is published by the CLI.** Derived from command definitions (`details.skill`, CLI help `Skill:`); do not restate the mapping.
- **Canonical binary is `mstar-harness`.** `mstar` collides with an unrelated npm package: outside installs a package runner resolves `mstar` to it, and co-install overwrites the shim. Prefer `mstar-harness` in scripts, CI, snippets.
- **Review workbench (`view`).** In an Owner-facing session (never short-lived subagent), proactively start `mstar-harness view serve --target <selector>` as the default Owner preview/decision surface; never hand over a raw prototype URL without asking first. `--target`: bundle id, relPath, unique title, or view-root file; `--file <subPath>` (bad/`.json`/no target → `view.file-not-found`); route isolation (`403 view.target-out-of-scope`), scoped SSE. Reuse an active listener only if reachable in this session and its target/config includes the requested bundle/settings (target, bind, lang, read-only, trust-proxy), else start one; `--bind auto` (default) prefers Tailscale `100.64.0.0/10` else `127.0.0.1`; `--bind tailscale` fails closed (`view.tailscale-unavailable`); `--bind 127.0.0.1` is loopback-only; `--lang <zh|en>` (or `auto`); lead with the tokenized workbench URL; stop the listener on confirmation/close. `mstar view list` (`--root`/`--pending`) discovers `evidence:<run>[/<plan>]`; `mstar view decisions` for `notes`/`evidence`, not `iterations` (`--wait`/`--timeout`/`--since`); `mstar view decide` refuses leaves (`view.leaf-seat-forbidden`) and atomically syncs `steering:<memo-id>` via `resolveSteeringMemo`; `--harness` picks root; Revise supersedes; no lifecycle authority.
- **Snapshot (`status snapshot`).** Read-only `{ runs, review: { bundles, pendingDecisions } }` over active `{RUNS_DIR}` ledgers; filters `--root <notes|iterations|evidence>`, `--pending`; no CAS/session tokens.
- **Exit codes: `0` ok, `1` engine refusal, `2` usage.** `0` includes idempotent no-ops/reads. `1` carries a stable code; commit state is action-local per receipt. `2` is usage error — unknown flag, missing required arg/option, malformed/relative path, unreadable payload.
- **Flags come from CLI help:** check help first. OD-4 (`ask-first`; opt-in `skill_promotion_delegated`): `audit drift --include-curated-knowledge`, `audit override-review` (append-only ledger), `skill-draft generate` → `mstar-knowledge/references/regression-promotion-loop.md`.
- **Verification (`verify`).** Core verbs (`init`/`packet`/`record`/`resolve-memo`/`status`) take `--run <id>` (ledger-free `--run <slug>` allowed). `packet`/`record` need `--cp` (record `--verdict`); `resolve-memo` needs `--memo`/`--disposition`, is coordinator-seat only (`verify.leaf-seat-forbidden`; `fixed-and-reverified` needs latest post-failure `on-track`, `owner-waived` `--reason` + active Owner receipt, `plan-reopened` does not waive). On `visual`/`behavioral`, `on-track` requires canonical `--packet <abs>` (forged/replayed/stale/contaminated → `verify.packet-contaminated`); `--in-slice`/`--deferred` waivers refuse `verify.prototype-waiver-unattested` without an active receipt. Base-first passes `--base-status captured` when Base was captured, else `feature-absent`+`--base-reason`; `visual` packets refuse `verify.base-missing` without paired observations or justified `feature-absent`. Evidence lives under `{HARNESS_DIR}/evidence/<run-id>/` (or `<run-id>/<plan-id>/`); `{SDD_DIR}/` observation/report paths refuse.
- **Refusal semantics are action-local.** Read the receipt, not assumed commit state; refresh stale `--expect` from the issue. Archived runs refuse track/land writes (`run.archived`); held `merge.lock` refuses (`run.merge-lock-active`/`run.merge-lock-live`). Open Steering Memos block `run land`/`archive`/`pr merge-gate` (`coordination.steering-unresolved`, `pr.merge-gate.run-unreadable`); leaf-seat sessions refuse coordinator verbs (`*.leaf-seat-forbidden`). `--force-stale-lock` only for a confirmed-dead stale holder — never routine.
- Evidence digests record provenance, not immutable report bytes; semantic verification/review and source-proof rules still apply.
- **Streams vary by command/mode — observe exit code.** Machine output/refusals go to **stdout**; usage errors may go to **stderr**.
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
