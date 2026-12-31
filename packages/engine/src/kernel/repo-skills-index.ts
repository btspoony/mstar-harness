import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const REPO_SKILLS_INDEX_START = "<!-- mstar:repo-skills:start -->";
export const REPO_SKILLS_INDEX_END = "<!-- mstar:repo-skills:end -->";

export type RefreshAgentsIndexResult = {
  updated: boolean;
  reason: "updated" | "agents-missing" | "markers-missing" | "markers-invalid" | "symlink-refused";
  skills: string[];
};

export function extractSkillSummary(skillMdText: string, fallbackName: string): { name: string; summary: string } {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(skillMdText);
  let name = fallbackName;
  let description = "";
  if (fm !== null) {
    const nameMatch = /^name:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(fm[1]!);
    if (nameMatch !== null) name = nameMatch[1]!.trim();
    const descMatch = /^description:\s*(?:"([^"]*)"|'([^']*)'|([^\r\n]+))/m.exec(fm[1]!);
    if (descMatch !== null) {
      description = (descMatch[1] ?? descMatch[2] ?? descMatch[3] ?? "").trim();
    }
  }
  const singleLine = description.replace(/\s+/g, " ").trim();
  const summary = singleLine.length > 120 ? `${singleLine.slice(0, 117)}...` : singleLine;
  return { name, summary };
}

export function collectLocalRepoSkillEntries(repoRoot: string): {
  entries: { slug: string; name: string; summary: string }[];
  symlinkRefused: boolean;
  refusedPath?: string;
} {
  const agentsDir = join(repoRoot, ".agents");
  const skillsDir = join(agentsDir, "skills");
  const entries: { slug: string; name: string; summary: string }[] = [];
  if (!existsSync(skillsDir)) return { entries, symlinkRefused: false };
  try {
    if (lstatSync(agentsDir).isSymbolicLink()) return { entries, symlinkRefused: true, refusedPath: agentsDir };
    if (lstatSync(skillsDir).isSymbolicLink()) return { entries, symlinkRefused: true, refusedPath: skillsDir };
  } catch {
    return { entries, symlinkRefused: false };
  }
  let dirNames: string[] = [];
  try {
    dirNames = readdirSync(skillsDir).sort();
  } catch {
    dirNames = [];
  }
  for (const slug of dirNames) {
    const fullDir = join(skillsDir, slug);
    const skillFile = join(fullDir, "SKILL.md");
    try {
      const dirStat = lstatSync(fullDir);
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
      if (!existsSync(skillFile)) continue;
      const fileStat = lstatSync(skillFile);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
    } catch {
      continue;
    }
    const { name, summary } = extractSkillSummary(readFileSync(skillFile, "utf8"), slug);
    entries.push({ slug, name, summary });
  }
  return { entries, symlinkRefused: false };
}

export function renderRepoSkillsBlock(entries: readonly { slug: string; name: string; summary: string }[]): string {
  const lines = [
    REPO_SKILLS_INDEX_START,
    "## Project Skills (`.agents/skills/`)",
    "",
    "Read the matching repo-local skill before editing covered areas (no Morning Star plugin required):",
    "",
    ...entries.map((entry) =>
      entry.summary
        ? `- [\`${entry.name}\`](.agents/skills/${entry.slug}/SKILL.md) - ${entry.summary}`
        : `- [\`${entry.name}\`](.agents/skills/${entry.slug}/SKILL.md)`,
    ),
    REPO_SKILLS_INDEX_END,
  ];
  return lines.join("\n");
}

export function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let offset = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) return count;
    count += 1;
    offset = idx + needle.length;
  }
}

/**
 * Idempotently refresh ONLY the interior of an existing
 * `<!-- mstar:repo-skills:start/end -->` block in root `AGENTS.md`.
 * Lists project-local `.agents/skills/*` regular directories only (zero plugin
 * skills, rejects symlinks, never touches `CLAUDE.md`).
 */
export function refreshAgentsRepoSkillsIndex(repoRoot: string): RefreshAgentsIndexResult {
  const agentsPath = join(repoRoot, "AGENTS.md");
  try {
    if (!existsSync(agentsPath)) return { updated: false, reason: "agents-missing", skills: [] };
    if (lstatSync(agentsPath).isSymbolicLink()) return { updated: false, reason: "symlink-refused", skills: [] };
  } catch {
    return { updated: false, reason: "agents-missing", skills: [] };
  }

  const content = readFileSync(agentsPath, "utf8");
  const startCount = countOccurrences(content, REPO_SKILLS_INDEX_START);
  const endCount = countOccurrences(content, REPO_SKILLS_INDEX_END);
  if (startCount === 0 && endCount === 0) {
    return { updated: false, reason: "markers-missing", skills: [] };
  }
  if (startCount !== 1 || endCount !== 1) {
    return { updated: false, reason: "markers-invalid", skills: [] };
  }
  const startIdx = content.indexOf(REPO_SKILLS_INDEX_START);
  const endIdx = content.indexOf(REPO_SKILLS_INDEX_END);
  if (endIdx < startIdx) {
    return { updated: false, reason: "markers-invalid", skills: [] };
  }

  const collected = collectLocalRepoSkillEntries(repoRoot);
  if (collected.symlinkRefused) {
    return { updated: false, reason: "symlink-refused", skills: [] };
  }

  const nextBlock = renderRepoSkillsBlock(collected.entries);
  const updatedContent = content.slice(0, startIdx) + nextBlock + content.slice(endIdx + REPO_SKILLS_INDEX_END.length);
  if (updatedContent !== content) {
    writeFileSync(agentsPath, updatedContent, "utf8");
  }
  return { updated: true, reason: "updated", skills: collected.entries.map((e) => e.slug) };
}
