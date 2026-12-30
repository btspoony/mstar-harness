---
category: Fixed
packages: root, engine, commands
---

- **Guard `scaffoldHarness` against symlinked `.agents/skills` paths**: extract a shared symlink-segment check run before any directory or file creation (`harness.init-skill.symlink-refused` for plain `harness init`, `compass.init-skill.symlink-refused` for `harness init --compass`) and return a static recovery pointing to `mstar harness init` from command refusals.
- **Exclude synthetic fixture and verification directories from decision-override scanning**: skip `.mstar`, `_fixture`, `fixture`, `fixtures`, `__fixtures__`, `harness-template`, `packets`, and `sealed` across `notes/` and `evidence/`, plus `notes`, `evidence`, `base`, `captures`, `steering`, `cp-*`, and `_*` subdirectories under `evidence/`, while preserving real `owner-decisions.md` bundles.
- **Tighten `decision-eval` `l1Eligible` gating**: require a dual-arm, non-saturated `PASS` verdict (`armA` present, `!saturated`, `verdict === "PASS"`) in addition to the discriminating threshold (`total >= 5`, `rate >= 0.85`).
- **Preserve redacted override context and warn on `under-specified` drafts**: enrich sealed `rationale` in `init --from-overrides` with redacted `selectedOption`, `recommendedOption`, `signals`, and `decidedAt` while keeping `packets/cases.json` neutral, and emit a non-blocking `decision-eval.draft-under-specified` lint warning until draft records are curated.
- **Refresh repository skill metadata**: pin `sync_commit` and `covered_paths` on `.agents/skills/skills-routing-eval/SKILL.md` (removing a duplicate phrase and splitting the over-600-character scoring line) and `.agents/skills/verify-mstar/SKILL.md` so `mstar lint --type repo-skills` passes across all repo skills.

<!-- CN -->
- **防护 `scaffoldHarness` 中的 `.agents/skills` 符号链接越界**：提取共享的符号链接路径段检查并在创建任何目录或文件前执行（普通 `harness init` 返回 `harness.init-skill.symlink-refused`，`harness init --compass` 返回 `compass.init-skill.symlink-refused`），并在命令拒绝时返回指向 `mstar harness init` 的静态恢复指令。
- **在决策覆写扫描中排除合成 fixture 与验证目录**：在 `notes/` 与 `evidence/` 双通道跳过 `.mstar`、`_fixture`、`fixture`、`fixtures`、`__fixtures__`、`harness-template`、`packets` 与 `sealed`，并在 `evidence/` 下额外跳过 `notes`、`evidence`、`base`、`captures`、`steering` 以及 `cp-*` / `_*` 子目录，同时保留真实的 `owner-decisions.md` 记录。
- **收紧 `decision-eval` 的 `l1Eligible` 门禁**：除原有区分性样本门槛（`total >= 5` 且 `rate >= 0.85`）外，要求双臂对比且非饱和的 `PASS` 结论（存在 `armA`、`!saturated`、`verdict === "PASS"`）。
- **保留脱敏覆写上下文并告警 `under-specified` 草案**：`init --from-overrides` 在保持 `packets/cases.json` 中立无泄漏的同时，为密封 `rationale` 补充经脱敏的 `selectedOption`、`recommendedOption`、`signals` 与 `decidedAt`；`lint` 在存在 `under-specified` 记录时输出非阻塞的 `decision-eval.draft-under-specified` 告警。
- **刷新仓库本地 skill 元数据**：更新 `.agents/skills/skills-routing-eval/SKILL.md`（补齐 `sync_commit` 与 `covered_paths`、删除重复短语并拆分超 600 字符行）与 `.agents/skills/verify-mstar/SKILL.md` 的 `sync_commit` 与 `covered_paths`，使 `mstar lint --type repo-skills` 在全部仓库 skill 上通过。
