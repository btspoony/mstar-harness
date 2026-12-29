/** see packages/engine/src/domains/collaboration/planboard.ts - planboard.ts \u2014 the `{HARNESS_DIR}/planboard.md` grammar and its findings. The board holds pointers only: an ordered list of captured issue ids, a list of not-yet-captured candidates with the evidence that names them, and one `review_after` date. It is gitignored local execution state, never mirrored and never sent to a provider, so nothing here is collaboration authority. This module parses the closed grammar and reports drift. It writes nothing, and the caller decides what to do with the findings \u2014 the verb that exposes it exits 0 for every finding class because a stale line is the normal state of a board between iterations, not a failure. */
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { openCollaborationStore, type CollaborationStoreHandle } from "../../kernel/collaboration-store.js";
import { SWITCHED_NOT_PRESENTED_SQL, type StoreContext } from "../../kernel/contracts.js";
import type { RemoteIssueRead, RemoteReadView } from "./collaboration-remote-read.js";

export const PLANBOARD_FILE = "planboard.md";
/** The board caps each section; a 21st entry is a grammar violation, not a list. */
export const PLANBOARD_SECTION_CAP = 20;

export const PLANBOARD_FINDING_CODES = ["malformed", "stale", "missing", "overdue", "unverified"] as const;
export type PlanboardFindingCode = (typeof PLANBOARD_FINDING_CODES)[number];

/** One finding. `line` is 1-based; `null` marks a file-level finding (the date line). */
export type PlanboardFinding = {
  code: PlanboardFindingCode;
  line: number | null;
  message: string;
  issueId?: string;
  candidate?: string;
  storeCode?: string;
};

export type PlanboardFindings = {
  path: string | null;
  reviewAfter: string | null;
  /** see packages/engine/src/domains/collaboration/planboard.ts - The board's clean pointers, in file order: the ordering reason of each well-formed captured line and the candidate text of each well-formed candidate line. The findings are drift; this is what the board says. */
  captured: Array<{ line: number; issueId: string; reason: string }>;
  candidates: Array<{ line: number; candidate: string; evidence: string | null }>;
  findings: PlanboardFinding[];
};

/** see packages/engine/src/domains/collaboration/planboard.ts - An issue pointer names either the local display id or the stable portable reference. The display id is local vocabulary; a remote selection addresses its admitted snapshot by the reference, so a board read there must carry it. */
const POINTER = "mstar:issue:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ISSUE_LINE = new RegExp(`^- ((?:I-[0-9]{6})|(?:${POINTER})) \u2014 (.+)$`);
const CANDIDATE_LINE = /^- \? (.+?)(?: \u2014 (.*))?$/;
const ISSUE_POINTER = new RegExp(`(?:I-[0-9]{6})|(?:${POINTER})`, "g");
const HAS_ISSUE_POINTER = new RegExp(`(?:I-[0-9]{6})|(?:${POINTER})`);
const REVIEW_AFTER = /^review_after: ([0-9]{4}-[0-9]{2}-[0-9]{2})$/;
const ADR_NAME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9][a-z0-9-]*(\.md)?$/;
const EVIDENCE_PATH = /^[\w.@+-]+(?:\/[\w.@+-]+)+\/?$|^[\w.@+-]+\.(?:[a-z0-9]+)$/i;
/** see packages/engine/src/domains/collaboration/planboard.ts - The stable portable issue reference, the only address a remote snapshot resolves. */
const ISSUE_REF = new RegExp(`^${POINTER}$`);
const DISPLAY_ISSUE_ID = /^I-[0-9]{6}$/;

type IssueRef = { line: number; id: string; reason: string };
type CandidateRef = { line: number; candidate: string; evidence: string | null };

type Parsed = {
  reviewAfter: string | null;
  issues: IssueRef[];
  candidates: CandidateRef[];
  findings: PlanboardFinding[];
};

function malformed(line: number | null, message: string, extra: Partial<PlanboardFinding> = {}): PlanboardFinding {
  return { code: "malformed", line, message, ...extra };
}

/** see packages/engine/src/domains/collaboration/planboard.ts - A calendar date the parser accepts: `yyyy-mm-dd` that names a real day. */
function isCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** see packages/engine/src/domains/collaboration/planboard.ts - The evidence one candidate may name, exactly: one path token, one ADR record name, or one issue pointer \u2014 and nothing else. Anything with words or extra punctuation around the token (`see I-000001 for context`, `I-000001;`) is prose, and the board is not prose. Returns the value that was validated, so the emitted pointer can never be a differently punctuated spelling of the evidence that passed. */
function evidenceOf(text: string): string | null {
  const value = text.trim();
  if (value === "") return null;
  if (DISPLAY_ISSUE_ID.test(value) || ISSUE_REF.test(value) || ADR_NAME.test(value) || EVIDENCE_PATH.test(value)) {
    return value;
  }
  return null;
}

/**
 * Parse the closed grammar. Every deviation becomes a `malformed` finding with
 * its line, and a malformed line is never looked up in the issue store: the
 * parse is the only thing that decides what an issue line IS.
 */
export function parsePlanboard(text: string): Parsed {
  const findings: PlanboardFinding[] = [];
  const issues: IssueRef[] = [];
  const candidates: CandidateRef[] = [];
  let reviewAfter: string | null = null;
  let reviewAfterLines = 0;
  let dateReported = false;
  let section: "preamble" | "captured" | "candidates" | "unknown" = "preamble";
  let seenCaptured = false;
  let seenCandidates = false;
  let capturedEntries = 0;
  let candidateEntries = 0;

  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = index + 1;
    const trimmed = lines[index]!.trim();
    if (trimmed === "") continue;

    if (trimmed.startsWith("#")) {
      if (trimmed === "## Captured") {
        if (seenCaptured) findings.push(malformed(line, "`## Captured` appears more than once; keep one section"));
        seenCaptured = true;
        section = "captured";
        continue;
      }
      if (trimmed === "## Candidates") {
        if (seenCandidates) findings.push(malformed(line, "`## Candidates` appears more than once; keep one section"));
        seenCandidates = true;
        section = "candidates";
        continue;
      }
      findings.push(malformed(line, `unknown heading \`${trimmed}\`; the board has only \`## Captured\` and \`## Candidates\``));
      // see packages/engine/src/domains/collaboration/planboard.ts - // invariant: An unknown heading closes the open section. A pointer below it
      // is not under a legal heading, so it is malformed and never looked up.
      section = "unknown";
      continue;
    }

    if (trimmed.startsWith("review_after:")) {
      reviewAfterLines += 1;
      // see packages/engine/src/domains/collaboration/planboard.ts - // invariant: Exactly one valid preamble date decides `overdue`. A second
      // declaration, a misplaced one, or an unparsable one invalidates the date
      // entirely, so nothing is reported overdue from a half-read header.
      const date = REVIEW_AFTER.exec(trimmed);
      const valid = section === "preamble" && reviewAfterLines === 1 && date !== null && isCalendarDate(date[1]!);
      if (!valid) {
        // see packages/engine/src/domains/collaboration/planboard.ts - // invariant: One file-level finding covers the whole header, however many
        // ways it is wrong: two declarations are one broken date, not two.
        if (!dateReported) findings.push(malformed(null, "the board declares exactly one valid `review_after: yyyy-mm-dd` before the first heading"));
        dateReported = true;
        reviewAfter = null;
        continue;
      }
      reviewAfter = date[1]!;
      continue;
    }

    const isIssue = trimmed.startsWith("- ") && !trimmed.startsWith("- ? ") && HAS_ISSUE_POINTER.test(trimmed);
    if (isIssue) {
      const ids = trimmed.match(ISSUE_POINTER) ?? [];
      if (section !== "captured") {
        findings.push(malformed(line, "an issue line belongs under `## Captured`"));
        continue;
      }
      if (ids.length > 1) {
        findings.push(malformed(line, "an issue line names exactly one issue id", { issueId: ids[0] }));
        continue;
      }
      const match = ISSUE_LINE.exec(trimmed);
      if (match === null) {
        findings.push(malformed(line, "an issue line is `- I-xxxxxx \u2014 <ordering reason>`", { issueId: ids[0] }));
        continue;
      }
      const reason = match[2]!.trim();
      if (reason === "") {
        findings.push(malformed(line, "an issue line names its ordering reason", { issueId: match[1]! }));
        continue;
      }
      capturedEntries += 1;
      if (capturedEntries > PLANBOARD_SECTION_CAP) {
        // see packages/engine/src/domains/collaboration/planboard.ts - // invariant: The cap is reported once, and the excess is not walked into
        // per-line findings that would scale with the file.
        if (capturedEntries === PLANBOARD_SECTION_CAP + 1) {
          findings.push(malformed(line, `\`## Captured\` holds at most ${PLANBOARD_SECTION_CAP} entries; the rest were not read`));
        }
        continue;
      }
      issues.push({ line, id: match[1]!, reason });
      continue;
    }

    if (trimmed.startsWith("- ?")) {
      const ids = trimmed.match(ISSUE_POINTER) ?? [];
      if (section !== "candidates") {
        findings.push(malformed(line, "a candidate line belongs under `## Candidates`"));
        continue;
      }
      const match = CANDIDATE_LINE.exec(trimmed);
      // see packages/engine/src/domains/collaboration/planboard.ts - // invariant: A candidate obeys the same one-id rule as a captured line; its
      // evidence is optional, and when present names a path, an ADR record or an issue \u2014 never prose.
      if (ids.length > 1) {
        findings.push(malformed(line, "a candidate line names at most one issue id", { issueId: ids[0] }));
        continue;
      }
      if (trimmed.endsWith(" \u2014") || match === null || match[1]!.trim() === "") {
        findings.push(malformed(line, "a candidate line is `- ? <candidate>` or `- ? <candidate> \u2014 <evidence>` with non-empty candidate text"));
        continue;
      }
      candidateEntries += 1;
      if (candidateEntries > PLANBOARD_SECTION_CAP) {
        if (candidateEntries === PLANBOARD_SECTION_CAP + 1) {
          findings.push(malformed(line, `\`## Candidates\` holds at most ${PLANBOARD_SECTION_CAP} entries; the rest were not read`));
        }
        continue;
      }
      let evidence: string | null = null;
      if (match[2] !== undefined) {
        evidence = evidenceOf(match[2]);
        if (evidence === null) {
          findings.push(malformed(line, "candidate evidence is a path, an ADR name or an issue id", { candidate: match[1]!.trim() }));
          continue;
        }
      }
      candidates.push({ line, candidate: match[1]!.trim(), evidence });
      continue;
    }

    findings.push(
      malformed(line, "the line is outside the board grammar; the board holds no checkbox, status, history or milestone line"),
    );
  }

  if (reviewAfterLines === 0) {
    findings.push(malformed(null, "the board has no `review_after: yyyy-mm-dd` line before the first heading"));
  }

  return { reviewAfter, issues, candidates, findings };
}

/** see packages/engine/src/domains/collaboration/planboard.ts - One issue line's answer: its disposition, `missing`, or a code. `refusal` is a per-line answer (the store answered, and this id resolved nowhere); `laneRefusal` means the whole lane could not be read, which no further line can improve on. */
type IssueAnswer =
  | Readonly<{ kind: "disposition"; disposition: string }>
  | Readonly<{ kind: "refusal"; code: string }>
  | Readonly<{ kind: "laneRefusal"; code: string }>;

/** see packages/engine/src/domains/collaboration/planboard.ts - A lane-level refusal: the store never answered, so no line is decided by it. */
const LANE_REFUSAL_CODES = new Set([
  "collaboration.not-initialized",
  "collaboration.stale-binding",
  "collaboration.unreadable",
  "collaboration.cutover-required",
  "collaboration.not-active",
  "store.busy",
  "store.corrupt",
  "store.schema-unsupported",
  "store.unreadable",
  "remote.unavailable",
]);

function refusalOf(error: unknown): IssueAnswer {
  const code = (error as { code?: unknown } | null)?.code;
  const stable = typeof code === "string" ? code : "store.unreadable";
  return LANE_REFUSAL_CODES.has(stable)
    ? { kind: "laneRefusal", code: stable }
    : { kind: "refusal", code: stable };
}

/** see packages/engine/src/domains/collaboration/planboard.ts - Answer every board id with ONE lane read. why: A per-line open re-enters the lane (and its busy timeout) once per entry, so a contended or unreadable lane would stall a plain report up to the section cap. One read answers the whole board; after a lane-level refusal the remaining lines are reported with the same code and nothing reopens. A remote selection opens its admitted view once and resolves every id against it, so the remote cache follows the same one-read rule. */
async function answersFor(context: StoreContext, ids: readonly string[]): Promise<Map<string, IssueAnswer>> {
  const answers = new Map<string, IssueAnswer>();
  if (ids.length === 0) return answers;
  let mode: string;
  try {
    mode = resolveCollaborationLocation(context).mode;
  } catch (error) {
    // see packages/engine/src/domains/collaboration/planboard.ts - // note: A checkout whose identity cannot be resolved never reached the lane,
    // so no line is decided by it.
    const refusal = refusalOf(error);
    for (const id of ids) answers.set(id, refusal);
    return answers;
  }
  if (mode === "remote") {
    // see packages/engine/src/domains/collaboration/planboard.ts - // invariant: ONE admitted view answers the whole board: the cache is opened
    // once, and each id is resolved against the snapshot it already holds. Every
    // code `refusalOf` classifies as `refusal` answers its own line and the next
    // id still reads; a `laneRefusal` answers every remaining line and never
    // reopens.
    let view: RemoteReadView;
    let remoteIssueRead: (view: RemoteReadView, id: string) => RemoteIssueRead;
    try {
      const remote = await import("./collaboration-remote-read.js");
      remoteIssueRead = remote.remoteIssueRead;
      view = await remote.openRemoteReadView(context);
    } catch (error) {
      const refusal = refusalOf(error);
      for (const id of ids) answers.set(id, refusal);
      return answers;
    }
    for (const id of ids) {
      try {
        const read = remoteIssueRead(view, id);
        // see packages/engine/src/domains/collaboration/planboard.ts - // note: A provider-only answer is no MStar subject, so the line names an
        // issue this store does not hold.
        answers.set(id, { kind: "disposition", disposition: read.kind === "native" ? "absent" : read.detail.disposition });
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (code === "issue.not-found") {
          answers.set(id, { kind: "disposition", disposition: "absent" });
          continue;
        }
        const refusal = refusalOf(error);
        if (refusal.kind === "refusal") {
          // see packages/engine/src/domains/collaboration/planboard.ts - // A per-id answer: this line is unverified and the next id still reads.
          answers.set(id, refusal);
          continue;
        }
        // see packages/engine/src/domains/collaboration/planboard.ts - // A lane-level cause: no later id can answer differently.
        for (const remaining of ids) if (!answers.has(remaining)) answers.set(remaining, refusal);
        return answers;
      }
    }
    return answers;
  }

  let handle: CollaborationStoreHandle;
  try {
    handle = await openCollaborationStore(context, "read");
  } catch (error) {
    const refusal = refusalOf(error);
    for (const id of ids) answers.set(id, refusal);
    return answers;
  }
  try {
    const db = handle.db;
    // see packages/engine/src/domains/collaboration/planboard.ts - // note: `openCollaborationStore` already refuses a staged, foreign or
    // otherwise inactive lane (`collaboration.not-active`), so nothing is gated
    // again here \u2014 the handle only ever carries an ACTIVE lane.
    for (const id of ids) {
      // see packages/engine/src/domains/collaboration/planboard.ts - // why: The display id is the row's primary key; the stable portable
      // reference is its own column. A board written in `remote` mode carries the
      // reference, and a local lane that only matched `id` reported it missing.
      const row = db
        .prepare(
          `select disposition from issues where (id = ? or issue_ref = ?) and ${SWITCHED_NOT_PRESENTED_SQL} limit 1`,
        )
        .get(id, id) as { disposition?: unknown } | undefined;
      answers.set(
        id,
        typeof row?.disposition === "string"
          ? { kind: "disposition", disposition: row.disposition }
          : { kind: "disposition", disposition: "absent" },
      );
    }
    return answers;
  } catch (error) {
    const refusal = refusalOf(error);
    for (const id of ids) if (!answers.has(id)) answers.set(id, refusal);
    return answers;
  } finally {
    handle.close();
  }
}

/**
 * Read the board and report its drift. An absent file is a clean board; a
 * missing or invalid `review_after` is one file-level `malformed` and
 * `overdue` is then not decided.
 */
export async function checkPlanboard(
  context: StoreContext,
  options: { today?: string } = {},
): Promise<PlanboardFindings> {
  const path = join(context.harnessDir, PLANBOARD_FILE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "ENOENT") {
      return { path: null, reviewAfter: null, captured: [], candidates: [], findings: [] };
    }
    throw error;
  }

  const parsed = parsePlanboard(text);
  const findings = [...parsed.findings];

  const answers = await answersFor(
    context,
    parsed.issues.map((entry) => entry.id),
  );
  for (const entry of parsed.issues) {
    const answer = answers.get(entry.id) ?? { kind: "laneRefusal", code: "store.unreadable" };
    if (answer.kind === "disposition") {
      if (answer.disposition === "absent") {
        findings.push({
          code: "missing",
          line: entry.line,
          issueId: entry.id,
          message: `${entry.id} is not in the issue store; capture it or remove the line`,
        });
        continue;
      }
      if (answer.disposition !== "open") {
        findings.push({
          code: "stale",
          line: entry.line,
          issueId: entry.id,
          message: `${entry.id} is ${answer.disposition}, so the board line is stale; remove it`,
        });
      }
      continue;
    }
    findings.push({
      code: "unverified",
      line: entry.line,
      issueId: entry.id,
      storeCode: answer.code,
      message: `the issue store did not answer for ${entry.id} (${answer.code})`,
    });
  }

  if (parsed.reviewAfter !== null) {
    const today = options.today ?? new Date().toISOString().slice(0, 10);
    if (today > parsed.reviewAfter) {
      for (const entry of parsed.candidates) {
        findings.push({
          code: "overdue",
          line: entry.line,
          candidate: entry.candidate,
          message: `review_after ${parsed.reviewAfter} has passed; capture this candidate with \`mstar issue add\` or drop the line`,
        });
      }
    }
  }

  findings.sort((left, right) => (left.line ?? 0) - (right.line ?? 0));
  return {
    path,
    reviewAfter: parsed.reviewAfter,
    captured: parsed.issues.map(({ line, id, reason }) => ({ line, issueId: id, reason })),
    candidates: parsed.candidates,
    findings,
  };
}

/** Typed refusal for planboard writers. */
export class PlanboardError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "PlanboardError";
    this.code = code;
    this.details = details;
  }
}

export const PLANBOARD_REVIEW_AFTER_DAYS = 14;

export function planboardPath(harnessDir: string): string {
  return join(harnessDir, PLANBOARD_FILE);
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function writePlanboardAtomic(path: string, content: string): void {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, content, "utf8");
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

function defaultPlanboardText(reviewAfter: string): string {
  return `review_after: ${reviewAfter}\n\n## Captured\n\n## Candidates\n`;
}

function sectionRange(lines: readonly string[], heading: "## Captured" | "## Candidates"): { start: number; end: number } | null {
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index]!.trim().startsWith("#")) {
      end = index;
      break;
    }
  }
  return { start, end };
}

function countEntries(lines: readonly string[], range: { start: number; end: number }): number {
  let count = 0;
  for (let index = range.start + 1; index < range.end; index += 1) {
    const trimmed = lines[index]!.trim();
    if (trimmed.startsWith("- ")) count += 1;
  }
  return count;
}

export type AddPlanboardInput = Readonly<{
  harnessDir: string;
  text: string;
  issueId?: string;
  evidence?: string;
  reviewAfter?: string;
  today?: string;
}>;

export type AddPlanboardResult = Readonly<{
  path: string;
  line: number;
  entry: string;
  created: boolean;
}>;

const PLANBOARD_LOCK_FILE = `${PLANBOARD_FILE}.lock`;

function planboardPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function acquirePlanboardLock(harnessDir: string): () => void {
  const lockPath = join(harnessDir, PLANBOARD_LOCK_FILE);
  mkdirSync(dirname(lockPath), { recursive: true });
  const tmpPath = `${lockPath}.${process.pid}.${Date.now()}.tmp`;
  const acquiredAt = new Date().toISOString();
  const lockPayload = JSON.stringify({ pid: process.pid, acquiredAt });
  writeFileSync(tmpPath, lockPayload);
  const release = (): void => {
    try {
      const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown; acquiredAt?: unknown };
      if (parsed.pid === process.pid && parsed.acquiredAt === acquiredAt) unlinkSync(lockPath);
    } catch {}
  };
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        linkSync(tmpPath, lockPath);
        try {
          unlinkSync(tmpPath);
        } catch {}
        return release;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        let holderPid: number | null = null;
        try {
          const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown };
          if (typeof parsed.pid === "number") holderPid = parsed.pid;
        } catch {}
        if (holderPid === null || !planboardPidAlive(holderPid)) {
          const guardPath = `${lockPath}.recover`;
          let guardHeld = false;
          let replaced = false;
          try {
            try {
              linkSync(tmpPath, guardPath);
              guardHeld = true;
            } catch (guardError) {
              if ((guardError as NodeJS.ErrnoException).code !== "EEXIST") throw guardError;
              let guardPid: number | null = null;
              let guardAcquiredAt: string | null = null;
              try {
                const parsed = JSON.parse(readFileSync(guardPath, "utf8")) as { pid?: unknown; acquiredAt?: unknown };
                if (typeof parsed.pid === "number") guardPid = parsed.pid;
                if (typeof parsed.acquiredAt === "string") guardAcquiredAt = parsed.acquiredAt;
              } catch {}
              if (guardPid !== null && !planboardPidAlive(guardPid)) {
                try {
                  const current = JSON.parse(readFileSync(guardPath, "utf8")) as { pid?: unknown; acquiredAt?: unknown };
                  if (current.pid === guardPid && current.acquiredAt === guardAcquiredAt) unlinkSync(guardPath);
                } catch {}
              }
              continue;
            }
            let freshPid: number | null = null;
            try {
              const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown };
              if (typeof parsed.pid === "number") freshPid = parsed.pid;
            } catch {}
            if (freshPid !== null && planboardPidAlive(freshPid)) {
              throw new PlanboardError("planboard.busy", `Another planboard writer (pid ${freshPid}) holds ${lockPath}. Nothing was changed.`, {
                path: lockPath,
                pid: freshPid,
                recovery: "Wait for the competing planboard writer to finish, then retry the same `mstar planboard` command.",
              });
            }
            renameSync(tmpPath, lockPath);
            replaced = true;
          } finally {
            if (guardHeld) {
              try {
                const parsed = JSON.parse(readFileSync(guardPath, "utf8")) as { pid?: unknown; acquiredAt?: unknown };
                if (parsed.pid === process.pid && parsed.acquiredAt === acquiredAt) unlinkSync(guardPath);
              } catch {}
            }
          }
          if (replaced) return release;
          continue;
        }
        throw new PlanboardError("planboard.busy", `Another planboard writer (pid ${holderPid}) holds ${lockPath}. Nothing was changed.`, {
          path: lockPath,
          pid: holderPid,
          recovery: "Wait for the competing planboard writer to finish, then retry the same `mstar planboard` command.",
        });
      }
    }
    throw new PlanboardError("planboard.busy", `Could not acquire ${lockPath}. Nothing was changed.`, {
      path: lockPath,
      recovery: "Wait for the competing planboard writer to finish, then retry the same `mstar planboard` command.",
    });
  } finally {
    try {
      unlinkSync(tmpPath);
    } catch {}
  }
}

function assertRepresentableEntry(
  entry: string,
  captured: boolean,
  issueId: string | undefined,
  text: string,
  evidence: string | undefined,
  today: string,
): void {
  const heading = captured ? "## Captured" : "## Candidates";
  const parsed = parsePlanboard(`review_after: ${addDays(today, 1)}\n\n${heading}\n\n${entry}\n`);
  const expectedEvidence = evidence !== undefined && evidence !== "" ? evidence : null;
  const valid = parsed.findings.length === 0 && (captured
    ? parsed.issues.length === 1 && parsed.issues[0]!.id === issueId && parsed.issues[0]!.reason === text
    : parsed.candidates.length === 1 && parsed.candidates[0]!.candidate === text && parsed.candidates[0]!.evidence === expectedEvidence);
  if (!valid) {
    throw new PlanboardError("planboard.invalid-input", `The entry ${JSON.stringify(entry)} cannot be represented by the planboard grammar; the line was not written.`, {
      entry,
      findings: parsed.findings,
      recovery: "Remove embedded newlines, extra ` \u2014 ` separators or additional issue ids from the text, then retry `mstar planboard add`.",
    });
  }
}

/** Add one captured issue pointer or candidate entry, creating the board when absent. */
export function addPlanboardEntry(input: AddPlanboardInput): AddPlanboardResult {
  const release = acquirePlanboardLock(input.harnessDir);
  try {
    return addPlanboardEntryLocked(input);
  } finally {
    release();
  }
}

function addPlanboardEntryLocked(input: AddPlanboardInput): AddPlanboardResult {
  const text = input.text.trim();
  if (text === "") {
    throw new PlanboardError("planboard.invalid-input", "A planboard entry needs non-empty text.", {
      recovery: "Retry `mstar planboard add <text>` with a short description of the work.",
    });
  }
  if (/[\r\n]/.test(text)) {
    throw new PlanboardError("planboard.invalid-input", "A planboard entry must be a single line; embedded newlines were refused.", {
      recovery: "Replace the newline with a space, then retry `mstar planboard add`.",
    });
  }
  const issueId = input.issueId?.trim();
  const evidence = input.evidence?.trim();
  if (issueId !== undefined && evidence !== undefined && evidence !== "") {
    throw new PlanboardError("planboard.invalid-input", "Pass either --issue (captured pointer) or --evidence (candidate evidence), not both.", {
      recovery: "Retry with `--issue <id>` to add a captured pointer, or drop `--issue` and keep `--evidence <token>` for a candidate.",
    });
  }
  if (issueId !== undefined && issueId !== "") {
    if (!DISPLAY_ISSUE_ID.test(issueId) && !ISSUE_REF.test(issueId)) {
      throw new PlanboardError("planboard.invalid-input", `--issue ${JSON.stringify(issueId)} is not a display issue id or mstar:issue reference.`, {
        issue: issueId,
        recovery: "Read the id with `mstar issue show --id <id>` or `mstar issue list`, then retry `mstar planboard add <reason> --issue <id>`.",
      });
    }
  }
  if (evidence !== undefined && evidence !== "" && evidenceOf(evidence) === null) {
    throw new PlanboardError("planboard.invalid-evidence", `Candidate evidence ${JSON.stringify(evidence)} must be one path, ADR record name or issue id.`, {
      evidence,
      recovery: "Pass one token such as `docs/specs/example.md` or `I-000001`, or omit `--evidence` for a quick note.",
    });
  }
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  if (input.reviewAfter !== undefined && !isCalendarDate(input.reviewAfter)) {
    throw new PlanboardError("planboard.invalid-review-after", `--review-after ${JSON.stringify(input.reviewAfter)} is not a yyyy-mm-dd calendar date.`, {
      review_after: input.reviewAfter,
      recovery: `Pass a real date such as \`--review-after ${addDays(today, PLANBOARD_REVIEW_AFTER_DAYS)}\`.`,
    });
  }
  const path = planboardPath(input.harnessDir);
  let created = false;
  let textOfFile: string;
  if (existsSync(path)) {
    textOfFile = readFileSync(path, "utf8");
  } else {
    created = true;
    textOfFile = defaultPlanboardText(input.reviewAfter ?? addDays(today, PLANBOARD_REVIEW_AFTER_DAYS));
  }
  const lines = textOfFile.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (!created && input.reviewAfter !== undefined) {
    const index = lines.findIndex((line) => line.trim().startsWith("review_after:"));
    if (index === -1) lines.unshift(`review_after: ${input.reviewAfter}`, "");
    else lines[index] = `review_after: ${input.reviewAfter}`;
  }
  const captured = issueId !== undefined && issueId !== "";
  const entry = captured ? `- ${issueId} \u2014 ${text}` : evidence !== undefined && evidence !== "" ? `- ? ${text} \u2014 ${evidence}` : `- ? ${text}`;
  assertRepresentableEntry(entry, captured, issueId, text, evidence, today);
  const heading = captured ? "## Captured" : "## Candidates";
  const range = sectionRange(lines, heading);
  if (range === null) {
    while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
    lines.push("", heading, "", entry);
  } else {
    if (countEntries(lines, range) >= PLANBOARD_SECTION_CAP) {
      throw new PlanboardError("planboard.section-full", `\`${heading}\` already holds ${PLANBOARD_SECTION_CAP} entries; the new line was not written.`, {
        section: heading,
        cap: PLANBOARD_SECTION_CAP,
        recovery: `Remove a finished entry with \`mstar planboard done <selector>\` or \`mstar planboard prune\`, then retry.`,
      });
    }
    let insertAt = range.end;
    while (insertAt > range.start + 1 && lines[insertAt - 1]!.trim() === "") insertAt -= 1;
    lines.splice(insertAt, 0, entry);
  }
  const content = `${lines.join("\n")}\n`;
  writePlanboardAtomic(path, content);
  const line = content.split("\n").findIndex((candidate) => candidate === entry) + 1;
  return { path, line, entry, created };
}

export type RemovePlanboardResult = Readonly<{
  path: string;
  removed: Readonly<{ line: number; text: string }>;
  remaining: number;
}>;

/** Remove one entry by 1-based line number, issue id or unique substring. */
export function removePlanboardEntry(harnessDir: string, selector: string): RemovePlanboardResult {
  const release = acquirePlanboardLock(harnessDir);
  try {
    return removePlanboardEntryLocked(harnessDir, selector);
  } finally {
    release();
  }
}

function removePlanboardEntryLocked(harnessDir: string, selector: string): RemovePlanboardResult {
  const path = planboardPath(harnessDir);
  if (!existsSync(path)) {
    throw new PlanboardError("planboard.not-found", `No planboard exists at ${path}.`, {
      path,
      recovery: "Create one with `mstar planboard add <text> --harness <dir>`.",
    });
  }
  const trimmedSelector = selector.trim();
  if (trimmedSelector === "") {
    throw new PlanboardError("planboard.invalid-input", "A done selector is required.", {
      recovery: "Pass a line number, issue id or unique substring: `mstar planboard done <selector>`.",
    });
  }
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  const entries: Array<{ line: number; text: string }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index]!.trim();
    if (trimmed.startsWith("- ")) entries.push({ line: index + 1, text: lines[index]! });
  }
  const numeric = /^[0-9]+$/.test(trimmedSelector);
  let matches: Array<{ line: number; text: string }>;
  if (numeric) {
    matches = entries.filter((entry) => entry.line === Number(trimmedSelector));
  } else {
    const byIssue = entries.filter((entry) => {
      const ids: string[] = entry.text.match(ISSUE_POINTER) ?? [];
      return ids.includes(trimmedSelector);
    });
    matches = byIssue.length > 0 ? byIssue : entries.filter((entry) => entry.text.includes(trimmedSelector));
  }
  if (matches.length === 0) {
    throw new PlanboardError("planboard.no-match", `No planboard entry matches ${JSON.stringify(selector)}.`, {
      selector,
      entries: entries.map((entry) => ({ line: entry.line, text: entry.text })),
      recovery: "Run `mstar planboard show --harness <dir>` to list line numbers, then retry `mstar planboard done <line>`.",
    });
  }
  if (matches.length > 1) {
    throw new PlanboardError("planboard.ambiguous-selector", `Selector ${JSON.stringify(selector)} matches ${matches.length} planboard entries.`, {
      selector,
      matches: matches.map((entry) => ({ line: entry.line, text: entry.text })),
      recovery: `Retry with the line number, e.g. \`mstar planboard done ${matches[0]!.line}\`.`,
    });
  }
  const match = matches[0]!;
  const next = [...lines];
  next.splice(match.line - 1, 1);
  const cleaned: string[] = [];
  for (const line of next) {
    if (line.trim() === "" && cleaned.length > 0 && cleaned[cleaned.length - 1]!.trim() === "") continue;
    cleaned.push(line);
  }
  const content = `${cleaned.join("\n").replace(/\n+$/, "")}\n`;
  writePlanboardAtomic(path, content);
  return { path, removed: match, remaining: entries.length - 1 };
}

export type PrunePlanboardResult = Readonly<{
  path: string | null;
  dryRun: boolean;
  removed: Array<{ line: number; code: string; issueId?: string; message: string }>;
  remaining: number;
}>;

/** Remove every stale or missing captured entry in one shot. */
export async function prunePlanboard(
  harnessDir: string,
  options: { dryRun?: boolean; today?: string } = {},
): Promise<PrunePlanboardResult> {
  const release = acquirePlanboardLock(harnessDir);
  try {
    const dryRun = options.dryRun === true;
    const boardPath = planboardPath(harnessDir);
    const before = existsSync(boardPath) ? statSync(boardPath) : undefined;
    const findings = await checkPlanboard({ harnessDir }, { today: options.today });
    const removable = findings.findings.filter((finding) => finding.code === "stale" || finding.code === "missing");
    if (findings.path === null || removable.length === 0) {
      return { path: findings.path, dryRun, removed: [], remaining: findings.captured.length };
    }
    const after = statSync(findings.path);
    if (before === undefined || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new PlanboardError("planboard.concurrent-change", "The planboard changed while prune was checking issue state; no line was removed.", {
        path: findings.path,
        recovery: "Re-run `mstar planboard prune` to recompute stale lines against the current board.",
      });
    }
    const lineNumbers = new Set(removable.map((finding) => finding.line).filter((line): line is number => line !== null));
    const lines = readFileSync(findings.path, "utf8").split(/\r?\n/);
    const next = lines.filter((_, index) => !lineNumbers.has(index + 1));
    const removed = removable.map((finding) => ({
      line: finding.line ?? 0,
      code: finding.code,
      ...(finding.issueId === undefined ? {} : { issueId: finding.issueId }),
      message: finding.message,
    }));
    if (!dryRun) writePlanboardAtomic(findings.path, `${next.join("\n").replace(/\n+$/, "")}\n`);
    return { path: findings.path, dryRun, removed, remaining: findings.captured.length - removed.length };
  } finally {
    release();
  }
}
