import { lstatSync, readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { fencedCodeTracker } from "../../kernel/document-frontmatter.js";
import {
  SKILL_DRAFT_INPUT_EXTENSIONS,
  SkillDraftError,
  type SkillDraftInputKind,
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
    let stat;
    try {
      stat = lstatSync(filePath);
    } catch {
      throw new SkillDraftError("skill-draft.draft-invalid", `input file not found: ${filePath}`, { path: filePath });
    }
    if (stat.isSymbolicLink()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `input must be a regular file, not a symlink: ${filePath}`, { path: filePath });
    }
    if (stat.isDirectory()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `input must be a regular file, not a directory: ${filePath}`, { path: filePath });
    }
    if (!stat.isFile()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `input must be a regular file: ${filePath}`, { path: filePath });
    }
    const kind = inputKindOf(filePath);
    const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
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
