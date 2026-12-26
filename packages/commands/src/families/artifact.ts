import { z } from "zod";
import {
  ArtifactBundleError,
  packArtifactBundle,
  unpackArtifactBundle,
  verifyArtifactBundle,
  type ArtifactRefusal,
  type ArtifactRole,
} from "@mstar-harness/engine/artifact";
import { commandEnvelopeSchema, refusalEnvelope, refusalMessageBody, shellWord } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const PACK_ID = "artifact.pack";
const VERIFY_ID = "artifact.verify";
const UNPACK_ID = "artifact.unpack";

const ROLES = ["owner-full", "blind-verifier"] as const satisfies readonly ArtifactRole[];

const packInputSchema = z.object({
  out: z.string().min(1),
  role: z.enum(ROLES).default("owner-full"),
  anchor: z.string().min(1).optional(),
  evidence: z.array(z.string().min(1)).optional(),
  decisions: z.array(z.string().min(1)).optional(),
  tamperLock: z.array(z.string().min(1)).optional(),
  sourceRepo: z.string().optional(),
  sourceRef: z.string().optional(),
}).strict();
type PackInput = z.infer<typeof packInputSchema>;

const verifyInputSchema = z.object({
  bundle: z.string().min(1),
}).strict();
type VerifyInput = z.infer<typeof verifyInputSchema>;

const unpackInputSchema = z.object({
  bundle: z.string().min(1),
  out: z.string().min(1),
}).strict();
type UnpackInput = z.infer<typeof unpackInputSchema>;

const PACK_REFUSAL_RECOVERY = "Correct the input the message names, then rerun mstar artifact pack --out <path>.";
const VERIFY_REFUSAL_RECOVERY = "Repair the bundle the message names, then rerun mstar artifact verify <bundle>.";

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

/**
 * Replace the generic registry sentence with the engine's cause-specific
 * recovery, keeping the shared Help/Recovery/Next suffix layout intact.
 */
function withProducerRecovery(
  envelope: CommandEnvelope<never>,
  command: string,
  previousRecovery: string,
  recovery: string,
): CommandEnvelope<never> {
  if (envelope.status !== "refused" && envelope.status !== "usage") return envelope;
  const helpRoute = `mstar ${command.replaceAll(".", " ")} --help`;
  const next = envelope.next;
  const body = refusalMessageBody(envelope.message, helpRoute, previousRecovery, next);
  const nextSuffix = next === undefined || next.length === 0
    ? ""
    : `\nNext: ${next.map((argv) => argv.map(shellWord).join(" ")).join("\n  ")}`;
  return {
    ...envelope,
    message: `${body}\nHelp: ${helpRoute}\nRecovery: ${recovery}${nextSuffix}`,
    recovery,
    details: { ...envelope.details, recovery },
  };
}

function bundleRefused(command: string, error: ArtifactBundleError): CommandEnvelope<never> {
  const envelope = refusalEnvelope({
    command,
    status: "refused",
    code: "artifact.bundle-refused",
    exitCode: 1,
    message: error.message,
    details: { causeCode: error.causeCode, recovery_authoritative: true },
    recovery: PACK_REFUSAL_RECOVERY,
  });
  return withProducerRecovery(envelope, command, PACK_REFUSAL_RECOVERY, error.recovery);
}

async function executePack(raw: PackInput, _context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = packInputSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(PACK_ID, parsed.error, raw);
  try {
    const result = packArtifactBundle({
      out: parsed.data.out,
      role: parsed.data.role,
      sources: {
        ...(parsed.data.anchor === undefined ? {} : { anchor: parsed.data.anchor }),
        ...(parsed.data.evidence === undefined ? {} : { evidence: parsed.data.evidence }),
        ...(parsed.data.decisions === undefined ? {} : { decisions: parsed.data.decisions }),
        ...(parsed.data.tamperLock === undefined ? {} : { tamperLock: parsed.data.tamperLock }),
      },
      ...(parsed.data.sourceRepo === undefined ? {} : { sourceRepo: parsed.data.sourceRepo }),
      ...(parsed.data.sourceRef === undefined ? {} : { sourceRef: parsed.data.sourceRef }),
    });
    return { version: 1, command: PACK_ID, status: "ok", code: `${PACK_ID}.ok`, exitCode: 0, data: result };
  } catch (error) {
    if (error instanceof ArtifactBundleError) return bundleRefused(PACK_ID, error);
    throw error;
  }
}

function refusalSummary(refusals: readonly ArtifactRefusal[]): string {
  return refusals.map((one) => (one.path === undefined ? one.message : `${one.path}: ${one.message}`)).join("; ");
}

async function executeVerify(raw: VerifyInput, _context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = verifyInputSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(VERIFY_ID, parsed.error, raw);
  const result = verifyArtifactBundle(parsed.data.bundle);
  if (result.ok) {
    return {
      version: 1,
      command: VERIFY_ID,
      status: "ok",
      code: `${VERIFY_ID}.ok`,
      exitCode: 0,
      data: { bundlePath: result.bundlePath, manifest: result.manifest },
    };
  }
  const first = result.refusals[0]!;
  const envelope = refusalEnvelope({
    command: VERIFY_ID,
    status: "refused",
    code: first.code,
    exitCode: 1,
    message: refusalSummary(result.refusals),
    details: { refusals: result.refusals },
    recovery: VERIFY_REFUSAL_RECOVERY,
  });
  return withProducerRecovery(envelope, VERIFY_ID, VERIFY_REFUSAL_RECOVERY, first.recovery);
}

async function executeUnpack(raw: UnpackInput, _context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = unpackInputSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(UNPACK_ID, parsed.error, raw);
  try {
    const result = unpackArtifactBundle(parsed.data.bundle, parsed.data.out);
    return { version: 1, command: UNPACK_ID, status: "ok", code: `${UNPACK_ID}.ok`, exitCode: 0, data: result };
  } catch (error) {
    if (error instanceof ArtifactBundleError) return bundleRefused(UNPACK_ID, error);
    throw error;
  }
}

export function getArtifactCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: PACK_ID,
      cli: {
        path: ["artifact", "pack"],
        arguments: [],
        options: [
          { key: "out", flags: "--out <path>", required: true, help: "Output bundle directory or .tar.gz archive path; must not already exist." },
          { key: "role", flags: "--role <role>", required: false, defaultValue: "owner-full", help: "Bundle role, owner-full or blind-verifier: owner-full keeps every input; blind-verifier mechanically strips diffs, source files and QC reports; defaults to owner-full." },
          { key: "anchor", flags: "--anchor <dir>", required: false, help: "Anchor bundle directory packed under the anchor section." },
          { key: "evidence", flags: "--evidence <dir>", required: false, variadic: true, help: "Repeatable evidence directory packed under the evidence section, prefixed by its directory name." },
          { key: "decisions", flags: "--decisions <file>", required: false, variadic: true, help: "Repeatable owner-decisions.md file packed under the decisions section." },
          { key: "tamperLock", flags: "--tamper-lock <file>", required: false, variadic: true, help: "Repeatable locked-paths.json file packed under the tamperLock section." },
          { key: "sourceRepo", flags: "--source-repo <text>", required: false, help: "Source repository recorded in the bundle manifest." },
          { key: "sourceRef", flags: "--source-ref <text>", required: false, help: "Source Git ref recorded in the bundle manifest." },
        ],
      },
      input: packInputSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Pack anchor, evidence, owner-decision and tamper-lock inputs into an immutable, redacted, SHA-256 verified portable artifact bundle directory or .tar.gz archive without touching store.db or the network.",
      execute: executePack,
    },
    {
      id: VERIFY_ID,
      cli: {
        path: ["artifact", "verify"],
        arguments: [{ key: "bundle", required: true, variadic: false }],
        options: [],
      },
      input: verifyInputSchema,
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: "Verify a portable artifact bundle fail-closed: manifest schema, entry hashes and sizes, unlisted files, symlinks, path escapes and blind-verifier contamination.",
      execute: executeVerify,
    },
    {
      id: UNPACK_ID,
      cli: {
        path: ["artifact", "unpack"],
        arguments: [{ key: "bundle", required: true, variadic: false }],
        options: [
          { key: "out", flags: "--out <dir>", required: true, help: "Fresh output directory for the unpacked bundle; must not already exist or be non-empty." },
        ],
      },
      input: unpackInputSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Verify and safely unpack a portable artifact bundle directory or .tar.gz archive into a fresh output directory, refusing tar-slip, symlink and escaping entries.",
      execute: executeUnpack,
    },
  ];
}
