---
category: Added
packages: root, engine, commands, cli
---

- Added **tamper-lock management** (`mstar verify lock-tests` / `mstar verify unlock-tests`) backed by `<harness>/locked-paths.json` with repo-containment checks, symlink-escape refusal, and unlock audit records (`unlocked_records[]`).
- Added **project-local hermetic verification scaffolding and health checks** (`mstar verify bootstrap` / `mstar verify doctor`) for `.agents/skills/verify-<app>/`, verifying directory structure, `sync_commit` drift, and isolation cues.
- Added **hermetic journey execution and behavioral anti-downgrade** (`mstar verify journey` and `detectUnitOnlyBehavioralProbe`), refusing pure unit-test runners on behavioral probes while allowing real built artifacts, integration/contract tests, and hermetic E2E commands; failed journeys emit Steering Memos.
- Added **`--ability-to-fail` / `ability_to_fail`** support on `mstar verify record` and `mstar verify journey`, rendered as a dedicated `Ability-to-Fail` column in `digest.md`.

<!-- CN -->
- 新增**验收测试防篡改锁定管理**（`mstar verify lock-tests` / `mstar verify unlock-tests`），以 `<harness>/locked-paths.json` 为真相源，校验仓库边界并拒绝路径穿越与符号链接逃逸，解锁时记录 `unlocked_records[]` 审计条目。
- 新增**项目本地隔离验证脚手架与健康检查**（`mstar verify bootstrap` / `mstar verify doctor`），面向 `.agents/skills/verify-<app>/` 检查目录结构、`sync_commit` 漂移与隔离线索。
- 新增**隔离端到端旅程执行与行为验证防降级**（`mstar verify journey` 与 `detectUnitOnlyBehavioralProbe`），拒绝将纯单元测试冒充行为探针，放行真实构建产物、集成/契约测试及隔离 E2E 命令；失败旅程自动生成 Steering Memo。
- 在 `mstar verify record` 与 `mstar verify journey` 中新增 **`--ability-to-fail` / `ability_to_fail`** 字段，并在 `digest.md` 中新增对应可证伪证据列。
