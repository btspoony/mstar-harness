import { ACTIVATION_PROTOCOL_VERSION, readHarnessVersionOrNull } from "./core.js";
import type { ActivationAttestation, StoppedSessionAttestation } from "./attestation.js";

/** Process facts a consumer row attests, resolved once by the caller. */
export type ProvisionProcessFacts = {
  entrypoint: string | undefined;
  runtimeVersion: string;
  isBun: boolean;
  harnessVersion?: string | null;
};

/** The production process facts describing the executing entrypoint. */
export function currentProcessFacts(): ProvisionProcessFacts {
  return {
    entrypoint: process.argv[1],
    runtimeVersion: process.versions.node,
    isBun: process.versions.bun !== undefined,
  };
}

export type ProvisionedActivation =
  | { ok: true; document: ActivationAttestation }
  | { ok: false; cause: "bun-runtime" | "missing-entrypoint" | "missing-manifest"; message: string };

export type ProvisionInput = {
  actor: string;
  authorizationRef: string;
  attestedAt: string;
  stoppedSessions: readonly StoppedSessionAttestation[];
};

/** Build an ACTIVATION-scope attestation document from live process facts. */
export function provisionActivationDocument(
  input: ProvisionInput,
  facts: ProvisionProcessFacts = currentProcessFacts(),
): ProvisionedActivation {
  if (facts.isBun) {
    return {
      ok: false,
      cause: "bun-runtime",
      message:
        "the running process is Bun, which is never an admissible consumer runtime, so a Node consumer row cannot be attested",
    };
  }
  if (facts.entrypoint === undefined || facts.entrypoint.trim() === "") {
    return {
      ok: false,
      cause: "missing-entrypoint",
      message: "the executing entrypoint is not identifiable (`process.argv[1]` is absent)",
    };
  }
  const version = facts.harnessVersion === undefined ? readHarnessVersionOrNull() : facts.harnessVersion;
  if (version === null || version.trim() === "") {
    return {
      ok: false,
      cause: "missing-manifest",
      message:
        "no visible manifest declares the installed harness version (`packages/*/package.json` or the repo root), so the consumer row's version cannot be attested",
    };
  }
  return {
    ok: true,
    document: {
      version: ACTIVATION_PROTOCOL_VERSION,
      attestedAt: input.attestedAt,
      operator: { actor: input.actor, authorizationRef: input.authorizationRef },
      consumers: [
        {
          entryId: basename(facts.entrypoint),
          kind: "coordinator",
          entrypoint: facts.entrypoint,
          runtime: "node",
          runtimeVersion: facts.runtimeVersion,
          version,
          current: true,
          disposition: "reloaded",
        },
      ],
      stoppedSessions: [...input.stoppedSessions],
    },
  };
}

/** Build a RECOVERY-scope attestation document (`consumers: []`). */
export function provisionRecoveryDocument(input: ProvisionInput): ActivationAttestation {
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: input.attestedAt,
    operator: { actor: input.actor, authorizationRef: input.authorizationRef },
    consumers: [],
    stoppedSessions: [...input.stoppedSessions],
  };
}

function basename(entrypoint: string): string {
  const normalized = entrypoint.replaceAll("\\", "/");
  const last = normalized.lastIndexOf("/");
  return last === -1 ? normalized : normalized.slice(last + 1);
}
