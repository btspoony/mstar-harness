/**
 * Engine role capability packs — canonical declaration schema, closure
 * validation and the direct loader operations.
 *
 * Spec sources:
 * - `docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md`
 *   (load classes, declarations, fail-closed closure, delegation default).
 * - `skills/mstar-roles/SKILL.md` (canonical role ids and family parameters —
 *   every fixture derives its ids from the inventory, never a literal list).
 * - `skills/mstar-harness-core/references/entry-contract.md` (direct Mode /
 *   escalation boundary).
 *
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  ROLE_CAPABILITY_DECLARATIONS,
  resolveRoleBinding,
  runBoundedUnit,
  selectCapabilityClosure,
  validateCapabilityDeclarations,
  validateClosure,
  type CapabilityDeclaration,
  type SelectedCapability,
} from "../src/domains/lint/role-capability-packs.js";
import {
  DEV_TRACK_PARAMS,
  LEAD_ROLE_ID,
  QC_REVIEWER_PARAMS,
  ROLE_MAPPING,
  SHARED_FAMILIES,
} from "../src/domains/lint/role-inventory.js";

const ROOT = resolve(import.meta.dir, "../../..");
const SKILLS_ROOT = join(ROOT, "skills");
const ROLES_DIR = join(SKILLS_ROOT, "mstar-roles");

const ROLE_IDS = ROLE_MAPPING.map((row) => row.agentId);
const NON_PM_ROLE_IDS = ROLE_IDS.filter((id) => id !== LEAD_ROLE_ID);

/** Fixture corpus: one role reference plus one skill carrying a shared
 * chapter, enough to exercise path/chapter resolution without touching the
 * shipped corpus. */
function withFixture(dir: (paths: { rolesDir: string; skillsRoot: string }) => void): void {
  const root = mkdtempSync(join(tmpdir(), "mstar-role-packs-"));
  try {
    const rolesDir = join(root, "mstar-roles");
    const skillsRoot = join(root, "skills");
    mkdirSync(join(rolesDir, "references"), { recursive: true });
    writeFileSync(join(rolesDir, "references", "fixture.md"), "# Fixture role\n\n## Scope\n");
    writeFileSync(join(rolesDir, "references", "other.md"), "# Other role\n");
    mkdirSync(join(skillsRoot, "fixture-skill"), { recursive: true });
    writeFileSync(
      join(skillsRoot, "fixture-skill", "SKILL.md"),
      "# Fixture skill\n\n## Evidence keep/delete rule\n\nBody.\n\n## Other chapter\n\nBody.\n",
    );
    dir({ rolesDir, skillsRoot });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function refusalCodes(result: { violations: readonly { code: string }[] }): string[] {
  return result.violations.map((v) => v.code);
}

describe("canonical inventory and declarations", () => {
  test("every canonical role id has a declaration and no declaration names an unknown role", () => {
    const declared = new Set(ROLE_CAPABILITY_DECLARATIONS.map((row) => row.role_id));
    expect([...declared].sort()).toEqual([...ROLE_IDS].sort());
  });

  test("family parameters reference canonical inventory ids only", () => {
    const ids = new Set(ROLE_IDS);
    for (const family of SHARED_FAMILIES) {
      for (const member of family.memberIds) expect(ids.has(member)).toBe(true);
    }
    for (const row of DEV_TRACK_PARAMS) expect(ids.has(row.roleId)).toBe(true);
    for (const row of QC_REVIEWER_PARAMS) expect(ids.has(row.roleId)).toBe(true);
  });

  test("each role's identity-owned targets include its mapped reference", () => {
    for (const { agentId, reference } of ROLE_MAPPING) {
      const owned = ROLE_CAPABILITY_DECLARATIONS.filter(
        (row) => row.role_id === agentId && row.load_class === "identity-owned",
      ).map((row) => row.target);
      expect(owned).toContain(reference);
    }
  });

  test("every non-PM role always loads the shared leaf boundary", () => {
    for (const roleId of NON_PM_ROLE_IDS) {
      const owned = ROLE_CAPABILITY_DECLARATIONS.filter(
        (row) => row.role_id === roleId && row.load_class === "identity-owned",
      ).map((row) => row.target);
      expect(owned).toContain("references/_shared/leaf-executor-core.md");
    }
  });

  test("canonical declarations resolve against the shipped corpus", () => {
    const result = validateCapabilityDeclarations(ROLE_CAPABILITY_DECLARATIONS, {
      rolesDir: ROLES_DIR,
      skillsRoot: SKILLS_ROOT,
    });
    expect(refusalCodes(result)).toEqual([]);
  });
});

describe("declaration schema", () => {
  const base: CapabilityDeclaration = {
    role_id: "code-reviewer",
    load_class: "identity-owned",
    target: "references/code-reviewer.md",
    delegation: "forbidden",
  };

  test("unknown fields and authority-widening fields fail closed", () => {
    const unknownField = validateCapabilityDeclarations([{ ...base, note: "x" } as CapabilityDeclaration]);
    expect(refusalCodes(unknownField)).toContain("roles.capability.field.unknown");

    const widening = validateCapabilityDeclarations([{ ...base, authority: "writable" } as unknown as CapabilityDeclaration]);
    expect(refusalCodes(widening)).toContain("roles.capability.authority.widen");
    expect(refusalCodes(widening)).not.toContain("roles.capability.field.unknown");
  });

  test("unknown role ids, unknown load classes and missing targets fail closed", () => {
    const unknownRole = validateCapabilityDeclarations([{ ...base, role_id: "architect-2" }]);
    expect(refusalCodes(unknownRole)).toContain("roles.capability.role.unknown");

    const badClass = validateCapabilityDeclarations([
      { ...base, load_class: "always" as CapabilityDeclaration["load_class"] },
    ]);
    expect(refusalCodes(badClass)).toContain("roles.capability.loadClass");

    const missingTarget = validateCapabilityDeclarations([{ ...base, target: "" }]);
    expect(refusalCodes(missingTarget)).toContain("roles.capability.target.missing");
  });

  test("task-selected declarations need an observable trigger; duplicate targets fail", () => {
    const noTrigger = validateCapabilityDeclarations([
      { ...base, load_class: "task-selected", target: "mstar-fixture" },
    ]);
    expect(refusalCodes(noTrigger)).toContain("roles.capability.trigger.missing");

    const duplicated = validateCapabilityDeclarations([base, { ...base }]);
    expect(refusalCodes(duplicated)).toContain("roles.capability.duplicate");
  });

  test("an invalid delegation policy fails closed", () => {
    const result = validateCapabilityDeclarations([
      { ...base, delegation: "allowed" as CapabilityDeclaration["delegation"] },
    ]);
    expect(refusalCodes(result)).toContain("roles.capability.delegation");
  });

  test("unknown targets and chapters resolve against disk when a corpus is supplied", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot };
      const unknownTarget = validateCapabilityDeclarations(
        [{ ...base, load_class: "task-selected", target: "missing-skill", trigger: "review" }],
        options,
      );
      expect(refusalCodes(unknownTarget)).toContain("roles.capability.target.unknown");

      const accepted = validateCapabilityDeclarations(
        [
          {
            ...base,
            load_class: "task-selected",
            target: "fixture-skill",
            chapter: "Evidence keep/delete rule",
            trigger: "review",
          },
        ],
        options,
      );
      expect(refusalCodes(accepted)).toEqual([]);

      const unknownChapter = validateCapabilityDeclarations(
        [
          {
            ...base,
            load_class: "task-selected",
            target: "fixture-skill",
            chapter: "Retired chapter",
            trigger: "review",
          },
        ],
        options,
      );
      expect(refusalCodes(unknownChapter)).toContain("roles.capability.chapter.missing");
    });
  });

  test("cyclic cross-role loads fail closed", () => {
    const declarations: CapabilityDeclaration[] = [
      { ...base, role_id: "fullstack-dev", target: "role:frontend-dev" },
      { ...base, role_id: "frontend-dev", target: "role:fullstack-dev" },
      { ...base, role_id: "code-reviewer", target: "references/code-reviewer.md" },
    ];
    const result = validateCapabilityDeclarations(declarations);
    expect(refusalCodes(result)).toContain("roles.capability.cycle");
  });
});

describe("resolveRoleBinding", () => {
  test("an explicit binding wins over a conflicting request shape", () => {
    const result = resolveRoleBinding("qc-specialist", { namedRoleIds: ["fullstack-dev"] });
    expect(result).toEqual({ ok: true, roleId: "qc-specialist", source: "explicit" });
  });

  test("an unbound request infers a valid named role", () => {
    const result = resolveRoleBinding(undefined, { namedRoleIds: ["frontend-dev"] });
    expect(result).toEqual({ ok: true, roleId: "frontend-dev", source: "inferred" });
  });

  test("unknown and malformed identities refuse with the accepted correction", () => {
    const unknown = resolveRoleBinding("architect-2");
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.refusal.code).toBe("roles.binding.explicit.unknown");
    expect(unknown.refusal.fix).toContain("architect");

    const malformed = resolveRoleBinding("Full Stack Dev");
    expect(malformed.ok).toBe(false);
    if (malformed.ok) return;
    expect(malformed.refusal.code).toBe("roles.binding.malformed");

    const unresolved = resolveRoleBinding(undefined, {});
    expect(unresolved.ok).toBe(false);
    if (unresolved.ok) return;
    expect(unresolved.refusal.code).toBe("roles.binding.inferred.missing");
    expect(unresolved.refusal.fix).toContain(ROLE_IDS[0]);
  });

  test("an explicit empty binding is malformed instead of silently inferred", () => {
    const result = resolveRoleBinding("", { namedRoleIds: ["frontend-dev"] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.binding.malformed");
  });
});

describe("selectCapabilityClosure", () => {
  test("identity-owned targets always load and triggered task capabilities load under standard", () => {
    const result = selectCapabilityClosure("code-reviewer", { triggers: ["diff-review"] }, "standard");
    if (!result.ok) throw new Error(result.refusal.message);
    const targets = result.closure.map((row) => row.target);
    expect(targets).toContain("references/code-reviewer.md");
    expect(targets).toContain("references/_shared/leaf-executor-core.md");
  });

  test("preset none keeps identity-owned targets and drops task-selected ones", () => {
    const declarations: CapabilityDeclaration[] = [
      { role_id: "code-reviewer", load_class: "identity-owned", target: "references/code-reviewer.md" },
      {
        role_id: "code-reviewer",
        load_class: "task-selected",
        target: "fixture-skill",
        trigger: "diff-review",
      },
    ];
    const standard = selectCapabilityClosure("code-reviewer", { triggers: ["diff-review"] }, "standard", declarations);
    const none = selectCapabilityClosure("code-reviewer", { triggers: ["diff-review"] }, "none", declarations);
    if (!standard.ok || !none.ok) throw new Error("selection refused");
    expect(none.closure.length).toBeLessThan(standard.closure.length);
    expect(none.closure.every((row) => row.load_class === "identity-owned")).toBe(true);

    const unrelated = selectCapabilityClosure("code-reviewer", { triggers: ["unrelated"] }, "standard", declarations);
    if (!unrelated.ok) throw new Error("selection refused");
    expect(unrelated.closure.map((row) => row.target)).toEqual(["references/code-reviewer.md"]);
  });

  test("escalation-only targets are handoff hints, never loaded", () => {
    const result = selectCapabilityClosure("code-reviewer", {}, "standard");
    if (!result.ok) throw new Error(result.refusal.message);
    expect(result.closure.every((row) => row.load_class !== "escalation-only")).toBe(true);
    expect(result.escalations.map((row) => row.target)).toContain("role:project-manager");
  });

  test("an unknown role refuses and names the canonical inventory", () => {
    const result = selectCapabilityClosure("architect-2");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.capability.role.unknown");
    expect(result.refusal.fix).toContain(ROLE_IDS[0]);
  });
});

describe("validateClosure", () => {
  const sharedChapter: SelectedCapability = {
    role_id: "code-reviewer",
    load_class: "task-selected",
    target: "fixture-skill",
    chapter: "Evidence keep/delete rule",
  };

  function declaredFixture(): CapabilityDeclaration[] {
    return [
      { role_id: "code-reviewer", load_class: "identity-owned", target: "references/fixture.md", delegation: "forbidden" },
      {
        role_id: "code-reviewer",
        load_class: "task-selected",
        target: "fixture-skill",
        chapter: "Evidence keep/delete rule",
        trigger: "review",
        delegation: "forbidden",
      },
      { role_id: "frontend-dev", load_class: "identity-owned", target: "references/other.md", delegation: "forbidden" },
      { role_id: "code-reviewer", load_class: "escalation-only", target: "role:project-manager", delegation: "forbidden" },
    ];
  }

  test("an explicitly declared shared chapter is accepted", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const result = validateClosure("code-reviewer", [sharedChapter], {
        rolesDir,
        skillsRoot,
        declarations: declaredFixture(),
      });
      expect(refusalCodes(result)).toEqual([]);
    });
  });

  test("an unrelated capability and an undeclared chapter are rejected", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const unrelated = validateClosure(
        "code-reviewer",
        [{ role_id: "code-reviewer", load_class: "identity-owned", target: "mstar-unrelated" }],
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(refusalCodes(unrelated)).toContain("roles.closure.target.undeclared");

      const crossRole = validateClosure(
        "code-reviewer",
        [{ role_id: "code-reviewer", load_class: "identity-owned", target: "references/other.md" }],
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(refusalCodes(crossRole)).toContain("roles.closure.target.undeclared");
      expect(crossRole.violations.find((v) => v.code === "roles.closure.target.undeclared")?.message).toContain(
        "undeclared cross-role load",
      );

      const wrongChapter = validateClosure(
        "code-reviewer",
        [{ ...sharedChapter, chapter: "Retired chapter" }],
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(refusalCodes(wrongChapter)).toContain("roles.closure.chapter.undeclared");
    });
  });

  test("loading an escalation-only target and widening authority are rejected", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const escalated = validateClosure(
        "code-reviewer",
        [{ role_id: "code-reviewer", load_class: "escalation-only", target: "role:project-manager" }],
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(refusalCodes(escalated)).toContain("roles.closure.escalation.loaded");

      const widened = validateClosure(
        "code-reviewer",
        [{ ...sharedChapter, authority: "writable" } as unknown as SelectedCapability],
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(refusalCodes(widened)).toContain("roles.capability.authority.widen");
    });
  });

  test("a closure for an unknown role is rejected", () => {
    const result = validateClosure("architect-2", []);
    expect(refusalCodes(result)).toContain("roles.capability.role.unknown");
  });
});

describe("runBoundedUnit", () => {
  const closure: SelectedCapability[] = [
    { role_id: "code-reviewer", load_class: "identity-owned", target: "references/code-reviewer.md" },
  ];

  test("a bounded request returns one exit artifact", () => {
    const result = runBoundedUnit(closure, { mode: "verification" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exit).toEqual({ mode: "verification", targets: ["references/code-reviewer.md"] });
  });

  test("plan, Done, delivery and iteration work stop at the direct boundary", () => {
    const plan = runBoundedUnit(closure, { mode: "writable", intent: "plan" });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.refusal.code).toBe("roles.direct.escalate");
    expect(plan.refusal.fix).toContain("project-manager");

    const iteration = runBoundedUnit(closure, { mode: "writable", intent: "iteration" });
    expect(iteration.ok).toBe(false);
    if (iteration.ok) return;
    expect(iteration.refusal.fix).toContain("/iteration-start");
  });

  test("an unknown mode refuses instead of granting authority", () => {
    const result = runBoundedUnit(closure, { mode: "admin" as "writable" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.direct.mode");
  });
});
