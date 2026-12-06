/**
 * The dsh workflow-script delivery surface, verified from its own sources —
 * no digest, version or file list is pinned here, because a legitimate
 * deliberate edit must not turn this red for having edited.
 *
 * - every script in `packages/dsh/workflows/` exists and parses as a body;
 * - `packages/dsh/package.json` ships that directory, so an installed host
 *   receives the files the skill tells it to read;
 * - the contract's per-script `meta` identity and its `**File**` anchors name
 *   exactly the files the directory holds, both sides read from source.
 *
 * The call contract passes a shipped body verbatim as the `workflow` tool's
 * `script` argument, so the shipped set is what the host actually executes:
 * that is a behaviour assertion over the delivery surface, not a pin on how
 * the source is written. The shipped set comes from `readdirSync`, so a
 * rename, an added script or an unshipped directory fails with no edit here.
 *
 * Run: `bun test scripts/dsh-workflow-files-contract.test.ts` (repo root).
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_DIR = join(ROOT, "packages", "dsh");
const WORKFLOW_DIR = join(PACKAGE_DIR, "workflows");
const CONTRACT = join(PACKAGE_DIR, "workflows", "README.md");

const contract = readFileSync(CONTRACT, "utf8");
const shipped = readdirSync(WORKFLOW_DIR)
  .filter((name) => name.endsWith(".js"))
  .map((name) => name.slice(0, -".js".length))
  .sort();

describe("dsh workflow scripts are a shipped, self-consistent surface", () => {
  test("every shipped script exists and parses as a workflow body", () => {
    expect(shipped.length).toBeGreaterThan(0);
    for (const name of shipped) {
      // A body is a statement list ending in a top-level `return`, so it
      // compiles inside the async IIFE the workflow tool wraps it in — the
      // same syntax check `node --check` performs, without a second runtime.
      const source = readFileSync(join(WORKFLOW_DIR, `${name}.js`), "utf8");
      expect(() => new vm.Script(`(async () => {\n${source}\n})`)).not.toThrow();
    }
  });

  test("package.json ships the workflows directory", () => {
    const parsed: unknown = JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8"));
    const files = parsed !== null && typeof parsed === "object" && "files" in parsed ? parsed.files : undefined;
    expect(Array.isArray(files) ? files : []).toContain("workflows");
  });

  test("each script's meta conforms to the supported workflow call contract and matches its file stem", () => {
    const allowedMetaKeys = new Set(["name", "description", "whenToUse", "phases"]);
    const allowedPhaseKeys = new Set(["title", "detail"]);
    const metas = [...contract.matchAll(/\*\*`meta`\*\*\n```json\n(.*?)\n```/g)].map(
      (match): unknown => JSON.parse(match[1]!),
    );
    expect(metas.length).toBeGreaterThan(0);

    const metaNames: string[] = [];
    for (const meta of metas) {
      expect(meta !== null && typeof meta === "object" && !Array.isArray(meta)).toBe(true);
      const record = meta as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        expect(allowedMetaKeys.has(key)).toBe(true);
      }
      expect(typeof record.name === "string" && record.name.trim().length > 0).toBe(true);
      const workflowName = record.name as string;
      metaNames.push(workflowName);

      expect(typeof record.description === "string" && record.description.trim().length > 0).toBe(true);
      if ("whenToUse" in record) {
        expect(typeof record.whenToUse === "string" && record.whenToUse.trim().length > 0).toBe(true);
      }
      const source = readFileSync(join(WORKFLOW_DIR, `${workflowName}.js`), "utf8");
      if ("phases" in record) {
        expect(Array.isArray(record.phases) && record.phases.length > 0).toBe(true);
        const phaseTitles: string[] = [];
        for (const phase of record.phases as unknown[]) {
          expect(phase !== null && typeof phase === "object" && !Array.isArray(phase)).toBe(true);
          const phaseObj = phase as Record<string, unknown>;
          for (const key of Object.keys(phaseObj)) {
            expect(allowedPhaseKeys.has(key)).toBe(true);
          }
          expect(typeof phaseObj.title === "string" && phaseObj.title.trim().length > 0).toBe(true);
          if ("detail" in phaseObj) {
            expect(typeof phaseObj.detail === "string" && phaseObj.detail.trim().length > 0).toBe(true);
          }
          phaseTitles.push(phaseObj.title as string);
        }
        const literalPhases = [
          ...[...source.matchAll(/\bphase\(\s*(['"])([^'"]+)\1\s*\)/g)].map((m) => m[2]!),
          ...[...source.matchAll(/\bphase\s*:\s*(['"])([^'"]+)\1/g)].map((m) => m[2]!),
        ];
        for (const title of literalPhases) {
          expect(phaseTitles).toContain(title);
        }
      }
    }

    expect([...metaNames].sort()).toEqual([...shipped]);
    for (const name of shipped) {
      // The body's own argument guard names the workflow, so the meta/files
      // pairing is provable from both sides without a literal list here.
      expect(readFileSync(join(WORKFLOW_DIR, `${name}.js`), "utf8")).toContain(`${name} missing args:`);
    }
  });

  test("the contract's File anchors cover exactly the shipped files", () => {
    const anchored = [...contract.matchAll(/^\*\*File\*\* `@mstar-harness\/dsh\/workflows\/([^`]+)\.js`/gm)].map(
      (match) => match[1]!,
    );
    expect(anchored.length).toBeGreaterThan(0);
    expect([...anchored].sort()).toEqual([...shipped]);
  });
});
