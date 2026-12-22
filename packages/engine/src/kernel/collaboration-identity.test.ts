import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";


import {
  assertSelectionUnchanged,
  clearSelectorObservation,
  collaborationLocationOfRepoKey,
  CollaborationIdentityError,
  DECLARED_COLLABORATION_SCHEMA_VERSION,
  resolveCollaborationLocation,
} from "./collaboration-identity.js";
import {
  assertControlCheckoutScope,
  COLLABORATION_MIGRATIONS,
  initializeCollaborationStore,
  initializeRemoteCacheStore,
  openCollaborationStore,
  readCollaborationBinding,
  writeRemoteCollaborationBinding,
  withCollaborationWrite,
} from "./collaboration-store.js";
import { parseMstarc } from "./mstarc.js";
import { ensureCollaborationAuthority } from "../application/store-activation.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-collab-identity-")));
const HOME = join(ROOT, "home");
mkdirSync(HOME);

let homeSpy: { mockRestore(): void } | undefined;

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockReturnValue(HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

let sequence = 0;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const EMPTY_ORIGIN = join(ROOT, `empty-origin-${sequence++}.git`);
git(ROOT, "init", "-q", "--bare", EMPTY_ORIGIN);

function makeRepo(origin?: string | readonly string[], mstarc?: string, routed = true): string {
  const dir = join(ROOT, `repo-${sequence++}`);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "config", "user.name", "Collaboration Identity Test");
  git(dir, "config", "user.email", "identity@example.test");
  if (origin !== undefined) {
    for (const url of typeof origin === "string" ? [origin] : origin) {
      git(dir, "config", "--add", "remote.origin.url", url);
      if (routed) git(dir, "config", `url.${EMPTY_ORIGIN}.insteadOf`, url);
    }
  }
  if (mstarc !== undefined) writeFileSync(join(dir, ".mstarc"), mstarc);
  return dir;
}

function contextAt(root: string) {
  return { harnessDir: join(root, ".mstar"), checkoutRoot: root };
}

function resolveAt(root: string) {
  return resolveCollaborationLocation(contextAt(root), { userHome: HOME });
}

function activateStaged(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
  } finally {
    db.close();
  }
}

type Refusal = Readonly<{ code: string; message: string; recovery: string | undefined }>;

function refusal(run: () => unknown): Refusal {
  try {
    run();
  } catch (error) {
    if (error instanceof CollaborationIdentityError) {
      return { code: error.code, message: error.message, recovery: error.recovery };
    }
    throw error;
  }
  throw new Error("expected a collaboration identity refusal");
}

describe("collaboration identity", () => {
  test("equivalent ssh scp https and default-port origins resolve to one repository", () => {
    const spellings = [
      "https://github.com/Octocat/Hello-World.git",
      "https://github.com/Octocat/Hello-World",
      "https://github.com:443/Octocat/Hello-World.git/",
      "git@github.com:Octocat/Hello-World.git",
      "ssh://git@github.com/Octocat/Hello-World.git",
      "ssh://git@github.com:22/Octocat/Hello-World",
      "http://github.com:80/Octocat/Hello-World.git",
    ];
    const locations = spellings.map((origin) => resolveAt(makeRepo(origin, "[collaboration]\nmode=local\n")));
    for (const location of locations) {
      expect(location.repoKey).toBe("github.com/octocat/hello-world");
      expect(location.mode).toBe("local");
      expect(location.dbPath).toBe(join(HOME, ".mstar", "repos", "github.com", "octocat", "hello-world", "collaboration.db"));
    }
  });

  test("nondefault port host fork and path case stay isolated", () => {
    const port = resolveAt(makeRepo("ssh://git@git.example.com:2222/team/repo.git", "[collaboration]\nmode=local\n"));
    const noPort = resolveAt(makeRepo("ssh://git@git.example.com/team/repo.git", "[collaboration]\nmode=local\n"));
    const otherHost = resolveAt(makeRepo("https://gitlab.example.com/team/repo.git", "[collaboration]\nmode=local\n"));
    const fork = resolveAt(makeRepo("https://git.example.com/fork/repo.git", "[collaboration]\nmode=local\n"));
    const upper = resolveAt(makeRepo("https://git.example.com/Team/Repo.git", "[collaboration]\nmode=local\n"));

    expect(port.repoKey).toContain("git.example.com~2222");
    for (const location of [noPort, otherHost, fork, upper]) {
      expect(location.repoKey).not.toBe(port.repoKey);
      expect(location.dbPath).not.toBe(port.dbPath);
    }
    expect(new Set([noPort.dbPath, otherHost.dbPath, fork.dbPath]).size).toBe(3);
  });

  test("nested owner segments are preserved", () => {
    const location = resolveAt(makeRepo("https://gitlab.example.com/group/sub/repo.git", "[collaboration]\nmode=mirror\n"));
    expect(location.repoKey).toBe("gitlab.example.com/group/sub/repo");
    expect(location.dbPath).toBe(
      join(HOME, ".mstar", "repos", "gitlab.example.com", "group", "sub", "repo", "collaboration.db"),
    );
    expect(location.mode).toBe("mirror");
  });

  test("filesystem keys stay case-safe on case-insensitive filesystems", () => {
    const upper = resolveAt(makeRepo("https://git.example.com/Team/Repo.git", "[collaboration]\nmode=local\n"));
    const lower = resolveAt(makeRepo("https://git.example.com/team/repo.git", "[collaboration]\nmode=local\n"));
    expect(upper.repoKey).toBe("git.example.com/Team/Repo");
    expect(lower.repoKey).toBe("git.example.com/team/repo");
    expect(upper.dbPath).not.toBe(lower.dbPath);
    const relative = upper.dbPath.slice(join(HOME, ".mstar", "repos").length);
    expect(relative).not.toMatch(/[A-Z]/);
  });

  test("a linked worktree reads the main checkout config and origin", () => {
    const main = makeRepo("git@github.com:acme/widgets.git", "[collaboration]\nmode=mirror\n");
    git(main, "commit", "-qm", "empty", "--allow-empty");
    const worktree = join(ROOT, `worktree-${sequence++}`);
    git(main, "worktree", "add", worktree, "-b", `side-${sequence}`);
    expect(existsSync(join(worktree, ".mstarc"))).toBe(false);

    const location = resolveAt(worktree);
    expect(location.repoKey).toBe("github.com/acme/widgets");
    expect(location.mode).toBe("mirror");
    expect(location.dbPath).toBe(resolveAt(main).dbPath);
  });

  test("an origin-less repository needs an explicit repo id", () => {
    const missing = refusal(() => resolveAt(makeRepo(undefined, "[collaboration]\nmode=local\n")));
    expect(missing.code).toBe("collaboration.repo-identity-unresolved");
    expect(missing.message).toContain("repo_id");

    const location = resolveAt(makeRepo(undefined, "[collaboration]\nmode=local\nrepo_id=team-repo\n"));
    expect(location.repoKey).toBe("id:team-repo");
    expect(location.dbPath).toBe(join(HOME, ".mstar", "repos", "_id", "team-repo", "collaboration.db"));
  });

  test("a valid origin takes precedence over a valid repo id", () => {
    const location = resolveAt(makeRepo("https://github.com/acme/widgets.git", "[collaboration]\nmode=local\nrepo_id=other\n"));
    expect(location.repoKey).toBe("github.com/acme/widgets");
  });

  test("unsafe origins and ids are named refusals", () => {
    const unsafe = [
      "https://github.com/acme/widgets.git?ref=main",
      "https://github.com/acme/widgets.git#readme",
      "https://github.com/acme%2Fwidgets/nested.git",
      "/local/path/to/repo",
      "file:///local/path/to/repo",
      "https://github.com/onlyone",
    ];
    for (const origin of unsafe) {
      const result = refusal(() => resolveAt(makeRepo(origin, "[collaboration]\nmode=local\n")));
      expect(result.code).toBe("collaboration.repo-identity-unresolved");
    }

    const withId = refusal(() => resolveAt(makeRepo("/local/path/to/repo", "[collaboration]\nmode=local\nrepo_id=team-repo\n")));
    expect(withId.code).toBe("collaboration.repo-identity-unresolved");

    for (const repoId of ["Team_Repo", "-leading", "a/b", "x".repeat(129)]) {
      const result = refusal(() => resolveAt(makeRepo(undefined, `[collaboration]\nmode=local\nrepo_id=${repoId}\n`)));
      expect(result.code).toBe("collaboration.repo-identity-unresolved");
      expect(result.message).toContain("repo_id");
    }
  });

  test("credentials are never emitted", () => {
    const location = resolveAt(makeRepo("https://user:secret-token@github.com/acme/widgets.git", "[collaboration]\nmode=local\n"));
    expect(location.repoKey).toBe("github.com/acme/widgets");
    expect(location.dbPath).not.toContain("secret-token");
    expect(location.dbPath).not.toContain("user");
  });

  test("ambiguous and unreadable git are refusals", () => {
    const ambiguous = refusal(() =>
      resolveAt(
        makeRepo(["https://github.com/acme/widgets.git", "https://github.com/acme/other.git"], "[collaboration]\nmode=local\n"),
      ),
    );
    expect(ambiguous.code).toBe("collaboration.repo-identity-unresolved");
    expect(ambiguous.message.toLowerCase()).toContain("origin");

    const broken = join(ROOT, `broken-${sequence++}`);
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, ".git"), "garbage\n");
    const unreadable = refusal(() => resolveAt(broken));
    expect(unreadable.code).toBe("collaboration.repo-identity-unresolved");

    const plain = join(ROOT, `plain-${sequence++}`);
    mkdirSync(plain, { recursive: true });
    expect(refusal(() => resolveAt(plain)).code).toBe("collaboration.repo-identity-unresolved");
  });

  test("an absent mode defaults to local while empty, invalid and remote selections are checked", () => {
    const origin = "https://github.com/acme/widgets.git";
    const absent = resolveAt(makeRepo(origin));
    expect(absent.mode).toBe("local");
    expect(absent.dbPath).toBe(join(HOME, ".mstar", "repos", "github.com", "acme", "widgets", "collaboration.db"));
    expect(resolveAt(makeRepo(origin, "[collaboration]\n")).mode).toBe("local");

    const empty = refusal(() => resolveAt(makeRepo(origin, "[collaboration]\nmode=\n")));
    expect(empty.code).toBe("collaboration.mode-required");

    const invalid = refusal(() => resolveAt(makeRepo(origin, "[collaboration]\nmode=server\n")));
    expect(invalid.code).toBe("collaboration.mode-invalid");

    const unreachable = refusal(() =>
      resolveAt(makeRepo("ssh://git@127.0.0.1:1/acme/widgets.git", "[collaboration]\nmode=remote\n")),
    );
    expect(unreachable.code).toBe("remote.selector-unavailable");
    const originless = refusal(() => resolveAt(makeRepo(undefined, "[collaboration]\nmode=remote\nrepo_id=fixture\n")));
    expect(originless.code).toBe("remote.selector-unavailable");

    expect(resolveAt(makeRepo(origin, "[collaboration]\nmode=local\n")).mode).toBe("local");
    expect(resolveAt(makeRepo(origin, "[collaboration]\nmode=mirror\n")).mode).toBe("mirror");
  });

  test("scp hosts must be safe DNS names and leave the port delimiter to URLs", () => {
    for (const origin of ["git@..:team/repo.git", "git@team..:repo.git", "git@git.example.com~2222:team/repo.git"]) {
      const result = refusal(() => resolveAt(makeRepo(origin, "[collaboration]\nmode=local\n")));
      expect(result.code).toBe("collaboration.repo-identity-unresolved");
    }
    const dotted = resolveAt(makeRepo("git@Git.Example.com.:team/repo.git", "[collaboration]\nmode=local\n"));
    expect(dotted.repoKey).toBe("git.example.com/team/repo");
    const ported = resolveAt(makeRepo("ssh://git@git.example.com:2222/team/repo.git", "[collaboration]\nmode=local\n"));
    expect(ported.repoKey).toBe("git.example.com~2222/team/repo");
  });

  test("dot segments are refused before URL normalization", () => {
    for (const origin of [
      "https://git.example.com/a/../team/repo.git",
      "https://git.example.com/a/%2e%2e/team/repo.git",
      "https://git.example.com/%2E/team/repo.git",
      "git@git.example.com:a/../team/repo.git",
      "https://git.example.com/a\\..\\team/repo.git",
      "https://git.example.com\\..\\team/repo.git",
    ]) {
      const result = refusal(() => resolveAt(makeRepo(origin, "[collaboration]\nmode=local\n")));
      expect(result.code).toBe("collaboration.repo-identity-unresolved");
    }
    const dotted = resolveAt(makeRepo("https://git.example.com/team/my.repo.git", "[collaboration]\nmode=local\n"));
    expect(dotted.repoKey).toBe("git.example.com/team/my.repo");
  });

  test("a configured empty origin is refused, never treated as origin-less", () => {
    const blank = makeRepo(undefined, "[collaboration]\nmode=local\n");
    git(blank, "config", "remote.origin.url", "");
    const empty = refusal(() => resolveAt(blank));
    expect(empty.code).toBe("collaboration.repo-identity-unresolved");
    expect(empty.message.toLowerCase()).toContain("empty");

    const blankWithId = makeRepo(undefined, "[collaboration]\nmode=local\nrepo_id=team-repo\n");
    git(blankWithId, "config", "remote.origin.url", "");
    expect(refusal(() => resolveAt(blankWithId)).code).toBe("collaboration.repo-identity-unresolved");

    const mixed = makeRepo(["https://github.com/acme/widgets.git", ""], "[collaboration]\nmode=local\n");
    expect(refusal(() => resolveAt(mixed)).code).toBe("collaboration.repo-identity-unresolved");
  });

  test("a repeated collaboration key is authoritative at its last occurrence", () => {
    const origin = "https://github.com/acme/widgets.git";
    const clearedMode = refusal(() => resolveAt(makeRepo(origin, "[collaboration]\nmode=local\nmode=\n")));
    expect(clearedMode.code).toBe("collaboration.mode-required");
    expect(resolveAt(makeRepo(origin, "[collaboration]\nmode=local\nmode=mirror\n")).mode).toBe("mirror");

    const clearedId = refusal(() =>
      resolveAt(makeRepo(undefined, "[collaboration]\nmode=local\nrepo_id=team-repo\nrepo_id=\n")),
    );
    expect(clearedId.code).toBe("collaboration.repo-identity-unresolved");
    expect(clearedId.message).toContain("repo_id");
    const last = resolveAt(makeRepo(undefined, "[collaboration]\nmode=local\nrepo_id=first\nrepo_id=second\n"));
    expect(last.repoKey).toBe("id:second");
  });

  test("an unreadable configuration is a named diagnostic, not a missing mode", () => {
    const repo = makeRepo("https://github.com/acme/widgets.git");
    mkdirSync(join(repo, ".mstarc"));
    const result = refusal(() => resolveAt(repo));
    expect(result.code).toBe("collaboration.config-unreadable");
    expect(result.message).toContain(join(repo, ".mstarc"));
    expect(result.message).toContain("remove");

    const dangling = makeRepo("https://github.com/acme/widgets.git");
    symlinkSync(join(dangling, "missing-config"), join(dangling, ".mstarc"));
    const danglingResult = refusal(() => resolveAt(dangling));
    expect(danglingResult.code).toBe("collaboration.config-unreadable");
    expect(danglingResult.message).toContain("symbolic link");

    const linked = makeRepo("https://github.com/acme/widgets.git");
    writeFileSync(join(linked, "real-config"), "[collaboration]\nmode=local\n");
    symlinkSync(join(linked, "real-config"), join(linked, ".mstarc"));
    expect(refusal(() => resolveAt(linked)).code).toBe("collaboration.config-unreadable");

    const absent = makeRepo("https://github.com/acme/widgets.git");
    expect(resolveAt(absent).mode).toBe("local");
  });

  test("reserved authority basenames cannot occupy a repository directory", async () => {
    const nested = "https://git.example.com/order-one/a/collaboration.db/b.git";
    const parent = "https://git.example.com/order-one/a.git";
    const nestedFirst = "https://git.example.com/order-two/a/collaboration.db/b.git";
    const parentSecond = "https://git.example.com/order-two/a.git";
    const mstarc = "[collaboration]\nmode=local\n";
    const parentRepo = makeRepo(parent, mstarc);
    const nestedRepo = makeRepo(nested, mstarc);
    const nestedFirstRepo = makeRepo(nestedFirst, mstarc);
    const parentSecondRepo = makeRepo(parentSecond, mstarc);

    await initializeCollaborationStore(resolveAt(parentRepo));
    await initializeCollaborationStore(resolveAt(nestedRepo));
    await initializeCollaborationStore(resolveAt(nestedFirstRepo));
    await initializeCollaborationStore(resolveAt(parentSecondRepo));

    const nestedLocation = resolveAt(nestedRepo);
    expect(nestedLocation.repoKey).toBe("git.example.com/order-one/a/collaboration.db/b");
    expect(nestedLocation.dbPath).toBe(
      join(HOME, ".mstar", "repos", "git.example.com", "order-one", "a", "%63ollaboration.db", "b", "collaboration.db"),
    );

    for (const repo of [parentRepo, nestedRepo, nestedFirstRepo, parentSecondRepo]) {
      activateStaged(resolveAt(repo).dbPath);
      const handle = await openCollaborationStore(contextAt(repo), "read");
      expect(handle.authority.state).toBe("active");
      handle.close();
    }
  });

  test("raw query fragment and control characters are refused before normalization", () => {
    for (const origin of [
      "https://github.com/acme/widgets.git?",
      "https://github.com/acme/widgets.git#",
      "https://github.com/acme/widgets.git\u0001",
      "https://github.com/acme/te\tam/repo.git",
    ]) {
      const result = refusal(() => resolveAt(makeRepo(origin, "[collaboration]\nmode=local\n")));
      expect(result.code).toBe("collaboration.repo-identity-unresolved");
    }
  });

  test("an invalid mode never echoes the submitted value", () => {
    const invalidMode = "synthetic-invalid-9f3a";
    const result = refusal(() =>
      resolveAt(makeRepo("https://github.com/acme/widgets.git", `[collaboration]\nmode=${invalidMode}\n`)),
    );
    expect(result.code).toBe("collaboration.mode-invalid");
    expect(result.message).toContain("mode");
    expect(result.message).toContain("mode=local");
    expect(result.message).not.toContain(invalidMode);
  });

  test("resolution is side-effect free", () => {
    const untouched = join(ROOT, `untouched-home-${sequence++}`);
    mkdirSync(untouched);
    const location = resolveCollaborationLocation(
      contextAt(makeRepo("https://github.com/acme/widgets.git", "[collaboration]\nmode=local\n")),
      { userHome: untouched },
    );
    expect(location.dbPath.startsWith(join(untouched, ".mstar", "repos"))).toBe(true);
    expect(existsSync(join(untouched, ".mstar"))).toBe(false);
  });

  test("parseMstarc keeps the collaboration section", () => {
    const config = parseMstarc("[collaboration]\nmode=mirror\nrepo_id=team-repo\n\n[config]\nenforcement=hard\n");
    expect(config.collaboration).toEqual({ mode: "mirror", repoId: "team-repo" });
    expect(config.enforcement).toBe("hard");
    expect(parseMstarc("[collaboration]\nmode=local\n").collaboration).toEqual({ mode: "local" });
    expect(parseMstarc("[collaboration]\nmode=local\nmode=\n").collaboration).toEqual({ mode: "" });
    expect(parseMstarc("[collaboration]\nmode=local\nmode=mirror\n").collaboration).toEqual({ mode: "mirror" });
    expect(parseMstarc("[collaboration]\nrepo_id=first\nrepo_id=second\n").collaboration).toEqual({ repoId: "second" });
  });
});

const CANONICAL_ORIGIN = "https://github.com/acme/widgets.git";
const CANONICAL_REPO_KEY = "github.com/acme/widgets";
const SELECTOR_REF = "refs/heads/mstar-collaboration-authority";

const SELECTED_PROJECT = {
  provider: "linear",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
  journalIssueId: "44444444-4444-4444-8444-444444444444",
  writerId: "55555555-5555-4555-8555-555555555555",
} as const;

function makeSelectorOrigin(): { bare: string; publish(payload: unknown | string): string } {
  const bare = join(ROOT, `selector-origin-${sequence++}.git`);
  git(ROOT, "init", "-q", "--bare", bare);
  let publisher: string | undefined;
  return {
    bare,
    publish(payload) {
      if (publisher === undefined) {
        publisher = join(ROOT, `selector-publisher-${sequence++}`);
        mkdirSync(publisher, { recursive: true });
        git(publisher, "init", "-q");
        git(publisher, "config", "user.name", "Selector Test");
        git(publisher, "config", "user.email", "selector@example.test");
      }
      writeFileSync(
        join(publisher, "authority.json"),
        typeof payload === "string" ? payload : `${JSON.stringify(payload, null, 2)}\n`,
      );
      git(publisher, "add", "authority.json");
      git(publisher, "commit", "-q", "-m", "publish selector");
      git(publisher, "push", "-q", "--force", bare, `HEAD:${SELECTOR_REF}`);
      return git(publisher, "rev-parse", "HEAD");
    },
  };
}

function selectorPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 2,
    repoKey: CANONICAL_REPO_KEY,
    generation: 3,
    mode: "remote",
    phase: "active",
    binding: SELECTED_PROJECT,
    previous: null,
    cutover: null,
    ...overrides,
  };
}

function remoteRepo(bare: string, mode: "local" | "mirror" | "remote" = "remote"): string {
  const repo = makeRepo(CANONICAL_ORIGIN, `[collaboration]\nmode=${mode}\n`, false);
  git(repo, "config", `url.${bare}.insteadOf`, CANONICAL_ORIGIN);
  return repo;
}

function writeRemoteBinding(root: string, commit: string, generation: number): void {
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  writeFileSync(
    join(harness, "collaboration-binding.json"),
    `${JSON.stringify(
      {
        version: 3,
        state: "active",
        repoKey: CANONICAL_REPO_KEY,
        mode: "remote",
        selectorCommit: commit,
        generation,
        storeId: "fixture-remote-store",
        epoch: 1,
        boundAt: "2026-11-22T00:00:00.000Z",
      },
      null,
      2,
    )}\n`,
  );
}

function withFailingConfirmationProbe(root: string, run: () => void): void {
  const bin = join(root, "probe-shim");
  mkdirSync(bin, { recursive: true });
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const attempts = join(root, "probe-attempts");
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\ncase " $* " in\n  *" ls-remote "*)\n    n=$(cat "${attempts}" 2>/dev/null || echo 0)\n` +
      `    n=$((n+1))\n    echo "$n" > "${attempts}"\n    [ "$n" -ge 2 ] && exit 128\n    ;;\nesac\n` +
      `exec "${realGit}" "$@"\n`,
    { mode: 0o755 },
  );
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous ?? ""}`;
  try {
    run();
  } finally {
    process.env.PATH = previous;
  }
}

describe("remote selector resolution", () => {
  test("a remote selection with no published selector refuses instead of selecting local authority", () => {
    const origin = makeSelectorOrigin();
    const result = refusal(() => resolveAt(remoteRepo(origin.bare)));
    expect(result.code).toBe("remote.selector-unavailable");
    expect(result.message).toContain("mstar-collaboration-authority");
  });

  test("a published selector is read from its checked commit, never the checkout copy", () => {
    const origin = makeSelectorOrigin();
    const commit = origin.publish(selectorPayload({ generation: 4 }));
    const repo = remoteRepo(origin.bare);
    writeFileSync(join(repo, "authority.json"), JSON.stringify(selectorPayload({ generation: 99 })));

    const location = resolveAt(repo);
    expect(location.mode).toBe("remote");
    expect(location.selection).toEqual({
      commit,
      generation: 4,
      phase: "active",
      binding: SELECTED_PROJECT,
      previous: null,
      cutover: null,
    });
    const observed = JSON.parse(
      readFileSync(join(repo, ".mstar", "collaboration-selector-observation.json"), "utf8"),
    ) as { selectorCommit: string; generation: number };
    expect(observed).toMatchObject({ selectorCommit: commit, generation: 4 });
  });

  test("an unavailable origin refuses remote selection, never reads it as absence", () => {
    const unreachable = refusal(() =>
      resolveAt(makeRepo("ssh://git@127.0.0.1:1/acme/widgets.git", "[collaboration]\nmode=remote\n", false)),
    );
    expect(unreachable.code).toBe("remote.selector-unavailable");
    expect(unreachable.message).toContain("could not check");

    const originless = refusal(() => resolveAt(makeRepo(undefined, "[collaboration]\nmode=remote\nrepo_id=fixture\n")));
    expect(originless.code).toBe("remote.selector-unavailable");
    expect(originless.message).toContain("origin");
  });

  test("a selector that disagrees with this checkout is a stale binding", () => {
    const origin = makeSelectorOrigin();
    const repo = remoteRepo(origin.bare);

    origin.publish(selectorPayload({ mode: "local", binding: null }));
    expect(refusal(() => resolveAt(repo)).code).toBe("collaboration.stale-binding");

    origin.publish(selectorPayload({ mode: "mirror", binding: null }));
    const mode = refusal(() => resolveAt(remoteRepo(origin.bare, "local")));
    expect(mode.code).toBe("collaboration.stale-binding");
    expect(mode.message).toContain("mode=mirror");
    expect(mode.recovery).toContain("mode=mirror");
    expect(mode.message).not.toContain("remote bind");
    expect(mode.recovery).not.toContain("remote bind");

    origin.publish(selectorPayload({ repoKey: "github.com/other/repo" }));
    const foreign = refusal(() => resolveAt(repo));
    expect(foreign.code).toBe("collaboration.stale-binding");
    expect(foreign.message).toContain("github.com/other/repo");
  });

  test("an absent mode beside a published remote selector refuses and keeps the observation", () => {
    const origin = makeSelectorOrigin();
    const commit = origin.publish(selectorPayload());
    const repo = makeRepo(CANONICAL_ORIGIN, undefined, false);
    git(repo, "config", `url.${origin.bare}.insteadOf`, CANONICAL_ORIGIN);

    const result = refusal(() => resolveAt(repo));
    expect(result.code).toBe("collaboration.stale-binding");
    expect(result.message).toContain("declares no mode");
    expect(result.message).toContain("mode=remote");
    expect(
      JSON.parse(readFileSync(join(repo, ".mstar", "collaboration-selector-observation.json"), "utf8")),
    ).toMatchObject({ repoKey: CANONICAL_REPO_KEY, selectorCommit: commit });

    git(origin.bare, "update-ref", "-d", SELECTOR_REF);
    const deleted = refusal(() => resolveAt(repo));
    expect(deleted.code).toBe("collaboration.stale-binding");
    expect(deleted.message).toContain(commit);
    expect(deleted.message).toContain("Re-publish");
    expect(deleted.message).toContain("keeps the observation it recorded");
  });

  test("a malformed published selector refuses remote selection", () => {
    const origin = makeSelectorOrigin();
    const repo = remoteRepo(origin.bare);
    const cases: unknown[] = [
      selectorPayload({ version: 3 }),
      selectorPayload({ generation: 0 }),
      selectorPayload({ version: 1 }),
      selectorPayload({ binding: null }),
      selectorPayload({ binding: { ...SELECTED_PROJECT, projectId: "ENG-42" } }),
      selectorPayload({ binding: { ...SELECTED_PROJECT, teamId: "Engineering" } }),
      selectorPayload({ binding: { ...SELECTED_PROJECT, workspaceId: "eng-42" } }),
      selectorPayload({ binding: { ...SELECTED_PROJECT, writerId: "writer-one" } }),
      selectorPayload({ binding: [SELECTED_PROJECT, SELECTED_PROJECT] }),
      selectorPayload({ binding: { ...SELECTED_PROJECT, journalIssueId: "https://linear.app/issue" } }),

      selectorPayload({ previous: { selectorCommit: "a".repeat(40), generation: 4, mode: "local" } }),
      selectorPayload({ phase: "pending" }),
    ];
    for (const payload of cases) {
      origin.publish(payload);
      expect(refusal(() => resolveAt(repo)).code).toBe("remote.selector-unavailable");
    }
    origin.publish("{not json");
    expect(refusal(() => resolveAt(repo)).code).toBe("remote.selector-unavailable");

    const transition = (digest: string, fenced = true) => ({
      previous: { selectorCommit: "a".repeat(40), generation: 2, mode: "local" },
      cutover: {
        operator: "ops-engineer",
        reviewedAt: "2026-11-21T00:00:00Z",
        sourceFenced: fenced,
        pendingOperationIds: [],
        verifiedTargetDigest: digest,
      },
    });
    for (const digest of ["x", "D".repeat(64), "d".repeat(63), "d".repeat(65)]) {
      origin.publish(selectorPayload(transition(digest)));
      expect(refusal(() => resolveAt(repo)).code).toBe("remote.selector-unavailable");
    }
    origin.publish(selectorPayload(transition("d".repeat(64), false)));
    expect(refusal(() => resolveAt(repo)).code).toBe("collaboration.stale-binding");
  }, 30_000);

  test("a recorded remote binding makes selector absence a stale binding", () => {
    const origin = makeSelectorOrigin();
    const repo = remoteRepo(origin.bare);
    writeRemoteBinding(repo, "c".repeat(40), 2);
    const result = refusal(() => resolveAt(repo));
    expect(result.code).toBe("collaboration.stale-binding");
    expect(result.message).toContain("mstar-collaboration-authority");
    expect(result.message).toContain("recorded remote binding");
    expect(result.message).not.toContain("keeps the observation");
  });

  test("the commit-boundary fence names the observation and the recorded binding separately", () => {
    const observedOrigin = makeSelectorOrigin();
    observedOrigin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const observed = remoteRepo(observedOrigin.bare, "local");
    expect(resolveAt(observed).mode).toBe("local");
    git(observedOrigin.bare, "update-ref", "-d", SELECTOR_REF);
    const observedFence = refusal(() =>
      assertSelectionUnchanged(contextAt(observed), collaborationLocationOfRepoKey(CANONICAL_REPO_KEY, "local")),
    );
    expect(observedFence.code).toBe("collaboration.stale-binding");
    expect(observedFence.message).toContain("keeps the observation it recorded");

    const boundOrigin = makeSelectorOrigin();
    const bound = remoteRepo(boundOrigin.bare);
    writeRemoteBinding(bound, "c".repeat(40), 2);
    const boundFence = refusal(() =>
      assertSelectionUnchanged(contextAt(bound), collaborationLocationOfRepoKey(CANONICAL_REPO_KEY, "remote")),
    );
    expect(boundFence.code).toBe("collaboration.stale-binding");
    expect(boundFence.message).toContain("recorded remote binding");
    expect(boundFence.message).not.toContain("keeps the observation");
  });

  test("a remote binding must name the current selector generation", async () => {
    const origin = makeSelectorOrigin();
    const commit = origin.publish(selectorPayload({ generation: 5 }));
    const repo = remoteRepo(origin.bare);
    writeRemoteBinding(repo, commit, 5);
    const context = contextAt(repo);
    const location = resolveAt(repo);
    expect(location.selection?.commit).toBe(commit);
    await assertControlCheckoutScope(context, location);
    expect(readCollaborationBinding(context)).toMatchObject({
      version: 3,
      mode: "remote",
      selectorCommit: commit,
      generation: 5,
    });

    writeRemoteBinding(repo, commit, 4);
    await expect(assertControlCheckoutScope(context, location)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });

    writeRemoteBinding(repo, "b".repeat(40), 5);
    await expect(assertControlCheckoutScope(context, location)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
  });

  test("a remote selection never opens or creates the local lane", async () => {
    const origin = makeSelectorOrigin();
    const commit = origin.publish(selectorPayload({ generation: 2 }));

    const bound = remoteRepo(origin.bare);
    writeRemoteBinding(bound, commit, 2);
    const location = resolveAt(bound);
    await expect(openCollaborationStore(contextAt(bound), "read")).rejects.toMatchObject({
      code: "collaboration.mode-unavailable",
    });
    await expect(initializeCollaborationStore(location)).rejects.toMatchObject({
      code: "collaboration.mode-unavailable",
    });
    expect(existsSync(location.dbPath)).toBe(false);

    const unbound = remoteRepo(origin.bare);
    await expect(openCollaborationStore(contextAt(unbound), "read")).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
  });

  test("a failed fetch refuses even when the selector object is already present", () => {
    const origin = makeSelectorOrigin();
    const commit = origin.publish(selectorPayload({ generation: 2 }));
    const repo = remoteRepo(origin.bare);
    expect(resolveAt(repo).selection?.commit).toBe(commit);
    git(repo, "cat-file", "-e", `${commit}^{commit}`);
    git(repo, "config", "fetch.parallel", "bogus");
    const result = refusal(() => resolveAt(repo));
    expect(result.code).toBe("remote.selector-unavailable");
    expect(result.message).toContain("fetch");
  });

  test("a draining selection retains its validated predecessor and cutover", () => {
    const origin = makeSelectorOrigin();
    const previous = { selectorCommit: "a".repeat(40), generation: 6, mode: "remote" } as const;
    const cutover = {
      operator: "ops-engineer",
      reviewedAt: "2026-11-21T00:00:00Z",
      sourceFenced: false,
      pendingOperationIds: ["operation-one"],
      verifiedTargetDigest: "d".repeat(64),
    } as const;
    const commit = origin.publish(selectorPayload({ generation: 7, phase: "draining", previous, cutover }));
    const location = resolveAt(remoteRepo(origin.bare));
    expect(location.selection).toEqual({
      commit,
      generation: 7,
      phase: "draining",
      binding: SELECTED_PROJECT,
      previous,
      cutover,
    });
  });

  test("an origin-backed local or mirror checkout refuses a published remote or draining selector", () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ generation: 7 }));
    for (const mode of ["local", "mirror"] as const) {
      expect(refusal(() => resolveAt(remoteRepo(origin.bare, mode))).code).toBe("collaboration.stale-binding");
    }

    origin.publish(
      selectorPayload({
        generation: 8,
        mode: "local",
        binding: null,
        phase: "draining",
        previous: { selectorCommit: "a".repeat(40), generation: 7, mode: "local" },
        cutover: {
          operator: "ops-engineer",
          reviewedAt: "2026-11-21T00:00:00Z",
          sourceFenced: false,
          pendingOperationIds: ["operation-one"],
          verifiedTargetDigest: "d".repeat(64),
        },
      }),
    );
    expect(refusal(() => resolveAt(remoteRepo(origin.bare, "local"))).code).toBe("collaboration.stale-binding");
    const draining = refusal(() => resolveAt(remoteRepo(origin.bare, "local")));
    expect(draining.code).toBe("collaboration.stale-binding");
    expect(draining.message).toContain("draining");
    expect(draining.recovery).toContain("reviewed transition");
    expect(draining.recovery).not.toContain("mstar harness paths");
  });

  test("an origin-backed local or mirror lane keeps its declared authority when the origin cannot be asked", () => {
    const origin = makeSelectorOrigin();
    for (const mode of ["local", "mirror"] as const) {
      const location = resolveAt(remoteRepo(origin.bare, mode));
      expect(location.mode).toBe(mode);
      expect("selection" in location).toBe(false);
    }

    for (const mode of ["local", "mirror"] as const) {
      const unreachable = resolveAt(
        makeRepo("ssh://git@127.0.0.1:1/acme/widgets.git", `[collaboration]\nmode=${mode}\n`, false),
      );
      expect(unreachable.mode).toBe(mode);
      expect("selection" in unreachable).toBe(false);
    }

    const remote = refusal(() =>
      resolveAt(makeRepo("ssh://git@127.0.0.1:1/acme/widgets.git", "[collaboration]\nmode=remote\n", false)),
    );
    expect(remote.code).toBe("remote.selector-unavailable");
    expect(remote.message).toContain("declares remote collaboration");
    expect(remote.recovery).toContain("Restore Git access");
    expect(remote.message).not.toContain("no authority was changed");
    expect(remote.recovery).not.toContain("no authority was changed");
    expect(remote.recovery).toContain("receipt");
  });

  test("a local or mirror lane with an unreachable origin commits a collaboration-backed write", async () => {
    for (const mode of ["local", "mirror"] as const) {
      const repo = makeRepo(`ssh://git@127.0.0.1:1/acme/widgets-${mode}.git`, `[collaboration]\nmode=${mode}\n`, false);
      expect((await ensureCollaborationAuthority(contextAt(repo))).state).toBe("active");
      expect(await withCollaborationWrite(contextAt(repo), () => "committed")).toBe("committed");
    }
  });

  test("an origin that cannot be asked never turns a seen selector into a fresh absence", () => {
    for (const mode of ["local", "mirror"] as const) {
      const origin = makeSelectorOrigin();
      const commit = origin.publish(selectorPayload({ mode, binding: null, generation: 3 }));
      const repo = remoteRepo(origin.bare, mode);
      expect(resolveAt(repo).selection?.commit).toBe(commit);
      rmSync(origin.bare, { recursive: true, force: true });
      const gone = refusal(() => resolveAt(repo));
      expect(gone.code).toBe("collaboration.stale-binding");
      expect(gone.message).toContain(commit);
      expect(gone.message).toContain("could not be asked");
      expect(gone.message).toContain("Restore Git access");
      expect(gone.message).not.toContain("Re-publish the reviewed");

      const fence = refusal(() =>
        assertSelectionUnchanged(contextAt(repo), collaborationLocationOfRepoKey(CANONICAL_REPO_KEY, mode)),
      );
      expect(fence.code).toBe("collaboration.stale-binding");
      expect(fence.message).toContain(commit);
      expect(fence.message).toContain("Restore Git access");
    }

    const boundOrigin = makeSelectorOrigin();
    const bound = remoteRepo(boundOrigin.bare, "local");
    writeRemoteBinding(bound, "c".repeat(40), 2);
    rmSync(boundOrigin.bare, { recursive: true, force: true });
    const boundGone = refusal(() => resolveAt(bound));
    expect(boundGone.code).toBe("collaboration.stale-binding");
    expect(boundGone.message).toContain("recorded remote binding");
    expect(boundGone.message).toContain("Restore Git access");
    expect(boundGone.message).not.toContain("Re-publish the reviewed");
    expect(boundGone.message).not.toContain("keeps the observation");
  });

  test("a selector seen before a failed confirmation still fences an offline retry", () => {
    for (const mode of ["local", "mirror"] as const) {
      const origin = makeSelectorOrigin();
      const commit = origin.publish(selectorPayload({ mode, binding: null, generation: 3 }));
      const repo = remoteRepo(origin.bare, mode);

      const first = (() => {
        let refused: Refusal | undefined;
        withFailingConfirmationProbe(repo, () => {
          refused = refusal(() => resolveAt(repo));
        });
        if (refused === undefined) throw new Error("expected the confirmation probe to refuse");
        return refused;
      })();
      expect(first.code).toBe("remote.selector-unavailable");
      expect(first.recovery).toContain("Restore Git access");
      expect(
        JSON.parse(readFileSync(join(repo, ".mstar", "collaboration-selector-observation.json"), "utf8")),
      ).toMatchObject({ repoKey: CANONICAL_REPO_KEY, selectorCommit: commit });

      rmSync(origin.bare, { recursive: true, force: true });
      const offline = refusal(() => resolveAt(repo));
      expect(offline.code).toBe("collaboration.stale-binding");
      expect(offline.message).toContain(commit);
      const fence = refusal(() =>
        assertSelectionUnchanged(contextAt(repo), collaborationLocationOfRepoKey(CANONICAL_REPO_KEY, mode)),
      );
      expect(fence.code).toBe("collaboration.stale-binding");
      expect(fence.message).toContain(commit);
    }
  });

  test("a selector appearing at the commit boundary is recorded and fences the offline retry", () => {
    for (const mode of ["local", "mirror"] as const) {
      const origin = makeSelectorOrigin();
      const repo = remoteRepo(origin.bare, mode);
      const location = resolveAt(repo);
      expect("selection" in location).toBe(false);

      const commit = origin.publish(selectorPayload({ mode, binding: null, generation: 3 }));
      const fence = refusal(() => assertSelectionUnchanged(contextAt(repo), location));
      expect(fence.code).toBe("collaboration.stale-binding");
      expect(fence.message).toContain(commit);

      rmSync(origin.bare, { recursive: true, force: true });
      const offline = refusal(() => resolveAt(repo));
      expect(offline.code).toBe("collaboration.stale-binding");
      expect(offline.message).toContain(commit);
    }
  });

  test("a held selection keeps deletion and movement on separate recoveries", () => {
    for (const mode of ["local", "mirror"] as const) {
      const origin = makeSelectorOrigin();
      const commit = origin.publish(selectorPayload({ mode, binding: null, generation: 3 }));
      const repo = remoteRepo(origin.bare, mode);
      const location = resolveAt(repo);
      expect(location.selection?.commit).toBe(commit);
      git(origin.bare, "update-ref", "-d", SELECTOR_REF);
      const deleted = refusal(() => assertSelectionUnchanged(contextAt(repo), location));
      expect(deleted.code).toBe("collaboration.stale-binding");
      expect(deleted.message).toContain("the ref was deleted");
      expect(deleted.message).toContain("Re-publish the reviewed");

      const movedOrigin = makeSelectorOrigin();
      movedOrigin.publish(selectorPayload({ mode, binding: null, generation: 3 }));
      const movedRepo = remoteRepo(movedOrigin.bare, mode);
      const movedLocation = resolveAt(movedRepo);
      expect(movedLocation.selection).toBeDefined();
      const successor = movedOrigin.publish(selectorPayload({ mode, projects: [], generation: 4 }));
      const moved = refusal(() => assertSelectionUnchanged(contextAt(movedRepo), movedLocation));
      expect(moved.code).toBe("collaboration.stale-binding");
      expect(moved.message).toContain(`it now names ${successor}`);
      expect(moved.message).not.toContain("Re-publish the reviewed");
      expect(moved.recovery).not.toContain("remote bind");
      expect(moved.recovery).toContain("cannot be confirmed");
      expect(moved.recovery).not.toContain("collaboration-binding.json");
      expect(moved.recovery).not.toContain("beside the control harness");
      expect(moved.recovery).toContain("stopped instead of continuing");
      expect(moved.recovery).not.toContain("admitted");
      expect(moved.recovery).not.toContain("disagree");
      expect(moved.recovery).not.toContain("nothing was read");

      const bindingPath = join(contextAt(movedRepo).harnessDir, "collaboration-binding.json");
      mkdirSync(contextAt(movedRepo).harnessDir, { recursive: true });
      writeFileSync(bindingPath, JSON.stringify({ version: 2, repoKey: CANONICAL_REPO_KEY }));
      const movedWithBinding = refusal(() => assertSelectionUnchanged(contextAt(movedRepo), movedLocation));
      expect(movedWithBinding.code).toBe("collaboration.stale-binding");
      expect(movedWithBinding.recovery).toContain("collaboration-binding.json inside the control harness directory");
      expect(movedWithBinding.recovery).not.toContain("beside the control harness");
    }

    const remoteOrigin = makeSelectorOrigin();
    remoteOrigin.publish(selectorPayload({ generation: 3 }));
    const remoteRepoAt = remoteRepo(remoteOrigin.bare);
    const remoteLocation = resolveAt(remoteRepoAt);
    expect(remoteLocation.selection).toBeDefined();
    rmSync(remoteOrigin.bare, { recursive: true, force: true });
    const bindStage = refusal(() => assertSelectionUnchanged(contextAt(remoteRepoAt), remoteLocation));
    expect(bindStage.code).toBe("remote.selector-unavailable");
    expect(bindStage.message).toContain("without publishing further state");
    expect(bindStage.message).not.toContain("write");
    expect(bindStage.message).not.toContain("did not commit");
    expect(bindStage.recovery).toContain("Restore Git access");
  });

  test("a selector deleted after this checkout observed it is never a fresh absence", () => {
    for (const mode of ["local", "mirror"] as const) {
      const origin = makeSelectorOrigin();
      const commit = origin.publish(selectorPayload({ mode, binding: null, generation: 3 }));
      const observed = remoteRepo(origin.bare, mode);
      expect(resolveAt(observed).mode).toBe(mode);
      expect(
        JSON.parse(readFileSync(join(observed, ".mstar", "collaboration-selector-observation.json"), "utf8")),
      ).toMatchObject({ repoKey: CANONICAL_REPO_KEY, selectorCommit: commit, generation: 3 });

      git(origin.bare, "update-ref", "-d", SELECTOR_REF);
      const gone = refusal(() => resolveAt(observed));
      expect(gone.code).toBe("collaboration.stale-binding");
      expect(gone.message).toContain(commit);
      expect(gone.message).toContain("Re-publish the reviewed");

      expect(resolveAt(remoteRepo(origin.bare, mode)).mode).toBe(mode);
    }
  });

  test("a selector observed by live lookup stays evidence when its payload cannot be read", () => {
    const fetchOrigin = makeSelectorOrigin();
    const fetchCommit = fetchOrigin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const fetchRepo = remoteRepo(fetchOrigin.bare, "local");
    git(fetchRepo, "config", "fetch.parallel", "bogus");
    const failedFetch = refusal(() => resolveAt(fetchRepo));
    expect(failedFetch.code).toBe("remote.selector-unavailable");
    expect(failedFetch.message).toContain("fetch");
    expect(
      JSON.parse(
        readFileSync(join(fetchRepo, ".mstar", "collaboration-selector-observation.json"), "utf8"),
      ),
    ).toMatchObject({ repoKey: CANONICAL_REPO_KEY, selectorCommit: fetchCommit });

    const payloadOrigin = makeSelectorOrigin();
    const payloadCommit = payloadOrigin.publish("{not json");
    const payloadRepo = remoteRepo(payloadOrigin.bare, "mirror");
    expect(refusal(() => resolveAt(payloadRepo)).code).toBe("remote.selector-unavailable");
    expect(
      JSON.parse(
        readFileSync(join(payloadRepo, ".mstar", "collaboration-selector-observation.json"), "utf8"),
      ),
    ).toMatchObject({ repoKey: CANONICAL_REPO_KEY, selectorCommit: payloadCommit });

    for (const [origin, repo, commit] of [
      [fetchOrigin, fetchRepo, fetchCommit],
      [payloadOrigin, payloadRepo, payloadCommit],
    ] as const) {
      git(origin.bare, "update-ref", "-d", SELECTOR_REF);
      const gone = refusal(() => resolveAt(repo));
      expect(gone.code).toBe("collaboration.stale-binding");
      expect(gone.message).toContain(commit);
    }

    expect(resolveAt(remoteRepo(fetchOrigin.bare, "local")).mode).toBe("local");
    expect(resolveAt(remoteRepo(payloadOrigin.bare, "mirror")).mode).toBe("mirror");
  });
});

function withdrawalOut(root: string, name = "withdrawal.json"): string {
  return join(root, name);
}

function withdrawAt(root: string, out = withdrawalOut(root)) {
  return clearSelectorObservation(contextAt(root), { operator: "ops-engineer", reason: "repository left remote collaboration", out });
}

function readReceipt(out: string): Record<string, unknown> {
  return JSON.parse(readFileSync(out, "utf8")) as Record<string, unknown>;
}

/** see docs/specs/architecture/collaboration-authority.md — a remote checkout whose cache and v3 binding exist, with the selector then deleted from the origin. */
async function withdrawnRemoteCheckout(bare: string, generation = 2): Promise<string> {
  const repo = remoteRepo(bare);
  const location = collaborationLocationOfRepoKey(CANONICAL_REPO_KEY, "remote", { userHome: HOME });
  const authority = await initializeRemoteCacheStore(location);
  activateStaged(location.dbPath);
  writeRemoteCollaborationBinding(contextAt(repo), {
    repoKey: CANONICAL_REPO_KEY,
    selectorCommit: "c".repeat(40),
    generation,
    storeId: authority.storeId,
    epoch: authority.epoch,
  });
  return repo;
}

describe("selector observation withdrawal", () => {
  test("the declared cache ceiling is the collaboration ladder's own newest generation", () => {
    // see packages/engine/src/kernel/collaboration-identity.ts (DECLARED_COLLABORATION_SCHEMA_VERSION) — the identity module restates the ceiling to keep the kernel acyclic, and this is its parity pin.
    expect(DECLARED_COLLABORATION_SCHEMA_VERSION).toBe(COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version);
  });

  test("a confirmed-absent origin withdraws the recorded observation and permits local resolution", async () => {
    const origin = makeSelectorOrigin();
    const commit = origin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const repo = remoteRepo(origin.bare, "local");
    expect(resolveAt(repo).mode).toBe("local");
    const observation = join(repo, ".mstar", "collaboration-selector-observation.json");
    expect(existsSync(observation)).toBe(true);
    git(origin.bare, "update-ref", "-d", SELECTOR_REF);
    expect(refusal(() => resolveAt(repo)).code).toBe("collaboration.stale-binding");

    const out = withdrawalOut(repo);
    const receipt = await withdrawAt(repo, out);
    expect(receipt).toMatchObject({
      version: 1,
      kind: "collaboration-selector-withdrawal",
      repoKey: CANONICAL_REPO_KEY,
      operator: "ops-engineer",
      reason: "repository left remote collaboration",
      origin: { authorityRef: SELECTOR_REF, state: "absent" },
      observation: { state: "withdrawn", selectorCommit: commit, generation: 3 },
      binding: { state: "absent" },
      outbox: { unsettledIntents: 0, proof: "no-remote-binding" },
      removes: [observation],
    });
    expect(existsSync(observation)).toBe(false);
    expect(readReceipt(out)).toMatchObject({ observation: { state: "withdrawn", selectorCommit: commit } });
    expect(resolveAt(repo).mode).toBe("local");
  });

  test("an observation the withdrawal cannot read refuses with its own reachable recovery", async () => {
    // see docs/specs/architecture/collaboration-authority.md — withdrawing is the supported exit for a stale
    // observation, so an unreadable one must not dead-end in the fence's generic refusal; the ordinary fence
    // reader is asserted unchanged in its own case below.
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const repo = remoteRepo(origin.bare, "local");
    expect(resolveAt(repo).mode).toBe("local");
    const observation = join(repo, ".mstar", "collaboration-selector-observation.json");
    // see packages/engine/src/kernel/collaboration-identity.ts (observedSelector) — a directory at that name is
    // present but is not the recorded file, so the read fails rather than reporting an absent observation.
    rmSync(observation, { force: true });
    mkdirSync(observation, { recursive: true });
    git(origin.bare, "update-ref", "-d", SELECTOR_REF);

    const out = withdrawalOut(repo);
    const refused = await withdrawAt(repo, out).then(
      () => new Error("expected a withdrawal refusal"),
      (error: unknown) => error,
    );
    const failure = refused as CollaborationIdentityError;
    expect(failure.code).toBe("collaboration.withdrawal-refused");
    expect(failure.message).toContain("does not read as one recorded observation");
    // see docs/specs/architecture/collaboration-authority.md — the verb must stay actionable, so a refusal
    // without recovery is the defect this pins.
    expect(typeof failure.recovery === "string" && failure.recovery.trim().length > 0).toBe(true);
    expect(failure.recovery).toContain("mstar store collaboration withdraw");
    expect(existsSync(out)).toBe(false);
    expect(statSync(observation).isDirectory()).toBe(true);
  });

  test("a malformed observation refuses the withdrawal and leaves it byte-identical", async () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const repo = remoteRepo(origin.bare, "local");
    expect(resolveAt(repo).mode).toBe("local");
    const observation = join(repo, ".mstar", "collaboration-selector-observation.json");
    const malformed = '{"version":1,"repoKey":"github.com/acme/widgets","selectorCommit":"not-a-commit"}\n';
    writeFileSync(observation, malformed);
    git(origin.bare, "update-ref", "-d", SELECTOR_REF);

    const out = withdrawalOut(repo);
    const refused = await withdrawAt(repo, out).then(
      () => new Error("expected a withdrawal refusal"),
      (error: unknown) => error,
    );
    const failure = refused as CollaborationIdentityError;
    expect(failure.code).toBe("collaboration.withdrawal-refused");
    expect(failure.recovery?.trim()).toBeTruthy();
    expect(readFileSync(observation, "utf8")).toBe(malformed);
    expect(existsSync(out)).toBe(false);
  });

  test("the ordinary fence reader still reports its own stale-binding refusal", async () => {
    // see docs/specs/architecture/collaboration-authority.md — the withdrawal's translation is scoped to its
    // boundary, so resolution keeps the fence's own code.
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const repo = remoteRepo(origin.bare, "local");
    expect(resolveAt(repo).mode).toBe("local");
    writeFileSync(join(repo, ".mstar", "collaboration-selector-observation.json"), "{not json");
    git(origin.bare, "update-ref", "-d", SELECTOR_REF);
    const fenced = refusal(() => resolveAt(repo));
    expect(fenced.code).toBe("collaboration.stale-binding");
    expect(fenced.message).toContain("is malformed");
  });

  test("an already-absent observation reports idempotently and removes nothing", async () => {
    const origin = makeSelectorOrigin();
    const repo = remoteRepo(origin.bare, "local");
    const out = withdrawalOut(repo);
    const receipt = await withdrawAt(repo, out);
    expect(receipt.observation).toEqual({ state: "absent", selectorCommit: null, generation: null });
    expect(receipt.removes).toEqual([]);
    expect(readReceipt(out)).toMatchObject({ observation: { state: "absent" } });
  });

  test("a still-published selector refuses and keeps the observation", async () => {
    const origin = makeSelectorOrigin();
    const commit = origin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const repo = remoteRepo(origin.bare, "local");
    expect(resolveAt(repo).mode).toBe("local");
    const out = withdrawalOut(repo);
    const refused = await clearSelectorObservation(contextAt(repo), {
      operator: "ops-engineer",
      reason: "attempted withdrawal",
      out,
    }).then(
      () => new Error("expected a withdrawal refusal"),
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(CollaborationIdentityError);
    expect((refused as CollaborationIdentityError).code).toBe("collaboration.withdrawal-refused");
    expect((refused as CollaborationIdentityError).message).toContain(commit);
    expect(existsSync(join(repo, ".mstar", "collaboration-selector-observation.json"))).toBe(true);
    expect(existsSync(out)).toBe(false);
  });

  test("an unreachable origin is never read as a withdrawal", async () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const repo = remoteRepo(origin.bare, "local");
    expect(resolveAt(repo).mode).toBe("local");
    rmSync(origin.bare, { recursive: true, force: true });
    const out = withdrawalOut(repo);
    const refused = await withdrawAt(repo, out).then(
      () => new Error("expected a withdrawal refusal"),
      (error: unknown) => error,
    );
    expect((refused as CollaborationIdentityError).code).toBe("collaboration.withdrawal-refused");
    expect((refused as CollaborationIdentityError).message).toContain("could not check");
    expect(existsSync(join(repo, ".mstar", "collaboration-selector-observation.json"))).toBe(true);
    expect(existsSync(out)).toBe(false);
  });

  test("another repository's observation is not this checkout's to withdraw", async () => {
    const origin = makeSelectorOrigin();
    const repo = remoteRepo(origin.bare, "local");
    mkdirSync(join(repo, ".mstar"), { recursive: true });
    const observation = join(repo, ".mstar", "collaboration-selector-observation.json");
    writeFileSync(
      observation,
      `${JSON.stringify({ version: 1, repoKey: "github.com/other/repo", selectorCommit: "d".repeat(40) }, null, 2)}\n`,
    );
    const out = withdrawalOut(repo);
    const refused = await withdrawAt(repo, out).then(
      () => new Error("expected a withdrawal refusal"),
      (error: unknown) => error,
    );
    expect((refused as CollaborationIdentityError).message).toContain("github.com/other/repo");
    expect(existsSync(observation)).toBe(true);
    expect(existsSync(out)).toBe(false);
  });

  test("the receipt is create-only and an existing file refuses before any removal", async () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ mode: "local", binding: null, generation: 3 }));
    const repo = remoteRepo(origin.bare, "local");
    expect(resolveAt(repo).mode).toBe("local");
    git(origin.bare, "update-ref", "-d", SELECTOR_REF);
    const out = withdrawalOut(repo);
    writeFileSync(out, '{"retained":"byte-identical"}\n');
    const refused = await withdrawAt(repo, out).then(
      () => new Error("expected a withdrawal refusal"),
      (error: unknown) => error,
    );
    expect((refused as CollaborationIdentityError).message).toContain("create-only");
    expect(readFileSync(out, "utf8")).toBe('{"retained":"byte-identical"}\n');
    expect(existsSync(join(repo, ".mstar", "collaboration-selector-observation.json"))).toBe(true);
  });

  test("a v3 binding is retired only behind a cache with zero unsettled intents", async () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ generation: 2 }));
    const repo = await withdrawnRemoteCheckout(origin.bare);
    git(origin.bare, "update-ref", "-d", SELECTOR_REF);
    const out = withdrawalOut(repo);
    const receipt = await withdrawAt(repo, out);
    expect(receipt.binding).toMatchObject({ state: "retired", storeId: expect.any(String), epoch: 1 });
    expect(receipt.outbox).toEqual({ unsettledIntents: 0, proof: "zero-unsettled" });
    expect(existsSync(join(repo, ".mstar", "collaboration-binding.json"))).toBe(false);
    // see docs/specs/architecture/collaboration-authority.md — the receipt is published before the first removal, so the record names the retired file.
    expect(readReceipt(out)).toMatchObject({
      binding: { state: "retired" },
      removes: [join(repo, ".mstar", "collaboration-binding.json")],
    });
    expect(receipt.removes).toEqual([join(repo, ".mstar", "collaboration-binding.json")]);
    // see docs/specs/architecture/collaboration-authority.md — the fence is gone, so the operator declares local collaboration and resolves without it.
    writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
    expect(resolveAt(repo).mode).toBe("local");
  });

  test("a malformed or foreign binding fails closed instead of being read as no remote binding", async () => {
    // see docs/specs/architecture/collaboration-authority.md — a withdrawal reads the binding only once the origin is proven
    // absent, so every case below faces a confirmed-absent origin; otherwise the found-state refusal masks the binding.
    const absentOrigin = makeSelectorOrigin();
    const cases: readonly (Record<string, unknown> | string)[] = [
      // see packages/engine/src/kernel/collaboration-store.ts (readCollaborationBinding) — every field that contract accepts, one at a time
      { version: 3, state: "active", repoKey: CANONICAL_REPO_KEY, mode: "remote", selectorCommit: "c".repeat(40), generation: 0, storeId: "s", epoch: 1 },
      { version: 3, state: "active", repoKey: CANONICAL_REPO_KEY, mode: "remote", selectorCommit: "not-a-commit", generation: 2, storeId: "s", epoch: 1 },
      { version: 3, state: "claimed", repoKey: CANONICAL_REPO_KEY, mode: "remote", selectorCommit: "c".repeat(40), generation: 2, storeId: "s", epoch: 1 },
      { version: 3, state: "active", repoKey: CANONICAL_REPO_KEY, mode: "local", selectorCommit: "c".repeat(40), generation: 2, storeId: "s", epoch: 1 },
      { version: 2, state: "active", repoKey: CANONICAL_REPO_KEY, mode: "remote", storeId: "s", epoch: 1 },
      { version: 4, state: "active", repoKey: CANONICAL_REPO_KEY, mode: "remote", selectorCommit: "c".repeat(40), generation: 2, storeId: "s", epoch: 1 },
      { version: 3, state: "active", repoKey: "github.com/other/repo", mode: "remote", selectorCommit: "c".repeat(40), generation: 2, storeId: "s", epoch: 1 },
      { version: 3, state: "active", repoKey: CANONICAL_REPO_KEY, mode: "remote", selectorCommit: "c".repeat(40), generation: 2, storeId: "s", epoch: 0 },
      // see packages/engine/src/kernel/collaboration-store.ts (readCollaborationBinding) — unreadable JSON is the same unproven binding, not a missing one
      "{not json",
    ];
    for (const body of cases) {
      const repo = remoteRepo(absentOrigin.bare);
      mkdirSync(join(repo, ".mstar"), { recursive: true });
      writeFileSync(
        join(repo, ".mstar", "collaboration-binding.json"),
        typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`,
      );
      const out = withdrawalOut(repo);
      const refused = await withdrawAt(repo, out).then(
        () => new Error(`expected a withdrawal refusal for ${JSON.stringify(body)}`),
        (error: unknown) => error,
      );
      const failure = refused as CollaborationIdentityError;
      // see docs/specs/architecture/collaboration-authority.md — the binding is the named cause, never the found-state refusal this test exists to exclude.
      expect(failure.code).toBe("collaboration.withdrawal-refused");
      expect(failure.message).toContain("collaboration binding");
      expect(failure.message).not.toContain("still publishes");
      const foreign = typeof body === "object" && body.repoKey !== CANONICAL_REPO_KEY;
      expect(failure.message).toContain(foreign ? "belongs to repository" : typeof body === "string" ? "not readable JSON" : "is malformed");
      expect(existsSync(join(repo, ".mstar", "collaboration-binding.json"))).toBe(true);
      expect(existsSync(out)).toBe(false);
    }
  });

  test("a cache with no schema, a future schema or an unreadable outbox never proves zero intents", async () => {
    const dbPath = collaborationLocationOfRepoKey(CANONICAL_REPO_KEY, "remote", { userHome: HOME }).dbPath;

    const damaged: readonly ((db: DatabaseSync) => void)[] = [
      // see packages/engine/src/kernel/collaboration-identity.ts (CACHE_OUTBOX_SCHEMA_VERSION) — a store below that schema has no outbox table, so nothing may be read as zero
      (db) => db.exec("drop table remote_outbox_receipts; drop table remote_outbox; delete from schema_version where version >= 3"),
      // see packages/engine/src/kernel/collaboration-identity.ts (DECLARED_COLLABORATION_SCHEMA_VERSION) — a generation written by a newer build than this one declares
      (db) => db.prepare("insert into schema_version(version, name, checksum, applied_at) values (99, 'future', ?, ?)").run("e".repeat(64), "2026-12-14T00:00:00.000Z"),
      // see packages/engine/src/kernel/collaboration-identity.ts (unsettledOutboxIntents) — an outbox whose rows cannot be read
      (db) => db.exec("drop table remote_outbox"),
      // see packages/engine/src/kernel/collaboration-store.ts (readCollaborationAuthority) — a meta singleton this build cannot read leaves the lane identity itself unprovable
      (db) => db.exec("drop table collaboration_meta"),
    ];
    for (const damage of damaged) {
      // see packages/engine/src/kernel/collaboration-identity.ts (collaborationLocationOfRepoKey) — each case owns its own origin and cache, because the repository key rather than the origin names the lane.
      for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbPath}${suffix}`, { force: true });
      const origin = makeSelectorOrigin();
      origin.publish(selectorPayload({ generation: 2 }));
      const repo = await withdrawnRemoteCheckout(origin.bare);
      const db = new DatabaseSync(dbPath);
      try {
        damage(db);
      } finally {
        db.close();
      }
      git(origin.bare, "update-ref", "-d", SELECTOR_REF);
      const out = withdrawalOut(repo, `withdrawal-${randomUUID()}.json`);
      const refused = await withdrawAt(repo, out).then(
        () => new Error("expected a withdrawal refusal"),
        (error: unknown) => error,
      );
      const failure = refused as CollaborationIdentityError;
      expect(failure.code).toBe("collaboration.withdrawal-refused");
      expect(failure.message).toContain("cannot be proven");
      expect(existsSync(join(repo, ".mstar", "collaboration-binding.json"))).toBe(true);
      expect(existsSync(out)).toBe(false);
    }
    // see packages/engine/src/kernel/collaboration-identity.ts (collaborationLocationOfRepoKey) — the damaged bytes are this test's own, so the shared lane must not leak them into later cases.
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  test("an unsettled outbox intent refuses and keeps both the binding and its evidence", async () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ generation: 2 }));
    const repo = await withdrawnRemoteCheckout(origin.bare);
    const dbPath = collaborationLocationOfRepoKey(CANONICAL_REPO_KEY, "remote", { userHome: HOME }).dbPath;
    const db = new DatabaseSync(dbPath);
    try {
      db.prepare(
        "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, " +
          "provider_project_id, journal_issue_id, verified_at, verification_json) " +
          "values (2, ?, 'linear', ?, ?, ?, ?, ?, '{}')",
      ).run(
        "c".repeat(40),
        SELECTED_PROJECT.workspaceId,
        SELECTED_PROJECT.teamId,
        SELECTED_PROJECT.projectId,
        SELECTED_PROJECT.journalIssueId,
        "2026-12-14T00:00:00.000Z",
      );
      db.prepare(
        "insert into remote_outbox(operation_id, generation, request_hash, request_json, state, created_at, updated_at) " +
          "values ('pending-intent', 2, ?, '{}', 'enqueued', ?, ?)",
      ).run("a".repeat(64), "2026-12-14T00:00:00.000Z", "2026-12-14T00:00:00.000Z");
    } finally {
      db.close();
    }
    git(origin.bare, "update-ref", "-d", SELECTOR_REF);
    const out = withdrawalOut(repo);
    const refused = await withdrawAt(repo, out).then(
      () => new Error("expected a withdrawal refusal"),
      (error: unknown) => error,
    );
    const failure = refused as CollaborationIdentityError;
    expect(failure.code).toBe("collaboration.withdrawal-refused");
    expect(failure.message).toContain("1 unsettled outbox intent");
    expect(failure.details).toMatchObject({ unsettledCount: 1 });
    expect(existsSync(join(repo, ".mstar", "collaboration-binding.json"))).toBe(true);
    expect(existsSync(out)).toBe(false);
  });
});

const SELECTED_GITHUB_REPO = {
  provider: "github",
  owner: "acme",
  repo: "widgets",
  repositoryId: "123456789",
  journalIssueId: "987654321",
  writerId: "420001",
} as const;

describe("GitHub selector bindings and audience policy", () => {
  test("accepts a valid GitHub selector binding and defaults audiencePolicy to private-required", () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ binding: SELECTED_GITHUB_REPO }));
    const repo = remoteRepo(origin.bare);
    const resolved = resolveAt(repo);
    expect(resolved.selection?.binding).toEqual({
      ...SELECTED_GITHUB_REPO,
      audiencePolicy: "private-required",
    });
  });

  test("accepts explicit private-required and public-opt-in on GitHub bindings", () => {
    for (const audiencePolicy of ["private-required", "public-opt-in"] as const) {
      const origin = makeSelectorOrigin();
      origin.publish(selectorPayload({ binding: { ...SELECTED_GITHUB_REPO, audiencePolicy } }));
      const repo = remoteRepo(origin.bare);
      expect(resolveAt(repo).selection?.binding).toEqual({
        ...SELECTED_GITHUB_REPO,
        audiencePolicy,
      });
    }
  });

  test("accepts Linear bindings with omitted or private-required audiencePolicy", () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ binding: { ...SELECTED_PROJECT, audiencePolicy: "private-required" } }));
    const repo = remoteRepo(origin.bare);
    expect(resolveAt(repo).selection?.binding).toEqual(SELECTED_PROJECT);
  });

  test("refuses Linear bindings with public-opt-in using remote.unsafe-fidelity and recovery", () => {
    const origin = makeSelectorOrigin();
    origin.publish(selectorPayload({ binding: { ...SELECTED_PROJECT, audiencePolicy: "public-opt-in" } }));
    const repo = remoteRepo(origin.bare);
    const failure = refusal(() => resolveAt(repo));
    expect(failure.code).toBe("remote.unsafe-fidelity");
    expect(failure.message).toContain("public-opt-in");
    expect(failure.recovery).toContain("private-required");
  });

  for (const field of ["repositoryId", "journalIssueId", "writerId"] as const) {
    test(`rejects non-canonical GitHub ${field} values (#number, leading zero, zero, node ID, title)`, () => {
      const origin = makeSelectorOrigin();
      const repo = remoteRepo(origin.bare);
      for (const badId of ["#42", "0123", "0", "R_kgDOABCDEF", "Issue Title", "123456789012345678901"]) {
        origin.publish(selectorPayload({ binding: { ...SELECTED_GITHUB_REPO, [field]: badId } }));
        const failure = refusal(() => resolveAt(repo));
        expect(failure.code).toBe("remote.selector-unavailable");
        expect(failure.message).toContain(field);
      }
    });
  }

  test("rejects non-normalized GitHub owner and repo slugs", () => {
    const origin = makeSelectorOrigin();
    const repo = remoteRepo(origin.bare);
    for (const badOwner of ["", "Acme", "-acme", "acme-", `a${"b".repeat(39)}`]) {
      origin.publish(selectorPayload({ binding: { ...SELECTED_GITHUB_REPO, owner: badOwner } }));
      const failure = refusal(() => resolveAt(repo));
      expect(failure.code).toBe("remote.selector-unavailable");
      expect(failure.message).toContain("owner");
    }
    for (const badRepo of ["", ".", "..", "widgets.git", "Widgets", "a".repeat(101)]) {
      origin.publish(selectorPayload({ binding: { ...SELECTED_GITHUB_REPO, repo: badRepo } }));
      const failure = refusal(() => resolveAt(repo));
      expect(failure.code).toBe("remote.selector-unavailable");
      expect(failure.message).toContain("repo");
    }
  });

  test("rejects mixed Linear/GitHub binding fields and unsupported providers or audience policies", () => {
    const origin = makeSelectorOrigin();
    const repo = remoteRepo(origin.bare);
    const cases: readonly Record<string, unknown>[] = [
      { ...SELECTED_GITHUB_REPO, workspaceId: SELECTED_PROJECT.workspaceId },
      { ...SELECTED_GITHUB_REPO, teamId: SELECTED_PROJECT.teamId },
      { ...SELECTED_GITHUB_REPO, projectId: SELECTED_PROJECT.projectId },
      { ...SELECTED_PROJECT, owner: "acme" },
      { ...SELECTED_PROJECT, repo: "widgets" },
      { ...SELECTED_PROJECT, repositoryId: "123456" },
      { ...SELECTED_GITHUB_REPO, provider: "gitlab" },
      { ...SELECTED_GITHUB_REPO, audiencePolicy: "public" },
    ];
    for (const binding of cases) {
      origin.publish(selectorPayload({ binding }));
      const failure = refusal(() => resolveAt(repo));
      expect(failure.code).toBe("remote.selector-unavailable");
    }
  });
});
