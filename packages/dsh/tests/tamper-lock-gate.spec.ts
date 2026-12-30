import { afterEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import type { FsTarget } from "@deepseek-ai/dsh-fs";
import { DshHostAdapter, HarnessResolver } from "../src/index.ts";
import { bootApp, type BootResult } from "./harness.ts";

const roots: string[] = [];
let booted: BootResult | undefined;

afterEach(async () => {
  await booted?.dispose();
  booted = undefined;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeCheckout(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-dsh-tamper-lock-")));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, ".mstar"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, ".mstar", "locked-paths.json"),
    JSON.stringify({ paths: ["src/locked.ts"], reason: "acceptance contract" }),
  );
  return root;
}

function makeAdapter(harnessDir: string): DshHostAdapter {
  return new DshHostAdapter(new Context(), {
    resolver: new HarnessResolver(harnessDir),
    config: {},
  });
}

describe("dsh tamper-lock propagation", () => {
  it("adapter beforeStatusWrite refuses a locked path with canonical code and unlock recovery", async () => {
    const root = makeCheckout();
    const result = await makeAdapter(join(root, ".mstar")).beforeStatusWrite(
      join(root, "src", "locked.ts"),
      undefined,
    );
    expect(result.ok).toBe(false);
    expect(result.code).toBe("write.tamper-lock");
    const text = `${result.message}\n${result.fix ?? ""}`;
    expect(text).toContain("mstar verify unlock-tests");
    expect(text).toContain("--reason");
  });

  it("fs/write-intent listener vetoes a locked path with canonical code and unlock recovery", async () => {
    const root = makeCheckout();
    booted = await bootApp({ harnessDir: null });
    const lockedPath = join(root, "src", "locked.ts");
    const target = { targetKey: lockedPath, displayPath: lockedPath } as unknown as FsTarget;
    const actor = { agent: { session: { header: { cwd: root } } } };

    let caught: unknown;
    try {
      await booted.ctx.waterfall("fs/write-intent", target, actor, () => undefined);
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
    expect((veto?.violations ?? []).map((violation) => violation.code)).toContain("write.tamper-lock");
    const text = [
      veto?.message ?? "",
      ...(veto?.violations ?? []).flatMap((violation) => [violation.message ?? "", violation.fix ?? ""]),
    ].join("\n");
    expect(text).toContain("mstar verify unlock-tests");
    expect(text).toContain("--reason");
  });
});
