/**
 * Engine workflow module — v3 workflow snapshot schema (`workflows/<id>/snapshot.json`),
 * lifecycle status enum and validator invariants. The legacy documents are
 * read-only migration sources: no whole-rewrite file writer exists.
 *
 * Spec sources (each test cites the plan/brief section it enforces):
 * - Snapshot schema (final): plan .md` Task 2 —
 *   `schema_version: 1` (snapshot-own; `version` stays the root-file
 *   discriminator), `id`/`type`/`status` enums, `started_at`/`ended_at?`/
 *   `updated_at`, `phase?`, `plans[]` (legacy PlanRow verbatim — unknown row
 *   fields preserved, never re-bucketed), `execution_policy?` (first-class,
 *   accepted-but-opaque keys), `integration_merge_lease?` (top-level),
 *   `branch?`/`delivery_worktree_path?`, `legacy_metadata?`, `compass_ref?`.
 * - Integration worktree path — the canonical snapshot member is
 *   `delivery_worktree_path`; the v1 `control_worktree_path` key is rejected
 *   by the validator (`workflow.snapshot.retired-worktree-path`).
 * - Terminal invariants: terminal set = `completed|failed|stopped` ⇒
 *   `ended_at` is present and `integration_merge_lease` is absent.
 * - Integration-mutex shape delegation: `validateIntegrationMergeLease`
 *   (`packages/engine/src/domains/workflow/workflow.ts`).
 * - `WORKFLOW_SNAPSHOT_FILE = "snapshot.json"` names the legacy document.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { GateResult } from "../src/kernel/core.js";
import {
  consultDeliveryEvidence,
  deliveryCompoundWarnings,
  deliveryBranchOf,
  deliveryEvidenceViolations,
  derivePlanRegistration,
  validateWorkflowSnapshot,
} from "../src/domains/workflow/workflow.js";
import { PlanPathError } from "../src/domains/workflow/plan-path.js";
import { createFsStore, setArtifactStore } from "../src/domains/workflow/store.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}
afterEach(() => {
  setArtifactStore(undefined);
});


function violationsOf(result: GateResult): string[] {
  return result.violations.map((v) => v.code);
}

function expectViolations(result: GateResult, ...codes: string[]): void {
  expect(result.ok).toBe(false);
  for (const code of codes) expect(violationsOf(result)).toContain(code);
}

/** Verbatim legacy plan row (status.json v1 shape — every field stays on the row). */
function legacyRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "20260808-slice1-engine-foundation",
    plan_id: "20260808-slice1-engine-foundation",
    file: ".mstar/plans/20260808-slice1-engine-foundation.md",
    title: "Engine foundation slice 1",
    status: "Done",
    owner: "@fullstack-dev",
    progress: 100,
    created_at: "2026-08-08",
    updated_at: "2026-08-08",
    done_at: "2026-08-08",
    task_commits: ["242929a"],
    merge_commit: "bffefbd",
    notes: ["slice 1 closed"],
    metadata: { findings_cleanup: "zero-residual" },
    ...overrides,
  };
}

/** Valid terminal iteration snapshot (compass ref + execution_policy + verbatim rows). */
function validSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    id: "00000819-workflow-engine-core",
    type: "iteration",
    status: "completed",
    started_at: "2026-08-19T00:00:00Z",
    ended_at: "2026-08-19T12:00:00Z",
    updated_at: "2026-08-19T12:00:00Z",
    phase: "iteration-close",
    plans: [legacyRow()],
    execution_policy: { plan_parallelism: "serial", worktree_mode: "feature-worktree", push_policy: "manual" },
    branch: { base: "main", target: "main" },
    delivery_worktree_path: "/tmp/mstar-fixture/harness",
    compass_ref: "iterations/00000819-workflow-engine-core/delivery-compass.md",
    ...overrides,
  };
}


function omit(key: string): Record<string, unknown> {
  const { [key]: _dropped, ...rest } = validSnapshot();
  return rest;
}

describe("validateWorkflowSnapshot — schema basics", () => {
  test("valid terminal iteration and active plan snapshots pass", () => {
    expect(validateWorkflowSnapshot(validSnapshot())).toEqual({ ok: true, violations: [] });
    const active = validSnapshot({
      type: "plan",
      status: "running",
      ended_at: undefined,
      plans: [
        legacyRow({
          status: "InProgress",
          metadata: {
            worktree_path: "/tmp/mstar-fixture/harness/.worktrees/00000819-workflow-engine-core",
            working_branch: "feature/00000819-workflow-engine-core",
          },
        }),
      ],
      integration_merge_lease: {
        holder: "Main",
        claimed_at: "2026-08-19T00:00:00Z",
        plan_id: "00000819-workflow-engine-core",
        source_branch: "feature/00000819-workflow-engine-core",
        target_branch: "spec_integration_branch",
      },
    });
    expect(validateWorkflowSnapshot(active)).toEqual({ ok: true, violations: [] });
  });

  test.each<[string, unknown, string]>([
    ["null root", null, "workflow.snapshot.invalid"],
    ["string root", "nope", "workflow.snapshot.invalid"],
    ["array root", [], "workflow.snapshot.invalid"],
    ["missing schema_version", omit("schema_version"), "workflow.snapshot.missing-schema-version"],
    ["schema_version !== 1", validSnapshot({ schema_version: 2 }), "workflow.snapshot.invalid-schema-version"],
    ["reserved top-level version", validSnapshot({ version: 2 }), "workflow.snapshot.reserved-version"],
    ["missing id", omit("id"), "workflow.snapshot.missing-id"],
    ["empty id", validSnapshot({ id: "" }), "workflow.snapshot.invalid-id"],
    ["numeric id", validSnapshot({ id: 42 }), "workflow.snapshot.invalid-id"],
    ["missing type", omit("type"), "workflow.snapshot.missing-type"],
    ["invalid type", validSnapshot({ type: "project" }), "workflow.snapshot.invalid-type"],
    ["missing status", omit("status"), "workflow.snapshot.missing-status"],
    ["invalid status", validSnapshot({ status: "archived" }), "workflow.snapshot.invalid-status"],
    ["missing started_at", omit("started_at"), "workflow.snapshot.missing-started-at"],
    ["empty started_at", validSnapshot({ started_at: "" }), "workflow.snapshot.invalid-started-at"],
    ["missing updated_at", omit("updated_at"), "workflow.snapshot.missing-updated-at"],
    ["numeric updated_at", validSnapshot({ updated_at: 5 }), "workflow.snapshot.invalid-updated-at"],
    ["numeric phase", validSnapshot({ phase: 7 }), "workflow.snapshot.invalid-phase"],
    ["missing plans", omit("plans"), "workflow.snapshot.missing-plans"],
    ["non-array plans", validSnapshot({ plans: {} }), "workflow.snapshot.invalid-plans"],
    ["plan row missing id", validSnapshot({ plans: [legacyRow({ id: undefined, plan_id: undefined })] }), "status.plan-row.missing-id"],
    ["non-object execution_policy", validSnapshot({ execution_policy: "serial" }), "workflow.snapshot.invalid-execution-policy"],
    ["empty branch.base", validSnapshot({ branch: { base: "" } }), "workflow.snapshot.invalid-branch"],
    ["non-object branch", validSnapshot({ branch: "main" }), "workflow.snapshot.invalid-branch"],
    ["retired legacy_metadata", validSnapshot({ legacy_metadata: { program_roadmap: "roadmap.md" } }), "workflow.snapshot.retired-legacy-metadata"],
    ["empty compass_ref", validSnapshot({ compass_ref: "" }), "workflow.snapshot.invalid-compass-ref"],
  ])("rejects %s", (_label, input, code) => {
    expectViolations(validateWorkflowSnapshot(input), code);
  });

  test("accepts valid enum, optional, opaque, and verbatim row fields", () => {
    for (const status of ["running", "paused", "completed", "failed", "stopped"]) {
      expect(validateWorkflowSnapshot(validSnapshot({ status })).ok).toBe(true);
    }
    expect(validateWorkflowSnapshot(validSnapshot({ phase: undefined })).ok).toBe(true);
    expect(validateWorkflowSnapshot(validSnapshot({ execution_policy: { plan_parallelism: "serial", worktree_mode: "waived", push_policy: 42 } })).ok).toBe(true);
    expect(validateWorkflowSnapshot(validSnapshot({ branch: undefined })).ok).toBe(true);
    expect(validateWorkflowSnapshot(validSnapshot({ branch: { base: "main" } })).ok).toBe(true);
    const row = legacyRow({ custom_field: { nested: [1, 2] }, task_commits: ["a", "b"], notes: ["x"] });
    const snapshot = validSnapshot({ plans: [row] });
    expect(validateWorkflowSnapshot(snapshot).ok).toBe(true);
    expect(snapshot.plans[0]).toEqual(row);
  });

  test("active snapshot refuses any branch.integration property while terminal history stays unvalidated", () => {
    const active = (branch: Record<string, unknown>): Record<string, unknown> => {
      const { ended_at: _ended, ...rest } = validSnapshot({ status: "running", branch });
      return rest;
    };
    for (const integration of ["iteration/legacy", "", 42, null]) {
      expectViolations(validateWorkflowSnapshot(active({ base: "main", integration, target: "main" })), "workflow.snapshot.retired-integration-anchor");
    }
    for (const integration of ["", 42]) {
      expect(validateWorkflowSnapshot(validSnapshot({ branch: { base: "main", integration, target: "main" } })).ok).toBe(true);
    }
  });
});

describe("validateWorkflowSnapshot — delivery worktree path (canonical member, v1 read alias, conflict)", () => {
  test("canonical delivery_worktree_path accepts absent or absolute path and rejects invalid values as high severity", () => {
    expect(validateWorkflowSnapshot(validSnapshot({ delivery_worktree_path: undefined })).ok).toBe(true);
    expect(validateWorkflowSnapshot(validSnapshot()).ok).toBe(true);
    for (const bad of ["", "relative/path", "./rel", 42]) {
      const result = validateWorkflowSnapshot(validSnapshot({ delivery_worktree_path: bad }));
      expectViolations(result, "workflow.snapshot.invalid-delivery-worktree-path");
      expect(result.violations.find((v) => v.code === "workflow.snapshot.invalid-delivery-worktree-path")?.severity).toBe("high");
    }
  });

  test("retired control_worktree_path is refused both alone and beside the canonical member", () => {
    const { delivery_worktree_path: _canonical, ...legacyOnly } = validSnapshot();
    const alone = validateWorkflowSnapshot({ ...legacyOnly, control_worktree_path: "/tmp/mstar-fixture/harness" });
    expectViolations(alone, "workflow.snapshot.retired-worktree-path");
    expect(alone.violations.find((v) => v.code === "workflow.snapshot.retired-worktree-path")?.severity).toBe("high");
    expectViolations(validateWorkflowSnapshot(validSnapshot({ control_worktree_path: "/tmp/mstar-fixture/harness" })), "workflow.snapshot.retired-worktree-path");
  });
});

describe("validateWorkflowSnapshot — integration mutex shape delegation", () => {

  test("integration_merge_lease shape is delegated to validateIntegrationMergeLease", () => {
    const snapshot = validSnapshot({
      status: "running",
      ended_at: undefined,
      integration_merge_lease: { holder: "Main" },
    });
    expectViolations(validateWorkflowSnapshot(snapshot), "lease.merge-lease.missing-claimed-at");
  });
});

describe("validateWorkflowSnapshot — terminal invariants (integration mutex released, ended_at required)", () => {
  test("terminal status without ended_at is rejected", () => {
    for (const status of ["completed", "failed", "stopped"]) {
      const snapshot = validSnapshot({ status, ended_at: undefined });
      expectViolations(validateWorkflowSnapshot(snapshot), "workflow.snapshot.missing-ended-at");
    }
  });


  test("terminal status with integration_merge_lease is rejected (dangling lease)", () => {
    const snapshot = validSnapshot({
      integration_merge_lease: {
        holder: "Main",
        claimed_at: "2026-08-19T00:00:00Z",
        plan_id: "00000819-workflow-engine-core",
        source_branch: "feature/00000819-workflow-engine-core",
        target_branch: "spec_integration_branch",
      },
    });
    expectViolations(validateWorkflowSnapshot(snapshot), "workflow.snapshot.terminal-dangling-merge-lease");
  });

  test("active statuses allow row metadata scope and an integration mutex without ended_at", () => {
    for (const status of ["running", "paused"]) {
      const snapshot = validSnapshot({
        status,
        ended_at: undefined,
        plans: [
          legacyRow({
            status: "InProgress",
            metadata: {
              worktree_path: "/tmp/mstar-fixture/harness/.worktrees/00000819-workflow-engine-core",
              working_branch: "feature/00000819-workflow-engine-core",
            },
          }),
        ],
        integration_merge_lease: {
          holder: "Main",
          claimed_at: "2026-08-19T00:00:00Z",
          plan_id: "00000819-workflow-engine-core",
          source_branch: "feature/00000819-workflow-engine-core",
          target_branch: "spec_integration_branch",
        },
      });
      expect(validateWorkflowSnapshot(snapshot).ok).toBe(true);
    }
  });
});


describe("validateWorkflowSnapshot — registration-declared fields (contract §1)", () => {
  test("valid delivery_kind / completion_policy pass on any snapshot type", () => {
    for (const type of ["plan", "iteration"] as const) {
      const snapshot = validSnapshot({
        type,
        delivery_kind: "development",
        completion_policy: "acceptance report at plans/x/report.md",
      });
      expect(validateWorkflowSnapshot(snapshot).ok).toBe(true);
    }
    expect(validateWorkflowSnapshot(validSnapshot({ delivery_kind: "verification/report-only" })).ok).toBe(true);
  });

  test("unknown delivery_kind is refused (never inferred, never free-form)", () => {
    expectViolations(validateWorkflowSnapshot(validSnapshot({ delivery_kind: "stealth" })), "workflow.snapshot.invalid-delivery-kind");
    expectViolations(validateWorkflowSnapshot(validSnapshot({ delivery_kind: 7 })), "workflow.snapshot.invalid-delivery-kind");
  });

  test("empty completion_policy is refused", () => {
    expectViolations(validateWorkflowSnapshot(validSnapshot({ completion_policy: "" })), "workflow.snapshot.invalid-completion-policy");
  });
});


describe("consultDeliveryEvidence — pure delivery rules", () => {
  test("accepts compound-only development evidence and rejects missing registration or evidence", () => {
    // §4f `delivery.merge` is optional: with the delivery contained in the
    // target, the compound disposition is the whole recorded evidence.
    const delivery = { compound: { outcome: "created" } };
    const complete = validSnapshot({
      type: "plan",
      delivery_kind: "development",
      branch: { work: "feature/fixture", target: "main" },
      delivery,
    });
    expect(consultDeliveryEvidence(complete as never)).toEqual([]);

    // The pre-rename spelling of the delivery branch resolves through the same
    // reader, so a row registered before the rename passes the identical check.
    const legacy = validSnapshot({
      type: "plan",
      delivery_kind: "development",
      branch: { work: "feature/fixture", target: "main" },
      delivery,
    });
    expect(consultDeliveryEvidence(legacy as never)).toEqual([]);

    const unregistered = consultDeliveryEvidence(validSnapshot({ type: "plan", status: "running", ended_at: undefined }) as never);
    expect(unregistered.map((item) => item.code)).toContain("PLAN_DELIVERY_KIND_UNREGISTERED");
    expect(unregistered[0]?.fix).toContain("mstar workflow close --workflow");
    expect(unregistered[0]?.fix).toContain("--outcome failed");
    expect(unregistered[0]?.fix).not.toContain("workflow resume --status");
    expect(unregistered[0]?.code).not.toContain("PHASE6_");

    // see packages/engine/src/domains/workflow/workflow.ts (deliveryCompoundWarnings)
    const withoutCompound = validSnapshot({
      ...complete,
      delivery: {},
    });
    expect(consultDeliveryEvidence(withoutCompound as never)).toEqual([]);
    const advisory = deliveryCompoundWarnings(withoutCompound as never);
    expect(advisory.map((item) => item.code)).toEqual(["delivery.compound-advisory"]);
    expect(advisory[0]?.message).toContain("--compound-outcome");
  });

  test("a report-only workflow consults only its registered completion policy", () => {
    // No fulfilment payload exists on this route: the registered policy is a
    // declaration, so a running workflow with nothing recorded passes.
    const registered = validSnapshot({
      type: "plan",
      status: "running",
      ended_at: undefined,
      delivery_kind: "verification/report-only",
      completion_policy: "acceptance report",
    });
    expect(consultDeliveryEvidence(registered as never)).toEqual([]);

    // The policy itself is fixed at registration; a legacy header without one
    // cannot record evidence to repair it.
    const missing = consultDeliveryEvidence(validSnapshot({
      type: "plan",
      status: "running",
      ended_at: undefined,
      delivery_kind: "verification/report-only",
    }) as never);
    expect(missing.map((entry) => entry.code)).toContain("PLAN_DELIVERY_EVIDENCE_INCOMPLETE");
    expect(missing[0]?.fix).toContain("--completion-policy");
    expect(missing[0]?.fix).toContain("mstar workflow close --workflow");
    expect(missing[0]?.fix).toContain("--outcome failed");
    expect(missing[0]?.fix).not.toContain("workflow resume --status");
  });

  test("a stored pre-\u00a74f delivery block stays readable, while the writer rule refuses its members", () => {
    const code = "workflow.snapshot.invalid-delivery-evidence";
    const legacyPr = { repo: "synthetic/example", head: "feature/fixture", target: "main" };
    const stored = validSnapshot({
      type: "plan",
      delivery_kind: "development",
      branch: { work: "feature/fixture", target: "main" },
      delivery: { compound: { outcome: "created" }, pr: legacyPr, merge: { provider: "synthetic", evidence: "fixture" } },
    });
    expect(validateWorkflowSnapshot(stored).violations.map((entry) => entry.code)).toContain(code);
    expect(deliveryEvidenceViolations({ pr: legacyPr }, "patch").map((entry) => entry.code)).toContain(code);
    expect(deliveryEvidenceViolations({ merge: { provider: "x", evidence: "y" } }, "patch").map((entry) => entry.code)).toContain(code);
    expect(deliveryEvidenceViolations({ merge: { commit: "1".repeat(40) } }, "patch")).toEqual([]);
    const legacyCompletion = { policy: "acceptance report", evidence: "report.md" };
    const storedReportOnly = validSnapshot({
      type: "plan",
      delivery_kind: "verification/report-only",
      completion_policy: "acceptance report",
      delivery: { completion: legacyCompletion },
    });
    expect(validateWorkflowSnapshot(storedReportOnly).violations.map((entry) => entry.code)).toContain(code);
    expect(deliveryEvidenceViolations({ completion: legacyCompletion }, "patch").map((entry) => entry.code)).toContain(code);
    const legacyProof = { target: "main", tip: "a".repeat(40), at: "2026-11-08T00:00:00.000Z" };
    expect(deliveryEvidenceViolations({ proof: legacyProof }, "patch").map((entry) => entry.code)).toContain(code);
  });

  test("a terminal plan header without a registered kind is accepted history, never an actionable violation", () => {
    for (const status of ["completed", "failed", "stopped"] as const) {
      expect(consultDeliveryEvidence(validSnapshot({ type: "plan", status }) as never)).toEqual([]);
    }
  });
});

describe("the delivery branch spelling", () => {
  test("deliveryBranchOf resolves the canonical work anchor and ignores the retired source spelling", () => {
    expect(deliveryBranchOf({ work: "feature/w", target: "main" })).toBe("feature/w");
    expect(deliveryBranchOf({ source: "feature/s", target: "main" })).toBeUndefined();
    expect(deliveryBranchOf({ work: "feature/w", source: "feature/s" })).toBe("feature/w");
    expect(deliveryBranchOf({ base: "main" })).toBeUndefined();
    expect(deliveryBranchOf(undefined)).toBeUndefined();
  });

  test("the snapshot validator accepts canonical branch anchors and still refuses an empty branch anchor", () => {
    expect(validateWorkflowSnapshot(validSnapshot({ branch: { base: "main", work: "feature/x", target: "main" } })).ok).toBe(true);
    expect(validateWorkflowSnapshot(validSnapshot({ branch: { work: "feature/x", target: "main" } })).ok).toBe(true);
    expectViolations(validateWorkflowSnapshot(validSnapshot({ branch: { work: "" } })), "workflow.snapshot.invalid-branch");
  });
});





/* ------------------------------------------------------------------------ *
 * JSON Prepare coordinator recovery — the schema owner and the ordinary writers
 * (prerequisite contract §3.3)
 * ------------------------------------------------------------------------ */

/** One well-formed audit record (the eleven required fields, frozen). */
function recoveryEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    operation_id: "op-recover-1",
    request_hash: "a".repeat(64),
    workflow_id: "00000819-workflow-engine-core",
    prior_session_id: "prior-session",
    session_id: "recovered-session",
    authorization_ref: "PM-authorization-20260921",
    reason: "the prior host session was cancelled and cannot authenticate",
    stopped_session_ids: ["prior-session"],
    snapshot_version_before: `sha256:${"b".repeat(64)}`,
    compass_version: `sha256:${"c".repeat(64)}`,
    recovered_at: "2026-09-21T10:00:00.000Z",
    ...overrides,
  };
}

/** A running iteration snapshot carrying a recovered coordinator and its audit. */
function recoveredSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return validSnapshot({
    status: "running",
    ended_at: undefined,
    phase: "phase-1-prepare",
    coordination: {
      coordinator: { session_id: "recovered-session", session_file: "/fixture/recovered-session.json", bound_at: "2026-09-21T10:00:00.000Z" },
      identity_recoveries: [recoveryEntry()],
    },
    ...overrides,
  });
}

describe("prepare coordinator recovery audit schema", () => {
  test("prepare coordinator recovery audit entries are validated strictly by the snapshot schema owner", () => {
    expect(validateWorkflowSnapshot(recoveredSnapshot()).ok).toBe(true);
    const coord = (overrides: Record<string, unknown>) =>
      recoveredSnapshot({
        coordination: { coordinator: { session_id: "s", session_file: "/fixture/s.json", bound_at: "2026-09-21" }, ...overrides },
      });
    const cases: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
      ["missing operation id", coord({ identity_recoveries: [recoveryEntry({ operation_id: "" })] }), "coordination.recovery.field"],
      ["non-bare request hash", coord({ identity_recoveries: [recoveryEntry({ request_hash: "sha256:short" })] }), "coordination.recovery.hash"],
      ["malformed version token", coord({ identity_recoveries: [recoveryEntry({ compass_version: "not-a-version" })] }), "coordination.recovery.version"],
      ["empty stop assertion", coord({ identity_recoveries: [recoveryEntry({ stopped_session_ids: [] })] }), "coordination.recovery.stopped"],
      ["unexpected audit field", coord({ identity_recoveries: [recoveryEntry({ envelope: "leaked" })] }), "coordination.recovery.field"],
      ["non-array audit", coord({ identity_recoveries: recoveryEntry() }), "coordination.snapshot.field"],
      ["unexpected coordination key", coord({ recoveries: [] }), "coordination.snapshot.field"],
    ];
    for (const [name, document, code] of cases) {
      const result = validateWorkflowSnapshot(document);
      expect(`${name}: ${result.ok ? "accepted" : violationsOf(result).includes(code)}`).toBe(`${name}: true`);
    }
  });
});

test("plan registration derivation stays read-only and proves the selected document", () => {
  const root = tmpRoot("plan-registration-derivation-");
  try {
    const planId = "20260918-derived-registration";
    const file = join(root, "plans", `${planId}.md`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, planFrontMatter(planId, "# Derived registration title\n"), "utf8");

    const derived = derivePlanRegistration({ harnessDir: root, plan: { file: `plans/${planId}.md` } });
    expect(derived.plan).toEqual({
      id: planId,
      title: "Derived registration title",
      file: realpathSync(file),
    });
    expect(derived.catalogRelativePath).toBe(`${planId}.md`);
    expect(existsSync(join(root, "workflows"))).toBe(false);
    expect(existsSync(join(root, "status.json"))).toBe(false);

    expect(() => derivePlanRegistration({
      harnessDir: root,
      plan: { id: "20260918-other-plan", title: "Derived registration title", file: `plans/${planId}.md` },
    })).toThrow(PlanPathError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


