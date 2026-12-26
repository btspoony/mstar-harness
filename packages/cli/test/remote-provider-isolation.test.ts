import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { RunResult } from "./harness";
import {
  FIXTURE_ISSUE_ID,
  GITHUB_FIXTURE_ISSUE_ID,
  GITHUB_REMOTE_PROJECT,
  REMOTE_PROJECT,
  RemoteCollaborationFixture,
  boundedRun,
  parseSandboxCommand,
  type GitHubOutboxPermit,
  type OutboxIntent,
  type OutboxPermit,
  type OutboxReceiptDocument,
  type RemoteSandbox,
  type SandboxCommand,
  type ScopeCheckDocument,
} from "./support/remote-collaboration-fixture";

const CLI_ROOT = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(CLI_ROOT, "../..");
const GUARD = join(import.meta.dir, "support/remote-no-provider.cjs");
const REMOTE = ["store", "collaboration", "remote"] as const;
const SECOND_ISSUE_ID = "88888888-8888-4888-8888-888888888888";

const REMOTE_ROOTS = [
  "packages/engine/src/domains/collaboration/collaboration-remote.ts",
  "packages/engine/src/domains/collaboration/collaboration-remote-read.ts",
  "packages/engine/src/kernel/collaboration-store.ts",
  "packages/engine/src/application/collaboration-operations.ts",
  "packages/engine/src/kernel/collaboration-identity.ts",
  "packages/engine/src/application/store-activation.ts",
  "packages/commands/src/families/store.ts",
  "packages/commands/src/families/store-remote-outbox.ts",
] as const;

const NETWORK_MODULES: Readonly<Record<string, true>> = {
  http: true, https: true, net: true, tls: true, dgram: true, http2: true,
  "node:http": true, "node:https": true, "node:net": true, "node:tls": true, "node:dgram": true, "node:http2": true,
};
const PROVIDER_MODULES = [
  /^@linear\//, /^linear-sdk/, /^@octokit\//, /^octokit$/, /^graphql$/, /^@modelcontextprotocol\/client/,
  /^@notionhq\//, /^@slack\//, /^googleapis$/, /^jira/, /^@atlassian\//, /^axios$/, /^undici$/,
  /^node-fetch$/, /^ws$/, /^socket\.io-client$/,
];

const forbiddenImport = (specifier: string): boolean =>
  NETWORK_MODULES[specifier] === true || PROVIDER_MODULES.some((pattern) => pattern.test(specifier));

type ExportSource = readonly string[] | "data" | "unresolved";
type WorkspacePackage = Readonly<{ sources: ReadonlyMap<string, ExportSource> }>;
const CODE_TARGET = /\.(?:[cm]?[jt]sx?)$/;
const DECLARATION_TARGET = /\.d\.[cm]?[jt]s$/;

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function withEnvOverrides<T>(overrides: Record<string, string>, fn: () => T): T {
  const saved = Object.keys(overrides).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, overrides);
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function runtimeTargets(value: unknown): string[] {
  if (typeof value === "string") return CODE_TARGET.test(value) && !DECLARATION_TARGET.test(value) ? [value] : [];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).filter(([c]) => c !== "types").flatMap(([, target]) => runtimeTargets(target));
}

function sourceFor(root: string, target: string): string | null {
  const base = target.replace(/^\.\//, "").replace(/(?:\.d)?\.[cm]?[jt]sx?$/, "");
  const parts = base.split("/");
  const probes = [base];
  parts.forEach((part, index) => {
    if (part === "dist") probes.push([...parts.slice(0, index), "src", ...parts.slice(index + 1)].join("/"));
    if (part === "src") probes.push(parts.slice(index).join("/"));
  });
  for (const probe of probes) {
    for (const candidate of [`${probe}.ts`, `${probe}.tsx`, `${probe}/index.ts`, `${probe}/index.tsx`]) {
      const file = join(root, candidate);
      if (existsSync(file)) return file;
    }
  }
  return null;
}

function exportSource(root: string, target: unknown): ExportSource {
  const targets = runtimeTargets(target);
  if (targets.length === 0) return "data";
  if (targets.some((value) => value.includes("*"))) return "unresolved";
  const sources: string[] = [];
  for (const value of targets) {
    const source = sourceFor(root, value);
    if (source === null) return "unresolved";
    if (!sources.includes(source)) sources.push(source);
  }
  return sources;
}

function workspacePackages(packagesDir: string = join(REPO_ROOT, "packages")): Map<string, WorkspacePackage> {
  const packages = new Map<string, WorkspacePackage>();
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    const root = join(packagesDir, entry.name);
    const manifestPath = join(root, "package.json");
    if (!entry.isDirectory() || !existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { name?: unknown; main?: unknown; exports?: unknown };
    if (typeof manifest.name !== "string") continue;
    const declared = typeof manifest.exports === "string"
      ? { ".": manifest.exports }
      : manifest.exports !== null && typeof manifest.exports === "object"
        ? (manifest.exports as Record<string, unknown>)
        : {};
    const sources = new Map<string, ExportSource>();
    for (const [key, value] of Object.entries(declared)) sources.set(key.replace(/^\.\/?/, ""), exportSource(root, value));
    if (Object.keys(declared).length === 0 && !sources.has("")) sources.set("", exportSource(root, manifest.main ?? "./src/index.ts"));
    packages.set(manifest.name, { sources });
  }
  return packages;
}

function resolveProductionFile(
  specifier: string,
  fromFile: string,
  workspace: ReadonlyMap<string, WorkspacePackage>,
): readonly string[] {
  if (specifier.startsWith(".")) return [resolve(fromFile, "..", specifier.replace(/\.js$/, ".ts"))];
  for (const [name, pkg] of workspace) {
    if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
    const subpath = specifier === name ? "" : specifier.slice(name.length + 1);
    const source = pkg.sources.get(subpath);
    if (source === undefined) throw new Error(`${fromFile} imports ${specifier}, which ${name} does not export`);
    if (source === "unresolved") throw new Error(`${fromFile} imports ${specifier}, whose source cannot be resolved`);
    return source === "data" ? [] : source;
  }
  return [];
}

const importSpecifiers = (source: string): string[] =>
  [...source.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)(["'])([^"']+)\1/g)].map((m) => m[2]!);

function walkRemoteImports(
  roots: readonly string[] = REMOTE_ROOTS.map((p) => join(REPO_ROOT, p)),
  workspace: ReadonlyMap<string, WorkspacePackage> = workspacePackages(),
): Map<string, string> {
  const files = new Map<string, string>();
  const pending = [...roots];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (files.has(file)) continue;
    const source = readFileSync(file, "utf8");
    files.set(file, source);
    for (const specifier of importSpecifiers(source)) pending.push(...resolveProductionFile(specifier, file, workspace));
  }
  return files;
}

function offendingText(source: string): string[] {
  const findings: string[] = [];
  const at = (index: number): string => `line ${String(source.slice(0, index).split("\n").length)}`;
  for (const match of source.matchAll(/\bfetch\s*\(/g)) findings.push(`${at(match.index ?? 0)} outbound fetch`);
  for (const match of source.matchAll(/\bnew\s+WebSocket\b/g)) findings.push(`${at(match.index ?? 0)} outbound WebSocket`);
  for (const match of source.matchAll(/process\.env(?:\.([A-Za-z0-9_]+)|\[\s*["']([^"']+)["']\s*\])/g)) {
    const name = match[1] ?? match[2] ?? "";
    if (/(?:TOKEN|SECRET|API_?KEY|CREDENTIAL|PASSWORD|PRIVATE_KEY)/i.test(name)) {
      findings.push(`${at(match.index ?? 0)} provider credential lookup ${name}`);
    }
  }
  for (const match of source.matchAll(/(?:\.netrc|\.aws\/credentials|\.config\/gh\/hosts|credentials\.json)/g)) {
    findings.push(`${at(match.index ?? 0)} provider credential file`);
  }
  return findings;
}

function sandboxCacheFiles(home: string): string[] {
  const root = join(home, ".mstar");
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name === "collaboration.db") found.push(p);
    }
  };
  walk(root);
  return found;
}

type Guard = Readonly<{ log: string; sentinel: string }>;

function guardUnder(root: string): Guard {
  const sentinel = join(root, "host-credential.sentinel");
  writeFileSync(sentinel, "Bearer fixture-host-token\n");
  return { log: join(root, "provider-guard.log"), sentinel };
}

function pinnedGit(): string {
  const git = Bun.which("git");
  if (git === null) throw new Error("the runtime provider guard needs a `git` binary");
  return realpathSync(git);
}

const guardEnvironment = (sandbox: RemoteSandbox, guard: Guard, overrides: Record<string, string> = {}): Record<string, string> => ({
  ...sandbox.environment,
  NODE_OPTIONS: `--require ${GUARD}`,
  MSTAR_NO_PROVIDER_LOG: guard.log,
  MSTAR_NO_PROVIDER_SENTINEL: guard.sentinel,
  MSTAR_NO_PROVIDER_GIT: pinnedGit(),
  ...overrides,
});

function guardedRun(sandbox: RemoteSandbox, guard: Guard, args: readonly string[]): RunResult {
  const node = Bun.which("node");
  if (node === null) throw new Error("the runtime provider guard needs a `node` binary for the built CLI");
  return boundedRun([node, sandbox.entry, ...args], { cwd: sandbox.repo, env: guardEnvironment(sandbox, guard) });
}

function makeGuardedCli(sandbox: RemoteSandbox, guard: Guard) {
  const answers: SandboxCommand[] = [];
  const cli = (args: readonly string[]): SandboxCommand => {
    const answer = parseSandboxCommand(guardedRun(sandbox, guard, args));
    answers.push(answer);
    return answer;
  };
  return { cli, answers };
}

const guardRecords = (log: string): Array<{ kind: string; detail?: string }> =>
  !existsSync(log) ? [] : readFileSync(log, "utf8").split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as { kind: string; detail?: string });

function assertGuardClean(guard: Guard): void {
  const records = guardRecords(guard.log);
  expect(records.length).toBeGreaterThan(0);
  expect(records.filter((record) => record.kind !== "loaded")).toEqual([]);
}

function assertCredentialAbsent(credential: string, sandbox: RemoteSandbox, answers: readonly SandboxCommand[], guard: Guard): void {
  expect(JSON.stringify(sandbox.environment)).not.toContain(credential);
  expect(JSON.stringify(guardEnvironment(sandbox, guard))).not.toContain(credential);
  const documents = join(sandbox.dir, "host");
  for (const name of readdirSync(documents)) expect(readFileSync(join(documents, name), "utf8")).not.toContain(credential);
  for (const answer of answers) expect(answer.result.stdout + answer.result.stderr).not.toContain(credential);
  const caches = sandboxCacheFiles(sandbox.home);
  expect(caches).toHaveLength(1);
  for (const p of caches) expect(readFileSync(p, "utf8")).not.toContain(credential);
}

function oversizeMarkedIssue(at: string) {
  return {
    identity: {
      provider: "linear",
      workspaceId: REMOTE_PROJECT.workspaceId,
      teamId: REMOTE_PROJECT.teamId,
      projectId: REMOTE_PROJECT.projectId,
      issueId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    },
    nativeTitle: "Oversize portable field",
    nativeStatus: "Todo",
    providerUpdatedAt: new Date(Date.parse(at) - 10_000).toISOString(),
    mstar: {
      issueRef: "mstar:issue:dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      head: ["2".repeat(64)],
      fields: {
        title: "Oversize portable field",
        kind: "bug",
        severity: "high",
        disposition: "open",
        impact: "A host field exceeds the portable representation.",
        acceptance: "The cache refuses the observation instead of dropping the field.",
        owner: null,
        registeredAt: null,
        closedAt: null,
        closureNote: null,
        createdAt: at,
        updatedAt: at,
        revision: 1,
        milestoneId: null,
      },
      occurrences: [],
      transitions: [],
      relations: [],
      provenance: [{
        eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        kind: "plan",
        target: "plan-oversize",
        sourceHash: "3".repeat(64),
        origin: "scoped",
        legacyProject: null,
        legacyBucket: null,
        legacyEntryId: null,
        legacyRecord: { title: "x".repeat(600), lifecycle: "active" },
        importedAt: null,
      }],
    },
  };
}

describe("provider isolation: the shipped remote path", () => {
  test("changed remote modules reach no provider client, credential lookup or outbound transport", () => {
    const files = walkRemoteImports();
    expect([...files.entries()].flatMap(([file, source]) =>
      importSpecifiers(source).filter(forbiddenImport).map((s) => `${file.slice(REPO_ROOT.length + 1)} imports ${s}`),
    )).toEqual([]);
    expect([...files.entries()].flatMap(([file, source]) =>
      offendingText(source).map((f) => `${file.slice(REPO_ROOT.length + 1)}: ${f}`),
    )).toEqual([]);
    for (const manifestPath of ["packages/engine/package.json", "packages/commands/package.json", "packages/cli/package.json"]) {
      const manifest = JSON.parse(readFileSync(join(REPO_ROOT, manifestPath), "utf8")) as { dependencies?: Record<string, string> };
      expect(Object.keys(manifest.dependencies ?? {}).filter(forbiddenImport)).toEqual([]);
    }
    const cliManifest = JSON.parse(readFileSync(join(REPO_ROOT, "packages/cli/package.json"), "utf8")) as { dependencies?: Record<string, string> };
    expect(Object.keys(cliManifest.dependencies ?? {})).toContain("@modelcontextprotocol/server");
    const stdio = readFileSync(join(REPO_ROOT, "packages/cli/src/mcp/stdio.ts"), "utf8");
    expect(stdio).toContain('from "@modelcontextprotocol/server/stdio"');
    expect(stdio).not.toContain("@modelcontextprotocol/client");
    for (const githubFile of [
      "packages/engine/src/kernel/collaboration-github-provider.ts",
      "packages/engine/src/kernel/move-handoff-document.ts",
      "packages/engine/src/domains/collaboration/remote-documents.ts",
    ]) {
      expect([...files.keys()]).toContain(join(REPO_ROOT, githubFile));
    }
  });

  test("the walk crosses a workspace package boundary and would reject a provider import behind it", () => {
    const files = walkRemoteImports();
    expect([...files.keys()]).toContain(join(REPO_ROOT, "packages/engine/src/kernel/index.ts"));
    expect(resolveProductionFile("@mstar-harness/engine/kernel", join(REPO_ROOT, "packages/cli/src/index.ts"), workspacePackages()))
      .toEqual([join(REPO_ROOT, "packages/engine/src/kernel/index.ts")]);

    withTempDir("mstar-static-boundary-", (root) => {
      const entry = join(root, "entry.ts");
      const pkg = join(root, "packages/synthetic");
      const aliased = join(pkg, "src/internal.ts");
      const conditional = join(pkg, "src/conditional.ts");
      const declaration = join(pkg, "src/decoy.ts");
      const splitRequire = join(pkg, "src/split-require.ts");
      mkdirSync(join(pkg, "src"), { recursive: true });
      writeFileSync(join(pkg, "package.json"), JSON.stringify({
        name: "@mstar-harness/synthetic",
        exports: {
          ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
          "./audit": { types: "./dist/internal.d.ts", default: "./dist/internal.js" },
          "./conditional": { import: "./dist/conditional.js" },
          "./aliased": { types: "./dist/decoy.d.ts", default: "./dist/internal.js" },
          "./split": { import: "./dist/split-import.js", require: "./dist/split-require.js" },
          "./declared-only": { types: "./dist/index.d.ts", default: "./dist/missing.js" },
          "./broken": { import: "./dist/broken.js" },
        },
      }));
      writeFileSync(join(pkg, "src/index.ts"), 'export { audit } from "./internal.js";\n');
      writeFileSync(join(pkg, "src/audit.ts"), 'export const audit = "decoy";\n');
      writeFileSync(aliased, 'import { LinearClient } from "@linear/sdk";\n');
      writeFileSync(conditional, 'import { LinearClient } from "@linear/sdk";\n');
      writeFileSync(declaration, 'export const decoy = "clean";\n');
      writeFileSync(join(pkg, "src/split-import.ts"), 'export const splitImport = "clean";\n');
      writeFileSync(splitRequire, 'import { LinearClient } from "@linear/sdk";\n');
      const walk = (stmt: string) => {
        writeFileSync(entry, `${stmt}\n`);
        return walkRemoteImports([entry], workspacePackages(join(root, "packages")));
      };
      const walked = walk('import { audit } from "@mstar-harness/synthetic/audit";');
      expect([...walked.entries()].flatMap(([file, source]) =>
        importSpecifiers(source).filter(forbiddenImport).map((s) => `${file} imports ${s}`),
      )).toEqual([`${aliased} imports @linear/sdk`]);
      expect([...walked.keys()]).not.toContain(join(pkg, "src/audit.ts"));
      expect([...walk('import { conditional } from "@mstar-harness/synthetic/conditional";').keys()]).toContain(conditional);
      const differing = walk('import { audit } from "@mstar-harness/synthetic/aliased";');
      expect([...differing.keys()]).toContain(aliased);
      expect([...differing.keys()]).not.toContain(declaration);
      expect(importSpecifiers(differing.get(aliased) ?? "")).toContain("@linear/sdk");
      expect([...walk('import { split } from "@mstar-harness/synthetic/split";').keys()]).toContain(splitRequire);
      expect(() => walk('import { declared } from "@mstar-harness/synthetic/declared-only";')).toThrow(/declared-only/);
      expect(() => walk('import { audit } from "@mstar-harness/synthetic/src/private";')).toThrow(/src\/private/);
      expect(() => walk('import { broken } from "@mstar-harness/synthetic/broken";')).toThrow(/broken/);
    });
  });

  test("the runtime guard refuses a network call, a sentinel read and a foreign spawn", { timeout: 30_000 }, () => {
    withTempDir("mstar-provider-guard-", (root) => {
      const guard = guardUnder(root);
      const node = Bun.which("node");
      if (node === null) throw new Error("the runtime provider guard needs a `node` binary");
      const git = pinnedGit();
      const environment = {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: root,
        TMPDIR: tmpdir(),
        TZ: "UTC",
        NODE_OPTIONS: `--require ${GUARD}`,
        MSTAR_NO_PROVIDER_LOG: guard.log,
        MSTAR_NO_PROVIDER_SENTINEL: guard.sentinel,
        MSTAR_NO_PROVIDER_GIT: git,
      };
      const attempt = (script: string, overrides: Record<string, string> = {}) =>
        Bun.spawnSync([node, "-e", script], { env: { ...environment, ...overrides }, stdout: "pipe", stderr: "pipe" }).exitCode;
      const attemptModule = (script: string) =>
        Bun.spawnSync([node, "--input-type=module", "-e", script], { env: environment, stdout: "pipe", stderr: "pipe" }).exitCode;

      const sentinelLink = join(root, "host-credential.link");
      symlinkSync(guard.sentinel, sentinelLink);
      const copied = join(root, "copied-credential.txt");
      const foreign = join(root, "git");
      const marker = join(root, "foreign-git-ran");
      writeFileSync(foreign, `#!/bin/sh\n: > ${JSON.stringify(marker)}\n`);
      chmodSync(foreign, 0o755);

      const refusedScripts: ReadonlyArray<readonly [string, Record<string, string>?]> = [
        ['globalThis.fetch("https://example.test/linear")'],
        ['require("node:net").connect(80, "127.0.0.1")'],
        ['require("node:http").request("http://127.0.0.1:1/")'],
        ['require("node:https").request("https://127.0.0.1:1/")'],
        ['require("node:tls").connect(443, "127.0.0.1")'],
        ['new WebSocket("wss://example.test/socket")'],
        [`require("node:fs").readFileSync(${JSON.stringify(guard.sentinel)})`],
        [`require("node:fs").readFileSync(${JSON.stringify(sentinelLink)})`],
        [`require("node:fs").readFileSync(new URL("file://${guard.sentinel}"))`],
        [`require("node:fs").copyFileSync(${JSON.stringify(guard.sentinel)}, ${JSON.stringify(copied)})`],
        [`require("node:fs").cpSync(${JSON.stringify(sentinelLink)}, ${JSON.stringify(join(root, "copied-tree.txt"))})`],
        [`require("node:fs").cpSync(${JSON.stringify(root)}, ${JSON.stringify(join(root, "tree-copy"))})`],
        ['require("node:child_process").execFileSync("sh", ["-c", "true"])'],
        ['require("node:child_process").execFileSync("git", ["--version"])', { PATH: `${root}:${environment.PATH}` }],
        [`require("node:child_process").execFileSync("git", ["--version"], { env: { PATH: ${JSON.stringify(root)} } })`],
        [`require("node:child_process").execFileSync("git", ["--version"], { cwd: ${JSON.stringify(root)}, env: { PATH: ${JSON.stringify(`:${dirname(git)}`)} } })`],
        [`require("node:child_process").execFileSync(${JSON.stringify(git)}, ["--version"], { shell: true })`],
      ];
      for (const [script, overrides] of refusedScripts) expect(attempt(script, overrides)).not.toBe(0);
      expect(existsSync(copied)).toBe(false);
      expect(existsSync(marker)).toBe(false);

      expect(Bun.spawnSync([node, "-e", 'require("node:fs").readvSync(0, [Buffer.alloc(8)])'], {
        env: environment, stdin: Bun.file(guard.sentinel), stdout: "pipe", stderr: "pipe",
      }).exitCode).not.toBe(0);
      expect(attempt(`require("node:child_process").execFileSync(${JSON.stringify(git)}, ["--version"])`)).toBe(0);
      expect(attempt('require("node:child_process").execFileSync("git", ["--version"])')).toBe(0);

      for (const mod of [
        `import { readFileSync } from "node:fs"; readFileSync(${JSON.stringify(guard.sentinel)});`,
        'import { readFile } from "node:fs/promises"; await readFile(process.env.MSTAR_NO_PROVIDER_SENTINEL);',
        'import { execFileSync } from "node:child_process"; execFileSync("sh", ["-c", "true"]);',
      ]) expect(attemptModule(mod)).not.toBe(0);
      expect(attemptModule(`import { execFileSync } from "node:child_process"; execFileSync(${JSON.stringify(git)}, ["--version"]);`)).toBe(0);

      const kinds = guardRecords(guard.log).map((record) => record.kind);
      for (const expected of ["network:fetch", "network:net", "network:http", "network:https", "network:tls", "network:websocket"]) {
        expect(kinds).toContain(expected);
      }
      expect(kinds.filter((k) => k === "fs:credential-read")).toHaveLength(9);
      expect(kinds.filter((k) => k === "spawn")).toHaveLength(5);
      expect(kinds.filter((k) => k === "spawn:shell")).toHaveLength(1);
    });
  });
});

describe("provider isolation: the built CLI under the deny-and-record guard", () => {
  let fixture: RemoteCollaborationFixture | undefined;
  afterEach(() => {
    fixture?.dispose();
    fixture = undefined;
  });

  test("the bootstrap loop and one confirmed outbox effect run with zero provider attempts", () => {
    const credential = "fixture-host-credential-never-serialized";
    withEnvOverrides({ LINEAR_API_KEY: credential }, () => {
      fixture = new RemoteCollaborationFixture("remote-provider-isolation");
      const published = fixture.publish(1);
      const sandbox = fixture.sandbox("guarded");
      const guard = guardUnder(sandbox.dir);
      const { cli, answers } = makeGuardedCli(sandbox, guard);
      const harness = sandbox.harness;

      expect(cli([...REMOTE, "bind", "--harness", harness, "--input", sandbox.writeJson("bind", {
        version: 1, selectorCommit: published.commit, generation: published.generation, checks: [fixture.verify()],
      })]).exitCode).toBe(0);
      expect(cli(["store", "init", "--harness", harness]).exitCode).toBe(0);
      expect(cli([...REMOTE, "observe", "--harness", harness, "--input", sandbox.writeJson("observe", fixture.observe(REMOTE_PROJECT, 0))]).exitCode).toBe(0);
      expect(cli(["issue", "list", "--harness", harness]).data.providerIssues).toHaveLength(1);

      const operation = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const adopted = cli([...REMOTE, "adopt-issue", "--harness", harness, "--issue", FIXTURE_ISSUE_ID, "--operation", operation, "--input", sandbox.writeJson("adopt", adoptionDocument(operation))]);
      expect(adopted.exitCode).toBe(0);
      expect(adopted.data.state).toBe("enqueued");

      const dispatched = cli([...REMOTE, "outbox-dispatch", "--harness", harness, "--operation", operation]);
      expect(dispatched.exitCode).toBe(0);
      const confirmed = fixture.send(dispatched.data.permit as unknown as OutboxPermit);
      const recorded = cli([...REMOTE, "outbox-receipt", "--harness", harness, "--input", sandbox.writeJson("receipt", confirmed)]);
      expect(recorded.exitCode).toBe(0);
      expect(recorded.data.state).toBe("confirmed");

      expect(cli([...REMOTE, "status", "--harness", harness]).data).toMatchObject({
        available: false, project: expect.objectContaining({ completeness: "unavailable", code: "remote.effect-confirmed" }),
      });
      const listed = cli(["issue", "list", "--harness", harness]);
      expect(listed.exitCode).toBe(1);
      expect(listed.code).toBe("remote.unavailable");
      expect(listed.data.total).toBeUndefined();
      expect(fixture.providerCalls).toEqual([{ kind: "send", operationId: operation }]);
      assertCredentialAbsent(credential, sandbox, answers, guard);
      assertGuardClean(guard);
    });
  }, 60_000);

  test("the GitHub Issues remote lifecycle runs with zero token, client, or outbound transport attempts", () => {
    const githubCredential = "ghp_fixtureHostTokenNeverSerialized000000";
    const ghCredential = "gho_fixtureGhTokenNeverSerialized0000000";
    withEnvOverrides({ GITHUB_TOKEN: githubCredential, GH_TOKEN: ghCredential }, () => {
      fixture = new RemoteCollaborationFixture("remote-github-provider-isolation");
      const published = fixture.publishGitHub(1);
      const sandbox = fixture.sandbox("github-guarded");
      const guard = guardUnder(sandbox.dir);
      const { cli, answers } = makeGuardedCli(sandbox, guard);
      const harness = sandbox.harness;

      fixture.setIssues([{ issueId: GITHUB_FIXTURE_ISSUE_ID, title: "Guarded GitHub native issue", status: "open", updatedAt: "2026-11-20T00:00:00.000Z" }]);
      expect(cli([...REMOTE, "bind", "--harness", harness, "--input", sandbox.writeJson("gh-bind", {
        version: 1, selectorCommit: published.commit, generation: published.generation, checks: [fixture.verifyGitHub()],
      })]).exitCode).toBe(0);
      expect(cli(["store", "init", "--harness", harness]).exitCode).toBe(0);
      expect(cli([...REMOTE, "observe", "--harness", harness, "--input", sandbox.writeJson("gh-observe", fixture.observeGitHub(GITHUB_REMOTE_PROJECT, 0))]).exitCode).toBe(0);

      const operation = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
      const adopted = cli([...REMOTE, "adopt-issue", "--harness", harness, "--issue", GITHUB_FIXTURE_ISSUE_ID, "--operation", operation, "--input", sandbox.writeJson("gh-adopt", adoptionDocument(operation))]);
      expect(adopted.exitCode).toBe(0);
      expect(adopted.data.state).toBe("enqueued");

      const dispatched = cli([...REMOTE, "outbox-dispatch", "--harness", harness, "--operation", operation]);
      expect(dispatched.exitCode).toBe(0);
      const permit = dispatched.data.permit as unknown as GitHubOutboxPermit;
      expect(permit.binding.provider).toBe("github");
      const recorded = cli([...REMOTE, "outbox-receipt", "--harness", harness, "--input", sandbox.writeJson("gh-receipt", fixture.sendGitHub(permit))]);
      expect(recorded.exitCode).toBe(0);
      expect(recorded.data.state).toBe("confirmed");

      assertCredentialAbsent(githubCredential, sandbox, answers, guard);
      assertCredentialAbsent(ghCredential, sandbox, answers, guard);
      assertGuardClean(guard);
    });
  }, 60_000);
});

describe("remote refusals at the CLI boundary", () => {
  let fixture: RemoteCollaborationFixture | undefined;
  afterEach(() => {
    fixture?.dispose();
    fixture = undefined;
  });

  test("wrong workspace, team and project never bind and never create a cache", () => {
    fixture = new RemoteCollaborationFixture("remote-scope-refusals");
    fixture.publish(1);
    const verify = fixture.verify();
    const attempts: ReadonlyArray<readonly [string, ScopeCheckDocument]> = [
      ["workspace", { ...verify, scope: { ...verify.scope, workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } }],
      ["team", { ...verify, scope: { ...verify.scope, teamId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } }],
      ["project", { ...verify, scope: { ...verify.scope, projectId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" } }],
    ];
    for (const [dimension, check] of attempts) {
      const sandbox = fixture.sandbox(`mismatch-${dimension}`);
      const refused = sandbox.bind(check);
      expect(refused.exitCode).toBe(1);
      expect(refused.code).toBe("remote.scope-mismatch");
      expect(sandboxCacheFiles(sandbox.home)).toEqual([]);
      expect(sandbox.status().data.binding).toMatchObject({ state: "unbound" });
    }
    const exact = fixture.sandbox("mismatch-exact");
    expect(exact.bind(fixture.verify()).exitCode).toBe(0);
    expect(sandboxCacheFiles(exact.home)).toHaveLength(1);
  }, 30_000);

  test("each negative access check invalidates the addressed cache and issues no permit", () => {
    fixture = new RemoteCollaborationFixture("remote-negative-refusals");
    fixture.publish(1);
    const sandbox = fixture.sandbox("negative");
    const harness = sandbox.harness;
    let tick = Date.now() - 40_000;
    const nextAt = (): string => new Date((tick += 2_000)).toISOString();
    const positive = (): ScopeCheckDocument => ({ ...fixture!.verify(), checkedAt: nextAt() });
    const negative = (kind: "denied" | "revoked" | "scope-mismatch" | "unsafe-fidelity"): ScopeCheckDocument => ({
      ...fixture!.verify(), checkedAt: nextAt(), outcome: { kind },
    });
    const submission = (check: ScopeCheckDocument, expectRevision: number, withSnapshot: boolean) => {
      const base = fixture!.observe(REMOTE_PROJECT, expectRevision);
      return {
        ...base,
        check,
        snapshot: withSnapshot
          ? { ...(base.snapshot as Record<string, unknown>), asOf: new Date(Date.parse(check.checkedAt) - 5_000).toISOString() }
          : null,
      };
    };

    expect(sandbox.bind(positive()).exitCode).toBe(0);
    expect(sandbox.init().exitCode).toBe(0);
    expect(sandbox.observe(submission(positive(), 0, true)).data).toMatchObject({ revision: 1, completeness: "complete" });

    const operation = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    expect(sandbox.runJson([...REMOTE, "adopt-issue", "--harness", harness, "--issue", FIXTURE_ISSUE_ID, "--operation", operation, "--input", sandbox.writeJson("adopt", adoptionDocument(operation))]).data.state).toBe("enqueued");

    let revision = 1;
    const assertInvalidated = (expectedCode: string) => {
      expect(sandbox.status().data).toMatchObject({
        available: false, project: expect.objectContaining({ revision, completeness: "unavailable", code: expectedCode }),
      });
      const listed = sandbox.runJson(["issue", "list", "--harness", harness]);
      expect(listed.exitCode).toBe(1);
      expect(listed.code).toBe("remote.unavailable");
      expect(listed.data.total).toBeUndefined();
      const dispatched = sandbox.runJson([...REMOTE, "outbox-dispatch", "--harness", harness, "--operation", operation]);
      expect(dispatched.exitCode).toBe(1);
      expect(dispatched.code).toBe("remote.dispatch-refused");
      expect(dispatched.data.permit).toBeUndefined();
    };

    for (const [kind, code] of [
      ["denied", "remote.denied"],
      ["revoked", "remote.revoked"],
      ["scope-mismatch", "remote.scope-mismatch"],
      ["unsafe-fidelity", "remote.unsafe-fidelity"],
    ] as const) {
      const refused = sandbox.observe(submission(negative(kind), revision, false));
      expect(refused.exitCode).toBe(1);
      expect(refused.code).toBe(code);
      revision += 1;
      assertInvalidated(code);

      const restored = sandbox.observe(submission(positive(), revision, true));
      expect(restored.exitCode).toBe(0);
      revision += 1;
      expect(restored.data).toMatchObject({ revision, completeness: "complete" });
      expect(sandbox.runJson(["issue", "list", "--harness", harness]).data.providerIssues).toHaveLength(1);
    }

    const oversizeCheck = positive();
    const base = submission(oversizeCheck, revision, true);
    const snapshot = base.snapshot as Record<string, unknown>;
    const oversize = sandbox.observe({ ...base, snapshot: { ...snapshot, issues: [...(snapshot.issues as unknown[]), oversizeMarkedIssue(oversizeCheck.checkedAt)] } });
    expect(oversize.exitCode).toBe(1);
    expect(oversize.code).toBe("remote.unsafe-fidelity");
    revision += 1;
    assertInvalidated("remote.unsafe-fidelity");
    const blockedShow = sandbox.runJson([...REMOTE, "outbox-show", "--harness", harness, "--operation", operation]);
    expect(blockedShow.exitCode).toBe(0);
    expect(blockedShow.data).toMatchObject({ state: "enqueued", disclosure: "metadata", event: null });
  }, 60_000);

  test("the outbox settles a pre-send refusal, a lost response and an ambiguous lookup without provider access", () => {
    fixture = new RemoteCollaborationFixture("remote-outbox-recovery");
    const published = fixture.publish(1);
    const sandbox = fixture.sandbox("outbox");
    const harness = sandbox.harness;
    const guard = guardUnder(sandbox.dir);
    const { cli } = makeGuardedCli(sandbox, guard);
    const adopt = (operation: string, issueId: string) =>
      cli([...REMOTE, "adopt-issue", "--harness", harness, "--issue", issueId, "--operation", operation, "--input", sandbox.writeJson("adopt", adoptionDocument(operation))]);
    const dispatch = (operation: string) => cli([...REMOTE, "outbox-dispatch", "--harness", harness, "--operation", operation]);
    const show = (operation: string) => cli([...REMOTE, "outbox-show", "--harness", harness, "--operation", operation]);
    const receipt = (document: unknown) => cli([...REMOTE, "outbox-receipt", "--harness", harness, "--input", sandbox.writeJson("receipt", document)]);
    const reconcile = (document: unknown) => cli([...REMOTE, "outbox-reconcile", "--harness", harness, "--input", sandbox.writeJson("reconcile", document)]);

    expect(cli([...REMOTE, "bind", "--harness", harness, "--input", sandbox.writeJson("bind", {
      version: 1, selectorCommit: published.commit, generation: published.generation, checks: [fixture.verify()],
    })]).exitCode).toBe(0);
    expect(cli(["store", "init", "--harness", harness]).exitCode).toBe(0);
    expect(cli([...REMOTE, "observe", "--harness", harness, "--input", sandbox.writeJson("observe", fixture.observe(REMOTE_PROJECT, 0))]).exitCode).toBe(0);

    const refusedOperation = "11111111-1111-4111-8111-111111111111";
    expect(adopt(refusedOperation, FIXTURE_ISSUE_ID).data.state).toBe("enqueued");
    const permitOne = dispatch(refusedOperation).data.permit as unknown as OutboxPermit;
    const notSent: OutboxReceiptDocument = {
      version: 1, selectorCommit: published.commit, generation: published.generation, operationId: refusedOperation,
      attemptId: permitOne.attemptId, requestHash: permitOne.requestHash, observedAt: new Date().toISOString(),
      outcome: { kind: "not-sent", code: "host.pre-send-refusal" },
    };
    expect(receipt(notSent).data.state).toBe("unconfirmed");
    expect(dispatch(refusedOperation).data).toMatchObject({ kind: "state", state: "unconfirmed" });
    expect(dispatch(refusedOperation).data.permit).toBeUndefined();
    expect(cli([...REMOTE, "outbox-abandon", "--harness", harness, "--operation", refusedOperation, "--reason", "the host refused before sending"]).data.state).toBe("abandoned");
    expect(fixture.providerCalls).toEqual([]);

    const lostOperation = "22222222-2222-4222-8222-222222222222";
    expect(adopt(lostOperation, FIXTURE_ISSUE_ID).data.state).toBe("enqueued");
    const effect = fixture.send(dispatch(lostOperation).data.permit as unknown as OutboxPermit);
    const uncertain = receipt({ ...effect, observedAt: new Date().toISOString(), outcome: { kind: "unconfirmed", reason: "no-response" } });
    expect(uncertain.data).toMatchObject({ state: "unconfirmed", confirmed: null });
    const unique = fixture.lookup(show(lostOperation).data as unknown as OutboxIntent);
    expect(unique.outcome).toMatchObject({ kind: "confirmed" });
    expect(reconcile(unique).data.state).toBe("confirmed");
    expect(cli([...REMOTE, "status", "--harness", harness]).data).toMatchObject({
      available: false, project: expect.objectContaining({ completeness: "unavailable", code: "remote.effect-confirmed" }),
    });
    expect(cli(["issue", "list", "--harness", harness]).code).toBe("remote.unavailable");

    const project = cli([...REMOTE, "status", "--harness", harness]).data.project;
    const revision = typeof project === "object" && project !== null && "revision" in project ? project.revision : undefined;
    if (typeof revision !== "number") throw new Error("provider isolation: status reported no revision");
    fixture.setIssues([
      { issueId: FIXTURE_ISSUE_ID, title: "Observed native issue", status: "Todo", updatedAt: "2026-11-20T00:00:00.000Z" },
      { issueId: SECOND_ISSUE_ID, title: "Second native issue", status: "Todo", updatedAt: "2026-11-20T00:00:00.000Z" },
    ]);
    expect(cli([...REMOTE, "observe", "--harness", harness, "--input", sandbox.writeJson("observe", fixture.observe(REMOTE_PROJECT, revision))]).exitCode).toBe(0);

    const ambiguousOperation = "33333333-3333-4333-8333-333333333333";
    expect(adopt(ambiguousOperation, SECOND_ISSUE_ID).data.state).toBe("enqueued");
    const permitThree = dispatch(ambiguousOperation).data.permit as unknown as OutboxPermit;
    fixture.send(permitThree);
    fixture.send(permitThree);
    const ambiguous = fixture.lookup(show(ambiguousOperation).data as unknown as OutboxIntent);
    expect(ambiguous.outcome).toMatchObject({ kind: "unconfirmed", reason: "ambiguous" });
    expect(reconcile(ambiguous).data).toMatchObject({ state: "unconfirmed", confirmed: null });
    const blocked = dispatch(ambiguousOperation);
    expect(blocked.data).toMatchObject({ kind: "state", state: "unconfirmed" });
    expect(blocked.data.permit).toBeUndefined();

    expect(fixture.providerCalls).toEqual([
      { kind: "send", operationId: lostOperation },
      { kind: "lookup", operationId: lostOperation },
      { kind: "send", operationId: ambiguousOperation },
      { kind: "send", operationId: ambiguousOperation },
      { kind: "lookup", operationId: ambiguousOperation },
    ]);
    assertGuardClean(guard);
  }, 60_000);
});

function adoptionDocument(operation: string): unknown {
  return {
    version: 1,
    kind: "new",
    capture: {
      kind: "bug",
      severity: "high",
      impact: "Remote recovery is exercised at the shipped boundary.",
      acceptance: "The outbox settles the exact attempt or reports its true state.",
      sourceIdentity: `review:${operation}`,
      rootCauseKey: "remote.outbox.recovery",
      acceptanceKey: "remote.outbox.recovery.settled",
      occurrenceKey: `occurrence-${operation}`,
      sourceKind: "review",
      location: "remote-provider-isolation.test.ts",
      observedBehavior: "An uncertain attempt is reconciled under its original binding.",
      evidence: ["controlled host fixture"],
      discoveredAt: new Date().toISOString(),
    },
  };
}
