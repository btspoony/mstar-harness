# Entry inventory

The entry's own `## Entry` block is authoritative for Mode and View; this inventory is the discovery list and the one registry of loading closures. `Closure` is `lead` (non-pack lead entry), `pack` (a bounded direct task pack declares its own `Closure:` line), or `tracked exception` (a dynamic closure whose owning skill's `SKILL.md` names its source; the row carries no source). A direct row carrying any other value is `taskpack.inventory.untracked`.

| Entry | Mode | View | Closure |
|-------|------|------|---------|
| `pm` skill | `lead` | `project-manager` | `lead` |
| `pm-iteration` skill | `lead` | `project-manager` | `lead` |
| `mgr` skill | `middle-lead` | `none` | `lead` |
| `drt` skill | routed direct | bound or request-selected View | `tracked exception` |
| `/amazing-audit` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-test-audit` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-pr-review` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-wish` (standalone pack) | `direct · read-only` | `none` | `pack` |
| `orche` skill (standalone pack) | `direct · coordination` | `none` | `pack` |
| `/amazing-e2e-check` | `direct · verification` | `ops-engineer` | `pack` |
| `/codebase-comment-cleanup` | `direct · writable` | `fullstack-dev` | `pack` |
| `/codebase-arch-governance` | `direct · writable` | `fullstack-dev` | `pack` |
| `/codebase-skills-improve` | `direct · writable` | `prompt-engineer` | `pack` |
`grill-me` is a bundled auxiliary skill, not a runtime entry: it declares no Mode/View/Closure and loads only on demand as a named asset of an owning entry. `orche-with-wish` is retired with no alias; its `wish` and `handoff` stages live in `orche/references/wish-handoff.md`.
