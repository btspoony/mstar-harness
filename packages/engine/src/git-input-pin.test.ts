/**
 * git-input-pin.test.ts -- proof for Git input pins.
 *
 * The suite runs against the real module, real Git and real checkouts in
 * per-test temporary workspaces: a pin is only useful if it reads what Git
 * actually stored. Checks are relational (pins differ / replay identical), so
 * no expected digest is computed or hard-coded here.
 *
 * Run with `bun test packages/engine/src/git-input-pin.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import {
  GitInputPinError,
  freezeGitInputs,
  readGitInputPin,
  verifyGitInputPin,
  type GitInputPin,
  type GitInputPinErrorCode,
} from "./git-input-pin.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-git-input-pin-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function repository(name: string): string {
  const root = realpathSync(mkdtempSync(join(ROOT, name)));
  git(root, "init", "-q");
  git(root, "config", "user.name", "pin fixture");
  git(root, "config", "user.email", "pin@example.invalid");
  return root;
}

function write(root: string, relativePath: string, content: string): void {
  const absolute = join(root, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function commitAll(root: string, message = "fixture"): string {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message, "--no-gpg-sign");
  return git(root, "rev-parse", "HEAD");
}

function head(root: string): string {
  return git(root, "rev-parse", "HEAD");
}

function freezeHead(root: string, paths: readonly string[]): GitInputPin {
  return freezeGitInputs(root, paths, head(root));
}

function refusalCode(run: () => unknown): GitInputPinErrorCode {
  try {
    run();
  } catch (error) {
    if (error instanceof GitInputPinError) return error.code;
    throw error;
  }
  throw new Error("expected GitInputPinError");
}

describe("freezeGitInputs", () => {
  test("freezes committed bytes, not the working tree", () => {
    const root = repository("blob-bytes");
    write(root, "docs/spec.md", "committed\n");
    const first = commitAll(root);
    const frozen = freezeHead(root, ["docs/spec.md"]);

    write(root, "docs/spec.md", "edited after the commit\n");
    expect(freezeHead(root, ["docs/spec.md"])).toEqual(frozen);
    expect(frozen.commit).toBe(first);

    const second = commitAll(root);
    const later = freezeHead(root, ["docs/spec.md"]);
    expect(later.commit).toBe(second);
    expect(later.inputs[0]?.sha256).not.toBe(frozen.inputs[0]?.sha256);
  });

  test("keeps outer whitespace and blank lines distinct from trimmed text", () => {
    const root = repository("whitespace");
    write(root, "docs/padded.md", "  padded  \n\n");
    write(root, "docs/trimmed.md", "padded");
    commitAll(root);

    const [padded, trimmed] = freezeHead(root, ["docs/padded.md", "docs/trimmed.md"]).inputs;
    expect(padded?.path).toBe("docs/padded.md");
    expect(padded?.sha256).not.toBe(trimmed?.sha256);
  });

  test("pins a committed symlink by its own path and link blob", () => {
    const root = repository("symlink");
    write(root, "docs/target.md", "# Target\n");
    symlinkSync("target.md", join(root, "docs/link.md"));
    commitAll(root);

    const pin = freezeHead(root, ["docs/link.md", "docs/target.md"]);
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/link.md", "docs/target.md"]);
    expect(pin.inputs[0]?.sha256).not.toBe(pin.inputs[1]?.sha256);

    rmSync(join(root, "docs/link.md"));
    write(root, "docs/elsewhere.md", "# Elsewhere\n");
    symlinkSync("elsewhere.md", join(root, "docs/link.md"));
    expect(freezeHead(root, ["docs/link.md", "docs/target.md"])).toEqual(pin);
  });

  test("refuses an input the commit does not hold", () => {
    const root = repository("missing");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    write(root, "docs/untracked.md", "# Later\n");

    expect(refusalCode(() => freezeHead(root, ["docs/spec.md", "docs/untracked.md"]))).toBe(
      "git-input-pin.input-missing",
    );
  });

  test("orders and dedupes repository-relative inputs from any checkout subdirectory", () => {
    const root = repository("ordering");
    write(root, "docs/b.md", "b\n");
    write(root, "docs/a.md", "a\n");
    commitAll(root);

    const pin = freezeHead(join(root, "docs"), ["b.md", join(root, "docs/a.md"), "b.md"]);
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/a.md", "docs/b.md"]);
  });

  test("refuses inputs outside the checkout", () => {
    const root = repository("external-root");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    const outside = realpathSync(mkdtempSync(join(ROOT, "outside-")));
    writeFileSync(join(outside, "foreign.md"), "# Foreign\n");

    expect(refusalCode(() => freezeHead(root, [join(outside, "foreign.md")]))).toBe(
      "git-input-pin.path-refused",
    );
    expect(refusalCode(() => freezeHead(root, ["../escape.md"]))).toBe("git-input-pin.path-refused");
  });

  test("refuses a root with no Git commit", () => {
    const plain = realpathSync(mkdtempSync(join(ROOT, "plain-")));
    expect(refusalCode(() => freezeGitInputs(plain, ["a.md"], "0".repeat(40)))).toBe(
      "git-input-pin.commit-unavailable",
    );
  });

  test("pins absolute and relative inputs through a symlinked checkout root", () => {
    const root = repository("symlinked");
    write(root, "docs/a.md", "a\n");
    write(root, "docs/b.md", "b\n");
    commitAll(root);
    const alias = join(ROOT, "symlinked-alias");
    symlinkSync(root, alias);

    const canonical = freezeHead(root, ["docs/b.md", "docs/a.md"]);
    expect(freezeHead(alias, ["docs/a.md", "docs/b.md"])).toEqual(canonical);
    expect(freezeHead(alias, [join(alias, "docs/b.md"), join(alias, "docs/a.md")])).toEqual(canonical);
    expect(freezeHead(alias, [join(root, "docs/a.md"), "docs/b.md"])).toEqual(canonical);
  });

  test("pins an absolute input elsewhere in the checkout through a subdirectory root", () => {
    const root = repository("alias-subdir");
    write(root, "docs/spec.md", "# Spec\n");
    write(root, "other/spec.md", "# Other\n");
    commitAll(root);
    const alias = join(ROOT, "alias-subdir-link");
    symlinkSync(root, alias);

    const pin = freezeHead(join(alias, "docs"), [join(alias, "other/spec.md"), "spec.md"]);
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/spec.md", "other/spec.md"]);
    expect(pin).toEqual(freezeHead(root, ["docs/spec.md", "other/spec.md"]));
  });

  test("freezes the supplied commit when HEAD has advanced past it", () => {
    const root = repository("admitted-commit");
    write(root, "docs/spec.md", "admitted\n");
    const admitted = commitAll(root);
    write(root, "docs/spec.md", "advanced\n");
    const advanced = commitAll(root, "advanced");
    expect(admitted).not.toBe(advanced);

    const pin = freezeGitInputs(root, ["docs/spec.md"], admitted);
    const atAdvanced = freezeHead(root, ["docs/spec.md"]);
    expect(pin.commit).toBe(admitted);
    expect(pin.inputs[0]?.sha256).not.toBe(atAdvanced.inputs[0]?.sha256);
    expect(verifyGitInputPin(root, pin)).toEqual({ state: "ok" });
  });

  test("refuses a commit this checkout does not hold", () => {
    const root = repository("absent-commit");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);

    expect(refusalCode(() => freezeGitInputs(root, ["docs/spec.md"], "0".repeat(40)))).toBe(
      "git-input-pin.commit-unavailable",
    );
    expect(refusalCode(() => freezeGitInputs(root, ["docs/spec.md"], "HEAD"))).toBe(
      "git-input-pin.commit-unavailable",
    );
  });

  test("replays to the same pin while the commit and inputs are unchanged", () => {
    const root = repository("replay");
    write(root, "docs/a.md", "a\n");
    write(root, "docs/b.md", "b\n");
    commitAll(root);

    expect(freezeHead(root, ["docs/b.md", "docs/a.md"])).toEqual(freezeHead(root, ["docs/a.md", "docs/b.md"]));
  });
});

describe("readGitInputPin", () => {
  test("reads no pin as null and a serialized pin as itself", () => {
    const root = repository("read");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    const pin = freezeHead(root, ["docs/spec.md"]);

    expect(readGitInputPin(null)).toBeNull();
    expect(readGitInputPin("  \n")).toBeNull();
    expect(readGitInputPin(JSON.stringify(pin))).toEqual(pin);
  });

  test("refuses a malformed stored pin or a path outside the repository", () => {
    const root = repository("read-malformed");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    const pin = freezeHead(root, ["docs/spec.md"]);
    const sha256 = pin.inputs[0]?.sha256 ?? "";

    expect(refusalCode(() => readGitInputPin("{"))).toBe("git-input-pin.malformed");
    expect(refusalCode(() => readGitInputPin(JSON.stringify({ ...pin, commit: "HEAD" })))).toBe("git-input-pin.malformed");
    expect(
      refusalCode(() => readGitInputPin(JSON.stringify({ ...pin, inputs: [{ path: "docs/spec.md", sha256: "ABC" }] }))),
    ).toBe("git-input-pin.malformed");
    expect(
      refusalCode(() => readGitInputPin(JSON.stringify({ ...pin, inputs: [{ path: "", sha256 }] }))),
    ).toBe("git-input-pin.malformed");
    expect(
      refusalCode(() => readGitInputPin(JSON.stringify({ ...pin, inputs: [{ path: "/etc/passwd", sha256 }] }))),
    ).toBe("git-input-pin.path-refused");
    expect(refusalCode(() => readGitInputPin(JSON.stringify({ ...pin, inputs: [{ path: "../up.md", sha256 }] })))).toBe(
      "git-input-pin.path-refused",
    );
  });
});

describe("verifyGitInputPin", () => {
  test("still verifies at the frozen commit after HEAD moves", () => {
    const root = repository("verify-later");
    write(root, "docs/spec.md", "frozen\n");
    const commit = commitAll(root);
    const pin = freezeHead(root, ["docs/spec.md"]);
    write(root, "docs/spec.md", "next\n");
    commitAll(root, "later");

    expect(pin.commit).toBe(commit);
    expect(verifyGitInputPin(root, pin)).toEqual({ state: "ok" });
  });

  test("reports changed and missing inputs against the frozen commit", () => {
    const root = repository("verify-drift");
    write(root, "docs/spec.md", "one\n");
    commitAll(root);
    const first = freezeHead(root, ["docs/spec.md"]);
    write(root, "docs/spec.md", "two\n");
    commitAll(root, "second");
    const second = freezeHead(root, ["docs/spec.md"]);

    const older = first.inputs[0];
    const newer = second.inputs[0];
    if (older === undefined || newer === undefined) throw new Error("each freeze pins one input");
    expect(older.sha256).not.toBe(newer.sha256);
    expect(verifyGitInputPin(root, second)).toEqual({ state: "ok" });

    const drifted: GitInputPin = {
      commit: second.commit,
      inputs: [
        { path: older.path, sha256: older.sha256 },
        { path: "docs/gone.md", sha256: older.sha256 },
      ],
    };
    expect(verifyGitInputPin(root, drifted)).toEqual({
      state: "changed",
      changed: ["docs/spec.md"],
      missing: ["docs/gone.md"],
    });
  });

  test("reports a commit this checkout does not hold", () => {
    const root = repository("verify-commit");
    write(root, "docs/spec.md", "x\n");
    commitAll(root);
    const foreign = repository("verify-commit-foreign");
    write(foreign, "docs/other.md", "other\n");
    const absent = commitAll(foreign, "foreign");

    expect(verifyGitInputPin(root, { commit: absent, inputs: [] })).toEqual({
      state: "commit-unavailable",
      commit: absent,
    });
  });
});
