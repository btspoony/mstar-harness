import { isAbsolute } from "node:path";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { withoutRetiredDetails } from "../envelope.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";

/**
 * The invocation facts a continuation is scoped with. `cwd` is the caller's own
 * checkout, not the process's: a continuation is run by an agent in its shell,
 * while an MCP server or a pinned CLI process may sit elsewhere. A builder
 * reads no command input and builds no envelope: it only turns a scope into the
 * flags a `next[]` argv must carry to survive into a new process.
 */
export type NavigationScope = Readonly<{
  cwd: string;
  sessionId?: string;
  sessionIdSource?: InvocationContext["sessionIdSource"];
  harness?: string;
}>;

export type TerminalReason =
  | "root-unresolved"
  | "caller-decides"
  | "usage-correction"
  | "external-action-required"
  | "peer-owned-surface";

/** The typed registry action behind a terminal navigation outcome. */
export type TerminalNavigationAction = Readonly<{ kind: "terminal"; reason: string }>;

export type NavigationOutcome =
  | Readonly<{ next: readonly (readonly string[])[] }>
  | Readonly<{ terminal: Readonly<{ reason: TerminalReason; detail: string; action?: TerminalNavigationAction }> }>;

/**
 * The one policy that attaches navigation to an envelope. A next[] that resolves
 * keeps its scoped argv; an unresolvable named root becomes a terminal reason,
 * and a terminal outcome publishes `details.navigation` without any argv.
 */
export function withNavigation<T extends CommandEnvelope>(
  envelope: T,
  outcome: NavigationOutcome,
  scope: NavigationScope,
): T {
  const { next: _oldNext, details: oldDetails, ...base } = envelope;
  const detailFields = withoutRetiredDetails(oldDetails);
  const { navigation: _oldNavigation, ...cleanDetails } = detailFields;
  if ("terminal" in outcome) {
    return {
      ...base,
      details: {
        ...cleanDetails,
        navigation: {
          reason: outcome.terminal.reason,
          detail: outcome.terminal.detail,
          ...(outcome.terminal.action === undefined ? {} : { action: outcome.terminal.action }),
        },
      },
    } as unknown as T;
  }
  if (outcome.next.length === 0) throw new Error("withNavigation: next must contain at least one argv");
  const scoped = scopedNext(outcome.next, scope);
  if (scoped !== undefined && scoped.length > 0) {
    return {
      ...base,
      ...(Object.keys(cleanDetails).length === 0 ? {} : { details: cleanDetails }),
      next: scoped,
    } as unknown as T;
  }
  return {
    ...base,
    details: {
      ...cleanDetails,
      navigation: {
        reason: "root-unresolved",
        detail: `the named harness root ${JSON.stringify(scope.harness ?? "")} does not resolve`,
      },
    },
  } as unknown as T;
}

/**
 * The CLI spellings whose definition declares the session selector. A
 * continuation names the caller's per-call identity only where the next process
 * can parse it; `definitions.ts` refuses to load when this set and the catalog
 * disagree in either direction.
 */
export const SESSION_SELECTOR_VERBS: Readonly<Record<string, true>> = {};

// see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity): a flag-supplied identity does not survive into the next process.
export function scopedArgv(argv: readonly string[], scope: NavigationScope): string[] {
  const args = [...argv];
  // A recovery names its own replacement identity, not a second one.
  // see packages/commands/test/navigation-coverage.test.ts
  const recovery = argv.includes("--prior-session") || argv.includes("--unowned");
  if (scope.sessionIdSource === "flag" && scope.sessionId !== undefined && !argv.includes("--session-id")
    && SESSION_SELECTOR_VERBS[argv.slice(1, 3).join(" ")] === true) {
    args.push("--session-id", recovery ? "<new-session-id>" : scope.sessionId);
  }
  // Every continuation that addresses a store names it, including `status validate`,
  // which accepts `--harness` like the rest of the surface. The root is resolved for
  // the next process, and one that does not resolve is omitted rather than forwarded
  // rootless.
  // see packages/commands/src/families/status.ts (status.validate --harness)
  const harness = namedHarness(scope);
  if (typeof harness === "string" && !argv.includes("--harness")) args.push("--harness", harness);
  return args;
}


/** An absent continuation stays absent; only emitted argv is ever scoped. A named root
 * that does not resolve publishes no continuation at all, because a rootless copy would
 * address whatever store the next shell discovers. */
export function scopedNext(
  next: readonly (readonly string[])[] | undefined,
  scope: NavigationScope,
): string[][] | undefined {
  if (next === undefined || namedHarness(scope) === null) return undefined;
  return next.map((argv) => scopedArgv(argv, scope));
}

/** The absolute harness of a named root: undefined when the call names none, null when it does not resolve.
 * An already-absolute root is returned byte-identical.
 * see packages/engine/src/kernel/path.ts (resolveProcessHarnessDir) */
function namedHarness(scope: NavigationScope): string | null | undefined {
  if (scope.harness === undefined) return undefined;
  if (isAbsolute(scope.harness)) return scope.harness;
  try {
    return resolveProcessHarnessDir(scope.cwd, scope.harness);
  } catch {
    // see packages/engine/src/kernel/path.ts (resolveProcessHarnessDir)
    return null;
  }
}


