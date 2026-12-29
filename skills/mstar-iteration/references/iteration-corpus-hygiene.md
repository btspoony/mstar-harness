# Iteration corpus hygiene（writing-specialist · §1.6）

在 PM 草稿、产品编辑与可选 architect 轮次之后运行；writing-specialist 若被选中须最后收口。未选中时 PM 核查同一清单。

## Scope

| Path | Rule |
|------|------|
| `{ITERATION_DIR}/<id>/**` | 只处理本轮受影响的 prototypes/guides/specs、compass/plan links、draft-vs-locked 与设计基线 |
| 直接相关 `{KNOWLEDGE_DIR}/` | 只纠错/归档既有引用；不新增 knowledge、不全库扫描 |
| `{SPECS_DIR}/` | Phase 1 不写；Phase 3 提升 |
| `{KNOWLEDGE_DIR}/` 新文档 | 禁止；归各 plan `Done` 后的 `mstar-knowledge` |

## Corrections and links

1. 错置 specs 草案移回 `<id>/specs/`，在 README 记 `Promotion candidate:` 供 close 盘点；误标为 spec/knowledge 的 prototype/feedback 移回 `prototypes/` 并恢复基线链接。
2. 核对 compass 与受影响 plan 指向当前 prototype path/revision，确认或 autonomous disposition 真实；visual criteria 在 `Prototype revision` 命名确认 revision，nonvisual 为 `N/A`。实质变更回 Phase 1 §1.2.5。
3. 使用既有 `iteration_refs`；不用 `primary_spec`/`spec_refs` 挂 prototype。README 是可选散文，不是登记表。
4. 检查全部 §1.3 markers 与 Open Questions：技术缺口交 PM 重选角色，产品缺口留 PM；不得静默删除或转派以逃避轮次。

## Done signals

- Prototype 与 specs 分离，当前 revision/disposition 与验收基线、compass/plan 链接一致。
- Package specs 的 draft/locked 状态清楚；lock 前无 specialist markers 或阻塞问题。
- 错置内容已按 package/knowledge 边界纠正；本轮无新增 `{KNOWLEDGE_DIR}/`。
- Close 只提升 specs/ADR；knowledge 已随各 plan `Done` 处理。
