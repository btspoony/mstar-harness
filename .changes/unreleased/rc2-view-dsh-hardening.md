---
category: Breaking
packages: root, commands, cli, dsh
---

- **7.0 clean cut for `mstar view serve --trust-proxy`:** the boolean flag is replaced by an explicit startup allowlist, `--trust-proxy <host-or-origin[,...]>` (comma-separated bare `host[:port]` or `http(s)://host[:port]`; omitted or empty disables proxy trust, with no boolean shim). The `Host` allowlist comes only from the bound `host:port` (plus loopback aliases) and startup-configured proxy entries — never from request `X-Forwarded-Host` headers; wildcard, path, query, fragment, credentials, non-http(s) schemes, and a bare flag are refused at startup with actionable recovery. Forwarded headers are honored only from loopback peers when `X-Forwarded-Host` matches a startup entry, and `--frame-ancestors` accepts same-site origins matching the bound host or a configured trusted proxy origin.
- Fixed Windows browser opening from `mstar view serve --open` and MCP `mstar_view`: URLs are validated to `http:`/`https:` and passed to the system browser without `cmd.exe` splitting query strings at `&`, so `token` parameters reach the workbench intact.
- Bounded the DSH `mstar/viewMount` listener cache with a per-gateway capacity and FIFO eviction that safely closes the oldest listener without disrupting in-flight starts or concurrent reuse of the same key.
- Hardened the View Server: oversized decision POST bodies now receive `413` and a closed connection as soon as the 16 KB cap is exceeded instead of draining the request, concurrent SSE streams are capped with a structured refusal that includes recovery guidance, and the HTTP server sets explicit header, keep-alive, and request timeouts while healthy SSE connections stay open.

<!-- CN -->
- **7.0 对 `mstar view serve --trust-proxy` 的 clean cut 契约变更：** 布尔旗标改为显式启动白名单 `--trust-proxy <host-or-origin[,...]>`（逗号分隔的裸 `host[:port]` 或 `http(s)://host[:port]`；省略或空值即关闭，不保留布尔兼容 shim）。`Host` 白名单仅来自绑定的 `host:port`（及回环别名）与启动时配置的代理条目，绝不从请求头 `X-Forwarded-Host` 推导；通配符、路径、query、fragment、凭据、非 http(s) scheme 与裸旗标会在启动时被拒绝并给出可操作恢复步骤。仅当对端为回环地址且 `X-Forwarded-Host` 匹配启动条目时才采信转发头，`--frame-ancestors` 放行匹配绑定 host 或受信代理 origin 的同站来源。
- 修复 Windows 下由 `mstar view serve --open` 与 MCP `mstar_view` 打开浏览器的行为：URL 仅允许 `http:`/`https:`，且不再经 `cmd.exe` 在 `&` 处截断查询串，`token` 参数可完整送达工作台。
- 为 DSH `mstar/viewMount` 的 listener 缓存增加每个 gateway 的显式容量上限与 FIFO 淘汰，淘汰时安全关闭最旧 listener，且不影响正在启动或并发复用的条目。
- 加固 View Server：决策 POST 请求体超过 16 KB 上限时立即返回 `413` 并关闭连接，不再读完超大请求体；并发 SSE 连接数设显式上限，超限返回含恢复引导的结构化拒绝；HTTP server 配置显式 header、keep-alive 与 request 超时，同时保持健康 SSE 长连接可用。
