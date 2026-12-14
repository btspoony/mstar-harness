---
category: Added
packages: root
---

- Committed the **`corpus-discovery` seed this repository generates**: `mstar harness init` ran in a temporary detached clone at `da395f99`, and only the produced `.agents/skills/corpus-discovery/SKILL.md` was copied back, so the repository dogfoods the read-side retrieval contract it ships. The seed is tracked as an ordinary Git file outside `.mstar/`, and `writeIfAbsent` keeps a later scaffold from overwriting it.

<!-- CN -->
- 提交本仓库自己生成的 **`corpus-discovery` seed**：在 `da395f99` 的临时 detached clone 中运行 `mstar harness init`，只把生成的 `.agents/skills/corpus-discovery/SKILL.md` 复制回来，仓库因此自己践行它发布的读侧检索契约。该 seed 作为普通 Git 文件跟踪、位于 `.mstar/` 之外，且 `writeIfAbsent` 保证后续 scaffold 不会覆盖它。
