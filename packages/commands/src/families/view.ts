import { randomBytes } from "node:crypto";
import os from "node:os";
import { z } from "zod";
import { LanguageConfigError, resolveLanguagePreferences } from "@mstar-harness/engine/kernel";
import { resolveViewRoots } from "@mstar-harness/engine/view";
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
import { buildPacketCatalog, readDecisionRecords, selectViewTarget } from "../view/decisions.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { callHarness } from "./root-selector.js";

const SERVE_ID = "view.serve";
const DECISIONS_ID = "view.decisions";

const BIND_PATTERN = /^(?:127\.0\.0\.1|tailscale|lan|(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]*:[0-9a-fA-F:]*)$/;

const serveInputSchema = z.object({
  bind: z.string().regex(BIND_PATTERN, "bind must be 127.0.0.1, tailscale, lan, or an IP address").default("127.0.0.1"),
  port: z.coerce.number().int().min(0).max(65535).default(0),
  target: z.string().min(1).optional(),
  file: z.string().min(1).optional(),
  lang: z.enum(["auto", "zh", "en"]).default("auto"),
  open: z.boolean().default(false),
  qr: z.boolean().default(false),
  readOnly: z.boolean().default(false),
  trustProxy: z.boolean().default(false),
  harness: z.string().optional(),
}).strict();
type ServeInput = z.infer<typeof serveInputSchema>;

const decisionsInputSchema = z.object({
  pending: z.boolean().default(false),
  bundle: z.string().optional(),
  harness: z.string().optional(),
}).strict();
type DecisionsInput = z.infer<typeof decisionsInputSchema>;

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
    request.lang ?? "auto",
    request.readOnly ?? false,
    request.trustProxy ?? false,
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

function targetFailure(command: string, code: string, error: unknown): CommandEnvelope<never> {
  const { details } = engineErrorFacts(error);
  const message = error instanceof Error ? error.message : String(error);
  const errorRecovery =
    error !== null && typeof error === "object" && "recovery" in error && typeof error.recovery === "string" && error.recovery.trim().length > 0
      ? error.recovery.trim()
      : undefined;
  const recovery = code === "view.target-not-found"
    ? "Run mstar view decisions to list bundle ids, then pass an exact bundle id or relPath."
    : code === "view.file-not-found"
      ? "Run mstar view decisions to list bundle ids, then pass --target <selector> with a viewable --file <subPath>."
      : "Run mstar view decisions to list bundle ids, then pass an exact bundle id or relPath that matches only one bundle.";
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
  const root = resolveHarnessFor(SERVE_ID, parsed.data.harness, context);
  if (!root.ok) return root.envelope;

  let effectiveLang: "auto" | "zh" | "en" = parsed.data.lang;
  if (effectiveLang === "auto") {
    try {
      effectiveLang = resolveLanguagePreferences({
        harnessDir: root.harnessDir,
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
    harnessDir: root.harnessDir,
    port: parsed.data.port,
    bind: parsed.data.bind,
    lang: effectiveLang,
    readOnly: parsed.data.readOnly,
    trustProxy: parsed.data.trustProxy,
    ...(parsed.data.target !== undefined ? { target: parsed.data.target } : {}),
    ...(parsed.data.file !== undefined ? { file: parsed.data.file } : {}),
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

async function executeDecisions(input: DecisionsInput, context: InvocationContext): Promise<CommandEnvelope> {
  if (context.signal.aborted) return cancelled(DECISIONS_ID);
  const parsed = decisionsInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(DECISIONS_ID, parsed.error, input);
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
  const allowed = new Set(selection.packets.map((packet) => packet.bundleId));
  const records = parsed.data.pending
    ? []
    : readDecisionRecords(roots).filter((record) => allowed.has(record.bundleId));
  return {
    version: 1,
    command: DECISIONS_ID,
    status: "ok",
    code: DECISIONS_ID,
    exitCode: 0,
    data: { decisions: selection.decisions, records },
  };
}

export function getViewCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: SERVE_ID,
      cli: {
        path: ["view", "serve"],
        arguments: [],
        options: [
          { key: "bind", flags: "--bind <address>", required: false, defaultValue: "127.0.0.1", help: "Bind address: 127.0.0.1, tailscale, lan, or a specific IP address; defaults to 127.0.0.1." },
          { key: "port", flags: "--port <port>", required: false, defaultValue: 0, help: "Bind port 0 to request an available local port; values 0-65535 are accepted." },
          { key: "target", flags: "--target <selector>", required: false, help: "Narrow the view to an exact bundle id, exact relPath, file path under {HARNESS_DIR}/{notes,iterations,evidence}/, or unique title substring." },
          { key: "file", flags: "--file <subPath>", required: false, help: "Open this packet-relative file path inside the --target packet; requires --target and overrides a file path passed to --target." },
          { key: "lang", flags: "--lang <lang>", required: false, defaultValue: "auto", help: "Workbench chrome language: auto, zh, or en; auto resolves from language preferences (defaults to auto)." },
          { key: "open", flags: "--open", required: false, defaultValue: false, help: "Open the workbench URL in a browser; defaults to false." },
          { key: "qr", flags: "--qr", required: false, defaultValue: false, help: "Write a terminal QR code for the workbench URL to stderr; defaults to false." },
          { key: "readOnly", flags: "--read-only", required: false, defaultValue: false, help: "Refuse owner decision writes and serve the catalog read-only; defaults to false." },
          { key: "trustProxy", flags: "--trust-proxy", required: false, defaultValue: false, help: "Trust X-Forwarded-Host from a loopback proxy peer; defaults to false." },
          { key: "harness", flags: "--harness <path>", required: false, help: "Use this harness root instead of the root discovered from the working directory." },
        ],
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
  ];
}
