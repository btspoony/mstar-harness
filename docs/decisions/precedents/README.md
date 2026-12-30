# Boundary Precedents

One file per settled Owner override or boundary ruling. Keep it incremental: one decision per file.

## File naming

`YYYY-MM-DD-<slug>.md` (for example `YYYY-MM-DD-merge-policy.md`).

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
- `sync_commit` / `covered_paths`: optional; when `sync_commit` is present, `mstar lint --type decisions` checks covered-path drift.

Keep each precedent concise: ruling, context, counter-example, and links to the tracked record it derives from. Never write a local harness path or process-only artifact reference into a precedent.
