---
category: Fixed
packages: root, engine
---

- A single unreadable corpus document no longer refuses the dashboard's workflow and iteration views: discovery isolates the failure to that document's own row, so the iteration list serves the survivors and only the detail that addresses the broken document reports `store.read-corpus-unavailable`. A workflow list is projection-backed, so it keeps answering its retained `stale` generation — or `unavailable` with no rows — instead of refusing. `overview` and `runtime` keep reading no document at all, and `documentToken` covers the surviving documents plus one fingerprint per isolated failure.

<!-- CN -->
- 单个无法读取的语料文档不再让 dashboard 的 workflow 与 iteration 视图整体拒绝：发现阶段把失败隔离到该文档自身，iteration 列表照常返回其余条目，只有指向该文档的详情页报告 `store.read-corpus-unavailable`。workflow 列表由投影支撑，因此继续返回其保留的 `stale` 代际——从未发布过时则返回不带行的 `unavailable`——而不是拒绝。`overview` 与 `runtime` 仍然完全不读取文档，`documentToken` 覆盖存活文档并包含每处隔离失败的一条指纹。
