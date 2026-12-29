import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "../../kernel/document-frontmatter.js";
import { gitOutput } from "../../kernel/git-probe.js";
import { SymlinkResolutionError, landedPathOf } from "./host-gate-paths.js";
import {
  VerificationError,
  isPlaceholder,
  isSameOrInsideDir,
  resolveGitHeadSha,
  resolveGitHeadShaOrNull,
  resolveLockHarnessRoot,
  safeComponent,
  writeFileAtomic,
} from "./verification-shared.js";

export type BootstrapVerificationInput = {
  harnessRoot: string;
  projectDir?: string;
  app?: string;
  force?: boolean;
  cwd?: string;
};

export type BootstrapVerificationResult = {
  app: string;
  skill_name: string;
  root: string;
  target_dir: string;
  sync_commit: string;
  created: string[];
  skipped: string[];
  conflicts: string[];
  warnings: string[];
  next: string[][];
};

function resolveProjectDir(harnessRoot: string, projectDir?: string, cwd?: string): string {
  const resolvedHarness = resolveLockHarnessRoot(harnessRoot);
  if (projectDir !== undefined) {
    const trimmed = projectDir.trim();
    if (trimmed === "") {
      throw new VerificationError("verify.invalid-input", "projectDir must be a non-empty path.", {
        field: "projectDir",
      });
    }
    return resolve(trimmed);
  }
  if (cwd !== undefined && cwd.trim() !== "") {
    return resolve(cwd);
  }
  return dirname(resolvedHarness);
}

function normalizeVerifyAppName(projectDir: string, rawApp?: string): string {
  if (rawApp !== undefined) {
    const trimmed = rawApp.trim();
    if (trimmed === "") {
      throw new VerificationError("verify.invalid-input", "app must be a non-empty slug.", { field: "app" });
    }
    safeComponent(trimmed, "app");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(trimmed)) {
      throw new VerificationError(
        "verify.invalid-input",
        `Invalid app name "${trimmed}". Use alphanumeric characters, hyphens, or underscores only.`,
        { field: "app", value: trimmed },
      );
    }
    return trimmed.toLowerCase();
  }
  const base = basename(projectDir).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return base !== "" ? base : "app";
}

function assertContainedTargetPath(projectDir: string, candidatePath: string, field: string): string {
  let canonicalRoot: string;
  let canonicalTarget: string;
  try {
    canonicalRoot = landedPathOf(projectDir);
    canonicalTarget = landedPathOf(candidatePath);
  } catch (error) {
    if (error instanceof SymlinkResolutionError) {
      throw new VerificationError(
        "verify.invalid-input",
        `Path "${candidatePath}" failed symlink resolution: ${error.message}`,
        { field, path: candidatePath },
      );
    }
    throw error;
  }
  if (!isSameOrInsideDir(canonicalTarget, canonicalRoot)) {
    throw new VerificationError(
      "verify.invalid-input",
      `Path "${candidatePath}" resolves outside project directory ${projectDir}.`,
      { field, path: candidatePath, resolved_path: canonicalTarget, project_dir: projectDir },
    );
  }
  return candidatePath;
}

function renderBootstrapSkillMd(app: string, skillName: string, syncCommit: string): string {
  return [
    "---",
    `name: ${skillName}`,
    `description: Hermetic local behavioral verification checklist and journey runner guide for ${app}.`,
    `sync_commit: ${syncCommit}`,
    "---",
    "",
    `# ${skillName}`,
    "",
    "Hermetic local verification checklist. Run against local isolated instances only; never send traffic to production or use real user accounts.",
    "",
    "## 5-Axis Hermetic Verification Checklist",
    "",
    "1. **Isolate port & temp dir**: bind loopback (`127.0.0.1`) on an ephemeral port and store all state inside a disposable temp directory.",
    "2. **Seed deterministic fixtures**: create synthetic accounts and minimal deterministic data; avoid live production services or real credentials.",
    "3. **Drive real built surface**: execute the built CLI, server, UI, or contract-integration entrypoint rather than unit tests in `src/`.",
    "4. **Capture evidence + ability-to-fail proof**: record the journey result and how the probe would fail on regression using `mstar verify journey --ability-to-fail`.",
    "5. **Teardown & redact**: stop spawned processes, remove the disposable temp directory, and redact tokens or secrets before persisting evidence.",
    "",
    "## Feature Map",
    "",
    "Maintain scenario-to-path mappings in [features/README.md](features/README.md) and keep `sync_commit` updated when covered surfaces change.",
    "",
  ].join("\n");
}

function renderBootstrapFeaturesReadme(app: string, syncCommit: string): string {
  return [
    "---",
    `sync_commit: ${syncCommit}`,
    "---",
    "",
    `# ${app} Verification Feature Map`,
    "",
    "| Feature | Covered paths | Journey scenario | Probe command |",
    "| --- | --- | --- | --- |",
    "| Example feature | `src/` | `example-smoke` | `<hermetic-command>` |",
    "",
  ].join("\n");
}

/** Scaffold a hermetic project-local verify-<app> skill directory without overwriting existing files unless force is true. */
export function bootstrapVerification(input: BootstrapVerificationInput): BootstrapVerificationResult {
  const projectDir = resolveProjectDir(input.harnessRoot, input.projectDir, input.cwd);
  const app = normalizeVerifyAppName(projectDir, input.app);
  const skillName = `verify-${app}`;
  const targetDir = assertContainedTargetPath(
    projectDir,
    join(projectDir, ".agents", "skills", skillName),
    "targetDir",
  );
  const syncCommit = resolveGitHeadSha(projectDir);
  const force = input.force === true;

  const files: Array<{ path: string; content: string }> = [
    { path: join(targetDir, "SKILL.md"), content: renderBootstrapSkillMd(app, skillName, syncCommit) },
    { path: join(targetDir, "features", "README.md"), content: renderBootstrapFeaturesReadme(app, syncCommit) },
  ];

  const created: string[] = [];
  const skipped: string[] = [];
  const conflicts: string[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    assertContainedTargetPath(projectDir, file.path, "targetFile");
    if (existsSync(file.path) && !force) {
      skipped.push(file.path);
      conflicts.push(file.path);
      warnings.push(`Skipped existing file without overwriting: ${file.path}. Pass --force to overwrite.`);
      continue;
    }
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileAtomic(file.path, file.content);
    created.push(file.path);
  }

  return {
    app,
    skill_name: skillName,
    root: projectDir,
    target_dir: targetDir,
    sync_commit: syncCommit,
    created,
    skipped,
    conflicts,
    warnings,
    next: [["mstar", "verify", "doctor", "--project-dir", projectDir, "--app", app]],
  };
}

export type DoctorVerificationCheck = {
  id: string;
  ok: boolean;
  detail: string;
};

export type DoctorVerificationInput = {
  harnessRoot: string;
  projectDir?: string;
  app?: string;
  coveredPaths?: string[];
  cwd?: string;
};

export type DoctorVerificationResult = {
  ok: boolean;
  app: string | null;
  root: string;
  target_dir: string | null;
  sync_commit: string | null;
  head_sha: string | null;
  drifted_files: string[];
  checks: DoctorVerificationCheck[];
  warnings: string[];
  next: string[][];
};

function parseCoveredPathsFromFeaturesReadme(readmePath: string): string[] {
  if (!existsSync(readmePath)) return [];
  let content: string;
  try {
    content = readFileSync(readmePath, "utf8");
  } catch {
    return [];
  }
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const cols = trimmed.slice(1, -1).split("|").map((c) => c.trim());
    if (cols.length < 2) continue;
    const col0 = cols[0]!.toLowerCase();
    const col1 = cols[1]!;
    if (col0 === "feature" || /^[-:\s]+$/.test(col1)) continue;
    for (const part of col1.split(",")) {
      const cleaned = part.trim().replace(/^`|`$/g, "").replace(/^\.\//, "").replace(/\/+$/, "");
      if (cleaned === "" || isPlaceholder(cleaned)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        paths.push(cleaned);
      }
    }
  }
  return paths;
}

function normalizeCoveredPath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function matchesCoveredPath(filePath: string, coveredPaths: string[]): boolean {
  const normalizedFile = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return coveredPaths.some((covered) => {
    const prefix = normalizeCoveredPath(covered);
    return prefix !== "" && (normalizedFile === prefix || normalizedFile.startsWith(`${prefix}/`));
  });
}

function extractSyncCommit(skillMdContent: string, source = "SKILL.md"): string | null {
  try {
    const { frontmatter, body } = extractFrontmatterAndBody(skillMdContent);
    if (frontmatter.trim() !== "") {
      const parsed = parseDocumentFrontmatter(frontmatter, source);
      const fmValue = parsed.sync_commit;
      if (typeof fmValue === "string" && fmValue.trim() !== "") {
        return fmValue.trim();
      }
    }
    const bodyMatch = /^\s*(?:[-*+]\s+)?sync_commit\s*:\s*(\S+)/im.exec(body);
    return bodyMatch?.[1]?.trim() || null;
  } catch {
    const fallbackMatch = /^\s*(?:[-*+]\s+)?sync_commit\s*:\s*(\S+)/im.exec(skillMdContent);
    return fallbackMatch?.[1]?.trim() || null;
  }
}

/** Read-only health check for a project-local verify-<app> skill directory, sync_commit drift, and isolation cues. */
export function doctorVerification(input: DoctorVerificationInput): DoctorVerificationResult {
  const projectDir = resolveProjectDir(input.harnessRoot, input.projectDir, input.cwd);
  const skillsRoot = join(projectDir, ".agents", "skills");
  const headSha = resolveGitHeadShaOrNull(projectDir);
  const explicitApp = input.app !== undefined ? normalizeVerifyAppName(projectDir, input.app) : null;

  let app: string | null = explicitApp;
  let targetDir: string | null = null;
  if (explicitApp !== null) {
    targetDir = assertContainedTargetPath(
      projectDir,
      join(skillsRoot, `verify-${explicitApp}`),
      "targetDir",
    );
  } else if (existsSync(skillsRoot)) {
    const candidates = readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("verify-") && entry.name.length > "verify-".length)
      .map((entry) => entry.name)
      .sort();
    if (candidates.length > 0) {
      const picked = candidates[0]!;
      app = picked.slice("verify-".length);
      targetDir = assertContainedTargetPath(projectDir, join(skillsRoot, picked), "targetDir");
    }
  }

  const bootstrapCmd = ["mstar", "verify", "bootstrap", "--project-dir", projectDir, ...(app !== null ? ["--app", app] : [])];
  if (targetDir === null || !existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    const detail = targetDir !== null
      ? `Verification skill directory not found: ${targetDir}`
      : `No verify-* skill directory found under ${skillsRoot}`;
    return {
      ok: false,
      app,
      root: projectDir,
      target_dir: targetDir,
      sync_commit: null,
      head_sha: headSha,
      drifted_files: [],
      checks: [{ id: "skill-dir", ok: false, detail }],
      warnings: [`${detail}. Run ${bootstrapCmd.join(" ")} to scaffold it.`],
      next: [bootstrapCmd],
    };
  }

  const checks: DoctorVerificationCheck[] = [
    { id: "skill-dir", ok: true, detail: `Found ${targetDir}` },
  ];
  const warnings: string[] = [];
  const next: string[][] = [];
  const driftedFiles: string[] = [];

  const skillMdPath = assertContainedTargetPath(projectDir, join(targetDir, "SKILL.md"), "skillMdPath");
  const featuresDirPath = assertContainedTargetPath(projectDir, join(targetDir, "features"), "featuresDirPath");
  const featuresReadmePath = assertContainedTargetPath(
    projectDir,
    join(featuresDirPath, "README.md"),
    "featuresReadmePath",
  );
  const hasSkillMd = existsSync(skillMdPath) && statSync(skillMdPath).isFile();
  const hasFeaturesDir = existsSync(featuresDirPath) && statSync(featuresDirPath).isDirectory();
  checks.push({
    id: "skill-md",
    ok: hasSkillMd,
    detail: hasSkillMd ? `Found ${skillMdPath}` : `Missing ${skillMdPath}`,
  });
  checks.push({
    id: "features-dir",
    ok: hasFeaturesDir,
    detail: hasFeaturesDir ? `Found ${featuresDirPath}` : `Missing ${featuresDirPath}`,
  });
  if (!hasSkillMd || !hasFeaturesDir) {
    warnings.push(`Verification skill is incomplete; run ${bootstrapCmd.join(" ")} to create missing files.`);
    next.push(bootstrapCmd);
  }

  let syncCommit: string | null = null;
  if (hasSkillMd) {
    const skillMdContent = readFileSync(skillMdPath, "utf8");
    syncCommit = extractSyncCommit(skillMdContent);
    if (syncCommit === null || syncCommit === "unpinned") {
      checks.push({
        id: "sync-commit",
        ok: false,
        detail: syncCommit === null ? "Missing sync_commit in SKILL.md" : "sync_commit is unpinned",
      });
      warnings.push("SKILL.md has no pinned sync_commit SHA; update it to a valid git commit SHA.");
    } else if (!/^[0-9a-f]{7,64}$/i.test(syncCommit)) {
      checks.push({
        id: "sync-commit",
        ok: false,
        detail: `sync_commit "${syncCommit}" is not a valid commit SHA (expected 7-64 hex characters)`,
      });
      warnings.push(`sync_commit "${syncCommit}" is not a valid hex commit SHA; skipped git resolution.`);
    } else {
      let resolvedSyncSha: string | null = null;
      try {
        const out = gitOutput(projectDir, ["rev-parse", "--verify", `${syncCommit}^{commit}`]);
        const text = out?.toString("utf8").trim() ?? "";
        resolvedSyncSha = text !== "" ? text : null;
      } catch {
        resolvedSyncSha = null;
      }
      if (resolvedSyncSha === null) {
        checks.push({
          id: "sync-commit",
          ok: false,
          detail: `sync_commit "${syncCommit}" does not resolve to a commit in ${projectDir}`,
        });
        warnings.push(`sync_commit "${syncCommit}" could not be resolved in git history.`);
      } else {
        checks.push({
          id: "sync-commit",
          ok: true,
          detail: `sync_commit resolves to ${resolvedSyncSha}`,
        });
        if (headSha !== null && resolvedSyncSha !== headSha) {
          const scope =
            input.coveredPaths !== undefined
              ? input.coveredPaths.map(normalizeCoveredPath).filter((p) => p !== "")
              : parseCoveredPathsFromFeaturesReadme(featuresReadmePath);
          let changedFiles: string[] = [];
          let diffError: string | null = null;
          try {
            const out = gitOutput(projectDir, [
              "diff",
              "--name-only",
              "--relative",
              `${resolvedSyncSha}..${headSha}`,
              "--",
              ".",
            ]);
            if (out === undefined) {
              diffError = `git diff --name-only --relative ${resolvedSyncSha}..${headSha} -- . exited with a non-zero status`;
            } else {
              changedFiles = out
                .toString("utf8")
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter((line) => line !== "");
            }
          } catch (error) {
            diffError = error instanceof Error ? error.message : String(error);
          }
          if (diffError !== null) {
            checks.push({
              id: "drift",
              ok: false,
              detail: `Failed to compare ${syncCommit}..${headSha} (${diffError})`,
            });
            warnings.push(
              `Failed to diff ${resolvedSyncSha}..${headSha} (${diffError}); verify git history availability (for example git fetch --unshallow) and rerun mstar verify doctor.`,
            );
          } else {
            const matched = scope.length > 0 ? changedFiles.filter((file) => matchesCoveredPath(file, scope)) : changedFiles;
            driftedFiles.push(...matched);
            if (driftedFiles.length > 0) {
              checks.push({
                id: "drift",
                ok: false,
                detail: `${driftedFiles.length} file(s) drifted between ${syncCommit} and ${headSha}`,
              });
              warnings.push(
                `${driftedFiles.length} covered file(s) changed since sync_commit ${syncCommit}: review SKILL.md and features/README.md, then update sync_commit.`,
              );
            } else {
              checks.push({
                id: "drift",
                ok: true,
                detail: `No covered-path drift between ${syncCommit} and ${headSha}`,
              });
            }
          }
        } else {
          checks.push({
            id: "drift",
            ok: true,
            detail: headSha === null ? "No git HEAD available for drift comparison" : "sync_commit matches HEAD",
          });
        }
      }
    }

    const missingCues: string[] = [];
    if (!/\b(?:temp|tmp)\b|disposable/i.test(skillMdContent)) missingCues.push("temp dir");
    if (!/\b(?:port|loopback|localhost|127\.0\.0\.1)\b/i.test(skillMdContent)) missingCues.push("port/loopback");
    if (!/\bhermetic\b|no\s+prod(?:uction)?|no\s+live/i.test(skillMdContent)) missingCues.push("hermetic/no-prod");
    checks.push({
      id: "isolation-cues",
      ok: missingCues.length === 0,
      detail:
        missingCues.length === 0
          ? "Isolation cues present (temp dir, port/loopback, hermetic/no-prod)"
          : `Missing isolation cues: ${missingCues.join(", ")}`,
    });
    if (missingCues.length > 0) {
      warnings.push(`SKILL.md is missing hermetic isolation cues: ${missingCues.join(", ")}.`);
    }
  }

  return {
    ok: checks.every((check) => check.ok),
    app,
    root: projectDir,
    target_dir: targetDir,
    sync_commit: syncCommit,
    head_sha: headSha,
    drifted_files: driftedFiles,
    checks,
    warnings,
    next,
  };
}
