# Autonomous direction lock

仅适用于 Phase 1 显式书面声明 `Direction lock mode: autonomous`（或等价 opt-in）。默认 interactive；读本文件不构成 opt-in，也不产生人类批准。

## Preconditions and ranking

先读 roadmap/milestones、`mstar issue list --disposition open`、`{ADR_DIR}/proposed/` 与 `.agents/skills/{design-principles,project-goals}/SKILL.md`（若存在）。每个候选引用路径或 issue id；无证据不创造 roadmap 工作。Shortlist 2–4 个，逐项记录 trade-off，再锁一个：

1. 上一迭代 `## Roadmap Position` 的 deferred / next。
2. Open issues：critical/high 优先，milestone-linked 是交付证据。
3. Proposed ADR：有论证与验收标准、尚未实现。
4. 设计原则与项目目标对齐（`.agents/skills/{design-principles,project-goals}/SKILL.md`）。
5. 产品完整性：用户可见缺口。
6. 风险/blast radius：同分时选更小可交付切片。

## Lock outputs

1. 在 package 根 `direction-lock.md` 记录：locked direction（一句）、rationale（引用证据）、acceptance criteria、non-goals、scale budget。
2. 按 Phase 1 §1.2.5 在 `prototypes/` 保留 HTML/Markdown/JSON 原型、格式理由、选择/假设与 autonomous disposition；不要求例行人类确认。实质设计变更更新 disposition，方向变更重开 ranking。
3. 将五字段纳入 compass 的 Scope/Decisions/Acceptance/Non-Goals，链接 prototype revision；注册 run 后再进入 §1.6 Review & Edit。Role selection 与 marker clearance 照常。

## Scale budget

| Budget | Business plans |
|--------|----------------|
| S | 1 |
| M | 2–3 |
| L | 3–4（cap 4） |
| XL | >4 |

只计产品、功能、bugfix、用户文档、API/contract、架构等业务交付 plan。Research、prototype、Review & Edit、SDD、验证、PM Acceptance、compound、close、PR 过程都不计，也不得造过程 plan 凑数。超额内容放 `## Roadmap Position` 的 next iteration。

## Policy resolve

base/target 依次取：run ledger → 已有 compass frontmatter → 已文档化的 delivery/project-policy branch（不是任意 HEAD）→ 仍缺即 STOP；不得因名称存在就默认 `main`/`master`。

`pr_merge_policy` 先继承已有值；无值时，有外部 review bot 证据则 `reviewed-bot`，否则 `reviewed-auto`。仅调用方书面 opt-in 才推荐 `owner-gated`。值与证据写入 `## Decisions`（`source: autonomous ranking`），不询问例行确认。

## Direction constraint and anti-patterns

有自由文本 direction 时先过滤/重排，但仍须 repo 证据；不可调和冲突记 Blocked。禁止无 opt-in 运行、跳过 rationale、静默默认分支、把 disposition 当用户批准、强制 interactive scale cap、把过程工作计入 budget。
