/** see scripts/adr-check.ts */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import { ADR_BUCKETS, ADR_CLASSES, checkAdrTree, type AdrFailureCode } from "./adr-check.ts";

const ADR_ROOT = "docs/adr";

/** Write `files` (path under docs/adr -> text) into a fresh temp repo and
 * hand the repo root to `run`. */
function withTree<T>(files: Record<string, string>, run: (repoRoot: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "adr-check-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      const target = join(dir, ADR_ROOT, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    const result = run(dir);
    if (result !== null && typeof result === "object" && "then" in result && typeof result.then === "function") {
      throw new Error("withTree callback must be synchronous — an async callback would outlive its temp directory");
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A record body with the given sections, a Status line agreeing with
 * `status`, and nothing else. */
function record(status: string, sections: string[], why = "because"): string {
  const body = sections.flatMap((name) => [`## ${name}`, "", "Body text.", ""]);
  return ["# ADR: Example record", "", `Status: ${status} — ${why}`, "", ...body].join("\n");
}

const IMPLEMENTED_SECTIONS = ["Problem", "Decision", "Alternatives considered", "Consequences"];
const PROPOSED_SECTIONS = ["Problem", "Proposal", "Alternatives considered", "Acceptance criteria", "Risks"];
const REJECTED_SECTIONS = ["Problem", "Proposal", "Alternatives considered"];

function expectFailure(
  files: Record<string, string>,
  code: AdrFailureCode,
  run: (repoRoot: string) => ReturnType<typeof checkAdrTree> = checkAdrTree,
) {
  const result = withTree(files, run);
  expect(result.failures.map((f) => f.code)).toEqual([code]);
  return result.failures[0]!;
}

describe("checkAdrTree — positive control", () => {
  test("well-formed implemented/architecture record passes with 1 record and no failures", () => {
    const result = withTree(
      { "implemented/architecture/2026-01-01-example.md": record("implemented", IMPLEMENTED_SECTIONS) },
      checkAdrTree,
    );
    expect(result.records).toBe(1);
    expect(result.failures).toEqual([]);
  });
});

describe("checkAdrTree — failure codes", () => {
  test("adr.bucket-unknown: a directory outside the three buckets fails and names all three", () => {
    const failure = expectFailure(
      { "archive/architecture/2026-01-02-old.md": record("implemented", IMPLEMENTED_SECTIONS) },
      "adr.bucket-unknown",
    );
    expect(failure.message).toContain(`${ADR_ROOT}/archive`);
    for (const bucket of ADR_BUCKETS) expect(failure.recovery).toContain(`${bucket}/`);
  });

  test("adr.class-unknown: an unknown class directory fails and lists all six classes", () => {
    const failure = expectFailure(
      { "proposed/refactor/2026-01-03-refactor.md": record("proposed", PROPOSED_SECTIONS) },
      "adr.class-unknown",
    );
    expect(failure.message).toContain(`${ADR_ROOT}/proposed/refactor`);
    for (const cls of ADR_CLASSES) expect(failure.recovery).toContain(`${cls}/`);
  });

  test("adr.status-mismatch: an implemented record under rejected/ fails and the recovery names the move", () => {
    const failure = expectFailure(
      { "rejected/architecture/2026-01-04-moved.md": record("implemented", REJECTED_SECTIONS) },
      "adr.status-mismatch",
    );
    expect(failure.message).toContain(`${ADR_ROOT}/rejected/architecture/2026-01-04-moved.md`);
    expect(failure.recovery).toContain("implemented/architecture");
  });

  test("adr.section-missing: a proposed record without ## Alternatives considered names that heading", () => {
    const failure = expectFailure(
      {
        "proposed/feature/2026-01-05-missing.md": record("proposed", [
          "Problem",
          "Proposal",
          "Acceptance criteria",
          "Risks",
        ]),
      },
      "adr.section-missing",
    );
    expect(failure.message).toContain("## Alternatives considered");
    expect(failure.recovery).toContain("## Alternatives considered");
  });

  test("adr.section-banned: an implemented record carrying ## Proposal fails with the fold/delete recovery", () => {
    const failure = expectFailure(
      {
        "implemented/architecture/2026-01-06-banned.md": record("implemented", [
          ...IMPLEMENTED_SECTIONS,
          "Proposal",
        ]),
      },
      "adr.section-banned",
    );
    expect(failure.message).toContain("## Proposal");
    expect(failure.recovery).toContain("## Decision");
  });

  test("adr.index-forbidden: an INDEX.md under docs/adr/ fails and names the path as the index", () => {
    const failure = expectFailure({ "INDEX.md": "# Index\n" }, "adr.index-forbidden");
    expect(failure.message).toContain(`${ADR_ROOT}/INDEX.md`);
    expect(failure.recovery).toContain("path + directory is the index");
  });

  test("adr.name-shape: a record named example.md fails with the required shape and an example", () => {
    const failure = expectFailure(
      { "implemented/architecture/example.md": record("implemented", IMPLEMENTED_SECTIONS) },
      "adr.name-shape",
    );
    expect(failure.message).toContain(`${ADR_ROOT}/implemented/architecture/example.md`);
    expect(failure.recovery).toContain("yyyy-mm-dd-topic.md");
    expect(failure.recovery).toContain("2026-01-01-example-topic.md");
  });
});

// see scripts/adr-check.test.ts — `implemented/` is the live bucket; a demoted
// record moves to `archived/` and the rule is single-file.
describe("checkAdrTree — implemented-superseded", () => {
  test("adr.implemented-superseded: an implemented record carrying Superseded-by fails with the move in the message", () => {
    const body = record("implemented", IMPLEMENTED_SECTIONS).replace(
      "Status: implemented — because",
      "Status: implemented — because\nSuperseded-by: 2026-02-01-replacement.md",
    );
    const failure = expectFailure(
      { "implemented/architecture/2026-01-14-demoted.md": body },
      "adr.implemented-superseded",
    );
    expect(failure.message).toContain(`${ADR_ROOT}/implemented/architecture/2026-01-14-demoted.md`);
    // see scripts/adr-check.test.ts — recovery names the archived move, the
    // premature-header removal, and tree-relative destinations.
    expect(failure.recovery).toContain("archived/architecture/2026-01-14-demoted.md");
    expect(failure.recovery).not.toContain("docs/adr/archived");
    expect(failure.recovery).toContain("Archived:");
    expect(failure.recovery).toContain("2026-02-01-replacement.md");
    expect(failure.recovery).toContain("Superseded-by:");
    expect(failure.recovery).toContain("remove the Superseded-by: line");
  });

  test("an archived record with Archived: and Superseded-by passes", () => {
    const body = record("implemented", IMPLEMENTED_SECTIONS).replace(
      "Status: implemented — because",
      "Status: implemented — because\nArchived: 2026-01-15 — superseded by 2026-02-01-replacement.md\nSuperseded-by: 2026-02-01-replacement.md",
    );
    const result = withTree({ "archived/architecture/2026-01-15-demoted.md": body }, checkAdrTree);
    expect(result.records).toBe(1);
    expect(result.failures).toEqual([]);
  });

  test("an implemented record carrying only Supersedes: passes (the replacement stays live)", () => {
    const body = record("implemented", IMPLEMENTED_SECTIONS).replace(
      "Status: implemented — because",
      "Status: implemented — because\nSupersedes: 2026-01-01-older.md",
    );
    const result = withTree({ "implemented/architecture/2026-01-16-replacement.md": body }, checkAdrTree);
    expect(result.failures).toEqual([]);
  });
});

describe("checkAdrTree — headings inside fenced code blocks", () => {
  test("a banned heading quoted in a fence passes (it is not a section)", () => {
    const body = record("implemented", IMPLEMENTED_SECTIONS).replace(
      "## Decision\n",
      "```markdown\n## Proposal\n\nProposal-era shape, quoted as an example.\n```\n\n## Decision\n",
    );
    const result = withTree({ "implemented/architecture/2026-01-07-fenced.md": body }, checkAdrTree);
    expect(result.failures).toEqual([]);
  });

  test("a real banned heading outside a fence still fails, whatever the fence quotes", () => {
    const body = record("implemented", [...IMPLEMENTED_SECTIONS, "Proposal"]).replace(
      "## Decision\n",
      "```markdown\n## Proposal\n\nQuoted proposal-era shape; not a section.\n```\n\n## Decision\n",
    );
    const failure = expectFailure(
      { "implemented/architecture/2026-01-13-banned-outside.md": body },
      "adr.section-banned",
    );
    expect(failure.message).toContain("## Proposal");
  });

  test("a required heading that only exists inside a fence does not count", () => {
    const body = record(
      "implemented",
      IMPLEMENTED_SECTIONS.filter((name) => name !== "Decision"),
    ).replace("# ADR: Example record", "# ADR: Example record\n\n```markdown\n## Decision\n\nFenced example only.\n```");
    const failure = expectFailure({ "implemented/architecture/2026-01-08-fenced.md": body }, "adr.section-missing");
    expect(failure.message).toContain("## Decision");
  });
});

describe("checkAdrTree — Status line shapes", () => {
  test("a Status line naming another bucket under the right directory offers both repairs", () => {
    const failure = expectFailure(
      { "implemented/architecture/2026-01-09-status.md": record("rejected", IMPLEMENTED_SECTIONS) },
      "adr.status-mismatch",
    );
    expect(failure.message).toContain("Status says rejected but the record sits under implemented/");
    expect(failure.recovery).toContain("rejected/architecture");
    expect(failure.recovery).toContain('change the Status line to "Status: implemented');
  });

  test("an ASCII hyphen instead of the em dash is malformed and names the rewrite", () => {
    const body = record("implemented", IMPLEMENTED_SECTIONS).replace(
      "Status: implemented — because",
      "Status: implemented - because",
    );
    const failure = expectFailure(
      { "implemented/architecture/2026-01-10-malformed.md": body },
      "adr.status-mismatch",
    );
    expect(failure.message).toContain('malformed Status line "Status: implemented - because"');
    expect(failure.recovery).toContain("U+2014 em dash");
  });

  test("two Status lines fail the count with the one-bare-line recovery", () => {
    const body = record("implemented", IMPLEMENTED_SECTIONS).replace(
      "Status: implemented — because",
      "Status: implemented — because\nStatus: implemented — again",
    );
    const failure = expectFailure(
      { "implemented/architecture/2026-01-11-duplicate.md": body },
      "adr.status-mismatch",
    );
    expect(failure.message).toContain("found 2");
    expect(failure.recovery).toContain('before the first "## " heading');
  });
});

describe("checkAdrTree — an unterminated fence", () => {
  test("adr.fence-unclosed: the tail is not scanned, so the record fails on the fence", () => {
    const rel = `${ADR_ROOT}/implemented/architecture/2026-01-12-unclosed.md`;
    const body = record("implemented", IMPLEMENTED_SECTIONS).replace(
      "## Decision\n",
      "```markdown\n## Decision\n\nQuoted shape with no closing fence.\n",
    );
    const fenceLine = body.split("\n").findIndex((line) => line.startsWith("```")) + 1;
    const failure = expectFailure(
      { "implemented/architecture/2026-01-12-unclosed.md": body },
      "adr.fence-unclosed",
    );
    expect(failure.file).toBe(rel);
    expect(failure.message).toContain(`${rel}:${fenceLine}`);
    expect(failure.message).toContain("unbalanced fences (1 fence lines)");
    expect(failure.recovery).toContain("closing fence");
  });
});

describe("checkAdrTree — baseline row files", () => {
  test("adr.version-pin-baseline-missing-file: a row whose named file is gone fails and names its recovery", () => {
    const failure = expectFailure(
      { "implemented/architecture/2026-01-01-example.md": record("implemented", IMPLEMENTED_SECTIONS) },
      "adr.version-pin-baseline-missing-file",
      (root) => {
        mkdirSync(join(root, "scripts"), { recursive: true });
        writeFileSync(
          join(root, "scripts", "version-pin-baseline.json"),
          JSON.stringify([{ file: "docs/gone.md", line: 1, claim: "1.2.3", category: "resolved-patch" }]),
        );
        return checkAdrTree(root);
      },
    );
    expect(failure.message).toContain("docs/gone.md");
    expect(failure.recovery).toContain("delete that row");
  });
});
