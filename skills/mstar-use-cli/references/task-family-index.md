# Task → command family index

> **Load when:** choosing which `mstar`/`mstar-harness` family answers a task, or reading the retired-verb map after a usage refusal.

## Index

Start with the intended ordinary action, not a universal preflight chain. The acquired primary coordinator's own reference/current scope token/operation id may be derived where unambiguous; explicit constraints validate. Address row actions with --plan and select workflow when needed. Genuine missing configuration/source facts use revisable prepare; defaults do not require a ceremonial record.
The CLI publishes each command's owning skill itself: a refusal envelope carries `details.skill` and `mstar <family> <verb> --help` ends with a `Skill:` line — read that skill for the semantics. This table owns task→family grouping only.

| Task | Family |
|---|---|
| Read selected row state/configuration/evidence and token | `mstar plan status` |
| Bootstrap/resume the workflow coordinator only | `mstar workflow resume` |
| Revise row source metadata and acceptance/cleanup configuration (the Prepare view and its amendments) | `mstar plan prepare` |
| Update progress; capture findings on this plan as linked issues; close one with its disposition | `mstar plan progress`, `mstar plan issue-add`, `mstar plan issue-close` |
| Record Done directly from QC/PM Acceptance and declared-route proof | `mstar plan done` |
| Register a standalone plan workflow; record delivery evidence | `mstar plan run`, `mstar workflow evidence` |
| Run/register an iteration one-shot; read its authored and execution status; query the phase gate; check push cadence | `mstar iteration run`, `mstar iteration status`, `mstar iteration next`, `mstar iteration push-check` |
| Close one finished lifecycle (terminal workflow state + root unregister in the current authority) | `mstar workflow close` |
| Return a `failed`/`stopped` lifecycle to `running` on the same id under explicit operator authorization (`completed` is never reopened) | `mstar workflow resume` |
| Validate a coordination document before trusting or replacing it | `mstar status validate` |
| Read the open-issue rollup; enforce a plan's findings-cleanup mode over the issues linked to it | `mstar issue tech-debt`, `mstar plan findings-cleanup` |
| Initialize a fresh execution store; retire execution-only legacy inputs; advance the collaboration schema; or run the reviewed register migration, collaboration backup, activation and retirement | `mstar store init`, `mstar store init --discard-legacy`, `mstar store upgrade`, `mstar store migrate` / `backup` / `activate` / `retire` |
| Recover from a discarded execution store | `mstar store init` (execution state is never imported, exported or restored) |
| Recover from an unsupported or unreadable execution store | preserve its bytes and evidence, then a fresh same-repository clone: create `<clone>/.mstar`, `mstar store collaboration adopt --expect-store <id>`, `mstar harness init <clone>`, `mstar store init --harness <clone>/.mstar` |
| Read/write/list/delete retained persisted documents (`review` / unrelated `json`); the `residuals` kind refuses and the root/snapshot kinds are outside this surface | `mstar persist get`, `mstar persist write`, `mstar persist list`, `mstar persist delete` |
| Launch argv under a fresh local execution identity; recover a stopped coordinator or explicitly named plan owner (never resume) | `mstar session run`, `mstar workflow resume --recover` |
| Land or check a QC seat report | `mstar review validate-qc-report` |
| Validate an Assignment before dispatch | `mstar roles dispatch` |
| Select a round's QC seats from its mode, declared risks/handoffs or a tri override; check a reviewer list against the selection | `mstar review seats` |
| Check workflow-entry facts (branch anchors, main residency, delivery checkout cleanliness, delivery merge lease) or the L1 / L2 pre-dispatch worktree topology | `mstar worktree verify` (L1 per-plan gains the lease fact; `--entry` is the workflow-level form) |
| Assert QC / PM Acceptance checkout alignment across seat files | `mstar worktree qc-alignment` |
| Register the workflow's dedicated delivery checkout or an operation checkout (never creates one) | `mstar worktree register` |
| Post-merge worktree and branch cleanup (dry-run first) | `mstar worktree cleanup` |
| SDD helpers: workspace, brief, branch diff package, bound launch | `mstar sdd workspace`, `mstar sdd task-brief`, `mstar sdd review-package`, `mstar sdd check-context`, `mstar sdd exec` |
| Evaluate a phase-transition gate; probe push cadence | `mstar iteration next`, `mstar iteration push-check` |
| Resolve the harness / plan / SDD / workflow / project / specs / knowledge / adr dirs; check that resolved result paths are committable and process state stays in the control root | `mstar harness paths`, `mstar harness paths --check` |
| Read/export or mutate issues in the repository collaboration issue store (`add` / `list` / `show` / `occurrence` / `triage` / `close` / `move` / `waive` / `duplicate` / `supersede` / `link` / `export`) | `mstar issue …` |
| Serve the read-only local dashboard (issues, execution views, issue-flow chart) on `127.0.0.1` | `mstar dashboard` |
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
| Recover a workspace whose only historical inputs are execution-era (`status.json`, workflow snapshots) | `mstar store init --discard-legacy` (retire the inputs, then create the fresh store) |
| Recover a workspace holding a project register or `iterations/` index | reviewed register migration first: `mstar store migrate --out`, review, `--apply`, then `mstar store activate --manifest <path> --operator <name>`; execution state is never imported |
| Discard a terminal workflow's execution rows after its close proved promotion | `mstar workflow cleanup` |
| Discover one command or payload contract | `mstar schema` |
| Draft an offline redacted issue report | `mstar harness report` |

Per-family detail — refusal codes, JSON envelopes, sequence walkthroughs — is in the references listed at the end. Validator and lint families are indexed in `references/checks-and-lints.md`.
Removed routes are cleanly absent, never halting handlers: the parser refuses the status residual/backlog verbs and the removed plan verbs (including `plan residual-add` / `residual-close`) as unknown commands — exit `2`, `command.invalid-input`; the retired `persist … residuals` kind is refused by its input schema the same way (exit `2`, `command.invalid-input`). Capture and disposition use `mstar plan issue-add` / `mstar plan issue-close` (or the unscoped `mstar issue` routes), never aliases.

