---
category: Added
packages: root, engine, commands
---

- `lint --type design-md` now resolves CSS custom properties declared in `designSystem.generatedStylesheet` when scanning consumer files, inheriting `:root` tokens into dark theme and refusing missing, unreadable, or symlink-escaped stylesheet declarations with recovery text.
- `DESIGN.md` declares its `geometry` and `designSystem` (generated stylesheet + consumer roots), `.mstarc` configures `design_system_check`, and `mstar skill-draft promote` documentation describes `--to <precedent|knowledge|workflow-skill>`.

<!-- CN -->
- `lint --type design-md` 现会解析 `designSystem.generatedStylesheet` 中声明的 CSS 自定义属性来扫描消费方文件，将 `:root` 令牌继承到深色主题，并对缺失、不可读或符号链接逃逸的样式表声明给出带恢复说明的拒绝结果。
- `DESIGN.md` 声明 `geometry` 与 `designSystem`（生成样式表 + 消费方根目录），`.mstarc` 配置 `design_system_check`，`mstar skill-draft promote` 文档说明 `--to <precedent|knowledge|workflow-skill>`。
