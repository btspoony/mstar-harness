# Preconditions

Most CLI friction is a precondition, not a syntax error: the command was right, the root was wrong, the cwd answered a different question, a lock was held, or an issue CAS revision came from an earlier state. This file collects the preconditions every family shares, in the order they must be established, and what each missing one looks like when it fails.

This is a diagnostic map, not a mandatory setup ladder. Invoke the intended public action first; read its receipt or refusal before deciding whether any repair is needed.

## 1. Which harness root

Commands that touch harness state resolve a harness directory first. The root is fixed: **`<git main worktree root>/.mstar/`**. It is derived from Git only; no `.mstarc` key, environment variable or candidate chain moves it.

- `harness_dir` in `.mstarc` is parsed and ignored; the root stays `<main>/.mstar`. No file edit is required. `project_dir` is refused with `harness.layout-key-retired`.
- `MSTAR_HARNESS_DIR` is read and ignored; it never selects a root and needs no `unset`.
- `.agents/`, `.plans/` and `plans/` are never probed or adopted as `{HARNESS_DIR}`; a repository whose only harness-shaped directory is one of those resolves no harness root. `mstar harness init` creates `<main>/.mstar`; `mstar store upgrade --operator <name>` establishes its collaboration lane.
- A CLI process outside any Git work tree names the root with `--harness <absolute .mstar>`; without it the command refuses and names recovery.
- `runs_dir` in `.mstarc` relocates `{RUNS_DIR}` (default `{HARNESS_DIR}/runs/`); `mstar harness paths` reports the resolved `runsDir`.

A linked checkout resolves the main worktree's `.mstar` for process state; its own tracked `.mstarc` supplies shared layout values without moving the root.

Two resolutions coexist in the CLI and can disagree from the same cwd:

| Resolution | Derived from | Consequence |
|---|---|---|
| process root | the main worktree of the repository (`controlHarnessDir`), not the linked checkout the process sits in | a command run inside a linked worktree still addresses the control harness for run ledgers, notes and evidence |
| local probe | the process cwd, bounded by the workspace root | reported under `local` by `mstar harness paths`; never confuse it with `controlHarnessDir` |

Use `mstar harness paths` to see what the current cwd resolves before running anything that reads or writes process state. In a linked checkout the top-level `harnessDir` is the control harness, `linkedWorktree: true`, and `controlRoot` / `controlHarnessDir` name the main checkout and its harness.

## 2. Control root vs feature worktree

| Lives in | Content |
|---|---|
| control root (main worktree) | `{PLAN_DIR}` files, `{RUNS_DIR}/<id>/ledger.json` and `merge.lock`, `{HARNESS_DIR}/evidence/`, `{NOTES_DIR}`, `{REVIEW_DIR}`, `planboard.md` |
| feature / track worktree | the product source changes under review (recorded on the track as `tracks[].worktree` / `tracks[].branch`) |
| tracked results | knowledge, specs and ADR — they follow Git, so they are visible from every worktree |

Consequences:

- run ledger writes and control-plane reads belong at the control root; track Git work happens in the recorded track worktree;
- a CLI command run from a linked worktree derives the control root through Git (`mstar harness paths` reports it); an MCP call or ambiguous workspace must name `--harness <abs>` explicitly;
- the reverse also holds: writing product source edits in the control checkout violates the control-clean gate (`mstar worktree verify --control-clean`).

## 3. cwd neutrality

Git-derived checks derive the main worktree, the current branch and clean-state facts from the **process cwd**. Inside a linked worktree that derivation answers a different question than the one the run recorded, so a check can pass or fail for reasons unrelated to the work.

- Run worktree topology and residency checks (`mstar worktree verify`) from a neutral cwd — the control checkout — or pass explicit `--harness` and mode selectors as the verb's help specifies.
- Treat cwd as an input, like a flag: if the same command gave two answers, the cwd is the first thing to check.

## 4. Identity, authority and the collaboration lane

A repository has two separate runtime authority surfaces: the collaboration lane (`collaboration_meta.authority_state` for local/mirror; bound provider for remote) governing issue, milestone and repository-binding operations, and file-native run state in `{RUNS_DIR}/<id>/ledger.json` governing run and track progress. Use `mstar status snapshot` to list active runs and `mstar run status --run <id>` to inspect one ledger.

There is no execution store to initialize, activate or upgrade, and no execution session token. Run ledgers need only `mstar run init` (plus `--run <id>` on later verbs). Collaboration commands need an ACTIVE collaboration lane: when none exists they refuse `collaboration.not-initialized` (exit 1), recovered by `mstar store upgrade --operator <name>` (after `mstar harness init` if `{HARNESS_DIR}` itself is missing). Leaf-seat sessions (`MSTAR_LEAF_SEAT=1` / `DSH_MSTAR_LEAF_SEAT=1`) cannot call coordinator-seat verbs: `verify resolve-memo`/`unlock-tests` refuse `verify.leaf-seat-forbidden`, `run archive` refuses `run.leaf-seat-forbidden`, `view decide` refuses `view.leaf-seat-forbidden`.

Issue mutations require `--actor` (`pm` | `mgr` | `orche`) and, on CAS-guarded verbs (`triage`/`close`/`reopen`/`waive`/`duplicate`/`supersede`/`link`), `--expect <n>` from `mstar issue show --id <id>`; `milestone assign` requires `--expect-issue <n>` plus `--reason`. Host-provided session identity is attribution only and is never a credential a caller declares or forwards.

## 5. Operation, lock and revision inputs

| Input | Meaning |
|---|---|
| `--run <id>` | Run ledger id under `{RUNS_DIR}/<id>/`; required on `run status`/`track`/`land`/`archive` and all five core `verify` verbs |
| `merge.lock` | Transient `O_EXCL` lock in the run directory; a live or unconfirmed lock refuses `run.merge-lock-active` / `run.merge-lock-live` |
| `--operation-id` | Replay key on `mstar issue` write verbs (auto-generated when omitted; pass explicit stable id for retry-safe writes). `milestone` and `store collaboration bind` use `--operation <id>` instead |
| Issue revision | Current issue revision from `mstar issue show --id <id>`, passed as `--expect` on issue CAS verbs and `--expect-issue` on `milestone assign` |
| `--harness <abs>` | Explicit control harness root for non-Git cwd, MCP callers or ambiguous discovery; never moves the Git-derived main root |
| `--packet <abs>` | Canonical blind packet path from `mstar verify packet`; required for `--verdict on-track` on `visual`/`behavioral` |
| `--owner-waiver-receipt <id>` / `--owner-decision-file <abs>` | Active Owner decision receipt (`OD-NNN`/`dec-...`) and optional explicit `owner-decisions.md` for `verify packet`/`resolve-memo` waivers |
| `--fixture-file <abs>` | Tracked machine-readable fixture path on `verify init|packet|record` (never under `{HARNESS_DIR}`/`.mstar/`) |

## 6. Diagnose an actual conflict

Run the requested intent first. If it refuses, read its `code` and `details` and supply only the one missing fact — never execute every row below as preflight.

| Conflict (typical signal) | Operator input only when needed |
|---|---|
| ambiguous or missing root (`status.harness-not-found`, `planboard.harness-unresolved`) | pass `--harness <abs>` or run `mstar harness init` if the control harness is absent |
| missing collaboration lane (`collaboration.not-initialized`) | run `mstar store upgrade --operator <name>` with required `--operator` |
| stale issue CAS (`--expect` mismatch) | re-read with `mstar issue show --id <id>`, retry with fresh `--expect` and unchanged `--operation-id` and payload |
| held run lock (`run.merge-lock-active` / `run.merge-lock-live`) | wait for live holder; only after confirming holder death pass `--force-stale-lock` on the original verb |
| archived run (`run.archived`) | do not force — initialize a new run with `mstar run init --id <new-id>` |
| open Steering Memo (`coordination.steering-unresolved`) | resolve via coordinator-seat `mstar verify resolve-memo --run <id> --plan <id> --memo <memo-id> --disposition ...`; `fixed-and-reverified` needs latest post-failure `on-track`, `owner-waived` needs `--reason` + active Owner receipt |
| leaf-seat refusal (`*.leaf-seat-forbidden`) | move coordinator-seat work (`verify resolve-memo`/`unlock-tests`, `run archive`, `view decide`) to the non-leaf coordinator/PM session |
| verify packet/waiver/base refusals (`verify.packet-contaminated`, `verify.prototype-waiver-unattested`, `verify.base-missing`) | rebuild packet via `mstar verify packet` (`--packet`), add an active Owner receipt or `--in-slice`/`--deferred` fix, or supply paired Base+CP observations / `--base-status feature-absent --base-reason` |
| usage refusal (`command.invalid-input`, exit 2) | run verb `--help` or `mstar schema --command <id>` and fix the named flag/payload field |

## 7. When a precondition cannot be met

- If no harness root is reachable, fail closed with bootstrap guidance (`mstar harness init`) rather than reconstructing state by hand or by prose.
- If the collaboration lane cannot be established, leave run ledgers untouched, report the exact refusal code and recovery, and do not fall back to writing issue state into Markdown files.
