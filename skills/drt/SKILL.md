---
name: drt
description: "Direct work entry: one View completes one bounded unit and ends, with no PM, plan row, Done, QC tri-review or delivery chain. Use when the user wants a bounded request executed directly (audit, review, cleanup, governance pass, docs, harness text) without iteration or multi-plan orchestration."
---

# drt（direct entry）

## Entry

- Work mode: `direct` — sub-kind set by the request (`read-only` / `writable` / `verification`)
- View: routed under Decision Rules
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `mstar-roles` (role selection only) → the View's `references/<role>.md` → the owning method skill
- Authority: read-only report / tracked writes inside the declared scope / authorized environment checks
- Exit: the Mode's artifact; no Done, plan row or QC seat
- Escalation: `pm` for a single plan or hotfix, `/iteration-start` for multi-plan or iteration work

## Load Order

The Boot chain above; Mode/View/Authority/Exit semantics and exit templates live in **`mstar-harness-core/references/entry-contract.md`**.

## Decision Rules

Route by request shape: UI → `frontend-dev`; backend or general implementation → `fullstack-dev`; architecture or a decision record → `architect`; read-only audit or review → `code-reviewer`; ops or end-to-end checks → `ops-engineer`; documentation and prose → `writing-specialist`; harness prompt or skill text → `prompt-engineer`.

This session is the owner: it never becomes a coordinator and dispatches no second role seat. Work outside the declared scope, or needing a plan, iteration or delivery chain, stops there and names the lead entry.

## Workflow

Load the View reference and its method skill → execute the bounded unit under that View → publish the Mode's exit artifact → stop.

## Evidence

The read-only report, the `AC | Evidence | Result` table with a real check per AC (writable units publish the AC list before the first edit), or the verification evidence report.

## References

Role identity and presets → **`mstar-roles`**; direct work-mode contract → **`mstar-harness-core/references/entry-contract.md`**.
