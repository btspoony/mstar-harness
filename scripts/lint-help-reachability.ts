#!/usr/bin/env bun
/**
 * Grammar bound: canonical registry + schema descriptors, not captured --help
 * text. If rendering diverges, extend the shared grammar helper, not a capture.
 *
 * One same-file wrapper level is followed only when a top-level helper has exactly one direct return of refusalEnvelope or CoordinationError.
 * Its call-site arguments are substituted and checked; wrapper chains are not followed.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import ts from "typescript5";
import { getCommandDefinitions } from "../packages/commands/src/definitions";
import { getStatusCommandDefinitions } from "../packages/commands/src/families/status";
import { getPersistCommandDefinitions } from "../packages/commands/src/families/persist";
import { getPlanCommandDefinitions } from "../packages/commands/src/families/plan";
import { getExecutionEntryCommandDefinitions } from "../packages/commands/src/families/execution-entries";
import { getSessionCommandDefinitions } from "../packages/commands/src/families/session";
import { getExecutionLedgerCommandDefinitions } from "../packages/commands/src/families/execution-ledgers";
import { getWorkflowCommandDefinitions } from "../packages/commands/src/families/workflow";
import { getIterationCommandDefinitions } from "../packages/commands/src/families/iteration";
import { getIssueCommandDefinitions } from "../packages/commands/src/families/issue";
import { getMilestoneCommandDefinitions } from "../packages/commands/src/families/milestone";
import { getIssueSyncCommandDefinitions } from "../packages/commands/src/families/issue-sync";
import { getStoreCommandDefinitions } from "../packages/commands/src/families/store";
import { getSddCommandDefinitions } from "../packages/commands/src/families/sdd";
import { getVerifyCommandDefinitions } from "../packages/commands/src/families/verify";
import { getAuditCommandDefinitions } from "../packages/commands/src/families/audit";
import { getValidationCommandDefinitions } from "../packages/commands/src/families/validation";
import { getReviewCommandDefinitions } from "../packages/commands/src/families/review";
import { getPrCommandDefinitions } from "../packages/commands/src/families/pr";
import { getProcessCommandDefinitions } from "../packages/commands/src/families/process";
import { getLocalCommandDefinitions } from "../packages/commands/src/families/local";
import { getDashboardCommandDefinitions } from "../packages/commands/src/families/dashboard";
import { getViewCommandDefinitions } from "../packages/commands/src/families/view";
import { getReportCommandDefinitions } from "../packages/commands/src/families/report";
import { getSchemaCommandDefinitions } from "../packages/commands/src/families/schema";
import { applyAllowlist, argvFailure, countViolations, exitCodeFor, formatStaleAllowlist, parseAllowlist, extractCliGrammar, findRefusalWrappers, objectAlternatives, recoveryFailure, ALTERNATIVE_LIMIT, DECLARED_INTERPOLATION_VALUES, DECLARED_SAFE_INTERPOLATIONS, type AllowlistEntry, type CliGrammar, type RefusalFinding, type RefusalWrapperDescriptor } from "./lint-refusal-quality";

export type HelpReachabilityFinding = RefusalFinding;

export const CORE_WORKFLOW_FAMILIES: ReadonlySet<string> = new Set([
  "plan", "workflow", "verify", "review", "iteration", "roles", "milestone", "issue", "sdd", "pr",
]);

export interface OptionHelpCommandShape {
  id: string;
  sourceFile?: string;
  cli: {
    path: readonly string[];
    options: readonly { key: string; flags: string; help?: string }[];
  };
}

let cachedCoreCommandSources: ReadonlyMap<string, string> | undefined;

function coreCommandSources(): ReadonlyMap<string, string> {
  if (cachedCoreCommandSources !== undefined) return cachedCoreCommandSources;
  const sources: readonly [string, () => readonly { id: string }[]][] = [
    ["packages/commands/src/families/status.ts", getStatusCommandDefinitions],
    ["packages/commands/src/families/persist.ts", getPersistCommandDefinitions],
    ["packages/commands/src/families/plan.ts", getPlanCommandDefinitions],
    ["packages/commands/src/families/execution-entries.ts", getExecutionEntryCommandDefinitions],
    ["packages/commands/src/families/session.ts", getSessionCommandDefinitions],
    ["packages/commands/src/families/iteration.ts", getIterationCommandDefinitions],
    ["packages/commands/src/families/workflow.ts", getWorkflowCommandDefinitions],
    ["packages/commands/src/families/issue.ts", getIssueCommandDefinitions],
    ["packages/commands/src/families/milestone.ts", getMilestoneCommandDefinitions],
    ["packages/commands/src/families/issue-sync.ts", getIssueSyncCommandDefinitions],
    ["packages/commands/src/families/store.ts", getStoreCommandDefinitions],
    ["packages/commands/src/families/execution-ledgers.ts", getExecutionLedgerCommandDefinitions],
    ["packages/commands/src/families/sdd.ts", getSddCommandDefinitions],
    ["packages/commands/src/families/verify.ts", getVerifyCommandDefinitions],
    ["packages/commands/src/families/audit.ts", getAuditCommandDefinitions],
    ["packages/commands/src/families/validation.ts", getValidationCommandDefinitions],
    ["packages/commands/src/families/review.ts", getReviewCommandDefinitions],
    ["packages/commands/src/families/pr.ts", getPrCommandDefinitions],
    ["packages/commands/src/families/process.ts", getProcessCommandDefinitions],
    ["packages/commands/src/families/local.ts", getLocalCommandDefinitions],
    ["packages/commands/src/families/dashboard.ts", getDashboardCommandDefinitions],
    ["packages/commands/src/families/view.ts", getViewCommandDefinitions],
    ["packages/commands/src/families/report.ts", getReportCommandDefinitions],
    ["packages/commands/src/families/schema.ts", () => getSchemaCommandDefinitions([])],
  ];
  const map = new Map<string, string>();
  for (const [file, getter] of sources) {
    for (const def of getter()) map.set(def.id, file);
  }
  cachedCoreCommandSources = map;
  return map;
}

/** Reject missing or raw-key-equal option help text across core workflow CLI families. */
export function scanCoreOptionHelp(definitions: readonly OptionHelpCommandShape[]): HelpReachabilityFinding[] {
  const sourceMap = coreCommandSources();
  const findings: HelpReachabilityFinding[] = [];
  for (const definition of definitions) {
    const family = definition.cli.path[0];
    if (!family || !CORE_WORKFLOW_FAMILIES.has(family)) continue;
    const verb = definition.cli.path.join(" ");
    const file = definition.sourceFile ?? sourceMap.get(definition.id) ?? "packages/commands/src/definitions.ts";
    for (const option of definition.cli.options) {
      const help = option.help?.trim() ?? "";
      if (help.length > 0 && help !== option.key) continue;
      const issue = help.length === 0
        ? "is missing human-readable help text"
        : `uses raw option key "${option.key}" as help text`;
      findings.push({
        file,
        line: 1,
        column: 1,
        classification: "capability-unreachable",
        reason: `core-option-help: "${verb}" (${definition.id}) option "${option.key}" (${option.flags}) ${issue}. Fix hint: add a concise human-readable \`help\` description in the owning command definition at ${file} (#365).`,
        snippet: `${verb} ${option.flags} (key=${option.key})`,
      });
    }
  }
  return findings;
}

/** The manual-recovery marker prefix (em-dash U+2014), mirroring the hash-gates authorized-gate marker. */
const MANUAL_MARKER_PREFIX = "// reachability: manual \u2014";

/**
 * Apply manual-recovery markers to a source file's reachability findings.
 *
 * A marker authorizes EXACTLY ONE site. Markers are recognized ONLY through
 * full-source lexical context — the TypeScript scanner's comment trivia — never
 * by per-line substring matching, so a multiline block-comment continuation or
 * a template-literal line cannot authorize anything (the hash-gates lesson).
 *
 * Binding is deterministic and one-to-one: for each marker, the site on its own
 * line wins; only when no such site exists does it fall back to the site on the
 * following line. A marker consumed by the same-line site cannot also authorize
 * the next line, so one comment never suppresses two findings. Sites are
 * processed in source order; a site keeps the first marker that binds to it.
 *
 * A non-empty reason is required: a marker with an empty/whitespace reason turns
 * the site it binds to into the `invalid-manual-marker` violation.
 */
export function applyManualMarkers(source: ts.SourceFile, sourceText: string, findings: HelpReachabilityFinding[]): HelpReachabilityFinding[] {
  const commentRanges = new Map<number, ts.CommentRange>();
  const collectCommentRanges = (node: ts.Node): void => {
    for (const range of [
      ...(ts.getLeadingCommentRanges(sourceText, node.getFullStart()) ?? []),
      ...(ts.getTrailingCommentRanges(sourceText, node.end) ?? []),
    ]) commentRanges.set(range.pos, range);
    ts.forEachChild(node, collectCommentRanges);
  };
  collectCommentRanges(source);
  const markers = [...commentRanges.values()]
    .filter((range) => range.kind === ts.SyntaxKind.SingleLineCommentTrivia && sourceText.slice(range.pos, range.end).trimStart().startsWith(MANUAL_MARKER_PREFIX))
    .sort((a, b) => a.pos - b.pos)
    .map((range) => {
      const point = source.getLineAndCharacterOfPosition(range.pos);
      return {
        line: point.line + 1,
        column: point.character + 1,
        reason: sourceText.slice(range.pos, range.end).trim().slice(MANUAL_MARKER_PREFIX.length).trim(),
      };
    });
  // Site identity is the finding's own position (line + the node's start column),
  // never the line alone: two refusals sharing a line are two distinct sites.
  const identity = (finding: HelpReachabilityFinding): string => `${finding.line}:${finding.column}`;
  const unmarked = findings.filter((finding) => finding.classification === "capability-unreachable");
  const bound = new Map<string, { reason: string }>();
  const nearest = (candidates: HelpReachabilityFinding[], column: number): HelpReachabilityFinding | undefined =>
    candidates.filter((finding) => !bound.has(identity(finding)))
      .sort((a, b) => Math.abs(a.column - column) - Math.abs(b.column - column) || a.column - b.column)[0];
  for (const marker of markers) {
    // A site on the marker's own line wins; only then the following line. Each
    // marker binds at most ONE site, so one comment never suppresses two findings.
    const site = nearest(unmarked.filter((finding) => finding.line === marker.line), marker.column)
      ?? nearest(unmarked.filter((finding) => finding.line === marker.line + 1), marker.column);
    if (site) bound.set(identity(site), marker);
  }
  return findings.map((finding) => {
    const marker = finding.classification === "capability-unreachable" ? bound.get(identity(finding)) : undefined;
    if (marker === undefined) return finding;
    return marker.reason.length > 0
      ? { ...finding, classification: "manual-recovery", reason: marker.reason }
      : { ...finding, classification: "invalid-manual-marker", reason: "manual marker requires a non-empty reason" };
  });
}

function literalText(node: ts.Expression): string | null {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null;
}

function propertyName(node: ts.PropertyName | undefined): string | null {
  return node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : null;
}

function makeFinding(source: ts.SourceFile, file: string, node: ts.Node, reason: string, snippet: string): HelpReachabilityFinding {
  const point = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { file, line: point.line + 1, column: point.character + 1, classification: "capability-unreachable", reason: `Rule #341 class 4: ${reason}. Fix hint: reference only verbs and flags present in the CLI registry/schema grammar (#365).`, snippet: snippet.trim().replace(/\s+/g, " ") };
}

export function scanRecoveryText(sourceText: string, file: string, grammar: CliGrammar): HelpReachabilityFinding[] {
  const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  interface Scope { parent?: Scope; kind: "source" | "function" | "block"; declarations: Map<string, ts.VariableDeclaration>; }
  const scopeByNode = new WeakMap<ts.Node, Scope>();
  const sourceScope: Scope = { kind: "source", declarations: new Map() };
  const functionByScope = new Map<Scope, ts.SignatureDeclaration>();
  const buildScopes = (node: ts.Node, inherited: Scope): void => {
    const kind = ts.isFunctionLike(node) ? "function" : ts.isBlock(node) ? "block" : undefined;
    const scope: Scope = kind ? { parent: inherited, kind, declarations: new Map() } : inherited;
    if (kind === "function") functionByScope.set(scope, node as ts.SignatureDeclaration);
    scopeByNode.set(node, scope);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      let target = scope;
      if (!(node.parent.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) {
        while (target.parent && target.kind === "block") target = target.parent;
      }
      target.declarations.set(node.name.text, node);
    }
    ts.forEachChild(node, (child) => buildScopes(child, scope));
  };
  buildScopes(source, sourceScope);
  const resolveDeclaration = (scope: Scope | undefined, name: string): ts.VariableDeclaration | undefined => {
    for (let current = scope; current; current = current.parent) {
      const declaration = current.declarations.get(name);
      if (declaration) return declaration;
    }
    return undefined;
  };
  const resolveLocalDeclaration = (scope: Scope | undefined, name: string): ts.VariableDeclaration | undefined => {
    for (let current = scope; current && current.kind !== "source"; current = current.parent) {
      const declaration = current.declarations.get(name);
      if (declaration) return declaration;
    }
    return undefined;
  };
  const wrappers = findRefusalWrappers(source);
  const callBindings = (wrapper: RefusalWrapperDescriptor, call: ts.CallExpression): Map<string, ts.Expression> => {
    const bindings = new Map<string, ts.Expression>();
    wrapper.parameters.forEach((parameter, index) => {
      if (ts.isIdentifier(parameter.name)) {
        const actual = call.arguments[index] ?? parameter.initializer;
        if (actual) bindings.set(parameter.name.text, actual);
      }
    });
    return bindings;
  };
  const bindingNames = (name: ts.BindingName): string[] => ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) => ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
  type NearestBinding = { kind: "parameter"; parameter: ts.ParameterDeclaration } | { kind: "variable"; declaration: ts.VariableDeclaration };
  const nearestBinding = (node: ts.Node, name: string): NearestBinding | undefined => {
    for (let scope = scopeByNode.get(node); scope; scope = scope.parent) {
      const declaration = scope.declarations.get(name);
      if (declaration !== undefined) return { kind: "variable", declaration };
      if (scope.kind === "function") {
        const parameter = functionByScope.get(scope)?.parameters.find((candidate) => bindingNames(candidate.name).includes(name));
        if (parameter !== undefined) return { kind: "parameter", parameter };
      }
    }
    return undefined;
  };
  const hasParameterShadow = (node: ts.Node, name: string): boolean => {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isFunctionLike(current) && current.parameters.some((parameter) => bindingNames(parameter.name).includes(name))) return true;
    }
    return false;
  };
  const hasOuterBinding = (node: ts.Expression, name: string): boolean => {
    const scope = scopeByNode.get(node);
    return (resolveLocalDeclaration(scope, name) ?? resolveDeclaration(scope, name)) !== undefined;
  };
  const isMutableLocal = (node: ts.Expression): boolean => {
    if (!ts.isIdentifier(node)) return false;
    const scope = scopeByNode.get(node);
    const declaration = resolveLocalDeclaration(scope, node.text) ?? resolveDeclaration(scope, node.text);
    return declaration !== undefined && (declaration.parent.flags & ts.NodeFlags.Const) === 0;
  };
  const values = (
    node: ts.Expression | undefined,
    seenDeclarations = new Set<ts.VariableDeclaration>(),
    bindings = new Map<string, ts.Expression>(),
    seenBindings = new Set<string>(),
  ): string[] | undefined => {
    if (!node) return undefined;
    if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
    if (ts.isTemplateExpression(node)) {
      let texts = [node.head.text];
      for (const span of node.templateSpans) {
        let spanValues: readonly string[] | undefined;
        if (ts.isIdentifier(span.expression) && DECLARED_SAFE_INTERPOLATIONS[span.expression.text] === true) {
          spanValues = [`${span.expression.getText(source)}`];
        } else if (ts.isIdentifier(span.expression) && DECLARED_INTERPOLATION_VALUES[span.expression.text] !== undefined) {
          const binding = nearestBinding(span.expression, span.expression.text);
          if (binding?.kind !== "variable") return undefined;
          const declaration = binding.declaration;
          if (!declaration.initializer || (declaration.parent.flags & ts.NodeFlags.Const) === 0 || seenDeclarations.has(declaration)) return undefined;
          const initializer = declaration.initializer;
          const branches = ts.isConditionalExpression(initializer) ? [initializer.whenTrue, initializer.whenFalse] : [initializer];
          const nestedSeen = new Set(seenDeclarations).add(declaration);
          const expanded = branches.map((branch) => values(branch, nestedSeen, bindings, seenBindings));
          if (expanded.some((entry) => entry === undefined)) return undefined;
          spanValues = expanded.flatMap((entry) => entry!);
        } else {
          spanValues = values(span.expression, seenDeclarations, bindings, seenBindings);
        }
        if (spanValues === undefined) return undefined;
        texts = texts.flatMap((prefix) => spanValues.map((value) => `${prefix}${value}${span.literal.text}`));
        if (texts.length > ALTERNATIVE_LIMIT) return undefined;
      }
      return texts;
    }
    if (ts.isIdentifier(node)) {
      const binding = nearestBinding(node, node.text);
      if (binding?.kind === "parameter") {
        if (!bindings.has(node.text) || seenBindings.has(node.text)) return undefined;
        const actual = bindings.get(node.text)!;
        return values(actual, seenDeclarations, bindings, new Set(seenBindings).add(node.text));
      }
      if (binding?.kind === "variable") {
        const declaration = binding.declaration;
        if (declaration.initializer === undefined || (declaration.parent.flags & ts.NodeFlags.Const) === 0 || seenDeclarations.has(declaration)) return undefined;
        return values(declaration.initializer, new Set(seenDeclarations).add(declaration), bindings, seenBindings);
      }
    }
    return undefined;
  };
  const value = (
    node: ts.Expression | undefined,
    seenDeclarations = new Set<ts.VariableDeclaration>(),
    bindings = new Map<string, ts.Expression>(),
    seenBindings = new Set<string>(),
  ): string | undefined => node && ts.isTemplateExpression(node)
    ? node.head.text + node.templateSpans.map((span) => span.literal.text).join("")
    : values(node, seenDeclarations, bindings, seenBindings)?.[0];
  const resolveBound = (node: ts.Expression, bindings: Map<string, ts.Expression>, seen = new Set<string>()): ts.Expression => {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)) {
      return resolveBound(node.expression, bindings, seen);
    }
    if (ts.isIdentifier(node)) {
      const scope = scopeByNode.get(node);
      const local = resolveLocalDeclaration(scope, node.text);
      if (local?.initializer) return resolveBound(local.initializer, bindings, seen);
      if (bindings.has(node.text) && !seen.has(node.text)) {
        return resolveBound(bindings.get(node.text)!, bindings, new Set(seen).add(node.text));
      }
      const declaration = resolveDeclaration(scope, node.text);
      if (declaration?.initializer) return resolveBound(declaration.initializer, bindings, seen);
    }
    return node;
  };
  const concatenatedCommandText = (
    node: ts.Expression | undefined,
    bindings = new Map<string, ts.Expression>(),
  ): string | undefined => {
    if (!node) return undefined;
    const parts: ts.Expression[] = [];
    const flatten = (part: ts.Expression): void => {
      if (ts.isBinaryExpression(part) && part.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        flatten(part.left);
        flatten(part.right);
      } else {
        parts.push(part);
      }
    };
    flatten(node);
    if (parts.length < 2) return undefined;
    const text = parts.map((part) => value(part, new Set(), bindings) ?? "").join("");
    return /\bmstar\s+[a-z][a-z0-9.-]*/i.test(text) ? text : undefined;
  };
  const hasUnresolvedTemplate = (
    node: ts.Expression | undefined,
    scope?: Scope,
    seenDeclarations = new Set<ts.VariableDeclaration>(),
    bindings = new Map<string, ts.Expression>(),
    seenBindings = new Set<string>(),
  ): boolean => {
    if (!node) return false;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)) {
      return hasUnresolvedTemplate(node.expression, scope, seenDeclarations, bindings, seenBindings);
    }
    if (ts.isTemplateExpression(node)) return node.templateSpans.length > 0;
    if (ts.isConditionalExpression(node)) {
      return hasUnresolvedTemplate(node.whenTrue, scope, seenDeclarations, bindings, seenBindings)
        || hasUnresolvedTemplate(node.whenFalse, scope, seenDeclarations, bindings, seenBindings);
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = value(node.left, seenDeclarations, bindings, seenBindings);
        const right = value(node.right, seenDeclarations, bindings, seenBindings);
        if ((left !== undefined && right === undefined) || (right !== undefined && left === undefined)) return true;
      }
      return hasUnresolvedTemplate(node.left, scope, seenDeclarations, bindings, seenBindings)
        || hasUnresolvedTemplate(node.right, scope, seenDeclarations, bindings, seenBindings);
    }
    if (ts.isIdentifier(node)) {
      const currentScope = scope ?? scopeByNode.get(node);
      const local = resolveLocalDeclaration(currentScope, node.text);
      if (local?.initializer && !seenDeclarations.has(local)) {
        return hasUnresolvedTemplate(local.initializer, scopeByNode.get(local), new Set(seenDeclarations).add(local), bindings, seenBindings);
      }
      if (bindings.has(node.text) && !seenBindings.has(node.text)) {
        const actual = bindings.get(node.text)!;
        return hasUnresolvedTemplate(actual, scopeByNode.get(actual), seenDeclarations, bindings, new Set(seenBindings).add(node.text));
      }
      const declaration = resolveDeclaration(currentScope, node.text);
      if (declaration?.initializer && !seenDeclarations.has(declaration)) {
        return hasUnresolvedTemplate(declaration.initializer, scopeByNode.get(declaration), new Set(seenDeclarations).add(declaration), bindings, seenBindings);
      }
    }
    return false;
  };
  const findings: HelpReachabilityFinding[] = [];
  const unresolvedTemplateReason = "unresolved runtime substitution — advertised command is not statically provable";
  const reportFailure = (node: ts.Node, reason: string): void => {
    findings.push(makeFinding(source, file, node, reason, node.getText(source)));
  };
  const inspect = (node: ts.Node, text: string): void => {
    const failure = recoveryFailure(text, grammar);
    if (failure !== undefined) reportFailure(node, failure);
  };
  // see the bind-navigation plan Task 5: each `next[]` entry is one argv
  // array, so it is checked AS argv — never rejoined into prose, where an argument value
  // such as `for` would end the scan and hide a later illegal flag.
  // shortcut: only a literal array-of-arrays resolves; a helper-derived entry is skipped.
  // upgrade: check a helper-derived entry once the plan derives next[] through one helper.
  const nextArgvEntries = (node: ts.Expression, bindings: Map<string, ts.Expression>): string[][] | undefined => {
    const bound = resolveBound(node, bindings);
    if (!ts.isArrayLiteralExpression(bound)) return undefined;
    const entries: string[][] = [];
    for (const element of bound.elements) {
      if (!ts.isArrayLiteralExpression(element)) return undefined;
      const parts = element.elements.map((part) => value(part, new Set(), bindings));
      if (parts.some((part) => part === undefined)) return undefined;
      entries.push(parts as string[]);
    }
    return entries;
  };
  const inspectEnvelope = (node: ts.Node, input: ts.Expression | undefined, bindings = new Map<string, ts.Expression>(), deferredParameters: ReadonlySet<string> = new Set()): void => {
    if (!input) return;
    const referencesDeferred = (expression: ts.Expression, seen: ReadonlySet<ts.VariableDeclaration> = new Set()): boolean => {
      const node = ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression) || ts.isSatisfiesExpression(expression)
        ? expression.expression
        : expression;
      if (ts.isIdentifier(node)) {
        const binding = nearestBinding(node, node.text);
        if (binding?.kind === "parameter") return deferredParameters.has(node.text);
        if (binding?.kind === "variable") {
          const declaration = binding.declaration;
          if (declaration.initializer === undefined || (declaration.parent.flags & ts.NodeFlags.Const) === 0 || seen.has(declaration)) return false;
          return referencesDeferred(declaration.initializer, new Set(seen).add(declaration));
        }
        return false;
      }
      return ts.isTemplateExpression(node) && node.templateSpans.some((span) => referencesDeferred(span.expression, seen));
    };
    const alternatives = objectAlternatives(resolveBound(input, bindings));
    const failures = alternatives.flatMap(({ fields }) => {
      const failures: string[] = [];
      const recovery = fields.get("recovery");
      if (recovery) {
        const texts = values(recovery, new Set(), bindings);
        if (texts !== undefined) {
          for (const text of texts) {
            const failure = recoveryFailure(text, grammar);
            if (failure !== undefined && !failures.includes(failure)) failures.push(failure);
          }
        } else if (!referencesDeferred(recovery) && (hasUnresolvedTemplate(recovery, scopeByNode.get(recovery), new Set(), bindings)
          || ((ts.isIdentifier(recovery) && bindings.has(recovery.text))
            && (() => { const actual = bindings.get(recovery.text); return actual !== undefined && ts.isIdentifier(actual) && isMutableLocal(actual); })())
          || (ts.isIdentifier(recovery) && !bindings.has(recovery.text)
            && ((hasParameterShadow(recovery, recovery.text) && hasOuterBinding(recovery, recovery.text)) || isMutableLocal(recovery))))) {
          failures.push(unresolvedTemplateReason);
        }
      }
      const next = fields.get("next");
      if (next) {
        for (const argv of nextArgvEntries(next, bindings) ?? []) {
          const failure = argvFailure(argv, grammar);
          if (failure !== undefined) failures.push(`next command ${failure}`);
        }
      }
      return failures;
    });
    if (failures.length > 0) reportFailure(node, failures[0]!);
  };
  const inspectCoordinationError = (node: ts.Node, message: ts.Expression | undefined, bindings = new Map<string, ts.Expression>()): void => {
    const bound = message && resolveBound(message, bindings);
    const unresolvedTemplate = !!bound && hasUnresolvedTemplate(bound, scopeByNode.get(bound), new Set(), bindings);
    const text = value(bound, new Set(), bindings)
      ?? concatenatedCommandText(bound, bindings);
    if (unresolvedTemplate && text && /\bmstar\s+[a-z][a-z0-9.-]*/i.test(text)) {
      reportFailure(node, unresolvedTemplateReason);
      return;
    }
    if (text && !/\bmstar\s+[a-z][a-z0-9.-]*/i.test(text)) inspect(node, text);
  };
  const wrapperCallCounts = new Map<string, number>();
  const countWrapperCalls = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(source).split(".").at(-1);
      if (name !== undefined) wrapperCallCounts.set(name, (wrapperCallCounts.get(name) ?? 0) + 1);
    }
    ts.forEachChild(node, countWrapperCalls);
  };
  countWrapperCalls(source);
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && node.expression.getText(source).split(".").at(-1) === "CoordinationError") {
      inspectCoordinationError(node, node.arguments?.[1]);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(source).split(".").at(-1);
      const wrapper = callee ? wrappers.get(callee) : undefined;
      if (wrapper) {
        const bindings = callBindings(wrapper, node);
        if (ts.isCallExpression(wrapper.inner)) inspectEnvelope(node, wrapper.inner.arguments[0], bindings);
        else inspectCoordinationError(node, wrapper.inner.arguments?.[1], bindings);
      } else if (callee === "recoveryRefusal") {
        const recovery = node.arguments[1];
        const texts = values(recovery);
        if (texts !== undefined) {
          for (const text of texts) inspect(node, text);
        } else if (hasUnresolvedTemplate(recovery)) {
          reportFailure(node, unresolvedTemplateReason);
        }
      } else if (callee === "refusalEnvelope") {
        const hostEntry = [...wrappers.entries()].find(([, wrapper]) => wrapper.inner === node);
        const exported = hostEntry === undefined ? false : (() => {
          for (let current: ts.Node | undefined = hostEntry[1].inner.parent; current; current = current.parent) {
            if (ts.isFunctionDeclaration(current)) return current.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
            if (ts.isVariableDeclaration(current)) {
              const statement = current.parent?.parent;
              return ts.isVariableStatement(statement) && (statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false);
            }
          }
          return false;
        })();
        const checkedAtCallSites = hostEntry !== undefined && (wrapperCallCounts.get(hostEntry[0]) ?? 0) > 0;
        const deferred = exported && hostEntry !== undefined
          ? new Set(hostEntry[1].parameters.flatMap((parameter) => ts.isIdentifier(parameter.name) ? [parameter.name.text] : []))
          : new Set<string>();
        if (!checkedAtCallSites) inspectEnvelope(node, node.arguments[0], new Map(), deferred);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

export function scanDeclaredCapabilities(sourceText: string, file: string, grammar: CliGrammar): HelpReachabilityFinding[] {
  const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const findings: HelpReachabilityFinding[] = [];
  const commandPath = (cli: ts.ObjectLiteralExpression): string | null => {
    const path = cli.properties.find((item) => ts.isPropertyAssignment(item) && propertyName(item.name) === "path");
    if (!path || !ts.isPropertyAssignment(path) || !ts.isArrayLiteralExpression(path.initializer)) return null;
    const parts = path.initializer.elements.map((part) => literalText(part as ts.Expression));
    return parts.every((part): part is string => part !== null) ? parts.join(" ") : null;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && propertyName(node.name) === "cli" && ts.isObjectLiteralExpression(node.initializer)) {
      const cli = node.initializer;
      const verb = commandPath(cli);
      if (verb && !grammar.verbs.has(verb)) findings.push(makeFinding(source, file, cli, `declared command verb “${verb}” is absent from the help grammar`, cli.getText(source)));
      const options = cli.properties.find((item) => ts.isPropertyAssignment(item) && propertyName(item.name) === "options");
      if (verb && options && ts.isPropertyAssignment(options) && ts.isArrayLiteralExpression(options.initializer)) {
        for (const option of options.initializer.elements) {
          if (!ts.isObjectLiteralExpression(option)) continue;
          const flagsProperty = option.properties.find((item) => ts.isPropertyAssignment(item) && propertyName(item.name) === "flags");
          if (!flagsProperty || !ts.isPropertyAssignment(flagsProperty)) continue;
          const flagsText = literalText(flagsProperty.initializer as ts.Expression);
          if (flagsText === null) continue;
          for (const flag of flagsText.match(/--?[A-Za-z][A-Za-z0-9-]*/g) ?? []) if (!(grammar.flagsByVerb.get(verb)?.has(flag) ?? false)) findings.push(makeFinding(source, file, flagsProperty.initializer, `declared flag “${flag}” for “${verb}” is absent from the help grammar`, flagsText));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

function walkFiles(path: string): string[] {
  return readdirSync(path).flatMap((name) => { const child = resolve(path, name); return statSync(child).isDirectory() ? walkFiles(child) : child.endsWith(".ts") && !child.endsWith(".test.ts") ? [child] : []; });
}

export function run(
  argv: string[] = process.argv.slice(2),
  options: { root?: string; dirs?: readonly string[]; definitions?: readonly OptionHelpCommandShape[] } = {},
): number {
  const root = options.root ?? resolve(import.meta.dir, "..");
  const dirs = options.dirs ?? ["packages/engine/src", "packages/commands/src"];
  const args = argv;
  if (args.some((arg) => arg !== "--json")) { console.error("Usage: bun scripts/lint-help-reachability.ts [--json]"); return 2; }
  try {
    const grammar = extractCliGrammar();
    const findings: HelpReachabilityFinding[] = [];
    for (const dir of dirs) for (const path of walkFiles(resolve(root, dir))) {
      const rel = relative(root, path).split("\\").join("/");
      const source = readFileSync(path, "utf8");
      const scanned = [...scanRecoveryText(source, rel, grammar), ...scanDeclaredCapabilities(source, rel, grammar)];
      findings.push(...applyManualMarkers(ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS), source, scanned));
    }
    if (options.definitions !== undefined) findings.push(...scanCoreOptionHelp(options.definitions));
    else if (options.dirs === undefined) findings.push(...scanCoreOptionHelp(getCommandDefinitions()));
    let allowlist: AllowlistEntry[];
    try { allowlist = parseAllowlist(readFileSync(resolve(root, "scripts/lint-help-reachability.allowlist.json"), "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") allowlist = []; else throw error; }
    const applied = applyAllowlist(findings, allowlist, root);
    const manualRecoveries = applied.findings.filter((row) => row.classification === "manual-recovery");
    const violations = applied.findings.filter((row) => row.classification !== "manual-recovery" && row.classification !== "allowlisted");
    if (args.includes("--json")) console.log(JSON.stringify({ findings: violations, manualRecoveries, staleAllowlist: applied.stale, allowlist: applied.used }, null, 2));
    else {
      for (const row of violations) console.log(`${row.file}:${row.line}:${row.column} ${row.classification} ${row.reason}\n  ${row.snippet}`);
      for (const row of manualRecoveries) console.log(`manual recovery (authorized): ${row.file}:${row.line} — ${row.reason}`);
      if (applied.used.length) console.log(`Allowlist (${applied.used.length}):\n${JSON.stringify(applied.used, null, 2)}`);
      if (applied.stale.length) console.error(`Stale allowlist entries (refresh required):\n${formatStaleAllowlist(applied.stale)}`);
      console.log(`Help-reachability: ${countViolations(violations)} violations; ${manualRecoveries.length} manual recoveries; ${applied.used.length} allowlisted`);
    }
    return exitCodeFor(violations, applied.stale);
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); return 2; }
}

if (import.meta.main) process.exit(run());
