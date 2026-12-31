# Boundary Precedents

One file per settled Owner override or boundary ruling. Keep it incremental: one decision per file.

## File naming

`YYYY-MM-DD-<slug>.md` (for example `2026-12-30-merge-policy.md`).

## Required frontmatter

```yaml
---
status: active
principles:
  - P1
subsystems:
  - engine
reconsider_trigger: "<observable condition that reopens this ruling>"
source_type: owner-decision
superseded_by: "<replacement precedent file or reference; required when status: superseded>"
sync_commit: "<optional pinned commit>"
covered_paths:
  - "<optional path glob>"
---
```

- `status`: `active | superseded | archived`
- `principles`: non-empty string array of `P#` ids.
- `subsystems`: string array matching `goals.md` subsystem rows (may be empty).
- `reconsider_trigger`: non-empty condition that reopens the ruling.
- `source_type`: `owner-decision | override | adr | pr-disagreement`
- `superseded_by`: required non-empty replacement file or reference when `status: superseded` (accepted aliases: `superseded-by`, `supersededBy`, `replaced_by`, `replacedBy`, `replacement`); `mstar lint --type decisions` reports `decisions.precedent-superseded-without-replacement` without it.
- `sync_commit` / `covered_paths`: optional; when `sync_commit` is present, `mstar lint --type decisions` checks covered-path drift and reports stale `sync_commit` as advisory.

Keep each precedent concise: ruling, context, counter-example, and links to the receipt or ADR. Never write a local harness path or process-only artifact reference into a precedent.
