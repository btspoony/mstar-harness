---
iteration_id: iter-fixture-delivery
# boot-time steering compass (comment lines are skipped)
start_date: 2026-08-08

end_date: 2026-08-14
status: active
iteration_base_branch: main
target_branch: main
owner: "some one"
plans:
  - plan-00000808-dsh-seams-bundle
  - plan-00000808-other
---

# iter-fixture-delivery Delivery Compass

Golden fixture for the flat-frontmatter parsers: scalar keys (dates, bare
strings, quoted values), blank/comment lines, and the `plans:` block list
(optionally indented `- item` lines). The expected parsed doc lives in
`golden.json` under the same key — both the CLI parser and the dsh mirror
assert against it.
