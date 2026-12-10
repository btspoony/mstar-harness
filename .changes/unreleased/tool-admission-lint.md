---
category: Added
packages: root
---

- Added a **specialized-tool admission gate**: `scripts/tool-admission.manifest.json` records each host-registered tool's general primitive, justification, protected controls, owner and evidence, and `lint:tool-admission` joins every record against the live `pi.registerTool` registrations.
- The contract and its refusal codes live in `docs/specs/tooling/tool-admission.md`; the gate runs in CI beside the ASCII lint and refuses an unrecorded tool, an unjustified record, a repeated primary interface without a distinction, and a boundary or protocol tool without documented controls.

<!-- CN -->
- 新增**专用工具准入门禁**：`scripts/tool-admission.manifest.json` 记录每个宿主注册工具的通用原语、理由、受控面、持有者和证据，`lint:tool-admission` 将每条记录与实际的 `pi.registerTool` 注册逐一对齐。
- 契约与拒绝码见 `docs/specs/tooling/tool-admission.md`；该门禁与 ASCII lint 一起在 CI 运行，拒绝未记录的专用工具、缺少理由的记录、重复主接口却无区分说明的记录，以及未记录受控面的 `boundary`/`protocol` 工具。
