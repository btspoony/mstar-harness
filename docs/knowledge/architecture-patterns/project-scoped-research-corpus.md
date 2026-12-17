---
module: engine
date: 2026-08-20
last_updated: 2026-12-17
problem_type: architecture_pattern
category: architecture-patterns
severity: medium
plan_id: <plan-id>
tags:
  - local-notes
  - research
  - handoff
  - NOTES_DIR
applies_when:
  - storing theme-scoped surveys or epic notes
  - choosing a home for third-party research or local handoff notes
  - deciding whether research belongs in dated notes or a tracked corpus
---

# Local research lives under `{NOTES_DIR}/YYYY-MM-DD/`

## Context

The repository is the collaboration scope, so research no longer belongs to a project id. The
retired `{PROJECT_DIR}/<id>/references/` tree and its `listProjectReferenceFiles` helper have no live
reader or writer. Local dated notes are a separate, Git-ignored process artifact.

## Guidance

- Canonical path: `{NOTES_DIR}/YYYY-MM-DD/<slug>.md`. The default root is `{HARNESS_DIR}/notes/`;
  `.mstarc` `notes_dir` declares another root, resolved relative to the config file.
- Notes are create-only files with no database table, frontmatter schema or engine gate. Writers
  create dated directories as needed. The engine does not read, list or validate notes.
- `mstar harness init` creates the resolved notes directory. `mstar harness paths --check` verifies
  that it is Git-ignored and names the `.gitignore`/`notes_dir` recovery when it is not.
- Do not create a second harness-root research dump or a project references tree. Move surviving
  file-era research into dated notes manually; migration does not rewrite it.
- Keep notes distinct from tracked knowledge, current-state specs, ADRs and iteration drafts.
  Research that must cross clones is promoted into a tracked corpus or captured as a collaboration
  issue, not left only in local notes.

## What Didn't Work

Putting research in `{KNOWLEDGE_DIR}` or `{SPECS_DIR}` mixes operator surveys with reusable knowledge
or locked current state. A project-scoped references tree silently creates a second ownership tier
that the repository-scoped collaboration model no longer has.

## Why This Matters

An agent searching the retired project tree writes to a path no surface reads. Dated notes make the
local, non-authoritative nature of the material explicit and keep Git as the only tracked-document
authority.

## When to Apply

Any new survey, epic note, third-party dump or local handoff. Use a tracked corpus instead when the
content must be shared or governed.
