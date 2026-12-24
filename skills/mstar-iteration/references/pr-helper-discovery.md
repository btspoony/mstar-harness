# PR helper discovery（babysit / greploop）

> Optional **command-layer** helper discovery used while a PR is driven to merge-ready；the caller loads it before the first merge-ready loop pass. Search for optional **non-`mstar-*`** helper skills；first readable `SKILL.md` wins per name. Helpers never enter the `mstar-*` load order.

## Search paths（示例，按宿主扩展）

| Skill | Search paths |
|-------|--------------|
| `babysit` / `*-babysit` | `skills/babysit/SKILL.md`；`skills/*-babysit/SKILL.md`；`~/.cursor/skills-cursor/babysit/SKILL.md`；`~/.cursor/skills-cursor/*-babysit/SKILL.md`；`~/.agents/skills/babysit/SKILL.md`；`~/.agents/skills/*-babysit/SKILL.md` |
| `greploop`（optional） | `skills/greploop/SKILL.md`；`~/.cursor/skills-cursor/greploop/SKILL.md`；`~/.agents/skills/greploop/SKILL.md`；Codex plugin `skills/greploop/` — **only adopt when the repo uses Greptile / has greploop** |

## Mode selection（babysit-first）

| Priority | Condition | Read before loop | Primary done signal |
|----------|-----------|------------------|---------------------|
| 1 | `babysit` **or** any `*-babysit` found | that skill’s `SKILL.md`（prefer exact `babysit`, else first matching `*-babysit`） | Required CI **all green** + **all** review threads **resolved** |
| 2 | `greploop` found **and** repo has Greptile/greploop | `greploop` SKILL.md | Greptile score **5/5** on this PR（**additive** — does not replace priority-1 gates） |
| 3 | else neither babysit/`*-babysit` | —（command fallback = babysit 同级 CI + reviews 门禁） | Required CI **all green** + **all** review threads **resolved** |

**Both babysit/`*-babysit` and greploop apply**: run **babysit/`*-babysit` first**（CI + reviews），then optional greploop until Greptile **5/5**（串行）。Do **not** prefer greploop over babysit。

**No greploop / repo without Greptile**: skip greploop entirely — babysit/`*-babysit` or fallback only。

**All modes** share `mstar-delivery/references/pr-delivery.md`「Merge-ready checklist」. **Attached bot is mandatory**（Greptile 5/5、`mstar-inspector review` `success`）；无 bot 记 `N/A`（`Review paths and surfaces`），唯 **`reviewed-bot`** 缺 bot 属配置失效，helper 不得代判 verdict 或起本地 loop。Helper 仅管 CI/reviews：第 7/8 项（merge auth / 完成）不由 helper 判定，`mstar-pr-loop` 亦不代替「Merge authorization」。
