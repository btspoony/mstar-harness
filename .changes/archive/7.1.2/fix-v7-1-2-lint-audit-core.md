---
category: Fixed
packages: root
---

- **Lint declaration doc-comment exemption:** `mstar lint --type code` now exempts declaration doc comments by language: Rust `///`, `//!`, `/*! ... */` and `/** ... */` before declarations; TypeScript/JavaScript `/** ... */` before `@Decorator`-prefixed `export` and exported type/interface/class members; Java/Kotlin/Swift `/** ... */` after annotations before `public`/`open`/`internal` declarations plus Swift `///`. Local doc blocks and plain statements still report `unclassified comment`.
- **Override settlement audit:** `mstar audit override-review` records append-only settlements; settled override/note receipts no longer count as pending in `audit health` and `audit drift --include-decisions`, while new or revised receipts still warn and historical `owner-decisions.md` content stays unchanged.
- **Markdown scan single-read:** `mstar lint --type markdown [--wrap]` retains source text only for selected sources, reuses the link-scan text for version-pin and paragraph-wrapping checks, and opens each selected source once.
- **Issue-sync drift help:** `issue-sync ingest` help and drift reports state that content drift is informational only and is repaired by changing the local issue content so `issue-sync pending` computes and pushes a new payload hash.
- **PR review suggestion comment:** clarified the inline suggestion-folding rationale in `pr review post` without changing behavior.
- **Path tests split:** split the oversized engine path contract test file into focused suites with no test or assertion loss.

<!-- CN -->
- **Lint 声明级文档注释豁免**：`mstar lint --type code` 现按语言豁免声明级文档注释：Rust `///`、`//!`、`/*! ... */` 与声明前的 `/** ... */`；TypeScript/JavaScript `@Decorator` 后的 `export` 及导出的类型/接口/类成员 JSDoc；Java/Kotlin/Swift 注解后 `public`/`open`/`internal` 声明前的 `/** ... */` 及 Swift `///`。局部文档块与普通语句仍报 `unclassified comment`。
- **Override 核销审计**：`mstar audit override-review` 以追加方式记录核销；已核销的 override/note 回执不再计入 `audit health` 与 `audit drift --include-decisions` 的待审项，新或修订回执仍会告警，历史 `owner-decisions.md` 原文保持不变。
- **Markdown 扫描单次读取**：`mstar lint --type markdown [--wrap]` 仅对选中源保留原文，version-pin 与段落换行检查复用链接扫描文本，每个选中源只打开一次。
- **issue-sync drift 帮助**：`issue-sync ingest` 帮助与 drift 报告明确说明内容 drift 仅作信息提示，修复方式是修改本地 issue 内容，使 `issue-sync pending` 计算并推送新的 payload hash。
- **PR review suggestion 注释**：澄清 `pr review post` 内联 suggestion 折叠逻辑的注释，不改变行为。
- **路径测试拆分**：将超大的引擎路径契约测试文件拆分为多个聚焦测试套件，测试与断言零丢失。
