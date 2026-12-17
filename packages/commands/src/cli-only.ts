/**
 * Commands that belong to the local CLI only.
 *
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md § 8
 * Store-level operations are operator-only maintenance, declared CLI-only one
 * command at a time rather than by a prefix rule. The decision is independent
 * of what an individual command reads or writes: backup covers the
 * collaboration lane and remote status returns diagnostics. They are not
 * runtime work, so MCP carries the runtime surface and every one of these
 * commands publishes a NAMED refusal instead (silence is forbidden): the CLI
 * spelling it names is the supported route.
 *
 * The declaration is one explicit entry per command, not a prefix rule, so a
 * rename or a new `store.*` command cannot silently change transport
 * eligibility. `src/cli-only.test.ts` holds the declaration and the catalogue
 * together. Each entry's recovery is its own verbatim CLI command with its
 * required inputs, written as a literal because the refusal linter cannot prove
 * a string assembled from the id.
 */
import { refusalEnvelope } from "./envelope.js";
import type { CommandEnvelope } from "./types.js";

/**
 * see scripts/lint-refusal-quality.ts (recoveryTextOf) — one CLI-only command's
 * refusal. Recovery is the caller's verbatim CLI command: the lint gate proves
 * each call site's literal, so no recovery text is assembled at runtime.
 */
function cliOnlyRefusal(id: string, cli: string, recovery: string): CommandEnvelope<never> {
  return refusalEnvelope({
    command: id, status: "refused", code: `${id}.cli-only`, exitCode: 1,
    message: `${id} (${cli}) is CLI-only: it is an operator-only maintenance command and stays off shared MCP connections. Nothing was executed and the store is unchanged.`,
    details: { transport: "cli", cli },
    recovery,
  });
}

/** Every CLI-only command: its verbatim CLI spelling and the refusal a transport that cannot carry it publishes. */
export const CLI_ONLY_COMMANDS: Readonly<Record<string, Readonly<{ cli: string; refusal: () => CommandEnvelope<never> }>>> = {
  "store.init": { cli: "mstar store init", refusal: () => cliOnlyRefusal("store.init", "mstar store init", "Run mstar store init from a shell; store-level commands stay off an MCP connection.") },
  "store.upgrade": { cli: "mstar store upgrade", refusal: () => cliOnlyRefusal("store.upgrade", "mstar store upgrade", "Run mstar store upgrade --operator <name> from a shell; store-level commands stay off an MCP connection.") },
  "store.migrate": { cli: "mstar store migrate", refusal: () => cliOnlyRefusal("store.migrate", "mstar store migrate", "Run mstar store migrate from a shell; store-level commands stay off an MCP connection.") },
  "store.backup": { cli: "mstar store backup", refusal: () => cliOnlyRefusal("store.backup", "mstar store backup", "Run mstar store backup from a shell; store-level commands stay off an MCP connection.") },
  "store.activate": { cli: "mstar store activate", refusal: () => cliOnlyRefusal("store.activate", "mstar store activate", "Run mstar store activate --manifest <path> --operator <name> from a shell; store-level commands stay off an MCP connection.") },
  "store.retire": { cli: "mstar store retire", refusal: () => cliOnlyRefusal("store.retire", "mstar store retire", "Run mstar store retire --manifest <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.composite-abandon": { cli: "mstar store composite-abandon", refusal: () => cliOnlyRefusal("store.composite-abandon", "mstar store composite-abandon", "Run mstar store composite-abandon --operation <uuid> --operator <name> --reason <text> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.plan": { cli: "mstar store collaboration plan", refusal: () => cliOnlyRefusal("store.collaboration.plan", "mstar store collaboration plan", "Run mstar store collaboration plan --harness <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.apply": { cli: "mstar store collaboration apply", refusal: () => cliOnlyRefusal("store.collaboration.apply", "mstar store collaboration apply", "Run mstar store collaboration apply --harness <path> --manifest <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.activate": { cli: "mstar store collaboration activate", refusal: () => cliOnlyRefusal("store.collaboration.activate", "mstar store collaboration activate", "Run mstar store collaboration activate --harness <path> --manifest <path> --operator <name> --attestation <absolute-json> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.restore": { cli: "mstar store collaboration restore", refusal: () => cliOnlyRefusal("store.collaboration.restore", "mstar store collaboration restore", "Run mstar store collaboration restore --harness <path> --backup <path> --operator <name> --attestation <absolute-json> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.adopt": { cli: "mstar store collaboration adopt", refusal: () => cliOnlyRefusal("store.collaboration.adopt", "mstar store collaboration adopt", "Run mstar store collaboration adopt --harness <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.bind": { cli: "mstar store collaboration bind", refusal: () => cliOnlyRefusal("store.collaboration.bind", "mstar store collaboration bind", "Run mstar store collaboration bind --harness <path> --provider linear --remote-project <name-or-id> --operation <id> from a shell; workspace and team come from the repository's .mstarc [linear] block, and store-level commands stay off an MCP connection.") },
  "store.collaboration.show": { cli: "mstar store collaboration show", refusal: () => cliOnlyRefusal("store.collaboration.show", "mstar store collaboration show", "Run mstar store collaboration show --harness <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.migrate-export": { cli: "mstar store collaboration migrate-export", refusal: () => cliOnlyRefusal("store.collaboration.migrate-export", "mstar store collaboration migrate-export", "Run mstar store collaboration migrate-export --harness <path> --migration-id <uuid> --out <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.withdraw": { cli: "mstar store collaboration withdraw", refusal: () => cliOnlyRefusal("store.collaboration.withdraw", "mstar store collaboration withdraw", "Run mstar store collaboration withdraw --harness <path> --operator <name> --reason <text> --out <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.status": { cli: "mstar store collaboration remote status", refusal: () => cliOnlyRefusal("store.collaboration.remote.status", "mstar store collaboration remote status", "Run mstar store collaboration remote status --harness <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.bind": { cli: "mstar store collaboration remote bind", refusal: () => cliOnlyRefusal("store.collaboration.remote.bind", "mstar store collaboration remote bind", "Run mstar store collaboration remote bind --harness <path> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.observe": { cli: "mstar store collaboration remote observe", refusal: () => cliOnlyRefusal("store.collaboration.remote.observe", "mstar store collaboration remote observe", "Run mstar store collaboration remote observe --harness <path> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.adopt-issue": { cli: "mstar store collaboration remote adopt-issue", refusal: () => cliOnlyRefusal("store.collaboration.remote.adopt-issue", "mstar store collaboration remote adopt-issue", "Run mstar store collaboration remote adopt-issue --harness <path> --issue <provider-issue-id> --operation <uuid> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.migrate-admit": { cli: "mstar store collaboration remote migrate-admit", refusal: () => cliOnlyRefusal("store.collaboration.remote.migrate-admit", "mstar store collaboration remote migrate-admit", "Run mstar store collaboration remote migrate-admit --harness <path> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.migrate-dispatch": { cli: "mstar store collaboration remote migrate-dispatch", refusal: () => cliOnlyRefusal("store.collaboration.remote.migrate-dispatch", "mstar store collaboration remote migrate-dispatch", "Run mstar store collaboration remote migrate-dispatch --harness <path> --operation <uuid> from a shell for one intent, or mstar store collaboration remote migrate-dispatch --harness <path> --batch <uuid> --next for the batch's next intent; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.migrate-receipt": { cli: "mstar store collaboration remote migrate-receipt", refusal: () => cliOnlyRefusal("store.collaboration.remote.migrate-receipt", "mstar store collaboration remote migrate-receipt", "Run mstar store collaboration remote migrate-receipt --harness <path> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.outbox-pending": { cli: "mstar store collaboration remote outbox-pending", refusal: () => cliOnlyRefusal("store.collaboration.remote.outbox-pending", "mstar store collaboration remote outbox-pending", "Run mstar store collaboration remote outbox-pending --harness <path> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.outbox-show": { cli: "mstar store collaboration remote outbox-show", refusal: () => cliOnlyRefusal("store.collaboration.remote.outbox-show", "mstar store collaboration remote outbox-show", "Run mstar store collaboration remote outbox-show --harness <path> --operation <uuid> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.outbox-dispatch": { cli: "mstar store collaboration remote outbox-dispatch", refusal: () => cliOnlyRefusal("store.collaboration.remote.outbox-dispatch", "mstar store collaboration remote outbox-dispatch", "Run mstar store collaboration remote outbox-dispatch --harness <path> --operation <uuid> from a shell for an ordinary intent, or mstar store collaboration remote outbox-dispatch --harness <path> --operation <uuid> --input <file|-> for a reviewed resolution; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.outbox-receipt": { cli: "mstar store collaboration remote outbox-receipt", refusal: () => cliOnlyRefusal("store.collaboration.remote.outbox-receipt", "mstar store collaboration remote outbox-receipt", "Run mstar store collaboration remote outbox-receipt --harness <path> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.outbox-reconcile": { cli: "mstar store collaboration remote outbox-reconcile", refusal: () => cliOnlyRefusal("store.collaboration.remote.outbox-reconcile", "mstar store collaboration remote outbox-reconcile", "Run mstar store collaboration remote outbox-reconcile --harness <path> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.outbox-resolve": { cli: "mstar store collaboration remote outbox-resolve", refusal: () => cliOnlyRefusal("store.collaboration.remote.outbox-resolve", "mstar store collaboration remote outbox-resolve", "Run mstar store collaboration remote outbox-resolve --harness <path> --operation <uuid> --input <file|-> from a shell; store-level commands stay off an MCP connection.") },
  "store.collaboration.remote.outbox-abandon": { cli: "mstar store collaboration remote outbox-abandon", refusal: () => cliOnlyRefusal("store.collaboration.remote.outbox-abandon", "mstar store collaboration remote outbox-abandon", "Run mstar store collaboration remote outbox-abandon --harness <path> --operation <uuid> --reason <text> from a shell; store-level commands stay off an MCP connection.") },
};

/** True when a command is store-level and therefore CLI-only. */
export function isCliOnlyCommand(id: string): boolean {
  return Object.hasOwn(CLI_ONLY_COMMANDS, id);
}

/** The named refusal one CLI-only command publishes on a transport that cannot carry it. */
export function cliOnlyRefusalFor(id: string): CommandEnvelope<never> | undefined {
  return CLI_ONLY_COMMANDS[id]?.refusal();
}
