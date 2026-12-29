import type { CommandDefinition } from "@mstar-harness/commands/lazy";
import { inputFields } from "../schema-branches.js";

/**
 * The family a definition belongs to: the FIRST segment of its authored CLI
 * path, which is also what `mstar_schema --family` resolves
 * (`packages/commands/src/families/schema.ts` filters
 * `entry.cli.path[0] === family`).
 *
 * Deriving it from the definition — not from its id — is what keeps the
 * published tool name, the family description and the `mstar_schema` recovery
 * text pointed at the same family the discovery route accepts. The corpus
 * agrees on both derivations today (the fold suite asserts it over
 * `getCommandDefinitions()`), but an id whose prefix drifted from its authored
 * path would otherwise publish `mstar_<id prefix>` while its recovery named a
 * family that `mstar_schema` refuses as unknown.
 *
 * The id-prefix fallback covers only a definition that never passed
 * `validateCommandDefinitions` (it refuses an empty `cli.path`, so no real
 * command reaches here): a hand-built fixture, or a future caller constructing
 * a definition directly. An id with no `.` is its own family, and its action is
 * the id itself, so every published tool keeps the same `<family>` + `action`
 * shape and no command needs a second tool.
 */
export function familyOf(definition: CommandDefinition): string {
  const segment = definition.cli.path[0];
  if (segment !== undefined) return segment;
  const dot = definition.id.indexOf(".");
  return dot === -1 ? definition.id : definition.id.slice(0, dot);
}

/**
 * The action a command id publishes inside its family: everything after the
 * first `.` (`store.collaboration.restore` keeps `collaboration.restore`), or
 * the id itself for a family-less command.
 */
export function actionOf(commandId: string): string {
  const dot = commandId.indexOf(".");
  return dot === -1 ? commandId : commandId.slice(dot + 1);
}

/**
 * `mstar_<family>`: the published tool name, with `.` and `-` folded to `_`.
 */
export function familyToolName(family: string): string {
  return `mstar_${family.replace(/[.-]/g, "_")}`;
}

/**
 * One line of family purpose, and the only hand-maintained text in this
 * module. A command declaration describes ONE action, so a family-level
 * purpose cannot be derived from it; everything else here (actions, merged
 * fields, required lists, defaults) is derived from the declarations. Adding
 * an action needs no entry; a NEW family without one is named by the fold
 * suite's purpose-coverage test, and the runtime falls back to the family name
 * so a missing line never blocks publication.
 */
export const FAMILY_PURPOSE: Readonly<Record<string, string>> = {
  status: "Lifecycle status: validate the store's execution authority, or take a read-only control-plane snapshot of active workflows (degrading gracefully when store.db is unavailable) plus store-free review bundles and pending owner decisions.",
  persist: "Read and replace persisted review or JSON documents.",
  iteration: "Iteration lifecycle: one-shot run (registers or updates from compass), status, phase-gate query, push-cadence check and planboard drift.",
  run: "File-native run ledger: init, track (ownership conflict refusal), cold-resume status, pure-Git land with merge.lock, and archive.",
  planboard: "Single-entry planboard: show drift, add captured pointers or quick candidates, done by selector, and prune stale entries.",
  plan: "Plan execution: run (admit a linted plan), read status, prepare, record progress, capture or close plan issues, clean findings, and record done (advisory warnings when evidence is omitted; never merges or closes).",
  session: "Launch argv under a workflow's live coordinator session binding, or generate the origin of a NEW run for a standalone launcher.",
  workflow: "Workflow lifecycle: read status, resume (including recovery and adoption), close, clean up, evidence, config, delivery snapshot and note ledger.",
  issue: "Issue store: capture, triage, closure, links and tech-debt status.",
  milestone: "Repository milestones: add, update, assign issues and read rollups.",
  "issue-sync": "Import native GitHub/Linear issues and milestones into the local read-only cache, plan one-step human-readable create/update/close/reopen payloads (optional artifact bundle pointer), and record confirmed remote write receipts.",
  store: "CLI-only execution and collaboration store operator commands; run them through the mstar CLI.",
  sdd: "SDD task evidence: workspace, task briefs, review packages, check-context, checkpoint, resume and exec.",
  verify: "Independent verification runtime: initialize evidence state, build blind packets, record verdicts, resolve Steering Memos and inspect status.",
  audit: "Codebase audit: report a codebase audit run, scan a repository by kind (secret-scan | supply-chain), or validate a review report for credentials (validate).",
  worktree: "Worktree isolation: registration, entry/plan checks and guarded cleanup.",
  review: "Review process: create or consume a run record, prepare materials, size, seat prompt, budget, tally, report path, verify and clean up review worktrees.",
  lint: "Lint harness artifacts by content type, including compound knowledge documents, DESIGN.md and skills.",
  roles: "Validate the role mapping and load-order corpus, resolve a direct role binding, or validate an Assignment's dispatch fields.",
  pr: "PR state and effects: read-only bot and required-CI settlement probe (checks), read-only merge-gate thread check, and explicit publication of an already prepared review at the resolved head.",
  harness: "Initialize harness directories and dated notes, resolve and check their paths, read or set language preferences (harness.config), or create an offline redacted issue-report draft.",
  doctor: "Validate the host setup for one supported target or auto-detected configured targets.",
  host: "Host detection, skill-root resolution and plugin package validation.",
  view: "Review Packet Workbench: serve review packets and owner decisions over a local, Tailscale, or LAN listener, list enriched store-free bundle summaries, or read/wait on owner decision receipts without starting a server; recording decisions (view decide) is CLI-only.",
  artifact: "Portable artifact bundles: pack anchor, evidence, owner-decision and tamper-lock inputs into an immutable redacted bundle, verify its manifest and hashes fail-closed, or safely unpack a verified bundle.",
  schema: "Bounded command-contract discovery: one leaf command, a family list or a payload schema.",
  "skill-draft": "CLI-only prompt-to-skill draft commands: deterministically generate a redacted, human-reviewable skill draft under the notes directory, and promote a reviewed draft into a project skill directory; run them through the mstar CLI.",
};

/** One family member as the MCP route publishes it. */
export type FoldMember = Readonly<{
  definition: CommandDefinition;
  /**
   * The member's published input JSON schema: the command descriptor's own
   * input. Merging the descriptor (rather than a hand-written list, or the
   * payload-composed transport view) keeps the family contract a field index —
   * one action's nested payload shape is `mstar_schema` detail, and repeating
   * it in every family schema is the duplication this fold removes.
   * see packages/cli/test/mcp-fold.test.ts
   */
  input: Readonly<Record<string, unknown>>;
  /**
   * The per-call identity selector this member publishes on a GENERIC
   * connection, present only when the member declares one and the connection
   * identity is not locked. It is a transport field, not a member input field,
   * so it is injected here exactly as the per-command route did.
   * see packages/cli/test/mcp-identity.test.ts
   */
  selector?: Readonly<{ key: string }>;
}>;

/**
 * A selector a family publishes ONCE while only some of its actions read it.
 * The `properties` union is family-wide, so the fact that an action does not
 * accept it cannot be expressed there: this map is published as the
 * `x-mstar-selectors` index (a host-side injector must not fill a selector the
 * selected action does not declare), and the transport reads it to refuse a
 * supplied selector instead of letting the action's schema strip it silently,
 * and to name the actions that do accept it in the recovery.
 * see packages/cli/test/mcp-fold.test.ts
 */
type FamilySelector = Readonly<{
  key: string;
  actions: readonly string[];
}>;

/** One published tool: a whole command family, selected by `action` when it has more than one member. */
export type FoldedFamilyTool = Readonly<{
  family: string;
  toolName: string;
  /** The member actions, in declaration order. A single-member family publishes no `action` field; see docs/specs/architecture/object-first-command-surface.md. */
  actions: readonly string[];
  definitions: readonly CommandDefinition[];
  /**
   * Every selector the family publishes, with the actions that accept it. A
   * key listed here is published on the family tool (properties AND the
   * `x-mstar-selectors` index); a key whose action list does not contain the
   * selected action must be refused before admission.
   * see packages/cli/test/mcp-fold.test.ts
   */
  selectors: readonly FamilySelector[];
  /**
   * The top-level input fields each action accepts, keyed by action, in the
   * order the member's own input schema publishes them — the SELECTED member's
   * own field set as admission sees it.
   *
   * The published schema is the union of these sets, so it cannot say that a
   * key belongs to one action and not another. This map is the transport's only
   * source for that fact: admission validates the selected member's own object
   * schema (strip mode), so a key the member does not declare disappears
   * without a diagnostic, and a stripped filter reads exactly like an applied
   * one.
   * see packages/cli/test/mcp-fold.test.ts
   */
  acceptedFields: ReadonlyMap<string, readonly string[]>;
  /** The published JSON schema: the merged member fields, plus `action` for a multi-member family; see docs/specs/architecture/object-first-command-surface.md. */
  descriptorView: Readonly<Record<string, unknown>>;
  description: string;
}>;

/**
 * The model-facing triple a host lists: the published name, description and
 * descriptor view. Family internals (member definitions, selector index,
 * accepted field map) are transport state and never reach `tools/list`.
 */
export type PublishedToolTriple = Readonly<{
  toolName: string;
  description: string;
  descriptorView: Readonly<Record<string, unknown>>;
}>;

/** Project one folded family onto the triple a host receives. */
export function publishedTriple(tool: FoldedFamilyTool): PublishedToolTriple {
  return { toolName: tool.toolName, description: tool.description, descriptorView: tool.descriptorView };
}

/**
 * The fields one member input publishes, including the branches of a union
 * input (`schema` is an anyOf of three selector objects). The traversal is
 * shared with the rendered contract (`schema-branches.ts`), so the family index
 * and the CLI/payload contract can never disagree about which keywords publish
 * fields.
 * see packages/cli/test/mcp-fold.test.ts
 */
function publishedFields(input: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(inputFields(input));
}

function requiredFields(input: Readonly<Record<string, unknown>>): readonly string[] {
  return Array.isArray(input.required)
    ? input.required.filter((field): field is string => typeof field === "string")
    : [];
}

/**
 * The selector alternatives of a member input whose ROOT requires nothing:
 * `mstar_schema` is a union of three strict objects, each requiring exactly one
 * of `command` / `family` / `type`, so its root `required` is empty while no
 * call without one of them is accepted. Reading only the root would publish
 * "no required fields" and invite a request the command refuses.
 *
 * Only a genuine choice qualifies (two or more branches that each require a
 * field); a single-branch union is not a selector. The requirement is published
 * in the compact per-action line, not as a family-level `anyOf`: `anyOf` would
 * say "at least one", which admits the two-selector call admission refuses.
 * see packages/cli/test/mcp-fold.test.ts
 */
function selectorAlternatives(input: Readonly<Record<string, unknown>>): readonly string[] {
  if (requiredFields(input).length > 0) return [];
  const branches = ["anyOf", "oneOf"]
    .flatMap((keyword) => Array.isArray(input[keyword]) ? input[keyword] as unknown[] : [])
    .map((branch) => requiredFields(branch !== null && typeof branch === "object" ? branch as Readonly<Record<string, unknown>> : {}))
    .filter((fields) => fields.length > 0);
  return branches.length >= 2 ? branches.flat() : [];
}

/**
 * True when two declarations of one shared field name cannot both be published
 * as one family-level declaration: they disagree on the accepted JSON type, on
 * the enumerated value set, or on whether a nested structure is declared at
 * all. Publishing either declaration for every action would advertise a
 * request the sibling refuses (an `open` disposition for a closure action).
 *
 * A difference of STRICTNESS alone (`minLength`, `minItems`, ...) stays
 * publishable: the first declaration is the union's shape, a stricter sibling
 * refuses a value at admission naming that field, and no enumerated value is
 * advertised that the sibling rejects.
 * see packages/cli/test/mcp-fold.test.ts
 */
function conflictingDeclarations(first: Readonly<Record<string, unknown>>, other: Readonly<Record<string, unknown>>): boolean {
  const same = (key: string) => JSON.stringify(first[key]) === JSON.stringify(other[key]);
  if (!same("type") || !same("enum") || !same("const")) return true;
  return Object.hasOwn(first, "properties") !== Object.hasOwn(other, "properties")
    || Object.hasOwn(first, "required") !== Object.hasOwn(other, "required");
}

function familyDescription(
  family: string,
  members: readonly FoldMember[],
  actions: readonly string[],
  perAction: readonly string[],
): string {
  const lines = [FAMILY_PURPOSE[family] ?? `${family} commands.`];
  const single = members.length === 1;
  members.forEach((member, index) => {
    const required = requiredFields(member.input);
    const alternatives = selectorAlternatives(member.input);
    const payload = Object.keys(member.definition.payloads ?? {}).length === 0 ? "" : "; payload via mstar_schema";
    const requirement = alternatives.length > 0
      ? `exactly one of ${alternatives.join(", ")}`
      : required.length === 0 ? "no required fields" : required.join(", ");
    const group = member.definition.inputDependencies;
    const groupNote = group === undefined ? "" : `; ${group.when}`;
    lines.push(single ? `Input: ${requirement}${payload}${groupNote}` : `- ${actions[index]}: ${requirement}${payload}${groupNote}`);
  });
  if (perAction.length > 0) lines.push(`Varies by action: ${perAction.join(", ")} (mstar_schema).`);
  // The pointer names the id SHAPE, not only one example: the detail command
  // takes `<family>.<action>`, and a reader who needs another action must be
  // able to derive its id. Naming every id would exceed the surface budget, so
  // one real member id carries the spelling and the pattern carries the rule.
  // The example is the member's OWN id, never a rebuilt `<family>.<action>`,
  // so a family name that is not its id prefix cannot advertise an id that does
  // not exist.
  // see packages/cli/test/mcp-fold.test.ts
  const example = members[0]!.definition.id;
  lines.push(single
    ? `Fields: mstar_schema {"command":"${example}"}.`
    : `Fields: mstar_schema {"command":"<family>.<action>"} (e.g. "${example}").`);
  return lines.join("\n");
}

/**
 * Fold published members into one tool per family. The property set is the
 * union of the members' input schemas, the only unconditional requirement is
 * `action`, and the action enum is the family's real action list.
 *
 * REFUSED at publication time, each naming both parties: two families that fold
 * to one tool name, two members that publish the same action, and a member field
 * named `action` (the family selector owns that name).
 *
 * NOT refused: a key several members declare with different shapes. Refusing
 * would delete real families — `issue.payload` is an untyped placeholder on
 * `add` and a typed object on `close`, and `issue.disposition` carries an enum
 * on `add` and a single closure value on `close`. Such a key is therefore
 * WITHHELD from the family schema (the description names it "varies by
 * action") instead of publishing one action's declaration to every caller: a
 * published enum that a sibling refuses is a request the tool advertises and
 * then rejects. A strictness-only difference (`issue.id`: bare string on `add`,
 * `minLength(1)` on `show`) is still published once, because it enumerates no
 * value the sibling rejects.
 */
export function foldFamilyTools(members: readonly FoldMember[]): readonly FoldedFamilyTool[] {
  const groups = new Map<string, FoldMember[]>();
  for (const member of members) {
    const family = familyOf(member.definition);
    const group = groups.get(family);
    if (group === undefined) groups.set(family, [member]);
    else group.push(member);
  }
  const owners = new Map<string, string>();
  const tools: FoldedFamilyTool[] = [];
  for (const [family, group] of groups) {
    const toolName = familyToolName(family);
    const owner = owners.get(toolName);
    if (owner !== undefined) {
      throw new Error(`MCP tool name collision: ${toolName} (families ${owner} and ${family})`);
    }
    owners.set(toolName, family);
    const single = group.length === 1;
    const actions = group.map((member) => actionOf(member.definition.id));
    const duplicate = actions.find((action, index) => actions.indexOf(action) !== index);
    if (duplicate !== undefined) throw new Error(`${family}: duplicate action ${JSON.stringify(duplicate)}`);
    const properties: Record<string, unknown> = single ? {} : { action: { type: "string", enum: actions } };
    const selectors = new Map<string, string[]>();
    const acceptedFields = new Map<string, readonly string[]>();
    const perAction = new Set<string>();
    const declaredRequirements = single ? group[0]!.input["x-mstar-requirements"] : undefined;
    const requirements: Array<Record<string, unknown>> = single && Array.isArray(declaredRequirements)
      ? declaredRequirements.filter((entry): entry is Record<string, unknown> =>
        entry !== null && typeof entry === "object" && (entry as { route?: unknown }).route === "mcp")
      : [];
    if (!single) {
      requirements.push({
        name: "action",
        ownership: "caller",
        route: "mcp",
        help: "the family action to run; every other field belongs to that action",
      });
    }
    for (const [index, member] of group.entries()) {
      const fields = publishedFields(member.input);
      acceptedFields.set(actions[index]!, Object.keys(fields));
      for (const [key, property] of Object.entries(fields)) {
        if (key === "action") {
          throw new Error(`${family}: ${member.definition.id} declares an "action" input, which the family selector owns`);
        }
        const published = properties[key];
        if (published === undefined) properties[key] = property;
        else if (conflictingDeclarations(published as Readonly<Record<string, unknown>>, property as Readonly<Record<string, unknown>>)) {
          perAction.add(key);
        }
      }
      // A member's identity selector is a transport field of the whole
      // connection, so the family publishes it once, with the member's own
      // requirement help, instead of competing with the member fields. The
      // accepting actions are recorded because the family schema cannot say
      // per action what the transport must refuse.
      // see packages/cli/test/mcp-fold.test.ts
      const selector = member.selector;
      if (selector === undefined) continue;
      const accepting = selectors.get(selector.key) ?? [];
      accepting.push(actionOf(member.definition.id));
      selectors.set(selector.key, accepting);
      if (properties[selector.key] === undefined) properties[selector.key] = { type: "string" };
      if (!requirements.some((entry) => entry.name === selector.key)) {
        requirements.push({
          name: selector.key,
          ownership: "caller",
          route: "mcp",
          help: "per-call session identity",
        });
      }
    }
    for (const key of perAction) delete properties[key];
    const familySelectors = [...selectors].map(([key, accepting]) => ({ key, actions: accepting }));
    const required = single ? requiredFields(group[0]!.input) : ["action"];
    tools.push({
      family,
      toolName,
      actions,
      definitions: group.map((member) => member.definition),
      selectors: familySelectors,
      acceptedFields,
      descriptorView: {
        type: "object",
        properties,
        required,
        "x-mstar-requirements": requirements,
        ...(familySelectors.length === 0 ? {} : { "x-mstar-selectors": familySelectors }),
      },
      description: familyDescription(family, group, actions, [...perAction]),
    });
  }
  return tools;
}

function definitionForAction(family: FoldedFamilyTool, action: string): CommandDefinition | undefined {
  return family.definitions.find((definition) => actionOf(definition.id) === action);
}

/**
 * The real definition a folded call selects: a single-member family maps
 * straight to its member without an `action`; a multi-member family requires
 * `action` and resolves through {@link definitionForAction}.
 */
export function definitionForCall(family: FoldedFamilyTool, action: unknown): CommandDefinition | undefined {
  if (family.definitions.length === 1) return family.definitions[0];
  return typeof action === "string" ? definitionForAction(family, action) : undefined;
}
