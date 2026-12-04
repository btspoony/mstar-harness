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

describe("removed command families", () => {
  test("mstar catalog --help refuses as an unknown command", () => {
    const result = runCli(["catalog", "--help"], { timeout: 60_000 });

    expect(result.exitCode).toBe(2);
    const envelope = usageOf(result.stdout);
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.message).toContain("unknown command 'catalog'");
  });

  test("mstar catalog list refuses as an unknown command", () => {
    const result = runCli(["catalog", "list"], { timeout: 60_000 });

    expect(result.exitCode).toBe(2);
    const envelope = usageOf(result.stdout);
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.message).toContain("unknown command 'catalog'");
  });
});
