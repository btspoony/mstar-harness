import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  buildVerificationPacket,
  initVerification,
  inspectVerification,
  recordVerification,
} from "../src/domains/run/verification.js";

const TEMP_DIRS: string[] = [];

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-packet-downgrade-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

describe("verify record refuses prototype revision downgrade with a stale packet", () => {
  test("ad-hoc manifest at p2 refuses record with --prototype-revision p1 and a p1 packet", () => {
    const harness = makeTempDir("adhoc");
    initVerification({ harnessRoot: harness, runId: "test-run", prototypeRevision: "p1" });
    const p1Packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "probe ok at p1",
    });
    expect(p1Packet.prototype_revision).toBe("p1");

    const advanced = initVerification({ harnessRoot: harness, runId: "test-run", prototypeRevision: "p2" });
    expect(advanced.manifest.prototype_revision).toBe("p2");

    let caught: unknown;
    try {
      recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-stale",
        verdict: "on-track",
        summary: "stale p1 packet replay",
        prototypeRevision: "p1",
        packetPath: p1Packet.packet_path,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(VerificationError);
    const err = caught as VerificationError;
    expect(err.code).toBe("verify.manifest-conflict");
    expect(err.details).toMatchObject({
      existing_prototype_revision: "p2",
      requested_prototype_revision: "p1",
    });
    expect(err.message).toContain("Prototype revision regression refused");
    const afterRefusal = inspectVerification({ harnessRoot: harness, runId: "test-run" });
    expect(afterRefusal.manifest?.prototype_revision).toBe("p2");
    expect(afterRefusal.manifest?.attempts).toHaveLength(0);

    const p2Packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "probe ok at p2",
    });
    expect(p2Packet.prototype_revision).toBe("p2");
    const recorded = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-fresh",
      verdict: "on-track",
      summary: "verified at p2",
      prototypeRevision: "p2",
      packetPath: p2Packet.packet_path,
    });
    expect(recorded.attempt.prototype_revision).toBe("p2");
    expect(inspectVerification({ harnessRoot: harness, runId: "test-run" }).manifest?.prototype_revision).toBe("p2");
  });
});
