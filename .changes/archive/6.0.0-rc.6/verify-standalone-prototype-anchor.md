---
category: Added
packages: root, engine, commands, cli
---

- Added optional `--prototype-revision <rev>` and `--prototype-file <abs-path>` anchor flags to `mstar verify init`, `mstar verify packet`, and `mstar verify record` (and the mirrored MCP `mstar_verify` tool) so standalone verification workspaces can bind to a prototype baseline without a plan file or `store.db`.
- Persisted `prototype_file` in verification manifests (defaulting to `null` when reading older manifests), defaulted `prototype_revision` to `ad-hoc` when `--prototype-file` is supplied without a plan or explicit revision, and surfaced both fields in `digest.md`, `verify.packet` output, and top-level `verify.status` output.
- Rendered a pointer-only `## Prototype Baseline` section in blind verification packets without inlining raw prototype contents, validated prototype inputs (`command.invalid-input` / `verify.invalid-input`), and refused mismatched revisions with `verify.manifest-conflict` recovery guidance.

<!-- CN -->
- 为 `mstar verify init`、`mstar verify packet`、`mstar verify record`（以及对应的 MCP `mstar_verify` 工具）新增可选的 `--prototype-revision <rev>` 与 `--prototype-file <abs-path>` 锚点参数，使独立验证工作区无需 plan 文件或 `store.db` 即可绑定原型基线。
- 在验证 manifest 中持久化 `prototype_file`（读取旧 manifest 时默认补为 `null`）；在未提供 plan 或显式 revision 而传入 `--prototype-file` 时将 `prototype_revision` 默认为 `ad-hoc`，并在 `digest.md`、`verify.packet` 输出与 `verify.status` 顶层输出中暴露这两个字段。
- 在盲验 packet 中新增仅含指针信息的 `## Prototype Baseline` 小节而不内联原始原型内容，补齐原型参数校验（`command.invalid-input` / `verify.invalid-input`），并在 revision 冲突时返回 `verify.manifest-conflict` 及对应恢复说明。
