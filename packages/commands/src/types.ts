import type { ZodType } from "zod";
import type { CommandFailureFacts, ExecutionIdentity } from "@mstar-harness/engine/kernel";

/**
 * `next` is the lawful continuation of an envelope as argv: one inner array per
 * command, most-direct first, derived from engine facts and never from a
 * refusal's prose. Omitted when no lawful step exists — never `[]`.
 */
export type CommandEnvelope<T = unknown> =
  | { version: 1; command: string; status: "ok"; code: string; exitCode: 0; data: T; details?: Record<string, unknown>; next?: string[][] }
  | ({ version: 1; command: string; status: "refused" | "error"; code: string; exitCode: number; message: string; details?: Record<string, unknown>; helpRoute?: string; recovery?: string; next?: string[][] } & Partial<CommandFailureFacts>)
  | ({ version: 1; command: string; status: "usage"; code: string; exitCode: 2; message: string; details?: Record<string, unknown>; helpRoute?: string; recovery?: string; next?: string[][] } & Partial<CommandFailureFacts>);

export type PayloadDescriptor = Readonly<{
  schema: ZodType;
  registryName?: string;
  jsonSchema?: Readonly<Record<string, unknown>>;
}>;

/**
 * One verified route-specific ownership fact for an input field, recorded by a
 * consumer that has checked how `route` obtains the value: `caller` fields are
 * supplied by the caller on that route, `derivable` fields are filled by the
 * route adapter. Ownership is never inferred from the input schema: the
 * schema's own `required` array remains the enforcement fact, `unknown` makes
 * no requiredness or omission claim, and an absent entry means unknown.
 */
export type CommandRequirementOwnership = "caller" | "derivable" | "unknown";

export type CommandTokenKind = "root" | "workflow" | "plan" | "revision" | "none";

export type CommandRequirementRoute = "cli" | "mcp";

export type CommandRequirementAlternative = Readonly<{ name: string; whenTrue?: boolean }>;
export type CommandRequirementCardinality = "exactly-one" | "at-least-one" | "at-most-one";
export type CommandRequirementPrimitive = string | boolean | number;

export type CommandRequirement = Readonly<{
  name: string;
  ownership: CommandRequirementOwnership;
  route: CommandRequirementRoute;
  help?: string;
  tokenKind?: CommandTokenKind;
  constraint?: string;
  required?: boolean;
  condition?: Readonly<{ field: string; present?: boolean; equals?: string | boolean | number }>;
  // see packages/commands/src/admission.ts (forbiddenDiagnostics) — the field must be absent when this condition holds; the check reads the same record as `required`, so a mode contradiction refuses in the one usage envelope even when the field's own type is malformed.
  forbiddenWhen?: Readonly<{ field: string; present?: boolean; equals?: string | boolean | number }>;
  allowedValues?: readonly CommandRequirementPrimitive[];
  alternatives?: Readonly<{
    cardinality: CommandRequirementCardinality;
    members: readonly CommandRequirementAlternative[];
  }>;
}>;
export type CommandEffect = "read" | "validate" | "write" | "stdin" | "process" | "service" | "browser";

export type TrustedProxy = Readonly<{
  host: string;
  port: number | null;
  scheme: "http" | "https" | null;
}>;

export type StartViewRequest = Readonly<{
  harnessDir?: string;
  port: number;
  bind: string;
  lang?: "auto" | "zh" | "en";
  readOnly?: boolean;
  trustProxy?: readonly TrustedProxy[];
  target?: string;
  file?: string;
  embed?: "sidebar" | "panel";
  frameAncestors?: readonly string[];
  bundle?: string;
}>;

export type RunningViewHandle = Readonly<{ url: string; port: number; close(): Promise<void> }>;

export type SurfaceVersions = Readonly<{
  engine: string | null;
  cli: string | null;
  plugin: string | null;
  host: string | null;
  platform: string | null;
}>;

export interface CommandEffects {
  readInput(): Promise<string>;
  spawn(request: {
    argv: readonly string[];
    cwd: string;
    env: Readonly<Record<string, string>>;
    stdin?: string;
    stdinMode?: "inherit" | "ignore";
    signal: AbortSignal;
    processGroup?: boolean;
    maxTailBytes?: number;
  }): Promise<{ exitCode: number | null; signal: string | null; stdout: string; stderr: string; timeout?: { observed: string } }>;
  // see packages/dsh/src/gates/native-commands.ts (frozen NATIVE_EFFECTS startDashboard stub)
  startDashboard?(request: { harnessDir: string; port: number }): Promise<{ url: string; close(): Promise<void> }>;
  startView(request: StartViewRequest): Promise<RunningViewHandle>;
  openBrowser(url: string): Promise<void>;
  writeStderr?(message: string): void;
  /**
   * The installed Morning Star plugin version for one host target, detected by
   * the transport that owns per-host discovery (the CLI probes package caches
   * and `plugin list` subprocesses). `null` = not installed / not detectable;
   * an unset hook degrades to the same `null`, so the doctor note builder is
   * the single place that formats every outcome.
   * see packages/cli/src/plugin-version-alignment.ts (detectInstalledPluginVersion)
   */
  detectPluginVersion?(request: { target: string; scope: string }): string | null;
}

export interface InvocationContext {
  readonly cwd: string;
  readonly controlRoot: string | null;
  /**
   * Superseded connection pin: `mstar mcp --harness` and `MSTAR_HARNESS_DIR`
   * were retired on 2026-11-20, and no transport sets this field.
   * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
   */
  readonly harnessPin?: string;
  /**
   * Set only when `cwd` is an MCP server's LAUNCH directory: the connection
   * declared no workspace, so the directory is the HOST's checkout and says
   * nothing about the caller's. Absent everywhere else, including the CLI,
   * whose `cwd` is the directory the caller ran the command from. A command
   * that would default a path input from it, or take the checkout itself as its
   * subject, refuses instead.
   * see packages/commands/src/families/launch-workspace.ts
   */
  readonly launchDirectory?: true;
  readonly host?: string;
  readonly sessionId?: string;
  readonly sessionIdSource?: "flag" | "env";
  /**
   * The launcher-minted execution identity this invocation resolved from
   * `MSTAR_EXECUTION_IDENTITY` (`session.run` and the managed host gates write
   * it), already validated as one §3.1 tuple. It is an attribution/scope fact
   * only: the engine's own live-binding and owner checks still decide, and the
   * tuple's declared `workflowId`/`role` constrain which request the identity
   * may address — it is never itself a credential and never authorizes a scope
   * other than the one it declares. Absent on the flag and ambient session-id
   * routes, whose identity carries no scope transport.
   * see packages/engine/src/kernel/session-identity.ts
   */
  readonly executionIdentity?: ExecutionIdentity;
  /**
   * The shell-transport leaf fact (#548): the trusted shell tool exported
   * `DSH_MSTAR_LEAF_SEAT=1` / `MSTAR_LEAF_SEAT=1` because the calling session
   * header says leaf (`origin: "subagent"` or `delegationDepth > 0`). It is a
   * fail-closed fact only — it can only cause a `coordination.leaf-seat`
   * refusal, never grant anything — and an env channel's inherent limit stands:
   * a leaf that strips the marker from its own environment is not distinguishable.
   * see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity)
   */
  readonly leafSeat?: true;
  readonly versions: SurfaceVersions;
  readonly signal: AbortSignal;
  readonly effects: CommandEffects;
}

export type CliSyntax = Readonly<{
  path: readonly string[];
  arguments: readonly { key: string; required: boolean; variadic: boolean; choices?: readonly string[] }[];
  options: readonly { key: string; flags: string; required: boolean; defaultValue?: unknown; context?: "sessionId"; variadic?: boolean; help?: string }[];
}>;

export interface CommandDefinition<I = unknown, O = unknown> {
  readonly id: string;
  readonly cli: CliSyntax;
  readonly input: ZodType<I>;
  /** see packages/cli/src/mcp/fold.ts — MCP-only published shape when runtime admission intentionally stays broader. */
  readonly mcpInputOverrides?: Readonly<Record<string, ZodType>>;
  readonly output: ZodType<CommandEnvelope<O>>;
  readonly effects: readonly CommandEffect[];
  readonly description: string;
  /**
   * The input fields that select WHICH ROOT this command executes against, in
   * precedence order. The default is the `harness` field the command publishes.
   *
   * Name a different field when a family resolves its own root from it
   * (`sdd.workspace` takes `controlRoot`), and declare an EMPTY list when the
   * field only names an operation TARGET rather than the root the command runs
   * from (`store.collaboration.*` name the collaboration store they operate on,
   * not their own store). The MCP connection pin governs these fields: a pinned
   * connection overwrites a root selector and leaves a target untouched.
   *
   * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
   */
  readonly rootInputs?: readonly string[];
  /**
   * True when the declared root selector may be OMITTED on an unpinned MCP
   * connection: the tool publishes it as an optional read override, a call that
   * names it still selects that root, and a call that omits it reaches the
   * resolver's `mcp.control-root-unresolved` refusal — the command's historical
   * rootless contract — instead of failing admission for a missing field.
   * see packages/cli/src/mcp/register.ts (mcpInputContract)
   */
  readonly optionalRoot?: true;
  /**
   * The recovery an admission refusal for this command states, so the shared
   * admission reads it from the family's definition instead of naming a
   * command id. see packages/commands/src/admission.ts (admitCommandInput)
   */
  readonly usageRecovery?: string;
  readonly payloads?: Readonly<Record<string, PayloadDescriptor>>;
  readonly requirements?: readonly CommandRequirement[];
  readonly inputDependencies?: Readonly<{
    members: readonly string[];
    when: string;
  }>;
  decodeCliInput?(input: Record<string, unknown>): Record<string, unknown> | null;
  /**
   * Raw stdout for a CLI surface whose success value is a shell command rather
   * than a machine object. Returning a string replaces the JSON envelope on the
   * CLI route only; `undefined` keeps the default envelope, which MCP always
   * receives.
   * see packages/commands/src/families/session.ts (session.origin)
   */
  renderCliOutput?(input: I, envelope: CommandEnvelope<O>): string | undefined;
  execute(input: I, context: InvocationContext): Promise<CommandEnvelope<O>>;
}
