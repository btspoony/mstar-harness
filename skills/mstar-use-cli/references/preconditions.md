# Preconditions

Most CLI friction is a precondition, not a syntax error: the command was right, the root was wrong, the cwd answered a different question, or a token came from an earlier state. This file collects the preconditions every family shares, in the order they must be established, and what each missing one looks like when it fails.

This is a diagnostic map, not a mandatory setup ladder. Invoke the intended public action first; read an `applied`/`partial`/replay receipt before deciding whether any repair is needed.

## 1. Which harness root

Commands that touch harness state resolve a harness directory first. The root is fixed: **`<git main worktree root>/.mstar/`**. It is derived from Git only; no `.mstarc` key, environment variable or candidate chain moves it.

- `harness_dir` is retired: a `.mstarc` may still declare it, the value is parsed and ignored, and the root stays `<main>/.mstar`. No file edit is required.
- `MSTAR_HARNESS_DIR` is retired: the value is read and ignored, never selects a root, and needs no `unset`.
- `.agents/`, `.plans/` and `plans/` are never probed or adopted; a repository whose only harness is one of them is not an error — it simply resolves no harness root. `mstar harness init` is how a root comes into existence; `mstar store upgrade --operator <name>` then establishes the collaboration lane.
- A CLI process outside any Git work tree names the root with `--harness <absolute .mstar>`; without it the command refuses and names both recoveries.

A linked checkout resolves the main worktree's `.mstar`; its own `.mstarc` is a tracked copy whose layout declaration does not move the root.

Two resolutions coexist in the CLI and can disagree from the same cwd:

| Resolution | Derived from | Consequence |
|---|---|---|
| process root | the main worktree of the repository, not the checkout the process sits in | a command run inside a linked worktree still addresses the control harness |
| local probe | the process cwd, bounded by the workspace root | a feature worktree resolves whatever harness-shaped directory *it* happens to carry, or nothing |

Use `mstar harness paths` to see what the current cwd resolves before running anything that reads or writes process state. Its top-level members are the **effective** answers: in a linked checkout `harnessDir` is the control harness, `linkedWorktree: true`, and `controlRoot` / `controlHarnessDir` name the main checkout and its harness.

## 2. Control root vs feature worktree

| Lives in | Content |
|---|---|
| control root (main worktree) | plan files, `runs/<id>/ledger.json`, review bundles and notes |
| feature worktree | the product source changes under review |
| tracked results | knowledge and specs — they follow Git, so they are visible from every worktree |

Consequences:

- coordinator verbs belong to main-worktree residency, or to the recorded delivery worktree for delivery-merge steps; running them from a product checkout is a precondition failure;
- a CLI command run from the feature worktree derives the control root through Git; an MCP call must name it explicitly;
- the reverse also holds: writing product files from the control checkout mixes the two domains, and a worktree check will notice.

## 3. cwd neutrality

Git-derived checks derive the main worktree, the branch and clean-state facts from the **process cwd**. Inside a linked worktree that derivation answers a different question than the one the run recorded, so a check can pass or fail for reasons unrelated to the work.

- Run topology and residency checks from a neutral cwd — the control checkout.
- Treat the cwd as an input, like a flag: if the same command gave two answers, the cwd is the first thing to check.

## 4. Identity and authority

A harness has two separate authority records in two domains: the collaboration lane's `collaboration_meta.authority_state` governs issue, milestone and repository-identity operations, while file-native run state lives under `{HARNESS_DIR}/runs/<id>/ledger.json`. Use `mstar status snapshot` to list active runs and `mstar run status --run <id>` to inspect one ledger.

There is no execution store to activate or upgrade. A repository holding file-era execution inputs uses the published prior release line bridge in `docs/migration-6.0.md` before upgrading its collaboration lane. Issue mutations use explicit `--actor`, `--operation-id` and issue CAS `--expect-issue`; host-provided session identity is attribution only.

## 5. Operation and revision inputs

| Input | Meaning |
|---|---|
| Run id | File-native ledger id under `runs/<id>/ledger.json`; `--run <id>` addresses status/track/land/archive |
| Operation id | Replay key for exactly one intended issue mutation |
| Issue revision | Issue read/capture receipt, passed as `--expect-issue` |
| `--harness <abs>` | Explicit control root when workspace discovery conflicts with a nonstandard harness |

## 6. Diagnose an actual conflict

Run the requested intent first. If it cannot establish a unique target, root, caller or foreign-holder disposition, use the refusal to identify that one missing fact; do not execute every row below as preflight.

| Conflict | Operator input only when needed |
|---|---|
| ambiguous root or target | choose the correct control root or run id |
| foreign live holder or stopped owner | authoritative stop/transfer evidence and authorization |
| caller identity unavailable | acquire the correct independent identity; never infer it from a reference |

## 7. When a precondition cannot be met

- If no harness root is reachable, fail closed with bootstrap guidance (`mstar harness init`; a workspace with file-era inputs uses the prior-release bridge in `docs/migration-6.0.md`) rather than reconstructing state by hand or by prose.
- For collaboration writes, establish the lane with `mstar store upgrade --operator <name>` before retrying the refused command.
