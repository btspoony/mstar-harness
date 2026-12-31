---
category: Changed
packages: root
---

- Refreshed root docs, command/runtime references, migration guide, package READMEs, and specs to current 7.x ground truth: file-native `mstar run` ledgers, default `full` skill tier with the 15-skill `core` opt-in (`MSTAR_SKILL_LEVEL=core` on `omp` and `opencode-v2`), 0-MCP default with six runtime folded tools (`run.status` included) and CLI-only `store.*`/`view.decide`/`skill-draft.*`, 12 direct commands, collaboration schema `v14` upgrade (`mstar store upgrade --operator <name>` and remote rebind), Steering Memo hard gates and shared host write-gate tamper-lock checks.
- Documented Decision OS v2 (`{DECISIONS_DIR}`, `mstar harness init --decisions`, `mstar lint --type decisions`, `mstar audit health`, `mstar audit decision-eval`), the `design-system` project skill and `mstar design-md init-skill`, `mstar harness sync-agents`, extended `skill-draft` structured inputs and promotion destinations, `audit drift` decision/knowledge flags, and `decisions`/`repo-skills`/`design-md` corpus lints (including `sync-commit-stale` advisory vs missing/invalid `sync_commit` failures) across commands, runtime reference, migration guide, and the reusable CI lint workflow docs.
- Updated review and vocabulary docs: four-corpus model (`docs/decisions/` added), Coordinator terminology tied to file-native runs, blind review aligned with host-default model inheritance and four-input sidecar packets, and removed stale React component references from `DESIGN.md`.
- Archived 6 superseded ADRs with `Superseded-by:`/`Supersedes:` pairing and annotated partially superseded ADRs, and added 4 ADRs covering active knowledge recall / `repo-skills` / `sync-agents`, the extended `DESIGN.md` / `design-system` skill contract, drift-to-skill promotion, and `STRATEGY.md` retirement / `decision-eval` calibration.
- Cleaned obsolete and drifted knowledge entries in `docs/knowledge/`, refreshed reusable entries, adopted `sync_commit`/`affected_paths` pins and v7.x pattern entries, and rebuilt `docs/knowledge/README.md` to index all surviving active entries.

<!-- CN -->
- 将根文档、命令与运行时参考、迁移指南、包 README 及 specs 刷新至当前 7.x 事实：文件原生 `mstar run` 账本、默认 `full` 技能层级与 15 技能 `core` opt-in（`omp` 与 `opencode-v2` 均支持 `MSTAR_SKILL_LEVEL=core`）、默认 0 个 MCP tools 与六个 runtime 折叠工具（含 `run.status`）、仅 CLI 的 `store.*`/`view.decide`/`skill-draft.*`、12 个直达命令、协作库 `v14` 架构升级（`mstar store upgrade --operator <name>` 与远端重绑定），以及 Steering Memo 硬门禁与共享宿主写入门禁防篡改检查。
- 在命令文档、运行时参考、迁移指南与可复用 CI lint workflow 文档中补充 Decision OS v2（`{DECISIONS_DIR}`、`mstar harness init --decisions`、`mstar lint --type decisions`、`mstar audit health`、`mstar audit decision-eval`）、`design-system` 项目技能与 `mstar design-md init-skill`、`mstar harness sync-agents`、`skill-draft` 结构化输入与晋升目标、`audit drift` 新参数，以及 `decisions`/`repo-skills`/`design-md` 语料 lint（含 `sync-commit-stale` 提示化而缺失/无效 `sync_commit` 仍为硬失败）。
- 更新评审与术语文档：四语料模型（加入 `docs/decisions/`）、Coordinator 术语对应文件原生运行、盲审与宿主默认模型继承及四输入 sidecar 包对齐，并移除 `DESIGN.md` 中已删除的 React 组件引用。
- 归档 6 个已被取代的 ADR 并配齐 `Superseded-by:`/`Supersedes:` 关联、标注部分被取代的 ADR，新增 4 个 ADR 分别记录主动知识召回与 `repo-skills`/`sync-agents`、扩展 `DESIGN.md` 与 `design-system` 技能契约、漂移转技能晋升闭环，以及 `STRATEGY.md` 退役与 `decision-eval` 校准。
- 清理 `docs/knowledge/` 中过时与偏移条目，刷新可复用条目并采用 `sync_commit`/`affected_paths` 固定与 v7.x 模式条目，重建 `docs/knowledge/README.md` 索引全部现存有效条目。
