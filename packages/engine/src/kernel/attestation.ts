import { ACTIVATION_PROTOCOL_VERSION, compareVersions, readDeclaredNodeFloor } from "./core.js";

export { ACTIVATION_PROTOCOL_VERSION };

/** Stable refusal codes of the activation/retirement transport. */
export type StoreActivationErrorCode =
  | "store.attestation-invalid"
  | "store.operator-required"
  | "store.activation-blocked"
  | "store.activation-stale"
  | "store.not-active"
  | "store.stale-epoch"
  | "store.migration-source-changed"
  | "store.legacy-write-detected"
  | "store.activation-catalog-pending";

export class StoreActivationError extends Error {
  readonly code: StoreActivationErrorCode;

  constructor(code: StoreActivationErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "StoreActivationError";
    this.code = code;
  }
}

export type AttestationConsumerKind = "cli" | "host-plugin" | "hook" | "coordinator";

export type AttestationDisposition =
  | "reloaded"
  | "upgraded"
  | "excluded:not-this-control-root"
  | "excluded:no-store-access"
  | "excluded:superseded-binary";

/** One concrete installed consumer of this control root. */
export type InstalledConsumerAttestation = {
  entryId: string;
  kind: AttestationConsumerKind;
  entrypoint: string;
  runtime: "node";
  runtimeVersion: string;
  version: string;
  current: boolean;
  disposition: AttestationDisposition;
};

/** One session that had to be quiesced before the barrier. */
export type StoppedSessionAttestation = {
  sessionId: string;
  host: string;
  state: "stopped" | "reloaded";
};

/** One handle an operator explicitly asserts must be gone before a fence. */
export type CutoverStoppedHandle = {
  kind: "process" | "session" | "host" | "consumer";
  id: string;
};

/** Cutover-scope block of an attestation. */
export type CutoverAttestation = {
  repoKey: string;
  mode: "local" | "mirror";
  controlRoot: string;
  sourceStoreId: string;
  sourceEpoch: number;
  schemaVersion: number;
  stoppedHandles: CutoverStoppedHandle[];
  allHandlesStopped: true;
};

/** Operator attestation of the activation/recovery barrier. */
export type ActivationAttestation = {
  version: number;
  attestedAt: string;
  operator: { actor: string; authorizationRef: string };
  consumers: InstalledConsumerAttestation[];
  stoppedSessions: StoppedSessionAttestation[];
  cutover?: CutoverAttestation;
};

export const CONSUMER_KINDS: Record<AttestationConsumerKind, true> = {
  cli: true,
  "host-plugin": true,
  hook: true,
  coordinator: true,
};

export const DISPOSITIONS: Record<AttestationDisposition, true> = {
  reloaded: true,
  upgraded: true,
  "excluded:not-this-control-root": true,
  "excluded:no-store-access": true,
  "excluded:superseded-binary": true,
};

export const SESSION_STATES: Record<"stopped" | "reloaded", true> = { stopped: true, reloaded: true };

export const CUTOVER_HANDLE_KINDS: Record<CutoverStoppedHandle["kind"], true> = {
  process: true,
  session: true,
  host: true,
  consumer: true,
};

function attestationRefusal(message: string): never {
  throw new StoreActivationError("store.attestation-invalid", message);
}

function activationBlocked(message: string): never {
  throw new StoreActivationError("store.activation-blocked", message);
}

function attestationObject(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) attestationRefusal(`${what} must be an object`);
  return value as Record<string, unknown>;
}

function attestationKeys(object: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      attestationRefusal(
        `${what} declares an undeclared field "${key}"; the attestation records only installed entrypoints/versions, ` +
          `quiesced sessions, the approving operator and (for a collaboration cutover) the cutover scope \u2014 never ` +
          `session credentials or other data.`,
      );
    }
  }
}

function attestationString(object: Record<string, unknown>, key: string, what: string): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim() === "") attestationRefusal(`${what}.${key} must be a nonblank string`);
  return value;
}

function cutoverAttestation(raw: unknown): CutoverAttestation {
  const what = "the attestation.cutover";
  const block = attestationObject(raw, what);
  attestationKeys(
    block,
    ["repoKey", "mode", "controlRoot", "sourceStoreId", "sourceEpoch", "schemaVersion", "stoppedHandles", "allHandlesStopped"],
    what,
  );
  const mode = block.mode;
  if (mode !== "local" && mode !== "mirror") attestationRefusal(`${what}.mode must be "local" or "mirror"`);
  const positive = (key: "sourceEpoch" | "schemaVersion"): number => {
    const value = block[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      attestationRefusal(`${what}.${key} must be a positive integer`);
    }
    return value;
  };
  if (!Array.isArray(block.stoppedHandles) || block.stoppedHandles.length === 0) {
    attestationRefusal(
      `${what}.stoppedHandles must name at least one stopped handle; an empty list is not evidence that no old process ` +
        `holds the store`,
    );
  }
  const stoppedHandles = block.stoppedHandles.map((entry: unknown, index: number): CutoverStoppedHandle => {
    const handleWhat = `${what}.stoppedHandles[${index}]`;
    const handle = attestationObject(entry, handleWhat);
    attestationKeys(handle, ["kind", "id"], handleWhat);
    const kind = handle.kind;
    if (typeof kind !== "string" || !Object.hasOwn(CUTOVER_HANDLE_KINDS, kind)) {
      attestationRefusal(`${handleWhat}.kind must be one of ${Object.keys(CUTOVER_HANDLE_KINDS).join(", ")}`);
    }
    return { kind: kind as CutoverStoppedHandle["kind"], id: attestationString(handle, "id", handleWhat) };
  });
  if (block.allHandlesStopped !== true) {
    attestationRefusal(
      `${what}.allHandlesStopped must be the literal true: the operator asserts that EVERY process, host, CLI and ` +
        `consumer that could hold the combined store is stopped, and the fence cannot be undone`,
    );
  }
  return {
    repoKey: attestationString(block, "repoKey", what),
    mode,
    controlRoot: attestationString(block, "controlRoot", what),
    sourceStoreId: attestationString(block, "sourceStoreId", what),
    sourceEpoch: positive("sourceEpoch"),
    schemaVersion: positive("schemaVersion"),
    stoppedHandles,
    allHandlesStopped: true,
  };
}

function attestationHeader(raw: Record<string, unknown>): {
  attestedAt: string;
  operator: { actor: string; authorizationRef: string };
} {
  if (raw.version !== ACTIVATION_PROTOCOL_VERSION) {
    attestationRefusal(`the attestation version must be ${ACTIVATION_PROTOCOL_VERSION}`);
  }
  const attestedAt = attestationString(raw, "attestedAt", "the attestation");
  if (!Number.isFinite(Date.parse(attestedAt))) attestationRefusal("the attestation.attestedAt must be an ISO/RFC3339 instant");

  const operator = attestationObject(raw.operator, "the attestation.operator");
  attestationKeys(operator, ["actor", "authorizationRef"], "the attestation.operator");
  return {
    attestedAt,
    operator: {
      actor: attestationString(operator, "actor", "the attestation.operator"),
      authorizationRef: attestationString(operator, "authorizationRef", "the attestation.operator"),
    },
  };
}

function stoppedSessionsOf(raw: Record<string, unknown>): StoppedSessionAttestation[] {
  if (!Array.isArray(raw.stoppedSessions)) attestationRefusal("the attestation.stoppedSessions must be an array (possibly empty)");
  return raw.stoppedSessions.map((entry, index) => {
    const what = `the attestation.stoppedSessions[${index}]`;
    const session = attestationObject(entry, what);
    attestationKeys(session, ["sessionId", "host", "state"], what);
    const state = session.state;
    if (typeof state !== "string" || !Object.hasOwn(SESSION_STATES, state)) {
      activationBlocked(`${what}.state must be "stopped" or "reloaded"; a running or queued session is not quiesced and stops the barrier`);
    }
    return {
      sessionId: attestationString(session, "sessionId", what),
      host: attestationString(session, "host", what),
      state: state as "stopped" | "reloaded",
    };
  });
}

/** Validate an activation-scope attestation and project it onto the declared shape. */
export function validateActivationAttestation(value: unknown): ActivationAttestation {
  const raw = attestationObject(value, "the attestation");
  attestationKeys(raw, ["version", "attestedAt", "operator", "consumers", "stoppedSessions", "cutover"], "the attestation");
  const { attestedAt, operator } = attestationHeader(raw);

  if (!Array.isArray(raw.consumers)) attestationRefusal("the attestation.consumers must be an array");
  if (raw.consumers.length === 0) {
    activationBlocked(
      "the attestation must attest at least one installed consumer (entrypoint, version and disposition); a merely merged " +
        "source tree is not installed-consumer readiness",
    );
  }
  const consumers: InstalledConsumerAttestation[] = raw.consumers.map((entry, index) => {
    const what = `the attestation.consumers[${index}]`;
    const consumer = attestationObject(entry, what);
    attestationKeys(
      consumer,
      ["entryId", "kind", "entrypoint", "runtime", "runtimeVersion", "version", "current", "disposition"],
      what,
    );
    const kind = consumer.kind;
    if (typeof kind !== "string" || !Object.hasOwn(CONSUMER_KINDS, kind)) {
      attestationRefusal(`${what}.kind must be one of ${Object.keys(CONSUMER_KINDS).join(", ")}`);
    }
    const runtime = consumer.runtime;
    if (runtime !== "node") {
      attestationRefusal(
        `${what}.runtime must be "node" (got ${JSON.stringify(runtime)}); a consumer is an installed entrypoint that opens the store, ` +
          "and Bun is this project's development toolchain, not a runtime a consumer runs on. Attest the Node entrypoint that opens the store",
      );
    }
    const entryId = attestationString(consumer, "entryId", what);
    const runtimeVersion = attestationString(consumer, "runtimeVersion", what);
    const floor = readDeclaredNodeFloor();
    if (floor === null) {
      attestationRefusal(
        `${what} cannot be checked for runtime compatibility: no visible manifest declares engines.node (run this from an installed CLI or a full checkout, ` +
          "not from a copied bundle), so the consumer's Node version cannot be compared against the floor",
      );
    }
    if (compareVersions(runtimeVersion, floor) < 0) {
      activationBlocked(
        `${what} (${entryId}) reports ${runtime} ${runtimeVersion}, below the ${floor} floor; an old binary is not a ` +
          `compatible consumer. Upgrade/reload it or exclude it explicitly.`,
      );
    }
    const disposition = consumer.disposition;
    if (typeof disposition !== "string" || !Object.hasOwn(DISPOSITIONS, disposition)) {
      activationBlocked(
        `${what}.disposition must be one of ${Object.keys(DISPOSITIONS).join(", ")}; a consumer left running/unattested ` +
          `stops the barrier \u2014 if a host cannot reload safely, stop at the exact user-restart step instead`,
      );
    }
    if (typeof consumer.current !== "boolean") attestationRefusal(`${what}.current must be a boolean`);
    return {
      entryId,
      kind: kind as AttestationConsumerKind,
      entrypoint: attestationString(consumer, "entrypoint", what),
      runtime,
      runtimeVersion,
      version: attestationString(consumer, "version", what),
      current: consumer.current,
      disposition: disposition as AttestationDisposition,
    };
  });
  const current = consumers.filter((consumer) => consumer.current);
  if (current.length === 0) {
    activationBlocked(
      "the attestation does not mark a current coordinator; the coordinator driving this activation must attest its own " +
        "reloaded/upgraded entry, including its queued/reused sessions",
    );
  }
  if (current.length > 1) attestationRefusal(`${current.length} consumers are marked current; exactly one current coordinator is allowed`);
  if (current[0]!.kind !== "coordinator") {
    attestationRefusal(
      `the current consumer is attested as "${current[0]!.kind}"; the current-coordinator attestation must be a coordinator entry`,
    );
  }

  if (!Array.isArray(raw.stoppedSessions)) attestationRefusal("the attestation.stoppedSessions must be an array (possibly empty)");
  const stoppedSessions = stoppedSessionsOf(raw);
  const cutover = raw.cutover === undefined ? undefined : cutoverAttestation(raw.cutover);

  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt,
    operator,
    consumers,
    stoppedSessions,
    ...(cutover === undefined ? {} : { cutover }),
  };
}

/** Validate a recovery-scope attestation and project it onto the declared shape. */
export function validateRecoveryAttestation(value: unknown): ActivationAttestation {
  const raw = attestationObject(value, "the attestation");
  attestationKeys(raw, ["version", "attestedAt", "operator", "consumers", "stoppedSessions", "cutover"], "the attestation");
  const { attestedAt, operator } = attestationHeader(raw);
  const cutover = raw.cutover === undefined ? undefined : cutoverAttestation(raw.cutover);
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt,
    operator,
    consumers: [],
    stoppedSessions: stoppedSessionsOf(raw),
    ...(cutover === undefined ? {} : { cutover }),
  };
}
