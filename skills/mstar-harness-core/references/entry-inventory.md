# Entry inventory

The entry's own `## Entry` block is authoritative for Mode and View; this inventory is the discovery list and the one registry of loading closures. `Closure` is `layer0` (non-pack Layer 0 entry), `pack` (a bounded direct task pack declares its own `Closure:` line), or `tracked exception` (a dynamic closure whose owning skill's `SKILL.md` names its source; the row carries no source). A direct row carrying any other value is `taskpack.inventory.untracked`.

| Entry | Mode | View | Closure |
|-------|------|------|---------|
| `pm` skill | `lead` | `none` | `layer0` |
| `pm-iteration` skill | `lead` | `none` | `layer0` |
| `mgr` skill | `middle-lead` | `none` | `layer0` |
| `drt` skill | routed direct | bound or request-selected View | `tracked exception` |
| `/amazing-audit` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-test-audit` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-pr-review` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-help` | `direct · read-only` | `none` | `pack` |
| `/amazing-impact-check` | `direct · read-only` | `none` | `pack` |
| `/amazing-perf-check` | `direct · read-only` | `none` | `pack` |
| `/amazing-wish` (standalone pack) | `direct · read-only` | `none` | `pack` |
| `orche` skill | `orchestration` | `none` | `layer0` |
| `/amazing-e2e-check` | `direct · verification` | `ops-engineer` | `pack` |
| `/codebase-comment-cleanup` | `direct · writable` | `fullstack-dev` | `pack` |
| `/codebase-arch-governance` | `direct · writable` | `fullstack-dev` | `pack` |
| `/codebase-test-rebalance` | `direct · writable` | `fullstack-dev` | `pack` |
| `/codebase-skills-improve` | `direct · writable` | `prompt-engineer` | `pack` |
`grill-me`, `bro`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, and `why` are auxiliary skills, not runtime entries (no Mode/View/Closure; on-demand assets only). `orche-with-wish` is retired; `wish`/`handoff` live in `orche/references/wish-handoff.md`. Layer 0 entries `orche`, `mgr`, `pm`, `pm-iteration` are non-pack thin entries; `drt` is the one tracked exception.
