import { getCommandDefinitions } from "../packages/commands/src/definitions";
import { inputFields } from "../packages/cli/src/schema-branches";
import { getCommandSchemas } from "../packages/commands/src/families/schema";

/** Retired CLI families and subcommands that no longer exist in the live grammar. */
export const RETIRED_CLI_COMMAND =
  /(?<![\w-])mstar(?:-harness)?\s+(?:status\s+validate|store\s+init|plan\s+(?:run|prepare|status|done|show|complete|bind)|workflow\b|session\b|persist\b|sdd\b|iteration\b)/g;

export interface CliGrammar {
  verbs: Set<string>;
  flagsByVerb: Map<string, Set<string>>;
  positionalsByVerb?: Map<string, readonly { key: string; required: boolean; variadic: boolean; choices?: readonly string[] }[]>;
  optionsByVerb?: Map<string, readonly { flags: readonly string[]; required: boolean; takesValue: boolean }[]>;
  booleanFlagsByVerb?: Map<string, ReadonlySet<string>>;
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

/**
 * see scripts/lint-refusal-quality.test.ts ("counts a required variadic positional as a required argument"):
 * parse one command's tokens against the grammar. `literal` marks an argv array that
 * was never prose: its tokens keep their exact spelling and its values are never read
 * as connectors, so no token can end the scan early and hide a later flag.
 */
export function commandFailure(tokens: readonly string[], literal: boolean, grammar: CliGrammar): string | undefined {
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
  // see scripts/lint-refusal-quality.test.ts ("counts a required variadic positional as a required argument"):
  // every required positional counts, so omitting it is not executable.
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
