/**
 * project family — the project↔provider correspondence verb
 * (binding-config plan Task 5).
 *
 * `mstar project bind --project <id> --provider linear --remote-project <name-or-id>`
 * records which external project a store project mirrors. The connection facts
 * (`workspace`, `team`) are NOT flags: they are read from the repo's `.mstarc`
 * `[linear]` connection block, so a repo names them in exactly one place
 * (compass D2). A Linear project name is never a `.mstarc` key.
 *
 * Refusals carry the contract's `linear.*` vocabulary and a recovery the
 * operator can run through a documented entry:
 * - `linear.provider-disabled` — the provider is not enabled in `.mstarc`
 *   (including a provider other than `linear`, the only one this iteration knows)
 * - `linear.project-unregistered` — the project has no catalog row
 *   (emitted by the engine)
 * - `linear.rebind-refused` — the project already mirrors a different remote
 *   project (emitted by the engine)
 * - `linear.binding-incomplete` / `linear.mode-refused` — the `.mstarc` block
 *   itself is invalid (emitted by `parseLinearBinding`)
 */
import { refusalEnvelope } from "../envelope.js";
import { engineErrorFacts } from "./family-refusal.js";
import { SddScriptError } from "@mstar-harness/engine";
import {
  bindProject,
  readProjectBinding,
  readProjectIdentity,
  readRepoLinearBinding,
  registerProject,
  resolveRepoRoot,
  resolveProcessHarnessDir,
  updateProject,
  type ProjectBindingTarget,
  type ProjectPatch,
} from "@mstar-harness/engine";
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
    "Project identity is local/mirror collaboration authority. A remote checkout reads the selected provider project; nothing was written.",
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
    'Activate the store first: `mstar store upgrade --operator <name>`, then retry the bind.',
  "store.not-initialized":
    'Create and activate the store: `mstar harness scaffold` then `mstar store init`; for a workspace holding historical file state use `mstar store upgrade --operator <name>`. Retrying cannot create it.',
  "store.runtime-unsupported":
    "The store on disk was written by a runtime this build does not support. Retrying cannot change that: use the `mstar` release that wrote the store, or read the named condition in the message before touching the file.",
  "store.schema-unsupported":
    "This store's schema is not supported by this build. Retrying cannot resolve it: run the store's own upgrade path with a build that supports that schema (`mstar store upgrade --operator <name>`), or use the release that created the store.",
  "store.schema-drift":
    "The store schema does not match what this build expects. Retrying cannot resolve it: follow the named condition in the message (upgrade the store with `mstar store upgrade --operator <name>`, or use the release that matches the schema).",
  "store.corrupt":
    "The store cannot be read or cannot be verified, and this is the by-design no-hidden-data-loss boundary rather than a retryable failure. The boundary is a store that cannot be inventoried: a file no reader can open, or a store that opens but fails its own verification. `mstar store execution restore-preview` is what settles which of the two you have — it inventories the live store against the backup point and either names the loss that a restore would cost, after which `mstar store execution restore` applies that preview, or refuses and leaves both files untouched. Preserve the store.db exactly where it is: its bytes are the evidence. When work must continue, clone the repository into a fresh directory and continue there: the harness root is fixed at <main worktree>/.mstar, so one checkout holds one process root and a second harness cannot sit beside .mstarc in the same checkout. In the new clone run `mstar harness scaffold <new-clone-root>` (the scaffold takes the repository root), then `mstar store init`, then `mstar catalog discover` and any reviewed `mstar catalog import`. Leave the original checkout and its store.db untouched. This rebuild recovers no original authority, issues or execution history; the preserved bytes stay evidence and later salvage is unverified.",
  "store.busy":
    "Another process holds the store. Wait for it to finish (or close the other mstar session), then retry.",
};

function failure(id: string, error: unknown): CommandEnvelope<never> {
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
            ? "Run `mstar project register --project <id> --title <title> --operation <id> [--description <text>] [--path <projects-relative-path>] [--expect-store <n>]`."
            ? "Run `mstar project register --project <id> --title <title> --operation <id>`; optional --description, --path and --expect-store are accepted by the same verb."
            : id === "project.update"
              ? "Run `mstar project update --project <id> [--title <title>] [--description <text>] [--lifecycle <active|archived|superseded>] --expect <revision> --operation <id> [--expect-store <n>]`."
              ? "Run `mstar project update --project <id> --expect <revision> --operation <id>`; optional --title, --description, --lifecycle and --expect-store are accepted by the same verb."
              : "Run `mstar project show --project <id>` with a registered project id.",
    });
  }
  const facts = engineErrorFacts(error);
  const code = facts.code ?? `${id}.internal-error`;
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
    return failure(id, error);
  }
}

export function getProjectCommandDefinitions(): readonly CommandDefinition[] {
  const descriptions: Record<Verb, string> = {
    bind: "Record which external project a store project mirrors; workspace and team come from the .mstarc [linear] connection block.",
    register: "Register one project identity row in the collaboration projects authority; `catalog register --kind project` is retired in favor of this verb.",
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
