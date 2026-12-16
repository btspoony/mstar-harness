---
category: Changed
packages: root, engine, commands, omp
---

- `mstar sdd exec` now reads the host-published remaining capacity from `MSTAR_RUN_CAPACITY` (`{limitId, remaining, unit, measurementSource}`): a valid value is reported in the run context (`run.context.capacity.supported: true`) and a remaining at or below zero classifies the run as `capped` under `host-context-window`; an unset variable keeps the unsupported disclosure and an invalid value is refused as `sdd.exec.run-capacity-invalid` before any child starts.
- The omp coordinator extension publishes `MSTAR_RUN_CAPACITY` from the host's context usage on shell calls (no valid reading → no prefix; `MSTAR_RUN_ORIGIN` remains unsupported on omp).
- `RUN_LIMITS` entries now state `observableOutcome` and `enforcement` (`engine` or `external`); the catalog adds `host-context-window`, `pr-review-tier-caps` and `skill-eval-unit-timeout` (naming their owning symbols, without copying thresholds), and `dispatch validate` projects the new fields in `runLimits`. `limitRecord` refuses externally enforced ids.
- Updated the `mstar-harness-core` run-outcome reference and the omp row of `mstar-host`'s host-quirks.

<!-- CN -->
- `mstar sdd exec` 现从 `MSTAR_RUN_CAPACITY`（`{limitId, remaining, unit, measurementSource}`）读取宿主发布的剩余容量：合法值在 run context 中报告（`run.context.capacity.supported: true`），剩余量小于等于零时把该 run 归类为 `host-context-window` 下的 `capped`；未设置时保留 unsupported 披露，非法值在任何子进程启动前以 `sdd.exec.run-capacity-invalid` 拒绝。
- omp coordinator 扩展在 shell 调用上按宿主 context 用量发布 `MSTAR_RUN_CAPACITY`（无合法读数则不加前缀；`MSTAR_RUN_ORIGIN` 在 omp 上仍为 unsupported）。
- `RUN_LIMITS` 条目现声明 `observableOutcome` 与 `enforcement`（`engine` 或 `external`）；目录新增 `host-context-window`、`pr-review-tier-caps` 与 `skill-eval-unit-timeout`（只引用 owning 符号，不复制阈值），`dispatch validate` 在 `runLimits` 中投影新字段；`limitRecord` 拒绝外部强制执行的 id。
- 同步更新 `mstar-harness-core` 的 run-outcome 引用与 `mstar-host` host-quirks 的 omp 行。
