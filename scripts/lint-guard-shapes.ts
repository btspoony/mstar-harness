#!/usr/bin/env bun
/**
 * lint-guard-shapes.ts — bounded TypeScript-AST lint for the two degenerate
 * guard shapes issue #1050 names: a comparison of a value with itself (directly
 * or through one local declaration), and a `git status --porcelain` emptiness
 * verdict used as absolute cleanliness instead of a difference against a
 * baseline path collection.
 *
 * The scan set comes from the covered-guard registry: each record's `source`
 * file restricted to the declaration that owns its `symbol`, so the lint judges
 * the covered guards and grows with the registry rather than over a hand-kept
 * file list.
 *
 * see docs/knowledge/testing-patterns/load-bearing-regression-proof.md
 * see scripts/lint-hash-gates.ts — the unwrapping and reporting shape reused here.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript5";
import { COVERED_GUARD_FACTS, validateGuardCoverage, type GuardFactRecord } from "../packages/engine/src/domains/workflow/guard-facts.ts";

/** The two shapes this lint rejects; each names the correction in `reason`. */
export type GuardShape = "same-source-comparison" | "absolute-cleanliness";

/** One rejected shape, at the line and column a reader opens. */
export type GuardShapeDiagnostic = Readonly<{
  file: string;
  line: number;
  column: number;
  shape: GuardShape;
  reason: string;
  snippet: string;
}>;

const EQUALITY_TOKENS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

const PORCELAIN = "--porcelain";

function isPorcelainFlag(text: string): boolean {
  return text === PORCELAIN || text.startsWith(`${PORCELAIN}=`);
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function strip(node: ts.Node): ts.Expression {
  let n: ts.Node = node;
  while (
    ts.isParenthesizedExpression(n) ||
    ts.isAsExpression(n) ||
    ts.isNonNullExpression(n) ||
    ts.isSatisfiesExpression(n) ||
    ts.isTypeAssertionExpression(n)
  ) {
    n = n.expression;
  }
  return n as ts.Expression;
}

function accessChain(node: ts.Node): string | null {
  const n = strip(node);
  if (ts.isIdentifier(n)) return n.text;
  if (ts.isPropertyAccessExpression(n)) {
    const base = accessChain(n.expression);
    return base === null ? null : `${base}.${n.name.text}`;
  }
  if (ts.isElementAccessExpression(n)) {
    const argument = n.argumentExpression;
    if (argument === undefined || !(ts.isStringLiteral(argument) || ts.isNumericLiteral(argument))) return null;
    const base = accessChain(n.expression);
    return base === null ? null : `${base}[${argument.text}]`;
  }
  return null;
}

function baseIdentifier(node: ts.Node): string | null {
  let n = strip(node);
  for (;;) {
    if (ts.isIdentifier(n)) return n.text;
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = strip(n.expression);
    else if (ts.isCallExpression(n) || ts.isAwaitExpression(n)) n = strip(n.expression);
    else return null;
  }
}

function declaredName(node: ts.Node): string | null {
  if (ts.isFunctionDeclaration(node) && node.name !== undefined) return node.name.text;
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) return node.name.text;
  if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) return node.name.text;
  return null;
}

const TRACKED_CHAIN_METHODS: ReadonlySet<string> = new Set(["split", "filter", "trim"]);

/** see docs/knowledge/testing-patterns/load-bearing-regression-proof.md — the
 * chain root of a property/access chain that only passes through the tracked
 * string methods; a parser or builder call is a different value. */
function porcelainChainRoot(node: ts.Node, direct: ReadonlySet<string>): string | null {
  let n = strip(node);
  for (;;) {
    if (ts.isIdentifier(n)) return direct.has(n.text) ? n.text : null;
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) { n = strip(n.expression); continue; }
    if (ts.isCallExpression(n)) {
      const callee = strip(n.expression);
      if (!ts.isPropertyAccessExpression(callee) || !TRACKED_CHAIN_METHODS.has(callee.name.text)) return null;
      n = strip(callee.expression);
      continue;
    }
    return null;
  }
}

function symbolScopes(sf: ts.SourceFile, symbols: readonly string[]): ts.Node[] {
  const wanted = new Set(symbols);
  const scopes: ts.Node[] = [];
  walk(sf, (node) => {
    const name = declaredName(node);
    if (name === null || !wanted.has(name)) return;
    // see docs/knowledge/testing-patterns/load-bearing-regression-proof.md — a
    // bodiless overload declares the symbol without an implementation; the
    // implementation beside it is the scope that can carry the guard shape.
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.body === undefined) return;
    scopes.push(node);
  });
  return scopes;
}

function aliasChains(nodes: readonly ts.Node[]): ReadonlyMap<string, string> {
  const chains = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const scope of nodes) {
    walk(scope, (node) => {
      if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined) return;
      const name = node.name.text;
      const chain = accessChain(node.initializer);
      if (chain === null || ambiguous.has(name)) return;
      if (chains.has(name)) {
        chains.delete(name);
        ambiguous.add(name);
        return;
      }
      chains.set(name, chain);
    });
  }
  return chains;
}

function operandKey(node: ts.Node, aliases: ReadonlyMap<string, string>): { chain: string; viaAlias: string | null } | null {
  const direct = accessChain(node);
  if (direct === null) return null;
  const alias = ts.isIdentifier(strip(node)) ? aliases.get(direct) : undefined;
  return alias === undefined ? { chain: direct, viaAlias: null } : { chain: alias, viaAlias: direct };
}

function snippetOf(sf: ts.SourceFile, node: ts.Node): string {
  const text = (sf.text.slice(node.getStart(sf), node.getEnd()).split(/\r?\n/)[0] ?? "").trim();
  return text.length > 140 ? `${text.slice(0, 137)}...` : text;
}

function diagnosticAt(sf: ts.SourceFile, file: string, node: ts.Node, shape: GuardShape, reason: string): GuardShapeDiagnostic {
  const at = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return { file, line: at.line + 1, column: at.character + 1, shape, reason, snippet: snippetOf(sf, node) };
}

function sameSourceComparisons(sf: ts.SourceFile, file: string, scopes: readonly ts.Node[]): GuardShapeDiagnostic[] {
  if (scopes.length === 0) return [];
  const aliases = aliasChains(scopes);
  const found: GuardShapeDiagnostic[] = [];
  for (const scope of scopes) {
    walk(scope, (node) => {
      if (!ts.isBinaryExpression(node) || !EQUALITY_TOKENS.has(node.operatorToken.kind)) return;
      const left = operandKey(node.left, aliases);
      const right = operandKey(node.right, aliases);
      if (left === null || right === null || left.chain !== right.chain) return;
      const alias = left.viaAlias ?? right.viaAlias;
      const reason = alias === null
        ? `both operands are ${left.chain}, so this comparison cannot distinguish the fact it guards; compare that value with the expectation it must meet`
        : `the local ${alias} resolves to ${left.chain} in this scope, so the comparison is that value against itself; derive the expectation from the other side, not from the value under test`;
      found.push(diagnosticAt(sf, file, node, "same-source-comparison", reason));
    });
  }
  return found;
}

function porcelainValues(scopes: readonly ts.Node[]): ReadonlySet<string> {
  const direct = new Set<string>();
  const declarations: ts.VariableDeclaration[] = [];
  for (const scope of scopes) {
    walk(scope, (node) => {
      if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined) return;
      declarations.push(node);
      let porcelain = false;
      walk(node.initializer, (descendant) => {
        if (!ts.isCallExpression(descendant)) return;
        const carries = descendant.arguments.some((argument) => {
          const value = strip(argument);
          if (ts.isStringLiteral(value)) return isPorcelainFlag(value.text);
          return ts.isArrayLiteralExpression(value) &&
            value.elements.some((element) => ts.isStringLiteral(element) && isPorcelainFlag(element.text));
        });
        if (carries) porcelain = true;
      });
      if (porcelain) direct.add(node.name.text);
    });
  }
  for (const declaration of declarations) {
    if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
    if (direct.has(declaration.name.text)) continue;
    // see docs/knowledge/testing-patterns/load-bearing-regression-proof.md — only a chain rooted at a porcelain value is still that value (run.stdout.split(...)); a record or call built
    // from it (a decision object, a parser call) is a different value, so its emptiness is not a status verdict.
    const root = porcelainChainRoot(declaration.initializer, direct);
    if (root !== null) direct.add(declaration.name.text);
  }
  return direct;
}

function statesBaseline(node: ts.Node): boolean {
  const statement = ts.findAncestor(node, (ancestor) => ts.isStatement(ancestor));
  if (statement === undefined) return false;
  let found = false;
  walk(statement, (descendant) => {
    if (ts.isIdentifier(descendant) && descendant.text === "baseline") found = true;
  });
  return found;
}

function empties(node: ts.Node, tracked: ReadonlySet<string>): boolean {
  const value = strip(node);
  const fromPorcelain = (expression: ts.Node): boolean => {
    const base = baseIdentifier(expression);
    return base !== null && tracked.has(base);
  };
  if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.ExclamationToken) return fromPorcelain(value.operand);
  if (!ts.isBinaryExpression(value) || !EQUALITY_TOKENS.has(value.operatorToken.kind)) return false;
  const left = strip(value.left);
  const right = strip(value.right);
  const emptyString = ts.isStringLiteral(left) && left.text === "" ? right
    : ts.isStringLiteral(right) && right.text === "" ? left
      : undefined;
  if (emptyString !== undefined) return fromPorcelain(emptyString);
  // see docs/knowledge/testing-patterns/load-bearing-regression-proof.md — `read.length === 0`: the length of a porcelain-derived value is the emptiness verdict.
  for (const [lengthSide, other] of [[left, right], [right, left]] as const) {
    if (ts.isPropertyAccessExpression(lengthSide) && lengthSide.name.text === "length" &&
      ts.isNumericLiteral(other) && other.text === "0") return fromPorcelain(lengthSide.expression);
  }
  return false;
}

function absoluteCleanliness(sf: ts.SourceFile, file: string, scopes: readonly ts.Node[]): GuardShapeDiagnostic[] {
  if (scopes.length === 0) return [];
  const tracked = porcelainValues(scopes);
  if (tracked.size === 0) return [];
  const found: GuardShapeDiagnostic[] = [];
  for (const scope of scopes) {
    walk(scope, (node) => {
      if (!empties(node, tracked) || statesBaseline(node)) return;
      found.push(diagnosticAt(
        sf,
        file,
        node,
        "absolute-cleanliness",
        "a git status --porcelain read decides cleanliness by empty-or-not; compare the observed paths with the baseline collection and judge only the difference",
      ));
    });
  }
  return found;
}

/**
 * Scan one file's text against the symbols the registry covers in it. Pure: no
 * filesystem access. An empty `symbols` scans nothing, because a shape outside
 * the covered surface is not this lint's jurisdiction.
 */
export function scanSource(file: string, text: string, symbols: readonly string[]): GuardShapeDiagnostic[] {
  if (symbols.length === 0) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const scopes = symbolScopes(sf, symbols);
  return [...sameSourceComparisons(sf, file, scopes), ...absoluteCleanliness(sf, file, scopes)];
}

/** The scan plan the registry implies: one entry per source file with its symbols. */
export function registryScanPlan(records: readonly GuardFactRecord[] = COVERED_GUARD_FACTS): readonly { file: string; symbols: readonly string[] }[] {
  const byFile = new Map<string, string[]>();
  for (const record of records) {
    const symbols = byFile.get(record.source) ?? [];
    if (!symbols.includes(record.symbol)) symbols.push(record.symbol);
    byFile.set(record.source, symbols);
  }
  return [...byFile].map(([file, symbols]) => ({ file, symbols }));
}

const HELP = `lint:guard-shapes — bounded TypeScript-AST lint for degenerate guard shapes (#1050)

Usage: bun scripts/lint-guard-shapes.ts [--repo <path>] [--json]

  --repo   repository root the registry's source paths resolve against
           (default: process.cwd())
  --json   print the diagnostics as JSON

The scan set is the covered-guard registry (packages/engine/src/domains/workflow/guard-facts.ts):
each source file restricted to the declaration that owns its registered symbol.

Exit codes: 0 clean, 1 violations found, 2 usage or read error.`;

interface Options {
  repo: string;
  json: boolean;
}

function parseArgs(argv: string[]): Options | { error: string } {
  const opts: Options = { repo: process.cwd(), json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--repo") {
      const value = argv[++i];
      if (value === undefined) return { error: "--repo requires a path" };
      opts.repo = value;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--help" || arg === "-h") {
      return { error: "help" };
    } else {
      return { error: `unknown argument ${JSON.stringify(arg)}` };
    }
  }
  return opts;
}

export async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    if (parsed.error === "help") {
      console.log(HELP);
      return 0;
    }
    console.error(`lint:guard-shapes: ${parsed.error}`);
    console.error(HELP);
    return 2;
  }
  const repo = resolve(parsed.repo);
  const plan = registryScanPlan();
  const readSource = (file: string): string | undefined => {
    try { return readFileSync(resolve(repo, file), "utf8"); } catch { return undefined; }
  };
  const coverage = validateGuardCoverage(COVERED_GUARD_FACTS, readSource);
  if (coverage.length > 0) {
    if (parsed.json) {
      console.log(JSON.stringify({ repo, coverage, diagnostics: [] }, null, 2));
    } else {
      for (const problem of coverage) {
        console.error(`  [${problem.code}] ${problem.id}: ${problem.message}`);
        console.error(`      Recovery: ${problem.recovery}`);
      }
      console.error(`lint:guard-shapes: REFUSED — ${coverage.length} registered guard(s) resolve to no known source declaration`);
    }
    return 2;
  }
  const diagnostics: GuardShapeDiagnostic[] = [];
  for (const entry of plan) {
    diagnostics.push(...scanSource(entry.file, readSource(entry.file) ?? "", entry.symbols));
  }
  if (parsed.json) {
    console.log(JSON.stringify({ repo, scanned: plan, diagnostics }, null, 2));
    return diagnostics.length > 0 ? 1 : 0;
  }
  for (const row of diagnostics) {
    console.error(`  ${row.file}:${row.line}:${row.column} [${row.shape}] ${row.reason}`);
    console.error(`      ${row.snippet}`);
  }
  const symbols = plan.reduce((total, entry) => total + entry.symbols.length, 0);
  if (diagnostics.length > 0) {
    console.error(`lint:guard-shapes: FAIL — ${diagnostics.length} degenerate guard shape(s) across ${symbols} covered guard(s)`);
    return 1;
  }
  console.error(`lint:guard-shapes: OK — no same-source comparison or absolute-cleanliness verdict across ${symbols} covered guard(s)`);
  return 0;
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
