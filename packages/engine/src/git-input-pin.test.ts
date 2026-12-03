/**
 * git-input-pin.test.ts -- proof for Git input pins.
 *
 * The suite runs against the real module, real Git and real checkouts in
 * per-test temporary workspaces: a pin is only useful if it reads what Git
 * actually stored.
 *
 * Run with `bun test packages/engine/src/git-input-pin.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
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
  test("hashes the committed blob, never the working tree", () => {
    const root = repository("blob-bytes");
    write(root, "docs/spec.md", "committed\n");
    const commit = commitAll(root);
    write(root, "docs/spec.md", "edited after the commit\n");

    expect(freezeGitInputs(root, ["docs/spec.md"])).toEqual({
      commit,
      inputs: [{ path: "docs/spec.md", sha256: sha256("committed\n") }],
    });
  });

  test("hashes outer whitespace and blank lines exactly", () => {
    const root = repository("whitespace");
    const blob = "  padded  \n\n";
    write(root, "docs/padded.md", blob);
    commitAll(root);

    const pin = freezeGitInputs(root, ["docs/padded.md"]);
    expect(pin.inputs[0]?.sha256).toBe(sha256(blob));
    expect(pin.inputs[0]?.sha256).not.toBe(sha256(blob.trim()));
  });

  test("refuses an input the commit does not hold", () => {
    const root = repository("missing");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    write(root, "docs/untracked.md", "# Later\n");

    expect(refusalCode(() => freezeGitInputs(root, ["docs/spec.md", "docs/untracked.md"]))).toBe(
      "git-input-pin.input-missing",
    );
  });

  test("orders and dedupes repository-relative inputs from any checkout subdirectory", () => {
    const root = repository("ordering");
    write(root, "docs/b.md", "b\n");
    write(root, "docs/a.md", "a\n");
    commitAll(root);

    const pin = freezeGitInputs(join(root, "docs"), ["b.md", join(root, "docs/a.md"), "b.md"]);
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/a.md", "docs/b.md"]);
  });

  test("refuses inputs outside the checkout", () => {
    const root = repository("external-root");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    const outside = realpathSync(mkdtempSync(join(ROOT, "outside-")));
    writeFileSync(join(outside, "foreign.md"), "# Foreign\n");

    expect(refusalCode(() => freezeGitInputs(root, [join(outside, "foreign.md")]))).toBe(
      "git-input-pin.path-refused",
    );
    expect(refusalCode(() => freezeGitInputs(root, ["../escape.md"]))).toBe("git-input-pin.path-refused");
  });

  test("refuses a root with no Git commit", () => {
    const plain = realpathSync(mkdtempSync(join(ROOT, "plain-")));
    expect(refusalCode(() => freezeGitInputs(plain, ["a.md"]))).toBe("git-input-pin.commit-unavailable");
  });

  test("pins through a symlinked checkout root", () => {
    const root = repository("symlinked");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    const alias = join(ROOT, "symlinked-alias");
    symlinkSync(root, alias);

    expect(freezeGitInputs(alias, ["docs/spec.md"])).toEqual(freezeGitInputs(root, ["docs/spec.md"]));
  });

  test("replays to the same pin while the commit and inputs are unchanged", () => {
    const root = repository("replay");
    write(root, "docs/a.md", "a\n");
    write(root, "docs/b.md", "b\n");
    commitAll(root);

    expect(freezeGitInputs(root, ["docs/b.md", "docs/a.md"])).toEqual(freezeGitInputs(root, ["docs/a.md", "docs/b.md"]));
  });
});

describe("readGitInputPin", () => {
  test("reads no pin as null and a serialized pin as itself", () => {
    const root = repository("read");
    write(root, "docs/spec.md", "# Spec\n");
    commitAll(root);
    const pin = freezeGitInputs(root, ["docs/spec.md"]);

    expect(readGitInputPin(null)).toBeNull();
    expect(readGitInputPin("  \n")).toBeNull();
    expect(readGitInputPin(JSON.stringify(pin))).toEqual(pin);
  });

  test("refuses a malformed stored pin or a path outside the repository", () => {
    const pin: GitInputPin = { commit: "a".repeat(40), inputs: [{ path: "docs/spec.md", sha256: "b".repeat(64) }] };

    expect(readGitInputPin(JSON.stringify(pin))).toEqual(pin);
    expect(refusalCode(() => readGitInputPin("{"))).toBe("git-input-pin.malformed");
    expect(refusalCode(() => readGitInputPin(JSON.stringify({ ...pin, commit: "HEAD" })))).toBe("git-input-pin.malformed");
    expect(
      refusalCode(() => readGitInputPin(JSON.stringify({ ...pin, inputs: [{ path: "docs/spec.md", sha256: "ABC" }] }))),
    ).toBe("git-input-pin.malformed");
    expect(
      refusalCode(() =>
        readGitInputPin(JSON.stringify({ ...pin, inputs: [{ path: "/etc/passwd", sha256: "b".repeat(64) }] })),
      ),
    ).toBe("git-input-pin.path-refused");
    expect(
      refusalCode(() =>
        readGitInputPin(JSON.stringify({ ...pin, inputs: [{ path: "../up.md", sha256: "b".repeat(64) }] })),
      ),
    ).toBe("git-input-pin.path-refused");
  });
});

describe("verifyGitInputPin", () => {
  test("still verifies at the frozen commit after HEAD moves", () => {
    const root = repository("verify-later");
    write(root, "docs/spec.md", "frozen\n");
    const commit = commitAll(root);
    const pin = freezeGitInputs(root, ["docs/spec.md"]);
    write(root, "docs/spec.md", "next\n");
    commitAll(root, "later");

    expect(pin.commit).toBe(commit);
    expect(verifyGitInputPin(root, pin)).toEqual({ state: "ok" });
  });

  test("reports changed and missing inputs against the frozen commit", () => {
    const root = repository("verify-drift");
    write(root, "docs/spec.md", "frozen\n");
    commitAll(root);
    const pin = freezeGitInputs(root, ["docs/spec.md"]);
    const drifted: GitInputPin = {
      commit: pin.commit,
      inputs: [
        { path: "docs/spec.md", sha256: "0".repeat(64) },
        { path: "docs/gone.md", sha256: "1".repeat(64) },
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

    expect(verifyGitInputPin(root, { commit: "0".repeat(40), inputs: [] })).toEqual({
      state: "commit-unavailable",
      commit: "0".repeat(40),
    });
  });
});
