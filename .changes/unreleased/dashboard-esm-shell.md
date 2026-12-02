---
category: Fixed
packages: root, commands, cli
---

- **Dashboard module entry**: the served shell now loads `/assets/app.js` with `type="module"`, matching the emitted ESM bundle so the dashboard mounts instead of failing on a classic-script `export` syntax error.

<!-- CN -->
- **Dashboard 模块入口**：页面 shell 现在以 `type="module"` 加载 `/assets/app.js`，与产出的 ESM bundle 一致，避免 classic script 因 `export` 语法错误而无法挂载 dashboard。
