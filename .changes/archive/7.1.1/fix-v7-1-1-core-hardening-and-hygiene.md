---
category: Fixed
packages: root, engine, cli
---

- Narrowed the **`verify-mstar` covered paths** to the files exercised by its three hermetic journeys and refreshed decision-doc sync pins, so verification drift reflects real surface changes.
- Hardened **`skill-draft` input reads and draft promotion**: reads and writes bind to verified regular-file descriptors, refusing symlinked or non-regular inputs and staged files.
- Extracted shared **PR-review base types** into a dependency-free `prreview-types` module as the single source for verdict, merge-class, scoring-vocabulary, and envelope-tally types.
- Isolated the **`MSTAR_SESSION_IDENTITY`** environment channel in the CLI spawn test harness so ambient leaf identities no longer leak into CLI test suites.

<!-- CN -->
- 将 **`verify-mstar` 的覆盖路径**收敛到三个 hermetic journey 实际覆盖的文件，并刷新决策文档的 sync 提交锚点，使验证漂移只反映真实受测面变化。
- 加固 **`skill-draft` 的输入读取与草稿晋级**：读写绑定到已校验的普通文件描述符，拒绝符号链接与非普通文件。
- 将共享 **PR 评审基础类型**抽离到零依赖的 `prreview-types` 模块，作为判定、合并等级、评分配置与信封统计类型的唯一权威来源。
- 在 CLI 测试夹具中统一隔离 **`MSTAR_SESSION_IDENTITY`** 环境通道，避免外部 leaf 身份泄漏进 CLI 测试套件。
