#!/usr/bin/env bun
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import ts from "typescript5";

export type EngineLayer = "kernel" | "application" | "legacy-flat" | `domain:${string}`;

export type ImportKind = "static" | "dynamic" | "require" | "import-type";

export type DepViolationKind =
  | "scc-cycle"
  | "kernel-outward-import"
  | "engine-outward-import"
  | "cross-domain-import"
  | "domain-to-application-import"
  | "domain-to-legacy-import"
  | "application-to-legacy-import"
  | "application-issue-forbidden-domain"
  | "self-package-import"
  | "legacy-flat-module"
  | "root-barrel-import"
  | "unresolved-internal-import";

export interface ExtractedImport {
  specifier: string;
  kind: ImportKind;
  line: number;
}

export interface EngineImportEdge {
  from: string;
  to: string;
  specifier: string;
  kind: ImportKind;
  line: number;
}

export interface DepViolation {
  kind: DepViolationKind;
  file: string;
  line?: number;
  target?: string;
  specifier?: string;
  cycle?: string[];
  message: string;
}

export interface RootBarrelFinding {
  file: string;
  line: number;
  specifier: string;
  kind: ImportKind;
}

export interface EngineDepsReport {
  mode: "staged" | "strict";
  engineFileCount: number;
  edgeCount: number;
  layeredFileCount: number;
  legacyFlatFiles: string[];
  multiNodeSccs: string[][];
  layeredSccs: string[][];
  legacySccs: string[][];
  rootBarrelImports: RootBarrelFinding[];
  violations: DepViolation[];
  advisories: DepViolation[];
  ok: boolean;
}

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "bundle",
  ".git",
  "harness-skills",
  "harness-agents",
  "coverage",
  ".tmp",
]);
const ALLOWED_APP_ISSUE_DOMAINS = new Set(["issue", "collaboration"]);
const ROOT_BARREL_PACKAGE = "@mstar-harness/engine";
const LEGACY_BARREL_SPECIFIERS = new Set([ROOT_BARREL_PACKAGE, `${ROOT_BARREL_PACKAGE}/src/audit`]);
const STAGED_ALLOWED_ENTRYPOINTS = new Set(["index.ts", "recovery-intent.ts", "roles.ts"]);
const STAGED_BRIDGE_CONSUMERS = new Set(["index.ts", "audit.ts", "recovery-intent.ts"]);
const STAGED_RESERVED_BARREL_FILES = new Set([
  "packages/dsh/src/gates/native-commands.ts",
  "packages/dsh/tests/native-commands.spec.ts",
  "packages/omp/src/coordinator-identity.ts",
  "packages/omp/test/coordinator-identity.test.ts",
  "scripts/rule-duplication.test.ts",
]);
const STAGED_RESERVED_BARREL_PREFIXES = [
  "packages/commands/",
  "packages/cli/",
  "scripts/drift-lint",
  "scripts/skill-eval/",
  "scripts/lint-refusal-quality",
  "scripts/lint-help-reachability",
];

function isStagedReservedBarrelFile(relFile: string): boolean {
  if (STAGED_RESERVED_BARREL_FILES.has(relFile)) return true;
  return STAGED_RESERVED_BARREL_PREFIXES.some((prefix) => relFile.startsWith(prefix));
}

function toPosix(p: string): string {
  return sep === "/" ? p : p.split(sep).join("/");
}

function isCodeFile(name: string): boolean {
  if (/\.d\.[cm]?ts$/i.test(name)) return false;
  for (const ext of CODE_EXTENSIONS) {
    if (name.endsWith(ext)) return true;
  }
  return false;
}

function isProductionEngineFile(relPath: string): boolean {
  if (!isCodeFile(relPath)) return false;
  return !/\.(?:test|spec|test-support|fixture)\.[cm]?[jt]sx?$/i.test(relPath);
}

function collectFiles(rootDir: string, baseDir: string, predicate: (relPosix: string) => boolean, out: string[]): void {
  if (!existsSync(rootDir)) return;
  const entries = readdirSync(rootDir).sort();
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(rootDir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      const relDir = toPosix(relative(baseDir, full));
      if (relDir === "scripts/fixtures") continue;
      collectFiles(full, baseDir, predicate, out);
    } else if (st.isFile()) {
      const relPosix = toPosix(relative(baseDir, full));
      if (predicate(relPosix)) out.push(relPosix);
    }
  }
}

/** Extract static, dynamic, type-import, and require specifiers from TypeScript or JS source. */
export function extractImportSpecifiers(sourceText: string, fileName = "module.ts"): ExtractedImport[] {
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true);
  const out: ExtractedImport[] = [];

  const push = (specifier: string, kind: ImportKind, pos: number): void => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(pos);
    out.push({ specifier, kind, line: line + 1 });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      push(node.moduleSpecifier.text, "static", node.moduleSpecifier.getStart(sourceFile));
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      push(node.moduleSpecifier.text, "static", node.moduleSpecifier.getStart(sourceFile));
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        push(node.argument.literal.text, "import-type", node.argument.literal.getStart(sourceFile));
      }
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
        push(node.moduleReference.expression.text, "require", node.moduleReference.expression.getStart(sourceFile));
      }
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      if (ts.isStringLiteralLike(firstArg)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          push(firstArg.text, "dynamic", firstArg.getStart(sourceFile));
        } else if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
          push(firstArg.text, "require", firstArg.getStart(sourceFile));
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return out;
}

/** Classify a POSIX relative path under `packages/engine/src/` into its architectural layer. */
export function classifyEngineLayer(relPath: string): EngineLayer {
  const norm = relPath.replace(/^\/+/, "");
  if (norm.startsWith("kernel/")) return "kernel";
  if (norm.startsWith("application/")) return "application";
  const domainMatch = /^domains\/([^/]+)\//.exec(norm);
  if (domainMatch) return `domain:${domainMatch[1]}`;
  return "legacy-flat";
}

type ResolvedEngineImport =
  | { kind: "internal"; target: string }
  | { kind: "outward"; target: string }
  | { kind: "unresolved"; target: string };

function resolveEngineImport(
  fromRelPath: string,
  specifier: string,
  knownFiles: Set<string>,
): ResolvedEngineImport | null {
  if (specifier.startsWith("@mstar-harness/")) {
    return { kind: "outward", target: specifier };
  }
  if (specifier !== "." && specifier !== ".." && !specifier.startsWith("./") && !specifier.startsWith("../")) {
    return null;
  }
  const cleanSpec = specifier.split(/[?#]/)[0];
  const joined = posix.normalize(posix.join(posix.dirname(fromRelPath), cleanSpec));
  if (joined === ".." || joined.startsWith("../")) {
    return {
      kind: "outward",
      target: posix.normalize(posix.join("packages/engine/src", joined)),
    };
  }

  const candidates: string[] = [joined];
  const extMatch = /\.(?:[cm]?js|jsx)$/.exec(joined);
  if (extMatch) {
    const stem = joined.slice(0, -extMatch[0].length);
    const ext = extMatch[0];
    if (ext === ".mjs") {
      candidates.push(`${stem}.mts`, `${stem}.ts`);
    } else if (ext === ".cjs") {
      candidates.push(`${stem}.cts`, `${stem}.ts`);
    } else if (ext === ".jsx") {
      candidates.push(`${stem}.tsx`, `${stem}.ts`);
    } else {
      candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`);
    }
  } else {
    candidates.push(
      `${joined}.ts`,
      `${joined}.tsx`,
      `${joined}.mts`,
      `${joined}.cts`,
      `${joined}.js`,
      `${joined}.mjs`,
      `${joined}.cjs`,
      `${joined}/index.ts`,
      `${joined}/index.tsx`,
      `${joined}/index.mts`,
      `${joined}/index.cts`,
      `${joined}/index.js`,
    );
  }

  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) return { kind: "internal", target: candidate };
  }
  return { kind: "unresolved", target: joined };
}

/** Compute sorted multi-node strongly connected components via Tarjan's algorithm. */
export function findMultiNodeSccs(nodes: string[], edges: Array<{ from: string; to: string }>): string[][] {
  const sortedNodes = [...new Set(nodes)].sort();
  const adj = new Map<string, string[]>();
  for (const node of sortedNodes) adj.set(node, []);
  for (const edge of edges) {
    const list = adj.get(edge.from);
    if (list && !list.includes(edge.to)) list.push(edge.to);
  }
  for (const list of adj.values()) list.sort();

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  const strongConnect = (v: string): void => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      if (component.length > 1) {
        component.sort();
        sccs.push(component);
      }
    }
  };

  for (const node of sortedNodes) {
    if (!indices.has(node)) strongConnect(node);
  }

  sccs.sort((a, b) => a[0].localeCompare(b[0]));
  return sccs;
}

function isApplicationIssueModule(relPath: string): boolean {
  return /^application\/issue(?:[./-]|$)/.test(relPath);
}

function checkEdgeLayerRules(edge: EngineImportEdge, options: { strict?: boolean } = {}): DepViolation | null {
  const fromLayer = classifyEngineLayer(edge.from);
  const toLayer = classifyEngineLayer(edge.to);

  if (fromLayer === "kernel") {
    if (toLayer !== "kernel") {
      return {
        kind: "kernel-outward-import",
        file: edge.from,
        line: edge.line,
        target: edge.to,
        specifier: edge.specifier,
        message: `${edge.from}:${edge.line} (kernel) must not import ${edge.to} (${toLayer})`,
      };
    }
    return null;
  }

  if (fromLayer.startsWith("domain:")) {
    if (toLayer.startsWith("domain:") && toLayer !== fromLayer) {
      return {
        kind: "cross-domain-import",
        file: edge.from,
        line: edge.line,
        target: edge.to,
        specifier: edge.specifier,
        message: `${edge.from}:${edge.line} (${fromLayer}) must not import ${edge.to} (${toLayer})`,
      };
    }
    if (toLayer === "application") {
      return {
        kind: "domain-to-application-import",
        file: edge.from,
        line: edge.line,
        target: edge.to,
        specifier: edge.specifier,
        message: `${edge.from}:${edge.line} (${fromLayer}) must not import application module ${edge.to}`,
      };
    }
    if (toLayer === "legacy-flat") {
      if (!options.strict && edge.from === "domains/lint/index.ts" && edge.to === "roles.ts") {
        return null;
      }
      return {
        kind: "domain-to-legacy-import",
        file: edge.from,
        line: edge.line,
        target: edge.to,
        specifier: edge.specifier,
        message: `${edge.from}:${edge.line} (${fromLayer}) must not import legacy-flat module ${edge.to}`,
      };
    }
    return null;
  }

  if (fromLayer === "application") {
    if (toLayer === "legacy-flat") {
      return {
        kind: "application-to-legacy-import",
        file: edge.from,
        line: edge.line,
        target: edge.to,
        specifier: edge.specifier,
        message: `${edge.from}:${edge.line} (application) must not import legacy-flat module ${edge.to}`,
      };
    }
    if (isApplicationIssueModule(edge.from) && toLayer.startsWith("domain:")) {
      const domain = toLayer.slice("domain:".length);
      if (!ALLOWED_APP_ISSUE_DOMAINS.has(domain)) {
        return {
          kind: "application-issue-forbidden-domain",
          file: edge.from,
          line: edge.line,
          target: edge.to,
          specifier: edge.specifier,
          message: `${edge.from}:${edge.line} (application/issue) must not import ${edge.to} (${toLayer})`,
        };
      }
    }
  }

  return null;
}

function isPureLayeredBridge(relFile: string, sourceText: string, knownFiles: Set<string>): boolean {
  const sourceFile = ts.createSourceFile(relFile, sourceText, ts.ScriptTarget.Latest, true);
  if (sourceFile.statements.length === 0) return false;
  for (const stmt of sourceFile.statements) {
    if (!ts.isExportDeclaration(stmt) || !stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) {
      return false;
    }
    const resolved = resolveEngineImport(relFile, stmt.moduleSpecifier.text, knownFiles);
    if (!resolved || resolved.kind !== "internal") return false;
    if (classifyEngineLayer(resolved.target) === "legacy-flat") return false;
  }
  return true;
}

function findApplicationIssueTransitiveViolations(
  knownFiles: Set<string>,
  edges: EngineImportEdge[],
  directTargets: Set<string>,
): DepViolation[] {
  const entry = knownFiles.has("application/issue.ts")
    ? "application/issue.ts"
    : knownFiles.has("application/issue/index.ts")
      ? "application/issue/index.ts"
      : null;
  if (!entry) return [];

  const adj = new Map<string, EngineImportEdge[]>();
  for (const edge of edges) {
    const list = adj.get(edge.from) ?? [];
    list.push(edge);
    adj.set(edge.from, list);
  }

  const visited = new Set<string>([entry]);
  const queue: string[] = [entry];
  const violations: DepViolation[] = [];
  const reportedTargets = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of adj.get(current) ?? []) {
      const targetLayer = classifyEngineLayer(edge.to);
      if (targetLayer.startsWith("domain:")) {
        const domain = targetLayer.slice("domain:".length);
        if (!ALLOWED_APP_ISSUE_DOMAINS.has(domain)) {
          if (!reportedTargets.has(edge.to)) {
            reportedTargets.add(edge.to);
            if (!directTargets.has(`${edge.from}->${edge.to}`)) {
              violations.push({
                kind: "application-issue-forbidden-domain",
                file: edge.from,
                line: edge.line,
                target: edge.to,
                specifier: edge.specifier,
                message: `${entry} transitively reaches ${edge.to} (${targetLayer}) via ${edge.from}:${edge.line}`,
              });
            }
          }
          continue;
        }
      }
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
  }

  return violations;
}

function scanRootBarrelImports(repoRoot: string): RootBarrelFinding[] {
  const roots = ["packages", "scripts", "hooks"];
  const files: string[] = [];
  for (const dir of roots) {
    collectFiles(
      join(repoRoot, dir),
      repoRoot,
      (relPosix) => isCodeFile(relPosix) && !relPosix.startsWith("packages/engine/src/"),
      files,
    );
  }
  const findings: RootBarrelFinding[] = [];
  for (const relFile of files) {
    const content = readFileSync(join(repoRoot, relFile), "utf8");
    for (const imp of extractImportSpecifiers(content, relFile)) {
      if (LEGACY_BARREL_SPECIFIERS.has(imp.specifier)) {
        findings.push({
          file: relFile,
          line: imp.line,
          specifier: imp.specifier,
          kind: imp.kind,
        });
        continue;
      }
      if (
        !relFile.startsWith("packages/engine/") &&
        (imp.specifier === "." || imp.specifier === ".." || imp.specifier.startsWith("./") || imp.specifier.startsWith("../"))
      ) {
        const cleanSpec = imp.specifier.split(/[?#]/)[0];
        const normalized = posix.normalize(posix.join(posix.dirname(relFile), cleanSpec));
        if (/^packages\/engine\/src\/(?:index|audit)(?:\.[cm]?[jt]s)?$/.test(normalized)) {
          findings.push({
            file: relFile,
            line: imp.line,
            specifier: imp.specifier,
            kind: imp.kind,
          });
        }
      }
    }
  }
  return findings;
}

/** Analyze engine module graph, layer isolation, SCCs, and root-barrel imports for a repository root. */
export function analyzeEngineDeps(repoRoot: string, options: { strict?: boolean } = {}): EngineDepsReport {
  const strict = options.strict === true;
  const engineSrcDir = join(repoRoot, "packages/engine/src");
  const engineFiles: string[] = [];
  collectFiles(engineSrcDir, engineSrcDir, isProductionEngineFile, engineFiles);
  engineFiles.sort();

  const knownFiles = new Set(engineFiles);
  const edges: EngineImportEdge[] = [];
  const violations: DepViolation[] = [];
  const advisories: DepViolation[] = [];
  const legacyFlatFiles = engineFiles.filter((f) => classifyEngineLayer(f) === "legacy-flat");

  const sourcesByFile = new Map<string, string>();
  const bridgeTargetsFromEntrypoints = new Set<string>();

  for (const relFile of engineFiles) {
    const content = readFileSync(join(engineSrcDir, relFile), "utf8");
    sourcesByFile.set(relFile, content);
    const layer = classifyEngineLayer(relFile);
    for (const imp of extractImportSpecifiers(content, relFile)) {
      if (imp.specifier === ROOT_BARREL_PACKAGE || imp.specifier.startsWith(`${ROOT_BARREL_PACKAGE}/`)) {
        if (layer !== "legacy-flat" || strict) {
          violations.push({
            kind: "self-package-import",
            file: relFile,
            line: imp.line,
            specifier: imp.specifier,
            message: `${relFile}:${imp.line} must not import package self-specifier "${imp.specifier}"`,
          });
        }
        continue;
      }
      const resolved = resolveEngineImport(relFile, imp.specifier, knownFiles);
      if (!resolved) continue;
      if (resolved.kind === "unresolved") {
        violations.push({
          kind: "unresolved-internal-import",
          file: relFile,
          line: imp.line,
          target: resolved.target,
          specifier: imp.specifier,
          message: `${relFile}:${imp.line} imports unresolved or non-production internal target ${resolved.target} via "${imp.specifier}"`,
        });
        continue;
      }
      if (resolved.kind === "outward") {
        violations.push({
          kind: layer === "kernel" ? "kernel-outward-import" : "engine-outward-import",
          file: relFile,
          line: imp.line,
          target: resolved.target,
          specifier: imp.specifier,
          message: `${relFile}:${imp.line} (${layer}) must not import outward target ${resolved.target} via "${imp.specifier}"`,
        });
        continue;
      }
      if (STAGED_BRIDGE_CONSUMERS.has(relFile) && classifyEngineLayer(resolved.target) === "legacy-flat") {
        bridgeTargetsFromEntrypoints.add(resolved.target);
      }
      edges.push({
        from: relFile,
        to: resolved.target,
        specifier: imp.specifier,
        kind: imp.kind,
        line: imp.line,
      });
    }
  }

  const directAppIssuePairs = new Set<string>();
  for (const edge of edges) {
    const violation = checkEdgeLayerRules(edge, { strict });
    if (violation) {
      violations.push(violation);
      if (violation.kind === "application-issue-forbidden-domain") {
        directAppIssuePairs.add(`${edge.from}->${edge.to}`);
      }
    }
  }

  violations.push(...findApplicationIssueTransitiveViolations(knownFiles, edges, directAppIssuePairs));

  const multiNodeSccs = findMultiNodeSccs(engineFiles, edges);
  const layeredSccs: string[][] = [];
  const legacySccs: string[][] = [];
  for (const scc of multiNodeSccs) {
    if (scc.some((node) => classifyEngineLayer(node) !== "legacy-flat")) {
      layeredSccs.push(scc);
      violations.push({
        kind: "scc-cycle",
        file: scc[0],
        cycle: scc,
        message: `Multi-node SCC in layered engine modules (${scc.length}): ${scc.join(" -> ")}`,
      });
    } else {
      legacySccs.push(scc);
      violations.push({
        kind: "scc-cycle",
        file: scc[0],
        cycle: scc,
        message: `Legacy flat-root multi-node SCC (${scc.length}): ${scc[0]} ... (${scc.length} modules)`,
      });
    }
  }

  for (const flatFile of legacyFlatFiles) {
    if (strict) {
      violations.push({
        kind: "legacy-flat-module",
        file: flatFile,
        message: `Legacy flat module ${flatFile} remains under packages/engine/src/`,
      });
      continue;
    }
    if (STAGED_ALLOWED_ENTRYPOINTS.has(flatFile)) continue;
    const content = sourcesByFile.get(flatFile) ?? "";
    const isBridge = isPureLayeredBridge(flatFile, content, knownFiles) && bridgeTargetsFromEntrypoints.has(flatFile);
    if (!isBridge) {
      violations.push({
        kind: "legacy-flat-module",
        file: flatFile,
        message: `Non-bridge legacy flat module ${flatFile} remains under packages/engine/src/`,
      });
    }
  }

  const rootBarrelImports = scanRootBarrelImports(repoRoot);
  for (const finding of rootBarrelImports) {
    const barrelViolation: DepViolation = {
      kind: "root-barrel-import",
      file: finding.file,
      line: finding.line,
      specifier: finding.specifier,
      message: `${finding.file}:${finding.line} imports root barrel "${finding.specifier}" (${finding.kind})`,
    };
    if (strict || !isStagedReservedBarrelFile(finding.file)) violations.push(barrelViolation);
    else advisories.push(barrelViolation);
  }

  return {
    mode: strict ? "strict" : "staged",
    engineFileCount: engineFiles.length,
    edgeCount: edges.length,
    layeredFileCount: engineFiles.length - legacyFlatFiles.length,
    legacyFlatFiles,
    multiNodeSccs,
    layeredSccs,
    legacySccs,
    rootBarrelImports,
    violations,
    advisories,
    ok: violations.length === 0,
  };
}

/** Format a human-readable summary of an engine dependency lint report. */
export function formatReport(report: EngineDepsReport): string {
  const lines: string[] = [];
  const header = `lint:engine-deps [${report.mode}]: ${report.engineFileCount} modules (${report.layeredFileCount} layered, ${report.legacyFlatFiles.length} legacy-flat), ${report.edgeCount} internal edges`;
  lines.push(header);
  if (report.mode === "staged") {
    lines.push(`  baseline advisories: ${report.advisories.length} reserved root/audit barrel import(s)`);
  }
  if (report.violations.length === 0) {
    lines.push(`lint:engine-deps: OK (${report.mode})`);
    return lines.join("\n");
  }
  lines.push(`lint:engine-deps: ${report.violations.length} violation(s):`);
  for (const v of report.violations) {
    lines.push(`  [${v.kind}] ${v.message}`);
  }
  return lines.join("\n");
}

function parseArgs(argv: string[]): { strict: boolean; json: boolean; help: boolean; root: string } | { error: string } {
  let strict = false;
  let json = false;
  let help = false;
  let root = resolve(import.meta.dir, "..");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--strict") {
      strict = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--root" || arg === "--repo") {
      const next = argv[i + 1];
      if (!next) return { error: `${arg} requires a directory path` };
      root = resolve(next);
      i++;
    } else {
      return { error: `Unknown argument: ${arg}` };
    }
  }
  return { strict, json, help, root };
}

function main(): number {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(`lint:engine-deps: ${parsed.error}`);
    return 2;
  }
  if (parsed.help) {
    console.log(
      [
        "Usage: bun scripts/lint-engine-deps.ts [--strict] [--json] [--root <dir>]",
        "  --strict      Fail on any multi-node SCC, legacy flat module, or @mstar-harness/engine root-barrel import",
        "  --json        Emit machine-readable JSON report",
        "  --root <dir>  Repository root to scan (defaults to repo root)",
      ].join("\n"),
    );
    return 0;
  }
  if (!existsSync(parsed.root)) {
    console.error(`lint:engine-deps: root directory not found: ${parsed.root}`);
    return 2;
  }
  const report = analyzeEngineDeps(parsed.root, { strict: parsed.strict });
  if (parsed.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(formatReport(report));
  } else {
    console.error(formatReport(report));
  }
  return report.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exit(main());
}
