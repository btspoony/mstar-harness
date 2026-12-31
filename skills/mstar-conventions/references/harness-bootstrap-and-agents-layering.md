# Harness 初始化与 `AGENTS.md` 分层策略（Morning Star）

> **Load order**：`mstar-conventions` 为 Layer 3 独立方法，按需加载；仅涉及 lifecycle/authorization 冲突时再读 `mstar-harness-core`。

## 目标

给新仓提供一套可复制的启动方式，确保：

- 文件原生 run ledger（`{RUNS_DIR}`）、authored plan、review bundle 与 `{HARNESS_DIR}/evidence/` 各有唯一落点；issues/milestones 与 GitHub/Linear binding 按 collaboration（`local`/`mirror`）或 bound provider（`remote`）边界归位；
- 三层记忆（`planboard.md` / `{NOTES_DIR}` / collaboration lane）与 tracked 四层语料（knowledge / specs / ADR / decisions）分层清晰；
- 根规则与 harness 规则不互相覆盖；目录级 `AGENTS.md` 只承载增量边界，不变成重复手册。

## Bootstrap 最小步骤

1. **Bootstrap 唯一路径 = `mstar harness init` + `mstar store upgrade --operator <name>`**：`mstar harness init` scaffold 创建固定 `{HARNESS_DIR}`（`<repo-root>/.mstar/`，整体 gitignored）下的进程目录（`plans/` / `iterations/` / `sdd/` / `reviews/`）与 `{NOTES_DIR}`（默认 `notes/`），写入仓库根 tracked `.mstarc`（只写与默认不同的 corpus / 子目录键，含可选 `decisions_dir` 与 `design_system_check`，不写 `harness_dir`），并按解析结果创建 tracked 四层语料 `.agents/knowledge|specs|adr|decisions`（`{ADR_DIR}` 种子 README + 两个模板 + 四个桶目录）。
2. **Collaboration lane**：`mstar store upgrade --operator <name>` 推进已存在 collaboration lane 的 schema ladder；当本 scope 尚无协作权威时创建 ACTIVE lane（user-level `~/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`，按仓库远端身份定位）。它从不创建或导入执行态数据库。run ledger 无需预激活，由 `mstar run init` 在 `{RUNS_DIR}/<run-id>/` 落盘 `ledger.json` / `ledger.md`。协作库缺失时 issue/milestone 命令拒 `collaboration.not-initialized`（exit `1`），运行 `mstar store upgrade --operator <name>` 后重试；备份与恢复用 `mstar store backup` 与 `mstar store collaboration restore`。
3. **per-plan SDD 子目录**：`{SDD_DIR}`（`sdd/<plan-id>/`）由 `mstar-sdd` 流程直接按需创建（`sdd/` 根已由 scaffold 建好）。`runs/` 与 `evidence/` 分别由 `mstar run` 与 `mstar verify` 按需写入，位于 `{HARNESS_DIR}` 内随根整体忽略。
4. 项目根 `.gitignore` 具备 canonical snippet（`mstar harness init` 已按作者所有规则处理；完整契约 → `references/git-tracking-and-gitignore.md`）。
5. 可选：为 `{ITERATION_DIR}` / `{KNOWLEDGE_DIR}` 补导览 `README.md`（散文，无登记义务）；内容边界见 `mstar-conventions` SKILL.md、`mstar-doc-corpus` 与 `mstar-artifacts/references/knowledge-and-designs.md`。
6. 确认 `.agents/AGENTS.md`（harness 规则；**tracked**）：可复述 `{HARNESS_DIR}`、`{PLAN_DIR}`、`{RUNS_DIR}`、`{ITERATION_DIR}`、`{KNOWLEDGE_DIR}`、`{SPECS_DIR}`、`{ADR_DIR}`、`{DECISIONS_DIR}` 与 `docs/` 分工。它是唯一被跟踪的 harness 规则文件位置——`.mstar/` 整体被忽略。
7. 校准根 `AGENTS.md`：只保留仓库级长期约束，显式引用 `.agents/AGENTS.md` 作为 harness SSOT。
8. 仅在确有稳定边界时新增目录级 `AGENTS.md`（如 `contracts/`、`gateway/`、`sdk/`）。

**程序化路径**：`mstar harness init [path] [--decisions] [--refresh-skills]`（cwd）调用 engine `scaffoldHarness` 完成步骤 1、4、6（`--decisions` 建 decisions 种子/router；`--refresh-skills` 覆盖静态 `.agents/skills` 模板，拒 symlink）—— 写 `.mstarc`、建进程目录与 tracked 语料、收敛 canonical `.gitignore`、写 `.agents/AGENTS.md`（已存在则跳过）；随后 `mstar store upgrade --operator <name>` 完成步骤 2 lane 建立/升级。两者幂等，重跑只补缺失件。步骤 3 的 per-plan 子目录与步骤 5、7、8 按需处理。

**根与布局键契约**：scaffold 与路径解析固定 `<repo-root>/.mstar`。`.mstarc` 的 `harness_dir` 键解析后**忽略**；`project_dir` 键以 `harness.layout-key-retired` 拒绝并给出 recovery。`.mstarc` 已有键永不覆盖（仅缺失时写入）；`mstar harness init --decisions` 缺失时回填有效 regular `.mstarc`（保留 EOL/既有键，跳过 symlink）。

**gitignore 归一化契约**：scaffold 对默认布局的根 `.gitignore` 做收敛（分区、去重冗余宽规则、错位主宽规则前移、补齐 canonical negation 顺序），保证 tracked 结果（AGENTS/knowledge/specs）不因错序 fence 被忽略，且用户针对性规则的字面意图最后生效；每次变更均在 scaffold 输出中报告。

## Git 跟踪策略（进程 vs 结果）

**原则**：进程留在本地；结果与团队共享。完整规则与 canonical `.gitignore` snippet → **`references/git-tracking-and-gitignore.md`**。

| 类别 | 默认 tracked | 默认 gitignored |
|------|--------------|-----------------|
| 布局声明 | `.mstarc`（仓库根，corpus / 子目录键） | — |
| 结果（跨 clone handoff） | `.agents/AGENTS.md`、`{KNOWLEDGE_DIR}/**`、`{SPECS_DIR}/**`、`{ADR_DIR}/**`、`{DECISIONS_DIR}/**` | — |
| 进程（run ledger 与三层记忆本地层） | — | `{HARNESS_DIR}` 整体：`runs/`（`{RUNS_DIR}`，含 `ledger.json`/`ledger.md`/`merge.lock`）、`evidence/`、`plans/`、`iterations/`、`sdd/`、`reviews/`、`notes/`（`{NOTES_DIR}`）、`planboard.md`、`archived/` |

跨 clone 须持久的决策或经验：经 **`mstar-knowledge`** 提升入 `{KNOWLEDGE_DIR}/`、写入 `{SPECS_DIR}/` / `{ADR_DIR}` / `{DECISIONS_DIR}`，或记入 tracked `.agents/AGENTS.md`。跨 clone 须共享的 open findings 用 `mstar issue add` 记入 collaboration lane（或 `mstar issue-sync` 同步），**勿**默认 `git add` `plans/` 或 `runs/`。

## 三层 `AGENTS.md` 职责切分

### 根 `AGENTS.md`（项目层）

- 放：仓库身份、技术边界、构建/测试接口、安全与分支策略、规格路由表。
- 不放：动态状态、当前批次进展、R# 明细、单次审查结论。

### `.agents/AGENTS.md`（harness 层）

- 放：`{HARNESS_DIR}`/`{PLAN_DIR}`/`{RUNS_DIR}`/`{ITERATION_DIR}`/`{KNOWLEDGE_DIR}`/`{SPECS_DIR}` 契约、`docs/` 与 harness 子树内容边界、状态推进门禁、流程内验证与审查对齐规则、issue 捕获边界。
- 不放：语言/框架编码细节、业务模块实现约束。

### `<subdir>/AGENTS.md`（边界层）

- 放：该目录独有的边界、禁区、接口命令与升级触发。
- 不放：根级通用规则复写、harness 全量规则拷贝。

## 分目录 `AGENTS.md` 创建准入

仅当满足任一条件时创建：

- 目录具备独立风险模型（如链上合约 vs 网关服务）；
- 目录有单独发布面或对外 API 面；
- 目录有稳定且长期存在的专属约束（构建、依赖、数据/安全边界）。

若仅是代码组织而无新增约束，不创建目录级 `AGENTS.md`。

## 推荐模板骨架（目录级）

```markdown
# AGENTS.md — `<dir>/`

## Source Priority
1. Current user instruction
2. Root `AGENTS.md`
3. This file
4. `.agents/AGENTS.md`

## Boundary Rules
- ...

## Build & Test (interface)
- ...

## Escalation Triggers
- ...
```

## 反模式与修正

- 反模式：在根 `AGENTS.md` 维护当前计划进展与 commit 列表。  
  修正：用 `mstar run track` 更新 run ledger track 状态，用 `mstar issue` 记录 open findings，短期指针放 `planboard.md`。

- 反模式：每个子目录复制一份完整 harness 规则。  
  修正：保留一行引用 `.agents/AGENTS.md`，仅写本目录增量约束。

- 反模式：目录级规则未声明 Source Priority，冲突时不可裁决。  
  修正：统一四级优先级模板并在每个目录级文件开头声明。
