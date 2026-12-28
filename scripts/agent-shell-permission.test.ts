/**
 * agent-shell-permission.test.ts — Guard: `code-reviewer` is the unified
 * read-only review seat, and its bash allowlist admits only the Assignment
 * selector for mstar (the retired QC-seat validators stay removed).
 * see skills/mstar-roles/references/code-reviewer.md
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseDocument } from "yaml";
import { CANONICAL_ROLE_IDS } from "../packages/engine/src/domains/lint/role-inventory.ts";

const ROOT = join(import.meta.dir, "..");
const REVIEW_SHELL = "agents/code-reviewer.md";

/** Parsed YAML frontmatter of one agent shell; a shell without a closed block throws. */
function readAgentFrontmatter(root: string, file: string): Record<string, unknown> {
  const match = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(root, file), "utf8"));
  if (match === null) throw new Error(`${file}: no closed YAML frontmatter block`);
  const parsed: unknown = parseDocument(match[1]!).toJS();
  if (parsed === null || typeof parsed !== "object") throw new Error(`${file}: frontmatter is not a mapping`);
  return parsed as Record<string, unknown>;
}

function permissionOf(root: string, file: string): Record<string, unknown> {
  const permission = readAgentFrontmatter(root, file).permission;
  if (permission === null || typeof permission !== "object") throw new Error(`${file}: no permission block`);
  return permission as Record<string, unknown>;
}

describe("code-reviewer shell permission contract", () => {
  test("bash allowlist admits only the Assignment selector for mstar", () => {
    const permission = permissionOf(ROOT, REVIEW_SHELL);
    const bash = permission.bash as Record<string, string>;
    expect(bash["*"]).toBe("deny");
    expect(bash["mstar roles direct*"]).toBe("allow");
    expect(bash["mstar-harness roles direct*"]).toBe("allow");
    for (const forbidden of ["mstar*", "mstar-harness*", "mstar roles validate*", "mstar plan*", "mstar issue*", "mstar workflow*"]) {
      expect(bash[forbidden]).toBeUndefined();
    }
  });

  test("retired QC-seat validator commands are not in the allowlist", () => {
    const bash = permissionOf(ROOT, REVIEW_SHELL).bash as Record<string, string>;
    const retiredQcValidator = ["validate", "qc", "report"].join("-");
    for (const key of Object.keys(bash)) {
      expect(key).not.toContain(retiredQcValidator);
      expect(key).not.toContain("qc-alignment");
    }
  });
});

describe("canonical leaf shell delegation denial", () => {
  test("every canonical leaf shell in agents/ denies nested task delegation", () => {
    const expectedShells = CANONICAL_ROLE_IDS.map((roleId) => `agents/${roleId}.md`).sort();
    const diskShells = readdirSync(join(ROOT, "agents"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => `agents/${name}`)
      .sort();
    expect(diskShells).toEqual(expectedShells);
    for (const file of expectedShells) {
      const permission = permissionOf(ROOT, file);
      expect(permission.task, file).toEqual({ "*": "deny" });
    }
  });
});
