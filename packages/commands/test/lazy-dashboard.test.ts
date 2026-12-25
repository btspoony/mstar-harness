import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * see docs/specs/architecture/overview.md
 * The barrel must not pay for the dashboard loopback server: a caller that only
 * discovers or executes a command would otherwise evaluate the HTTP boundary
 * and the inlined web bundle on every load. The probe runs the import in a
 * fresh process and records which dashboard modules the loader actually read,
 * so the assertion is about real loading rather than a type or a re-export
 * shape. The control run imports the dashboard module directly, proving the
 * probe sees a load when one happens.
 */
const COMMANDS_SRC = resolve(import.meta.dir, "../src");

function runProbe(entry: string): { stdout: string; trace: string[] } {
  const scratch = mkdtempSync(join(tmpdir(), "mstar-lazy-dashboard-"));
  const tracePath = join(scratch, "trace.txt");
  writeFileSync(tracePath, "", "utf8");
  const preload = join(scratch, "preload.ts");
  writeFileSync(
    preload,
    [
      'import { appendFileSync, readFileSync } from "node:fs";',
      "Bun.plugin({",
      '  name: "mstar-load-trace",',
      "  setup(build) {",
      '    build.onLoad({ filter: /dashboard\\/(server|assets\\.generated)\\.ts$/ }, (args) => {',
      "      appendFileSync(process.env.MSTAR_TRACE!, `${args.path}\\n`);",
      '      return { contents: readFileSync(args.path, "utf8"), loader: "ts" };',
      "    });",
      "  },",
      "});",
    ].join("\n"),
    "utf8",
  );
  const script = join(scratch, "entry.ts");
  writeFileSync(script, entry, "utf8");
  try {
    const proc = Bun.spawnSync(
      [process.execPath, "--preload", preload, script],
      { env: { ...process.env, MSTAR_TRACE: tracePath }, stdout: "pipe", stderr: "pipe" },
    );
    expect(proc.exitCode, proc.stderr.toString()).toBe(0);
    const trace = readFileSync(tracePath, "utf8").split("\n").filter((line) => line.length > 0);
    return { stdout: proc.stdout.toString(), trace };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

describe("commands barrel lazy dashboard", () => {
  test("importing the barrel never loads the dashboard server or its assets", () => {
    const { stdout, trace } = runProbe(
      `await import(${JSON.stringify(join(COMMANDS_SRC, "index.ts"))});\nconsole.log("ok");\n`,
    );
    expect(stdout).toContain("ok");
    expect(trace.map((path) => path.replace(COMMANDS_SRC, "")).sort()).toEqual([]);
  });

  test("the probe records a real load when the dashboard module is imported", () => {
    const { trace } = runProbe(
      `await import(${JSON.stringify(join(COMMANDS_SRC, "dashboard/index.ts"))});\nconsole.log("ok");\n`,
    );
    expect(trace.some((path) => path.endsWith("dashboard/server.ts"))).toBe(true);
  });
});
