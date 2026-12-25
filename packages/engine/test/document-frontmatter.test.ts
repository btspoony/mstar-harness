// see docs/knowledge/conventions/plan-frontmatter-declarations.md
// see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
import * as fs from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  DocumentFrontmatterError,
  extractFrontmatterAndBody,
  parseDocumentFrontmatter,
  parseDocumentFrontmatterEntries,
  parseSimpleFrontmatter,
} from "../src/kernel/document-frontmatter.js";
import * as engineIndex from "../src/kernel/index.js";

function expectRefusal(frontmatter: string, line: number, profile?: "flat"): DocumentFrontmatterError {
  try {
    parseDocumentFrontmatter(frontmatter, "spec-source", profile);
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentFrontmatterError);
    const typed = error as DocumentFrontmatterError;
    expect(typed.source).toBe("spec-source");
    expect(typed.line).toBe(line);
    expect(typeof typed.lineText).toBe("string");
    expect(typed.lineText).not.toBe("");
    return typed;
  }
  throw new Error(`expected DocumentFrontmatterError at line ${line}, but parsing succeeded`);
}

describe("parseDocumentFrontmatter — accepted forms", () => {
  test.each([
    ["quoted scalars", `name: "hello"\nother: 'hello'\nempty: ""`, { name: "hello", other: "hello", empty: "" }],
    ["booleans and null", `a: true\nb: false\nc: null`, { a: true, b: false, c: null }],
    ["integer and decimal", `count: 42\nratio: -1.5`, { count: 42, ratio: -1.5 }],
    ["plain scalar with hash verbatim", `description: keeps the # hash verbatim`, { description: "keeps the # hash verbatim" }],
    ["comments and blanks skipped", `# leading\n\nname: x\n  # indented\nother: y`, { name: "x", other: "y" }],
    ["quoted keys", `"*": allow\n"a:b": value\n'c:d': 1`, { "*": "allow", "a:b": "value", "c:d": 1 }],
    ["key:value without space", `target_branch:main`, { target_branch: "main" }],
    ["one nested map", `outer:\n  inner: value`, { outer: { inner: "value" } }],
    [
      "two-level nested map",
      `permission:\n  bash:\n    "*": allow\n    "git diff*": deny\n  edit:\n    "*": deny`,
      { permission: { bash: { "*": "allow", "git diff*": "deny" }, edit: { "*": "deny" } } },
    ],
    ["empty maps", `a: {}\nb:\nnext: 1`, { a: {}, b: {}, next: 1 }],
    ["same key in distinct maps", `a:\n  x: 1\nb:\n  x: 2`, { a: { x: 1 }, b: { x: 2 } }],
    ["flat and empty flow arrays", `plans: [a, b]\nempty: []`, { plans: ["a", "b"], empty: [] }],
    ["block lists", `plans:\n- one\n- two\nother:\n  - x\n  - y`, { plans: ["one", "two"], other: ["x", "y"] }],
    ["list ending at sibling key", `plans:\n- one\nother: x`, { plans: ["one"], other: "x" }],
    [
      "dedented dash starts sibling list",
      `outer:\n  plans:\n    - one\n  more:\n  - two`,
      { outer: { plans: ["one"], more: ["two"] } },
    ],
    [
      "block scalars | and |-",
      `a: |\n  first line\n  second line\nb: |-\n  only line\nnext: 1`,
      { a: "first line\nsecond line", b: "only line", next: 1 },
    ],
  ])("%s", (_label, input, expected) => {
    expect(parseSimpleFrontmatter(input)).toEqual(expected);
  });

  test("__proto__ keys stay own data properties without mutating prototypes", () => {
    const root = parseSimpleFrontmatter(`__proto__: value`);
    expect(Object.prototype.hasOwnProperty.call(root, "__proto__")).toBe(true);
    expect((root as Record<string, unknown>).__proto__).toBe("value");
    expect(Object.getPrototypeOf(root)).toBe(Object.prototype);

    const nested = parseSimpleFrontmatter(`outer:\n  __proto__: 1`).outer as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(nested, "__proto__")).toBe(true);
    expect(nested.__proto__).toBe(1);
    expect(Object.getPrototypeOf(nested)).toBe(Object.prototype);
  });
});

describe("parseDocumentFrontmatter — refused forms", () => {
  test.each([
    ["misindented map sibling", `outer:\n  a: 1\n   b: 2`, 4],
    ["duplicate root key", `name: a\nname: b`, 3],
    ["duplicate nested key", `outer:\n  x: 1\n  x: 2`, 4],
    ["duplicate __proto__ key", `__proto__: a\n__proto__: b`, 3],
    ["quoted flow item with comma", `plans: ["a, b"]`, 2],
    ["nested flow array", `plans: [[a], [b]]`, 2],
    ["unclosed flow array", `plans: [a, b`, 2],
    ["trailing comma in document flow array", `plans: [a,]`, 2],
    ["deeper block-list item", `plans:\n  - one\n    - two`, 4],
    ["misaligned block-list sibling", `plans:\n  - one\n   - two`, 4],
    ["dash dedent to unknown indent", `outer:\n  plans:\n    - one\n - two`, 5],
    ["tab in block scalar line", `description: |\n  \ttext`, 3],
    ["tab-only block scalar line", `description: |\n  \t\n  text`, 3],
    ["indented child under scalar", `description: flat value\n  continued here`, 3],
    ["tab indentation", `outer:\n\tinner: 1`, 3],
    ["inline flow map", `config: {a: b}`, 2],
    ["nonblank non-key line", `name: x\nthis is not a key line`, 3],
    ["folded block indicator >", `description: >`, 2],
    ["indent block indicator |2", `description: |2`, 2],
    ["keep block indicator |+", `description: |+`, 2],
    ["anchor", `name: &anchor value`, 2],
    ["alias", `name: *alias`, 2],
    ["tag", `name: !tag value`, 2],
    ["double tag", `name: !!str value`, 2],
  ])("refuses %s at line %d", (_label, input, line) => {
    expectRefusal(input, line);
  });

  test.each(["&a", "*a", "!a", "{a}", "[a]"])("refuses flow-array item with structural prefix %s", (item) => {
    expectRefusal(`plans: [${item}, b]`, 2);
  });

  test("refusals carry source, line, lineText, and actionable fix messages", () => {
    const lineError = expectRefusal(`a: 1\n{b: c}`, 3);
    expect(lineError.lineText).toBe("{b: c}");
    const tabBlock = expectRefusal(`description: |\n\tdeeper`, 3);
    expect(tabBlock.lineText).toBe("\tdeeper");
    const wsTab = expectRefusal(`description: |\n  \t\n  text`, 3);
    expect(wsTab.lineText).toBe("  \t");

    for (const fm of [
      `name: *alias`, `name: &anchor value`, `name: !tag value`, `config: {a: b}`,
      `description: >`, `plans: [a,]`, `plans:\n  - [a]`, `name: a\nname: b`,
      `outer:\n\tinner: 1`, `name: x\nthis is not a key line`,
    ]) {
      let caught: DocumentFrontmatterError | null = null;
      try {
        parseDocumentFrontmatter(fm, "spec-source");
      } catch (e) {
        caught = e as DocumentFrontmatterError;
      }
      expect(caught).toBeInstanceOf(DocumentFrontmatterError);
      expect(caught!.fix.length).toBeGreaterThan(0);
      expect(caught!.message).toContain(caught!.fix);
    }

    expect(expectRefusal(`name: *alias`, 2).fix).toEqual(expect.stringContaining("quote"));
    expect(expectRefusal(`name: *alias`, 2).fix).toContain("supported scalar");
    expect(expectRefusal(`name: a\nname: b`, 3).fix).toContain("remove");
    expect(expectRefusal(`name: a\nname: b`, 3).fix).toContain("rename");
    expect(expectRefusal(`outer:\n\tinner: 1`, 3).fix).toContain("spaces");
    expect(expectRefusal(`plans:\n  - a\n    - b`, 4).fix).toContain("align the item's dash with the dash of the first item");
    expect(expectRefusal(`name: x\n  orphan: y`, 3).fix).toContain("key: line");

    const flatMap = expectRefusal(`plans:\n  unexpected: value`, 3, "flat");
    expect(flatMap.fix).toContain("flat root shapes");
    expect(flatMap.fix).not.toContain("nested-map form");

    let hostErr: DocumentFrontmatterError | null = null;
    try {
      parseSimpleFrontmatter(`name: *alias`, "agents/reviewer.md");
    } catch (e) {
      hostErr = e as DocumentFrontmatterError;
    }
    expect(hostErr?.source).toBe("agents/reviewer.md");
    expect(hostErr?.message).toContain("agents/reviewer.md:2");

    const { frontmatter } = extractFrontmatterAndBody(`---\nname: x\ninvalid line\n---\nbody`);
    expect(expectRefusal(frontmatter, 3).lineText).toBe("invalid line");
  });
});

describe("parseDocumentFrontmatterEntries", () => {
  test("document profile preserves value, rawText, line, and kind", () => {
    const entries = parseDocumentFrontmatterEntries(`name: x\nplans: [a, b]\nnote:\nbody: |\n  text`, "spec-source");
    expect(entries.get("name")).toEqual({ value: "x", rawText: "x", line: 2, kind: "scalar" });
    expect(entries.get("plans")).toEqual({ value: ["a", "b"], rawText: "[a, b]", line: 3, kind: "list" });
    expect(entries.get("note")).toEqual({ value: {}, rawText: "", line: 4, kind: "map" });
    expect(entries.get("body")).toEqual({ value: "text", rawText: "|", line: 5, kind: "block-scalar" });
  });

  test("flat profile keeps scalars untyped, strips matching quote pairs, and decodes JSON escapes", () => {
    const flat = parseDocumentFrontmatterEntries(
      [
        `flag: true`, `count: 42`, `note: {}`, `anchor: &value`, `folded: >`,
        `status: "active"`, `name: 'locked'`, `target_branch:main`,
        `a: hard'`, `b: 'hard`, `c: "hard'`, `d: 'hard"`, `e: '"hard'`,
      ].join("\n"),
      "spec-source",
      "flat",
    );
    expect(flat.get("flag")!.value).toBe("true");
    expect(flat.get("count")!.value).toBe("42");
    expect(flat.get("note")).toEqual({ value: "{}", rawText: "{}", line: 4, kind: "scalar" });
    expect(flat.get("anchor")!.value).toBe("&value");
    expect(flat.get("folded")!.value).toBe(">");
    expect(flat.get("status")).toEqual({ value: "active", rawText: '"active"', line: 7, kind: "scalar" });
    expect(flat.get("name")).toEqual({ value: "locked", rawText: "'locked'", line: 8, kind: "scalar" });
    expect(flat.get("target_branch")).toEqual({ value: "main", rawText: "main", line: 9, kind: "scalar" });
    expect([flat.get("a")!.value, flat.get("b")!.value, flat.get("c")!.value, flat.get("d")!.value, flat.get("e")!.value]).toEqual([
      "hard'", "'hard", `"hard'`, `'hard"`, `"hard`,
    ]);

    const escapes = parseDocumentFrontmatterEntries(
      [
        `n: "a\\nb"`, `t: "a\\tb"`, `r: "a\\rb"`, `quote: "a\\"b"`, `backslash: "a\\\\b"`,
        `slash: "a\\/b"`, `backspace: "a\\bb"`, `formfeed: "a\\fb"`, `unicode: "caf\\u00e9"`, `invalid: "a\\qb"`,
      ].join("\n"),
      "spec-source",
      "flat",
    );
    expect(Object.fromEntries([...escapes.entries()].map(([k, v]) => [k, v.value]))).toEqual({
      n: "a\nb", t: "a\tb", r: "a\rb", quote: `a"b`, backslash: "a\\b",
      slash: "a/b", backspace: "a\bb", formfeed: "a\fb", unicode: "café", invalid: "a\\qb",
    });
  });

  test("flat vs document list/map/block-scalar rules", () => {
    expect(parseDocumentFrontmatterEntries(`plans:\n- one\n- two`, "spec-source", "flat").get("plans")).toEqual({
      value: ["one", "two"], rawText: "", line: 2, kind: "list",
    });
    expect(parseDocumentFrontmatterEntries(`plans:\n  - &value\n  - [a]`, "spec-source", "flat").get("plans")!.value).toEqual(["&value", "[a]"]);
    expect(parseDocumentFrontmatterEntries(`plans: [p1,]`, "spec-source", "flat").get("plans")!.value).toEqual(["p1"]);
    expect(parseDocumentFrontmatterEntries(`plans: [&a, *x]`, "spec-source", "flat").get("plans")!.value).toEqual(["&a", "*x"]);
    expect(() => parseDocumentFrontmatterEntries(`plans: [p1[0]]`, "spec-source", "flat")).toThrow(/unsupported flow array/);

    for (const item of ["&value", "*x", "!x", "{a}", "[a]"]) {
      expect(() => parseDocumentFrontmatterEntries(`plans:\n  - ${item}`, "spec-source")).toThrow(/unsupported list item/);
    }

    expect(() => parseDocumentFrontmatterEntries(`plans:\n  unexpected: value`, "spec-source", "flat")).toThrow(/nested map in flat frontmatter/);
    expect(() => parseDocumentFrontmatterEntries(`description: |\n  body`, "spec-source", "flat")).toThrow(/block scalar in flat frontmatter/);
  });
});

describe("extractFrontmatterAndBody — fence handling", () => {
  test.each([
    ["no fence", `no fence here`, { frontmatter: "", body: "no fence here", fenced: false }],
    ["standard fence", `---\nname: x\n---\nbody text`, { frontmatter: "name: x", body: "body text", fenced: true }],
    ["CRLF fence", `---\r\nname: x\r\n---\r\nbody`, { frontmatter: "name: x", body: "body", fenced: true }],
    ["unterminated fence", `---\nname: x`, { frontmatter: "", body: "---\nname: x", fenced: false }],
    ["bare opening fence", `---\n`, { frontmatter: "", body: "---\n", fenced: false }],
    ["empty fenced block", `---\n\n---\nbody`, { frontmatter: "", body: "body", fenced: true }],
    ["immediately closed empty block", `---\n---\nbody`, { frontmatter: "", body: "body", fenced: true }],
    ["immediately closed EOF", `---\n---`, { frontmatter: "", body: "", fenced: true }],
    ["scalar containing --- (unterminated)", `---\nname: a---b\nnotes: more`, { frontmatter: "", body: "---\nname: a---b\nnotes: more", fenced: false }],
    ["scalar containing --- (closed)", `---\nname: a---b\nnotes: x\n---\nbody`, { frontmatter: "name: a---b\nnotes: x", body: "body", fenced: true }],
    ["close at EOF without newline", `---\nname: x\n---`, { frontmatter: "name: x", body: "", fenced: true }],
    ["close with LF", `---\nname: x\n---\n`, { frontmatter: "name: x", body: "", fenced: true }],
    ["close with CRLF", `---\r\nname: x\r\n---\r\n`, { frontmatter: "name: x", body: "", fenced: true }],
    ["bare CR does not close", `---\nname: x\n---\r`, { frontmatter: "", body: `---\nname: x\n---\r`, fenced: false }],
    ["empty header stops before body HR", `---\n---\n# Heading\n\n---\nRest`, { frontmatter: "", body: "# Heading\n\n---\nRest", fenced: true }],
    ["CRLF empty header stops before body HR", `---\r\n---\r\n# Heading\r\n\r\n---\r\nRest`, { frontmatter: "", body: "# Heading\r\n\r\n---\r\nRest", fenced: true }],
    ["non-empty header stops before body HR", `---\nname: x\n---\n# Heading\n\n---\nRest`, { frontmatter: "name: x", body: "# Heading\n\n---\nRest", fenced: true }],
  ])("%s", (_label, input, expected) => {
    expect(extractFrontmatterAndBody(input)).toEqual(expected);
  });
});

describe("shipped corpus — every bundled frontmatter parses", () => {
  const repoRoot = join(import.meta.dir, "..", "..", "..");
  const skillFiles = fs
    .readdirSync(join(repoRoot, "skills"))
    .map((entry) => join(repoRoot, "skills", entry, "SKILL.md"))
    .filter((file) => fs.existsSync(file));
  const collectMd = (dir: string): string[] => {
    const abs = join(repoRoot, dir);
    return fs.existsSync(abs)
      ? fs.readdirSync(abs).filter((e) => e.endsWith(".md")).map((e) => join(abs, e))
      : [];
  };
  const commandFiles = collectMd("commands");
  const agentFiles = collectMd("agents");
  const corpusFiles = [...skillFiles, ...commandFiles, ...agentFiles, ...collectMd("codex/agents")];

  test("sweep finds files and every shipped frontmatter parses without refusal", () => {
    expect(corpusFiles.length).toBeGreaterThan(0);
    expect(skillFiles.length).toBeGreaterThan(0);
    expect(commandFiles.length).toBeGreaterThan(0);
    expect(agentFiles.length).toBeGreaterThan(0);

    const failures: string[] = [];
    for (const file of corpusFiles) {
      const content = fs.readFileSync(file, "utf8");
      const { frontmatter, fenced } = extractFrontmatterAndBody(content);
      if (/^---\r?\n/.test(content) && !fenced) {
        failures.push(`${file}: claims an opening fence but has no complete fence`);
      } else if (fenced && frontmatter !== "") {
        try {
          parseDocumentFrontmatter(frontmatter, file);
        } catch (error) {
          failures.push(`${file}: ${(error as Error).message}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("engine entry point — kernel exports", () => {
  test("parseDocumentFrontmatter and DocumentFrontmatterError resolve from kernel", () => {
    expect(engineIndex.parseDocumentFrontmatter).toBe(parseDocumentFrontmatter);
    expect(engineIndex.DocumentFrontmatterError).toBe(DocumentFrontmatterError);
    expect(typeof engineIndex.parseSimpleFrontmatter).toBe("function");
    expect(engineIndex.extractFrontmatterAndBody).toBe(extractFrontmatterAndBody);
  });
});
