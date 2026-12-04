---
category: Removed
packages: engine
---

- **Dead test-support modules removed from the engine package.**
  `store-test-runtime.ts` (320 lines) was the child-process scenario harness for
  the minimal-upgrade suite; when that suite went, nothing bundled or imported
  it again. `store-migration-fixtures.ts` (23 lines) built a historical schema
  for the migration tests; the fixtures moved to the fresh schema and its only
  export lost every caller. Neither module is imported, named by a script,
  bundled by a test, or reachable from the package's exports — `git grep` finds
  only changelog prose. The two headers that still described them as live now
  say what the suites actually do.

<!-- CN -->
- **删除 engine 包中已无加载者的测试支持模块。**
  `store-test-runtime.ts`（320 行）是 minimal-upgrade 用例的子进程场景运行器；
  该用例删除后，不再有任何构建或导入引用它。`store-migration-fixtures.ts`（23 行）
  为迁移测试构造历史 schema；测试夹具改用全新 schema 后，其唯一导出失去全部调用方。
  两个模块都没有导入方、没有脚本按名调用、没有测试打包，也不在包导出面内——
  `git grep` 只剩 changelog 文案。两处仍把它们描述为在用的头部注释已改为实际行为。
