import { compareSemver } from "@mstar-harness/commands/lazy";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCliCommand } from "./exec";

type EnsureGlobalCliOpts = {
  version: string;
  dryRun: boolean;
  noGlobalCli: boolean;
  /** Published `latest`, when it was probed: a newer published version is what
   * gets installed, so a stale npx resolution cannot leave the operator on an
   * older CLI. `undefined` (not probed) keeps `version`.
   * see packages/cli/test/global-cli.test.ts */
  latest?: string | null;
  detectVersion?: () => string | null;
  install?: (spec: string) => void;
  log?: (line: string) => void;
};

export type EnsureGlobalCliResult =
  | { action: "skipped"; reason: "flag" | "dry-run" | "already-matching" }
  | { action: "installed"; spec: string }
  | { action: "failed"; spec: string; message: string };

const CLI_NAME = "mstar-harness";
const CLI_PACKAGE = "@mstar-harness/cli";
/** Registry probe ceiling (ms): a slow or offline registry must not delay init.
 * see packages/cli/test/global-cli.test.ts */
const LATEST_PROBE_TIMEOUT_MS = 2_000;
/** npm install timeout (ms): a stalled registry must surface as an error
 * instead of hanging init without output. Mirrors the dsh adapter's
 * DSH_ADD_TIMEOUT_MS convention; overridable via env so tests can shrink
 * it to exercise the kill path.
 * see packages/cli/test/global-cli.test.ts */
const NPM_INSTALL_TIMEOUT_MS = 300_000;
const NPM_INSTALL_TIMEOUT_ENV = "MSTAR_CLI_INSTALL_TIMEOUT_MS";

function installTimeoutMs(): number {
  const raw = process.env[NPM_INSTALL_TIMEOUT_ENV];
  if (raw === undefined || raw.trim() === "") return NPM_INSTALL_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : NPM_INSTALL_TIMEOUT_MS;
}

/**
 * Spawn `mstar-harness --version`; any failure (missing binary, non-zero)
 * means not on PATH. Shared default for `ensureGlobalCli` and the doctor
 * CLI-on-PATH note — one probe, no duplicated spawn code.
 */
export function defaultDetectVersion(): string | null {
  try {
    // env: process.env — bun 1.2.x resolves bare command names against the
    // PATH captured at process startup unless env is passed explicitly, so
    // a mid-process PATH change (tests) would be invisible. Explicit
    // inheritance is the documented execFileSync default; same pattern as
    // adapters/dsh.ts runDsh.
    // see packages/cli/test/global-cli.test.ts
    const out = execFileSync(CLI_NAME, ["--version"], { encoding: "utf8", env: process.env });
    return out.trim();
  } catch {
    return null;
  }
}

/**
 * Resolve `npm` outside the working tree. A checkout can prepend its own
 * `node_modules/.bin` to PATH, which would let that checkout choose the npm this
 * command runs; every PATH entry inside the working directory is skipped.
 * see packages/cli/test/global-cli.test.ts
 */
function resolveTrustedNpm(): string {
  const executable = process.platform === "win32" ? "npm.cmd" : "npm";
  // npm prepends `node_modules/.bin` for the checkout the command runs in, so
  // only paths inside the checkout itself are untrusted — excluding every
  // ancestor would also drop a user-managed npm (nvm, volta) under the home
  // directory and then fall back to a name that PATH re-resolves unchecked.
  // see packages/cli/test/global-cli.test.ts
  let checkout: string | null = null;
  let dir = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(dir, ".git"))) {
      checkout = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const resolvedCheckout = ((): string | null => {
    if (checkout === null) return null;
    try {
      return fs.realpathSync(checkout);
    } catch {
      return checkout;
    }
  })();
  const insideCheckout = (candidate: string): boolean => {
    // A dependency tree's shim directory is never a trusted npm, whether or not
    // the surrounding tree has a `.git` marker: `npx` puts those first, and an
    // archive can arrive without any repository metadata at all.
    // see packages/cli/test/global-cli.test.ts
    if (candidate.split(path.sep).join("/").includes("node_modules/.bin")) return true;
    if (resolvedCheckout === null) return false;
    let resolved = candidate;
    try {
      resolved = fs.realpathSync(candidate);
    } catch {
      // a missing entry keeps its literal path
      // see packages/cli/test/global-cli.test.ts
    }
    return resolved === resolvedCheckout || resolved.startsWith(resolvedCheckout + path.sep);
  };
  for (const entry of (process.env["PATH"] ?? "").split(path.delimiter)) {
    if (entry === "") continue;
    const candidateDir = path.resolve(entry);
    if (insideCheckout(candidateDir)) continue;
    const candidate = path.join(candidateDir, executable);
    if (fs.existsSync(candidate)) return candidate;
  }
  // No validated npm: falling back to a bare name lets the shell resolve the
  // checkout's own npm again, which is the execution vector this avoids.
  // see packages/cli/test/global-cli.test.ts
  throw new Error(
    "No npm outside the current checkout was found on PATH, so the version check and the global install cannot run safely.\n" +
      "Recovery: install npm outside the checkout, or re-run with --no-global-cli to skip both.",
  );
}

/** Empty, DISTINCT npm config files: pointing both options at one file makes npm
 *  refuse the config ("double-loading config ... previously loaded"), which would
 *  silently disable the version probe.
 *  see packages/cli/test/global-cli.test.ts */
function neutralNpmConfigs(): { user: string; global: string } {
  if (neutralConfigs !== null) return neutralConfigs;
  const dir = fs.mkdtempSync(path.join(tmpdir(), "mstar-npm-config-"));
  const user = path.join(dir, "user-npmrc");
  const global = path.join(dir, "global-npmrc");
  fs.writeFileSync(user, "");
  fs.writeFileSync(global, "");
  neutralConfigs = { user, global };
  return neutralConfigs;
}

let neutralConfigs: { user: string; global: string } | null = null;

/** npm install spawn, bounded by a timeout so a stalled registry surfaces
 * as `action: "failed"` instead of hanging init without output. Runs from a
 * neutral directory so the project's npm config cannot steer a global install.
 * see packages/cli/test/global-cli.test.ts */
function defaultInstall(spec: string): void {
  const configs = neutralNpmConfigs();
  runCliCommand(
    [resolveTrustedNpm(), "i", "-g", spec, "--userconfig", configs.user, "--globalconfig", configs.global],
    { cwd: tmpdir(), timeoutMs: installTimeoutMs() },
  );
}

/**
 * Published `latest` version of this package, or null when it cannot be read.
 * A warm npm cache can serve an older resolution to `npx <pkg>` — the CLI then
 * runs a stale version and every step it takes (including the global install
 * below) is version-skewed with no visible sign, so init states the skew and
 * installs the published version instead of the stale one.
 * Offline, stalled, or unreadable: null, and the caller stays quiet.
 */
export function detectPublishedLatest(): string | null {
  try {
    // `--prefer-online` revalidates the packument: the same stale npm cache
    // that can hand `npx` an old resolution would otherwise answer this probe
    // with the very tag this check exists to catch. The user/global configs are
    // neutralized and the probe runs outside the working tree so neither the
    // checkout's npm config nor its PATH can steer the answer.
    // see packages/cli/test/global-cli.test.ts
    const out = execFileSync(
      resolveTrustedNpm(),
      [
        "view",
        "--prefer-online",
        `${CLI_PACKAGE}`,
        "version",
        "--userconfig",
        neutralNpmConfigs().user,
        "--globalconfig",
        neutralNpmConfigs().global,
      ],
      {
        // An optional probe must not print: capture both streams so an offline
        // or misconfigured registry stays silent, as documented.
        // see packages/cli/test/global-cli.test.ts
        stdio: ["ignore", "pipe", "pipe"],
        cwd: tmpdir(),
        encoding: "utf8",
        env: process.env,
        timeout: LATEST_PROBE_TIMEOUT_MS,
      },
    );
    const value = out.trim();
    return value === "" || value === "undefined" ? null : value;
  } catch {
    return null;
  }
}

/**
 * The version `init` installs: the published `latest` when it is higher than the
 * running one, else the running version. A leading (or equal) prerelease is never
 * downgraded, so this is also the version the host install must pin.
 */
export function chooseCliVersion(version: string, latest: string | null): string {
  if (latest === null) return version;
  return compareSemver(latest, version) > 0 ? latest : version;
}

/**
 * One-line warning when the CLI that is running is not the published `latest`,
 * or null when it matches or the registry could not be read. Kept separate from
 * `ensureGlobalCli` so the network probe sits at the CLI edge and the install
 * helper stays injectable without a live registry.
 */
export function formatVersionSkewWarning(version: string, latest: string | null): string | null {
  // Only a version BEHIND the published latest is skew: a local (or prerelease)
  // build ahead of it must not be told to move backwards.
  // see packages/cli/test/global-cli.test.ts
  if (latest === null || compareSemver(latest, version) <= 0) return null;
  return (
    `Warning: this CLI is ${CLI_PACKAGE}@${version}; the published latest is ${latest}. ` +
    `A cached npx resolution can run an older CLI, and every step of this init follows the CLI that ran \u2014 ` +
    `re-run with \`npx ${CLI_PACKAGE}@latest init \u2026\`.`
  );
}

/**
 * Ensure a matching-version @mstar-harness/cli is installed globally.
 * Synchronous (runCliCommand is sync). Fail-soft: an install throw is
 * returned as `action: "failed"`, never rethrown — init must not fail
 * because the npm global prefix is not writable.
 */
export function ensureGlobalCli(opts: EnsureGlobalCliOpts): EnsureGlobalCliResult {
  // A published version newer than the one running is what the operator asked
  // for (an unpinned `npx` spec means latest), so it is what gets installed.
  // see packages/cli/test/global-cli.test.ts
  const newer = chooseCliVersion(opts.version, opts.latest ?? null) === opts.version ? null : opts.latest!;
  const target = newer ?? opts.version;
  const spec = `@mstar-harness/cli@${target}`;
  const log = opts.log ?? ((line: string) => console.log(line));

  if (opts.noGlobalCli) {
    log("Skipping global CLI install (--no-global-cli).");
    return { action: "skipped", reason: "flag" };
  }

  if (opts.dryRun) {
    log(`Would run: npm i -g ${spec}`);
    return { action: "skipped", reason: "dry-run" };
  }

  const current = (opts.detectVersion ?? defaultDetectVersion)();
  if (current === target) {
    log(`${CLI_NAME} ${current} already on PATH.`);
    return { action: "skipped", reason: "already-matching" };
  }

  try {
    (opts.install ?? defaultInstall)(spec);
    log(
      newer === null
        ? `Installed ${spec} globally.`
        : `Installed ${spec} globally (this run was ${opts.version}; ${newer} is the published latest).`,
    );
    return { action: "installed", spec };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const kind = /EACCES|EPERM/.test(message) ? "permission" : "npm";
    log(`Global CLI install failed: ${message}`);
    log(`Failure kind: ${kind} (retry: npm i -g ${spec})`);
    log(`Hint: run \`mstar doctor\` to check the CLI on PATH.`);
    return { action: "failed", spec, message };
  }
}

/**
 * One-line doctor note about the mstar-harness CLI on PATH.
 * Informational only: `runDoctor` prints it for every target without adding
 * it to doctor errors and without changing the exit code. Three states:
 * missing on PATH, present with a different version (both versions shown),
 * present and matching.
 */
export function formatCliDoctorNote(detected: string | null, expected: string): string {
  if (detected === null) {
    return `CLI on PATH: ${CLI_NAME} not found (expected version ${expected})`;
  }
  if (detected !== expected) {
    return `CLI on PATH: ${CLI_NAME} ${detected} (expected ${expected})`;
  }
  return `CLI on PATH: ${CLI_NAME} ${detected} (matching)`;
}
