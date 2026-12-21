# drt closure, request kinds and triggers

Lookup material for closure selection in `drt`. The engine SSOT is `mstar-roles/references/capability-declarations.json` (generated from engine declarations); `mstar roles direct --facts` prints the same vocabulary.

## Request kinds

- `ui` → `frontend-dev` + `ui`
- `implementation` → `fullstack-dev` + `repo-write`
- `architecture` / `decision-record` → `architect` + `plan-documentation`
- `audit` / `review` → `code-reviewer` + `review-audit` (Mode B/C; SDD task review Mode A is the dispatched context bound by the Assignment, not a request-kind inference)
- `pr-review` → `code-reviewer` + `pr-review`
- `ops` → `ops-engineer`
- `production-deploy` / `destructive-production-change` / `no-tested-rollback` → `ops-engineer` + `high-risk`
- `e2e` → `ops-engineer` + `e2e`
- `documentation` → `writing-specialist` + `doc-corpus`
- `harness-text` → `prompt-engineer` + `harness-text`
- `feedback-export` → `writing-specialist` + `feedback-export`

## Preset and report-path facts

- `Skill presets:`: explicit `none` ⇒ `--preset none` (identity, triggered role-owned methods, `owner-choice` advice target); an ordinary leaf baseline (omitted/`standard`) ⇒ `--preset direct`, dropping `mstar-harness-core`, `mstar-roles`, `mstar-host`, `mstar-dispatch-gates`, `mstar-phase-gates`; a named skill list ⇒ omit `--skill-presets` (the selector refuses it because both normalizing to `direct` is not agreement).
- PM `standard` stays lead-only and the PM identity is refused by the direct loader under every preset. `Skill presets` activates the role's topic methods through the role package, never the PM baseline.
- A PM Assignment's `Execution mode`, `Task category`, `QC mode` and method fields supply facts (`sdd`, `review-audit`, `pr-review`, `qc`, …); an operator request supplies its own fact (e.g. feedback export adds `feedback-export`). `Execution mode` selects the method; request wording cannot replace it and an optional request fact adds only its declared targets.
- For an SDD L2 seat, `review_package_path` is the diff input and `review_report_path` the report it writes; a QC seat uses `qc_report_path`, or `qc_report_path: N/A` with no `plan_id` for conversation-only QC (resolver returns no report path: deliver in conversation, never demand a file or ask coordinator transcription). An implementation seat publishes its AC report.

## Prototype and verifier triggers

- `prototype` → `prototyper` + `design-system` for an experience/test inputs (`--trigger ui` tokens; `--mode writable` only for authorized files).
- `goal-verification` → `verifier` with the role-owned `mstar-roles/references/verifier-methods.md` under every preset; `direct`/`standard` also load `mstar-verification` § Evaluation unconditionally, `none` keeps only the role-owned method and selected references (`--trigger ui` tokens).
- `design-system` is not a verifier trigger. The verifier accepts only `read-only`, never `repo-write`/runtime verification.
- Assigned producers select `mstar-verification` § Execution with `--trigger evidence-collection` or `task_category: evidence-collection`; unit tests do not. `e2e` is for separately authorized environment checks.
- Both-role requests need the lead route.
