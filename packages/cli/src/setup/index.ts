import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { HOST_PRESENCE_BINARIES } from "../adapters/host-presence";
import { checkGitHooks, installGitHooks, resolveGitRoot, uninstallGitHooks, type GitHooksCheck } from "../git-hooks";
import { SUPPORTED_TARGETS, type Target } from "../types";

export type SetupLevel = "core" | "full";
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
  hooks: GitHooksCheck & { action: SetupHooksAction };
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

function gitCheckIgnoreStatus(repoRoot: string, target: string): number | null {
  const result = spawnSync("git", ["-C", repoRoot, "check-ignore", "-q", target], { encoding: "utf8" });
  return result.status;
}

function gitignoreCoversMstar(repoRoot: string): boolean {
  if (gitCheckIgnoreStatus(repoRoot, ".mstar/") !== 0) return false;
  let content: string;
  try {
    content = readFileSync(path.join(repoRoot, ".gitignore"), "utf8");
  } catch {
    return false;
  }
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("!")) continue;
    let pattern = line.slice(1).trim();
    if (pattern === "") continue;
    pattern = pattern.replace(/^\/+/, "");
    if (!(pattern === ".mstar" || pattern.startsWith(".mstar/") || pattern === "**/.mstar" || pattern.startsWith("**/.mstar/"))) {
      continue;
    }
    if (pattern.includes("*")) continue;
    const probe = pattern.endsWith("/") ? pattern : `${pattern}/`;
    if (gitCheckIgnoreStatus(repoRoot, probe) === 1) return false;
  }
  return true;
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
}): SetupCheck[] {
  const { repoRoot, level, hosts, hooks } = input;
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
    if (!existsSync(gitignorePath)) {
      checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "missing", ".gitignore not found.", "Create `.gitignore` and add `.mstar/`."));
    } else if (gitignoreCoversMstar(repoRoot)) {
      checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "pass", ".gitignore effectively ignores .mstar/.", null));
    } else {
      checks.push(check("gitignore-mstar", ".gitignore covers .mstar/", "fail", ".gitignore does not effectively ignore .mstar/.", "Add `.mstar/` to `.gitignore` (for example: `printf '.mstar/\\n' >> .gitignore`)."));
    }
  }

  if (repoRoot === null) {
    checks.push(check("git-hooks", "Git hooks (.mstar/hooks)", "missing", "No git repository root detected.", "Initialize git first, then run `mstar setup --hooks`."));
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

  let hooksAction: SetupHooksAction = "none";
  if (!checkMode && repoRoot !== null) {
    if (options.uninstallHooks === true) {
      hooksAction = uninstallGitHooks(repoRoot, { dryRun }).action;
    } else if (options.hooks !== false) {
      hooksAction = installGitHooks(repoRoot, { dryRun }).action;
    }
  }
  const hooks = repoRoot === null ? emptyHooksCheck(cwd) : checkGitHooks(repoRoot);
  const checks = buildChecks({ repoRoot, level, hosts, hooks });
  const ready = checks.every((entry) => entry.status === "pass");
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
    hooks: { action: hooksAction, ...hooks },
    checks,
  };
}
