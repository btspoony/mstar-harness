import { randomBytes } from "node:crypto";
import os from "node:os";
import { z } from "zod";
import { LanguageConfigError, resolveLanguagePreferences } from "@mstar-harness/engine/kernel";
import { resolveViewRoots, type OwnerDecisionRecord, type ViewRoots } from "@mstar-harness/engine/view";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type {
  CommandDefinition,
  CommandEffects,
  CommandEnvelope,
  InvocationContext,
  RunningViewHandle,
  StartViewRequest,
} from "../types.js";
import {
  appendDecision,
  buildPacketCatalog,
  projectViewBundleSummary,
  readDecisionRecords,
  selectExactViewBundle,
  selectViewTarget,
} from "../view/decisions.js";
import { parseTrustProxy, trustProxyKey } from "../view/security.js";
import {
  BUNDLE_SCOPE_CONFLICT_MESSAGE,
  BUNDLE_SCOPE_CONFLICT_RECOVERY,
  parseFrameAncestors,
} from "../view/unified.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { callHarness } from "./root-selector.js";

const SERVE_ID = "view.serve";
const DECISIONS_ID = "view.decisions";
const LIST_ID = "view.list";
const DECIDE_ID = "view.decide";

const BIND_PATTERN = /^(?:auto|127\.0\.0\.1|tailscale|lan|(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]*:[0-9a-fA-F:]*)$/;

const serveInputSchema = z.object({
  bind: z.string().regex(BIND_PATTERN, "bind must be auto, 127.0.0.1, tailscale, lan, or an IP address").default("auto"),
  port: z.coerce.number().int().min(0).max(65535).default(0),
  target: z.string().min(1).optional(),
  file: z.string().min(1).optional(),
  embed: z.enum(["sidebar", "panel"]).optional(),
  frameAncestors: z.string().optional(),
  bundle: z.string().min(1).optional(),
  lang: z.enum(["auto", "zh", "en"]).default("auto"),
  open: z.boolean().default(false),
  qr: z.boolean().default(false),
  readOnly: z.boolean().default(false),
  trustProxy: z.string().optional(),
  harness: z.string().optional(),
}).strict();
type ServeInput = z.infer<typeof serveInputSchema>;

const decisionsInputSchema = z.object({
  pending: z.boolean().default(false),
  bundle: z.string().optional(),
  wait: z.boolean().default(false),
  timeout: z.coerce.number().positive().max(86400).default(300),
  since: z.string().min(1).optional(),
  harness: z.string().optional(),
}).strict();
type DecisionsInput = z.infer<typeof decisionsInputSchema>;

const listInputSchema = z.object({
  root: z.enum(["notes", "iterations", "evidence"]).optional(),
  pending: z.boolean().default(false),
  harness: z.string().optional(),
}).strict();
type ListInput = z.infer<typeof listInputSchema>;

const decideInputSchema = z.object({
  bundle: z.string().min(1),
  key: z.string().min(1),
  revision: z.string().min(1),
  action: z.string().min(1),
  option: z.string().min(1).optional(),
  note: z.string().optional(),
  supersedes: z.string().min(1).optional(),
  harness: z.string().optional(),
}).strict();
type DecideInput = z.infer<typeof decideInputSchema>;

// see docs/adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md — one connection-scoped serve slot per full listener configuration; a delivered handle is never torn down by a later cancellation.
type ViewSlot = {
  server: Promise<RunningViewHandle>;
  delivered: boolean;
  waiters: number;
};
const views = new WeakMap<CommandEffects, Map<string, ViewSlot>>();

function viewKey(request: StartViewRequest): string {
  return JSON.stringify([
    request.harnessDir,
    request.port,
    request.bind,
    request.target ?? null,
    request.file ?? null,
    request.embed ?? null,
    request.frameAncestors ?? null,
    request.bundle ?? null,
    request.lang ?? "auto",
    request.readOnly ?? false,
    trustProxyKey(request.trustProxy),
  ]);
}

function serviceFor(context: InvocationContext, request: StartViewRequest): { slot: ViewSlot; reused: boolean; key: string } {
  let services = views.get(context.effects);
  if (services === undefined) {
    services = new Map();
    views.set(context.effects, services);
  }
  const key = viewKey(request);
  const existing = services.get(key);
  if (existing !== undefined) return { slot: existing, reused: true, key };

  const slot = {} as ViewSlot;
  slot.delivered = false;
  slot.waiters = 0;
  slot.server = context.effects.startView(request).catch((error: unknown) => {
    services!.delete(key);
    throw error;
  });
  services.set(key, slot);
  return { slot, reused: false, key };
}

function forget(context: InvocationContext, key: string): void {
  views.get(context.effects)?.delete(key);
}

function localUserHome(): string {
  const envHome = process.env.HOME?.trim();
  if (envHome !== undefined && envHome !== "") return envHome;
  const envProfile = process.env.USERPROFILE?.trim();
  if (envProfile !== undefined && envProfile !== "") return envProfile;
  return os.homedir();
}

function cancelled(command: string): CommandEnvelope<never> {
  return { version: 1, command, status: "error", code: "command.cancelled", exitCode: 1, message: "cancelled" };
}

function invalidInput(command: string, error: z.ZodError, input: unknown): CommandEnvelope<never> {
  return refusalEnvelope({
    command,
    status: "usage",
    code: "command.invalid-input",
    exitCode: 2,
    message: "Invalid input.",
    diagnostics: decodeInputDiagnostics(error, input),
  });
}

function failure(command: string, code: string, error: unknown): CommandEnvelope<never> {
  const { details } = engineErrorFacts(error);
  const message = error instanceof Error ? error.message : String(error);
  const recovery = command === SERVE_ID
    ? "Resolve the reported view issue, then rerun mstar view serve with corrected input."
    : command === LIST_ID
      ? "Resolve the reported view issue, then rerun mstar view list with corrected input."
      : command === DECIDE_ID
        ? "Resolve the reported view issue, then rerun mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action> with corrected input."
        : "Resolve the reported view issue, then rerun mstar view decisions with corrected input.";
  const envelope = refusalEnvelope({
    command,
    status: "refused",
    code,
    exitCode: 1,
    message,
    details: { operation: command, ...(details ?? {}) },
    recovery,
  });
  return { ...envelope, recovery } as CommandEnvelope<never>;
}

function decideRefusalRecovery(code: string): string {
  switch (code) {
    case "view.iterations-read-only":
      return "Run mstar view list to pick a bundle under notes or evidence instead of iterations.";
    case "view.standalone-browse-only":
      return "Run mstar view list to pick a bundle directory under notes or evidence; standalone dated notes are browse-only.";
    case "view.stale-decision":
      return "Run mstar view decisions --pending to read the current pending decision key and targetRevision.";
    case "view.invalid-action":
      return "Run mstar view decisions --pending to inspect the offered options for this decision.";
    case "view.unknown-supersedes":
      return "Run mstar view decisions --pending to read supersedesDecisionId for the pending decision, then rerun mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action> --supersedes <decisionId>.";
    case "view.unknown-bundle":
      return "Run mstar view list to list available bundles, then pass an exact bundle id or unique exact relPath.";
    case "view.decision-write-refused":
      return "Inspect the bundle owner-decisions.md target, then rerun mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action>.";
    default:
      return "Run mstar view decisions --pending to verify the bundle, decision revision, and supersedesDecisionId, then rerun mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action> --supersedes <decisionId>.";
  }
}

function targetFailure(command: string, code: string, error: unknown): CommandEnvelope<never> {
  const { details } = engineErrorFacts(error);
  const message = error instanceof Error ? error.message : String(error);
  const errorRecovery =
    error !== null && typeof error === "object" && "recovery" in error && typeof error.recovery === "string" && error.recovery.trim().length > 0
      ? error.recovery.trim()
      : undefined;
  const recovery = code === "view.target-not-found"
    ? "Run mstar view list to list bundle ids, then pass an exact bundle id or relPath."
    : code === "view.file-not-found"
      ? "Run mstar view list to list bundle ids, then pass --target <selector> with a viewable --file <subPath>."
      : "Run mstar view list to list bundle ids, then pass an exact bundle id or relPath that matches only one bundle.";
  return refusalEnvelope({
    command,
    status: "refused",
    code,
    exitCode: 1,
    message: code === "view.file-not-found" && errorRecovery !== undefined ? `${message} ${errorRecovery}` : message,
    details: { operation: command, ...(details ?? {}), ...(errorRecovery !== undefined ? { hint: errorRecovery } : {}) },
    recovery,
  });
}

function bundleFailure(command: string, error: unknown): CommandEnvelope<never> {
  const { details } = engineErrorFacts(error);
  const message = error instanceof Error ? error.message : String(error);
  const errorRecovery =
    error !== null && typeof error === "object" && "recovery" in error && typeof error.recovery === "string" && error.recovery.trim().length > 0
      ? error.recovery.trim()
      : undefined;
  const fallbackRecovery =
    "Run mstar artifact verify <bundle> to inspect the bundle refusal, repack it with mstar artifact pack --out <bundle>, then rerun mstar view serve --bundle <path>.";
  const envelope = refusalEnvelope({
    command,
    status: "refused",
    code: "view.bundle-refused",
    exitCode: 1,
    message,
    details: { operation: command, ...(details ?? {}), ...(errorRecovery !== undefined ? { hint: errorRecovery } : {}) },
    recovery: fallbackRecovery,
  });
  return { ...envelope, recovery: errorRecovery ?? fallbackRecovery } as CommandEnvelope<never>;
}

function resolveHarnessFor(command: string, harness: string | undefined, context: InvocationContext):
  | { ok: true; harnessDir: string }
  | { ok: false; envelope: CommandEnvelope<never> } {
  let harnessDir: string | null;
  try {
    harnessDir = callHarness(harness, context);
  } catch (error) {
    const { code } = engineErrorFacts(error);
    return { ok: false, envelope: failure(command, code ?? "view.harness-unavailable", error) };
  }
  if (harnessDir === null) {
    return {
      ok: false,
      envelope: failure(command, "view.harness-unavailable", new Error("no {HARNESS_DIR} found from the working directory")),
    };
  }
  return { ok: true, harnessDir };
}

export async function renderTerminalQr(url: string): Promise<string> {
  // see docs/adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md — QR stays opt-in so catalogue/help load does not evaluate qrcode.
  const qrcode = await import("qrcode");
  const rendered: unknown = await qrcode.toString(url, { type: "terminal", small: true });
  if (typeof rendered !== "string" || rendered.trim().length === 0) {
    throw new Error("qrcode terminal renderer returned no output");
  }
  return rendered;
}

async function executeServe(input: ServeInput, context: InvocationContext): Promise<CommandEnvelope> {
  if (context.signal.aborted) return cancelled(SERVE_ID);
  const parsed = serveInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(SERVE_ID, parsed.error, input);
  const parsedTrustProxy = parseTrustProxy(parsed.data.trustProxy ?? "");
  if (!parsedTrustProxy.ok) {
    return refusalEnvelope({
      command: SERVE_ID,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: parsedTrustProxy.message,
      recovery: parsedTrustProxy.recovery,
    });
  }
  if (parsed.data.bundle !== undefined && (parsed.data.target !== undefined || parsed.data.file !== undefined)) {
    const envelope = refusalEnvelope({
      command: SERVE_ID,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: BUNDLE_SCOPE_CONFLICT_MESSAGE,
      recovery: BUNDLE_SCOPE_CONFLICT_RECOVERY,
    });
    return { ...envelope, recovery: BUNDLE_SCOPE_CONFLICT_RECOVERY } as CommandEnvelope<never>;
  }
  let root: { ok: true; harnessDir: string } | undefined;
  if (parsed.data.bundle === undefined || parsed.data.harness !== undefined) {
    const resolved = resolveHarnessFor(SERVE_ID, parsed.data.harness, context);
    if (!resolved.ok) return resolved.envelope;
    root = resolved;
  }

  let frameAncestors: readonly string[] | undefined;
  if (parsed.data.frameAncestors !== undefined) {
    const parsedAncestors = parseFrameAncestors(parsed.data.frameAncestors);
    if (!parsedAncestors.ok) {
      return refusalEnvelope({
        command: SERVE_ID,
        status: "usage",
        code: "command.invalid-input",
        exitCode: 2,
        message: parsedAncestors.message,
        recovery:
          "Run mstar view serve --frame-ancestors 'self' or a comma-separated list of explicit http(s) origins such as https://app.example.com, then restart the listener.",
      });
    }
    frameAncestors = parsedAncestors.value.split(" ");
  }

  let effectiveLang: "auto" | "zh" | "en" = parsed.data.lang;
  if (effectiveLang === "auto") {
    try {
      effectiveLang = resolveLanguagePreferences({
        ...(root !== undefined ? { harnessDir: root.harnessDir } : {}),
        explicitProcess: "auto",
        userHome: localUserHome(),
        env: process.env,
      }).process;
    } catch (error) {
      if (error instanceof LanguageConfigError) {
        return refusalEnvelope({
          command: SERVE_ID,
          status: "refused",
          code: "language.invalid-value",
          exitCode: 1,
          message: error.message,
          recovery: "Fix the invalid language setting in MSTAR_PROCESS_LANG, {HARNESS_DIR}/config.ini, ~/.mstar/config.ini, or .mstarc [language], pass mstar view serve --lang <auto|zh|en>, or run mstar harness config --process-lang <auto|zh|en>.",
        });
      }
      throw error;
    }
  }

  const request: StartViewRequest = {
    ...(root !== undefined ? { harnessDir: root.harnessDir } : {}),
    port: parsed.data.port,
    bind: parsed.data.bind,
    lang: effectiveLang,
    readOnly: parsed.data.readOnly,
    trustProxy: parsedTrustProxy.value,
    ...(parsed.data.target !== undefined ? { target: parsed.data.target } : {}),
    ...(parsed.data.file !== undefined ? { file: parsed.data.file } : {}),
    ...(parsed.data.embed !== undefined ? { embed: parsed.data.embed } : {}),
    ...(frameAncestors !== undefined ? { frameAncestors } : {}),
    ...(parsed.data.bundle !== undefined ? { bundle: parsed.data.bundle } : {}),
  };
  const started = serviceFor(context, request);
  const { slot } = started;
  slot.waiters++;
  let server: RunningViewHandle;
  try {
    server = await slot.server;
  } catch (error) {
    const { code } = engineErrorFacts(error);
    if (code === undefined) return unexpectedThrowFailure(SERVE_ID, error, context);
    if (code === "view.target-not-found" || code === "view.target-ambiguous" || code === "view.file-not-found") {
      return targetFailure(SERVE_ID, code, error);
    }
    if (code === "view.bundle-refused") {
      return bundleFailure(SERVE_ID, error);
    }
    return failure(SERVE_ID, code, error);
  } finally {
    slot.waiters--;
  }
  if (context.signal.aborted) {
    if (!started.reused && !slot.delivered && slot.waiters === 0) {
      forget(context, started.key);
      await server.close();
    }
    return cancelled(SERVE_ID);
  }
  const alreadyDelivered = slot.delivered;
  slot.delivered = true;

  if (parsed.data.open === true) {
    try {
      await context.effects.openBrowser(server.url);
    } catch (error) {
      const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
      if (code === "command.cancelled") return cancelled(SERVE_ID);
      if (!alreadyDelivered) {
        forget(context, started.key);
        await server.close();
      }
      return {
        version: 1,
        command: SERVE_ID,
        status: "error",
        code: "capability.browser.unavailable",
        exitCode: 1,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  if (parsed.data.qr === true) {
    const qrText = await renderTerminalQr(server.url);
    if (qrText.trim().length > 0) context.effects.writeStderr?.(qrText);
  }

  return {
    version: 1,
    command: SERVE_ID,
    status: "ok",
    code: "view.started",
    exitCode: 0,
    data: { url: server.url, lifetime: "connection" },
  };
}

function recordsForAllowed(roots: ViewRoots, allowed?: ReadonlySet<string>): OwnerDecisionRecord[] {
  const records = readDecisionRecords(roots);
  return allowed === undefined ? records : records.filter((record) => allowed.has(record.bundleId));
}

type WaitOutcome =
  | { kind: "records"; records: OwnerDecisionRecord[]; newRecords: OwnerDecisionRecord[]; waited: boolean }
  | { kind: "timeout" }
  | { kind: "cancelled" }
  | { kind: "error"; error: unknown };

async function waitForDecisionReceipts(
  roots: ViewRoots,
  allowed: ReadonlySet<string> | undefined,
  options: { timeoutSeconds: number; since?: string; signal: AbortSignal },
): Promise<WaitOutcome> {
  if (options.signal.aborted) return { kind: "cancelled" };
  let initialRecords: OwnerDecisionRecord[];
  try {
    initialRecords = recordsForAllowed(roots, allowed);
  } catch (error) {
    return { kind: "error", error };
  }
  if (options.since !== undefined) {
    const sinceIndex = initialRecords.findIndex((record) => record.receiptId === options.since);
    if (sinceIndex >= 0) {
      const after = initialRecords.slice(sinceIndex + 1);
      if (after.length > 0) {
        return { kind: "records", records: initialRecords, newRecords: after, waited: false };
      }
    }
  }
  const baseline = new Set(initialRecords.map((record) => record.decisionId));
  // see packages/cli/src/mcp/view-fold.test.ts — load fs watcher lazily so listing the view family skips watch setup.
  const { createViewEventHub } = await import("../view/events.js");
  if (options.signal.aborted) return { kind: "cancelled" };
  const hub = createViewEventHub(roots);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<WaitOutcome>((resolveWait) => {
      let settled = false;
      const finish = (outcome: WaitOutcome): void => {
        if (settled) return;
        settled = true;
        resolveWait(outcome);
      };
      const checkForNew = (waited: boolean): void => {
        if (settled) return;
        let current: OwnerDecisionRecord[];
        try {
          current = recordsForAllowed(roots, allowed);
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
          finish({ kind: "error", error });
          return;
        }
        const newRecords = current.filter((record) => !baseline.has(record.decisionId));
        if (newRecords.length > 0) {
          finish({ kind: "records", records: current, newRecords, waited });
        }
      };
      onAbort = () => finish({ kind: "cancelled" });
      if (options.signal.aborted) {
        finish({ kind: "cancelled" });
        return;
      }
      options.signal.addEventListener("abort", onAbort, { once: true });
      unsubscribe = hub.subscribe((payload) => {
        if (payload.startsWith("event: owner-decision") || payload.startsWith("event: update")) {
          checkForNew(true);
        }
      });
      checkForNew(false);
      if (settled) return;
      timer = setTimeout(() => finish({ kind: "timeout" }), Math.ceil(options.timeoutSeconds * 1000));
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort !== undefined) options.signal.removeEventListener("abort", onAbort);
    unsubscribe?.();
    hub.close();
  }
}

async function executeList(input: ListInput, context: InvocationContext): Promise<CommandEnvelope> {
  if (context.signal.aborted) return cancelled(LIST_ID);
  const parsed = listInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(LIST_ID, parsed.error, input);
  const root = resolveHarnessFor(LIST_ID, parsed.data.harness, context);
  if (!root.ok) return root.envelope;

  const roots = resolveViewRoots(root.harnessDir);
  const catalog = buildPacketCatalog(roots, randomBytes(32).toString("hex"));
  const bundles = catalog.packets
    .filter((packet) => parsed.data.root === undefined || packet.root === parsed.data.root)
    .filter((packet) => !parsed.data.pending || packet.pendingCount > 0)
    .map(projectViewBundleSummary);
  return {
    version: 1,
    command: LIST_ID,
    status: "ok",
    code: LIST_ID,
    exitCode: 0,
    data: { bundles },
  };
}

async function executeDecide(input: DecideInput, context: InvocationContext): Promise<CommandEnvelope> {
  if (context.signal.aborted) return cancelled(DECIDE_ID);
  const parsed = decideInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(DECIDE_ID, parsed.error, input);
  // reachability: manual — the action-word scanner reads `--bundle <id>` as a second command; view-decide-seat.test.ts pins the executable recovery.
  if (context.leafSeat === true || process.env.MSTAR_LEAF_SEAT === "1" || process.env.DSH_MSTAR_LEAF_SEAT === "1") {
    return refusalEnvelope({
      command: DECIDE_ID,
      status: "refused",
      code: "view.leaf-seat-forbidden",
      exitCode: 1,
      message: "Leaf-seat sessions cannot run view.decide: Owner decision receipts and Steering Memo resolution require the coordinator seat.",
      recovery: "Run mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action> from the non-leaf coordinator/PM session.",
    });
  }
  const root = resolveHarnessFor(DECIDE_ID, parsed.data.harness, context);
  if (!root.ok) return root.envelope;

  const roots = resolveViewRoots(root.harnessDir);
  const catalog = buildPacketCatalog(roots, randomBytes(32).toString("hex"));
  const selection = selectExactViewBundle(catalog, parsed.data.bundle);
  if (!selection.ok) {
    return targetFailure(
      DECIDE_ID,
      selection.refusal.code,
      Object.assign(new Error(selection.refusal.reason), { recovery: selection.refusal.recovery }),
    );
  }
  const result = appendDecision(
    roots,
    {
      bundleId: selection.packet.bundleId,
      decisionKey: parsed.data.key,
      targetRevision: parsed.data.revision,
      action: parsed.data.action,
      ...(parsed.data.option !== undefined ? { selectedOption: parsed.data.option } : {}),
      ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
      ...(parsed.data.supersedes !== undefined ? { supersedesDecisionId: parsed.data.supersedes } : {}),
    },
    { readOnly: false },
  );
  if (!result.ok) {
    const recovery = decideRefusalRecovery(result.refusal.code);
    return refusalEnvelope({
      command: DECIDE_ID,
      status: "refused",
      code: result.refusal.code,
      exitCode: 1,
      message: result.refusal.reason,
      details: { operation: DECIDE_ID, path: result.refusal.path },
      recovery,
    });
  }
  const recordsCount = result.records.filter((record) => record.bundleId === selection.packet.bundleId).length;
  return {
    version: 1,
    command: DECIDE_ID,
    status: "ok",
    code: "view.decided",
    exitCode: 0,
    data: { receipt: result.receipt, recordsCount },
  };
}

async function executeDecisions(input: DecisionsInput, context: InvocationContext): Promise<CommandEnvelope> {
  if (context.signal.aborted) return cancelled(DECISIONS_ID);
  const parsed = decisionsInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(DECISIONS_ID, parsed.error, input);
  if (parsed.data.wait && parsed.data.since !== undefined && !parsed.data.bundle?.trim()) {
    return refusalEnvelope({
      command: DECISIONS_ID,
      status: "refused",
      code: "view.since-requires-bundle",
      exitCode: 1,
      message: "--since <receiptId> requires --bundle because receiptId (OD-NNN) is numbered per bundle.",
      recovery: "Rerun mstar view decisions --wait --bundle <id> --since <receiptId>, or rerun mstar view decisions --wait to watch all bundles.",
    });
  }
  const root = resolveHarnessFor(DECISIONS_ID, parsed.data.harness, context);
  if (!root.ok) return root.envelope;

  const roots = resolveViewRoots(root.harnessDir);
  const catalog = buildPacketCatalog(roots, randomBytes(32).toString("hex"));
  const selection = selectViewTarget(catalog, parsed.data.bundle, { roots });
  if (!selection.ok) {
    return targetFailure(
      DECISIONS_ID,
      selection.refusal.code,
      Object.assign(new Error(selection.refusal.reason), { recovery: selection.refusal.recovery }),
    );
  }
  const allowed = parsed.data.bundle?.trim()
    ? new Set(selection.packets.map((packet) => packet.bundleId))
    : undefined;
  if (!parsed.data.wait) {
    const records = parsed.data.pending ? [] : recordsForAllowed(roots, allowed);
    return {
      version: 1,
      command: DECISIONS_ID,
      status: "ok",
      code: DECISIONS_ID,
      exitCode: 0,
      data: { decisions: selection.decisions, records },
    };
  }
  const waitOutcome = await waitForDecisionReceipts(roots, allowed, {
    timeoutSeconds: parsed.data.timeout,
    ...(parsed.data.since !== undefined ? { since: parsed.data.since } : {}),
    signal: context.signal,
  });
  if (waitOutcome.kind === "cancelled") return cancelled(DECISIONS_ID);
  if (waitOutcome.kind === "error") {
    const message = waitOutcome.error instanceof Error ? waitOutcome.error.message : String(waitOutcome.error);
    return refusalEnvelope({
      command: DECISIONS_ID,
      status: "refused",
      code: "view.decision-read-error",
      exitCode: 1,
      message,
      recovery: "Remove or replace any unreadable or symlinked owner-decisions.md file, then rerun mstar view decisions.",
    });
  }
  if (waitOutcome.kind === "timeout") {
    return refusalEnvelope({
      command: DECISIONS_ID,
      status: "refused",
      code: "view.wait-timeout",
      exitCode: 1,
      message: `no new owner decision receipt arrived within ${parsed.data.timeout}s`,
      recovery: "Rerun mstar view decisions --wait --timeout <seconds> with a larger timeout, or run mstar view decisions to inspect current receipts.",
    });
  }
  const refreshedCatalog = waitOutcome.waited
    ? buildPacketCatalog(roots, randomBytes(32).toString("hex"))
    : catalog;
  const refreshedSelection = waitOutcome.waited
    ? selectViewTarget(refreshedCatalog, parsed.data.bundle, { roots })
    : selection;
  const decisions = refreshedSelection.ok ? refreshedSelection.decisions : selection.decisions;
  const records = parsed.data.pending ? [] : waitOutcome.records;
  return {
    version: 1,
    command: DECISIONS_ID,
    status: "ok",
    code: DECISIONS_ID,
    exitCode: 0,
    data: {
      decisions,
      records,
      newRecords: waitOutcome.newRecords,
      waited: waitOutcome.waited,
    },
  };
}

const SERVE_OPTIONS: CommandDefinition["cli"]["options"] = [
  { key: "bind", flags: "--bind <address>", required: false, defaultValue: "auto", help: "Bind address: auto, 127.0.0.1, tailscale, lan, or a specific IP address; auto prefers the first Tailscale 100.64.0.0/10 IPv4 interface and falls back to 127.0.0.1." },
  { key: "port", flags: "--port <port>", required: false, defaultValue: 0, help: "Bind port 0 to request an available local port; values 0-65535 are accepted." },
  { key: "target", flags: "--target <selector>", required: false, help: "Narrow the view to an exact bundle id, exact relPath, file path under {HARNESS_DIR}/{notes,iterations,evidence}/, or unique title substring." },
  { key: "file", flags: "--file <subPath>", required: false, help: "Open this packet-relative file path inside the --target packet; requires --target and overrides a file path passed to --target." },
  { key: "embed", flags: "--embed <mode>", required: false, help: "Render compact embed chrome for a sidebar or panel host: sidebar or panel; defaults to off." },
  { key: "frameAncestors", flags: "--frame-ancestors <origins>", required: false, help: "Comma-separated CSP frame-ancestors allowlist of 'self' or explicit http(s) origins; defaults to 'self' with --embed and 'none' otherwise." },
  { key: "bundle", flags: "--bundle <path>", required: false, help: "Serve a verified Portable Artifact Bundle unpacked into a temporary directory (read-only)." },
  { key: "lang", flags: "--lang <lang>", required: false, defaultValue: "auto", help: "Workbench chrome language: auto, zh, or en; auto resolves from language preferences (defaults to auto)." },
  { key: "open", flags: "--open", required: false, defaultValue: false, help: "Open the workbench URL in a browser; defaults to false." },
  { key: "qr", flags: "--qr", required: false, defaultValue: false, help: "Write a terminal QR code for the workbench URL to stderr; defaults to false." },
  { key: "readOnly", flags: "--read-only", required: false, defaultValue: false, help: "Refuse owner decision writes and serve the catalog read-only; defaults to false." },
  { key: "trustProxy", flags: "--trust-proxy <host-or-origin[,...]>", required: false, help: "Comma-separated startup allowlist of trusted proxy hosts or http(s) origins (bare host[:port] or http(s)://host[:port]); forwarded headers are trusted only from loopback peers when X-Forwarded-Host matches an entry; omit to disable." },
  { key: "harness", flags: "--harness <path>", required: false, help: "Use this harness root instead of the root discovered from the working directory." },
];

export function getViewCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: SERVE_ID,
      cli: {
        path: ["view", "serve"],
        arguments: [],
        options: SERVE_OPTIONS,
      },
      input: serveInputSchema,
      output: commandEnvelopeSchema,
      effects: ["service"],
      rootInputs: ["harness"],
      description: "Start the Morning Star review workbench on a loopback, Tailscale, LAN, or specific IP interface: packet views, sandboxed prototypes, pending owner decisions, and append-only decision receipts; the listener lasts for the connection.",
      execute: executeServe,
    },
    {
      id: DECISIONS_ID,
      cli: {
        path: ["view", "decisions"],
        arguments: [],
        options: [
          { key: "pending", flags: "--pending", required: false, defaultValue: false, help: "Return only the pending decision set without receipt history; defaults to false." },
          { key: "bundle", flags: "--bundle <id>", required: false, help: "Filter to one bundle id, exact relPath, or unique title substring." },
          { key: "wait", flags: "--wait", required: false, defaultValue: false, help: "Block until a new owner decision receipt is appended using filesystem watching; defaults to false." },
          { key: "timeout", flags: "--timeout <seconds>", required: false, defaultValue: 300, help: "Maximum seconds to wait with --wait before refusing with view.wait-timeout; defaults to 300 (max 86400)." },
          { key: "since", flags: "--since <receiptId>", required: false, help: "With --wait and --bundle, return immediately if receipts strictly after this receiptId already exist; an unknown receiptId waits from the current baseline." },
          { key: "harness", flags: "--harness <path>", required: false, help: "Read from this harness root instead of the root discovered from the working directory." },
        ],
      },
      input: decisionsInputSchema,
      output: commandEnvelopeSchema,
      effects: ["read"],
      rootInputs: ["harness"],
      description: "Read pending owner decisions and append-only decision receipts for bundle packets under the notes and evidence view roots without starting a server.",
      execute: executeDecisions,
    },
    {
      id: LIST_ID,
      cli: {
        path: ["view", "list"],
        arguments: [],
        options: [
          { key: "root", flags: "--root <root>", required: false, help: "Filter to one view root: notes, iterations, or evidence." },
          { key: "pending", flags: "--pending", required: false, defaultValue: false, help: "Return only bundles with pending owner decisions; defaults to false." },
          { key: "harness", flags: "--harness <path>", required: false, help: "Read from this harness root instead of the root discovered from the working directory." },
        ],
      },
      input: listInputSchema,
      output: commandEnvelopeSchema,
      effects: ["read"],
      rootInputs: ["harness"],
      description: "List review packet bundles and their honest decision counts under notes, iterations, and evidence without starting a server.",
      execute: executeList,
    },
    {
      id: DECIDE_ID,
      cli: {
        path: ["view", "decide"],
        arguments: [],
        options: [
          { key: "bundle", flags: "--bundle <id>", required: true, help: "Exact bundle id (<root>:<relPath>) or unique exact relPath; fuzzy title substrings and file paths are refused." },
          { key: "key", flags: "--key <decisionKey>", required: true, help: "Decision key from mstar view decisions --pending." },
          { key: "revision", flags: "--revision <targetRevision>", required: true, help: "Current targetRevision matching the pending decision." },
          { key: "action", flags: "--action <action>", required: true, help: "Decision action (for example lock-direction, request-revision, select, or an offered option id)." },
          { key: "option", flags: "--option <selectedOption>", required: false, help: "Selected option id when --action is select." },
          { key: "note", flags: "--note <text>", required: false, help: "Optional Owner note recorded with the decision receipt." },
          { key: "supersedes", flags: "--supersedes <decisionId>", required: false, help: "Latest active decisionId to supersede when revising an existing decision." },
          { key: "harness", flags: "--harness <path>", required: false, help: "Write to this harness root instead of the root discovered from the working directory." },
        ],
      },
      input: decideInputSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      rootInputs: ["harness"],
      description: "CLI-only: append one Owner decision receipt to a notes or evidence bundle's owner-decisions.md without starting a server.",
      execute: executeDecide,
    },
  ];
}
