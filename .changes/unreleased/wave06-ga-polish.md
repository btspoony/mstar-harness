---
category: Changed
packages: root, engine, cli, commands
---

- **Resume and review contracts:** `mstar sdd resume --help` now states one omitted-policy behavior matching the implementation; scalar `review_risks: none` and `review_handoffs: none` validate, and a progress row that pairs `review mode: none` with a non-empty `review:` pointer no longer counts as complete under omitted, `selected`, or `none` policies — resume reports the unit as a gap.
- **Delegation validation:** an explicit empty `delegation_reasons: []` now refuses with `assignment.field.delegation-reasons-empty` and named recovery instead of silently selecting a delegation decision.
- **Push-check coverage:** `iteration push-check --pr` fixtures now cover the wrapped `gh api check-runs` response (`{ check_runs: [...] }`) for both clear-scan and active-inspector blocker verdicts without network access.
- **Execution observation shape change:** the dashboard execution observation now publishes only `{ asOf }`; `storeId`, `epoch`, and `revision` are no longer published, and the unavailable form stays `{ asOf: null, code }`. CLI paged-read consistency compares collaboration identity and revision, document token, projection state, and unavailable execution codes, but not per-page execution timestamps.
- **Documentation provenance:** `docs/specs/tooling/model-cohort-evidence.md` now records its Alpha 4/5 telemetry by observed source class and keeps every recorded number and limit, without tracked citations to local scratch run directories.

<!-- CN -->
- **恢复与评审契约：** `mstar sdd resume --help` 现统一说明省略 `--task-review` 时的逐行策略并与实现一致；标量 `review_risks: none` 与 `review_handoffs: none` 通过校验；同时含 `review mode: none` 与非空 `review:` 指针的进度行在省略、`selected`、`none` 三种策略下均不再计为完成，恢复检查将其列为缺口。
- **委托校验：** 显式空数组 `delegation_reasons: []` 现以 `assignment.field.delegation-reasons-empty` 拒绝并给出指定恢复方式，不再静默落入委托决策。
- **push-check 覆盖：** `iteration push-check --pr` 测试夹具现覆盖包装后的 `gh api check-runs` 响应（`{ check_runs: [...] }`），在无网络下同时验证干净扫描与活跃评审拦截两种裁定。
- **执行观测结构变更：** 仪表盘执行观测现仅发布 `{ asOf }`，不再发布 `storeId`、`epoch` 与 `revision`，不可用形态保持 `{ asOf: null, code }`；CLI 分页读取一致性比较协作身份与修订号、文档令牌、投影状态及执行不可用代码，但不比较逐页执行时间戳。
- **文档溯源：** `docs/specs/tooling/model-cohort-evidence.md` 的 Alpha 4/5 遥测现按观测来源类别记录，保留所有已记录数值与限制，不再在受跟踪文本中引用本地临时运行目录路径。
