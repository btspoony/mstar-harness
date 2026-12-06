---
category: Removed
packages: root
---

- Removed the retired `plan bind --execution` and `--coordinator` no-op flags: `mstar plan bind --workflow <id>` is the only published coordinator bind, and an older spelling now fails as an unknown option.
- Updated the CLI adapter scope gate, command schema and help, affected task callers, and the `mstar-use-cli` reference to the single bind shape.

<!-- CN -->
- 移除已退役的 `plan bind --execution` 与 `--coordinator` 空操作旗标：`mstar plan bind --workflow <id>` 成为唯一发布的协调者绑定形式，旧拼写现在作为未知选项失败。
- 同步更新 CLI 适配器作用域门禁、命令 schema 与 help、受影响的调用方测试以及 `mstar-use-cli` 参考文档至单一绑定形式。
