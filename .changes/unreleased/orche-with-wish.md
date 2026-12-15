---
category: Added
packages: root,cli
---

- Added **`/orche-with-wish [hc-agent] [product|goal|wish-prompt]`** — a `direct · writable` standalone task pack that runs the Wish method when no Wish Prompt exists yet, and otherwise saves the lead design as a project reference and hands the Wish Prompt to a PM agent session through `orche` and `herdr-core`. The pack asks for the HC Agent only when the invocation, Wish Prompt and conversation do not name it; it discovers the project directory, cwd, session name and channel from the workspace first.
- The skill lives in **`skills/orche-with-wish/`** (`references/wish.md` and `references/handoff.md` behind the `wish` and `handoff` tokens); the command installer, entry inventory, task-pack spec, command docs and README pairs now list the new entry.

<!-- CN -->
- 新增 **`/orche-with-wish [hc-agent] [product|goal|wish-prompt]`** —— 一个有界 `direct · writable` task pack：尚无 Wish Prompt 时先运行 Wish 方法；已有 Wish Prompt 时把主推设计落盘为项目参考，并通过 `orche` 与 `herdr-core` 把 Wish Prompt 交给 PM agent 会话。只有调用、Wish Prompt 与会话都未指明 HC Agent 时才询问；项目目录、cwd、会话名与通道优先从工作区发现。
- skill 位于 **`skills/orche-with-wish/`**（`wish` / `handoff` token 分别打开 `references/wish.md` 与 `references/handoff.md`）；命令安装器、entry inventory、task-pack 规范、命令文档与 README 双语版均已登记该入口。
