import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HOST_PRESENCE_BINARIES } from "../adapters/host-presence";
import { checkGitHooks, installGitHooks, resolveGitRoot, uninstallGitHooks, type GitHooksCheck } from "../git-hooks";
import { SUPPORTED_TARGETS, type Target } from "../types";
import { COMPANION_SKILLS, CORE_ENTRY_SKILLS, exposedSkillNames, type SkillLevel } from "./skill-tiers";

export type SetupLevel = SkillLevel;
export type SetupCheckStatus = "pass" | "fail" | "missing";
export type SetupHooksAction = "installed" | "would-install" | "uninstalled" | "would-uninstall" | "unchanged" | "none";

export type SetupOptions = {
  level?: SetupLevel;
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

function readSkillNamesFromDir(dir: string): string[] | null {
  try {
    if (!statSync(dir).isDirectory()) return null;
    const names = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    return names.length > 0 ? names : null;
  } catch {
    return null;
  }
}

function ancestorSkillsCandidates(startDir: string): string[] {
  const candidates: string[] = [];
  let dir = path.resolve(startDir);
  for (;;) {
    candidates.push(path.join(dir, "skills"));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return candidates;
}

/** Discover the skill corpus for the report; fall back to the SSOT lists when no checkout corpus is adjacent. */
function discoverAllSkillNames(repoRoot: string | null, cwd: string): string[] {
  const candidates = [
    ...(repoRoot === null ? [] : [path.join(repoRoot, "skills")]),
    path.join(cwd, "skills"),
    ...ancestorSkillsCandidates(path.dirname(process.argv[1] ?? cwd)),
    ...ancestorSkillsCandidates(path.dirname(fileURLToPath(import.meta.url))),
  ];
  for (const candidate of candidates) {
    const names = readSkillNamesFromDir(candidate);
    if (names !== null) return names;
  }
  return [...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS];
}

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

function buildChecks(input: {
  repoRoot: string | null;
  level: SetupLevel;
  hosts: HostDetection[];
  hooks: GitHooksCheck;
  hooksError: string | null;
}): SetupCheck[] {
  const { repoRoot, level, hosts, hooks, hooksError } = input;
  const checks: SetupCheck[] = [];
  checks.push(repoRoot === null
    ? check("git-root", "Git repository root", "missing", "Not inside a git repository.", "Run `git init` in the project directory, then re-run `mstar setup`.")
    : check("git-root", "Git repository root", "pass", `Git repository root: ${repoRoot}`, null));

  if (repoRoot === null) {
    checks.push(check("mstar-dir", ".mstar/ harness directory", "missing", "No git repository root detected.", "Initialize git first, then create `.mstar/` with `mkdir -p .mstar`."));
    checks.push(check("mstarc", ".mstarc layout declaration", "missing", "No git repository root detected.", "Initialize git first, then create `.mstarc` for the harness layout."));
    checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "missing", "No git repository root detected.", "Initialize git first, then create `.gitignore` with `.mstar/`."));
  } else {
    const mstarDir = path.join(repoRoot, ".mstar");
    if (!existsSync(mstarDir)) {
      checks.push(check("mstar-dir", ".mstar/ harness directory", "missing", ".mstar/ not found.", "Create `.mstar/` with `mkdir -p .mstar` or run `mstar setup --hooks` to install hooks."));
    } else if (!statSync(mstarDir).isDirectory()) {
      checks.push(check("mstar-dir", ".mstar/ harness directory", "fail", ".mstar exists but is not a directory.", "Replace the `.mstar` file with a directory, then re-run `mstar setup`."));
    } else {
      checks.push(check("mstar-dir", ".mstar/ harness directory", "pass", ".mstar/ present.", null));
    }

    const mstarcPath = path.join(repoRoot, ".mstarc");
    if (!existsSync(mstarcPath)) {
      checks.push(check("mstarc", ".mstarc layout declaration", "missing", ".mstarc not found.", "Create `.mstarc` declaring the harness layout (or run `mstar init --target <host> --scope project`)."));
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
  const level: SetupLevel = options.level ?? "core";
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
  const checks = buildChecks({ repoRoot, level, hosts, hooks, hooksError });
  const ready = checks.every((entry) => entry.status === "pass");
  const exposed = exposedSkillNames(discoverAllSkillNames(repoRoot, cwd), level);
  return {
    command: "setup",
    level,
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
