/** see docs/specs/architecture/collaboration-authority.md for the project↔provider bind contract. */
import { refusalEnvelope } from "../envelope.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { bindProject, readProjectBinding, readProjectIdentity, registerProject, updateProject } from "@mstar-harness/engine/collaboration";
import { classifyUnexpectedCommandError, readRepoLinearBinding, resolveRepoRoot, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { ProjectBindingTarget, ProjectPatch } from "@mstar-harness/engine/kernel";
import { SddScriptError } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, CommandRequirement, InvocationContext } from "../types.js";

const schema = z.object({
  project: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  path: z.string().optional(),
  lifecycle: z.string().optional(),
  provider: z.string().optional(),
  remoteProject: z.string().optional(),
  expect: z.number().int().positive().optional(),
  expectStore: z.number().int().nonnegative().optional(),
  operation: z.string().optional(),
  harness: z.string().optional(),
});
type Input = z.infer<typeof schema>;

const verbs = ["bind", "register", "update", "show"] as const;
type Verb = (typeof verbs)[number];

const flags: Record<keyof Input, string> = {
  project: "--project <id>",
  title: "--title <title>",
  description: "--description <text>",
  path: "--path <projects-relative-path>",
  lifecycle: "--lifecycle <active|archived|superseded>",
  provider: "--provider <name>",
  remoteProject: "--remote-project <name-or-id>",
  expect: "--expect <n>",
  expectStore: "--expect-store <n>",
  operation: "--operation <id>",
  harness: "--harness <root>",
};

const options: Record<Verb, (keyof Input)[]> = {
  bind: ["project", "provider", "remoteProject", "expectStore", "operation", "harness"],
  register: ["project", "title", "description", "path", "operation", "expectStore", "harness"],
  update: ["project", "title", "description", "lifecycle", "expect", "operation", "expectStore", "harness"],
  show: ["project", "harness"],
};

const required: Record<Verb, (keyof Input)[]> = {
  bind: ["project", "provider", "remoteProject", "operation"],
  register: ["project", "title", "operation"],
  update: ["project", "expect", "operation"],
  show: ["project"],
};

class UsageError extends Error {}

/** Drop a leading refusal label (`linear.x: ` / `[linear.x] `) from a cause. */
function withoutCodeLabel(message: string): string {
  return message.replace(/^\[?linear\.[a-z-]+\]?:?\s*/, "");
}

function requireValue(value: string | undefined, flag: string): string {
  if (value === undefined || !value.trim()) throw new UsageError(`${flag} is required`);
  return value.trim();
}

function envelope(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}

/** Recovery text per refusal: every one names a documented entry the operator can run. */
const RECOVERY: Record<string, string> = {
  "linear.provider-disabled":
    "Enable the provider in the repo's .mstarc and retry: `[linear]` with `enabled=true`, `mode=mirror`, `workspace=<workspace-slug>`, `team=<team-key>`. Only `linear` is supported this iteration.",
  "linear.project-unregistered":
    "Register the project in the collaboration projects authority first (`mstar project register --project <project-id> --title <title> --operation <id>`), then retry the bind.",
  "project.invalid-input":
    "Fix the value the message names: the project id is a safe path component, title is non-blank, lifecycle is active|archived|superseded, and the revision/store revision must still match.",
  "project.conflict":
    "The project id is already registered with a different identity. Change it with `mstar project update --project <id> --expect <revision> --operation <id>`, or register a different id.",
  "project.not-found":
    "Register the project first: `mstar project register --project <id> --title <title> --operation <id>`.",
  "project.revision-conflict":
    "Re-read the project with `mstar project show --project <id>`, pass its current revision as --expect (and the collaboration store revision as --expect-store when given), then retry with a fresh --operation.",
  "collaboration.mode-unavailable":
    "Project identity is provider-authoritative in remote collaboration; this checkout's database is a verified cache and cannot register or update a project. Use a local/mirror checkout for project identity, or manage the project with provider-native tooling, then retry in a supported mode. Nothing was written.",
  "linear.rebind-refused":
    "A store project mirrors one external project. Bind the intended remote project to its own store project instead of re-pointing this one; check which project already holds the remote id with `mstar project show --project <project-id>`.",
  "linear.binding-incomplete":
    "Complete the .mstarc `[linear]` connection block: `enabled=true` requires both `workspace` and `team`.",
  "linear.mode-refused":
    'Only `mode=mirror` is supported this iteration: set `mode=mirror` in the .mstarc `[linear]` block.',
  "linear.revision-conflict":
    "The store moved since the revision you observed. Re-read it (`mstar project show --project <id>`), pass the current --expect-store, and retry with a fresh --operation.",
  "store.operation-conflict":
    "The --operation id was already used for a different request. Retry with a new operation id.",
  "linear.binding-conflict":
    "Read the existing correspondence with `mstar project show --project <project-id>` and retry with a fresh --operation when the request differs.",
  "linear.binding-absent":
    "This repo declares no [linear] connection block. Add one to the repo root's .mstarc (`[linear]` with `enabled=true`, `mode=mirror`, `workspace=<slug>`, `team=<key>`) and retry the bind; a parent directory's configuration is never inherited.",
  "linear.binding-invalid":
    "Fix the value the message names. `[linear] enabled` accepts true/1/yes/on or false/0/no/off (case-insensitive); workspace/team/remoteProject must be non-empty; the store revision must still match when --expect-store is supplied. Check the block with `mstar project show --project <id>` and re-run bind with a fresh --operation.",
  "store.not-active":
    'Create the ACTIVE execution authority first: `mstar harness scaffold` then `mstar store init`, then retry the bind.',
  "store.not-initialized":
    'Create and activate the store: `mstar harness scaffold` then `mstar store init`; for a workspace holding historical file state use `mstar store init --discard-legacy --harness <abs>`. Retrying cannot create it.',
  "store.runtime-unsupported":
    "The store on disk was written by a runtime this build does not support. Retrying cannot change that: use the `mstar` release that wrote the store, or read the named condition in the message before touching the file.",
  "store.schema-unsupported":
    "The store's schema belongs to an execution generation this build cannot upgrade. Preserve the store file, and when the refusal says it still holds collaboration rows, publish them with the release that wrote the store and verify that handoff; then initialize a fresh execution store and recover work items from Git and collaboration. Use a newer mstar release only when the refusal names this build as older than the store.",
  "store.schema-drift":
    "The store schema does not match what this build expects. Execution schema is never upgraded: follow the named condition in the message and use the release that wrote the store, or initialize a fresh execution store and recover work items from Git and collaboration.",
  "store.corrupt":
    "The store cannot be read or cannot be verified, and this is the by-design no-hidden-data-loss boundary rather than a retryable failure. The boundary is a store that cannot be inventoried: a file no reader can open, or a store that opens but fails its own verification. Preserve the store.db exactly where it is: its bytes are the evidence. When work must continue, clone the same repository into a fresh directory and continue there: the harness root is fixed at <main worktree>/.mstar, so one checkout holds one process root and a second harness cannot sit beside .mstarc in the same checkout. In the new clone create `<new-clone-root>/.mstar`, adopt the published collaboration authority with `mstar store collaboration adopt --harness <new-clone-root>/.mstar --expect-store <store-id>` (adoption precedes init, which never adopts an active authority), then run `mstar harness scaffold <new-clone-root>` (the scaffold takes the repository root) and `mstar store init --harness <new-clone-root>/.mstar`; documents are read from Git directly, so no further import runs. Leave the original checkout and its store.db untouched. The rebuilt execution store recovers no original execution history; the preserved bytes stay evidence and later salvage is unverified.",
  "store.busy":
    "Another process holds the store. Wait for it to finish (or close the other mstar session), then retry.",
};

function failure(id: string, error: unknown, context?: InvocationContext): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof UsageError) {
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "usage",
      exitCode: 2,
      message,
      details: { operation: id },
      recovery:
        id === "project.bind"
          ? "Run `mstar project bind --project <id> --provider linear --remote-project <name-or-id> --operation <id>`; workspace and team come from the .mstarc `[linear]` block. Inspect the current correspondence with `mstar project show --project <id>`."
          : id === "project.register"
            ? "Run `mstar project register --project <id> --title <title> --operation <id>`; optional --description, --path and --expect-store are accepted by the same verb."
            : id === "project.update"
              ? "Run `mstar project update --project <id> --expect <revision> --operation <id>`; optional --title, --description, --lifecycle and --expect-store are accepted by the same verb."
              : "Run `mstar project show --project <id>` with a registered project id.",
    });
  }
  const facts = engineErrorFacts(error);
  const code = facts.code ?? `${id}.internal-error`;
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (!(error instanceof SddScriptError) && facts.code === undefined && context !== undefined) return unexpectedThrowFailure(id, error, context);
  // Unmapped codes keep their own code and a truthful recovery: "retry" is
  // never the answer for a store this build cannot read (F5).
  const recovery =
    facts.recovery ??
    RECOVERY[code] ??
    (code.startsWith("store.")
      ? "The store refused this operation on its own condition, named in the message. Retrying cannot change it — inspect `mstar project show --project <id>` and follow the store's named condition."
      : "Inspect the recorded binding with `mstar project show --project <id>`, correct the named condition, then retry.");
  if (error instanceof SddScriptError) {
    return refusalEnvelope({ command: id, status: "usage", code: "usage", exitCode: 2, message, details: { operation: id }, recovery });
  }
  if (facts.code === undefined) {
    return {
      version: 1, command: id, status: "error", code, exitCode: 1, message,
      details: { operation: id },
      ...classifyUnexpectedCommandError({ command: id, error }),
    };
  }
  return refusalEnvelope({ command: id, status: "refused", code, exitCode: 1, message, details: { operation: id, ...facts.details }, recovery });
}

async function run(id: string, input: Input, invocation: InvocationContext): Promise<CommandEnvelope> {
  try {
    const verb = id.slice("project.".length) as Verb;
    const projectId = requireValue(input.project, "--project");
    const harnessDir = resolveProcessHarnessDir(invocation.cwd, input.harness) ?? input.harness ?? invocation.controlRoot ?? invocation.cwd;
    const context = { harnessDir };

    if (verb === "show") {
      const binding = await readProjectBinding(context, projectId);
      return envelope(id, { ...binding, project: await readProjectIdentity(context, projectId) });
    }

    if (verb === "register") {
      return envelope(
        id,
        await registerProject(
          context,
          {
            projectId,
            title: requireValue(input.title, "--title"),
            ...(input.description === undefined ? {} : { description: input.description }),
            ...(input.path === undefined ? {} : { relativePath: input.path }),
          },
          {
            operationId: requireValue(input.operation, "--operation"),
            ...(input.expectStore === undefined ? {} : { expectedStoreRevision: input.expectStore }),
          },
        ),
      );
    }

    if (verb === "update") {
      if (input.expect === undefined) throw new UsageError("--expect is required");
      const patch: ProjectPatch = {};
      if (input.title !== undefined) patch.title = requireValue(input.title, "--title");
      if (input.description !== undefined) patch.description = input.description;
      if (input.lifecycle !== undefined) {
        if (input.lifecycle !== "active" && input.lifecycle !== "archived" && input.lifecycle !== "superseded") {
          throw new UsageError("--lifecycle must be active|archived|superseded");
        }
        patch.lifecycle = input.lifecycle;
      }
      if (Object.keys(patch).length === 0) throw new UsageError("at least one project field must be updated");
      return envelope(
        id,
        await updateProject(context, projectId, patch, input.expect, {
          operationId: requireValue(input.operation, "--operation"),
          ...(input.expectStore === undefined ? {} : { expectedStoreRevision: input.expectStore }),
        }),
      );
    }

    // The connection layer is `.mstarc`, and only `.mstarc`: a Linear project
    // name never lives there, and workspace/team never become flags (D2).
    // The repo's OWN `.mstarc` is the authority — a parent directory's config
    // is never inherited (F4), so a worktree cannot borrow another repo's
    // workspace/team.
    const repoRoot = resolveRepoRoot(harnessDir) ?? resolveRepoRoot(invocation.cwd) ?? invocation.cwd;
    const repo = readRepoLinearBinding(repoRoot);
    if (repo.kind === "invalid") return failure(id, Object.assign(new Error(repo.message), { code: repo.code }));
    const provider = requireValue(input.provider, "--provider");
    const enabled = repo.kind === "bound" && repo.binding.enabled;
    if (!enabled || provider !== "linear") {
      // The spec keeps `linear.binding-absent` a NAMED ABSENCE, never a refusal,
      // so the refusal here carries `linear.provider-disabled` for every cause —
      // including "no block at all" — and the message drops the other code's
      // label instead of nesting two vocabularies in one line.
      const why =
        repo.kind === "absent"
          ? withoutCodeLabel(repo.message)
          : `a [${"linear"}] block exists in ${repo.file} but enabled is not true`;
      return failure(
        id,
        Object.assign(new Error(`[linear.provider-disabled] Provider "${provider}" is not enabled here: ${why}`), {
          code: "linear.provider-disabled",
        }),
      );
    }
    // Narrowed by `enabled` above: only a `bound` repo block reaches here.
    if (repo.kind !== "bound") return failure(id, new Error("[linear.provider-disabled] no repo [linear] block"));
    const target: ProjectBindingTarget = {
      provider,
      workspace: repo.binding.workspace,
      team: repo.binding.team,
      remoteProject: requireValue(input.remoteProject, "--remote-project"),
    };
    return envelope(
      id,
      await bindProject(context, projectId, target, {
        operationId: requireValue(input.operation, "--operation"),
        ...(input.expectStore === undefined ? {} : { expectedStoreRevision: input.expectStore }),
      }),
    );
  } catch (error) {
    return failure(id, error, invocation);
  }
}

export function getProjectCommandDefinitions(): readonly CommandDefinition[] {
  const descriptions: Record<Verb, string> = {
    bind: "Record which external project a store project mirrors; workspace and team come from the .mstarc [linear] connection block.",
    register: "Register one project identity row in the collaboration projects authority.",
    update: "Change one project identity row's title, description or lifecycle behind its revision guard.",
    show: "Show a project's identity row and the external project it mirrors, or the named absence when it mirrors none.",
  };
  return verbs.map((verb) => {
    const id = `project.${verb}`;
    const opts = options[verb];
    const requirements: CommandRequirement[] = (["cli", "mcp"] as const).flatMap((route): CommandRequirement[] => [
      ...required[verb].map((name) => ({
        name,
        ownership: "caller" as const,
        route,
        required: true,
      })),
      ...(verb === "bind" || verb === "register" || verb === "update"
        ? [
            {
              name: "expectStore",
              ownership: "caller" as const,
              route,
              required: false,
              tokenKind: "revision" as const,
              constraint: "optional: when supplied, the collaboration store revision must still hold",
            },
          ]
        : []),
    ]);
    return {
      id,
      cli: {
        path: ["project", verb],
        aliases: [],
        arguments: [],
        options: opts.map((key) => ({
          key,
          flags: flags[key],
          required: required[verb].includes(key),
          ...(key === "expectStore" ? { help: "Optional store revision; when supplied the binding is refused if the store moved." } : {}),
          ...(key === "provider" && verb === "bind" ? { help: "Provider name; only `linear` is supported this iteration." } : {}),
          ...(key === "remoteProject" && verb === "bind"
            ? { help: "The external project this store project mirrors. workspace/team are not flags — they come from .mstarc [linear]." }
            : {}),
        })),
      },
      input: schema.pick(Object.fromEntries(opts.map((key) => [key, true])) as never),
      output: commandEnvelopeSchema,
      effects: verb === "show" ? ["read"] : ["write"],
      description: descriptions[verb],
      requirements,
      execute: (input: Input, invocation: InvocationContext) => run(id, input, invocation),
    };
  });
}
