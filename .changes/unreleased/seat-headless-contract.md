---
category: Added
packages: root, commands, omp
---

- Documented the **headless surface and its assertion commands** per host (`omp`, `opencode`, `codex`) in `mstar-host/references/host-quirks.md` and the host-surface layer of `docs/specs/architecture/overview.md`: there is no separate headless entry path, a session asserts the installed surface with `mstar doctor --target <host>`, `mstar host skill-root --host <host> --skill <name>` and `mstar roles direct --role <id> --host <host>`, and live print-mode loading stays explicitly unverified.
- Published the **leaf command contract** in `mstar-dispatch-gates`: a leaf without a coordinator seat may run every command except the `isSeatDefinition` set, which is why `workflow-note.append` is deliberately CLI-permitted but MCP/dsh-refused, and the contract is pinned by the command-corpus suite so a new coordinator verb cannot silently become leaf-reachable.
- Aligned the omp plugin doctor's `SKILL_SMOKE` with the shipped `drt` entry skill, and replaced scalar host-version pins in governed docs (`packages/omp/README.md`, `skills/mstar-host/references/host-quirks.md`, `INSTALL.md`) with pointers to the owning `package.json` manifests.

<!-- CN -->
- 在 `mstar-host/references/host-quirks.md` 与 `docs/specs/architecture/overview.md` 的宿主层中记录**各宿主 headless 面与其断言命令**（`omp`、`opencode`、`codex`）：不存在单独的 headless 入口路径，会话用 `mstar doctor --target <host>`、`mstar host skill-root --host <host> --skill <name>` 与 `mstar roles direct --role <id> --host <host>` 断言已安装的面，print-mode 实际加载明确标注为未验证。
- 在 `mstar-dispatch-gates` 发布 **leaf 可执行命令契约**：无 coordinator 席位的 leaf 可执行全集减去 `isSeatDefinition` 集，因此 `workflow-note.append` 刻意 CLI 放行、MCP/dsh 拒绝；该契约由命令语料测试钉住，新增 coordinator 动词不会悄悄进入 leaf 可达集。
- omp 插件 doctor 的 `SKILL_SMOKE` 对齐已发布的 `drt` 入口技能；受治理文档（`packages/omp/README.md`、`skills/mstar-host/references/host-quirks.md`、`INSTALL.md`）中的标量宿主版本改为指向对应 `package.json` manifest 的引用。
