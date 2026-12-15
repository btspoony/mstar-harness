/**
 * project.test.ts — `mstar project bind` / `project show`
 * (binding-config plan Task 5): the correspondence verb, its named refusals
 * and its help text.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { registerProject } from "@mstar-harness/engine/collaboration";
import { initializeCollaborationStore, initializeStore, openCollaborationStore, readCollaborationAuthority, resolveCollaborationLocation, writeCollaborationBinding } from "@mstar-harness/engine/kernel";
import { getCommandDefinitions } from "../src/index.js";
import type { CommandEffects, InvocationContext } from "../src/types.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const LINEAR_BLOCK = "[linear]\nenabled=true\nmode=mirror\nworkspace=acme\nteam=eng\n";

/** A repo root with a `.mstarc` connection block and a registered project. */
async function repo(mstarc: string | null, projects: string[] = ["proj-a"]): Promise<InvocationContext> {
  const root = mkdtempSync(path.join(os.tmpdir(), "commands-project-"));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  const harness = path.join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const collaboration = `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`;
  writeFileSync(path.join(root, ".mstarc"), mstarc === null ? collaboration : `${mstarc}${collaboration}`);
  await (await initializeStore({ harnessDir: harness })).close();
  const location = resolveCollaborationLocation({ harnessDir: harness });
  await initializeCollaborationStore(location);
  const lane = new DatabaseSync(location.dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
  } finally {
    lane.close();
  }
  writeCollaborationBinding({ harnessDir: harness }, await readCollaborationAuthority({ harnessDir: harness }));
  for (const id of projects) {
    await registerProject({ harnessDir: harness }, { projectId: id, title: `Project ${id}` }, { operationId: `register-${id}` });
  }
  if (mstarc === null) rmSync(path.join(root, ".mstarc"), { force: true });
  const effects: CommandEffects = {
    async readInput() { return ""; },
    async spawn() { throw new Error("not used"); },
    async startDashboard() { throw new Error("not used"); },
    async openBrowser() { throw new Error("not used"); },
  };
  return {
    cwd: root,
    controlRoot: harness,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects,
  };
}

function definition(id: string) {
  const found = getCommandDefinitions().find((item) => item.id === id);
  if (found === undefined) throw new Error(`missing command definition: ${id}`);
  return found;
}

const bind = (input: Record<string, unknown>, context: InvocationContext) => definition("project.bind").execute(input, context);

/** The refusal's recovery text lives on the envelope details. */
function recoveryOf(envelope: { details?: Record<string, unknown> }): string {
  const recovery = envelope.details?.recovery;
  return typeof recovery === "string" ? recovery : "";
}

describe("mstar project bind", () => {
  test("binds and reads back the correspondence; workspace/team come from .mstarc", async () => {
    const context = await repo(LINEAR_BLOCK);
    const bound = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    expect(bound.status).toBe("ok");
    expect(bound.data).toMatchObject({ projectId: "proj-a", provider: "linear", remoteProject: "Team Roadmap", changed: true });

    const shown = await definition("project.show").execute({ project: "proj-a" }, context);
    expect(shown.status).toBe("ok");
    expect(shown.data).toMatchObject({
      kind: "bound",
      binding: { projectId: "proj-a", provider: "linear", workspace: "acme", team: "eng", remoteProject: "Team Roadmap" },
    });
  });

  test("an unbound project answers the named absence", async () => {
    const context = await repo(LINEAR_BLOCK);
    const shown = await definition("project.show").execute({ project: "proj-a" }, context);
    expect(shown.data).toMatchObject({ kind: "absent", code: "linear.binding-absent" });
  });

  test("the identical pair is a no-op success, not a refusal", async () => {
    const context = await repo(LINEAR_BLOCK);
    await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    const again = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-2" }, context);
    expect(again.status).toBe("ok");
    expect(again.data).toMatchObject({ changed: false });
  });

  test("linear.provider-disabled — the provider is not enabled in .mstarc", async () => {
    for (const mstarc of [null, "[linear]\nenabled=false\nmode=mirror\nworkspace=acme\nteam=eng\n"]) {
      const context = await repo(mstarc);
      const refused = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
      expect(refused.status).toBe("refused");
      expect(refused.code).toBe("linear.provider-disabled");
      expect(recoveryOf(refused)).toContain("enabled=true");
    }
  });

  test("vocabulary: a disabled block says so in words, under linear.provider-disabled", async () => {
    const context = await repo("[linear]\nenabled=false\nmode=mirror\nworkspace=acme\nteam=eng\n");
    const refused = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    expect(refused.code).toBe("linear.provider-disabled");
    expect(refused.message).toContain("enabled is not true");
    expect(refused.message).not.toContain("linear.binding-absent");
  });

  test("linear.provider-disabled — a provider other than linear is not supported", async () => {
    const context = await repo(LINEAR_BLOCK);
    const refused = await bind({ project: "proj-a", provider: "jira", remoteProject: "X", operation: "op-1" }, context);
    expect(refused.code).toBe("linear.provider-disabled");
    expect(refused.message).toContain('"jira"');
  });

  test("linear.project-unregistered — the project has no collaboration identity row", async () => {
    const context = await repo(LINEAR_BLOCK, []);
    const refused = await bind({ project: "ghost", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("linear.project-unregistered");
    expect(recoveryOf(refused)).toContain("mstar project register");
  });

  test("linear.rebind-refused — the project already mirrors a different remote project", async () => {
    const context = await repo(LINEAR_BLOCK);
    await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    const refused = await bind({ project: "proj-a", provider: "linear", remoteProject: "Other Roadmap", operation: "op-2" }, context);
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("linear.rebind-refused");
    expect(recoveryOf(refused)).toContain("project show");
  });

  test("an invalid .mstarc [linear] block refuses with its own name and a recovery", async () => {
    const context = await repo("[linear]\nenabled=true\nmode=yaml\nworkspace=acme\nteam=eng\n");
    const refused = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    expect(refused.code).toBe("linear.mode-refused");
    expect(recoveryOf(refused)).toContain("mode=mirror");
  });

  test("usage: every required flag is named, and workspace/team are never flags", async () => {
    const options = definition("project.bind").cli?.options ?? [];
    const flags = options.map((option) => option.flags);
    expect(flags).toContain("--project <id>");
    expect(flags).toContain("--provider <name>");
    expect(flags).toContain("--remote-project <name-or-id>");
    expect(flags).toContain("--operation <id>");
    expect(flags.some((flag) => /workspace|team/i.test(flag))).toBe(false);

    const context = await repo(LINEAR_BLOCK);
    const missing = await bind({ project: "proj-a", provider: "linear", operation: "op-1" }, context);
    expect(missing.status).toBe("usage");
    expect(missing.code).toBe("usage");
    expect(missing.message).toContain("--remote-project");
    expect(recoveryOf(missing)).toContain("mstar project bind");
  });

  test("project.conflict — registering an existing project id with a different identity is refused", async () => {
    const context = await repo(LINEAR_BLOCK);
    const refused = await definition("project.register").execute(
      { project: "proj-a", title: "Different title", operation: "op-conflict" },
      context,
    );
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("project.conflict");
  });

  test("the verb writes only the binding row and never touches issue rows", async () => {
    const context = await repo(LINEAR_BLOCK);
    const before = await issueCounts(context.controlRoot);
    await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    expect(await issueCounts(context.controlRoot)).toEqual(before);
    const handle = await openCollaborationStore({ harnessDir: context.controlRoot }, "read");
    try {
      expect((handle.db.prepare("select count(*) as n from project_bindings").get() as { n: number }).n).toBe(1);
    } finally {
      handle.close();
    }
  });
});

async function issueCounts(harnessDir: string): Promise<Record<string, number>> {
  const { openStore } = await import("@mstar-harness/engine/kernel");
  const handle = await openStore({ harnessDir }, "read");
  try {
    const out: Record<string, number> = {};
    for (const table of ["issues", "issue_transitions", "issue_occurrences", "issue_sync_state", "sync_cursor"]) {
      const exists = handle.db.prepare("select name from sqlite_master where type='table' and name=?").get(table);
      if (exists === undefined) continue;
      out[table] = (handle.db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
    }
    return out;
  } finally {
    handle.close();
  }
}

describe("QC fix wave", () => {
  test("F4: a parent directory's .mstarc is never inherited — the repo's own config is the authority", async () => {
    const parent = mkdtempSync(path.join(os.tmpdir(), "commands-project-parent-"));
    roots.push(parent);
    // The PARENT carries a complete connection block this repo does not have.
    writeFileSync(path.join(parent, ".mstarc"), "[linear]\nenabled=true\nmode=mirror\nworkspace=other-repo\nteam=other-team\n");
    const root = path.join(parent, "repo");
    mkdirSync(root, { recursive: true });
    const harness = path.join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
    writeFileSync(
      path.join(root, ".mstarc"),
      `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
    );
    await (await initializeStore({ harnessDir: harness })).close();
    await ensureCollaborationAuthority({ harnessDir: harness });
    await registerProject({ harnessDir: harness }, { projectId: "proj-a", title: "Project A" }, { operationId: "register-proj-a" });
    rmSync(path.join(root, ".mstarc"), { force: true });
    const context: InvocationContext = {
      cwd: root,
      controlRoot: harness,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        async readInput() { return ""; },
        async spawn() { throw new Error("not used"); },
        async startDashboard() { throw new Error("not used"); },
        async openBrowser() { throw new Error("not used"); },
      },
    };
    const refused = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("linear.provider-disabled");
    expect(refused.message).toContain("no .mstarc at the repo root");
    expect(refused.message).toContain("never inherited");
    expect(refused.message).not.toContain("other-repo");
    // Vocabulary sync: one code per envelope — the absence is described inside
    // a `linear.provider-disabled` refusal, not labelled with the other code.
    expect(refused.message).not.toContain("linear.binding-absent");
  });

  test("F8: common boolean spellings are accepted; an unreadable value is refused by name", async () => {
    for (const spelling of ["TRUE", "1", "yes", "On"]) {
      const context = await repo(`[linear]\nenabled=${spelling}\nmode=mirror\nworkspace=acme\nteam=eng\n`);
      const bound = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: `op-${spelling}` }, context);
      expect([spelling, bound.status]).toEqual([spelling, "ok"]);
    }
    for (const spelling of ["false", "0", "no", "off"]) {
      const context = await repo(`[linear]\nenabled=${spelling}\nmode=mirror\nworkspace=acme\nteam=eng\n`);
      const refused = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: `op-${spelling}` }, context);
      expect([spelling, refused.code]).toEqual([spelling, "linear.provider-disabled"]);
    }
    const context = await repo("[linear]\nenabled=maybe\nmode=mirror\nworkspace=acme\nteam=eng\n");
    const refused = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-x" }, context);
    expect(refused.code).toBe("linear.binding-invalid");
    expect(refused.message).toContain('enabled="maybe"');
    expect(recoveryOf(refused)).toContain("true/1/yes/on");
  });

  test("F5: project binding is collaboration-only and never opens a disposable execution store", async () => {
    const context = await repo(LINEAR_BLOCK);
    // An execution generation this build cannot read, beside the collaboration
    // authority. Project binding owns collaboration state only.
    // see packages/engine/src/kernel/store-db.ts
    const { openStore } = await import("@mstar-harness/engine/kernel");
    const handle = await openStore({ harnessDir: context.controlRoot }, "write");
    try {
      handle.db.prepare("insert into schema_version(version, name, checksum, applied_at) values (999, 'future', 'x', 'now')").run();
    } finally {
      handle.close();
    }
    await expect(openStore({ harnessDir: context.controlRoot }, "read")).rejects.toMatchObject({
      code: "store.schema-unsupported",
    });

    const bound = await bind({ project: "proj-a", provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" }, context);
    expect(bound.status).toBe("ok");

    // The refused execution store was never opened, repaired or rewritten.
    // see packages/commands/src/families/project.ts
    const raw = new DatabaseSync(path.join(context.controlRoot, "store.db"));
    try {
      expect(raw.prepare("select name from schema_version where version = 999").get()).toEqual({ name: "future" });
      expect(raw.prepare("select count(*) as n from schema_version").get()).toEqual({ n: 2 });
    } finally {
      raw.close();
    }
  });
});

describe("project family definitions", () => {
  test("every project verb is registered with effects and descriptions", () => {
    const ids = getCommandDefinitions().map((item) => item.id).filter((id) => id.startsWith("project."));
    expect(ids.sort()).toEqual(["project.bind", "project.register", "project.show", "project.update"]);
    expect(definition("project.bind").effects).toEqual(["write"]);
    expect(definition("project.register").effects).toEqual(["write"]);
    expect(definition("project.update").effects).toEqual(["write"]);
    expect(definition("project.show").effects).toEqual(["read"]);
    expect(definition("project.bind").description).toContain("mirrors");
    expect(definition("project.register").description).toContain("projects authority");
    expect(definition("project.update").description).toContain("lifecycle");
    expect(definition("project.bind").cli?.path).toEqual(["project", "bind"]);
    expect(definition("project.register").cli?.path).toEqual(["project", "register"]);
    expect(definition("project.update").cli?.path).toEqual(["project", "update"]);
    expect(definition("project.show").cli?.path).toEqual(["project", "show"]);
  });
});
