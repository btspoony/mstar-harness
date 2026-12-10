---
category: Fixed
packages: root, engine, commands
---

- **A preset never drops mandatory identity.** `selectCapabilityClosure` keeps every identity-owned row whatever the preset: a direct startup exclusion narrows task-selected topics only, so the lead package's direct selection returns the identity closure its own validator accepts instead of one missing `mstar-harness-core`.
- **Writable mode and selection read one fact set.** `mstar roles direct --mode writable` now derives the `repo-write` capability fact once for both `selectCapabilityClosure` and `runBoundedUnit`, so an explicit writable unit without `--trigger repo-write` loads `mstar-branch-worktree` and exits instead of refusing an incomplete closure. The structured `--assignment` path uses that same single derivation, and neither path mutates the caller's request.
- **Codex qualifies the checkout corpus, then falls back to the install.** `mstar roles direct --host codex` serves a checkout `skills/` corpus only when it holds what the loader opens — the `mstar-roles` hub, every canonical role reference and the capability declaration asset — so a partial checkout can no longer shadow a valid `~/.mstar/harness/skills`; the response labels the served corpus `host:codex:checkout` or `host:codex:installed`. Neither corpus present still refuses, and an unpinned MCP call still has to name its corpus.
- **Host shell parity compares binding semantics, not bytes.** The one-line shell suite compares parsed frontmatter and the directive / lead identity / reference / parameters / startup load order, so a reordered YAML key or a harmless prose reflow passes while a real binding drift is reported with the mirror, the role and both sides. Each OpenCode surface is compared against its own package overlay rather than the other host's.

<!-- CN -->
- **预设不再丢弃强制身份。** `selectCapabilityClosure` 无论预设如何都保留全部 identity-owned 行：direct 的启动排除只收窄 task-selected 主题，因此 lead 角色的 direct 选择返回其自身校验器接受的闭包，而不再缺少 `mstar-harness-core`。
- **可写模式与选择读取同一组事实。** `mstar roles direct --mode writable` 现在只为 `selectCapabilityClosure` 与 `runBoundedUnit` 各派生一次 `repo-write` 能力事实：显式可写单元即使没有 `--trigger repo-write` 也会加载 `mstar-branch-worktree` 并正常退出，而不再因闭包不完整被拒绝。结构化 `--assignment` 路径共用这一次派生，两条路径都不修改调用方请求。
- **Codex 先判定检出语料完整，再回退到安装副本。** `mstar roles direct --host codex` 只有在检出 `skills/` 含有加载器实际打开的文件——`mstar-roles` hub、全部规范角色引用与能力声明资产——时才使用它，因此残缺检出不再遮蔽有效的 `~/.mstar/harness/skills`；响应以 `host:codex:checkout` 或 `host:codex:installed` 标明实际服务的语料。两者皆缺时仍然拒绝，未固定的 MCP 调用仍必须指名语料。
- **宿主 shell 一致性比较绑定语义而非字节。** 单行 shell 测试套件比较解析后的 frontmatter 以及 directive / lead 身份 / 引用 / 参数 / 启动加载顺序：YAML 键序调换或无害的散文换行可以通过，真正的绑定漂移会报告镜像、角色与两侧内容。每个 OpenCode 面都与自身包的 overlay 比较，而不再与另一宿主的 overlay 比较。
