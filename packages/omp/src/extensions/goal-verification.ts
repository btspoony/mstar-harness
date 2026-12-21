import type { ExtensionAPI, ExtensionContext, ToolCallEvent } from "@oh-my-pi/pi-coding-agent";
import { getPluginSettings } from "@oh-my-pi/pi-coding-agent/extensibility/plugins";
import { readMainWorktree, resolveHarnessDir, resolveNotesDir, resolvePlanDir } from "@mstar-harness/engine/kernel";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_NAME = "@mstar-harness/omp";
const PREPARE_SKILL_URL = "skill://mstar-prepare";
const PREPARE_INPUT_TOKEN = "/skill:mstar-prepare";
const NOTE_PREFIX = "mstar goal-verification:";

const VERIFIER_DIFFERENT_FAMILY_NOTE =
  `${NOTE_PREFIX} configured verifier candidate includes a model family different from this session's current model (candidate configuration, not the final selected model).`;
const VERIFIER_SAME_FAMILY_NOTE =
  `${NOTE_PREFIX} configured verifier candidates stay in this session's model family; cross-family unavailable (candidate configuration, not the final selected model).`;
const VERIFIER_UNRESOLVED_FAMILY_NOTE =
  `${NOTE_PREFIX} configured verifier candidate family is unresolved; cross-family unavailable (candidate configuration, not the final selected model).`;
const VERIFIER_PARENT_UNRESOLVED_FAMILY_NOTE =
  `${NOTE_PREFIX} this session's current model family is unresolved; cross-family unavailable (candidate configuration, not the final selected model).`;

type HostModel = NonNullable<ReturnType<ExtensionContext["models"]["current"]>>;

type PendingPrepare = {
  sessionId: string;
  previousModel: HostModel;
  slowModel: HostModel;
  planDir: string | null;
  notesDir: string | null;
  confirmedPaths: Set<string>;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function sameModel(left: HostModel, right: HostModel): boolean {
  return left === right || (left.provider === right.provider && left.id === right.id);
}

function resolvePrepareDirectories(cwd: string): { planDir: string | null; notesDir: string | null } {
  try {
    const main = readMainWorktree(cwd);
    if (main === null || !isNonEmptyString(main.root)) return { planDir: null, notesDir: null };
    const harness = resolveHarnessDir(main.root);
    if (harness === null) return { planDir: null, notesDir: null };
    let planDir: string | null = null;
    let notesDir: string | null = null;
    try {
      planDir = resolvePlanDir(harness);
    } catch {
      planDir = null;
    }
    try {
      notesDir = resolveNotesDir(harness);
    } catch {
      notesDir = null;
    }
    return { planDir, notesDir };
  } catch {
    return { planDir: null, notesDir: null };
  }
}

function frontmatterScalar(raw: string): string {
  if (raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))) {
    return raw.slice(1, -1);
  }
  return raw;
}

function topLevelFrontmatter(content: string): Record<string, string> | null {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;
  const fields: Record<string, string> = {};
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "---") return fields;
    if (line.length === 0 || /^\s/.test(line)) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (match === null) continue;
    fields[match[1]!] = frontmatterScalar(match[2]!.trim());
  }
  return null;
}

function isOwnerConfirmedPlan(content: string): boolean {
  const fields = topLevelFrontmatter(content);
  if (fields === null) return false;
  if (fields.goal_contract_confirmation !== "owner-confirmed") return false;
  const revision = fields.goal_contract_revision;
  return isNonEmptyString(revision) && revision === fields.goal_contract_confirmed_revision;
}

const ISO_DATE_DIR_RE = /^\d{4}-\d{2}-\d{2}$/;
const ANCHOR_BUNDLE_FILE = "goal-contract.md";
const CODE_FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const BODY_REVISION_FIELD_RE =
  /^\s*(?:[-*]\s+)?(?:\*\*)?(goal_contract_revision|goal\s+contract\s+revision|confirmed_revision|confirmed\s+revision|revision)(?::\*\*|\*\*:|:)\s*(?:\*\*)?`?(r\d+)`?(?:\*\*)?(?:\s|$|[.,;)])/i;
const BODY_REVISION_HEADING_RE =
  /^\s*#{1,6}\s+.*\bgoal\s+contract\b.*[\s(@-]`?(r\d+)`?(?:[\s)-]|$)/i;
const BODY_CONFIRMATION_FIELD_RE =
  /^\s*(?:[-*]\s+)?(?:\*\*)?(?:goal_contract_confirmation|confirmation_source|confirmation\s+source|confirmation|status)(?::\*\*|\*\*:|:)\s*(.*)$/i;
const POSITIVE_OWNER_CONFIRMED_RE = /(?<![A-Za-z0-9-])owner-confirmed(?![A-Za-z0-9-])/i;
const NEGATED_CONFIRMATION_RE =
  /\b(?:not|never|unconfirmed|pending|awaiting|missing|without|draft|rejected|revoked|superseded|tbd)\b|n't\b|\bno\s+confirmation\b/i;

function bodyLinesOutsideFences(content: string): string[] {
  const lines = content.split(/\r?\n/);
  let start = 0;
  if (lines[0]?.trim() === "---") {
    for (let index = 1; index < lines.length; index += 1) {
      if (lines[index]!.trim() === "---") {
        start = index + 1;
        break;
      }
    }
  }
  const visible: string[] = [];
  let fenceChar = "";
  let fenceLength = 0;
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fence = CODE_FENCE_RE.exec(line);
    if (fenceChar === "") {
      if (fence !== null) {
        fenceChar = fence[1]![0]!;
        fenceLength = fence[1]!.length;
        continue;
      }
      visible.push(line);
      continue;
    }
    if (
      fence !== null &&
      fence[1]![0] === fenceChar &&
      fence[1]!.length >= fenceLength &&
      line.trim().replaceAll(fenceChar, "") === ""
    ) {
      fenceChar = "";
      fenceLength = 0;
    }
  }
  return visible;
}

function isOwnerConfirmedAnchorBundle(content: string): boolean {
  if (isOwnerConfirmedPlan(content)) return true;

  const fields = topLevelFrontmatter(content);
  if (fields !== null) {
    const fmConfirmed =
      fields.confirmation === "owner-confirmed" || fields.confirmation_source === "owner-confirmed";
    const revision = isNonEmptyString(fields.revision)
      ? fields.revision
      : isNonEmptyString(fields.goal_contract_revision)
        ? fields.goal_contract_revision
        : undefined;
    const confirmedRevision =
      fields.confirmed_revision !== undefined
        ? fields.confirmed_revision
        : fields.goal_contract_confirmed_revision;
    if (confirmedRevision !== undefined && revision !== undefined && confirmedRevision !== revision) {
      return false;
    }
    if (fmConfirmed && revision !== undefined) return true;
    if (
      fields.goal_contract_confirmation !== undefined &&
      fields.goal_contract_confirmation !== "owner-confirmed"
    ) {
      return false;
    }
    if (fields.confirmation !== undefined && fields.confirmation !== "owner-confirmed") {
      return false;
    }
  }

  const declaredRevisions = new Set<string>();
  const confirmedRevisions = new Set<string>();
  let hasPositiveConfirmation = false;
  let hasNegatedConfirmation = false;

  for (const line of bodyLinesOutsideFences(content)) {
    const revField = BODY_REVISION_FIELD_RE.exec(line);
    if (revField !== null) {
      const key = revField[1]!.toLowerCase().replace(/\s+/g, "_");
      const rev = revField[2]!.toLowerCase();
      if (key === "confirmed_revision") confirmedRevisions.add(rev);
      else declaredRevisions.add(rev);
    } else {
      const revHeading = BODY_REVISION_HEADING_RE.exec(line);
      if (revHeading !== null) declaredRevisions.add(revHeading[1]!.toLowerCase());
    }

    const confField = BODY_CONFIRMATION_FIELD_RE.exec(line);
    if (confField !== null) {
      const value = confField[1]!;
      if (NEGATED_CONFIRMATION_RE.test(value)) {
        hasNegatedConfirmation = true;
      } else if (POSITIVE_OWNER_CONFIRMED_RE.test(value)) {
        hasPositiveConfirmation = true;
      }
    }
  }

  if (hasNegatedConfirmation || !hasPositiveConfirmation) return false;
  if (declaredRevisions.size === 0 && confirmedRevisions.size === 0) return false;
  if (declaredRevisions.size > 0 && confirmedRevisions.size > 0) {
    for (const rev of confirmedRevisions) {
      if (!declaredRevisions.has(rev)) return false;
    }
  }
  return true;
}

function scanConfirmedPlanPaths(planDir: string, confirmed: Set<string>): void {
  let entries;
  try {
    entries = readdirSync(planDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const path = join(planDir, entry.name);
    try {
      if (isOwnerConfirmedPlan(readFileSync(path, "utf8"))) confirmed.add(path);
    } catch {
      continue;
    }
  }
}

function scanConfirmedAnchorBundles(notesDir: string, confirmed: Set<string>): void {
  let dateEntries;
  try {
    dateEntries = readdirSync(notesDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const dateEntry of dateEntries) {
    if (!dateEntry.isDirectory() || !ISO_DATE_DIR_RE.test(dateEntry.name)) continue;
    const dateDir = join(notesDir, dateEntry.name);
    let slugEntries;
    try {
      slugEntries = readdirSync(dateDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const slugEntry of slugEntries) {
      if (!slugEntry.isDirectory()) continue;
      const contractPath = join(dateDir, slugEntry.name, ANCHOR_BUNDLE_FILE);
      try {
        if (isOwnerConfirmedAnchorBundle(readFileSync(contractPath, "utf8"))) confirmed.add(contractPath);
      } catch {
        continue;
      }
    }
  }
}

function scanConfirmedContractPaths(planDir: string | null, notesDir: string | null): Set<string> {
  const confirmed = new Set<string>();
  if (planDir !== null) scanConfirmedPlanPaths(planDir, confirmed);
  if (notesDir !== null) scanConfirmedAnchorBundles(notesDir, confirmed);
  return confirmed;
}

function isPrepareSkillRead(event: ToolCallEvent): boolean {
  if (event.toolName !== "read") return false;
  const input: unknown = event.input;
  if (!isPlainRecord(input)) return false;
  const path = input.path;
  return typeof path === "string" && (path === PREPARE_SKILL_URL || path.startsWith(`${PREPARE_SKILL_URL}/`));
}

export default function goalVerificationExtension(pi: ExtensionAPI): void {
  let pending: PendingPrepare | null = null;

  const armPrepare = async (ctx: ExtensionContext): Promise<void> => {
    if (ctx.agent.kind !== "main") return;
    const sessionId = ctx.sessionManager.getSessionId();
    if (pending !== null && pending.sessionId === sessionId) return;

    let settings: unknown;
    try {
      settings = await getPluginSettings(PLUGIN_NAME, ctx.cwd);
    } catch {
      return;
    }
    if (!isPlainRecord(settings) || settings.prepareSlow !== true) return;

    let slowModel: HostModel | undefined;
    let currentModel: HostModel | undefined;
    try {
      slowModel = ctx.models.resolve("@slow");
      currentModel = ctx.models.current();
    } catch {
      return;
    }
    if (slowModel === undefined || currentModel === undefined) return;
    if (sameModel(slowModel, currentModel)) return;

    const { planDir, notesDir } = resolvePrepareDirectories(ctx.cwd);
    const confirmedPaths = scanConfirmedContractPaths(planDir, notesDir);
    let switched = false;
    try {
      switched = await pi.setModel(slowModel);
    } catch {
      return;
    }
    if (!switched) return;
    pending = { sessionId, previousModel: currentModel, slowModel, planDir, notesDir, confirmedPaths };
  };

  pi.on("before_subagent_spawn", (event, ctx) => {
    if (event.agent !== "verifier" || event.patterns.length === 0) return undefined;

    let parentFamily: string | undefined;
    try {
      const parent = ctx.models.current();
      if (parent !== undefined) {
        const family = ctx.models.family(parent);
        if (isNonEmptyString(family)) parentFamily = family;
      }
    } catch {
      parentFamily = undefined;
    }
    if (parentFamily === undefined) {
      return { model: event.patterns, note: VERIFIER_PARENT_UNRESOLVED_FAMILY_NOTE };
    }

    const candidateFamilies: string[] = [];
    for (const pattern of event.patterns) {
      try {
        const candidate = ctx.models.resolve(pattern);
        if (candidate === undefined) continue;
        const family = ctx.models.family(candidate);
        if (isNonEmptyString(family)) candidateFamilies.push(family);
      } catch {
        continue;
      }
    }
    if (candidateFamilies.length === 0) return { model: event.patterns, note: VERIFIER_UNRESOLVED_FAMILY_NOTE };
    const differs = candidateFamilies.some((family) => family !== parentFamily);
    return {
      model: event.patterns,
      note: differs ? VERIFIER_DIFFERENT_FAMILY_NOTE : VERIFIER_SAME_FAMILY_NOTE,
    };
  });

  pi.on("tool_call", async (event, ctx) => {
    if (isPrepareSkillRead(event)) await armPrepare(ctx);
    return undefined;
  });

  pi.on("input", async (event, ctx) => {
    const firstToken = event.text.trim().split(/\s+/)[0];
    if (firstToken === PREPARE_INPUT_TOKEN) await armPrepare(ctx);
    return undefined;
  });

  pi.on("turn_end", async (_event, ctx) => {
    if (pending === null) return;
    const active = pending;
    if (active.sessionId !== ctx.sessionManager.getSessionId()) {
      pending = null;
      return;
    }

    let current: HostModel | undefined;
    try {
      current = ctx.models.current();
    } catch {
      current = undefined;
    }
    if (current === undefined || !sameModel(current, active.slowModel)) {
      pending = null;
      return;
    }
    if (active.planDir === null && active.notesDir === null) return;

    const confirmed = scanConfirmedContractPaths(active.planDir, active.notesDir);
    let triggered = false;
    for (const path of confirmed) {
      if (!active.confirmedPaths.has(path)) {
        triggered = true;
        break;
      }
    }
    if (!triggered) return;

    pending = null;
    try {
      await pi.setModel(active.previousModel);
    } catch {
      return;
    }
  });
}
