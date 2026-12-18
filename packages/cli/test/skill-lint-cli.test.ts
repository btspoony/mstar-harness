/**
 * CLI `mstar skill lint` — canonical fixture parity (spec A4).
 * A sibling group covers frontmatter, five-question sections, and citation
 * discrimination through the shared CLI subprocess harness.
 *
 * Each case runs the real CLI as a subprocess over a materialized fixture
 * skill (`<skillId>/SKILL.md`) from the canonical corpus
 * `packages/engine/test/fixtures/skill-lint-profiles.json` and asserts the
 * DECISION — per-check verdicts (OK / FAIL / EXEMPT) plus the exact
 * violation-code lists — never ANSI prose. The dsh suite
 * (packages/dsh/tests/skill-lint.spec.ts) and the Guard5 suite
 * (scripts/drift-lint.test.ts) consume the same rows, so equal assertions
 * across the three files prove cross-consumer decision equivalence with the
 * fixture table as the pivot.
 *
 * Profile selection under test: the CLI now classifies with the shared
 * Engine classifier `classifySkillLint(resolved directory basename)` —
 * runtime aliases, `mstar-skill-authoring` strict, core EXEMPT (five-
 * question skipped; frontmatter + ephemeral still run), non-mstar strict.
 * The seam is exercised by rows whose identical alias bodies pass under a
 * runtime basename and fail under an authoring basename.
 *
 * Row note: the `missing-identity-defaults-authoring` row (`skillId: null`)
 * pins the API-level missing-identity case engine-side (and doc-only in
 * dsh); the CLI's identity source is always the resolved basename, so this
 * suite materializes that row under the doc's own non-mstar name — the
 * classified profile (strict authoring) and expected codes are identical.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runCli, withTempDir, type RunResult } from "./harness";
import { cliEnvelope, violationCodes } from "./support/cli-assertions";
import { SKILL_GOOD, SKILL_EPHEMERAL, SKILL_PLACEHOLDERS } from "./support/cli-content-fixtures";

const CLI_ROOT = resolve(import.meta.dir, "..");
const FIXTURE_PATH = join(CLI_ROOT, "..", "engine", "test", "fixtures", "skill-lint-profiles.json");

type FixtureRow = {
  id: string;
  skillId: string | null;
  doc: string;
  expectedKind: "core" | "runtime" | "authoring";
  expectedMode: "runtime" | "authoring" | null;
  expectedFiveQuestionCodes: string[] | null;
  expectedFrontmatterCodes: string[];
};

const FIXTURES = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as {
  schemaVersion: number;
  rows: FixtureRow[];
};

/** The lint decision fields, taken from the structured command response. */
type CheckVerdict = "OK" | "FAIL" | "EXEMPT";
type CliDecision = {
  exitCode: number | null;
  frontmatter: CheckVerdict;
  fiveQuestion: CheckVerdict;
  ephemeral: CheckVerdict;
  codes: string[];
};

function decide(res: RunResult, skillName: string): CliDecision {
  const response = JSON.parse(res.stdout) as {
    data?: { results?: Array<{ violations: Array<{ code: string }> }> };
    details?: { results?: Array<{ violations: Array<{ code: string }> }> };
  };
  const codes = (response.details?.results ?? response.data?.results ?? [])
    .flatMap((result) => result.violations.map((violation) => violation.code));
  const has = (prefix: string) => codes.some((code) => code.startsWith(prefix));
  return {
    exitCode: res.exitCode,
    frontmatter: has("lint.frontmatter.") ? "FAIL" : "OK",
    fiveQuestion: skillName === "mstar-harness-core"
      ? "EXEMPT"
      : has("skill-authoring.five-question.") ? "FAIL" : "OK",
    ephemeral: has("skill.ephemeral.") ? "FAIL" : "OK",
    codes,
  };
}

/** Materialize a fixture row as `<dir>/<skillName>/SKILL.md` and lint it. */
function lintFixtureRow(row: FixtureRow, dir: string): CliDecision {
  const skillName = row.skillId ?? "unparented-skill";
  mkdirSync(join(dir, skillName), { recursive: true });
  writeFileSync(join(dir, skillName, "SKILL.md"), row.doc);
  return decide(runCli(["lint", join(dir, skillName), "--type", "skill"]), skillName);
}

describe("mstar skill lint — canonical fixture decisions (spec A4)", () => {
  const tmpRoots: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "skill-lint-cli-"));
    tmpRoots.push(dir);
    return dir;
  };

  for (const row of FIXTURES.rows) {
    test(`fixture ${row.id}: ${row.expectedKind}/${row.expectedMode ?? "null"} decision`, () => {
      const decision = lintFixtureRow(row, tempDir());

      // Frontmatter stays active in every profile.
      expect(decision.frontmatter).toBe(row.expectedFrontmatterCodes.length === 0 ? "OK" : "FAIL");
      expect(decision.codes.filter((c) => c.startsWith("lint.frontmatter."))).toEqual(row.expectedFrontmatterCodes);

      // Five-question verdict follows the classified mode: EXEMPT = core
      // skip (mode null), OK/FAIL = ran with the classified mode.
      const wantFive: CheckVerdict =
        row.expectedMode === null ? "EXEMPT" : row.expectedFiveQuestionCodes!.length === 0 ? "OK" : "FAIL";
      expect(decision.fiveQuestion).toBe(wantFive);
      expect(decision.codes.filter((c) => c.startsWith("skill-authoring.five-question."))).toEqual(
        row.expectedFiveQuestionCodes ?? [],
      );

      // Ephemeral-citation check stays wired and clean on the fixture corpus.
      expect(decision.ephemeral).toBe("OK");
      expect(decision.codes.filter((c) => c.startsWith("skill.ephemeral."))).toEqual([]);

      // Exit decision: 1 iff any check failed.
      expect(decision.exitCode).toBe(wantFive === "FAIL" || decision.frontmatter === "FAIL" ? 1 : 0);
    });
  }

  test("classify-then-lint seam: identical alias body flips with the resolved basename (load-bearing)", () => {
    const row = FIXTURES.rows.find((r) => r.id === "runtime-alias-pass");
    expect(row).toBeDefined();
    const aliasDoc = row!.doc;

    // Runtime basename: alias headings cover — the lint ran in runtime mode.
    const runtimeDir = tempDir();
    mkdirSync(join(runtimeDir, "mstar-alias-body"), { recursive: true });
    writeFileSync(join(runtimeDir, "mstar-alias-body", "SKILL.md"), aliasDoc);
    const runtimeDecision = decide(runCli(["lint", join(runtimeDir, "mstar-alias-body"), "--type", "skill"]), "mstar-alias-body");
    expect(runtimeDecision.exitCode).toBe(0);
    expect(runtimeDecision.fiveQuestion).toBe("OK");

    // Authoring basename: the SAME body fails strict with exactly the
    // uncovered-question codes (runtime aliases do not rescue it).
    const authoringDir = tempDir();
    mkdirSync(join(authoringDir, "plain-skill"), { recursive: true });
    writeFileSync(join(authoringDir, "plain-skill", "SKILL.md"), aliasDoc);
    const authoringDecision = decide(runCli(["lint", join(authoringDir, "plain-skill"), "--type", "skill"]), "plain-skill");
    expect(authoringDecision.fiveQuestion).toBe("FAIL");
    expect(
      authoringDecision.codes.filter((c) => c.startsWith("skill-authoring.five-question.")),
    ).toEqual([
      "skill-authoring.five-question.workflow",
      "skill-authoring.five-question.decision-rules",
      "skill-authoring.five-question.evidence",
      "skill-authoring.five-question.references",
    ]);
  });

  test("identity source is the resolved directory basename, never the YAML name (load-bearing)", () => {
    // `misleading-yaml-core-third-party`: YAML `name: mstar-harness-core`
    // under a third-party basename stays authoring — the core exemption is
    // NOT reachable through frontmatter.
    const row = FIXTURES.rows.find((r) => r.id === "misleading-yaml-core-third-party");
    expect(row).toBeDefined();
    const decision = lintFixtureRow(row!, tempDir());
    expect(decision.fiveQuestion).toBe("FAIL");
    expect(decision.codes.filter((c) => c.startsWith("skill-authoring.five-question."))).toEqual(
      row!.expectedFiveQuestionCodes,
    );
  });

  afterAll(() => {
    for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// mstar skill lint
// ---------------------------------------------------------------------------

describe("mstar skill lint — frontmatter + five-question body + ephemeral citations", () => {
  test("well-formed skill → all checks OK, exit 0", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      mkdirSync(join(dir, "skill"));
      writeFileSync(join(dir, "skill", "SKILL.md"), SKILL_GOOD);
      const result = runCli(["lint", join(dir, "skill"), "--type", "skill"]);
      expect(result.exitCode).toBe(0);
      expect(violationCodes(result)).toEqual([]);
    });
  });

  test("body missing five-question sections → skill-authoring.five-question.*, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      mkdirSync(join(dir, "skill"));
      writeFileSync(
        join(dir, "skill", "SKILL.md"),
        "---\nname: sample-skill\ndescription: Validates harness fixtures during CLI smoke tests.\n---\n\n## Intro\n\nNo sections here.\n",
      );
      const result = runCli(["lint", join(dir, "skill"), "--type", "skill"]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toEqual(expect.arrayContaining(["skill-authoring.five-question.load-order", "skill-authoring.five-question.evidence"]));
    });
  });

  test("bad frontmatter → lint.frontmatter.name.format, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      mkdirSync(join(dir, "skill"));
      writeFileSync(join(dir, "skill", "SKILL.md"), "---\nname: Bad-Name\n---\n\n## Load Order\n## Workflow\n## Decision Rules\n## Evidence\n## References\n");
      const result = runCli(["lint", join(dir, "skill"), "--type", "skill"]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("lint.frontmatter.name.format");
    });
  });

  test("missing SKILL.md → exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      mkdirSync(join(dir, "skill"));
      const result = runCli(["lint", join(dir, "skill"), "--type", "skill"]);
      expect(result.exitCode).toBe(1);
      expect(cliEnvelope(result, "refused").message).toContain("SKILL.md");
    });
  });

  test("missing <skill-dir> arg → usage, exit 2", () => {
    const result = runCli(["lint", "--type", "skill"]);
    expect(result.exitCode).toBe(2);
    expect(cliEnvelope(result, "usage").message).toContain("skill");
  });

  test("concrete task-artifact citation → skill.ephemeral.task-artifact, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      mkdirSync(join(dir, "skill"));
      writeFileSync(join(dir, "skill", "SKILL.md"), SKILL_EPHEMERAL);
      const result = runCli(["lint", join(dir, "skill"), "--type", "skill"]);
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused");
      expect(violationCodes(result)).toContain("skill.ephemeral.task-artifact");
      expect(JSON.stringify(envelope)).toContain("task-3-report");
    });
  });

  test("concrete sdd deeplink → skill.ephemeral.sdd-deeplink, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      mkdirSync(join(dir, "skill"));
      writeFileSync(join(dir, "skill", "SKILL.md"), SKILL_EPHEMERAL);
      const result = runCli(["lint", join(dir, "skill"), "--type", "skill"]);
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused");
      expect(violationCodes(result)).toContain("skill.ephemeral.sdd-deeplink");
      expect(JSON.stringify(envelope)).toContain(".mstar/sdd/20260815-x");
    });
  });

  test("placeholder citation forms → ephemeral checklist OK, exit 0 (discrimination contract)", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      mkdirSync(join(dir, "skill"));
      writeFileSync(join(dir, "skill", "SKILL.md"), SKILL_PLACEHOLDERS);
      const result = runCli(["lint", join(dir, "skill"), "--type", "skill"]);
      expect(result.exitCode).toBe(0);
      expect(violationCodes(result)).toEqual([]);
    });
  });
});
