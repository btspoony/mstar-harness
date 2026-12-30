import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { getCommandDefinitions } from "../src/definitions.js";
import { getCommandSchemas } from "../src/families/schema.js";
import type { CommandEnvelope } from "../src/types.js";
import {
  ACCEPTANCE_REPORT,
  ADR,
  invocation,
  KNOWLEDGE_DOC,
  lintCodes,
  lintDefinition,
  lintFiles,
  lintFilesWithCode,
  runLint,
  runLintInRepo,
  SPEC,
  SPECS_README,
  withRepo,
  withTree,
} from "./validation-lint.test-support.js";

function lintMarkers(envelope: CommandEnvelope): string[] {
  const payload = (envelope.status === "ok" ? envelope.data : envelope.details) as { results?: { markers?: string[] }[] } | undefined;
  return (payload?.results ?? []).flatMap((row) => row.markers ?? []);
}

describe("lint type derivation and artifact validators", () => {
  test("document validation derives a document type for the selected artifact", async () => {
    await withTree(
      { "SKILL.md": "---\nname: valid-skill\ndescription: A fixture skill for validating documents.\n---\nA valid skill.\n" },
      async (dir) => {
        const result = await lintDefinition().execute({ target: join(dir, "SKILL.md") }, invocation(dir));
        expect(result.status).toBe("ok");
      },
    );
  });

  test("a forced type narrows a directory walk to that type's extensions", async () => {
    await withTree(
      {
        "pkg/SKILL.md": "---\nname: valid-skill\ndescription: A fixture skill for validating documents.\n---\n// shortcut: one queue\n",
        "pkg/scan.ts": "// why: the fixture carries no code\n",
      },
      async (dir) => {
        const target = join(dir, "pkg");
        expect((await lintDefinition().execute({ target, type: "code" }, invocation(dir))).status).toBe("ok");
        expect((await lintDefinition().execute({ target, type: "provenance", profile: "mstar" }, invocation(dir))).status).toBe("ok");
      },
    );
  });

  test("unknown optional validator type is classified as usage", async () => {
    await withTree({ "SKILL.md": "---\nname: valid-skill\n---\nA valid skill.\n" }, async (dir) => {
      const result = await lintDefinition().execute({ target: join(dir, "SKILL.md"), type: "unknown" }, invocation(dir));
      expect(result).toMatchObject({ status: "usage", exitCode: 2, code: "usage" });
    });
  });

  test("aggregate diagnostics retain each selected document path", async () => {
    await withTree(
      {
        "one/SKILL.md": "---\nname: Bad Name\n---\nBody\n",
        "two/SKILL.md": "---\nname: Also Bad\n---\nBody\n",
      },
      async (dir) => {
        const result = await lintDefinition().execute({ target: dir, profile: "mstar" }, invocation(dir));
        expect(result).toMatchObject({
          status: "refused",
          details: {
            results: expect.arrayContaining([
              expect.objectContaining({ file: join(dir, "one", "SKILL.md"), violations: expect.any(Array) }),
              expect.objectContaining({ file: join(dir, "two", "SKILL.md"), violations: expect.any(Array) }),
            ]),
          },
        });
      },
    );
  });

  test("artifact validators run against small local fixtures", async () => {
    await withTree(
      {
        "SKILL.md": "---\nname: Bad Name\n---\nBody\n",
        "fixture-skill/SKILL.md": "---\nname: Bad Name\n---\nBody\n",
        "design/DESIGN.md": "# Design\n\nNo tokens.\n",
        "knowledge.md": "No frontmatter.\n",
      },
      async (dir) => {
        const rolesDir = join(dir, "roles");
        mkdirSync(rolesDir);
        const rolesValidate = getCommandDefinitions().find((item) => item.id === "roles.validate")!;
        expect((await lintDefinition().execute({ target: join(dir, "SKILL.md"), profile: "mstar" }, invocation(dir))).status).toBe("refused");
        expect((await lintDefinition().execute({ target: join(dir, "fixture-skill"), type: "skill" }, invocation(dir))).status).toBe("refused");
        expect((await lintDefinition().execute({ target: join(dir, "design"), type: "design-md" }, invocation(dir))).status).toBe("refused");
        expect((await lintDefinition().execute({ target: join(dir, "knowledge.md"), type: "compound" }, invocation(dir))).status).toBe("refused");
        expect((await rolesValidate.execute({ rolesDir, skillsDir: dir }, invocation(dir))).status).toBe("refused");
      },
    );
  });
});

describe("lint --profile", () => {
  test("the definition publishes the option with its default", () => {
    const descriptor = getCommandSchemas([lintDefinition()])[0]!;
    expect(descriptor.cli.options).toContainEqual(expect.objectContaining({ key: "profile", defaultValue: "generic" }));
    expect(descriptor.defaults.profile).toBe("generic");
  });

  test("an unknown profile value refuses with exit 2, naming both values", async () => {
    const result = await runLint(tmpdir(), { target: "x", profile: "strict" });
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain('usage: lint --profile must be generic | mstar, got "strict"');
  });

  test("an explicit mstar-only type under generic refuses, naming --profile mstar", async () => {
    const result = await withTree(
      { "plans/20260101-x.md": "# Plan\n\n## Goal\nShip TBD.\n" },
      (dir) => runLint(dir, { target: "plans", type: "plan", profile: "generic" }),
    );
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("runs mstar rules only - pass --profile mstar");
    expect(result.message).toContain("generic has no rule for plan | report | finding | acceptance | iteration | provenance");
  });

  test("a generic refusal recovery names no profile", async () => {
    const result = await withTree(
      { "only.md": `${ADR}\n\`\`\`\nunclosed\n` },
      (dir) => runLint(dir, { target: "only.md", type: "adr", profile: "generic" }),
    );
    expect(result.status).toBe("refused");
    const recovery = String(result.details?.recovery ?? "");
    expect(recovery).toContain("mstar lint <target>");
    expect(recovery).not.toContain("--profile");
  });

  test("a generic walk skips an mstar-only inferred type and still judges code", async () => {
    const result = await withTree(
      {
        "plans/20260101-x.md": "# Plan\n\n## Goal\nShip TBD.\n",
        "scan.ts": "// shortcut: one queue\nconst a = 1;\n",
      },
      (dir) => runLint(dir, { target: dir, profile: "generic" }),
    );
    expect(lintFiles(result).map((file) => file.replace(/\\/g, "/")).filter((file) => !file.includes("scan.ts"))).toEqual([]);
    expect(lintCodes(result)).toEqual(["lint.simplify.no-upgrade-path"]);
  });
});

describe("lint generic matrix", () => {
  test("skill: generic keeps the missing-frontmatter code and skips the name/description contract", async () => {
    const missing = await withTree({ "bad/SKILL.md": "# Body\n" }, (dir) => runLint(dir, { target: "bad/SKILL.md", profile: "generic" }));
    expect(JSON.stringify(missing.details)).toContain("lint.frontmatter.missing");
    const named = await withTree({ "bad/SKILL.md": "---\nname: My-Skill\n---\n\n# Body\n" }, (dir) => runLint(dir, { target: "bad/SKILL.md", profile: "generic" }));
    expect(named).toMatchObject({ status: "ok", exitCode: 0 });
  });

  test("adr tree: generic reports the fence and no bucket/class/status/section code", async () => {
    const tree = {
      "adr/nonsense/architecture/2026-01-01-x.md": ADR,
      "adr/implemented/nonsense/2026-01-02-y.md": ADR,
      "adr/archived/architecture/2026-01-03-z.md": ADR,
      "adr/implemented/architecture/2026-01-04-broken.md": `${ADR}\n\`\`\`\nunclosed\n`,
    };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "adr", type: "adr", profile: "generic" }));
    expect(lintCodes(generic)).toEqual(["lint.adr.fence-unclosed"]);

    const mstar = await withTree(tree, (dir) => runLint(dir, { target: "adr", type: "adr" }));
    expect(lintCodes(mstar)).toEqual(expect.arrayContaining(["lint.adr.bucket-unknown", "lint.adr.class-unknown", "lint.adr.archive-line-missing", "lint.adr.fence-unclosed"]));
  });

  test("adr file: generic checks the fence only, and a path outside {bucket}/{class}/ is not a usage error", async () => {
    const result = await withTree({ "notes/2026-01-04-loose.md": `${ADR}\n\`\`\`\nunclosed\n` }, (dir) => runLint(dir, { target: "notes/2026-01-04-loose.md", type: "adr", profile: "generic" }));
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.adr.fence-unclosed");
    expect(JSON.stringify(result.details)).not.toContain("lint.adr.name-shape");
    const data = result.details as { results: { violations: { message: string }[] }[] };
    expect(data.results[0]!.violations[0]!.message).toMatch(/^notes\/2026-01-04-loose\.md:/);
  });

  test("specs doc: generic reports the fence and skips the skeleton, name shape and local path", async () => {
    const doc = `${SPEC}\n## Consequences\n\nText.\n\nSee .mstar/plans/x.md.\n`;
    const generic = await withTree({ "specs/architecture/store-v2.md": doc }, (dir) => runLint(dir, { target: "specs/architecture/store-v2.md", type: "specs", profile: "generic" }));
    expect(generic).toMatchObject({ status: "ok", exitCode: 0 });

    const mstar = await withTree({ "specs/architecture/store-v2.md": doc }, (dir) => runLint(dir, { target: "specs/architecture/store-v2.md", type: "specs" }));
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.name-shape");
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.section-banned");
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.local-path");
  });

  test("specs tree: generic keeps a dead index link and skips the layout, index and not-linked codes", async () => {
    const tree = { "specs/README.md": "| Page | Topic |\n|---|---|\n| [gone](architecture/gone.md) | gone |\n", "specs/store.md": SPEC };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "specs", type: "specs", profile: "generic" }));
    expect(lintCodes(generic)).toEqual(["lint.specs.link-missing"]);
    expect(JSON.stringify(generic.details)).toContain("does not resolve");

    const mstar = await withTree(tree, (dir) => runLint(dir, { target: "specs", type: "specs" }));
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.location-invalid");
    expect(JSON.stringify(mstar.details)).toContain("not linked from README.md");
  });

  test("knowledge: generic keeps the missing-frontmatter code and skips every other schema code", async () => {
    const generic = await withTree(
      { "knowledge/a.md": "No frontmatter.\n", "knowledge/b.md": KNOWLEDGE_DOC.replace("severity: low\n", "") },
      (dir) => runLint(dir, { target: "knowledge", type: "knowledge", profile: "generic" }),
    );
    expect(lintCodes(generic)).toEqual(["compound.schema.missing-frontmatter"]);
  });

  test("an explicit single file of an mstar-only type keeps its row and carries no generic violation", async () => {
    const result = await withTree(
      { "plans/20260101-x.md": "# Plan\n\n## Goal\nShip TBD.\n" },
      (dir) => runLint(dir, { target: "plans/20260101-x.md", profile: "generic" }),
    );
    expect(result).toMatchObject({ status: "ok", exitCode: 0 });
    expect(lintFiles(result)).toHaveLength(1);
    expect(lintCodes(result)).toEqual([]);
  });

  test("a non-Markdown file under plans/ is code, so a walk and --type code agree", async () => {
    const tree = { "plans/scan.ts": "// shortcut: one queue\nconst a = 1;\n" };
    const walked = await withTree(tree, (dir) => runLint(dir, { target: dir, profile: "generic" }));
    const forced = await withTree(tree, (dir) => runLint(dir, { target: "plans", type: "code", profile: "generic" }));
    expect(lintCodes(walked)).toEqual(["lint.simplify.no-upgrade-path"]);
    expect(lintFiles(walked).map((file) => path.basename(file))).toEqual(lintFiles(forced).map((file) => path.basename(file)));
  });

  test("a template inside a bucket keeps the fence check under generic", async () => {
    const tree = { "adr/implemented/architecture/TEMPLATE.md": `${ADR}\n\`\`\`\nunclosed\n` };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "adr", type: "adr", profile: "generic" }));
    expect(lintCodes(generic)).toEqual(["lint.adr.fence-unclosed"]);
  });

  test("the refusal recovery keeps the profile and the type that selected the check", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    const recovery = result.status === "ok" ? "" : String(result.details?.recovery ?? "");
    expect(recovery).toContain("--type acceptance");
    expect(recovery).toContain("--profile mstar");
  });

  test("code: the comment rules are identical under both profiles", async () => {
    const tree = { "scan.ts": "// shortcut: one queue\n// returns the value\nconst a = 1;\n" };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "scan.ts", type: "code", profile: "generic" }));
    const mstar = await withTree(tree, (dir) => runLint(dir, { target: "scan.ts", type: "code" }));
    expect(lintCodes(generic)).toEqual(lintCodes(mstar));
    expect(lintCodes(generic)).toEqual(["lint.simplify.no-upgrade-path"]);
  });
});

describe("lint --type specs|adr — known types", () => {
  test("the usage string lists both document layers", async () => {
    const result = await runLint(tmpdir(), { target: "x", type: "nope" });
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.message).toContain("specs");
    expect(result.message).toContain("adr");
  });

  test("the definition description names both document layers", () => {
    expect(lintDefinition().description).toContain("specs");
    expect(lintDefinition().description).toContain("adr");
  });
});

describe("lint --type specs", () => {
  test("a directory target runs the tree check and passes on an indexed tree", async () => {
    const result = await withTree(
      { "specs/README.md": SPECS_README, "specs/architecture/store.md": SPEC },
      (dir) => runLint(dir, { target: "specs", type: "specs" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a file target checks one document and refuses a version suffix", async () => {
    const result = await withTree(
      { "specs/architecture/store-v2.md": SPEC },
      (dir) => runLint(dir, { target: "specs/architecture/store-v2.md", type: "specs" }),
    );
    expect(result.status).toBe("refused");
    expect(result.exitCode).toBe(1);
    expect(JSON.stringify(result.details)).toContain("lint.specs.name-shape");
  });

  test("a spec and an ADR copying a version refuse with their line", async () => {
    const spec = await withTree(
      { "specs/architecture/store.md": `${SPEC}\nRuntime needs Node >=24.18.0.\n` },
      (dir) => runLint(dir, { target: "specs/architecture/store.md", type: "specs" }),
    );
    expect(spec.status).toBe("refused");
    expect(JSON.stringify(spec.details)).toContain("lint.specs.version-pin");
    const pinned = await withTree(
      { "adr/implemented/architecture/2026-01-01-example.md": `${ADR}\nHeld at \`nsh-core = "0.8"\`.\n` },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(pinned.status).toBe("refused");
    expect(JSON.stringify(pinned.details)).toContain("lint.adr.version-pin");
  });

  test("a symbolic reference passes both document layers", async () => {
    const spec = await withTree(
      { "specs/architecture/store.md": `${SPEC}\nFloors live in \`package.json#engines\`.\n` },
      (dir) => runLint(dir, { target: "specs/architecture/store.md", type: "specs" }),
    );
    expect(spec).toMatchObject({ status: "ok", exitCode: 0 });
    const adr = await withTree(
      { "adr/implemented/architecture/2026-01-01-example.md": `${ADR}\nResolved by \`bun.lock\`.\n` },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(adr).toMatchObject({ status: "ok", exitCode: 0 });
  });

  test("the refusal carries the rerun recovery and per-file results", async () => {
    const result = await withTree(
      { "specs/architecture/store.md": "# Store\n" },
      (dir) => runLint(dir, { target: "specs", type: "specs" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("rerun mstar lint");
    const data = result.details as { results: Array<{ file: string; violations: { code: string }[] }> };
    const codes = data.results.flatMap((row) => row.violations.map((violation) => violation.code));
    expect(codes).toContain("lint.specs.index-missing");
    expect(codes).toContain("lint.specs.section-missing");
  });

  test("a named spec file and a named specs tree both honour the baseline", async () => {
    const pinned = `${SPEC}\nHeld at \`nsh-core = "0.8"\`.\n`;
    const baseline = `${JSON.stringify([{ file: "docs/specs/architecture/store.md", line: 23, claim: 'nsh-core = "0.8"', category: "exact-pin" }], null, 2)}\n`;
    await withRepo({
      "docs/specs/README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n",
      "docs/specs/architecture/store.md": pinned,
      "scripts/version-pin-baseline.json": baseline,
    }, async (dir) => {
      const named = await runLintInRepo(dir, { target: "docs/specs/architecture/store.md", type: "specs" });
      expect(named).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(named)).toContain("version-pin-migration");
      const tree = await runLintInRepo(dir, { target: "docs/specs", type: "specs" });
      expect(tree).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(tree)).toContain("version-pin-migration");

      writeFileSync(join(dir, "docs/specs/architecture/store.md"), `${pinned}Then \`other-core = "1.2"\`.\n`);
      for (const target of ["docs/specs/architecture/store.md", "docs/specs"]) {
        const refused = await runLintInRepo(dir, { target, type: "specs" });
        expect([target, refused.status]).toEqual([target, "refused"]);
        expect([target, JSON.stringify(refused).includes("lint.specs.version-pin")]).toEqual([target, true]);
      }
    });
  });

  test("a stale baseline row fails for a read file and is silent for an unread one", async () => {
    const pinned = `${SPEC}\nHeld at \`nsh-core = "0.8"\`.\n`;
    const baseline = [
      { file: "docs/specs/architecture/store.md", line: 23, claim: 'nsh-core = "0.8"', category: "exact-pin" },
      { file: "docs/specs/architecture/other.md", line: 9, claim: "4.x", category: "cohort" },
    ];
    await withRepo({
      "docs/specs/README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n| [other](architecture/other.md) | other |\n",
      "docs/specs/architecture/store.md": pinned,
      "docs/specs/architecture/other.md": SPEC,
      "scripts/version-pin-baseline.json": `${JSON.stringify(baseline, null, 2)}\n`,
    }, async (dir) => {
      const tree = await runLintInRepo(dir, { target: "docs/specs", type: "specs" });
      expect(tree.status).toBe("refused");
      expect(JSON.stringify(tree.details)).toContain("lint.version-pin-baseline-stale");
      expect(JSON.stringify(tree.details)).toContain("other.md");
      expect(lintFilesWithCode(tree, "lint.version-pin-baseline-stale"))
        .toEqual([join(dir, "docs/specs/architecture/other.md")]);

      const scoped = await runLintInRepo(dir, { target: "docs/specs/architecture/store.md", type: "specs" });
      expect(scoped).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(scoped)).toContain("version-pin-migration");
      expect(JSON.stringify(scoped)).not.toContain("version-pin-baseline-stale");
    });
  });
});

describe("lint --type acceptance", () => {
  test("the definition description names the acceptance type", () => {
    expect(lintDefinition().description).toContain("acceptance");
  });

  test("a complete acceptance report passes", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a missing gate reports lint.acceptance.frontmatter.missing", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.acceptance.frontmatter.missing");
  });

  test("gate: qc reports invalid", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance", "gate: qc") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.acceptance.frontmatter.invalid");
  });

  test("verdict: okay reports the accepted enum", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("verdict: Approve", "verdict: okay") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.acceptance.frontmatter.invalid");
    expect(details).toContain("Approve with residuals");
  });

  test("a directory target is refused, naming the report file", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review", type: "acceptance" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("--type acceptance");
    expect(result.message).toContain("report file");
  });

  test("the refusal recovery keeps the type that selected the check", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    expect(result.details?.recovery).toContain("--type acceptance");
    expect(JSON.stringify(result.details)).toContain("lint.acceptance.frontmatter.missing");
  });
});

describe("lint --type report --plan", () => {
  const HEADER = "---\nplan_id: 20261125-demo\n";
  const REPORT = [
    "## Task 1 report",
    "",
    "Scenario: first paint",
    "Criterion: PB-1",
    "Contract revision: r1",
    "Prototype revision: p1",
    "Contract result: match",
    "Prototype result: match",
    "Capture head: 0f0f0f0f; build: bun run build; serve: http://127.0.0.1:3000",
    "Artifact: .mstar/sdd/example/evidence/task-9/home.png",
    "",
  ].join("\n");
  const SCENARIO_PROSE = "## Task 1 report\n\nScenario: first paint looked right.\n\nChanged the renderer and checked the visible layout by eye.\n";

  test("a scenario naming the plan's declared revisions passes", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a stale revision refuses with the actual and the declared value", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r2\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.sdd-evidence.scenario-contract-revision-stale");
    expect(details).toContain("r1");
    expect(details).toContain("r2");
  });

  test("the recovery keeps the plan, the type and the profile so the rerun compares the same baselines", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r2\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const recovery = String(result.details?.recovery ?? "");
    expect(recovery).toContain("--type report");
    expect(recovery).toContain("--plan");
    expect(recovery).toContain("--profile mstar");
  });

  test("report lint without a plan stays a structure check", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report" }),
    );
    expect(result.status).toBe("ok");
  });

  test.each(["none", "behavioral"])("a %s plan does not turn incidental Scenario prose into a record", async (surface) => {
    const result = await withTree(
      {
        "task-1-report.md": SCENARIO_PROSE,
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: ${surface}\nverification_cadence: final\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("an N/A plan without a prototype declaration leaves Scenario prose alone", async () => {
    const result = await withTree(
      {
        "task-1-report.md": SCENARIO_PROSE,
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: none\nverification_cadence: final\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a visual + final plan still refuses an incomplete Scenario record", async () => {
    const result = await withTree(
      {
        "task-1-report.md": REPORT.replace("Contract result: match\n", ""),
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: visual\nverification_cadence: final\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.sdd-evidence.scenario-contract-result");
  });

  test.each(["sync-checkpoint", "async-sidecar"])("a visual + %s plan scopes final Scenario records away", async (cadence) => {
    const result = await withTree(
      {
        "task-1-report.md": SCENARIO_PROSE,
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: visual\nverification_cadence: ${cadence}\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test.each([
    ["surface", "verification_surface: visual\n", "verification_surface: visal\n", "verification_cadence: final\n"],
    ["cadence", "verification_cadence: final\n", "verification_cadence: finla\n", "verification_surface: visual\n"],
    ["surface with async cadence", "verification_surface: visual\n", "verification_surface: visal\n", "verification_cadence: async-sidecar\n"],
    ["cadence with behavioral surface", "verification_cadence: final\n", "verification_cadence: finla\n", "verification_surface: behavioral\n"],
  ])("a misspelled %s declaration cannot drop Scenario validation", async (_label, good, bad, otherAxis) => {
    const base = `${HEADER}goal_contract_revision: r1\nverification_surface: visual\nverification_cadence: final\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`
      .replace(good, bad)
      .replace("verification_surface: visual\n", otherAxis.startsWith("verification_surface:") ? otherAxis : "verification_surface: visual\n")
      .replace("verification_cadence: final\n", otherAxis.startsWith("verification_cadence:") ? otherAxis : "verification_cadence: final\n");
    const result = await withTree(
      { "task-1-report.md": REPORT.replace("Contract result: match\n", ""), "plan.md": base },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.sdd-evidence.scenario-contract-result");
  });

  test("--plan under another type is a usage error naming --type report", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", plan: "plan.md" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("--type report");
  });

  test("an explicitly empty --plan is a usage error rather than a structural run", async () => {
    for (const plan of ["", "   "]) {
      const result = await withTree(
        { "task-1-report.md": REPORT },
        (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan }),
      );
      expect(result.status).toBe("usage");
      if (result.status !== "usage") throw new Error(`expected a usage envelope for ${JSON.stringify(plan)}, got ${result.status}`);
      expect(result.exitCode).toBe(2);
      expect(result.message).toContain("--plan");
      expect(result.message).toContain("--type report");
    }
  });

  test("a plan declaring no contract revision is refused instead of comparing nothing", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}prototype_revision: p1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.code).toBe("usage");
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("goal_contract_revision");
    expect(result.message).not.toContain("frontmatter is unreadable");
  });

  test("an unreadable plan frontmatter is refused for that cause, not as a missing baseline", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}this line is not a declaration\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.code).toBe("usage");
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("plan frontmatter is unreadable");
    expect(result.message).toContain("plan lint");
    expect(result.message).not.toContain("declares no readable goal_contract_revision");
  });

  test("a plan declaring no prototype revision refuses the scenario instead of skipping the comparison", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.sdd-evidence.scenario-prototype-revision-undeclared");
    expect(details).toContain("prototype_revision");
  });

  test("a plan declaring an unconfirmed prototype baseline refuses the scenario instead of certifying it", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\nprototype_revision: p1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.sdd-evidence.scenario-prototype-revision-unconfirmed");
    expect(details).toContain("prototype_confirmation: owner-confirmed");
  });
});

describe("lint --type adr", () => {
  test("a directory target runs the tree check and passes on a valid tree", async () => {
    const result = await withTree(
      { "adr/implemented/architecture/2026-01-01-example.md": ADR },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(result.status).toBe("ok");
  });

  test("an archived record without an Archived: line is refused", async () => {
    const result = await withTree(
      { "adr/archived/architecture/2026-01-02-old.md": ADR },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.adr.archive-line-missing");
  });

  test("a file target checks that record, and a path outside {bucket}/{class}/ is a usage error", async () => {
    const inside = await withTree(
      { "adr/rejected/architecture/2026-01-03-moved.md": ADR },
      (dir) => runLint(dir, { target: "adr/rejected/architecture/2026-01-03-moved.md", type: "adr" }),
    );
    expect(inside.status).toBe("refused");
    expect(JSON.stringify(inside.details)).toContain("lint.adr.status-mismatch");

    const outside = await withTree(
      { "notes/2026-01-04-loose.md": ADR },
      (dir) => runLint(dir, { target: "notes/2026-01-04-loose.md", type: "adr" }),
    );
    expect(outside.status).toBe("usage");

    const bucketRoot = await withTree(
      { "adr/proposed/TEMPLATE.md": ADR },
      (dir) => runLint(dir, { target: "adr/proposed/TEMPLATE.md", type: "adr" }),
    );
    expect(bucketRoot.status).toBe("usage");
  });
});

describe("lint --type iteration", () => {
  const COMPASS = `# Iteration compass

## Plans

| plan_id | Name | Status | Notes |
|---------|------|--------|-------|
| p1-store | Store authority | Done | |
| p2-board | Planboard | Done | depends on p1 |

## PR stack

| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |
|---|---|---|---|---|---|---|
| s1 | p1-store | o/r #6 | layer <- main | a -> b | landed | merged |
`;

  test("a Done plan with no PR stack row is refused, naming the plan", async () => {
    const result = await withTree(
      { "iterations/iter-1/delivery-compass.md": COMPASS },
      (dir) => runLint(dir, { target: "iterations/iter-1/delivery-compass.md", type: "iteration" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.iteration.pr-stack-missing-row");
    expect(details).toContain("p2-board");
    expect(details).not.toContain("p1-store");
  });

  test("a walk over the iteration directory lands on the compass only", async () => {
    const result = await withTree(
      { "iterations/iter-1/delivery-compass.md": COMPASS, "iterations/iter-1/notes.md": "# Notes\n\nFree prose, no tables.\n" },
      (dir) => runLint(dir, { target: "iterations", type: "iteration" }),
    );
    expect(result.status).toBe("refused");
    const details = result.details as { results?: { file: string }[] };
    expect(details.results?.map(({ file }) => file.replace(/\\/g, "/"))).toEqual([
      expect.stringContaining("delivery-compass.md"),
    ]);
  });

  test("an unrelated markdown file is not treated as a compass", async () => {
    const result = await withTree(
      { "notes/readme.md": "# Notes\n\n## Plans\n\n| plan_id | Status |\n|---|---|\n| p1 | Done |\n" },
      (dir) => runLint(dir, { target: "notes", type: "iteration" }),
    );
    if (result.status !== "ok") throw new Error(`expected an ok envelope, got ${result.status}`);
    expect((result.data as { results: unknown[] }).results).toEqual([]);
  });

  test("an unrelated file named explicitly is not treated as a compass", async () => {
    const result = await withTree(
      { "notes/readme.md": "# Notes\n\n## Plans\n\n| plan_id | Status |\n|---|---|\n| p1 | Done |\n" },
      (dir) => runLint(dir, { target: "notes/readme.md", type: "iteration" }),
    );
    expect(result).toMatchObject({ status: "ok", exitCode: 0, data: { results: [] } });
  });
});

describe("lint --type adr|specs resolves its directory", () => {
  test("a repo declaring adr_dir resolves that directory", async () => {
    await withRepo({ ".mstarc": "[config]\nadr_dir=docs/adr\n", "docs/adr/implemented/architecture/2026-01-01-example.md": ADR }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "adr")]);
    });
  });

  test("a repo without .mstarc resolves the documented candidate chain", async () => {
    await withRepo({ "docs/adr/implemented/architecture/2026-01-01-example.md": ADR }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "adr")]);
    });
  });

  test("an explicit target wins and no resolver runs", async () => {
    await withRepo({
      ".mstarc": "[config]\nadr_dir=docs/adr\n",
      "docs/adr/implemented/architecture/2026-01-01-example.md": ADR,
      "elsewhere/archived/architecture/2026-01-02-old.md": ADR,
    }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "elsewhere", type: "adr" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.adr.archive-line-missing");
      expect(lintFiles(result)).toEqual([join(dir, "elsewhere", "archived", "architecture", "2026-01-02-old.md")]);
    });
  });

  test("an absent corpus refuses lint.corpus.absent and creates nothing", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result).toMatchObject({ exitCode: 1, code: "lint.corpus.absent" });
      const resolved = join(dir, ".agents", "adr");
      expect(result.message).toContain(resolved);
      expect(result.message).toContain("nothing was created");
      expect(result.details).toMatchObject({ type: "adr", key: "adr_dir", resolved, candidates: [resolved, join(dir, "docs", "adr")] });
      expect(result.details?.recovery).toContain("declare adr_dir in .mstarc");
      expect(existsSync(join(dir, ".agents"))).toBe(false);
    });
  });

  test("a declared but missing directory names the declaration, not a chain", async () => {
    await withRepo({ ".mstarc": "[config]\nadr_dir=docs/adr\n", "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result).toMatchObject({ code: "lint.corpus.absent", details: { resolved: join(dir, "docs", "adr") } });
      expect(result.message).toContain(`.mstarc [config] adr_dir = ${join(dir, "docs", "adr")}`);
      expect(result.message).toContain(`candidates tried: ${join(dir, "docs", "adr")}`);
    });
  });

  test("an empty declared directory is judged, not reported absent", async () => {
    await withRepo({ ".mstarc": "[config]\nadr_dir=docs/adr\n", "README.md": "# Repo\n" }, async (dir) => {
      mkdirSync(join(dir, "docs", "adr"), { recursive: true });
      const result = await runLintInRepo(dir, { type: "adr" });
      if (result.status !== "ok") throw new Error(`expected an ok envelope, got ${result.status}`);
      expect(JSON.stringify(result.data)).toBe(JSON.stringify({ results: [{ file: join(dir, "docs", "adr"), violations: [], markers: [] }] }));
    });
  });

  test("an empty declared specs tree is judged, not reported absent", async () => {
    await withRepo({ ".mstarc": "[config]\nspecs_dir=docs/specs\n", "README.md": "# Repo\n" }, async (dir) => {
      mkdirSync(join(dir, "docs", "specs"), { recursive: true });
      const result = await runLintInRepo(dir, { type: "specs" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "specs")]);
    });
  });

  test("omitting both the target and --type refuses with the corpus text", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, {});
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("--type adr | specs | knowledge");
    });
  });

  test("omitting the target under another type refuses naming the flag", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "plan" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("--type plan needs a target");
      expect(result.message).toContain("adr | specs | knowledge");
    });
  });

  test("an invocation outside a checkout refuses instead of guessing a root", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lint-norepo-"));
    try {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("is not inside one");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the published contract requires no field, and --type specs needs no target", async () => {
    expect(getCommandSchemas([lintDefinition()])[0]!.required).toEqual([]);
    await withRepo({ "docs/specs/README.md": SPECS_README, "docs/specs/architecture/store.md": SPEC }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "specs")]);
    });
  });
});

describe("lint --type knowledge", () => {
  test("a missing required field is refused under the engine's schema code", async () => {
    await withRepo({ "docs/knowledge/conventions/example.md": KNOWLEDGE_DOC.replace("severity: low\n", "") }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge" });
      expect(result.status).toBe("refused");
      expect(lintFiles(result)).toEqual([join(dir, "docs", "knowledge", "conventions", "example.md")]);
      expect(JSON.stringify(result.details)).toContain("compound.schema.missing-field");
    });
  });

  test("malformed frontmatter refused by document discovery is refused under the shared reader code", async () => {
    const malformed = KNOWLEDGE_DOC.replace("severity: low\n", "severity: low\n\tindented: tab\n");
    await withRepo({ "docs/knowledge/conventions/malformed.md": malformed }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge" });
      expect(result.status).toBe("refused");
      const file = join(dir, "docs", "knowledge", "conventions", "malformed.md");
      expect(lintFiles(result)).toEqual([file]);
      expect(lintFilesWithCode(result, "document.frontmatter.invalid")).toEqual([file]);
      expect(JSON.stringify(result.details)).toContain("indented: tab");
    });
  });

  test("every document is validated and a README is skipped", async () => {
    const missing = KNOWLEDGE_DOC.replace("severity: low", "");
    await withRepo({
      "docs/knowledge/README.md": "No frontmatter - this guide carries no schema.\n",
      "docs/knowledge/conventions/good.md": KNOWLEDGE_DOC,
      "docs/knowledge/conventions/bad.md": missing,
      "docs/knowledge/readme.md": "lowercase basename is skipped too\n",
    }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge" });
      expect(result.status).toBe("refused");
      const good = join(dir, "docs", "knowledge", "conventions", "good.md");
      const bad = join(dir, "docs", "knowledge", "conventions", "bad.md");
      expect([...lintFiles(result)].sort()).toEqual([good, bad].sort());
      const details = result.details as { results: { file: string; violations: { code: string }[] }[] };
      const codesByFile = new Map(details.results.map(({ file, violations }) => [file, violations.map(({ code }) => code)]));
      expect(codesByFile.get(good)).toEqual([]);
      expect(codesByFile.get(bad)).toEqual(["compound.schema.missing-field"]);
    });
  });

  test("a file target refuses, naming the compound lint type", async () => {
    await withRepo({ "docs/knowledge/conventions/good.md": KNOWLEDGE_DOC }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge/conventions/good.md", type: "knowledge" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("lint --type compound <doc> checks one document");
    });
  });

  test("single-document compound lint refuses the same malformed frontmatter through the shared reader", async () => {
    const malformed = KNOWLEDGE_DOC.replace("severity: low\n", "severity: low\n\tindented: tab\n");
    await withRepo({ "docs/knowledge/conventions/malformed.md": malformed }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge/conventions/malformed.md", type: "compound" });
      expect(result.status).toBe("refused");
      expect(lintCodes(result)).toContain("document.frontmatter.invalid");
      expect(JSON.stringify(result.details)).toContain("indented: tab");
    });
  });

  test("an absent knowledge root refuses lint.corpus.absent", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "knowledge" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result.code).toBe("lint.corpus.absent");
      expect(existsSync(join(dir, ".agents"))).toBe(false);
    });
  });

  test("emits compound.reference-missing advisories on existing docs and fails changed docs under --diff-base", async () => {
    const docWithRefs = KNOWLEDGE_DOC.replace("# Doc", "# Doc\n\nSee `src/missing.ts` and `src/present.ts`.");
    await withRepo({
      "src/present.ts": "export const present = true;\n",
      "docs/knowledge/conventions/legacy.md": docWithRefs,
    }, async (dir) => {
      const advisory = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge" });
      expect(advisory.status).toBe("ok");
      const markers = lintMarkers(advisory);
      expect(markers.some((m) => m.includes("compound.reference-missing") && m.includes("src/missing.ts"))).toBe(true);
      expect(markers.some((m) => m.includes("src/present.ts"))).toBe(false);

      const compound = await runLintInRepo(dir, { target: "docs/knowledge/conventions/legacy.md", type: "compound" });
      expect(compound.status).toBe("ok");
      expect(lintMarkers(compound).some((m) => m.includes("compound.reference-missing"))).toBe(true);

      writeFileSync(join(dir, "docs/knowledge/conventions/added.md"), docWithRefs);
      const gitArgs = ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"];
      execFileSync("git", [...gitArgs, "add", "-A"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", [...gitArgs, "commit", "-q", "-m", "add dead ref doc"], { cwd: dir, stdio: "ignore" });

      const strict = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge", diffBase: "HEAD~1" });
      expect(strict.status).toBe("refused");
      expect(lintCodes(strict)).toContain("compound.reference-missing");
      expect(lintFiles(strict)).toEqual([join(dir, "docs/knowledge/conventions/added.md")]);

      const strictCompound = await runLintInRepo(dir, { target: "docs/knowledge/conventions/added.md", type: "compound", diffBase: "HEAD~1" });
      expect(strictCompound.status).toBe("refused");
      expect(lintCodes(strictCompound)).toContain("compound.reference-missing");

      const untouchedCompound = await runLintInRepo(dir, { target: "docs/knowledge/conventions/legacy.md", type: "compound", diffBase: "HEAD~1" });
      expect(untouchedCompound.status).toBe("ok");
      expect(lintMarkers(untouchedCompound).some((m) => m.includes("compound.reference-missing"))).toBe(true);
    });
  });

  test("diff-base strict keeps identifier and ambiguous slash heuristics advisory", async () => {
    const gitArgs = ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"];
    await withRepo({
      "README.md": "# Repo\n",
      "src/present.ts": "export const present = true;\n",
      "docs/knowledge/conventions/api.md": KNOWLEDGE_DOC,
    }, async (dir) => {
      writeFileSync(
        join(dir, "docs/knowledge/conventions/api.md"),
        KNOWLEDGE_DOC.replace("# Doc", "# Doc\n\nUse `JSON.parse` and `foo/bar`."),
      );
      execFileSync("git", [...gitArgs, "add", "-A"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", [...gitArgs, "commit", "-q", "-m", "add identifier and ambiguous refs"], { cwd: dir, stdio: "ignore" });

      const result = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge", diffBase: "HEAD~1" });
      expect(result.status).toBe("ok");
      const markers = lintMarkers(result);
      expect(markers.some((m) => m.includes("compound.reference-missing") && m.includes("JSON.parse"))).toBe(true);
      expect(markers.some((m) => m.includes("compound.reference-missing") && m.includes("foo/bar"))).toBe(true);
    });
  });

  test("diff-base strict escalates only explicit repo path references on changed lines", async () => {
    const gitArgs = ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"];
    const baseDoc = KNOWLEDGE_DOC.replace("# Doc", "# Doc\n\nSeed `src/missing.ts`.");
    await withRepo({
      "src/present.ts": "export const present = true;\n",
      "docs/knowledge/conventions/line.md": baseDoc,
    }, async (dir) => {
      writeFileSync(join(dir, "docs/knowledge/conventions/line.md"), `${baseDoc}\nAppended context.\n`);
      execFileSync("git", [...gitArgs, "add", "-A"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", [...gitArgs, "commit", "-q", "-m", "append unchanged context"], { cwd: dir, stdio: "ignore" });

      const unchangedLine = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge", diffBase: "HEAD~1" });
      expect(unchangedLine.status).toBe("ok");
      expect(lintMarkers(unchangedLine).some((m) => m.includes("compound.reference-missing") && m.includes("src/missing.ts"))).toBe(true);

      const unchangedCompound = await runLintInRepo(dir, { target: "docs/knowledge/conventions/line.md", type: "compound", diffBase: "HEAD~1" });
      expect(unchangedCompound.status).toBe("ok");
      expect(lintMarkers(unchangedCompound).some((m) => m.includes("src/missing.ts"))).toBe(true);

      writeFileSync(
        join(dir, "docs/knowledge/conventions/line.md"),
        baseDoc.replace("src/missing.ts", "packages/engine/src/missing.ts"),
      );
      execFileSync("git", [...gitArgs, "add", "-A"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", [...gitArgs, "commit", "-q", "-m", "change path reference line"], { cwd: dir, stdio: "ignore" });

      const changedLine = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge", diffBase: "HEAD~1" });
      expect(changedLine.status).toBe("refused");
      expect(lintCodes(changedLine)).toContain("compound.reference-missing");

      const changedCompound = await runLintInRepo(dir, { target: "docs/knowledge/conventions/line.md", type: "compound", diffBase: "HEAD~1" });
      expect(changedCompound.status).toBe("refused");
      expect(lintCodes(changedCompound)).toContain("compound.reference-missing");
    });
  });

  test("diff-base strict escalates repeated references when any occurrence is on a changed line", async () => {
    const gitArgs = ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"];
    const baseDoc = KNOWLEDGE_DOC.replace("# Doc", "# Doc\n\nSeed `src/missing.ts`.");
    await withRepo({
      "src/present.ts": "export const present = true;\n",
      "docs/knowledge/conventions/repeat.md": baseDoc,
    }, async (dir) => {
      writeFileSync(join(dir, "docs/knowledge/conventions/repeat.md"), `${baseDoc}\nRepeat \`src/missing.ts\`.\n`);
      execFileSync("git", [...gitArgs, "add", "-A"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", [...gitArgs, "commit", "-q", "-m", "repeat stale path on changed line"], { cwd: dir, stdio: "ignore" });

      const knowledge = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge", diffBase: "HEAD~1" });
      expect(knowledge.status).toBe("refused");
      expect(lintCodes(knowledge)).toContain("compound.reference-missing");

      const compound = await runLintInRepo(dir, { target: "docs/knowledge/conventions/repeat.md", type: "compound", diffBase: "HEAD~1" });
      expect(compound.status).toBe("refused");
      expect(lintCodes(compound)).toContain("compound.reference-missing");
    });
  });
});

describe("lint on a connection that declared no workspace", () => {
  async function runLaunchDirectoryLint(cwd: string, input: Record<string, unknown>) {
    const definition = lintDefinition();
    const base = invocation(cwd);
    return definition.execute(definition.input.parse({ profile: "mstar", ...input }), { ...base, launchDirectory: true });
  }

  test("an omitted target refuses and asks for one instead of reading the launch directory", async () => {
    await withRepo({ "docs/knowledge/conventions/example.md": KNOWLEDGE_DOC }, async (dir) => {
      const result = await runLaunchDirectoryLint(dir, { type: "knowledge" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.code).toBe("command.invalid-input");
      expect(result.message).toContain("the lint target would come from this invocation's working directory");
      expect(result.details?.recovery).toContain("mstar mcp --workspace");
    });
  });

  test("an omitted target with no --type refuses too, rather than resolving the cwd", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n" }, async (dir) => {
      const result = await runLaunchDirectoryLint(dir, {});
      expect(result.status).toBe("usage");
      expect(result.code).toBe("command.invalid-input");
    });
  });

  test("a named absolute target still runs, so the rule refuses only the launch defaults", async () => {
    await withRepo({ "docs/knowledge/conventions/example.md": KNOWLEDGE_DOC }, async (dir) => {
      const result = await runLaunchDirectoryLint(dir, { target: join(dir, "docs/knowledge"), type: "knowledge" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs/knowledge", "conventions", "example.md")]);
    });
  });
});

describe("lint resolves a corpus, never a single document", () => {
  test("a .mstarc key pointing at a file refuses instead of checking that document", async () => {
    await withRepo({ ".mstarc": "[config]\nspecs_dir=docs/store.md\n", "docs/store.md": SPEC }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result.code).toBe("lint.corpus.not-directory");
      expect(result.message).toContain(join(dir, "docs", "store.md"));
      expect(result.message).toContain("which is a file");
      expect(result.details?.recovery).toContain("declare specs_dir in .mstarc as a directory");
    });
  });

  test("an explicitly passed file keeps the single-document check", async () => {
    await withRepo({ "docs/store.md": SPEC }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/store.md", type: "specs" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "store.md")]);
    });
  });
});

describe("lint names every candidate path a corpus refusal tried", () => {
  test("`.agents/specs` existing as a FILE still names the whole chain", async () => {
    await withRepo({ ".agents/specs": "a file, not a corpus\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result.code).toBe("lint.corpus.not-directory");
      expect(result.message).toContain(`is ${join(dir, ".agents", "specs")}, which is a file`);
      for (const candidate of [".agents/specs", "docs/specs", "specs"]) {
        expect(result.message).toContain(join(dir, candidate));
      }
      expect(result.details?.recovery).toContain("declare specs_dir in .mstarc as a directory");
    });
  });

  test("a candidate that exists as a file is named alongside the resolved path", async () => {
    await withRepo({ "docs/specs": "not a directory\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      for (const candidate of [".agents/specs", "docs/specs", "specs"]) {
        expect(result.message).toContain(join(dir, candidate));
      }
    });
  });
});
