import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { persistPayloadContracts } from "@mstar-harness/engine/kernel";
import { validateMstarReviewV1 } from "@mstar-harness/engine/review-qc";
import { createFsStore, getArtifactStore, guardInjectedStore, loadStoreModule, resolveArtifactPath } from "@mstar-harness/engine/workflow";
import type { ArtifactStore } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { resolveCliPath } from "../host-health.js";
import { refusalEnvelope } from "../envelope.js";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope } from "../types.js";
import { callHarness } from "./root-selector.js";

const payloadContracts = persistPayloadContracts();
const kinds = Object.keys(payloadContracts) as ["review", "json"];
const kindSchema = z.enum(kinds);
type PersistKind = (typeof kinds)[number];
function payloadSchema(fields: Readonly<Record<string, { readonly required: boolean; readonly type: string }>>): z.ZodType {
  const shape = Object.fromEntries(Object.entries(fields).map(([name, field]) => {
    const value = field.type === "string" ? z.string() : field.type === "number" ? z.number() : field.type === "array" ? z.array(z.unknown()) : field.type === "object" ? z.record(z.string(), z.unknown()) : z.unknown();
    return [name, field.required ? value : value.optional()];
  }));
  return z.object(shape).passthrough();
}


/**
 * The `json` kind's out-of-contract record, verbatim from the engine contract
 * (`PERSIST_PAYLOAD_CONTRACTS.json`): arbitrary JSON has no domain validator,
 * and the typed alternative is `review`. The same statement is published on
 * both surfaces a caller reads before writing — the kind's schema description
 * in `mstar schema --command persist.write` and the document options in
 * `mstar persist write --help` — so the escape hatch never looks like an
 * undocumented empty schema.
 */
const jsonKindContract = `${payloadContracts.json.reason} ${payloadContracts.json.alternative}`;
const payloadSchemas = {
  review: { schema: payloadSchema(payloadContracts.review.schema) },
  json: { schema: z.unknown().describe(jsonKindContract) },
} as const;
/** One document option's help: which kind is typed, and why `json` is not. */
const documentHelp = `Document for the addressed kind: review is the typed mstar.review/v1 envelope the engine validates; json is an opaque escape — ${jsonKindContract}`;

function ok<T>(command: string, data: T): CommandEnvelope<T> {
  return { version: 1, command, status: "ok", code: "persist.ok", exitCode: 0, data };
}


function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The one key contract for every persist verb (write / get / delete). A key is
 * a **logical name inside a kind**, never a path: `json` is the single kind
 * whose key is an absolute path (the store contract's escape hatch), and even
 * there the store refuses `..` segments. Everything else must be a single safe
 * component, so a key can neither climb out of its `kind/` namespace nor be
 * silently reinterpreted as one. Returns the refusal message, or `null` when
 * the key is admissible. The empty key is handled by the caller as a usage
 * error (its pre-existing classification).
 *
 * The refusals are phrased as the store's own, because this is the same rule
 * applied one layer earlier: the adapter rejects a key the store would have
 * rejected anyway, before any payload is read.
 */
function invalidKey(kind: PersistKind, key: string): string | null {
  if (key === "") return null;
  const segments = key.split(/[\\/]+/);
  if (kind === "json") {
    if (!path.isAbsolute(key)) return `json key must be an absolute path \u2014 got ${JSON.stringify(key)}`;
    if (segments.includes("..")) return `json key must not contain ".." segments \u2014 got ${JSON.stringify(key)}`;
    return null;
  }
  if (segments.includes("..")) return `${kind} key must not contain ".." segments \u2014 got ${JSON.stringify(key)}`;
  if (path.isAbsolute(key) || segments.length > 1 || key === "." || !/^[A-Za-z0-9._-]+$/.test(key)) {
    return `${kind} key must be a single safe path component ([A-Za-z0-9._-]+; not "", ".", "..", or containing "/" or "\\") \u2014 got ${JSON.stringify(key)}`;
  }
  return null;
}

function errorCode(error: unknown, fallback: string): string {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : fallback;
}

/** why: typed harness/store/coordination refusals keep their code at the envelope level;
 * everything else stays the verb-level refusal, not an OS error code. */
function refusalCodeOf(error: unknown, fallback: string): string {
  const code = errorCode(error, fallback);
  return code.startsWith("harness.") || code.startsWith("store.") || code.startsWith("coordination.") ? code : fallback;
}

function validatePayload(kind: PersistKind, payload: unknown): void {
  if (kind !== "review") return;
  const gate = validateMstarReviewV1(payload);
  if (!gate.ok) throw new Error(`refusing to persist invalid ${kind} document: ${gate.violations.map((v) => `[${v.severity}] ${v.code}: ${v.message}`).join("; ")}`);
}

/** why: Resolve the store for one persist verb. `root` is the call's validated
 * harness (`input.harness`) when one is named, otherwise the invocation root:
 * the launcher pin on a pinned MCP connection, the CLI-derived fixed root
 * otherwise. A blank selector is absent, never a cwd-relative store, and the
 * FsStore classifies protected targets against the same root it writes. An
 * injected `--store`/`MSTAR_STORE_MODULE` module keeps precedence — it owns its
 * own root — and a null root keeps the ambient artifact-store fallback.
 */
async function resolveStore(storeFlag: string | undefined, root: string | null): Promise<ArtifactStore> {
  if (storeFlag !== undefined) return guardInjectedStore(await loadStoreModule(storeFlag));
  const envStore = process.env.MSTAR_STORE_MODULE;
  if (envStore !== undefined) return guardInjectedStore(await loadStoreModule(envStore));
  return root === null ? getArtifactStore() : createFsStore(root);
}

function parseKind(kind: unknown, command: string): PersistKind | CommandEnvelope<never> {
  const parsed = kindSchema.safeParse(kind);
  if (parsed.success) return parsed.data;
  if (kind === "residuals") {
    return refusalEnvelope({ command: command, status: "refused", code: "persist.kind-retired", exitCode: 1, message: "persist residuals is retired; the issue store is the only findings authority", recovery: "The issue store is the sole findings authority; inspect registered findings with mstar issue list before using an issue lifecycle operation." });
  }
  return refusalEnvelope({ command: command, status: "usage", code: "command.invalid-input", exitCode: 2, message: "kind must be review or json" });
}

function readPayload(input: string | undefined, file: string | undefined, cwd: string, command: string): string | CommandEnvelope<never> {
  if (input !== undefined && file !== undefined) return refusalEnvelope({ command: command, status: "usage", code: "command.invalid-input", exitCode: 2, message: "input and file are mutually exclusive" });
  if (input !== undefined) return input;
  if (file === undefined) return refusalEnvelope({ command: command, status: "usage", code: "command.invalid-input", exitCode: 2, message: "provide input or file; protocol stdin is never read implicitly" });
  const requested = resolveCliPath(file, cwd);
  if (!existsSync(requested)) return refusalEnvelope({ command: command, status: "refused", code: "persist.input-file-not-found", exitCode: 1, message: `persist payload file not found: ${requested}`, recovery: "Make the payload file readable at the reported path, then run mstar persist write review --key <key> --file <path> to retry." });
  try {
    return readFileSync(requested, "utf8");
  } catch (error) {
    return refusalEnvelope({ command: command, status: "refused", code: "persist.input-read-failed", exitCode: 1, message: messageOf(error), recovery: "Correct the file permissions at the reported path, then run mstar persist write review --key <key> --file <path> to retry." });
  }
}

function command<I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> {
  return definition;
}

function isFailure(value: unknown): value is CommandEnvelope<never> {
  return value !== null && typeof value === "object" && "status" in value && value.status !== "ok";
}


export function getPersistCommandDefinitions(): readonly CommandDefinition[] {
  const output = commandEnvelopeSchema;
  return [
    command({
      id: "persist.write",
      cli: {
        path: ["persist", "write"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }],
        options: [
          { key: "key", flags: "--key <key>", required: true },
          { key: "input", flags: "--input <json>", required: false, help: documentHelp },
          { key: "file", flags: "--file <path>", required: false, help: documentHelp },
          { key: "store", flags: "--store <module>", required: false },
          { key: "schema", flags: "--schema <id>", required: false },
          { key: "harness", flags: "--harness <path>", required: false },
        ],
      },
      input: z.object({ kind: z.string(), key: z.string().min(1), input: z.string().optional(), file: z.string().optional(), store: z.string().optional(), schema: z.string().optional(), harness: z.string().optional() }),
      payloads: payloadSchemas,
      output, effects: ["write"], description: "Replace one persisted review or JSON document.",
      async execute(input, context) {
        const id = "persist.write";
        const kind = parseKind(input.kind, id);
        if (isFailure(kind)) return kind;
        if (input.key === "") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "key must be non-empty" });
        const keyProblem = invalidKey(kind, input.key);
        if (keyProblem !== null) return refusalEnvelope({ command: id, status: "refused", code: "persist.key-refused", exitCode: 1, message: keyProblem, recovery: "Correct the key against the supported kind and key constraints, then run mstar persist write review --key <key> --input <json> to retry." });
        const raw = readPayload(input.input, input.file, context.cwd, id);
        if (typeof raw !== "string") return raw;
        let payload: unknown;
        try { payload = JSON.parse(raw); } catch (error) { return refusalEnvelope({ command: id, status: "refused", code: "persist.invalid-json", exitCode: 1, message: `persist payload is not valid JSON: ${messageOf(error)}`, recovery: "Correct the JSON syntax, then run mstar persist write review --key <key> --input <json> to retry." }); }
        try {
          validatePayload(kind, payload);
          const store = await resolveStore(input.store, callHarness(input.harness, context));
          await store.put({ kind, key: input.key, payload, ...(input.schema === undefined ? {} : { schema: input.schema }) });
          return ok(id, { kind, key: input.key });
        } catch (error) {
          return refusalEnvelope({ command: id, status: "refused", code: "persist.write-refused", exitCode: 1, message: messageOf(error), details: { underlyingCode: refusalCodeOf(error, "persist.write-refused") }, recovery: "Correct the reported store or payload issue, then run mstar persist write review --key <key> --input <json> to retry." });
        }
      },
    }),
    command({
      id: "persist.get",
      cli: { path: ["persist", "get"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }], options: [{ key: "key", flags: "--key <key>", required: true }, { key: "validate", flags: "--validate", required: false }, { key: "versioned", flags: "--versioned", required: false }, { key: "store", flags: "--store <module>", required: false }, { key: "harness", flags: "--harness <path>", required: false }] },
      input: z.object({ kind: z.string(), key: z.string().min(1), validate: z.boolean().optional(), versioned: z.boolean().optional(), store: z.string().optional(), harness: z.string().optional() }),
      output, effects: ["read"], description: "Read one persisted document.",
      async execute(input, context) {
        const id = "persist.get";
        const kind = parseKind(input.kind, id);
        if (isFailure(kind)) return kind;
        if (input.key === "") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "key must be non-empty" });
        const keyProblem = invalidKey(kind, input.key);
        if (keyProblem !== null) return refusalEnvelope({ command: id, status: "refused", code: "persist.key-refused", exitCode: 1, message: keyProblem, recovery: "Correct the key against the supported kind and key constraints, then run mstar persist get review --key <key> to retry." });
        try {
          const store = await resolveStore(input.store, callHarness(input.harness, context));
          if (input.versioned === true) {
            const root = (store as ArtifactStore & { root?: unknown }).root;
            if (typeof root !== "string") return refusalEnvelope({ command: id, status: "refused", code: "coordination.local-store-required", exitCode: 1, message: "versioned reads require the local FsStore", recovery: "Read versioned bytes through the local FsStore; run mstar persist get review --key <key> --versioned." });
            const ref = { kind, key: input.key };
            const payload = await store.get(ref);
            if (payload === undefined) return ok(id, { payload: null, version: "absent" });
            const bytes = readFileSync(resolveArtifactPath(root, ref));
            return ok(id, { payload: JSON.parse(bytes.toString("utf8")), version: `sha256:${createHash("sha256").update(bytes).digest("hex")}` });
          }
          const payload = await store.get({ kind, key: input.key });
          if (payload === undefined) return refusalEnvelope({ command: id, status: "refused", code: "persist.not-found", exitCode: 1, message: `persist get ${kind}/${input.key}: no stored document`, recovery: "Create it with mstar persist write review --key <key> --input <json>, then read it with mstar persist get review --key <key>." });
          if (input.validate === true) {
            validatePayload(kind, payload);
            return ok(id, { payload, validation: kind === "json" ? "parse-only" : "ok" });
          }
          return ok(id, { payload });
        } catch (error) {
          return refusalEnvelope({ command: id, status: "refused", code: "persist.get-refused", exitCode: 1, message: messageOf(error), details: { underlyingCode: refusalCodeOf(error, "persist.get-refused") }, recovery: "Correct the reported store or validation failure, then run mstar persist get review --key <key> to retry." });
        }
      },
    }),
    command({
      id: "persist.list",
      cli: { path: ["persist", "list"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }], options: [{ key: "store", flags: "--store <module>", required: false }, { key: "harness", flags: "--harness <path>", required: false }] },
      input: z.object({ kind: z.string(), store: z.string().optional(), harness: z.string().optional() }), output, effects: ["read"], description: "List persisted keys.",
      async execute(input, context) {
        const id = "persist.list";
        const kind = parseKind(input.kind, id);
        if (isFailure(kind)) return kind;
        if (kind === "json") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "ArtifactStore json keys are absolute paths and cannot be listed" });
        try {
          const store = await resolveStore(input.store, callHarness(input.harness, context));
          if (typeof store.list !== "function") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "store does not support list" });
          const refs = await store.list(kind);
          return ok(id, refs.map(({ key }) => key).sort());
        } catch (error) {
          return refusalEnvelope({ command: id, status: "refused", code: "persist.list-refused", exitCode: 1, message: messageOf(error), details: { underlyingCode: refusalCodeOf(error, "persist.list-refused") }, recovery: "Correct the reported store failure, then run mstar persist list review to retry." });
        }
      },
    }),
    command({
      id: "persist.delete",
      cli: { path: ["persist", "delete"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }], options: [{ key: "key", flags: "--key <key>", required: true }, { key: "store", flags: "--store <module>", required: false }, { key: "harness", flags: "--harness <path>", required: false }] },
      input: z.object({ kind: z.string(), key: z.string().min(1), store: z.string().optional(), harness: z.string().optional() }), output, effects: ["write"], description: "Delete one persisted document.",
      async execute(input, context) {
        const id = "persist.delete";
        const kind = parseKind(input.kind, id);
        if (isFailure(kind)) return kind;
        if (input.key === "") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "key must be non-empty" });
        const keyProblem = invalidKey(kind, input.key);
        if (keyProblem !== null) return refusalEnvelope({ command: id, status: "refused", code: "persist.key-refused", exitCode: 1, message: keyProblem, recovery: "Correct the key against the supported kind and key constraints, then run mstar persist delete review --key <key> to retry." });
        try {
          const store = await resolveStore(input.store, callHarness(input.harness, context));
          if (typeof store.delete !== "function") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "store does not support delete" });
          await store.delete({ kind, key: input.key });
          return ok(id, { kind, key: input.key, deleted: true });
        } catch (error) {
          return refusalEnvelope({ command: id, status: "refused", code: "persist.delete-refused", exitCode: 1, message: messageOf(error), details: { underlyingCode: refusalCodeOf(error, "persist.delete-refused") }, recovery: "Correct the reported store or key failure, then run mstar persist delete review --key <key> to retry." });
        }
      },
    }),
  ];
}
