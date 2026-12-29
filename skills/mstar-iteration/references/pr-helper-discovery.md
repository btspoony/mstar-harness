# PR helper discovery（babysit / greploop）

Optional command-layer helpers for driving a PR to merge-ready; the caller loads this before the first loop pass. Search only non-`mstar-*` helpers; first readable `SKILL.md` wins per name. Helpers never join the `mstar-*` load order.

## Search paths

| Skill | Search paths |
|-------|--------------|
| `babysit` / `*-babysit` | `skills/babysit/SKILL.md`; `skills/*-babysit/SKILL.md`; `~/.cursor/skills-cursor/{,*-,}babysit/SKILL.md`; `~/.agents/skills/{,*-,}babysit/SKILL.md` |
| `greploop`（optional） | `skills/greploop/SKILL.md`; `~/.cursor/skills-cursor/greploop/SKILL.md`; `~/.agents/skills/greploop/SKILL.md`; Codex plugin `skills/greploop/` — only when the repo uses Greptile/greploop |

## Mode selection（babysit-first）

| Priority | Condition | Read | Done signal |
|----------|-----------|------|-------------|
| 1 | `babysit` or `*-babysit` found | exact `babysit`, else first match | required CI all green + all review threads resolved |
| 2 | `greploop` found and repo uses Greptile | `greploop` SKILL.md | Greptile 5/5, additive to priority 1 |
| 3 | neither | — | manual CI + reviews gate |

Run babysit first, then optional greploop (serial). Without Greptile, skip greploop. All modes share `mstar-delivery/references/pr-delivery.md`「Merge-ready checklist」. Attached bot evidence remains mandatory; `reviewed-bot` without a bot is configuration failure. Helpers observe CI/reviews only: they do not decide merge authorization, waive threads or declare iteration completion.
