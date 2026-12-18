---
iteration_id: iter-fixture-empty
start_date: 2026-07-01
status: active
iteration_base_branch: main
target_branch: main
plans: []
---

# Empty-plans compass

Golden fixture for the template's shipped `plans: []` empty flow array — the
parser must produce an EMPTY ARRAY (not null). Expected doc in `golden.json`
under `empty-plans.md`.
