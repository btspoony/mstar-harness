# Task → command family index

> **Load when:** choosing an `mstar`/`mstar-harness` family, or checking retired verbs.

## Index

Start with the intended action, not a preflight chain: ref/token/operation id derive when unambiguous; explicit values validate. Pass --plan for row actions (select workflow when needed); prepare fills missing facts, defaults need no ceremony.
The CLI publishes each command's owning skill (`details.skill` on refusals; `Skill:` in `--help`); read it for semantics. This table owns task→family grouping.

Red: safety/merge/store locks, `verify.packet-contaminated`, `coordination.steering-unresolved`. Yellow (`recovery.warnings[]`): QC/PM Acceptance, plan-quality lints, compass headers, missing CPs/manifest, `delivery.merge-unverified-locally`.

| Task | Family |
|---|---|
| Read selected row state/configuration/evidence and token | `mstar plan status` |
| Bootstrap/resume the workflow coordinator only | `mstar workflow resume` |
| Revise row source metadata and acceptance/cleanup configuration (the Prepare view and its amendments) | `mstar plan prepare` |
| Update progress; capture findings on this plan as linked issues; close one with its disposition | `mstar plan progress`, `mstar plan issue-add`, `mstar plan issue-close` |
| Record Done directly from QC/PM Acceptance and declared-route proof (Yellow warns; open Steering Memos hard-refuse) | `mstar plan done` |
| Register a standalone plan workflow; record delivery evidence | `mstar plan run`, `mstar workflow evidence` |
| Run/register an iteration; read status; query phase gate; check push cadence | `mstar iteration run`, `mstar iteration status`, `mstar iteration next`, `mstar iteration push-check` |
| Close one finished lifecycle (terminal workflow state + root unregister; squashed landing warns) | `mstar workflow close` |
| Return a `failed`/`stopped` lifecycle to `running` on the same id under explicit operator authorization (`completed` is never reopened) | `mstar workflow resume` |
| Validate a coordination document before trusting or replacing it | `mstar status validate` |
| Read the open-issue rollup; enforce a plan's findings-cleanup mode over the issues linked to it | `mstar issue tech-debt`, `mstar plan findings-cleanup` |
| Initialize a fresh store; upgrade collaboration schema; backup/restore (`docs/migration-6.0.md` for file-era inputs) | `mstar store init`, `mstar store upgrade`, `mstar store backup`, `mstar store collaboration restore` |
| Recover from a discarded execution store | `mstar store init` (never imported/exported/restored) |
| Recover from an unsupported or unreadable store | preserve bytes, clone repo, `mstar store collaboration adopt --expect-store <id>`, `mstar harness init <clone>`, `mstar store init --harness <clone>/.mstar` |
| Read/write/list/delete persisted docs (`review` / `json`; `residuals` refused) | `mstar persist get`, `mstar persist write`, `mstar persist list`, `mstar persist delete` |
| Launch argv under a fresh local execution identity; recover a stopped coordinator or explicitly named plan owner (never resume) | `mstar session run`, `mstar workflow resume --recover` |
| Land or check a QC seat report | `mstar review validate-qc-report` |
| Validate an Assignment before dispatch | `mstar roles dispatch` |
| Select a round's QC seats from mode, risks/handoffs, `--pr-bot`, or `--dual`; check a reviewer list against the selection | `mstar review seats` |
| Check workflow-entry facts (branch anchors, main residency, delivery checkout cleanliness, delivery merge lease) or the L1 / L2 pre-dispatch worktree topology | `mstar worktree verify` (L1 per-plan gains the lease fact; `--entry` is the workflow-level form) |
| Assert QC / PM Acceptance checkout alignment across seat files | `mstar worktree qc-alignment` |
| Register the workflow's dedicated delivery checkout or an operation checkout (never creates one) | `mstar worktree register` |
| Post-merge worktree and branch cleanup (dry-run first) | `mstar worktree cleanup` |
| SDD helpers: workspace, brief, branch diff package, bound launch | `mstar sdd workspace`, `mstar sdd task-brief`, `mstar sdd review-package`, `mstar sdd check-context`, `mstar sdd exec` |
| Verification runtime (non-seat; MCP `mstar_verify`), standalone/lazy-init (`--goal`/`--goal-file`/`--prototype-revision`/`--prototype-file`, no `store.db`/plan; `prototype_file` in `status`/`digest.md`; `verify.manifest-conflict` on plan mismatch) | `mstar verify init`, `mstar verify packet`, `mstar verify record`, `mstar verify resolve-memo`, `mstar verify status` |
| Resolve a direct role closure inline (`--role`/`--request-kind`, no temp Assignment file; `--assignment` authoritative) or from an Assignment | `mstar roles direct` |
| Evaluate a phase-transition gate; probe push cadence | `mstar iteration next`, `mstar iteration push-check` |
| Resolve the harness / plan / SDD / workflow / project / specs / knowledge / adr dirs; check that resolved result paths are committable and process state stays in the control root | `mstar harness paths`, `mstar harness paths --check` |
| Read/export or mutate issues in the repository collaboration issue store (`add` / `list` / `show` / `occurrence` / `triage` / `close` / `move` / `waive` / `duplicate` / `supersede` / `link` / `export`) | `mstar issue …` |
| Serve the read-only local dashboard (issues, execution views, issue-flow chart) on `127.0.0.1` | `mstar dashboard` |
| Serve the proactive Owner preview/decision workbench, or list pending decisions/receipts | `mstar view serve`, `mstar view decisions` |
| Create, update, or assign project milestones (structured project goals); read milestone rollups | the `milestone` group (`add` / `update` / `assign` / `list` / `status`) |
| Detect the active host; resolve a loaded skill root | `mstar host detect`, `mstar host skill-root` |
| Lint harness artifacts by content type | `mstar lint` |
| Lint a skill's frontmatter and five-question body | `mstar lint --type skill` |
| Validate the role mapping and load-order corpus | `mstar roles validate` |
| Validate a knowledge doc's frontmatter; the knowledge index-row assert is retired (`compound.index.retired`), documents are discovered from Git | `mstar lint --type compound`, `mstar lint --type knowledge` |
| Validate DESIGN.md tokens and parity | `mstar lint --type design-md` |
| Scaffold the audit review report; run static security checks | `mstar audit report`, `mstar audit scan secret-scan`, `mstar audit scan supply-chain` |
| PR-review arithmetic, report path (`--reviews-dir`, default the resolved `{REVIEW_DIR}`), saved-report validation, worktree setup | `mstar review tally`, `mstar review report-path`, `mstar review verify`, `mstar review prepare` |
| Bootstrap a harness directory | `mstar harness init` |
| Recover a workspace whose only historical inputs are execution-era (`status.json`, workflow snapshots) | use the published prior release line bridge in `docs/migration-6.0.md` before upgrading, then a fresh `mstar store init` |
| Recover a workspace holding a project register or `iterations/` index | complete the published prior release line bridge in `docs/migration-6.0.md` before upgrading; execution state is never imported |
| Discard a terminal workflow's execution rows after its close proved promotion | `mstar workflow cleanup` |
| Discover one command or payload contract | `mstar schema` |
| Draft an offline redacted issue report | `mstar harness report` |

Per-family detail (refusals, envelopes, sequences) → references below; validators/lints → `references/checks-and-lints.md`.
Removed routes are absent, not halt handlers: residual/backlog and removed plan verbs (incl. `residual-add`/`residual-close`) refuse as unknown (exit `2`, `command.invalid-input`), as does `persist … residuals`. Capture/disposition use `mstar plan issue-add`/`issue-close` or `mstar issue`, never aliases.

