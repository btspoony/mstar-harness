# `amazing-test-audit` command entry

The method remains in `mstar-audit/references/test-audit.md`.

A read-only audit of the existing test surface, reported under `{REVIEW_DIR}`. No test/source edits, workflow/plan write or commits; deletions, assertion repairs, consolidations and seam removals are findings. A baseline failure is a suspected product bug (`bug` finding), never silently deleted.

Procedure → `mstar-audit` common core + `references/test-audit.md` §1–§9; `campaign` adds §9's ledger. Input tokens: `scope|subsystem` narrows the sweep; `quick` / `deep` set effort (`references/codebase-audit.md`); `campaign` selects the whole-subsystem campaign; no token means whole repository. `quick` + `campaign` are mutually exclusive — stop and ask the user to drop one. Fan-out stays read-only `scout` / `explore` under an explicit delegation grant. Findings stay in the report unless the user separately asks for issue capture.
