# Migrating to Morning Star 5.0

This page is the operator path from a 4.9.x harness to the 5.0 collaboration authority: what breaks, the exact ladder, a worked cutover with synthetic receipts, how to bind and observe a provider-selected repository, how to declare document front matter, how to rebind, how to back up and restore the split authority, how the execution store starts fresh under the active-only model, and how to recover from the refusals these flows return. It states the behaviour this build implements; the durable contract is [collaboration-authority.md](specs/architecture/collaboration-authority.md) and the decision record is [the collaboration authority ADR](adr/implemented/architecture/2026-11-21-collaboration-state-authority.md).

Every step below is a command an operator runs and none needs source knowledge. The one place a database is edited by hand is the single-row cleanup in [Bridge from a legacy combined store](#bridge-from-a-legacy-combined-store), and it runs on an isolated copy only — never on the original store.

## At a glance

| Breaking item | Consequence | Section |
| --- | --- | --- |
| Split state | Collaboration rows live in a user-level `collaboration.db`; `{HARNESS_DIR}/store.db` keeps execution state. | [The ladder](#the-ladder) |
| Reviewed cutover | `plan`, `apply` and `activate` replace an in-place upgrade; `store upgrade` moves no collaboration row and never touches execution state. | [The ladder](#the-ladder) |
| Required mode | No `[collaboration]` mode in `.mstarc` refuses repository-scoped store verbs. | [What breaks in 5.0](#what-breaks-in-50) |
| 4.9.x access ends | The released 4.9.x build refuses the fenced store with `store.schema-unsupported`. | [What breaks in 5.0](#what-breaks-in-50) |
| Milestone effort | `effort_sessions` replaces `target`; an existing date becomes unestimated and never comes back. | [What breaks in 5.0](#what-breaks-in-50) |
| Roadmap removed | `mstar roadmap export` must run on 4.9.x, once per project; 5.0 drops the domain. | [What breaks in 5.0](#what-breaks-in-50) |
| Execution not carried | No execution upgrade, import, export, backup or restore exists; a fresh `store init` starts the active-only execution store. | [Execution state is not migrated](#execution-state-is-not-migrated) |
| Catalog removed | Documents are read from the configured roots; a prepared plan freezes Git input pins instead of catalog revisions. | [The document catalog is gone](#the-document-catalog-is-gone) |
| No rollback | Publication leaves no dual-write window; recover from your own consistent copy of the combined store or the fence's retained pre-fence image. | [Backup and restore](#backup-and-restore) |

## What breaks in 5.0

**Collaboration state moves out of `{HARNESS_DIR}/store.db`.** Issues, findings, occurrences, transitions, relations, provenance, projects, project bindings, milestones and mirror ledgers move to one user-level SQLite database per canonical repository at `<user home>/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`. `{HARNESS_DIR}/store.db` keeps execution state, projections, host state, the composite reservations and the cutover fence ledger.

**The move is a reviewed cutover, not an upgrade.** `store upgrade` is the collaboration lane's own schema ladder: it advances an admitted lane, and it never moves a row out of a combined store or touches execution state. A combined store that still owns collaboration rows refuses runtime collaboration traffic, `store init` and `store upgrade` with `collaboration.cutover-required` until the three-verb cutover (`plan`, `apply`, `activate`) publishes the split lane.

**A mode is declared only to leave the local default.** `.mstarc` may carry a `[collaboration]` section with `mode=local`, `mode=mirror`, or `mode=remote` on its own line. An absent section or `mode` selects `local`; an empty `mode=` or an unknown mode refuses repository-scoped store verbs rather than guessing. An origin-less repository also declares `repo_id`.

**The last released 4.9.x build loses repository issue access during the transition.** That build admits execution schemas up to version 19 and reads collaboration rows from `store.db`; after the fence the execution store is at a later schema and holds no collaboration rows, so the old build refuses the store with `store.schema-unsupported` and never opens the separate collaboration database. Issue, project, roadmap, milestone and findings reads are unavailable there until a 5.0 build is installed. Keep the CLI you will run next installed and reloaded before activation.

**Project milestones lose their calendar date.** The `target` column is replaced by `effort_sessions` — null ("unestimated") or a count of standard sessions of at least 1. An existing target becomes **unestimated**: a date is not a measure of work, so it is neither converted nor recoverable from the new column. A `local` or `mirror` lane reaches the new shape through `store upgrade`; a `remote` cache is derived observation state and follows the reviewed `remote bind` ([Remote binding](#remote-binding-and-first-observation)). Timelines order by `ordinal`, and no surface states a calendar target.

**The roadmap domain is gone.** Run the export on 4.9.x first: `mstar store upgrade` runs the collaboration lane's schema ladder that removes the domain, and no verb reads or writes a roadmap afterwards. That build requires `--project`, so export every project you need, one invocation each:

```bash
mstar roadmap export --harness <abs> --project <project-id>
```

Its facts have other owners — open work in the issue store, goals as milestone records, the iteration position in the compass, planning order in the local, gitignored `{HARNESS_DIR}/planboard.md`, whose drift `mstar planboard check` reports. The board is never mirrored or sent to a provider, and dies with the control checkout.

**There is no automatic rollback and no dual-write window.** After publication the source's collaboration rows survive only in the fence's recorded pre-fence image and in any copy of the combined store the operator took. Reverting to the old layout is a manual operator decision made from one of those, not a verb.

### Execution state is not migrated

A fresh execution store is the only execution state this line creates: `mstar store init` writes the active working set at the single `execution-base-active-only` schema, and a store recorded at another execution generation refuses `store.schema-unsupported` instead of being read, imported or upgraded.

No execution recovery verb exists: the execution export/restore-preview/restore family, the execution half of `store upgrade`, the pre-cutover backup form and file-era execution import are all gone. Execution state is disposable — work promoted into Git or the collaboration lane survives the store — and the terminal rows it leaves behind are deleted with `mstar workflow discard --workflow <id> --reason <text>`, which re-reads the promotion the close proved and refuses a completed lifecycle whose promotion facts are missing (`workflow.discard-promotion-missing`).

Disposable means after promotion, not before: a combined store that still owns collaboration rows is not discarded or replaced first. Publish those rows with the reviewed cutover ([The ladder](#the-ladder)), verify the target lane, and only then start the fresh execution store.

### The document catalog is gone

Tracked documents are discovered by reading the configured roots: there is no registration step, catalog row or revision counter, and the `catalog` command family no longer exists. A prepared plan, workflow or iteration freezes a **Git input pin** instead — the admitted commit plus each input's repository-relative path and blob SHA-256 — so the evidence a registration used to carry is the commit itself.

## Before you start

Every verb below that takes a target names it explicitly: pass an absolute `--harness <abs>` for this checkout's harness directory — the directory that holds `store.db`, normally `<repository>/.mstar`. It is the operation target, never discovered from the working directory. Three verbs take no target: `mstar path resolve` discovers its scope from the directory it starts in, `mstar schema --command <verb>` prints the shape of one document, and `mstar lint <file> --type <kind>` reads the path you pass.

- Node.js >= 24.18.0 must be the runtime (the CLI needs native `node:sqlite`).
- Read access to the canonical Git origin is required: identity, mode, and — in `remote` mode — the protected selector ref `refs/heads/mstar-collaboration-authority` are resolved from the live remote.
- Stop every writer before the reviewed cutover: other CLI invocations, host sessions, hooks, dashboards, and any editor plugin that opens the store. The fence asserts that you did.
- Keep your own copy of the combined store if you want a recovery point older than the fence. `store backup --out` publishes only the verified image of an `ACTIVE` collaboration lane, and a combined store has none.
- There is no verb for that copy, and stopped handles do not by themselves make a verified snapshot: after an unclean writer exit, committed transactions can still sit in `store.db-wal`, and a file copy can miss them. Stop every handle and then take either a SQLite-consistent copy through the SQLite backup API (`sqlite3 <abs>/store.db ".backup '<abs>/recovery.db'"`), or a file copy made only after a completed checkpoint that reports every frame checkpointed (`PRAGMA wal_checkpoint(TRUNCATE)` returning `0|0|0`). Keep it until the cutover is published; `activate` additionally retains its own verified pre-fence image ([Backup and restore](#backup-and-restore)).

Confirm the resolved scope before doing anything irreversible:

```bash
mstar path resolve
```

The `collaboration` block names the repository key, the mode, and the database path the checkout will use. `controlRoot` names the control checkout; linked worktrees share it.

## The ladder

Run the rungs in order and read each result before taking the next action. An accepted step is exit 0 with a receipt; a refusal is exit 1 with a code and a recovery line; a malformed or unreadable `--input`/`--attestation` document is usage (exit 2) and mutates nothing.

The three cutover verbs read a combined source only at the execution generation this build compiles. The active-only build behind this page compiles one base schema, so it refuses a combined store written by an earlier generation with `store.schema-unsupported` before any cutover verb runs: the ladder runs on the release that wrote that store, and this line continues from the split authority it publishes (rung 5) with a fresh `store init` ([Execution state is not migrated](#execution-state-is-not-migrated)). For a store from an earlier generation the whole route — which published releases still read it, the preflight, and the order of adopt, upgrade, move-aside and plain init — is [Bridge from a legacy combined store](#bridge-from-a-legacy-combined-store).

### Rung 1 — confirm the release that owns the source

`mstar store upgrade --operator <name>` is the collaboration lane's schema ladder, not an execution one:

```bash
mstar store upgrade --harness <abs> --operator <name>
```

On a combined store it refuses `collaboration.cutover-required` before any write, because the collaboration rows still belong to `store.db`; that refusal is the expected pointer at the cutover route, not a failure, and it advances no execution schema. An earlier execution generation is refused when the store is opened (`store.schema-unsupported`), and this build never upgrades, imports or restores execution state.

A lane recorded at an older version than this build admits refuses `collaboration.upgrade-required` on an ordinary read, write, or `store init`; one written by a newer build refuses `store.schema-unsupported` instead. For a `local` or `mirror` lane the recovery is this same verb; for a `remote` lane it is the reviewed bind (see [Remote binding](#remote-binding-and-first-observation)), because a cache is derived observation state and is never upgraded in place. A newer lane has no recovery here but the matching newer build (see [Rebind and rebind refusal](#rebind-and-rebind-refusal)).

### Rung 2 — reviewed plan

```bash
mstar store collaboration plan --harness <abs> --out <abs-manifest>
```

The verb inspects the combined source read-only and writes a manifest: `version`, `manifestId` (a digest of the body), the frozen source generation (`storeId`, `epoch`, `schemaVersion`, `revision`), `repoKey`, `mode`, `sourceDigest`, per-table row counts, and `blockers`. It creates nothing else. The same document is printed in the envelope as `data`, and with `--out` it is also written to the path named by `data.manifestFile`.

Exit 0 covers two different outcomes, so read the envelope before you trust a file. `--out` is create-only: an existing file is never overwritten, and the operation itself still succeeds. In that case the envelope carries the fresh manifest as `data` with `manifestFile: null` and `reportError.code: "store.report-not-published"`; an older manifest stays untouched at the path you named, and applying it would apply the old review.

Use a fresh `--out` path for every plan, and before reviewing or applying, open the written file and confirm its `manifestId` equals the envelope's `data.manifestId`. When `manifestFile` is null, nothing was written — never fall back to a file that happens to be at the path.

Review the manifest as the record of what will move. `blockers` is not advisory, and it is frozen into the manifest: an open mirror run appears there, and `apply` and `activate` refuse that manifest with `collaboration.cutover-not-quiescent` before they read the source's current state — so settling the blocker does not make the reviewed manifest usable. Settle each named blocker with its own verb, then plan again and review the new manifest:

```bash
mstar store collaboration plan --harness <abs> --out <abs-manifest-2>
```

The recovered route is always a fresh plan. A source that is not a complete pre-cutover source refuses `collaboration.cutover-required` and names the release to run the cutover with — this build never upgrades an earlier combined source; a source that already fenced refuses `collaboration.cutover-conflict` and points at its recorded pre-fence image, because there is nothing left to plan.

### Rung 3 — apply

```bash
mstar store collaboration apply --harness <abs> --manifest <abs-manifest>
```

`apply` re-derives the manifest digest (a hand-edited manifest is refused), re-checks the scope against `repoKey`/`mode`, refuses a non-empty blocker list, and stages a verified copy of the frozen rows into the canonical target under the source write lock. The receipt is `phase: "verified"`.

The target holds one staged slot per manifest. An identical staged receipt is reused; a target that already progressed past verification, an activation another operator holds, or a source whose rows changed since review refuses `collaboration.cutover-conflict` or `collaboration.stale-binding`. Nothing is restaged over it — finish or recover the activation that owns the target.

### Rung 4 — activate with the operator attestation

Activation is the only publication step, and it is where the operator asserts that the old writers are gone.

```bash
mstar store collaboration activate --harness <abs> --manifest <abs-manifest> \
  --operator <name> --attestation <abs-attestation>
```

The attestation is a JSON document bound to this activation, this build, this control root, and this exact source generation. Its accepted fields are closed: an undeclared field (a token, a session secret) refuses `store.attestation-invalid` instead of travelling into the receipt.

```json
{
  "version": 1,
  "attestedAt": "<RFC3339 instant>",
  "operator": { "actor": "<same value as --operator>", "authorizationRef": "<who approved this cutover>" },
  "consumers": [
    {
      "entryId": "<stable id for the coordinator entry>",
      "kind": "coordinator",
      "entrypoint": "<absolute path of the installed CLI entry that opens the store>",
      "runtime": "node",
      "runtimeVersion": "<the Node version that entry runs on>",
      "version": "<the build version performing this activation>",
      "current": true,
      "disposition": "reloaded"
    }
  ],
  "stoppedSessions": [
    { "sessionId": "<a session this source records>", "host": "<host name>", "state": "stopped" }
  ],
  "cutover": {
    "repoKey": "<manifest.repoKey>",
    "mode": "<manifest.mode, local or mirror>",
    "controlRoot": "<the absolute --harness directory>",
    "sourceStoreId": "<manifest.source.storeId>",
    "sourceEpoch": "<manifest.source.epoch>",
    "schemaVersion": "<manifest.source.schemaVersion>",
    "stoppedHandles": [
      { "kind": "process", "id": "<a process you stopped>" },
      { "kind": "host", "id": "<a host you stopped>" }
    ],
    "allHandlesStopped": true
  }
}
```

Field rules that the validator enforces, so a refused document is diagnosable without reading source:

- `version` is `1`; `attestedAt` parses as an instant; `operator.actor` equals `--operator`; `operator.authorizationRef` is nonblank.
- `consumers` is non-empty, exactly one entry has `current: true`, and that entry is `kind: "coordinator"`. `kind` is one of `cli`, `host-plugin`, `hook`, `coordinator`; `disposition` is one of `reloaded`, `upgraded`, `excluded:not-this-control-root`, `excluded:no-store-access`, `excluded:superseded-binary`; `runtime` must be `node`, and `runtimeVersion` must meet the workspace's declared `engines.node` floor.
- The current consumer's `version` must equal the version of the build running the verb.
- `stoppedSessions` entries use `state` `stopped` or `reloaded`, and each named session must exist in the source; a live source session the document does not stop refuses.
- `cutover` is required for this verb. Its `repoKey`, `mode`, `controlRoot`, `sourceStoreId`, `sourceEpoch`, and `schemaVersion` must match the manifest and the running checkout exactly. `stoppedHandles` must name at least one handle of kind `process`, `session`, `host`, or `consumer`, and `allHandlesStopped` must be the literal `true` — the fence has no OS-level handle inventory, so this sentence is the operator's own statement.

`activate` is two durable steps, not one transaction. The first is the **source fence**: it takes or verifies the retained pre-fence image of the combined source before any fence work, then commits, in one source transaction under SQLite write exclusion, the re-proved reviewed manifest and snapshot, the fence row in the execution store, and the drop of the moved collaboration tables.

The second is **target publication**, its own step. A crash between them leaves a durable intermediate state: the source is fenced and no target is active. The receipt moves `verified` → `source-fenced` → `active`.

A crash before the fence leaves a restageable attempt. A crash after a committed fence is finished by re-running the same `activate`, which reuses the persisted fence and commits only the missing publication. There is no rollback to infer from the receipt: once the fence commits, the source no longer owns the collaboration rows, and they survive only in the verified pre-fence image and in any copy of the combined store the operator took.

`collaboration.cutover-unconfirmed` means the fence outcome itself could not be proven — inspect the persisted fence record, the retained image, and the source's schema and tables; never retry blindly and never treat the source as unchanged.

An attestation that is structurally unusable — wrong version, missing field, contradictory current consumers, a cutover block naming another root or generation, or a source session left live that the document does not stop — refuses `store.attestation-invalid` before a byte is written. An attestation that is well-formed but attests an incomplete installation barrier — no consumer, no current coordinator, a consumer below the runtime floor, or a disposition other than `reloaded`/`upgraded`/an explicit exclusion — refuses `store.activation-blocked` and leaves the combined source as the sole authority.

### Rung 5 — the split authority

After a successful activation the checkout is bound: `{HARNESS_DIR}/collaboration-binding.json` records the repository key, mode, store id, epoch, and `active` state. From then on:

- execution state is `{HARNESS_DIR}/store.db`;
- collaboration state is the user-level `collaboration.db` printed by `mstar path resolve`;
- the source's collaboration rows live only in the pre-fence image under the harness `archived/` tree and in any copy of the combined store the operator took, and no runtime path reads them.

A fresh clone or a replacement checkout may read the resolved authority before it is bound, but every write refuses until it is. Bind it deliberately:

```bash
mstar store collaboration adopt --harness <abs> --expect-store <store-id>
```

`adopt` verifies the canonical scope, the lane metadata, and the recorded publication lineage for that exact live store and epoch, writes nothing but this checkout's binding, is idempotent for the same binding, and refuses a staged authority, a foreign checkout, a missing or ambiguous lineage, or a claim naming another generation. `store init` never adopts an active authority — it initializes execution only.

A bound checkout admits only the generation it recorded: a different repository key, mode, store id, or epoch refuses `collaboration.stale-binding` for reads and writes alike, so a replacement generation at the same key and mode is adopted deliberately rather than read by drift. Editing `.mstarc` or the origin never re-points a bound checkout.

## Bridge from a legacy combined store

A combined `{HARNESS_DIR}/store.db` recorded at an **earlier execution generation** (for example schema 18, written by the 4.x line) is refused by the current build with `store.schema-unsupported` before any cutover verb runs. It still owns the repository's issues, milestones and projects, so it is never replaced first. This section is the one supported path from that store to the current active-only execution store plus an initialized collaboration lane. The ladder above and the worked cutover describe this build; this section describes **published binaries**.

Every statement here carries an evidence label:

- **Tag source** — read from the source at the published release's Git tag.
- **Operator report** — the sequence and refusals an operator recorded in [issue #982](https://github.com/btspoony/mstar-harness/issues/982); the run used published CLIs and was not re-run by this build.
- **This build** — behaviour the current build implements and tests.

### Which releases form the bridge

| Published line | A schema-18 combined store | `store collaboration` verbs | Evidence |
| --- | --- | --- | --- |
| 4.x (`4.2.3`, `4.3.0`, `4.4.0`, `4.9.0` tested) | Not a collaboration route: `store migrate` is the register migration and publishes no combined-store collaboration rows. | Not exposed; `4.9.0` registers `init`, `upgrade`, `migrate`, `backup`, `activate`, `retire` only. | Operator report; tag source for the `4.9.0` verb list. |
| `5.0.0`, `5.0.1`, `5.1.0` — the **bridge line** | Admitted: the bridge compiles the combined ladder through its last step and `store upgrade` advances a schema-18 store to it (the operator report: schema 23). Schema 19 is only the last 4.9.x reader's ceiling — the point past which that build refuses the store — not the ladder's last step. | `plan`, `apply`, `activate`, `restore`, `adopt`. | Tag source: all three carry the combined ladder and the collaboration verbs. Operator report: all three were found compatible. |
| `5.2.0`, `5.2.1`, released `5.3.0` and the current build | Refused with `store.schema-unsupported`; execution is active-only. | Present. The current build's `adopt` binds any lane generation this build can upgrade; released `5.3.0` still binds a v1 or current-version lane only. | Tag source: no combined ladder. Operator report for `5.2.0` and `5.3.0`; this build for the widened adoption. |

Use `5.1.0`, the newest release of the bridge line; the sequence below is the one the operator ran with it. A store at a combined generation the bridge line does not admit has no route on this page: keep it and report the recorded schema version.

### The sequence

Two binaries take part, each identified explicitly. The bridge is the published `5.1.0`. The current side is the first **published** release that ships this page's widened adoption, or an artifact you built from a fixed source checkout that contains it. Whichever you use, you name it: a source build still prints `5.3.0` in `--version` until release preparation bumps the number, so the banner alone cannot tell a fixed build from released `5.3.0`.

```bash
bridge="npm exec --yes --package=@mstar-harness/cli@5.1.0 -- mstar-harness"
# either a pinned published fixed release:
current="npm exec --yes --package=@mstar-harness/cli@<fixed-release> -- mstar-harness"
# or the artifact of a fixed checkout, whose path and commit you record:
current="node <fixed-checkout>/packages/cli/dist/mstar-harness.js"
$bridge --version    # must print 5.1.0
$current --version   # must equal the version that release or checkout records
```

`<current>` must be one you can point at — a package version, or a checkout path and commit. An unpinned `npx @mstar-harness/cli`, or an `mstar` already on `PATH`, is neither: do not use one. Released `5.3.0` does not have the widened adoption, and step 9 names its fallback. The placeholders:

- `<repo>` is the real checkout's root and `<abs>` is `<repo>/.mstar`, its harness directory.
- `<retained>` is a directory outside every checkout that holds the backup, the original and the intermediate store.
- `<iso-repo>` is a separate clone with the real checkout's origin, and `<iso>` is `<iso-repo>/.mstar`, which holds the copy every bridge step touches.

The CLI derives its repository scope from the working directory, not only from `--harness`, so every block below starts where its commands must run: `cd <iso-repo>` before an isolated bridge step (3, 6), `cd <repo>` before a real-checkout step (9–14). The operator report records that the bridge work ran on an isolated copy and does not record its layout.

Stop every writer (other CLI invocations, host sessions, hooks, dashboards) before step 1 and keep them stopped through step 13.

Before step 1, check for file-era inputs under `<abs>`. Step 13 has a supported finish either way; the probe tells which form to run, and it costs nothing:

```bash
for p in <abs>/status.json <abs>/iterations/README.md <abs>/workflows/*/snapshot.json <abs>/projects/*/residuals.json; do
  if [ -e "$p" ]; then echo "file-era input: $p"; fi
done
```

Any line printed means step 13 finishes with `store init --discard-legacy`, the supported route beside the published lane; none means the plain form. One thing the discard does not do is publish a register's rows: a project register or iterations README whose collaboration rows the combined store does not hold must be published before a lane is activated, and this page has no route for that beside a combined source. Stop before step 6 with one such register, not after.

1. **Back up the original consistently and verify it.** With every handle stopped, take a SQLite-consistent copy and check it ([Before you start](#before-you-start)):

   ```bash
   mkdir -p <retained>
   sqlite3 <abs>/store.db ".backup '<retained>/recovery.db'"
   sqlite3 <retained>/recovery.db "PRAGMA integrity_check;"
   ```

   The result must be `ok`. Keep `recovery.db`, `<abs>/store.db`, `store.db-wal` and `store.db-shm` until step 14 passes.
2. **Build the isolated copy.** The harness root is fixed to a checkout's main worktree, so a linked worktree cannot hold a second store: use a separate clone with the same origin, so the bridge resolves the same repository key. Clone from the real checkout's origin URL and carry its `.mstarc` over when it has one:

   ```bash
   git clone <origin-url> <iso-repo>
   if [ -f "<repo>/.mstarc" ]; then cp "<repo>/.mstarc" "<iso-repo>/.mstarc"; fi
   mkdir -p <iso-repo>/.mstar
   cp <retained>/recovery.db <iso-repo>/.mstar/store.db
   ```

   `<iso>` is `<iso-repo>/.mstar`. The original under `<abs>` is not opened again until step 8 moves it.

3. **Advance the copy to the bridge's combined schema.** *(bridge)* On the isolated copy only:

   ```bash
   cd <iso-repo>
   sqlite3 <iso>/store.db "SELECT max(version) FROM schema_version;"
   $bridge store upgrade --harness <iso> --operator <name>
   sqlite3 <iso>/store.db "SELECT max(version) FROM schema_version;"
   ```

   The happy path is a **refusal**: exit 1, code `collaboration.cutover-required`. `store upgrade` first applies every combined migration the bridge compiles, then stops, because the collaboration rows still belong to `store.db`, and says so: "The execution schema now stands at version 23, past the last released 4.9.x build's ceiling … Complete the cutover ladder with this newer build." (**Tag source**: the verb advances the schema and then throws that code. Operator report: 23.) Prove the advance two ways before going on — the message names the new version, and the `schema_version` maximum read after the command equals it and is higher than the one read before. Any other outcome — exit 0, a different code, a version that did not move, or one other than the message names — stops here, before the preflight: keep the clone and report.
4. **Run the read-only preflight on the copy and classify it.** The preflight answers two questions: is the copy intact, and which foreign keys dangle.

   ```bash
   sqlite3 <iso>/store.db "PRAGMA integrity_check;"
   sqlite3 <iso>/store.db "PRAGMA foreign_key_check;"
   ```

   `PRAGMA foreign_key_check` returns one row per violation — `table`, `rowid`, `parent`, `fkid` — and nothing when the copy is consistent. Keep its output: step 5 takes the child `table` and `rowid` from it. Nothing here writes.

   Then classify what it found. Only one finding has a supported cleanup:

   | Finding | Class | Action |
   | --- | --- | --- |
   | `integrity_check` is not `ok`; a violation whose child or parent table is a collaboration table (`issues`, `occurrences`, `relations`, `provenance`, `issue_transitions`, `project_bindings`, `project_milestones`, …); a violation naming any other table. | **Collaboration parity problem, or unknown** | No cleanup. Do not plan or activate. The original and the step-1 backup stay untouched; report the finding. |
   | `integrity_check` is `ok` and `PRAGMA foreign_key_check` returns **exactly one row**, whose child `table` is one disposable execution table (`execution_inputs`, `execution_plans`, `execution_workflows`, `execution_sessions`, `execution_integration_leases`, `execution_operations`, `execution_registry`). | **Disposable execution blocker** | Continue to step 5. The operator report's case was one `execution_inputs` row whose plan belonged to a different workflow than the workflow it named. |
   | `integrity_check` is `ok` and `PRAGMA foreign_key_check` returns more than one row, or one row naming any other table. | **Not supported** | No cleanup. Do not plan or activate. Preserve the copy and the preflight output as evidence and report the finding. |
   | No violation and `integrity_check` is `ok`. | Clean | Skip step 5 and go to step 6 with an unchanged copy. |

   Execution rows are disposable by decision: work promoted into Git or the collaboration lane survives the store, so a dangling execution row carries nothing the lane needs. A collaboration violation does not qualify — those rows are what the cutover publishes.
5. **Clean the named row, on the copy only.** Plain SQL cannot prove that no other table changed, so the delete runs inside a guard: it snapshots the row count of every table, deletes exactly the preflight-named row inside one `BEGIN IMMEDIATE`, and rolls back unless that row was the only change. Save this as `clean-one-row.mjs` (it needs the Node.js runtime the CLI already requires):

   ```js
   import { DatabaseSync } from "node:sqlite";
   const [dbPath, table, rowid] = process.argv.slice(2);
   const DISPOSABLE = ["execution_inputs", "execution_plans", "execution_workflows", "execution_sessions",
     "execution_integration_leases", "execution_operations", "execution_registry"];
   if (!dbPath || !DISPOSABLE.includes(table) || !/^\d+$/.test(rowid ?? "")) {
     throw new Error("usage: node clean-one-row.mjs <copy/store.db> <disposable-table> <rowid>");
   }
   const db = new DatabaseSync(dbPath);
   const quote = (t) => `"${t.replaceAll('"', '""')}"`;
   const tables = () => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
   const counts = () => Object.fromEntries(tables().map((t) => [t, db.prepare(`SELECT count(*) AS n FROM ${quote(t)}`).get().n]));
   const before = counts();
   db.exec("BEGIN IMMEDIATE");
   let deleted;
   let violations;
   try {
     deleted = Number(db.prepare(`DELETE FROM ${quote(table)} WHERE rowid = ?`).run(Number(rowid)).changes);
     const after = counts();
     const unexpected = tables().filter((t) => t !== table && before[t] !== after[t]);
     if (deleted !== 1 || after[table] !== before[table] - 1 || unexpected.length > 0) {
       throw new Error(`count guard failed: deleted ${deleted}, unexpected ${JSON.stringify(unexpected)}`);
     }
    violations = db.prepare("PRAGMA foreign_key_check").all().length;
    if (violations !== 0) throw new Error(`foreign_key_check still reports ${violations} rows`);
    const integrity = db.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
      throw new Error("integrity_check is not ok after the delete");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
   console.log(JSON.stringify({ deleted, unexpected: [], violations, integrity: "ok" }));
   ```

   `<child-table>` and `<rowid>` are the `table` and `rowid` of the single `PRAGMA foreign_key_check` row from step 4 — never a row chosen another way. Read the row once, then run the guard exactly once; the supported case is one violation and one row.

   ```bash
   sqlite3 <iso>/store.db "SELECT * FROM <child-table> WHERE rowid = <rowid>;"
   node clean-one-row.mjs <iso>/store.db <child-table> <rowid>
   ```

   The guard refuses a table outside the disposable list before it opens the copy, and inside one transaction it requires **all** of these before it commits: exactly `1` row deleted; the named table lower by exactly one; **zero count delta in every other table**; `PRAGMA foreign_key_check` zero rows; `PRAGMA integrity_check` the single row `ok`. Any other outcome rolls back and exits non-zero. Success prints `{"deleted":1,"unexpected":[],"violations":0,"integrity":"ok"}`; a failure means the delete cascaded, the row was not there, or the copy changed underneath you — preserve the failed clone and start again from step 2 with a new clone destination. The count guard matters because the SQLite CLI does not enforce foreign keys unless `PRAGMA foreign_keys` is on, and a silent cascade would pass an uncounted delete.

6. **Publish the collaboration lane with the bridge.** *(bridge)* Run the three cutover verbs against the isolated copy, reviewing the manifest and writing the attestation as [the ladder](#the-ladder) describes:

   ```bash
   cd <iso-repo>
   $bridge store collaboration plan --harness <iso> --out <abs-manifest>
   $bridge store collaboration apply --harness <iso> --manifest <abs-manifest>
   $bridge store collaboration activate --harness <iso> --manifest <abs-manifest> \
     --operator <name> --attestation <abs-attestation>
   ```

   `activate` verifies the **whole** recovery image, disposable execution rows included, which is why step 5 had to come first. Do not take `store backup` for a combined source; it has none.

   If `activate` refuses `collaboration.backup-incomplete`, find what the attempt left before touching anything. The claim behaviour is the same at `5.1.0` and in this build (**tag source**): an image-inspection refusal is thrown **after** the activation claim was written, the claim stays — the message contains "The activation claim is retained and the source is unchanged" — and the copy is not fenced. The failing image has two origins, and the message does not say which; **whether the image exists does**. A **fresh snapshot** is one the attempt just copied from the source, could not verify, and removed. A **retained image** is one a rerun found at the path and verified instead. The wording differs between the binaries, so never match on it: the bridge says "The source recovery point could not be written to <image> … the unverified copy was removed" for a fresh snapshot and "The recovery point at <image> cannot be verified (…)" for a retained one, while this build words the same causes differently ("The pre-fence image written to <image> could not be verified (…); the unverified copy was removed") and also reports the cause structurally as `details.cause`. Either way the diagnostic describes the image, never the source. So never infer a source row from it: rerun step 4's read-only preflight on the isolated **source** first, and decide by what the source holds:

   ```bash
   cd <iso-repo>
   $bridge path resolve      # the collaboration block's dbPath is the canonical lane
   sqlite3 <collaboration.db> "SELECT operation_id, result_json, committed_at FROM collaboration_operations WHERE key_space = 'standalone' AND operation_id = 'collaboration-cutover-claim';"
   sqlite3 <iso>/store.db "SELECT count(*) FROM collaboration_cutover;"
   sqlite3 <iso>/store.db "PRAGMA integrity_check;"
   sqlite3 <iso>/store.db "PRAGMA foreign_key_check;"
   if [ -e "<iso>/archived/store-migration/backups/collaboration-cutover-<manifestId>.db" ]; then echo "recovery image: present"; else echo "recovery image: absent"; fi
   ```

   The claim row's `result_json` names the `manifestId` holding the target; a fence count of `0`, or no `collaboration_cutover` table, confirms the copy is unfenced. The last line reports the image's origin and succeeds either way, so it stops nothing: `present` is a retained image, `absent` is a fresh snapshot that removed itself. Then by the source's own preflight:

   - **The source is clean** — `integrity_check` is `ok` and `PRAGMA foreign_key_check` returns nothing. The image alone was the problem, so nothing in the source is touched. The reviewed manifest still describes the source: move the failed image aside **only if it exists** — a fresh failed snapshot has already removed itself, and its absence is not an error — then rerun the **same** `activate` with the shared commands below, omitting the guard line.
   - **The source holds exactly one confirmed disposable FK row** — step 4's supported class: one violation, its `table` in the disposable list, `integrity_check` `ok`. Clean that **source** row with step 5's guard, move the failed image aside only if it exists, then rerun the **same** `activate`. The reviewed manifest stays valid — its digest covers the collaboration tables, the collaboration-owned `store_operations` receipts and the source stamp, and an execution row is outside that projection — so the claim is reused and the same manifest finishes:

     ```bash
     # clean-source case: omit this first line
     node clean-one-row.mjs <iso>/store.db <table> <rowid>
     if [ -e "<iso>/archived/store-migration/backups/collaboration-cutover-<manifestId>.db" ]; then
       mkdir -p <retained>/failed-activation
       mv "<iso>/archived/store-migration/backups/collaboration-cutover-<manifestId>.db" <retained>/failed-activation/
     fi
     cd <iso-repo>
     $bridge store collaboration activate --harness <iso> --manifest <abs-manifest> \
       --operator <name> --attestation <abs-attestation>
     ```

     The claim's request hash matches and is reused, the recovery point is taken again from the source as it now stands, and the fence and publication proceed.
   - **The source holds a collaboration violation, an unknown table, an integrity failure or several violations.** No cleanup serves and nothing here is the operator's to change: preserve the claim, the clone, the image, the manifest and the receipt exactly as they are, and stop or escalate. No source cleanup, no fresh manifest and no snapshot retry.
   - **The fresh snapshot was refused for its schema.** The message names a missing authority table ("is missing the required authority table(s) …") or a migration ledger that is not the bridge's ("records migration … not this build's …", "which this build does not have"). A snapshot copies the source's schema, so these are persistent defects of the source itself: another snapshot cannot fix them, and no row cleanup applies. Preserve the retained claim and every artifact and stop; escalate with the refusal text, the `schema_version` maximum read in step 3 and the retained clone. Do not rerun the activation, clean rows or build a new manifest while the claim exists. This is not an image-access failure: when the message only says the image could not be opened or read, the source is not concluded corrupt — fix the access or identity cause it names and rerun the same `activate`.

   A source whose collaboration rows moved since review never reaches `backup-incomplete`: `activate` refuses `collaboration.cutover-conflict`, releases this manifest's claim itself and names the re-plan.
7. **Review the lane against the manifest.** *(bridge)* `activate` returns `phase: "active"`. Read the manifest and the lane together:

   - **The manifest is the authoritative collaboration projection.** Its `counts` are what was reviewed and staged; compare them with the lane's tables and read a sample of issues and milestones. A raw table-count comparison between the combined source and the lane reports false mismatches (next section).
   - The activation receipt's `source` (`storeId`, `epoch`, `schemaVersion`, `revision`) is the generation the preflight and cleanup produced.
   - The lane version is the one the bridge publishes (the operator report: schema 7). Do not upgrade it yet.

   Do not continue until the counts agree and the samples read back as expected. This is the **verified collaboration handoff** every later step depends on.
8. **Retain the original.** Move the original combined store and its sidecars out of the real harness directory to a retained location — moved, not deleted:

   ```bash
   for f in store.db store.db-wal store.db-shm; do
     if [ -e "<abs>/$f" ]; then mv "<abs>/$f" "<retained>/original/$f"; fi
   done
   ```

   Create `<retained>/original` first and move only a sidecar that exists. The original, the step-1 backup and the isolated copy are three independent copies; keep all three. The handoff was verified in step 7, which is the only condition under which a combined store that holds collaboration rows may be moved aside.
9. **Bind the real checkout.** *(bridge or current)*

   ```bash
   cd <repo>
   $current store collaboration adopt --harness <abs> --expect-store <store-id>
   ```

   `adopt` writes only this checkout's binding. The current build's `adopt` binds a lane at any supported generation (**this build**). **On a released `5.3.0`** the same command refuses the bridge-published lane with `store.schema-drift` under `collaboration.unreadable`, because that binary binds only a v1 or current-version lane: run the identical `adopt` with `$bridge` instead, then continue with step 10. That works because the `5.1.0` bridge accepts exactly a v1 lane or its own current schema, 7 — the version the bridge's cutover publishes — and nothing else. An `adopt` that refused wrote no binding, so the retry is safe.
10. **Advance the lane with the bridge.** *(bridge)*

    ```bash
    $bridge store upgrade --harness <abs> --operator <name>
    ```

    This is the bridge's lane ladder. It also leaves an intermediate execution store at `<abs>/store.db` at the bridge's combined schema (the operator report: schema 23) — the blocker step 12 removes.
11. **Advance the lane to the current version.** *(current)*

    ```bash
    $current store upgrade --harness <abs> --operator <name>
    ```

    The receipt records the lane at the version this build compiles (the operator report: schema 11). `collaboration.stale-binding` here means step 9 did not bind: rerun it. `store.schema-unsupported` here names the intermediate execution file as a generation this build does not read: do step 12 first, then rerun this step.
12. **Move the intermediate store aside.** With the lane active and bound, the execution file carries nothing the lane needs. Create `<retained>/intermediate`, then:

    ```bash
    for f in store.db store.db-wal store.db-shm; do
      if [ -e "<abs>/$f" ]; then mv "<abs>/$f" "<retained>/intermediate/$f"; fi
    done
    ```

    No `store.db*` may remain under `<abs>`; the retained intermediate is kept until step 14 passes. Leaving it in place makes the next step refuse `store.schema-unsupported`, because the current execution schema is version 1 and the intermediate is not.
13. **Initialize the fresh execution store.** *(current)* With no `store.db*` present, run the form the probe before step 1 selected:

    ```bash
    cd <repo>
    # no file-era input under <abs>:
    $current store init --harness <abs>
    # file-era inputs remain:
    $current store init --discard-legacy --harness <abs>
    ```

    The two forms are not interchangeable. The plain form refuses while an input remains and names it. `--discard-legacy` is the supported finish when one does (**this build**): its admission accepts an ACTIVE lane that carries an active `cutover_publications` row for the live store and epoch — the lineage a cutover-published lane has — and it moves each input to `<abs>/retired-legacy/<epoch>/` and records it in `legacy_input_retirement` beside the fresh execution store. It imports nothing into the lane and leaves the lane's metadata and publication unchanged. (The operator report's released binaries refused the flag after a bridge with "the lane records no activation"; released `5.3.0` still does, which is one more reason `<current>` must be the fixed build.) The register migration a plain refusal may name cannot run here — `store migrate --apply` needs a staged lane and refuses `store.migration-active-store` — so the discard is the route, and it retires a register without publishing it. Passing `--discard-legacy` when nothing remains is the opposite mistake: it refuses `store.upgrade-state-changed` with reason `discard-legacy-not-applicable`, and the recovery is the plain form.
14. **Read back before discarding anything.** *(current)*

    ```bash
    cd <repo>
    $current status validate
    $current issue list --harness <abs> --limit 200 --offset 0
    $current issue list --harness <abs> --limit 200 --offset 200
    $current milestone list --project <project-id>
    $current path resolve
    sqlite3 <collaboration.db> "SELECT count(*) FROM issues;"
    sqlite3 <abs>/store.db "SELECT (SELECT count(*) FROM execution_workflows), (SELECT count(*) FROM execution_plans);"
    ```

    `issue list` returns one page of at most 200 rows (50 by default) and a `total` for the whole result set, so a repository with 208 issues needs `--offset 200` for the rest: walk `--offset` in steps of 200 until the pages cover `total`. Two counts are checked and they are not the same thing. **Physical parity** is the row count of the lane's `issues` table (`dbPath` in the `path resolve` collaboration block), which must equal the manifest's `counts.issues`. What `issue list` shows is the **consumer's view**: an issue whose cross-authority move has reached `switched` is hidden from the list and from its `total`, so `total` may be lower than the physical count and that is not loss. Run `milestone list` once per project. Pass when `status validate` succeeds, the physical count equals the manifest, every page reads, every project's `milestone list` returns its milestones, and the two execution counts are `0` — the fresh execution store carries no workflow or plan rows. Only then may the isolated copy and the retained intermediate store be discarded; the original combined store and the step-1 backup stay for as long as your own retention requires, because after the fence they are the only copies of the execution history.

### Reading parity: the manifest, not the raw tables

Three differences between the combined source and the published lane are expected and are not data loss (**operator report**):

- **Execution-only operation receipts.** The source's `store_operations` also holds the receipts of execution upgrades and DSH host-state changes; the lane's `collaboration_operations` holds only collaboration operations. The operator's source held 503 rows against 491 in the lane, and every one of the 491 operation IDs was present in the target. A strict comparison of the two raw counts reports a false mismatch, so the manifest's `counts` are the parity contract: they are what was reviewed, staged and verified, and no other count is.
- **`project_roadmaps` is retired, not missing.** A combined source still carries `project_roadmaps`; the lane has no such table because a ladder step (`collaboration-roadmap-removal`) drops it, and project identity is carried by the lane's project records. The manifest does not count roadmaps, and that is correct. The roadmap rows stay in the original and in the step-1 backup; export any roadmap you still need with a 4.9.x CLI first ([What breaks in 5.0](#what-breaks-in-50)).
- **The lane is a projection, not a copy.** The source's execution tables, host-state tables and cutover fence ledger have no counterpart in the lane and are not expected to.

### Refusals this route meets

| Refusal | Where | Next action |
| --- | --- | --- |
| `store.schema-unsupported` | Any `<current>` verb while the schema-18 store, or the intermediate store from step 10, is under `<abs>`. | Before the handoff: the bridge line (`5.0.0`, `5.0.1`, `5.1.0`), step 2. After it: move the store and its sidecars aside (steps 8 or 12), then `store init` — plain when the probe before step 1 found no file-era input, `--discard-legacy` when it found some. |
| `collaboration.backup-incomplete` (`[store.activation-stale]` in the message) | Step 6. | The claim is kept and the copy is unfenced. Rerun the read-only preflight on the source first — an image diagnostic never names a source row. Source clean, or exactly one disposable execution FK row cleaned there with the guard: move the failed image aside only if it exists, rerun the same `activate`. Collaboration, unknown, integrity or several violations in the source: preserve claim and artifacts, stop or escalate. Fresh snapshot refused for its schema (missing authority table, foreign migration ledger): the same stop — a new snapshot cannot fix a source-schema defect. An image that merely could not be opened: fix the access cause and rerun the same `activate`. |
| `collaboration.stale-binding` | Step 11, or any `<current>` verb before adoption. | `store collaboration adopt --expect-store <store-id>` (step 9). |
| `store.upgrade-state-changed` (`discard-legacy-not-applicable`) | Step 13 with `--discard-legacy` while no file-era input remains. | Rerun the plain form. |
| `store init` refuses naming a legacy input | Step 13, plain form, while a file-era input remains under `<abs>`. | `mstar store init --discard-legacy --harness <abs>`: it retires the inputs beside the published lane. |
| `collaboration.cutover-not-quiescent` | Step 6. | Settle the named blocker, then `plan` again to a fresh `--out`. |

No step installs a preflight verb: step 4 is SQLite, and no step cleans a row on the original store. Whole-copy FK validation at activation stays strict by decision ([the disposable-execution ADR](adr/implemented/architecture/2026-12-03-git-collaboration-authority-disposable-execution.md)).

## A worked cutover

This section keeps two things apart, because they do not describe one build. The walkthrough is this repository's own 5.0 cutover, fictionalised: the release that admitted that combined source ran it, every identifier, digest and timestamp is a synthetic placeholder of the same form, and the row counts are illustrative. The documents after it are synthetic illustrations of the shape the current commands publish — not transcripts of that run, and not output this build produced against it.

### Historical walkthrough (fictionalised)

**Rung 1 refused with `collaboration.cutover-required`.** That refusal is the expected progress marker, not a failure: the collaboration rows still belonged to `store.db`, and no cutover verb had run yet.

**The first plan was blocked, and the recovery was a fresh plan.** The blocker named here is a fictionalised composite of the refusal class, not the recorded cause of that run: a manifest whose `blockers` list is non-empty is frozen as reviewed, so settling the named blocker — an open mirror run (`collaboration.cutover-not-quiescent`) or any other — never makes it usable, and the next command is a new `plan` to a new `--out` path, not a re-run of `apply`.

**`apply` returned `phase: "verified"`** for the reviewed manifest and a target generation that did not exist before that cutover, and **`activate` then returned `phase: "active"`** for the same manifest and target. `fencedAt` followed `verifiedAt`, and `activatedAt` followed `fencedAt` — the two durable steps, in order, on one run.

### Document shapes the current verbs publish

The three documents below are the current shape of a reviewed manifest, an `apply` receipt and an `activate` receipt. Identifiers, digests and times are placeholders, and the source values stand for an older-generation source such as the walkthrough's. This field set is what this build's types define; the older toolchain's manifest carried one extra source field (a catalog revision) that this schema no longer has, and this build refuses that source with `store.schema-unsupported` rather than reading it.

```json
{
  "version": 1,
  "manifestId": "1f2e3d4c5b6a79880a1b2c3d4e5f6071",
  "source": {
    "storeId": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    "epoch": 2,
    "schemaVersion": 21,
    "revision": 1204
  },
  "repoKey": "github.com/btspoony/mstar-harness",
  "mode": "local",
  "sourceDigest": "5c0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8",
  "counts": { "issues": 96, "occurrences": 128, "relations": 4, "project_milestones": 2 },
  "blockers": []
}
```

`apply` then answered for that manifest and a target generation that did not exist before the cutover:

```json
{
  "manifestId": "1f2e3d4c5b6a79880a1b2c3d4e5f6071",
  "phase": "verified",
  "source": { "storeId": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "epoch": 2, "schemaVersion": 21, "revision": 1204 },
  "target": { "repoKey": "github.com/btspoony/mstar-harness", "mode": "local", "storeId": "4d3c2b1a-0f9e-4d8c-8b7a-6f5e4d3c2b1a", "epoch": 1 },
  "verifiedAt": "2026-01-15T10:00:00.000Z",
  "replayed": false
}
```

`activate` then answered for the same manifest and target, its two durable steps in order:

```json
{
  "manifestId": "1f2e3d4c5b6a79880a1b2c3d4e5f6071",
  "phase": "active",
  "source": { "storeId": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "epoch": 2, "schemaVersion": 21, "revision": 1204 },
  "target": { "repoKey": "github.com/btspoony/mstar-harness", "mode": "local", "storeId": "4d3c2b1a-0f9e-4d8c-8b7a-6f5e4d3c2b1a", "epoch": 1 },
  "verifiedAt": "2026-01-15T10:00:00.000Z",
  "fencedAt": "2026-01-15T10:00:42.185Z",
  "activatedAt": "2026-01-15T10:00:42.246Z",
  "replayed": false
}
```

Read the three documents as one story. The `manifestId` is identical in all three, so the document that was reviewed is the one that was staged and published. The source generation (`storeId`, `epoch`, `schemaVersion`, `revision`) is identical in all three, so nothing moved underneath the fence. The target is one new store id at epoch 1, created by this cutover.

`replayed: false` on both receipts records that each half wrote its own record; `replayed: true` means the verb reused the record already held for that same manifest digest — a resumed activation, or a repeated `apply` of an identical manifest — and the reused `verifiedAt` is the original one, not the time of the second run.

## Remote binding and first observation

`remote` mode selects the provider project set named by the protected Git selector, and this checkout's database becomes a verified observation cache plus an intent ledger — never authority. This section covers binding during a migration; the day-to-day procedure, the outbox verbs, and the refusal map belong to the remote collaboration guidance ([skills/mstar-collaboration/references/remote-provider.md](../skills/mstar-collaboration/references/remote-provider.md), § Refusal recovery).

Declare it in the control checkout's `.mstarc`:

```ini
[collaboration]
mode=remote
```

Then:

```bash
mstar store collaboration remote status --harness <abs>
```

`status` reports the checked selector commit, generation, and phase, this checkout's binding state (`bound` or `unbound`), and per-project scope, revision, completeness, `asOf`, and freshness. It creates and changes nothing and prints no provider content.

It is not read-free, though: it checks the live selector ref and reads this checkout's binding and cache metadata, and fetches nothing from the provider. A selector that cannot be checked at the origin refuses `remote.selector-unavailable` — a failed lookup is never read as absence.

Restoring read access is the recovery for an unreadable origin, not for an unpublished one: if the origin carries no selector ref at all, creating or advancing `refs/heads/mstar-collaboration-authority` is an authorized host action outside this migration, and `bind` refuses until a readable selector exists.

Verify each selected project through the host's approved Linear tools — exact workspace, team, project, and the required capabilities — then submit the reviewed batch:

```bash
mstar store collaboration remote bind --harness <abs> --input <abs-json>
```

The document shape is published by `mstar schema --command store.collaboration.remote.bind`; read `data.descriptor.payloadSchemas.inputDocument` rather than copying a field list. In outline the batch names `version`, the checked `selectorCommit` and `generation`, and a `checks` array with exactly one entry per selected project, each carrying the exact provider tuple, journal anchor, `checkedAt`, and a `verified` outcome with the reader/writer identity and the five capabilities (`fullRead`, `appendOnly`, `exactLookup`, `fieldFidelity`, `privateAudience`).

A negative outcome is one of `unavailable`, `scope-mismatch`, `denied`, `revoked`, `unsafe-fidelity` and refuses `remote.unavailable`, `remote.scope-mismatch`, `remote.denied`, `remote.revoked`, or `remote.unsafe-fidelity`. `bind` accepts a check only inside the freshness window: `checkedAt` must be within 60 seconds of the process and never in the future, otherwise `collaboration.observation-stale`. An accepted bind creates the private cache, or advances an existing one, and publishes the v3 binding.

**A pre-current remote cache is replaced by the bind, never upgraded in place.** The replacement runs only when the old cache holds no unsettled outbox intent — every `remote_outbox` row is `confirmed` or `abandoned`. A cache that holds one is refused with `remote.effect-pending` and left unchanged. The refusal names the cache, the count of unsettled intents, and one line per unsettled state — that state's oldest operation id plus the verbs it needs — and instructs: `Settle every state listed below, then rerun the same bind.`

Each state has its settlement:

- a `conflict` row is repaired by preparing its reviewed replacement with `outbox-resolve`, then dispatching that repair with `outbox-dispatch` and recording its confirming receipt with `outbox-receipt`;
- an `unconfirmed` row is read with `outbox-show`, and that attempt's evidence is recorded with `outbox-receipt` or `outbox-reconcile`;
- an `enqueued` row is dispatched with `outbox-dispatch`, or abandoned with `outbox-abandon` when it is proven unsent.

Those outbox verbs take the one write lane that still admits a below-current cache, restricted to the outbox surface, so the settlement runs on the cache the refusal names — where the intent's attempt id, frozen request and receipts are recorded.

Only two rows need the rebuild instead: a row whose recorded state contradicts its recorded evidence in a way the outbox verbs cannot repair in place, and a row whose recorded `resolvedBy` link is damaged. A confirmed repair that only lacks its recorded receipt is settled in place with `outbox-receipt`, not rebuilt.

That rebuild is the ordinary bootstrap: stop every checkout bound to the cache, settle every other state the refusal lists first, move the cache file aside under a retained name instead of deleting it, then bootstrap again. The replacement path's own evidence is narrower: it preserves the predecessor for the replacement window as a hard link `.replaced-<pid>-<uuid>.db` beside it, so an interrupted replacement never loses it; that link is removed once the successor is published, and no durable copy of the predecessor is promised.

**An observe document whose milestones still carry `target` is refused.** The milestone rows ride the observation's `snapshot.project.milestones`, never the bind: a bind's document is the check batch (`version`, `selectorCommit`, `generation`, `checks`) and carries no project snapshot. Each milestone row must carry `effortSessions` — null or an integer of at least 1.

A row that still carries `target` refuses `remote.input-invalid` at `submission.snapshot.project.milestones[i].target` (the path prefix follows the verb) with the fixed text: `"target" is retired; submit "effortSessions" as null or an integer of at least 1 (a count of standard sessions). Nothing was written.` Resubmit the observation with `effortSessions`; the document shapes stay published by `mstar schema --command store.collaboration.remote.observe` and `mstar schema --command store.collaboration.remote.bind`.

Observation follows the bind, one project per submission, using the current revision from `remote status --project <project-id>`:

```bash
mstar store collaboration remote observe --harness <abs> --input <abs-json>
```

The document shape is `mstar schema --command store.collaboration.remote.observe`; it names `version`, `selectorCommit`, `generation`, one `check`, `expectRevision`, and the project `snapshot`. Traverse the bound scope completely, following the provider's pagination. A verified check without a snapshot refuses `collaboration.observation-incomplete`; a snapshot the portable representation cannot hold refuses `remote.unsafe-fidelity` and durably marks the addressed cache unavailable instead of serving stale bytes. Observation never adopts an issue.

After the first complete observation, required views, counts, rollups, and gates answer from the admitted snapshots or refuse `remote.unavailable`, `collaboration.observation-incomplete`, or `collaboration.observation-stale`. They never fall back to local rows or answer zero for an unobserved project. An unmarked provider issue is visible as `kind: "provider-only"` with `issueRef: null` and is never counted, given a disposition, closed, or adopted.

Adoption is explicit and by provider identity:

```bash
mstar store collaboration remote adopt-issue --harness <abs> --project <local-project-id> \
  --issue <provider-issue-uuid> --operation <uuid> --input <abs-json>
```

Use the exact observed unmarked provider UUID, never a display id or title. Exit 0 returns `state: "enqueued"` — one durable intent, not an adoption and not provider success. An already marked issue, or a reference already bound to another provider issue, refuses `remote.scope-mismatch`.

Remote writes are durable intents, and the CLI performs no provider call. The outbox verbs (`outbox-pending`, `outbox-show`, `outbox-dispatch`, `outbox-receipt`, `outbox-reconcile`, `outbox-resolve`, `outbox-abandon`), their flags, and their state machine are owned elsewhere: the [remote collaboration guidance](../skills/mstar-collaboration/references/remote-provider.md) for the procedure and `mstar schema --command store.collaboration.remote.<verb>` for each input document. Two qualifications matter during a migration:

- **No durable intent, no write.** A write is reported only after its intent is committed to the outbox. When the intent cannot be persisted — no bound lane, or a cache whose outbox tables are absent or incomplete — the verb refuses (`collaboration.stale-binding` for the unbound lane, `collaboration.unreadable` for the damaged cache), creates no table and no intent, and issues no send permit. Repair the scope and the binding (`mstar path resolve`, then `remote bind` or `adopt`) and submit the write again; never retry it into a different lane.
- **`outbox-show` discloses metadata once access is stale.** It returns the frozen request only while the addressed project's verified access check is current; afterwards it reports the intent with `disclosure: "metadata"`. A withheld request is therefore not evidence that the intent was lost — re-verify and re-observe that project before concluding anything about the attempt.

Ordinary business verbs in a remote checkout freeze their normalized event and refuse `remote.effect-pending` with the operation id, state, and confirmed components; a composite reports `collaboration.operation-partial` while its provider half is unconfirmed. Replaying the identical business verb under the same operation id returns its recorded result once the intent is `confirmed`. `issue-sync` refuses a remote checkout.

### Execution registration writes no collaboration fact

Registration writes execution state only, in every mode. `mstar workflow register` and `mstar iteration register` commit the workflow or iteration row, its plan rows and the receipt in one ACTIVE execution transaction: no collaboration intent, no provider intent, and no document registry row. A `remote` checkout therefore registers without touching the provider, and an empty outbox with no collaboration database is enough; registration consults no provider access or authorization.

### Switching local or mirror to remote

A lane the repository already published as `local` or `mirror` is retired only by the reviewed transition: the checked *active* selector must name that generation as its `previous` and carry a `cutover` with `sourceFenced: true` and no pending operations. `remote bind` then proves the canonical lane is exactly the checkout's recorded predecessor, renames it to `collaboration.retired-<storeId>-<epoch>.db` beside itself, and only after that creates the cache and publishes the v3 binding. An unfenced selector refuses `collaboration.stale-binding` and retires nothing.

## Documents and front matter

A plan, an Assignment, and a task brief now declare every machine-read field in a `---`-fenced front matter block read by the shared document schema. Nothing scans the body, and no surface keeps a private field list.

**The body-label form is retired.** A document carrying its fields as `**Label**:` body lines declares nothing. Inline, it refuses `dispatch.assignment.legacy-format` terminally — the `soft`/`hard` setting does not soften it, and only a host with no refusal channel at all degrades it to an advisory. An `Assignment file:` pointer at such a file resolves the file and refuses the same code. Appending a fence to the old labels does not help.

Refused — the retired form:

```markdown
**Execute as**: writing-specialist
**Delegation**: forbidden
**Task category**: docs
**Task budget**: one implementer round closing this guide
**Working branch**: feature/20261201-example-docs
**Plan id**: 20261201-example-docs
```

Accepted — the same fields as front matter:

```yaml
---
execute_as: writing-specialist
delegation: forbidden
task_category: docs
task_budget: one implementer round closing this guide
working_branch: feature/20261201-example-docs
plan_id: 20261201-example-docs
---
```

Migrate by rewriting the document as front matter with the snake_case keys (`execute_as`, `working_branch`, `plan_id`, …), or by pointing `Assignment file: <absolute path>` at the rewritten document.

The dispatching PM picks the write home from the Assignment's identity — plan → `{SDD_DIR}/assignments/`, iteration → `{ITERATION_DIR}/<id>/assignments/`, workflow → `{WORKFLOW_DIR}/<id>/assignments/`, in that precedence — while the flat `{HARNESS_DIR}/assignments/` stays read-only. The pointer is validated separately: it must be absolute and, after canonicalisation, must land in one of those write homes or in that flat source; anything else refuses `dispatch.assignment.path`.

`mstar sdd` writes each task brief in the new form: `plan_id` and `task` in the block, plus an optional `files` list holding the task's own entries when it declares any. The sliced body is byte-identical. A plan requires `plan_id` matching its registered id, plus `execution`, `working_branch`, `main_worktree_branch`, `delivery_kind` and `status`; `title` is optional, and when declared the H1 repeats it. Check a plan with `mstar lint <file> --type plan --profile mstar`.

A PM acceptance report joins the same layer: `mstar lint <report.md> --type acceptance --profile mstar` validates its `plan_id`, `gate: pm-acceptance`, `verdict`, and `generated_at`, and the acceptance template opens with that block.

## Rebind and rebind refusal

A rebind continues the cache this checkout is bound to. The checked selector must name the recorded generation (or a committed newer cache generation) as its `previous`, with a fenced, pending-free transition; the batch must name the checked commit and generation and carry one current positive check per selected project.

These are the refusal shapes, all `collaboration.stale-binding`, and each one names the fact that disagreed:

- the batch names a selector commit or generation other than the checked one;
- the checked selector generation is `draining`, not `active` — reconcile the transition first;
- the checkout records a newer generation than the batch names (a bind never downgrades a generation);
- the same generation is claimed by a different selector commit;
- the cache is absent while the checkout records an earlier generation — a missing cache never substitutes for lineage, so the selector must name the record with a fenced transition before anything is created;
- the lane under the canonical path is another store id or epoch — a bind never retires another generation;
- a `local`/`mirror` predecessor lane exists but the selector does not supersede it with a fenced, pending-free cutover.

A lane recorded at a version **older** than this build admits refuses `collaboration.upgrade-required` in every mode: an older `local`/`mirror` predecessor is upgraded with `store upgrade`, while an older remote cache is never upgraded in place — the reviewed `bind` replaces a pre-current cache. The newer direction is different: a store or cache written by a build newer than this one refuses `store.schema-unsupported`, and the reviewed `bind` does not replace it. The only recovery there is the matching newer build; no verb on this page migrates a newer lane down.

## Backup and restore

**A combined store has no backup.** `mstar store backup` publishes the verified image of one `ACTIVE` collaboration lane, so it needs that lane to exist: a combined store has none, and the verb refuses `collaboration.not-initialized` there, while a lane that is only `staged` refuses `collaboration.not-active`. Before the cutover, the only points are the copy you take of the combined `{HARNESS_DIR}/store.db` yourself and the image `activate` retains:

- the copy you take: a SQLite-consistent copy, or a file copy made after a completed checkpoint that reports every WAL frame checkpointed, with every handle stopped, as described in [Before you start](#before-you-start). No `store collaboration restore` accepts it — that verb takes a verified collaboration backup, never an execution image;
- the image `activate` retains for you: before it fences, it takes or verifies a pre-fence image of the combined source under `{HARNESS_DIR}/archived/store-migration/backups/collaboration-cutover-<manifestId>.db`, verifies it against the frozen manifest's generation and rows, and records it on the fence. After the fence, the moved collaboration rows survive in that image and in any copy of the combined store you kept, which are independent — the fence's image is not the operator's only recovery path.

A consistent combined-store copy is a snapshot of the generation it copied: it proves that generation, later changes are not in it, and further writes call for a new copy.

**After activation, a repository backup is the collaboration authority's verified image**, never one image sold as a whole-repository backup:

```bash
mstar store backup --harness <abs> --out <abs-manifest>
```

The verb refuses (`collaboration.backup-incomplete`) when a composite reservation is prepared, an effect in the lane is unacknowledged or mid-activation, or a generation moves; a lane that is not yet `active` refuses `collaboration.not-active` before any copy. An occupied destination refuses in two cases only: a manifest already sits at `--out`, or an image exists there without the claim that recorded it. Images left by this verb's OWN interrupted attempt are not occupied — rerun the SAME `--out` and the verb resumes that attempt from its durable claim instead of copying again; a new `--out` would abandon it and is what the refusal cases require. It copies the collaboration lane with its own SQLite snapshot into a private file beside the manifest, re-opens and verifies the image against its own bytes and row counts, proves the generation held still across its snapshot window, and publishes the manifest last. Execution state is not part of the image: it is disposable, and this build has no execution backup, export or restore. An image without a manifest and without its claim is an interrupted attempt, never a backup.

Restore is create-only and addresses an absent target:

```bash
mstar store collaboration restore --harness <abs> --backup <abs-manifest> \
  --operator <name> --attestation <abs-attestation>
```

The supplied manifest is the backup's authority: the receipt must equal it, the image must still describe the generation the manifest records, the same causal and quiescence boundary must hold, and the addressed checkout must be able to own the authority.

The verb stages a private copy, advances an image older than this build on that copy only, bumps the restored epoch, records the restore receipt in the same transaction, and publishes create-only. An existing live, staged, corrupt, or foreign authority refuses `collaboration.cutover-conflict` — it is never overwritten, quarantined, or deleted. When a previous attempt of the same restore already published, that generation is repaired and served instead of reported as a conflict.

A `remote` checkout cannot restore provider authority from a local image: the verb refuses `collaboration.mode-unavailable` and points at the reviewed bind and a complete observation. This build has no execution backup, export or restore — the execution export/restore-preview/restore family is gone — so a refused or discarded execution store is replaced by a fresh `mstar store init` once its collaboration rows are published and verified, or when the tree holds none ([Execution state is not migrated](#execution-state-is-not-migrated)).

The attestation for a restore is the same document without the `cutover` block: `version`, `attestedAt`, `operator.actor` matching `--operator`, at least one consumer with exactly one `current` coordinator, and `stoppedSessions`.

## Recovering from each refusal class

Exit 1 is a domain refusal with a code, a message naming the disagreed fact, and a `Recovery:` line. Exit 2 is usage: the document or flag was malformed and nothing was mutated. The rows below cover the refusals this page's own flows return, not every code the build can emit: the remote lane's full map is § Refusal recovery in the [remote collaboration guidance](../skills/mstar-collaboration/references/remote-provider.md), and the tracked contract is the [collaboration authority spec](specs/architecture/collaboration-authority.md).

| Code | Meaning | Recovery |
| --- | --- | --- |
| `collaboration.repo-identity-unresolved` | Git could not derive the canonical identity (unreadable Git, an unsafe or non-portable origin, disagreeing fetch origins, or a bad `repo_id`). | Fix the origin or the `[collaboration] repo_id` in `.mstarc`, then re-resolve with `mstar path resolve`. |
| `collaboration.config-unreadable` | `.mstarc` is a symlink, a directory, non-regular, unreadable, or has an unusable parent. | Make it a readable regular file, then rerun the same verb. |
| `collaboration.mode-required` / `collaboration.mode-invalid` | An empty mode (`mode=`) or an unsupported mode. | Remove the line to keep the `local` default, or write `mode=local`, `mode=mirror`, or `mode=remote` on its own line in `[collaboration]`. |
| `collaboration.mode-unavailable` | The verb is a local-domain entry in a `remote` checkout, or a restore in `remote` mode. | Use the remote boundary (`remote status|bind|observe`) or the reviewed bind; local rows never stand in for provider authority. |
| `collaboration.not-initialized` | No collaboration database at the resolved path. | `remote`: complete a fresh access check and observation for the selected scope, then the reviewed `remote bind`; `store init` and `store upgrade` never repair or create a remote cache. `local`/`mirror`: `mstar store init --harness <abs>` for a fresh scope, `mstar store upgrade --harness <abs> --operator <name>` for an existing lane below this build, or `store collaboration restore` from a verified backup. |
| `collaboration.not-active` | The lane is `staged`, not published. | `remote`: recovery carries current verification, never a stale document — re-verify the scope (a fresh access check per selected project, and a fresh complete observation where the scope or revision moved) and run the reviewed `remote bind` with it, which publishes a fresh staged lane and resumes its own interrupted one; where the scope was never published, run the reviewed `store collaboration apply` then `activate` sequence for that manifest, then `bind`. `store init` never publishes an authority. `local`/`mirror`: run `store collaboration activate` for its reviewed activation; adoption also refuses a staged authority. |
| `collaboration.upgrade-required` | The lane is older than this build admits. | `mstar store upgrade --operator <name>` for a local/mirror lane; the reviewed `remote bind` for a pre-current remote cache. |
| `collaboration.unreadable` | The file is present but invalid, corrupt, inaccessible, or another store's. | Re-resolve with `mstar path resolve`; repair access or restore a verified backup into an absent target rather than editing bytes. |
| `collaboration.stale-binding` | The recorded binding, the lane metadata, or the checked selector disagrees with the resolved scope. | Re-resolve and correct the origin or mode; adopt an existing authority with `store collaboration adopt --expect-store <store-id>` when the selector agrees. After a bridge publication the checkout is unbound until adopted: this build's `adopt` binds a lane at any generation this build can upgrade, and a released `5.3.0` needs the `5.1.0` bridge for the same `adopt` ([Bridge from a legacy combined store](#bridge-from-a-legacy-combined-store)). When the origin publishes no selector, re-publish the reviewed selector — the reviewed `remote bind` cannot bind a ref that is absent. The fence then follows the state this checkout holds: one that observed the selector keeps that observation, and one recorded as bound by a v3 binding keeps the binding fence; neither is cleared by a mode change. A bound checkout is never retargeted by editing its mode. |
| `store.schema-unsupported` | The store records an execution generation this build does not compile (an earlier generation, or the normal state for a released 4.9.x build after the fence), or the store or cache's schema is newer than this build reads. | A combined store that still owns collaboration rows is never replaced first: run the reviewed cutover (`plan`, `apply`, `activate`) with the release that admits that source — for an earlier generation such as schema 18 that is the published bridge line `5.0.0`, `5.0.1` or `5.1.0` ([Bridge from a legacy combined store](#bridge-from-a-legacy-combined-store)) — and verify the published lane and its target generation. Only after that handoff is verified, move the refused `store.db` and its `-wal`/`-shm` sidecars to a retained path and run `mstar store init --harness <abs>` — plain when no file-era input remains, otherwise `--discard-legacy`, which retires the remaining inputs beside the published lane. For a newer store or lane, install the build that wrote it and rerun; nothing was modified, and a reviewed `bind` never replaces a newer cache. |
| `store.upgrade-state-changed` | `store init --discard-legacy` refused with reason `discard-legacy-not-applicable`: no file-era input remains beside an active lane. | The flag does not apply, not the migration: rerun plain `mstar store init --harness <abs>` without `--discard-legacy`. |
| `store.report-not-published` | The operation completed, but the `--out` report was not published — most often because a file already exists at that path, since reports are create-only. | The operation's own result stands; nothing was lost. Re-run only to obtain a file, with a fresh `--out` path, and check that `manifestFile`/`receiptFile` is non-null. Never apply a manifest that was already sitting at the path. |
| `store.runtime-unsupported` | The running runtime does not provide native `node:sqlite` (Node.js below 24.18.0, or another runtime). | Rerun with Node.js >= 24.18.0 on `PATH`; retrying on the same runtime reproduces the refusal, and nothing was modified. |
| `store.attestation-invalid` | The attestation document cannot be used: wrong version, missing or ill-typed field, undeclared field, two current consumers, a non-coordinator current consumer, a build/version or cutover-block disagreement, or a live source session the document does not stop. | Fix the document as named; no byte was written. Build through `mstar schema --command store.collaboration.activate`. |
| `store.activation-blocked` | The document is well-formed but the barrier is incomplete: no attested consumer, no current coordinator, a consumer below the Node floor, a consumer whose disposition is not `reloaded`/`upgraded`/an explicit exclusion, or a session the document itself declares as running or queued. | Stop and reload the named consumers, and declare each stopped session as `stopped` or `reloaded`. An omitted live session is a document error (`store.attestation-invalid`), not this code. The previous authority remains sole authority. |
| `collaboration.cutover-required` | A combined store still owns collaboration rows. | Run the cutover with the release that admits that source: `plan`, then `apply`, then `activate`. This build never upgrades an earlier combined source. |
| `collaboration.cutover-not-quiescent` | An open mirror run is frozen into the reviewed manifest. | Settle each named blocker with its own verb, then `mstar store collaboration plan` again and review the new manifest — `apply`/`activate` refuse the old one before reading current state. |
| `collaboration.cutover-conflict` | Another activation owns the target, the manifest was already fenced or restaged, a manifest is not this build's plan output, or the local cutover lock is held or malformed. | Preserve both sides; finish or recover the owning activation, confirm no cutover process runs on the host named by the lock, or re-plan with a correct manifest. |
| `collaboration.cutover-unconfirmed` | The fence transaction did not complete cleanly or its rollback could not be proven. | Do not retry blindly and do not treat the source as unchanged: inspect the persisted fence record, the retained pre-fence image, and the source's schema and tables. |
| `collaboration.operation-partial` | A composite operation's execution half or provider half is outstanding. | Replay the same operation id to finish the outstanding delta; never start a second id for the same work. |
| `collaboration.acknowledgement-pending` (warning) | The effect committed but its acknowledgement never landed. | Replay the same operation id to repair the acknowledgement only. |
| `collaboration.observation-incomplete` | The admitted snapshot does not cover the required scope, or a verified check carried no snapshot. | Complete the provider traversal and re-observe. |
| `collaboration.observation-stale` | The access check or traversal start is outside the 60-second window, or dated in the future. | Recheck access with the host and re-observe from a fresh traversal. |
| `collaboration.backup-incomplete` | The image is not one verified snapshot window: a manifest exists at `--out`, an image lacks its claim, a generation moved during the copy, the supplied receipt is not the manifest, or — during a cutover activation — the recovery image fails its verification (the bridge prints `[store.activation-stale]` in the message; this build also reports it as `details.cause`), including a dangling foreign key in disposable execution rows. | Settle open work, confirm the collaboration authority is `ACTIVE`, then take a new backup with `mstar store backup --harness <abs> --out <abs-manifest>` naming a new path. A lane that is still `staged` refuses `collaboration.not-active` instead: publish it first. A combined source has no backup to take — see [Backup and restore](#backup-and-restore). During an activation the claim is kept and the source is unfenced. The failing image — a fresh snapshot the backup removed, or a retained image — is never read as a statement about the source: rerun the read-only preflight on the source ([Bridge from a legacy combined store](#bridge-from-a-legacy-combined-store)). A clean source, or exactly one disposable execution FK row cleaned there with the guard, finishes on the same `activate` once the failed image is moved aside if it exists; a source with a collaboration violation, an unknown table, an integrity failure or several violations is preserved with its claim and escalated — no cleanup, fresh manifest or snapshot retry. A fresh snapshot refused for its schema — a missing authority table or a migration ledger that is not the build's — is a persistent source defect: preserve claim and artifacts and escalate, without rerunning or building a new manifest, because no new snapshot can fix it. An image that merely could not be opened or read is an access failure instead: fix the cause it names and rerun the same `activate`. |
| `remote.selector-unavailable` | The origin could not be asked, or published no readable selector. | Restore Git access to the canonical origin and to the protected selector ref, then re-check `remote status` and continue with `bind`/`observe`. Read access alone does not create a ref the origin never published; that requires the authorized selector publication described above. |
| `remote.unavailable` | No usable admitted observation for the required scope. | Establish the reviewed bind if missing, traverse the bound scope, and submit `remote observe`. |
| `remote.scope-mismatch` | A verified scope disagrees with the binding, a check is missing or duplicated, or an adoption targets a marked issue or an already-bound reference. | Correct the scope, or use the exact observed unmarked identity and an unbound reference; never title-match. |
| `remote.denied` / `remote.revoked` | A negative host check reports denied or revoked access. | Restore authorized access, re-verify the selected scope, and re-observe. |
| `remote.input-invalid` | The submitted document is structurally wrong for that verb. | Read the shape from `mstar schema --command <that verb>` and resubmit to the same verb; a refused document records nothing. |
| `remote.unsafe-fidelity` | The provider cannot preserve the meaning this build must keep. | Refuse remote mode for that project; never drop fields. The addressed cache is invalidated rather than served. |
| `remote.effect-pending` | An ordinary business write froze an intent without a confirmed effect; the same code also refuses a bind whose cache holds unsettled outbox intent. | For a business write: dispatch and settle the receipt, then replay the identical operation under the same id only after confirmation. For a bind: settle every state the refusal lists (the outbox verbs above) and rerun the same bind — see the bind refusal paragraph above. |
| `remote.intent-not-found` | Unknown operation id. | Read `outbox-pending` and address the id it names; never invent one. |
| `remote.dispatch-refused` | The intent is not dispatchable in its recorded state. | Read it with `outbox-show`; supply a reviewed resolution's fork observation, reconcile an uncertain send, or re-observe a moved base. Never reuse a dispatched id. |
| `remote.operation-conflict` | The operation id already holds a different request, kind, or generation. | Inspect with `outbox-show`; for a conflicted fork prepare the replacement with `outbox-resolve`. |
| `remote.effect-abandoned` | The provider intent was abandoned, so a composite can never complete as admitted. | The reservation is declined, not paused: confirmed components are durable and never re-sent. Correct the named cause and reissue the write under a NEW operation id, carrying only the entries that did not settle. |
| `remote.effect-mismatch` | The confirmed provider effect does not carry what the frozen request asked for — the disposition for an issue closure — so no plan acknowledgement was recorded from it. | `outbox-show` the settled replacement; a terminal settlement stands and is never re-sent. A closure is checked on its disposition: an open settlement is retried with the issue's current revision, while a terminal one stands and the issue must be deliberately reopened before a new closure is admissible. Any other verb re-observes the project and reissues under a NEW operation id against that current revision. |

## Limits you must plan around

**Cross-authority project moves work on every path except remote to remote.**

```bash
mstar issue move --harness <abs> --id <issue-id> --to-authority <repo-key> \
  --payload '{"projectId":"<target>","reason":"<text>"}' \
  --expect <issue-revision> --expect-store <store-revision> \
  --actor <role> --operation-id <uuid>
```

The command carries one record — with its occurrence, transition, provenance and relation history — to a project another authority owns. `--actor` is mandatory, and the pinned `--operation-id` is what makes a reissue the same ledger operation: omit it and the verb mints a fresh id.

The move is a per-record ledger, not one transaction: the source row is a fence, so a staged record keeps its `IssueRef` and refuses every write until the move publishes or is discarded, and reissuing the same command with that same operation id resumes from whatever phase the ledger holds. Local to local runs as one checkout writing both lanes and needs no handoff.

A `local`/`remote` boundary is a two-checkout exchange: the side that stages emits the handoff with `--out <path>`, the other continues it with `--input <path>`, and each half writes only the lane its own mode selects.

Remote to remote stays unsupported, and which side refuses depends on what the staging side can see. A source that can read the destination's remote lane refuses with `collaboration.mode-unavailable` before staging anything.

A source under a separate home cannot see that lane: it stages its own row first — route `remote-unknown` — and emits the handoff, and the receiving remote checkout then refuses with `collaboration.mode-unavailable` before writing its row or freezing the provider create. The two provider records would have to be rewritten into each other's selector generation as one event, and no admitted transition expresses that.

A relation whose target cannot be resolved across authorities stays visible as unresolved (`to_ref` set, `to_issue` empty) rather than absent, and localises to the destination's display id when the record arrives. Proven on one checkout and across the two-checkout exchange inside the controlled-host boundary; live provider behaviour is unverified, as stated below.

**Live provider behaviour is unverified.** The remote lane, the private cache, the outbox, and the sandbox handoff are proven against a controlled host fixture — two sandboxes with separate `HOME` and workspace, a local bare Git origin, and in-process provider state. Live Linear permissions, field-fidelity and privacy limits, exact event round-tripping, Git server protection of the selector ref, and operational sender exclusion remain unverified until a separately authorized release or operational acceptance. Do not treat this page as a claim about a specific workspace.

**Durability is per mode, and only `remote` is rebuildable from the provider.** In `local` and `mirror` the user-level `collaboration.db` is the authority: untracked, machine-local, and not carried by a clone, so neither a provider record nor a Git commit can rebuild it. Its durability is the `store backup` image and a restore into an absent target; if that database and every backup image are lost, the authority is gone. `mirror` delivery does not change that: a confirmed delivery is a separate outcome from the local commit, not a second copy.

In `remote` the authority is the bound provider project, and durability is exactly two surviving copies: the provider's confirmed records and pushed Git. A remote checkout's private cache is a rebuildable observation, never a backup, and the recovery sequence is the ordinary bootstrap — clone the tracked branch, `remote status`, verified `remote bind`, `store init` for a fresh execution lane, then a complete `observe`.

If the provider, the pushed branch, and the local `HOME` are all lost, the remote collaboration picture is unrecoverable, and the host handoff reports that as `remote.handoff-unavailable` — a host report, not a CLI exit — naming the `missing` and `recovered` components (`provider`, `git`) and `recoverable` as `true` (a surviving copy is proven), `false` (its copies are proven gone), or `null` (neither proven nor disproven). A native issue without its MStar marker is not the confirmed record, and a Git result another ref still reaches is not that branch's handoff.

**This page does not describe a release.** It documents migration behaviour implemented on the 5.0 line. Release preparation, version bumps, changelog assembly, ADR promotion, milestone delivery, and publication are separate, later actions; nothing here promises them.
