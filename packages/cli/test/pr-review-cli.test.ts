import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PR_REVIEW_NUDGE_CADENCE, PR_REVIEW_TIER_BUDGETS } from "@mstar-harness/engine/review-qc";
import { expectUsageDiagnostic } from "./support/cli-assertions";
import { runCli, type RunResult } from "./harness";

interface CommandEnvelope {
  version: number;
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  exitCode: number;
  message?: string;
  data?: Record<string, unknown>;
  details?: Record<string, unknown>;
}

function envelope(result: RunResult): CommandEnvelope {
  return JSON.parse(result.stdout) as CommandEnvelope;
}

function data(result: RunResult): Record<string, unknown> {
  return envelope(result).data ?? {};
}

function message(result: RunResult): string {
  return envelope(result).message ?? "";
}

function violationCodes(result: RunResult): string[] {
  const violations = envelope(result).details?.violations;
  return Array.isArray(violations)
    ? violations.flatMap((value) =>
        value && typeof value === "object" && typeof (value as { code?: unknown }).code === "string"
          ? [(value as { code: string }).code]
          : [],
      )
    : [];
}

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "mstar-pr-review-cli-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("mstar review tally", () => {
  const settled = ["--required-domains", "persist", "--opened-domains", "persist", "--diff-basis", "readable"];

  test("formats settled, unmet-AC, partial-scope, and incomplete chat headers end to end (exit 0)", () => {
    withTempDir((dir) => {
      const findings = join(dir, "findings.json");

      writeFileSync(findings, JSON.stringify([{ mergeClass: "should-fix" }, { mergeClass: "nit" }, { mergeClass: "nit" }]));
      const happy = runCli(["review", "tally", "--findings", findings, ...settled]);
      expect(happy.exitCode).toBe(0);
      expect(data(happy)).toMatchObject({
        verdict: "needs fixes",
        scorePct: 85,
        band: "good",
        chatHeader: "needs fixes · 85% (good)\nmust-fix=0 should-fix=1 may-fix=0 nit=2",
      });

      const withScope = runCli(["review", "tally", "--findings", findings, ...settled, "--partial-scope", "docs"]);
      expect(withScope.exitCode).toBe(0);
      const scopedData = data(withScope);
      expect(scopedData).toMatchObject({ verdict: "needs fixes", declaredScopes: ["docs"] });
      expect(scopedData.incomplete).toBeUndefined();
      expect(scopedData.chatHeader).toBe(data(happy).chatHeader);

      writeFileSync(findings, "[]");
      const unmet = runCli(["review", "tally", "--findings", findings, ...settled, "--unmet-ac-unsafe", "1", "--unmet-ac-safe", "2"]);
      expect(unmet.exitCode).toBe(0);
      expect(data(unmet)).toMatchObject({
        verdict: "blocked",
        scorePct: 34,
        tally: { mustFix: 1, shouldFix: 2, mayFix: 0, nit: 0 },
      });

      const stopped = runCli([
        "review", "tally", "--findings", findings, ...settled,
        "--stopped", "operator cancelled the run", "--partial-scope", "dashboard HTTP server",
      ]);
      expect(stopped.exitCode).toBe(0);
      expect(data(stopped)).toMatchObject({
        verdict: "incomplete",
        incomplete: {
          reason: "the run stopped before synthesis \u2014 operator cancelled the run",
          unscanned: ["dashboard HTTP server"],
        },
      });
      expect(String(data(stopped).chatHeader)).toContain("unscanned: dashboard HTTP server");

      const emptyOpened = runCli([
        "review", "tally", "--findings", findings,
        "--required-domains", "persist,security", "--opened-domains", "", "--diff-basis", "readable",
      ]);
      expect(emptyOpened.exitCode).toBe(0);
      expect(data(emptyOpened)).toMatchObject({
        verdict: "incomplete",
        chatHeader:
          "incomplete \u00b7 100% (mergeable, partial)\nmust-fix=0 should-fix=0 may-fix=0 nit=0\n" +
          "cause: required domain seat(s) never opened: persist, security\nunscanned: persist, security",
      });
    });
  }, { timeout: 30_000 });

  test("aggregates invalid tally CLI inputs into one usage refusal (exit 2)", () => {
    withTempDir((dir) => {
      const findings = join(dir, "findings.json");
      writeFileSync(findings, "[{}]");
      const result = runCli([
        "review", "tally", "--findings", findings,
        "--opened-domains", "persist", "--diff-basis", "maybe", "--unmet-ac-unsafe", "x", "--partial-scope", "   ",
      ]);
      expect(result.exitCode).toBe(2);
      expect(envelope(result)).toMatchObject({ status: "usage", code: "command.invalid-input" });
      const body = message(result);
      expect(body).toContain("--diff-basis must be readable or unreadable");
      expect(body).toContain("Rejected requiredDomains: expected present; received undefined");
      expect(body).toContain("--unmet-ac-unsafe must be a non-negative integer no greater than 50");
      expect(body).toContain("--partial-scope entries must be single lines of non-blank text");
      expect(body).toContain("findings[0].mergeClass must be one of must-fix | should-fix | may-fix | nit");
    });
  });

  test.each([
    { name: "missing findings file", content: undefined, expected: "not found" },
    { name: "malformed findings JSON", content: "{", expected: "findings file must contain valid JSON" },
    { name: "non-array findings JSON", content: '{"mergeClass":"must-fix"}', expected: "must be a JSON array" },
  ])("$name exits 2 as usage", ({ content, expected }) => {
    withTempDir((dir) => {
      const findings = join(dir, content === undefined ? "absent.json" : "findings.json");
      if (content !== undefined) writeFileSync(findings, content);
      const result = runCli(["review", "tally", "--findings", findings, ...settled]);
      expect(result.exitCode).toBe(2);
      expect(envelope(result)).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(message(result)).toContain(expected);
    });
  });
});

describe("mstar review report-path", () => {
  test("--reviews-dir defaults to {REVIEW_DIR} under the discovered harness dir", () => {
    withTempDir((dir) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
      execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
      mkdirSync(join(dir, ".mstar"), { recursive: true });
      const result = runCli(["review", "report-path", "--target", "pr:134", "--date", "2026-08-24"], { cwd: dir });
      expect(result.exitCode).toBe(0);
      expect(data(result).path).toBe(join(realpathSync(dir), ".mstar", "reviews", "2026-08-24-pr134", "report.md"));
    });
  });

  test("resolves fresh, escalated, target-kind, and stage/slug paths without mutating prior reports", () => {
    withTempDir((dir) => {
      const reviewsDir = join(dir, "reviews");
      const priorDir = join(reviewsDir, "2026-08-24-pr134");
      mkdirSync(priorDir, { recursive: true });
      writeFileSync(join(priorDir, "report.md"), "prior report");

      const cases: ReadonlyArray<readonly [readonly string[], string]> = [
        [["--target", "pr:134", "--date", "2026-08-24"], join("2026-08-24-pr134", "report-r2.md")],
        [["--target", "pr:9", "--date", "2026-08-24"], join("2026-08-24-pr9", "report.md")],
        [["--target", "branch:feat-x", "--date", "2026-08-24"], join("2026-08-24-branch-feat-x", "report.md")],
        [["--target", "diff:abc1234def5678", "--date", "2026-08-24"], join("2026-08-24-diff-abc1234", "report.md")],
        [["--target", "diff", "--date", "2026-08-24"], join("2026-08-24-diff", "report.md")],
        [["--target", "pr:7", "--date", "2026-08-24", "--stage", "2", "--slug", "backend-qc1"], join("2026-08-24-pr7", "stage2-backend-qc1.md")],
      ];
      for (const [args, expected] of cases) {
        const result = runCli(["review", "report-path", "--reviews-dir", reviewsDir, ...args]);
        expect(result.exitCode, args.join(" ")).toBe(0);
        expect(data(result).path, args.join(" ")).toBe(join(reviewsDir, expected));
      }
      expect(readFileSync(join(priorDir, "report.md"), "utf8")).toBe("prior report");
      expect(existsSync(join(reviewsDir, "2026-08-24-pr9"))).toBe(false);
    });
  }, { timeout: 30_000 });

  test("--stage without --slug and unknown target kind exit 2", () => {
    withTempDir((dir) => {
      const noSlug = runCli(["review", "report-path", "--reviews-dir", join(dir, "r"), "--target", "pr:7", "--stage", "1"]);
      expect(noSlug.exitCode).toBe(2);
      expectUsageDiagnostic(noSlug, "slug");

      const badTarget = runCli(["review", "report-path", "--reviews-dir", join(dir, "r"), "--target", "sha:deadbeef"]);
      expect(badTarget.exitCode).toBe(2);
      expect(message(badTarget)).toContain("pr:<n> | branch:<slug> | diff:<sha> | diff");
    });
  });
});

function report(frontmatter = ""): string {
  return `---\ntype: pr-review\nverdict: needs fixes\nscore_pct: 85\ntally: { must-fix: 0, should-fix: 1, may-fix: 0, nit: 2 }\ncomments: posted\nreview_url: https://github.com/example/repo/pull/134#pullrequestreview-1\ngenerated_at: 2026-08-24\n${frontmatter}---\n\nbody\n`;
}

describe("mstar review validate-report", () => {
  test("valid report passes (exit 0)", () => {
    withTempDir((dir) => {
      const file = join(dir, "report.md");
      writeFileSync(file, report());
      const result = runCli(["review", "verify", file]);
      expect(result.exitCode).toBe(0);
      expect(data(result).ok).toBe(true);
    });
  });

  test.each([
    { name: "score-mismatch", content: report().replace("score_pct: 85", "score_pct: 90"), code: "prreview.report.score-mismatch" },
    {
      name: "failed POST collapsed into n/a-no-pr",
      content: report()
        .replace("comments: posted", "comments: n/a-no-pr")
        .replace("review_url: https://github.com/example/repo/pull/134#pullrequestreview-1", "review_url: failed: gh: Resource not accessible by integration"),
      code: "prreview.report.failed-comments-collapsed",
    },
    { name: "no-frontmatter", content: "# just prose\n", code: "prreview.report.missing-frontmatter" },
  ])("$name fails with exit 1 and $code", ({ content, code }) => {
    withTempDir((dir) => {
      const file = join(dir, "report.md");
      writeFileSync(file, content);
      const result = runCli(["review", "verify", file]);
      expect(result.exitCode).toBe(1);
      expect(envelope(result).status).toBe("refused");
      expect(violationCodes(result)).toContain(code);
    });
  });
});

describe("mstar review seat-prompt", () => {
  test("--remaining-minutes reaches the prompt (exit 0) and malformed value exits 2", () => {
    const ok = runCli(["review", "seat-prompt", "--stage", "2", "--domain", "api", "--seat", "s1", "--tier", "deep", "--remaining-minutes", "4.5"]);
    expect(ok.exitCode).toBe(0);
    expect(String(data(ok).prompt)).toContain("4.5 min left when you were dispatched");

    const bad = runCli(["review", "seat-prompt", "--stage", "2", "--domain", "api", "--seat", "s1", "--remaining-minutes", "soon"]);
    expect(bad.exitCode).toBe(2);
    expect(bad.stdout).toContain("--remaining-minutes");
  });
});

describe("mstar review budget", () => {
  test("prints one line per tier with the engine numbers (exit 0)", () => {
    const result = runCli(["review", "budget"]);
    expect(result.exitCode).toBe(0);
    expect(data(result).budgets).toEqual(PR_REVIEW_TIER_BUDGETS);
    expect(data(result).nudgeCadence).toEqual(PR_REVIEW_NUDGE_CADENCE);
  });
});
