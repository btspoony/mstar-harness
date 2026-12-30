---
category: Added
packages: root
---

- Added the repo-local `design-system` project skill (`.agents/skills/design-system/SKILL.md`) and registered it in the `AGENTS.md` project-skills index.
- Updated `verify-mstar` `covered_paths` to track source `hooks/src/**` instead of the compiled `hooks/mstar-write-gate.mjs` artifact and refreshed `sync_commit` pins.
- Clarified `mstar skill-draft promote` documentation to show `--to precedent` required flags and mutually exclusive `--target`/`--to` usage.

<!-- CN -->
- 新增仓库级 `design-system` 项目技能（`.agents/skills/design-system/SKILL.md`），并在 `AGENTS.md` 项目技能索引中登记。
- `verify-mstar` 的 `covered_paths` 改为跟踪源码 `hooks/src/**` 而非编译产物 `hooks/mstar-write-gate.mjs`，并刷新 `sync_commit` 固定值。
- 澄清 `mstar skill-draft promote` 文档：补充 `--to precedent` 的必需参数与 `--target`/`--to` 互斥用法。
