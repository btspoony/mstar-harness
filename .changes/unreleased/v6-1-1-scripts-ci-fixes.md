---
category: Fixed
packages: root
---

- Updated **`scripts/orche-startup-contract.test.ts`** to match the current repo-scoped `orche` issue-capture matrix cell in `mstar-dispatch-gates` and the `never silent` startup sign-off wording in `orche/SKILL.md`.
- Removed redundant pre-`cli:build` `engine:build` and `commands build` steps across all six **`test-cli-*`** CI shards in `.github/workflows/ci.yml` (`cli:build` already compiles both first) and aligned their build-chain comments.
- Reused Guard 8's accepted **`sourceText`** map in Guard 11 (`runParagraphAnchoringGuard`) inside **`scripts/drift-lint.ts`** so tracked skill files are opened once instead of re-read from disk, with unit coverage verifying cached-source evaluation and disk fallback.
- Added the native-subagent precedence clause to **`qoderCapabilityProtocolLines()`** slot 1 in `scripts/package-qoder-plugin.ts`, matching the host-native `Agent` preference over external mux/terminal carriers.

<!-- CN -->
- 更新 **`scripts/orche-startup-contract.test.ts`**，对齐 `mstar-dispatch-gates` 中 `orche` 当前的仓库级 issue 捕获权限单元及 `orche/SKILL.md` 中的 `never silent` 启动签核措辞。
- 移除 `.github/workflows/ci.yml` 中全部六个 **`test-cli-*`** CI 分片在 `cli:build` 之前多余的 `engine:build` 与 `commands build` 步骤（`cli:build` 已先编译两者），并同步更新相邻构建链注释。
- 在 **`scripts/drift-lint.ts`** 中将 Guard 8 已读取的 **`sourceText`** 映射复用于 Guard 11（`runParagraphAnchoringGuard`），避免重复打开已跟踪的 skill 文件，并补充单元测试验证缓存文本复用与磁盘回退。
- 在 `scripts/package-qoder-plugin.ts` 的 **`qoderCapabilityProtocolLines()`** 第 1 槽位补充原生 subagent 优先条款，与宿主原生 `Agent` 优先于外部 mux/terminal 载体的规则保持一致。
