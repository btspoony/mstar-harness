# Entry inventory

The entry's own `## Entry` block is authoritative for Mode and View; this inventory is the discovery list, not a second declaration.

| Entry | Mode | View |
|-------|------|------|
| `pm` skill | `lead` | `project-manager` |
| `/iteration-start`, `/iteration-drive`, `/iteration-loop` | `lead` | `project-manager` |
| `drt` skill | routed direct | bound or request-selected View |
| `/amazing-audit` | `direct · read-only` | `code-reviewer` |
| `/amazing-test-audit` | `direct · read-only` | `code-reviewer` |
| `/amazing-pr-review` | `direct · read-only` | `code-reviewer` |
| `/amazing-wish` (standalone pack) | `direct · read-only` | `product-manager` |
| `orche` skill (standalone pack) | `direct · coordination` | `none` |
| `/amazing-e2e-check` | `direct · verification` | `ops-engineer` |
| `/codebase-comment-cleanup` | `direct · writable` | `fullstack-dev` |
| `/codebase-arch-governance` | `direct · writable` | `fullstack-dev` |
| `/codebase-skills-improve` | `direct · writable` | `prompt-engineer` |
