---
category: Added
packages: root
---

- Added a **specialized-tool admission gate**: `scripts/tool-admission.manifest.json` records each host-registered tool's general primitive, justification, protected controls, owner and evidence, and `lint:tool-admission` joins every record against the live `pi.registerTool` registrations.
- The contract and its refusal codes live in `docs/specs/tooling/tool-admission.md`; the gate runs in CI beside the ASCII lint and refuses an unrecorded tool, an unjustified record, a repeated primary interface without a distinction, and a boundary or protocol tool without documented controls.
- The scan parses each source with the TypeScript compiler API, discovers every real `registerTool` call, and requires its `name` to be an inline string literal at the registration site: a name held in a constant, import, type assertion, template literal, mutable binding or any other expression is refused with no ID instead of being resolved indirectly, so a `registerTool(` mention in a comment, string, regex or template text never counts, a variable descriptor or a name that is not the first property is refused, an element-access callee on `pi` other than the inline string key `pi["registerTool"]` is refused, while an element access on any other object is not a registration, and every record's `owner` and `evidence` path must be a regular file inside the repository. Recovery: inline the stable tool id at the registration site.

<!-- CN -->
- 新增**专用工具准入门禁**：`scripts/tool-admission.manifest.json` 记录每个宿主注册工具的通用原语、理由、受控面、持有者和证据，`lint:tool-admission` 将每条记录与实际的 `pi.registerTool` 注册逐一对齐。
- 契约与拒绝码见 `docs/specs/tooling/tool-admission.md`；该门禁与 ASCII lint 一起在 CI 运行，拒绝未记录的专用工具、缺少理由的记录、重复主接口却无区分说明的记录，以及未记录受控面的 `boundary`/`protocol` 工具。
- 扫描用 TypeScript 编译器 API 发现每个真实的 `registerTool` 调用，并要求 `name` 是写在注册处的内联字符串字面量：常量、导入、类型断言、模板字面量、可变绑定或任何其他表达式中的名称都会被拒绝且不贡献 ID，而不是被间接解析；注释、字符串、正则或模板文本中的 `registerTool(` 不算注册，变量描述符或 `name` 不在首位的注册被拒绝，`pi` 上除内联字符串键 `pi["registerTool"]` 之外的 element access 调用同样被拒绝，其他对象上的 element access 不算注册，记录的 `owner` 与 `evidence` 路径必须是仓库内的普通文件。修复方式：在注册处内联稳定的工具 ID。
