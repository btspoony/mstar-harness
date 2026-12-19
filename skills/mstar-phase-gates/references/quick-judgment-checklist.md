# Quick judgment checklist

## 快速判定（PM）

> 机械字段与隔离门禁已由引擎命令托管，不再靠手工清单重复核对：`mstar lint --profile mstar --type plan <file>`（Goal Contract / revision / 6 列 criteria / `Satisfies` / verification 组合；默认 `generic` profile 会以 exit 2 拒绝 `--type plan`）、`mstar roles dispatch <assignment>`（Assignment `task_category` / `delegation` / 角色字段）、`mstar worktree verify --workflow <id> --entry|--plan <id>`（branch 元数据与 L1/L2 隔离）。以下仅保留需要 PM 语义判断的 12 项：

1. `specify` 是否完成（问题陈述、范围与非目标清晰）？
2. `clarify` 是否完成（高影响歧义是否收敛）？
3. 意图门禁是否满足（真实目标 / 成功判据 / 非目标已写明）？
4. `plan` 是否完成并可引用？
5. 若 plan 涉及 UI 工作：`DESIGN.md` 是否存在且满足声明的 completeness level（`mstar-design-md`）？
6. 若分批/暂缓/临时绕行，Tracked Follow-up Gate 是否落在可追踪载体（plan、store issue、PM Task Board 或 milestone）而非仅在对话里？
7. `tasks` 是否完成并满足单轮容量判据（Effort band、闭合 Files/验证门、split point → `mstar-artifacts/references/plan-quality-bar.md` item 7）？
8. 若中途出现 plan drift，是否先回写再继续？
9. 实现说明是否体现最小耐久切片、手术式改动与可验证检查？
10. 非平凡行为/功能变更是否已先准备并评审可执行验收/回归测试，且按需声明 tamper-lock（`MSTAR_LOCKED_PATHS` / `.mstar/locked-paths.json` + `.github/CODEOWNERS`）？trivial 与 docs-only 任务标记 N/A（不强制 test-lock）。
11. 正式开发（压缩热修除外）是否能从本 plan 找到适用的原型或行为示例、决策依据，并说明每个目标判据能排除哪种错误结果（语义判断，不以字段齐全替代）？
12. 若选 `verification_cadence: sync-checkpoint`，确认 `## Verification Checkpoints` 只覆盖高风险转折边界且写明切片、首次检验 `G<N>`/Assumptions、判别性探针与反证观察、门控依赖和 In-slice/Deferred 排除（`mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints）；未选则 N/A。

**任一项为「否」或顶部引擎命令返回非 0 时，`Gate decision` 必须是 `blocked`，不得放行**。

> 迭代级活动（specs/ADR promotion / iteration-close）见 `mstar-iteration`；per-plan compound 见 `mstar-knowledge`。
