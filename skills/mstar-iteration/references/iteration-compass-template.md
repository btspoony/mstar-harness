# Iteration Compass Template

复制到 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md`。Compass 是 authored 叙事/状态镜像；run/track/landed 事实以 `{RUNS_DIR}/<run-id>/ledger.json` 与 Git 为准。`status` 在 Phase 1 为 `active`，§1.6 lock 后为 `locked`，Phase 3 完成后为 `completed`。

```markdown
---
iteration_id: <id>
start_date: YYYY-MM-DD
status: active
iteration_base_branch: <branch-or-ref>
target_branch: <branch>
pr_merge_policy: <reviewed-auto | reviewed-bot | owner-gated>
plans: []
---

# <iteration-id> Delivery Compass

## Scope
- <spec point>

## Decisions
| # | Decision | Rationale | Source |
|---|----------|-----------|--------|
| D1 | <decision> | <why> | user instruction / autonomous ranking |

## Open Questions
| # | Question | Owner | Blocking? |
|---|----------|-------|-----------|
| Q1 | <question> | architect / writing-specialist / PM | Yes / No |

## Prototype baseline
- Retained prototype: <prototypes/ path and revision>
- Disposition: <owner confirmation of this revision, or autonomous rationale; N/A for nonvisual>
- Acceptance baseline: <confirmed revision, or N/A>

## Plans
| plan_id | Name | Status | Notes |
|---------|------|--------|-------|
| <id> | <name> | Todo | |

Status: `Todo` / `InProgress` / `InReview` / `Done` / `Blocked`.

## Milestones
| Milestone | Target date | Status |
|-----------|-------------|--------|
| Spec freeze | YYYY-MM-DD | pending |
| Validation complete | YYYY-MM-DD | pending |
| Iteration close | YYYY-MM-DD | pending |

## Acceptance Criteria
- <iteration-level criterion>

## Non-Goals
- <exclusion> — <reason>

## Roadmap Position
- Current iteration：<delivery>
- Next iteration：<content>；触发条件：<condition>；owner：<who>

## Delivery Branch Policy
| Field | Value |
|-------|-------|
| iteration_base_branch | <run base> |
| target_branch | <run target> |

## PR stack
| # | Accountable plan | Repo / PR | Branch refs | Base → head | Build | Readiness | Size | Merge / landed evidence |
|---|---|---|---|---|---|---|---|---|
| s1 | <plan-id> | <owner>/<repo> #<n> | <layer> ← <predecessor> | <sha> → <sha> | pass (<command>) | reviewing / ready / landed | <band + assessment> | <PR merge + run land evidence> |

## Risk Register
| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| <risk> | Low/Med/High | Low/Med/High | <mitigation> |

## Quality Gate Summary
| plan_id | Validation / review decision | PM Acceptance (activated only) | Residuals | Durable summary |
|---------|---------------------------|--------------------------------|-----------|-----------------|
| <id> | Approve / residuals / Request Changes / N/A | pm-acceptance / N/A | none / issue ids | <plan path#summary> |

## Corpus Promotion Summary
- Promoted specs / ADRs：<paths or N/A>
- Plan compound dispositions：<plan-id: created/updated/skipped (reason)>

## Iteration Retrospective (minimal)
- 做得好的：
- 可改进的：
- 下迭代建议：
```

## Fields guide

- Phase 1 必填 identity、scope、base/target、`pr_merge_policy`、plans、acceptance、non-goals、decisions、open questions（无则 `None`）与 prototype baseline（非 visual 可 `N/A`）。Lock 前记录 architect/writing-specialist 选/省理由，清 markers，设 `status: locked`。
- Phase 2 同步 `## Plans`；layer push 前写 `## PR stack` 的 base/head/build/size，landing 后补 merge 与 `mstar run land` 证据。
- Phase 3 写 `completed` + `end_date`，填 validation、激活时 PM Acceptance、residual issues、promotion 与 retrospective；单层 merge 不是完成。
- `pr_merge_policy` 不默认；授权归 `mstar-delivery/references/pr-delivery.md`。只写 package 内 compass。
