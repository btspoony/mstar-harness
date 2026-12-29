---
type: breaking
---

### English

Retire the execution-state `store.db` stack and the `workflow`/`plan`/`session`/`iteration`/`sdd`/`persist` command families. Runtime state now lives in file-native run ledgers under `.mstar/runs/<run-id>/`, while `collaboration.db` remains the collaboration store. `@mstar-harness/engine/workflow` is removed in favor of `@mstar-harness/engine/run`; host plugins and hooks use stateless write gates and host-local state files.

### 中文

退役执行态 `store.db` 栈及 `workflow`/`plan`/`session`/`iteration`/`sdd`/`persist` 命令族。运行态改由 `.mstar/runs/<run-id>/` 下的文件原生 run ledger 承载，`collaboration.db` 仍为协作存储。移除 `@mstar-harness/engine/workflow`，统一为 `@mstar-harness/engine/run`；宿主插件与 hooks 改用无状态写入门禁与宿主本地状态文件。
