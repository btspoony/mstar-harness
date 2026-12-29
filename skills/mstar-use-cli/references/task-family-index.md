# Task → command family index

> **Load when:** choosing an `mstar`/`mstar-harness` family, or checking retired verbs.

## Index

Start with the intended action, not a preflight chain: ref/token/operation id derive when unambiguous; explicit values validate. Pass --plan for row actions (select workflow when needed); prepare fills missing facts, defaults need no ceremony.
The CLI publishes each command's owning skill (`details.skill` on refusals; `Skill:` in `--help`); read it for semantics. This table owns task→family grouping.

Red: safety/merge/store locks, `verify.packet-contaminated`, `coordination.steering-unresolved`. Yellow (`recovery.warnings[]`): QC/PM Acceptance, plan-quality lints, compass headers, missing CPs/manifest, `delivery.merge-unverified-locally`.

| Task | Family |
|---|---|
| Read selected row state/configuration/evidence and token | `mstar run status` |
| Bootstrap/resume the workflow coordinator only | `mstar run status` |
| Revise row source metadata and acceptance/cleanup configuration (the Prepare view and its amendments) | `mstar run init` |
| Update progress; capture linked issues on this plan; close with disposition | `mstar run track`, `mstar issue add`, `mstar issue close` |
| Record Done directly from QC/PM Acceptance and declared-route proof (Yellow warns; open Steering Memos hard-refuse) | `mstar run archive` |
| Register a standalone plan workflow; record delivery evidence | `mstar run init`, `mstar run status` |
| Run/register an iteration; read status; query phase gate; check push cadence | `mstar run init`, `mstar run status`, `mstar run status`, `mstar pr checks` |
| Close one finished lifecycle (terminal workflow state + root unregister; squashed landing warns) | `mstar run archive` |
| Return a `failed`/`stopped` lifecycle to `running` on the same id under explicit operator authorization (`completed` is never reopened) | `mstar run status` |
| Validate a coordination doc; read bounded snapshot | `mstar status snapshot`, `mstar status snapshot` |
| Read the open-issue rollup; enforce a plan's findings-cleanup mode over the issues linked to it | `mstar issue tech-debt`, `mstar run status` |
| Initialize a fresh store; upgrade collaboration schema; backup/restore (`docs/migration-6.0.md` for file-era inputs) | `mstar store upgrade`, `mstar store upgrade`, `mstar store backup`, `mstar store collaboration restore` |
| Recover from a discarded execution store | `mstar store upgrade` (never imported/exported/restored) |
| Recover from an unsupported or unreadable store | preserve bytes, clone repo, `mstar store collaboration adopt --expect-store <id>`, `mstar harness init <clone>`, `mstar store upgrade --harness <clone>/.mstar` |
| Read/write/list/delete persisted docs (`review` / `json`; `residuals` refused) | `mstar store backup`, `mstar store upgrade`, `mstar store backup`, `mstar store backup` |
| Launch argv under a fresh local execution identity; recover a stopped coordinator or explicitly named plan owner (never resume) | `mstar run init`, `mstar run status --recover` |
| Validate an Assignment before dispatch | `mstar roles dispatch` |
| Check workflow-entry facts (branch anchors, main residency, delivery checkout cleanliness, delivery merge lease) or the L1 / L2 pre-dispatch worktree topology | `mstar worktree verify` (L1 per-plan gains the lease fact; `--entry` is the workflow-level form) |
| Register the workflow's dedicated delivery checkout or an operation checkout (never creates one) | `mstar worktree verify` |
| Post-merge worktree and branch cleanup (dry-run first) | `mstar worktree verify` |
| SDD helpers: workspace, brief, branch diff package, bound launch | `mstar run init`, `mstar review prepare`, `mstar review prepare`, `mstar run status`, `mstar run init` |
| Verification runtime (non-seat; MCP `mstar_verify`), standalone/lazy-init (`--goal`/`--goal-file`/`--prototype-revision`/`--prototype-file`, no `store.db`/plan; `prototype_file` in `status`/`digest.md`; `verify.manifest-conflict` on plan mismatch) | `mstar verify init`, `mstar verify packet`, `mstar verify record`, `mstar verify resolve-memo`, `mstar verify status` |
| Resolve a direct role closure inline (`--role`/`--request-kind`, no temp Assignment file; `--assignment` authoritative) or from an Assignment | `mstar roles direct` |
| Evaluate a phase-transition gate; probe push cadence | `mstar run status`, `mstar pr checks` |
| Resolve the harness / plan / SDD / workflow / project / specs / knowledge / adr dirs; check that resolved result paths are committable and process state stays in the control root | `mstar harness paths`, `mstar harness paths --check` |
| Read/export or mutate issues in the repository collaboration issue store (`add` / `list` / `show` / `occurrence` / `triage` / `close` / `move` / `waive` / `duplicate` / `supersede` / `link` / `export`) | `mstar issue …` |
| Serve the workbench (read-only Issues and Milestones panels); list/read/wait; decide (CLI-only) | `mstar view serve`, `view list`, `mstar view decisions`, `view decide` |
| Create/update/assign project milestones; read rollups | the `milestone` group (`add` / `update` / `assign` / `list` / `status`) |
| Detect the active host; resolve a loaded skill root | `mstar host detect`, `mstar host skill-root` |
| Lint harness artifacts by content type | `mstar lint` |
| Lint a skill's frontmatter and five-question body | `mstar lint --type skill` |
| Validate the role mapping and load-order corpus | `mstar roles validate` |
| Validate a knowledge doc's frontmatter; the knowledge index-row assert is retired (`compound.index.retired`), documents are discovered from Git | `mstar lint --type compound`, `mstar lint --type knowledge` |
| Validate DESIGN.md tokens and parity | `mstar lint --type design-md` |
| Scaffold the audit review report; run static security checks | `mstar audit report`, `mstar audit scan secret-scan`, `mstar audit scan supply-chain` |
| PR-review arithmetic, report path (`--reviews-dir`, default the resolved `{REVIEW_DIR}`), saved-report validation, worktree setup | `mstar review tally`, `mstar review report-path`, `mstar review verify`, `mstar review prepare` |
| Bootstrap a harness directory | `mstar harness init` |
| Recover a workspace whose only historical inputs are execution-era (`status.json`, workflow snapshots) | use the published prior release line bridge in `docs/migration-6.0.md` before upgrading, then a fresh `mstar store upgrade` |
| Recover a workspace holding a project register or `iterations/` index | complete the published prior release line bridge in `docs/migration-6.0.md` before upgrading; execution state is never imported |
| Discard a terminal workflow's execution rows after its close proved promotion | `mstar run archive` |
| Discover one command or payload contract | `mstar schema` |
| Draft an offline redacted issue report | `mstar harness report` |

Per-family detail (refusals, envelopes, sequences) → references below; validators/lints → `references/checks-and-lints.md`.
Removed routes are absent, not halt handlers: residual/backlog and removed plan verbs (incl. `residual-add`/`residual-close`) refuse as unknown (exit `2`, `command.invalid-input`), as does `persist … residuals`. Capture/disposition use `mstar issue add`/`issue-close` or `mstar issue`, never aliases.

