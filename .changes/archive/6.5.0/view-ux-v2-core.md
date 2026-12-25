---
category: Changed
packages: root, engine, commands, cli
---

- **`mstar-harness view list`:** added read-only `view.list` (`--root <notes|iterations|evidence>`, `--pending`, `--harness <path>`) and exposed it on `mstar_view` (`action: "list"`) with honest per-bundle decision counts (`pendingCount`, `approvedCount`, `changesRequestedCount`, `fileCount`). Target refusals (`view.target-not-found`, `view.target-ambiguous`, `view.file-not-found`) now direct operators to `mstar view list`.
- **`mstar-harness view decisions --wait`:** added filesystem-watched waiting (`--wait`, `--timeout <seconds>`, `--since <receiptId>`) with zero `store.db` access, returning `{ decisions, records, newRecords, waited }` on receipt arrival or refusing with `view.wait-timeout` and recovery instructions.
- **Packet filtering and security hardening:** excluded `owner-decisions.md` from bundle file listings and `fileCount`, and refused nested `.mstar` path segments with `view.sensitive-path` (HTTP `403`) on `GET /api/document` and `GET /view/*`.
- **Prototype revision inference (`I-001579`, `I-001578`):** restricted `pN` revision inference to files under `prototypes/`, omitted dangling `+` separators on single-sided evidence revisions, and preserved canonical lowercase `pN` normalization (`I-001578`). Historical assembled changelog prose noted by `I-001575` remains frozen.
- **Physical LAN preference:** `--bind lan` now prefers non-virtual IPv4 interfaces over virtual/bridge/tunnel interface names while still excluding loopback, link-local, and Tailscale `100.64.0.0/10` addresses.
- **Markdown rendering and build-time view assets:** reused shared frontmatter extraction, wrapped blocked links (`<span class="blocked-link">`) and tables (`<div class="table-wrap">`), gitignored `packages/commands/src/view/assets.generated.ts`, and regenerated it during `packages/cli` `typecheck:src`.

<!-- CN -->
- **`mstar-harness view list`：** 新增只读命令 `view.list`（`--root <notes|iterations|evidence>`、`--pending`、`--harness <path>`），并接入 `mstar_view`（`action: "list"`），返回如实的每个 bundle 决策计数（`pendingCount`、`approvedCount`、`changesRequestedCount`、`fileCount`）。目标拒绝提示（`view.target-not-found`、`view.target-ambiguous`、`view.file-not-found`）现统一指向 `mstar view list`。
- **`mstar-harness view decisions --wait`：** 新增基于文件监听的等待模式（`--wait`、`--timeout <seconds>`、`--since <receiptId>`），零 `store.db` 依赖；收到新回执时返回 `{ decisions, records, newRecords, waited }`，超时时以 `view.wait-timeout` 拒绝并给出恢复说明。
- **审查包过滤与安全加固：** 在 bundle 文件列表与 `fileCount` 中排除 `owner-decisions.md`，并在 `GET /api/document` 与 `GET /view/*` 上对嵌套 `.mstar` 路径段返回 `view.sensitive-path`（HTTP `403`）。
- **原型版本推断（`I-001579`、`I-001578`）：** 将 `pN` 版本推断限定在 `prototypes/` 目录内，单侧证据版本不再产生多余的 `+` 分隔符，并保持规范小写 `pN` 归一化（`I-001578`）。`I-001575` 指向的历史已组装 changelog 文案保持冻结不改。
- **物理局域网网卡优先：** `--bind lan` 在继续排除回环、链路本地与 Tailscale `100.64.0.0/10` 地址的基础上，优先选择非虚拟 IPv4 网卡。
- **Markdown 渲染与构建期生成视图资源：** 复用共享 frontmatter 提取，为被阻止链接（`<span class="blocked-link">`）和表格（`<div class="table-wrap">`）添加包裹容器，将 `packages/commands/src/view/assets.generated.ts` 加入 `.gitignore`，并在 `packages/cli` 的 `typecheck:src` 中重新生成。
