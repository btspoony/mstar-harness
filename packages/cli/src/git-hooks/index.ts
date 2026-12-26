import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { renderForwarderScript, renderPreCommitScript, renderPrePushScript } from "./scripts";

export const MSTAR_HOOKS_REL = ".mstar/hooks";
export const HOOK_NAMES = ["pre-commit", "pre-push"] as const;
const STATE_FILE = ".mstar-hooks-state.json";

export type GitHooksState = {
  version: 1;
  previousHooksPath: string | null;
  previousHooksPathWasLocal: boolean;
  chainedHooksPath: string | null;
  forwardedHooks: string[];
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
  forwardedHooks: string[];
  worktrees: string[];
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

function lstatIfExists(filePath: string): Stats | null {
  try {
    return lstatSync(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

function symlinkRefusal(filePath: string, label: string): Error {
  return new Error(`Refusing to use symlinked ${label}: ${filePath}. Recovery: remove the symlink and re-run 'mstar setup --hooks'.`);
}

function assertNotSymlink(filePath: string, label: string): void {
  const stat = lstatIfExists(filePath);
  if (stat?.isSymbolicLink()) throw symlinkRefusal(filePath, label);
}

function assertSafeHooksLayout(repoRoot: string): string {
  const mstarDir = path.join(repoRoot, ".mstar");
  const hooksDir = path.join(mstarDir, "hooks");
  const mstarStat = lstatIfExists(mstarDir);
  if (mstarStat !== null) {
    if (mstarStat.isSymbolicLink()) throw symlinkRefusal(mstarDir, ".mstar directory");
    if (!mstarStat.isDirectory()) {
      throw new Error(`Cannot use mstar Git hooks: ${mstarDir} is not a directory. Recovery: move or remove that path, then re-run 'mstar setup --hooks'.`);
    }
  }
  const hooksStat = lstatIfExists(hooksDir);
  if (hooksStat !== null) {
    if (hooksStat.isSymbolicLink()) throw symlinkRefusal(hooksDir, ".mstar/hooks directory");
    if (!hooksStat.isDirectory()) {
      throw new Error(`Cannot use mstar Git hooks: ${hooksDir} is not a directory. Recovery: move or remove that path, then re-run 'mstar setup --hooks'.`);
    }
  }
  return hooksDir;
}

function assertSafeFileDestination(filePath: string, label: string): void {
  const stat = lstatIfExists(filePath);
  if (stat === null) return;
  if (stat.isSymbolicLink()) throw symlinkRefusal(filePath, label);
  if (!stat.isFile()) {
    throw new Error(`Refusing to replace non-regular ${label}: ${filePath}. Recovery: move or remove that path, then re-run 'mstar setup --hooks'.`);
  }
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
  const stat = lstatIfExists(filePath);
  if (stat === null || !stat.isFile()) return { present: false, executable: false };
  try {
    accessSync(filePath, constants.X_OK);
    return { present: true, executable: true };
  } catch {
    return { present: true, executable: false };
  }
}

function listDirectoryEntries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isPlainHookName(name: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(name) && name !== "." && name !== "..";
}

function listHookNames(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((name) => {
      if (!isPlainHookName(name)) return false;
      if (name.startsWith(".") || name.endsWith(".sample")) return false;
      return isExecutableFile(path.join(dir, name));
    })
    .sort();
}

function resolveChainedDir(repoRoot: string, chainedHooksPath: string): string {
  return path.isAbsolute(chainedHooksPath) ? chainedHooksPath : path.resolve(repoRoot, chainedHooksPath);
}

function listOtherHooks(repoRoot: string, chainedHooksPath: string | null): string[] {
  if (chainedHooksPath === null) return [];
  const dir = resolveChainedDir(repoRoot, chainedHooksPath);
  return listHookNames(dir).filter((name) => name !== "pre-commit" && name !== "pre-push");
}

function detectDefaultHooksDir(repoRoot: string, env?: NodeJS.ProcessEnv): string | null {
  const result = runGit(repoRoot, ["rev-parse", "--git-path", "hooks"], env);
  if (result.status !== 0) return null;
  const rel = result.stdout.trim();
  if (rel === "") return null;
  const abs = path.resolve(repoRoot, rel);
  return listHookNames(abs).length > 0 ? abs : null;
}

function listWorktreeRoots(repoRoot: string, env?: NodeJS.ProcessEnv): string[] {
  const result = runGit(repoRoot, ["worktree", "list", "--porcelain"], env);
  const seen = new Set<string>();
  const roots: string[] = [];
  const add = (root: string) => {
    const resolved = path.resolve(root);
    let key = resolved;
    try {
      key = realpathSync(resolved);
    } catch {}
    if (seen.has(key)) return;
    seen.add(key);
    roots.push(resolved);
  };
  if (existsSync(repoRoot)) add(repoRoot);
  if (result.status === 0) {
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!line.startsWith("worktree ")) continue;
      const root = line.slice("worktree ".length).trim();
      if (root !== "" && existsSync(root)) add(root);
    }
  }
  if (roots.length === 0) roots.push(path.resolve(repoRoot));
  return roots;
}

function readState(hooksDir: string): GitHooksState | null {
  const statePath = path.join(hooksDir, STATE_FILE);
  const stat = lstatIfExists(statePath);
  if (stat === null || !stat.isFile()) return null;
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown> | null;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const previousHooksPath = parsed.previousHooksPath;
    if (!(previousHooksPath === null || typeof previousHooksPath === "string")) return null;
    const forwardedRaw = parsed.forwardedHooks;
    if (!Array.isArray(forwardedRaw)) return null;
    const forwardedHooks = forwardedRaw.filter(
      (entry): entry is string => typeof entry === "string" && isPlainHookName(entry),
    );
    const chained = parsed.chainedHooksPath;
    if (chained !== undefined && chained !== null && typeof chained !== "string") return null;
    const wasLocal = parsed.previousHooksPathWasLocal;
    if (wasLocal !== undefined && typeof wasLocal !== "boolean") return null;
    return {
      version: 1,
      previousHooksPath,
      previousHooksPathWasLocal: wasLocal === true,
      chainedHooksPath: typeof chained === "string" ? chained : null,
      forwardedHooks,
    };
  } catch {
    return null;
  }
}

function recoveryWorktrees(repoRoot: string, worktrees: readonly string[]): string[] {
  const current = path.resolve(repoRoot);
  let currentKey = current;
  try {
    currentKey = realpathSync(current);
  } catch {}
  const isCurrent = (root: string): boolean => {
    const resolved = path.resolve(root);
    try {
      return realpathSync(resolved) === currentKey;
    } catch {
      return resolved === current;
    }
  };
  const currentRoot = worktrees.find(isCurrent);
  const others = worktrees.filter((root) => !isCurrent(root)).sort((left, right) => left.localeCompare(right));
  return currentRoot === undefined ? others : [currentRoot, ...others];
}

export const UNINSTALL_OWNERSHIP_POLICY = "owned-hooks-only-leave-unowned-entries" as const;
// see packages/cli/test/setup-and-git-hooks.test.ts (uninstall ownership policy)

function isGeneratedForwarderFile(filePath: string): boolean {
  const stat = lstatIfExists(filePath);
  if (stat === null || !stat.isFile()) return false;
  try {
    return readFileSync(filePath, "utf8").startsWith("#!/bin/sh\n# Generated by mstar setup; forwards to the previous ");
  } catch {
    return false;
  }
}

function ownedHookNames(hooksDir: string, state: GitHooksState | null): Set<string> {
  const owned = new Set<string>([STATE_FILE, ...HOOK_NAMES]);
  for (const name of state?.forwardedHooks ?? []) {
    if (isPlainHookName(name)) owned.add(name);
  }
  for (const name of listDirectoryEntries(hooksDir)) {
    if (!isPlainHookName(name) || owned.has(name)) continue;
    if (isGeneratedForwarderFile(path.join(hooksDir, name))) owned.add(name);
  }
  return owned;
}

export function installGitHooks(repoRoot: string, options: GitHooksOptions = {}): GitHooksInstallResult {
  const env = options.env;
  const rootHooksDir = assertSafeHooksLayout(repoRoot);
  assertNotSymlink(path.join(rootHooksDir, STATE_FILE), "hook state file");
  const localHooksPath = readConfigHooksPath(repoRoot, true, env);
  const effectiveHooksPath = localHooksPath ?? readConfigHooksPath(repoRoot, false, env);
  const worktrees = listWorktreeRoots(repoRoot, env);
  const currentState = readState(rootHooksDir);
  let state = currentState;
  let recovered = false;
  if (state === null && (localHooksPath === null || isMstarHooksPath(repoRoot, effectiveHooksPath))) {
    for (const worktreeRoot of recoveryWorktrees(repoRoot, worktrees)) {
      try {
        const candidate = readState(assertSafeHooksLayout(worktreeRoot));
        if (candidate !== null) {
          state = candidate;
          recovered = true;
          break;
        }
      } catch {
        continue;
      }
    }
  }
  if (state === null || (!recovered && !isMstarHooksPath(repoRoot, effectiveHooksPath))) {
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
      forwardedHooks: [],
    };
  }
  const dryRun = options.dryRun === true;
  if (!dryRun) {
    const backups: Array<{ filePath: string; existed: boolean; content?: Buffer; mode?: number }> = [];
    const createdDirs: string[] = [];
    const backup = (filePath: string) => {
      if (backups.some((entry) => entry.filePath === filePath)) return;
      const stat = lstatIfExists(filePath);
      if (stat === null) backups.push({ filePath, existed: false });
      else backups.push({ filePath, existed: true, content: readFileSync(filePath), mode: stat.mode & 0o777 });
    };
    const ensureDir = (dir: string) => {
      const stat = lstatIfExists(dir);
      if (stat === null) {
        mkdirSync(dir);
        createdDirs.push(dir);
        return;
      }
      if (stat.isSymbolicLink()) throw symlinkRefusal(dir, "hook directory");
      if (!stat.isDirectory()) throw new Error(`Cannot create hook directory ${dir}: path is not a directory.`);
    };
    const writeTracked = (filePath: string, content: string, mode: number, label: string) => {
      assertSafeFileDestination(filePath, label);
      backup(filePath);
      writeFileSync(filePath, content, { encoding: "utf8", mode });
      chmodSync(filePath, mode);
    };
    const removeTracked = (filePath: string, label: string) => {
      assertSafeFileDestination(filePath, label);
      if (lstatIfExists(filePath) === null) return;
      backup(filePath);
      rmSync(filePath, { force: true });
    };
    const rollback = () => {
      for (const entry of [...backups].reverse()) {
        try {
          if (entry.existed) {
            writeFileSync(entry.filePath, entry.content!);
            if (entry.mode !== undefined) chmodSync(entry.filePath, entry.mode);
          } else {
            rmSync(entry.filePath, { force: true });
          }
        } catch {}
      }
      for (const dir of [...createdDirs].reverse()) {
        try {
          rmdirSync(dir);
        } catch {}
      }
    };
    try {
      for (const worktreeRoot of worktrees) {
        const hooksDir = assertSafeHooksLayout(worktreeRoot);
        const oldState = readState(hooksDir);
        const forwardedHooks = listOtherHooks(worktreeRoot, state.chainedHooksPath);
        if (forwardedHooks.length > 0 && state.chainedHooksPath === null) {
          throw new Error("Cannot forward previous hooks without a chained hooks directory.");
        }
        const worktreeState: GitHooksState = { ...state, forwardedHooks };
        ensureDir(path.join(worktreeRoot, ".mstar"));
        ensureDir(hooksDir);
        for (const oldHook of oldState?.forwardedHooks ?? []) {
          if (!isPlainHookName(oldHook)) continue;
          if ((HOOK_NAMES as readonly string[]).includes(oldHook) || forwardedHooks.includes(oldHook)) continue;
          removeTracked(path.join(hooksDir, oldHook), "forwarded hook");
        }
        writeTracked(path.join(hooksDir, "pre-commit"), renderPreCommitScript({ chainedHooksPath: state.chainedHooksPath }), 0o755, "pre-commit hook");
        writeTracked(path.join(hooksDir, "pre-push"), renderPrePushScript({ chainedHooksPath: state.chainedHooksPath }), 0o755, "pre-push hook");
        for (const hookName of forwardedHooks) {
          writeTracked(path.join(hooksDir, hookName), renderForwarderScript(hookName, state.chainedHooksPath!), 0o755, `forwarded ${hookName} hook`);
        }
        writeTracked(path.join(hooksDir, STATE_FILE), `${JSON.stringify(worktreeState, null, 2)}\n`, 0o644, "hook state file");
      }
      setLocalHooksPath(repoRoot, MSTAR_HOOKS_REL, env, "Could not install mstar Git hooks");
    } catch (error) {
      try {
        if (localHooksPath !== null) {
          setLocalHooksPath(repoRoot, localHooksPath, env, "Could not restore repo-local core.hooksPath");
        } else {
          unsetLocalHooksPath(repoRoot, env, "Could not restore repo-local core.hooksPath");
        }
      } catch {}
      rollback();
      throw error;
    }
  }
  return {
    action: dryRun ? "would-install" : "installed",
    repoRoot,
    hooksPath: MSTAR_HOOKS_REL,
    hooksDir: rootHooksDir,
    previousHooksPath: state.previousHooksPath,
    chainedHooksPath: state.chainedHooksPath,
    forwardedHooks: listOtherHooks(repoRoot, state.chainedHooksPath),
    worktrees,
    scripts: [...HOOK_NAMES],
  };
}

export function uninstallGitHooks(repoRoot: string, options: GitHooksOptions = {}): GitHooksUninstallResult {
  const env = options.env;
  const rootHooksDir = assertSafeHooksLayout(repoRoot);
  assertNotSymlink(path.join(rootHooksDir, STATE_FILE), "hook state file");
  const localHooksPath = readConfigHooksPath(repoRoot, true, env);
  const globalHooksPath = readGlobalHooksPath(repoRoot, env);
  const worktrees = listWorktreeRoots(repoRoot, env);
  const rootState = readState(rootHooksDir);
  const scriptsPresent = new Set<string>();
  const ownedByWorktree = new Map<string, Set<string>>();
  let statePresent = false;
  for (const worktreeRoot of worktrees) {
    const hooksDir = assertSafeHooksLayout(worktreeRoot);
    const state = readState(hooksDir);
    const owned = ownedHookNames(hooksDir, state);
    ownedByWorktree.set(worktreeRoot, owned);
    for (const name of owned) {
      const filePath = path.join(hooksDir, name);
      assertNotSymlink(filePath, `${name} hook`);
      const stat = lstatIfExists(filePath);
      if (stat === null) continue;
      if (!stat.isFile()) {
        throw new Error(`Refusing to remove non-regular mstar hook path: ${filePath}. Recovery: remove that path manually and re-run 'mstar setup --uninstall-hooks'.`);
      }
      if (name === STATE_FILE) statePresent = true;
      else scriptsPresent.add(name);
    }
  }
  const mstarConfigured = isMstarHooksPath(repoRoot, localHooksPath);
  if (!mstarConfigured && scriptsPresent.size === 0 && !statePresent) {
    return { action: "unchanged", repoRoot, restoredHooksPath: rootState?.previousHooksPath ?? null, removedScripts: [] };
  }
  if (globalHooksPath !== null && isMstarHooksPath(repoRoot, globalHooksPath)) {
    throw globalMstarHooksRefusal(globalHooksPath);
  }
  if (options.dryRun === true) {
    return { action: "would-uninstall", repoRoot, restoredHooksPath: rootState?.previousHooksPath ?? null, removedScripts: [...scriptsPresent] };
  }
  if (mstarConfigured) {
    if (rootState !== null && rootState.previousHooksPath !== null && rootState.previousHooksPathWasLocal) {
      setLocalHooksPath(repoRoot, rootState.previousHooksPath, env, "Could not restore repo-local core.hooksPath");
    } else {
      unsetLocalHooksPath(repoRoot, env, "Could not unset repo-local core.hooksPath");
    }
  }
  for (const worktreeRoot of worktrees) {
    const hooksDir = path.join(worktreeRoot, MSTAR_HOOKS_REL);
    if (!existsSync(hooksDir)) continue;
    const owned = ownedByWorktree.get(worktreeRoot) ?? new Set<string>();
    for (const name of owned) {
      if (!isPlainHookName(name)) continue;
      const filePath = path.join(hooksDir, name);
      assertNotSymlink(filePath, `${name} hook`);
      const stat = lstatIfExists(filePath);
      if (stat === null || !stat.isFile()) continue;
      rmSync(filePath, { force: true });
    }
    try {
      rmdirSync(hooksDir);
    } catch {}
  }
  return {
    action: "uninstalled",
    repoRoot,
    restoredHooksPath: rootState?.previousHooksPath ?? null,
    removedScripts: [...scriptsPresent],
  };
}

export function checkGitHooks(repoRoot: string, options: GitHooksCheckOptions = {}): GitHooksCheck {
  const env = options.env;
  const hooksDir = assertSafeHooksLayout(repoRoot);
  assertNotSymlink(path.join(hooksDir, STATE_FILE), "hook state file");
  for (const name of HOOK_NAMES) assertNotSymlink(path.join(hooksDir, name), `${name} hook`);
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
