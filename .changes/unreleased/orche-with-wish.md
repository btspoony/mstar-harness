---
category: Added
packages: root
---

- Added the **`orche-with-wish`** skill — a skill-form `direct · writable` standalone task pack, like `orche`, with no slash command of its own. When no Wish Prompt exists, it runs the Wish method and returns the report plus a reusable Wish Prompt; when one exists, it saves the lead design as a project reference and hands the Wish Prompt to a PM agent session through `orche` and `herdr-core`. It asks for the HC Agent only when the invocation, Wish Prompt and conversation do not name it, and discovers the project directory, cwd, session name and channel from the workspace first.
- The pack lives in **`skills/orche-with-wish/`** (`references/wish.md` and `references/handoff.md` behind the `wish` and `handoff` tokens); the entry inventory, task-pack spec, skill budgets and direct-pack regression now register it as a skill-form pack.

<!-- CN -->
- 新增 **`orche-with-wish`** skill —— 一个与 `orche` 同形的 skill-form `direct · writable` 有界 task pack，没有自己的斜杠命令。尚无 Wish Prompt 时运行 Wish 方法并返回报告与可复用 Wish Prompt；已有 Wish Prompt 时把主推设计落盘为项目参考，并通过 `orche` 与 `herdr-core` 把 Wish Prompt 交给 PM agent 会话。只有调用、Wish Prompt 与会话都未指明 HC Agent 时才询问；项目目录、cwd、会话名与通道优先从工作区发现。
- 该 pack 位于 **`skills/orche-with-wish/`**（`wish` / `handoff` token 分别打开 `references/wish.md` 与 `references/handoff.md`）；entry inventory、task-pack 规范、skill 预算与 direct-pack 回归已将其登记为 skill-form pack。
