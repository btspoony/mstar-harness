import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { InvocationContext } from "../src/types.js";

const REPO_SKILLS = path.resolve(import.meta.dir, "../../..", "skills");
const corpusReady = existsSync(path.join(REPO_SKILLS, "mstar-roles", "SKILL.md"));
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function tempRoot(): string {
  const root = mkdtempSync(path.join(osNamespace.tmpdir(), "roles-corpus-"));
  roots.push(root);
  return root;
}
function definition(id: string) {
  const found = getCommandDefinitions().find((item) => item.id === id);
  if (!found) throw new Error(`Missing command definition: ${id}`);
  return found;
}
function context(cwd: string): InvocationContext {
  return {
    cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(request) { return { exitCode: 127, signal: null, stdout: "", stderr: `command unavailable: ${request.argv[0]}` }; },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}
// see packages/commands/test/roles-corpus.test.ts "Codex keeps serving the installed corpus" — Bun caches os.homedir(), so the dynamic import and mock must be registered before the command graph loads.
const osNamespace = await import("node:os");
const defaultFakeHome = mkdtempSync(path.join(osNamespace.tmpdir(), "roles-corpus-home-"));
afterAll(() => { rmSync(defaultFakeHome, { recursive: true, force: true }); });
let fakeHome = defaultFakeHome;
mock.module("node:os", () => ({ ...osNamespace, homedir: () => fakeHome }));
const { getCommandDefinitions } = await import("../src/index.js");

const HOST_INSTALLS = [
  ["omp", path.join(".omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills")],
  ["opencode", path.join("node_modules", "@mstar-harness", "opencode-v2", "harness-skills")],
  ["dsh", path.join("node_modules", "@mstar-harness", "dsh", "harness-skills")],
] as const;
const copySkills = (target: string): void => {
  mkdirSync(target, { recursive: true });
  cpSync(REPO_SKILLS, target, { recursive: true });
};
const directCorpus = async (
  project: string,
  host: string,
): Promise<{ rolesDir: string; skillsRoot: string; source: string }> => {
  const result = await definition("roles.direct").execute({ role: "code-reviewer", host }, context(project));
  if (result.status !== "ok") throw new Error(`roles.direct refused for ${host}: ${JSON.stringify(result)}`);
  const data = result.data as { corpus: { rolesDir: string; skillsRoot: string; source: string } };
  return data.corpus;
};

test.skipIf(!corpusReady)("a named host serves a complete checkout corpus over its own install", async () => {
  const previousBundled = process.env["DSH_BUNDLED_SKILL_DIR"];
  try {
    for (const [host, installed] of HOST_INSTALLS) {
      const project = path.join(tempRoot(), "project");
      copySkills(path.join(project, "skills"));
      copySkills(path.join(project, installed));
      process.env["DSH_BUNDLED_SKILL_DIR"] = path.join(project, installed);
      expect(await directCorpus(project, host)).toEqual({
        rolesDir: path.join(project, "skills", "mstar-roles"),
        skillsRoot: path.join(project, "skills"),
        source: `host:${host}:checkout`,
      });
    }
  } finally {
    if (previousBundled === undefined) delete process.env["DSH_BUNDLED_SKILL_DIR"];
    else process.env["DSH_BUNDLED_SKILL_DIR"] = previousBundled;
  }
});

test.skipIf(!corpusReady)("a named host serves its install, labelled, when the invocation directory holds no checkout", async () => {
  const previousBundled = process.env["DSH_BUNDLED_SKILL_DIR"];
  try {
    for (const [host, installed] of HOST_INSTALLS) {
      const project = path.join(tempRoot(), "project");
      copySkills(path.join(project, installed));
      process.env["DSH_BUNDLED_SKILL_DIR"] = path.join(project, installed);
      expect(await directCorpus(project, host)).toEqual({
        rolesDir: path.join(project, installed, "mstar-roles"),
        skillsRoot: path.join(project, installed),
        source: `host:${host}:installed`,
      });
    }
  } finally {
    if (previousBundled === undefined) delete process.env["DSH_BUNDLED_SKILL_DIR"];
    else process.env["DSH_BUNDLED_SKILL_DIR"] = previousBundled;
  }
});

test.skipIf(!corpusReady)("a named host falls back when the checkout lacks a selected target", async () => {
  const previousBundled = process.env["DSH_BUNDLED_SKILL_DIR"];
  try {
    for (const [host, installed] of HOST_INSTALLS) {
      const project = path.join(tempRoot(), "project");
      const checkout = path.join(project, "skills");
      copySkills(checkout);
      copySkills(path.join(project, installed));
      process.env["DSH_BUNDLED_SKILL_DIR"] = path.join(project, installed);
      rmSync(path.join(checkout, "mstar-roles", "references", "_shared", "leaf-executor-core.md"));
      expect(await directCorpus(project, host)).toEqual({
        rolesDir: path.join(project, installed, "mstar-roles"),
        skillsRoot: path.join(project, installed),
        source: `host:${host}:installed`,
      });
    }
  } finally {
    if (previousBundled === undefined) delete process.env["DSH_BUNDLED_SKILL_DIR"];
    else process.env["DSH_BUNDLED_SKILL_DIR"] = previousBundled;
  }
});

test.skipIf(!corpusReady)("a named host keeps the checkout refusal when its install cannot serve the selection", async () => {
  const previousBundled = process.env["DSH_BUNDLED_SKILL_DIR"];
  try {
    for (const [host, installed] of HOST_INSTALLS) {
      const project = path.join(tempRoot(), "project");
      const checkout = path.join(project, "skills");
      copySkills(checkout);
      copySkills(path.join(project, installed));
      process.env["DSH_BUNDLED_SKILL_DIR"] = path.join(project, installed);
      rmSync(path.join(checkout, "mstar-roles", "references", "_shared", "leaf-executor-core.md"));
      rmSync(path.join(project, installed, "mstar-roles", "references", "_shared", "leaf-executor-core.md"));
      const result = await definition("roles.direct").execute({ role: "code-reviewer", host }, context(project));
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result)).toContain("roles.closure.target.unknown");
    }
  } finally {
    if (previousBundled === undefined) delete process.env["DSH_BUNDLED_SKILL_DIR"];
    else process.env["DSH_BUNDLED_SKILL_DIR"] = previousBundled;
  }
});

test.skipIf(!corpusReady)("hostless resolution falls back when the checkout lacks the shared leaf identity core", async () => {
  const home = path.join(tempRoot(), "home");
  const installed = path.join(home, ".cursor", "plugins", "local", "morning-star-harness", "skills");
  copySkills(installed);
  const project = path.join(tempRoot(), "project");
  const checkout = path.join(project, "skills");
  copySkills(checkout);
  rmSync(path.join(checkout, "mstar-roles", "references", "_shared", "leaf-executor-core.md"));
  const previousHome = fakeHome;
  fakeHome = home;
  try {
    const result = await definition("roles.direct").execute({ role: "code-reviewer" }, context(project));
    expect(result.status).toBe("ok");
    expect(result.data).toMatchObject({
      corpus: {
        rolesDir: path.join(installed, "mstar-roles"),
        skillsRoot: installed,
        source: "installed",
      },
    });
  } finally {
    fakeHome = previousHome;
  }
});

test.skipIf(!corpusReady)("Codex keeps serving the installed corpus when the checkout holds only the hub", async () => {
  const home = path.join(tempRoot(), "home");
  const installed = path.join(home, ".mstar", "harness", "skills");
  copySkills(installed);
  const project = path.join(tempRoot(), "project");
  mkdirSync(path.join(project, "skills", "mstar-roles"), { recursive: true });
  writeFileSync(path.join(project, "skills", "mstar-roles", "SKILL.md"), "# partial checkout\n");
  const previousHome = fakeHome;
  fakeHome = home;
  try {
    expect(await directCorpus(project, "codex")).toEqual({
      rolesDir: path.join(installed, "mstar-roles"),
      skillsRoot: installed,
      source: "host:codex:installed",
    });
  } finally {
    fakeHome = previousHome;
  }
});
