/**
 * authority-e2e.test.ts -- direct Git authority, end to end.
 *
 * One real temporary Git repository proves the authority inputs a checkout
 * supplies without registration: `listDocuments`/`getDocument` read tracked
 * knowledge, spec and ADR documents straight from the working tree and report
 * the commit they were admitted at, and a Git input pin freezes and re-verifies
 * exactly one commit/path. The planboard grammar validates its captured
 * pointer without any store.
 *
 * Every production call runs in a child process started with a fixture HOME and
 * an empty global Git config, so no assertion reads the user's Git
 * configuration or hooks and no process-global environment is changed.
 *
 * Run with `bun test packages/engine/test/authority-e2e.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "bun:test";
import type { DocumentDetail, DocumentSummary } from "../src/kernel/documents.js";
import type { GitInputPin, GitInputPinCheck } from "../src/domains/workflow/git-input-pin.js";
import { PLANBOARD_FILE, parsePlanboard, type PlanboardFindings } from "../src/domains/collaboration/planboard.js";
import type { StoreContext } from "../src/kernel/store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-authority-e2e-"));
const HOME_DIR = join(ROOT, "home");
const GLOBAL_GIT_CONFIG = join(ROOT, "gitconfig");
const RUNNER = join(ROOT, "runner.ts");
mkdirSync(HOME_DIR, { recursive: true });
writeFileSync(GLOBAL_GIT_CONFIG, "");

/** The environment every Git subprocess runs under: a fixture home, no inherited Git selectors and no user or system config; see packages/engine/src/kernel/git-probe.ts. */
const GIT_ENV: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "HOME" && !key.startsWith("GIT_"))),
  HOME: HOME_DIR,
  XDG_CONFIG_HOME: join(HOME_DIR, ".config"),
  GIT_CONFIG_GLOBAL: GLOBAL_GIT_CONFIG,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

writeFileSync(
  RUNNER,
  `import { getDocument, listDocuments } from ${JSON.stringify(sourceUrl("kernel/documents.ts"))};
import { freezeGitInputs, verifyGitInputPin } from ${JSON.stringify(sourceUrl("domains/workflow/git-input-pin.ts"))};
import { checkPlanboard } from ${JSON.stringify(sourceUrl("domains/collaboration/planboard.ts"))};

const request = JSON.parse(process.argv[2]);
let result;
if (request.op === "list") {
  result = listDocuments(
    { harnessDir: request.harnessDir },
    request.rootKinds === undefined ? {} : { rootKinds: request.rootKinds },
  );
} else if (request.op === "get") {
  result = getDocument({ harnessDir: request.harnessDir }, request.ref);
} else if (request.op === "freeze") {
  const pin = freezeGitInputs(request.root, request.paths, request.commit);
  result = { pin, check: verifyGitInputPin(request.root, pin) };
} else if (request.op === "verify") {
  result = verifyGitInputPin(request.root, request.pin);
} else if (request.op === "board") {
  result = await checkPlanboard({ harnessDir: request.harnessDir });
} else {
  throw new Error("unknown authority e2e op " + String(request.op));
}
process.stdout.write(JSON.stringify(result));
`,
);

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function sourceUrl(file: string): string {
  return pathToFileURL(join(import.meta.dir, "..", "src", file)).href;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: GIT_ENV }).trim();
}

function write(root: string, relativePath: string, content: string): void {
  const absolute = join(root, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function commitAll(root: string, message: string): string {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message, "--no-gpg-sign");
  return git(root, "rev-parse", "HEAD");
}

/** A real repository whose tracked knowledge, spec and ADR documents live under declared roots; see packages/engine/src/kernel/documents.ts. */
function repository(name: string): { context: StoreContext; root: string } {
  const root = realpathSync(mkdtempSync(join(ROOT, name)));
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  write(root, ".mstarc", "[config]\nknowledge_dir=docs/knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n");
  write(root, ".gitignore", ".mstar/\n");
  write(root, "docs/knowledge/authority.md", "# Authority\n");
  write(root, "docs/specs/architecture.md", "# Architecture\n");
  write(root, "docs/adr/proposed/decision.md", "# Decision\n");
  git(root, "init", "-q");
  git(root, "config", "user.name", "authority fixture");
  git(root, "config", "user.email", "authority@example.invalid");
  return { context: { harnessDir }, root };
}

/** One production call in the isolated child process; its stdout is the JSON result; see packages/engine/src/kernel/git-probe.ts. */
function engine<T>(request: Record<string, unknown>): T {
  const output = execFileSync("bun", ["run", RUNNER, JSON.stringify(request)], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: GIT_ENV,
    timeout: 60_000,
  });
  return JSON.parse(output) as T;
}

describe("direct document discovery", () => {
  test("reads tracked knowledge, spec and ADR documents at the admitted commit", () => {
    const { context, root } = repository("discovery");
    const head = commitAll(root, "seed the corpus");

    const documents = engine<DocumentSummary[]>({ op: "list", harnessDir: context.harnessDir });
    expect(documents.map(({ rootKind, path, commit }) => ({ rootKind, path, commit }))).toEqual([
      { rootKind: "knowledge", path: "docs/knowledge/authority.md", commit: head },
      { rootKind: "specs", path: "docs/specs/architecture.md", commit: head },
      { rootKind: "adr", path: "docs/adr/proposed/decision.md", commit: head },
    ]);
  });

  test("an unregistered edit is visible, and committing it moves the reported commit", () => {
    const { context, root } = repository("edit");
    const admitted = commitAll(root, "seed the corpus");
    const knowledge = { rootKind: "knowledge" as const, path: "docs/knowledge/authority.md" };
    const before = engine<DocumentDetail>({ op: "get", harnessDir: context.harnessDir, ref: knowledge });

    write(
      root,
      "docs/knowledge/authority.md",
      "---\ndescription: edited in the working tree\n---\n\n# Edited authority\n\nDiscovery reads this edit with no registration step.\n",
    );

    const after = engine<DocumentDetail>({ op: "get", harnessDir: context.harnessDir, ref: knowledge });
    expect(after.title).toBe("Edited authority");
    expect(after.description).toBe("edited in the working tree");
    expect(after.body).toContain("Discovery reads this edit with no registration step.");
    expect(after.sha256).not.toBe(before.sha256);
    expect(after.commit).toBeNull();
    const knowledgeOnly = engine<DocumentSummary[]>({
      op: "list",
      harnessDir: context.harnessDir,
      rootKinds: ["knowledge"],
    });
    expect(knowledgeOnly.map(({ path, title, sha256 }) => ({ path, title, sha256 }))).toEqual([
      { path: "docs/knowledge/authority.md", title: "Edited authority", sha256: after.sha256 },
    ]);
    // Only the edited document left its admitted commit; both untouched roots still report it (see packages/engine/src/kernel/documents.ts).
    const untouched = engine<DocumentSummary[]>({
      op: "list",
      harnessDir: context.harnessDir,
      rootKinds: ["specs", "adr"],
    });
    expect(untouched.map(({ rootKind, commit }) => ({ rootKind, commit }))).toEqual([
      { rootKind: "specs", commit: admitted },
      { rootKind: "adr", commit: admitted },
    ]);

    const committed = commitAll(root, "record the edit");
    const admittedAgain = engine<DocumentDetail>({ op: "get", harnessDir: context.harnessDir, ref: knowledge });
    expect(admittedAgain.commit).toBe(committed);
    expect(admittedAgain.sha256).toBe(after.sha256);
    expect(admittedAgain.body).toBe(after.body);
  });
});

describe("Git input pins", () => {
  test("freeze and verify one admitted commit/path, and verify it after later edits and commits", () => {
    const { root } = repository("pin");
    const spec = "docs/specs/architecture.md";
    const admitted = commitAll(root, "admit the spec");

    const initial = engine<{ pin: GitInputPin; check: GitInputPinCheck }>({
      op: "freeze",
      root,
      paths: [spec],
      commit: admitted,
    });
    expect(initial.pin.commit).toBe(admitted);
    expect(initial.pin.inputs.map((input) => input.path)).toEqual([spec]);
    expect(initial.check).toEqual({ state: "ok" });

    // The pin reads the frozen blob: the working tree and later commits never invalidate it (see packages/engine/src/domains/workflow/git-input-pin.ts).
    write(root, spec, "# Architecture\n\nThe working tree moved on.\n");
    expect(engine<GitInputPinCheck>({ op: "verify", root, pin: initial.pin })).toEqual({ state: "ok" });
    const next = commitAll(root, "move the spec on");
    expect(engine<GitInputPinCheck>({ op: "verify", root, pin: initial.pin })).toEqual({ state: "ok" });

    // Re-freezing the original admitted commit reproduces the original pin exactly (see packages/engine/src/domains/workflow/git-input-pin.ts).
    const refrozen = engine<{ pin: GitInputPin; check: GitInputPinCheck }>({
      op: "freeze",
      root,
      paths: [spec],
      commit: admitted,
    });
    expect(refrozen.pin).toEqual(initial.pin);
    expect(refrozen.check).toEqual({ state: "ok" });

    const advanced = engine<{ pin: GitInputPin; check: GitInputPinCheck }>({
      op: "freeze",
      root,
      paths: [spec],
      commit: next,
    });
    expect(advanced.pin.commit).toBe(next);
    expect(advanced.pin.inputs.map((input) => input.path)).toEqual([spec]);
    expect(advanced.pin.inputs[0]?.sha256).not.toBe(initial.pin.inputs[0]?.sha256);
    expect(advanced.check).toEqual({ state: "ok" });

    // The original commit/path with the later blob's hash must name the changed input (see packages/engine/src/domains/workflow/git-input-pin.ts).
    const mismatch = engine<GitInputPinCheck>({
      op: "verify",
      root,
      pin: { commit: admitted, inputs: [{ path: spec, sha256: advanced.pin.inputs[0]!.sha256 }] },
    });
    expect(mismatch).toEqual({ state: "changed", changed: [spec], missing: [] });
  });
});

describe("planboard pointers", () => {
  test("a captured pointer parses, and the board reader rejects a malformed pointer line", async () => {
    const parsed = parsePlanboard(
      [
        "review_after: 2099-01-01",
        "## Captured",
        "- I-000001 \u2014 unblocks the direct-discovery proof",
        "## Candidates",
        "- ? later evidence \u2014 docs/specs/architecture.md",
      ].join("\n"),
    );
    expect(parsed.findings).toEqual([]);
    expect(parsed.issues).toEqual([{ line: 3, id: "I-000001", reason: "unblocks the direct-discovery proof" }]);
    expect(parsed.candidates).toEqual([{ line: 5, candidate: "later evidence", evidence: "docs/specs/architecture.md" }]);

    const harnessDir = join(ROOT, "planboard", ".mstar");
    mkdirSync(harnessDir, { recursive: true });
    writeFileSync(
      join(harnessDir, PLANBOARD_FILE),
      ["review_after: 2099-01-01", "## Captured", "- [ ] I-000001 \u2014 todo"].join("\n"),
    );
    const findings = engine<PlanboardFindings>({ op: "board", harnessDir });
    expect(findings.path).toBe(join(harnessDir, PLANBOARD_FILE));
    expect(findings.captured).toEqual([]);
    expect(findings.findings.map(({ code, line }) => ({ code, line }))).toEqual([{ code: "malformed", line: 3 }]);
  });
});
