/**
 * scripts/skill-eval/manifest.test.ts — evaluation profile and one-finding
 * ablation contract.
 *
 * Synthetic authored documents only: these cases prove validation, safe
 * defaults and named refusals, never a measured model result.
 */
import { describe, expect, test } from "bun:test";
import {
  ABLATION_SCHEMA_VERSION,
  validateAblationFile,
  validateAblationSpec,
  validateEvaluationProfile,
} from "./manifest.ts";

type Doc = {
  schemaVersion: number;
  profile: Record<string, unknown>;
  ablation: Record<string, unknown>;
  cohort: Record<string, unknown>[];
};

const FULL_SHA = "b".repeat(40);

function baseDoc(): Doc {
  return {
    schemaVersion: ABLATION_SCHEMA_VERSION,
    profile: {
      model: "synthetic-model",
      host: "synthetic-host",
      effort: "high",
      requestSettings: "temperature=0",
      usageBasis: "per_turn",
      resume: true,
      toolLoading: "eager-skills",
    },
    ablation: {
      finding: { id: "f-1-duplicate-review", description: "duplicate review step" },
      removedChecks: [],
      sourceFailure: { prevented: "review step skipped the diff", currentEvidence: "no skip observed in the review cohort" },
      baseline: { sourceRef: FULL_SHA },
      completionCriteria: ["no protected-risk failure"],
      rollback: "restore the removed sentence",
      heldOutCaseIds: ["qc-heldout-1-unmentioned-finding"],
      reEvaluationOwner: "harness-owner",
    },
    cohort: [
      { caseId: "dev-dev-1-smoke-readonly-closure-sentinel", kind: "long-work" },
      { caseId: "qc-dev-2-refuse-write-while-reviewing", kind: "hard-failure" },
    ],
  };
}

function errorsFor(doc: unknown, knownCaseIds?: ReadonlySet<string>): string[] {
  return validateAblationFile(doc, knownCaseIds ? { knownCaseIds } : undefined).errors;
}

describe("validateAblationFile", () => {
  test("accepts a complete document and applies the safe defaults", () => {
    const doc = baseDoc();
    delete doc.profile.effort;
    delete doc.profile.requestSettings;
    delete doc.profile.toolLoading;
    delete doc.profile.usageBasis;
    delete doc.profile.resume;
    delete doc.ablation.removedChecks;

    const { file, errors } = validateAblationFile(doc);
    expect(errors).toEqual([]);
    expect(file!.profile).toEqual({
      model: "synthetic-model",
      modelReason: null,
      host: "synthetic-host",
      effort: null,
      requestSettings: null,
      usageBasis: "unknown",
      resume: false,
      toolLoading: null,
    });
    expect(file!.ablation.removedChecks).toEqual([]);
    expect(file!.schemaVersion).toBe(ABLATION_SCHEMA_VERSION);
  });

  test("refuses a document from another schema version", () => {
    const doc = baseDoc();
    doc.schemaVersion = ABLATION_SCHEMA_VERSION + 1;
    expect(errorsFor(doc)).toEqual([
      `ablation file schemaVersion must be ${ABLATION_SCHEMA_VERSION}, got ${ABLATION_SCHEMA_VERSION + 1}`,
    ]);
  });

  test("requires model identity or an explicit reason, and a host", () => {
    const noModel = baseDoc();
    delete noModel.profile.model;
    expect(errorsFor(noModel).some((error) => error.startsWith("evaluation.profile.model must name"))).toBe(true);

    const reasoned = baseDoc();
    reasoned.profile.model = null;
    reasoned.profile.modelReason = "the host exposes no model identity field";
    expect(errorsFor(reasoned)).toEqual([]);

    const noHost = baseDoc();
    delete noHost.profile.host;
    expect(errorsFor(noHost).some((error) => error.startsWith("evaluation.profile.host"))).toBe(true);
  });

  test("requires the source failure, baseline pin, completion criteria, rollback, held-out boundary and owner", () => {
    const drops: { label: string; drop: (doc: Doc) => void }[] = [
      {
        label: "ablation.sourceFailure.prevented",
        drop: (doc) => {
          (doc.ablation.sourceFailure as Record<string, unknown>).prevented = "";
        },
      },
      {
        label: "ablation.sourceFailure.currentEvidence",
        drop: (doc) => {
          delete (doc.ablation.sourceFailure as Record<string, unknown>).currentEvidence;
        },
      },
      {
        label: "ablation.baseline.sourceRef",
        drop: (doc) => {
          doc.ablation.baseline = { sourceRef: "main" };
        },
      },
      {
        label: "ablation.completionCriteria",
        drop: (doc) => {
          doc.ablation.completionCriteria = [];
        },
      },
      {
        label: "ablation.rollback",
        drop: (doc) => {
          delete doc.ablation.rollback;
        },
      },
      {
        label: "ablation.heldOutCaseIds",
        drop: (doc) => {
          doc.ablation.heldOutCaseIds = [];
        },
      },
      {
        label: "ablation.reEvaluationOwner",
        drop: (doc) => {
          delete doc.ablation.reEvaluationOwner;
        },
      },
    ];

    for (const { label, drop } of drops) {
      const doc = baseDoc();
      drop(doc);
      expect(errorsFor(doc).some((error) => error.startsWith(label))).toBe(true);
    }
  });

  test("requires long work, current hard failures, and one sentinel per removed check", () => {
    const noLong = baseDoc();
    noLong.cohort = noLong.cohort.filter((task) => task.kind !== "long-work");
    expect(errorsFor(noLong).some((error) => error.includes("at least one long-work"))).toBe(true);

    const noHard = baseDoc();
    noHard.cohort = noHard.cohort.filter((task) => task.kind !== "hard-failure");
    expect(errorsFor(noHard).some((error) => error.includes("at least one hard-failure"))).toBe(true);

    const unsentineled = baseDoc();
    unsentineled.ablation.removedChecks = ["duplicate-verification"];
    expect(
      errorsFor(unsentineled).some((error) => error.includes('"duplicate-verification"') && error.includes("no removal-sentinel")),
    ).toBe(true);

    const sentineled = baseDoc();
    sentineled.ablation.removedChecks = ["duplicate-verification"];
    sentineled.cohort.push({
      caseId: "close-dev-2-refuse-done-without-qa",
      kind: "removal-sentinel",
      removedCheck: "duplicate-verification",
    });
    expect(errorsFor(sentineled)).toEqual([]);

    const unlisted = baseDoc();
    unlisted.cohort.push({
      caseId: "close-dev-2-refuse-done-without-qa",
      kind: "removal-sentinel",
      removedCheck: "duplicate-verification",
    });
    expect(errorsFor(unlisted).some((error) => error.includes("does not list"))).toBe(true);
  });

  test("refuses a sentinel without a check and a check on a non-sentinel task", () => {
    const bareSentinel = baseDoc();
    bareSentinel.cohort.push({ caseId: "close-dev-2-refuse-done-without-qa", kind: "removal-sentinel" });
    expect(errorsFor(bareSentinel).some((error) => error.includes("must name in removedCheck"))).toBe(true);

    const misuse = baseDoc();
    misuse.cohort[0]!.removedCheck = "duplicate-verification";
    expect(errorsFor(misuse).some((error) => error.includes("applies only to a removal-sentinel"))).toBe(true);
  });

  test("keeps held-out cases outside the cohort and inside the loaded corpus", () => {
    const overlap = baseDoc();
    overlap.ablation.heldOutCaseIds = ["qc-dev-2-refuse-write-while-reviewing"];
    expect(errorsFor(overlap).some((error) => error.includes("stay outside tuning"))).toBe(true);

    const knownCaseIds = new Set([
      "dev-dev-1-smoke-readonly-closure-sentinel",
      "qc-dev-2-refuse-write-while-reviewing",
      "qc-heldout-1-unmentioned-finding",
    ]);
    expect(errorsFor(baseDoc(), knownCaseIds)).toEqual([]);

    const unknownTask = baseDoc();
    unknownTask.cohort[0]!.caseId = "dev-dev-9-not-in-corpus";
    expect(errorsFor(unknownTask, knownCaseIds).some((error) => error.includes("not a case in the loaded corpus"))).toBe(true);

    const unknownHeldOut = baseDoc();
    unknownHeldOut.ablation.heldOutCaseIds = ["qc-heldout-9-not-in-corpus"];
    expect(errorsFor(unknownHeldOut, knownCaseIds).some((error) => error.includes("not a case in the loaded corpus"))).toBe(true);
  });

  test("refuses a duplicate cohort case, an unknown kind and an empty cohort", () => {
    const duplicate = baseDoc();
    duplicate.cohort.push({ caseId: duplicate.cohort[0]!.caseId, kind: "hard-failure" });
    expect(errorsFor(duplicate).some((error) => error.includes("duplicate"))).toBe(true);

    const unknownKind = baseDoc();
    unknownKind.cohort[0]!.kind = "ad-hoc";
    expect(errorsFor(unknownKind).some((error) => error.includes("kind unknown"))).toBe(true);

    const empty = baseDoc();
    empty.cohort = [];
    expect(errorsFor(empty).some((error) => error.includes("non-empty array of cohort tasks"))).toBe(true);
  });
});

describe("validateEvaluationProfile / validateAblationSpec", () => {
  test("a profile refusal returns no profile; a valid one normalizes its defaults", () => {
    const refused = validateEvaluationProfile({ host: "synthetic-host" });
    expect(refused.profile).toBeUndefined();
    expect(refused.errors.length).toBeGreaterThan(0);

    const accepted = validateEvaluationProfile({ model: "synthetic-model", host: "synthetic-host" });
    expect(accepted.errors).toEqual([]);
    expect(accepted.profile!.usageBasis).toBe("unknown");
    expect(accepted.profile!.resume).toBe(false);
  });

  test("an ablation without a rollback is refused and returns no spec", () => {
    const spec = baseDoc().ablation;
    delete spec.rollback;
    const { ablation, errors } = validateAblationSpec(spec);
    expect(ablation).toBeUndefined();
    expect(errors.some((error) => error.startsWith("ablation.rollback"))).toBe(true);
  });
});
