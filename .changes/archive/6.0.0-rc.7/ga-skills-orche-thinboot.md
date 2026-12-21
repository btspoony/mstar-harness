---
category: Changed
packages: root
---

- **`orche` cross-session carriers:** reduced the documented carrier set to 6 pure terminal/runtime carriers and removed `dsh` from the cross-session carrier list and routing evaluation assertions.
- **Skills alignment for `mstar verify` and RC7 QC:** aligned skill guidance and routing evaluations with the standalone 4-input async sidecar packet, the `prototype-drift` verdict for pre-implementation prototype issues, and RC7 QC soft-landing behavior.
- **Reference docs and glossary fixes:** updated `docs/migration-6.0.md` (twelve withheld maintenance commands on default MCP runtime profile; RC7 4-input `mstar verify` sidecar and `prototype-drift` blind review), `docs/product-review-rubric.md` (retired fixed-cohort adoption mandate; optional uncalibrated advisory rubric), `docs/commands.md` (`/amazing-wish` omits the reusable Wish Prompt unless requested), `docs/runtime-reference.md` (12 subagent role shells plus `project-manager` = 13 role identities; structured bullets for passive workflow, Red/Yellow gates, and `mstar verify`), and `CONCEPTS.md` (`packages/engine/src/kernel/document-schema.ts` and `mstar store init|upgrade` replacing removed file-era verbs).

<!-- CN -->
- **`orche` 跨会话载体精简：** 将文档化的载体集合收敛为 6 个纯终端/运行时载体，并从跨会话载体列表与路由评估断言中移除 `dsh`。
- **`mstar verify` 与 RC7 QC skills 对齐：** 将相关 skill 指引与路由评估对齐至独立的 4 输入 async sidecar packet、用于实现前原型基线问题的 `prototype-drift` 判定及 RC7 QC 软着陆行为。
- **参考文档与术语表修正：** 更新 `docs/migration-6.0.md`（MCP 默认 runtime profile 隐藏 12 条维护命令；RC7 4 输入 `mstar verify` sidecar 与 `prototype-drift` 盲审）、`docs/product-review-rubric.md`（退役 fixed-cohort adoption 强制要求，明确为可选未校准参考量表）、`docs/commands.md`（`/amazing-wish` 默认省略可复用 Wish Prompt，仅在请求时输出）、`docs/runtime-reference.md`（12 个 subagent 角色壳 + `project-manager` = 13 个角色身份；将 passive workflow、红黄门禁与 `mstar verify` 长段拆分为结构化条目）以及 `CONCEPTS.md`（修复为 `packages/engine/src/kernel/document-schema.ts` 并以 `mstar store init|upgrade` 替换已移除的文件时代命令）。
