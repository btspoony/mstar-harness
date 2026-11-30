---
category: Removed
packages: engine
---

- **Unused markdown dependencies.** Removed `mdast-util-from-markdown`, `mdast-util-gfm` and `micromark-extension-gfm` from the engine's runtime dependencies (no engine source imports them; the root markdown lint scripts keep them as root devDependencies), together with the `debug` ESM stand-in and resolver plugin that existed only for micromark's CommonJS `debug`. The build still runs its no-`import.meta.url` probe on every artifact.

<!-- CN -->
- **移除未使用的 markdown 依赖。**从 engine 运行时依赖中移除 `mdast-util-from-markdown`、`mdast-util-gfm` 和 `micromark-extension-gfm`（engine 源码不导入它们；根目录 markdown lint 脚本仍通过根 devDependencies 使用），并移除仅为 micromark 的 CommonJS `debug` 存在的 ESM 替身与 resolver 插件。构建仍对每个产物执行无 `import.meta.url` 探针。
