# Run and planboard transport

Run-ledger shapes, `merge.lock` discipline, planboard, verification and workbench sequencing. Field semantics → `mstar-artifacts`; iteration → `mstar-iteration`; checkout safety → `mstar-branch-worktree`; verification → `mstar-verification`.

## File-native run ledgers

Each run owns `{RUNS_DIR}/<id>/` (default `{HARNESS_DIR}/runs/<id>/`; `.mstarc` `runs_dir` may relocate `{RUNS_DIR}` under the harness root):

- `ledger.json` — machine SSOT: `id`, `base`, `target`, `mode` (`single`/`multi`/`stack`), optional `plan`, `status` (`active` until archived), `tracks[]` (id, worktree, branch, ownedPaths, dependsOn, status, pr, head, merge facts), `archived`.
- `ledger.md` — human rendering rewritten atomically alongside `ledger.json` on every ledger write.
- `merge.lock` — short-lived `O_EXCL` lock held only inside a ledger-mutating critical section and released on exit. It is not a session or long-lived lease.

Never edit `ledger.json` or `ledger.md` by hand; all writes go through `mstar run` verbs.

## Normal run sequence

1. Initialize: `mstar run init --id <id> [--base <ref>] [--target <branch>] [--mode single|multi|stack] [--plan <plan-id>]` (`--base` defaults to `HEAD` resolved to a SHA; `--target` defaults to `main` — pass the real target branch explicitly when it is not `main`; `--mode` defaults to `single`). A duplicate id refuses `run.already-exists` with nothing changed — read it with `mstar run status --run <id>` or pick a new id.
2. Record track scope: `mstar run track --run <id> --track <track-id> [--worktree <abs>] [--branch <branch>] [--paths <p1,p2>] [--depends-on <t1,t2>] [--status <planned|active|blocked|landed>] [--pr <n>] [--head <sha>]`. Re-running updates supplied fields. On an archived run this refuses `run.archived`. A `landed` track whose worktree/branch/head would change refuses `run.track-reopen-required` until reopened explicitly with `--status active`.
3. Verify and review as needed (§ Verification; `mstar pr checks` before merge).
4. Land each track after its branch/PR merges into the target branch: `mstar run land --run <id> --track <track-id> [--merge-commit <sha>] [--target <branch>]`. `land` acquires `merge.lock`, enforces `depends-on` predecessor order (`--depends-on` tracks must already be `landed`), proves the landing in Git (for squash merges pass the explicit target-side `--merge-commit <sha>`, which must be an ancestor of the target branch, else `run.merge-commit-not-on-target` / `run.target-missing`), records the landed SHA and marks the track `landed`.
5. Close the run once tracks are landed or the run is abandoned: `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>`. It marks the ledger terminal and writes `ledger.md`. Re-running archive on a terminal run refuses `run.already-archived` (exit 1); read the ledger with `mstar run status --run <id>` to confirm terminal state. There is no run-reopen verb — open a fresh run id for follow-up work.

Track status updates on a landed track that only touch `--pr` or non-scope metadata stay ordinary `track` calls; changing branch/worktree/head always needs the explicit reopen first.

## Reading runs and snapshots

- `mstar run status --run <id>` — one-command cold read: aggregates `ledger.json`, live Git state of recorded checkouts, open verification Steering Memos and pending `mstar view` decisions. Read-only.
- `mstar status snapshot [--root <notes|iterations|evidence>] [--pending] [--harness <abs>]` — read-only control-plane summary `{ runs, review: { bundles, pendingDecisions } }`; `runs` lists active (non-archived) ledgers with id/status/mode/base/target/plan and per-track summaries. Refuses `status.harness-not-found` when the control harness directory does not exist.

## `merge.lock` refusals and recovery

- `run.merge-lock-active` (exit `1`): a lock file is present and was not acquired by this call. Inspect `mstar run status --run <id>` first; nothing was written.
- `run.merge-lock-live` (exit `1`): the recorded holder pid on this host is still alive. Never override a live holder — wait for it to finish or confirm and stop that process through its owner.
- Stale lock recovery: only after confirming the holder process is dead (crashed host / orphaned pid), repeat the original mutating command with `--force-stale-lock` (`run init`, `run track`, `run land`, `run archive` all support it). `--force-stale-lock` never bypasses `run.archived`, predecessor order, or Git ancestry proofs.

## Planboard (short-term memory)

`{HARNESS_DIR}/planboard.md` is the local short-term pointer board (layer 1 of the three-layer memory; long-term notes in `{NOTES_DIR}`, structured work items in `collaboration.db`). It is gitignored and never pushed to a provider.

- `mstar planboard show [--json] [--harness <abs>]` — reads and checks the board, reporting stale or missing-entry findings.
- `mstar planboard add "<text>" [--issue <id>] [--evidence <token>] [--review-after <date>]` — appends an entry; positional `<text>` is required. With `--issue <id>`, `<text>` is the ordering reason for that issue pointer. Omitting `--review-after` auto-creates a missing board with today + 14 days.
- `mstar planboard done <selector>` — marks/removes a matching entry by selector (positional).
- `mstar planboard prune [--dry-run]` — prunes stale/missing entries; `--dry-run` reports what would be pruned without rewriting the board.

Unresolvable control harness refuses `planboard.harness-unresolved` — pass `--harness <abs>` or run `mstar harness paths`.

## Verification (`mstar verify <verb> --run`)

All five core verification verbs require `--run <id>` and accept optional `--plan <id>` and `--harness <dir>`. Evidence is written under `{HARNESS_DIR}/evidence/<run-id>/` (or `{HARNESS_DIR}/evidence/<run-id>/<plan-id>/` when `--plan` differs from `--run`).

- `mstar verify init --run <id> [--plan <id> | --plan-file <abs> | --goal <text> | --goal-file <abs>] [--prototype-revision <rev>] [--prototype-file <abs>] [--surface visual|behavioral|none] [--base-sha <sha>] [--base-status captured|feature-absent|not-applicable] [--base-reason <text>]` — initializes or refreshes verification state and manifest.
- `mstar verify packet --run <id> --cp <CPk> [--observation <abs> | --observation-text <text>] [--base-observation <abs>] [--cp-observation <abs>] [--base-status <status>] [--base-reason <text>]` — builds the isolated blind verification packet (Goal Contract + observations, no raw source leaks).
- `mstar verify record --run <id> --cp <CPk> --verdict <on-track|impl-drift|prototype-drift|goal-or-assumption-break|evidence-missing> [--report <abs>] [--summary <text>] [--packet <abs>] [--attempt-id <id>] [--counterexample <text>] [--gap <text>]` — records an immutable attempt, emits a Steering Memo on drift or assumption break, and refreshes `digest.md` and manifest artifacts.
- `mstar verify resolve-memo --run <id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> [--reason <text>] [--recovery-attempt <attempt-id>]` — resolves an open Steering Memo; failing attempts stay immutable.
- `mstar verify status --run <id>` — manifest state, disk-scanned open Steering Memos, soft-lint warnings and next-command hints.

Base-first runs pass `--base-status captured` plus `--base-reason` when Base evidence is absent (`feature-absent` also needs `--base-reason`); `visual` packets refuse `verify.base-missing` without Base or a justified feature-absent status. Prototype inputs (`--prototype-revision` / `--prototype-file`) are validated symmetrically, and conflicting baselines refuse `verify.manifest-conflict`. Observation and report inputs must not point inside `{SDD_DIR}/`. Auxiliary verbs (`lock-tests`, `unlock-tests`, `bootstrap`, `doctor`, `journey`) are owned by `mstar-verification`; check `mstar verify` help for their flags.

## Workbench (`mstar view`)

- `mstar view serve --target <selector>` — starts the local review workbench HTTP server (Owner session surface; see SKILL.md Decision Rules for bind, language, reuse and stop rules).
- `mstar view list [--root <notes|iterations|evidence>] [--pending]` — lists review bundles and pending counts.
- `mstar view decisions [--pending] [--bundle <id>] [--wait] [--timeout <seconds>] [--since <receiptId>]` — reads owner decision receipts and pending decision requests.
- `mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action> [--option <id>] [--note <text>] [--supersedes <decisionId>]` — records an owner decision (exact bundle id and current `targetRevision` required; stale revisions refuse).

## Refusal quick map

| Refusal code | Meaning and recovery |
|---|---|
| `run.already-exists` | Ledger already exists; use `mstar run status --run <id>` or a new id |
| `run.archived` | Run is terminal; do not reopen, start a new run |
| `run.track-reopen-required` | Reopen the track with `mstar run track ... --status active` before changing scope anchors |
| `run.merge-lock-active` / `run.merge-lock-live` | Diagnose with `mstar run status`; `--force-stale-lock` only for a proven-dead stale holder |
| `run.merge-commit-not-on-target` | Merge into the target branch first (or fetch it), then pass the landed target commit |
| `collaboration.not-initialized` | Collaboration lane missing; bootstrap with `mstar store upgrade --operator <name>` |
| `status.harness-not-found` | No control harness; run `mstar harness init` or pass a valid `--harness` |

Retired plan, session and coordination-store verbs and their flags are unregistered: the parser answers exit `2` with `command.invalid-input`. Never work around a refusal by editing state files.
