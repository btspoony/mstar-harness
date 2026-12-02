---
category: Fixed
packages: root
---

- **Corpus path docs match the live resolvers.** With no `.mstarc` key, `{SPECS_DIR}` walks `<repo>/.agents/specs`, `docs/specs`, then repo-root `specs`; `{KNOWLEDGE_DIR}` walks `<repo>/.agents/knowledge`; `{ADR_DIR}` walks `<repo>/.agents/adr`, then `docs/adr`. Each creates `<repo>/.agents/<kind>` when no candidate holds files. `{HARNESS_DIR}` is fixed at `<git main worktree>/.mstar/`.

<!-- CN -->
- **语料路径文档与现行解析器一致。** 没有 `.mstarc` 键时，`{SPECS_DIR}` 依次为 `<repo>/.agents/specs`、`docs/specs`、仓库根 `specs`；`{KNOWLEDGE_DIR}` 为 `<repo>/.agents/knowledge`；`{ADR_DIR}` 依次为 `<repo>/.agents/adr`、`docs/adr`。候选都不含文件时，各自创建 `<repo>/.agents/<kind>`。`{HARNESS_DIR}` 固定为 `<git main worktree>/.mstar/`。
