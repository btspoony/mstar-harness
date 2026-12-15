---
category: Added
packages: root
---

- Added the **`orche-with-wish`** skill — an on-demand, single-seat skill with no slash command of its own. When no Wish Prompt exists, it runs the Wish method and returns the report plus a reusable Wish Prompt; when one exists, it saves the lead design as a project reference and hands the Wish Prompt to a PM agent session through `orche` and `herdr-core`. It asks for the HC Agent only when the invocation, Wish Prompt and conversation do not name it, and discovers the project directory, cwd, session name and channel from the workspace first.
- The skill lives in **`skills/orche-with-wish/`** (`references/wish.md` and `references/handoff.md` behind the `wish` and `handoff` tokens) and keeps the no-write `dry-run` handoff preview; it is not a task pack or a command.

<!-- CN -->
- 新增 **`orche-with-wish`** skill —— 一个按需加载、单席位的 skill，没有自己的斜杠命令。尚无 Wish Prompt 时运行 Wish 方法并返回报告与可复用 Wish Prompt；已有 Wish Prompt 时把主推设计落盘为项目参考，并通过 `orche` 与 `herdr-core` 把 Wish Prompt 交给 PM agent 会话。只有调用、Wish Prompt 与会话都未指明 HC Agent 时才询问；项目目录、cwd、会话名与通道优先从工作区发现。
- 该 skill 位于 **`skills/orche-with-wish/`**（`wish` / `handoff` token 分别打开 `references/wish.md` 与 `references/handoff.md`），并保留 handoff 的 `dry-run` 无写入预览；它不是 task pack，也不是命令。
