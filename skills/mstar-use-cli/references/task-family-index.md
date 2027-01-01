# Task → command family index

> **Load when:** choosing an `mstar` / `mstar-harness` command family for a task, or checking which surviving family owns an action.

## Index

Start with the intended action, not a preflight chain. The CLI publishes each command's owning skill (`details.skill` on refusals; `Skill:` in `--help`) — read it for semantics. This table owns task → family grouping; flags belong to `--help` and `mstar schema`.

Pass `--run <id>` to address a run ledger, `--id <id>` to address an issue, and `--harness <abs>` when control-root discovery could be ambiguous. Issue CAS verbs take `--expect <n>`; mutation replay keys are `--operation-id` (`mstar issue`) or `--operation` (`mstar milestone`).

| Task | Surviving command family |
|---|---|
| Read one run's ledger, live Git state, open verify memos and pending view decisions | `mstar run status` (`--run <id>`) |
| Summarize active runs and review bundles / pending decisions (file-native read-only) | `mstar status snapshot` (`--root`, `--pending` filters) |
| Create a file-native run ledger under `{RUNS_DIR}/<id>/` | `mstar run init` (`--id`, `--base`, `--target`, `--mode`, `--plan`) |
| Add or update track scope (worktree, branch, paths, dependencies, status, PR, head) | `mstar run track` (`--run`, `--track`) |
| Prove track merged into target under `merge.lock` | `mstar run land` (`--run`, `--track`, `--merge-commit`; open Steering Memo → `coordination.steering-unresolved`) |
| Close a run terminally (idempotent; refuses active merge lock) | `mstar run archive` (`--run`, `--outcome`, `--reason`; steering-unresolved, `run.leaf-seat-forbidden`) |
| Read or maintain `{HARNESS_DIR}/planboard.md` (short-term pointers) | `mstar planboard show` · `mstar planboard add` · `mstar planboard done` · `mstar planboard prune` |
| Capture an issue or append an occurrence | `mstar issue add` · `mstar issue occurrence` |
| Read, search or export issues; open-issue severity rollup | `mstar issue list` · `mstar issue show` · `mstar issue export` · `mstar issue tech-debt` |
| Triage, close, reopen, waive, duplicate, supersede or link an issue (all need `--expect`) | `mstar issue triage` / `close` / `reopen` / `waive` / `duplicate` / `supersede` / `link` via the `issue` group (run `mstar issue --help`) |
| Apply a batch of issue mutations from a manifest | `mstar issue batch` (`--file`, `--actor`, optional `--operation-id`) |
| Manage milestones and assign/unassign issues to them | `mstar milestone` (`add`/`update`/`assign`/`list`/`status`; `assign` uses `--expect-issue`) |
| GitHub/Linear issue-sync bundles: collect pending, apply results, ingest records | `mstar issue-sync` (`pending` / `apply` / `ingest`) |
| Bootstrap collaboration lane / advance schema; backup collaboration database | `mstar store upgrade` (`--operator` required), `mstar store backup` |
| Inspect, bind, adopt, restore or withdraw collaboration authority / remote binding | `mstar store collaboration` (`show` is read-only; others write under authorization) |
| Run verification cycle (`--run <id>` or ledger-free `--run <slug>`) | `init`→`packet`→`record` (`--packet <abs>` for `on-track`); coordinator `resolve-memo` (`--owner-waiver-receipt`/`--owner-decision-file`, `--recovery-attempt`); read `status` |
| Lock/unlock tests, verify pack/id, journey | `mstar verify lock-tests`/`unlock-tests` (coordinator)/`bootstrap`/`doctor`/`journey`; visual gates `verify.visual-captures-missing`/`design-metrics-failed`/`fixture-not-tracked` |
| Serve Owner workbench; read bundles/decisions; record decision | `mstar view serve`, `view list` (multi-plan `evidence:<run>/<plan>`), `mstar view decisions`, `view decide` (leaf `view.leaf-seat-forbidden`; steering sync) |
| Validate an Assignment before dispatch | `mstar roles dispatch` |
| Resolve a direct role closure inline or from an Assignment file | `mstar roles direct` |
| Verify run-entry, L1 per-plan or L2 parallel worktree topology | `mstar worktree verify` (`--entry` with `--run`, default L1 with plan + `--run`, or `--l2 --tracks`) |
| Prove the final PR tree in a detached checkout or check control root cleanliness | `mstar worktree verify` (`--delivery-check <json>` or `--control-clean`, mutually exclusive modes) |
| PR CI / review-bot settlement probe; unresolved conversation merge gate | `mstar pr checks` · `mstar pr merge-gate [--run <id>]` (`coordination.steering-unresolved`, `pr.merge-gate.run-unreadable`) |
| Post a PR review to the forge (writes to provider) | `mstar pr review post` |
| Review run handle, materials, size, prompts, budget; tally/path/verify reports; cleanup | `mstar review` (`run`/`prepare`/`size`/`seat-prompt`/`budget`; `tally`/`report-path`/`verify` read-only; `cleanup` deletes) |
| Lint harness artifacts by type or rule profile | `mstar lint` |
| Lint a skill's frontmatter and five-question body | `mstar lint --type skill` |
| Validate role mapping, capability declarations and load-order corpus | `mstar roles validate` |
| Validate knowledge docs (frontmatter, Git discovery) | `mstar lint --type knowledge` (`--type compound` one file; non-blocking stale/reference advisories; `--diff-base` escalates repo-path reference-missing on changed lines) |
| Validate DESIGN.md, project skills and decisions | `mstar lint --type design-md [target]` (default root `DESIGN.md`; absent `lint.corpus.absent`) · `mstar lint --type repo-skills --profile mstar` (`sync-commit-stale` advisory exit 0) · `mstar lint --type decisions` (`superseded` needs `superseded_by`); `mstar design-md init-skill --force` |
| Resolve harness/corpus/runs paths or check Git ownership of resolved dirs | `mstar harness paths` (`--check` for ownership gate) |
| Bootstrap harness (decisions/skills refresh); sync agent files | `mstar harness init [--decisions] [--refresh-skills]` · `mstar harness sync-agents [--apply]` |
| Set process language in config.ini or draft an offline redacted harness issue report | `mstar harness config` · `mstar harness report` |
| Detect the active host, resolve a loaded skill root, validate a plugin package | `mstar host detect` · `mstar host skill-root` · `mstar host plugin` |
| Scaffold audit report, scan, mine drift, settle overrides or health | `mstar audit report` (writes), `mstar audit scan secret-scan` / `supply-chain`, `mstar audit validate`, `mstar audit drift`, `mstar audit override-review`, `mstar audit health`, `mstar audit decision-eval init|lint|score` |
| Pack, verify or unpack a portable artifact / evidence bundle | `mstar artifact verify` (read-only) · `mstar artifact pack` / `unpack` (write `--out`) |
| Generate/promote an offline skill draft | `mstar skill-draft generate --name <slug>` + one of `--input\|--from-drift\|--from-issue\|--from-knowledge`; `promote` (`--to precedent [--subsystems --covered-paths]`, `--to knowledge [--module --category --severity]`, 10 knowledge-track categories) |
| Discover a payload schema, command contract or family members | `mstar schema` (`<type>`, `--command <id>`, or `--family <name>`) |
| Check installed plugin/CLI health and version alignment | `mstar doctor` |
| Repo-local readiness setup / target-aware agent bootstrap | Top-level installer verbs (plain text, not canonical family paths): mstar setup and mstar init (`--help` owns flags); MCP serving via mstar mcp |

Removed routes are absent, not halt handlers: retired plan/session/coordination-store/residual register verbs and flags are unregistered and answer exit `2` (`command.invalid-input`). Capture and disposition use the issue verbs above — never hand-edit `ledger.json`, `planboard.md` for state transitions owned by verbs, or `collaboration.db`.

Per-family transport sequences and recovery → `references/plan-and-workflow.md` and `references/status-and-registers.md`; validators/lints detail → `references/checks-and-lints.md`.
