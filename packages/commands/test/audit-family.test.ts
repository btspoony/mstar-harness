import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUDIT_VALIDATE_PAGE_SIZE } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import type { InvocationContext } from "../src/types.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

describe("audit family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "audit").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "mstar-audit-validate-"));
  roots.push(root);
  return root;
}

function context(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("audit.validate does not spawn"); },
      async startDashboard() { throw new Error("audit.validate does not start a dashboard"); },
      async startView() { throw new Error("audit.validate does not start a viewer"); },
      async openBrowser() { throw new Error("audit.validate does not open a browser"); },
    },
  };
}

const CLEAN_REPORT = "# Codebase audit — standard round 1\n\n## Findings\nNo credential patterns here.\n";
const SECRET_REPORT = `${CLEAN_REPORT}\nconst password = "fixture-credential-0001";\n`;

type ValidateDetails = {
  ok: boolean;
  violations: Array<{ ok: boolean; severity: string; code: string; message: string; fix?: string }>;
  secrets: Array<{ line: number; type: string }>;
  counts: { violations: number; secrets: number };
  page: { list: "violations" | "secrets" | null; offset: number; nextOffset: number | null };
};

describe("audit.validate parity", () => {
  test("a report carrying one credential is refused with counts and {line, type} rows", async () => {
    const root = tempRoot();
    const report = join(root, "README.md");
    writeFileSync(report, SECRET_REPORT);
    const result = await executeCommand("audit.validate", { report }, context(root));
    expect(result).toMatchObject({ status: "refused", code: "audit.validate.secrets-found", exitCode: 1 });
    if (result.status === "ok") throw new Error("expected a refused envelope");
    expect(result.message).toContain(`1 credential finding(s) in ${report}`);
    expect(result.message).toContain("mstar-audit Hard Rule 4");
    const details = result.details as ValidateDetails;
    expect(details.ok).toBe(false);
    expect(details.counts).toEqual({ violations: 1, secrets: 1 });
    expect(details.page).toEqual({ list: null, offset: 0, nextOffset: null });
    expect(details.secrets).toHaveLength(1);
    expect(Object.keys(details.secrets[0]!).sort()).toEqual(["line", "type"]);
    expect(details.secrets[0]!.type).toBe("password");
    expect(details.violations).toHaveLength(1);
    expect(details.violations[0]).toMatchObject({ ok: false, severity: "high", code: "audit.secrets.found" });
    expect(typeof details.violations[0]!.message).toBe("string");
    expect(typeof details.violations[0]!.fix).toBe("string");
  });

  test("both lists page together with nextOffset as the retrieval handle and list narrows one", async () => {
    const root = tempRoot();
    const report = join(root, "many.md");
    const total = AUDIT_VALIDATE_PAGE_SIZE + 2;
    const lines = Array.from({ length: total }, (_, index) => `const password = "fixture-credential-${String(index).padStart(4, "0")}";`);
    writeFileSync(report, `${CLEAN_REPORT}\n${lines.join("\n")}\n`);

    const first = await executeCommand("audit.validate", { report }, context(root));
    expect(first).toMatchObject({ status: "refused", code: "audit.validate.secrets-found", exitCode: 1 });
    const firstDetails = first.details as ValidateDetails;
    expect(firstDetails.counts).toEqual({ violations: total, secrets: total });
    expect(firstDetails.violations).toHaveLength(AUDIT_VALIDATE_PAGE_SIZE);
    expect(firstDetails.secrets).toHaveLength(AUDIT_VALIDATE_PAGE_SIZE);
    expect(firstDetails.page).toEqual({ list: null, offset: 0, nextOffset: AUDIT_VALIDATE_PAGE_SIZE });

    const second = await executeCommand("audit.validate", { report, offset: firstDetails.page.nextOffset! }, context(root));
    const secondDetails = second.details as ValidateDetails;
    expect(secondDetails.counts).toEqual({ violations: total, secrets: total });
    expect(secondDetails.violations).toHaveLength(2);
    expect(secondDetails.secrets).toHaveLength(2);
    expect(secondDetails.secrets.every((row) => Object.keys(row).sort().join(",") === "line,type")).toBe(true);
    expect(secondDetails.page).toEqual({ list: null, offset: AUDIT_VALIDATE_PAGE_SIZE, nextOffset: null });

    const secretsOnly = await executeCommand("audit.validate", { report, list: "secrets", offset: firstDetails.page.nextOffset! }, context(root));
    const secretsDetails = secretsOnly.details as ValidateDetails;
    expect(secretsDetails.violations).toEqual([]);
    expect(secretsDetails.secrets).toHaveLength(2);
    expect(secretsDetails.page).toEqual({ list: "secrets", offset: AUDIT_VALIDATE_PAGE_SIZE, nextOffset: null });

    const violationsOnly = await executeCommand("audit.validate", { report, list: "violations" }, context(root));
    const violationsDetails = violationsOnly.details as ValidateDetails;
    expect(violationsDetails.secrets).toEqual([]);
    expect(violationsDetails.violations).toHaveLength(AUDIT_VALIDATE_PAGE_SIZE);
    expect(violationsDetails.page).toEqual({ list: "violations", offset: 0, nextOffset: AUDIT_VALIDATE_PAGE_SIZE });
  });

  test("missing and unreadable reports refuse without throwing", async () => {
    const root = tempRoot();
    const missing = await executeCommand("audit.validate", { report: join(root, "missing.md") }, context(root));
    expect(missing).toMatchObject({ status: "refused", code: "audit.validate.report-missing", exitCode: 1 });
    if (missing.status === "ok") throw new Error("expected a refused envelope");
    const missingDetails = missing.details as { recovery?: unknown };
    expect(missing.message.length).toBeGreaterThan(0);
    expect(String(missingDetails.recovery)).toContain("mstar harness paths");

    const asDirectory = join(root, "as-directory.md");
    mkdirSync(asDirectory, { recursive: true });
    const unreadable = await executeCommand("audit.validate", { report: asDirectory }, context(root));
    expect(unreadable).toMatchObject({ status: "refused", code: "audit.validate.report-unreadable", exitCode: 1 });
    if (unreadable.status === "ok") throw new Error("expected a refused envelope");
    const unreadableDetails = unreadable.details as { recovery?: unknown };
    expect(unreadable.message.length).toBeGreaterThan(0);
    expect(String(unreadableDetails.recovery)).toContain("mstar harness paths");
  });

  test("a clean report returns ok with zero counts and preserves the requested page selectors", async () => {
    const root = tempRoot();
    const report = join(root, "README.md");
    writeFileSync(report, CLEAN_REPORT);
    const result = await executeCommand("audit.validate", { report }, context(root));
    expect(result).toMatchObject({ status: "ok", code: "audit.validate.ok", exitCode: 0 });
    if (result.status !== "ok") throw new Error("expected an ok envelope");
    expect(result.data).toEqual({
      ok: true,
      violations: [],
      secrets: [],
      counts: { violations: 0, secrets: 0 },
      page: { list: null, offset: 0, nextOffset: null },
    });

    const paged = await executeCommand("audit.validate", { report, list: "secrets", offset: 4 }, context(root));
    expect(paged).toMatchObject({ status: "ok", data: { page: { list: "secrets", offset: 4, nextOffset: null } } });
  });

  test("a negative or fractional offset is a usage refusal", async () => {
    const root = tempRoot();
    const report = join(root, "README.md");
    writeFileSync(report, CLEAN_REPORT);
    for (const offset of [-1, 1.5, "1"]) {
      const result = await executeCommand("audit.validate", { report, offset }, context(root));
      expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    }
  });
});
