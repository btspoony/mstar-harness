import { afterEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FsTarget } from "@deepseek-ai/dsh-fs";
import { bootApp, type BootResult } from "./harness.ts";

const roots: string[] = [];
let booted: BootResult | undefined;

afterEach(async () => {
  await booted?.dispose();
  booted = undefined;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeCheckout(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-dsh-write-intent-")));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, ".mstar", "evidence", "test-run", "steering"), { recursive: true });
  mkdirSync(join(root, ".mstar", "runs", "test-run"), { recursive: true });
  return root;
}

describe("dsh write-intent verification state protection", () => {
  it("vetoes fs/write-intent to verification evidence and run ledger paths", async () => {
    const root = makeCheckout();
    booted = await bootApp({ harnessDir: null });
    const actor = { agent: { session: { header: { cwd: root } } } };
    const cases = [
      { target: join(root, ".mstar", "evidence", "test-run", "manifest.json"), recovery: "mstar verify" },
      { target: join(root, ".mstar", "evidence", "test-run", "steering", "memo-001.md"), recovery: "mstar verify" },
      { target: join(root, ".mstar", "runs", "test-run", "ledger.json"), recovery: "mstar run" },
    ];

    for (const { target: path, recovery } of cases) {
      const target = { targetKey: path, displayPath: path } as unknown as FsTarget;
      let nextCalled = false;
      let caught: unknown;
      try {
        await booted.ctx.waterfall("fs/write-intent", target, actor, () => {
          nextCalled = true;
          return undefined;
        });
      } catch (error) {
        caught = error;
      }

      const veto = caught as
        | {
            name?: string;
            message?: string;
            violations?: Array<{ code?: string; message?: string; fix?: string }>;
          }
        | undefined;
      expect(veto?.name).toBe("StatusVetoError");
      expect((veto?.violations ?? []).map((violation) => violation.code)).toContain("write.verification-state-protected");
      const text = [
        veto?.message ?? "",
        ...(veto?.violations ?? []).flatMap((violation) => [violation.message ?? "", violation.fix ?? ""]),
      ].join("\n");
      expect(text).toContain(recovery);
      expect(nextCalled).toBe(false);
    }
  });

  it("still delegates fs/write-intent to unrelated paths", async () => {
    const root = makeCheckout();
    booted = await bootApp({ harnessDir: null });
    const actor = { agent: { session: { header: { cwd: root } } } };
    const path = join(root, "notes.md");
    const target = { targetKey: path, displayPath: path } as unknown as FsTarget;
    let nextCalled = false;

    await booted.ctx.waterfall("fs/write-intent", target, actor, () => {
      nextCalled = true;
      return undefined;
    });

    expect(nextCalled).toBe(true);
  });
});
