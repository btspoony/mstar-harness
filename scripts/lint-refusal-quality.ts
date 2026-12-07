#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import ts from "typescript5";
import { getCommandDefinitions } from "../packages/commands/src/definitions";
import { inputFields } from "../packages/cli/src/schema-branches";
import { getCommandSchemas } from "../packages/commands/src/families/schema";

export type RefusalClassification = "missing-cause-code" | "missing-recovery" | "unreachable-recovery" | "capability-unreachable" | "allowlisted" | "manual-recovery" | "invalid-manual-marker";
export interface RefusalFinding { file: string; line: number; column: number; classification: RefusalClassification; reason: string; snippet: string; }
export interface AllowlistEntry { signature: string; justification: string; trackingIssue: string; expectedCount?: number; }
export interface CliGrammar {
  verbs: Set<string>;
  flagsByVerb: Map<string, Set<string>>;
  positionalsByVerb?: Map<string, readonly { key: string; required: boolean; variadic: boolean; choices?: readonly string[] }[]>;
  optionsByVerb?: Map<string, readonly { flags: readonly string[]; required: boolean; takesValue: boolean }[]>;
  booleanFlagsByVerb?: Map<string, ReadonlySet<string>>;
}


export function normalizeSnippet(snippet: string): string { return snippet.trim().replace(/\s+/g, " "); }
export function signatureFor(classification: string, file: string, snippet: string): string {
  return `${classification}:${file}:${createHash("sha256").update(normalizeSnippet(snippet)).digest("hex").slice(0, 12)}`;
}
export function extractCliGrammar(): CliGrammar {
  const definitions = getCommandDefinitions();
  const schemas = getCommandSchemas(definitions);
  const verbs = new Set<string>();
  const flagsByVerb = new Map<string, Set<string>>();
  const positionalsByVerb = new Map<string, readonly { key: string; required: boolean; variadic: boolean; choices?: readonly string[] }[]>();
  const optionsByVerb = new Map<string, readonly { flags: readonly string[]; required: boolean; takesValue: boolean }[]>();
  const booleanFlagsByVerb = new Map<string, Set<string>>();
  // A boolean option's value token is stripped by the CLI, so the accepted spelling comes
  // from the input schema rather than the declared flags string — see
  // packages/cli/src/command-adapter.ts (`cliOptionFlags`).
  const hasBooleanType = (schema: Readonly<Record<string, unknown>>): boolean => {
    if (schema.type === "boolean") return true;
    const alternatives = schema.anyOf ?? schema.oneOf;
    return Array.isArray(alternatives) && alternatives.some((part) => part !== null && typeof part === "object" && hasBooleanType(part as Readonly<Record<string, unknown>>));
  };
  const recordBooleanFlags = (verb: string, options: readonly { key: string; flags: string }[], input: unknown): void => {
    const fields = inputFields(input);
    const flags = booleanFlagsByVerb.get(verb) ?? new Set<string>();
    for (const option of options) {
      const field = fields.get(option.key);
      if (!field || !hasBooleanType(field)) continue;
      for (const flag of option.flags.match(/--?[A-Za-z][A-Za-z0-9-]*/g) ?? []) flags.add(flag);
    }
    booleanFlagsByVerb.set(verb, flags);
  };
  const optionsFor = (verb: string, options: readonly { key: string; flags: string; required: boolean }[]) => {
    const booleans = booleanFlagsByVerb.get(verb) ?? new Set<string>();
    return options.map((option) => {
      const names = option.flags.match(/--?[A-Za-z][A-Za-z0-9-]*/g) ?? [];
      return {
        flags: names,
        required: option.required,
        takesValue: /(?:<[^>]+>|\[[^\]]+\])/.test(option.flags) && !names.some((flag) => booleans.has(flag)),
      };
    });
  };
  for (const definition of definitions) {
    const verb = definition.cli.path.join(" ");
    verbs.add(verb);
    recordBooleanFlags(verb, definition.cli.options, definition.input.toJSONSchema());
    const flags = flagsByVerb.get(verb) ?? new Set<string>();
    for (const option of definition.cli.options) for (const flag of option.flags.split(/[ ,|]+/).filter((token) => /^--?/.test(token))) flags.add(flag);
    flagsByVerb.set(verb, flags);
    positionalsByVerb.set(verb, definition.cli.arguments.map(({ key, required, variadic, choices }) => ({ key, required, variadic, ...(choices ? { choices } : {}) })));
    optionsByVerb.set(verb, optionsFor(verb, definition.cli.options));
  }
  for (const schema of schemas) {
    const verb = schema.cli.path.join(" ");
    verbs.add(verb);
    recordBooleanFlags(verb, schema.cli.options, schema.input);
    const flags = flagsByVerb.get(verb) ?? new Set<string>();
    for (const option of schema.cli.options) for (const flag of option.flags.split(/[ ,|]+/).filter((token) => /^--?/.test(token))) flags.add(flag);
    flagsByVerb.set(verb, flags);
    positionalsByVerb.set(verb, schema.cli.arguments.map(({ key, required, variadic, choices }) => ({ key, required, variadic, ...(choices ? { choices } : {}) })));
    optionsByVerb.set(verb, optionsFor(verb, schema.cli.options));
  }
  for (const [verb, flags] of flagsByVerb) {
    flags.add("--help");
    optionsByVerb.set(verb, [...(optionsByVerb.get(verb) ?? []), { flags: ["--help"], required: false, takesValue: false }]);
  }
  return { verbs, flagsByVerb, positionalsByVerb, optionsByVerb, booleanFlagsByVerb };
}

export interface ObjectAlternative {
  fields: Map<string, ts.Expression>;
  conditions: Map<string, boolean>;
  unprovenFields: Map<string, ts.Expression>;
  independentPredicates: Set<string>;
}
export function objectAlternatives(expression: ts.Expression): ObjectAlternative[] {
  const mergeConditions = (left: Map<string, boolean>, right: Map<string, boolean>): Map<string, boolean> | undefined => {
    const merged = new Map(left);
    for (const [key, value] of right) {
      if (merged.has(key) && merged.get(key) !== value) return undefined;
      merged.set(key, value);
    }
    return merged;
  };
  const mergeUnprovenFields = (left: Map<string, ts.Expression>, right: Map<string, ts.Expression>): Map<string, ts.Expression> =>
    new Map([...left, ...right]);
  const mergePredicates = (left: Set<string>, right: Set<string>): Set<string> => new Set([...left, ...right]);
  const writes = new Map<string, { position: number; source: string }[]>();
  const recordWrite = (name: string, node: ts.Node): void => {
    const previous = writes.get(name) ?? [];
    previous.push({ position: node.getStart(), source: node.getText() });
    writes.set(name, previous);
  };
  const collectWrites = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      && ts.isIdentifier(node.left)) recordWrite(node.left.text, node);
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
      && ts.isIdentifier(node.operand)) recordWrite(node.operand.text, node);
    ts.forEachChild(node, collectWrites);
  };
  collectWrites(expression);
  const conditionInfo = (condition: ts.Expression): { key: string; note?: string } => {
    let predicate = condition;
    while (ts.isParenthesizedExpression(predicate) || ts.isAsExpression(predicate) || ts.isTypeAssertionExpression(predicate) || ts.isSatisfiesExpression(predicate)) {
      predicate = predicate.expression;
    }
    if (ts.isIdentifier(predicate)) {
      const interveningWrites = (writes.get(predicate.text) ?? []).filter(({ position }) => position < condition.getStart());
      return {
        key: `identifier:${predicate.text}:${interveningWrites.length}`,
        ...(interveningWrites.length > 0
          ? { note: `identifier \`${predicate.text}\` was reassigned by ${interveningWrites.map(({ source }) => `\`${source}\``).join(", ")}` }
          : {}),
      };
    }
    if (predicate.kind === ts.SyntaxKind.TrueKeyword || predicate.kind === ts.SyntaxKind.FalseKeyword
      || predicate.kind === ts.SyntaxKind.NullKeyword || ts.isNumericLiteral(predicate)
      || ts.isStringLiteralLike(predicate) || ts.isNoSubstitutionTemplateLiteral(predicate)) {
      return { key: `literal:${predicate.kind}:${predicate.getText()}` };
    }
    return {
      key: `impure:${predicate.getStart()}`,
      note: `impure predicate \`${predicate.getText()}\` is evaluated independently at each occurrence`,
    };
  };
  const unknownObject = (
    source: ts.Expression,
    conditions: Map<string, boolean>,
    independentPredicates: Set<string>,
  ): ObjectAlternative => ({
    fields: new Map(),
    conditions,
    unprovenFields: new Map(["code", "recovery", "status"].map((field) => [field, source])),
    independentPredicates,
  });
  const values = (
    expression: ts.Expression,
    conditions = new Map<string, boolean>(),
    independentPredicates = new Set<string>(),
  ): { expression: ts.Expression; conditions: Map<string, boolean>; independentPredicates: Set<string> }[] => {
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression) || ts.isSatisfiesExpression(expression)) {
      return values(expression.expression, conditions, independentPredicates);
    }
    if (ts.isConditionalExpression(expression)) {
      const { key, note } = conditionInfo(expression.condition);
      const predicates = note ? new Set([...independentPredicates, note]) : independentPredicates;
      const yes = mergeConditions(conditions, new Map([[key, true]]));
      const no = mergeConditions(conditions, new Map([[key, false]]));
      return [
        ...(yes ? values(expression.whenTrue, yes, predicates) : []),
        ...(no ? values(expression.whenFalse, no, predicates) : []),
      ];
    }
    return [{ expression, conditions, independentPredicates }];
  };
  const fromObject = (object: ts.ObjectLiteralExpression): ObjectAlternative[] => {
    const spreadAlternatives = (spread: ts.Expression): ObjectAlternative[] =>
      values(spread).flatMap(({ expression: branch, conditions, independentPredicates }) => {
        if (!ts.isObjectLiteralExpression(branch)) return [unknownObject(branch, conditions, independentPredicates)];
        return fromObject(branch).flatMap((alternative) => {
          const merged = mergeConditions(conditions, alternative.conditions);
          return merged ? [{
            ...alternative,
            conditions: merged,
            independentPredicates: mergePredicates(independentPredicates, alternative.independentPredicates),
          }] : [];
        });
      });
    let alternatives: ObjectAlternative[] = [{
      fields: new Map(), conditions: new Map(), unprovenFields: new Map(), independentPredicates: new Set(),
    }];
    for (const property of object.properties) {
      if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) {
        const name = property.name.text;
        alternatives = alternatives.flatMap((base) => values(property.initializer).flatMap(({ expression: value, conditions, independentPredicates }) => {
          const merged = mergeConditions(base.conditions, conditions);
          if (!merged) return [];
          const unprovenFields = new Map(base.unprovenFields);
          unprovenFields.delete(name);
          return [{
            fields: new Map([...base.fields, [name, value]]),
            conditions: merged,
            unprovenFields,
            independentPredicates: mergePredicates(base.independentPredicates, independentPredicates),
          }];
        }));
      } else if (ts.isShorthandPropertyAssignment(property)) {
        for (const alternative of alternatives) {
          alternative.fields.set(property.name.text, property.name);
          alternative.unprovenFields.delete(property.name.text);
        }
      } else if (ts.isSpreadAssignment(property)) {
        const choices = spreadAlternatives(property.expression);
        alternatives = alternatives.flatMap((base) => choices.flatMap((choice) => {
          const merged = mergeConditions(base.conditions, choice.conditions);
          return merged ? [{
            fields: new Map([...base.fields, ...choice.fields]),
            conditions: merged,
            unprovenFields: mergeUnprovenFields(base.unprovenFields, choice.unprovenFields),
            independentPredicates: mergePredicates(base.independentPredicates, choice.independentPredicates),
          }] : [];
        }));
      }
    }
    return alternatives;
  };
  return values(expression).flatMap(({ expression: branch, conditions, independentPredicates }) => {
    if (!ts.isObjectLiteralExpression(branch)) return [unknownObject(branch, conditions, independentPredicates)];
    return fromObject(branch).flatMap((alternative) => {
      const merged = mergeConditions(conditions, alternative.conditions);
      return merged ? [{
        ...alternative,
        conditions: merged,
        independentPredicates: mergePredicates(independentPredicates, alternative.independentPredicates),
      }] : [];
    });
  });
}
function walkFiles(path: string): string[] {
  return readdirSync(path).flatMap((name) => { const child = resolve(path, name); return statSync(child).isDirectory() ? walkFiles(child) : child.endsWith(".ts") && !child.endsWith(".test.ts") ? [child] : []; });
}
// A `break`/`continue` that can leave the clause without a value before a later return
// makes the clause possibly value-less. One nested in a loop or switch inside the clause
// targets that construct instead, so it is not a clause exit; a labeled jump can target
// outside and stays fail-closed.
// see scripts/lint-refusal-quality.test.ts ("accounts for switch fallthrough and try/finally")
function containsBreakOrContinue(node: ts.Node): boolean {
  let found = false;
  const walk = (current: ts.Node, loops: number, switches: number): void => {
    if (found || (current !== node && ts.isFunctionLike(current))) return;
    if (ts.isBreakStatement(current)) {
      if (current.label !== undefined || (loops === 0 && switches === 0)) found = true;
      return;
    }
    if (ts.isContinueStatement(current)) {
      if (current.label !== undefined || loops === 0) found = true;
      return;
    }
    const nextLoops = loops + (ts.isIterationStatement(current, false) ? 1 : 0);
    const nextSwitches = switches + (ts.isSwitchStatement(current) ? 1 : 0);
    ts.forEachChild(current, (child) => walk(child, nextLoops, nextSwitches));
  };
  walk(node, 0, 0);
  return found;
}
function clauseReturnsValue(clause: ts.CaseOrDefaultClause, successorReturnsValue: boolean): boolean {
  if (clause.statements.some(containsBreakOrContinue)) return false;
  const last = clause.statements[clause.statements.length - 1];
  if (last !== undefined && ts.isReturnStatement(last)) return last.expression !== undefined;
  if (last !== undefined && ts.isThrowStatement(last)) return true;
  if (clause.statements.some(statementReturnsValue)) return true;
  return successorReturnsValue;
}
// A block reaches a value-less return when any of its paths can execute `return;`; a
// `return expression` is a value and does not override. Nested functions are their own.
// see scripts/lint-refusal-quality.test.ts ("fails closed on a bare return in finally")
function reachesValueLessReturn(block: ts.Block): boolean {
  let found = false;
  const walk = (node: ts.Node): void => {
    if (found || (node !== block && ts.isFunctionLike(node))) return;
    if (ts.isReturnStatement(node)) { if (node.expression === undefined) found = true; return; }
    ts.forEachChild(node, walk);
  };
  walk(block);
  return found;
}

function statementReturnsValue(statement: ts.Statement | undefined): boolean {
  if (statement === undefined) return false;
  if (ts.isReturnStatement(statement)) return statement.expression !== undefined;
  if (ts.isThrowStatement(statement)) return true;
  if (ts.isBlock(statement)) return statement.statements.some(statementReturnsValue);
  if (ts.isIfStatement(statement)) {
    return statement.elseStatement !== undefined
      && statementReturnsValue(statement.thenStatement) && statementReturnsValue(statement.elseStatement);
  }
  if (ts.isSwitchStatement(statement)) {
    const clauses = statement.caseBlock.clauses;
    if (!clauses.some((clause) => ts.isDefaultClause(clause))) return false;
    let successorReturnsValue = false;
    let allReturnValue = true;
    for (let index = clauses.length - 1; index >= 0; index -= 1) {
      successorReturnsValue = clauseReturnsValue(clauses[index]!, successorReturnsValue);
      if (!successorReturnsValue) allReturnValue = false;
    }
    return allReturnValue;
  }
  if (ts.isTryStatement(statement)) {
    // see scripts/lint-refusal-quality.ts (clauseReturnsValue): a `try/finally` without a
    // catch preserves the try arm's outcome unless the finally returns or throws.
    const bodyReturnsValue = statementReturnsValue(statement.tryBlock)
      && (statement.catchClause === undefined || statementReturnsValue(statement.catchClause.block));
    const finallyBlock = statement.finallyBlock;
    if (finallyBlock === undefined) return bodyReturnsValue;
    // A finally that unconditionally reaches a bare `return;` overrides the try arm with
    // `undefined`, so the value must not be proven. A conditional bare return stays
    // conservative: one branch is value-less.
    // see scripts/lint-refusal-quality.test.ts ("fails closed on a bare return in finally")
    if (reachesValueLessReturn(finallyBlock)) return false;
    return finallyBlock.statements.some(statementReturnsValue) || bodyReturnsValue;
  }
  return false;
}

/**
 * Every return arm a callable body can yield. A bare `return;` and a body that can
 * fall out are preserved as `undefined` arms the callers fail closed on.
 */
export function collectReturnArms(body: ts.ConciseBody): (ts.Expression | undefined)[] {
  if (!ts.isBlock(body)) return [body];
  const returns: (ts.Expression | undefined)[] = [];
  const walk = (node: ts.Node): void => {
    if (node !== body && ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node)) { returns.push(node.expression); return; }
    ts.forEachChild(node, walk);
  };
  walk(body);
  if (!body.statements.some(statementReturnsValue)) returns.push(undefined);
  return returns;
}

/**
 * A recovery-command helper is a top-level `function` declared to return `string`.
 * Every return arm is kept, because one arm can advertise a command the others do
 * not: the gate validates each arm, never only the first.
 */
export function stringHelperReturns(sf: ts.SourceFile): Map<ts.FunctionDeclaration, (ts.Expression | undefined)[]> {
  const helperReturns = new Map<ts.FunctionDeclaration, (ts.Expression | undefined)[]>();
  for (const statement of sf.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.name || !statement.body) continue;
    if (statement.type?.getText(sf) !== "string") continue;
    helperReturns.set(statement, collectReturnArms(statement.body));
  }
  return helperReturns;
}
/**
 * see scripts/lint-refusal-quality.test.ts ("counts a required variadic positional as a required argument"):
 * parse one command's tokens against the grammar. `literal` marks an argv array that
 * was never prose: its tokens keep their exact spelling and its values are never read
 * as connectors, so no token can end the scan early and hide a later flag.
 */
function commandFailure(tokens: readonly string[], literal: boolean, grammar: CliGrammar): string | undefined {
  const isOption = (token: string): boolean => /^--?[A-Za-z][A-Za-z0-9-]*(?:=[^\s,;.)!?]*)?$/.test(token.replace(/[,.)]+$/, ""));
  const isBoundary = (token: string): boolean => !literal && /^(?:to|for|with|and|or|then|instead|otherwise|after|before|via)$/i.test(token);
  const normalize = (token: string): string => literal ? token : token.replace(/[,.)]+$/, "");
  const pathTokens: string[] = [];
  for (const token of tokens) {
    // see scripts/lint-refusal-quality.test.ts ("`--` terminates the argv: it is not an operand and its tokens are never parent options"): a terminator before
    // the command path leaves the root command, so the remaining tokens are operands.
    if (token === "--" || isOption(token) || isBoundary(token)) break;
    pathTokens.push(normalize(token));
  }
  let verb: string | undefined;
  let verbLength = 0;
  for (let end = pathTokens.length; end > 0; end -= 1) {
    const candidate = pathTokens.slice(0, end).join(" ");
    if (!grammar.verbs.has(candidate)) continue;
    verb = candidate;
    verbLength = end;
    break;
  }
  if (!verb) return "recovery command path is absent from the help grammar";
  const positionals = grammar.positionalsByVerb?.get(verb) ?? [];
  // see packages/commands/src/families/session.ts (`session run` declares a required
  // variadic argv): every required positional counts, so omitting it is not executable.
  const requiredPositionals = positionals.filter(({ required }) => required).length;
  const maxArgs = positionals.at(-1)?.variadic ? Number.POSITIVE_INFINITY : positionals.length;
  const options = grammar.optionsByVerb?.get(verb) ?? [];
  const flags = grammar.flagsByVerb.get(verb) ?? new Set<string>();
  const supplied = new Set<string>();
  const args: string[] = [];
  // see scripts/lint-refusal-quality.test.ts "`--` terminates the argv: it is not an operand and its tokens are never parent options": a lone `--` is the
  // argv terminator, not an operand, and every token after it is an operand value, so it can
  // neither satisfy a positional nor be read as a parent-command option.
  let terminated = false;
  for (let index = verbLength; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (terminated) {
      args.push(normalize(token));
      continue;
    }
    if (token === "--") {
      terminated = true;
      continue;
    }
    if (isBoundary(token)) {
      if (/^(?:and|or|then)$/i.test(token)) continue;
      break;
    }
    if (!isOption(token)) {
      args.push(normalize(token));
      continue;
    }
    const equalsIndex = token.indexOf("=");
    const flag = (equalsIndex < 0 ? token : token.slice(0, equalsIndex)).replace(/[,.)]+$/, "");
    if (!flags.has(flag)) return `recovery command references unsupported option ${flag}`;
    supplied.add(flag);
    const option = options.find(({ flags: aliases }) => aliases.includes(flag));
    const attachedValue = equalsIndex >= 0 && token.slice(equalsIndex + 1).length > 0;
    // Commander strips a boolean option's value token, so `--flag true`, `--flag=true` and
    // `--flag=` all refuse as excess input; the accepted spelling names the flag alone — see
    // packages/cli/src/command-adapter.ts (`cliOptionFlags`).
    if (!option?.takesValue && (equalsIndex >= 0 || /^(?:true|false)$/i.test(tokens[index + 1] ?? ""))) return `recovery command supplies a value for boolean flag ${flag}`;
    if (option?.takesValue && !attachedValue) {
      const next = equalsIndex >= 0 ? "" : tokens[index + 1];
      // see scripts/lint-refusal-quality.test.ts ("`--` is never an option value: the option is left without one"): the terminator
      // is never consumed as a value, so the option is left without one.
      if (!next || next === "--" || isOption(next)) return `${option.required ? "missing required option" : "option"} value for ${flag}`;
      if (equalsIndex < 0) index += 1;
    }
  }
  if (args.length < requiredPositionals) return `recovery command is missing a required positional argument for ${verb}`;
  if (args.length > maxArgs) return `recovery command has too many positional arguments for ${verb}`;
  for (const [index, argument] of positionals.entries()) {
    if (argument.choices && args[index] !== undefined && !argument.choices.includes(args[index]!)) {
      return `positional value is not in declared choices for ${argument.key} in ${verb}`;
    }
  }
  for (const option of options.filter(({ required }) => required)) {
    if (!option.flags.some((flag) => supplied.has(flag))) return `recovery command is missing required option ${option.flags.join("/")}`;
  }
  return undefined;
}
/** The argv form: a literal navigation array, checked token for token. */
export function argvFailure(argv: readonly string[], grammar: CliGrammar): string | undefined {
  // see scripts/lint-help-reachability.test.ts ("next argv"): a navigation array names its own command.
  return commandFailure(argv[0] === "mstar" ? argv.slice(1) : argv, true, grammar);
}
export function recoveryFailure(recovery: string, grammar: CliGrammar): string | undefined {
  // see scripts/lint-refusal-quality.test.ts "does not end a candidate at the dot
  // inside a path value": prose breaks only at a real boundary — a period before
  // whitespace or end, an opening parenthesis, or a connector that is a whole token.
  const PROSE_CONNECTORS = /(?<=\s)(?:to|for|with|and|or|then|instead|otherwise|after|before|via|in|as|at|from|on|into|through)\b(?!\s+(?:(?:and|then)\s+)*--?[A-Za-z])/i;
  const stopClause = (text: string): string => {
    const boundary = text.search(/[;,!?\uFF0C]|\.(?=\s|$)|(?<=\s)\(/);
    const connector = text.search(PROSE_CONNECTORS);
    const end = boundary < 0 ? connector : connector < 0 ? boundary : Math.min(boundary, connector);
    return end < 0 ? text : text.slice(0, end);
  };
  const candidates: string[] = [];
  const references = [...recovery.matchAll(/\bmstar\s+([A-Za-z][A-Za-z0-9.-]*)/gi)];
  for (const [index, match] of references.entries()) {
    const start = (match.index ?? 0) + match[0].length;
    const next = references[index + 1];
    candidates.push(`${match[1]} ${recovery.slice(start, next?.index ?? recovery.length)}`);
  }
  const firstWords = new Set([...grammar.verbs].map((verb) => verb.split(" ")[0]!));
  // see scripts/lint-refusal-quality.test.ts ("does not read a command's own trailing action-word verb as a second command's lead-in"): a verb whose path ends in an
  // action word ("mstar session recover --flags") is the referenced command itself, not prose
  // introducing a second command, so only an action word directly continuing a referenced
  // command's path tokens is skipped.
  for (const action of recovery.matchAll(/\b(?:run|use|supply|provide|resume|restore|recover|retry|invoke)\s+/gi)) {
    const actionStart = action.index ?? 0;
    const continuesCommandPath = references.some((match) => {
      const captureEnd = (match.index ?? 0) + match[0].length;
      return captureEnd <= actionStart && recovery.slice(captureEnd, actionStart).trim() === "";
    });
    if (continuesCommandPath) continue;
    const start = (action.index ?? 0) + action[0].length;
    let phrase = recovery.slice(start);
    const explicit = /^mstar\s+/i.test(phrase);
    phrase = phrase.replace(/^mstar\s+/i, "");
    const first = phrase.match(/^[A-Za-z][A-Za-z0-9.-]*/)?.[0]?.toLowerCase();
    const hasFlag = /(?:^|\s)--?[A-Za-z]/.test(phrase);
    if (explicit || firstWords.has(first ?? "") || action[0].trim().toLowerCase() === "run" || hasFlag) candidates.push(phrase);
  }
  if (candidates.length === 0) return "recovery text names no CLI operation (manual-escape recovery)";
  for (const candidate of candidates) {
    const failure = commandFailure(stopClause(candidate.trim().replace(/`/g, "").replace(/^mstar\s+/i, "")).trim().split(/\s+/).filter(Boolean), false, grammar);
    if (failure !== undefined) return failure;
  }
  return undefined;
}
export function recoveryIsReachable(recovery: string, grammar: CliGrammar): boolean {
  return recoveryFailure(recovery, grammar) === undefined;
}
// see scripts/lint-refusal-quality.test.ts "recovery executability at the repository
// gate": this gate owns exactly the argv classes. A path absent from the grammar or
// a manual-escape recovery is the help gate's class 4, so one owner per failure is kept.
// A flag left without its value (`--workflow --`, `--workflow=`) is as unexecutable as a
// missing positional, so both required-option spellings belong to the argv classes.
const ARGV_CLASS = /^(?:recovery command references unsupported option|recovery command supplies a value for boolean flag|recovery command is missing a required positional argument|(?:missing required )?option value for)\b/;
function argvViolation(failure: string | undefined): string | undefined {
  return failure !== undefined && ARGV_CLASS.test(failure) ? failure : undefined;
}
export interface RefusalWrapperDescriptor {
  parameters: readonly ts.ParameterDeclaration[];
  inner: ts.CallExpression | ts.NewExpression;
}

export function findRefusalWrappers(source: ts.SourceFile): Map<string, RefusalWrapperDescriptor> {
  const wrappers = new Map<string, RefusalWrapperDescriptor>();
  const register = (name: string, parameters: readonly ts.ParameterDeclaration[], body: ts.ConciseBody): void => {
    const returned: ts.Expression[] = [];
    if (ts.isBlock(body)) {
      const collectReturns = (node: ts.Node): void => {
        if (node !== body && ts.isFunctionLike(node)) return;
        if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression);
        else ts.forEachChild(node, collectReturns);
      };
      collectReturns(body);
    } else returned.push(body);
    if (returned.length !== 1) return;
    const expression = returned[0]!;
    const inner = ts.isCallExpression(expression) && expression.expression.getText(source).split(".").at(-1) === "refusalEnvelope"
      ? expression
      : ts.isNewExpression(expression) && expression.expression.getText(source).split(".").at(-1) === "CoordinationError"
        ? expression
        : undefined;
    if (inner) wrappers.set(name, { parameters, inner });
  };
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) {
      register(statement.name.text, statement.parameters, statement.body);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer && ts.isFunctionLike(declaration.initializer) && declaration.initializer.body) {
          register(declaration.name.text, declaration.initializer.parameters, declaration.initializer.body);
        }
      }
    }
  }
  return wrappers;
}

/**
 * Bounded structured-channel scan: validation violation() results, arbitrary helper calls,
 * and raw programmer-error throws are excluded. One same-file wrapper level is followed only
 * when a top-level helper has exactly one direct return of refusalEnvelope or CoordinationError.
 * Its call-site arguments are substituted and checked; wrapper chains are not followed.
 * Cause and recovery-presence checks apply only to the recognized refusal channels.
 */
/**
 * Interpolation identifiers this repository's refusal corpus declares safe: a whole value
 * substituted into recovery prose, never a caller-controlled command fragment. Every member
 * is in use — `workflow` (packages/commands/src/families/session.ts unboundRecovery) and
 * `holderList` (packages/commands/src/families/workflow.ts). Adding a name is a decision,
 * not a convenience: an interpolated identifier outside this set fails closed.
 */
const DECLARED_SAFE_INTERPOLATIONS: Readonly<Record<string, true>> = { workflow: true, holderList: true, controlRoot: true, quotedControlRoot: true, statusValidateCommand: true };
// The builders that return the continuation they were handed: `scopedNext` scopes each
// emitted argv and `statusRead` prefixes its own read. Any other call is its own value.
// see packages/commands/src/families/navigation.ts (scopedNext, statusRead)
const CONTINUATION_BUILDERS = { scopedNext: true, statusRead: true } as const;
type ContinuationBuilderName = keyof typeof CONTINUATION_BUILDERS;
const isContinuationBuilder = (name: string): name is ContinuationBuilderName => name in CONTINUATION_BUILDERS;
// `statusRead` publishes [] when the named root does not resolve, and only the caller can
// prove the read repaired the failure. The defect is ordered after argv grammar so an
// invalid fallback still names its own malformed option.
// see packages/commands/src/families/navigation.ts (statusRead, namedHarness)
const STATUS_READ_EMPTY = "next[] statusRead output can be empty";
// A proof enumerates alternatives as a Cartesian product, so its size is checked from the
// factors before the rows are allocated: a long chain of independent arms must not build a
// product the gate then discards.
// see scripts/lint-refusal-quality.next.test.ts ("bounds an oversized next[] expansion before allocating it")
const ALTERNATIVE_LIMIT = 32;
export interface Scope { parent?: Scope; kind: "source" | "function" | "block" | "class"; declarations: Map<string, ts.VariableDeclaration[]>; functions: Map<string, ts.FunctionDeclaration>; shadowNames: Set<string>; }
/**
 * The nearest declaration that textually precedes the use wins; a scope that binds the name
 * without a preceding declaration shadows outer ones and fails closed. The owning scope comes
 * back with it so writes to that same binding can be attributed.
 * Bound: position stands in for execution order, so the proof does not cover a conditional or
 * lazy var re-declaration with an initializer. `var r = dynamic(); if (c) { var r = "<text>"; }
 * refuse(r)` proves the branch text as if the block always ran, and a loop-body re-declaration
 * may never execute at all. Declaration initializers are not tracked writes — assignment,
 * `++`/`--` and `for (x of …)` are — so the earlier text never decides either way. A
 * straight-line re-declaration stays sound because it always runs, and a read captured by
 * another function fails closed on any write to the binding anywhere in the file.
 */
export function resolveDeclaration(scope: Scope | undefined, name: string, useStart: number): { declaration: ts.VariableDeclaration; owner: Scope } | undefined {
  for (let current = scope; current; current = current.parent) {
    const declarations = current.declarations.get(name);
    if (declarations) {
      const preceding = declarations.filter((declaration) => declaration.getEnd() <= useStart);
      if (preceding.length === 0) return undefined;
      // Walk back from the nearest preceding declaration: a block-scoped binding with no
      // initializer is a real binding that supplies no value and shadows everything beyond
      // it, while a bare `var` is the same hoisted binding and keeps the earlier value.
      // see scripts/lint-refusal-quality.test.ts ("resolves a repeated var to the nearest preceding declaration")
      for (let index = preceding.length - 1; index >= 0; index -= 1) {
        const declaration = preceding[index]!;
        if (declaration.initializer) return { declaration, owner: current };
        if ((declaration.parent.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) !== 0) return undefined;
      }
      return undefined;
    }
    if (current.shadowNames.has(name)) return undefined;
  }
  return undefined;
}
/**
 * A function name is proven only against the binding the call site actually sees: any
 * nearer binding of that name — in any declaration form — fails closed.
 */
export function resolveFunction(scope: Scope | undefined, name: string): ts.FunctionDeclaration | undefined {
  for (let current = scope; current; current = current.parent) {
    if (current.shadowNames.has(name)) return undefined;
    const declaration = current.functions.get(name);
    if (declaration) return declaration;
  }
  return undefined;
}
/** The nearest binding of any name wins: a shadowed `undefined` is a value, not absence. */
export function hasNearerBinding(scope: Scope | undefined, name: string): boolean {
  for (let current = scope; current; current = current.parent) {
    if (current.shadowNames.has(name) || current.functions.has(name)) return true;
  }
  return false;
}
export function scanSource(source: string, file: string): RefusalFinding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const scopeByNode = new WeakMap<ts.Node, Scope>();
  const sourceScope: Scope = { kind: "source", declarations: new Map(), functions: new Map(), shadowNames: new Set() };
  // Every binding form the parser sees names a shadowing binding, initializer or not:
  // `let f: () => string;`, `const { f } = …`, `catch (f)`, class and import names.
  const collectBindingNames = (name: ts.BindingName, into: Set<string>): void => {
    if (ts.isIdentifier(name)) { into.add(name.text); return; }
    for (const element of name.elements) if (!ts.isOmittedExpression(element)) collectBindingNames(element.name, into);
  };
  const buildScopes = (node: ts.Node, inherited: Scope): void => {
    // A catch clause is its own scope: its binding belongs to the catch block, not to the
    // enclosing function, so it must shadow rather than resolve outward.
    // A `for (let|const x of …)` head binds x for the loop only, so the loop opens a scope.
    const loopScope = (ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isForStatement(node))
      && node.initializer !== undefined
      && ts.isVariableDeclarationList(node.initializer)
      && (node.initializer.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) !== 0;
    const kind: Scope["kind"] | undefined = ts.isFunctionLike(node) ? "function" : ts.isClassLike(node) ? "class" : ts.isBlock(node) || ts.isCatchClause(node) || loopScope ? "block" : undefined;
    const scope: Scope = kind ? { parent: inherited, kind, declarations: new Map(), functions: new Map(), shadowNames: new Set() } : inherited;
    scopeByNode.set(node, scope);
    // A named function or class expression binds its own name inside its own body only.
    if ((ts.isFunctionExpression(node) || ts.isClassExpression(node)) && node.name) scope.shadowNames.add(node.name.text);
    if (ts.isFunctionDeclaration(node) && node.name) inherited.functions.set(node.name.text, node);
    if (ts.isParameter(node)) collectBindingNames(node.name, scope.shadowNames);
    if (ts.isVariableDeclaration(node)) {
      let target = scope;
      const catchBinding = ts.isCatchClause(node.parent);
      if (!catchBinding && !(node.parent.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) {
        while (target.parent && target.kind !== "function" && target.kind !== "source") target = target.parent;
      }
      collectBindingNames(node.name, target.shadowNames);
      // Every declaration of a name is kept in source order: a repeated `var` is one binding
      // with several declarations, and the nearest preceding one is what a use sees.
      if (ts.isIdentifier(node.name)) target.declarations.set(node.name.text, [...(target.declarations.get(node.name.text) ?? []), node]);
    }
    if ((ts.isClassDeclaration(node) || ts.isEnumDeclaration(node) || ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isImportClause(node) || ts.isImportEqualsDeclaration(node))
      && node.name && ts.isIdentifier(node.name)) inherited.shadowNames.add(node.name.text);
    if (ts.isModuleDeclaration(node) && node.name && ts.isIdentifier(node.name)) inherited.shadowNames.add(node.name.text);
    ts.forEachChild(node, (child) => buildScopes(child, scope));
  };
  buildScopes(sf, sourceScope);
  const findings: RefusalFinding[] = [];
  const wrappers = findRefusalWrappers(sf);
  const calledWrappers = new Set<string>();
  const collectWrapperCalls = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(sf).split(".").at(-1);
      if (name && wrappers.has(name)) calledWrappers.add(name);
    }
    ts.forEachChild(node, collectWrapperCalls);
  };
  collectWrapperCalls(sf);
  const wrapperBodies = new Map<ts.Node, { name: string; parameters: Set<string> }>();
  for (const [name, wrapper] of wrappers) {
    const parameters = new Set(wrapper.parameters.flatMap((parameter) => ts.isIdentifier(parameter.name) ? [parameter.name.text] : []));
    let usesParameter = false;
    const visitArgument = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && parameters.has(node.text)) usesParameter = true;
      else ts.forEachChild(node, visitArgument);
    };
    for (const argument of wrapper.inner.arguments ?? []) visitArgument(argument);
    if (usesParameter) wrapperBodies.set(wrapper.inner, { name, parameters });
  }
  // A recovery placeholder is one whole value substituted into literal text: `${workflow}`,
  // never a computed expression that could rewrite the command path around it.
  const helperReturns = stringHelperReturns(sf);
  // A continuation may be built by a same-file function or arrow: every expression
  // return is one arm of the value, and a bare return or a body that can fall out is
  // preserved as an unprovable arm instead of being dropped.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a helper that can return without argv")
  const callableReturns = new Map<ts.Node, (ts.Expression | undefined)[]>();
  // A clause falls through when its last statement is not terminal; the successor's
  // status then decides its value. `break`/`continue` leave the switch or loop without
  // a value, and a `return;` is a value-less arm.
  // see scripts/lint-refusal-quality.test.ts ("accounts for switch fallthrough and try/finally")
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.body) {
      callableReturns.set(statement, collectReturnArms(statement.body));
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer
          && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) {
          callableReturns.set(declaration.initializer, collectReturnArms(declaration.initializer.body));
        }
      }
    }
  }
  // One file cannot see an imported builder's returns; its value is opaque to this
  // gate, exactly like the help gate's single-file bound.
  // see scripts/lint-help-reachability.ts (single-file scan bound)
  const importedNames = new Set<string>();
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const clause = statement.importClause;
    if (clause.name) importedNames.add(clause.name.text);
    if (clause.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) importedNames.add(clause.namedBindings.name.text);
      else for (const element of clause.namedBindings.elements) importedNames.add(element.name.text);
    }
  }
  // Recovery text proof tracks which runtime outcomes an expression can produce: non-blank
  // text, whitespace-only text, the empty string, or a nullish value. Whitespace is truthy,
  // so it is its own outcome: no operator drops it, and an arm that produces it can never be
  // masked by a sibling arm's real text. `??` falls back only on nullish and `||` also on the
  // empty string, so one merge rule would prove text the runtime never uses. `undefined`
  // here means unproven, which fails closed.
  type RecoveryOutcome = "text" | "blank" | "empty" | "nullish";
  // see scripts/lint-refusal-quality.test.ts ("rejects every malformed arm of a helper-produced recovery command"): `texts` keeps every provable arm, not one representative.
  interface RecoveryText { outcomes: Set<RecoveryOutcome>; text?: string; texts: string[]; }
  interface RecoveryContext {
    scope?: Scope;
    seen: Set<ts.VariableDeclaration>;
    helpers: ReadonlySet<string>;
    bindings: ReadonlyMap<string, ts.Expression>;
    bindingScope?: Scope;
    bound: ReadonlySet<string>;
  }
  // see scripts/lint-refusal-quality.test.ts ("rejects a malformed empty-suffix concatenation arm"): the empty string is a real operand, so `("--workflow" + (f ? "" : " wf"))` keeps the suffix-less arm.
  const RECOVERY_EMPTY: RecoveryText = { outcomes: new Set<RecoveryOutcome>(["empty"]), text: "", texts: [""] };
  const RECOVERY_NULLISH: RecoveryText = { outcomes: new Set<RecoveryOutcome>(["nullish"]), texts: [] };
  const recoveryText = (text: string): RecoveryText => ({ outcomes: new Set<RecoveryOutcome>(["text"]), text, texts: [text] });
  const hasOnlyText = (recovery: RecoveryText): boolean => recovery.outcomes.size === 1 && recovery.outcomes.has("text");
  const recoveryContext = (
    bindings: ReadonlyMap<string, ts.Expression> = new Map(),
    bindingScope?: Scope,
  ): RecoveryContext => ({ seen: new Set(), helpers: new Set(), bindings, bindingScope, bound: new Set() });
  // Writes are tracked by BINDING, not by declaration node or bare name: one binding is a
  // (scope, name) pair, so repeated `var` declarations of the same name share its writes while
  // a same-named binding in another scope has its own. A write counts only when it falls
  // between the resolved declaration and the use.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a mutated continuation binding")
  const writesByScope = new Map<Scope, Map<string, number[]>>();
  const recordBindingWrite = (name: string, scope: Scope | undefined, position: number): void => {
    for (let current = scope; current; current = current.parent) {
      // A function declaration is its own binding form: an assignment to it replaces the
      // callee every later use reaches, so its scope must record the write too.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a reassigned function declaration")
      if (!current.declarations.has(name) && !current.functions.has(name) && !current.shadowNames.has(name)) continue;
      const writes = writesByScope.get(current) ?? new Map<string, number[]>();
      writes.set(name, [...(writes.get(name) ?? []), position]);
      writesByScope.set(current, writes);
      return;
    }
  };
  // An assignment target reaches its binding through member and element chains:
  // `flags.a = …` mutates the object `flags` holds.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an identifier token that is not a string constant")
  const bindingRoot = (expression: ts.Expression): ts.Identifier | undefined => {
    let current = expression;
    while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression;
    return ts.isIdentifier(current) ? current : undefined;
  };
  const recordBindingTarget = (target: ts.Expression, position: number): void => {
    if (ts.isParenthesizedExpression(target)) { recordBindingTarget(target.expression, position); return; }
    if (ts.isIdentifier(target)) { recordBindingWrite(target.text, scopeByNode.get(target), position); return; }
    if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      const root = bindingRoot(target);
      if (root) recordBindingWrite(root.text, scopeByNode.get(root), position);
      return;
    }
    if (ts.isArrayLiteralExpression(target)) {
      for (const element of target.elements) if (!ts.isOmittedExpression(element)) recordBindingTarget(element, position);
      return;
    }
    if (ts.isObjectLiteralExpression(target)) {
      for (const property of target.properties) {
        if (ts.isPropertyAssignment(property)) recordBindingTarget(property.initializer, position);
        else if (ts.isShorthandPropertyAssignment(property)) recordBindingTarget(property.name, position);
        else if (ts.isSpreadAssignment(property)) recordBindingTarget(property.expression, position);
      }
    }
  };
  const collectWrittenDeclarations = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) recordBindingTarget(node.left, node.getStart());
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) recordBindingTarget(node.operand, node.getStart());
    // `for (x of …)` / `for (x in …)` writes x on every iteration, whether the target is an
    // expression or a declaration that reuses an existing hoisted `var` binding.
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      if (ts.isVariableDeclarationList(node.initializer)) {
        // Only a `var` loop declaration reuses an outer binding; a `let`/`const` loop
        // declares a fresh binding of its own and writes nothing outside the loop.
        const reuseOuterBinding = !(node.initializer.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let));
        if (reuseOuterBinding) {
          for (const declaration of node.initializer.declarations) {
            if (ts.isIdentifier(declaration.name)) recordBindingWrite(declaration.name.text, scopeByNode.get(declaration), node.getStart());
          }
        }
      } else recordBindingTarget(node.initializer, node.getStart());
    }
    ts.forEachChild(node, collectWrittenDeclarations);
  };
  collectWrittenDeclarations(sf);
  const isWrittenBetween = (owner: Scope, name: string, declaration: ts.VariableDeclaration, useStart: number): boolean =>
    (writesByScope.get(owner)?.get(name) ?? []).some((position) => position > declaration.getStart() && position <= useStart);
  const enclosingFunctionScope = (scope: Scope | undefined): Scope | undefined => {
    for (let current = scope; current; current = current.parent) {
      if (current.kind === "function" || current.kind === "source") return current;
    }
    return undefined;
  };
  const recoveryTextOf = (node: ts.Expression | undefined, context: RecoveryContext): RecoveryText | undefined => {
    if (!node) return undefined;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)) {
      return recoveryTextOf(node.expression, context);
    }
    if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (node.text === "") return RECOVERY_EMPTY;
      return { outcomes: new Set<RecoveryOutcome>([node.text.trim() === "" ? "blank" : "text"]), text: node.text, texts: [node.text] };
    }
    if (ts.isTemplateExpression(node)) {
      if (!node.templateSpans.every((span) => ts.isIdentifier(span.expression) && DECLARED_SAFE_INTERPOLATIONS[span.expression.text] === true)) return undefined;
      return recoveryText(node.head.text + node.templateSpans.map((span) => `${span.expression.getText(sf)}${span.literal.text}`).join(""));
    }
    // Every arm of a conditional chain is analysed: the value can be any arm's outcome, and
    // an arm that cannot be proven fails the whole chain.
    if (ts.isConditionalExpression(node)) {
      const whenTrue = recoveryTextOf(node.whenTrue, { ...context, seen: new Set(context.seen) });
      const whenFalse = recoveryTextOf(node.whenFalse, { ...context, seen: new Set(context.seen) });
      if (!whenTrue || !whenFalse) return undefined;
      const text = whenTrue.text ?? whenFalse.text;
      return {
        outcomes: new Set([...whenTrue.outcomes, ...whenFalse.outcomes]),
        texts: [...whenTrue.texts, ...whenFalse.texts],
        ...(text !== undefined ? { text } : {}),
      };
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
      const left = recoveryTextOf(node.left, { ...context, seen: new Set(context.seen) });
      const right = recoveryTextOf(node.right, { ...context, seen: new Set(context.seen) });
      // Both operands must be provable and the right arm must always supply text: a partial
      // proof of either operand says nothing about the value actually used.
      if (!left || !right || !hasOnlyText(right)) return undefined;
      const fallsBackOnNullish = left.outcomes.has("nullish");
      const fallsBack = node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        ? fallsBackOnNullish
        : fallsBackOnNullish || left.outcomes.has("empty");
      // `||` also consumes the empty string; `??` keeps it, so an empty left arm stays blank.
      const outcomes = new Set<RecoveryOutcome>([...left.outcomes].filter((outcome) => outcome !== "nullish" && !(node.operatorToken.kind === ts.SyntaxKind.BarBarToken && outcome === "empty")));
      if (fallsBack) for (const outcome of right.outcomes) outcomes.add(outcome);
      // `||` replaces an empty left arm with the right text; `??` keeps the empty arm.
      // see scripts/lint-refusal-quality.test.ts ("rejects a malformed empty/nullish concatenation arm")
      const keepsEmpty = node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
      const text = !keepsEmpty && left.outcomes.has("empty") ? right.text : left.outcomes.has("text") ? left.text : right.text;
      // An empty arm `||` discards is not a command; `??` keeps it, including when the
      // sibling outcome is nullish.
      // see scripts/lint-refusal-quality.test.ts ("rejects a malformed empty/nullish concatenation arm")
      const texts = keepsEmpty
        ? [...left.texts, ...(fallsBack ? right.texts : [])]
        : [...(left.outcomes.has("text") ? left.texts.filter((value) => value !== "") : []), ...(fallsBack ? right.texts : [])];
      return { outcomes, texts, ...(text !== undefined ? { text } : {}) };
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = recoveryTextOf(node.left, { ...context, seen: new Set(context.seen) });
      const right = recoveryTextOf(node.right, { ...context, seen: new Set(context.seen) });
      if (!left || !right || left.outcomes.has("nullish") || right.outcomes.has("nullish")) return undefined;
      const outcomes = new Set<RecoveryOutcome>(
        [...left.outcomes].flatMap((a) => [...right.outcomes].map((b): RecoveryOutcome => (a === "text" || b === "text"
          ? "text"
          : a === "blank" || b === "blank" ? "blank" : "empty"))),
      );
      const text = left.text !== undefined && right.text !== undefined ? left.text + right.text : undefined;
      // see scripts/lint-refusal-quality.test.ts ("bounds an oversized recovery-text expansion")
      if (left.texts.length * right.texts.length > ALTERNATIVE_LIMIT) return undefined;
      const texts = left.texts.flatMap((head) => right.texts.map((tail) => head + tail));
      if (texts.length === 0 && text !== undefined) texts.push(text);
      return { outcomes, texts, ...(text !== undefined ? { text } : {}) };
    }
    if (ts.isIdentifier(node)) {
      const scope = context.scope ?? scopeByNode.get(node);
      if (node.text === "undefined") return hasNearerBinding(scope, node.text) ? undefined : RECOVERY_NULLISH;
      // Resolution is position-aware, so a hoisted `var` read and a `let`/`const` temporal
      // dead zone both fail closed before any initializer is considered.
      const resolved = resolveDeclaration(scope, node.text, node.getStart());
      if (resolved) {
        const { declaration, owner } = resolved;
        if (!declaration.initializer || context.seen.has(declaration)) return undefined;
        // A `const` binding cannot change; a `let`/`var` proves from its initializer only when
        // no write to this binding falls between that declaration and this use. A read inside
        // another function body is captured: source order says nothing about call order, so
        // any write to the binding anywhere in the file fails closed.
        if ((declaration.parent.flags & ts.NodeFlags.Const) === 0) {
          if (enclosingFunctionScope(scope) !== enclosingFunctionScope(owner)) {
            if ((writesByScope.get(owner)?.get(node.text) ?? []).length > 0) return undefined;
          } else if (isWrittenBetween(owner, node.text, declaration, node.getStart())) return undefined;
        }
        return recoveryTextOf(declaration.initializer, {
          ...context, scope: scopeByNode.get(declaration), seen: new Set(context.seen).add(declaration),
        });
      }
      // A wrapper parameter takes the argument its call site passes, but only from that
      // wrapper's own scope: a same-named parameter of another function is a different value.
      const boundValue = context.bindings.get(node.text);
      if (boundValue && !context.bound.has(node.text) && enclosingFunctionScope(scope) === context.bindingScope) {
        return recoveryTextOf(boundValue, {
          ...context, seen: new Set(context.seen), bound: new Set(context.bound).add(node.text),
        });
      }
      return undefined;
    }
    if (node.kind === ts.SyntaxKind.NullKeyword) return RECOVERY_NULLISH;
    if (ts.isCallExpression(node)) {
      if (!ts.isIdentifier(node.expression)) return undefined;
      const name = node.expression.text;
      const declaration = resolveFunction(scopeByNode.get(node.expression), name);
      const returns = declaration && helperReturns.get(declaration);
      if (!declaration || !returns || context.helpers.has(name)) return undefined;
      const helpers = new Set(context.helpers).add(name);
      // The callee's parameters are its own: the caller's bindings and scope do not follow.
      const proven = returns.map((expression) => recoveryTextOf(expression, {
        seen: new Set(), helpers, bindings: new Map(), bindingScope: undefined, bound: new Set(),
        scope: expression === undefined ? undefined : scopeByNode.get(expression),
      }));
      if (!proven.every((result) => result !== undefined && hasOnlyText(result))) return undefined;
      const texts = proven.flatMap((result) => result!.texts);
      return texts.length > 0 ? { outcomes: new Set<RecoveryOutcome>(["text"]), text: texts[0]!, texts } : undefined;
    }
    return undefined;
  };
  // ---- next[] proof ------------------------------------------------------
  // A continuation is `string[][]`: each entry is one argv array. Every statically
  // provable alternative is enumerated — conditional tokens, same-file helpers and
  // local array references included — because one hidden alternative can name a
  // malformed command. A literal array whose shape cannot be established (empty,
  // empty entry, absent or empty token, opaque entry) is a defect. A whole value
  // produced by an imported builder stays opaque: one file cannot see its returns.
  // see scripts/lint-refusal-quality.test.ts ("checks every alternative of a conditional next token")
  interface NextProof { entries: string[][]; defects: string[] }
  interface ArgvEnv { params: ReadonlyMap<string, ts.Expression>; depth: number; seen: ReadonlySet<ts.Node>; }
  const nextProof = (): NextProof => ({ entries: [], defects: [] });
  // One file cannot see an imported builder's returns; its value is opaque to this
  // gate, exactly like the help gate's single-file bound.
  // see scripts/lint-help-reachability.ts (single-file scan bound)
  const importedNames = new Set<string>();
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const clause = statement.importClause;
    if (clause.name) importedNames.add(clause.name.text);
    if (clause.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) importedNames.add(clause.namedBindings.name.text);
      else for (const element of clause.namedBindings.elements) importedNames.add(element.name.text);
    }
  }
  const unwrapExpression = (node: ts.Expression): ts.Expression => {
    let current = node;
    while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)
      || ts.isSatisfiesExpression(current) || ts.isAwaitExpression(current)) current = current.expression;
    return current;
  };
  const isNullish = (node: ts.Expression): boolean => node.kind === ts.SyntaxKind.NullKeyword
    || (ts.isIdentifier(node) && node.text === "undefined" && !hasNearerBinding(scopeByNode.get(node), node.text));
  const callableFor = (call: ts.CallExpression): { node: ts.Node; params: string[]; returns: ts.Expression[] } | undefined => {
    if (!ts.isIdentifier(call.expression)) return undefined;
    const name = call.expression.text;
    const functionDeclaration = resolveFunction(scopeByNode.get(call.expression), name);
    const candidate: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined = functionDeclaration
      ?? (() => {
        const initializer = resolveDeclaration(scopeByNode.get(call.expression), name, call.getStart())?.declaration.initializer;
        return initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) ? initializer : undefined;
      })();
    if (!candidate) return undefined;
    // A local arrow builder is registered on demand: only top-level callables are
    // indexed up front, and a nested builder still emits the argv this gate checks.
    // see packages/commands/src/families/navigation.ts (the builders are module functions)
    let returns = callableReturns.get(candidate);
    if (returns === undefined && candidate.body) {
      returns = collectReturns(candidate.body);
      if (returns.length === 0) return undefined;
      callableReturns.set(candidate, returns);
    }
    if (!returns) return undefined;
    return { node: candidate, params: candidate.parameters.flatMap((parameter) => ts.isIdentifier(parameter.name) ? [parameter.name.text] : []), returns };
  };
  const callEnv = (callable: { node: ts.Node; params: string[] }, call: ts.CallExpression, env: ArgvEnv): ArgvEnv => {
    const params = new Map<string, ts.Expression>();
    callable.params.forEach((name, index) => {
      const actual = call.arguments[index];
      if (actual) params.set(name, actual);
    });
    return { params, depth: env.depth + 1, seen: new Set(env.seen).add(callable.node) };
  };
  const resolveReference = (node: ts.Expression, env: ArgvEnv): { expression: ts.Expression; env: ArgvEnv } | undefined => {
    if (!ts.isIdentifier(node)) return undefined;
    const bound = env.params.get(node.text);
    if (bound && !env.seen.has(bound)) {
      const params = new Map(env.params);
      params.delete(node.text);
      return { expression: bound, env: { ...env, params } };
    }
    const resolved = resolveDeclaration(scopeByNode.get(node), node.text, node.getStart());
    if (!resolved || !resolved.declaration.initializer || env.seen.has(resolved.declaration)) return undefined;
    // A mutable or written binding can hold another value by the time the command runs, so
    // its initializer alone does not describe the emitted argv.
    // see scripts/lint-refusal-quality.test.ts ("fails closed on a mutated continuation binding")
    if ((resolved.declaration.parent.flags & ts.NodeFlags.Const) === 0) return undefined;
    if ((writesByScope.get(resolved.owner)?.get(node.text) ?? []).length > 0) return undefined;
    return { expression: resolved.declaration.initializer, env: { ...env, seen: new Set(env.seen).add(resolved.declaration) } };
  };
  // An entry built by an imported helper is a real argv this file cannot enumerate.
  // see packages/commands/src/families/navigation.ts (bindArgv, recoverArgv, statusRead)
  // Imports sit in the source scope's shadow set, so an import is told apart from a local
  // shadow by asking whether a variable, function, parameter or other nearer binding of the
  // name exists; only the source scope's own import is not a local binding.
  // see scripts/lint-refusal-quality.test.ts ("fails closed on a parameter shadowing an imported builder")
  const locallyBound = (node: ts.Node, name: string): boolean => {
    for (let current = scopeByNode.get(node); current; current = current.parent) {
      if (current.functions.has(name) || current.declarations.has(name)) return true;
      if (current.shadowNames.has(name) && (current.kind !== "source" || !importedNames.has(name))) return true;
    }
    return false;
  };
  const opaqueProducer = (node: ts.Expression, env: ArgvEnv, seen: ReadonlySet<ts.Node> = new Set()): boolean => {
    const current = unwrapExpression(node);
    if (ts.isCallExpression(current)) {
      if (ts.isIdentifier(current.expression) && importedNames.has(current.expression.text)
        && !locallyBound(current.expression, current.expression.text)) return true;
      const callee = ts.isIdentifier(current.expression) ? resolveReference(current.expression, env) : undefined;
      if (callee && !seen.has(callee.expression)) return opaqueProducer(callee.expression, callee.env, new Set(seen).add(callee.expression));
      return false;
    }
    if (ts.isConditionalExpression(current)) return opaqueProducer(current.whenTrue, env, seen) || opaqueProducer(current.whenFalse, env, seen);
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return opaqueProducer(current.left, env, seen) || opaqueProducer(current.right, env, seen);
    }
    if (ts.isElementAccessExpression(current) || ts.isPropertyAccessExpression(current)) {
      // A table lookup is opaque only when every value its key can select is opaque.
      // see scripts/lint-refusal-quality.test.ts ("reports an unprovable local table value")
      const object = resolveReference(current.expression, env);
      if (!object || !ts.isObjectLiteralExpression(object.expression)) return false;
      const key = ts.isPropertyAccessExpression(current)
        ? current.name.text
        : ts.isStringLiteralLike(current.argumentExpression) ? current.argumentExpression.text : undefined;
      const values = object.expression.properties.flatMap((property) => {
        const name = ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)
          ? (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name) ? property.name.text : undefined)
          : undefined;
        if (name === undefined || (key !== undefined && name !== key)) return [];
        return [ts.isPropertyAssignment(property) ? property.initializer : property.name];
      });
      return values.length > 0 && values.every((value) => opaqueProducer(value, object.env, seen));
    }
    if (ts.isIdentifier(current)) {
      if (importedNames.has(current.text) && !hasNearerBinding(scopeByNode.get(current), current.text)) return true;
      const reference = resolveReference(current, env);
      if (reference && !seen.has(reference.expression)) return opaqueProducer(reference.expression, reference.env, new Set(seen).add(reference.expression));
    }
    return false;
  };
  const tokenAlternatives = (node: ts.Expression, env: ArgvEnv): string[] | undefined => {
    const current = unwrapExpression(node);
    if (ts.isStringLiteralLike(current) || ts.isNoSubstitutionTemplateLiteral(current)) return [current.text];
    if (ts.isTemplateExpression(current)) return [current.head.text + current.templateSpans.map((span) => `${span.expression.getText(sf)}${span.literal.text}`).join("")];
    if (isNullish(current)) return undefined;
    if (ts.isConditionalExpression(current)) {
      // An arm the surrounding guard makes unreachable statically still names a
      // runtime operand; the argv schema, not this gate, rejects a non-string token.
      // see packages/commands/src/envelope.ts (NEXT_SCHEMA rejects a non-string token)
      const yes = tokenAlternatives(current.whenTrue, env) ?? ["<value>"];
      const no = tokenAlternatives(current.whenFalse, env) ?? ["<value>"];
      return [...new Set([...yes, ...no])];
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      const left = tokenAlternatives(current.left, env);
      const right = tokenAlternatives(current.right, env);
      const arms = [...new Set([...(left ?? []), ...(right ?? [])])];
      return arms.length > 0 ? arms : undefined;
    }
    const reference = resolveReference(current, env);
    if (reference) return tokenAlternatives(reference.expression, reference.env);
    // A runtime value (id, path, flag handed through) is an operand, never a proven flag.
    // see packages/commands/src/families/navigation.ts (scopedArgv appends runtime values)
    return ["<value>"];
  };
  const tokenLists = (node: ts.Expression, env: ArgvEnv, proof: NextProof, reportShape: boolean): string[][] | undefined => {
    const current = unwrapExpression(node);
    if (ts.isArrayLiteralExpression(current)) return argvAlternatives(current, env, proof, reportShape);
    if (isNullish(current)) return undefined;
    if (ts.isConditionalExpression(current)) {
      const yes = tokenLists(current.whenTrue, env, proof, reportShape);
      const no = tokenLists(current.whenFalse, env, proof, reportShape);
      // A proven arm is retained; an unprovable LOCAL arm is a defect, not a skip.
      // Only an imported builder inherits the file's opaque boundary.
      // see scripts/lint-refusal-quality.test.ts ("keeps the proven arm and reports an unprovable local alternative")
      for (const [arm, resolved] of [[current.whenTrue, yes], [current.whenFalse, no]] as const) {
        if (resolved === undefined && !opaqueProducer(arm, env)) {
          proof.defects.push(`a next[] alternative cannot be proven (\`${arm.getText(sf).slice(0, 80)}\`)`);
        }
      }
      if (!yes && !no) return undefined;
      return [...(yes ?? []), ...(no ?? [])];
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      const left = tokenLists(current.left, env, proof, reportShape);
      const right = tokenLists(current.right, env, proof, reportShape);
      // A fallback keeps the proven arm and reports an unprovable LOCAL operand.
      // see scripts/lint-refusal-quality.test.ts ("reports an unprovable local fallback operand")
      for (const [arm, resolved] of [[current.left, left], [current.right, right]] as const) {
        if (resolved === undefined && !opaqueProducer(arm, env)) {
          proof.defects.push(`a next[] alternative cannot be proven (\`${arm.getText(sf).slice(0, 80)}\`)`);
        }
      }
      return [...(left ?? []), ...(right ?? [])];
    }
    const reference = resolveReference(current, env);
    if (reference) return tokenLists(reference.expression, reference.env, proof, reportShape);
    if (ts.isElementAccessExpression(current) || ts.isPropertyAccessExpression(current)) {
      // A table lookup (`RETRY[id]`) names every value the key can select.
      // see scripts/lint-refusal-quality.test.ts ("reports an unprovable local spread token list")
      const object = resolveReference(current.expression, env);
      if (!object || !ts.isObjectLiteralExpression(object.expression)) return undefined;
      const literalKey = ts.isElementAccessExpression(current) && (ts.isStringLiteralLike(current.argumentExpression) ? current.argumentExpression.text : undefined);
      const key = ts.isPropertyAccessExpression(current) ? current.name.text : literalKey;
      const lists: string[][] = [];
      for (const property of object.expression.properties) {
        const name = ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)
          ? (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name) ? property.name.text : undefined)
          : undefined;
        if (name === undefined || (key !== undefined && name !== key)) continue;
        const initializer = ts.isPropertyAssignment(property) ? property.initializer : property.name;
        const resolved = tokenLists(initializer, object.env, proof, reportShape);
        // see scripts/lint-refusal-quality.test.ts ("reports an unprovable local table value")
        if (resolved === undefined) {
          if (!opaqueProducer(initializer, object.env)) {
            proof.defects.push(`a next[] table value cannot be proven (\`${initializer.getText(sf).slice(0, 80)}\`)`);
          }
          continue;
        }
        lists.push(...resolved);
      }
      return lists.length > 0 ? lists : undefined;
    }
    if (ts.isCallExpression(current)) {
      // A token list built by a local `.map` is not proven: the caller reports a
      // local spread and imported builders remain the only opaque boundary.
      // see scripts/lint-refusal-quality.test.ts ("fails closed on a local mapper spread")
      if (ts.isPropertyAccessExpression(current.expression) && ["map", "flatMap"].includes(current.expression.name.text)) return undefined;
      const callable = callableFor(current);
      if (callable && env.depth < 6) {
        const inner = callEnv(callable, current, env);
        const lists: string[][] = [];
        for (const ret of callable.returns) {
          // see scripts/lint-refusal-quality.test.ts ("reports an unprovable helper return instead of an empty alternative list"): a nullish arm is absent, not unprovable.
          if (isNullish(unwrapExpression(ret))) continue;
          const resolved = tokenLists(ret, inner, proof, reportShape);
          // An unprovable helper return is not an empty alternative list: the spread
          // caller must still report it.
          // see scripts/lint-refusal-quality.test.ts ("reports an unprovable helper return instead of an empty alternative list")
          if (resolved === undefined) return undefined;
          lists.push(...resolved);
        }
        return lists.length > 0 ? lists : undefined;
      }
    }
    return undefined;
  };
  const argvAlternatives = (literal: ts.ArrayLiteralExpression, env: ArgvEnv, proof: NextProof, reportShape: boolean): string[][] | undefined => {
    let alternatives: string[][] = [[]];
    // see scripts/lint-refusal-quality.test.ts ("bounds an oversized next[] expansion before allocating it")
    const canExpand = (width: number): boolean => {
      if (alternatives.length * width <= ALTERNATIVE_LIMIT) return true;
      proof.defects.push(`a next[] argv expands beyond ${ALTERNATIVE_LIMIT} alternatives (\`${literal.getText(sf).slice(0, 80)}\`)`);
      return false;
    };
    for (const element of literal.elements) {
      if (ts.isSpreadElement(element)) {
        // A spread operand is a token list, not a next entry: an empty literal is zero tokens.
        // see packages/commands/src/families/navigation.ts (scopedArgv spreads optional flags)
        const spread = tokenLists(element.expression, env, proof, false);
        if (spread === undefined) {
          // An imported builder's spread stays opaque; a local unknown shape is a defect.
          // see packages/commands/src/families/navigation.ts (bindArgv, recoverArgv)
          if (!opaqueProducer(element.expression, env)) {
            proof.defects.push(`a next[] spread cannot be proven (\`${element.expression.getText(sf).slice(0, 80)}\`)`);
          }
          alternatives = alternatives.map((base) => [...base, "<value>"]);
        } else {
          if (!canExpand(spread.length)) return undefined;
          alternatives = alternatives.flatMap((base) => spread.map((extra) => [...base, ...extra]));
        }
        continue;
      }
      const tokens = tokenAlternatives(element, env);
      if (tokens === undefined) {
        if (reportShape) proof.defects.push("a next[] token alternative may be absent");
        return undefined;
      }
      if (!canExpand(tokens.length)) return undefined;
      alternatives = alternatives.flatMap((base) => tokens.map((token) => [...base, token]));
    }
    if (reportShape && alternatives.some((argv) => argv.length === 0)) proof.defects.push("a next[] entry is an empty argv");
    if (reportShape && alternatives.some((argv) => argv.includes(""))) proof.defects.push("a next[] argv contains an empty command token");
    return alternatives;
  };
  // Only an expression that can produce a continuation is treated as one; a builder's
  // identity argument (a scope object, a workflow id) is not traversed as argv.
  // see packages/commands/src/families/navigation.ts (bindArgv takes the emitted set)
  const looksLikeContinuation = (node: ts.Expression, env: ArgvEnv, seen: ReadonlySet<ts.Node> = new Set()): boolean => {
    const current = unwrapExpression(node);
    if (ts.isArrayLiteralExpression(current)) return true;
    if (ts.isConditionalExpression(current)) return looksLikeContinuation(current.whenTrue, env, seen) || looksLikeContinuation(current.whenFalse, env, seen);
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return looksLikeContinuation(current.left, env, seen) || looksLikeContinuation(current.right, env, seen);
    }
    if (ts.isPropertyAccessExpression(current)) return ["map", "flatMap"].includes(current.name.text);
    if (ts.isCallExpression(current)) {
      const callable = callableFor(current);
      if (callable && !seen.has(callable.node)) {
        const inner = callEnv(callable, current, env);
        return callable.returns.some((ret) => looksLikeContinuation(ret, inner, new Set(seen).add(callable.node)));
      }
      return false;
    }
    if (ts.isIdentifier(current)) {
      const reference = resolveReference(current, env);
      if (reference && !seen.has(reference.expression)) return looksLikeContinuation(reference.expression, reference.env, new Set(seen).add(reference.expression));
    }
    return false;
  };
  // A ternary that substitutes a non-empty fallback for an empty collection keeps
  // the other arm non-empty: `rows.length === 0 ? ["<placeholder>"] : rows`.
  // see scripts/lint-refusal-quality.test.ts ("accounts for receiver emptiness in a mapped continuation")
  const lengthGuard = (test: ts.Expression): { name: string; emptyWhenTrue: boolean } | undefined => {
    const current = unwrapExpression(test);
    if (!ts.isBinaryExpression(current)) return undefined;
    const equals = current.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || current.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken;
    const differs = current.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken || current.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken;
    if (!equals && !differs) return undefined;
    const lengthOf = (node: ts.Expression): string | undefined =>
      ts.isPropertyAccessExpression(node) && node.name.text === "length" && ts.isIdentifier(node.expression) ? node.expression.text : undefined;
    const zero = (node: ts.Expression): boolean => ts.isNumericLiteral(node) && node.text === "0";
    const left = lengthOf(current.left);
    const right = lengthOf(current.right);
    const name = left !== undefined && zero(current.right) ? left : right !== undefined && zero(current.left) ? right : undefined;
    return name === undefined ? undefined : { name, emptyWhenTrue: equals };
  };
  const receiverNonEmpty = (node: ts.Expression, env: ArgvEnv, seen: ReadonlySet<ts.Node> = new Set()): boolean | undefined => {
    const current = unwrapExpression(node);
    if (ts.isArrayLiteralExpression(current)) {
      if (current.elements.length === 0) return false;
      // see scripts/lint-refusal-quality.test.ts ("does not infer a spread-only receiver is non-empty")
      return current.elements.some((element) => !ts.isSpreadElement(element)) ? true : undefined;
    }
    if (ts.isConditionalExpression(current)) {
      const guard = lengthGuard(current.condition);
      if (guard?.emptyWhenTrue && ts.isIdentifier(current.whenFalse) && current.whenFalse.text === guard.name
        && receiverNonEmpty(current.whenTrue, env, seen) === true) return true;
      if (guard && !guard.emptyWhenTrue && ts.isIdentifier(current.whenTrue) && current.whenTrue.text === guard.name
        && receiverNonEmpty(current.whenFalse, env, seen) === true) return true;
      const yes = receiverNonEmpty(current.whenTrue, env, seen);
      const no = receiverNonEmpty(current.whenFalse, env, seen);
      if (yes === true && no === true) return true;
      if (yes === false || no === false) return false;
      return undefined;
    }
    if (ts.isIdentifier(current)) {
      const reference = resolveReference(current, env);
      if (reference && !seen.has(reference.expression)) return receiverNonEmpty(reference.expression, reference.env, new Set(seen).add(reference.expression));
    }
    return undefined;
  };
  // A mapper that returns an array literal builds one argv per element: the literal
  // is the emitted command, the receiver's values are its operands.
  // see packages/commands/src/families/plan.ts (planRefusedNext maps issue rows to close argv)
  const mapperFunction = (callback: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | undefined => {
    const current = unwrapExpression(callback);
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) return current;
    if (!ts.isIdentifier(current)) return undefined;
    const resolved = resolveDeclaration(scopeByNode.get(current), current.text, current.getStart());
    // A named callback is proven only while its binding cannot change: a `let`/`var` or a
    // written binding could emit argv the proof never saw, including from another function.
    // see scripts/lint-refusal-quality.test.ts ("fails closed on a reassigned mapper callback")
    if (!resolved || (resolved.declaration.parent.flags & ts.NodeFlags.Const) === 0) return undefined;
    if ((writesByScope.get(resolved.owner)?.get(current.text) ?? []).length > 0) return undefined;
    const initializer = resolved.declaration.initializer && unwrapExpression(resolved.declaration.initializer);
    return initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) ? initializer : undefined;
  };
  // The whole emitted argv is one expression arrow body or one unconditional return;
  // a bare return, a second statement or a branch is not a proof of every path.
  // see scripts/lint-refusal-quality.test.ts ("fails closed on an incomplete mapper return")
  const mapperReturn = (fn: ts.ArrowFunction | ts.FunctionExpression): ts.Expression | undefined => {
    if (!fn.body) return undefined;
    if (!ts.isBlock(fn.body)) return unwrapExpression(fn.body);
    const [statement] = fn.body.statements;
    if (fn.body.statements.length !== 1 || !statement || !ts.isReturnStatement(statement) || !statement.expression) return undefined;
    return unwrapExpression(statement.expression);
  };
  // Only a direct array literal, or a conditional whose every arm is one, is the mapper's
  // emitted argv, and every element must be a literal token: a spread or an element reached
  // through a local binding may carry a value the proof never saw.
  // see scripts/lint-refusal-quality.test.ts ("fails closed on a spread mapper array")
  const literalMapperList = (node: ts.Expression, proof: NextProof): string[][] | undefined => {
    const current = unwrapExpression(node);
    if (ts.isConditionalExpression(current)) {
      const yes = literalMapperList(current.whenTrue, proof);
      const no = literalMapperList(current.whenFalse, proof);
      return yes !== undefined && no !== undefined ? [...yes, ...no] : undefined;
    }
    if (!ts.isArrayLiteralExpression(current)) return undefined;
    const argv: string[] = [];
    for (const element of current.elements) {
      if (!ts.isStringLiteralLike(element)) return undefined;
      argv.push(element.text);
    }
    if (argv.length === 0) proof.defects.push("a next[] entry is an empty argv");
    if (argv.includes("")) proof.defects.push("a next[] argv contains an empty command token");
    return [argv];
  };
  const literalMapperArgvs = (callback: ts.Expression, proof: NextProof): string[][] | undefined => {
    const fn = mapperFunction(callback);
    const emitted = fn && mapperReturn(fn);
    return emitted ? literalMapperList(emitted, proof) : undefined;
  };
  // A mapper whose emitted argv stays opaque keeps the receiver's proof only when the whole
  // output is a direct imported-builder call, or a conditional / `??` / `||` whose every arm
  // is one. A local value — an identifier, a property, a table entry — is never dereferenced.
  // see scripts/lint-refusal-quality.test.ts ("fails closed on an opacity-proving table value")
  const directImportedCall = (node: ts.Expression): boolean => {
    const current = unwrapExpression(node);
    return ts.isCallExpression(current) && ts.isIdentifier(current.expression)
      && importedNames.has(current.expression.text) && !locallyBound(current.expression, current.expression.text);
  };
  const opaqueMapperOutput = (node: ts.Expression): boolean => {
    const current = unwrapExpression(node);
    if (ts.isConditionalExpression(current)) return opaqueMapperOutput(current.whenTrue) && opaqueMapperOutput(current.whenFalse);
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return opaqueMapperOutput(current.left) && opaqueMapperOutput(current.right);
    }
    return directImportedCall(current);
  };
  const mapperIsOpaque = (callback: ts.Expression): boolean => {
    const fn = mapperFunction(callback);
    const emitted = fn && mapperReturn(fn);
    return emitted ? opaqueMapperOutput(emitted) : false;
  };
  const nextValue = (node: ts.Expression, env: ArgvEnv, proof: NextProof): void => {
    const current = unwrapExpression(node);
    if (isNullish(current)) return;
    if (ts.isArrayLiteralExpression(current)) {
      if (current.elements.length === 0) proof.defects.push("next[] is published as an empty array; omit next to publish no continuation");
      for (const element of current.elements) {
        if (ts.isSpreadElement(element)) { nextValue(element.expression, env, proof); continue; }
        const argvs = tokenLists(element, env, proof, true);
        if (argvs === undefined) {
          if (opaqueProducer(element, env)) continue;
          proof.defects.push(`a next[] entry cannot be proven to be an argv array (\`${element.getText(sf).slice(0, 80)}\`)`);
          continue;
        }
        proof.entries.push(...argvs);
      }
      return;
    }
    if (ts.isConditionalExpression(current)) { nextValue(current.whenTrue, env, proof); nextValue(current.whenFalse, env, proof); return; }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      nextValue(current.left, env, proof); nextValue(current.right, env, proof);
      return;
    }
    const reference = resolveReference(current, env);
    if (reference) { nextValue(reference.expression, reference.env, proof); return; }
    if (ts.isIdentifier(current) && importedNames.has(current.text) && !hasNearerBinding(scopeByNode.get(current), current.text)) return;
    if (ts.isCallExpression(current)) {
      // A scoped builder maps each argv; a mapper returning a literal array builds the argv
      // itself. `flatMap` flattens one level, so its result is not a list of argv and this
      // gate cannot treat it as one.
      // see packages/commands/src/families/navigation.ts (scopedNext maps each argv)
      if (ts.isPropertyAccessExpression(current.expression) && ["map", "flatMap"].includes(current.expression.name.text)) {
        if (current.expression.name.text === "flatMap") {
          proof.defects.push(`next[] top-level flatMap flattens the argv list (\`${current.getText(sf).slice(0, 80)}\`)`);
          return;
        }
        const callback = current.arguments[0];
        const mapped = callback ? literalMapperArgvs(callback, proof) : undefined;
        if (mapped !== undefined) {
          // The mapped result is empty exactly when the receiver is empty; a local
          // receiver whose non-empty output cannot be proved fails closed.
          // see scripts/lint-refusal-quality.test.ts ("accounts for receiver emptiness in a mapped continuation")
          const receiver = current.expression.expression;
          const nonEmpty = receiverNonEmpty(receiver, env);
          if (nonEmpty === false) proof.defects.push("next[] mapped continuation can be empty (empty receiver)");
          else if (nonEmpty === undefined && !opaqueProducer(receiver, env)) {
            proof.defects.push(`next[] nonempty output cannot be proven (\`${receiver.getText(sf).slice(0, 80)}\`)`);
          }
          proof.entries.push(...mapped);
          return;
        }
        // An unproven mapper must not inherit the receiver's shape: only an opaque
        // imported builder keeps that receiver proof.
        // see scripts/lint-refusal-quality.test.ts ("fails closed on a map it cannot prove")
        if (callback && !mapperIsOpaque(callback)) {
          proof.defects.push(`next[] mapped output cannot be proven (\`${callback.getText(sf).slice(0, 80)}\`)`);
          return;
        }
        nextValue(current.expression.expression, env, proof);
        return;
      }
      const callable = callableFor(current);
      if (callable && env.depth < 6) {
        const inner = callEnv(callable, current, env);
        for (const ret of callable.returns) nextValue(ret, inner, proof);
        return;
      }
      // A builder takes the emitted set as one of its arguments (the scoped argv
      // list is first; a status read carries its fallback read second).
      // see packages/commands/src/families/navigation.ts (scopedNext, statusRead)
      const emitted = current.arguments.find((argument) => looksLikeContinuation(argument, env));
      if (emitted !== undefined) { nextValue(emitted, env, proof); return; }
    }
    if (opaqueProducer(current, env)) return;
    proof.defects.push(`next[] shape cannot be established (\`${current.getText(sf).slice(0, 80)}\`)`);
  };

  // Message reachability considers every possible value, not one representative: a
  // conditional's arms are unioned, and only a const binding proves from its initializer.
  // `texts` carries the arms whose text is known even when another arm is opaque or
  // mutable, so a known unreachable command is never discarded by a sibling arm. `union`
  // records that the value came from a conditional / `??` / `||`, directly or through a
  // resolved binding, so that shape is not lost when a binding is followed.
  type MessageAnalysis = { kind: "texts" | "opaque" | "mutable"; texts: string[]; union: boolean };
  const MESSAGE_OPAQUE: MessageAnalysis = { kind: "opaque", texts: [], union: false };
  const MESSAGE_MUTABLE: MessageAnalysis = { kind: "mutable", texts: [], union: false };
  const analyzeMessage = (node: ts.Expression | undefined, scope?: Scope, seen = new Set<ts.VariableDeclaration>()): MessageAnalysis => {
    if (!node) return MESSAGE_OPAQUE;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)) {
      return analyzeMessage(node.expression, scope, seen);
    }
    if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { kind: "texts", texts: [node.text], union: false };
    if (ts.isTemplateExpression(node)) {
      return { kind: "texts", texts: [node.head.text + node.templateSpans.map((span) => `${span.expression.getText(sf)}${span.literal.text}`).join("")], union: false };
    }
    // `undefined` is absence only when no nearer binding takes the name; a shadowing
    // binding is an ordinary value and resolves through the identifier path below.
    if (node.kind === ts.SyntaxKind.NullKeyword) return { kind: "texts", texts: [], union: false };
    if (ts.isIdentifier(node) && node.text === "undefined" && !hasNearerBinding(scope ?? scopeByNode.get(node), "undefined")) {
      return { kind: "texts", texts: [], union: false };
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = analyzeMessage(node.left, scope, new Set(seen));
      const right = analyzeMessage(node.right, scope, new Set(seen));
      const union = left.union || right.union;
      if (left.kind === "mutable" || right.kind === "mutable") return { ...MESSAGE_MUTABLE, union };
      if (left.kind !== "texts" || right.kind !== "texts" || left.texts.length !== 1 || right.texts.length !== 1) return { ...MESSAGE_OPAQUE, union };
      return { kind: "texts", texts: [left.texts[0]! + right.texts[0]!], union };
    }
    if (ts.isConditionalExpression(node) || (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind))) {
      const arms = ts.isConditionalExpression(node)
        ? [node.whenTrue, node.whenFalse]
        : [node.left, node.right];
      const analyzed = arms.map((arm) => analyzeMessage(arm, scope, new Set(seen)));
      const texts = analyzed.flatMap((arm) => arm.texts);
      if (analyzed.some((arm) => arm.kind === "mutable")) return { kind: "mutable", texts, union: true };
      if (analyzed.some((arm) => arm.kind === "opaque")) return { kind: "opaque", texts, union: true };
      return { kind: "texts", texts, union: true };
    }
    if (ts.isIdentifier(node)) {
      const resolved = resolveDeclaration(scope ?? scopeByNode.get(node), node.text, node.getStart());
      if (!resolved) return MESSAGE_OPAQUE;
      const { declaration, owner } = resolved;
      if ((declaration.parent.flags & ts.NodeFlags.Const) === 0) {
        const captured = enclosingFunctionScope(scope ?? scopeByNode.get(node)) !== enclosingFunctionScope(owner);
        const writes = writesByScope.get(owner)?.get(node.text) ?? [];
        if (captured ? writes.length > 0 : isWrittenBetween(owner, node.text, declaration, node.getStart())) return MESSAGE_MUTABLE;
      }
      if (!declaration.initializer || seen.has(declaration)) return MESSAGE_OPAQUE;
      return analyzeMessage(declaration.initializer, scopeByNode.get(declaration), new Set(seen).add(declaration));
    }
    return MESSAGE_OPAQUE;
  };
  const codeValue = (node: ts.Expression | undefined, scope?: Scope, seen = new Set<ts.VariableDeclaration>()): string | undefined => {
    if (!node) return undefined;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)) {
      return codeValue(node.expression, scope, seen);
    }
    if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `${span.expression.getText(sf)}${span.literal.text}`).join("");
    if (ts.isConditionalExpression(node)) {
      const whenTrue = codeValue(node.whenTrue, scope, new Set(seen));
      const whenFalse = codeValue(node.whenFalse, scope, new Set(seen));
      return whenTrue?.trim() && whenFalse?.trim() ? whenTrue : undefined;
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
      const left = codeValue(node.left, scope, new Set(seen));
      return left?.trim() ? left : codeValue(node.right, scope, new Set(seen));
    }
    if (ts.isIdentifier(node)) {
      const declaration = resolveDeclaration(scope ?? scopeByNode.get(node), node.text, node.getStart())?.declaration;
      if (!declaration?.initializer || seen.has(declaration)) return undefined;
      seen.add(declaration);
      return codeValue(declaration.initializer, scopeByNode.get(declaration), seen);
    }
    return undefined;
  };
  const isCauseCode = (node: ts.Expression | undefined, scope?: Scope): boolean => {
    if (!node) return false;
    if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.trim().length > 0;
    if (ts.isIdentifier(node)) {
      const resolved = codeValue(node, scope);
      if (resolved !== undefined) return resolved.trim().length > 0;
      return node.text !== "undefined";
    }
    if (ts.isPropertyAccessExpression(node)) return node.name.text === "code" || node.name.text === "refusal";
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isParenthesizedExpression(node)) return isCauseCode(node.expression, scope);
    if (ts.isConditionalExpression(node)) return isCauseCode(node.whenTrue, scope) && isCauseCode(node.whenFalse, scope);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
      return isCauseCode(node.left, scope) && isCauseCode(node.right, scope);
    }
    if (ts.isTemplateExpression(node)) return node.head.text.trim().length > 0 || node.templateSpans.length > 0;
    return false;
  };
  let grammar: CliGrammar | undefined;
  const getGrammar = () => grammar ??= extractCliGrammar();
  // Deliberate limitation: a parameter that is neither passed nor defaulted is not proven
  // through the wrapper's fallback. Name-based substitution cannot tell the wrapper's own
  // omitted parameter from a caller alias of the same name, so such an identifier stays
  // unproven; a site that relies on the wrapper default must pass the argument explicitly,
  // or the wrapper must reference its fallback directly.
  const callBindings = (wrapper: RefusalWrapperDescriptor, call: ts.CallExpression): Map<string, ts.Expression> => {
    const bindings = new Map<string, ts.Expression>();
    wrapper.parameters.forEach((parameter, index) => {
      if (!ts.isIdentifier(parameter.name)) return;
      const actual = call.arguments[index] ?? parameter.initializer;
      if (actual) bindings.set(parameter.name.text, actual);
    });
    return bindings;
  };
  const resolveBound = (
    expression: ts.Expression,
    bindings: Map<string, ts.Expression>,
    seenBindings = new Set<string>(),
    unprovenParameters: ReadonlySet<string> = new Set(),
  ): ts.Expression => {
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression) || ts.isSatisfiesExpression(expression)) {
      return resolveBound(expression.expression, bindings, seenBindings, unprovenParameters);
    }
    // Substitution is limited to a wrapper call-site parameter; a direct field keeps its
    // identifier, and that identifier's own proof decides whether it holds text.
    if (ts.isIdentifier(expression)) {
      if (unprovenParameters.has(expression.text)) return expression;
      if (bindings.has(expression.text) && !seenBindings.has(expression.text)) {
        return resolveBound(bindings.get(expression.text)!, bindings, new Set(seenBindings).add(expression.text), unprovenParameters);
      }
      return expression;
    }
    // A property value is known only when the object is a fresh inline literal at this call
    // site. A const-bound object does not freeze its properties, so it is never resolved.
    // Only the fields this check serves are read; a spread or computed key could override
    // them, so such a literal is not a supported shape and stays unresolved.
    if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
      && (expression.name.text === "code" || expression.name.text === "message")) {
      const base = expression.expression.text;
      if (unprovenParameters.has(base) || !bindings.has(base) || seenBindings.has(base)) return expression;
      const actual = resolveBound(bindings.get(base)!, bindings, new Set(seenBindings).add(base), unprovenParameters);
      if (!ts.isObjectLiteralExpression(actual)) return expression;
      const overridable = actual.properties.some((property) =>
        !(ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property))
        || ts.isComputedPropertyName(property.name));
      if (overridable) return expression;
      const values: ts.Expression[] = [];
      for (const property of actual.properties) {
        const name = (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) ? property.name.text : undefined;
        if (name !== expression.name.text) continue;
        values.push(ts.isPropertyAssignment(property) ? property.initializer : property.name);
      }
      // A duplicated key means the last one wins at runtime; one value is the only shape
      // whose text this check can state with confidence. The base stays marked so a value
      // that refers back to it (e.g. `{ code: facts.code }`) terminates instead of looping.
      return values.length === 1 ? resolveBound(values[0]!, bindings, new Set(seenBindings).add(base), unprovenParameters) : expression;
    }
    return expression;
  };
  const envelopeInput = (
    input: ts.Expression | undefined,
    bindings: Map<string, ts.Expression>,
    unprovenParameters: ReadonlySet<string> = new Set(),
  ): ObjectAlternative[] => {
    if (!input) return [];
    const resolved = resolveBound(input, bindings, new Set(), unprovenParameters);
    return objectAlternatives(resolved).map((alternative) => ({
      ...alternative,
      fields: new Map([...alternative.fields].map(([key, value]) => [key, resolveBound(value, bindings, new Set(), unprovenParameters)])),
    }));
  };
  const addFinding = (node: ts.Node, classification: RefusalClassification, reason: string): void => {
    const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    findings.push({ file, line: line + 1, column: character + 1, classification, reason, snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 240) });
  };
  const checkEnvelope = (
    node: ts.Node,
    input: ts.Expression | undefined,
    bindings = new Map<string, ts.Expression>(),
    unprovenParameters: ReadonlySet<string> = new Set(),
    bindingScope?: Scope,
  ): void => {
    const variants = envelopeInput(input, bindings, unprovenParameters);
    const predicateNote = (alternative: ObjectAlternative): string => alternative.independentPredicates.size > 0
      ? ` Independent conditional evaluations were kept separate: ${[...alternative.independentPredicates].map((predicate) => `\`${predicate}\``).join(", ")}.`
      : "";
    const missingCause = variants.find(({ fields, unprovenFields }) => {
      const code = fields.get("code");
      return unprovenFields.has("code")
        || (!!code && ts.isIdentifier(code) && unprovenParameters.has(code.text))
        || !isCauseCode(code);
    });
    if (missingCause) {
      const code = missingCause.fields.get("code");
      const source = missingCause.unprovenFields.get("code");
      const parameter = code && ts.isIdentifier(code) && unprovenParameters.has(code.text) ? code : undefined;
      addFinding(
        node,
        "missing-cause-code",
        source
          ? `Rule #341 class 2 (named cause): code cannot be proven because object spread/source \`${source.getText(sf)}\` is not statically enumerable.${predicateNote(missingCause)}`
          : parameter
            ? `Rule #341 class 2 (named cause): wrapper parameter \`${parameter.text}\` does not prove a named cause code.${predicateNote(missingCause)}`
            : `Rule #341 class 2 (named cause): provide a nonempty named \`code\` field on every refusal branch.${predicateNote(missingCause)}`,
      );
    }
    const missingRecovery = variants.find(({ fields, unprovenFields }) => {
      const recovery = fields.get("recovery");
      const status = fields.get("status");
      const statusMayBeRefused = unprovenFields.has("status")
        || (!!status && ts.isIdentifier(status) && unprovenParameters.has(status.text))
        || codeValue(status) !== "usage";
      const provenRecovery = recoveryTextOf(recovery, recoveryContext(bindings, bindingScope));
      const provenText = provenRecovery && hasOnlyText(provenRecovery) ? provenRecovery.text : undefined;
      return statusMayBeRefused && (
        unprovenFields.has("recovery")
        || (!!recovery && ts.isIdentifier(recovery) && unprovenParameters.has(recovery.text))
        || !recovery
        || provenText === undefined
        || provenText.trim() === ""
      );
    });
    if (missingRecovery) {
      const recovery = missingRecovery.fields.get("recovery");
      const status = missingRecovery.fields.get("status");
      const source = missingRecovery.unprovenFields.get("recovery") ?? missingRecovery.unprovenFields.get("status");
      const parameter = recovery && ts.isIdentifier(recovery) && unprovenParameters.has(recovery.text)
        ? recovery
        : status && ts.isIdentifier(status) && unprovenParameters.has(status.text)
          ? status
          : undefined;
      addFinding(
        node,
        "missing-recovery",
        source
          ? `Rule #341 class 3 (recovery): recovery presence cannot be proven because object spread/source \`${source.getText(sf)}\` is not statically enumerable.${predicateNote(missingRecovery)}`
          : parameter
            ? `Rule #341 class 3 (recovery): wrapper parameter \`${parameter.text}\` does not prove reachable recovery text.${predicateNote(missingRecovery)}`
            : `Rule #341 class 3 (recovery): provide a nonempty supported \`recovery\` field on every refusal branch.${predicateNote(missingRecovery)}`,
      );
    }
    // see scripts/lint-refusal-quality.test.ts "recovery executability at the repository
    // gate": presence is not executability, so every proven recovery arm is parsed as
    // prose and every literal `next[]` entry as the argv array it is. An emitted
    // `next[]` is non-empty and so is each argv, so an empty literal is a shape defect
    // even though it advertises nothing the grammar can reject.
    const argvTexts: string[] = [];
    const argvEntries: string[][] = [];
    const shapeFailures: string[] = [];
    for (const { fields } of variants) {
      const recovery = fields.get("recovery");
      const proven = recovery ? recoveryTextOf(recovery, recoveryContext(bindings, bindingScope)) : undefined;
      if (proven && hasOnlyText(proven)) for (const text of proven.texts) if (text.trim() !== "") argvTexts.push(text);
      const next = fields.get("next");
      if (next === undefined) continue;
      const bound = resolveBound(next, bindings, new Set(), unprovenParameters);
      const proof = proveNext({ scopeByNode, writesByScope, callableReturns, importedNames, getGrammar }, bound);
      shapeFailures.push(...proof.defects);
      argvEntries.push(...proof.entries);
    }
    // see scripts/lint-refusal-quality.test.ts (STATUS_READ_EMPTY precedence): grammar failures remain the first reported defect.
    const failure = shapeFailures.find((defect) => !defect.startsWith(STATUS_READ_EMPTY))
      ?? argvTexts.map((text) => argvViolation(recoveryFailure(text, getGrammar()))).find((value) => value !== undefined)
      ?? argvEntries.map((argv) => argvViolation(argvFailure(argv, getGrammar()))).find((value) => value !== undefined)
      ?? shapeFailures[0];
    if (failure !== undefined) {
      addFinding(node, "unreachable-recovery", `Rule #341 class 4 (discoverability): advertised command is not executable — ${failure}.`);
    }
  };
  const checkCoordinationError = (
    node: ts.Node,
    code: ts.Expression | undefined,
    message: ts.Expression | undefined,
    bindings = new Map<string, ts.Expression>(),
    unprovenParameters: ReadonlySet<string> = new Set(),
  ): void => {
    const resolvedCode = code && resolveBound(code, bindings, new Set(), unprovenParameters);
    const unprovenCode = resolvedCode !== undefined && ts.isIdentifier(resolvedCode) && unprovenParameters.has(resolvedCode.text);
    // A call-site object argument whose property is not a fresh inline literal cannot prove
    // the cause; a locally built object (e.g. an engine witness) keeps the property-name rule.
    const opaqueCause = resolvedCode !== undefined
      && ts.isPropertyAccessExpression(resolvedCode)
      && ts.isIdentifier(resolvedCode.expression)
      && bindings.has(resolvedCode.expression.text);
    if (unprovenCode || opaqueCause || !isCauseCode(resolvedCode)) {
      const detail = unprovenCode ? ` wrapper parameter \`${resolvedCode.text}\` does not prove a stable cause code.` : " supply a stable code to CoordinationError.";
      addFinding(node, "missing-cause-code", `Rule #341 class 2 (named cause):${detail}`);
    }
    const resolvedMessage = message && resolveBound(message, bindings, new Set(), unprovenParameters);
    // A call-site object whose property is not a fresh literal cannot prove a reachable
    // recovery, and neither can a fresh literal whose value is not provable text.
    const messageIsObjectField = message !== undefined
      && ts.isPropertyAccessExpression(message)
      && ts.isIdentifier(message.expression)
      && bindings.has(message.expression.text);
    const resolvedIsOpaqueField = resolvedMessage !== undefined
      && ts.isPropertyAccessExpression(resolvedMessage)
      && ts.isIdentifier(resolvedMessage.expression)
      && bindings.has(resolvedMessage.expression.text);
    const analyzedMessage = resolvedMessage === undefined ? MESSAGE_OPAQUE : analyzeMessage(resolvedMessage, scopeByNode.get(resolvedMessage));
    // Any union arm that is opaque or mutable leaves a message this check cannot vouch for.
    // The union flag travels through resolved bindings, so a `const` bound to such a
    // conditional fails closed too.
    const unprovableMessage = resolvedIsOpaqueField
      || (messageIsObjectField && analyzedMessage.kind !== "texts")
      || analyzedMessage.kind === "mutable"
      || (analyzedMessage.union && analyzedMessage.kind !== "texts");
    if (analyzedMessage.texts.some((text) => /\bmstar\s+[a-z][a-z0-9.-]*/i.test(text) && !recoveryIsReachable(text, getGrammar()))) {
      addFinding(node, "unreachable-recovery", "Rule #341 class 4 (discoverability): CoordinationError message references a CLI command absent from the help grammar.");
    } else if (unprovableMessage) {
      addFinding(node, "unreachable-recovery", "Rule #341 class 4 (discoverability): CoordinationError message cannot be proven to name a reachable command (opaque or mutable source).");
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && node.expression.getText(sf).split(".").at(-1) === "CoordinationError") {
      const wrapperBody = wrapperBodies.get(node);
      if (!wrapperBody || !calledWrappers.has(wrapperBody.name)) {
        checkCoordinationError(node, node.arguments?.[0], node.arguments?.[1], new Map(), wrapperBody?.parameters);
      }
      return visitChildren(node);
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf).split(".").at(-1);
      const wrapper = callee ? wrappers.get(callee) : undefined;
      if (wrapper) {
        const bindings = callBindings(wrapper, node);
        if (ts.isCallExpression(wrapper.inner)) checkEnvelope(node, wrapper.inner.arguments[0], bindings, new Set(), enclosingFunctionScope(scopeByNode.get(wrapper.inner)));
        else checkCoordinationError(node, wrapper.inner.arguments?.[0], wrapper.inner.arguments?.[1], bindings);
      } else if (callee === "refusalEnvelope") {
        const wrapperBody = wrapperBodies.get(node);
        if (!wrapperBody || !calledWrappers.has(wrapperBody.name)) {
          checkEnvelope(node, node.arguments[0], new Map(), wrapperBody?.parameters);
        }
      }
    }
    visitChildren(node);
  };
  function visitChildren(node: ts.Node): void { ts.forEachChild(node, visit); }
  visit(sf);
  return findings;
}

// ---- next[] proof ------------------------------------------------------
// A continuation is `string[][]`: each entry is one argv array. Every statically
// provable alternative is enumerated — conditional tokens, same-file helpers and
// local array references included — because one hidden alternative can name a
// malformed command. A literal array whose shape cannot be established (empty,
// empty entry, absent or empty token, opaque entry) is a defect. A whole value
// produced by an imported builder stays opaque: one file cannot see its returns.
// see scripts/lint-refusal-quality.next.test.ts ("checks every alternative of a conditional next token")
export interface NextProof { entries: string[][]; defects: string[] }
export interface NextProofContext {
  scopeByNode: WeakMap<ts.Node, Scope>;
  writesByScope: Map<Scope, Map<string, number[]>>;
  callableReturns: Map<ts.Node, (ts.Expression | undefined)[]>;
  importedNames: ReadonlySet<string>;
  getGrammar: () => CliGrammar;
}
export function proveNext(context: NextProofContext, node: ts.Expression): NextProof {
  const { scopeByNode, writesByScope, callableReturns, importedNames, getGrammar } = context;
  const sf = node.getSourceFile();
  interface ArgvEnv {
    depth: number;
    seen: ReadonlySet<ts.Node>;
    // see scripts/lint-refusal-quality.test.ts (guarded empty-arm elimination): the path proof tracks a binding returned only when non-empty.
    guarded?: ReadonlySet<string>;
    // see scripts/lint-refusal-quality.test.ts (guarded empty-arm elimination): this statusRead value has its empty arm eliminated.
    nonEmptyStatusRead?: boolean;
  }
  const nextProof = (): NextProof => ({ entries: [], defects: [] });
  const unwrapExpression = (node: ts.Expression): ts.Expression => {
    let current = node;
    while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)
      || ts.isSatisfiesExpression(current) || ts.isAwaitExpression(current)) current = current.expression;
    return current;
  };
  const isNullish = (node: ts.Expression): boolean => node.kind === ts.SyntaxKind.NullKeyword
    || (ts.isIdentifier(node) && node.text === "undefined" && !hasNearerBinding(scopeByNode.get(node), node.text));
  const callableFor = (call: ts.CallExpression): { node: ts.Node; returns: (ts.Expression | undefined)[]; unprovableReturns: boolean } | undefined => {
    if (!ts.isIdentifier(call.expression)) return undefined;
    const name = call.expression.text;
    const scope = scopeByNode.get(call.expression);
    const functionDeclaration = resolveFunction(scope, name);
    let candidate: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined = functionDeclaration;
    if (!candidate) {
      const resolved = resolveDeclaration(scope, name, call.getStart());
      const initializer = resolved?.declaration.initializer;
      if (!resolved || !initializer || !(ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) return undefined;
      // A named builder is proven only while its binding cannot change: a `let`/`var` or a
      // written binding could emit argv the proof never saw, matching the mapper callback.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a reassigned helper")
      if ((resolved.declaration.parent.flags & ts.NodeFlags.Const) === 0) return undefined;
      if ((writesByScope.get(resolved.owner)?.get(name) ?? []).length > 0) return undefined;
      candidate = initializer;
    } else {
      // A function declaration is not rebindable, but an assignment to its name still
      // replaces the callee this use site reaches.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a reassigned helper")
      let owner: typeof scope;
      for (let current = scope; current; current = current.parent) {
        if (!current.declarations.has(name) && !current.functions.has(name) && !current.shadowNames.has(name)) continue;
        owner = current;
        break;
      }
      if ((writesByScope.get(owner)?.get(name) ?? []).length > 0) return undefined;
    }
    // A local arrow builder is registered on demand: only top-level callables are
    // indexed up front, and a nested builder still emits the argv this gate checks.
    // see packages/commands/src/families/navigation.ts (the builders are module functions)
    let returns = callableReturns.get(candidate);
    if (returns === undefined && candidate.body) {
      returns = collectReturnArms(candidate.body);
      if (returns.length === 0) return undefined;
      callableReturns.set(candidate, returns);
    }
    if (!returns) return undefined;
    return {
      node: candidate,
      returns,
      // A bare return or a fallthrough body is preserved by `collectReturnArms` as an
      // arm the entry proof rejects; a whole `next` may still treat it as absent.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a helper that can return without argv")
      unprovableReturns: returns.some((expression) => expression === undefined),
    };
  };
  const callEnv = (callable: { node: ts.Node }, env: ArgvEnv): ArgvEnv =>
    ({ depth: env.depth + 1, seen: new Set(env.seen).add(callable.node) });
  // No identifier is followed for argv proof: a local array binding, a push, an alias and
  // a callable parameter are all control flow or mutation the prover cannot cover. An
  // argv entry is proven from a direct literal at the use site or a recognized builder.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a callable parameter spread")
  // An entry built by an imported helper is a real argv this file cannot enumerate.
  // see packages/commands/src/families/navigation.ts (bindArgv, recoverArgv, statusRead)
  // Imports sit in the source scope's shadow set, so `locallyBound` distinguishes
  // the source-scope import from any local variable, function or parameter shadow.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a parameter shadowing an imported builder")
  const locallyBound = (node: ts.Node, name: string): boolean => {
    for (let current = scopeByNode.get(node); current; current = current.parent) {
      if (current.functions.has(name) || current.declarations.has(name)) return true;
      if (current.shadowNames.has(name) && (current.kind !== "source" || !importedNames.has(name))) return true;
    }
    return false;
  };
  const opaqueProducer = (node: ts.Expression): boolean => {
    const current = unwrapExpression(node);
    if (ts.isCallExpression(current)) {
      return ts.isIdentifier(current.expression) && importedNames.has(current.expression.text)
        && !locallyBound(current.expression, current.expression.text);
    }
    if (ts.isConditionalExpression(current)) return opaqueProducer(current.whenTrue) || opaqueProducer(current.whenFalse);
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return opaqueProducer(current.left) || opaqueProducer(current.right);
    }
    return ts.isIdentifier(current) && importedNames.has(current.text) && !locallyBound(current, current.text);
  };
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an identifier token that is not a string constant"):
  // a runtime value is an operand only in a value slot; a bare identifier in a flag or
  // command position can be `--bogus`, so it stays unprovable.
  const operandFlag = (flag: string): boolean => {
    const byVerb = getGrammar().optionsByVerb;
    if (!byVerb) return false;
    let seen = false;
    for (const options of byVerb.values()) {
      for (const option of options) {
        if (!option.flags.includes(flag)) continue;
        seen = true;
        if (!option.takesValue) return false;
      }
    }
    return seen;
  };
  const valueSlot = (elements: ts.NodeArray<ts.Expression>, index: number): boolean => {
    if (index === 0) return false;
    const previous = unwrapExpression(elements[index - 1]);
    return ts.isStringLiteralLike(previous) && previous.text.startsWith("--") && operandFlag(previous.text);
  };
  const tokenAlternatives = (node: ts.Expression, env: ArgvEnv, operand = false): string[] | undefined => {
    const current = unwrapExpression(node);
    if (ts.isStringLiteralLike(current) || ts.isNoSubstitutionTemplateLiteral(current)) return [current.text];
    if (ts.isTemplateExpression(current)) {
      // A template's identifier spelling is not its runtime value: `const workflow = "bogus"`
      // still renders `--workflow` from the name, so a command or flag position is unprovable.
      // An operand slot carries the interpolation only as a value placeholder.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a template interpolation")
      return operand ? ["<value>"] : undefined;
    }
    if (isNullish(current)) return undefined;
    if (ts.isConditionalExpression(current)) {
      // Every arm names a runtime token; an unprovable arm leaves the whole token
      // alternative unproven rather than substituting a placeholder.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an unprovable conditional token arm")
      const yes = tokenAlternatives(current.whenTrue, env, operand);
      const no = tokenAlternatives(current.whenFalse, env, operand);
      if (yes === undefined || no === undefined) return undefined;
      return [...new Set([...yes, ...no])];
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      // A fallback keeps every proven arm, but an unprovable side is not dropped when
      // the other resolves: the emitted token may be the unproven one.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an unprovable conditional token arm")
      const left = tokenAlternatives(current.left, env, operand);
      const right = tokenAlternatives(current.right, env, operand);
      if (left === undefined || right === undefined) return undefined;
      return [...new Set([...left, ...right])];
    }
    if (ts.isIdentifier(current)) {
      // A local name is a fixed token only when it is an immutable string constant;
      // another declared local could carry a flag only after a write, so it is
      // unprovable. A parameter or import is the call-site runtime value.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an identifier token that is not a string constant")
      const scope = scopeByNode.get(current);
      const resolved = resolveDeclaration(scope, current.text, current.getStart());
      if (resolved && resolved.declaration.initializer) {
        const mutable = (resolved.declaration.parent.flags & ts.NodeFlags.Const) === 0
          || (writesByScope.get(resolved.owner)?.get(current.text) ?? []).length > 0;
        if (!mutable) {
          const proven = tokenAlternatives(resolved.declaration.initializer, env, operand);
          if (proven !== undefined) return proven;
        }
      }
      // A parameter/global is a runtime value: an operand in a value slot, a possible flag anywhere else.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an identifier token that is not a string constant")
      return operand ? ["<value>"] : undefined;
    }
    // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a nested argv array"):
    // a nested list is a list of argv, not a token.
    if (ts.isArrayLiteralExpression(current)) return undefined;
    // A runtime value (id, path, flag handed through) is an operand only in a value slot.
    // see packages/commands/src/families/navigation.ts (scopedArgv appends runtime values)
    return operand ? ["<value>"] : undefined;
  };
  // A union token list carries opacity through every arm: an imported arm can emit
  // tokens the file cannot enumerate, even when a sibling arm is a proven literal.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a mixed imported/literal spread")
  const unionExpression = (node: ts.Expression): boolean => {
    const current = unwrapExpression(node);
    return ts.isConditionalExpression(current)
      || (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind));
  };
  const opaqueArmPresent = (node: ts.Expression, seen: ReadonlySet<ts.Node> = new Set(), depth = 0): boolean => {
    if (depth > 6) return true;
    const current = unwrapExpression(node);
    if (ts.isConditionalExpression(current)) {
      return opaqueArmPresent(current.whenTrue, seen, depth + 1) || opaqueArmPresent(current.whenFalse, seen, depth + 1);
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return opaqueArmPresent(current.left, seen, depth + 1) || opaqueArmPresent(current.right, seen, depth + 1);
    }
    // A local callable's own return arms carry the opacity: the spread names the
    // helper, not the imported arm it forwards.
    // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an opaque helper-return spread")
    if (ts.isCallExpression(current)) {
      const callable = callableFor(current);
      if (callable !== undefined && !seen.has(callable.node)) {
        const inner = new Set(seen).add(callable.node);
        return callable.returns.some((ret) => ret === undefined || opaqueArmPresent(ret, inner, depth + 1));
      }
      return opaqueProducer(current);
    }
    return opaqueProducer(current);
  };
  const tokenLists = (node: ts.Expression, env: ArgvEnv, proof: NextProof, reportShape: boolean): string[][] | undefined => {
    const current = unwrapExpression(node);
    if (ts.isArrayLiteralExpression(current)) return argvAlternatives(current, env, proof, reportShape);
    if (isNullish(current)) return undefined;
    if (ts.isConditionalExpression(current)) {
      const yes = tokenLists(current.whenTrue, env, proof, reportShape);
      const no = tokenLists(current.whenFalse, env, proof, reportShape);
      // Every provable literal arm is retained and grammar-checked even when a sibling
      // arm is opaque or unknown; each unprovable arm is a named defect, never a skip
      // and never an invented empty list.
      // see scripts/lint-refusal-quality.test.ts ("grammar-checks a literal arm beside an opaque one")
      for (const [arm, resolved] of [[current.whenTrue, yes], [current.whenFalse, no]] as const) {
        if (resolved !== undefined || opaqueProducer(arm)) continue;
        proof.defects.push(`a next[] alternative cannot be proven (\`${arm.getText(sf).slice(0, 80)}\`)`);
      }
      if (yes === undefined && no === undefined) return undefined;
      return [...(yes ?? []), ...(no ?? [])];
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      const left = tokenLists(current.left, env, proof, reportShape);
      const right = tokenLists(current.right, env, proof, reportShape);
      // Same rule for `??`/`||`: keep and check every provable arm, defect every
      // unprovable one, and never invent `[]`.
      // see scripts/lint-refusal-quality.test.ts ("grammar-checks a literal arm beside an opaque one")
      for (const [arm, resolved] of [[current.left, left], [current.right, right]] as const) {
        if (resolved !== undefined || opaqueProducer(arm)) continue;
        proof.defects.push(`a next[] alternative cannot be proven (\`${arm.getText(sf).slice(0, 80)}\`)`);
      }
      if (left === undefined && right === undefined) return undefined;
      return [...(left ?? []), ...(right ?? [])];
    }
    if (ts.isCallExpression(current)) {
      // see scripts/lint-refusal-quality.ts (validateBuilderArguments): a recognized builder
      // at entry position is validated by the role of each argument.
      const builder = continuationBuilder(current);
      if (builder !== undefined) {
        validateBuilderArguments(builder, current, env, proof);
        return undefined;
      }
      // A token list built by a local `.map` is not proven: the caller reports a
      // local spread and imported builders remain the only opaque boundary.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a local mapper spread")
      if (ts.isPropertyAccessExpression(current.expression) && ["map", "flatMap"].includes(current.expression.name.text)) return undefined;
      const callable = callableFor(current);
      if (callable && env.depth < 6) {
        // A bare return or a fallthrough path publishes no entry where one is required;
        // only an absent whole `next` may be skipped.
        // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a helper that can return without argv")
        if (reportShape && callable.unprovableReturns) {
          proof.defects.push(`a next[] entry may be absent (\`${current.getText(sf).slice(0, 80)}\`)`);
          return undefined;
        }
        const inner = callEnv(callable, env);
        const lists: string[][] = [];
        for (const ret of callable.returns) {
          // see scripts/lint-refusal-quality.ts (collectReturnArms): a bare return has no
          // expression to prove, so the entry fails closed.
          if (ret === undefined) {
            proof.defects.push(`a next[] entry may be absent (\`${current.getText(sf).slice(0, 80)}\`)`);
            return undefined;
          }
          // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a nullish argv entry arm"):
          // a nullish arm publishes no entry at an entry position; only a whole absent next may be skipped.
          if (isNullish(unwrapExpression(ret))) {
            if (reportShape) {
              proof.defects.push(`a next[] entry may be absent (\`${current.getText(sf).slice(0, 80)}\`)`);
              return undefined;
            }
            continue;
          }
          const resolved = tokenLists(ret, inner, proof, reportShape);
          // An unprovable helper return is not an empty alternative list: the spread
          // caller must still report it.
          // see scripts/lint-refusal-quality.next.test.ts ("reports an unprovable helper return instead of an empty alternative list")
          if (resolved === undefined) return undefined;
          lists.push(...resolved);
        }
        return lists.length > 0 ? lists : undefined;
      }
    }
    return undefined;
  };
  const argvAlternatives = (literal: ts.ArrayLiteralExpression, env: ArgvEnv, proof: NextProof, reportShape: boolean): string[][] | undefined => {
    let alternatives: string[][] = [[]];
    // see scripts/lint-refusal-quality.next.test.ts ("bounds an oversized next[] expansion before allocating it")
    const canExpand = (width: number): boolean => {
      if (alternatives.length * width <= ALTERNATIVE_LIMIT) return true;
      proof.defects.push(`a next[] argv expands beyond ${ALTERNATIVE_LIMIT} alternatives (\`${literal.getText(sf).slice(0, 80)}\`)`);
      return false;
    };
    for (const [index, element] of literal.elements.entries()) {
      if (ts.isSpreadElement(element)) {
        // A spread operand is a token list, not a next entry: an empty literal is zero tokens.
        // see packages/commands/src/families/navigation.ts (scopedArgv spreads optional flags)
        const spread = tokenLists(element.expression, env, proof, false);
        // Imported opacity proves neither token count nor flags. A union with ANY opaque
        // arm fails even when its other arm is a proven (even empty) literal, so a spread
        // is accepted only when the whole token list is enumerable.
        // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a mixed imported/literal spread")
        if (spread === undefined || opaqueArmPresent(element.expression)) {
          proof.defects.push(`a next[] spread cannot be proven (\`${element.expression.getText(sf).slice(0, 80)}\`)`);
          return undefined;
        }
        {
          if (!canExpand(spread.length)) return undefined;
          alternatives = alternatives.flatMap((base) => spread.map((extra) => [...base, ...extra]));
        }
        continue;
      }
      if (ts.isArrayLiteralExpression(unwrapExpression(element))) {
        // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a nested argv array"):
        // one token position cannot hold another argv list.
        proof.defects.push(`a next[] argv contains a nested argv array (\`${element.getText(sf).slice(0, 80)}\`)`);
        return undefined;
      }
      const tokens = tokenAlternatives(element, env, valueSlot(literal.elements, index));
      if (tokens === undefined) {
        if (reportShape) proof.defects.push("a next[] token alternative may be absent");
        return undefined;
      }
      if (!canExpand(tokens.length)) return undefined;
      alternatives = alternatives.flatMap((base) => tokens.map((token) => [...base, token]));
    }
    if (reportShape && alternatives.some((argv) => argv.length === 0)) proof.defects.push("a next[] entry is an empty argv");
    if (reportShape && alternatives.some((argv) => argv.includes(""))) proof.defects.push("a next[] argv contains an empty command token");
    return alternatives;
  };
  // A ternary that substitutes a non-empty fallback for an empty collection keeps
  // the other arm non-empty: `rows.length === 0 ? ["<placeholder>"] : rows`.
  // see scripts/lint-refusal-quality.next.test.ts ("accounts for receiver emptiness in a mapped continuation")
  const receiverNonEmpty = (node: ts.Expression, env: ArgvEnv, seen: ReadonlySet<ts.Node> = new Set()): boolean | undefined => {
    const current = unwrapExpression(node);
    if (ts.isArrayLiteralExpression(current)) {
      // A hole is skipped by `map`, so `length` alone never proves an emitted entry:
      // `[,].map(() => argv)` publishes `next: [null]`.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a sparse mapper receiver")
      if (current.elements.some((element) => ts.isOmittedExpression(element))) return undefined;
      if (current.elements.length === 0) return false;
      // see scripts/lint-refusal-quality.next.test.ts ("does not infer a spread-only receiver is non-empty")
      return current.elements.some((element) => !ts.isSpreadElement(element)) ? true : undefined;
    }
    if (ts.isConditionalExpression(current)) {
      // Cardinality is proven only by direct, hole-free literals: a length guard cannot prove
      // the selected arm holds a visited element, because `delete`/custom methods can leave
      // holes behind an initializer or a property call. Each arm must be a direct dense literal.
      // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a guarded sparse receiver")
      const yes = receiverNonEmpty(current.whenTrue, env, seen);
      const no = receiverNonEmpty(current.whenFalse, env, seen);
      if (yes === true && no === true) return true;
      if (yes === false || no === false) return false;
      return undefined;
    }
    return undefined;
  };
  // A mapper that returns an array literal builds one argv per element: the literal
  // is the emitted command, the receiver's values are its operands.
  // see packages/commands/src/families/plan.ts (planRefusedNext maps issue rows to close argv)
  const mapperFunction = (callback: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | undefined => {
    const current = unwrapExpression(callback);
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) return current;
    if (!ts.isIdentifier(current)) return undefined;
    const resolved = resolveDeclaration(scopeByNode.get(current), current.text, current.getStart());
    // A named callback is proven only while its binding cannot change: a `let`/`var` or a
    // written binding could emit argv the proof never saw, including from another function.
    // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a map it cannot prove")
    if (!resolved || (resolved.declaration.parent.flags & ts.NodeFlags.Const) === 0) return undefined;
    if ((writesByScope.get(resolved.owner)?.get(current.text) ?? []).length > 0) return undefined;
    const initializer = resolved.declaration.initializer && unwrapExpression(resolved.declaration.initializer);
    return initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) ? initializer : undefined;
  };
  // The whole emitted argv is one expression arrow body or one unconditional return;
  // a bare return, a second statement or a branch is not a proof of every path.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a map it cannot prove")
  const mapperReturn = (fn: ts.ArrowFunction | ts.FunctionExpression): ts.Expression | undefined => {
    if (!fn.body) return undefined;
    if (!ts.isBlock(fn.body)) return unwrapExpression(fn.body);
    const [statement] = fn.body.statements;
    if (fn.body.statements.length !== 1 || !statement || !ts.isReturnStatement(statement) || !statement.expression) return undefined;
    return unwrapExpression(statement.expression);
  };
  // Only a direct array literal, or a conditional whose every arm is one, is the mapper's
  // emitted argv. Any element rooted in the callback's own parameters (`row`, `row.flag`,
  // `row["flag"]`, `row.getFlag()`) could be an option, so it fails closed; an element or
  // property access rooted in captured data remains an operand.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an unknown mapper token")
  const rootIdentifier = (expression: ts.Expression): ts.Identifier | undefined => {
    let current: ts.Expression = expression;
    for (;;) {
      current = unwrapExpression(current);
      if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)
        || ts.isCallExpression(current) || ts.isNonNullExpression(current)) {
        current = current.expression;
        continue;
      }
      return ts.isIdentifier(current) ? current : undefined;
    }
  };
  // A destructured parameter binds every name in its pattern; all of them are callback
  // roots, not captured data.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an unknown mapper token")
  const bindingNames = (name: ts.BindingName, into: Set<string>): void => {
    if (ts.isIdentifier(name)) { into.add(name.text); return; }
    for (const element of name.elements) {
      if (ts.isOmittedExpression(element)) continue;
      bindingNames(element.name, into);
    }
  };
  const mapperElementUnprovable = (element: ts.Expression, params: ReadonlySet<string>): boolean => {
    const root = rootIdentifier(element);
    if (root !== undefined) return params.has(root.text);
    const current = unwrapExpression(element);
    if (ts.isConditionalExpression(current)) {
      return mapperElementUnprovable(current.whenTrue, params) || mapperElementUnprovable(current.whenFalse, params);
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return mapperElementUnprovable(current.left, params) || mapperElementUnprovable(current.right, params);
    }
    return false;
  };
  const literalMapperList = (node: ts.Expression, proof: NextProof, params: ReadonlySet<string>, env: ArgvEnv = { depth: 0, seen: new Set() }): string[][] | undefined => {
    const current = unwrapExpression(node);
    if (ts.isConditionalExpression(current)) {
      const yes = literalMapperList(current.whenTrue, proof, params, env);
      const no = literalMapperList(current.whenFalse, proof, params, env);
      return yes !== undefined && no !== undefined ? [...yes, ...no] : undefined;
    }
    if (!ts.isArrayLiteralExpression(current)) return undefined;
    let alternatives: string[][] = [[]];
    for (const [index, element] of current.elements.entries()) {
      if (ts.isSpreadElement(element) || mapperElementUnprovable(element, params)) return undefined;
      // see scripts/lint-refusal-quality.ts (tokenAlternatives identifier arm)
      const tokens = tokenAlternatives(element, env, valueSlot(current.elements, index));
      if (tokens === undefined) return undefined;
      // see scripts/lint-refusal-quality.next.test.ts ("bounds an oversized next[] expansion before allocating it")
      if (alternatives.length * tokens.length > ALTERNATIVE_LIMIT) {
        proof.defects.push(`a next[] entry expands beyond ${ALTERNATIVE_LIMIT} alternatives (\`${current.getText(sf).slice(0, 80)}\`)`);
        return undefined;
      }
      alternatives = alternatives.flatMap((base) => tokens.map((token) => [...base, token]));
    }
    if (alternatives.some((argv) => argv.length === 0)) proof.defects.push("a next[] entry is an empty argv");
    if (alternatives.some((argv) => argv.includes(""))) proof.defects.push("a next[] argv contains an empty command token");
    return alternatives;
  };
  const literalMapperArgvs = (callback: ts.Expression, proof: NextProof, env: ArgvEnv): string[][] | undefined => {
    const fn = mapperFunction(callback);
    const emitted = fn && mapperReturn(fn);
    if (!emitted || !fn) return undefined;
    // A callback element rooted in one of its own parameters may be an option at
    // runtime, so the emitted argv cannot be proven from that token. Destructured
    // parameters bind every pattern name.
    // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an unknown mapper token")
    const params = new Set<string>();
    for (const parameter of fn.parameters) bindingNames(parameter.name, params);
    return literalMapperList(emitted, proof, params, env);
  };
  // A mapper whose emitted argv stays opaque keeps the receiver's proof only when the whole
  // output is a direct imported-builder call, or a conditional / `??` / `||` whose every arm
  // is one. A local value — an identifier, a property, a table entry — is never dereferenced.
  // see scripts/lint-refusal-quality.next.test.ts ("fails closed on an opacity-proving table value")
  const directImportedCall = (node: ts.Expression): boolean => {
    const current = unwrapExpression(node);
    return ts.isCallExpression(current) && ts.isIdentifier(current.expression)
      && importedNames.has(current.expression.text) && !locallyBound(current.expression, current.expression.text);
  };
  const opaqueMapperOutput = (node: ts.Expression): boolean => {
    const current = unwrapExpression(node);
    if (ts.isConditionalExpression(current)) return opaqueMapperOutput(current.whenTrue) && opaqueMapperOutput(current.whenFalse);
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return opaqueMapperOutput(current.left) && opaqueMapperOutput(current.right);
    }
    return directImportedCall(current);
  };
  const mapperIsOpaque = (callback: ts.Expression): boolean => {
    const fn = mapperFunction(callback);
    const emitted = fn && mapperReturn(fn);
    return emitted ? opaqueMapperOutput(emitted) : false;
  };
  // A recognized builder call is recognized only by an unshadowed import name.
  // see scripts/lint-refusal-quality.ts (CONTINUATION_BUILDERS)
  const continuationBuilder = (node: ts.Expression): ContinuationBuilderName | undefined => {
    const current = unwrapExpression(node);
    if (!ts.isCallExpression(current) || !ts.isIdentifier(current.expression)) return undefined;
    const name = current.expression.text;
    if (!isContinuationBuilder(name)) return undefined;
    if (locallyBound(current.expression, name)) return undefined;
    return name;
  };
  // One argv: direct array literals whose tokens are proven and added to `entries`, or
  // such an arm pair. A nested array is a list of argv, not this single-argv position.
  // see scripts/lint-refusal-quality.next.test.ts ("validates the proven statusRead fallback and nested builder alternatives")
  const singleArgvPosition = (node: ts.Expression, env: ArgvEnv, proof: NextProof): boolean => {
    const current = unwrapExpression(node);
    if (ts.isConditionalExpression(current)) {
      // see scripts/lint-refusal-quality.next.test.ts ("validates the proven statusRead fallback and nested builder alternatives"):
      // every arm is validated; an unprovable arm fails the whole position.
      const yes = singleArgvPosition(current.whenTrue, env, proof);
      const no = singleArgvPosition(current.whenFalse, env, proof);
      return yes && no;
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      const left = singleArgvPosition(current.left, env, proof);
      const right = singleArgvPosition(current.right, env, proof);
      return left && right;
    }
    if (ts.isArrayLiteralExpression(current)) {
      if (current.elements.some((element) => ts.isSpreadElement(element) || ts.isArrayLiteralExpression(unwrapExpression(element)))) return false;
      const argvs = tokenLists(current, env, proof, true);
      if (argvs === undefined) return false;
      proof.entries.push(...argvs);
      return true;
    }
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments): a recognized builder
    // returns a list of argv, not one fallback argv.
    if (continuationBuilder(current) !== undefined) return false;
    // see scripts/lint-refusal-quality.ts (opaqueProducer): a genuinely imported leaf
    // stays opaque; a local or unknown arm fails closed.
    return opaqueProducer(current);
  };
  // `scopedNext`'s first argument is the list of argv; `statusRead`'s second is one
  // fallback argv. The identity argument is never traversed as argv.
  // see scripts/lint-refusal-quality.next.test.ts ("validates the proven statusRead fallback and nested builder alternatives")
  const validateBuilderArguments = (builder: ContinuationBuilderName, call: ts.CallExpression, env: ArgvEnv, proof: NextProof): void => {
    if (env.depth >= 6) {
      proof.defects.push(`next[] builder nesting is too deep (\`${call.getText(sf).slice(0, 80)}\`)`);
      return;
    }
    const inner: ArgvEnv = { ...env, depth: env.depth + 1 };
    if (builder === "scopedNext") {
      const list = call.arguments[0];
      if (list === undefined) {
        proof.defects.push(`next[] builder call has no emitted-set argument (\`${call.getText(sf).slice(0, 80)}\`)`);
        return;
      }
      // see packages/commands/src/families/navigation.ts (scopedNext maps each argv)
      nextValue(list, inner, proof);
      return;
    }
    const fallback = call.arguments[1];
    // A caller that names no resolved root must still publish one argv, so a
    // missing fallback would let statusRead emit an empty list the prover cannot
    // call non-empty. see packages/commands/src/families/navigation.ts (statusRead)
    if (fallback === undefined) {
      proof.defects.push(`next[] statusRead call has no fallback argument (\`${call.getText(sf).slice(0, 80)}\`)`);
      return;
    }
    // see packages/commands/src/families/navigation.ts (statusRead returns the fallback read)
    if (!singleArgvPosition(fallback, inner, proof)) {
      proof.defects.push(`next[] status fallback is not one argv (\`${fallback.getText(sf).slice(0, 80)}\`)`);
    }
    // A named root that does not resolve makes statusRead publish [], so the value is
    // non-empty only where the caller proved the length guard.
    // see packages/commands/src/families/navigation.ts (statusRead, namedHarness)
    if (env.nonEmptyStatusRead !== true) {
      proof.defects.push(`${STATUS_READ_EMPTY} (an unresolvable named root publishes none) (\`${call.getText(sf).slice(0, 80)}\`)`);
    }
  };
  // A list is directly non-empty when every arm is an array literal with a non-spread
  // element; nothing else (a call's returned list, a binding) establishes cardinality.
  // see scripts/lint-refusal-quality.test.ts ("rejects a builder-only spread as the whole output")
  const directNonEmptyList = (node: ts.Expression): boolean => {
    const current = unwrapExpression(node);
    if (ts.isConditionalExpression(current)) return directNonEmptyList(current.whenTrue) && directNonEmptyList(current.whenFalse);
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      return directNonEmptyList(current.left) && directNonEmptyList(current.right);
    }
    return ts.isArrayLiteralExpression(current) && current.elements.some((element) => !ts.isSpreadElement(element));
  };
  // The whole-next binding is proven only when its contents cannot have changed: the value is
  // a recognized builder's list and every use of the binding is a return, a `.length` read or
  // an argument to a recognized builder. A push/delete/assignment, an alias initializer, an
  // element access or another call's argument can change or leak the list, so it fails closed.
  // see scripts/lint-refusal-quality.test.ts ("fails closed on a mutated whole-next binding")
  const bindingContentsUnchanged = (name: string, declaration: ts.VariableDeclaration): boolean => {
    const ownerFunction = (node: ts.Node): ts.Node | undefined => {
      for (let current = node.parent; current; current = current.parent) if (ts.isFunctionLike(current)) return current;
      return undefined;
    };
    const owner = ownerFunction(declaration);
    const inOwner = (node: ts.Node): boolean => owner !== undefined && ownerFunction(node) === owner;
    // Captures resolve by ENCLOSING SCOPE, not by declaration order: a hoisted nested
    // function can return the binding before its `const` initializer appears.
    // see scripts/lint-refusal-quality.test.ts ("fails closed on an earlier-closure capture")
    const referencesBinding = (node: ts.Identifier): boolean => {
      for (let current = scopeByNode.get(node); current; current = current.parent) {
        const declarations = current.declarations.get(name);
        if (declarations?.includes(declaration)) return true;
        if (declarations || current.shadowNames.has(name) || current.functions.has(name)) return false;
      }
      return false;
    };
    let safe = true;
    const walk = (node: ts.Node): void => {
      if (!safe) return;
      if (ts.isIdentifier(node) && node.text === name) {
        if (referencesBinding(node)) {
          const parent = node.parent;
          const isDeclarationName = ts.isVariableDeclaration(parent) && parent.name === node;
          // The only permitted return is the owning function's whole-next return: a return
          // inside a nested function captures the list for a later mutation.
          // see scripts/lint-refusal-quality.test.ts ("fails closed on a captured whole-next binding")
          const isReturned = ts.isReturnStatement(parent) && parent.expression === node && inOwner(parent);
          // `read` as the alternate arm of `read.length === 0 ? undefined : read` is still a
          // return position: the enclosing conditional is the returned expression.
          // see scripts/lint-refusal-quality.next.test.ts ("accepts an immutable whole-next call binding")
          const conditionalArm = (ts.isConditionalExpression(parent) && (parent.whenTrue === node || parent.whenFalse === node))
            && ts.isReturnStatement(parent.parent) && parent.parent.expression === parent && inOwner(parent.parent);
          const isLengthRead = ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === "length";
          const isBuilderArgument = ts.isCallExpression(parent) && parent.arguments.includes(node)
            && continuationBuilder(parent) !== undefined && inOwner(parent);
          if (!isDeclarationName && !isReturned && !conditionalArm && !isLengthRead && !isBuilderArgument) safe = false;
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(declaration.getSourceFile());
    return safe;
  };
  // The empty-eliminating guard a caller writes over a builder's list:
  // `read.length === 0 ? undefined : read`. Only the non-nullish arm is protected.
  // see scripts/lint-refusal-quality.next.test.ts ("accepts an immutable whole-next call binding")
  const lengthGuard = (condition: ts.Expression): { name: string; emptyWhenTrue: boolean } | undefined => {
    const current = unwrapExpression(condition);
    if (!ts.isBinaryExpression(current)) return undefined;
    const operator = current.operatorToken.kind;
    if (operator !== ts.SyntaxKind.EqualsEqualsEqualsToken && operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return undefined;
    const isZero = (node: ts.Expression): boolean => {
      const value = unwrapExpression(node);
      return ts.isNumericLiteral(value) && value.text === "0";
    };
    const lengthOf = (node: ts.Expression): string | undefined => {
      const value = unwrapExpression(node);
      if (!ts.isPropertyAccessExpression(value) || value.name.text !== "length") return undefined;
      const root = unwrapExpression(value.expression);
      return ts.isIdentifier(root) ? root.text : undefined;
    };
    const left = lengthOf(current.left);
    const right = lengthOf(current.right);
    const name = left ?? right;
    if (name === undefined || (left !== undefined ? !isZero(current.right) : !isZero(current.left))) return undefined;
    return { name, emptyWhenTrue: operator === ts.SyntaxKind.EqualsEqualsEqualsToken };
  };
  const guardedArm = (env: ArgvEnv, name: string): ArgvEnv =>
    ({ ...env, guarded: new Set([...(env.guarded ?? []), name]) });
  const nextValue = (node: ts.Expression, env: ArgvEnv, proof: NextProof): void => {
    const current = unwrapExpression(node);
    if (isNullish(current)) return;
    if (ts.isArrayLiteralExpression(current)) {
      if (current.elements.length === 0) proof.defects.push("next[] is published as an empty array; omit next to publish no continuation");
      // An empty spread arm is lawful when another element guarantees at least one entry;
      // cardinality belongs to the complete output, not to each spread separately.
      // see scripts/lint-refusal-quality.next.test.ts ("accepts an empty spread arm beside a literal entry")
      let guaranteedEntries = false;
      const entryProof = (): NextProof => ({ entries: [], defects: [] });
      for (const element of current.elements) {
        if (ts.isSpreadElement(element)) {
          const spread = entryProof();
          nextValue(element.expression, env, spread);
          proof.entries.push(...spread.entries);
          // An empty arm inside a spread is cardinality, decided for the whole output; any
          // other spread defect is a shape defect this gate still fails closed on.
          // see scripts/lint-refusal-quality.next.test.ts ("accepts an empty spread arm beside a literal entry")
          const emptiness = (defect: string): boolean => defect.startsWith("next[] is published as an empty array")
            || defect.startsWith("next[] output can be empty (only spreads)");
          proof.defects.push(...spread.defects.filter((defect) => !emptiness(defect)));
          // Only a direct non-empty array literal proves the spread contributes an entry: an
          // opaque or potentially empty builder (`statusRead`) contributes none.
          // see scripts/lint-refusal-quality.test.ts ("rejects a builder-only spread as the whole output")
          if (directNonEmptyList(element.expression)) guaranteedEntries = true;
          continue;
        }
        guaranteedEntries = true;
        const argvs = tokenLists(element, env, proof, true);
        if (argvs === undefined) {
          // A direct imported builder is the sanctioned opaque entry; a union whose arms
          // are all opaque is not that builder, so it cannot be skipped whole.
          // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a wholly opaque union entry")
          if (!unionExpression(element) && opaqueProducer(element)) continue;
          proof.defects.push(`a next[] entry cannot be proven to be an argv array (\`${element.getText(sf).slice(0, 80)}\`)`);
          continue;
        }
        proof.entries.push(...argvs);
      }
      if (!guaranteedEntries && current.elements.some((element) => ts.isSpreadElement(element))) {
        proof.defects.push(`next[] output can be empty (only spreads) (\`${current.getText(sf).slice(0, 80)}\`)`);
      }
      return;
    }
    if (ts.isConditionalExpression(current)) {
      const guard = lengthGuard(current.condition);
      if (guard && guard.emptyWhenTrue && isNullish(current.whenTrue)) {
        nextValue(current.whenFalse, guardedArm(env, guard.name), proof);
        return;
      }
      if (guard && !guard.emptyWhenTrue && isNullish(current.whenFalse)) {
        nextValue(current.whenTrue, guardedArm(env, guard.name), proof);
        return;
      }
      nextValue(current.whenTrue, env, proof);
      nextValue(current.whenFalse, env, proof);
      return;
    }
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(current.operatorToken.kind)) {
      nextValue(current.left, env, proof); nextValue(current.right, env, proof);
      return;
    }
    if (ts.isIdentifier(current) && importedNames.has(current.text) && !locallyBound(current, current.text)) return;
    // A `const` binding of a recognized builder's list keeps that builder's proof when the
    // binding cannot have changed: `statusRead` is computed once and passed on. A local array
    // binding, any other call, or a mutated/aliased binding stays unprovable.
    // see scripts/lint-refusal-quality.next.test.ts ("accepts an immutable whole-next call binding")
    if (ts.isIdentifier(current)) {
      const resolved = resolveDeclaration(scopeByNode.get(current), current.text, current.getStart());
      const initializer = resolved?.declaration.initializer && unwrapExpression(resolved.declaration.initializer);
      if (resolved && initializer && continuationBuilder(initializer) !== undefined
        && (resolved.declaration.parent.flags & ts.NodeFlags.Const) !== 0
        && (writesByScope.get(resolved.owner)?.get(current.text) ?? []).length === 0
        && !env.seen.has(resolved.declaration)
        && bindingContentsUnchanged(current.text, resolved.declaration)) {
        nextValue(initializer, {
          ...env,
          seen: new Set(env.seen).add(resolved.declaration),
          nonEmptyStatusRead: env.guarded?.has(current.text) === true,
        }, proof);
        return;
      }
    }
    if (ts.isCallExpression(current)) {
      // A scoped builder maps each argv; a mapper returning a literal array builds the argv
      // itself. `flatMap` flattens one level, so its result is not a list of argv and this
      // gate cannot treat it as one.
      // see packages/commands/src/families/navigation.ts (scopedNext maps each argv)
      if (ts.isPropertyAccessExpression(current.expression) && ["map", "flatMap"].includes(current.expression.name.text)) {
        if (current.expression.name.text === "flatMap") {
          proof.defects.push(`next[] top-level flatMap flattens the argv list (\`${current.getText(sf).slice(0, 80)}\`)`);
          return;
        }
        const callback = current.arguments[0];
        const receiver = current.expression.expression;
        // The mapped result is empty exactly when the receiver is empty, whatever the
        // callback emits; proof of a non-empty receiver is required in both branches.
        // see scripts/lint-refusal-quality.next.test.ts ("does not validate an opaque mapper receiver as next[]")
        const nonEmpty = receiverNonEmpty(receiver, env);
        const receiverEmptiness = (): void => {
          // see scripts/lint-refusal-quality.next.test.ts ("does not validate an opaque mapper receiver as next[]"):
          // import opacity hides the argv contents, never the collection's cardinality.
          if (nonEmpty === false) proof.defects.push("next[] mapped continuation can be empty (empty receiver)");
          else if (nonEmpty === undefined) {
            proof.defects.push(`next[] nonempty output cannot be proven (\`${receiver.getText(sf).slice(0, 80)}\`)`);
          }
        };
        const mapped = callback ? literalMapperArgvs(callback, proof, env) : undefined;
        if (mapped !== undefined) {
          // see scripts/lint-refusal-quality.next.test.ts ("accounts for receiver emptiness in a mapped continuation")
          receiverEmptiness();
          proof.entries.push(...mapped);
          return;
        }
        // An unproven mapper must not inherit the receiver's shape: only an opaque
        // imported builder keeps that receiver proof.
        // see scripts/lint-refusal-quality.next.test.ts ("fails closed on a map it cannot prove")
        if (!callback || !mapperIsOpaque(callback)) {
          proof.defects.push(`next[] mapped output cannot be proven (\`${current.getText(sf).slice(0, 80)}\`)`);
          return;
        }
        // see scripts/lint-refusal-quality.next.test.ts ("does not validate an opaque mapper receiver as next[]"):
        // the emitted argv stays opaque and the receiver is never validated as `next[]`,
        // but the receiver's non-emptiness is still required: an empty list emits no argv.
        receiverEmptiness();
        return;
      }
      const callable = callableFor(current);
      if (callable && env.depth < 6) {
        const inner = callEnv(callable, env);
        for (const ret of callable.returns) {
          // see scripts/lint-refusal-quality.ts (collectReturnArms): a bare return is an
          // absent whole next arm; it publishes no continuation.
          if (ret !== undefined) nextValue(ret, inner, proof);
        }
        return;
      }
      // A recognized builder is validated by the role of each argument position; any
      // other call's output is its own value, which a single-file gate cannot enumerate.
      // see packages/commands/src/families/navigation.ts (scopedNext, statusRead)
      const builder = continuationBuilder(current);
      if (builder !== undefined) {
        validateBuilderArguments(builder, current, env, proof);
        return;
      }
      // see scripts/lint-refusal-quality.ts (opaqueProducer): a genuinely imported
      // builder leaf stays opaque; a local or unknown callee fails closed.
      if (opaqueProducer(current)) return;
      proof.defects.push(`next[] shape cannot be established (\`${current.getText(sf).slice(0, 80)}\`)`);
      return;
    }
    if (opaqueProducer(current)) return;
    proof.defects.push(`next[] shape cannot be established (\`${current.getText(sf).slice(0, 80)}\`)`);
  };

  const proof = nextProof();
  nextValue(node, { depth: 0, seen: new Set() }, proof);
  return proof;
}
const ALLOWLIST_CLASSES: Readonly<Record<string, true>> = {
  "missing-cause-code": true,
  "missing-recovery": true,
  "unreachable-recovery": true,
  "capability-unreachable": true,
};
export function validateAllowlistEntries(value: unknown): AllowlistEntry[] {
  if (!Array.isArray(value)) throw new Error("Allowlist must be a JSON array");
  const seen = new Set<string>();
  return value.map((raw, index) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`Allowlist entry ${index + 1} must be an object`);
    const entry = raw as Record<string, unknown>;
    for (const field of ["justification", "trackingIssue"] as const) {
      if (typeof entry[field] !== "string" || entry[field].trim() === "") throw new Error(`Allowlist entry ${index + 1} requires nonempty ${field}`);
    }
    if (typeof entry.signature !== "string") throw new Error(`Allowlist entry ${index + 1} requires a signature`);
    const parts = entry.signature.split(":");
    if (parts.length !== 3 || !ALLOWLIST_CLASSES[parts[0]!]) throw new Error(`Allowlist entry ${index + 1} has an invalid signature classification`);
    const [, file, digest] = parts;
    if (!file || file.startsWith("/") || file.includes("\\") || file.split("/").some((part) => part === "" || part === "." || part === "..") || !/^[a-f0-9]{12}$/.test(digest!)) {
      throw new Error(`Allowlist entry ${index + 1} signature must be <classification>:<repo-relative file>:<12-hex>`);
    }
    if (seen.has(entry.signature)) throw new Error(`Allowlist contains duplicate signature ${entry.signature}`);
    seen.add(entry.signature);
    const expectedCount = entry.expectedCount ?? 1;
    if (!Number.isSafeInteger(expectedCount) || (expectedCount as number) < 1) throw new Error(`Allowlist entry ${index + 1} expectedCount must be a positive integer`);
    return { signature: entry.signature, justification: (entry.justification as string).trim(), trackingIssue: (entry.trackingIssue as string).trim(), expectedCount: expectedCount as number };
  });
}
export function parseAllowlist(content: string): AllowlistEntry[] {
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch (error) { throw new Error(`Invalid allowlist JSON: ${error instanceof Error ? error.message : String(error)}`); }
  return validateAllowlistEntries(parsed);
}
function loadAllowlist(path: string): AllowlistEntry[] {
  if (!statSafe(path)) return [];
  return parseAllowlist(readFileSync(path, "utf8"));
}
function statSafe(path: string): boolean { try { return statSync(path).isFile(); } catch { return false; } }
export interface StaleAllowlistEntry { entry: AllowlistEntry; observedCount: number; }
export function applyAllowlist(findings: RefusalFinding[], entries: AllowlistEntry[], repoRoot: string): { findings: RefusalFinding[]; stale: StaleAllowlistEntry[]; used: AllowlistEntry[] } {
  const validated = validateAllowlistEntries(entries);
  const bySignature = new Map(validated.map((entry) => [entry.signature, entry]));
  const output: RefusalFinding[] = [];
  const matched = new Set<string>();
  const counts = new Map<string, number>();
  for (const finding of findings) {
    const repoFile = (isAbsolute(finding.file) ? relative(repoRoot, finding.file) : finding.file).split("\\").join("/");
    const signature = signatureFor(finding.classification, repoFile, finding.snippet);
    const entry = bySignature.get(signature);
    const count = counts.get(signature) ?? 0;
    counts.set(signature, count + 1);
    if (!entry || count >= (entry.expectedCount ?? 1)) { output.push(finding); continue; }
    matched.add(signature);
    output.push({ ...finding, classification: "allowlisted", reason: `${finding.classification}: ${finding.reason} Allowlisted: ${entry.justification} (${entry.trackingIssue}).` });
  }
  return {
    findings: output,
    stale: validated
      .filter((entry) => counts.get(entry.signature) !== entry.expectedCount)
      .map((entry) => ({ entry, observedCount: counts.get(entry.signature) ?? 0 })),
    used: validated.filter((entry) => matched.has(entry.signature)),
  };
}
export function formatStaleAllowlist(entries: readonly StaleAllowlistEntry[]): string {
  return entries.map(({ entry, observedCount }) => {
    const cause = observedCount === 0
      ? "no current finding matches this signature"
      : `the signature matches ${observedCount} finding(s) but the entry expects ${entry.expectedCount}`;
    const refresh = observedCount === 0
      ? "replace the signature with the current finding signature or delete the entry"
      : observedCount > entry.expectedCount
        ? `set expectedCount to the observed count (${observedCount}) after confirming the extra occurrence, or delete the entry`
        : `set expectedCount to the observed count (${observedCount}) after confirming the remaining occurrences, or delete the entry`;
    return `${entry.signature} tracked by ${entry.trackingIssue}: ${cause}, so the exemption is stale. Refresh: ${refresh}.`;
  }).join("\n");
}
export function countViolations(findings: RefusalFinding[]): number {
  return findings.filter((finding) => finding.classification !== "allowlisted" && finding.classification !== "manual-recovery").length;
}
export function exitCodeFor(findings: RefusalFinding[], stale: readonly StaleAllowlistEntry[]): 0 | 1 {
  return countViolations(findings) === 0 && stale.length === 0 ? 0 : 1;
}
function run(): number {
  const root = resolve(import.meta.dir, "..");
  const input = process.argv.slice(2);
  if (input.some((arg) => arg !== "--json")) { console.error("Usage: bun scripts/lint-refusal-quality.ts [--json]"); return 2; }
  try {
    const all: RefusalFinding[] = [];
    for (const dir of ["packages/engine/src", "packages/commands/src"]) for (const file of walkFiles(resolve(root, dir))) {
      const rel = relative(root, file).split("\\").join("/");
      all.push(...scanSource(readFileSync(file, "utf8"), rel));
    }
    const result = applyAllowlist(all, loadAllowlist(resolve(root, "scripts/lint-refusal-quality.allowlist.json")), root);
    if (input.includes("--json")) console.log(JSON.stringify({ findings: result.findings, staleAllowlist: result.stale, allowlist: result.used }, null, 2));
    else {
      for (const finding of result.findings) console.log(`${finding.file}:${finding.line}:${finding.column} ${finding.classification} ${finding.reason}\n  ${finding.snippet}`);
      if (result.used.length) console.log(`Allowlist (${result.used.length}):\n${JSON.stringify(result.used, null, 2)}`);
      if (result.stale.length) console.error(`Stale allowlist entries (refresh required):\n${formatStaleAllowlist(result.stale)}`);
      console.log(`Refusal-quality: ${countViolations(result.findings)} violations; ${result.findings.filter((finding) => finding.classification === "allowlisted").length} allowlisted`);
    }
    return exitCodeFor(result.findings, result.stale);
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); return 2; }
}
if (import.meta.main) process.exit(run());
