---
category: Changed
packages: root
---

- **Wish Report default:** `wish` now returns a decision-ready Wish Report (evidence, constraints, problem-existence challenge, three approaches, metric/falsifier package, Candidate Track Split preview and open decisions) and keeps the monolithic reusable Wish Prompt optional via the existing closure token.
- **Hub-and-spoke handoff:** `handoff` writes a single `<slug>-lead-design.md` for one track or a dated `<slug>/` folder with `00-overview.md` plus self-contained `track-<id>-<slug>.md` briefs, and ships a shell-safe Launch Prompt Template carrying the host-resolved skill load, delegation boundary, absolute pointers and guardrails.
- **Verified `omp` entry docs:** `mstar-host/references/host-quirks.md` documents `/skill:pm` / `/skill:pm-iteration`, positional auto-expansion and the `skill://pm` prose fallback with source-versus-live-probe provenance.
- **Matched `pm`/`mgr` triggers:** both skill descriptions are explicit `Use when...` contracts covering `orche` `wish`/`handoff` launches and delegation-only middle-layer behavior.

<!-- CN -->
- **Wish Report 默认输出：** `wish` 默认返回决策就绪的 Wish Report（证据、约束、问题存在性挑战、三种方案、指标/证伪包、候选轨道切分预览与待决事项），单体重用型 Wish Prompt 仅通过既有 closure token 按需生成。
- **中心辐射式 handoff：** `handoff` 对单轨道输出 `<slug>-lead-design.md`，多轨道输出日期目录 `<slug>/` 下的 `00-overview.md` 与自包含 `track-<id>-<slug>.md`，并提供 shell 安全的 Launch Prompt Template，内含宿主解析的技能加载方式、委派边界、绝对路径指针与护栏。
- **已核实的 `omp` 入口文档：** `mstar-host/references/host-quirks.md` 记录 `/skill:pm` / `/skill:pm-iteration`、位置参数自动展开及纯文本 `skill://pm` 回退，并区分源码/二进制证据与未执行的真实模型回合。
- **对齐的 `pm`/`mgr` 触发描述：** 两个技能的描述改为明确的 `Use when...` 触发契约，覆盖 `orche` 的 `wish`/`handoff` 启动与仅委派的中层行为。
