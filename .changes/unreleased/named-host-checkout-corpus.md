---
category: Fixed
packages: root, commands
---

- **A named host serves its checkout corpus before its own install.** `mstar roles direct --host omp|opencode|dsh` serves a complete `skills/` corpus in the invocation directory first and labels it `host:<id>:checkout`; the host's own install serves only when that checkout is absent or incomplete and is labelled `host:<id>:installed`. Codex keeps qualifying its checkout by the selected closure, `cursor`, `agy` and `qoder` keep resolving only their install, and explicit `--roles-dir` / `--skills-dir` still outrank `--host`.

<!-- CN -->
- **命名宿主优先服务检出语料，其次才是自身安装。** `mstar roles direct --host omp|opencode|dsh` 现在优先服务调用目录中完整的 `skills/` 语料并标注 `host:<id>:checkout`；仅当该检出缺失或不完整时才服务宿主自身安装，并标注 `host:<id>:installed`。Codex 仍按选中闭包判定检出，`cursor`、`agy`、`qoder` 仍只解析自身安装，显式 `--roles-dir` / `--skills-dir` 依旧优先于 `--host`。
