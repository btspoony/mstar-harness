/**
 * scripts/prepare-release.ts — fragment `packages:` token validation and
 * routing, the prepare-time published-version gate, and the release-surface
 * version helpers it shares with `release:validate`.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  CATEGORY_ORDER,
  LOCKFILE_SYNC_TIMEOUT_MS,
  type RegistryFetch,
  buildSectionBody,
  bumpJsonVersion,
  bumpVersion,
  checkVersionCollision,
  parseFragment,
  publishedPackageNames,
  syncLockfile,
  syncRootDependencySpecs,
  validateFragmentCategory,
  validateFragmentPackages,
} from "./prepare-release.ts";
import {
  CHANGELOGS,
  RELEASE_VERSION_RE,
  RELEASED_WORKSPACES,
  VERSION_SURFACES,
  compareSemver,
  isPrereleaseVersion,
  lockfileHasWorkspacesSection,
  lockfileReleaseGate,
  lockfileRootRangeDrift,
  lockfileWorkspaceDrift,
  readVersionAt,
  workspaceVersionsFromLockfile,
} from "./release-surfaces.ts";

describe("validateFragmentPackages (release packages enum)", () => {
  test("cli, root (comma+space, mixed case 'CLI, Root') is valid and normalized lowercase", () => {
    const frag = parseFragment("mixed-case.md", `---
packages: CLI, Root
---
- bullet`);
    expect(frag.packages).toEqual(["cli", "root"]);
    expect(validateFragmentPackages(frag.packages, frag.file)).toEqual([]);
  });

  test("single unknown token produces one error naming file + token", () => {
    const errors = validateFragmentPackages(["root", "scripts"], "typo.md");
    expect(errors).toEqual([
      'typo.md: unknown packages token "scripts" (expected one of root|cli|opencode-v2|engine|commands|dsh|omp)',
    ]);
  });

  test("accepts published command package token", () => {
    expect(validateFragmentPackages(["commands"], "new-packages.md")).toEqual([]);
  });
  test("accepts the OpenCode V2 package token", () => {
    expect(validateFragmentPackages(["opencode-v2"], "new-packages.md")).toEqual([]);
  });

  test("collects every error across files/tokens (not first-error only)", () => {
    const errors = [
      ...validateFragmentPackages(["cli", "clii", "scripts"], "a.md"),
      ...validateFragmentPackages(["engine", "dshh"], "b.md"),
    ];
    expect(errors).toEqual([
      'a.md: unknown packages token "clii" (expected one of root|cli|opencode-v2|engine|commands|dsh|omp)',
      'a.md: unknown packages token "scripts" (expected one of root|cli|opencode-v2|engine|commands|dsh|omp)',
      'b.md: unknown packages token "dshh" (expected one of root|cli|opencode-v2|engine|commands|dsh|omp)',
    ]);
  });

  test("empty/whitespace tokens are filtered; empty packages: value defaults to [root]", () => {
    const empty = parseFragment("empty.md", `---
packages:
---
- bullet`);
    expect(empty.packages).toEqual(["root"]);
    expect(validateFragmentPackages(empty.packages, "empty.md")).toEqual([]);

    const ws = parseFragment("ws.md", `---
packages: root, , cli,
---
- bullet`);
    expect(ws.packages).toEqual(["root", "cli"]);
    expect(validateFragmentPackages(ws.packages, "ws.md")).toEqual([]);
  });
});

describe("syncRootDependencySpecs (hosted root manifest)", () => {
  const manifest = (spec: string) => `{
  "dependencies": {
    "@mstar-harness/engine": "${spec}",
  },
  "devDependencies": {
    "@mstar-harness/commands": "workspace:*"
  }
}
`;

  test("rewrites every workspace runtime dependency and leaves build links untouched", () => {
    const out = syncRootDependencySpecs(manifest("workspace:*"), "3.5.0");
    expect(out).toContain('"@mstar-harness/engine": "^3.5.0"');
    expect(out).toContain('"devDependencies": {\n    "@mstar-harness/commands": "workspace:*"\n  }');
  });

  test("leaves the internal commands devDependency workspace link untouched", () => {
    const out = syncRootDependencySpecs(manifest("^3.4.0"), "3.5.0");
    expect(out).toContain('"@mstar-harness/commands": "workspace:*"');
    expect(out).not.toContain('"@mstar-harness/commands": "^3.5.0"');
  });

  test("rewrites stale ranges to stable and prerelease release ranges", () => {
    expect(syncRootDependencySpecs(manifest("^3.4.0"), "3.5.0")).not.toContain("^3.4.0");
    expect(syncRootDependencySpecs(manifest("workspace:*"), "3.6.0-alpha.1")).toContain('"@mstar-harness/engine": "^3.6.0-alpha.1"');
  });
});

describe("workspaceVersionsFromLockfile (lockfile workspace facts)", () => {
  test("reads each workspace entry and skips the versionless root entry", () => {
    const lock = `{
  "lockfileVersion": 2,
  "workspaces": {
    "": { "name": "root" },
    "packages/a": { "name": "a", "version": "1.0.2" },
    "packages/b": {
      "name": "b",
      "version": "1.0.2",
      "dependencies": { "x": "1" },
    },
  },
}
`;
    expect(workspaceVersionsFromLockfile(lock)).toEqual([
      { path: "packages/a", version: "1.0.2" },
      { path: "packages/b", version: "1.0.2" },
    ]);
  });

  test("returns nothing (never throws) for a lockfile without a workspaces section", () => {
    const noSection = `{\n  "lockfileVersion": 2,\n}\n`;
    expect(workspaceVersionsFromLockfile(noSection)).toEqual([]);
    expect(workspaceVersionsFromLockfile("")).toEqual([]);
    expect(lockfileHasWorkspacesSection(noSection)).toBe(false);
    expect(lockfileHasWorkspacesSection("")).toBe(false);
  });

  test("an empty workspaces section is present but yields no entries", () => {
    const empty = `{\n  "workspaces": {},\n}\n`;
    expect(workspaceVersionsFromLockfile(empty)).toEqual([]);
    expect(lockfileHasWorkspacesSection(empty)).toBe(true);
  });

  test("root range drift: match, mismatch, missing name, and an absent section", () => {
    const lock = `{
  "workspaces": {
    "": { "name": "root", "dependencies": { "@mstar-harness/engine": "^1.0.2" } },
    "packages/cli": { "version": "1.0.2" },
  },
}
`;
    expect(lockfileRootRangeDrift(lock, { "@mstar-harness/engine": "^1.0.2" })).toEqual([]);
    expect(lockfileRootRangeDrift(lock, { "@mstar-harness/engine": "^1.0.1" })).toEqual([
      { name: "@mstar-harness/engine", expected: "^1.0.1", recorded: "^1.0.2" },
    ]);
    expect(lockfileRootRangeDrift(lock, { "@mstar-harness/engine": "^1.0.2", "@mstar-harness/cli": "^1.0.2" })).toEqual([
      { name: "@mstar-harness/cli", expected: "^1.0.2", recorded: "<missing>" },
    ]);
    expect(lockfileRootRangeDrift(`{\n  "lockfileVersion": 2,\n}\n`, { "@mstar-harness/engine": "^1.0.2" })).toEqual([
      { name: "@mstar-harness/engine", expected: "^1.0.2", recorded: "<missing>" },
    ]);
  });

  test("drift lists only bumped workspaces whose recorded version differs", () => {
    const lock = `{
  "workspaces": {
    "packages/engine": { "version": "1.0.1" },
    "packages/cli": { "version": "1.0.2" },
    "packages/private-fixture": { "version": "0.0.0" },
  },
}
`;
    const drift = lockfileWorkspaceDrift(lock, "1.0.2").map((d) => d.path);
    // Every released surface except the one recorded at the release version, and
    // never the private workspace that no release bumps.
    expect(drift).not.toContain("packages/cli");
    expect(drift).toContain("packages/engine");
    expect(drift).not.toContain("packages/private-fixture");
    expect(drift).toEqual(RELEASED_WORKSPACES.filter((p) => p !== "packages/cli"));
  });

  test("the release gate names every branch without reading files", () => {
    const lock = (at: (path: string) => string, range: string) => `{
  "workspaces": {
    "": { "name": "root", "dependencies": { "@mstar-harness/engine": ${JSON.stringify(range)} } },
${[...RELEASED_WORKSPACES, "packages/private-fixture"]
  .map((path) => `    "${path}": { "version": ${JSON.stringify(at(path))} },`)
  .join("\n")}
  },
}
`;
    const all = (version: string) => (path: string) => (path === "packages/private-fixture" ? "0.0.0" : version);

    expect(lockfileReleaseGate(undefined, "1.0.2", "v1.0.2")).toEqual({
      status: "skipped",
      lines: ["OK lockfile: none (skipped)"],
    });
    expect(lockfileReleaseGate(`{\n  "lockfileVersion": 2,\n}\n`, "1.0.2", "v1.0.2")).toEqual({
      status: "skipped",
      lines: ["OK lockfile: bun.lock has no workspaces section (skipped)"],
    });
    expect(lockfileReleaseGate(`{\n  "workspaces": {},\n}\n`, "1.0.2", "v1.0.2")).toEqual({
      status: "drift",
      lines: [
        "MISMATCH bun.lock workspace entries: bun.lock has a workspaces section with no readable versioned entries; cannot prove the release alignment",
      ],
      recovery: expect.stringContaining("bun install --lockfile-only --force"),
    });
    expect(lockfileReleaseGate(lock(all("1.0.2"), "^1.0.2"), "1.0.2", "v1.0.2")).toEqual({
      status: "ok",
      lines: [
        `OK lockfile: bun.lock (${RELEASED_WORKSPACES.length} released workspaces at 1.0.2, root ranges @mstar-harness/engine ^1.0.2)`,
      ],
    });

    const workspaceDrift = lockfileReleaseGate(lock(all("1.0.1"), "^1.0.2"), "1.0.2", "v1.0.2");
    expect(workspaceDrift.status).toBe("drift");
    expect(workspaceDrift.lines).toHaveLength(RELEASED_WORKSPACES.length);
    expect(workspaceDrift.lines).toContain(
      "MISMATCH bun.lock workspace version (packages/engine): tag v1.0.2 => 1.0.2, lockfile has 1.0.1",
    );
    expect(workspaceDrift.lines.join("\n")).not.toContain("packages/private-fixture");

    const rangeDrift = lockfileReleaseGate(lock(all("1.0.2"), "^1.0.1"), "1.0.2", "v1.0.2");
    expect(rangeDrift).toEqual({
      status: "drift",
      lines: ["MISMATCH bun.lock root range (@mstar-harness/engine): expected ^1.0.2, lockfile has ^1.0.1"],
      recovery: expect.stringContaining("bun install --lockfile-only --force"),
    });
  });
});

describe("syncLockfile (workspace versions)", () => {
  /**
   * One lockfile member per released workspace plus the never-bumped private, and a
   * root `""` entry carrying the shipped engine range. `at(path)` returns the version
   * to record; `range` returns the root range.
   */
  const lockfile = (at: (path: string) => string, range: string) =>
    `{\n  "lockfileVersion": 2,\n  "configVersion": 1,\n  "workspaces": {\n    "": {\n      "name": "root",\n      "dependencies": {\n        "@mstar-harness/engine": ${JSON.stringify(range)},\n      },\n    },\n${[
      ...RELEASED_WORKSPACES,
      "packages/private-fixture",
    ]
      .map(
        (path) =>
          `    "${path}": {\n      "name": "@mstar-harness/${path.split("/").pop()}",\n      "version": ${JSON.stringify(at(path))},\n    },\n`,
      )
      .join("")}  },\n}\n`;
  const atVersion = (version: string) => (path: string) => (path === "packages/private-fixture" ? "0.0.0" : version);
  /** Injected runner: no spawn, no network — it only decides what the sync sees. */
  const runner =
    (outcome: Partial<{ exitCode: number | null; signalCode: string | null; stdout: string; stderr: string }>) =>
    () => ({ exitCode: 0, signalCode: null, stdout: "", stderr: "", ...outcome });
  const dir = () => mkdtempSync(join(tmpdir(), "mstar-lockfile-"));

  test("reports synced once every bumped workspace records the release version", async () => {
    const tmp = dir();
    try {
      writeFileSync(join(tmp, "bun.lock"), lockfile(atVersion("1.0.1"), "^1.0.1"));
      const result = await syncLockfile("1.0.2", tmp, () => {
        writeFileSync(join(tmp, "bun.lock"), lockfile(atVersion("1.0.2"), "^1.0.2"));
        return runner({})();
      });
      expect(result).toEqual({
        status: "synced",
        message: expect.stringContaining(
          `${RELEASED_WORKSPACES.length} released workspaces at 1.0.2, root ranges @mstar-harness/engine ^1.0.2`,
        ),
      });
      const written = readFileSync(join(tmp, "bun.lock"), "utf8");
      expect(
        workspaceVersionsFromLockfile(written).every((e) => e.version === "1.0.2" || e.path === "packages/private-fixture"),
      ).toBe(true);
      expect(lockfileRootRangeDrift(written, { "@mstar-harness/engine": "^1.0.2" })).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("rejects when one bumped workspace still records the old version", async () => {
    const tmp = dir();
    try {
      writeFileSync(join(tmp, "bun.lock"), lockfile(atVersion("1.0.1"), "^1.0.1"));
      const stale = (path: string) => (path === "packages/engine" ? "1.0.1" : "1.0.2");
      await expect(
        syncLockfile("1.0.2", tmp, () => {
          writeFileSync(join(tmp, "bun.lock"), lockfile(stale, "^1.0.2"));
          return runner({})();
        }),
      ).rejects.toThrow(/still records packages\/engine version 1\.0\.1: bun declined/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("rejects when bun exits 0 but nothing moved", async () => {
    const tmp = dir();
    try {
      writeFileSync(join(tmp, "bun.lock"), lockfile(atVersion("1.0.1"), "^1.0.1"));
      await expect(syncLockfile("1.0.2", tmp, runner({}))).rejects.toThrow(/oven-sh\/bun#18906/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("rejects with the captured output when bun install exits non-zero", async () => {
    const tmp = dir();
    try {
      writeFileSync(join(tmp, "bun.lock"), lockfile(atVersion("1.0.1"), "^1.0.1"));
      await expect(syncLockfile("1.0.2", tmp, runner({ exitCode: 3, stderr: "boom" }))).rejects.toThrow(
        /bun install --lockfile-only failed:\nboom/,
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("names a signal kill that is not the configured timeout", async () => {
    const tmp = dir();
    try {
      writeFileSync(join(tmp, "bun.lock"), lockfile(atVersion("1.0.1"), "^1.0.1"));
      await expect(syncLockfile("1.0.2", tmp, runner({ exitCode: null, signalCode: "SIGKILL" }))).rejects.toThrow(
        /failed \(did not exit normally: SIGKILL\):/,
      );
      await expect(syncLockfile("1.0.2", tmp, runner({ exitCode: null, signalCode: "SIGTERM" }))).rejects.toThrow(
        new RegExp(`failed \\(timed out after ${LOCKFILE_SYNC_TIMEOUT_MS}ms\\):`),
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("skips a repo without a lockfile instead of creating one", async () => {
    const tmp = dir();
    try {
      let spawned = false;
      const result = await syncLockfile("1.0.1", tmp, () => {
        spawned = true;
        return runner({})();
      });
      expect(result.status).toBe("skipped");
      expect(result.message).toContain("skipped");
      expect(spawned).toBe(false);
      expect(existsSync(join(tmp, "bun.lock"))).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  /**
   * One real-bun case keeps the delegate-to-bun claim end-to-end. Manifests use the
   * production shape: plain `dependencies` ranges plus `workspace:*` links inside
   * packages. The dev+peer pair on `@mstar-harness/omp` is a measured bun-1.4.0
   * trigger for this fixture only (the repo root has no such pair) — bun 1.4.0
   * leaves workspace metadata alone when only versions moved (oven-sh/bun#18906).
   */
  test("rewrites the real lockfile's workspace versions through bun", async () => {
    const tmp = dir();
    const root = (version: string) =>
      JSON.stringify({
        name: "root",
        version,
        private: true,
        workspaces: ["packages/*"],
        dependencies: { "@mstar-harness/engine": `^${version}` },
        devDependencies: { "@mstar-harness/omp": "workspace:*" },
        peerDependencies: { "@mstar-harness/omp": ">=1.0.0" },
      });
    const write = (version: string) => {
      writeFileSync(join(tmp, "package.json"), root(version));
      for (const path of [...RELEASED_WORKSPACES, "packages/private-fixture"]) {
        mkdirSync(join(tmp, path), { recursive: true });
        writeFileSync(
          join(tmp, path, "package.json"),
          JSON.stringify({ name: `@mstar-harness/${path.split("/").pop()}`, version: path === "packages/private-fixture" ? "0.0.0" : version }),
        );
      }
    };
    try {
      write("1.0.1");
      const seeded = Bun.spawnSync([process.execPath, "install", "--lockfile-only", "--ignore-scripts"], {
        cwd: tmp,
        timeout: LOCKFILE_SYNC_TIMEOUT_MS,
      });
      expect(seeded.exitCode).toBe(0);

      write("1.0.2");
      const result = await syncLockfile("1.0.2", tmp);
      expect(result.status).toBe("synced");

      const lock = readFileSync(join(tmp, "bun.lock"), "utf8");
      expect(lock).toContain(`"@mstar-harness/engine": "^1.0.2"`);
      expect(lock.match(/"version": "1\.0\.2"/g)).toHaveLength(RELEASED_WORKSPACES.length);
      expect(lock).not.toContain("1.0.1");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("RELEASE_VERSION_RE / isPrereleaseVersion (shared release version contract)", () => {
  test("accepts stable and prerelease versions", () => {
    expect(RELEASE_VERSION_RE.test("3.6.0")).toBe(true);
    expect(RELEASE_VERSION_RE.test("3.6.0-alpha.1")).toBe(true);
  });

  test("rejects malformed versions (short core, v-prefix, build metadata)", () => {
    expect(RELEASE_VERSION_RE.test("3.6")).toBe(false);
    expect(RELEASE_VERSION_RE.test("v3.6.0")).toBe(false);
    expect(RELEASE_VERSION_RE.test("3.6.0-alpha.1+build")).toBe(false);
  });

  test("rejects prerelease identifiers violating semver §9 grammar", () => {
    expect(RELEASE_VERSION_RE.test("3.6.0-alpha..1")).toBe(false);
    expect(RELEASE_VERSION_RE.test("3.6.0-alpha.01")).toBe(false);
    expect(RELEASE_VERSION_RE.test("3.6.0-.alpha")).toBe(false);
  });

  test("accepts a bare numeric prerelease identifier", () => {
    expect(RELEASE_VERSION_RE.test("3.6.0-0")).toBe(true);
  });

  test("isPrereleaseVersion flags only versions with a suffix", () => {
    expect(isPrereleaseVersion("3.6.0")).toBe(false);
    expect(isPrereleaseVersion("3.6.0-alpha.1")).toBe(true);
  });
});

describe("compareSemver (prerelease-aware, semver 2.0.0 §11)", () => {
  test("prerelease sorts below the same core release", () => {
    expect(compareSemver("3.6.0-alpha.1", "3.6.0")).toBeLessThan(0);
  });

  test("prerelease of a newer core outranks an older stable", () => {
    expect(compareSemver("3.6.0-alpha.1", "3.5.9")).toBeGreaterThan(0);
  });

  test("numeric prerelease identifiers compare numerically", () => {
    expect(compareSemver("3.6.0-alpha.1", "3.6.0-alpha.2")).toBeLessThan(0);
    expect(compareSemver("3.6.0-alpha.10", "3.6.0-alpha.9")).toBeGreaterThan(0);
  });

  test("alphanumeric identifiers sort ASCII-lexically after numeric", () => {
    expect(compareSemver("3.6.0-alpha.1", "3.6.0-beta")).toBeLessThan(0);
  });

});

describe("bumpVersion (auto-bump, prerelease graduation)", () => {
  const parts = (v: string): [number, number, number] => {
    const [a, b, c] = v.split(".").map((n) => parseInt(n, 10));
    return [a, b, c];
  };

  test("a patch bump keeps major and minor and advances the patch", () => {
    const from = "7.4.2";
    const to = bumpVersion(from, "patch");
    const [maj, min, pat] = parts(from);
    expect(parts(to)).toEqual([maj, min, pat + 1]);
  });

  test("a minor bump keeps the major and zeroes the rest", () => {
    const from = "7.4.2";
    const [maj] = parts(from);
    expect(parts(bumpVersion(from, "minor"))).toEqual([maj, parts(from)[1] + 1, 0]);
  });

  test("a prerelease graduates to its own core on a patch and drops the tag", () => {
    const from = "7.5.0-alpha.3";
    const to = bumpVersion(from, "patch");
    expect(to).toBe(parts(from).join("."));
    expect(to).not.toContain("-");
  });

  test("a prerelease takes the next minor core on a minor", () => {
    const from = "7.5.0-alpha.3";
    const [maj, min] = parts(from);
    expect(parts(bumpVersion(from, "minor"))).toEqual([maj, min + 1, 0]);
  });
});

describe("marketplace manifest surfaces (nested version locator)", () => {
  test("Qoder manifest participates in release version alignment", () => {
    const root = new URL("../", import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL(".qoder-plugin/plugin.json", root), "utf8"));
    const version = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).version;
    expect(manifest.version).toBe(version);
    expect(VERSION_SURFACES.some((surface) => surface.path === ".qoder-plugin/plugin.json")).toBe(true);
    for (const component of [manifest.hooks, manifest.mcpServers]) {
      expect(existsSync(new URL(component, root))).toBe(true);
    }
  });
  test("Devin native manifest participates in release version alignment", () => {
    const root = new URL("../", import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL(".devin-plugin/plugin.json", root), "utf8"));
    const version = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).version;
    expect(manifest.version).toBe(version);
    expect(VERSION_SURFACES.some((surface) => surface.path === ".devin-plugin/plugin.json")).toBe(true);
    expect(manifest.skills).toBe(JSON.parse(readFileSync(new URL(".kimi-plugin/plugin.json", root), "utf8")).skills);
    expect(manifest.mcpServers["morning-star"].args).toContain("mcp");
    expect(manifest.hooks).toBeUndefined();
  });
  test("all marketplace manifests are version surfaces located at plugins.0.version", () => {
    const nested = VERSION_SURFACES.filter((s) => s.versionPath !== undefined);
    expect(nested.map((s) => s.path).sort()).toEqual([
      ".claude-plugin/marketplace.json",
      ".step-plugin/marketplace.json",
      "marketplace.json",
    ]);
    for (const s of nested) expect(s.versionPath).toBe("plugins.0.version");
  });
  test("commands remain versioned; the standalone MCP package is retired", () => {
    expect(VERSION_SURFACES.map((surface) => surface.path)).toContain("packages/commands/package.json");
    expect(VERSION_SURFACES.map((surface) => surface.path)).not.toContain("packages/mcp/package.json");
    expect(CHANGELOGS.map((surface) => surface.pkg)).toContain("commands");
    expect(CHANGELOGS.map((surface) => surface.pkg)).not.toContain("mcp");
  });

  test("readVersionAt walks the dotted locator and stops at absent keys", () => {
    const doc = { version: "1.0.0", plugins: [{ name: "x", version: "2.0.0" }] };
    expect(readVersionAt(doc, "plugins.9.version")).toBeUndefined();
    expect(readVersionAt(doc, "plugins.0.name")).toBe("x");
    expect(readVersionAt(doc, "plugins.1.version")).toBeUndefined();
  });
});

describe("bumpJsonVersion (locator-aware bump)", () => {
  const MARKETPLACE_FIXTURE = JSON.stringify(
    {
      name: "mstar-local",
      plugins: [{ name: "morning-star-harness", version: "3.7.0", source: { source: "github" } }],
    },
    null,
    2,
  );

  /**
   * Invariant: `process.cwd()` is captured before `chdir` and restored, and
   * the temp dir removed, in `finally` — even when `fn` throws (asserted by
   * the dedicated restoration test below).
   */
  async function withTempCwd(files: Record<string, string>, fn: () => Promise<void>): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), "mstar-release-"));
    const prevCwd = process.cwd();
    process.chdir(dir);
    try {
      for (const [name, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), content);
      }
      await fn();
    } finally {
      process.chdir(prevCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("fails loud when the located version is not the current release", async () => {
    await withTempCwd({ "marketplace.json": MARKETPLACE_FIXTURE }, async () => {
      await expect(bumpJsonVersion("marketplace.json", "9.9.9", "3.7.1", "plugins.0.version")).rejects.toThrow(
        /version at "plugins.0.version" is 3.7.0, expected "9.9.9"/,
      );
    });
  });

  test("withTempCwd restores process.cwd() even when the callback throws", async () => {
    const before = process.cwd();
    await expect(
      withTempCwd({ "x.json": "{}" }, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(process.cwd()).toBe(before);
  });
});

describe("checkVersionCollision (prepare-time published-version gate)", () => {
  const NAMES = ["@mstar-harness/cli", "@mstar-harness/engine"];
  const answering = (status: number): RegistryFetch => async () => ({ status });

  test("a target version already published is refused, naming the recovery", async () => {
    const result = await checkVersionCollision("3.9.3", NAMES, answering(200));
    expect(result.status).toBe("published");
    expect(result.message).toContain("@mstar-harness/cli");
    expect(result.message).toContain("already published");
    expect(result.message).toContain("bun run release:prepare -- 3.9.4");
  });

  test("an unpublished version clears every surface (one read per package)", async () => {
    const urls: string[] = [];
    const result = await checkVersionCollision("3.12.0", NAMES, async (url) => {
      urls.push(url);
      return { status: 404 };
    });
    expect(result.status).toBe("free");
    expect(urls).toEqual([
      "https://registry.npmjs.org/%40mstar-harness%2Fcli/3.12.0",
      "https://registry.npmjs.org/%40mstar-harness%2Fengine/3.12.0",
    ]);
  });

  test("a published surface is decisive even when an earlier sibling read fails", async () => {
    const result = await checkVersionCollision("3.9.3", NAMES, async (url) => {
      if (url.includes("cli")) throw new Error("getaddrinfo ENOTFOUND");
      return { status: 200 };
    });
    expect(result.status).toBe("published");
    expect(result.message).toContain("@mstar-harness/engine");
  });

  test("an unreachable registry states the skip instead of passing silently", async () => {
    const result = await checkVersionCollision("3.9.3", NAMES, async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    });
    expect(result.status).toBe("skipped");
    expect(result.message).toContain("SKIPPED");
    expect(result.message).toContain("getaddrinfo ENOTFOUND");
    expect(result.message).toContain("NOT verified as unpublished");
  });

  test("a registry answer other than 200/404 is a stated skip, not a pass", async () => {
    const result = await checkVersionCollision("3.9.3", NAMES, answering(503));
    expect(result.status).toBe("skipped");
    expect(result.message).toContain("HTTP 503");
    expect(result.message).toContain("@mstar-harness/cli");
  });

  test("a hung registry read is bounded and degrades to the stated skip", async () => {
    const neverSettles: RegistryFetch = (_url, init) => {
      const { promise, reject } = Promise.withResolvers<{ status: number }>();
      if (init.signal.aborted) reject(init.signal.reason);
      else init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
      return promise;
    };
    const started = Date.now();
    const result = await checkVersionCollision("3.9.3", NAMES, neverSettles, 25);
    expect(result.status).toBe("skipped");
    expect(result.message).toContain("NOT verified as unpublished");
    // Two packages share one deadline: not timeoutMs per package.
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe("publishedPackageNames (release surfaces on the registry)", () => {
  /** Controlled workspace: one publishable package, one private package, one
   * non-npm surface. Returns the surface list the discovery reads. */
  async function withFixtureWorkspace(fn: (surfaces: { path: string }[]) => Promise<void>): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), "mstar-surfaces-"));
    const prevCwd = process.cwd();
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "workspace-root", version: "1.0.0" }));
      writeFileSync(join(dir, "plugin.json"), JSON.stringify({ name: "portable-manifest" }));
      for (const [pkg, manifest] of [
        ["published", { name: "@mstar-harness/published", version: "1.0.0" }],
        ["private-one", { name: "@mstar-harness/private-one", version: "1.0.0", private: true }],
        ["nameless", { version: "1.0.0" }],
      ] as const) {
        mkdirSync(join(dir, "packages", pkg), { recursive: true });
        writeFileSync(join(dir, "packages", pkg, "package.json"), JSON.stringify(manifest));
      }
      process.chdir(dir);
      await fn([
        { path: "package.json" },
        { path: "plugin.json" },
        { path: "packages/published/package.json" },
        { path: "packages/private-one/package.json" },
        { path: "packages/nameless/package.json" },
      ]);
    } finally {
      process.chdir(prevCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("probes public npm package names only: the private root, plugin manifests, private and nameless packages are excluded", async () => {
    await withFixtureWorkspace(async (surfaces) => {
      expect(await publishedPackageNames(surfaces)).toEqual(["@mstar-harness/published"]);
    });
  });

  test("the production surface list yields only scoped npm package names", async () => {
    const names = await publishedPackageNames();
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((name) => /^@mstar-harness\//.test(name))).toBe(true);
  });
});

describe("fragment routing (unreleased fragment -> package changelog)", () => {
  /** The changelog input contract: `parseFragment` splits frontmatter, the
   * language blocks and `packages` routing. Fixture-driven, so these assertions
   * pin the contract and not one historical fragment file. */
  const FRAGMENT = `---
category: Changed
packages: engine, cli
---

- English bullet.

<!-- CN -->
- 中文要点。
`;

  test("packages: tokens route to exactly those changelogs", () => {
    const frag = parseFragment("fixture.md", FRAGMENT);
    expect(frag.packages).toEqual(["engine", "cli"]);
    expect(frag.category).toBe("Changed");
    expect(validateFragmentPackages(frag.packages, frag.file)).toEqual([]);
    expect(CHANGELOGS.filter((target) => frag.packages.includes(target.pkg)).map((target) => target.path)).toEqual([
      "packages/cli/CHANGELOG.md",
      "packages/engine/CHANGELOG.md",
    ]);
  });

  test("the CN block is split out of the English body", () => {
    const frag = parseFragment("fixture.md", FRAGMENT);
    expect(frag.en).toContain("English bullet");
    expect(frag.cn).toContain("中文要点");
    // A package changelog is EN-only, so CN text left in the EN body would be
    // assembled into it as an English bullet.
    expect(frag.en).not.toMatch(/[\u4e00-\u9fff]/);
  });

  test("every unreleased fragment declares frontmatter with known packages and category tokens", async () => {
    // A successful release archives every fragment and legitimately empties this
    // queue, so the invariant is asserted per fragment and holds vacuously then.
    const dir = join(import.meta.dir, "..", ".changes", "unreleased");
    const problems: string[] = [];
    for (const file of readdirSync(dir).filter((entry) => entry.endsWith(".md"))) {
      const text = await Bun.file(join(dir, file)).text();
      const frag = parseFragment(file, text);
      // Without frontmatter the assembler defaults the fragment to `root`, so an
      // engine change silently lands in the root changelogs.
      if (!text.startsWith("---")) problems.push(`${file}: no frontmatter (routed to ${frag.packages.join(", ")})`);
      problems.push(...validateFragmentPackages(frag.packages, file));
      // why: an unknown category is refused only at release time, so the PR that adds
      // the fragment must fail here instead of poisoning the next release.
      problems.push(...validateFragmentCategory(frag.category, file));
    }
    expect(problems).toEqual([]);
  });
});

describe("changelog category sections", () => {
  const rootEn = CHANGELOGS.find((target) => target.pkg === "root" && target.lang === "en")!;
  const frag = (category: string | undefined, bullet: string, packages = ["root"]) => ({
    file: `${bullet}.md`,
    category,
    packages,
    en: `- ${bullet}`,
    cn: "",
  });

  test("an omitted category renders under Changed, never Harness", () => {
    const body = buildSectionBody(rootEn, [frag(undefined, "unlabelled")], "9.9.9");
    expect(body).toContain("### Changed");
    expect(body).not.toContain("### Harness");
  });

  test("Breaking renders before Added and the other kinds", () => {
    const body = buildSectionBody(rootEn, [frag("Added", "added"), frag("Breaking", "breaking")], "9.9.9");
    expect(body).toContain("### Breaking");
    expect(body).toContain("### Added");
    expect(body.indexOf("### Breaking")).toBeLessThan(body.indexOf("### Added"));
  });

  test("package changelogs also render one section per kind", () => {
    const cliEn = CHANGELOGS.find((target) => target.pkg === "cli" && target.lang === "en")!;
    const body = buildSectionBody(
      cliEn,
      [frag("Added", "added", ["cli"]), frag("Fixed", "fixed", ["cli"])],
      "9.9.9",
    );
    expect(body).toContain("### Added");
    expect(body).toContain("### Fixed");
    expect(body.indexOf("### Added")).toBeLessThan(body.indexOf("### Fixed"));
  });

  test("an unknown explicit category is refused; every kind and omission is accepted", () => {
    expect(validateFragmentCategory("Harness", "f.md")).toHaveLength(1);
    expect(validateFragmentCategory(undefined, "f.md")).toEqual([]);
    for (const category of CATEGORY_ORDER) expect(validateFragmentCategory(category, "f.md")).toEqual([]);
  });

  test("Version alignment names every surface family in VERSION_SURFACES in both languages", () => {
    const version = "9.9.9";
    const rootTargets = CHANGELOGS.filter((target) => target.pkg === "root");
    expect(rootTargets.map((target) => target.lang).sort()).toEqual(["cn", "en"]);
    const packages = VERSION_SURFACES.map((surface) => surface.label).filter((label) => label.startsWith("@mstar-harness/"));
    const hosts = VERSION_SURFACES.map((surface) => surface.label)
      .filter((label) => label.endsWith(" plugin"))
      .map((label) => label.slice(0, -" plugin".length));
    const marketplaces = VERSION_SURFACES.filter((surface) => surface.label.endsWith(" marketplace manifest")).length;
    expect(packages.length).toBeGreaterThan(0);
    expect(hosts.length).toBeGreaterThan(0);
    for (const target of rootTargets) {
      const body = buildSectionBody(target, [], version);
      expect(body).toContain(`**→ ${version}**`);
      if (target.lang === "en") {
        for (const surface of VERSION_SURFACES) expect(body).toContain(surface.label);
      } else {
        expect(body).toContain("monorepo 根");
        expect(body).toContain("Agent Plugins 清单");
        expect(body.match(/marketplace 清单/g)).toHaveLength(marketplaces);
      }
      for (const pkg of packages) expect(body).toContain(pkg);
      for (const host of hosts) expect(body).toContain(host);
    }
  });
});
