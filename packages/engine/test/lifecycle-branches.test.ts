import { expect, test } from "bun:test";
import { collectActiveLifecycleBranches } from "../src/domains/workflow/lifecycle-branches.js";

test("ownership includes retained tracks and excludes base/target anchors", () => {
  expect(collectActiveLifecycleBranches([
    {
      id: "wf-a",
      branch: { base: "main", target: "release" },
      plans: [{ id: "plan-a", metadata: { working_branch: "feature/retained", track_branches: ["feature/track", "feature/a", "", null] } }],
    },
  ])).toEqual([
    { branch: "feature/track", workflowId: "wf-a", planId: "plan-a" },
    { branch: "feature/a", workflowId: "wf-a", planId: "plan-a" },
    { branch: "feature/retained", workflowId: "wf-a", planId: "plan-a" },
  ]);
});

test("ownership returns plan branch provenance, never anchors, and keeps anchor-less main-valued rows factual", () => {
  expect(collectActiveLifecycleBranches([
    {
      id: "wf-anchors",
      branch: { base: "main", target: "release" },
      plans: [{ id: "plan-feature", metadata: { working_branch: "feature/plan", track_branches: ["feature/track"] } }],
    },
    {
      id: "wf-anchorless",
      branch: {},
      plans: [{ id: "plan-main", metadata: { working_branch: "main" } }],
    },
  ])).toEqual([
    { branch: "feature/track", workflowId: "wf-anchors", planId: "plan-feature" },
    { branch: "feature/plan", workflowId: "wf-anchors", planId: "plan-feature" },
    { branch: "main", workflowId: "wf-anchorless", planId: "plan-main" },
  ]);
});

test("missing workflow ids remain absent instead of fabricating owner provenance", () => {
  expect(collectActiveLifecycleBranches([{ plans: [{ id: "plan-main", metadata: { working_branch: "feature/legacy" } }] }])).toEqual([
    { branch: "feature/legacy", workflowId: null, planId: "plan-main" },
  ]);
});
