#!/usr/bin/env node
/* PreToolUse(Bash) guard: blocks default-branch commits, bare force pushes,
 * irreversible destructive git commands, PR merges, and direct package publishes.
 * see skills/mstar-branch-worktree/SKILL.md */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// see scripts/package-qoder-plugin.ts: copied standalone without hooks/src/, so emitHookStatus stays inlined until scripts/build-zcode-hooks.ts bundles git-guard.mjs.
function emitHookStatus(update) {
  if (!process.env.REX_BLOCK || process.env.MSTAR_REX_STATUS === "0" || process.env.MSTAR_REX_STATUS === "off") return;
  const pairs = ["id=mstar/hook", "app=mstar", `state=${update.state}`];
  if (update.state === "blocked" && update.kind !== undefined) pairs.push(`kind=${update.kind}`);
  const payload = `\x1b]7501;${pairs.join(":")}\x1b\\`;
  let fd;
  try {
    fd = fs.openSync("/dev/tty", "w");
  } catch {
    fd = undefined;
  }
  if (fd !== undefined) {
    try {
      fs.writeSync(fd, payload);
    } catch {
    } finally {
      try { fs.closeSync(fd); } catch {}
    }
    return;
  }
  if (process.stderr.isTTY === true) {
    try { process.stderr.write(payload); } catch {}
  }
}

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, "utf8");
    if (!raw.trim()) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function gitOut(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function deny(reason) {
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
const ENV_VALUE_OPTS = new Set([
  "-u",
  "--unset",
  "-C",
  "--chdir",
  "-S",
  "--split-string",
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

function baseName(token) {
  return token.replace(/^.*\//, "");
}

function isEnvEnabled(segmentEnv, name) {
  return process.env[name] === "1" || segmentEnv[name] === "1";
}

/* simplify: quote-aware shell segment splitter without variable/subshell expansion;
 * upgrade: adopt a shell parser if AST-level quoting or substitution rules become required. */
function splitShellSegments(command) {
  const segments = [];
  let tokens = [];
  let current = "";
  let quote = null;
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
      segments.push(tokens);
      tokens = [];
    }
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
    if ((ch === "&" && command[i + 1] === "&") || (ch === "|" && command[i + 1] === "|")) {
      flushSegment();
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
    if (ch === ";" || ch === "|" || ch === "\n" || ch === "(" || ch === ")") {
      flushSegment();
      continue;
    }
    if (ch === "&" && command[i - 1] !== ">" && command[i - 1] !== "<" && command[i + 1] !== ">") {
      flushSegment();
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
  return segments;
}

function parseSegments(command) {
  const parsed = [];
  const shellEnv = new Map();

  for (const tokens of splitShellSegments(command)) {
    const localEnv = {};
    let i = 0;
    while (i < tokens.length) {
      const match = ENV_ASSIGN_RE.exec(tokens[i]);
      if (!match) break;
      localEnv[match[1]] = match[2];
      i += 1;
    }
    if (i >= tokens.length) continue;

    if (tokens[i] === "export") {
      for (let j = i + 1; j < tokens.length; j += 1) {
        if (tokens[j] === "--" || tokens[j].startsWith("-")) continue;
        const match = ENV_ASSIGN_RE.exec(tokens[j]);
        if (match) shellEnv.set(match[1], match[2]);
      }
      continue;
    }

    while (i < tokens.length) {
      const name = baseName(tokens[i]);
      if (name === "env") {
        i += 1;
        while (i < tokens.length && tokens[i].startsWith("-")) {
          const opt = tokens[i];
          if (opt === "--") {
            i += 1;
            break;
          }
          if (ENV_VALUE_OPTS.has(opt)) i += 2;
          else i += 1;
        }
        while (i < tokens.length) {
          const match = ENV_ASSIGN_RE.exec(tokens[i]);
          if (!match) break;
          localEnv[match[1]] = match[2];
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
      break;
    }

    if (i >= tokens.length || !tokens[i]) continue;
    const env = { ...Object.fromEntries(shellEnv), ...localEnv };
    if (env.MSTAR_BRANCH_GUARD === "off") continue;
    parsed.push({ env, prog: baseName(tokens[i]), argv: tokens.slice(i) });
  }
  return parsed;
}

function analyzeGitSegment(segment) {
  const tokens = segment.argv;
  let sub = null;
  let subIndex = -1;
  let dirHint;
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token.startsWith("-")) {
      sub = token;
      subIndex = i;
      break;
    }
    if ((token === "-C" || token === "--work-tree" || token === "--git-dir") && tokens[i + 1] && !tokens[i + 1].startsWith("-")) {
      dirHint = tokens[i + 1];
      i += 1;
    } else if (VALUE_OPTS.has(token)) {
      i += 1;
    }
  }
  if (!sub) return null;
  return { sub, dirHint, argv: tokens.slice(subIndex), env: segment.env };
}

function destructiveGitReason(operation, safeAlternative) {
  return (
    `Morning Star git guard (mstar-branch-worktree): ${operation} is blocked because it irreversibly discards local work. ` +
    `Safe alternative: ${safeAlternative}. ` +
    "If intentionally authorized, re-run with MSTAR_ALLOW_DESTRUCTIVE_GIT=1 " +
    "(in the session environment or prefixed to the command: MSTAR_ALLOW_DESTRUCTIVE_GIT=1 <command>), " +
    "or disable this guard with MSTAR_BRANCH_GUARD=off."
  );
}

function inspectDestructiveGit(inv) {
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

function prMergeReason(operation) {
  return (
    `Morning Star PR merge guard (mstar-branch-worktree): ${operation} is blocked to prevent unauthorized merges. ` +
    "Safe alternative: inspect PR state with gh pr view / gh pr checks and verify merge-gate and policy authorization first. " +
    "If intentionally authorized, re-run with MSTAR_ALLOW_PR_MERGE=1 " +
    "(in the session environment or prefixed to the command: MSTAR_ALLOW_PR_MERGE=1 <command>), " +
    "or disable this guard with MSTAR_BRANCH_GUARD=off."
  );
}

function consumeGhFlag(args, i, valueOpts, shortValueOpts) {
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

function inspectGhMerge(segment) {
  const args = segment.argv.slice(1);
  let sub = null;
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
    const endpoints = [];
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

function inspectPublish(segment) {
  const valueOpts = segment.prog === "npm" ? NPM_VALUE_OPTS : BUN_VALUE_OPTS;
  const args = segment.argv.slice(1);
  let sub = null;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === "--") break;
    if (valueOpts.has(token)) {
      i += 1;
      continue;
    }
    if (token.startsWith("-")) continue;
    sub = token;
    break;
  }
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
function inspectPush(invocation) {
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
  const segments = parseSegments(command);
  const invocations = [];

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
    } else if (segment.prog === "npm" || segment.prog === "bun") {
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
    const workCwd = inv.dirHint
      ? path.isAbsolute(inv.dirHint)
        ? inv.dirHint
        : path.join(cwd, inv.dirHint)
      : cwd;

    let root;
    try {
      root = gitOut(["rev-parse", "--show-toplevel"], workCwd);
    } catch {
      continue;
    }

    let branch = "";
    try {
      branch = gitOut(["rev-parse", "--abbrev-ref", "HEAD"], root);
    } catch {
      continue;
    }
    if (!branch || branch === "HEAD") continue;

    // symbolic-ref prints the fully qualified ref (refs/remotes/origin/main)
    let defaultBranch = "";
    try {
      defaultBranch = gitOut(["symbolic-ref", "refs/remotes/origin/HEAD"], root).replace(
        /^refs\/remotes\/origin\//,
        "",
      );
    } catch {
      defaultBranch = /^(main|master)$/.test(branch) ? branch : "";
    }
    if (defaultBranch && branch === defaultBranch) {
      deny(
        `Morning Star branch gate (mstar-branch-worktree): direct commits on the default protected branch \`${branch}\` are blocked. ` +
          `Work on a feature/working branch (e.g. \`git checkout -b feature/<slug>\`), or — only with an explicit ` +
          `\`Branch policy: direct on ${branch}\` decision — re-run with MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1 ` +
          `(set it in the session environment, or prefix the command: \`MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1 <command>\`).`,
      );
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
      "Morning Star push gate (mstar-branch-worktree): bare `git push --force` is blocked — history rewrites on pushed branches " +
        "must publish with `--force-with-lease=<branch>:<observed-oid>` after fetching the remote OID first " +
        "(disable the whole guard with MSTAR_BRANCH_GUARD=off only as a deliberate exception).",
    );
  }
} catch {
  // internal error — pass silently; the hook must never wedge a session
}
process.exit(0);
