/**
 * Engine audit module — review report renderer, secret redaction/scanning,
 * supply-chain checks, and deterministic finding gates.
 *
 * see skills/mstar-audit/SKILL.md and skills/mstar-audit/references/finding-format.md.
 */
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createJwt, createOpenSshPrivateKey, createRsaPrivateKey } from "./fixtures/credentials.js";
import {
  redactSecrets,
  scaffoldAuditReport,
  scanSecrets,
  supplyChainChecks,
  validateAuditFindingGates,
} from "../src/domains/review-qc/audit.js";
import { WHOLE_MATCH_PATTERNS } from "../src/kernel/redaction.js";
import type { AuditFinding } from "../src/domains/review-qc/audit.js";

const AWS_KEY = `AKIA${randomBytes(8).toString("hex").toUpperCase()}`;
const GH_TOKEN = `ghp_${randomBytes(18).toString("hex")}`;
const GITHUB_PAT = `github_${"pat_"}${randomBytes(22).toString("hex")}`;
const SLACK_TOKEN = `xoxb-${randomBytes(24).toString("hex")}`;
const JWT_TOKEN = createJwt();
const OPENAI_KEY = `sk-proj-${randomBytes(16).toString("hex")}`;
const API_KEY = randomBytes(16).toString("hex");
const PASSWORD = randomBytes(24).toString("hex");
const RSA_PRIVATE_KEY = createRsaPrivateKey();
const OPENSSH_PRIVATE_KEY = createOpenSshPrivateKey();
const STRIPE_LIVE = `sk_${"live_"}${randomBytes(12).toString("hex")}`;
const LINEAR_API_KEY = `lin_api_${randomBytes(20).toString("hex")}`;

const SECRETS_FIXTURE = `const awsKey = "${AWS_KEY}";
const ghToken = "${GH_TOKEN}";
const slackToken = "${SLACK_TOKEN}";
const jwt = "${JWT_TOKEN}";
const openAiKey = "${OPENAI_KEY}";
const password = "${PASSWORD}";
const apiKey = "${API_KEY}";
const pem = ${JSON.stringify(RSA_PRIVATE_KEY)};
`;

const SECRETS_SAFE = `const url = "https://example.com/token?q=12345";
const short = "token: ab";
const word = "passwordless auth is fine";
const cfg = { name: "service-account", role: "reader" };
const md5 = "0123456789abcdef";
`;

describe("redactSecrets", () => {
  test("redacts every credential pattern sorted by 1-based line without leaking raw values", () => {
    const result = redactSecrets(SECRETS_FIXTURE, "src/config.ts");
    expect(result.findings.length).toBeGreaterThanOrEqual(8);
    const types = new Set(result.findings.map((f) => f.type));
    for (const type of ["aws-access-key", "github-token", "slack-token", "jwt", "api-secret-key", "password", "api-key", "private-key"]) {
      expect(types.has(type)).toBe(true);
    }
    expect(result.findings.every((f) => f.line >= 1)).toBe(true);
    const lines = result.findings.map((f) => f.line);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    for (const secret of [AWS_KEY, GH_TOKEN, SLACK_TOKEN, JWT_TOKEN, OPENAI_KEY, API_KEY, PASSWORD, RSA_PRIVATE_KEY.split("\n")[0]!]) {
      expect(result.text).not.toContain(secret);
    }
  });

  test.each([
    ["with filename", `const password = "${PASSWORD}";`, "src/config.ts", 'const password = [REDACTED password@1 in src/config.ts]'],
    ["without filename", `const password = "${PASSWORD}";`, undefined, "const password = [REDACTED password@1]"],
    ["quoted JSON keys", `{"password": "${PASSWORD}", "token": "${API_KEY}"}`, "config.json", '{"password": [REDACTED password@1 in config.json], "token": [REDACTED token@1 in config.json]}'],
    ["single-quoted/YAML keys", `password: '${PASSWORD}'\n'token': ${API_KEY}`, undefined, "password: [REDACTED password@1]\n'token': [REDACTED token@2]"],
  ] as const)("marker format %s", (_label, input, file, expected) => {
    const result = redactSecrets(input, file);
    expect(result.text).toContain(expected);
    expect(result.text).not.toContain(PASSWORD);
    expect(result.text).not.toContain(API_KEY);
  });

  test("leaves safe text untouched", () => {
    const result = redactSecrets(SECRETS_SAFE);
    expect(result.text).toBe(SECRETS_SAFE);
    expect(result.findings).toEqual([]);
  });
});

describe("redactSecrets non-leakage invariants", () => {
  const probes = [
    ["aws-access-key", AWS_KEY],
    ["github-token", GH_TOKEN],
    ["github-pat", GITHUB_PAT],
    ["stripe-live-key", STRIPE_LIVE],
    ["linear-api-key", LINEAR_API_KEY],
    ["slack-token", SLACK_TOKEN],
    ["api-secret-key", OPENAI_KEY],
    ["private-key", RSA_PRIVATE_KEY],
    ["jwt", JWT_TOKEN],
  ] as const;

  test.each(probes)("never leaks bare WHOLE_MATCH probe %s", (type, value) => {
    const result = redactSecrets(`line one\n${value}\nline three\n`);
    expect(result.text).not.toContain(value);
    expect(result.findings.some((f) => f.type === type)).toBe(true);
  });

  test("corpus covers every WHOLE_MATCH type, preserves newlines, and deduplicates by (line, type)", () => {
    const corpus = `${probes.map(([, value]) => value).join("\n")}\n`;
    const types = new Set(redactSecrets(corpus).findings.map((f) => f.type));
    const probeTypes = new Set<string>(probes.map(([type]) => type));
    for (const { type } of WHOLE_MATCH_PATTERNS) {
      expect(probeTypes.has(type)).toBe(true);
      expect(types.has(type)).toBe(true);
    }

    const single = `before\n${AWS_KEY}\nafter\n`;
    expect(redactSecrets(single).text.split(/\n/).length).toBe(single.split(/\n/).length);

    const dup = redactSecrets(`${AWS_KEY}\n${AWS_KEY}\n`);
    const keys = dup.findings.map((f) => `${f.line}:${f.type}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(dup.findings.filter((f) => f.type === "aws-access-key")).toHaveLength(2);
  });

  test.each([
    [`ENV API_TOKEN=${PASSWORD}`, "dockerfile-credential-env"],
    [`ARG GITHUB_TOKEN=${PASSWORD}`, "dockerfile-credential-env"],
    [`password = "${PASSWORD}"`, "terraform-hardcoded-password"],
  ] as const)("redacts CI/IaC shape %s (%s)", (input, type) => {
    const result = redactSecrets(input);
    expect(result.findings.map((f) => f.type)).toContain(type);
    expect(result.text).not.toBe(input);
    expect(result.text).not.toContain(PASSWORD);
  });

  test("redacts CI/IaC shapes mid-string on multi-line text", () => {
    const multi = [
      "line0: ordinary",
      `env: API_TOKEN="${PASSWORD}"`,
      "FROM node",
      `ENV API_TOKEN=${PASSWORD}`,
      `password = "${PASSWORD}"`,
      "line5: ordinary",
    ].join("\n");
    const result = redactSecrets(multi);
    expect(result.text).not.toContain(PASSWORD);
    expect(result.text).toContain("[REDACTED actions-plaintext-env@2]");
    expect(result.text).toContain("[REDACTED dockerfile-credential-env@4]");
    expect(result.text).toContain("[REDACTED terraform-hardcoded-password@5]");
    expect(result.text).toContain("line0: ordinary");
    expect(result.text).toContain("FROM node");
    expect(result.text).toContain("line5: ordinary");
    expect(result.findings.map((f) => f.type).sort()).toEqual([
      "actions-plaintext-env",
      "dockerfile-credential-env",
      "terraform-hardcoded-password",
    ]);
  });

  test.each([
    [`env: API_TOKEN="${STRIPE_LIVE}"`, "[REDACTED actions-plaintext-env@1]"],
    [`ENV API_TOKEN=${STRIPE_LIVE}\nRUN echo hi`, "[REDACTED dockerfile-credential-env@1]\nRUN echo hi"],
    [`password = "${PASSWORD}"\n`, "[REDACTED terraform-hardcoded-password@1]\n"],
  ])("overlapping spans merge to a single clean marker: %j", (input, expected) => {
    const result = redactSecrets(input);
    expect(result.text).toBe(expected);
    expect((result.text.match(/\[REDACTED /g) ?? []).length).toBe(1);
    expect(result.text).not.toContain("sk_live_");
    expect(result.text).not.toContain(PASSWORD);
  });

  test("private-key redaction covers header+body and absorbs overlapping matches inside its body", () => {
    const ssh = redactSecrets(OPENSSH_PRIVATE_KEY);
    expect(ssh.findings.some((f) => f.type === "private-key")).toBe(true);
    expect(ssh.text).not.toContain(OPENSSH_PRIVATE_KEY.split("\n")[1]!);
    expect(ssh.text).toContain("[REDACTED private-key@");

    const pem = RSA_PRIVATE_KEY.replace("\n", `\npassword = "${PASSWORD}"\n${SLACK_TOKEN}\n`);
    const absorbed = redactSecrets(pem);
    expect(absorbed.text.match(/\[REDACTED [^\]]+@\d+\]/g) ?? []).toEqual(["[REDACTED private-key@1]"]);
    expect(absorbed.text).not.toContain(PASSWORD);
    expect(absorbed.text).not.toContain(SLACK_TOKEN);
    expect(absorbed.text).not.toContain(RSA_PRIVATE_KEY.split("\n")[0]!);
    expect(absorbed.findings.map((f) => f.type)).toEqual(["private-key"]);
  });
});

describe("scaffoldAuditReport", () => {
  const tmp = mkdtempSync(join(tmpdir(), "engine-audit-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const findings: AuditFinding[] = [
    {
      title: "Fix N+1 query in order list",
      category: "perf",
      impact: "Every order-list render issues 1+N queries.",
      effort: "M",
      risk: "MED",
      confidence: "HIGH",
      evidence: ["src/orders.ts:42 — list() queries per order"],
      priority: "P1",
      fixSketch: "Batch the order items into one query.",
      verification: "bun test test/orders.test.ts",
    },
    {
      title: "Rotate leaked AWS keys",
      category: "security",
      impact: "Credentials in git history.",
      effort: "S",
      risk: "HIGH",
      confidence: "HIGH",
      evidence: ["src/config.ts:3 — AKIA key literal"],
      priority: "P1",
      fixSketch: "Rotate, then scrub history.",
    },
  ];

  const runDir = (reviewsDir: string, date: string, level = "standard", round = 1): string =>
    join(reviewsDir, `${date}-codebase-${level}-${round}`);
  const readReport = (reviewsDir: string, date: string, level = "standard", round = 1): string =>
    readFileSync(join(runDir(reviewsDir, date, level, round), "README.md"), "utf8");
  const withReviewsDir = (name: string, fn: (reviews: string) => void): void => {
    const reviews = join(tmp, name);
    mkdirSync(reviews, { recursive: true });
    fn(reviews);
  };

  test("writes ONE report index in documented section order — no plan files or author-only sections", () => {
    withReviewsDir("reviews-main", (reviews) => {
      const result = scaffoldAuditReport(findings, { reviewsDir: reviews, date: "2026-08-08", repoName: "acme", repoShortSha: "abc1234" });
      expect(result).toEqual({
        outDir: runDir(reviews, "2026-08-08"),
        file: join(runDir(reviews, "2026-08-08"), "README.md"),
        date: "2026-08-08",
        level: "standard",
        round: 1,
      });
      expect(readdirSync(result.outDir)).toEqual(["README.md"]);
      const readme = readFileSync(result.file, "utf8");
      expect(readme).toContain("# Audit Report \u2014 acme @ abc1234 (2026-08-08)");
      expect(readme).toContain("| 001 | Fix N+1 query in order list | perf |");
      expect(readme).toContain("| 002 | Rotate leaked AWS keys | security |");
      expect(readme).toContain("src/orders.ts:42 — list() queries per order");
      expect(readme).toContain("- <finding>: <survived / refuted / hallucination-dropped / uncovered-kept>, <one-line reason>");
      for (const absent of ["## Status", "**Depends on**", "## Execution order & status", "| Plan | Title |", "## Findings considered and rejected"]) {
        expect(readme).not.toContain(absent);
      }
      expect(readme.indexOf("## Red-team dispositions")).toBeGreaterThan(readme.indexOf("## Findings"));
    });
  });

  test("detail section preserves priority, multi-line prose, verification fences, and all evidence entries", () => {
    withReviewsDir("reviews-detail-fidelity", (reviews) => {
      const verification = "```sh\nbun test a\nbun test b\n```";
      scaffoldAuditReport(
        [{
          title: "Multi-line finding", category: "bug", impact: "Line one.\nLine two.", effort: "S", risk: "LOW",
          confidence: "HIGH", evidence: ["src/a.ts:1 — first", "src/a.ts:2 — second"], priority: "P3",
          fixSketch: "Do X.\nThen Y.", verification,
        }],
        { reviewsDir: reviews, date: "2026-08-18" },
      );
      const readme = readReport(reviews, "2026-08-18");
      expect(readme).toContain("## Finding detail");
      expect(readme).toContain("- **Priority**: P3");
      expect(readme).toContain("Line one.\nLine two.");
      expect(readme).toContain("Do X.\nThen Y.");
      expect(readme).toContain(verification);
      expect(readme).toContain("- src/a.ts:2 — second");
    });
  });

  test("level + round allocate independent run dirs without overwriting prior rounds", () => {
    withReviewsDir("reviews-rounds", (reviews) => {
      const deep = scaffoldAuditReport([findings[0]!], { reviewsDir: reviews, date: "2026-08-09", level: "deep" });
      expect(deep).toMatchObject({ outDir: runDir(reviews, "2026-08-09", "deep", 1), level: "deep", round: 1 });
      const firstReport = readFileSync(deep.file, "utf8");
      const second = scaffoldAuditReport([findings[1]!], { reviewsDir: reviews, date: "2026-08-09", level: "deep" });
      expect([second.round, second.outDir]).toEqual([2, runDir(reviews, "2026-08-09", "deep", 2)]);
      expect(readFileSync(deep.file, "utf8")).toBe(firstReport);
      expect(readReport(reviews, "2026-08-09", "deep", 2)).toContain("Rotate leaked AWS keys");
      expect(readReport(reviews, "2026-08-09", "deep", 1)).not.toContain("Rotate leaked AWS keys");
      expect(scaffoldAuditReport(findings, { reviewsDir: reviews, date: "2026-08-09", level: "deep", round: 1 }).outDir).toBe(
        runDir(reviews, "2026-08-09", "deep", 1),
      );
      expect(scaffoldAuditReport(findings, { reviewsDir: reviews, date: "2026-08-09", level: "quick" }).outDir).toBe(
        runDir(reviews, "2026-08-09", "quick", 1),
      );
    });
  });

  test("dir override bypasses reviewsDir and omitted date defaults to local calendar date", () => {
    withReviewsDir("reviews-dir-override", (reviews) => {
      const custom = join(tmp, "custom-run-dir");
      const result = scaffoldAuditReport(findings, { reviewsDir: reviews, dir: custom, date: "2026-08-11" });
      expect(result).toEqual({ outDir: custom, file: join(custom, "README.md"), date: "2026-08-11", level: "standard", round: 1 });
      expect(readdirSync(custom)).toEqual(["README.md"]);
      expect(readdirSync(reviews)).toEqual([]);
    });
    withReviewsDir("reviews-today", (reviews) => {
      const today = new Date();
      const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const result = scaffoldAuditReport([], { reviewsDir: reviews });
      expect(result.date).toBe(local);
      expect(result.outDir).toBe(runDir(reviews, local));
    });
  });

  test("renders Direction section and preserves duplicate titles as numbered rows", () => {
    withReviewsDir("reviews-direction-dup", (reviews) => {
      scaffoldAuditReport([
        { title: "Ship a status dashboard", category: "direction", impact: "Product value for operators.", effort: "L", risk: "MED", confidence: "MED", evidence: ["README.md:12 — roadmap"], priority: "P3" },
        { title: "Fix N+1 query", category: "perf", impact: "a", effort: "S", risk: "LOW", confidence: "HIGH", evidence: ["x"], priority: "P1" },
        { title: "Fix N+1 query!", category: "perf", impact: "b", effort: "S", risk: "LOW", confidence: "HIGH", evidence: ["y"], priority: "P2" },
        { title: "Fix N+1 query??", category: "perf", impact: "c", effort: "S", risk: "LOW", confidence: "HIGH", evidence: ["z"], priority: "P3" },
      ], { reviewsDir: reviews, date: "2026-08-12" });
      const readme = readReport(reviews, "2026-08-12");
      expect(readme).toContain("## Direction");
      expect(readme).toContain("- Ship a status dashboard \u2014 Product value for operators.");
      expect(readme).toContain("| 002 | Fix N+1 query |");
      expect(readme).toContain("| 003 | Fix N+1 query! |");
      expect(readme).toContain("| 004 | Fix N+1 query?? |");
    });
  });

  test("renders, carries over, and replaces Needs verification and Hardening & checked notes (incl. hand-edited CRLF)", () => {
    withReviewsDir("reviews-dispositions", (reviews) => {
      scaffoldAuditReport(findings, {
        reviewsDir: reviews,
        date: "2026-08-16",
        needsVerification: [
          { lead: "lead one", how: "check x" },
          { lead: "lead two", how: "check y", evidence: "src/a.ts:9" },
        ],
        hardeningChecked: [
          { kind: "Hardening", text: "gap one" },
          { kind: "Checked and clean", text: "sink y cleared" },
          { kind: "Checked and clean", text: "sink z cleared" },
        ],
      });
      const first = readReport(reviews, "2026-08-16");
      const order = ["## Needs verification", "## Hardening & checked notes", "## Red-team dispositions"].map((h) => first.indexOf(h));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);

      scaffoldAuditReport(
        [{ title: "Second batch finding", category: "tests", impact: "b", effort: "S", risk: "LOW", confidence: "HIGH", evidence: [], priority: "P2" }],
        { reviewsDir: reviews, date: "2026-08-16", round: 1 },
      );
      const carried = readReport(reviews, "2026-08-16");
      expect(carried).toContain("- lead one: check x");
      expect(carried).toContain("- lead two: check y (src/a.ts:9)");
      expect(carried).toContain("- Checked and clean: sink z cleared");
      expect((/## Needs verification\n\n([\s\S]*?)\n\n## Hardening/.exec(carried)?.[1] ?? "").split("\n").filter((l) => l.startsWith("- "))).toHaveLength(2);
      expect((/## Hardening & checked notes\n\n([\s\S]*?)\n\n## Red-team dispositions/.exec(carried)?.[1] ?? "").split("\n").filter((l) => l.startsWith("- "))).toHaveLength(3);
      expect(carried).toContain("| 001 | Second batch finding |");
      expect(carried).not.toContain("Fix N+1 query in order list");

      scaffoldAuditReport([], {
        reviewsDir: reviews,
        date: "2026-08-16",
        round: 1,
        needsVerification: [{ lead: "fresh lead", how: "check new" }],
      });
      const replaced = readReport(reviews, "2026-08-16");
      expect(replaced).not.toContain("- lead one: check x");
      expect(replaced).toContain("- fresh lead: check new");
    });

    withReviewsDir("reviews-handedited", (reviews) => {
      scaffoldAuditReport(findings, { reviewsDir: reviews, date: "2026-08-21" });
      const report = join(runDir(reviews, "2026-08-21"), "README.md");
      writeFileSync(report, [
        "# Audit Report \u2014 repo @ abc1234 (2026-08-21)", "", "## Findings", "",
        "| # | Finding | Category | Impact | Effort | Risk | Confidence | Evidence |",
        "|---|---------|----------|--------|--------|------|------------|----------|", "",
        "## needs verification  ", "- hand typed lead: check it (src/x.ts:1)", "",
        "## HARDENING & CHECKED NOTES", "- Checked and clean: hand cleared sink", "",
        "## Red-team dispositions", "",
      ].join("\r\n"));
      scaffoldAuditReport(
        [{ title: "Rebuild batch", category: "tests", impact: "b", effort: "S", risk: "LOW", confidence: "HIGH", evidence: [], priority: "P2" }],
        { reviewsDir: reviews, date: "2026-08-21", round: 1 },
      );
      const readme = readFileSync(report, "utf8");
      expect(readme).toContain("- hand typed lead: check it (src/x.ts:1)");
      expect(readme).toContain("- Checked and clean: hand cleared sink");
    });
  });

  test("redacts credentials in every report channel (Hard Rule 4)", () => {
    withReviewsDir("reviews-redaction", (reviews) => {
      const leak = "sk_live_" + "A1b2C3d4E5f6G7h8I9j0K1l2";
      const otherLeak = "sk_live_" + "B7c8D9e0F1a2B3c4D5e6F7g8";
      const result = scaffoldAuditReport(
        [{
          title: "Rotate the leaked Stripe live key", category: "security",
          impact: "Anyone with repo read access can charge cards.", effort: "S", risk: "HIGH", confidence: "HIGH",
          evidence: [`src/config.ts:12 — ${leak} committed`, `src/config.ts:20 — ${leak} again`], priority: "P1",
        }],
        {
          reviewsDir: reviews, date: "2026-08-22",
          needsVerification: [{ lead: "AWS key in logs", how: `search ${otherLeak} in CloudWatch` }],
          hardeningChecked: [{ kind: "Hardening", text: `legacy key ${otherLeak} revoked` }],
        },
      );
      const readme = readFileSync(result.file, "utf8");
      expect(readme).not.toContain(leak);
      expect(readme).not.toContain(otherLeak);
      expect(readme).toContain("[REDACTED stripe-live-key@");
      expect(readme).toContain("src/config.ts:12");
    });
  });
});

function legacyFinding(overrides: Partial<AuditFinding> = {}): AuditFinding {
  return {
    title: "Fix N+1 query",
    category: "perf",
    impact: "Queries explode on the dashboard.",
    effort: "S",
    risk: "LOW",
    confidence: "MED",
    evidence: ["src/orders.ts:42 — raw loop"],
    priority: "P1",
    ...overrides,
  };
}

function enrichedFinding(overrides: Partial<AuditFinding> = {}): AuditFinding {
  return {
    title: "Unparameterized sink in export path",
    category: "security",
    impact: "User-controlled CSV export interpolates raw SQL.",
    effort: "S",
    risk: "HIGH",
    confidence: "HIGH",
    evidence: [
      "src/export.ts:88 — f-string builds the query",
      { file: "src/export.ts", line: 120, description: "same sink in the retry path" },
    ],
    priority: "P1",
    fingerprint: "sql-export-sink",
    trace: [
      { kind: "entrypoint", file: "src/routes/export.ts", line: 10, scope: "GET /export", description: "query param reaches the exporter" },
      { kind: "propagation", file: "src/export.ts", line: 64, scope: "buildQuery", description: "parameter concatenated into SQL" },
      { kind: "sink", file: "src/export.ts", line: 88, scope: "runExport", description: "query executed" },
    ],
    severity: { likelihood: "high", impact: "high", overall: "high" },
    ...overrides,
  };
}

describe("validateAuditFindingGates", () => {
  const tmp = mkdtempSync(join(tmpdir(), "engine-audit-gates-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const malformed = (overrides: Record<string, unknown>): AuditFinding =>
    ({ ...legacyFinding(), ...overrides }) as unknown as AuditFinding;
  const codesOf = (findings: readonly AuditFinding[]): string[] =>
    validateAuditFindingGates(findings).violations.map((v) => v.code);

  test("legacy and enriched batches pass without mutation; omitted optional metadata stays benign", () => {
    const findings = [legacyFinding(), enrichedFinding()];
    const gate = validateAuditFindingGates(findings);
    expect({ ok: gate.ok, violations: codesOf(findings) }).toEqual({ ok: true, violations: [] });
    expect(findings.map(({ title, fingerprint }) => [title, fingerprint])).toEqual([
      ["Fix N+1 query", undefined],
      ["Unparameterized sink in export path", "sql-export-sink"],
    ]);
    const { fingerprint: _f, severity: _s, trace: _t, ...omitted } = enrichedFinding();
    expect(validateAuditFindingGates([omitted]).ok).toBe(true);
    expect(validateAuditFindingGates([legacyFinding({ title: "  visible  " })]).ok).toBe(true);
    expect(validateAuditFindingGates([legacyFinding({ title: "注文クエリの N+1 問題", impact: "整序リストで注文ごとにクエリが発行されます。" })]).ok).toBe(true);
    expect(validateAuditFindingGates([enrichedFinding({ severity: { likelihood: "critical", impact: "low", overall: "low" } })]).ok).toBe(true);
    expect(validateAuditFindingGates([enrichedFinding({ trace: [{ kind: "sink", file: "src/a.ts", line: 1, scope: "s", description: "d" }] })]).ok).toBe(true);
    expect(validateAuditFindingGates([legacyFinding({ evidence: ["see C:\\secrets\\.env line 3"] })]).ok).toBe(true);
  });

  test.each([
    ["duplicate fingerprint", [enrichedFinding(), legacyFinding({ title: "Second", fingerprint: "sql-export-sink" })], "audit.finding.fingerprint.duplicate", "findings[1].fingerprint", "sql-export-sink"],
    ["out-of-order fingerprints", [enrichedFinding({ fingerprint: "zeta-auth-bypass" }), legacyFinding({ title: "Earlier", fingerprint: "alpha-open-redirect" })], "audit.finding.fingerprint.order", "findings[1].fingerprint", undefined],
    ["grammar leading dash", [enrichedFinding({ fingerprint: "-starts-with-dash" })], "audit.finding.fingerprint.grammar", "findings[0].fingerprint", undefined],
    ["null fingerprint", [{ ...enrichedFinding(), fingerprint: null } as unknown as AuditFinding], "audit.finding.fingerprint.grammar", "findings[0].fingerprint", undefined],
    ["trailing newline", [enrichedFinding({ fingerprint: "valid-id\n" })], "audit.finding.fingerprint.grammar", "findings[0].fingerprint", undefined],
    ["trailing CRLF", [enrichedFinding({ fingerprint: "valid-id\r\n" })], "audit.finding.fingerprint.grammar", "findings[0].fingerprint", undefined],
    ["trailing LS/PS/space", [enrichedFinding({ fingerprint: "valid-id\u2028" })], "audit.finding.fingerprint.grammar", "findings[0].fingerprint", undefined],
    ["trailing space", [enrichedFinding({ fingerprint: "valid-id " })], "audit.finding.fingerprint.grammar", "findings[0].fingerprint", undefined],
    ["secret fingerprint", [enrichedFinding({ fingerprint: "leak-AKIAIOSFODNN7EXAMPLE" })], "audit.finding.fingerprint.secret", "findings[0].fingerprint", "AKIAIOSFODNN7"],
  ] as const)("fingerprint gate: %s", (_label, batch, code, mustInclude, mustExclude) => {
    const gate = validateAuditFindingGates(batch);
    expect(gate.ok).toBe(false);
    expect(gate.violations.map((v) => v.code)).toContain(code);
    expect(gate.violations.some((v) => v.message.includes(mustInclude))).toBe(true);
    if (mustExclude !== undefined) expect(gate.violations.some((v) => v.message.includes(mustExclude))).toBe(false);
  });

  test.each([
    ["severity: null", malformed({ severity: null }), "audit.finding.severity.shape"],
    ["severity: string", malformed({ severity: "high" }), "audit.finding.severity.shape"],
    ["severity: number", malformed({ severity: 3 }), "audit.finding.severity.shape"],
    ["severity bad rank", malformed({ severity: { likelihood: "catastrophic", impact: "high", overall: "low" } }), "audit.finding.severity.rank"],
    ["severity overall > impact", enrichedFinding({ severity: { likelihood: "low", impact: "medium", overall: "high" } }), "audit.finding.severity.overall-exceeds-impact"],
    ["trace: null", malformed({ trace: null }), "audit.finding.trace.shape"],
    ["trace: non-array", malformed({ trace: "src/a.ts" }), "audit.finding.trace.shape"],
    ["trace: null step", malformed({ trace: [null] }), "audit.finding.trace.shape"],
    ["trace: numeric step", malformed({ trace: [42] }), "audit.finding.trace.shape"],
    ["trace: missing scope/desc", malformed({ trace: [{ kind: "sink", file: "src/a.ts", line: 1 }] }), "audit.finding.trace.shape"],
    ["trace: non-string scope", malformed({ trace: [{ kind: "sink", file: "src/a.ts", line: 1, scope: 9, description: "d" }] }), "audit.finding.text.type"],
    ["trace: empty", enrichedFinding({ trace: [] }), "audit.finding.trace.empty"],
    ["trace: singleton propagation", enrichedFinding({ trace: [{ kind: "propagation", file: "src/a.ts", line: 1, scope: "s", description: "d" }] }), "audit.finding.trace.topology"],
    ["trace: multi-step without entrypoint", enrichedFinding({ trace: [
      { kind: "propagation", file: "src/a.ts", line: 1, scope: "s", description: "d" },
      { kind: "propagation", file: "src/b.ts", line: 2, scope: "s", description: "d" },
      { kind: "sink", file: "src/c.ts", line: 3, scope: "s", description: "d" },
    ] }), "audit.finding.trace.topology"],
    ["trace: line 0", enrichedFinding({ trace: [{ kind: "sink", file: "src/a.ts", line: 0, scope: "s", description: "d" }] }), "audit.finding.trace.line"],
    ["trace: line -1", enrichedFinding({ trace: [{ kind: "sink", file: "src/a.ts", line: -1, scope: "s", description: "d" }] }), "audit.finding.trace.line"],
    ["trace: fractional line", enrichedFinding({ trace: [{ kind: "sink", file: "src/a.ts", line: 1.5, scope: "s", description: "d" }] }), "audit.finding.trace.line"],
  ] as const)("severity/trace gate: %s", (_label, finding, code) => {
    const gate = validateAuditFindingGates([finding]);
    expect(gate.ok).toBe(false);
    expect(gate.violations.map((v) => v.code)).toContain(code);
  });

  test.each([
    "../evil.ts", "/abs/x.ts", "C:\\x\\y.ts", "a//b.ts", "a/./b.ts", "a/../b.ts",
    "a/trailing./b.ts", "a/trailing /b.ts", "", "src/\ud800a.ts",
    "src/\u0085file.ts", "src/\u009Ffile.ts", "\u0080x.ts",
  ])("rejects unsafe typed path %j", (file) => {
    expect(codesOf([enrichedFinding({ evidence: [{ file, line: 1, description: "d" }] })])).toContain("audit.finding.path.unsafe");
  });

  test("rejects credential-bearing trace path and lone surrogate in trace file without leaking value", () => {
    const secret = validateAuditFindingGates([
      enrichedFinding({ trace: [{ kind: "sink", file: "src/AKIAIOSFODNN7EXAMPLE.ts", line: 1, scope: "s", description: "d" }] }),
    ]);
    expect(secret.violations.map((v) => v.code)).toContain("audit.finding.path.secret");
    expect(secret.violations.some((v) => v.message.includes("AKIAIOSFODNN7"))).toBe(false);

    const surrogate = validateAuditFindingGates([
      enrichedFinding({ trace: [{ kind: "sink", file: "src/\ud800a.ts", line: 1, scope: "s", description: "d" }] }),
    ]);
    expect(surrogate.violations.map((v) => v.code)).toContain("audit.finding.path.unsafe");
    expect(surrogate.violations.some((v) => v.message.includes("trace[0].file"))).toBe(true);
  });

  test.each([
    ["zero-width/soft-hyphen/BOM", "\u200B\u00AD\uFEFF"],
    ["combining grapheme joiner", "\u034F"],
    ["Arabic letter mark", "\u061C"],
    ["Hangul Jamo filler", "\u115F"],
    ["Khmer inherent vowel", "\u17B4"],
    ["Mongolian FVS", "\u180F"],
    ["bidi override", "\u202E"],
    ["invisible operator", "\u2065"],
    ["bidi isolate", "\u2069"],
    ["Hangul filler", "\u3164"],
    ["variation selector start", "\uFE00"],
    ["variation selector end", "\uFE0F"],
    ["halfwidth Hangul filler", "\uFFA0"],
    ["interlinear annotation", "\uFFF8"],
    ["shorthand format", "\u{1BCA0}"],
    ["musical format", "\u{1D173}"],
    ["tag range", "\u{E0080}"],
    ["supplementary variation selectors", "\u{E0100}\u{E01EF}"],
    ["supplementary ignorable end", "\u{E0FFF}"],
  ] as const)("rejects invisible-only text (%s)", (_label, value) => {
    expect(codesOf([legacyFinding({ title: value })])).toContain("audit.finding.text.invisible");
  });

  test("rejects invisible impact/trace scope and lone surrogate text", () => {
    const zwsp = "\u200B\u00AD\uFEFF";
    expect(codesOf([legacyFinding({ impact: zwsp })])).toContain("audit.finding.text.invisible");
    expect(codesOf([enrichedFinding({ trace: [{ kind: "sink", file: "src/a.ts", line: 1, scope: zwsp, description: "d" }] })])).toContain("audit.finding.text.invisible");
    expect(codesOf([legacyFinding({ impact: "ok \uD800 here" })])).toContain("audit.finding.text.surrogate");
  });

  test.each([0, -3, 1.5, Number.MAX_SAFE_INTEGER + 1])("rejects invalid evidence line %s and blocks scaffold write", (line) => {
    expect(codesOf([enrichedFinding({ evidence: [{ file: "src/a.ts", line, description: "d" }] })])).toContain("audit.finding.evidence.line");
    expect(() =>
      scaffoldAuditReport([enrichedFinding({ evidence: [{ file: "src/a.ts", line, description: "d" }] })], { reviewsDir: join(tmp, "audit-evidence-line"), date: "2026-09-05" }),
    ).toThrow(/audit\.finding\.evidence\.line/);
  });

  test("runtime shape guards emit stable codes with field paths and never leak submitted values", () => {
    expect(() => scaffoldAuditReport("nope" as unknown as AuditFinding[], { reviewsDir: join(tmp, "audit-shape-findings"), date: "2026-09-15" })).toThrow(
      /invalid audit findings — audit\.finding\.shape: findings — audit\.finding\.shape/,
    );
    for (const finding of [null, 7, "x"]) {
      const gate = validateAuditFindingGates([finding as unknown as AuditFinding]);
      expect(gate.violations.map((v) => v.code)).toEqual(["audit.finding.shape"]);
      expect(gate.violations[0]!.message.startsWith("findings[0] — ")).toBe(true);
    }
    for (const evidence of [[null], [42], "see src/a.ts", undefined]) {
      expect(codesOf([malformed({ evidence })])).toContain("audit.finding.evidence.shape");
    }
    expect(() => scaffoldAuditReport([malformed({ evidence: [null] })], { reviewsDir: join(tmp, "audit-shape-evidence"), date: "2026-09-15" })).toThrow(
      /audit\.finding\.evidence\.shape: findings\[0\]\.evidence\[0\]/,
    );
    expect(codesOf([malformed({ evidence: [{ line: 1, description: "d" }] })])).toContain("audit.finding.path.unsafe");
    expect(codesOf([malformed({ evidence: [{ file: 7, description: "d" }] })])).toContain("audit.finding.path.unsafe");
    const descGate = validateAuditFindingGates([malformed({ evidence: [{ file: "src/a.ts", description: 42 }] })]);
    expect(descGate.violations.map((v) => v.code)).toContain("audit.finding.text.type");
    expect(descGate.violations.some((v) => v.message.includes("evidence[0].description"))).toBe(true);
    expect(() => scaffoldAuditReport([malformed({ trace: [42] })], { reviewsDir: join(tmp, "audit-shape-trace"), date: "2026-09-15" })).toThrow(
      /invalid audit findings — audit\.finding\.trace\.\w+/,
    );
    const leaked = validateAuditFindingGates([malformed({ evidence: [null], trace: [42], severity: "secret-value" })]);
    expect(leaked.ok).toBe(false);
    for (const v of leaked.violations) {
      expect(v.message).not.toContain("secret-value");
      expect(v.message).toMatch(/^findings\[\d+\]/);
    }
  });
});

describe("scaffoldAuditReport — gate integration + report columns", () => {
  const tmp = mkdtempSync(join(tmpdir(), "engine-audit-scaffold-gates-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const runDir = (reviewsDir: string, date: string): string => join(reviewsDir, `${date}-codebase-standard-1`);

  test.each([
    ["out-of-order fingerprint", [enrichedFinding(), legacyFinding({ fingerprint: "aa-late" })], "audit.finding.fingerprint.order", "findings[1].fingerprint"],
    ["null fingerprint", [{ ...enrichedFinding(), fingerprint: null } as unknown as AuditFinding], "audit.finding.fingerprint.grammar", "findings[0].fingerprint"],
    ["blank proposedDiff", [{ ...legacyFinding(), proposedDiff: "   \n\t" } as unknown as AuditFinding], "audit.finding.text.invisible", "findings[0].proposedDiff"],
    ["null proposedDiff", [{ ...legacyFinding(), proposedDiff: null } as unknown as AuditFinding], "audit.finding.text.type", "findings[0].proposedDiff"],
    ["numeric proposedDiff", [{ ...legacyFinding(), proposedDiff: 42 } as unknown as AuditFinding], "audit.finding.text.type", "findings[0].proposedDiff"],
  ] as const)("gate failure (%s) throws TypeError before creating any run dir", (label, batch, code, fieldPath) => {
    const reviews = join(tmp, `fail-${label.replace(/[^a-z0-9]+/gi, "-")}`);
    mkdirSync(reviews, { recursive: true });
    let thrown: unknown;
    try {
      scaffoldAuditReport(batch, { reviewsDir: reviews, date: "2026-09-01" });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as TypeError).message).toContain(code);
    expect((thrown as TypeError).message).toContain(fieldPath);
    expect(readdirSync(reviews)).toEqual([]);
  });

  test("gate failure leaves an existing report untouched", () => {
    const reviews = join(tmp, "reviews-gate-preserve");
    mkdirSync(reviews, { recursive: true });
    scaffoldAuditReport([legacyFinding()], { reviewsDir: reviews, date: "2026-09-01" });
    const report = join(runDir(reviews, "2026-09-01"), "README.md");
    const before = readFileSync(report, "utf8");
    expect(() =>
      scaffoldAuditReport([enrichedFinding(), legacyFinding({ fingerprint: "aa-late" })], { reviewsDir: reviews, date: "2026-09-01", round: 1 }),
    ).toThrow(TypeError);
    expect(readFileSync(report, "utf8")).toBe(before);
  });

  test("mixed legacy/enriched batch gains Fingerprint+severity columns with — for unrated rows; legacy-only omits them", () => {
    const mixed = join(tmp, "reviews-columns");
    mkdirSync(mixed, { recursive: true });
    scaffoldAuditReport([legacyFinding({ title: "Legacy row" }), enrichedFinding()], { reviewsDir: mixed, date: "2026-09-05", repoShortSha: "deadbee" });
    const readme = readFileSync(join(runDir(mixed, "2026-09-05"), "README.md"), "utf8");
    expect(readme).toContain("| # | Finding | Category | Impact | Effort | Risk | Confidence | Evidence | Fingerprint | Likelihood | Severity impact | Severity |");
    expect(readme).toContain("| 001 | Legacy row | perf | Queries explode on the dashboard. | S | LOW | MED | src/orders.ts:42 — raw loop | — | — | — | — |");
    expect(readme).toContain("| 002 | Unparameterized sink in export path | security | User-controlled CSV export interpolates raw SQL. | S | HIGH | HIGH | src/export.ts:88 — f-string builds the query | sql-export-sink | high | high | high |");

    const legacy = join(tmp, "reviews-legacy-header");
    mkdirSync(legacy, { recursive: true });
    scaffoldAuditReport([legacyFinding()], { reviewsDir: legacy, date: "2026-09-06", repoShortSha: "deadbee" });
    const legacyReadme = readFileSync(join(runDir(legacy, "2026-09-06"), "README.md"), "utf8");
    expect(legacyReadme).toContain("| # | Finding | Category | Impact | Effort | Risk | Confidence | Evidence |\n");
    expect(legacyReadme).not.toContain("Fingerprint");
  });

  test("redacts secret in structured description without altering typed file path", () => {
    const reviews = join(tmp, "reviews-typed-redaction");
    mkdirSync(reviews, { recursive: true });
    scaffoldAuditReport([enrichedFinding({ evidence: [{ file: "src/config.ts", line: 3, description: "AWS key AKIAIOSFODNN7EXAMPLE committed" }] })], { reviewsDir: reviews, date: "2026-09-08" });
    const readme = readFileSync(join(runDir(reviews, "2026-09-08"), "README.md"), "utf8");
    expect(readme).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(readme).toContain("src/config.ts:3 —");
  });

  test("proposedDiff renders verbatim with adaptive fence, redacts secrets, adds no column, and omits section when absent", () => {
    const reviews = join(tmp, "reviews-diff");
    mkdirSync(reviews, { recursive: true });
    const proposedDiff = ["--- a/src/export.ts", "+++ b/src/export.ts", "@@ -88,3 +88,3 @@", "  const q = build();", "-  return run(q);", "+  return run(parameterize(q));"].join("\n");
    scaffoldAuditReport([legacyFinding({ proposedDiff })], { reviewsDir: reviews, date: "2026-09-09", repoShortSha: "deadbee" });
    const readme = readFileSync(join(runDir(reviews, "2026-09-09"), "README.md"), "utf8");
    expect(readme).toContain(`**Proposed diff**\n\n${"```"}diff\n${proposedDiff}\n${"```"}`);
    expect(readme.split("\n").find((line) => line.startsWith("| # |"))).toBe("| # | Finding | Category | Impact | Effort | Risk | Confidence | Evidence |");

    const fencedDiff = ["+```ts", "+const a = 1;", "+```"].join("\n");
    scaffoldAuditReport([legacyFinding({ proposedDiff: fencedDiff })], { reviewsDir: reviews, date: "2026-09-12" });
    expect(readFileSync(join(runDir(reviews, "2026-09-12"), "README.md"), "utf8")).toContain(`**Proposed diff**\n\n${"````"}diff\n${fencedDiff}\n${"````"}`);

    scaffoldAuditReport([legacyFinding()], { reviewsDir: reviews, date: "2026-09-11" });
    expect(readFileSync(join(runDir(reviews, "2026-09-11"), "README.md"), "utf8")).not.toContain("**Proposed diff**");

    const leak = "sk_live_" + "C1d2E3f4G5h6I7j8K9l0M1n2";
    scaffoldAuditReport([legacyFinding({ proposedDiff: `+const key = "${leak}";` })], { reviewsDir: reviews, date: "2026-09-13" });
    const redacted = readFileSync(join(runDir(reviews, "2026-09-13"), "README.md"), "utf8");
    expect(redacted).not.toContain(leak);
    expect(redacted).toContain("[REDACTED stripe-live-key@");
    expect(redacted).toContain("**Proposed diff**");
  });
});

describe("scanSecrets never-commit filenames (fix round)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "engine-audit-fix-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  function touch(name: string): string {
    const p = join(tmp, name);
    writeFileSync(p, "");
    return p;
  }

  test("flags .env prefix variants and ignores non-prefixed env-like names", () => {
    for (const name of [".env", ".env.production", ".env.local.j2", ".envrc"]) {
      expect(scanSecrets([touch(name)]).findings.filter((f) => f.type === "env-file")).toHaveLength(1);
    }
    for (const name of ["foo.env", "config.env", "env.example", "dotenv"]) {
      expect(scanSecrets([touch(name)]).findings.filter((f) => f.type === "env-file")).toHaveLength(0);
    }
    const deep = join(tmp, "nested");
    mkdirSync(deep, { recursive: true });
    const p = join(deep, ".env.staging");
    writeFileSync(p, "");
    expect(scanSecrets([p]).findings.some((f) => f.type === "env-file")).toBe(true);
  });

  test("flags named credential files from security-review §6", () => {
    for (const [name, type] of [
      ["credentials.json", "credentials-json"],
      ["service-account.json", "service-account-json"],
      [".git-credentials", "git-credentials"],
      ["git-credentials", "git-credentials"],
      ["id_rsa", "ssh-private-key-file"],
      ["id_ed25519", "ssh-private-key-file"],
    ] as const) {
      expect(scanSecrets([touch(name)]).findings.filter((f) => f.type === type)).toHaveLength(1);
    }
  });
});

describe("scanSecrets actions-plaintext-env YAML env: map (fix round)", () => {
  test("flags secret-looking literal children of an env: block mapping and keeps same-line shortcut", () => {
    const tmp = mkdtempSync(join(tmpdir(), "engine-audit-envmap-"));
    try {
      const wfPath = join(tmp, "wf.yml");
      writeFileSync(wfPath, [
        "on:", "  push:", "jobs:", "  build:", "    runs-on: ubuntu-latest", "    steps:",
        "      - run: make", "        env:", '          API_TOKEN: "literalvalue123"',
        "          DEPLOY_SECRET: mysecretvalue", "          PLAIN_VAR: hello",
        "      - run: echo done", "        env:", "          SAFE_TOKEN: ${{ secrets.SAFE_TOKEN }}",
        "          OTHER_KEY: abcdefgh", "",
      ].join("\n"));
      expect(scanSecrets([wfPath]).findings.filter((f) => f.type === "actions-plaintext-env").map((h) => h.line)).toEqual([9, 10, 15]);

      const inline = join(tmp, "inline.yml");
      writeFileSync(inline, `      - run: make\n        env: API_TOKEN="${PASSWORD}"\n`);
      expect(scanSecrets([inline]).findings.filter((f) => f.type === "actions-plaintext-env").map((h) => h.line)).toEqual([2]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("supplyChainChecks action-unpinned trailing comment (fix round)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "engine-audit-pin-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  function check(workflow: string): { kind: string; line?: number }[] {
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(join(tmp, ".github", "workflows", "ci.yml"), workflow);
    return supplyChainChecks(tmp).findings;
  }

  test("handles trailing comments on unpinned, SHA-pinned, and version-pinned actions", () => {
    expect(check("jobs:\n  b:\n    steps:\n      - uses: some/action@main # pin me\n").some((f) => f.kind === "action-unpinned" && f.line === 4)).toBe(true);
    expect(check("jobs:\n  b:\n    steps:\n      - uses: some/action@8f4b7f84864484a7bf31766abe9204da3cbe65b3 # v4\n").some((f) => f.kind === "action-unpinned")).toBe(false);
    expect(check("jobs:\n  b:\n    steps:\n      - uses: some/action@main\n      - uses: some/other@v4\n").filter((f) => f.kind === "action-unpinned")).toHaveLength(1);
  });
});
describe("redactSecrets extended credential forms", () => {
  test("redacts Linear API keys and URL userinfo while keeping surrounding text", () => {
    const input = `api=${LINEAR_API_KEY}\nremote=https://alice:hunter2@example.com/repo.git`;
    const result = redactSecrets(input, "notes.txt");
    expect(result.text).not.toContain(LINEAR_API_KEY);
    expect(result.text).not.toContain("alice:hunter2");
    expect(result.text).toContain("[REDACTED linear-api-key@1 in notes.txt]");
    expect(result.text).toContain("https://[REDACTED url-userinfo@2 in notes.txt]@example.com/repo.git");
    expect(result.findings).toEqual([
      { line: 1, type: "linear-api-key" },
      { line: 2, type: "url-userinfo" },
    ]);
  });

  test("redacts Authorization Bearer headers including quoted values", () => {
    const token = `tok-${"A1b2C3d4".repeat(4)}`;
    const input = `Authorization: Bearer ${token}\nAuthorization: Bearer "${token}"`;
    const result = redactSecrets(input, "log.txt");
    expect(result.text).not.toContain(token);
    expect(result.text).toContain(`Authorization: Bearer [REDACTED authorization-bearer@1 in log.txt]`);
    expect(result.text).toContain(`Authorization: Bearer [REDACTED authorization-bearer@2 in log.txt]`);
    expect(result.findings).toEqual([
      { line: 1, type: "authorization-bearer" },
      { line: 2, type: "authorization-bearer" },
    ]);
  });

  test("scanSecrets reports Authorization Bearer headers and URL userinfo from the shared context table", () => {
    const tmp = mkdtempSync(join(tmpdir(), "engine-audit-context-"));
    try {
      const token = `tok-${randomBytes(12).toString("hex")}`;
      const content = `Authorization: Bearer ${token}\nremote=https://alice:hunter2@example.com/repo.git\n`;
      const file = join(tmp, "log.txt");
      writeFileSync(file, content);
      expect(scanSecrets([file]).findings).toEqual([
        { file, line: 1, type: "authorization-bearer" },
        { file, line: 2, type: "url-userinfo" },
      ]);
      const redacted = redactSecrets(content, "log.txt");
      expect(redacted.text).not.toContain(token);
      expect(redacted.text).not.toContain("alice:hunter2");
      expect(redacted.findings).toEqual([
        { line: 1, type: "authorization-bearer" },
        { line: 2, type: "url-userinfo" },
      ]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanSecrets reports a literal URL password beside a placeholder component and exempts an all-placeholder URL", () => {
    const tmp = mkdtempSync(join(tmpdir(), "engine-audit-context-placeholder-"));
    try {
      const mixed = join(tmp, "mixed.txt");
      writeFileSync(mixed, "remote=https://${GIT_USER}:hunter2@example.com/repo.git\n");
      expect(scanSecrets([mixed]).findings).toEqual([{ file: mixed, line: 1, type: "url-userinfo" }]);

      const spacedMixed = join(tmp, "spaced-mixed.txt");
      writeFileSync(spacedMixed, "remote=https://${{ secrets.GIT_USER }}:hunter2@example.com/repo.git\n");
      expect(scanSecrets([spacedMixed]).findings).toEqual([{ file: spacedMixed, line: 1, type: "url-userinfo" }]);

      const safe = join(tmp, "safe.txt");
      writeFileSync(
        safe,
        "remote=https://${GIT_USER}:${GIT_PASS}@example.com/repo.git\n" +
          "remote=https://${{ secrets.GIT_USER }}:${{ secrets.GIT_PASS }}@example.com/repo.git\n" +
          "Authorization: Bearer ${GIT_TOKEN}\nAuthorization: Bearer " + "${{ secrets.GIT_TOKEN }}" + "\n",
      );
      expect(scanSecrets([safe]).findings).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanSecrets accepts env-placeholder URL passwords and ignores username-only URLs", () => {
    const tmp = mkdtempSync(join(tmpdir(), "engine-audit-url-userinfo-"));
    try {
      const safe = join(tmp, "safe.txt");
      writeFileSync(
        safe,
        "remote=https://git:${GIT_PASS}@github.com/org/repo.git\n" +
          "remote=https://user:process.env.GIT_PASS@github.com/org/repo.git\n" +
          "remote=https://${GIT_USER}:${GIT_PASS}@github.com/org/repo.git\n" +
          "remote=https://${{ secrets.GIT_USER }}:${{ secrets.GIT_PASS }}@github.com/org/repo.git\n" +
          "remote=https://:${GIT_PASS}@github.com/org/repo.git\n" +
          "remote=ssh://git@github.com/org/repo.git\n",
      );
      expect(scanSecrets([safe]).findings).toEqual([]);

      const mixed = join(tmp, "mixed.txt");
      writeFileSync(
        mixed,
        "remote=https://${GIT_USER}:hunter2@github.com/org/repo.git\n" +
          "remote=https://${{ secrets.GIT_USER }}:hunter2@github.com/org/repo.git\n",
      );
      expect(scanSecrets([mixed]).findings).toEqual([
        { file: mixed, line: 1, type: "url-userinfo" },
        { file: mixed, line: 2, type: "url-userinfo" },
      ]);

      const sshUrl = "remote=ssh://git@github.com/org/repo.git";
      expect(redactSecrets(sshUrl)).toEqual({ text: sshUrl, findings: [] });
      expect(redactSecrets("https://user:pass@example.com/x").text).toBe(
        "https://[REDACTED url-userinfo@1]@example.com/x",
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanSecrets flags a literal URL password before a placeholder colon suffix", () => {
    const tmp = mkdtempSync(join(tmpdir(), "engine-audit-url-colon-"));
    try {
      const mixed = join(tmp, "mixed.txt");
      writeFileSync(
        mixed,
        "remote=https://user:hunter2:${GIT_PASS}@example.com/repo.git\n" +
          "remote=https://${{ secrets.GIT_USER }}:hunter2:${GIT_PASS}@example.com/repo.git\n",
      );
      expect(scanSecrets([mixed]).findings).toEqual([
        { file: mixed, line: 1, type: "url-userinfo" },
        { file: mixed, line: 2, type: "url-userinfo" },
      ]);

      const safe = join(tmp, "safe.txt");
      writeFileSync(safe, "remote=https://user:${GIT_PASS}:${GIT_PASS}@example.com/repo.git\n");
      expect(scanSecrets([safe]).findings).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanSecrets flags username-only HTTPS URL tokens while keeping SSH username-only URLs clean", () => {
    const tmp = mkdtempSync(join(tmpdir(), "engine-audit-url-username-only-"));
    try {
      const token = join(tmp, "token.txt");
      writeFileSync(token, "registry=https://npm_fixtureToken1234567890@registry.example.com/\n");
      expect(scanSecrets([token]).findings).toEqual([{ file: token, line: 1, type: "url-userinfo" }]);

      const safe = join(tmp, "safe.txt");
      writeFileSync(safe, "remote=ssh://git@github.com/org/repo.git\nremote=ssh://git@host\n");
      expect(scanSecrets([safe]).findings).toEqual([]);

      const redacted = redactSecrets("registry=https://npm_fixtureToken1234567890@registry.example.com/");
      expect(redacted.text).toBe("registry=https://[REDACTED url-userinfo@1]@registry.example.com/");
      expect(redacted.findings).toEqual([{ line: 1, type: "url-userinfo" }]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanSecrets and redactSecrets flag empty-username HTTPS URL passwords", () => {
    const tmp = mkdtempSync(join(tmpdir(), "engine-audit-url-empty-username-"));
    try {
      const password = join(tmp, "password.txt");
      writeFileSync(password, "remote=https://:s3cr3t-pass@example.com/x\n");
      expect(scanSecrets([password]).findings).toEqual([{ file: password, line: 1, type: "url-userinfo" }]);

      const redacted = redactSecrets("https://:s3cr3t-pass@example.com/x");
      expect(redacted.text).toBe("https://[REDACTED url-userinfo@1]@example.com/x");
      expect(redacted.findings).toEqual([{ line: 1, type: "url-userinfo" }]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("does not flag prose or short assignment examples as secrets", () => {
    const prose = "Bearer tokens must be redacted";
    expect(redactSecrets(prose)).toEqual({ text: prose, findings: [] });
    const short = "token=abc api_key=shortval";
    expect(redactSecrets(short)).toEqual({ text: short, findings: [] });
  });
});
