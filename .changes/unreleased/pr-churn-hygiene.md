---
category: Changed
packages: root
---

- **PR delivery churn guards (#1210):** `pr-delivery.md` now bans close-and-reopen / replacement PRs without explicit human owner approval, requires a cross-commit check-runs Push gate, defines a 3-step in-place bot recovery with a >20 minute STOP/Blocked escalation, and adds the pre-PR local gate before the first `gh pr create`.

<!-- CN -->
- **PR 交付 churn 防护（#1210）：** `pr-delivery.md` 现禁止未经人类 owner 明确批准关闭并重开 / 另开替代 PR，要求跨 commit 的 check-runs Push gate，定义 bot 原地恢复 3-step 协议与超过 20 分钟 STOP/Blocked 升级界限，并在首次 `gh pr create` 前加入 pre-PR local gate。
