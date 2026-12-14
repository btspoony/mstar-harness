---
category: Removed
packages: engine, omp
---

- Removed unused source bindings found by type-checking the judgment and omp packages with `--noUnusedLocals --noUnusedParameters`: the four judgment contract validators now run their side-effect-only `sources`, `evidence`, `tasks` and `recipients` walks with `forEach` instead of collecting never-read arrays, and the omp readiness check no longer computes the never-read `expectedCompass` path. The validation calls themselves are unchanged, as is every rejection rule. No runtime behaviour or public export changes.

<!-- CN -->
- 删除 judgment 与 omp 包中未使用的源码绑定（由 `--noUnusedLocals --noUnusedParameters` 类型检查发现）：judgment 四个契约校验中只产生副作用的 `sources`、`evidence`、`tasks`、`recipients` 遍历改用 `forEach`，不再收集从未读取的数组；omp readiness 检查不再计算从未读取的 `expectedCompass` 路径。校验调用本身与所有拒绝规则均未改动，运行时行为与公开导出不变。
