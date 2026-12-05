---
category: Removed
packages: root,commands,dsh
---

- Removed the **unused bindings left after the v5.3.0 refactors**: seven import specifiers in the UI overview view-model (`IterationDTO`, `IterationGateStep`, `gateStepPosition`, `gateSteps`, `GateStepId`, `GateStepPosition`, `iterationGateStep`) and the unused `n` parameter of the zh `plansLabel`, the dead `resolvedGeneration` local in the commands `local` family with the unused `call` / `field` parameters of `rowNext` and `redact`, `selectionErrorState`'s unused `harnessDir` parameter in the dsh catalog, and the dead `corpusGroups` / `started` locals in the judgment evaluator. Call sites updated; no behaviour changes.

<!-- CN -->
- 清理 **v5.3.0 改造后遗留的无用绑定**：UI overview 视图模型的七个导入项（`IterationDTO`、`IterationGateStep`、`gateStepPosition`、`gateSteps`、`GateStepId`、`GateStepPosition`、`iterationGateStep`）与 zh `plansLabel` 未使用的 `n` 形参，commands `local` family 中已死的 `resolvedGeneration` 局部量以及 `rowNext`、`redact` 未使用的 `call` / `field` 形参，dsh catalog 中 `selectionErrorState` 未使用的 `harnessDir` 形参，以及 judgment 评测器里已死的 `corpusGroups` / `started` 局部量。调用点已同步，行为不变。
