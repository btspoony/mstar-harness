import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  collectLocalRepoSkillEntries,
  syncAgentsRepoSkillsIndex,
  type SyncAgentsIndexResult,
} from "@mstar-harness/engine/application";
import {
  resolveAdrDir,
  resolveCollaborationLocationNoProbe,
  resolveDecisionsDir,
  resolveKnowledgeDir,
  resolveScaffoldDirs,
  resolveSpecsDir,
  trackedDirCandidates,
} from "@mstar-harness/engine/kernel";
import { HOST_PRESENCE_BINARIES } from "../adapters/host-presence";
import { checkGitHooks, installGitHooks, resolveGitRoot, uninstallGitHooks, type GitHooksCheck } from "../git-hooks";
import { SUPPORTED_TARGETS, type McpProfile, type Target } from "../types";
import { SKILL_CATALOG, exposedSkillNames, type SkillLevel } from "./skill-tiers";

export type SetupLevel = SkillLevel;
export type SetupCheckStatus = "pass" | "fail" | "missing";
export type SetupHooksAction = "installed" | "would-install" | "uninstalled" | "would-uninstall" | "unchanged" | "none";

export type SetupOptions = {
  level?: SetupLevel;
  withMcp?: boolean;
  mcpProfile?: McpProfile;
  hooks?: boolean;
  ci?: boolean;
  check?: boolean;
  dryRun?: boolean;
  uninstallHooks?: boolean;
  cwd?: string;
};

export type SetupCheck = {
  id: string;
  label: string;
  status: SetupCheckStatus;
  detail: string;
  nextStep: string | null;
};

export type HostDetection = {
  host: string;
  detected: boolean;
  markers: string[];
};

export type SetupSkillsSummary = {
  level: SetupLevel;
  exposed: string[];
};

export type SetupReport = {
  command: "setup";
  level: SetupLevel;
  mcp: { enabled: boolean; profile: McpProfile | null };
  ci: boolean;
  check: boolean;
  dryRun: boolean;
  readOnly: boolean;
  ready: boolean;
  repoRoot: string | null;
  hosts: { detected: string[]; checks: HostDetection[] };
  hooks: GitHooksCheck & { action: SetupHooksAction; error?: string };
  skills: SetupSkillsSummary;
  checks: SetupCheck[];
};

function resolveSetupCwd(explicit: string | undefined): string {
  if (explicit !== undefined && explicit.trim() !== "") return path.resolve(explicit);
  const pinned = process.env.MSTAR_CLI_PROJECT_ROOT;
  if (pinned !== undefined && pinned.trim() !== "") return path.resolve(pinned);
  return process.cwd();
}

function binaryOnPath(binary: string): boolean {
  const rawPath = process.env.PATH ?? "";
  for (const dir of rawPath.split(path.delimiter)) {
    if (dir === "") continue;
    const candidate = path.join(dir, binary);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

function hostMarkers(host: Target, repoRoot: string | null, home: string): string[] {
  const markers: string[] = [];
  const addProject = (...segments: string[]) => {
    if (repoRoot !== null) markers.push(path.join(repoRoot, ...segments));
  };
  switch (host) {
    case "opencode":
      addProject("opencode.json");
      markers.push(path.join(home, ".config", "opencode", "opencode.json"));
      break;
    case "cursor":
      addProject(".cursor-plugin");
      addProject(".cursor");
      markers.push(path.join(home, ".cursor"));
      break;
    case "codex":
      addProject(".codex");
      markers.push(path.join(home, ".codex"));
      break;
    case "zcode":
      addProject(".zcode");
      markers.push(path.join(home, ".zcode"));
      break;
    case "omp":
      addProject(".omp");
      markers.push(path.join(home, ".omp"));
      {
        const xdgDataHome = process.env.XDG_DATA_HOME?.trim();
        if (xdgDataHome) markers.push(path.join(xdgDataHome, "omp"));
      }
      break;
    case "dsh":
      addProject(".dsh");
      {
        const dshHome = process.env.DSH_HOME?.trim();
        markers.push(dshHome ? dshHome : path.join(home, ".dsh"));
      }
      break;
    case "kimi":
      addProject(".kimi");
      {
        const kimiHome = process.env.KIMI_CODE_HOME?.trim();
        markers.push(kimiHome ? kimiHome : path.join(home, ".kimi-code"));
      }
      break;
    case "agy":
      addProject(".agents", "agents");
      markers.push(path.join(home, ".gemini", "config", "plugins", "morning-star-harness"));
      markers.push(path.join(home, ".gemini", "config", "agents"));
      break;
  }
  return markers;
}

function detectHosts(repoRoot: string | null, home: string): HostDetection[] {
  return SUPPORTED_TARGETS.map((host) => {
    const markers = hostMarkers(host, repoRoot, home);
    const binary = HOST_PRESENCE_BINARIES[host];
    const detected = markers.some((marker) => existsSync(marker)) || (binary !== undefined && binaryOnPath(binary));
    return { host, detected, markers };
  });
}

type GitIgnoreBatchResult =
  | { ok: true; ignored: Set<string> }
  | { ok: false; detail: string };

function gitCheckIgnoredBatch(repoRoot: string, targets: readonly string[]): GitIgnoreBatchResult {
  if (targets.length === 0) return { ok: true, ignored: new Set() };
  const input = targets.map((target) => `${target}\0`).join("");
  const result = spawnSync("git", ["-C", repoRoot, "check-ignore", "--no-index", "-z", "--stdin"], {
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    const errorCode = (result.error as NodeJS.ErrnoException).code;
    const detail = errorCode === "ENOBUFS"
      ? "git check-ignore output exceeded the 64 MiB buffer while checking .mstar/ coverage"
      : `git check-ignore could not run: ${result.error.message}`;
    return { ok: false, detail };
  }
  if (result.status !== 0 && result.status !== 1) {
    const stderr = (result.stderr ?? "").trim();
    return {
      ok: false,
      detail: `git check-ignore exited with status ${result.status ?? "unknown"}${stderr === "" ? "" : `: ${stderr}`}`,
    };
  }
  const ignored = new Set<string>();
  for (const entry of (result.stdout ?? "").split("\0")) {
    if (entry !== "") ignored.add(entry);
  }
  return { ok: true, ignored };
}

function collectRelativeFiles(repoRoot: string, dir: string, out: string[]): void {
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectRelativeFiles(repoRoot, full, out);
    else if (entry.isFile()) out.push(path.relative(repoRoot, full).split(path.sep).join("/"));
  }
}

function collectIgnoreFiles(repoRoot: string, dir: string, out: Array<{ filePath: string; dirRel: string }>): void {
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectIgnoreFiles(repoRoot, full, out);
    else if (entry.isFile() && entry.name === ".gitignore") {
      out.push({ filePath: full, dirRel: path.relative(repoRoot, dir).split(path.sep).join("/") });
    }
  }
}

type GitIgnoreCoverage = {
  covered: boolean;
  error: string | null;
  uncovered: string | null;
};

function gitignoreCoverage(repoRoot: string): GitIgnoreCoverage {
  const probes = new Set<string>([".mstar/"]);
  const mstarDir = path.join(repoRoot, ".mstar");
  if (existsSync(mstarDir)) {
    const files: string[] = [];
    collectRelativeFiles(repoRoot, mstarDir, files);
    for (const rel of files) probes.add(rel);
  }
  const ignoreFiles: Array<{ filePath: string; dirRel: string }> = [];
  const rootIgnore = path.join(repoRoot, ".gitignore");
  if (existsSync(rootIgnore)) ignoreFiles.push({ filePath: rootIgnore, dirRel: "" });
  if (existsSync(mstarDir)) collectIgnoreFiles(repoRoot, mstarDir, ignoreFiles);
  for (const { filePath, dirRel } of ignoreFiles) {
    let content: string;
    try {
      content = readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith("!") || line.startsWith("!#")) continue;
      let pattern = line.slice(1).trim();
      if (pattern === "") continue;
      pattern = pattern.replace(/^\/+/, "");
      if (dirRel === "") {
        const normalized = pattern.replace(/^\*\*\//, "");
        if (!(normalized === ".mstar" || normalized.startsWith(".mstar/") || normalized.startsWith(".mstar*"))) continue;
        pattern = normalized;
      }
      let probeRel = dirRel === "" ? pattern : `${dirRel}/${pattern}`;
      if (probeRel.includes("*") || probeRel.includes("?") || probeRel.includes("[")) {
        probeRel = probeRel
          .replace(/\[[^\]]*\]/g, "x")
          .replace(/\*\*/g, "probe")
          .replace(/\*/g, "probe")
          .replace(/\?/g, "x");
      }
      if (probeRel === ".mstar") probeRel = ".mstar/";
      probes.add(probeRel);
    }
  }
  const batch = gitCheckIgnoredBatch(repoRoot, [...probes]);
  if (!batch.ok) return { covered: false, error: batch.detail, uncovered: null };
  for (const probe of probes) {
    if (!batch.ignored.has(probe)) return { covered: false, error: null, uncovered: probe };
  }
  return { covered: true, error: null, uncovered: null };
}

function emptyHooksCheck(repoRoot: string): GitHooksCheck {
  return {
    repoRoot,
    installed: false,
    hooksPath: null,
    hooksPathSource: null,
    hooksPathTarget: null,
    hooksDir: path.join(repoRoot, ".mstar", "hooks"),
    preCommit: { present: false, executable: false },
    prePush: { present: false, executable: false },
    previousHooksPath: null,
    chainedPreviousPath: null,
  };
}

function check(id: string, label: string, status: SetupCheckStatus, detail: string, nextStep: string | null): SetupCheck {
  return { id, label, status, detail, nextStep };
}

function repoArtifactChecks(repoRoot: string): SetupCheck[] {
  const checks: SetupCheck[] = [];
  const { harnessDir } = resolveScaffoldDirs(repoRoot);
  const relDisplay = (dir: string): string => path.relative(repoRoot, dir).split(path.sep).join("/") || ".";
  const decisionsFact = trackedDirCandidates(harnessDir, "decisionsDir", repoRoot);
  const decisionsExists = decisionsFact.candidates.some((candidate) => {
    try {
      return existsSync(candidate) && statSync(candidate).isDirectory();
    } catch {
      return false;
    }
  });
  const decisionsRequired = decisionsFact.declared !== null || decisionsExists;
  const corpora = [
    { key: "knowledge", dir: resolveKnowledgeDir(harnessDir, { create: false, repoRoot }) },
    { key: "specs", dir: resolveSpecsDir(harnessDir, { create: false, repoRoot }) },
    { key: "adr", dir: resolveAdrDir(harnessDir, { create: false, repoRoot }) },
    ...(decisionsRequired ? [{ key: "decisions", dir: resolveDecisionsDir(harnessDir, { create: false, repoRoot }) }] : []),
  ];
  const missingCorpora = corpora
    .filter(({ dir }) => {
      try {
        return !existsSync(dir) || !statSync(dir).isDirectory();
      } catch {
        return true;
      }
    })
    .map(({ key, dir }) => `${key} (${relDisplay(dir)})`);
  const missingCorporaRecovery = missingCorpora.some((entry) => entry.startsWith("decisions "))
    ? "Run `mstar harness init --decisions` to create `{DECISIONS_DIR}` and the required tracked corpora (knowledge, specs, adr)."
    : "Run `mstar harness init` to create the required tracked corpora (knowledge, specs, adr).";
  checks.push(missingCorpora.length === 0
    ? check("tracked-corpora", "Tracked corpora", "pass", `Tracked corpora present: ${corpora.map(({ key, dir }) => `${key}=${relDisplay(dir)}`).join(", ")}.`, null)
    : check("tracked-corpora", "Tracked corpora", "missing", `Missing tracked corpora: ${missingCorpora.join(", ")}.`, missingCorporaRecovery));

  const skills = collectLocalRepoSkillEntries(repoRoot);
  if (skills.symlinkRefused) {
    checks.push(check("agents-skills", "Project-local .agents/skills/", "fail", `Refusing symlinked skill path: ${skills.refusedPath ?? ".agents/skills"}.`, "Replace the symlinked `.agents` or `.agents/skills` entry with a regular directory, then run `mstar harness init`."));
  } else if (skills.entries.length === 0) {
    checks.push(check("agents-skills", "Project-local .agents/skills/", "missing", "No project-local skills found under .agents/skills/.", "Run `mstar harness init` to seed `.agents/skills/corpus-discovery/SKILL.md`."));
  } else {
    checks.push(check("agents-skills", "Project-local .agents/skills/", "pass", `Project-local skills: ${skills.entries.map((entry) => entry.slug).join(", ")}.`, null));
  }

  const agentsPath = path.join(repoRoot, "AGENTS.md");
  let agentsSync: SyncAgentsIndexResult | null = null;
  let agentsSyncError: string | null = null;
  try {
    agentsSync = syncAgentsRepoSkillsIndex(repoRoot);
  } catch (error) {
    agentsSyncError = error instanceof Error ? error.message : String(error);
  }
  if (agentsSync === null) {
    checks.push(check("agents-index", "Root AGENTS.md repo-skills index", "fail", `Root AGENTS.md repo-skills index could not be read: ${agentsSyncError ?? "unknown error"}.`, "Fix the unreadable root `AGENTS.md` or `.agents/skills` path, then run `mstar harness sync-agents --apply`."));
  } else if (agentsSync.reason === "symlink-refused") {
    checks.push(check("agents-index", "Root AGENTS.md repo-skills index", "fail", `Refusing symlinked path: ${agentsSync.targetPath}.`, "Replace the symlinked root `AGENTS.md` or `.agents/skills` with a regular file or directory, then run `mstar harness sync-agents --apply`."));
  } else if (agentsSync.reason === "markers-invalid") {
    checks.push(check("agents-index", "Root AGENTS.md repo-skills index", "fail", "Root AGENTS.md has invalid mstar:repo-skills markers.", "Fix the `<!-- mstar:repo-skills:start -->` / `<!-- mstar:repo-skills:end -->` marker pair in root AGENTS.md, then run `mstar harness sync-agents --apply`."));
  } else if (!existsSync(agentsPath)) {
    checks.push(check("agents-index", "Root AGENTS.md repo-skills index", "missing", "Root AGENTS.md not found.", "Run `mstar harness sync-agents --apply` to create root AGENTS.md with the repo-skills index."));
  } else if (agentsSync.changed) {
    checks.push(check("agents-index", "Root AGENTS.md repo-skills index", "fail", `Root AGENTS.md repo-skills index is out of sync (mode ${agentsSync.mode}).`, "Run `mstar harness sync-agents --apply` to refresh the root AGENTS.md repo-skills index."));
  } else {
    checks.push(check("agents-index", "Root AGENTS.md repo-skills index", "pass", "Root AGENTS.md repo-skills index is in sync.", null));
  }

  const verifySkills = skills.entries
    .map((entry) => entry.slug)
    .filter((slug) => /^verify-[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(slug));
  checks.push(verifySkills.length > 0
    ? check("verify-skill", "Project-local verify-<app> cockpit", "pass", `Verification skills: ${verifySkills.join(", ")}.`, null)
    : check("verify-skill", "Project-local verify-<app> cockpit", "missing", "No .agents/skills/verify-<app>/ harness found.", `Run \`mstar verify bootstrap --project-dir ${repoRoot}\` to scaffold the verification cockpit.`));

  try {
    const location = resolveCollaborationLocationNoProbe({ harnessDir, checkoutRoot: repoRoot });
    if (existsSync(location.dbPath)) {
      checks.push(check("collaboration-db", "Collaboration store (collaboration.db)", "pass", `collaboration.db present (${location.mode} mode): ${location.dbPath}`, null));
    } else {
      checks.push(check("collaboration-db", "Collaboration store (collaboration.db)", "missing", `No collaboration.db at ${location.dbPath} (${location.mode} mode).`, "Run `mstar store upgrade --operator <name>` to create the collaboration authority for this scope."));
    }
  } catch (error) {
    checks.push(check("collaboration-db", "Collaboration store (collaboration.db)", "missing", `collaboration.db could not be resolved: ${error instanceof Error ? error.message : String(error)}`, "Configure an `origin` remote or `[collaboration] repo_id` in `.mstarc`, then run `mstar store upgrade --operator <name>`."));
  }
  return checks;
}

function buildChecks(input: {
  repoRoot: string | null;
  level: SetupLevel;
  mcp: { enabled: boolean; profile: McpProfile | null };
  hosts: HostDetection[];
  hooks: GitHooksCheck;
  hooksError: string | null;
}): SetupCheck[] {
  const { repoRoot, level, mcp, hosts, hooks, hooksError } = input;
  const checks: SetupCheck[] = [];
  checks.push(repoRoot === null
    ? check("git-root", "Git repository root", "missing", "Not inside a git repository.", "Run `git init` in the project directory, then re-run `mstar setup`.")
    : check("git-root", "Git repository root", "pass", `Git repository root: ${repoRoot}`, null));

  if (repoRoot === null) {
    checks.push(check("mstar-dir", ".mstar/ harness directory", "missing", "No git repository root detected.", "Initialize git first, then run `mstar harness init` to create `.mstar/`."));
    checks.push(check("mstarc", ".mstarc layout declaration", "missing", "No git repository root detected.", "Initialize git first, then create `.mstarc` for the harness layout."));
    checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "missing", "No git repository root detected.", "Initialize git first, then create `.gitignore` with `.mstar/`."));
  } else {
    const mstarDir = path.join(repoRoot, ".mstar");
    if (!existsSync(mstarDir)) {
      checks.push(check("mstar-dir", ".mstar/ harness directory", "missing", ".mstar/ not found.", "Run `mstar harness init` to create `.mstar/` and the harness directories."));
    } else if (!statSync(mstarDir).isDirectory()) {
      checks.push(check("mstar-dir", ".mstar/ harness directory", "fail", ".mstar exists but is not a directory.", "Replace the `.mstar` file with a directory, then re-run `mstar setup`."));
    } else {
      checks.push(check("mstar-dir", ".mstar/ harness directory", "pass", ".mstar/ present.", null));
    }

    const mstarcPath = path.join(repoRoot, ".mstarc");
    if (!existsSync(mstarcPath)) {
      checks.push(check("mstarc", ".mstarc layout declaration", "missing", ".mstarc not found.", "Run `mstar harness init` to create `.mstarc` declaring the harness layout."));
    } else if (!statSync(mstarcPath).isFile()) {
      checks.push(check("mstarc", ".mstarc layout declaration", "fail", ".mstarc exists but is not a regular file.", "Replace `.mstarc` with a regular file declaring the harness layout."));
    } else {
      checks.push(check("mstarc", ".mstarc layout declaration", "pass", ".mstarc present.", null));
    }

    const gitignorePath = path.join(repoRoot, ".gitignore");
    const gitignoreCoverageResult = gitignoreCoverage(repoRoot);
    if (gitignoreCoverageResult.covered) {
      checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "pass", "Git effective ignore rules cover .mstar/.", null));
    } else if (gitignoreCoverageResult.error !== null) {
      checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "fail", gitignoreCoverageResult.error, "Ensure `git check-ignore` works in this repository (or reduce .mstar/ probe output), then re-run `mstar setup --check`."));
    } else if (!existsSync(gitignorePath)) {
      checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "missing", ".gitignore not found and .mstar/ is not ignored.", "Create `.gitignore` and add `.mstar/`."));
    } else {
      const detail = gitignoreCoverageResult.uncovered === null
        ? "Git effective ignore rules do not cover .mstar/."
        : `Git effective ignore rules do not cover .mstar/ (uncovered probe: ${gitignoreCoverageResult.uncovered}).`;
      checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "fail", detail, "Add `.mstar/` to `.gitignore` (for example: `printf '.mstar/\\n' >> .gitignore`)."));
    }
    checks.push(...repoArtifactChecks(repoRoot));
  }

  if (repoRoot === null) {
    checks.push(check("git-hooks", "Git hooks (.mstar/hooks)", "missing", "No git repository root detected.", "Initialize git first, then run `mstar setup --hooks`."));
  } else if (hooksError !== null) {
    checks.push(check("git-hooks", "Git hooks (.mstar/hooks)", "fail", hooksError, "Remove the symlinked path under .mstar/hooks (or restore a regular .mstar/hooks directory), then re-run `mstar setup`."));
  } else if (hooks.installed) {
    checks.push(check("git-hooks", "Git hooks (.mstar/hooks)", "pass", `pre-commit and pre-push installed at .mstar/hooks (core.hooksPath=${hooks.hooksPath}, source=${hooks.hooksPathSource ?? "none"}).`, null));
  } else if (hooks.hooksPathTarget === ".mstar/hooks") {
    const missingScripts = [
      hooks.preCommit.present && hooks.preCommit.executable ? null : "pre-commit",
      hooks.prePush.present && hooks.prePush.executable ? null : "pre-push",
    ].filter((name): name is string => name !== null);
    checks.push(check("git-hooks", "Git hooks (.mstar/hooks)", "fail", `core.hooksPath points to .mstar/hooks but these scripts are missing or not executable: ${missingScripts.join(", ")}.`, "Run `mstar setup --hooks` to regenerate executable hooks."));
  } else {
    checks.push(check("git-hooks", "Git hooks (.mstar/hooks)", "missing", `Git hooks are not installed (core.hooksPath=${hooks.hooksPath ?? "unset"}).`, "Run `mstar setup --hooks` to install pre-commit and pre-push hooks."));
  }

  checks.push(mcp.enabled
    ? check("mcp", "MCP tool exposure", "pass", `MCP opt-in enabled (profile ${mcp.profile ?? "runtime"}).`, null)
    : check("mcp", "MCP tool exposure", "pass", "MCP disabled (default 0 MCP tools); opt in with `mstar init --with-mcp` or `mstar setup --with-mcp`.", null));

  if (level === "full") {
    const detected = hosts.filter((entry) => entry.detected).map((entry) => entry.host);
    const supported = SUPPORTED_TARGETS.join(", ");
    checks.push(detected.length > 0
      ? check("host", "Supported host detected", "pass", `Detected hosts: ${detected.join(", ")}.`, null)
      : check("host", "Supported host detected", "missing", `No supported host (${supported}) detected.`, `Install one supported host (${supported}) or run \`mstar init --target <host>\`.`));
  }

  return checks;
}

export function runSetup(options: SetupOptions = {}): SetupReport {
  const level: SetupLevel = options.level ?? "full";
  const mcpEnabled = options.withMcp === true;
  if (options.mcpProfile !== undefined && !mcpEnabled) {
    throw new Error("--mcp-profile requires --with-mcp");
  }
  const mcp = { enabled: mcpEnabled, profile: mcpEnabled ? options.mcpProfile ?? "runtime" : null };
  const ci = options.ci === true;
  const check = options.check === true;
  const checkMode = ci || check;
  const dryRun = options.dryRun === true;
  const readOnly = checkMode || dryRun;
  const cwd = resolveSetupCwd(options.cwd);
  const repoRoot = resolveGitRoot(cwd);
  const hosts = detectHosts(repoRoot, os.homedir());

  const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);
  let hooksAction: SetupHooksAction = "none";
  let hooksError: string | null = null;
  if (repoRoot !== null) {
    if (!checkMode && options.uninstallHooks === true) {
      if (!dryRun) {
        hooksAction = uninstallGitHooks(repoRoot, { dryRun: false }).action;
      } else {
        try {
          hooksAction = uninstallGitHooks(repoRoot, { dryRun: true }).action;
        } catch (error) {
          hooksError = errorText(error);
        }
      }
    } else if (!checkMode && options.hooks !== false) {
      if (!dryRun) {
        hooksAction = installGitHooks(repoRoot, { dryRun: false }).action;
      } else {
        try {
          hooksAction = installGitHooks(repoRoot, { dryRun: true }).action;
        } catch (error) {
          hooksError = errorText(error);
        }
      }
    }
  }
  let hooks: GitHooksCheck;
  if (repoRoot === null) {
    hooks = emptyHooksCheck(cwd);
  } else if (hooksError !== null) {
    hooks = emptyHooksCheck(repoRoot);
  } else if (readOnly || options.hooks === false) {
    try {
      hooks = checkGitHooks(repoRoot);
    } catch (error) {
      hooksError = errorText(error);
      hooks = emptyHooksCheck(repoRoot);
    }
  } else {
    hooks = checkGitHooks(repoRoot);
  }
  const checks = buildChecks({ repoRoot, level, mcp, hosts, hooks, hooksError });
  const ready = checks.every((entry) => entry.status === "pass");
  const exposed = exposedSkillNames(SKILL_CATALOG, level);
  return {
    command: "setup",
    level,
    mcp,
    ci,
    check,
    dryRun,
    readOnly,
    ready,
    repoRoot,
    hosts: { detected: hosts.filter((entry) => entry.detected).map((entry) => entry.host), checks: hosts },
    hooks: { action: hooksAction, ...hooks, ...(hooksError === null ? {} : { error: hooksError }) },
    skills: { level, exposed },
    checks,
  };
}
