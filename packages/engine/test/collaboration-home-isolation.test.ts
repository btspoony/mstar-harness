import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  collaborationHome,
  collaborationLocationOfRepoKey,
  resolveCollaborationLocation,
} from "../src/kernel/collaboration-identity.js";
import {
  initializeCollaborationStore,
  writeCollaborationBinding,
} from "../src/kernel/collaboration-store.js";

const tempDirs: string[] = [];
let tempRoot = "";
let previousCollaborationHome: string | undefined;

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-collab-home-")));
  tempDirs.push(tempRoot);
  previousCollaborationHome = process.env.MSTAR_COLLABORATION_HOME;
});

afterEach(() => {
  if (previousCollaborationHome === undefined) delete process.env.MSTAR_COLLABORATION_HOME;
  else process.env.MSTAR_COLLABORATION_HOME = previousCollaborationHome;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("MSTAR_COLLABORATION_HOME isolation", () => {
  test("isolates collaboration.db writes away from homedir()/.mstar/repos", async () => {
    const collabHome = path.join(tempRoot, "isolated-home");
    process.env.MSTAR_COLLABORATION_HOME = collabHome;
    expect(collaborationHome()).toBe(collabHome);

    const checkoutRoot = path.join(tempRoot, "repo");
    mkdirSync(checkoutRoot, { recursive: true });
    const origin = "https://github.com/acme/isolation.git";
    execFileSync("git", ["init", "-q"], { cwd: checkoutRoot, stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["remote", "add", "origin", origin], { cwd: checkoutRoot });
    execFileSync("git", ["config", `url.${checkoutRoot}.insteadOf`, origin], { cwd: checkoutRoot });
    writeFileSync(path.join(checkoutRoot, ".mstarc"), "[collaboration]\nmode=local\n");

    const context = { harnessDir: path.join(checkoutRoot, ".mstar") };
    mkdirSync(context.harnessDir, { recursive: true });
    const location = resolveCollaborationLocation(context);
    const homeRepoPath = path.join(homedir(), ".mstar", "repos", "github.com", "acme", "isolation", "collaboration.db");
    expect(location.dbPath).toStartWith(collabHome);
    expect(location.dbPath).not.toBe(homeRepoPath);
    expect(collaborationLocationOfRepoKey(location.repoKey, "local").dbPath).toStartWith(collabHome);

    await initializeCollaborationStore(location);
    const db = new DatabaseSync(location.dbPath);
    let storeId = "";
    let epoch = 0;
    try {
      db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
      const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
        | { store_id?: unknown; authority_epoch?: unknown }
        | undefined;
      if (typeof row?.store_id === "string") storeId = row.store_id;
      if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
    } finally {
      db.close();
    }
    writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
    expect(existsSync(location.dbPath)).toBe(true);
    expect(location.dbPath.startsWith(path.join(collabHome, ".mstar", "repos"))).toBe(true);
  }, 60_000);
});
