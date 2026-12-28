import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, test } from "bun:test";

const hook = join(import.meta.dir, "git-guard.mjs");

const GUARD_ENV_KEYS = [
  "MSTAR_BRANCH_GUARD",
  "MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT",
  "MSTAR_ALLOW_DESTRUCTIVE_GIT",
  "MSTAR_ALLOW_PR_MERGE",
  "MSTAR_ALLOW_PUBLISH",
];

function initGuardRepo(cwd, options = {}, extraDeletes = []) {
  const { env = {}, gitInit = true, branch = "main", withCommit = false } = options;
  if (gitInit) {
    const init = spawnSync("git", ["init", "-b", branch], { cwd, encoding: "utf8" });
    expect(init.status).toBe(0);
    if (withCommit) {
      const commit = spawnSync(
        "git",
        ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "init"],
        { cwd, encoding: "utf8" },
      );
      expect(commit.status).toBe(0);
    }
  }
  const cleanEnv = { ...process.env };
  for (const key of [...GUARD_ENV_KEYS, ...extraDeletes]) delete cleanEnv[key];
  return { ...cleanEnv, ...env };
}

function runGuard(command, options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "mstar-git-guard-"));
  try {
    const env = initGuardRepo(cwd, options);
    const result = spawnSync(process.execPath, [hook], {
      cwd,
      env,
      input: JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } }),
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    return result.stdout ? JSON.parse(result.stdout) : {};
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function parseHookStatuses(output) {
  return Array.from(output.matchAll(/\x1b\]7501;([^\x1b]*)\x1b\\/g), ([, body]) => {
    const fields = {};
    for (const pair of body.split(":")) {
      const separator = pair.indexOf("=");
      fields[pair.slice(0, separator)] = pair.slice(separator + 1);
    }
    return fields;
  });
}

function runGuardStatus(command, options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "mstar-git-guard-status-"));
  try {
    const env = initGuardRepo(cwd, options, ["REX_BLOCK", "MSTAR_REX_STATUS"]);
    const stdoutPath = join(cwd, "hook-stdout");
    const inputPath = `${stdoutPath}.stdin`;
    writeFileSync(inputPath, JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } }));
    const result = spawnSync(
      "/bin/sh",
      ["-c", process.platform === "darwin"
        ? 'exec script -q /dev/null /bin/sh -c "$MSTAR_HOOK_TEST_COMMAND" < /dev/null'
        : 'exec script -q -e -c "$MSTAR_HOOK_TEST_COMMAND" /dev/null'],
      {
        cwd,
        env: {
          ...env,
          MSTAR_HOOK_TEST_RUNTIME: process.execPath,
          MSTAR_HOOK_TEST_SCRIPT: hook,
          MSTAR_HOOK_TEST_STDOUT: stdoutPath,
          MSTAR_HOOK_TEST_INPUT: inputPath,
          MSTAR_HOOK_TEST_COMMAND: 'exec "$MSTAR_HOOK_TEST_RUNTIME" "$MSTAR_HOOK_TEST_SCRIPT" < "$MSTAR_HOOK_TEST_INPUT" > "$MSTAR_HOOK_TEST_STDOUT"',
        },
        encoding: "utf8",
      },
    );
    expect(result.error).toBeUndefined();
    const terminal = result.stdout ?? "";
    return {
      exitCode: result.status ?? -1,
      stdout: readFileSync(stdoutPath, "utf8"),
      terminal,
      statuses: parseHookStatuses(terminal),
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function expectDenied(command, requiredReasonTokens = [], options = {}) {
  const out = runGuard(command, options);
  expect(out.hookSpecificOutput?.permissionDecision).toBe("deny");
  const reason = out.hookSpecificOutput?.permissionDecisionReason ?? "";
  for (const token of requiredReasonTokens) {
    expect(reason).toContain(token);
  }
  return out;
}

describe("git-guard bare force push", () => {
  test.each(["git push --force origin main", "git push -f origin main", "git push origin +main:main"])(
    "denies %s",
    (command) => expect(runGuard(command).hookSpecificOutput?.permissionDecision).toBe("deny"),
  );

  test.each([
    "git push origin main",
    "git push --force-with-lease origin main",
    "git push -o +audit origin main",
    "git push +backup main",
    "git push --repo=origin main",
  ])("allows %s", (command) => expect(runGuard(command)).toEqual({}));

  test.each([
    "git push --repo=origin +main:main",
    "git push --recurse-submodules=check origin +main:main",
    "git push --unknown-flag origin main",
    "git push origin +main",
  ])("denies %s", (command) =>
    expect(runGuard(command).hookSpecificOutput?.permissionDecision).toBe("deny"));
});

describe("git-guard default branch commit", () => {
  test("denies direct commit on main", () => {
    expectDenied('git commit -m "wip"', ["MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1"], { withCommit: true });
  });

  test("allows commit on feature branch", () => {
    expect(runGuard('git commit -m "wip"', { branch: "feat/demo", withCommit: true })).toEqual({});
  });

  test("allows default-branch commit with env or prefix escape", () => {
    expect(runGuard('git commit -m "wip"', { env: { MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1" }, withCommit: true })).toEqual({});
    expect(runGuard('MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1 git commit -m "wip"', { withCommit: true })).toEqual({});
    expect(runGuard('git commit -m "wip"', { env: { MSTAR_BRANCH_GUARD: "off" }, withCommit: true })).toEqual({});
    expect(runGuard('MSTAR_BRANCH_GUARD=off git commit -m "wip"', { withCommit: true })).toEqual({});
  });

  test("evaluates each -C commit invocation independently and still checks pushes", () => {
    const base = mkdtempSync(join(tmpdir(), "mstar-git-guard-multi-"));
    try {
      const featureRepo = join(base, "feature");
      const mainRepo = join(base, "main");
      const nonGit = join(base, "not-a-repo");
      mkdirSync(featureRepo);
      mkdirSync(mainRepo);
      mkdirSync(nonGit);
      expect(spawnSync("git", ["init", "-b", "feat/ok"], { cwd: featureRepo }).status).toBe(0);
      expect(spawnSync("git", ["init", "-b", "main"], { cwd: mainRepo }).status).toBe(0);
      for (const repo of [featureRepo, mainRepo]) {
        expect(
          spawnSync(
            "git",
            ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "init"],
            { cwd: repo },
          ).status,
        ).toBe(0);
      }

      const invoke = (command) => {
        const cleanEnv = { ...process.env };
        delete cleanEnv.MSTAR_BRANCH_GUARD;
        delete cleanEnv.MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT;
        const result = spawnSync(process.execPath, [hook], {
          cwd: base,
          env: cleanEnv,
          input: JSON.stringify({ tool_name: "Bash", cwd: base, tool_input: { command } }),
          encoding: "utf8",
        });
        expect(result.status).toBe(0);
        return result.stdout ? JSON.parse(result.stdout) : {};
      };

      expect(
        invoke(`git -C ${featureRepo} commit -m "ok" && git -C ${mainRepo} commit -m "bad"`).hookSpecificOutput
          ?.permissionDecision,
      ).toBe("deny");
      expect(
        invoke(`git -C ${nonGit} commit -m "skip" && git -C ${mainRepo} commit -m "bad"`).hookSpecificOutput
          ?.permissionDecision,
      ).toBe("deny");
      expect(
        invoke(`git -C ${nonGit} commit -m "skip" && git push --force origin main`).hookSpecificOutput
          ?.permissionDecision,
      ).toBe("deny");
      expect(
        invoke(`git -C ${nonGit} push --force origin main`).hookSpecificOutput?.permissionDecision,
      ).toBe("deny");
      const failClosed = invoke(`git -C ${featureRepo} commit -m "ok" && git -C ${nonGit} commit -m "skip"`);
      expect(failClosed.hookSpecificOutput?.permissionDecision).toBe("deny");
      expect(failClosed.hookSpecificOutput?.permissionDecisionReason).toContain("fails closed");
      expect(failClosed.hookSpecificOutput?.permissionDecisionReason).toContain("MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("blocks cd, chained -C, work-tree, git-dir, inline/ambient GIT_*, and unresolvable write-target bypasses", () => {
    withBypassRepos(({ featureRepo, featureRepo2, mainRepo, group, nonGit, missing, invokeAt, assertDeny3Key }) => {
      assertDeny3Key(invokeAt(featureRepo, "cd ../main && git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../main; git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../main || git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "false || cd ../main && git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../main || cd ../feature-2 && git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../feature-2 || cd ../main && git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../group && cd sub && git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, 'cd "../main dir" && git commit -m x'), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "(cd ../main && git commit -m x)"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd - && git commit -m x"), "fails closed");

      assertDeny3Key(invokeAt(featureRepo, "git -C ../group -C sub commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "git -C ../group -C sub/deep commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "git -C../main commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "git -C../group -Csub commit -m x"), "default protected branch");

      assertDeny3Key(invokeAt(featureRepo, "git --work-tree=../main commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "git --work-tree ../main commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "git --git-dir=../main/.git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "git --git-dir ../main/.git commit -m x"), "default protected branch");
      assertDeny3Key(
        invokeAt(featureRepo, `git --git-dir=${mainRepo}/.git --work-tree=${featureRepo} commit -m x`),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(featureRepo, `git --git-dir=${featureRepo}/.git --work-tree=${mainRepo} commit -m x`),
        "default protected branch",
      );

      assertDeny3Key(invokeAt(featureRepo, `GIT_DIR=${mainRepo}/.git git commit -m x`), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, `export GIT_DIR=${mainRepo}/.git && git commit -m x`), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, `env GIT_DIR=${mainRepo}/.git git commit -m x`), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, `GIT_WORK_TREE=${mainRepo} git commit -m x`), "default protected branch");
      assertDeny3Key(
        invokeAt(featureRepo, `GIT_WORK_TREE=${mainRepo} git --git-dir=${featureRepo}/.git commit -m x`),
        "default protected branch",
      );

      assertDeny3Key(
        invokeAt(mainRepo, "git commit -m x", {
          GIT_DIR: join(featureRepo, ".git"),
          GIT_WORK_TREE: featureRepo,
          GIT_COMMON_DIR: join(featureRepo, ".git"),
          GIT_INDEX_FILE: join(featureRepo, ".git", "index"),
        }),
        "default protected branch",
      );

      for (const cmd of [
        `git -C ${missing} commit -m x`,
        `git -C ${nonGit} commit -m x`,
        `git --git-dir=${missing} commit -m x`,
        `git --work-tree=${missing} commit -m x`,
        `cd ${missing} && git commit -m x`,
        `GIT_DIR=${missing} git commit -m x`,
        `GIT_WORK_TREE=${missing} git commit -m x`,
        `GIT_COMMON_DIR=${missing} git commit -m x`,
        "GIT_DIR= git commit -m x",
        `git -C ${missing} push origin main`,
        `git -C ${nonGit} push origin main`,
        `git --git-dir=${missing} push origin main`,
        `git --work-tree=${missing} push origin main`,
        `cd ${missing} && git push origin main`,
        `GIT_DIR=${missing} git push origin main`,
      ]) {
        assertDeny3Key(invokeAt(featureRepo, cmd), "fails closed");
      }

      assertDeny3Key(invokeAt(featureRepo, "cd ../main && git push --force origin main"));
      assertDeny3Key(invokeAt(featureRepo, "git -C ../group -C sub push -f origin main"));
      assertDeny3Key(invokeAt(featureRepo, "git --work-tree=../main push origin +main:main"));
      assertDeny3Key(invokeAt(featureRepo, `GIT_DIR=${mainRepo}/.git git push --force origin main`));

      expect(invokeAt(featureRepo, "git commit -m ok")).toEqual({});
      expect(invokeAt(mainRepo, `git -C ${featureRepo} commit -m ok`)).toEqual({});
      expect(invokeAt(mainRepo, `git -C ${group} -C feat-sub commit -m ok`)).toEqual({});
      expect(invokeAt(mainRepo, `git -C ${featureRepo} -c user.name=Test commit -m ok`)).toEqual({});
      expect(invokeAt(mainRepo, `cd ${featureRepo} && git commit -m ok`)).toEqual({});
      expect(invokeAt(mainRepo, `cd ${featureRepo}; git commit -m ok`)).toEqual({});
      expect(invokeAt(featureRepo, "(cd ../main && git status) && git commit -m ok")).toEqual({});
      expect(invokeAt(featureRepo, "cd ../main && cd - && git commit -m ok")).toEqual({});
      expect(invokeAt(mainRepo, `git --git-dir=${featureRepo}/.git commit -m ok`)).toEqual({});
      expect(invokeAt(featureRepo, `git --work-tree=${featureRepo2} commit -m ok`)).toEqual({});
      expect(invokeAt(mainRepo, `git --git-dir=${featureRepo}/.git --work-tree=${nonGit} commit -m ok`)).toEqual({});
      expect(invokeAt(mainRepo, `GIT_DIR=${featureRepo}/.git git commit -m ok`)).toEqual({});
      expect(invokeAt(mainRepo, `git -C ${featureRepo} push origin feat/ok`)).toEqual({});
      expect(invokeAt(mainRepo, `cd ${featureRepo} && git push origin feat/ok`)).toEqual({});
    });
  }, 30_000);

  function withBypassRepos(fn) {
    const base = mkdtempSync(join(tmpdir(), "mstar-git-guard-fixa-"));
    try {
      const featureRepo = join(base, "feature");
      const featureRepo2 = join(base, "feature-2");
      const mainRepo = join(base, "main");
      const spacedMain = join(base, "main dir");
      const group = join(base, "group");
      const nestedMain = join(group, "sub");
      const nestedMainSub = join(nestedMain, "deep");
      const nestedFeature = join(group, "feat-sub");
      const nonGit = join(base, "not-a-repo");
      const missing = join(base, "does-not-exist");

      for (const dir of [featureRepo, featureRepo2, mainRepo, spacedMain, group, nestedMain, nestedMainSub, nestedFeature, nonGit]) {
        mkdirSync(dir, { recursive: true });
      }
      for (const [dir, branch] of [
        [featureRepo, "feat/ok"],
        [featureRepo2, "feat/other"],
        [mainRepo, "main"],
        [spacedMain, "main"],
        [nestedMain, "main"],
        [nestedFeature, "feat/sub"],
      ]) {
        expect(spawnSync("git", ["init", "-b", branch], { cwd: dir }).status).toBe(0);
        expect(
          spawnSync(
            "git",
            ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "init"],
            { cwd: dir },
          ).status,
        ).toBe(0);
      }

      const invokeAt = (cwd, command, envOverrides = {}) => {
        const cleanEnv = { ...process.env };
        delete cleanEnv.MSTAR_BRANCH_GUARD;
        delete cleanEnv.MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT;
        delete cleanEnv.GIT_DIR;
        delete cleanEnv.GIT_WORK_TREE;
        delete cleanEnv.GIT_COMMON_DIR;
        delete cleanEnv.GIT_INDEX_FILE;
        const result = spawnSync(process.execPath, [hook], {
          cwd,
          env: { ...cleanEnv, ...envOverrides },
          input: JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } }),
          encoding: "utf8",
        });
        expect(result.status).toBe(0);
        return result.stdout ? JSON.parse(result.stdout) : {};
      };

      const assertDeny3Key = (out, token) => {
        expect(out.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
        expect(out.hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(Object.keys(out.hookSpecificOutput).sort()).toEqual([
          "hookEventName",
          "permissionDecision",
          "permissionDecisionReason",
        ]);
        if (token) expect(out.hookSpecificOutput.permissionDecisionReason).toContain(token);
      };

      fn({ featureRepo, featureRepo2, mainRepo, group, nonGit, missing, invokeAt, assertDeny3Key });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }

  test("propagates every possible cwd into nested shell, eval, and env -S checks", () => {
    withBypassRepos(({ featureRepo, invokeAt, assertDeny3Key }) => {
      assertDeny3Key(invokeAt(featureRepo, "cd ../main || cd ../feature-2 && bash -c 'git commit -m x'"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../main || cd ../feature-2 && eval 'git commit -m x'"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../main || cd ../feature-2 && env -S 'git commit -m x'"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "cd ../main || cd ../feature-2 && env --split-string='git commit -m x'"), "default protected branch");
      expect(invokeAt(featureRepo, "cd ../feature-2 || cd ../feature && bash -c 'git commit -m x'")).toEqual({});
    });
  });

  test("evaluates command substitutions with the environment and cwd at their own position", () => {
    withBypassRepos(({ featureRepo, invokeAt, assertDeny3Key }) => {
      assertDeny3Key(invokeAt(featureRepo, 'echo "$(pnpm publish)"; export MSTAR_ALLOW_PUBLISH=1'), "MSTAR_ALLOW_PUBLISH=1");
      expect(invokeAt(featureRepo, 'export MSTAR_ALLOW_PUBLISH=1; echo "$(pnpm publish)"')).toEqual({});
      assertDeny3Key(invokeAt(featureRepo, 'cd ../main && echo "$(git commit -m x)"'), "default protected branch");
      expect(invokeAt(featureRepo, 'cd ../feature-2 && echo "$(git commit -m x)"')).toEqual({});
      expect(invokeAt(featureRepo, 'echo "$(git commit -m x)"; cd ../main')).toEqual({});
    });
  });

  test("blocks ambient process.env.GIT_DIR / GIT_WORK_TREE bypasses while honoring explicit clears and opt-outs", () => {
    withBypassRepos(({ featureRepo, featureRepo2, mainRepo, missing, invokeAt, assertDeny3Key }) => {
      assertDeny3Key(
        invokeAt(featureRepo, "git commit -m test", { GIT_DIR: join(mainRepo, ".git") }),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(featureRepo, "git commit -m test", { GIT_WORK_TREE: mainRepo }),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(featureRepo, "git commit -m test", {
          GIT_DIR: join(mainRepo, ".git"),
          GIT_WORK_TREE: featureRepo,
        }),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(featureRepo, `git -C ${featureRepo2} commit -m test`, { GIT_DIR: join(mainRepo, ".git") }),
        "default protected branch",
      );
      expect(invokeAt(featureRepo, "git commit -m ok", { GIT_DIR: missing })).toEqual({});
      expect(invokeAt(featureRepo, "git commit -m ok", { GIT_WORK_TREE: missing })).toEqual({});
      expect(
        invokeAt(featureRepo, "git commit -m ok", {
          GIT_DIR: join(mainRepo, ".git"),
          MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1",
        }),
      ).toEqual({});
      expect(
        invokeAt(featureRepo, "git commit -m ok", {
          GIT_DIR: join(mainRepo, ".git"),
          MSTAR_BRANCH_GUARD: "off",
        }),
      ).toEqual({});
      expect(
        invokeAt(featureRepo, "env -u GIT_DIR git commit -m x", { GIT_DIR: join(mainRepo, ".git") }),
      ).toEqual({});
      expect(
        invokeAt(featureRepo, "unset GIT_DIR && git commit -m x", { GIT_DIR: join(mainRepo, ".git") }),
      ).toEqual({});
      expect(
        invokeAt(featureRepo, "env -i PATH=/usr/bin:/bin git commit -m x", { GIT_DIR: join(mainRepo, ".git") }),
      ).toEqual({});
      expect(
        invokeAt(featureRepo, `git --git-dir=${featureRepo}/.git commit -m ok`, { GIT_DIR: join(mainRepo, ".git") }),
      ).toEqual({});
      assertDeny3Key(
        invokeAt(featureRepo, "env -u GIT_DIR git status && git commit -m x", { GIT_DIR: join(mainRepo, ".git") }),
        "default protected branch",
      );
    });
  });

  test("tracks env -C / --chdir / --chdir= / -C<dir> and fails closed on unresolvable targets", () => {
    withBypassRepos(({ featureRepo, mainRepo, invokeAt, assertDeny3Key }) => {
      assertDeny3Key(invokeAt(featureRepo, "env -C ../main git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "env --chdir=../main git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "env --chdir ../main git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "env -C../main git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "env -C ../group -C sub git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "env -C /nonexistent git commit -m x"), "fails closed");
      assertDeny3Key(invokeAt(featureRepo, "env --chdir=/nonexistent git push origin main"), "fails closed");
      assertDeny3Key(invokeAt(featureRepo, 'env -C "" git commit -m x'), "fails closed");
      assertDeny3Key(invokeAt(featureRepo, "env --chdir= git commit -m x"), "fails closed");
      assertDeny3Key(invokeAt(featureRepo, "env -iC ../main git commit -m x"), "default protected branch");
      expect(invokeAt(mainRepo, `env -C ${featureRepo} git commit -m ok`)).toEqual({});
      expect(invokeAt(featureRepo, "env -C ../main git status && git commit -m ok")).toEqual({});
    });
  });

  test("tracks env -u / --unset / -i / --ignore-environment and shell unset", () => {
    withBypassRepos(({ featureRepo, mainRepo, invokeAt, assertDeny3Key }) => {
      assertDeny3Key(
        invokeAt(mainRepo, `export GIT_DIR=${featureRepo}/.git && env -u GIT_DIR git commit -m x`),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, `export GIT_DIR=${featureRepo}/.git && env --unset=GIT_DIR git commit -m x`),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, `export GIT_DIR=${featureRepo}/.git && env --unset GIT_DIR git commit -m x`),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, `export GIT_DIR=${featureRepo}/.git && env -i PATH=/usr/bin:/bin git commit -m x`),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, `export GIT_DIR=${featureRepo}/.git && env --ignore-environment PATH=/usr/bin:/bin git commit -m x`),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, `export GIT_DIR=${featureRepo}/.git && unset GIT_DIR && git commit -m x`),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, "env -u MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT git commit -m x", {
          MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1",
        }),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, "unset MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT && git commit -m x", {
          MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1",
        }),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, "env -i PATH=/usr/bin:/bin git commit -m x", {
          MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT: "1",
        }),
        "default protected branch",
      );
      assertDeny3Key(
        invokeAt(mainRepo, "export MSTAR_BRANCH_GUARD=off && unset MSTAR_BRANCH_GUARD && git commit -m x"),
        "default protected branch",
      );
      expect(invokeAt(featureRepo, "env -u GIT_DIR git commit -m x")).toEqual({});
    });
  });

  test("tracks brace command groups and pushd/popd directory stacks", () => {
    withBypassRepos(({ featureRepo, mainRepo, invokeAt, assertDeny3Key }) => {
      assertDeny3Key(invokeAt(mainRepo, "{ git commit -m x; }"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "{ cd ../main; git commit -m x; }"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "{ cd ../main; } && git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "{ cd ../main; } || git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "{ { cd ../main; }; } && git commit -m x"), "default protected branch");
      assertDeny3Key(invokeAt(featureRepo, "pushd ../main && git commit -m x"), "default protected branch");
      assertDeny3Key(
        invokeAt(featureRepo, "pushd ../main && pushd ../feature-2 && popd && git commit -m x"),
        "default protected branch",
      );
      assertDeny3Key(invokeAt(featureRepo, "popd && git commit -m x"), "fails closed");
      assertDeny3Key(invokeAt(featureRepo, "pushd ../main || popd && git commit -m x"), "fails closed");
      assertDeny3Key(invokeAt(featureRepo, "pushd +1 && git commit -m x"), "fails closed");
      expect(invokeAt(featureRepo, "pushd ../main && popd && git commit -m x")).toEqual({});
      expect(invokeAt(featureRepo, "pushd ../main; popd; git commit -m x")).toEqual({});
      expect(invokeAt(featureRepo, "( { cd ../main; git status; } ) && git commit -m x")).toEqual({});
      expect(invokeAt(featureRepo, "{ git commit -m ok; }")).toEqual({});
    });
  });
});

describe("git-guard destructive git operations", () => {
  test.each([
    "git reset --hard",
    "git reset --hard HEAD~1",
    "git reset HEAD~1 --hard",
    "git -C repo reset --hard",
    "git checkout -- .",
    "git checkout -- src/a.ts",
    "git checkout HEAD -- src/a.ts",
    "git checkout .",
    "git checkout ./",
    "git checkout ..",
    "git checkout ../",
    "git checkout HEAD .",
    "git checkout HEAD ./",
    "git checkout HEAD ..",
    "git checkout main .",
    "git checkout -q HEAD .",
    "git checkout :/",
    "git checkout :/.",
    "git checkout :/./",
    "git checkout :(top).",
    "git checkout :(top)..",
    "git checkout HEAD :/",
    "git checkout HEAD src/a.ts .",
    "git checkout HEAD src/a.ts :/",
    "git restore src/a.ts",
    "git restore .",
    "git restore --worktree src/a.ts",
    "git restore --staged --worktree src/a.ts",
    "git restore -SW src/a.ts",
    "git restore -s HEAD~1 src/a.ts",
    "git stash drop",
    "git stash drop stash@{0}",
    "git stash clear",
    "git clean -f",
    "git clean --force",
    "git clean -fd",
    "git clean -fdx",
    "git clean -df",
    "git clean -d -f",
    "git clean -n --no-dry-run -fd",
    "git clean -nf --no-dry-run",
  ])("denies %s with recovery text", (command) => {
    expectDenied(command, ["MSTAR_ALLOW_DESTRUCTIVE_GIT=1", "MSTAR_BRANCH_GUARD=off"]);
  });

  test("denies destructive git even outside a git repository", () => {
    expectDenied("git reset --hard", ["MSTAR_ALLOW_DESTRUCTIVE_GIT=1"], { gitInit: false });
  });

  test("reports the offending checkout pathspec token when 3+ positionals are present", () => {
    expectDenied("git checkout HEAD src/a.ts :/", ["git checkout :/ is blocked"]);
    expectDenied("git checkout HEAD src/a.ts .", ["git checkout . is blocked"]);
    expectDenied("git checkout ..", ["git checkout .. is blocked"]);
    expectDenied("git checkout HEAD ..", ["git checkout .. is blocked"]);
    expectDenied("git checkout :/./", ["git checkout :/./ is blocked"]);
    expectDenied("git checkout :(top).", ["git checkout :(top). is blocked"]);
    expectDenied("git checkout :(top)..", ["git checkout :(top).. is blocked"]);
  });

  test.each([
    "git status",
    "git checkout -b feat/x",
    "git checkout main",
    "git checkout -",
    "git checkout src/file.ts",
    "git checkout --help",
    "git checkout -h",
    "git reset --soft HEAD~1",
    "git reset --mixed HEAD~1",
    "git reset HEAD src/a.ts",
    "git reset -- --hard",
    "git restore --staged src/a.ts",
    "git restore -S src/a.ts",
    "git restore -S -s HEAD src/a.ts",
    "git restore --staged -- -W",
    "git restore --help",
    "git stash",
    'git stash push -m "drop"',
    "git stash -m drop",
    "git stash list",
    "git stash show",
    "git stash pop",
    "git stash apply",
    "git clean -n",
    "git clean --dry-run",
    "git clean -nd",
    "git clean -nf",
    "git clean -n -e -f",
    "git clean --no-dry-run -n -fd",
  ])("allows safe command %s", (command) => {
    expect(runGuard(command)).toEqual({});
  });

  test("allows destructive git via process env, command prefix, export, or global opt-out", () => {
    expect(runGuard("git reset --hard", { env: { MSTAR_ALLOW_DESTRUCTIVE_GIT: "1" } })).toEqual({});
    expect(runGuard("MSTAR_ALLOW_DESTRUCTIVE_GIT=1 git reset --hard")).toEqual({});
    expect(runGuard("MSTAR_ALLOW_DESTRUCTIVE_GIT=1 git checkout -- .")).toEqual({});
    expect(runGuard("MSTAR_ALLOW_DESTRUCTIVE_GIT=1 git restore src/a.ts")).toEqual({});
    expect(runGuard("MSTAR_ALLOW_DESTRUCTIVE_GIT=1 git stash drop")).toEqual({});
    expect(runGuard("MSTAR_ALLOW_DESTRUCTIVE_GIT=1 git clean -fd")).toEqual({});
    expect(runGuard("export MSTAR_ALLOW_DESTRUCTIVE_GIT=1 && git clean -fd")).toEqual({});
    expect(runGuard("env MSTAR_ALLOW_DESTRUCTIVE_GIT=1 git stash clear")).toEqual({});
    expect(runGuard("git reset --hard", { env: { MSTAR_BRANCH_GUARD: "off" } })).toEqual({});
    expect(runGuard("MSTAR_BRANCH_GUARD=off git reset --hard")).toEqual({});
  });

  test("does not allow destructive git with an unrelated escape or prefix on an earlier segment", () => {
    expectDenied("MSTAR_ALLOW_PR_MERGE=1 git reset --hard", ["MSTAR_ALLOW_DESTRUCTIVE_GIT=1"]);
    expectDenied("MSTAR_ALLOW_DESTRUCTIVE_GIT=1 echo ok && git reset --hard", ["MSTAR_ALLOW_DESTRUCTIVE_GIT=1"]);
  });
});

describe("git-guard PR merge commands", () => {
  test.each([
    "gh pr merge 123",
    "gh pr merge 123 --squash --delete-branch",
    "gh pr merge --auto",
    "gh pr -R owner/repo merge 123",
    "gh -R owner/repo pr merge 123",
    "gh --repo owner/repo pr merge 123",
    "gh --repo=owner/repo pr merge 123",
    "gh -R=owner/repo pr merge 123",
    "gh -Rowner/repo pr merge 123",
    "gh --repo=owner/repo api -X PUT repos/o/r/pulls/1/merge",
    "gh -R owner/repo api -X PUT repos/o/r/pulls/1/merge",
    "gh -Rowner/repo api -iX PUT repos/o/r/pulls/$PR/merge",
    "gh --hostname ghe.example.com api -X PUT repos/o/r/pulls/$PR/merge",
    "gh -X PUT api repos/o/r/pulls/$PR/merge",
    "gh --method PUT api /repos/o/r/merge",
    "gh api repos/o/r/pulls/1/merge",
    "gh api /repos/o/r/pulls/42/merge -f merge_method=squash",
    "gh api https://api.github.com/repos/o/r/pulls/7/merge",
    "gh api -X PUT repos/o/r/pulls/$PR/merge",
    "gh api --method PUT repos/o/r/pulls/current/merge",
    "gh api --method=put /repos/o/r/merge",
    "gh api -XPUT repos/o/r/pulls/123/merge",
    "gh api -iX PUT repos/o/r/pulls/$PR/merge",
    "gh api -iXPUT /repos/o/r/merge",
    "gh api -sX PUT /repos/o/r/pulls/42/merge",
    "gh api -sX PUT /repos/o/r/pulls/$PR/merge",
  ])("denies %s with recovery text", (command) => {
    expectDenied(command, ["MSTAR_ALLOW_PR_MERGE=1", "MSTAR_BRANCH_GUARD=off"], { gitInit: false });
  });

  test.each([
    "gh pr view 123",
    "gh -R owner/repo pr view 123",
    "gh --repo owner/repo pr view 123",
    "gh --repo=owner/repo pr list",
    "gh -Rowner/repo pr checks 123",
    "gh -R owner/merge api -X PUT repos/o/r/pulls/123/update-branch",
    "gh -R owner/repo api -X GET repos/o/r/pulls/$PR/merge",
    "gh -h",
    "gh --help",
    "gh pr list",
    "gh pr checks 123",
    'gh pr create --title "merge fix"',
    "gh api repos/o/r/pulls/123",
    "gh api repos/o/r/pulls/123/reviews",
    'gh api repos/o/r/pulls/123/comments -f body="/pulls/1/merge"',
    "gh api -X PUT repos/o/r/pulls/123/update-branch",
    'gh api -iH "Accept: X" /repos/o/r/merge',
    "gh api -iHXPUT /repos/o/r/merge",
    'gh api -iH "X-Ref: /pulls/1/merge" repos/o/r/pulls/123',
    "gh api -iX GET /repos/o/r/merge",
    "gh api -iX GET repos/o/r/pulls/$PR/merge",
  ])("allows safe command %s", (command) => {
    expect(runGuard(command, { gitInit: false })).toEqual({});
  });

  test("allows PR merge via process env, command prefix, or global opt-out", () => {
    expect(runGuard("gh pr merge 123", { env: { MSTAR_ALLOW_PR_MERGE: "1" }, gitInit: false })).toEqual({});
    expect(runGuard("MSTAR_ALLOW_PR_MERGE=1 gh pr merge 123", { gitInit: false })).toEqual({});
    expect(runGuard("MSTAR_ALLOW_PR_MERGE=1 gh api repos/o/r/pulls/1/merge", { gitInit: false })).toEqual({});
    expect(runGuard("gh pr merge 123", { env: { MSTAR_BRANCH_GUARD: "off" }, gitInit: false })).toEqual({});
    expect(runGuard("MSTAR_BRANCH_GUARD=off gh pr merge 123", { gitInit: false })).toEqual({});
  });

  test("rejects unrelated escape for PR merge", () => {
    expectDenied("MSTAR_ALLOW_PUBLISH=1 gh pr merge 123", ["MSTAR_ALLOW_PR_MERGE=1"], { gitInit: false });
  });
});

describe("git-guard package publish commands", () => {
  test.each([
    "npm publish",
    "npm publish --access public --tag alpha",
    "npm --workspace @mstar-harness/cli publish",
    "npm -w packages/cli publish",
    "bun publish",
    "bun publish --access public",
    "bun --cwd packages/cli publish",
    "bun --cwd=packages/cli publish",
  ])("denies %s with recovery text", (command) => {
    expectDenied(command, ["MSTAR_ALLOW_PUBLISH=1", "MSTAR_BRANCH_GUARD=off"], { gitInit: false });
  });

  test.each([
    "npm test",
    "npm pack --dry-run",
    "npm run publish",
    "bun test hooks/git-guard.test.mjs",
    "bun run --cwd packages/cli build",
    "bun run publish",
  ])("allows safe command %s", (command) => {
    expect(runGuard(command, { gitInit: false })).toEqual({});
  });

  test("allows publish via process env, command prefix, or global opt-out", () => {
    expect(runGuard("npm publish", { env: { MSTAR_ALLOW_PUBLISH: "1" }, gitInit: false })).toEqual({});
    expect(runGuard("MSTAR_ALLOW_PUBLISH=1 npm publish", { gitInit: false })).toEqual({});
    expect(runGuard("MSTAR_ALLOW_PUBLISH=1 bun publish", { gitInit: false })).toEqual({});
    expect(runGuard("bun publish", { env: { MSTAR_BRANCH_GUARD: "off" }, gitInit: false })).toEqual({});
    expect(runGuard("MSTAR_BRANCH_GUARD=off npm publish", { gitInit: false })).toEqual({});
  });

  test("rejects unrelated escape for publish", () => {
    expectDenied("MSTAR_ALLOW_DESTRUCTIVE_GIT=1 npm publish", ["MSTAR_ALLOW_PUBLISH=1"], { gitInit: false });
  });
});

describe("git-guard multi-segment and quoting", () => {
  test.each([
    ["echo hi && git reset --hard", "MSTAR_ALLOW_DESTRUCTIVE_GIT=1"],
    ["git status; gh pr merge 123", "MSTAR_ALLOW_PR_MERGE=1"],
    ["git status || npm publish", "MSTAR_ALLOW_PUBLISH=1"],
    ["echo ok | bun publish", "MSTAR_ALLOW_PUBLISH=1"],
    ["echo a\ngit clean -fd", "MSTAR_ALLOW_DESTRUCTIVE_GIT=1"],
    ["(cd sub && git restore src/a.ts)", "MSTAR_ALLOW_DESTRUCTIVE_GIT=1"],
    ["command git reset --hard", "MSTAR_ALLOW_DESTRUCTIVE_GIT=1"],
    ["env npm publish", "MSTAR_ALLOW_PUBLISH=1"],
    ["echo ok & git reset --hard", "MSTAR_ALLOW_DESTRUCTIVE_GIT=1"],
    ["true & gh pr merge 123", "MSTAR_ALLOW_PR_MERGE=1"],
    ["true & npm publish", "MSTAR_ALLOW_PUBLISH=1"],
    ["git status & git push --force origin main", "MSTAR_BRANCH_GUARD=off"],
    ["git reset >&2 --hard", "MSTAR_ALLOW_DESTRUCTIVE_GIT=1"],
  ])("denies multi-segment or wrapped command %s", (command, escapeToken) => {
    expectDenied(command, [escapeToken]);
  });

  test.each([
    'echo "foo && git reset --hard"',
    "echo 'gh pr merge 123; npm publish'",
    "# git reset --hard\ngit status",
    'git commit -m "avoid; git reset --hard"',
    "echo ok & git status",
    "git status >&2",
  ])("does not false-trigger on quoted text or comments: %s", (command) => {
    expect(runGuard(command, { branch: "feat/demo" })).toEqual({});
  });
});

describe("git-guard wrappers, recursive commands, substitutions, and publish managers", () => {
  test.each([
    "env -S 'git push --force origin main'",
    "env --split-string='git push --force origin main'",
    "env -S'git push --force origin main'",
    'env -S"git push --force origin main"',
    "env -iS 'git push --force origin main'",
    "env -S 'git status; git push --force origin main'",
    "env -S 'git status && git reset --hard'",
    "env --split-string='git status; npm publish'",
    "stdbuf --output L git push --force origin main",
    "stdbuf --input L git reset --hard",
    "stdbuf --error L git reset --hard",
    "eval \"git push --force\"",
    "exec git push --force origin main",
    "nohup git reset --hard",
    "timeout 5 git reset --hard",
    "timeout -s SIGTERM 5 git reset --hard",
    "nice -n 10 git reset --hard",
    "nice -10 git reset --hard",
    "nice --10 git reset --hard",
    "stdbuf -oL git reset --hard",
    "\"$(git push --force)\"",
    "`git push --force`",
  ])("denies wrapped, nested, or substituted command %s", (command) => {
    expectDenied(command);
  });

  test.each([
    "sh -c 'git push --force origin main'",
    "bash -c 'git push --force origin main'",
    "zsh -c 'git push --force origin main'",
    "bash --login -c 'git push --force origin main'",
    "bash --norc -c 'git reset --hard'",
    "bash --noprofile -c 'git push --force origin main'",
  ])("denies shell -c nested command %s", (command) => {
    expectDenied(command);
  });

  test.each([
    "sh -c'git push --force origin main'",
    "bash -c'git push --force origin main'",
    "zsh -c'git push --force origin main'",
    "bash -lc'git push --force origin main'",
    "bash -lc 'git push --force origin main'",
    "bash -o errexit -c 'git push --force origin main'",
  ])("denies attached shell -c nested command %s", (command) => {
    expectDenied(command);
  });

  test("preserves env prefix escapes across env -S expansion", () => {
    expect(runGuard("MSTAR_ALLOW_PUBLISH=1 env -S 'pnpm publish'", { gitInit: false })).toEqual({});
  });

  test("denies sh -c commit on default branch", () => {
    expectDenied("sh -c 'git commit -m x'", ["MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1"], { withCommit: true });
  });

  test.each([
    "bash -c 'pnpm publish'",
    "sh -c 'yarn publish'",
    "zsh -c 'yarn npm publish'",
  ])("denies nested package publish %s", (command) => {
    expectDenied(command, ["MSTAR_ALLOW_PUBLISH=1", "MSTAR_BRANCH_GUARD=off"], { gitInit: false });
  });

  test.each([
    "pnpm publish",
    "pnpm --filter @mstar-harness/cli publish",
    "yarn publish",
    "yarn --cwd packages/cli publish",
    "yarn npm publish",
  ])("denies package publish via %s with recovery text", (command) => {
    expectDenied(command, ["MSTAR_ALLOW_PUBLISH=1", "MSTAR_BRANCH_GUARD=off"], { gitInit: false });
  });

  test.each([
    'echo "git push --force"',
    "git push origin main",
    "MSTAR_ALLOW_PUBLISH=1 pnpm publish",
    "MSTAR_ALLOW_PUBLISH=1 yarn npm publish",
    "echo '$(git push --force)'",
    "echo '`git push --force`'",
    'echo "\\$(git push --force)"',
    "# $(git push --force)",
    "echo ok # `git push --force`",
    "echo ok # $(git reset --hard)",
    "env -S 'git status'",
    "bash -lc 'git status'",
    "bash --norc -c 'git status'",
    "bash -o errexit -c 'git status'",
    "echo ok | git status",
    "timeout 5 git status",
    "MSTAR_ALLOW_DESTRUCTIVE_GIT=1 timeout 5 git reset --hard",
    "MSTAR_ALLOW_DESTRUCTIVE_GIT=1 nice -n 10 git reset --hard",
    "nice -n 10 git push origin main",
    "nice git status",
  ])("allows safe command or literal text %s", (command) => {
    expect(runGuard(command, { gitInit: false })).toEqual({});
  });

  test("propagates publish escape into nested shell commands", () => {
    expect(runGuard("MSTAR_ALLOW_PUBLISH=1 bash -c 'pnpm publish'", { gitInit: false })).toEqual({});
  });
});

describe("git-guard Rex status", () => {
  const cases = [
    ["enabled", { REX_BLOCK: "block-test", MSTAR_REX_STATUS: "1" }, ["blocked"]],
    ["disabled with 0", { REX_BLOCK: "block-test", MSTAR_REX_STATUS: "0" }, []],
    ["disabled with off", { REX_BLOCK: "block-test", MSTAR_REX_STATUS: "off" }, []],
    ["unavailable", { MSTAR_REX_STATUS: "1" }, []],
  ];

  test.each(cases)("%s preserves denial JSON and exit code with expected status output", (_name, env, expectedStates) => {
    const run = runGuardStatus("git reset --hard", { env });
    expect(run.exitCode).toBe(0);
    const denial = JSON.parse(run.stdout);
    expect(denial).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: denial.hookSpecificOutput.permissionDecisionReason,
      },
    });
    expect(Object.keys(denial.hookSpecificOutput).sort()).toEqual([
      "hookEventName",
      "permissionDecision",
      "permissionDecisionReason",
    ]);
    expect(denial.hookSpecificOutput.permissionDecisionReason).toContain("MSTAR_ALLOW_DESTRUCTIVE_GIT=1");
    expect(run.statuses.map((status) => status.state)).toEqual(expectedStates);
    if (expectedStates.length > 0) {
      expect(run.statuses[0]).toMatchObject({ id: "mstar/hook", app: "mstar", kind: "permission" });
    }
  });
});
