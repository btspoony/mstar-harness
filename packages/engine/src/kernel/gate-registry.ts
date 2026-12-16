/**
 * The operational risk each canonical command declares, and the one validator
 * that keeps the declaration complete.
 *
 * The tier is DECLARED per command, never inferred from `effects`: an effect
 * list says what a handler touches, not what an operator risks by admitting
 * it. Three obligations follow, and all three are checks below rather than
 * prose:
 *
 * - a `read` requires no execution token, mutation preflight or review seat, so
 *   a read record whose command requires an `--expect`, or publishes an
 *   execution-token requirement, is refused;
 * - a `reversible-local-write` names the ONE transactional receipt that audits
 *   it (`execution_operations` or `collaboration_operations`). A bare file write
 *   is not an audit record, so a command that cannot prove such a receipt is
 *   not admissible at this tier;
 * - a `destructive-or-privileged` record states its owner, trigger, protected
 *   risk, recovery registration and executable test.
 *
 * This module classifies; it authorizes nothing. The engine's guards,
 * CAS/suspension checks and transaction boundaries stay the enforcement
 * authority and keep their codes.
 *
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md
 */

/** The three tiers a canonical command can be admitted under. */
export const OPERATION_RISKS = ["read", "reversible-local-write", "destructive-or-privileged"] as const;
export type OperationRisk = (typeof OPERATION_RISKS)[number];

/**
 * The operation-receipt table that audits a reversible local write. Both are
 * the engine's own transaction receipts: a write at this tier proves its effect
 * was committed once, under one operation id, and replays without a second
 * audit row. A plain file write is deliberately absent — it is not an audit
 * record, and a command that only writes files belongs to a protected tier.
 */
export const GATE_RECEIPT_SURFACES = ["execution_operations", "collaboration_operations"] as const;
export type GateReceiptSurface = (typeof GATE_RECEIPT_SURFACES)[number];

/**
 * One command's declared tier. `recovery.registrationId` is the refusal code
 * the command's own gate refusal reports, which #1049 registers when the code
 * is in its covered surface; the registry stores the id and never a second copy
 * of the recovery argv.
 */
export type GateRecord = Readonly<{ id: string } & (
  | { risk: "read" }
  | {
      risk: "reversible-local-write";
      receipt: GateReceiptSurface;
    }
  | {
      risk: "destructive-or-privileged";
      owner: string;
      trigger: string;
      protectedRisk: string;
      recovery: Readonly<{ registrationId: string }>;
      /**
       * see docs/specs/architecture/agent-navigation.md — the executable proof for this
       * gate, as `<test-file>::<test name>`: the
       * file must exist and declare that test. A registry whose proof does not
       * run is refused by the checker, not trusted.
       */
      testSelector: string;
    }
)>;

/**
 * The structural slice of a live `CommandDefinition` this module reads. The
 * kernel may not import the command package, so the validator takes the facts
 * it checks rather than the definition itself.
 */
export type GateCommandShape = Readonly<{
  id: string;
  effects?: readonly string[];
  cli: Readonly<{ options: readonly Readonly<{ key: string; required: boolean }>[] }>;
  requirements?: readonly Readonly<{ name: string; tokenKind?: string; required?: boolean }>[];
}>;

/** A registry or classification problem, naming the command and the correction. */
export class GateRegistryError extends Error {
  readonly commandId: string;

  constructor(commandId: string, message: string) {
    super(message);
    this.name = "GateRegistryError";
    this.commandId = commandId;
  }
}

const RISK_SET: ReadonlySet<string> = new Set(OPERATION_RISKS);
const RECEIPT_SET: ReadonlySet<string> = new Set(GATE_RECEIPT_SURFACES);

const ELEVATED_FIELDS = ["owner", "trigger", "protectedRisk", "testSelector"] as const;

function nonBlank(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "";
}

/** The declared tier of one command. An unclassified command is refused, never defaulted. */
export function riskForDefinition(
  definition: GateCommandShape,
  records: readonly GateRecord[],
): OperationRisk {
  const record = records.find((entry) => entry.id === definition.id);
  if (record === undefined) {
    throw new GateRegistryError(
      definition.id,
      `${definition.id}: no gate record declares its operational risk. Add one record with risk "read", ` +
        `"reversible-local-write" or "destructive-or-privileged" (see packages/commands/src/gate-registry.ts).`,
    );
  }
  return record.risk;
}

/**
 * The read tier's ceremony-free contract: a read never requires an execution
 * token, and no published requirement may claim one. An optional CAS value a
 * read tolerates is not a token it depends on, so `tokenKind` absent is the
 * published form of "no token" (packages/commands/src/families/schema.ts).
 */
/**
 * see docs/specs/architecture/agent-navigation.md — effects a read must never declare:
 * `write` mutates tracked or store state and
 * `service` holds a listener with its own mutating routes; `process` is omitted
 * deliberately because a read-only spawn (the secret scan) is still a read.
 */
const NON_READ_EFFECTS: Readonly<Record<string, true>> = {
  write: true,
  service: true,
};

function assertCeremonyFreeRead(definition: GateCommandShape): void {
  // see docs/specs/architecture/agent-navigation.md — a command that declares a mutating or
  // service effect is not a read, whatever its input ceremony looks like; the mismatch is
  // the defect, not the missing token.
  const offending = (definition.effects ?? []).filter((effect) => NON_READ_EFFECTS[effect] === true);
  if (offending.length > 0) {
    throw new GateRegistryError(
      definition.id,
      `${definition.id}: classified "read" but declares the ${offending.join(", ")} effect. Classify it ` +
        `"reversible-local-write" when it only writes locally with a receipt, or ` +
        `"destructive-or-privileged" with its owner, trigger, protected risk, recovery and executable test.`,
    );
  }
  const expectOption = definition.cli.options.find((option) => option.key === "expect");
  if (expectOption?.required === true) {
    throw new GateRegistryError(
      definition.id,
      `${definition.id}: a read cannot require --expect. Drop the requirement, or declare the command's real ` +
        `risk as "reversible-local-write" or "destructive-or-privileged" when it does mutate state.`,
    );
  }
  const ceremony = (definition.requirements ?? []).find(
    (entry) => entry.tokenKind !== undefined && entry.tokenKind !== "none",
  );
  if (ceremony !== undefined) {
    throw new GateRegistryError(
      definition.id,
      `${definition.id}: a read cannot publish a "${ceremony.tokenKind}" execution token on "${ceremony.name}". ` +
        `Remove the token requirement, or classify the command by the mutation it performs.`,
    );
  }
}

function missingElevatedFields(record: Extract<GateRecord, { risk: "destructive-or-privileged" }>): string[] {
  const missing: string[] = ELEVATED_FIELDS.filter((field) => !nonBlank(record[field]));
  if (!nonBlank(record.recovery?.registrationId)) missing.push("recovery.registrationId");
  return missing;
}

/** Fail-closed registry validation. Silence means every live command is classified exactly once. */
export function validateGateRegistry(
  definitions: readonly GateCommandShape[],
  records: readonly GateRecord[],
): void {
  const byId = new Map<string, GateRecord>();
  for (const record of records) {
    if (byId.has(record.id)) {
      throw new GateRegistryError(
        record.id,
        `${record.id}: duplicate gate record. One command carries exactly one risk declaration; delete the ` +
          `extra record so the tier is not ambiguous.`,
      );
    }
    if (!RISK_SET.has(record.risk)) {
      throw new GateRegistryError(
        record.id,
        `${record.id}: unknown risk ${JSON.stringify(record.risk)}. Use one of: ${OPERATION_RISKS.join(", ")}.`,
      );
    }
    byId.set(record.id, record);
  }

  for (const definition of definitions) {
    const record = byId.get(definition.id);
    if (record === undefined) {
      throw new GateRegistryError(
        definition.id,
        `${definition.id}: the canonical catalogue declares this command but no gate record classifies it. ` +
          `Add its record (see packages/commands/src/gate-registry.ts); an unclassified command is never admitted ` +
          `as a read.`,
      );
    }
    if (record.risk === "read") {
      assertCeremonyFreeRead(definition);
    }
    if (record.risk === "reversible-local-write" && !RECEIPT_SET.has(record.receipt)) {
      throw new GateRegistryError(
        definition.id,
        `${definition.id}: a reversible local write must name the operation receipt that audits it (one of: ` +
          `${GATE_RECEIPT_SURFACES.join(", ")}); received ${JSON.stringify(record.receipt)}. A file write is not ` +
          `an audit record: classify a command that cannot prove a receipt as destructive-or-privileged and give ` +
          `its gate the facts that tier requires.`,
      );
    }
    if (record.risk === "destructive-or-privileged") {
      const missing = missingElevatedFields(record);
      if (missing.length > 0) {
        throw new GateRegistryError(
          definition.id,
          `${definition.id}: an elevated gate is incomplete; missing ${missing.join(", ")}. An elevated record ` +
            `names its owner, trigger, protected risk, recovery registration and executable test.`,
        );
      }
    }
  }

  const live = new Set(definitions.map((definition) => definition.id));
  for (const record of records) {
    if (!live.has(record.id)) {
      throw new GateRegistryError(
        record.id,
        `${record.id}: a gate record names a command the canonical catalogue does not declare. Delete the ` +
          `record, or add the command that carries it.`,
      );
    }
  }
}
