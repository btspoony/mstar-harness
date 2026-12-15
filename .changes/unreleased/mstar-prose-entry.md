---
category: Changed
packages: root,engine,commands
---

- Added the explicit **`prose` direct request kind**: `mstar roles direct --request-kind prose` binds `writing-specialist` with the `prose` capability fact.
- Added **`mstar-prose`** as an opt-in task capability for `code-reviewer` on the `prose` fact; audit and review rounds keep it unloaded unless they request prose.
- Documented the prose entry in the role hub and audit references, and trimmed `mstar-prose`'s duplicated seat lists, workflow/evidence overlap and merged review/ADR rules.

<!-- CN -->
- 新增显式的 **`prose` direct request kind**：`mstar roles direct --request-kind prose` 以 `prose` 能力事实绑定 `writing-specialist`。
- 为 `code-reviewer` 新增 **`mstar-prose`** 的按需任务能力，仅在 `prose` 事实上加载；审计与评审轮次未请求 prose 时不会加载。
- 在角色 hub 与 audit 参考中记录 prose 入口；精简 `mstar-prose` 重复的席位列表、workflow/evidence 重叠，并合并 review/ADR 规则条目。
