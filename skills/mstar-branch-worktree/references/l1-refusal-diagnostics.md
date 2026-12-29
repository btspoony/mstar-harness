# L1 refusal diagnostics across hosts

> **Load when:** diagnosing `worktree.l1.*` / `worktree.main.*` codes from `mstar worktree verify` run-ledger modes.

- `worktree.l1.plan-not-found` / `track-missing` / `worktree.entry.track-missing`: plan or ledger track missing (or zero tracks on `--entry`) → `mstar run track --run <id> --track <plan-id> --worktree <abs> --branch <branch>`, or fix the run plan link.
- `worktree.l1.feature-scope-missing` / `feature-branch-missing`: ledger `worktree`/`branch` empty → set both with `mstar run track` (overlaps refuse `run.ownership-conflict`).
- `worktree.l1.feature-missing` / `checkout-probe-failed` / `branch-mismatch`: fix path/branch in Git to match ledger; never hand-edit `ledger.json` to hide a mismatch.
- `worktree.l1.feature-equals-main` or `worktree.main.*` (vs plan `main_worktree_branch`): use a separate feature worktree; never switch main. `delivery-missing`/`delivery-equals-main` fire only when caller passes a delivery path (CLI L1 passes none).

Unreadable selected `--run` ledger fails closed; `--entry` skips unreadable sibling ledgers.
