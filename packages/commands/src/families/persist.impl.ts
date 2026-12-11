import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { validateMstarReviewV1 } from "@mstar-harness/engine/review-qc";
import { createFsStore, getArtifactStore, guardInjectedStore, loadStoreModule, resolveArtifactPath } from "@mstar-harness/engine/workflow";
import type { ArtifactStore } from "@mstar-harness/engine/workflow";
import { resolveCliPath } from "../host-health.js";
import { refusalEnvelope } from "../envelope.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { callHarness } from "./root-selector.js";
import { kindSchema, type PersistKind, type PersistVerb } from "./persist.js";

/**
 * The engine-reading half of the persist family: the review schema validator,
 * the artifact store, and the document I/O. Only `./persist.js` reaches it,
 * inside the asynchronous `execute` boundary, so publishing the catalog never
 * initializes `review-qc` or `workflow`.
 */
export type PersistInput = {
  kind: string; key: string; input?: string; file?: string; store?: string; schema?: string; harness?: string;
  validate?: boolean; versioned?: boolean;
};

function ok<T>(command: string, data: T): CommandEnvelope<T> {
  return { version: 1, command, status: "ok", code: "persist.ok", exitCode: 0, data };
}


function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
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
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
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
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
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
  if (file === undefined) return refusalEnvelope({ command: command, status: "usage", code: "command.invalid-input", exitCode: 2, message: "input or file is required; protocol stdin is never read implicitly" });
  const requested = resolveCliPath(file, cwd);
  if (!existsSync(requested)) return refusalEnvelope({ command: command, status: "refused", code: "persist.input-file-not-found", exitCode: 1, message: `persist payload file not found: ${requested}`, recovery: "Make the payload file readable at the reported path, then run mstar persist write review --key <key> --file <path> to retry." });
  try {
    return readFileSync(requested, "utf8");
  } catch (error) {
    return refusalEnvelope({ command: command, status: "refused", code: "persist.input-read-failed", exitCode: 1, message: messageOf(error), recovery: "Correct the file permissions at the reported path, then run mstar persist write review --key <key> --file <path> to retry." });
  }
}
function isFailure(value: unknown): value is CommandEnvelope<never> {
  return value !== null && typeof value === "object" && "status" in value && value.status !== "ok";
}
export async function executePersist(id: PersistVerb, input: PersistInput, context: InvocationContext): Promise<CommandEnvelope> {
  switch (id) {
    case "persist.write": {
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
    }
    case "persist.get": {
        const id = "persist.get";
        const kind = parseKind(input.kind, id);
        if (isFailure(kind)) return kind;
        if (input.key === "") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "key must be non-empty" });
        const keyProblem = invalidKey(kind, input.key);
        if (keyProblem !== null) return refusalEnvelope({ command: id, status: "refused", code: "persist.key-refused", exitCode: 1, message: keyProblem, recovery: "Correct the key against the supported kind and key constraints, then run mstar persist get review --key <key> to retry." });
        if (input.validate === true && input.versioned === true) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "persist get: --validate and --versioned are exclusive — a versioned read returns the raw bytes and does not run the kind validator", recovery: "Run mstar persist get review --key <key> --versioned for the version token, or drop --versioned to validate the payload." });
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
    }
    case "persist.list": {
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
    }
    case "persist.delete": {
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
    }
  }
}
