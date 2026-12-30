# Phase 1: start（启动迭代）
> Loaded by `mstar-iteration` on **start**. Read `mstar-harness-core` first；gates → `mstar-phase-gates`；dispatch → `mstar-dispatch-gates`。Phase 1 在 §1.6 PM lock 后完成。
## Load Order
Read `mstar-collaboration`。继承已确认 `orche` Anchor Bundle（`goal_contract_revision`、`prototype_revision`、`prototype_confirmation: owner-confirmed`）时按引用复用；否则运行 `mstar-prepare` 的 Goal/Prototype/Falsifiers 流程。每个 plan 仍须满足自己的 Prepare gate。
## 1.1 收集上下文
1. 历史：上一迭代 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md` 的 `## Roadmap Position`；决策规则：`{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}` 与 `precedents/`（经 `project-decision` 路由，若存在）与 `{KNOWLEDGE_DIR}` active 候选。缺失记 absence。
2. Milestones：`mstar milestone list`；open issues：`mstar issue tech-debt` + `mstar issue list --disposition open`（分页须翻完）。
3. ADR：`mstar harness paths` 解析 `{ADR_DIR}`，读 `proposed/*/*.md` 的 Problem / Proposal / Acceptance criteria。
4. Planboard：`mstar planboard show` 取漂移报告，再读 `{HARNESS_DIR}/planboard.md`；删除 stale/missing 行，overdue 先捕获为 issue 或删除。
## 1.2 定义迭代范围与 direction lock
锁定 iteration id、scope、plans、里程碑、验收、非目标、`iteration_base_branch`、`target_branch`、`pr_merge_policy`。已决项进 `## Decisions`（decision + rationale + source），未决项进 `## Open Questions`（owner + Blocking?；无则 `None`）。模板 → `references/iteration-compass-template.md`。
- 默认 `interactive`：与用户收敛，不静默采用 `main`/`master`。
- 仅显式书面 opt-in 可用 `autonomous`：按 `references/autonomous-direction-lock.md` 排序并记录 rationale；不把自主决定伪称用户批准。
- `pr_merge_policy`：`reviewed-auto` / `reviewed-bot` / `owner-gated`；interactive 与用户确认，autonomous 按证据推荐。授权谓词 → `mstar-delivery/references/pr-delivery.md`。
- 业务 plan scale budget 仅 autonomous 适用：`S`=1 / `M`=2–3 / `L`=3–4 / `XL`>4；过程工作不计入。
### 1.2.5 Prototype checkpoint — before formal authoring
- Visual UI / 多屏 UX：在 `<iteration-id>/prototypes/` 保留原型与 revision；interactive 确认当前 revision，autonomous 保留格式、选择、假设与 disposition。非 UI/backend/refactor/doc 不造仪式原型，记 `N/A`。
- **Owner preview**：CLI 可达、Owner 面向 session 时，展示前主动后台启动 `mstar-harness view serve --target <iteration-id>`（仅当当前 session 可达且 target/配置含所请求 bundle 与所需设置（target、bind、lang、read-only、`--trust-proxy` 白名单）时复用，否则另启；Tailscale `100.64.0.0/10`/远程用 `--bind tailscale`，否则 `127.0.0.1`；`--lang <zh|en>` 匹配 Owner 语言；tokenized workbench URL 为主、原始路径其次；Owner 确认/关闭后停止监听）；CLI/端口绑定受限时回退 raw/Plan-mode 链接。
- 验收基线写 `prototype_revision` / `prototype_confirmation`；nonvisual/behavioral 可为 `N/A`。实质设计变更重确认；方向变更重开 §1.2。
## 1.3 Author the iteration package + compass
在 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md` 写 compass；原型、guides、specs、可选 README 的边界 → `references/iteration-artifact-boundaries.md`。用既有 `metadata.iteration_refs` 关联 prototype 与受影响 plan。草稿须含方向、prototype、decisions、owned open questions、non-goals、验收种子、branch policy 与选人理由。
唯一 specialist 标记为 `<!-- TODO(owner: <role-id>): <missing decision> -->`，owner 限 `architect` / `writing-specialist` / `PM`。lock 前清除或显式转 PM；任一 `Blocking? Yes` 未决即 `Gate decision: blocked`。
## 1.4 Run identity and registration
唯一登记入口是 `mstar run init`；产物为 `{RUNS_DIR}/<run-id>/{ledger.json,ledger.md,merge.lock}`。compass/plans 不维护第二份执行登记。
```bash
mstar run init --id <id> --base <iteration_base_branch> --target <target_branch> [--plan <plan-id>]
mstar run status --run <id>
```
- `--base` / `--target` 必须与 compass 一致；plan 文档放 `{PLAN_DIR}/<plan-id>.md`。同 id 已存在时先读 status；修订用 `mstar run track`，不手改 ledger。注册不授权实现。
- 每次取得 track checkout 后记录：`mstar run track --run <id> --track <track-id> --worktree <abs> --branch <branch> [--head <sha>] [--pr <n>]`。
## 1.5 Product boundaries
Phase 1 specs 落 `<iteration-id>/specs/`；全局 `{SPECS_DIR}/` 与 `{ADR_DIR}/` 在 Phase 3 提升。`{KNOWLEDGE_DIR}/` 由 `mstar-knowledge` 在每个 plan `Done` 后写入；Phase 1 不新增 knowledge。细则 → `references/iteration-artifact-boundaries.md`。
## 1.6 Review & Edit chain（delivery worktree 前强制）
派发顺序（`mstar-dispatch-gates`）：
1. §1.2.5 checkpoint 与 plan Prepare gates 已通过。
2. 记录 `architect` include/omit 理由；复杂跨模块/API/状态变更或仍有技术缺口时选中。PM 直接负责产品编辑。
3. 若选中，按 `architect` → `writing-specialist`（可选、最后）串行编辑共享文档；不并行、不伪造 skip receipt。
4. writing-specialist 执行 `references/iteration-corpus-hygiene.md`；未选中时 PM 核查同一清单。
5. 清除全部 specialist markers；阻塞问题不得靠省略角色隐藏。PM 设 compass `status: locked`。
派发输入包含草稿/compass、prototype 基线、前期结论、decisions、owned open questions、non-goals 与 markers。被调用角色只清自己的 markers，或在 Completion Report 附理由转 PM。
**Phase 1 completion checklist**
- [ ] direction lock、base/target、`pr_merge_policy` 已写 compass 与 run ledger
- [ ] prototype 已保留并确认（或 autonomous disposition / nonvisual `N/A`）
- [ ] run 已注册；各 plan Prepare gate 通过
- [ ] architect/writing-specialist 选/省理由已记；无遗留 markers/阻塞问题
- [ ] compass `status: locked`；无新增 `{KNOWLEDGE_DIR}/`
- [ ] 各 plan 声明 verification surface/cadence（→ `mstar-phase-gates/references/verification.md`）
随后进入 `references/phase-2-worktree-lease.md` §2.3 建立并记录 detached delivery checkout。
