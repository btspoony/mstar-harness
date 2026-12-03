/** why: The corrupt-store EVIDENCE boundary, proved as behaviour in ONE isolated fixture.
 *
 * A physically unreadable `store.db` is not restorable online (`store execution
 * restore-preview`/`restore` both need a successful inventory of the live
 * store), so the operator's contract is: keep the bytes as evidence, and use
 * the bootstrap verbs the refusal names for the work that must continue. This
 * case proves exactly that, against a temp tree that never touches a real store:
 *
 * - the unreadable store keeps its typed `store.corrupt` refusal;
 * - the refusal names the public bootstrap sequence and never advertises an
 *   online restore or the retired root selector;
 * - the corrupt bytes are byte-identical afterwards.
 *
 * The separate consumer-visible clone-recovery proof (a deleted local checkout
 * recloned and seeded from the retained store plus Git documents) lives in
 * `collaboration-acceptance.test.ts` criterion 1; this file does not repeat it.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli, withTempDir, type RunResult } from "./harness";

const CORRUPT_BYTES = "this is not a SQLite database\n";

interface Envelope {
  status: string;
  code: string;
  message?: string;
  data?: Record<string, unknown>;
  details?: { recovery?: unknown; selfCheck?: { recovery?: unknown } };
}

function envelopeOf(result: RunResult): Envelope {
  return JSON.parse(result.stdout) as Envelope;
}

describe("unreadable store — refusal boundary and preserved evidence", () => {
  test("a corrupt store refuses online recovery, names the bootstrap, and leaves its bytes untouched", () => {
    withTempDir("mstar-unreadable-store-", (root) => {
      // The fixed root is <main worktree>/.mstar, so the fixture must be a Git checkout.
      execFileSync("git", ["init", "-q"], { cwd: root });
      const corruptHarness = join(root, ".mstar");
      const storePath = join(corruptHarness, "store.db");
      mkdirSync(corruptHarness, { recursive: true });
      writeFileSync(storePath, CORRUPT_BYTES);
      const bytesBefore = readFileSync(storePath);
      writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-unreadable-recovery-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);

      // The unreadable store keeps its typed refusal and names supported routes.
      const refused = runCli(["status", "validate"], { cwd: root });
      const refusal = envelopeOf(refused);
      expect(refused.exitCode).toBe(1);
      expect(refusal.status).toBe("refused");
      expect(refusal.code).toBe("store.corrupt");
      expect(refusal.data).toBeUndefined();
      const recovery = String(refusal.details?.selfCheck?.recovery ?? "");
      expect(recovery).toContain("mstar harness scaffold");
      expect(recovery).toContain("mstar store init");
      expect(recovery).toContain("documents are read from Git directly");
      // why: It never advertises an online restore of a store no reader can inventory,
      // and it never points at the retired root selector.
      expect(recovery).not.toContain("mstar store restore");
      expect(recovery).not.toContain("MSTAR_HARNESS_DIR");

      // The preserved evidence is untouched, byte for byte.
      expect(existsSync(storePath)).toBe(true);
      expect(readFileSync(storePath).equals(bytesBefore)).toBe(true);
    });
  }, 120000);
});
