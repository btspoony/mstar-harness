# Audit command entries

This reference owns command-specific input parsing, delegation boundaries and report shapes for `amazing-audit`, `amazing-test-audit` and `amazing-pr-review`. The methods remain in `codebase-audit.md`, `test-audit.md` and `pr-review.md`.

## `amazing-audit`

A read-only advisory survey: no source edits, workflow/plan write or commits. Output is one report at `{REVIEW_DIR}/<date>-codebase-<level>-<round>/README.md`, written with `mstar audit scaffold`; flags → `mstar audit scaffold --help`.

Execute `mstar-audit` end to end. Resolve scope through `references/codebase-audit.md`: bare / quick / deep / category focus / branch / next / roadmap / simplify. This session is the `code-reviewer` view; read-only `scout` / `explore` fan-out requires an explicit delegation grant. Findings stay in the report unless the user separately asks for issue capture.

## `amazing-test-audit`

A read-only audit of the existing test surface, reported under `{REVIEW_DIR}`. No test/source edits, workflow/plan write or commits; deletions, assertion repairs, consolidations and seam removals are findings. A baseline failure is a suspected product bug (`bug` finding), never silently deleted.

Procedure → `mstar-audit` common core + `references/test-audit.md` §1–§9; `campaign` adds §9's ledger. Input tokens: `scope|subsystem` narrows the sweep; `quick` / `deep` set effort (`references/codebase-audit.md`); `campaign` selects the whole-subsystem campaign; no token means whole repository. `quick` + `campaign` are mutually exclusive — stop and ask the user to drop one. Fan-out stays read-only `scout` / `explore` under an explicit delegation grant. Findings stay in the report unless the user separately asks for issue capture.

## `amazing-pr-review`

A read-only, evidence-first review producing one tally-derived verdict (`ship it` / `needs fixes` / `blocked`, or `incomplete` with cause and unscanned scope), a display-only score band, findings and the GitHub Review URL when a PR exists. Posting is then mandatory; the review never APPROVE / REQUEST_CHANGES / merges. Advisory: no workflow/plan write.

Procedure → `mstar-audit` common core + `references/pr-review.md`: resolve the target, follow re-review when a prior report covers it, resolve quick/default/deep against that scope, then run the tier's seat plan within budget.

This session is the `code-reviewer` view and owns synthesis/posting. Read-only `scout` / `explore` fan-out requires an explicit delegation grant; on dsh, the `deep` tier's seats run the native `workflow` script `mstar-pr-seats` → `mstar-host/references/dsh-workflow-scripts.md` §3. The posted GitHub `event: COMMENT` review is its deliverable. One session reviews one PR; deferred siblings stay in the report/response. Confirmed findings stay in the report unless the user separately asks for issue capture. If the requested depth needs independent multi-seat review whose verdict must be independent of this session, stop and name `/iteration-start` or `pm`.

Report: verdict + findings + posted review URL, `tier:` with any degradation `- notes:`, and the archived report/evidence under `{REVIEW_DIR}/<date>-pr<N>/`.
