# `amazing-pr-review` command entry

The method remains in `mstar-audit/references/pr-review.md`.

A read-only, evidence-first review producing one tally-derived verdict (`ship it` / `needs fixes` / `blocked`, or `incomplete` with cause and unscanned scope), a display-only score band, findings and the GitHub Review URL when a PR exists. Posting is then mandatory; the review never APPROVE / REQUEST_CHANGES / merges. Advisory: no workflow/plan write.

Procedure → `mstar-audit` common core + `references/pr-review.md`: resolve the target, follow re-review when a prior report covers it, resolve quick/default/deep against that scope, then run the tier's seat plan within budget.

This session is the `code-reviewer` view and owns synthesis/posting. Read-only `scout` / `explore` fan-out requires an explicit delegation grant; on dsh, the `deep` tier's seats run the native `workflow` script `mstar-pr-seats` (`mstar-host/references/host-quirks.md` § `dsh`, `packages/dsh/workflows/`). The posted GitHub `event: COMMENT` review is its deliverable. One session reviews one PR; deferred siblings stay in the report/response. Confirmed findings stay in the report unless the user separately asks for issue capture. If the requested depth needs independent multi-seat review whose verdict must be independent of this session, stop and name `/iteration-start` or `pm`.

Report: verdict + findings + posted review URL, `tier:` with any degradation `- notes:`, and the archived report/evidence under `{REVIEW_DIR}/<date>-pr<N>/`.
