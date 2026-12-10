---
category: Added
packages: root
---

- Added a **specialized-tool admission gate**: `scripts/tool-admission.manifest.json` records each host-registered tool's general primitive, justification, protected controls, owner and evidence, and `lint:tool-admission` joins every record against the live `pi.registerTool` registrations.
- The contract and its refusal codes live in `docs/specs/tooling/tool-admission.md`; the gate runs in CI beside the ASCII lint and refuses an unrecorded tool, an unjustified record, a repeated primary interface without a distinction, and a boundary or protocol tool without documented controls.
- The scan parses each source with the TypeScript compiler API and requires every real `registerTool` call to resolve a name, so a `registerTool(` mention in a comment, string, regex or template text never counts, a variable descriptor or a name that is not the first property is refused instead of skipped, a name with any `let`/`var` declaration, parameter binding, assignment (a destructuring or loop target included), compound assignment or increment is refused instead of resolved from a same-name `const`, a name registered twice is refused, and every record's `owner` and `evidence` path must be a regular file inside the repository.

<!-- CN -->
- 新增**专用工具准入门禁**：`scripts/tool-admission.manifest.json` 记录每个宿主注册工具的通用原语、理由、受控面、持有者和证据，`lint:tool-admission` 将每条记录与实际的 `pi.registerTool` 注册逐一对齐。
- 契约与拒绝码见 `docs/specs/tooling/tool-admission.md`；该门禁与 ASCII lint 一起在 CI 运行，拒绝未记录的专用工具、缺少理由的记录、重复主接口却无区分说明的记录，以及未记录受控面的 `boundary`/`protocol` 工具。
- 扫描用 TypeScript 编译器 API 解析每个源文件，要求每个真实的 `registerTool` 调用解析出工具名：注释、字符串、正则或模板文本中的 `registerTool(` 不算注册，变量描述符或 `name` 不在首位的注册被拒绝而非跳过，任何存在 `let`/`var` 声明、参数绑定、赋值（含解构或循环目标）、复合赋值或自增自减的名称都不会解析到同名 `const` 而是被拒绝，同名注册两次被拒绝，记录的 `owner` 与 `evidence` 路径必须是仓库内的普通文件。
