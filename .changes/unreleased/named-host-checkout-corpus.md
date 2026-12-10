---
category: Fixed
packages: root, commands
---

- **A named host qualifies its checkout corpus against the selected closure.** `mstar roles direct --host omp|opencode|dsh|codex` serves a checkout `skills/` corpus first only when every selected target is a readable regular file there. Only a missing, unreadable or non-regular selected target permits fallback to an install that passes the same check; a readable target with a missing chapter still refuses. Codex uses `~/.mstar/harness/skills` as its install, `cursor`, `agy` and `qoder` keep resolving only their install, and explicit `--roles-dir` / `--skills-dir` still outrank `--host` without retry.

<!-- CN -->
- **命名宿主按选中闭包判定检出语料。** `mstar roles direct --host omp|opencode|dsh|codex` 只有在检出 `skills/` 中每个选中目标都是可读普通文件时才优先服务该检出。只有选中目标缺失、不可读或不是普通文件时，才允许回退到通过同一检查的安装副本；目标可读但缺少声明的章节时仍直接拒绝。Codex 的安装副本为 `~/.mstar/harness/skills`，`cursor`、`agy`、`qoder` 仍只解析自身安装，显式 `--roles-dir` / `--skills-dir` 依旧优先于 `--host` 且不重试。
