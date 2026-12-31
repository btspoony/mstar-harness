---
category: Fixed
packages: root
---

- Fixed `mstar store upgrade --operator <name>` to settle legacy pre-7.0 `key_space='composite'` operations losslessly in place and report the settled count, so `mstar store backup` refuses `collaboration.backup-incomplete` with that recovery instead of a retired verb.
- Fixed `mstar worktree verify --run <id> --entry` to resolve `expectedMainBranch` from `--main-branch`, unanimous registered plan headers, then the file-native ledger target instead of refusing `worktree.main.expected-branch-missing`.
- Fixed plan lint's `skills/` surface anchor and gated harness-private script demands (`validation:drift`, `lint:ascii-literals`) on the target repository's `package.json` scripts, so consumer repos touching `.agents/skills/**` pass while `mstar-harness` keeps full enforcement.
- Fixed `mstar harness init --decisions` inside a linked worktree to write tracked workspace files into the invoking worktree checkout while gitignored `{HARNESS_DIR}` process dirs stay at the control checkout.
- Fixed `mstar init --target agy` to install from a clean temporary copy of the harness checkout (excluding `.git`, `.mstar`, `.tmp`, `node_modules`, sockets/FIFOs/devices) and remove the copy in `finally`, so fsmonitor sockets no longer abort agent refresh and retirement.
- Fixed `mstar run land` after `gh pr merge --delete-branch` to fall back to the control checkout and prove landing from the recorded track head or a strictly post-base `--merge-commit <sha>`, keeping fail-closed refusals for unmerged, pre-base, or unrelated commits.

<!-- CN -->
- 修复 `mstar store upgrade --operator <name>`：无损就地结算 pre-7.0 遗留 `key_space='composite'` 未确认操作并输出结算数量，使 `mstar store backup` 在拒绝 `collaboration.backup-incomplete` 时指向该恢复路径而不是已退役动词。
- 修复 `mstar worktree verify --run <id> --entry`：按 `--main-branch`、一致的已注册 plan 头部、文件原生 ledger target 顺序解析 `expectedMainBranch`，不再误拒 `worktree.main.expected-branch-missing`。
- 修复 plan lint 的 `skills/` 根锚定，并按目标仓库 `package.json` scripts 门控 harness 私有脚本要求（`validation:drift`、`lint:ascii-literals`），消费仓触碰 `.agents/skills/**` 可通过而 `mstar-harness` 自身保持 100% 强制。
- 修复在 linked worktree 内运行 `mstar harness init --decisions`：Git-tracked 工作区文件写入调用方 worktree checkout，gitignored 的 `{HARNESS_DIR}` 过程目录仍锚定主检出。
- 修复 `mstar init --target agy`：从 harness checkout 的干净临时副本安装（排除 `.git`、`.mstar`、`.tmp`、`node_modules` 与 socket/FIFO/设备文件）并在 `finally` 清理，fsmonitor socket 不再中断 agent 刷新与退役。
- 修复 `mstar run land` 在 `gh pr merge --delete-branch` 后的落地证明：回退到主检出，并依据记录的 track head 或严格 post-base 的 `--merge-commit <sha>` 证明落地，对未合并、pre-base 或无关提交继续保持 fail-closed 拒绝。
