---
category: Changed
packages: root, engine, commands, cli
---

- `mstar lint` now runs under an explicit rule profile: `--profile <generic|mstar>`, defaulting to `generic`. `generic` reports only the rules that hold for any repository — code comments and markers, Markdown links and anchors, frontmatter presence, an ADR/spec document's fence closure, a dead specs index link, and a knowledge document's missing frontmatter. `mstar` adds the methodology rules: ADR bucket/class/filename shape and the per-bucket `Status`/`Archived:`/section contract, the spec skeleton and tree layout, the plan quality bar, `STRATEGY.md` sections, the report triple, the finding/acceptance/iteration schemas, provenance citations, and the skill name/description contract. `skill lint` and `design-md validate` are unchanged and take no profile.
- An explicit mstar-only `--type` (`plan`, `strategy`, `report`, `finding`, `acceptance`, `iteration`, `provenance`) under `generic` is a usage refusal (exit 2) naming `--profile mstar`, and a directory walk under `generic` reports no row for a file inferred as one of those types; a caller-supplied single file keeps its row. A refusal's rerun recovery now preserves both `--type` and `--profile`.
- The default reaches every published surface: the CLI help's `Safe defaults` line, `details.defaults` on usage and refusal envelopes (parse-level refusals included), and the MCP `inputSchema` property default. Adopters whose automation relied on the old implicit behaviour should pass `--profile mstar`.

<!-- CN -->
- `mstar lint` 现在按显式规则档位运行：`--profile <generic|mstar>`，默认 `generic`。`generic` 只报适用于任意仓库的规则 —— 代码注释与标记、Markdown 链接与锚点、frontmatter 是否存在、ADR/spec 文档的围栏闭合、specs 索引死链、knowledge 文档缺失 frontmatter。`mstar` 追加方法论规则：ADR 桶/类/文件名形状与各桶的 `Status`/`Archived:`/小节契约、spec 骨架与树布局、plan 质量条、`STRATEGY.md` 小节、report 三元组、finding/acceptance/iteration 文档 schema、provenance 引用，以及 skill name/description 契约。`skill lint` 与 `design-md validate` 不变，没有档位。
- 在 `generic` 下显式指定仅 mstar 的 `--type`（`plan`、`strategy`、`report`、`finding`、`acceptance`、`iteration`、`provenance`）是用法拒绝（exit 2），并指向 `--profile mstar`；`generic` 下的目录遍历不再为推断为这些类型的文件产出结果行，而调用方点名的单个文件仍保留其行。拒绝信封的重跑 recovery 现在同时保留 `--type` 与 `--profile`。
- 默认值出现在所有发布面上：CLI help 的 `Safe defaults` 行、usage/refusal 信封的 `details.defaults`（含解析层拒绝），以及 MCP `inputSchema` 的 property 默认值。原先依赖隐式行为的自动化应显式传 `--profile mstar`。
