# Plan and workflow transport

Coordinator command shapes, run-ledger discipline and recovery. Fields/lifecycle → `mstar-artifacts`; iteration → `mstar-iteration`; checkout safety → `mstar-branch-worktree`.

## Normal route

File-native runs live under `{HARNESS_DIR}/runs/<id>/ledger.json`. Start with `mstar run init --id <id> --base <ref> --target <branch> [--plan <plan-id>]`; record track scope with `mstar run track --run <id> --track <track-id> --worktree <abs> --branch <branch>`; inspect with `mstar run status --run <id>`; mark terminal with `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>`. `mstar status snapshot` lists active runs. Standalone verification uses `mstar verify init --run <id> [--plan <id>|--goal-file <abs>|--goal <text>] [--prototype-revision <rev>] [--prototype-file <abs>]` then `packet`/`record`/`status`.

## Transports

The collaboration lane (`collaboration.db` or the bound provider under `remote`) owns issues and milestones; initialize or advance it with `mstar harness init` then `mstar store upgrade --operator <name>`. Execution state is file-native and never imported from retired stores. Explicit `--harness <abs>` supplies the control root; it never opens a different store.

## Public parameter shapes

```text
mstar run init --id <id> --base <ref> --target <branch> [--mode single|multi|stack] [--plan <plan-id>] [--harness <abs>]
mstar run track --run <id> --track <track-id> [--worktree <abs>] [--branch <branch>] [--paths <p1,p2>] [--status planned|active|blocked|landed] [--pr <n>] [--head <sha>] [--harness <abs>]
mstar run status --run <id> [--harness <abs>]
mstar run land --run <id> --track <track-id> --merge-commit <sha> [--target <branch>] [--harness <abs>]
mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text> [--harness <abs>]
```

Every run verb takes its own strict flags; source-built verb help owns the option set. Retired workflow/plan/session commands and flags are unknown (exit `2`, `command.invalid-input`).

## Coordinator identity and recovery

File-native runs record track scope in `runs/<id>/ledger.json`; inspect it with `mstar run status --run <id>`. No execution-session coordinator binding is maintained; retired workflow/plan/session recovery commands are unknown.

## Issue writes

Issue commands are owned by `mstar issue --help`; write verbs require `--actor`, `--operation-id` and payload/file, and triage/terminal disposition/link require issue CAS `--expect`. The collaboration lane is the sole issue authority; legacy residual registers are migration history.

## Failure handling

A refusal names the stable code and the correction; consult the emitted recovery instead of editing state by hand. Run ledgers refuse duplicate ids, ownership conflicts, an active live `merge.lock`, and unreadable or corrupt ledgers. Verification and review commands remain read-only unless their contract declares a write effect.
