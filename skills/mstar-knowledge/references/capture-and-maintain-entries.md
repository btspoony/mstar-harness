# Knowledge capture and maintain entry points

## When to use / Skip

**Capture — use**: 每个 development plan `Done` 后（迭代行与独立 plan 相同，见「Integration with mstar lifecycle」）；任何非平凡问题解决后（独立触发，紧急情况同样适用）；重大 bug 修复后。

**Capture — skip**: 自检 ≤2 Yes；Q5 高重叠（更新已有而非新建）；纯机械工作（格式化、依赖升级、typo）；问题未经验证。每个 development plan 的 disposition 义务不因跳过结晶而消失——结晶跳过时以 reasoned `skipped` 记录在该 plan 的 `## Review Gate Summary`（独立 plan 另记 `delivery.compound`，见「Integration with mstar lifecycle」）。

### Owner feedback

When the human owner (operator/user, not the coordinator seat or a review bot) merges, closes, or comments on a submitted PR and states a preference or rule reaching beyond that PR, run an owner-feedback disposition. Examples include a reusable close reason, an "always/never", or a correction to recurring code, description, or evidence shape. An unmerged close also triggers durable tracking of any earlier owner-feedback knowledge edit on the delivery branch that did not reach the target branch; the owner need not restate it.

Use the Capture steps below in **Lightweight** mode; report `created` / `updated` with the knowledge path, or `skipped` with a reason in the coordination response. Prefer updating the document that already covers the point (Q5 overlap); deduplicate, and rewrite a contradicted rule instead of adding a competing one. Apply the standing-owner-rule exception in `references/compound-workflow.md` § 决策矩阵; feedback that only fixes that PR is `skipped`.

Write to the delivery branch while the PR is open. After merge/close, the PM creates or links a durable tracking item in the same round and returns its link, recording the owner rule and intended knowledge path for the next tracked change through ordinary delivery even when no follow-up work exists yet. With an active store, use `mstar-collaboration` § Issue capture; without one (including a staged store), use a host tracking item only if the selected `mstar-host` adapter documents an authorized tracking verb. Otherwise report **not tracked** with cause and recovery below; do not invent a host write or attempt a store write.

If no authorized tracker is available or the write fails, report **not tracked** with the actual cause and recovery: restore access to a documented host tracking verb and retry; for a fresh workspace, bootstrap via `mstar harness init` + `mstar store init` (`mstar-artifacts/templates/README.md`); for a workspace whose only leftovers are execution-era files (`status.json`, workflow snapshots), retire them with `mstar store init --discard-legacy` (`mstar-artifacts/references/plan-workflow-lifecycle-contract.md` § Migration and history); for a staged store, the authorized cutover ops task activates the reviewed final apply receipt via `mstar store activate --manifest <path> --operator <name>`, satisfying the verified-backup and consumer-attestation prerequisites in `mstar-use-cli/references/status-and-registers.md` § Store lifecycle: migration, activation, retirement. Retry store capture only after activation succeeds. Never report an unwritten item as successfully tracked. This event-driven entry reopens no Done row or closed workflow, amends no Review Gate Summary, and does not change per-plan Capture timing.

**Maintain — use**:

| Trigger | Example |
|---------|---------|
| Capture Phase 7 flag（本 skill，`## Workflow — Maintain`） | "Two docs cover N+1 queries — consider refresh" |
| Scheduled maintenance | "It's been a quarter, let's audit knowledge" |
| Domain refactored | After a major module rewrite |
| Explicit user request | `/pm` + "audit the knowledge docs" — Maintain runs as this skill `## Workflow — Maintain` |
| **Project knowledge bootstrap** | No/stale/partial `STRATEGY.md`, `CONCEPTS.md`, or `{KNOWLEDGE_DIR}` — see 「Bootstrap vs refresh」 |

**Landing here mid-plan**: before a plan's `Done`, per-plan capture is not due — continue the assigned work; Owner feedback above is a separate event-driven entry. One bounded exception: when current work hits the Capture Phase 2 overlap condition (an existing doc already covers the ground), **update that doc** (add `last_updated`) rather than deferring to a Maintain audit; that single-doc update is Capture-phase behaviour, not a licence to start a Maintain library sweep. A full Maintain audit (inventory → five outcomes → document-placement check) runs only from its own entries above.
