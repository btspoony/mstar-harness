# Run ledgers and collaboration registers

Process state authority is split cleanly: execution progress lives in file-native run ledgers, work items live in the collaboration lane, and shared documents live in Git. There is no execution database and no session-token contract.

Field schemas and per-document semantics are owned by `mstar-artifacts`; issue/milestone capture, triage and provider bindings by `mstar-collaboration`; close semantics by `mstar-iteration`. What follows is the CLI transport face.

For ordinary lifecycle intents use the owning public verb rather than rewriting files. Preserve an `applied` or replay receipt and resolve only its outstanding conflict; do not treat a refusal as license to edit state files by hand.

## Run ledger authority and reads

File-native run state lives in `{RUNS_DIR}/<id>/` (default `{HARNESS_DIR}/runs/<id>/`, relocatable via `.mstarc` `runs_dir`):

- `ledger.json` is the authority; `ledger.md` is its atomically co-written Markdown rendering. Only `mstar run` verbs write them.
- `merge.lock` is a transient `O_EXCL` lock inside that directory — never a persistent lease or ownership credential.

Reads are read-only:

- `mstar run status --run <id>` aggregates the ledger, live Git state of recorded worktrees, open verification Steering Memos and pending view decisions.
- `mstar status snapshot` reads active, non-archived run ledgers under the resolved runs directory plus review bundles and pending owner decisions (`runs` and `review` keys). Optional `--root <notes|iterations|evidence>` and `--pending` narrow the review half; `--harness <path>` pins the control root. It carries no CAS tokens or session ids. When no harness directory exists it refuses `status.harness-not-found` (exit 1) with recovery `mstar harness init`.

## Lifecycle close

Closing one finished or abandoned run is a single verb:

```sh
mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text> [--harness <absolute-path>]
```

`archive` updates `runs/<id>/ledger.json` and `ledger.md` atomically and sets the terminal outcome/reason. A held `merge.lock` refuses with `run.merge-lock-active` (or `run.merge-lock-live` for a live holder); inspect with `mstar run status --run <id>` first. Track scope and status changes before close go through `mstar run track --run <id> --track <track-id> ...`, and landed tracks are proved with `mstar run land --run <id> --track <track-id> [--merge-commit <sha>]`. An archived run refuses further `track`/`land` mutations with `run.archived`; never reopen one — start a new run id. `--force-stale-lock` is accepted only to recover a stale lock after confirming its holder is dead.

## The collaboration lane and issues

Issues, milestones, repository provider bindings and remote bindings live in the repository's collaboration lane: for `local`/`mirror` modes a user-level SQLite database at `~/.mstar/repos/<host>/<owner>/<repo>/collaboration.db` (outside `{HARNESS_DIR}`); for `remote` mode the bound provider project, with the local lane holding only verified observation cache. Open findings are issues in this lane — never rows in a local plan file or markdown register.

The capture contract and its authorization live in **`mstar-collaboration`「Issue capture」** — this file only names the transport.

### Issue verbs and payloads

Verbs: `add`, `list`, `show`, `occurrence`, `triage`, `close`, `reopen`, `waive`, `duplicate`, `supersede`, `link`, `export`, `batch`, `tech-debt` (group help via `mstar issue`).

- **Discovery before payloads**: run `mstar schema CaptureInput`, `mstar schema OccurrenceInput`, `mstar schema IssueTriage`, `mstar schema ClosureEvidence` (or `mstar issue <verb> --help` — positional type token after `schema` selects the issue payload schema) to get exact JSON field shapes. Command shapes are also published by `mstar schema --command <id>` and `mstar schema --family issue`.
- **Common write inputs**: `--actor <role>` is required on write verbs (`pm` | `mgr` | `orche`); target issue id is the required option `--id <id>` (not a positional argument); payload-taking verbs take `--payload <json>` (inline JSON) or `--file <path>` (absolute path to a UTF-8 JSON file).
- **Replay (`--operation-id`)**: if omitted, the CLI generates a fresh id for that one invocation; if supplied explicitly it is preserved verbatim (blank values are not defaulted). Pass a stable explicit `--operation-id` whenever the caller may retry after a timeout or transport failure: re-running a recorded operation id with the same payload returns the recorded receipt instead of applying twice.
- **Issue CAS (`--expect`)**: `triage`, `close`, `reopen`, `waive`, `duplicate`, `supersede` and `link` require `--expect <n>` carrying the current issue revision. Read it immediately before writing with `mstar issue show --id <id>`. A stale `--expect` refuses with nothing applied; recover by re-reading the issue, then rerun with the new `--expect` while keeping `--operation-id`, `--actor` and the original payload unchanged. `milestone assign` uses `--expect-issue <n>` for the issue revision instead.
- **Capture and close**: capture is unscoped `mstar issue add`; a recurrence appends via `mstar issue occurrence --id <id>` rather than opening a duplicate issue. Terminal disposition is a separate authorized act (`close` / `waive` / `duplicate` / `supersede`, or `reopen` to return an issue to active work).
- **Reads and rollups**: `mstar issue list` (filters `--disposition`, `--kind`, `--severity`, `--query`, paging `--limit`/`--offset`), `mstar issue show --id <id>` and `mstar issue export` are read-only. `mstar issue tech-debt` prints the open-issue severity rollup and `mstar issue batch --file <path|->` applies a batch manifest; a missing, corrupt or staged collaboration lane refuses (`collaboration.not-initialized` or lane error, exit 1) instead of reporting an empty result.

### Milestones and provider sync

- **Milestones** (`mstar milestone`): `add --name <name> --ordinal <n> [--effort-sessions <n>]`, `update --id <id>` (patch fields or `--clear-effort-sessions`), `assign --issue <id> --reason <text> (--id <milestone-id> | --clear) --expect-issue <n>`, `list` and `status --id <id>`. Replay on milestone writes uses `--operation <id>` (not `--operation-id`), with optional `--expect-store <n>` CAS.
- **Issue sync** (`mstar issue-sync`): `pending` collects pending outbound mirror/sync work (optional `--bundle <bundle.tar.gz>`); `apply --results <file|->` applies sync results back; `ingest --records <file|->` ingests external issue records. The host-driven GitHub/Linear procedure belongs to `mstar-collaboration`.

## Store lifecycle: bootstrap, upgrade, backup and recovery

`mstar store` owns only the collaboration lane's persistence lifecycle — never run ledgers or verification evidence.

- **Bootstrap**: `mstar harness init` creates `{HARNESS_DIR}` and layout files; `mstar store upgrade --operator <name>` advances an ACTIVE collaboration lane along its admitted schema ladder, or establishes the collaboration authority when this scope has none, and returns its receipt. `--operator` is required by the command contract. It never imports or upgrades execution state.
- **Backup**: `mstar store backup [--out <manifest-path>]` writes a consistent `VACUUM INTO` copy of the collaboration lane into a verified SQLite image beside its manifest and reopens the image read-only to prove it. It never snapshots run ledgers transactionally (they are ordinary files). On legacy pre-7.0 unsettled composite rows, `collaboration.backup-incomplete` recovery is `mstar store upgrade --operator <name>` (lossless settlement), then rerun the backup.
- **Collaboration verbs** (`mstar store collaboration`):
  - `show` — read-only view of current collaboration authority and repository binding state.
  - `bind` — bind a repository provider (requires `--harness <abs>`, `--provider <name>` and `--operation <uuid>` plus provider scope flags such as `--workspace-id`/`--team-id` or `--owner`/`--repo`/`--repository-id`; optional `--expect-store`). Also `remote` subverbs (`mstar store collaboration remote` status/bind/observe) manage remote provider bindings under `mstar-collaboration` rules.
  - `adopt` — adopt a collaboration authority on a fresh checkout (`--harness <abs>` required; optional `--expect-store` and `--out`).
  - `restore` — restore from a verified backup image published by `mstar store backup` (`--harness <abs>` and `--backup <abs-manifest>` required; optional `--operator`, `--attestation`, `--out`). This is the recovery route for collaboration issues, milestones and bindings from a local backup.
  - `withdraw` — withdraw collaboration authority under explicit operator authorization (`--help` owns its required confirmation flags).
- **Missing or unreadable lane**: when no collaboration lane exists, consumer verbs refuse `collaboration.not-initialized` (exit 1) rather than falling back to file state. Establish it with `mstar store upgrade --operator <name>` (after `mstar harness init` if the harness root itself is absent). Never hand-edit or copy SQLite files into place; recovery from backup goes through `mstar store collaboration restore`. `store` SQLite verbs require a Node runtime providing native `node:sqlite` — if a refusal reports an unsupported runtime, select a supported Node on PATH and rerun the identical command.

## Authorization

The protected writes are authorized, not merely gated:

- issue CAS and operation ids are concurrency/replay tools, not credentials: `--actor` must reflect the real authorized caller role, and merge/close/binding actions still need the owning skill's authorization;
- coordinator verbs belong to main-worktree residency or the recorded worktree owning the track; run them against the control root (use `--harness <abs>` where discovery is ambiguous);
- never forward operator credentials, confirmation records or `--force-stale-lock` authority to a leaf executor.
