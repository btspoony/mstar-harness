---
category: Added
packages: root
---

- Added the **agent text carrier ladder** to `mstar-skill-authoring`: every requirement climbs to its strongest carrier (executable constraint, validated canonical link, judgment prose), and prose is deleted only with a mutation probe, a HEAD-validated link, or a no-op probe for obligation-free text.
- Added `references/agent-text-ablation.md` and wired it from the parent skill; recorded the decision and its costs in an ADR, and kept paired efficacy at `insufficient evidence` until the evaluation harness materializes real arms.
- Added **`/codebase-skills-improve [path|subsystem] [dry-run]`**: a thin `direct · writable` entry under `prompt-engineer` that audits agent-facing text, publishes its AC list before editing and closes on an `AC | Evidence | Result` table, pointing at the method instead of copying it.

<!-- CN -->
- 在 `mstar-skill-authoring` 新增**agent 文本载体阶梯**：每条要求都上升到其最强载体（可执行约束、已验证的 canonical 链接、判断散文），且只有通过变异探针、HEAD 已验证链接或针对无独立义务文本的 no-op 探针才允许删除散文。
- 新增 `references/agent-text-ablation.md` 并由父 skill 引用；将决策与代价记入 ADR，并在评测 harness 真正物化对照臂之前，把 paired 效果结论保持为 `insufficient evidence`。
- 新增 **`/codebase-skills-improve [path|subsystem] [dry-run]`**：`prompt-engineer` 下的薄 `direct · writable` 入口，审计 agent 可见文本，编辑前公布验收标准、以 `AC | Evidence | Result` 表收口，并指向方法论而非复制它。
