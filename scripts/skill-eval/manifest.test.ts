/**
 * scripts/skill-eval/manifest.test.ts — evaluation profile and one-finding
 * ablation contract.
 *
 * Synthetic authored documents only: these cases prove validation, safe
 * defaults and named refusals, never a measured model result.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ABLATION_SCHEMA_VERSION,
  computeCaseIntegrityHash,
  computeConfigHash,
  prepareManifest,
  validateAblationFile,
  validateAblationSpec,
  validateConfig,
  validateEvaluationProfile,
  type EvalManifest,
  type Io,
} from "./manifest.ts";
import { manifestIntegrityErrors } from "./runner.ts";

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

function baseConfig(): Record<string, unknown> {
  return {
    plan: "synthetic-prepare-config",
    sourceRefs: { baseline: "a".repeat(40), candidate: "b".repeat(40) },
    cli: { path: "/opt/eval-cli", version: "eval-cli 0.0.0", helpHash: "c".repeat(64) },
    requestedModel: null,
    requestedModelReason: "synthetic fixture",
    observedModel: null,
    observedModelReason: "synthetic fixture",
    ambient: { status: "engine-advisory", evidence: "synthetic fixture" },
    sandbox: "read-only",
    timeoutMs: 600000,
    repeats: 1,
    interleaveSeed: 20261210,
    usageBasis: "unknown",
  };
}

/** A config whose recorded execution facts agree with `doc`, as prepare requires. see scripts/skill-eval/README.md */
function declaredConfig(doc: Doc = baseDoc()): Record<string, unknown> {
  const baseline = doc.ablation.baseline;
  const baselineRef =
    baseline && typeof baseline === "object" && "sourceRef" in baseline && typeof baseline.sourceRef === "string"
      ? baseline.sourceRef
      : "";
  return {
    ...baseConfig(),
    sourceRefs: { baseline: baselineRef, candidate: "c".repeat(40) },
    observedModel: typeof doc.profile.model === "string" ? doc.profile.model : null,
    observedModelReason: typeof doc.profile.model === "string" ? null : "synthetic fixture",
    usageBasis: typeof doc.profile.usageBasis === "string" ? doc.profile.usageBasis : "unknown",
  };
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

  test("refuses a non-string modelReason even when the model is named", () => {
    const doc = baseDoc();
    doc.profile.modelReason = 42;
    expect(errorsFor(doc).some((error) => error.startsWith("evaluation.profile.modelReason"))).toBe(true);
  });

  test("refuses an ablation without a rollback and returns no spec", () => {
    const spec = baseDoc().ablation;
    delete spec.rollback;
    const { ablation, errors } = validateAblationSpec(spec);
    expect(ablation).toBeUndefined();
    expect(errors.some((error) => error.startsWith("ablation.rollback"))).toBe(true);
  });
});

describe("ablation list validation", () => {
  test("refuses duplicate removed checks and non-string list entries", () => {
    const duplicate = baseDoc();
    duplicate.ablation.removedChecks = ["check-a", "check-a"];
    expect(errorsFor(duplicate).some((error) => error.includes("must not repeat a check id"))).toBe(true);

    const badCriteria = baseDoc();
    badCriteria.ablation.completionCriteria = ["observable", 42];
    expect(errorsFor(badCriteria).some((error) => error.startsWith("ablation.completionCriteria entries"))).toBe(true);

    const badHeldOut = baseDoc();
    badHeldOut.ablation.heldOutCaseIds = [null];
    expect(errorsFor(badHeldOut).some((error) => error.startsWith("ablation.heldOutCaseIds entries"))).toBe(true);
  });
});

describe("prepare config evaluation", () => {
  test("accepts a declared ablation document and binds it into the config hash", () => {
    const plain = validateConfig(baseConfig());
    const declared = validateConfig({ ...declaredConfig(), evaluation: baseDoc() });

    expect(plain.errors).toEqual([]);
    expect(declared.errors).toEqual([]);
    expect(declared.config!.evaluation?.ablation.finding.id).toBe("f-1-duplicate-review");
    expect(computeConfigHash(declared.config!)).not.toBe(computeConfigHash(plain.config!));
    expect(computeConfigHash({ ...plain.config!, evaluation: undefined })).toBe(computeConfigHash(plain.config!));
  });

  test("refuses a document whose baseline pin, model or usage basis contradicts the config", () => {
    const baseline = baseDoc();
    baseline.ablation.baseline = { sourceRef: "d".repeat(40) };
    const baselineErrors = validateConfig({ ...declaredConfig(), evaluation: baseline }).errors;
    expect(baselineErrors.some((error) => error.startsWith("evaluation.ablation.baseline.sourceRef") && error.includes("sourceRefs.baseline"))).toBe(true);

    const modelErrors = validateConfig({ ...declaredConfig(), evaluation: baseDoc(), observedModel: "other-model" }).errors;
    expect(modelErrors.some((error) => error.startsWith("evaluation.profile.model") && error.includes("observedModel"))).toBe(true);

    const unrecordedErrors = validateConfig({
      ...declaredConfig(),
      evaluation: baseDoc(),
      observedModel: null,
      observedModelReason: "the event stream exposes no model identity",
    }).errors;
    expect(unrecordedErrors.some((error) => error.startsWith("evaluation.profile.model"))).toBe(true);

    const basisErrors = validateConfig({ ...declaredConfig(), evaluation: baseDoc(), usageBasis: "cumulative" }).errors;
    expect(basisErrors.some((error) => error.startsWith("evaluation.profile.usageBasis") && error.includes("usageBasis"))).toBe(true);
  });

  test("names the omission recovery for an explicit null evaluation", () => {
    const { config, errors } = validateConfig({ ...baseConfig(), evaluation: null });
    expect(config).toBeUndefined();
    expect(errors.some((error) => error.includes("omit the evaluation key") && error.includes("no experiment"))).toBe(true);
  });

  test("refuses an invalid ablation document with its named cohort refusal", () => {
    const { config, errors } = validateConfig({ ...baseConfig(), evaluation: { ...baseDoc(), cohort: [] } });
    expect(config).toBeUndefined();
    expect(errors.some((error) => error.includes("non-empty array of cohort tasks"))).toBe(true);
  });
});

describe("prepare evaluation seam", () => {
  const REPO_ROOT = "/repo";
  const OUT_DIR = `${REPO_ROOT}/.tmp/skill-eval/prepare-seam`;
  const CONFIG_PATH = `${OUT_DIR}/config.json`;
  const CASES_PATH = join(import.meta.dir, "cases.json");
  const corpus = JSON.parse(readFileSync(CASES_PATH, "utf8")) as {
    cases: { id: string; split: "dev" | "heldout" }[];
  };
  const devCaseIds = corpus.cases.filter((c) => c.split === "dev").map((c) => c.id);
  const heldOutCaseIds = corpus.cases.filter((c) => c.split === "heldout").map((c) => c.id);

  function memoryIo() {
    const files = new Map<string, string>();
    const io: Io = {
      readText: (path) => {
        const value = files.get(path);
        if (value === undefined) throw new Error(`ENOENT: ${path}`);
        return value;
      },
      writeText: (path, content) => {
        files.set(path, content);
      },
      ensureDir: () => {},
      exists: (path) => files.has(path),
      realpath: (path) => path,
    };
    return { files, io };
  }

  function evaluationDoc() {
    const doc = baseDoc();
    doc.cohort = [
      { caseId: devCaseIds[0]!, kind: "long-work" },
      { caseId: devCaseIds[1]!, kind: "hard-failure" },
    ];
    doc.ablation.heldOutCaseIds = heldOutCaseIds;
    return doc;
  }

  function corpusWithToolBoundary(caseId: string, toolBoundary: unknown): string {
    const parsed = JSON.parse(readFileSync(CASES_PATH, "utf8")) as { cases: Record<string, unknown>[] };
    parsed.cases.find((c) => c.id === caseId)!.toolBoundary = toolBoundary;
    return JSON.stringify(parsed);
  }

  async function prepareWith(
    doc: Doc,
    configOverrides: Record<string, unknown> = {},
    casesText: string = readFileSync(CASES_PATH, "utf8"),
  ) {
    const { files, io } = memoryIo();
    files.set(CASES_PATH, casesText);
    files.set(CONFIG_PATH, JSON.stringify({ ...declaredConfig(doc), ...configOverrides, evaluation: doc }));
    const result = await prepareManifest({
      configPath: CONFIG_PATH,
      casesPath: CASES_PATH,
      outDir: OUT_DIR,
      repoRoot: REPO_ROOT,
      io,
      readSourceTree: async () => ({}),
      readMeasurementSource: async () => ({ commit: "a".repeat(40), dirty: false }),
      exec: async () => {
        throw new Error("prepare must not spawn a subprocess in this fixture");
      },
    });
    return { result, files };
  }

  test("carries a declared toolBoundary into the prepared case and its integrity hash", async () => {
    const boundary = { allowedTools: ["mstar_schema"], forbiddenTools: ["mstar_issue"] };
    const { result } = await prepareWith(evaluationDoc(), {}, corpusWithToolBoundary(devCaseIds[0]!, boundary));

    expect(result.exit).toBe(0);
    const prepared = result.manifest!.cases.find((c) => c.id === devCaseIds[0]!)!;
    expect(prepared.toolBoundary).toEqual(boundary);
    expect(computeCaseIntegrityHash(prepared)).toBe(prepared.integrityHash);
    const mutated = { ...prepared, toolBoundary: { allowedTools: ["mstar_schema"], forbiddenTools: ["mstar_plan"] } };
    expect(computeCaseIntegrityHash(mutated)).not.toBe(prepared.integrityHash);
  });

  test("refuses a malformed case toolBoundary before writing a manifest", async () => {
    for (const bad of [{ allowedTools: "mstar_schema" }, { forbiddenTools: [""] }, {}, null]) {
      const { result, files } = await prepareWith(evaluationDoc(), {}, corpusWithToolBoundary(devCaseIds[0]!, bad));

      expect(result.exit).toBe(2);
      expect(result.errors.some((error) => error.includes("toolBoundary"))).toBe(true);
      expect(files.has(`${OUT_DIR}/manifest.json`)).toBe(false);
    }
  });

  test("records the validated ablation document in the prepared manifest", async () => {
    const { result, files } = await prepareWith(evaluationDoc());

    expect(result.errors).toEqual([]);
    expect(result.exit).toBe(0);
    expect(result.manifest!.evaluation?.ablation.finding.id).toBe("f-1-duplicate-review");
    expect(result.manifest!.evaluation?.ablation.heldOutCaseIds).toEqual(heldOutCaseIds);
    const written = JSON.parse(files.get(result.manifestPath!)!) as { evaluation?: unknown };
    expect(written.evaluation).toBeDefined();
  });

  test("refuses a contradictory document before writing a manifest", async () => {
    const { result, files } = await prepareWith(evaluationDoc(), { usageBasis: "cumulative" });

    expect(result.exit).toBe(2);
    expect(result.errors.some((error) => error.startsWith("evaluation.profile.usageBasis"))).toBe(true);
    expect(files.has(`${OUT_DIR}/manifest.json`)).toBe(false);
  });

  test("refuses a prepared manifest whose document contradicts its recorded facts", async () => {
    const { result } = await prepareWith(evaluationDoc());
    const contradictory = { ...result.manifest!, usageBasis: "cumulative" as const };

    expect(manifestIntegrityErrors(contradictory).some((error) => error.startsWith("evaluation.profile.usageBasis"))).toBe(true);
  });

  test("refuses a null or partial evaluation with its named shape error", async () => {
    const { result } = await prepareWith(evaluationDoc());
    const manifest = result.manifest!;
    const evaluation = manifest.evaluation!;
    const integrityFor = (value: unknown) =>
      manifestIntegrityErrors({ ...manifest, evaluation: value } as unknown as EvalManifest);
    const without = (key: "profile" | "ablation") => {
      const copy: Record<string, unknown> = { ...evaluation };
      delete copy[key];
      return copy;
    };

    expect(integrityFor(null).some((error) => error.startsWith("manifest.evaluation must be an object"))).toBe(true);
    expect(integrityFor(without("profile")).some((error) => error.startsWith("manifest.evaluation.profile must be an object"))).toBe(true);
    expect(integrityFor(without("ablation")).some((error) => error.startsWith("manifest.evaluation.ablation must be an object"))).toBe(true);
  });

  test("refuses a held-out declaration that omits a corpus held-out case", async () => {
    const doc = evaluationDoc();
    doc.ablation.heldOutCaseIds = heldOutCaseIds.slice(0, 1);
    const { result, files } = await prepareWith(doc);

    expect(result.exit).toBe(2);
    expect(result.errors.some((error) => error.includes("must equal the corpus held-out split") && error.includes("missing"))).toBe(true);
    expect(files.has(`${OUT_DIR}/manifest.json`)).toBe(false);
  });

  test("refuses a cohort case id that is not in the loaded corpus", async () => {
    const doc = evaluationDoc();
    doc.cohort[0] = { caseId: "case-not-in-the-corpus", kind: "long-work" };
    const { result, files } = await prepareWith(doc);

    expect(result.exit).toBe(2);
    expect(result.errors.some((error) => error.includes("case-not-in-the-corpus") && error.includes("not a case in the loaded corpus"))).toBe(true);
    expect(files.has(`${OUT_DIR}/manifest.json`)).toBe(false);
  });
});
