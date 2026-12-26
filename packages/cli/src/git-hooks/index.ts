import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { renderPreCommitScript, renderPrePushScript } from "./scripts";

export const MSTAR_HOOKS_REL = ".mstar/hooks";
export const HOOK_NAMES = ["pre-commit", "pre-push"] as const;
const STATE_FILE = ".mstar-hooks-state.json";

export type GitHooksState = {
  version: 1;
  previousHooksPath: string | null;
  previousHooksPathWasLocal: boolean;
  chainedHooksPath: string | null;
};

export type HookScriptStatus = {
  present: boolean;
  executable: boolean;
};

export type GitHooksInstallResult = {
  action: "installed" | "would-install";
  repoRoot: string;
  hooksPath: string;
  hooksDir: string;
  previousHooksPath: string | null;
  chainedHooksPath: string | null;
  scripts: string[];
};

export type GitHooksUninstallResult = {
  action: "uninstalled" | "would-uninstall" | "unchanged";
  repoRoot: string;
  restoredHooksPath: string | null;
  removedScripts: string[];
};

export type HooksPathSource = "local" | "global" | null;

export type GitHooksCheck = {
  repoRoot: string;
  installed: boolean;
  hooksPath: string | null;
  hooksPathSource: HooksPathSource;
  hooksPathTarget: string | null;
  hooksDir: string;
  preCommit: HookScriptStatus;
  prePush: HookScriptStatus;
  previousHooksPath: string | null;
  chainedPreviousPath: string | null;
};

export type GitHooksOptions = {
  dryRun?: boolean;
  env?: NodeJS.ProcessEnv;
};

export type GitHooksCheckOptions = {
  env?: NodeJS.ProcessEnv;
};

function runGit(repoRoot: string, args: string[], env?: NodeJS.ProcessEnv): { status: number; stdout: string; stderr: string } {
  const result = spawnSync("git", ["-C", repoRoot, ...args], {
    encoding: "utf8",
    ...(env === undefined ? {} : { env }),
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

export function resolveGitRoot(cwd: string, env?: NodeJS.ProcessEnv): string | null {
  const result = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    ...(env === undefined ? {} : { env }),
  });
  if (result.status !== 0) return null;
  const root = (result.stdout ?? "").trim();
  return root === "" ? null : path.resolve(root);
}

function readConfigHooksPath(repoRoot: string, localOnly: boolean, env?: NodeJS.ProcessEnv): string | null {
  const args = localOnly ? ["config", "--local", "--get", "core.hooksPath"] : ["config", "--get", "core.hooksPath"];
  const result = runGit(repoRoot, args, env);
  if (result.status !== 0) return null;
  const value = result.stdout.trim();
  return value === "" ? null : value;
}

function readGlobalHooksPath(repoRoot: string, env?: NodeJS.ProcessEnv): string | null {
  const result = runGit(repoRoot, ["config", "--global", "--get", "core.hooksPath"], env);
  if (result.status !== 0) return null;
  const value = result.stdout.trim();
  return value === "" ? null : value;
}

function setLocalHooksPath(repoRoot: string, value: string, env: NodeJS.ProcessEnv | undefined, step: string): void {
  const result = runGit(repoRoot, ["config", "--local", "core.hooksPath", value], env);
  if (result.status !== 0) {
    const detail = result.stderr.trim() || `exit ${result.status}`;
    throw new Error(`${step}: git config --local core.hooksPath failed (${detail}). Recovery: make the repository .git/config writable and run 'git config --local core.hooksPath ${value}' manually.`);
  }
}

function unsetLocalHooksPath(repoRoot: string, env: NodeJS.ProcessEnv | undefined, step: string): void {
  const result = runGit(repoRoot, ["config", "--local", "--unset", "core.hooksPath"], env);
  if (result.status !== 0) {
    const detail = result.stderr.trim() || `exit ${result.status}`;
    throw new Error(`${step}: git config --local --unset core.hooksPath failed (${detail}). Recovery: make the repository .git/config writable and run 'git config --local --unset core.hooksPath' manually.`);
  }
}

function globalMstarHooksRefusal(globalHooksPath: string): Error {
  return new Error(
    `Refusing to uninstall mstar Git hooks: global Git config sets core.hooksPath=${globalHooksPath}, which points at ${MSTAR_HOOKS_REL} for every repository and mstar setup does not modify global Git config. ` +
      "Recovery: run 'git config --global --unset core.hooksPath' (or point it at your own hooks directory), then re-run 'mstar setup --uninstall-hooks'.",
  );
}

function normalizeHooksPath(value: string): string {
  let normalized = value.trim();
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  while (normalized.length > 1 && normalized.endsWith("/")) normalized = normalized.slice(0, -1);
  return normalized;
}

function isMstarHooksPath(repoRoot: string, value: string | null): boolean {
  if (value === null) return false;
  if (normalizeHooksPath(value) === MSTAR_HOOKS_REL) return true;
  return path.resolve(repoRoot, value) === path.resolve(repoRoot, MSTAR_HOOKS_REL);
}

function expandHome(value: string): string {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

function isExecutableFile(filePath: string): boolean {
  try {
    if (!statSync(filePath).isFile()) return false;
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function scriptStatus(filePath: string): HookScriptStatus {
  const present = existsSync(filePath);
  return { present, executable: present && isExecutableFile(filePath) };
}

function detectDefaultHooksDir(repoRoot: string, env?: NodeJS.ProcessEnv): string | null {
  const result = runGit(repoRoot, ["rev-parse", "--git-path", "hooks"], env);
  if (result.status !== 0) return null;
  const rel = result.stdout.trim();
  if (rel === "") return null;
  const abs = path.resolve(repoRoot, rel);
  for (const hook of HOOK_NAMES) {
    if (isExecutableFile(path.join(abs, hook))) return rel;
  }
  return null;
}

function readState(hooksDir: string): GitHooksState | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join(hooksDir, STATE_FILE), "utf8")) as Partial<GitHooksState> | null;
    if (parsed === null || typeof parsed !== "object") return null;
    return {
      version: 1,
      previousHooksPath: typeof parsed.previousHooksPath === "string" ? parsed.previousHooksPath : null,
      previousHooksPathWasLocal: parsed.previousHooksPathWasLocal === true,
      chainedHooksPath: typeof parsed.chainedHooksPath === "string" ? parsed.chainedHooksPath : null,
    };
  } catch {
    return null;
  }
}

function writeHookScript(filePath: string, content: string): void {
  writeFileSync(filePath, content, { encoding: "utf8", mode: 0o755 });
  chmodSync(filePath, 0o755);
}

export function installGitHooks(repoRoot: string, options: GitHooksOptions = {}): GitHooksInstallResult {
  const env = options.env;
  const hooksDir = path.join(repoRoot, MSTAR_HOOKS_REL);
  const localHooksPath = readConfigHooksPath(repoRoot, true, env);
  const effectiveHooksPath = localHooksPath ?? readConfigHooksPath(repoRoot, false, env);
  let state = readState(hooksDir);
  if (!(isMstarHooksPath(repoRoot, effectiveHooksPath) && state !== null)) {
    let previousHooksPath = effectiveHooksPath;
    if (previousHooksPath !== null && isMstarHooksPath(repoRoot, previousHooksPath)) previousHooksPath = null;
    let chainedHooksPath: string | null = null;
    if (previousHooksPath !== null) {
      chainedHooksPath = expandHome(previousHooksPath);
    } else if (effectiveHooksPath === null) {
      chainedHooksPath = detectDefaultHooksDir(repoRoot, env);
    }
    state = {
      version: 1,
      previousHooksPath,
      previousHooksPathWasLocal: previousHooksPath !== null && localHooksPath !== null,
      chainedHooksPath,
    };
  }
  const dryRun = options.dryRun === true;
  if (!dryRun) {
    setLocalHooksPath(repoRoot, MSTAR_HOOKS_REL, env, "Could not install mstar Git hooks");
    mkdirSync(hooksDir, { recursive: true });
    writeHookScript(path.join(hooksDir, "pre-commit"), renderPreCommitScript({ chainedHooksPath: state.chainedHooksPath }));
    writeHookScript(path.join(hooksDir, "pre-push"), renderPrePushScript({ chainedHooksPath: state.chainedHooksPath }));
    writeFileSync(path.join(hooksDir, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }
  return {
    action: dryRun ? "would-install" : "installed",
    repoRoot,
    hooksPath: MSTAR_HOOKS_REL,
    hooksDir,
    previousHooksPath: state.previousHooksPath,
    chainedHooksPath: state.chainedHooksPath,
    scripts: [...HOOK_NAMES],
  };
}

export function uninstallGitHooks(repoRoot: string, options: GitHooksOptions = {}): GitHooksUninstallResult {
  const env = options.env;
  const hooksDir = path.join(repoRoot, MSTAR_HOOKS_REL);
  const localHooksPath = readConfigHooksPath(repoRoot, true, env);
  const globalHooksPath = readGlobalHooksPath(repoRoot, env);
  const state = readState(hooksDir);
  const scriptsPresent = HOOK_NAMES.filter((name) => existsSync(path.join(hooksDir, name)));
  const statePresent = existsSync(path.join(hooksDir, STATE_FILE));
  const mstarConfigured = isMstarHooksPath(repoRoot, localHooksPath);
  if (!mstarConfigured && scriptsPresent.length === 0 && !statePresent) {
    return { action: "unchanged", repoRoot, restoredHooksPath: state?.previousHooksPath ?? null, removedScripts: [] };
  }
  if (globalHooksPath !== null && isMstarHooksPath(repoRoot, globalHooksPath)) {
    throw globalMstarHooksRefusal(globalHooksPath);
  }
  if (options.dryRun === true) {
    return { action: "would-uninstall", repoRoot, restoredHooksPath: state?.previousHooksPath ?? null, removedScripts: [...scriptsPresent] };
  }
  if (mstarConfigured) {
    if (state !== null && state.previousHooksPath !== null && state.previousHooksPathWasLocal) {
      setLocalHooksPath(repoRoot, state.previousHooksPath, env, "Could not restore repo-local core.hooksPath");
    } else {
      unsetLocalHooksPath(repoRoot, env, "Could not unset repo-local core.hooksPath");
    }
  }
  for (const name of [...HOOK_NAMES, STATE_FILE]) {
    rmSync(path.join(hooksDir, name), { force: true });
  }
  try {
    rmdirSync(hooksDir);
  } catch {}
  return {
    action: "uninstalled",
    repoRoot,
    restoredHooksPath: state?.previousHooksPath ?? null,
    removedScripts: [...scriptsPresent],
  };
}

export function checkGitHooks(repoRoot: string, options: GitHooksCheckOptions = {}): GitHooksCheck {
  const env = options.env;
  const hooksDir = path.join(repoRoot, MSTAR_HOOKS_REL);
  const localHooksPath = readConfigHooksPath(repoRoot, true, env);
  const effectiveHooksPath = localHooksPath ?? readConfigHooksPath(repoRoot, false, env);
  const state = readState(hooksDir);
  const preCommit = scriptStatus(path.join(hooksDir, "pre-commit"));
  const prePush = scriptStatus(path.join(hooksDir, "pre-push"));
  const hooksPathIsMstar = isMstarHooksPath(repoRoot, effectiveHooksPath);
  const hooksPathSource: HooksPathSource = localHooksPath !== null ? "local" : effectiveHooksPath !== null ? "global" : null;
  return {
    repoRoot,
    installed: hooksPathIsMstar && preCommit.present && preCommit.executable && prePush.present && prePush.executable,
    hooksPath: effectiveHooksPath,
    hooksPathSource,
    hooksPathTarget: hooksPathIsMstar ? MSTAR_HOOKS_REL : effectiveHooksPath,
    hooksDir,
    preCommit,
    prePush,
    previousHooksPath: state?.previousHooksPath ?? null,
    chainedPreviousPath: state?.chainedHooksPath ?? null,
  };
}
