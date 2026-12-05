---
category: Changed
packages: root
---

- **Reduced Morning Star startup loading** by moving operational contracts into action-scoped canonical references. PM, direct, host-runtime and leaf audit/plan detail now loads at its owning action; lifecycle, Done, merge and host-hook semantics are unchanged.
- **Formalized `mstar-conventions` path rules** around `mstar path resolve` and engine resolvers; detailed `.mstarc`, corpus candidate chains and engine-absent fallback now live in `references/path-resolution.md`.
- **Collapsed repeated `Load order` boilerplate** to core-first plus action-specific prerequisites; the two-mode Boot chain remains singular.
- **Slimmed all 10 commands to ≤10 body lines** by moving nine commands' args, execution notes and report shapes into dedicated `references/command-entries/<command>.md` files; `amazing-e2e-check` keeps its single-command `SKILL.md` section. Every pointer includes a skill name and installed-tree fallback for text-only hosts.

<!-- CN -->
- **降低 Morning Star 启动加载量**：将操作契约下沉为按动作加载的 canonical reference。PM、direct、宿主运行时以及 leaf 审计/计划细节均在对应动作发生时加载；生命周期、Done、merge 与 host-hook 语义不变。
- **形式化 `mstar-conventions` 路径规则**：以 `mstar path resolve` 与 engine resolver 为 executable owner；`.mstarc`、corpus 候选链与 engine-absent fallback 的细节迁入 `references/path-resolution.md`。
- **收敛重复 `Load order`**：只保留 core-first 与动作专属前置；两模式 Boot chain 仍只有一份权威。
- **10 个 command 均收敛到 ≤10 行正文**：9 个 command 的 args、执行说明与报告格式迁入独立的 `references/command-entries/<command>.md`；`amazing-e2e-check` 保留单 command 的 `SKILL.md` 小节。每个指针带 skill 名与安装目录 fallback，兼容纯文本 host。
