---
category: Breaking
packages: root, engine
---

- **`resolveSkillRoot("claude")` return path change:** `resolveSkillRoot("claude")` now returns `${CLAUDE_SKILL_DIR}/../<skill>` (a sibling plugin skill directory derived from the loaded skill's base directory) and `skills/mstar-host/references/hosts/claude.md` documents that path. Upgrade: resolve Claude skill files relative to `${CLAUDE_SKILL_DIR}/../<skill>` and update any hardcoded skill-root expectations to this sibling plugin directory layout.

<!-- CN -->
- **`resolveSkillRoot("claude")` 返回路径变更：** `resolveSkillRoot("claude")` 现返回 `${CLAUDE_SKILL_DIR}/../<skill>`（由当前已加载 skill 的 base dir 推导的插件兄弟 skill 目录），`skills/mstar-host/references/hosts/claude.md` 已同步该路径。升级指引：基于 `${CLAUDE_SKILL_DIR}/../<skill>` 解析 Claude skill 文件，并将任何硬编码的 skill-root 预期更新为该插件兄弟目录布局。
