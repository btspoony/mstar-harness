---
category: Changed
packages: root
---

- Established the **two-lane language contract** in `mstar-conventions` (`SKILL.md` and `references/path-resolution.md`): tracked artifacts (code, comments, commits, PRs, tracked `docs/`/`specs/`/`adr/`/`knowledge/`) follow `.mstarc [language].tracked` (default `en`), while gitignored process artifacts (`{HARNESS_DIR}/**`) follow `process` precedence (`--lang` > `MSTAR_PROCESS_LANG` > `{HARNESS_DIR}/config.ini` > `~/.mstar/config.ini` > `.mstarc [language].process` > `auto` Owner language); machine keys, enums, paths, and commands stay ASCII.
- Replaced the retired `code/reports/commits default to English` rule in `project-manager.md` with the two-lane contract and aligned `leaf-executor-core.md`, `verifier.md`, `prototyper.md`, `qc-specialist-shared.md`, `mstar-prepare`, and `mstar-verification`.
- Carried `process_lang` through `orche` pre-handoff Anchor Bundles (`anchor-prepare.md`) and launch prompts (`wish-handoff.md`), with contract assertions in `scripts/orche-startup-contract.test.ts`.

<!-- CN -->
- 在 `mstar-conventions`（`SKILL.md` 与 `references/path-resolution.md`）确立**双轨语言契约**：tracked 产物（代码、注释、commit、PR、tracked `docs/`/`specs/`/`adr/`/`knowledge/`）跟随 `.mstarc [language].tracked`（默认 `en`）；gitignored 过程产物（`{HARNESS_DIR}/**`）跟随 `process` 优先级（`--lang` > `MSTAR_PROCESS_LANG` > `{HARNESS_DIR}/config.ini` > `~/.mstar/config.ini` > `.mstarc [language].process` > `auto` 回落 Owner 语言）；机器键、枚举、路径、命令保持 ASCII。
- 将 `project-manager.md` 中旧的 `code/reports/commits default to English` 替换为双轨语言契约，并同步精炼 `leaf-executor-core.md`、`verifier.md`、`prototyper.md`、`qc-specialist-shared.md`、`mstar-prepare` 与 `mstar-verification`。
- 在 `orche` 的预交接 Anchor Bundle（`anchor-prepare.md`）与启动模板（`wish-handoff.md`）中透传 `process_lang`，并在 `scripts/orche-startup-contract.test.ts` 补齐契约断言。
