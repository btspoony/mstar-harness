/* PreToolUse(Bash) guard: blocks default-branch commits, bare force pushes,
 * irreversible destructive git commands, PR merges, and direct package publishes.
 * Non-sandbox boundary: this is a static-parse workflow gate, not a security sandbox.
 * Dynamic variable concatenation, arbitrary interpreter one-liners, and other computed
 * command forms remain the responsibility of host permissions, branch protection, and
 * npm OIDC/2FA (see SECURITY.md).
 * see skills/mstar-branch-worktree/SKILL.md */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { emitHookStatus } from "./rex-status.mjs";

type HookInput = {
  tool_name?: unknown;
  tool_input?: { command?: unknown } | null;
  cwd?: unknown;
};

type EnvEntry = { value: string; explicit: boolean };

type CwdEntry =
  | { resolved: string; prev: string | null; explicit: boolean; unresolved?: undefined }
  | { unresolved: string; prev: null; explicit: boolean; resolved?: undefined };

type ShellFrame = {
  cwds: CwdEntry[];
  preChain: CwdEntry[];
  orCarry: CwdEntry[];
  dirStack: CwdEntry[][];
  preDirStack: CwdEntry[][];
  shellEnv: Map<string, EnvEntry>;
};

type Segment = {
  env: Record<string, string>;
  envEntries: Map<string, EnvEntry>;
  prog: string;
  argv: string[];
  cwds: CwdEntry[];
};

type GitInvocation = {
  sub: string;
  cFlags: string[];
  gitDir: EnvEntry | undefined;
  workTree: EnvEntry | undefined;
  commonDir: EnvEntry | undefined;
  cwds: CwdEntry[];
  argv: string[];
  env: Record<string, string>;
};

type ShellEvent =
  | { kind: "segment"; tokens: string[] }
  | { kind: "sep"; sep: string }
  | { kind: "subshell-open" }
  | { kind: "subshell-close" };

type GitTarget =
  | { unresolvedReason: string; hasExplicit: boolean }
  | {
      cwd: string;
      gitEnv: Record<string, string>;
      hasExplicit: boolean;
      label: string;
      isWorkTreeCheck?: boolean;
      hasExplicitGitDir?: boolean;
      unresolvedReason?: undefined;
    };

function readStdinJson(): HookInput {
  try {
    const raw = fs.readFileSync(0, "utf8");
    if (!raw.trim()) return {};
    return JSON.parse(raw) as HookInput;
  } catch {
    return {};
  }
}

const STRIPPED_GIT_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
];

function buildGitEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of STRIPPED_GIT_ENV) delete env[key];
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function gitOut(args: string[], cwd: string, gitEnvOverrides: Record<string, string | undefined> = {}): string {
  return execFileSync("git", args, {
    cwd,
    env: buildGitEnv(gitEnvOverrides),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function deny(reason: string): never {
  emitHookStatus({ state: "blocked", kind: "permission" });
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    }),
  );
  process.exit(0);
}

// Global options that take their value as a separate token.
const VALUE_OPTS = new Set([
  "-c",
  "-C",
  "--exec-path",
  "--git-dir",
  "--namespace",
  "--super-prefix",
  "--shallow-file",
  "--work-tree",
]);

const ENV_ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
const AMBIENT_GIT_ENV_KEYS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"];
const AMBIENT_MSTAR_ENV_KEYS = [
  "MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT",
  "MSTAR_ALLOW_DESTRUCTIVE_GIT",
  "MSTAR_ALLOW_PR_MERGE",
  "MSTAR_ALLOW_PUBLISH",
  "MSTAR_BRANCH_GUARD",
];
const ENV_VALUE_OPTS = new Set([
  "--block-signal",
  "--default-signal",
  "--ignore-signal",
]);
const GH_API_VALUE_OPTS = new Set([
  "-H",
  "--header",
  "-f",
  "--raw-field",
  "-F",
  "--field",
  "-q",
  "--jq",
  "-t",
  "--template",
  "-p",
  "--preview",
  "--hostname",
  "--input",
  "--cache",
]);
const GH_API_SHORT_VALUE_OPTS = new Set(["H", "f", "F", "q", "t", "p"]);
const GH_LEADING_VALUE_OPTS = new Set(["-R", "--repo", ...GH_API_VALUE_OPTS]);
const GH_LEADING_SHORT_VALUE_OPTS = new Set(["R", ...GH_API_SHORT_VALUE_OPTS]);
const PNPM_VALUE_OPTS = new Set([
  "-C",
  "--dir",
  "-F",
  "--filter",
  "--workspace-concurrency",
  "--reporter",
  "--registry",
  "--tag",
  "--access",
  "--otp",
  "--userconfig",
  "--cache",
  "--loglevel",
]);
const YARN_VALUE_OPTS = new Set([
  "--cwd",
  "--registry",
  "--tag",
  "--access",
  "--otp",
  "--userconfig",
  "--cache",
  "--loglevel",
]);
const SHELL_PROGS: Record<string, true> = { sh: true, bash: true, zsh: true };
const WRAPPER_PROGS: Record<string, true> = {
  exec: true,
  nohup: true,
  timeout: true,
  nice: true,
  stdbuf: true,
};
const NPM_VALUE_OPTS = new Set([
  "-C",
  "--prefix",
  "-w",
  "--workspace",
  "--registry",
  "--tag",
  "--access",
  "--otp",
  "--userconfig",
  "--cache",
  "--loglevel",
]);
const BUN_VALUE_OPTS = new Set([
  "--cwd",
  "-c",
  "--config",
  "--env-file",
  "-r",
  "--preload",
  "--conditions",
  "--main-fields",
  "--extension-order",
  "--tsconfig-override",
  "--define",
  "--loader",
  "--origin",
  "--port",
]);
const PULL_MERGE_PATH_RE = /(?:^|\/)pulls\/\d+\/merge\/?(?:$|[?#])/;
const MERGE_SUFFIX_RE = /(?:^|\/)merge\/?(?:$|[?#])/;

function baseName(token: string): string {
  return token.replace(/^.*\//, "");
}

function isEnvEnabled(segmentEnv: Record<string, string>, name: string): boolean {
  return segmentEnv[name] === "1";
}

function createInitialShellEnv(): Map<string, EnvEntry> {
  const env = new Map<string, EnvEntry>();
  for (const key of AMBIENT_GIT_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) {
      env.set(key, { value, explicit: false });
    }
  }
  for (const key of AMBIENT_MSTAR_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) {
      env.set(key, { value, explicit: false });
    }
  }
  return env;
}

function entriesToEnvObject(entries: Map<string, EnvEntry>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, entry] of entries) {
    env[key] = entry.value;
  }
  return env;
}

function cloneDirStack(dirStack: CwdEntry[][]): CwdEntry[][] {
  return dirStack.map((entries) => entries.slice());
}

function applyDirOverrides(entries: CwdEntry[], dirs: string[]): CwdEntry[] {
  let next = entries.slice();
  for (const dir of dirs) {
    if (dir === "") {
      return [{ unresolved: "empty env -C directory", prev: null, explicit: true }];
    }
    const updated: CwdEntry[] = [];
    for (const entry of next) {
      if (entry.unresolved !== undefined) {
        updated.push({ unresolved: path.posix.join(entry.unresolved, dir), prev: null, explicit: true });
      } else {
        updated.push({ resolved: path.resolve(entry.resolved, dir), prev: entry.resolved, explicit: true });
      }
    }
    next = dedupCwds(updated);
  }
  return next;
}

function parseStackBuiltinArgs(args: string[]): { noCd: boolean; target: string | undefined; hasIndex: boolean } {
  let noCd = false;
  let parsingFlags = true;
  let target: string | undefined;
  let hasIndex = false;
  for (const arg of args) {
    if (parsingFlags && arg === "--") {
      parsingFlags = false;
      continue;
    }
    if (parsingFlags && arg === "-n") {
      noCd = true;
      continue;
    }
    if (parsingFlags && /^[+-]\d+$/.test(arg)) {
      hasIndex = true;
      continue;
    }
    target = arg;
    break;
  }
  return { noCd, target, hasIndex };
}

function splitShellWords(input: string): string[] {
  const words: string[] = [];
  let current = "";
  let hasWord = false;
  let quote: string | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      hasWord = true;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\") {
        const next = input[i + 1];
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
          i += 1;
        } else if (next !== "\n") {
          current += ch;
        }
        hasWord = true;
        continue;
      }
      if (ch === '"') quote = null;
      else current += ch;
      hasWord = true;
      continue;
    }
    if (ch === "\\") {
      const next = input[i + 1];
      if (next !== undefined) {
        if (next !== "\n") {
          current += next;
          hasWord = true;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasWord = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasWord) {
        words.push(current);
        current = "";
        hasWord = false;
      }
      continue;
    }
    current += ch;
    hasWord = true;
  }
  if (hasWord) words.push(current);
  return words;
}

function extractCommandSubstitutions(command: string): string[] {
  const found: string[] = [];
  let quote: string | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "'" && quote !== '"') {
      quote = "'";
      continue;
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"';
      continue;
    }
    if (quote === null && ch === "#" && (i === 0 || /[\s;|&(){}]/.test(command[i - 1]))) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i += 1;
      continue;
    }
    if (ch === "`") {
      let buffer = "";
      let j = i + 1;
      for (; j < command.length; j += 1) {
        const c = command[j];
        if (c === "\\" && j + 1 < command.length) {
          const next = command[j + 1];
          buffer += next === "`" || next === "$" || next === "\\" ? next : c + next;
          j += 1;
          continue;
        }
        if (c === "`") break;
        buffer += c;
      }
      found.push(buffer);
      i = j;
      continue;
    }
    if (ch === "$" && command[i + 1] === "(") {
      let j = i + 2;
      let depth = 1;
      let innerQuote: string | null = null;
      for (; j < command.length && depth > 0; j += 1) {
        const c = command[j];
        if (innerQuote === "'") {
          if (c === "'") innerQuote = null;
          continue;
        }
        if (c === "\\") {
          j += 1;
          continue;
        }
        if (innerQuote === '"') {
          if (c === '"') innerQuote = null;
          continue;
        }
        if (c === "'" || c === '"') {
          innerQuote = c;
          continue;
        }
        if (c === "(") depth += 1;
        else if (c === ")") depth -= 1;
      }
      if (depth === 0) found.push(command.slice(i + 2, j - 1));
      else found.push(command.slice(i + 2));
      i = j - 1;
    }
  }
  return found;
}

/* simplify: quote-aware shell segment splitter without variable/subshell expansion;
 * upgrade: adopt a shell parser if AST-level quoting or substitution rules become required. */
function splitShellSegments(command: string): ShellEvent[] {
  const events: ShellEvent[] = [];
  let tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  let hasToken = false;
  let inMagicPathspec = false;

  const flushToken = () => {
    if (hasToken) {
      tokens.push(current);
      current = "";
      hasToken = false;
    }
    inMagicPathspec = false;
  };

  const flushSegment = () => {
    flushToken();
    if (tokens.length > 0) {
      events.push({ kind: "segment", tokens });
      tokens = [];
    }
  };

  const flushSep = (sep: string) => {
    flushSegment();
    events.push({ kind: "sep", sep });
  };

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      hasToken = true;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\") {
        const next = command[i + 1];
        if (next === "\n") {
          i += 1;
          continue;
        }
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
          i += 1;
        } else {
          current += ch;
        }
        hasToken = true;
        continue;
      }
      if (ch === '"') quote = null;
      else current += ch;
      hasToken = true;
      continue;
    }
    if (ch === "\\") {
      const next = command[i + 1];
      if (next === "\n") {
        i += 1;
        continue;
      }
      if (next !== undefined) {
        current += next;
        hasToken = true;
        i += 1;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (ch === "#" && !hasToken) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i += 1;
      continue;
    }
    if (ch === "&" && command[i + 1] === "&") {
      flushSep("&&");
      i += 1;
      continue;
    }
    if (ch === "|" && command[i + 1] === "|") {
      flushSep("||");
      i += 1;
      continue;
    }
    if (ch === "(" && current === ":") {
      inMagicPathspec = true;
      current += ch;
      hasToken = true;
      continue;
    }
    if (ch === ")" && inMagicPathspec) {
      inMagicPathspec = false;
      current += ch;
      hasToken = true;
      continue;
    }
    if (ch === "(") {
      flushSegment();
      events.push({ kind: "subshell-open" });
      continue;
    }
    if (ch === ")") {
      flushSegment();
      events.push({ kind: "subshell-close" });
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "\n") {
      flushSep(ch);
      continue;
    }
    if (ch === "&" && command[i - 1] !== ">" && command[i - 1] !== "<" && command[i + 1] !== ">") {
      flushSep("&");
      continue;
    }
    if (/\s/.test(ch)) {
      flushToken();
      continue;
    }
    current += ch;
    hasToken = true;
  }
  flushSegment();
  return events;
}

function dedupCwds(entries: CwdEntry[]): CwdEntry[] {
  const byKey = new Map<string, CwdEntry>();
  for (const entry of entries) {
    const key = entry.unresolved !== undefined
      ? `U:${entry.unresolved}`
      : `R:${entry.resolved}|P:${entry.prev ?? ""}`;
    const existing = byKey.get(key);
    if (existing) {
      if (entry.explicit) existing.explicit = true;
      continue;
    }
    byKey.set(key, { ...entry });
  }
  return [...byKey.values()];
}

function resolveCdTarget(entries: CwdEntry[], args: string[], env: Record<string, string>): CwdEntry[] {
  let target: string | undefined;
  let parsingFlags = true;
  for (const arg of args) {
    if (parsingFlags && arg === "--") {
      parsingFlags = false;
      continue;
    }
    if (parsingFlags && arg.startsWith("-") && arg !== "-" && /^[LPe@]+$/.test(arg.slice(1))) {
      continue;
    }
    target = arg;
    break;
  }

  const home = env.HOME ?? process.env.HOME;
  if (target === undefined) {
    if (!home) return [{ unresolved: "$HOME", prev: null, explicit: true }];
    return [{ resolved: path.resolve(home), prev: null, explicit: true }];
  }
  if (target === "") {
    return [{ unresolved: "", prev: null, explicit: true }];
  }
  if (target === "-") {
    const next: CwdEntry[] = [];
    for (const entry of entries) {
      if (entry.unresolved !== undefined || !entry.prev) {
        next.push({ unresolved: "-", prev: null, explicit: true });
      } else {
        next.push({ resolved: entry.prev, prev: entry.resolved, explicit: true });
      }
    }
    return dedupCwds(next);
  }
  if (target === "~" || target.startsWith("~/")) {
    if (!home) return [{ unresolved: target, prev: null, explicit: true }];
    const expanded = target === "~" ? home : path.join(home, target.slice(2));
    return [{ resolved: path.resolve(expanded), prev: null, explicit: true }];
  }

  const next: CwdEntry[] = [];
  for (const entry of entries) {
    if (entry.unresolved !== undefined) {
      next.push({ unresolved: path.posix.join(entry.unresolved, target), prev: null, explicit: true });
    } else {
      next.push({ resolved: path.resolve(entry.resolved, target), prev: entry.resolved, explicit: true });
    }
  }
  return dedupCwds(next);
}

function parseSegments(
  command: string,
  initialCwd: string,
  inheritedEnv?: Map<string, EnvEntry>,
): Segment[] {
  const parsed: Segment[] = [];
  const initialEntry: CwdEntry = { resolved: path.resolve(initialCwd), prev: null, explicit: false };
  let frame: ShellFrame = {
    cwds: [initialEntry],
    preChain: [initialEntry],
    orCarry: [],
    dirStack: [],
    preDirStack: [],
    shellEnv: inheritedEnv ? new Map(inheritedEnv) : createInitialShellEnv(),
  };
  const stack: ShellFrame[] = [];

  for (const event of splitShellSegments(command)) {
    if (event.kind === "subshell-open") {
      stack.push({
        cwds: frame.cwds.slice(),
        preChain: frame.preChain.slice(),
        orCarry: frame.orCarry.slice(),
        dirStack: cloneDirStack(frame.dirStack),
        preDirStack: cloneDirStack(frame.preDirStack),
        shellEnv: new Map(frame.shellEnv),
      });
      continue;
    }
    if (event.kind === "subshell-close") {
      const previous = stack.pop();
      if (previous !== undefined) frame = previous;
      continue;
    }
    if (event.kind === "sep") {
      if (event.sep === "||") {
        const explicitLeft = frame.cwds.filter((entry) => entry.explicit);
        frame.orCarry = dedupCwds([...frame.orCarry, ...explicitLeft]);
        frame.cwds = frame.preChain.slice();
        frame.dirStack = cloneDirStack(frame.preDirStack);
      } else if (event.sep === ";" || event.sep === "\n" || event.sep === "&") {
        frame.cwds = dedupCwds([...frame.cwds, ...frame.orCarry]);
        frame.orCarry = [];
        frame.preChain = frame.cwds.slice();
        frame.preDirStack = cloneDirStack(frame.dirStack);
      }
      continue;
    }

    const tokens = event.tokens;
    const curEnv = new Map(frame.shellEnv);
    let i = 0;
    while (i < tokens.length && (tokens[i] === "{" || tokens[i] === "}")) {
      i += 1;
    }
    while (i < tokens.length) {
      const match = ENV_ASSIGN_RE.exec(tokens[i]);
      if (!match) break;
      curEnv.set(match[1], { value: match[2], explicit: true });
      i += 1;
    }
    if (i >= tokens.length) continue;

    if (tokens[i] === "export") {
      for (let j = i + 1; j < tokens.length; j += 1) {
        if (tokens[j] === "--" || tokens[j].startsWith("-")) continue;
        const match = ENV_ASSIGN_RE.exec(tokens[j]);
        if (match) frame.shellEnv.set(match[1], { value: match[2], explicit: true });
      }
      continue;
    }

    if (tokens[i] === "unset") {
      let functionsOnly = false;
      let variablesFlag = false;
      let parsingFlags = true;
      for (let j = i + 1; j < tokens.length; j += 1) {
        const arg = tokens[j];
        if (parsingFlags && arg === "--") {
          parsingFlags = false;
          continue;
        }
        if (parsingFlags && arg.startsWith("-") && arg.length > 1) {
          if (arg.includes("f")) functionsOnly = true;
          if (arg.includes("v")) variablesFlag = true;
          continue;
        }
        if (!functionsOnly || variablesFlag) {
          frame.shellEnv.delete(arg);
        }
      }
      continue;
    }

    const envChdirs: string[] = [];
    let envUsed = false;
    while (i < tokens.length) {
      const name = baseName(tokens[i]);
      if (name === "env") {
        envUsed = true;
        i += 1;
        let expandedSplit = false;
        const expandEnvSplit = (value: string, consumed: number): void => {
          const quoteRest = (token: string): string => `'${token.replace(/'/g, `'\\''`)}'`;
          const rest = tokens.slice(i + consumed).map(quoteRest);
          const inner = [value, ...rest].filter((part) => part !== "").join(" ");
          const baseCwds = dedupCwds([...frame.cwds, ...frame.orCarry]);
          const nestedCwds = envChdirs.length > 0 ? applyDirOverrides(baseCwds, envChdirs) : baseCwds;
          const nestedCwd = nestedCwds.find((entry) => entry.unresolved === undefined)?.resolved ?? initialCwd;
          parsed.push(...parseSegments(inner, nestedCwd, curEnv));
          expandedSplit = true;
        };
        while (i < tokens.length && tokens[i].startsWith("-")) {
          const opt = tokens[i];
          if (opt === "--") {
            i += 1;
            break;
          }
          if (opt === "-" || opt === "--ignore-environment") {
            curEnv.clear();
            i += 1;
            continue;
          }
          if (opt === "--unset") {
            if (i + 1 < tokens.length && tokens[i + 1]) curEnv.delete(tokens[i + 1]);
            i += 2;
            continue;
          }
          if (opt.startsWith("--unset=")) {
            const varName = opt.slice("--unset=".length);
            if (varName) curEnv.delete(varName);
            i += 1;
            continue;
          }
          if (opt === "--chdir") {
            envChdirs.push(tokens[i + 1] ?? "");
            i += 2;
            continue;
          }
          if (opt.startsWith("--chdir=")) {
            envChdirs.push(opt.slice("--chdir=".length));
            i += 1;
            continue;
          }
          if (opt === "-S" || opt === "--split-string") {
            expandEnvSplit(tokens[i + 1] ?? "", 2);
            break;
          }
          if (opt.startsWith("--split-string=")) {
            expandEnvSplit(opt.slice("--split-string=".length), 1);
            break;
          }
          if (ENV_VALUE_OPTS.has(opt)) {
            i += 2;
            continue;
          }
          if (!opt.startsWith("--") && opt.length > 1) {
            for (let k = 1; k < opt.length; k += 1) {
              const ch = opt[k];
              if (ch === "i") {
                curEnv.clear();
              } else if (ch === "u") {
                const rest = opt.slice(k + 1);
                if (rest) {
                  curEnv.delete(rest);
                } else {
                  if (i + 1 < tokens.length && tokens[i + 1]) curEnv.delete(tokens[i + 1]);
                  i += 1;
                }
                break;
              } else if (ch === "C") {
                const rest = opt.slice(k + 1);
                if (rest) {
                  envChdirs.push(rest);
                } else {
                  envChdirs.push(tokens[i + 1] ?? "");
                  i += 1;
                }
                break;
              } else if (ch === "S") {
                const rest = opt.slice(k + 1);
                if (rest) expandEnvSplit(rest, 1);
                else expandEnvSplit(tokens[i + 1] ?? "", 2);
                break;
              }
            }
            if (expandedSplit) break;
            i += 1;
            continue;
          }
          i += 1;
        }
        if (expandedSplit) {
          i = tokens.length;
          continue;
        }
        while (i < tokens.length) {
          const match = ENV_ASSIGN_RE.exec(tokens[i]);
          if (!match) break;
          curEnv.set(match[1], { value: match[2], explicit: true });
          i += 1;
        }
        continue;
      }
      if (name === "command") {
        let j = i + 1;
        let lookupOnly = false;
        while (j < tokens.length && tokens[j].startsWith("-")) {
          const opt = tokens[j];
          if (opt === "--") {
            j += 1;
            break;
          }
          if (opt.includes("v") || opt.includes("V")) {
            lookupOnly = true;
            break;
          }
          j += 1;
        }
        if (lookupOnly) break;
        i = j;
        continue;
      }
      if (WRAPPER_PROGS[name]) {
        i = skipWrapperArgs(name, tokens, i + 1);
        continue;
      }
      break;
    }

    if (i >= tokens.length || !tokens[i]) continue;
    const env = entriesToEnvObject(curEnv);
    const prog = baseName(tokens[i]);
    if (!envUsed && prog === "cd") {
      frame.cwds = resolveCdTarget(frame.cwds, tokens.slice(i + 1), env);
      continue;
    }
    if (!envUsed && prog === "pushd") {
      const { noCd, target, hasIndex } = parseStackBuiltinArgs(tokens.slice(i + 1));
      if (hasIndex) {
        if (!noCd) {
          frame.cwds = [{ unresolved: "pushd index", prev: null, explicit: true }];
        }
        continue;
      }
      if (target === undefined) {
        if (frame.dirStack.length > 0 && !noCd) {
          const top = frame.dirStack.pop()!;
          frame.dirStack.push(frame.cwds.slice());
          frame.cwds = top.map((entry) => ({ ...entry, explicit: true }));
        }
        continue;
      }
      const nextCwds = resolveCdTarget(frame.cwds, [target], env);
      if (noCd) {
        frame.dirStack.push(nextCwds);
      } else {
        frame.dirStack.push(frame.cwds.slice());
        frame.cwds = nextCwds;
      }
      continue;
    }
    if (!envUsed && prog === "popd") {
      const { noCd, hasIndex } = parseStackBuiltinArgs(tokens.slice(i + 1));
      if (hasIndex) {
        if (!noCd) {
          frame.cwds = [{ unresolved: "popd index", prev: null, explicit: true }];
        }
        continue;
      }
      if (frame.dirStack.length === 0) {
        if (!noCd) {
          frame.cwds = [{ unresolved: "popd", prev: null, explicit: true }];
        }
        continue;
      }
      const popped = frame.dirStack.pop()!;
      if (!noCd) {
        frame.cwds = popped.slice();
      }
      continue;
    }
    if (env.MSTAR_BRANCH_GUARD === "off") continue;
    const baseCwds = dedupCwds([...frame.cwds, ...frame.orCarry]);
    const cwds = envChdirs.length > 0 ? applyDirOverrides(baseCwds, envChdirs) : baseCwds;
    if (SHELL_PROGS[prog]) {
      const nested = extractShellCCommand(tokens.slice(i));
      if (nested !== null) {
        const nestedCwd = cwds.find((entry) => entry.unresolved === undefined)?.resolved ?? initialCwd;
        parsed.push(...parseSegments(nested, nestedCwd, curEnv));
      }
      continue;
    }
    if (prog === "eval") {
      const args = tokens.slice(i + 1);
      if (args[0] === "--") args.shift();
      const inner = args.join(" ");
      if (inner.trim()) {
        const nestedCwd = cwds.find((entry) => entry.unresolved === undefined)?.resolved ?? initialCwd;
        parsed.push(...parseSegments(inner, nestedCwd, curEnv));
      }
      continue;
    }
    parsed.push({
      env,
      envEntries: curEnv,
      prog,
      argv: tokens.slice(i),
      cwds,
    });
  }
  for (const inner of extractCommandSubstitutions(command)) {
    if (!inner.trim()) continue;
    parsed.push(...parseSegments(inner, initialCwd, frame.shellEnv));
  }
  return parsed;
}

function skipWrapperArgs(prog: string, tokens: string[], start: number): number {
  let i = start;
  while (i < tokens.length && tokens[i].startsWith("-")) {
    const opt = tokens[i];
    if (opt === "--") return i + 1;
    if (prog === "exec") {
      if (opt === "-a") {
        i += 2;
        continue;
      }
      if (!/^-[cl]+$/.test(opt)) return i;
      i += 1;
      continue;
    }
    if (prog === "timeout") {
      if (opt === "-s" || opt === "--signal" || opt === "-k" || opt === "--kill-after") {
        i += 2;
        continue;
      }
      if (opt.startsWith("--signal=") || opt.startsWith("--kill-after=") || /^-s.+|^-k.+/.test(opt)) {
        i += 1;
        continue;
      }
      if (opt === "--preserve-status" || opt === "--foreground" || opt === "-v" || opt === "--verbose") {
        i += 1;
        continue;
      }
      return i;
    }
    if (prog === "nice") {
      if (opt === "-n" || opt === "--adjustment") {
        i += 2;
        continue;
      }
      if (opt.startsWith("-n") || opt.startsWith("--adjustment=")) {
        i += 1;
        continue;
      }
      return i;
    }
    if (prog === "stdbuf") {
      if (opt === "-i" || opt === "-o" || opt === "-e" || opt === "--input" || opt === "--output" || opt === "--error") {
        i += 2;
        continue;
      }
      if (/^--(input|output|error)=/.test(opt) || /^-(i|o|e).+/.test(opt)) {
        i += 1;
        continue;
      }
      return i;
    }
    return i;
  }
  if (prog === "timeout" && i < tokens.length) i += 1;
  if (prog === "nice" && i < tokens.length && /^-?\d+$/.test(tokens[i])) i += 1;
  return i;
}

function extractShellCCommand(argv: string[]): string | null {
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") return null;
    if (token === "-c" || token === "--command") {
      return argv[i + 1] ?? null;
    }
    if (token === "-o" || token === "+o" || token === "-O" || token === "+O" || token === "--rcfile" || token === "--init-file") {
      i += 1;
      continue;
    }
    if (token.startsWith("--")) {
      if (token.startsWith("--rcfile=") || token.startsWith("--init-file=")) continue;
      return null;
    }
    if (/^[+-]/.test(token) && token.length > 1) {
      const body = token.slice(1);
      const cIndex = body.indexOf("c");
      if (cIndex !== -1) {
        const rest = body.slice(cIndex + 1);
        if (rest === "") return argv[i + 1] ?? null;
        if (/^[A-Za-z]+$/.test(rest) && i + 1 < argv.length) return argv[i + 1] ?? null;
        return rest;
      }
      if (/[oO]$/.test(body)) i += 1;
      continue;
    }
    return null;
  }
  return null;
}

function analyzeGitSegment(segment: Segment): GitInvocation | null {
  const tokens = segment.argv;
  let sub: string | null = null;
  let subIndex = -1;
  const cFlags: string[] = [];
  let gitDir: string | undefined;
  let workTree: string | undefined;
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token.startsWith("-")) {
      sub = token;
      subIndex = i;
      break;
    }
    if (token === "-C") {
      cFlags.push(tokens[i + 1] ?? "");
      i += 1;
    } else if (token.startsWith("-C") && token.length > 2) {
      cFlags.push(token.slice(2));
    } else if (token === "--git-dir") {
      gitDir = tokens[i + 1] ?? "";
      i += 1;
    } else if (token.startsWith("--git-dir=")) {
      gitDir = token.slice("--git-dir=".length);
    } else if (token === "--work-tree") {
      workTree = tokens[i + 1] ?? "";
      i += 1;
    } else if (token.startsWith("--work-tree=")) {
      workTree = token.slice("--work-tree=".length);
    } else if (token === "-c") {
      i += 1;
    } else if (token.startsWith("-c") && token.length > 2) {
      continue;
    } else if (VALUE_OPTS.has(token)) {
      i += 1;
    }
  }
  if (!sub) return null;
  return {
    sub,
    cFlags,
    gitDir: gitDir !== undefined ? { value: gitDir, explicit: true } : segment.envEntries.get("GIT_DIR"),
    workTree: workTree !== undefined ? { value: workTree, explicit: true } : segment.envEntries.get("GIT_WORK_TREE"),
    commonDir: segment.envEntries.get("GIT_COMMON_DIR"),
    cwds: segment.cwds,
    argv: tokens.slice(subIndex),
    env: segment.env,
  };
}

function describeGitTarget(effCwd: string, gitEnv: Record<string, string>): string {
  const parts = [`cwd ${effCwd}`];
  if (gitEnv.GIT_DIR !== undefined) parts.push(`GIT_DIR=${gitEnv.GIT_DIR}`);
  if (gitEnv.GIT_WORK_TREE !== undefined) parts.push(`GIT_WORK_TREE=${gitEnv.GIT_WORK_TREE}`);
  if (gitEnv.GIT_COMMON_DIR !== undefined) parts.push(`GIT_COMMON_DIR=${gitEnv.GIT_COMMON_DIR}`);
  return parts.join(", ");
}

function buildGitTargets(inv: GitInvocation): GitTarget[] {
  const targets: GitTarget[] = [];
  const hasAnyExplicitEnv = Boolean(
    inv.gitDir?.explicit || inv.workTree?.explicit || inv.commonDir?.explicit,
  );
  const hasAnyAmbientEnv = Boolean(
    (inv.gitDir && !inv.gitDir.explicit) ||
    (inv.workTree && !inv.workTree.explicit) ||
    (inv.commonDir && !inv.commonDir.explicit),
  );
  for (const cwdEntry of inv.cwds) {
    const hasExplicit = cwdEntry.explicit || inv.cFlags.length > 0 || hasAnyExplicitEnv;
    if (cwdEntry.unresolved !== undefined) {
      targets.push({
        unresolvedReason: `working directory ${JSON.stringify(cwdEntry.unresolved)}`,
        hasExplicit: true,
      });
      continue;
    }
    let effCwd = cwdEntry.resolved;
    let badCFlag = false;
    for (const cFlag of inv.cFlags) {
      if (cFlag === "") {
        targets.push({ unresolvedReason: "empty -C directory", hasExplicit: true });
        badCFlag = true;
        break;
      }
      effCwd = path.resolve(effCwd, cFlag);
    }
    if (badCFlag) continue;

    const gitEnv: Record<string, string> = {};
    const explicitOnlyGitEnv: Record<string, string> = {};
    if (inv.gitDir !== undefined) {
      if (inv.gitDir.value === "") {
        if (inv.gitDir.explicit) {
          targets.push({ unresolvedReason: "empty git-dir", hasExplicit: true });
          continue;
        }
      } else {
        const resolved = path.resolve(effCwd, inv.gitDir.value);
        gitEnv.GIT_DIR = resolved;
        if (inv.gitDir.explicit) explicitOnlyGitEnv.GIT_DIR = resolved;
      }
    }
    if (inv.workTree !== undefined) {
      if (inv.workTree.value === "") {
        if (inv.workTree.explicit) {
          targets.push({ unresolvedReason: "empty work-tree", hasExplicit: true });
          continue;
        }
      } else {
        const resolved = path.resolve(effCwd, inv.workTree.value);
        gitEnv.GIT_WORK_TREE = resolved;
        if (inv.workTree.explicit) explicitOnlyGitEnv.GIT_WORK_TREE = resolved;
      }
    }
    if (inv.commonDir !== undefined) {
      if (inv.commonDir.value === "") {
        if (inv.commonDir.explicit) {
          targets.push({ unresolvedReason: "empty GIT_COMMON_DIR", hasExplicit: true });
          continue;
        }
      } else {
        const resolved = path.resolve(effCwd, inv.commonDir.value);
        gitEnv.GIT_COMMON_DIR = resolved;
        if (inv.commonDir.explicit) explicitOnlyGitEnv.GIT_COMMON_DIR = resolved;
      }
    }

    targets.push({
      cwd: effCwd,
      gitEnv,
      hasExplicit,
      label: describeGitTarget(effCwd, gitEnv),
    });

    if (gitEnv.GIT_WORK_TREE !== undefined && gitEnv.GIT_WORK_TREE !== effCwd) {
      targets.push({
        cwd: gitEnv.GIT_WORK_TREE,
        gitEnv: {},
        hasExplicit: Boolean(inv.workTree?.explicit),
        label: `work-tree ${gitEnv.GIT_WORK_TREE}`,
        isWorkTreeCheck: true,
        hasExplicitGitDir: Boolean(inv.gitDir?.explicit && gitEnv.GIT_DIR !== undefined),
      });
    }

    if (hasAnyAmbientEnv && Object.keys(gitEnv).length > Object.keys(explicitOnlyGitEnv).length) {
      targets.push({
        cwd: effCwd,
        gitEnv: explicitOnlyGitEnv,
        hasExplicit,
        label: describeGitTarget(effCwd, explicitOnlyGitEnv),
      });
    }
  }
  return targets;
}

function unresolvableTargetReason(verb: string, detail: string): string {
  const commitEscape = verb === "commit"
    ? "or \u2014 only with an explicit `Branch policy: direct on <branch>` decision \u2014 re-run with MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1 " +
      "(set it in the session environment, or prefix the command: `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1 <command>`), "
    : "";
  return (
    `Morning Star ${verb === "commit" ? "branch" : "push"} gate (mstar-branch-worktree): ` +
    `cannot verify the target repository/branch for \`git ${verb}\` (${detail}), so the command fails closed. ` +
    "Ensure the target path exists and is a valid git repository/worktree (or run from inside the intended feature worktree), " +
    commitEscape +
    "or disable this guard with MSTAR_BRANCH_GUARD=off."
  );
}

function destructiveGitReason(operation: string, safeAlternative: string): string {
  return (
    `Morning Star git guard (mstar-branch-worktree): ${operation} is blocked because it irreversibly discards local work. ` +
    `Safe alternative: ${safeAlternative}. ` +
    "If intentionally authorized, re-run with MSTAR_ALLOW_DESTRUCTIVE_GIT=1 " +
    "(in the session environment or prefixed to the command: MSTAR_ALLOW_DESTRUCTIVE_GIT=1 <command>), " +
    "or disable this guard with MSTAR_BRANCH_GUARD=off."
  );
}

function inspectDestructiveGit(inv: GitInvocation): string | null {
  const argv = inv.argv;
  if (inv.sub === "reset") {
    for (let i = 1; i < argv.length; i += 1) {
      if (argv[i] === "--") break;
      if (argv[i] === "--hard") {
        return destructiveGitReason(
          "git reset --hard",
          "use git stash push, git reset --soft, or git reset --mixed",
        );
      }
    }
    return null;
  }

  if (inv.sub === "checkout") {
    const args = argv.slice(1);
    if (args.includes("--")) {
      return destructiveGitReason(
        "git checkout -- <path>",
        "stash or commit changes first, or switch branches without '--' (for example git checkout -b <branch>)",
      );
    }
    if (args.includes("--help") || args.includes("-h")) return null;
    const checkoutValueOpts = new Set([
      "-b",
      "-B",
      "-U",
      "--orphan",
      "--conflict",
      "--pathspec-from-file",
      "--unified",
      "--inter-hunk-context",
    ]);
    const positionals = [];
    for (let i = 0; i < args.length; i += 1) {
      const token = args[i];
      if (token.startsWith("--")) {
        if (!token.includes("=") && checkoutValueOpts.has(token)) i += 1;
        continue;
      }
      if (token.startsWith("-") && token !== "-") {
        if (checkoutValueOpts.has(token)) i += 1;
        continue;
      }
      positionals.push(token);
    }
    const offending = positionals.find((tok) => {
      if (tok === ":/" || tok === ":/." || tok === ":/./") return true;
      let candidate = tok;
      if (candidate.startsWith(":/")) {
        candidate = candidate.slice(2);
      } else {
        const magic = /^:\(([^)]*)\)(.*)$/.exec(candidate);
        if (magic) {
          const attrs = magic[1].split(",").map((part) => part.trim());
          if (attrs.includes("top") && !attrs.includes("exclude")) {
            candidate = magic[2];
          }
        }
      }
      if (candidate === "") return true;
      const normalized = path.posix.normalize(candidate);
      return normalized === "." || normalized === "./" || normalized === ".." || normalized === "../";
    });
    if (offending !== undefined) {
      return destructiveGitReason(
        `git checkout ${offending}`,
        "stash or commit changes first, or switch branches without a working-tree pathspec (for example git checkout -b <branch>)",
      );
    }
    return null;
  }

  if (inv.sub === "restore") {
    let staged = false;
    let worktree = false;
    for (let i = 1; i < argv.length; i += 1) {
      const token = argv[i];
      if (token === "--") break;
      if (token === "--help" || token === "-h") return null;
      if (token === "--staged") {
        staged = true;
        continue;
      }
      if (token === "--no-staged") {
        staged = false;
        continue;
      }
      if (token === "--worktree") {
        worktree = true;
        continue;
      }
      if (token === "--no-worktree") {
        worktree = false;
        continue;
      }
      if (
        token === "--source" ||
        token === "--conflict" ||
        token === "--unified" ||
        token === "--inter-hunk-context" ||
        token === "--pathspec-from-file"
      ) {
        i += 1;
        continue;
      }
      if (token.startsWith("--")) continue;
      if (token.startsWith("-") && token !== "-") {
        for (let j = 1; j < token.length; j += 1) {
          const flag = token[j];
          if (flag === "h") return null;
          if (flag === "s" || flag === "U") {
            if (j === token.length - 1) i += 1;
            break;
          }
          if (flag === "S") staged = true;
          if (flag === "W") worktree = true;
        }
      }
    }
    if (worktree || !staged) {
      return destructiveGitReason(
        "git restore (working tree)",
        "stash or commit changes first, or unstage only with git restore --staged <path>",
      );
    }
    return null;
  }

  if (inv.sub === "stash") {
    if (argv[1] === "drop" || argv[1] === "clear") {
      return destructiveGitReason(
        `git stash ${argv[1]}`,
        "inspect saved stashes with git stash list / git stash show or apply without deleting via git stash apply",
      );
    }
    return null;
  }

  if (inv.sub === "clean") {
    let hasForce = false;
    let hasDryRun = false;
    for (let i = 1; i < argv.length; i += 1) {
      const token = argv[i];
      if (token === "--") break;
      if (token === "--force") {
        hasForce = true;
        continue;
      }
      if (token === "--dry-run") {
        hasDryRun = true;
        continue;
      }
      if (token === "--no-dry-run") {
        hasDryRun = false;
        continue;
      }
      if (token === "--exclude") {
        i += 1;
        continue;
      }
      if (token.startsWith("--")) continue;
      if (token.startsWith("-") && token !== "-") {
        for (let j = 1; j < token.length; j += 1) {
          const flag = token[j];
          if (flag === "e") {
            if (j === token.length - 1) i += 1;
            break;
          }
          if (flag === "f") hasForce = true;
          if (flag === "n") hasDryRun = true;
        }
      }
    }
    if (hasForce && !hasDryRun) {
      return destructiveGitReason(
        "git clean -f/--force",
        "preview untracked files first with git clean -n or git clean --dry-run",
      );
    }
    return null;
  }

  return null;
}

function prMergeReason(operation: string): string {
  return (
    `Morning Star PR merge guard (mstar-branch-worktree): ${operation} is blocked to prevent unauthorized merges. ` +
    "Safe alternative: inspect PR state with gh pr view / gh pr checks and verify merge-gate and policy authorization first. " +
    "If intentionally authorized, re-run with MSTAR_ALLOW_PR_MERGE=1 " +
    "(in the session environment or prefixed to the command: MSTAR_ALLOW_PR_MERGE=1 <command>), " +
    "or disable this guard with MSTAR_BRANCH_GUARD=off."
  );
}

function consumeGhFlag(
  args: string[],
  i: number,
  valueOpts: Set<string>,
  shortValueOpts: Set<string>,
): { nextIndex: number; method?: string } | null {
  const token = args[i];
  if (token === "--method") {
    return { nextIndex: i + 1, method: args[i + 1] ?? "" };
  }
  if (token.startsWith("--method=")) {
    return { nextIndex: i, method: token.slice("--method=".length) };
  }
  if (valueOpts.has(token)) {
    return { nextIndex: i + 1 };
  }
  if (token.startsWith("--")) return { nextIndex: i };
  if (token.startsWith("-") && token.length > 1) {
    const flags = token.slice(1);
    for (let j = 0; j < flags.length; j += 1) {
      const ch = flags[j];
      if (ch === "X") {
        if (j + 1 < flags.length) {
          const rest = flags.slice(j + 1);
          return { nextIndex: i, method: rest.startsWith("=") ? rest.slice(1) : rest };
        }
        if (i + 1 < args.length) {
          return { nextIndex: i + 1, method: args[i + 1] ?? "" };
        }
        return { nextIndex: i, method: "" };
      }
      if (shortValueOpts.has(ch)) {
        return { nextIndex: j + 1 === flags.length && i + 1 < args.length ? i + 1 : i };
      }
    }
    return { nextIndex: i };
  }
  return null;
}

function inspectGhMerge(segment: Segment): string | null {
  const args = segment.argv.slice(1);
  let sub: string | null = null;
  let subIndex = -1;
  let leadingMethod = "";

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--") break;
    const flag = consumeGhFlag(args, i, GH_LEADING_VALUE_OPTS, GH_LEADING_SHORT_VALUE_OPTS);
    if (flag) {
      if (flag.method !== undefined) leadingMethod = flag.method;
      i = flag.nextIndex;
      continue;
    }
    sub = args[i];
    subIndex = i;
    break;
  }

  if (sub === "pr") {
    for (let i = subIndex + 1; i < args.length; i += 1) {
      const token = args[i];
      if (token === "--") break;
      if (token === "-R" || token === "--repo") {
        i += 1;
        continue;
      }
      if (token.startsWith("-")) continue;
      if (token === "merge") return prMergeReason("gh pr merge");
      return null;
    }
    return null;
  }

  if (sub === "api") {
    let method = leadingMethod;
    const endpoints: string[] = [];
    for (let i = subIndex + 1; i < args.length; i += 1) {
      if (args[i] === "--") {
        endpoints.push(...args.slice(i + 1));
        break;
      }
      const flag = consumeGhFlag(args, i, GH_API_VALUE_OPTS, GH_API_SHORT_VALUE_OPTS);
      if (flag) {
        if (flag.method !== undefined) method = flag.method;
        i = flag.nextIndex;
        continue;
      }
      endpoints.push(args[i]);
    }
    const isPut = method.toUpperCase() === "PUT";
    for (const endpoint of endpoints) {
      if (PULL_MERGE_PATH_RE.test(endpoint) || (isPut && MERGE_SUFFIX_RE.test(endpoint))) {
        return prMergeReason(`gh api merge (${endpoint})`);
      }
    }
  }
  return null;
}

function inspectPublish(segment: Segment): string | null {
  const valueOpts =
    segment.prog === "npm"
      ? NPM_VALUE_OPTS
      : segment.prog === "pnpm"
        ? PNPM_VALUE_OPTS
        : segment.prog === "yarn"
          ? YARN_VALUE_OPTS
          : BUN_VALUE_OPTS;
  const args = segment.argv.slice(1);
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === "--") break;
    if (valueOpts.has(token)) {
      i += 1;
      continue;
    }
    if (token.startsWith("-")) continue;
    positionals.push(token);
  }
  const sub =
    segment.prog === "yarn" && positionals[0] === "npm" ? positionals[1] ?? null : positionals[0] ?? null;
  if (sub === "publish") {
    return (
      `Morning Star publish guard (mstar-branch-worktree): direct package publishing via \`${segment.prog} publish\` is blocked because the release workflow owns publishing. ` +
      "Safe alternative: preview package contents with `npm pack --dry-run` or prepare a release through the release workflow. " +
      "If intentionally authorized, re-run with MSTAR_ALLOW_PUBLISH=1 " +
      "(in the session environment or prefixed to the command: MSTAR_ALLOW_PUBLISH=1 <command>), " +
      "or disable this guard with MSTAR_BRANCH_GUARD=off."
    );
  }
  return null;
}

// Keep this table aligned with `git push -h`; unknown options fail closed so
// unfamiliar flag syntax cannot shift a forced refspec into the repository slot.
const PUSH_BOOLEAN_OPTS = new Set([
  "--verbose", "--no-verbose", "--quiet", "--no-quiet", "--all", "--no-all",
  "--branches", "--no-branches", "--mirror", "--no-mirror", "--delete", "--no-delete",
  "--tags", "--no-tags", "--dry-run", "--no-dry-run", "--porcelain", "--no-porcelain",
  "--force", "--force-if-includes", "--thin", "--no-thin", "--set-upstream",
  "--progress", "--no-progress", "--prune", "--no-prune", "--no-verify", "--verify",
  "--follow-tags", "--no-follow-tags", "--atomic", "--no-atomic", "--ipv4", "--ipv6",
  "--force-with-lease", "--no-force-with-lease", "--signed", "--no-signed",
  "--no-recurse-submodules", "--no-push-option",
]);
const PUSH_VALUE_OPTS = new Set([
  "--repo", "--receive-pack", "--exec", "--push-option", "--recurse-submodules",
]);
const PUSH_SHORT_BOOLEAN_OPTS = new Set(["q", "v", "n", "f", "u", "d", "4", "6"]);

/** Returns force/unclassifiable state after distinguishing options, repo, and refs. */
function inspectPush(invocation: GitInvocation): { force?: boolean; unknown?: string } {
  let repositorySeen = false;
  for (let i = 1; i < invocation.argv.length; i += 1) {
    const token = invocation.argv[i];
    if (token.startsWith("--")) {
      const equals = token.indexOf("=");
      const name = equals < 0 ? token : token.slice(0, equals);
      if (PUSH_BOOLEAN_OPTS.has(name)) {
        if (name === "--force") return { force: true };
        if (equals >= 0 && name !== "--force-with-lease" && name !== "--signed") {
          return { unknown: token };
        }
        continue;
      }
      if (PUSH_VALUE_OPTS.has(name)) {
        if (equals < 0) i += 1;
        if (name === "--repo") repositorySeen = true;
        continue;
      }
      return { unknown: token };
    }
    if (token.startsWith("-") && token !== "-") {
      for (let offset = 1; offset < token.length; offset += 1) {
        const flag = token[offset];
        if (flag === "f") return { force: true };
        if (flag === "o") {
          if (offset === token.length - 1) i += 1;
          break; // remainder, if any, is the option's inline value
        }
        if (!PUSH_SHORT_BOOLEAN_OPTS.has(flag)) return { unknown: token };
      }
      continue;
    }
    if (!repositorySeen) {
      repositorySeen = true;
      continue;
    }
    if (token.startsWith("+")) return { force: true };
  }
  return { force: false };
}

const input = await readStdinJson();
try {
  if (process.env.MSTAR_BRANCH_GUARD === "off") process.exit(0);
  if (input?.tool_name && input.tool_name !== "Bash") process.exit(0);

  const command = String(input?.tool_input?.command ?? "");
  if (!command) process.exit(0);

  const cwd = typeof input?.cwd === "string" && input.cwd ? input.cwd : process.cwd();
  const segments = parseSegments(command, cwd);
  const invocations: GitInvocation[] = [];

  for (const segment of segments) {
    if (segment.prog === "git") {
      const inv = analyzeGitSegment(segment);
      if (!inv) continue;
      if (!isEnvEnabled(segment.env, "MSTAR_ALLOW_DESTRUCTIVE_GIT")) {
        const destructiveReason = inspectDestructiveGit(inv);
        if (destructiveReason) deny(destructiveReason);
      }
      invocations.push(inv);
    } else if (segment.prog === "gh") {
      if (!isEnvEnabled(segment.env, "MSTAR_ALLOW_PR_MERGE")) {
        const mergeReason = inspectGhMerge(segment);
        if (mergeReason) deny(mergeReason);
      }
    } else if (
      segment.prog === "npm" ||
      segment.prog === "bun" ||
      segment.prog === "pnpm" ||
      segment.prog === "yarn"
    ) {
      if (!isEnvEnabled(segment.env, "MSTAR_ALLOW_PUBLISH")) {
        const publishReason = inspectPublish(segment);
        if (publishReason) deny(publishReason);
      }
    }
  }

  const commitInvocations = invocations.filter((inv) => inv.sub === "commit");
  const pushInvocations = invocations.filter((inv) => inv.sub === "push");
  if (commitInvocations.length === 0 && pushInvocations.length === 0) process.exit(0);

  for (const inv of commitInvocations) {
    if (isEnvEnabled(inv.env, "MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT")) continue;

    for (const target of buildGitTargets(inv)) {
      if (target.unresolvedReason !== undefined) {
        deny(unresolvableTargetReason("commit", target.unresolvedReason));
      }
      if (target.isWorkTreeCheck && target.hasExplicitGitDir && !fs.existsSync(target.cwd)) {
        deny(unresolvableTargetReason("commit", target.label));
      }

      try {
        gitOut(["rev-parse", "--absolute-git-dir"], target.cwd, target.gitEnv);
      } catch {
        if (target.isWorkTreeCheck && target.hasExplicitGitDir) continue;
        if (target.hasExplicit) {
          deny(unresolvableTargetReason("commit", target.label));
        }
        continue;
      }

      let branch = "";
      try {
        branch = gitOut(["rev-parse", "--abbrev-ref", "HEAD"], target.cwd, target.gitEnv);
      } catch {
        try {
          branch = gitOut(["symbolic-ref", "--short", "HEAD"], target.cwd, target.gitEnv);
        } catch {
          if (target.isWorkTreeCheck && target.hasExplicitGitDir) continue;
          if (target.hasExplicit) {
            deny(unresolvableTargetReason("commit", target.label));
          }
          continue;
        }
      }
      if (!branch || branch === "HEAD") continue;

      // symbolic-ref prints the fully qualified ref (refs/remotes/origin/main)
      let defaultBranch = "";
      try {
        defaultBranch = gitOut(
          ["symbolic-ref", "refs/remotes/origin/HEAD"],
          target.cwd,
          target.gitEnv,
        ).replace(/^refs\/remotes\/origin\//, "");
      } catch {
        defaultBranch = /^(main|master)$/.test(branch) ? branch : "";
      }
      if (defaultBranch && branch === defaultBranch) {
        deny(
          `Morning Star branch gate (mstar-branch-worktree): direct commits on the default protected branch \`${branch}\` are blocked. ` +
            `Work on a feature/working branch (e.g. \`git checkout -b feature/<slug>\`), or \u2014 only with an explicit ` +
            `\`Branch policy: direct on ${branch}\` decision \u2014 re-run with MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1 ` +
            `(set it in the session environment, or prefix the command: \`MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1 <command>\`).`,
        );
      }
    }
  }

  const pushResults = pushInvocations.map(inspectPush);
  const unknownPushOption = pushResults.find((result) => result.unknown);
  if (unknownPushOption) {
    deny(
      `Morning Star push gate (mstar-branch-worktree): cannot classify unknown git push option ${JSON.stringify(unknownPushOption.unknown)}. ` +
        "Re-run with recognized git push options; unknown option forms fail closed.",
    );
  }
  if (pushResults.some((result) => result.force)) {
    deny(
      "Morning Star push gate (mstar-branch-worktree): bare `git push --force` is blocked \u2014 history rewrites on pushed branches " +
        "must publish with `--force-with-lease=<branch>:<observed-oid>` after fetching the remote OID first " +
        "(disable the whole guard with MSTAR_BRANCH_GUARD=off only as a deliberate exception).",
    );
  }

  for (const inv of pushInvocations) {
    for (const target of buildGitTargets(inv)) {
      if (!target.hasExplicit) continue;
      if (target.unresolvedReason !== undefined) {
        deny(unresolvableTargetReason("push", target.unresolvedReason));
      }
      if (target.isWorkTreeCheck && target.hasExplicitGitDir && !fs.existsSync(target.cwd)) {
        deny(unresolvableTargetReason("push", target.label));
      }
      try {
        gitOut(["rev-parse", "--absolute-git-dir"], target.cwd, target.gitEnv);
      } catch {
        if (target.isWorkTreeCheck && target.hasExplicitGitDir) continue;
        deny(unresolvableTargetReason("push", target.label));
      }
    }
  }
} catch {
  // internal error — pass silently; the hook must never wedge a session
}
process.exit(0);
