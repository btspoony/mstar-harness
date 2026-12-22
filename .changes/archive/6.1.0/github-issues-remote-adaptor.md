---
category: Added
packages: root, engine, commands
---

- Added **GitHub Issues as a host-mediated remote collaboration provider** (`provider: "linear" | "github"`) with canonical base-10 numeric `GITHUB_ID` identifiers, normalized lowercase `owner`/`repo` slugs, and five-capability mapping onto GitHub Issues (genesis event in issue body, append-only comments, SHA-256 `head`/`parents`).
- Added the clean-cut **v13 collaboration schema migration** (`collaboration-github-provider`) widening `repository_binding.provider` and `remote_bindings.provider`, adding nullable GitHub scope columns and `audience_policy` with mutually exclusive per-provider checks and partial unique indexes.
- Added the **dual-declaration `public-opt-in` gate** for public/non-private GitHub repositories: omitted by default (`private-required`, refusing `remote.unsafe-fidelity`), requiring both selector `binding.audiencePolicy: "public-opt-in"` and host `scopeCheck.audiencePolicy: "public-opt-in"`, and surfaced in `remote status` alongside `privateAudience`.
- Added controlled-host GitHub fixture, round-trip, cross-authority handoff ID, and static/runtime provider-isolation tests proving **zero GitHub token, client, or outbound transport** in `packages/engine` and `packages/cli`. Live GitHub permissions and rate limits remain outside controlled-fixture evidence until separately authorized release acceptance.

<!-- CN -->
- 新增 **GitHub Issues 宿主介导远程协作 provider**（`provider: "linear" | "github"`）：使用规范十进制数字 `GITHUB_ID` 标识与归一化小写 `owner`/`repo` slug，并将五项能力映射到 GitHub Issues（创世事件写入 issue body、追加只写评论、SHA-256 `head`/`parents`）。
- 新增 **v13 协作库 schema 迁移**（`collaboration-github-provider`）：扩展 `repository_binding.provider` 与 `remote_bindings.provider`，在 `remote_bindings` 中新增可空 GitHub 作用域列与 `audience_policy`，并以按 provider 互斥的 CHECK 约束和部分唯一索引保证一致性。
- 新增面向公开/非私有 GitHub 仓库的 **双声明 `public-opt-in` 门禁**：默认 `private-required`（拒绝 `remote.unsafe-fidelity`），须同时在 selector `binding.audiencePolicy` 与宿主 `scopeCheck.audiencePolicy` 声明 `"public-opt-in"`，并在 `remote status` 中持续展示 `audiencePolicy` 与 `privateAudience`。
- 新增受控宿主 GitHub fixture、端到端往返、跨权威交接 ID 校验与静态/运行时 provider 隔离测试，证明 `packages/engine` 与 `packages/cli` 中**零 GitHub token、客户端与出站传输**。真实 GitHub 权限与速率限制仍处于受控 fixture 证据边界之外，待单独授权的发布验收核验。
