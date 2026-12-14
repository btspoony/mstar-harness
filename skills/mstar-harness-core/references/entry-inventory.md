# Entry inventory

The entry's own `## Entry` block is authoritative for Mode and View; this inventory is the discovery list and the one registry of loading closures. `Closure` is `lead`, `pack` (a bounded direct task pack declares its own `Closure:` line), `tracked exception` (a dynamic closure with its declared source), or `drt` (a transient value for the command rows Task 3 migrates — no `drt` value survives that task).

| Entry | Mode | View | Closure |
|-------|------|------|---------|
| `pm` skill | `lead` | `project-manager` | `lead` |
| `/iteration-start`, `/iteration-drive`, `/iteration-loop` | `lead` | `project-manager` | `lead` |
| `drt` skill | routed direct | bound or request-selected View | `tracked exception` |
| `/amazing-audit` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-test-audit` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-pr-review` | `direct · read-only` | `code-reviewer` | `pack` |
| `/amazing-wish` (standalone pack) | `direct · read-only` | `none` | `pack` |
| `orche` skill (standalone pack) | `direct · coordination` | `none` | `pack` |
| `/amazing-e2e-check` | `direct · verification` | `ops-engineer` | `pack` |
| `/codebase-comment-cleanup` | `direct · writable` | `fullstack-dev` | `drt` |
| `/codebase-arch-governance` | `direct · writable` | `fullstack-dev` | `drt` |
| `/codebase-skills-improve` | `direct · writable` | `prompt-engineer` | `drt` |
