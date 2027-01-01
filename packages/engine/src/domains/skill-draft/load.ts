import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { extractFrontmatterAndBody, fencedCodeTracker, parseDocumentFrontmatter } from "../../kernel/document-frontmatter.js";
import {
  SKILL_DRAFT_INPUT_EXTENSIONS,
  SkillDraftError,
  type SkillDraftInputKind,
  type SkillDraftMetadata,
  type SkillDraftSample,
} from "./types.js";

function inputKindOf(filePath: string): SkillDraftInputKind {
  const extension = extname(filePath).toLowerCase();
  if (extension === ".jsonl") return "jsonl";
  if (extension === ".md") return "markdown";
  if (extension === ".txt") return "text";
  throw new SkillDraftError(
    "skill-draft.draft-invalid",
    `unsupported input extension "${extension === "" ? "(none)" : extension}" for ${filePath}; expected one of ${SKILL_DRAFT_INPUT_EXTENSIONS.join(", ")}`,
    { path: filePath },
  );
}

function firstLineOf(text: string): string {
  const line = text.split("\n").map((part) => part.trim()).find((part) => part !== "") ?? "";
  return line.replace(/^#{1,6}\s+/, "");
}

function markdownSections(text: string): string[] {
  const lines = text.split("\n");
  const inFence = fencedCodeTracker();
  const headingStarts: number[] = [];
  lines.forEach((line, index) => {
    const fenced = inFence(line);
    if (!fenced && line.startsWith("## ")) headingStarts.push(index);
  });
  if (headingStarts.length === 0) return paragraphSections(text);
  const sections: string[] = [];
  const leading = lines.slice(0, headingStarts[0]!).join("\n").trim();
  if (leading !== "") sections.push(leading);
  for (let index = 0; index < headingStarts.length; index += 1) {
    const start = headingStarts[index]!;
    const end = index + 1 < headingStarts.length ? headingStarts[index + 1]! : lines.length;
    const section = lines.slice(start, end).join("\n").trim();
    if (section !== "") sections.push(section);
  }
  return sections;
}

function paragraphSections(text: string): string[] {
  return text
    .split(/\n[ \t]*\n+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function jsonlSamples(filePath: string, text: string): string[] {
  const lines = text.split("\n");
  const samples: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "") continue;
    const lineNumber = index + 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new SkillDraftError(
        "skill-draft.draft-invalid",
        `${filePath}: line ${lineNumber} is not valid JSON; fix line ${lineNumber} to one JSON object with a string prompt, text or content field`,
        { path: filePath, line: lineNumber },
      );
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new SkillDraftError(
        "skill-draft.draft-invalid",
        `${filePath}: line ${lineNumber} must be a JSON object with a string prompt, text or content field`,
        { path: filePath, line: lineNumber },
      );
    }
    const record = parsed as Record<string, unknown>;
    const field = ["prompt", "text", "content"].find((key) => typeof record[key] === "string");
    if (field === undefined) {
      throw new SkillDraftError(
        "skill-draft.draft-invalid",
        `${filePath}: line ${lineNumber} must carry a string prompt, text or content field`,
        { path: filePath, line: lineNumber },
      );
    }
    const value = (record[field] as string).trim();
    if (value === "") {
      throw new SkillDraftError(
        "skill-draft.draft-invalid",
        `${filePath}: line ${lineNumber} carries an empty ${field} value`,
        { path: filePath, line: lineNumber },
      );
    }
    samples.push(value);
  }
  if (samples.length === 0) {
    throw new SkillDraftError("skill-draft.draft-invalid", `${filePath}: JSONL input contains no prompt samples`, { path: filePath });
  }
  return samples;
}

/**
 * Load prompt samples from the explicit regular files named by the caller.
 * Directories, symlinks, missing files and unsupported extensions are refused;
 * no other path is ever read.
 */
export function loadSkillDraftInputs(filePaths: readonly string[]): { samples: SkillDraftSample[] } {
  if (filePaths.length === 0) {
    throw new SkillDraftError("skill-draft.draft-invalid", "at least one explicit --input file is required");
  }
  const samples: SkillDraftSample[] = [];
  for (const filePath of filePaths) {
    const text = readRegularFile(
      filePath,
      "skill-draft.draft-invalid",
      `input must be a regular file, not a directory: ${filePath}`,
    );
    const kind = inputKindOf(filePath);
    const source = basename(filePath);
    const parts = kind === "jsonl"
      ? jsonlSamples(filePath, text)
      : (kind === "markdown" ? markdownSections(text) : paragraphSections(text));
    if (parts.length === 0) {
      throw new SkillDraftError("skill-draft.draft-invalid", `${filePath}: input contains no prompt samples`, { path: filePath });
    }
    for (const excerpt of parts) {
      samples.push({ source, index: samples.length + 1, heading: firstLineOf(excerpt), excerpt });
    }
  }
  return { samples };
}

export type LoadedStructuredDraft = {
  samples: SkillDraftSample[];
  metadata: SkillDraftMetadata;
};

function stripLocationLine(raw: string): string {
  return raw.trim().replace(/:\d+(?::\d+)?$/, "");
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values.map((item) => item.trim()).filter((item) => item !== ""))].sort((a, b) => a.localeCompare(b));
}

function stringArrayOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter((item) => item !== "");
}

function readRegularFile(
  filePath: string,
  errorCode: SkillDraftError["code"] = "skill-draft.draft-invalid",
  directoryMessage?: string,
): string {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    throw new SkillDraftError(errorCode, `input file not found: ${filePath}`, { path: filePath });
  }
  if (stat.isSymbolicLink()) {
    throw new SkillDraftError(errorCode, `input must be a regular file, not a symlink: ${filePath}`, { path: filePath });
  }
  if (stat.isDirectory() && directoryMessage !== undefined) {
    throw new SkillDraftError(errorCode, directoryMessage, { path: filePath });
  }
  if (!stat.isFile()) {
    throw new SkillDraftError(errorCode, `input must be a regular file: ${filePath}`, { path: filePath });
  }
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    const errno = (error as NodeJS.ErrnoException).code;
    if (errno === "ELOOP") {
      throw new SkillDraftError(errorCode, `input must be a regular file, not a symlink: ${filePath}`, { path: filePath });
    }
    if (errno === "ENOENT") {
      throw new SkillDraftError(errorCode, `input file not found: ${filePath}`, { path: filePath });
    }
    throw new SkillDraftError(
      errorCode,
      `input file could not be opened: ${filePath} (${errno ?? (error instanceof Error ? error.message : String(error))})`,
      { path: filePath },
    );
  }
  try {
    const descriptorStat = fstatSync(fd);
    if (!descriptorStat.isFile()) {
      throw new SkillDraftError(errorCode, `input must be a regular file: ${filePath}`, { path: filePath });
    }
    return readFileSync(fd, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  } finally {
    closeSync(fd);
  }
}

function extractLocationFromTargetSketch(sketch: string): string | undefined {
  if (sketch.startsWith("unresolved target") || sketch.startsWith("REVIEW.md:") || sketch.startsWith(".agents/skills/")) {
    return undefined;
  }
  const colon = sketch.indexOf(": ");
  if (colon === -1) return undefined;
  const candidate = stripLocationLine(sketch.slice(0, colon));
  return candidate !== "" ? candidate : undefined;
}

/** Load one recurring drift candidate from an audit drift JSON report. */
export function loadSkillDraftFromDrift(filePath: string, key?: string): LoadedStructuredDraft {
  const text = readRegularFile(filePath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SkillDraftError("skill-draft.draft-invalid", `drift report is not valid JSON: ${filePath}`, { path: filePath });
  }
  const payload =
    parsed !== null && typeof parsed === "object" && "data" in parsed && typeof (parsed as Record<string, unknown>).data === "object" && (parsed as Record<string, unknown>).data !== null
      ? ((parsed as Record<string, unknown>).data as Record<string, unknown>)
      : (parsed as Record<string, unknown> | null);
  const candidatesRaw = payload?.candidates;
  if (!Array.isArray(candidatesRaw)) {
    throw new SkillDraftError("skill-draft.draft-invalid", `drift report must contain a candidates array: ${filePath}`, { path: filePath });
  }
  const candidates = candidatesRaw.filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry === "object" && !Array.isArray(entry));
  if (candidates.length === 0) {
    throw new SkillDraftError("skill-draft.draft-invalid", `drift report has no candidates to draft from: ${filePath}`, { path: filePath });
  }
  const availableKeys = candidates.map((entry) => String(entry.rootCauseKey ?? "")).filter((item) => item !== "");
  let selected: Record<string, unknown> | undefined;
  if (key !== undefined && key.trim() !== "") {
    const normalized = key.trim().toLowerCase();
    selected = candidates.find((entry) => typeof entry.rootCauseKey === "string" && entry.rootCauseKey.trim().toLowerCase() === normalized);
    if (selected === undefined) {
      throw new SkillDraftError(
        "skill-draft.draft-invalid",
        `rootCauseKey "${key}" not found in ${filePath}; available keys: ${availableKeys.join(", ") || "(none)"}`,
        { path: filePath, key, availableKeys },
      );
    }
  } else if (candidates.length === 1) {
    selected = candidates[0]!;
  } else {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `drift report contains ${candidates.length} candidates; pass --key <rootCauseKey> to select one (${availableKeys.join(", ")})`,
      { path: filePath, availableKeys },
    );
  }
  const rootCauseKey = typeof selected.rootCauseKey === "string" ? selected.rootCauseKey.trim() : "";
  const carrier = typeof selected.carrier === "string" ? selected.carrier.trim() : "prose";
  const count = typeof selected.count === "number" ? selected.count : 0;
  const distinctSources = typeof selected.distinctSources === "number" ? selected.distinctSources : 0;
  const sources = stringArrayOf(selected.sources);
  const targetSketch = typeof selected.targetSketch === "string" ? selected.targetSketch.trim() : "";
  const inferredLocation = extractLocationFromTargetSketch(targetSketch);
  const coveredPaths = inferredLocation !== undefined ? [inferredLocation] : [];
  const sourceRefs = uniqueSorted([`drift:${rootCauseKey}`, ...sources]);
  const ladderWarning = carrier !== "skill" && carrier !== "prose"
    ? `constraint ladder suggested "${carrier}" before "skill"; verify an automated check cannot cover ${rootCauseKey} before promoting`
    : undefined;
  const excerptLines = [
    `Root cause key: ${rootCauseKey}`,
    `Carrier suggested by drift miner: ${carrier}`,
    `Occurrences: ${count} across ${distinctSources} distinct sources`,
    ...(sources.length > 0 ? [`Sources: ${sources.join(", ")}`] : []),
    ...(targetSketch !== "" ? [`Target sketch: ${targetSketch}`] : []),
    ...(ladderWarning !== undefined ? [`Constraint ladder note: ${ladderWarning}`] : []),
  ];
  return {
    samples: [{
      source: basename(filePath),
      index: 1,
      heading: rootCauseKey || "drift-candidate",
      excerpt: excerptLines.join("\n"),
    }],
    metadata: {
      kind: "promoted-bug",
      coveredPaths,
      sourceRefs,
      falsifierWithout: `without this skill, ${rootCauseKey} recurs across independent tasks (${distinctSources} prior sources)`,
      falsifierWith: `with this skill loaded, the agent avoids ${rootCauseKey} and satisfies the workflow check`,
      ...(ladderWarning !== undefined ? { ladderWarning } : {}),
    },
  };
}

export type IssueDraftSource = Readonly<{
  id: string;
  title: string;
  kind?: string;
  severity?: string;
  impact?: string;
  acceptance?: string;
  occurrences?: ReadonlyArray<{
    location?: string;
    rootCauseKey?: string;
    observedBehavior?: string;
  }>;
}>;

/** Convert read-only collaboration issue records into structured draft inputs. */
export function loadSkillDraftFromIssues(issues: readonly IssueDraftSource[]): LoadedStructuredDraft {
  if (issues.length === 0) {
    throw new SkillDraftError("skill-draft.draft-invalid", "at least one issue record is required");
  }
  const coveredRaw: string[] = [];
  const sourceRefsRaw: string[] = [];
  const rootCauseKeys = new Set<string>();
  const samples: SkillDraftSample[] = issues.map((issue, index) => {
    sourceRefsRaw.push(`issue:${issue.id}`);
    const occs = issue.occurrences ?? [];
    for (const occ of occs) {
      if (occ.location) coveredRaw.push(stripLocationLine(occ.location));
      if (occ.rootCauseKey) rootCauseKeys.add(occ.rootCauseKey.trim());
    }
    const lines = [
      `Issue: ${issue.id}${issue.severity ? ` (${issue.severity})` : ""}`,
      `Title: ${issue.title}`,
      ...(issue.impact ? [`Impact: ${issue.impact}`] : []),
      ...(issue.acceptance ? [`Acceptance: ${issue.acceptance}`] : []),
      ...occs.map((occ) => {
        const parts = [
          occ.rootCauseKey ? `rootCauseKey=${occ.rootCauseKey}` : "",
          occ.location ? `location=${occ.location}` : "",
          occ.observedBehavior ? `observed=${occ.observedBehavior}` : "",
        ].filter((part) => part !== "");
        return `- Occurrence: ${parts.join("; ")}`;
      }),
    ];
    return {
      source: `issue:${issue.id}`,
      index: index + 1,
      heading: `${issue.id}: ${issue.title}`,
      excerpt: lines.join("\n"),
    };
  });
  const keySummary = rootCauseKeys.size > 0 ? [...rootCauseKeys].sort().join(", ") : issues.map((i) => i.id).join(", ");
  return {
    samples,
    metadata: {
      kind: "promoted-bug",
      coveredPaths: uniqueSorted(coveredRaw),
      sourceRefs: uniqueSorted(sourceRefsRaw),
      falsifierWithout: `without this skill, the recurring defect (${keySummary}) reproduces on similar tasks`,
      falsifierWith: `with this skill loaded, the documented acceptance check passes without repeating ${keySummary}`,
    },
  };
}

/** Load one curated knowledge document after proving it stays inside `{KNOWLEDGE_DIR}`. */
export function loadSkillDraftFromKnowledge(docPath: string, knowledgeDir: string): LoadedStructuredDraft {
  const absKnowledge = resolve(knowledgeDir);
  let realKnowledge: string;
  try {
    realKnowledge = realpathSync(absKnowledge);
  } catch {
    throw new SkillDraftError(
      "skill-draft.knowledge-path-invalid",
      `knowledge directory does not exist: ${absKnowledge}`,
      { knowledgeDir: absKnowledge, docPath },
    );
  }
  const absDoc = resolve(docPath);
  const text = readRegularFile(absDoc, "skill-draft.knowledge-path-invalid");
  const realDoc = realpathSync(absDoc);
  const rel = relative(realKnowledge, realDoc);
  if (rel === "" || rel.startsWith("..") || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new SkillDraftError(
      "skill-draft.knowledge-path-invalid",
      `knowledge source ${docPath} must reside inside {KNOWLEDGE_DIR} (${absKnowledge})`,
      { knowledgeDir: absKnowledge, docPath: absDoc },
    );
  }
  if (extname(absDoc).toLowerCase() !== ".md") {
    throw new SkillDraftError(
      "skill-draft.knowledge-path-invalid",
      `knowledge source must be a .md document: ${docPath}`,
      { docPath: absDoc },
    );
  }
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(text);
  let fm: Record<string, unknown> = {};
  if (fenced) {
    try {
      fm = parseDocumentFrontmatter(frontmatter, basename(absDoc));
    } catch (error) {
      throw new SkillDraftError(
        "skill-draft.knowledge-path-invalid",
        `knowledge frontmatter could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
        { docPath: absDoc },
      );
    }
  }
  const relPosix = rel.split(sep).join("/");
  const headingMatch = /^#\s+(.+)$/m.exec(body);
  const title = typeof fm.title === "string" && fm.title.trim() !== ""
    ? fm.title.trim()
    : headingMatch?.[1]?.trim() || basename(absDoc, ".md");
  const coveredPaths = uniqueSorted([
    ...stringArrayOf(fm.covered_paths),
    ...stringArrayOf(fm.affected_paths),
  ]);
  const sourceRefs = uniqueSorted([
    `knowledge:${relPosix}`,
    ...stringArrayOf(fm.source_refs),
    ...stringArrayOf(fm.related),
  ]);
  const sections = markdownSections(body.trim());
  const excerpts = sections.length > 0 ? sections : [body.trim() || title];
  const samples = excerpts.slice(0, 6).map((excerpt, index) => ({
    source: relPosix,
    index: index + 1,
    heading: index === 0 ? title : firstLineOf(excerpt),
    excerpt: excerpt.slice(0, 1200),
  }));
  return {
    samples,
    metadata: {
      kind: "promoted-knowledge",
      coveredPaths,
      sourceRefs,
      falsifierWithout: `without this skill, edits ignore guidance captured in knowledge:${relPosix}`,
      falsifierWith: `with this skill loaded, edits follow the verified pattern from knowledge:${relPosix}`,
    },
  };
}
