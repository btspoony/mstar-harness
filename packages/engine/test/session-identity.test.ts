/**
 * Engine adapter-only execution identity — prerequisite contract §3.1.
 *
 * One shared tuple `(source, sessionId, workflowId, role)` plus its scope
 * validator. There is a single execution role, the workflow coordinator: a plan
 * is always an explicit operation address, never an identity member. The tests
 * pin the *refusals* (an identity is acquired, never synthesized) and the
 * deliberate boundary: the canonical control-harness root is not an identity
 * member, so a root cannot be smuggled through the tuple.
 */
import { describe, expect, test } from "bun:test";
import { CoordinationError } from "../src/kernel/coordination-primitives.js";
import { executionContextFor } from "../src/domains/workflow/execution-session.js";
import { validateExecutionIdentity, type ExecutionIdentity } from "../src/kernel/session-identity.js";

function identity(overrides: Partial<ExecutionIdentity> = {}): ExecutionIdentity {
  return {
    source: "host",
    sessionId: "native-session-a",
    workflowId: "wf-a",
    role: "coordinator",
    ...overrides,
  };
}

function codeOf(run: () => void): string {
  try {
    run();
  } catch (error) {
    if (error instanceof CoordinationError) return error.code;
    throw error;
  }
  throw new Error("expected the identity validation to fail");
}

describe("prerequisite identity — execution identity validation", () => {
  test("accepts the workflow coordinator identity addressing its own workflow", () => {
    expect(() =>
      validateExecutionIdentity(identity(), { workflowId: "wf-a", role: "coordinator" }),
    ).not.toThrow();
  });

  test("the validator refuses an absent, blank or non-string session id — the bind supplies the default before it", () => {
    // The validator's own contract is unchanged: it is the last gate that sees a
    // concrete identity, so an empty id is `identity-missing` and never repaired
    // in place. The fresh coordinator bind is what supplies its safe default
    // BEFORE calling this, so omitting the id at the public operation succeeds.
    const scope = { workflowId: "wf-a", role: "coordinator" } as const;
    for (const sessionId of ["", "   ", undefined, null, 42]) {
      expect(
        codeOf(() =>
          validateExecutionIdentity(identity({ sessionId: sessionId as unknown as string }), scope),
        ),
      ).toBe("coordination.identity-missing");
    }
  });

  test("a missing or invalid provenance source is refused, never inferred", () => {
    const scope = { workflowId: "wf-a", role: "coordinator" } as const;
    for (const [source, code] of [
      [undefined, "coordination.identity-missing"],
      [null, "coordination.identity-missing"],
      ["", "coordination.identity-mismatch"],
      ["env", "coordination.identity-mismatch"],
      ["native", "coordination.identity-mismatch"],
    ] as ReadonlyArray<readonly [unknown, string]>) {
      expect(
        codeOf(() => validateExecutionIdentity(identity({ source: source as unknown as "host" }), scope)),
      ).toBe(code);
    }
  });

  test("a missing workflow id is identity-missing, and null is never an identity", () => {
    const scope = { workflowId: "wf-a", role: "coordinator" } as const;
    expect(
      codeOf(() => validateExecutionIdentity(identity({ workflowId: "" }), scope)),
    ).toBe("coordination.identity-missing");
    expect(
      codeOf(() => validateExecutionIdentity(null as unknown as ExecutionIdentity, scope)),
    ).toBe("coordination.identity-missing");
  });

  test("a caller can no longer smuggle a harness root through the identity object", () => {
    const scope = { workflowId: "wf-a", role: "coordinator" } as const;
    // The retired shape — a canonical root where §3.1 requires `source` — is
    // not an identity: the root is supplied separately at the adapter boundary
    // and a tuple that still carries it (and no provenance) is refused.
    const legacy = {
      harnessRoot: "/elsewhere/.mstar",
      sessionId: "native-session-a",
      workflowId: "wf-a",
      role: "coordinator",
    } as unknown as ExecutionIdentity;
    expect(codeOf(() => validateExecutionIdentity(legacy, scope))).toBe("coordination.forbidden-field");
    // Even an otherwise valid coordinator identity refuses an extra root:
    // authority cannot be redirected through an identity field.
    const withRoot = { ...identity(), harnessRoot: "/elsewhere/.mstar" };
    expect(codeOf(() => validateExecutionIdentity(withRoot, scope))).toBe("coordination.forbidden-field");
  });

  test("a non-coordination role and any scope disagreement are identity-mismatch", () => {
    expect(
      codeOf(() =>
        validateExecutionIdentity(identity({ role: "observer" as unknown as "coordinator" }), {
          workflowId: "wf-a",
          role: "coordinator",
        }),
      ),
    ).toBe("coordination.identity-mismatch");
    expect(
      codeOf(() =>
        validateExecutionIdentity(identity({ role: "plan-pm" as unknown as "coordinator" }), {
          workflowId: "wf-a",
          role: "coordinator",
        }),
      ),
    ).toBe("coordination.identity-mismatch");
    expect(
      codeOf(() =>
        validateExecutionIdentity(identity(), { workflowId: "wf-b", role: "coordinator" }),
      ),
    ).toBe("coordination.identity-mismatch");
  });
});

describe("the leaf-seat attestation guard", () => {
  const base: ExecutionIdentity = { source: "host", sessionId: "session-1", workflowId: "wf-1", role: "coordinator" };

  function refusalOf(candidate: ExecutionIdentity): CoordinationError {
    try {
      validateExecutionIdentity(candidate, { workflowId: candidate.workflowId, role: "coordinator" });
    } catch (error) {
      return error as CoordinationError;
    }
    throw new Error("expected validateExecutionIdentity to refuse");
  }

  test("a leaf-attested identity refuses coordination.leaf-seat with the recovery, fail-closed", () => {
    const refusal = refusalOf({ ...base, leafSeat: true });
    expect(refusal.code).toBe("coordination.leaf-seat");
    expect(refusal.message).toContain('origin "subagent"');
    expect(refusal.message).toContain("delegationDepth > 0");
    expect(refusal.message).toContain("the non-leaf coordinating session must acquire its own identity");
  });

  test("a leaf-attested identity never converts into a trusted caller context", () => {
    const header: { origin?: string; delegationDepth?: number } = { origin: "subagent" };
    const attested: ExecutionIdentity = {
      source: "host",
      sessionId: "session-1",
      workflowId: "wf-1",
      role: "coordinator",
      ...(header.origin === "subagent" || (header.delegationDepth ?? 0) > 0 ? { leafSeat: true as const } : {}),
    };
    let refusal: CoordinationError | undefined;
    try {
      executionContextFor({ harnessDir: "/tmp/unused-harness" }, attested);
    } catch (error) {
      refusal = error as CoordinationError;
    }
    expect(refusal?.code).toBe("coordination.leaf-seat");
    expect(refusal?.message).toContain("a leaf seat cannot mint or mutate a workflow coordinator registration");
  });

  test("a non-true leafSeat value is refused, never ignored; the plain tuple is untouched", () => {
    expect(refusalOf({ ...base, leafSeat: false as unknown as true }).code).toBe("coordination.forbidden-field");
    expect(refusalOf({ ...base, leafSeat: "subagent" as unknown as true }).code).toBe("coordination.forbidden-field");
    expect(() => validateExecutionIdentity(base, { workflowId: base.workflowId, role: "coordinator" })).not.toThrow();
  });
});
