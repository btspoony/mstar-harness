import { describe, expect, test } from "bun:test";
import { findCommentPointers, findUnclassifiedComments } from "./lint.js";

describe("declaration doc-comment exemption edge cases", () => {
  test("skips complete multiline decorators and Rust attributes before a declaration", () => {
    const ts = "/** Exported widget doc. */\n@Component({\n  selector: \"demo\",\n})\nexport class Demo {}\n";
    expect(findUnclassifiedComments(ts, "c", "src/demo.ts")).toEqual([]);

    const rust = "/** Demo struct doc. */\n#[derive(\n  Debug,\n  Clone,\n)]\npub struct Demo;\n";
    expect(findUnclassifiedComments(rust, "c", "src/lib.rs")).toEqual([]);

    const java = "/** Public widget doc. */\n@SuppressWarnings({\n  \"unchecked\",\n})\npublic class Widget {}\n";
    expect(findUnclassifiedComments(java, "c", "src/Widget.java")).toEqual([]);
  });

  test("exempts Rust declaration docs inside impl, trait, and mod bodies but not function bodies", () => {
    const implDoc = "impl Foo {\n  /** Method doc. */\n  pub fn bar(&self) {}\n}\n";
    expect(findUnclassifiedComments(implDoc, "c", "src/lib.rs")).toEqual([]);

    const traitDoc = "trait Foo {\n  /** Trait method doc. */\n  fn bar(&self);\n}\n";
    expect(findUnclassifiedComments(traitDoc, "c", "src/lib.rs")).toEqual([]);

    const modDoc = "mod demo {\n  /** Nested struct doc. */\n  pub struct Nested;\n}\n";
    expect(findUnclassifiedComments(modDoc, "c", "src/lib.rs")).toEqual([]);

    const local = "impl Foo {\n  pub fn bar(&self) {\n    /** Local function doc. */\n    let value = 1;\n  }\n}\n";
    expect(findUnclassifiedComments(local, "c", "src/lib.rs")).toHaveLength(1);
  });

  test("tracks Rust lifetimes and labels in the scope walk so function-local docs stay reported", () => {
    const returned = "pub fn demo() -> &'static str {\n  /** Local function doc. */\n  const VALUE: &'static str = \"ok\";\n  VALUE\n}\n";
    expect(findUnclassifiedComments(returned, "c", "src/lib.rs")).toHaveLength(1);

    const generic = "pub fn borrow<'a>(value: &'a str) -> &'a str {\n  /** Local function doc. */\n  const VALUE: &'a str = value;\n  VALUE\n}\n";
    expect(findUnclassifiedComments(generic, "c", "src/lib.rs")).toHaveLength(1);

    const labeled = "pub fn run() -> u8 {\n  'block: loop {\n    /** Local function doc. */\n    const VALUE: u8 = 1;\n    break 'block VALUE;\n  }\n}\n";
    expect(findUnclassifiedComments(labeled, "c", "src/lib.rs")).toHaveLength(1);
  });

  test("accepts Rust extern functions with an ABI string", () => {
    const cAbi = "/** Callback doc. */\npub extern \"C\" fn callback() {}\n";
    expect(findUnclassifiedComments(cAbi, "c", "src/lib.rs")).toEqual([]);

    const systemAbi = "/** System callback doc. */\nextern \"system\" fn callback() {}\n";
    expect(findUnclassifiedComments(systemAbi, "c", "src/lib.rs")).toEqual([]);
  });

  test("keeps Rust /// and //! lexically exempt even inside a function body", () => {
    const triple = "pub fn demo() -> u8 {\n  /// Lexical doc stays exempt.\n  const VALUE: u8 = 1;\n  VALUE\n}\n";
    expect(findUnclassifiedComments(triple, "c", "src/lib.rs")).toEqual([]);
    expect(findCommentPointers(triple, "c", "src/lib.rs")).toEqual([]);

    const inner = "//! Inner doc stays exempt.\nconst VALUE: u8 = 1;\n";
    expect(findUnclassifiedComments(inner, "c", "src/lib.rs")).toEqual([]);
  });

  test("keeps the Rust scope mask aligned after astral emoji comments", () => {
    const emoji = "// see docs/commands.md 😀😀😀\nfn f() {\n  /** Local doc. */\n  const VALUE: u8 = 1;\n  let x = VALUE;\n}\n";
    expect(findUnclassifiedComments(emoji, "c", "src/lib.rs").map((finding) => finding.text)).toEqual(["/** Local doc. */"]);
  });

  test("ignores block comments inside decorators when balancing brackets", () => {
    const single = "/** Docs. */\n@Component(/* see docs/commands.md - don't change this */ {})\nexport class C {}\n";
    expect(findUnclassifiedComments(single, "c", "src/C.ts")).toEqual([]);

    const multiline = "/** Docs. */\n@Component(/* see docs/commands.md - don't\n change this */ {})\nexport class C {}\n";
    expect(findUnclassifiedComments(multiline, "c", "src/C.ts")).toEqual([]);
  });

  test("ignores regex literals inside decorators when balancing brackets", () => {
    const regex = "/** Docs. */\n@Component({ pattern: /[/*]/ })\nexport class C {}\n";
    expect(findUnclassifiedComments(regex, "c", "src/C.ts")).toEqual([]);
  });

  test("balances template expression braces and braces inside regex decorations", () => {
    const templateExpr = "/** Docs. */\n@Component({\n  template: `${name}`,\n}\n)\nexport class Widget {}\n";
    expect(findUnclassifiedComments(templateExpr, "c", "src/Widget.ts")).toEqual([]);

    const nestedTemplate = "/** Docs. */\n@Component({\n  template: `${`x${y}`}`,\n}\n)\nexport class Widget {}\n";
    expect(findUnclassifiedComments(nestedTemplate, "c", "src/Widget.ts")).toEqual([]);

    const regexBraces = "/** Docs. */\n@Component({\n  pattern: /\\{x\\}/,\n}\n)\nexport class Widget {}\n";
    expect(findUnclassifiedComments(regexBraces, "c", "src/Widget.ts")).toEqual([]);
  });

  test("ends decorator scanning at a same-line declaration without cutting continuations", () => {
    const rustSameLine = "/** Docs. */\n#[cfg(test)] mod tests { fn x() {} }\n";
    expect(findUnclassifiedComments(rustSameLine, "c", "src/lib.rs")).toEqual([]);

    const tsSameLine = "/** Docs. */\n@Component() export class C { field = 1; }\n";
    expect(findUnclassifiedComments(tsSameLine, "c", "src/C.ts")).toEqual([]);

    const continued = "/** Docs. */\n@Component({\n  selector: \"x\",\n})\nexport class D {}\n";
    expect(findUnclassifiedComments(continued, "c", "src/D.ts")).toEqual([]);
  });

  test("consumes trailing comments and chained decorators before the declaration", () => {
    const inlineBlock = "/** Docs. */\n@Component() /* see docs/commands.md note */ export class C {}\n";
    expect(findUnclassifiedComments(inlineBlock, "c", "src/C.ts")).toEqual([]);

    const multilineBlock = "/** Docs. */\n@Component() /* see docs/commands.md\n */\nexport class Widget {}\n";
    expect(findUnclassifiedComments(multilineBlock, "c", "src/Widget.ts")).toEqual([]);

    const lineComment = "/** Docs. */\n@Component() // see docs/commands.md\nexport class D {}\n";
    expect(findUnclassifiedComments(lineComment, "c", "src/D.ts")).toEqual([]);

    const chained = "/** Docs. */\n@A()\n@B()\nexport class E {}\n";
    expect(findUnclassifiedComments(chained, "c", "src/E.ts")).toEqual([]);
  });

  test("recognizes non-ASCII Rust function names in the scope walk", () => {
    const unicodeFn = "fn 演算() {\n  /** Local note. */\n  const VALUE: u8 = 1;\n  VALUE\n}\n";
    expect(findUnclassifiedComments(unicodeFn, "c", "src/lib.rs")).toHaveLength(1);
  });
});
