---
category: Removed
packages: root, engine
---

- Removed unread engine test goldens `task-1-brief.golden.md` and `rollup.{conflict,drift,false-lifecycle,multiplans,zero}.golden.txt`. No test or script loaded them. SDD brief extraction stays asserted directly, and `migrate-real/` is unchanged.
- Updated `docs/knowledge/testing-patterns/bash-to-ts-porting.md` so those names are removed examples, not live fixtures.

<!-- CN -->
- 删除无人读取的引擎测试 golden：`task-1-brief.golden.md` 与 `rollup.{conflict,drift,false-lifecycle,multiplans,zero}.golden.txt`。没有任何测试或脚本加载它们。SDD brief 提取仍直接断言，`migrate-real/` 不变。
- 更新 `docs/knowledge/testing-patterns/bash-to-ts-porting.md`，这些文件名改为已删除的示例，不再当作现存 fixture。
