import { describe, expect, test } from "bun:test";
import { runCli } from "./harness";

type UsageEnvelope = {
  status: string;
  code: string;
  exitCode: number;
  message: string;
};

function usageOf(stdout: string): UsageEnvelope {
  const start = stdout.indexOf('{"version":1,');
  if (start < 0) throw new Error(`expected a JSON usage envelope on stdout, got ${JSON.stringify(stdout)}`);
  return JSON.parse(stdout.slice(start)) as UsageEnvelope;
}

describe("retired dashboard command", () => {
  test("mstar dashboard --help refuses as an unknown command", () => {
    const result = runCli(["dashboard", "--help"], { timeout: 60_000 });

    expect(result.exitCode).toBe(2);
    const envelope = usageOf(result.stdout);
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.message).toContain("unknown command 'dashboard'");
  });

  test("mstar view serve --help stays reachable", () => {
    const result = runCli(["view", "serve", "--help"], { timeout: 60_000 });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("view.serve");
  });
});
