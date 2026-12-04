---
category: Breaking
packages: root, engine, commands, cli, dsh, omp
---

- **The document catalog is gone**: `mstar catalog` is an unknown command, and `catalog_entities`, `catalog_links`, `catalog_operations`, `catalog_execution_bindings`, `store_meta.catalog_revision`, catalog pins and catalog relations no longer exist in a fresh execution or collaboration store. No compatibility alias, fallback or legacy reader remains.
- **Documents are discovered from Git**: `listDocuments` / `getDocument` read the resolved knowledge, specs, ADR, plan and iteration roots and derive path, title, document kind and content hash from the working tree, so adding, editing, moving or deleting a document changes discovery with no registration step. README tables are navigation, never a registry.
- **Plan inputs freeze Git facts**: a prepared plan or registration stores a `GitInputPin` (commit, repository-relative path and blob SHA-256) in `execution_inputs.input_pin_json`; catalog revision, binding and relation hashes are removed, and verification reports `changed` or `commit-unavailable` rather than silently accepting drift.
- **Execution state is disposable**: a fresh execution store starts at the single version-1 base schema. Older execution stores are refused as unsupported and are not upgraded; the catalog relocation, shared catalog archive, deferred catalog delta and catalog journal recovery paths are deleted. Issues, milestones and projects remain in the collaboration authority.
- **Consumers read authority directly**: dashboard, dsh, UI, hooks, remote snapshots and command recovery text no longer carry catalog DTOs, badges, revision counters or registration rules; `catalogRevision` leaves read envelopes and remote observations.

<!-- CN -->
- **文档 catalog 已删除**：`mstar catalog` 成为未知命令，`catalog_entities`、`catalog_links`、`catalog_operations`、`catalog_execution_bindings`、`store_meta.catalog_revision`、catalog pin 与 catalog 关系不再出现在新的执行或协作存储中。不保留任何兼容别名、回退或旧数据读取路径。
- **文档直接从 Git 发现**：`listDocuments` / `getDocument` 扫描解析后的 knowledge、specs、adr、plan 与 iteration 根目录，从工作区文件推导路径、标题、文档类型与内容哈希；新增、修改、移动或删除文档无需登记即可反映到发现结果。README 表格只是导航，不是登记表。
- **计划输入冻结 Git 事实**：prepare 或注册时以 `GitInputPin`（commit、仓库相对路径与 blob SHA-256）写入 `execution_inputs.input_pin_json`；catalog revision、binding 与关系哈希被移除，校验以 `changed` 或 `commit-unavailable` 报告漂移，不再静默接受。
- **执行状态可丢弃**：新的执行存储直接使用单一 version-1 基础 schema。旧的执行存储按不支持拒绝且不再升级；catalog 搬迁、共享 catalog archive、延后 catalog delta 与 catalog journal 恢复路径全部删除。issues、milestones 与 projects 仍归协作权威。
- **消费方直接读取权威**：dashboard、dsh、UI、hooks、remote 快照与命令恢复文案不再携带 catalog DTO、badge、revision 计数器或登记规则；`catalogRevision` 从读取信封与 remote observation 中移除。
