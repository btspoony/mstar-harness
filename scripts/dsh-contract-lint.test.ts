/** see scripts/dsh-contract-lint.ts */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  BUDGET_LABELS,
  RETURN_SHAPE_LABELS,
  REVIEW_SEAT_ROLES,
} from "../packages/engine/src/kernel/index.ts";
import { parseAssignmentFields } from "../packages/engine/src/domains/workflow/index.ts";
import {
  DOCS,
  REMOVED_CARRIERS,
  TEAM_DOC,
  checkCarrierVocabulary,
  checkRemovedCarriers,
  checkFenceParity,
  checkReadmePin,
  checkSeatBounding,
  parseCarrierMap,
  scanFences,
  SEAT_TEMPLATE_DOC,
  type Doc,
} from "./dsh-contract-lint.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const CARRIER_SOURCE = "packages/dsh/src/gates/dispatch.ts";

function read(rel: string): string {
  return readFileSync(join(REPO_ROOT, rel), "utf8");
}

/** The carrier map, read structurally from its owning declaration (no literal copy). */
function carrierMap(): Record<string, string> {
  const parsed = parseCarrierMap(read(CARRIER_SOURCE));
  if ("error" in parsed) throw new Error(`carrier map unparseable: ${parsed.error}`);
  return parsed.map;
}

/**
 * A fenced seat prompt: its front matter fence plus an optional body.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
function payload(frontMatter: readonly string[], body = "Operator: keep this body."): string {
  return ["# Example", "", "```markdown", "---", ...frontMatter, "---", "", body, "```", ""].join("\n");
}

/**
 * A fence carrying the RETIRED body-label seat shape (the D16 refusal case).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function legacyPayload(header: readonly string[], body = "Operator: keep this body."): string {
  return ["# Example", "", "```markdown", "## Assignment", "", ...header, "", body, "```", ""].join("\n");
}

/** The 1-based line of the first line matching `pattern` in `text`. */
function lineOf(text: string, pattern: RegExp): number {
  return text.split("\n").findIndex((line) => pattern.test(line)) + 1;
}

const doc = (text: string, rel = "fixture.md"): Doc => ({ rel, text });
const scan = (text: string) => checkSeatBounding([doc(text)]);

describe("checkSeatBounding — seat front matter carries the bounding fields", () => {
  const seat = REVIEW_SEAT_ROLES[0]!;
  const nonSeat = "zz-not-a-review-seat";
  const boundingLabels = (label: string): string => (label === "Budget" ? BUDGET_LABELS[0]! : RETURN_SHAPE_LABELS[0]!);

  test("a review-seat payload without the fields yields one row per field", () => {
    const text = payload([`execute_as: ${seat}`, "delegation: forbidden", "task_category: audit"]);
    const { rows, blocks } = scan(text);
    expect(blocks).toBe(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toStartWith(`fixture.md:${lineOf(text, /^execute_as:/)} `);
    expect(rows[0]).toContain(`Execute as: ${seat}`);
    expect(rows[0]).toContain(boundingLabels("Budget"));
    expect(rows[0]).toContain("assignment.field.budget-missing");
    expect(rows[1]).toContain(boundingLabels("Return shape"));
    expect(rows[1]).toContain("assignment.field.return-shape-missing");
  });

  test("F1: the front matter block is one region, so a blank line between keys does not skip the gate", () => {
    const text = payload(["delegation: forbidden", "", `execute_as: ${seat}`, "task_category: audit"]);
    expect(parseAssignmentFields(["---", "delegation: forbidden", "", `execute_as: ${seat}`, "---"].join("\n")).executeAs).toBe(seat);
    const { rows } = scan(text);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("assignment.field.budget-missing");
    expect(rows[1]).toContain("assignment.field.return-shape-missing");
  });

  test("the same payload with both fields passes", () => {
    const text = payload([
      `execute_as: ${seat}`,
      "delegation: forbidden",
      "task_category: audit",
      "budget: /1 round",
      "return_shape: verdict and findings",
    ]);
    // Guard the assumption: the engine parser is what decides, not this test.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const fields = parseAssignmentFields(
      ["---", `execute_as: ${seat}`, "budget: x", "return_shape: y", "---"].join("\n"),
    );
    expect(fields.budget).toBe("x");
    expect(fields.returnShape).toBe("y");
    expect(scan(text).rows).toEqual([]);
  });

  test("every engine review-seat role is gated (the seat list stays the engine's)", () => {
    for (const role of REVIEW_SEAT_ROLES) {
      const text = payload([`execute_as: ${role}`, "delegation: forbidden", "task_category: review"]);
      expect(scan(text).rows).toHaveLength(2);
    }
  });

  test("F6: an audit round on a non-seat role is gated too, exactly as the engine does", () => {
    const audit = payload([`execute_as: ${nonSeat}`, "delegation: forbidden", "task_category: audit"]);
    expect(scan(audit).rows).toHaveLength(2);
    // ... while the same role on a normal round needs no bounding fields.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const normal = payload([`execute_as: ${nonSeat}`, "delegation: forbidden", "task_category: logic", "task_budget: one round"]);
    expect(scan(normal).rows).toEqual([]);
  });

  test("b2: a review-seat declaration inside a tilde fence yields both bounding rows", () => {
    const text = ["~~~markdown", "---", `execute_as: ${seat}`, "delegation: forbidden", "task_category: audit", "---", "~~~", ""].join("\n");
    const result = scan(text);
    expect(result.blocks).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toContain("assignment.field.budget-missing");
    expect(result.rows[1]).toContain("assignment.field.return-shape-missing");
  });

  test("a fence that ends at its own declaration is still gated (no shape is skipped)", () => {
    const text = ["```markdown", "---", `execute_as: ${seat}`, "delegation: forbidden", "task_category: audit", "---", "```", ""].join("\n");
    const result = scan(text);
    expect(result.blocks).toBe(1);
    expect(result.rows).toHaveLength(2);
  });

  test("D16: a seat written with the retired body labels is refused, never read as clean", () => {
    const text = legacyPayload([`Execute as: ${seat}`, "Delegation: forbidden", "Task category: audit"]);
    const result = scan(text);
    expect(result.blocks).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toStartWith(`fixture.md:${lineOf(text, /^Execute as:/)} `);
    expect(result.rows[0]).toContain("dispatch.assignment.legacy-format");
    expect(result.rows[0]).toContain("front matter is the only field contract");
  });

  test("F-1: a declaration that owns a line but is not fenced yields the per-document coverage row", () => {
    for (const lines of [
      ["# Example", "", "---", `execute_as: ${seat}`, "delegation: forbidden", "task_category: audit", "---", ""],
      ["# Example", "", "    ---", `    execute_as: ${seat}`, "    delegation: forbidden", "    task_category: audit", "    ---", ""],
    ]) {
      const text = lines.join("\n");
      const result = scan(text);
      expect(result.blocks).toBe(0);
      const coverage = result.rows.filter((row) => row.includes("seat declaration line(s) in the text but"));
      expect(coverage).toHaveLength(1);
      expect(coverage[0]).toStartWith(`fixture.md:${lineOf(text, /^\s*execute_as:/)} `);
      expect(coverage[0]).toContain("1 seat declaration line(s) in the text but 0 fenced segment(s) scanned");
      expect(result.rows.some((row) => row.includes("the seat-bounding gate scanned nothing"))).toBe(true);
    }
  });

  test("F-1a: a PARTIAL loss (one fence pair dropped, other templates still scan) is a row", () => {
    const text = [
      "# Doc",
      "",
      "---",
      `execute_as: ${seat}`,
      "delegation: forbidden",
      "---",
      "",
      "---",
      `execute_as: ${seat}`,
      "delegation: forbidden",
      "---",
      "",
      "~~~js",
      "---",
      `execute_as: ${nonSeat}`,
      "delegation: forbidden",
      "---",
      "",
      "~~~",
      "",
    ].join("\n");
    const result = scan(text);
    expect(result.blocks).toBe(1);
    expect(result.rows).toHaveLength(1);
    const coverage = result.rows.filter((row) => row.includes("seat declaration line(s) in the text but"));
    expect(coverage).toHaveLength(1);
    expect(coverage[0]).toStartWith(`fixture.md:${lineOf(text, /^execute_as:/)} `);
    expect(coverage[0]).toContain("3 seat declaration line(s) in the text but 1 fenced segment(s) scanned");
  });

  test("F-1b: the seat-template document yielding no segment is its own row", () => {
    // A declaration rename confined to that file drops declarations AND segments
    // together, so the per-document comparison alone cannot see it.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const docs: Doc[] = [
      { rel: SEAT_TEMPLATE_DOC, text: "# Templates\n\n## Brief\n\nno seat declared here\n" },
      { rel: "other.md", text: payload([`execute_as: ${nonSeat}`, "delegation: forbidden", "task_category: logic", "task_budget: one round"]) },
    ];
    const result = checkSeatBounding(docs);
    expect(result.blocks).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toStartWith(`${SEAT_TEMPLATE_DOC}:1 `);
    expect(result.rows[0]).toContain("the seat-template document yielded no fenced seat declaration");
    const healthy: Doc[] = [
      { rel: SEAT_TEMPLATE_DOC, text: payload([`execute_as: ${nonSeat}`, "delegation: forbidden", "task_category: logic", "task_budget: one round"]) },
      docs[1]!,
    ];
    expect(checkSeatBounding(healthy).rows).toEqual([]);
  });

  test("F-1: a corpus with no declaration at all yields the zero-coverage row", () => {
    const result = scan("# Empty\n\nnothing about dispatches here\n");
    expect(result.blocks).toBe(0);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toContain("no fenced seat declaration");
    expect(result.rows[0]).toContain("the seat-bounding gate scanned nothing");
  });

  test("F-1: an inline declaration mention is prose, not a coverage hole", () => {
    // The doc mentions the key mid-line and carries no segment; a sibling doc
    // does, so neither the per-document nor the run-level floor may fire.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const docs: Doc[] = [
      { rel: "inline.md", text: "# Doc\n\nThe `execute_as` key names the seat.\n" },
      { rel: "real.md", text: payload([`execute_as: ${nonSeat}`, "delegation: forbidden", "task_category: logic", "task_budget: one round"]) },
    ];
    const result = checkSeatBounding(docs);
    expect(result.blocks).toBe(1);
    expect(result.rows).toEqual([]);
  });

  test("F-1: the real dsh documents scan their segments and stay clean", () => {
    const result = checkSeatBounding(DOCS.map((rel) => ({ rel, text: read(rel) })));
    expect(result.blocks).toBeGreaterThan(0);
    expect(result.rows).toEqual([]);
  });

  test("several seat declarations in one fence are each checked", () => {
    const text = [
      "```markdown",
      "---",
      `execute_as: ${seat}`,
      "delegation: forbidden",
      "task_category: audit",
      "---",
      "body one",
      "---",
      `execute_as: ${seat}`,
      "delegation: forbidden",
      "task_category: audit",
      "---",
      "body two",
      "```",
      "",
    ].join("\n");
    const result = scan(text);
    expect(result.blocks).toBe(2);
    expect(result.rows).toHaveLength(4);
  });
});

describe("checkFenceParity — an unbalanced fence cannot hide a document tail", () => {
  test("F4: an odd fence count is a named row at the last fence", () => {
    const text = ["```ts", "## Assignment", "", "Execute as: x", "```", "", "```ts", "unclosed tail", ""].join("\n");
    const rows = checkFenceParity([doc(text)]);
    const lastFence = text.split("\n").reduce((last, line, index) => (/^\s*```/.test(line) ? index : last), 0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`fixture.md:${lastFence + 1} `);
    expect(rows[0]).toContain("unbalanced fences (3 fence lines)");
  });

  test("balanced fences pass", () => {
    expect(checkFenceParity([doc("```ts\nbody\n```\n")])).toEqual([]);
  });

  test("b2: an odd tilde-fence count is a named parity row too", () => {
    const text = ["~~~markdown", "## Assignment", "", "Execute as: x", "~~~", "", "~~~markdown", "unclosed tail", ""].join("\n");
    const rows = checkFenceParity([doc(text)]);
    const lastFence = text.split("\n").reduce((last, line, index) => (/^~~~/.test(line) ? index : last), 0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`fixture.md:${lastFence + 1} `);
    expect(rows[0]).toContain("unbalanced fences (3 fence lines)");
  });

  test("b2: a shorter or different-character fence line does not close the block", () => {
    const text = ["~~~~", "still inside", "~~~", "also inside", "```", "five tildes close:", "~~~~~", "outside", ""].join("\n");
    const { blocks, fences } = scanFences(text);
    expect(fences).toEqual([1, 7]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.lines).toEqual(["still inside", "~~~", "also inside", "```", "five tildes close:"]);
  });
});

describe("checkCarrierVocabulary — citations match the owning carrier map", () => {
  const map = carrierMap();
  const tools = Object.keys(map);
  const tool = tools[0]!;
  const cited = (entries: Record<string, string>) =>
    Object.keys(entries)
      .map((name) => `\`${name}.${entries[name]}\``)
      .join(" and ");

  test("the owning declaration parses into a complete map", () => {
    const parsed = parseCarrierMap(read(CARRIER_SOURCE));
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.problems).toEqual([]);
    expect(tools.length).toBeGreaterThan(0);
    expect(typeof map[tool]).toBe("string");
  });

  test("every tool named in the map, cited correctly, passes", () => {
    const text = cited(map);
    const result = checkCarrierVocabulary([doc(text, TEAM_DOC), doc(text)], map);
    expect(result.rows).toEqual([]);
    expect(result.citations).toBe(tools.length * 2);
    expect(result.tools).toBe(tools.length);
  });

  test("a cited field the map does not carry yields a named row", () => {
    const wrong = `${tool}.${tool}_field_that_does_not_exist`;
    const rows = checkCarrierVocabulary([doc(cited(map), TEAM_DOC), doc(`The carrier is \`${wrong}\`.`)], map).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith("fixture.md:1 ");
    expect(rows[0]).toContain(wrong);
    expect(rows[0]).toContain(map[tool]!);
  });

  test("F2: a citation for a tool dropped from the map still reddens (pattern is map-independent)", () => {
    const dropped = tools[tools.length - 1]!;
    const partial = Object.fromEntries(Object.entries(map).filter(([name]) => name !== dropped));
    const rows = checkCarrierVocabulary(
      [doc(cited(partial), TEAM_DOC), doc(`Still cited: \`${dropped}.${map[dropped]}\`.`)],
      partial,
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith("fixture.md:1 ");
    expect(rows[0]).toContain(`names tool "${dropped}", which is not in the carrier map`);
  });

  test("a carrier tool dropped from the team document yields a named row", () => {
    const missing = tools[tools.length - 1]!;
    const partial = Object.fromEntries(Object.entries(map).filter(([name]) => name !== missing));
    const rows = checkCarrierVocabulary([doc(cited(partial), TEAM_DOC)], map).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`${TEAM_DOC}:1 `);
    expect(rows[0]).toContain(`"${missing}"`);
  });

  test("an unparseable carrier declaration fails loudly instead of falling back to a literal", () => {
    expect(parseCarrierMap("const somethingElse = 1;\n")).toEqual({
      error: "could not locate the `export const TEAM_DISPATCH_TOOLS = {` declaration",
    });
    expect(checkCarrierVocabulary([doc("", TEAM_DOC)], {}).rows[0]).toContain("owning map is empty");
  });

  test("F3: a partially parsed declaration is reported line by line", () => {
    const source = [
      "const x = 1",
      "export const TEAM_DISPATCH_TOOLS = {",
      `  ${tool}: '${map[tool]}',`,
      `  ${tool}_second: 'field', // trailing comment`,
      "} as const",
    ].join("\n");
    const parsed = parseCarrierMap(source);
    if ("error" in parsed) throw new Error(`unexpected error: ${parsed.error}`);
    expect(parsed.problems).toHaveLength(1);
    expect(parsed.problems[0]).toEqual({ line: 4, text: `${tool}_second: 'field', // trailing comment` });
    expect(parsed.map).toEqual({ [tool]: map[tool]! });
  });

  test("F3: a comment-only line inside the declaration is not a problem", () => {
    const parsed = parseCarrierMap(
      ["export const TEAM_DISPATCH_TOOLS = {", "  // a note", "  /* another */", `  ${tool}: '${map[tool]}',`, "} as const"].join("\n"),
    );
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.problems).toEqual([]);
  });
});

describe("checkRemovedCarriers — a removed carrier cannot come back", () => {
  const [removed] = REMOVED_CARRIERS;

  test("a document naming a removed carrier is one named row; a clean one passes", () => {
    const stale: Doc = doc("First dispatch via `" + removed + "`, then the board.");
    const rows = checkRemovedCarriers([stale]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith("fixture.md:1 ");
    expect(rows[0]).toContain(`names removed carrier "${removed}"`);
    expect(rows[0]).toContain("`subagent` / `subagent_fork`");
    expect(checkRemovedCarriers([doc("First dispatch via `subagent`, then the board.")])).toEqual([]);
    expect(checkRemovedCarriers([doc(read(TEAM_DOC), TEAM_DOC)])).toEqual([]);
    expect(checkRemovedCarriers([doc(read(CARRIER_SOURCE), CARRIER_SOURCE)])).toEqual([]);
  });
});

describe("checkReadmePin — recorded blob hashes equal git hash-object", () => {
  const recorderRel = "pkg/README.i18n.yaml";
  const packageDir = "pkg";
  const siblings = ["README.md", "README.zh.md"];
  const siblingPath = (name: string): string => `${packageDir}/${name}`;
  const hash = (seed: string): string => seed.repeat(40).slice(0, 40);
  const recorder = (entries: Array<[string, string]>): string =>
    ["# pin", ...entries.map(([name, value]) => `${name}: ${value}`), ""].join("\n");
  const matchingHash = (rel: string): string => (rel === siblingPath(siblings[0]!) ? hash("a") : hash("b"));
  const pin = (entries: Array<[string, string]>, hashOf: (rel: string) => string | undefined = matchingHash) =>
    checkReadmePin({ recorderRel, recorderText: recorder(entries), packageDir, siblings, hashOf });
  const pairEntries = (first = hash("a"), second = hash("b")): Array<[string, string]> => [
    [siblings[0]!, first],
    [siblings[1]!, second],
  ];

  test("a complete, matching record passes", () => {
    const result = pin(pairEntries());
    expect(result.rows).toEqual([]);
    expect(result.recorded).toBe(2);
  });

  test("a stale hash names the file and both hashes", () => {
    const rows = pin(pairEntries(), (rel) => (rel === siblingPath(siblings[0]!) ? hash("c") : hash("b"))).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`${recorderRel}:2 `);
    expect(rows[0]).toContain(hash("a"));
    expect(rows[0]).toContain(hash("c"));
    expect(rows[0]).toContain(siblingPath(siblings[0]!));
  });

  test("F5: a duplicate record for the same sibling is named, so a stale duplicate cannot hide", () => {
    const rows = pin([[siblings[0]!, hash("a")], [siblings[0]!, hash("d")], [siblings[1]!, hash("b")]]).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`${recorderRel}:3 `);
    expect(rows[0]).toContain(`records "${siblings[0]}" a second time (first record at line 2)`);
  });

  test("b1: a quoted duplicate record is named, so it cannot hide behind the first one", () => {
    const rows = pin([[siblings[0]!, hash("a")], [`"${siblings[0]}"`, `"${hash("d")}"`], [siblings[1]!, hash("b")]]).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`${recorderRel}:3 `);
    expect(rows[0]).toContain(`records "${siblings[0]}" a second time (first record at line 2)`);
  });

  test("b1: a quoted stale hash is compared, not ignored", () => {
    const rows = pin([[siblings[0]!, `"${hash("c")}"`], [`'${siblings[1]!}'`, `'${hash("b")}'`]]).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`${recorderRel}:2 `);
    expect(rows[0]).toContain(hash("c"));
    expect(rows[0]).toContain(hash("a"));
  });

  test("b1: an unparseable recorder line is named instead of skipped", () => {
    const rows = pin([...pairEntries(), ["README.md", "not-a-hash"]]).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStartWith(`${recorderRel}:4 `);
    expect(rows[0]).toContain("recorder line is not a");
    expect(rows[0]).toContain("not-a-hash");
  });

  test("b1: a quoted non-sibling record is named", () => {
    const rows = pin([[`"README.xx.md"`, `"${hash("a")}"`], ...pairEntries()]).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("README.xx.md");
    expect(rows[0]).toContain("is not a README sibling");
  });

  test("a missing sibling entry and a non-sibling entry are each named", () => {
    const rows = pin([["README.xx.md", hash("a")], [siblings[1]!, hash("b")]], () => hash("b")).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("README.xx.md");
    expect(rows[1]).toContain(`records no hash for "${siblings[0]}"`);
  });

  test("an absent sibling file is named rather than silently skipped", () => {
    const rows = pin(pairEntries(), () => undefined).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain(`does not exist (expected at ${siblingPath(siblings[0]!)})`);
  });
});

describe("dsh-contract-lint executable — the current tree passes", () => {
  const SCRIPT = join(REPO_ROOT, "scripts/dsh-contract-lint.ts");

  function run(): { status: number; stdout: string; stderr: string } {
    try {
      return {
        status: 0,
        stdout: execFileSync("bun", [SCRIPT], { cwd: REPO_ROOT, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }),
        stderr: "",
      };
    } catch (error) {
      const err = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
      return { status: err.status ?? 1, stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? "") };
    }
  }

  test("exits 0 and its summary names the three checks with their counts", () => {
    const { status, stdout, stderr } = run();
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(stdout).toContain("dsh-contract-lint: OK");
    const scanned = stdout.match(/(\d+) Assignment header block\(s\) scanned/);
    expect(scanned).not.toBeNull();
    expect(Number(scanned![1])).toBeGreaterThan(0);
    expect(stdout).toContain("carrier vocabulary");
    expect(stdout).toContain("removed carriers clean");
    expect(stdout).toContain("README pin");
    expect(stdout).toContain(`${Object.keys(carrierMap()).length} carrier tools`);
  });

  test("the dsh host documents are the ones the gates read", () => {
    expect(DOCS).toContain(TEAM_DOC);
    for (const rel of DOCS) expect(read(rel).length).toBeGreaterThan(0);
  });
});
