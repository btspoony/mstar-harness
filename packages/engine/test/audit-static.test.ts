// see skills/mstar-audit/SKILL.md
// see packages/engine/src/domains/review-qc/audit.ts
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import { createJwt, createOpenSshPrivateKey } from "./fixtures/credentials.js";
import { scanSecrets, supplyChainChecks, WHOLE_MATCH_PATTERNS } from "../src/domains/review-qc/audit.js";

function withRoot<T>(prefix: string, files: Record<string, string>, fn: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), prefix));
  try {
    for (const [rel, body] of Object.entries(files)) {
      const target = join(root, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body);
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const PROVIDER_SHAPES: ReadonlyArray<[string, string, string]> = [
  ["aws.txt", "AKIA" + "IOSFODNN7EXAMPLE", "aws-access-key"],
  ["anthropic.txt", "sk-ant-" + "api03-" + "AAAAAAAAAAAAAAAAAAAA", "api-secret-key"],
  ["github.txt", "ghp_" + "w".repeat(36), "github-token"],
  ["github-pat.txt", "github_pat_" + "B".repeat(46), "github-pat"],
  ["stripe.txt", "sk_live_" + "C".repeat(24), "stripe-live-key"],
  ["openai-style.txt", "sk-" + "D".repeat(34), "api-secret-key"],
];

describe("scanSecrets provider key shapes", () => {
  test.each(PROVIDER_SHAPES)("%s flags %s", (name, body, type) => {
    withRoot("engine-audit-static-", { [name]: `${body}\n` }, (root) => {
      const { findings } = scanSecrets([join(root, name)]);
      expect(findings.map((f) => f.type)).toEqual([type]);
      expect(findings[0]?.line).toBe(1);
    });
  });

  test("slack-token fires for each xox[baprs]- prefix", () => {
    const tail = "123456789012-1234567890123-abcdefghijklmnopqrstuvwx";
    const files = Object.fromEntries(["xoxb", "xoxp", "xoxa", "xoxr", "xoxs"].map((p) => [`slack-${p}.txt`, `${p}-${tail}\n`]));
    withRoot("engine-audit-static-", files, (root) => {
      for (const name of Object.keys(files)) {
        expect(scanSecrets([join(root, name)]).findings.map((f) => f.type)).toEqual(["slack-token"]);
      }
    });
  });

  test("jwt and private-key headers fire, matching WHOLE_MATCH_PATTERNS SSOT", () => {
    const pem = createOpenSshPrivateKey();
    withRoot("engine-audit-static-", { "jwt.txt": `${createJwt()}\n`, id_server: `${pem}\n`, "ssot-key.txt": `${pem}\n` }, (root) => {
      expect(scanSecrets([join(root, "jwt.txt")]).findings.map((f) => f.type)).toEqual(["jwt"]);
      const keyHits = scanSecrets([join(root, "id_server")]).findings;
      expect(keyHits.map((f) => f.type)).toEqual(["private-key"]);
      expect(keyHits[0]?.line).toBe(1);

      const row = WHOLE_MATCH_PATTERNS.find((p) => p.type === "private-key");
      expect(row).toBeDefined();
      const ssotFile = join(root, "ssot-key.txt");
      expect([...pem.matchAll(row!.re)]).toHaveLength(1);
      expect(scanSecrets([ssotFile]).findings).toEqual([{ file: ssotFile, line: 1, type: row!.type }]);
    });
  });

  test("OpenSSH generation and redaction work without external executables", () => {
    withRoot("engine-audit-static-path-", {}, (tmp) => {
      const credentialsModule = JSON.stringify(join(import.meta.dir, "fixtures/credentials.ts"));
      const auditModule = JSON.stringify(join(import.meta.dir, "../src/domains/review-qc/audit.ts"));
      const script = [
        "import { createOpenSshPrivateKey } from " + credentialsModule + ";",
        "import { redactSecrets } from " + auditModule + ";",
        "const result = redactSecrets(createOpenSshPrivateKey());",
        "process.stdout.write(JSON.stringify(result.findings));",
      ].join("\n");
      const child = Bun.spawnSync([process.execPath, "-e", script], {
        env: { ...process.env, PATH: tmp },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(child.exitCode).toBe(0);
      expect(JSON.parse(child.stdout.toString())).toEqual([{ line: 1, type: "private-key" }]);
    });
  });
});

describe("scanSecrets safe-placeholder exclusions", () => {
  test.each([
    ["env-var.txt", `secret: ${JSON.stringify("${ENV_VAR}")}`],
    ["process-env.txt", "token = process.env.GITHUB_ACCESS_TOKEN_SIGNING_KEY"],
    ["placeholder-doc.txt", 'apiKey = "your-api-key-here"'],
    ["placeholder-angle.txt", 'API_KEY = "<YOUR_API_KEY>"'],
  ])("%s is exempt", (name, line) => {
    withRoot("engine-audit-static-", { [name]: `${line}\n` }, (root) => {
      expect(scanSecrets([join(root, name)]).findings).toEqual([]);
    });
  });

  const LEAK = "sk_live_" + "Z9y8X7W6V5U4T3S2R1Q0P9O8N7";
  test.each([
    ["mixed-node.txt", `const key = process.env.STRIPE_KEY ?? "${LEAK}"`],
    ["mixed-py.txt", `key = os.environ.get("STRIPE_KEY") or "${LEAK}"`],
    ["mixed-shell.txt", `KEY = "\${API_KEY}" # fallback: ${LEAK}`],
  ])("%s still flags the trailing literal key", (name, line) => {
    withRoot("engine-audit-static-", { [name]: `${line}\n` }, (root) => {
      const hits = scanSecrets([join(root, name)]).findings.filter((f) => f.type === "stripe-live-key");
      expect(hits.map((h) => h.line)).toEqual([1]);
    });
  });

  test("empty file list and benign source file return empty findings", () => {
    expect(scanSecrets([])).toEqual({ findings: [], unreadableFiles: 0 });
    withRoot(
      "engine-audit-static-clean-",
      { "app.ts": 'import { serve } from "./serve.js";\n\nexport const retryLimit = 5;\nexport const greeting = "hello world";\n' },
      (root) => expect(scanSecrets([join(root, "app.ts")]).findings).toEqual([]),
    );
  });
});

describe("scanSecrets CI/IaC leak shapes and never-commit filenames", () => {
  test.each([
    ["echo-leak.yml", "jobs:\n  deploy:\n    steps:\n      - run: echo ${{ secrets.DEPLOY_TOKEN }}\n", ["actions-secret-echo"], 4],
    ["echo-safe.yml", "jobs:\n  build:\n    steps:\n      - run: echo ${{ vars.ENV_NAME }}\n", [], undefined],
    ["Dockerfile.env", 'FROM alpine:3\nENV API_TOKEN=supersecretvalue123\nCMD ["sh"]\n', ["dockerfile-credential-env"], 2],
    ["Dockerfile.arg", "FROM node:22\nARG NPM_AUTH_TOKEN=injected-at-build-time\nRUN npm ci\n", ["dockerfile-credential-env"], 2],
    ["Dockerfile.safe", "FROM alpine:3\nENV APP_MODE=production NODE_ENV=production\n", [], undefined],
    ["refs.tf", 'resource "db" "main" {\n  password = var.db_password\n}\n', [], undefined],
  ] as ReadonlyArray<[string, string, string[], number | undefined]>)("%s -> %j", (name, body, expectedTypes, line) => {
    withRoot("engine-audit-static-ciiac-", { [name]: body }, (root) => {
      const hits = scanSecrets([join(root, name)]).findings;
      expect(hits.map((f) => f.type)).toEqual(expectedTypes);
      if (line !== undefined) expect(hits[0]?.line).toBe(line);
    });
  });

  test("terraform-hardcoded-password flagged alongside generic kv hit", () => {
    const pw = randomBytes(16).toString("hex");
    withRoot("engine-audit-static-ciiac-", { "main.tf": `resource "random_password" "db" {\n  password = "${pw}"\n}\n` }, (root) => {
      expect(scanSecrets([join(root, "main.tf")]).findings.map((f) => f.type).sort()).toEqual([
        "password",
        "terraform-hardcoded-password",
      ]);
    });
  });

  test.each(["server.pem", "localhost.key", "CA.CHAIN.PEM"])("%s flagged as private-key-file", (name) => {
    withRoot("engine-audit-static-filenames-", { [name]: "" }, (root) => {
      const findings = scanSecrets([join(root, name)]).findings.filter((f) => f.type === "private-key-file");
      expect(findings).toHaveLength(1);
      expect(findings[0]?.line).toBe(1);
    });
  });
});

describe("supplyChainChecks", () => {
  const workflow = (trigger: string, checkoutRef = true, extraWith = ""): string =>
    [
      trigger,
      "jobs:",
      "  j:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      ...(checkoutRef
        ? ["        with:", ...(extraWith ? [extraWith] : []), "          ref: ${{ github.event.pull_request.head.sha }}"]
        : []),
      "",
    ].join("\n");

  test("gitignored root lockfile still reports lockfile-missing; non-git dir falls back to fs", () => {
    withRoot("engine-supply-", { "bun.lock": "{}\n", ".gitignore": "bun.lock\n" }, (root) => {
      execFileSync("git", ["init", "-q"], { cwd: root });
      execFileSync("git", ["add", "-A"], { cwd: root });
      const r = supplyChainChecks(root);
      expect(r.findings).toEqual([{ kind: "lockfile-missing", file: root }]);
      expect(r.violations.map((v) => v.code)).toEqual(["audit.supply.lockfile-missing"]);
    });
    withRoot("engine-supply-", { "package-lock.json": "{}" }, (root) => {
      expect(supplyChainChecks(root).ok).toBe(true);
    });
  });

  test("empty repo reports lockfile-missing; two lockfiles report lockfile-duplicate", () => {
    withRoot("engine-supply-", {}, (root) => {
      const r = supplyChainChecks(root);
      expect(r.ok).toBe(false);
      expect(r.findings).toEqual([{ kind: "lockfile-missing", file: root }]);
      expect(r.violations.map((v) => v.code)).toEqual(["audit.supply.lockfile-missing"]);
    });
    withRoot("engine-supply-", { "package-lock.json": "{}", "yarn.lock": "# yarn lockfile v1" }, (root) => {
      const r = supplyChainChecks(root);
      expect(r.ok).toBe(false);
      expect(r.findings).toHaveLength(1);
      expect(r.findings[0]?.kind).toBe("lockfile-duplicate");
      expect((r.findings[0]?.file ?? "").split(", ").sort()).toEqual(["package-lock.json", "yarn.lock"]);
      expect(r.violations[0]?.code).toBe("audit.supply.lockfile-duplicate");
    });
  });

  test("@latest action ref reports action-unpinned; clean SHA-pinned repo passes", () => {
    withRoot(
      "engine-supply-",
      { "package-lock.json": "{}", ".github/workflows/ci.yml": "jobs:\n  b:\n    steps:\n      - uses: some/action@latest\n" },
      (root) => {
        const r = supplyChainChecks(root);
        expect(r.ok).toBe(false);
        expect(r.findings).toEqual([{ kind: "action-unpinned", file: ".github/workflows/ci.yml", line: 4 }]);
        expect(r.violations[0]?.code).toBe("audit.supply.action-unpinned");
      },
    );
    withRoot(
      "engine-supply-",
      { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n", ".github/workflows/ci.yml": "jobs:\n  b:\n    steps:\n      - uses: some/action@8f4b7f84864484a7bf31766abe9204da3cbe65b3 # v4\n" },
      (root) => expect(supplyChainChecks(root)).toMatchObject({ ok: true, violations: [], findings: [] }),
    );
  });

  test.each([
    ["block on: pull_request_target + head ref", "risk.yml", workflow("on:\n  pull_request_target:"), 7],
    ["inline scalar on: pull_request_target", "risk-inline.yml", workflow("on: pull_request_target"), 6],
    ["inline flow on: [push, pull_request_target]", "risk-flow.yml", workflow("on: [push, pull_request_target]"), 6],
    [
      "verbose with: map beyond 6 lines",
      "verbose.yml",
      [
        "on:",
        "  pull_request_target:",
        "jobs:",
        "  risky:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - name: Checkout head",
        "        uses: actions/checkout@v4",
        "        with:",
        "          repository: ${{ github.event.pull_request.head.repo.full_name }}",
        "          token: ${{ secrets.GITHUB_TOKEN }}",
        "          persist-credentials: true",
        "          fetch-depth: 0",
        "          submodules: recursive",
        "          clean: false",
        "          ref: ${{ github.event.pull_request.head.sha }}",
        "",
      ].join("\n"),
      8,
    ],
  ])("flags %s", (_label, file, content, line) => {
    withRoot("engine-supply-", { "package-lock.json": "{}", [`.github/workflows/${file}`]: content }, (root) => {
      const r = supplyChainChecks(root);
      expect(r.ok).toBe(false);
      expect(r.findings).toEqual([{ kind: "pull_request_target-head", file: `.github/workflows/${file}`, line }]);
      expect(r.violations[0]?.code).toBe("audit.supply.pull_request_target-head");
    });
  });

  test.each([
    ["inline on: pull_request + head ref", "safe-pr.yml", workflow("on: pull_request")],
    ["pull_request_target + base ref checkout", "safe-prt.yml", workflow("on:\n  pull_request_target:", false)],
  ])("does not flag %s", (_label, file, content) => {
    withRoot("engine-supply-", { "package-lock.json": "{}", [`.github/workflows/${file}`]: content }, (root) => {
      expect(supplyChainChecks(root)).toMatchObject({ ok: true, findings: [] });
    });
  });
});
